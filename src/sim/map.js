/**
 * Fixed world geometry. The map never changes shape — regions and plots are
 * revealed, not generated, so a replay of the same log always draws the same
 * farm in the same place.
 */

export const GRID_W = 28;
export const GRID_H = 20;

/** Each region is 12x8. Region 0 is free; the rest are bought with seeds. */
export const REGIONS = [
  { id: 0, x: 2, y: 2 },
  { id: 1, x: 15, y: 2 },
  { id: 2, x: 2, y: 11 },
  { id: 3, x: 15, y: 11 },
];

export const REGION_W = 12;
export const REGION_H = 8;

/** Two plots per region, side by side. Soil grows downward as it's upgraded. */
export const PLOT_W = 4;
export const PLOT_MIN_ROWS = 2;
export const PLOT_MAX_ROWS = 4;

/** Plot slot geometry within a region, by slot index 0-1. */
export function plotSlot(regionId, slot) {
  const region = REGIONS[regionId];
  if (!region) throw new Error(`no region ${regionId}`);
  const dx = slot === 0 ? 0 : 6;
  return {
    regionId,
    slot,
    treeX: region.x + dx,
    treeY: region.y + 2,
    soilX: region.x + dx + 1,
    soilY: region.y,
  };
}

/** All plot slots in unlock order: region 0 slots first, then region 1, etc. */
export function allSlots() {
  const out = [];
  for (const r of REGIONS) for (let s = 0; s < 2; s++) out.push(plotSlot(r.id, s));
  return out;
}

/** Soil tiles belonging to a plot, row-major (fill order for planting). */
export function plotTiles(plot) {
  const tiles = [];
  for (let row = 0; row < plot.rows; row++) {
    for (let col = 0; col < PLOT_W; col++) {
      tiles.push({ x: plot.soilX + col, y: plot.soilY + row });
    }
  }
  return tiles;
}

/** Free space in a region's right-hand strip, where structures are placed. */
export function structureSpots(regionId) {
  const region = REGIONS[regionId];
  const spots = [];
  for (let y = region.y + 5; y < region.y + REGION_H; y++) {
    for (let x = region.x; x < region.x + REGION_W - 1; x++) spots.push({ x, y });
  }
  return spots;
}

export const key = (x, y) => `${x},${y}`;
