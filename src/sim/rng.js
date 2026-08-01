/** Seeded, deterministic randomness. No Math.random anywhere in the simulation. */

/** FNV-1a. Stable across runs and platforms. */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 */
export function rngFrom(seed) {
  let a = typeof seed === 'string' ? hashString(seed) : seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A stream keyed on (worldSeed, purpose, day) — so any given day's randomness
 * is identical no matter when or how many times the log is replayed.
 */
export function dayRng(worldSeed, purpose, day) {
  return rngFrom(`${worldSeed}|${purpose}|${day}`);
}

/** Deterministic pick from an array. */
export function pick(rand, arr) {
  return arr[Math.floor(rand() * arr.length) % arr.length];
}
