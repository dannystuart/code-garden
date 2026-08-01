/**
 * Named catalogue of the Kenney "Tiny Farm" tilesheet (CC0).
 *
 * Sheet layout: 12 columns x 11 rows, 16x16 tiles, 1px gutter.
 * Tile index = row * 12 + col.
 *
 * Rows 0-5 are the six crop species. Each crop row is laid out identically,
 * which is what makes the whole growth model fall out of the art for free:
 *
 *   col 0-1 (0-3 on rows 4,5) soil autotile pieces
 *   col 2   dead branch / debris        (rows 0-3 only)
 *   col 3   tree                        (rows 0-3 only)
 *   col 4   growth stage 1  (sprout)
 *   col 5   growth stage 2  (growing)
 *   col 6   growth stage 3  (mature)   <-- cap reachable by commits alone
 *   col 7   spent bed       (harvested)
 *   col 8   growth stage 4  (RIPE)     <-- only reachable via a ship signal
 *   col 9   seed sack
 *   col 10  seed packet
 *   col 11  market stall
 */

export const TILE_SIZE = 16;
export const SHEET_COLS = 12;
export const SHEET_ROWS = 11;
export const SHEET_GUTTER = 1;

/** Crop species, in sheet-row order. `row` is all you need to derive every sprite. */
export const SPECIES = [
  { id: 'carrot', label: 'Carrot', row: 0 },
  { id: 'turnip', label: 'Turnip', row: 1 },
  { id: 'corn', label: 'Corn', row: 2 },
  { id: 'tomato', label: 'Tomato', row: 3 },
  { id: 'cabbage', label: 'Cabbage', row: 4 },
  { id: 'wheat', label: 'Wheat', row: 5 },
];

export const SPECIES_IDS = SPECIES.map((s) => s.id);

/** @param {string} id */
export function species(id) {
  const s = SPECIES.find((x) => x.id === id);
  if (!s) throw new Error(`unknown species: ${id}`);
  return s;
}

/**
 * Sprite for a crop at a given stage.
 * @param {string} id species id
 * @param {0|1|2|3|4|5} stage 0 = just sown (bare soil), 1-3 growth, 4 = ripe, 5 = spent
 */
export function cropTile(id, stage) {
  const { row } = species(id);
  const base = row * SHEET_COLS;
  switch (stage) {
    case 0: return null; // sown but nothing above ground yet
    case 1: return base + 4;
    case 2: return base + 5;
    case 3: return base + 6;
    case 4: return base + 8; // ripe
    case 5: return base + 7; // spent bed
    default: throw new Error(`bad stage: ${stage}`);
  }
}

/** Inventory / UI icon for a species (the seed packet). */
export function seedTile(id) { return species(id).row * SHEET_COLS + 10; }
/** Seed sack, used for the shop. */
export function sackTile(id) { return species(id).row * SHEET_COLS + 9; }
/** Market stall trophy, unlocked per species. */
export function stallTile(id) { return species(id).row * SHEET_COLS + 11; }

/**
 * Tilled soil is a furrow set, not a blob autotile: caps and middles for
 * horizontal rows and vertical columns, in two shades.
 *
 * The two shades are the useful part. Dark soil is watered, pale soil is
 * parched — exactly how Stardew reads — so plot moisture is expressed in the
 * art itself rather than by desaturating the sprite.
 */
export const SOIL = {
  watered: { left: 48, mid: 49, right: 50, single: 51, top: 13, vmid: 25, bottom: 37 },
  dry: { left: 60, mid: 61, right: 62, single: 63, top: 12, vmid: 24, bottom: 36 },
};

/**
 * Tile indices for one horizontal furrow.
 * @param {number} width tiles across (>=1)
 * @param {boolean} watered
 */
export function soilRow(width, watered) {
  const set = watered ? SOIL.watered : SOIL.dry;
  if (width <= 1) return [set.single];
  const row = [set.left];
  for (let i = 1; i < width - 1; i++) row.push(set.mid);
  row.push(set.right);
  return row;
}

export const TREE = {
  sapling: 81,
  small: 3,
  medium: 27,
  large: 15,
  bush: 39,
  sunflower: 83,
  berry: 78,
};

/** Tree sprite by growth stage 0-3. */
export const TREE_STAGES = [TREE.sapling, TREE.small, TREE.medium, TREE.large];

/**
 * Debris occupying a plot tile until cleared — the tech-debt sprites.
 *
 * Deliberately all dead/grey things (bare branches, a rock pile, a stump) and
 * never a green tuft: weeds must not be mistakable for the background
 * decoration, or the plot stops being readable at a glance.
 */
export const WEED_TILES = [2, 14, 26, 89];

/**
 * There is no seamless grass tile in this pack. 105/106/107 are a three-tile
 * strip: 105 has a hard dark left edge, 107 a hard right edge, and 106 carries
 * a path stripe. Tiling any of them produces visible bars or stripes.
 *
 * Kenney's own Sample.png solves this by not using a tile at all — its
 * background is a flat #84c669 fill. We do the same and scatter decorative
 * tufts on top, which is both seamless and ~560 fewer draw calls.
 */
export const PALETTE = {
  grass: '#84c669',
  grassDark: '#4e974c',
  grassLight: '#c6e58d',
  outline: '#3f2631',
  soil: '#eaa56c',
};

/**
 * Sparse decoration scattered over the flat ground. Only the small grass tuft,
 * so nothing in the background can be confused with a weed or a project tree.
 */
export const GROUND_DECOR = { tuft: 80 };

export const STRUCTURE = {
  well: 73,
  wellEmpty: 72,
  crate: 76,
  sack: 74,
  barrel: 124,
  fence: [98, 99],
  fenceMetal: [100, 101],
  trough: [110, 111],
  feeder: [112, 113],
  hay: [96, 97],
};

/** The barn: a 3-wide x 4-tall composite, [row][col] of tile indices. */
export const BARN = [
  [93, 82, 95],       // gable roof
  [90, 91, 92],       // braced upper wall
  [102, 103, 104],    // plank wall
  [126, 127, 128],    // doors and window
];

export const TOOL = {
  wateringCan: 84,
  axe: 87,
  hammer: 88,
  anvil: 86,
};

export const FARMER = { female: 108, male: 109 };

export const LIVESTOCK = {
  hen: 122,
  sheep: 120,
  cow: 121,
};

/** Pixel source rect for a tile index on the (gutterless) packed sheet. */
export function packedRect(index) {
  const col = index % SHEET_COLS;
  const row = Math.floor(index / SHEET_COLS);
  return { x: col * TILE_SIZE, y: row * TILE_SIZE, w: TILE_SIZE, h: TILE_SIZE };
}

/** Pixel source rect on the spaced sheet (tilemap.png, 1px gutter). */
export function spacedRect(index) {
  const col = index % SHEET_COLS;
  const row = Math.floor(index / SHEET_COLS);
  const step = TILE_SIZE + SHEET_GUTTER;
  return { x: col * step, y: row * step, w: TILE_SIZE, h: TILE_SIZE };
}
