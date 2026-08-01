#!/usr/bin/env node
/**
 * Claude Code hook entry point.
 *
 * Usage (from .claude/settings.json):
 *   node hooks/garden-hook.mjs session.start|tool.edit|tool.bash|session.end
 *
 * Contract, in order of importance:
 *   1. NEVER break the user's coding session. Always exit 0, always fast.
 *   2. Never call a model. This costs zero tokens by construction.
 *   3. Only ever append one line to the inbox. No read-modify-write.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toEvent } from '../src/signals/harness.js';
import { appendInbox } from '../src/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function loadConfig() {
  const file = path.join(ROOT, 'garden.config.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

try {
  const trigger = process.argv[2];
  const raw = readStdin().trim();
  const payload = raw ? JSON.parse(raw) : {};
  const event = toEvent(trigger, payload, { config: loadConfig(), env: process.env });
  if (event) appendInbox(event);
} catch {
  // Swallow everything. A broken garden must never break a coding session.
}

process.exit(0);
