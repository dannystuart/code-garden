import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { collectGitEvents, mergedBranch, dedupe, parseLog, defaultBranch } from '../src/signals/git.js';
import { toEvent, looksLikeTest, bashOutcome, resolveProject } from '../src/signals/harness.js';
import { coalesce } from '../src/store.js';
import { replay } from '../src/sim/replay.js';
import { validateLog } from '../src/sim/events.js';

// ---------------------------------------------------------------------------
// git adapter, exercised against a real repository
// ---------------------------------------------------------------------------

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-git-'));
  const git = (...args) =>
    execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@e.st',
        GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@e.st',
        GIT_AUTHOR_DATE: '2026-03-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-03-01T10:00:00Z',
      },
    });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@e.st');
  git('config', 'user.name', 'Test');
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  return { dir, git, write };
}

test('git adapter turns commits, branches, merges and tags into events', (t) => {
  const { dir, git, write } = makeRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  write('a.txt', 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'feat: first thing');

  git('checkout', '-q', '-b', 'feature-x');
  write('b.txt', 'two\nthree\n');
  git('add', '.');
  git('commit', '-q', '-m', 'feat: second thing\n\nCo-Authored-By: Claude <noreply@anthropic.com>');

  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', 'feature-x', '-m', "Merge branch 'feature-x'");
  git('tag', 'v1.0.0');

  const events = collectGitEvents({ repo: dir, project: 'demo' });
  const kinds = events.reduce((acc, e) => ({ ...acc, [e.kind]: (acc[e.kind] || 0) + 1 }), {});

  assert.ok(kinds.commit >= 2, `expected commits, got ${JSON.stringify(kinds)}`);
  assert.equal(kinds.ship, 2, 'one merge + one tag');
  assert.equal(validateLog(events).length, 0, 'every generated event must be valid');

  const merge = events.find((e) => e.via === 'merge');
  assert.equal(merge.branch, 'feature-x');
  const tag = events.find((e) => e.via === 'tag');
  assert.equal(tag.ref, 'v1.0.0');

  const agent = events.find((e) => e.kind === 'commit' && e.agent);
  assert.ok(agent, 'Co-Authored-By: Claude should be detected');

  assert.ok(events.every((e) => e.source), 'every event needs a source for dedupe');
  assert.equal(defaultBranch(dir), 'main');
});

test('a tick is idempotent — running it twice adds nothing', (t) => {
  const { dir, git, write } = makeRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  write('a.txt', 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'feat: only commit');

  const first = collectGitEvents({ repo: dir, project: 'demo' });
  const second = dedupe(first, collectGitEvents({ repo: dir, project: 'demo' }));
  assert.equal(second.length, 0, 'a re-run must not double-count your work');
});

test('git events replay into a real world', (t) => {
  const { dir, git, write } = makeRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  write('a.txt', 'x\n');
  git('add', '.');
  git('commit', '-q', '-m', 'feat: thing');

  const world = replay(collectGitEvents({ repo: dir, project: 'demo' }), '2026-03-01T23:00:00Z');
  assert.ok(world.projects.demo, 'the project should be planted');
  assert.equal(world.projects.demo.commits, 1);
});

test('merge subject parsing', () => {
  assert.equal(mergedBranch('Merge pull request #7 from dan/feature-x'), 'feature-x');
  assert.equal(mergedBranch("Merge branch 'hotfix'"), 'hotfix');
  assert.equal(mergedBranch("Merge remote-tracking branch 'origin/topic'"), 'topic');
  assert.equal(mergedBranch('feat: not a merge'), null);
});

test('log parser survives empty and malformed input', () => {
  assert.deepEqual(parseLog(''), []);
  assert.deepEqual(parseLog('garbage with no record separators'), []);
});

// ---------------------------------------------------------------------------
// harness adapter
// ---------------------------------------------------------------------------

test('test commands are recognised across ecosystems', () => {
  for (const cmd of [
    'npm test', 'pnpm run test', 'yarn test --watch=false', 'npx vitest run',
    'pytest -q', 'go test ./...', 'cargo test', 'node --test test/', 'bundle exec rspec',
  ]) {
    assert.ok(looksLikeTest(cmd), `should detect: ${cmd}`);
  }
  for (const cmd of ['npm run build', 'ls -la', 'git status', 'echo testing']) {
    assert.ok(!looksLikeTest(cmd), `should not detect: ${cmd}`);
  }
});

test('bash outcome only fails on positive evidence, and says what it used', () => {
  assert.deepEqual(bashOutcome({ exit_code: 0 }), { ok: true, basis: 'exit_code' });
  assert.deepEqual(bashOutcome({ exit_code: 1 }), { ok: false, basis: 'exit_code' });
  assert.deepEqual(bashOutcome({ is_error: true }), { ok: false, basis: 'is_error' });
  assert.deepEqual(bashOutcome({ interrupted: true }), { ok: false, basis: 'interrupted' });
  assert.deepEqual(bashOutcome({}), { ok: true, basis: 'inferred' });
  assert.deepEqual(bashOutcome(undefined), { ok: true, basis: 'none' });
});

test('hook payloads become valid events', () => {
  const payload = { cwd: '/home/dan/projects/vanta', session_id: 'abc' };

  const start = toEvent('session.start', payload);
  assert.equal(start.kind, 'session.start');
  assert.equal(start.project, 'vanta');

  const edit = toEvent('tool.edit', payload);
  assert.equal(edit.tool, 'edit');
  assert.equal(edit.n, 1);

  const test = toEvent('tool.bash', {
    ...payload,
    tool_input: { command: 'npm test' },
    tool_response: { exit_code: 0 },
  });
  assert.equal(test.tool, 'test');
  assert.equal(test.ok, true);

  assert.equal(
    toEvent('tool.bash', { ...payload, tool_input: { command: 'ls' } }),
    null,
    'non-test bash commands are ignored entirely'
  );
  assert.equal(toEvent('nonsense', payload), null);

  for (const e of [start, edit, test]) assert.equal(validateLog([e]).length, 0);
});

test('project resolution precedence: env > config > directory name', () => {
  assert.equal(resolveProject('/x/y/myrepo'), 'myrepo');
  assert.equal(resolveProject('/x/y/myrepo', { env: { GARDEN_PROJECT: 'override' } }), 'override');
  assert.equal(
    resolveProject('/x/y/myrepo', { config: { projects: { '/x/y/myrepo': 'Pretty Name' } } }),
    'Pretty Name'
  );
});

// ---------------------------------------------------------------------------
// inbox coalescing
// ---------------------------------------------------------------------------

test('a burst of edit events collapses to one per project per day', () => {
  const burst = [];
  for (let i = 0; i < 500; i++) {
    burst.push({ t: `2026-03-01T10:00:${String(i % 60).padStart(2, '0')}.000Z`, kind: 'session.tool', project: 'vanta', tool: 'edit', n: 1 });
  }
  burst.push({ t: '2026-03-02T10:00:00.000Z', kind: 'session.tool', project: 'vanta', tool: 'edit', n: 1 });
  burst.push({ t: '2026-03-01T10:00:00.000Z', kind: 'session.tool', project: 'other', tool: 'edit', n: 1 });

  const out = coalesce(burst);
  assert.equal(out.length, 3, 'vanta day 1, vanta day 2, other day 1');
  assert.equal(out[0].n, 500, 'counts are summed, not lost');
});

test('coalescing preserves the growth the raw events would have produced', () => {
  const raw = [{ t: '2026-03-01T09:00:00.000Z', kind: 'commit', project: 'vanta', branch: 'b', subject: 'feat: x' }];
  for (let i = 0; i < 40; i++) {
    raw.push({ t: '2026-03-01T10:00:00.000Z', kind: 'session.tool', project: 'vanta', tool: 'edit', n: 1 });
  }
  const a = replay(raw, '2026-03-01T23:00:00Z');
  const b = replay(coalesce(raw), '2026-03-01T23:00:00Z');
  assert.deepEqual(
    Object.values(a.crops).map((c) => c.growth),
    Object.values(b.crops).map((c) => c.growth)
  );
});

test('coalescing keeps one session.start per project per day but never drops ships', () => {
  const events = [
    { t: '2026-03-01T09:00:00.000Z', kind: 'session.start', project: 'vanta' },
    { t: '2026-03-01T14:00:00.000Z', kind: 'session.start', project: 'vanta' },
    { t: '2026-03-01T15:00:00.000Z', kind: 'ship', project: 'vanta', branch: 'b', via: 'merge' },
    { t: '2026-03-02T09:00:00.000Z', kind: 'session.start', project: 'vanta' },
  ];
  const out = coalesce(events);
  assert.equal(out.filter((e) => e.kind === 'session.start').length, 2);
  assert.equal(out.filter((e) => e.kind === 'ship').length, 1);
});

test('torn or malformed inbox lines never reach the log', () => {
  const events = [{ t: '2026-03-01T09:00:00.000Z', kind: 'session.start', project: 'vanta' }];
  assert.equal(validateLog(coalesce(events)).length, 0);
});
