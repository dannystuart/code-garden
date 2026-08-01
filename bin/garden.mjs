#!/usr/bin/env node
/**
 * code garden — CLI.
 *
 * The daily loop runs entirely through `tick`, which reads git and the hook
 * inbox and appends to the log. No model is ever called: the whole thing is
 * designed to run from cron for free.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

import { loadLog, saveLog, readInbox, clearInbox, coalesce, ROOT, LOG_PATH } from '../src/store.js';
import { collectGitEvents, dedupe } from '../src/signals/git.js';
import { replay } from '../src/sim/replay.js';
import { renderAscii } from '../src/render/ascii.js';
import { canTendToday, cropStage, treeStage, dayToDate } from '../src/sim/state.js';
import { shopCost } from '../src/sim/state.js';
import { validateLog, emptyLog } from '../src/sim/events.js';
import { generateDemo } from '../src/demo.js';
import { RULES } from '../src/sim/rules.js';

const args = process.argv.slice(2);
const cmd = args[0] || 'status';
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const has = (name) => args.includes(`--${name}`);

const now = () => new Date().toISOString();
const out = (s = '') => process.stdout.write(`${s}\n`);

function config() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'garden.config.json'), 'utf8'));
  } catch {
    return { repos: [{ path: '.', project: path.basename(ROOT) }] };
  }
}

function world() {
  return replay(loadLog().events, now());
}

// ---------------------------------------------------------------------------

const COMMANDS = {
  /** Read every signal source, append what's new, save. Safe to re-run. */
  tick() {
    const log = loadLog();
    const before = log.events.length;

    const inbox = coalesce(readInbox());
    if (inbox.length) {
      log.events.push(...inbox);
      clearInbox();
    }

    let gitCount = 0;
    for (const repo of config().repos || []) {
      const dir = path.resolve(ROOT, repo.path);
      if (!fs.existsSync(path.join(dir, '.git'))) {
        out(`  skipped ${repo.path} (not a git repo)`);
        continue;
      }
      const found = collectGitEvents({ repo: dir, project: repo.project });
      const fresh = dedupe(log.events, found);
      log.events.push(...fresh);
      gitCount += fresh.length;
    }

    saveLog(log);
    const added = log.events.length - before;
    out(`tick: +${added} events (${gitCount} from git, ${inbox.length} from hooks)`);
    if (added) COMMANDS.status();
  },

  /** Append an event from stdin JSON. The generic harness entry point. */
  async ingest() {
    const raw = await new Promise((resolve) => {
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (d) => (buf += d));
      process.stdin.on('end', () => resolve(buf));
    });
    const event = JSON.parse(raw.trim() || '{}');
    if (!event.t) event.t = now();
    const problems = validateLog([event]);
    if (problems.length) {
      out(`rejected: ${problems.join('; ')}`);
      process.exitCode = 1;
      return;
    }
    const log = loadLog();
    log.events.push(event);
    saveLog(log);
    out(`ingested ${event.kind}`);
  },

  render() {
    const w = world();
    out('');
    out(renderAscii(w, { colour: !has('no-colour') }));
    out('');
  },

  status() {
    const w = world();
    const tend = canTendToday(w);
    const crops = Object.values(w.crops).filter((c) => !c.spent);
    const ripe = crops.filter((c) => c.ripe);
    const stuck = crops.filter((c) => !c.ripe && cropStage(c) === 3);

    out('');
    out(`  code garden — ${dayToDate(w.day)}${w.weather.today === 'rain' ? '  ~ raining ~' : ''}`);
    out('');
    out(`  ${w.seeds} seeds · ${ripe.length} ripe · ${stuck.length} stuck at mature · ${Object.keys(w.weeds).length} weeds`);
    out('');

    for (const p of Object.values(w.projects)) {
      const bar = '█'.repeat(Math.round(p.moisture / 10)).padEnd(10, '░');
      const state = p.finished ? 'monument' : p.moisture === 0 ? 'FADING' : `${p.moisture}%`;
      out(
        `  ${p.name.padEnd(14)} ${bar} ${state.padEnd(9)} tree ${treeStage(p) + 1}/4  ${p.commits} commits · ${p.ships} shipped`
      );
    }

    out('');
    if (stuck.length) {
      out(`  ${stuck.length} crop${stuck.length === 1 ? '' : 's'} fully grown and waiting on a ship:`);
      for (const c of stuck.slice(0, 6)) out(`    ${c.project}/${c.branch} (${c.species})`);
      out('');
    }
    out(tend.ok ? `  Tending available: ${ripe.length ? 'garden harvest' : 'garden weed <project>'}` : `  No tending: ${tend.reason}`);
    out('');
  },

  harvest() {
    const w = world();
    const tend = canTendToday(w);
    if (!tend.ok) return out(`cannot tend: ${tend.reason}`);
    const ripe = Object.values(w.crops)
      .filter((c) => c.ripe && !c.spent)
      .sort((a, b) => a.plantedDay - b.plantedDay);
    if (!ripe.length) return out('nothing ripe. Ship something.');
    const crop = ripe[0];
    append({ kind: 'harvest', project: crop.project, cropId: crop.id });
    out(`harvested ${crop.species} from ${crop.project}/${crop.branch}`);
    COMMANDS.status();
  },

  weed() {
    const project = args[1];
    if (!project) return out('usage: garden weed <project>');
    const tend = canTendToday(world());
    if (!tend.ok) return out(`cannot tend: ${tend.reason}`);
    append({ kind: 'weed.clear', project });
    out(`cleared a weed on ${project}`);
  },

  buy() {
    const item = args[1];
    const w = world();
    const owned = (k) =>
      (k === 'well' && w.structures.well) ||
      (k === 'barn' && w.structures.barn) ||
      (['hen', 'sheep', 'cow'].includes(k) && Object.values(w.livestock).some((a) => a.kind === k));

    if (!item) {
      out('');
      out('  shop');
      for (const [k, v] of Object.entries(RULES.shop)) {
        const state = owned(k) ? 'owned' : w.seeds >= v ? '' : `need ${v - w.seeds} more`;
        out(`  ${k.padEnd(10)} ${String(v).padStart(3)} seeds   ${state}`);
      }
      out(`\n  you have ${w.seeds} seeds\n`);
      return;
    }

    if (!(item in RULES.shop)) return out(`no such item: "${item}". Run \`garden buy\` for the list.`);
    if (owned(item)) return out(`you already have a ${item}.`);

    const cost = shopCost(w, item);
    if (cost == null) return out(`cannot buy "${item}" right now.`);
    if (w.seeds < cost) {
      return out(`not enough seeds: ${item} costs ${cost}, you have ${w.seeds}. Ship something.`);
    }
    append({ kind: 'shop.buy', item, species: flag('species'), project: flag('project') });
    out(`bought ${item} for ${cost} seeds`);
  },

  finish() {
    const project = args[1];
    if (!project) return out('usage: garden finish <project>');
    append({ kind: 'project.finish', project });
    out(`${project} finished — its tree is now a monument.`);
  },

  demo() {
    const days = Number(flag('days', 100));
    const events = generateDemo({ days });
    saveLog({ version: 1, seed: 'demo-v3', events });
    out(`wrote ${events.length} demo events covering ${days} days to garden.json`);
    COMMANDS.status();
  },

  reset() {
    if (!has('yes')) return out('this erases garden.json. Re-run with --yes to confirm.');
    saveLog(emptyLog());
    out('garden reset.');
  },

  'install-hooks'() {
    const dir = path.join(ROOT, '.claude');
    const file = path.join(dir, 'settings.json');
    const hook = (trigger) => ({
      type: 'command',
      command: `node "${path.join(ROOT, 'hooks', 'garden-hook.mjs')}" ${trigger}`,
    });

    fs.mkdirSync(dir, { recursive: true });
    let settings = {};
    if (fs.existsSync(file)) settings = JSON.parse(fs.readFileSync(file, 'utf8'));

    settings.hooks = {
      ...settings.hooks,
      SessionStart: [{ hooks: [hook('session.start')] }],
      SessionEnd: [{ hooks: [hook('session.end')] }],
      PostToolUse: [
        { matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [hook('tool.edit')] },
        { matcher: 'Bash', hooks: [hook('tool.bash')] },
      ],
    };

    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
    out(`wrote hooks to ${path.relative(ROOT, file)}`);
    out('Claude Code will now water this garden as you work. Zero tokens.');
  },

  serve() {
    const port = Number(flag('port', 5173));
    const types = {
      '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
      '.json': 'application/json', '.png': 'image/png', '.css': 'text/css',
    };
    http
      .createServer((req, res) => {
        const url = decodeURIComponent(req.url.split('?')[0]);
        const rel = url === '/' ? '/web/index.html' : url;
        const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
        if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
          res.writeHead(404).end('not found');
          return;
        }
        res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      })
      .listen(port, () => out(`garden at http://localhost:${port}`));
  },

  help() {
    out(`
  code garden

    garden tick              read git + hook inbox, append events   (cron this)
    garden status            today's farm, in text
    garden render            draw the farm in the terminal
    garden serve             open the pixel farm in a browser

    garden harvest           the daily tending action
    garden weed <project>    ...or clear a weed instead
    garden buy [item]        spend seeds
    garden finish <project>  retire a project as a monument

    garden demo [--days N]   generate a synthetic history
    garden install-hooks     wire up Claude Code
    garden ingest            append one event from stdin JSON
    garden reset --yes       start over
`);
  },
};

function append(event) {
  const log = loadLog();
  log.events.push({ t: now(), ...event });
  saveLog(log);
}

const run = COMMANDS[cmd] || COMMANDS.help;
await run();
