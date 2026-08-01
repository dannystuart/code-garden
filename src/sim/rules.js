/**
 * Every tunable number in the game. Balance changes happen here and nowhere
 * else. See docs/MECHANICS.md for the reasoning behind each one.
 */

export const RULES = {
  // ---- growth ---------------------------------------------------------
  /** Growth points needed to reach stages 1, 2, 3. Stage 4 is ship-only. */
  stageThresholds: [0, 1, 3, 6],
  /** A crop cannot exceed stage 3 on commits alone. This is the whole design. */
  maxGrowthWithoutShip: 6,

  growth: {
    commit: 1,
    feat: 2,
    fix: 1,
    bigDiffBonus: 1,
    bigDiffLines: 400,
    /** Hook edit events needed to earn one growth point. */
    tendPointsPerGrowth: 10,
    /** Multiplier applied while a plot is fertilised (a passing test run). */
    fertiliserMultiplier: 2,
    /** Multiplier applied while a plot is bone dry. Halved, never zeroed. */
    droughtMultiplier: 0.5,
  },

  // ---- moisture -------------------------------------------------------
  moisture: {
    max: 100,
    decayPerDay: 20,
    decayPerDayWithWell: 12,
    dryThreshold: 25,
  },

  // ---- rain (grace) ---------------------------------------------------
  rain: {
    baseChance: 0.25,
    /** Extra chance per active day in the trailing window. */
    chancePerActiveDay: 0.05,
    maxChance: 0.75,
    activeWindowDays: 14,
    /** Never two days running. */
    minGapDays: 2,
    /**
     * Rain only reaches plots with a real work signal this recently.
     * Without this, grace becomes amnesia: an abandoned project would be
     * rained on forever and never visibly fade, which is the one thing the
     * garden exists to show you.
     */
    graceWindowDays: 14,
  },

  // ---- weeds ----------------------------------------------------------
  weeds: {
    maxPerPlot: 6,
    dryDaysPerWeed: 3,
    perFailedCi: 1,
    /** Commit types that clear one weed each. */
    clearingTypes: ['fix', 'refactor', 'chore', 'test', 'docs', 'style', 'perf', 'build', 'ci'],
  },

  // ---- economy --------------------------------------------------------
  harvest: {
    baseYield: 3,
    releaseBonus: 2, // shipped via tag/release/deploy rather than a plain merge
    fertilisedBonus: 1,
  },

  shop: {
    soil: 4,
    region: 25,
    well: 30,
    fence: 2,
    barn: 50,
    hen: 15,
    sheep: 25,
    cow: 40,
    stall: 20,
  },

  /** Harvests of a species required before its market stall can be bought. */
  stallHarvestsRequired: 5,

  livestock: {
    /** Fed within this many days => produces. */
    feedWindowDays: 3,
    seedsPerDay: 1,
    kinds: {
      hen: { feeds: ['chore', 'refactor', 'build'] },
      sheep: { feeds: ['docs', 'test'] },
      cow: { feeds: ['ci.pass'] },
    },
  },

  // ---- trees ----------------------------------------------------------
  tree: {
    /** Active weeks (weeks with >=1 commit) per tree stage. */
    activeWeeksPerStage: 2,
    maxStage: 3,
  },
};

/** Conventional-commit type from a subject line, or null. */
export function commitType(subject = '') {
  const m = /^\s*([a-zA-Z]+)(\([^)]*\))?!?:/.exec(subject);
  return m ? m[1].toLowerCase() : null;
}

/** Growth points a commit is worth, before plot multipliers. */
export function growthForCommit({ subject = '', insertions = 0, deletions = 0 } = {}) {
  const type = commitType(subject);
  let g = RULES.growth.commit;
  if (type === 'feat') g = RULES.growth.feat;
  if (insertions + deletions >= RULES.growth.bigDiffLines) g += RULES.growth.bigDiffBonus;
  return g;
}

/** Does this commit clear a weed? */
export function clearsWeed(subject = '') {
  const type = commitType(subject);
  return type != null && RULES.weeds.clearingTypes.includes(type);
}

/** Which animal, if any, does this commit feed? */
export function feedsAnimal(subject = '') {
  const type = commitType(subject);
  if (!type) return null;
  for (const [kind, cfg] of Object.entries(RULES.livestock.kinds)) {
    if (cfg.feeds.includes(type)) return kind;
  }
  return null;
}

/** Visible stage 0-3 for a growth-point total. Stage 4 (ripe) is set by ships. */
export function stageForGrowth(growth) {
  const t = RULES.stageThresholds;
  let stage = 0;
  for (let i = 0; i < t.length; i++) if (growth >= t[i]) stage = i;
  return Math.min(stage, 3);
}
