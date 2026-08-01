/**
 * Disk IO for the event log. Node only — nothing here is imported by the
 * simulation or the browser renderer.
 *
 * Two files, on purpose:
 *
 *   garden.json         the canonical, ordered, committed log
 *   .garden/inbox.jsonl an append-only staging file that hooks write to
 *
 * Hooks fire many times a second during an agent session, often in parallel.
 * Read-modify-writing a JSON array from that many processes corrupts it, so
 * hooks only ever do a single O_APPEND line write to the inbox, and `garden
 * tick` folds the inbox into the canonical log in one pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyLog, validateLog, LOG_VERSION } from './sim/events.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const LOG_PATH = path.join(ROOT, 'garden.json');
export const INBOX_DIR = path.join(ROOT, '.garden');
export const INBOX_PATH = path.join(INBOX_DIR, 'inbox.jsonl');

export function loadLog(file = LOG_PATH) {
  if (!fs.existsSync(file)) return emptyLog();
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return emptyLog();
  const log = JSON.parse(raw);
  if (!Array.isArray(log.events)) throw new Error(`${file}: no events array`);
  return log;
}

export function saveLog(log, file = LOG_PATH) {
  log.version = LOG_VERSION;
  log.events.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  const problems = validateLog(log.events);
  if (problems.length) {
    throw new Error(`refusing to write an invalid log:\n  ${problems.slice(0, 10).join('\n  ')}`);
  }
  fs.writeFileSync(file, `${JSON.stringify(log, null, 2)}\n`);
  return log;
}

/** Single atomic append. This is all a hook is ever allowed to do. */
export function appendInbox(event, file = INBOX_PATH) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(event)}\n`);
}

export function readInbox(file = INBOX_PATH) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null; // a torn line is dropped, never fatal
      }
    })
    .filter(Boolean);
}

export function clearInbox(file = INBOX_PATH) {
  if (fs.existsSync(file)) fs.writeFileSync(file, '');
}

/**
 * Collapse a burst of hook events into something the log can live with.
 * A thousand `session.tool` edit events become one per project per day with a
 * count, which keeps the log readable and the replay fast without changing
 * what the simulation sees.
 */
export function coalesce(events) {
  /** @type {Map<string, object>} project|day -> the surviving edit event */
  const edits = new Map();
  /** @type {Set<string>} project|day for session.start, which only needs one */
  const starts = new Set();
  const out = [];

  for (const event of events) {
    const day = event.t.slice(0, 10);
    const bucket = `${event.project}|${day}`;

    if (event.kind === 'session.tool' && event.tool === 'edit') {
      const existing = edits.get(bucket);
      if (existing) {
        existing.n += event.n || 1;
        continue;
      }
      const merged = { ...event, n: event.n || 1 };
      edits.set(bucket, merged);
      out.push(merged);
      continue;
    }

    if (event.kind === 'session.start') {
      if (starts.has(bucket)) continue;
      starts.add(bucket);
    }

    out.push(event);
  }

  return out;
}
