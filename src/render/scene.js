/**
 * World -> draw list. Pure, no DOM, no fs.
 *
 * Both renderers consume this, so the browser farm and the terminal farm can
 * never disagree about what's actually growing. It also means the scene is
 * unit-testable without pixels.
 */

import { GRID_W, GRID_H, REGIONS, REGION_W, REGION_H, PLOT_W, plotTiles } from '../sim/map.js';
import { cropStage, treeStage, isDry } from '../sim/state.js';
import {
  cropTile, TREE_STAGES, WEED_TILES, GROUND_DECOR, PALETTE, soilRow,
  STRUCTURE, BARN, LIVESTOCK, SPECIES, stallTile,
} from '../sim/tiles.js';
import { RULES } from '../sim/rules.js';
import { rngFrom } from '../sim/rng.js';

export const LAYER = { GROUND: 0, SOIL: 1, STRUCTURE: 2, PLANT: 3, ANIMAL: 4 };

/**
 * @returns {{w:number,h:number,items:Array,legend:object}}
 */
export function buildScene(world) {
  const items = [];
  const push = (x, y, tile, layer, extra = {}) =>
    items.push({ x, y, tile, layer, ...extra });

  // --- ground decoration --------------------------------------------------
  // The field itself is a flat colour fill (see tiles.js PALETTE); these are
  // just tufts and stones scattered on top for texture.
  const reserved = new Set();
  for (const p of Object.values(world.projects)) {
    for (const t of plotTiles(p.plot)) reserved.add(`${t.x},${t.y}`);
    reserved.add(`${p.plot.treeX},${p.plot.treeY}`);
  }
  const jitter = rngFrom(`${world.seed}|ground`);
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      if (jitter() > 0.04 || reserved.has(`${x},${y}`)) continue;
      push(x, y, GROUND_DECOR.tuft, LAYER.GROUND, { decor: true });
    }
  }

  // --- locked regions read as untamed woodland ----------------------------
  const locked = [];
  for (const region of REGIONS) {
    if (world.unlockedRegions.includes(region.id)) continue;
    locked.push({ x: region.x, y: region.y, w: REGION_W, h: REGION_H });
    const wild = rngFrom(`${world.seed}|wild|${region.id}`);
    for (let y = region.y; y < region.y + REGION_H; y++) {
      for (let x = region.x; x < region.x + REGION_W; x++) {
        const r = wild();
        if (r < 0.16) push(x, y, TREE_STAGES[1 + Math.floor(wild() * 3)], LAYER.PLANT, { locked: true });
        else if (r < 0.2) push(x, y, GROUND_DECOR.tuft, LAYER.PLANT, { locked: true });
      }
    }
  }

  // --- plots --------------------------------------------------------------
  for (const p of Object.values(world.projects)) {
    // Soil shade carries moisture directly: dark = watered, pale = parched.
    const watered = p.finished || p.moisture >= RULES.moisture.dryThreshold;
    const dim = p.finished ? 0 : isDry(p) ? dryness(p) : 0;
    const tiles = plotTiles(p.plot);

    for (let row = 0; row < p.plot.rows; row++) {
      const furrow = soilRow(PLOT_W, watered);
      for (let col = 0; col < PLOT_W; col++) {
        const t = tiles[row * PLOT_W + col];
        push(t.x, t.y, furrow[col], LAYER.SOIL, { project: p.name, watered });
      }
    }

    push(p.plot.treeX, p.plot.treeY, TREE_STAGES[treeStage(p)], LAYER.PLANT, {
      project: p.name,
      dim,
      kind: 'tree',
      label: p.name,
      monument: p.finished,
    });
  }

  // --- crops --------------------------------------------------------------
  for (const c of Object.values(world.crops)) {
    const stage = cropStage(c);
    const tile = cropTile(c.species, stage);
    if (tile == null) continue;
    if (stage === 5 && world.day - (c.harvestedDay ?? c.plantedDay) > 3) continue; // spent beds fade
    const p = world.projects[c.project];
    push(c.x, c.y, tile, LAYER.PLANT, {
      kind: 'crop',
      project: c.project,
      species: c.species,
      stage,
      ripe: c.ripe,
      branch: c.branch,
      dim: p && !p.finished && isDry(p) ? dryness(p) : 0,
    });
  }

  // --- weeds --------------------------------------------------------------
  for (const w of Object.values(world.weeds)) {
    push(w.x, w.y, WEED_TILES[w.kind % WEED_TILES.length], LAYER.PLANT, {
      kind: 'weed',
      project: w.project,
      reason: w.reason,
    });
  }

  // --- structures ---------------------------------------------------------
  const home = REGIONS[0];
  if (world.structures.well) {
    push(home.x, home.y + REGION_H - 2, STRUCTURE.well, LAYER.STRUCTURE, { kind: 'well' });
  }
  if (world.structures.barn) {
    for (let r = 0; r < BARN.length; r++) {
      for (let c = 0; c < BARN[r].length; c++) {
        push(home.x + 7 + c, home.y + 3 + r, BARN[r][c], LAYER.STRUCTURE, { kind: 'barn' });
      }
    }
  }
  for (let i = 0; i < world.structures.fences; i++) {
    push(home.x + 3 + (i % 6), home.y + REGION_H - 1, STRUCTURE.fence[i % 2], LAYER.STRUCTURE, {
      kind: 'fence',
    });
  }
  Object.keys(world.structures.stalls).forEach((sp, i) => {
    push(home.x + 1 + i, home.y + REGION_H - 2, stallTile(sp), LAYER.STRUCTURE, {
      kind: 'stall',
      species: sp,
    });
  });

  // --- livestock ----------------------------------------------------------
  Object.values(world.livestock).forEach((a, i) => {
    push(home.x + 7 + (i % 3), home.y + 7, LIVESTOCK[a.kind], LAYER.ANIMAL, {
      kind: 'animal',
      animal: a.kind,
      dim: a.producing ? 0 : 0.6,
    });
  });

  items.sort((a, b) => a.layer - b.layer || a.y - b.y || a.x - b.x);

  return {
    w: GRID_W,
    h: GRID_H,
    items,
    locked,
    palette: PALETTE,
    weather: world.weather.today,
    legend: legendFor(world),
  };
}

/** 0 = lush, 1 = fully drained. */
function dryness(project) {
  return Math.min(1, 1 - project.moisture / 100);
}

function legendFor(world) {
  const ripe = Object.values(world.crops).filter((c) => c.ripe && !c.spent);
  const mature = Object.values(world.crops).filter(
    (c) => !c.ripe && !c.spent && cropStage(c) === 3
  );
  return {
    seeds: world.seeds,
    ripe: ripe.length,
    stuck: mature.length,
    weeds: Object.keys(world.weeds).length,
    projects: Object.keys(world.projects).length,
    weather: world.weather.today,
  };
}

/** Species label lookup for renderers. */
export const SPECIES_LABEL = Object.fromEntries(SPECIES.map((s) => [s.id, s.label]));
