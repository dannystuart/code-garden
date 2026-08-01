/**
 * git -> garden events.
 *
 * Every event carries the commit sha (or tag name) it came from, so `garden
 * tick` can be run as often as you like and will never double-count. That
 * matters more than incremental scanning: a cron job that misfires twice must
 * not grow your farm twice.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';

const REC = '\x01';
const FS = '\x1f';
const END = '\x02';

function git(repo, args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (allowFail) return '';
    throw new Error(`git ${args.join(' ')} failed: ${err.stderr || err.message}`);
  }
}

export function defaultBranch(repo) {
  const head = git(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], {
    allowFail: true,
  }).trim();
  if (head) return head.replace(/^origin\//, '');
  for (const candidate of ['main', 'master']) {
    const ok = git(repo, ['rev-parse', '--verify', '--quiet', candidate], { allowFail: true }).trim();
    if (ok) return candidate;
  }
  return git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true }).trim() || 'main';
}

export function localBranches(repo) {
  return git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { allowFail: true })
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

const LOG_FORMAT = `--pretty=format:${REC}%H${FS}%aI${FS}%s${FS}%an${FS}%b${END}`;

/** @returns {Array<{sha,t,subject,author,body,insertions,deletions,agent,merge}>} */
export function parseLog(raw) {
  return raw
    .split(REC)
    .slice(1)
    .map((chunk) => {
      const cut = chunk.indexOf(END);
      if (cut === -1) return null;
      const [sha, t, subject, author, body] = chunk.slice(0, cut).split(FS);
      let insertions = 0;
      let deletions = 0;
      for (const line of chunk.slice(cut + 1).split('\n')) {
        const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
        if (!m) continue;
        if (m[1] !== '-') insertions += Number(m[1]);
        if (m[2] !== '-') deletions += Number(m[2]);
      }
      return {
        sha,
        t: new Date(t).toISOString(),
        subject: subject || '',
        author: author || '',
        body: body || '',
        insertions,
        deletions,
        agent: /Co-Authored-By:\s*Claude|Co-Authored-By:.*(codex|openai)/i.test(body || ''),
      };
    })
    .filter(Boolean);
}

function logRange(repo, range) {
  const raw = git(repo, ['log', ...range, LOG_FORMAT, '--numstat', '--no-merges'], {
    allowFail: true,
  });
  return parseLog(raw);
}

/**
 * Collect every git-derived event for a repo.
 * @param {{repo:string, project?:string}} opts
 */
export function collectGitEvents({ repo, project }) {
  const name = project || path.basename(path.resolve(repo));
  const base = defaultBranch(repo);
  const events = [];

  // 1. Commits on the default branch -> the "main" crop.
  for (const c of logRange(repo, [base])) {
    events.push(commitEvent(name, base, c));
  }

  // 2. Commits unique to each other branch -> that branch's own crop.
  for (const branch of localBranches(repo)) {
    if (branch === base) continue;
    for (const c of logRange(repo, [`${base}..${branch}`])) {
      events.push(commitEvent(name, branch, c));
    }
  }

  // 3. Merges into the default branch -> ship events.
  const merges = parseLog(
    git(repo, ['log', base, '--merges', LOG_FORMAT, '--numstat'], { allowFail: true })
  );
  for (const m of merges) {
    const branch = mergedBranch(m.subject);
    if (!branch) continue;
    events.push({
      t: m.t,
      kind: 'ship',
      project: name,
      branch,
      via: 'merge',
      source: `git:merge:${m.sha}`,
    });
  }

  // 4. Tags -> ship events worth more.
  const tags = git(
    repo,
    [
      'for-each-ref',
      `--format=%(refname:short)${FS}%(creatordate:iso-strict)${FS}%(objectname)`,
      'refs/tags',
    ],
    { allowFail: true }
  )
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of tags) {
    const [tag, date] = line.split(FS);
    if (!tag || !date) continue;
    events.push({
      t: new Date(date).toISOString(),
      kind: 'ship',
      project: name,
      branch: base,
      via: 'tag',
      ref: tag,
      source: `git:tag:${tag}`,
    });
  }

  return events;
}

function commitEvent(project, branch, c) {
  return {
    t: c.t,
    kind: 'commit',
    project,
    branch,
    subject: c.subject,
    insertions: c.insertions,
    deletions: c.deletions,
    agent: c.agent,
    source: `git:commit:${c.sha}`,
  };
}

/** "Merge pull request #7 from dan/feature-x" / "Merge branch 'feature-x'" */
export function mergedBranch(subject = '') {
  let m = /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(subject);
  if (m) return m[1];
  m = /^Merge branch '([^']+)'/.exec(subject);
  if (m) return m[1];
  m = /^Merge remote-tracking branch '[^/]+\/([^']+)'/.exec(subject);
  if (m) return m[1];
  return null;
}

/** Drop events whose `source` is already present in the log. Idempotent ticks. */
export function dedupe(existing, incoming) {
  const seen = new Set(existing.map((e) => e.source).filter(Boolean));
  return incoming.filter((e) => !e.source || !seen.has(e.source));
}
