/**
 * Agent-harness payloads -> garden events.
 *
 * Kept as a pure translation function so it can be unit-tested against
 * recorded payloads without running a harness. `hooks/garden-hook.mjs` is the
 * thin IO shell around it.
 *
 * Claude Code passes a JSON object on stdin containing (at least) `cwd`,
 * `hook_event_name`, `tool_name`, `tool_input` and `tool_response`.
 *
 * Codex exposes a different surface (session logs plus a notify hook rather
 * than these event names). Because everything funnels through `ingest`, the
 * Codex adapter is a translation into the same three events below and nothing
 * in the simulation depends on it. Marked TODO until verified against a live
 * Codex install.
 */

import path from 'node:path';

const TEST_COMMAND =
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b|\bvitest\b|\bjest\b|\bpytest\b|\bgo\s+test\b|\bcargo\s+test\b|node\s+--test\b|\bphpunit\b|\brspec\b|\bmix\s+test\b|\bgradle(w)?\s+test\b/;

export function looksLikeTest(command = '') {
  return TEST_COMMAND.test(command);
}

/**
 * Did a Bash tool call succeed?
 *
 * We only ever treat it as a failure on positive evidence, and record which
 * signal we used so a surprising farm can be audited back to the payload.
 * @returns {{ok: boolean, basis: string}}
 */
export function bashOutcome(response) {
  // No default parameter here: `undefined` must reach the guard below so that
  // "no response at all" stays distinguishable from "response with no signal".
  if (response == null || typeof response !== 'object') return { ok: true, basis: 'none' };
  for (const field of ['exit_code', 'exitCode', 'returncode']) {
    if (typeof response[field] === 'number') {
      return { ok: response[field] === 0, basis: field };
    }
  }
  if (typeof response.is_error === 'boolean') return { ok: !response.is_error, basis: 'is_error' };
  if (typeof response.success === 'boolean') return { ok: response.success, basis: 'success' };
  if (response.interrupted === true) return { ok: false, basis: 'interrupted' };
  return { ok: true, basis: 'inferred' };
}

/**
 * Resolve a project name for a working directory.
 * Precedence: explicit env > config map > directory basename.
 */
export function resolveProject(cwd, { config = {}, env = {} } = {}) {
  if (env.GARDEN_PROJECT) return env.GARDEN_PROJECT;
  const resolved = path.resolve(cwd || '.');
  const map = config.projects || {};
  for (const [dir, name] of Object.entries(map)) {
    if (path.resolve(dir) === resolved) return name;
  }
  return path.basename(resolved) || 'unnamed';
}

/**
 * @param {string} trigger one of session.start | tool.edit | tool.bash | session.end
 * @param {object} payload the harness's JSON
 * @returns {object|null} an event, or null if this payload is not interesting
 */
export function toEvent(trigger, payload = {}, opts = {}) {
  const t = opts.now || new Date().toISOString();
  const project = resolveProject(payload.cwd, opts);
  const harness = opts.harness || payload.harness || 'claude-code';

  switch (trigger) {
    case 'session.start':
      return { t, kind: 'session.start', project, harness, source: `hook:${payload.session_id || ''}` };

    case 'tool.edit':
      return { t, kind: 'session.tool', project, tool: 'edit', n: 1, harness };

    case 'tool.bash': {
      const command = payload.tool_input?.command || '';
      if (!looksLikeTest(command)) return null; // only test runs matter
      const { ok, basis } = bashOutcome(payload.tool_response);
      return { t, kind: 'session.tool', project, tool: 'test', ok, basis, harness };
    }

    case 'session.end':
      return { t, kind: 'session.end', project, harness, reason: payload.reason || null };

    default:
      return null;
  }
}
