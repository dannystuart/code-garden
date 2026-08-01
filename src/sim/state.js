/**
 * The world reducer. Pure: no clock reads, no fs, no DOM, no Math.random.
 *
 * `applyEvent` handles one thing happening. `stepDay` handles a day passing.
 * `replay()` in replay.js interleaves the two. Everything derived from the
 * passage of time (moisture, stages, tree size) is recomputed from stored
 * counters rather than accumulated, so replaying a prefix of the log can never
 * drift from replaying the whole of it.
 */

import { RULES, growthForCommit, clearsWeed, feedsAnimal, stageForGrowth, commitType } from './rules.js';
import { SPECIES_IDS } from './tiles.js';
import { allSlots, plotTiles, key, PLOT_MIN_ROWS, PLOT_MAX_ROWS, REGIONS } from './map.js';
import { hashString, dayRng, pick } from './rng.js';

export const MS_PER_DAY = 86400000;

/** UTC day number for an ISO timestamp. */
export function dayNumber(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`bad timestamp: ${iso}`);
  return Math.floor(t / MS_PER_DAY);
}

/** ISO date (YYYY-MM-DD) for a day number. */
export function dayToDate(day) {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

export function weekNumber(day) {
  return Math.floor(day / 7);
}

export function createWorld(seed = 'code-garden', day = 0) {
  return {
    seed,
    day,
    startDay: day,
    seeds: 0,
    projects: {},
    crops: {},
    weeds: {},
    livestock: {},
    structures: { well: false, barn: false, stalls: {}, fences: 0 },
    unlockedRegions: [0],
    weather: { today: 'clear', lastRainDay: -99 },
    activeDays: [],
    harvestsBySpecies: {},
    tendedOnDay: {},
    stats: { commits: 0, ships: 0, harvests: 0, weedsCleared: 0, sessions: 0, rainDays: 0 },
    journal: [],
  };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function note(world, text, kind = 'info') {
  world.journal.push({ day: world.day, date: dayToDate(world.day), kind, text });
  if (world.journal.length > 500) world.journal.shift();
}

function markActive(world, day) {
  if (world.activeDays[world.activeDays.length - 1] !== day) {
    world.activeDays.push(day);
    const cutoff = day - RULES.rain.activeWindowDays;
    while (world.activeDays.length && world.activeDays[0] < cutoff) world.activeDays.shift();
  }
}

function speciesFor(project, branch) {
  const idx = hashString(`${project}:${branch}`) % SPECIES_IDS.length;
  return SPECIES_IDS[idx];
}

function nextFreeSlot(world) {
  const taken = new Set(
    Object.values(world.projects).map((p) => `${p.plot.regionId}:${p.plot.slot}`)
  );
  for (const slot of allSlots()) {
    if (!world.unlockedRegions.includes(slot.regionId)) continue;
    if (!taken.has(`${slot.regionId}:${slot.slot}`)) return slot;
  }
  return null;
}

export function getProject(world, name) {
  const p = world.projects[name];
  if (!p) throw new Error(`no such project: ${name}`);
  return p;
}

/** Ensure a project exists, planting it if there's room. Returns it, or null. */
function ensureProject(world, name) {
  if (world.projects[name]) return world.projects[name];
  const slot = nextFreeSlot(world);
  if (!slot) {
    note(world, `No free plot for "${name}" — buy a region to make room.`, 'blocked');
    return null;
  }
  world.projects[name] = {
    name,
    plot: { ...slot, rows: PLOT_MIN_ROWS },
    plantedDay: world.day,
    lastWaterDay: world.day,
    lastSignalDay: world.day,
    moisture: RULES.moisture.max,
    dryDays: 0,
    activeWeeks: [],
    lastCommitDay: null,
    commits: 0,
    ships: 0,
    harvests: 0,
    tendPoints: 0,
    fertilised: false,
    sessions: 0,
    finished: false,
    finishedDay: null,
  };
  note(world, `Planted a new project: ${name}`, 'plant');
  return world.projects[name];
}

/**
 * A real work signal. Sets both clocks: `lastSignalDay` (work only, never
 * touched by rain) and `lastWaterDay` (what moisture is actually computed
 * from). Keeping them apart is what stops rain from hiding an abandoned plot.
 */
function water(world, project) {
  project.lastSignalDay = world.day;
  project.lastWaterDay = world.day;
  project.dryDays = 0;
  markActive(world, world.day);
}

function moistureDecay(world) {
  return world.structures.well
    ? RULES.moisture.decayPerDayWithWell
    : RULES.moisture.decayPerDay;
}

/** Occupied tiles in a plot: live crops and weeds. */
function occupied(world, projectName) {
  const set = new Set();
  for (const c of Object.values(world.crops)) {
    if (c.project === projectName && !c.spent) set.add(key(c.x, c.y));
  }
  for (const w of Object.values(world.weeds)) {
    if (w.project === projectName) set.add(key(w.x, w.y));
  }
  return set;
}

function freeTile(world, project, rand) {
  const used = occupied(world, project.name);
  const free = plotTiles(project.plot).filter((t) => !used.has(key(t.x, t.y)));
  if (!free.length) return null;
  return rand ? pick(rand, free) : free[0];
}

/** The live crop for a branch, or null. */
function activeCrop(world, projectName, branch) {
  return (
    Object.values(world.crops).find(
      (c) => c.project === projectName && c.branch === branch && !c.spent
    ) || null
  );
}

function plantCrop(world, project, branch) {
  const spot = freeTile(world, project);
  if (!spot) {
    note(world, `${project.name}: plot is full — harvest or clear a weed.`, 'blocked');
    return null;
  }
  const id = `${project.name}#${branch}@${world.day}`;
  const crop = {
    id,
    project: project.name,
    branch,
    species: speciesFor(project.name, branch),
    x: spot.x,
    y: spot.y,
    growth: 0,
    ripe: false,
    spent: false,
    plantedDay: world.day,
    lastGrowthDay: world.day,
    commits: 0,
    agentCommits: 0,
    fertilisedEver: false,
    shipVia: null,
  };
  world.crops[id] = crop;
  return crop;
}

function addGrowth(world, project, crop, amount) {
  if (crop.ripe || crop.spent) return;
  let g = amount;
  if (project.moisture <= 0) g *= RULES.growth.droughtMultiplier;
  if (project.fertilised) {
    g *= RULES.growth.fertiliserMultiplier;
    project.fertilised = false;
    crop.fertilisedEver = true;
  }
  const before = stageForGrowth(crop.growth);
  crop.growth = Math.min(RULES.maxGrowthWithoutShip, crop.growth + g);
  crop.lastGrowthDay = world.day;
  const after = stageForGrowth(crop.growth);
  if (after > before && after === 3) {
    note(world, `${project.name}/${crop.branch} is mature — but it needs a ship to ripen.`, 'mature');
  }
}

function addWeed(world, project, reason) {
  const existing = Object.values(world.weeds).filter((w) => w.project === project.name);
  if (existing.length >= RULES.weeds.maxPerPlot) return;
  const rand = dayRng(world.seed, `weed:${project.name}`, world.day);
  const spot = freeTile(world, project, rand);
  if (!spot) return;
  const id = `weed:${project.name}:${spot.x},${spot.y}`;
  if (world.weeds[id]) return;
  world.weeds[id] = {
    id,
    project: project.name,
    x: spot.x,
    y: spot.y,
    kind: Math.floor(rand() * 4),
    day: world.day,
    reason,
  };
}

function clearOneWeed(world, project) {
  const mine = Object.values(world.weeds)
    .filter((w) => w.project === project.name)
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
  if (!mine.length) return false;
  delete world.weeds[mine[0].id];
  world.stats.weedsCleared++;
  return true;
}

function feed(world, kind) {
  for (const a of Object.values(world.livestock)) {
    if (a.kind === kind) a.lastFedDay = world.day;
  }
}

function ripen(world, project, crop, via) {
  if (crop.spent || crop.ripe) return;
  crop.ripe = true;
  crop.shipVia = via;
  crop.growth = RULES.maxGrowthWithoutShip;
  note(world, `${project.name}/${crop.branch} ripened (${via}) — ready to harvest.`, 'ripe');
}

// ---------------------------------------------------------------------------
// derived values
// ---------------------------------------------------------------------------

export function refresh(world) {
  const decay = moistureDecay(world);
  for (const p of Object.values(world.projects)) {
    if (p.finished) {
      p.moisture = RULES.moisture.max;
      continue;
    }
    const days = Math.max(0, world.day - p.lastWaterDay);
    p.moisture = Math.max(0, RULES.moisture.max - decay * days);
  }
}

export function treeStage(project) {
  const stage = Math.floor(project.activeWeeks.length / RULES.tree.activeWeeksPerStage);
  return Math.min(RULES.tree.maxStage, stage);
}

export function cropStage(crop) {
  if (crop.spent) return 5;
  if (crop.ripe) return 4;
  return stageForGrowth(crop.growth);
}

export function isDry(project) {
  return project.moisture < RULES.moisture.dryThreshold;
}

export function harvestYield(crop) {
  let y = RULES.harvest.baseYield;
  if (crop.shipVia && crop.shipVia !== 'merge') y += RULES.harvest.releaseBonus;
  if (crop.fertilisedEver) y += RULES.harvest.fertilisedBonus;
  return y;
}

/** One tending action per day, and only once that day has a real work signal. */
export function canTendToday(world) {
  if (world.tendedOnDay[world.day]) return { ok: false, reason: 'already tended today' };
  if (!world.activeDays.includes(world.day)) {
    return { ok: false, reason: 'no work signal yet today — go and make something' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// the daily step
// ---------------------------------------------------------------------------

export function stepDay(world, day) {
  world.day = day;
  refresh(world);

  // Rain: only on days that follow a completely idle day, never back to back.
  const idleYesterday = !world.activeDays.includes(day - 1);
  const sinceRain = day - world.weather.lastRainDay;
  world.weather.today = 'clear';
  if (idleYesterday && sinceRain >= RULES.rain.minGapDays) {
    const rand = dayRng(world.seed, 'rain', day);
    const active = world.activeDays.filter((d) => d > day - RULES.rain.activeWindowDays).length;
    const chance = Math.min(
      RULES.rain.maxChance,
      RULES.rain.baseChance + RULES.rain.chancePerActiveDay * active
    );
    if (rand() < chance) {
      world.weather.today = 'rain';
      world.weather.lastRainDay = day;
      world.stats.rainDays++;
      let reached = 0;
      for (const p of Object.values(world.projects)) {
        // Grace, not amnesia: rain reaches plots you've actually worked on
        // recently. A long-abandoned project stays dry and keeps fading.
        if (day - p.lastSignalDay > RULES.rain.graceWindowDays) continue;
        p.lastWaterDay = day;
        p.dryDays = 0;
        reached++;
      }
      note(world, `Rain — ${reached} plot${reached === 1 ? '' : 's'} watered for free.`, 'rain');
      refresh(world);
    }
  }

  // Drought weeds.
  for (const p of Object.values(world.projects)) {
    if (p.finished) continue;
    if (p.moisture <= 0) {
      p.dryDays++;
      if (p.dryDays % RULES.weeds.dryDaysPerWeed === 0) addWeed(world, p, 'drought');
    } else {
      p.dryDays = 0;
    }
  }

  // Livestock payout.
  for (const a of Object.values(world.livestock)) {
    const fedRecently = day - a.lastFedDay <= RULES.livestock.feedWindowDays;
    a.producing = fedRecently;
    if (fedRecently) world.seeds += RULES.livestock.seedsPerDay;
  }
}

// ---------------------------------------------------------------------------
// events
// ---------------------------------------------------------------------------

const HANDLERS = {
  'garden.init'(world, e) {
    world.seed = e.seed || world.seed;
  },

  'project.plant'(world, e) {
    ensureProject(world, e.project);
  },

  'project.finish'(world, e) {
    const p = world.projects[e.project];
    if (!p) return;
    p.finished = true;
    p.finishedDay = world.day;
    for (const c of Object.values(world.crops)) if (c.project === p.name) c.spent = true;
    for (const w of Object.values(world.weeds)) if (w.project === p.name) delete world.weeds[w.id];
    note(world, `${p.name} finished. Its tree stands as a monument.`, 'finish');
  },

  'session.start'(world, e) {
    const p = ensureProject(world, e.project);
    if (!p) return;
    water(world, p);
    p.sessions++;
    world.stats.sessions++;
  },

  /** e.tool: 'edit' | 'test'. e.ok is only meaningful for 'test'. */
  'session.tool'(world, e) {
    const p = ensureProject(world, e.project);
    if (!p) return;
    water(world, p);
    if (e.tool === 'edit') {
      p.tendPoints += e.n || 1;
      while (p.tendPoints >= RULES.growth.tendPointsPerGrowth) {
        p.tendPoints -= RULES.growth.tendPointsPerGrowth;
        const crop = latestLiveCrop(world, p.name);
        if (!crop) break;
        addGrowth(world, p, crop, 1);
      }
    } else if (e.tool === 'test' && e.ok) {
      p.fertilised = true;
    }
  },

  'session.end'(world, e) {
    const p = world.projects[e.project];
    if (p) water(world, p);
  },

  commit(world, e) {
    const p = ensureProject(world, e.project);
    if (!p) return;
    const branch = e.branch || 'main';
    water(world, p);
    p.commits++;
    world.stats.commits++;
    p.lastCommitDay = world.day;
    const wk = weekNumber(world.day);
    if (!p.activeWeeks.includes(wk)) p.activeWeeks.push(wk);

    let crop = activeCrop(world, p.name, branch);
    if (!crop) crop = plantCrop(world, p, branch);
    if (crop) {
      crop.commits++;
      if (e.agent) crop.agentCommits++;
      addGrowth(world, p, crop, growthForCommit(e));
    }

    if (clearsWeed(e.subject)) clearOneWeed(world, p);
    const animal = feedsAnimal(e.subject);
    if (animal) feed(world, animal);
  },

  ship(world, e) {
    const p = ensureProject(world, e.project);
    if (!p) return;
    water(world, p);
    p.ships++;
    world.stats.ships++;
    const via = e.via || 'merge';
    const branch = e.branch || 'main';
    let crop = activeCrop(world, p.name, branch);
    if (!crop) {
      // Shipped something with no crop tracking it — plant and immediately ripen.
      crop = plantCrop(world, p, branch);
    }
    if (crop) ripen(world, p, crop, via);
  },

  ci(world, e) {
    const p = ensureProject(world, e.project);
    if (!p) return;
    if (e.ok) feed(world, 'cow');
    else {
      for (let i = 0; i < RULES.weeds.perFailedCi; i++) addWeed(world, p, 'ci');
      note(world, `${p.name}: CI failed — a weed took root.`, 'weed');
    }
  },

  harvest(world, e) {
    if (world.tendedOnDay[world.day]) {
      note(world, 'Already tended today — the ripe crops will keep.', 'blocked');
      return;
    }
    const crop = world.crops[e.cropId] || firstRipe(world, e.project);
    if (!crop || !crop.ripe || crop.spent) return;
    const p = getProject(world, crop.project);
    crop.spent = true;
    crop.harvestedDay = world.day;
    const y = harvestYield(crop);
    world.seeds += y;
    p.harvests++;
    world.stats.harvests++;
    world.harvestsBySpecies[crop.species] = (world.harvestsBySpecies[crop.species] || 0) + 1;
    world.tendedOnDay[world.day] = 'harvest';
    note(world, `Harvested ${crop.species} from ${p.name}/${crop.branch} — +${y} seeds.`, 'harvest');
  },

  'weed.clear'(world, e) {
    const p = world.projects[e.project];
    if (!p) return;
    if (world.tendedOnDay[world.day]) {
      note(world, 'Already tended today.', 'blocked');
      return;
    }
    if (clearOneWeed(world, p)) {
      world.tendedOnDay[world.day] = 'weed';
      note(world, `Cleared a weed on ${p.name}.`, 'tend');
    }
  },

  'shop.buy'(world, e) {
    const cost = shopCost(world, e.item);
    if (cost == null) return;
    if (world.seeds < cost) {
      note(world, `Not enough seeds for ${e.item} (need ${cost}).`, 'blocked');
      return;
    }
    if (!applyPurchase(world, e)) return;
    world.seeds -= cost;
    note(world, `Bought ${e.item}${e.species ? ` (${e.species})` : ''} for ${cost} seeds.`, 'buy');
  },
};

function latestLiveCrop(world, projectName) {
  const live = Object.values(world.crops)
    .filter((c) => c.project === projectName && !c.spent && !c.ripe)
    .sort((a, b) => b.lastGrowthDay - a.lastGrowthDay || a.id.localeCompare(b.id));
  return live[0] || null;
}

function firstRipe(world, projectName) {
  return (
    Object.values(world.crops)
      .filter((c) => c.ripe && !c.spent && (!projectName || c.project === projectName))
      .sort((a, b) => a.plantedDay - b.plantedDay || a.id.localeCompare(b.id))[0] || null
  );
}

export function shopCost(world, item) {
  const s = RULES.shop;
  switch (item) {
    case 'region': return s.region;
    case 'well': return world.structures.well ? null : s.well;
    case 'barn': return world.structures.barn ? null : s.barn;
    case 'fence': return s.fence;
    case 'soil': return s.soil;
    case 'stall': return s.stall;
    case 'hen': return s.hen;
    case 'sheep': return s.sheep;
    case 'cow': return s.cow;
    default: return null;
  }
}

function applyPurchase(world, e) {
  switch (e.item) {
    case 'region': {
      const next = REGIONS.find((r) => !world.unlockedRegions.includes(r.id));
      if (!next) return false;
      world.unlockedRegions.push(next.id);
      return true;
    }
    case 'well':
      world.structures.well = true;
      refresh(world);
      return true;
    case 'barn':
      world.structures.barn = true;
      return true;
    case 'fence':
      world.structures.fences++;
      return true;
    case 'soil': {
      const p = world.projects[e.project];
      if (!p || p.plot.rows >= PLOT_MAX_ROWS) return false;
      p.plot.rows++;
      return true;
    }
    case 'stall': {
      const done = world.harvestsBySpecies[e.species] || 0;
      if (done < RULES.stallHarvestsRequired) return false;
      if (world.structures.stalls[e.species]) return false;
      world.structures.stalls[e.species] = world.day;
      return true;
    }
    case 'hen':
    case 'sheep':
    case 'cow': {
      if (!world.structures.barn) return false;
      const id = `${e.item}:${Object.keys(world.livestock).length}`;
      world.livestock[id] = {
        id,
        kind: e.item,
        boughtDay: world.day,
        lastFedDay: world.day,
        producing: true,
      };
      return true;
    }
    default:
      return false;
  }
}

export function applyEvent(world, event) {
  const h = HANDLERS[event.kind];
  if (!h) throw new Error(`unknown event kind: ${event.kind}`);
  h(world, event);
  refresh(world);
  return world;
}

export const EVENT_KINDS = Object.keys(HANDLERS);
