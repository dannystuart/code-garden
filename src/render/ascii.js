/**
 * Terminal renderer. Same scene, same data, no pixels.
 *
 * This is the form the garden takes when it lives in a terminal — the ASCII
 * direction from the original brainstorm, kept as a first-class view rather
 * than a fallback. `npx code-garden` drawing your plot in the terminal is the
 * most on-brand distribution this idea has.
 */

import { buildScene, LAYER } from './scene.js';
import { cropStage, dayToDate } from '../sim/state.js';

const ESC = '\x1b[';
const RESET = `${ESC}0m`;
const fg = (n) => `${ESC}38;5;${n}m`;
const bold = `${ESC}1m`;
const dim = `${ESC}2m`;

const C = {
  grass: 65,
  grassDim: 238,
  soil: 137,
  soilDry: 244,
  tree: 71,
  treeDim: 240,
  weed: 101,
  ripe: 220,
  well: 74,
  barn: 167,
  animal: 253,
  text: 250,
  muted: 244,
  accent: 114,
};

const SPECIES_COLOUR = {
  carrot: 208,
  turnip: 176,
  corn: 221,
  tomato: 203,
  cabbage: 114,
  wheat: 179,
};

const CROP_GLYPH = { 1: "'", 2: 'v', 3: 'Y', 4: '*', 5: '-' };
const TREE_GLYPH = ['i', 't', 'T', 'A'];

/**
 * @param {object} world
 * @param {{colour?:boolean}} opts
 */
export function renderAscii(world, { colour = true } = {}) {
  const scene = buildScene(world);
  const paint = (code, s) => (colour ? `${fg(code)}${s}${RESET}` : s);

  /** @type {string[][]} */
  const grid = Array.from({ length: scene.h }, () => Array(scene.w).fill(paint(C.grassDim, '·')));

  for (const item of scene.items) {
    if (item.x < 0 || item.y < 0 || item.x >= scene.w || item.y >= scene.h) continue;
    let cell = null;

    if (item.locked) {
      cell = paint(C.grassDim, item.tile === 77 || item.tile === 80 ? ',' : '^');
    } else if (item.layer === LAYER.SOIL) {
      cell = paint(item.dim > 0.6 ? C.soilDry : C.soil, '▒');
    } else if (item.kind === 'tree') {
      const glyph = treeGlyphFor(world, item.project);
      cell = paint(item.monument ? C.accent : item.dim > 0.6 ? C.treeDim : C.tree, glyph);
    } else if (item.kind === 'crop') {
      const glyph = CROP_GLYPH[item.stage] || '?';
      const code = item.ripe ? C.ripe : item.dim > 0.6 ? C.soilDry : SPECIES_COLOUR[item.species] || C.accent;
      cell = paint(code, item.ripe ? `${bold}${glyph}${RESET}` : glyph);
    } else if (item.kind === 'weed') {
      cell = paint(C.weed, '#');
    } else if (item.kind === 'well') {
      cell = paint(C.well, 'O');
    } else if (item.kind === 'barn') {
      cell = paint(C.barn, 'H');
    } else if (item.kind === 'stall') {
      cell = paint(SPECIES_COLOUR[item.species] || C.accent, 'n');
    } else if (item.kind === 'animal') {
      cell = paint(item.dim ? C.muted : C.animal, '&');
    } else if (item.layer === LAYER.GROUND) {
      cell = paint(C.grass, '·');
    }

    if (cell) grid[item.y][item.x] = cell;
  }

  const rows = grid.map((r) => `  ${r.join(' ')}`);
  return [header(world, colour), '', ...rows, '', footer(world, scene, colour)].join('\n');
}

function treeGlyphFor(world, projectName) {
  const p = world.projects[projectName];
  if (!p) return TREE_GLYPH[0];
  const weeks = p.activeWeeks.length;
  return TREE_GLYPH[Math.min(3, Math.floor(weeks / 2))];
}

function header(world, colour) {
  const paint = (code, s) => (colour ? `${fg(code)}${s}${RESET}` : s);
  const rain = world.weather.today === 'rain' ? paint(C.well, '  ~ raining ~') : '';
  return `${paint(C.accent, `${bold}code garden${RESET}`)}  ${paint(C.muted, dayToDate(world.day))}${rain}`;
}

function footer(world, scene, colour) {
  const paint = (code, s) => (colour ? `${fg(code)}${s}${RESET}` : s);
  const l = scene.legend;
  const lines = [];

  lines.push(
    [
      paint(C.ripe, `${l.seeds} seeds`),
      paint(l.ripe ? C.ripe : C.muted, `${l.ripe} ripe`),
      paint(l.stuck ? C.soilDry : C.muted, `${l.stuck} stuck at mature`),
      paint(l.weeds ? C.weed : C.muted, `${l.weeds} weeds`),
    ].join(paint(C.muted, '   ·   '))
  );

  for (const p of Object.values(world.projects)) {
    const bar = moistureBar(p.moisture, colour);
    const state = p.finished
      ? paint(C.accent, 'finished')
      : p.moisture === 0
        ? paint(C.soilDry, 'fading')
        : paint(C.muted, `${p.moisture}%`);
    lines.push(
      `  ${paint(C.text, p.name.padEnd(14))} ${bar} ${state}  ${paint(
        C.muted,
        `${p.commits} commits · ${p.ships} shipped`
      )}`
    );
  }

  const stuck = Object.values(world.crops).filter((c) => !c.ripe && !c.spent && cropStage(c) === 3);
  if (stuck.length) {
    lines.push('');
    lines.push(
      paint(
        C.soilDry,
        `  ${stuck.length} crop${stuck.length === 1 ? '' : 's'} fully grown and waiting on a ship: ${stuck
          .slice(0, 4)
          .map((c) => `${c.project}/${c.branch}`)
          .join(', ')}`
      )
    );
  }

  return lines.join('\n');
}

function moistureBar(moisture, colour) {
  const filled = Math.round((moisture / 100) * 10);
  const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
  if (!colour) return bar;
  const code = moisture === 0 ? C.soilDry : moisture < 25 ? 179 : C.well;
  return `${fg(code)}${bar}${RESET}`;
}

export { dim };
