/** Event schema and validation. Pure — no fs, safe to import in a browser. */

import { EVENT_KINDS } from './state.js';

export const LOG_VERSION = 1;

/** Fields each event kind requires beyond `t` and `kind`. */
const REQUIRED = {
  'garden.init': [],
  'project.plant': ['project'],
  'project.finish': ['project'],
  'session.start': ['project'],
  'session.tool': ['project', 'tool'],
  'session.end': ['project'],
  commit: ['project'],
  ship: ['project'],
  ci: ['project'],
  harvest: [],
  'weed.clear': ['project'],
  'shop.buy': ['item'],
};

export function makeEvent(kind, data = {}, t) {
  if (!EVENT_KINDS.includes(kind)) throw new Error(`unknown event kind: ${kind}`);
  return { t: t || new Date().toISOString(), kind, ...data };
}

/** @returns {string[]} problems, empty if valid */
export function validateEvent(e, index = 0) {
  const at = `event[${index}]`;
  const errs = [];
  if (!e || typeof e !== 'object') return [`${at}: not an object`];
  if (typeof e.t !== 'string' || Number.isNaN(Date.parse(e.t))) {
    errs.push(`${at}: missing or invalid timestamp \`t\``);
  }
  if (!EVENT_KINDS.includes(e.kind)) {
    errs.push(`${at}: unknown kind "${e.kind}"`);
    return errs;
  }
  for (const field of REQUIRED[e.kind] || []) {
    if (e[field] == null || e[field] === '') errs.push(`${at} (${e.kind}): missing "${field}"`);
  }
  return errs;
}

export function validateLog(events) {
  if (!Array.isArray(events)) return ['log is not an array'];
  return events.flatMap((e, i) => validateEvent(e, i));
}

export function emptyLog(seed = 'code-garden') {
  return {
    version: LOG_VERSION,
    seed,
    events: [{ t: new Date().toISOString(), kind: 'garden.init', seed }],
  };
}
