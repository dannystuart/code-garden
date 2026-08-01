import test from 'node:test';
import assert from 'node:assert/strict';

import { replay, timelapse } from '../src/sim/replay.js';
import { cropStage, treeStage, harvestYield, canTendToday, dayNumber } from '../src/sim/state.js';
import { RULES, commitType, growthForCommit, clearsWeed, feedsAnimal } from '../src/sim/rules.js';
import { validateLog } from '../src/sim/events.js';
import { cropTile, SPECIES_IDS } from '../src/sim/tiles.js';

const DAY = 86400000;
const T0 = Date.parse('2026-01-05T09:00:00.000Z'); // a Monday

const at = (d, h = 9) => new Date(T0 + d * DAY + h * 3600000).toISOString();

const commit = (d, opts = {}) => ({
  t: at(d),
  kind: 'commit',
  project: 'vanta',
  branch: 'feat-x',
  subject: 'feat: thing',
  insertions: 10,
  deletions: 2,
  ...opts,
});

const liveCrops = (w) => Object.values(w.crops).filter((c) => !c.spent);
const cropFor = (w, branch) => Object.values(w.crops).find((c) => c.branch === branch);

// ---------------------------------------------------------------------------

test('replay is deterministic', () => {
  const events = [
    { t: at(0), kind: 'garden.init', seed: 'test' },
    commit(0),
    commit(1),
    { t: at(2), kind: 'ci', project: 'vanta', ok: false },
    commit(9, { subject: 'fix: repair' }),
  ];
  const a = JSON.stringify(replay(events, at(20)));
  const b = JSON.stringify(replay([...events].reverse(), at(20)));
  assert.equal(a, b, 'replay must not depend on input order or run count');
});

test('commits alone cannot ripen a crop — this is the core rule', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let d = 0; d < 20; d++) events.push(commit(d));

  const w = replay(events, at(20));
  const crop = cropFor(w, 'feat-x');

  assert.equal(cropStage(crop), 3, '20 commits should reach mature');
  assert.equal(crop.ripe, false, 'and must stop there');
  assert.equal(w.seeds, 0, 'nothing shipped, so nothing earned');
});

test('a ship ripens the crop and harvest pays out', () => {
  const events = [
    { t: at(0), kind: 'garden.init', seed: 'test' },
    commit(0),
    commit(1),
    { t: at(2), kind: 'ship', project: 'vanta', branch: 'feat-x', via: 'merge' },
  ];
  let w = replay(events, at(2));
  const crop = cropFor(w, 'feat-x');
  assert.equal(crop.ripe, true);
  assert.equal(cropStage(crop), 4);

  events.push({ t: at(2, 10), kind: 'harvest', cropId: crop.id, project: 'vanta' });
  w = replay(events, at(2));
  assert.equal(w.seeds, RULES.harvest.baseYield);
  assert.equal(w.stats.harvests, 1);
  assert.equal(cropStage(Object.values(w.crops)[0]), 5, 'harvested crop becomes a spent bed');
});

test('a tagged release is worth more than a plain merge', () => {
  const base = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];

  const merged = replay(
    [...base, { t: at(1), kind: 'ship', project: 'vanta', branch: 'feat-x', via: 'merge' }],
    at(1)
  );
  const tagged = replay(
    [...base, { t: at(1), kind: 'ship', project: 'vanta', branch: 'feat-x', via: 'tag' }],
    at(1)
  );

  assert.equal(harvestYield(cropFor(merged, 'feat-x')), RULES.harvest.baseYield);
  assert.equal(
    harvestYield(cropFor(tagged, 'feat-x')),
    RULES.harvest.baseYield + RULES.harvest.releaseBonus
  );
});

test('moisture decays, and one commit restores it fully', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];

  const dry = replay(events, at(5));
  assert.equal(dry.projects.vanta.moisture, 0, '5 days at 20/day drains the plot');

  const revived = replay([...events, commit(5)], at(5));
  assert.equal(revived.projects.vanta.moisture, RULES.moisture.max, 'earn-back is immediate');
});

test('nothing ever dies — a bone-dry plot still grows, at half rate', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];
  const w = replay([...events, commit(30, { subject: 'chore: poke' })], at(30));
  const crop = cropFor(w, 'feat-x');
  assert.ok(crop.growth > 0);
  assert.equal(w.projects.vanta.finished, false);
  assert.ok(Object.keys(w.projects).length === 1, 'the project is still there after a month away');
});

test('failing CI grows a weed; a fix commit clears it', () => {
  const events = [
    { t: at(0), kind: 'garden.init', seed: 'test' },
    commit(0),
    { t: at(1), kind: 'ci', project: 'vanta', ok: false },
  ];
  let w = replay(events, at(1));
  assert.equal(Object.keys(w.weeds).length, 1);

  w = replay([...events, commit(1, { subject: 'fix: green again' })], at(1));
  assert.equal(Object.keys(w.weeds).length, 0);
  assert.equal(w.stats.weedsCleared, 1);
});

test('drought grows weeds on a schedule and caps out', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];
  const w = replay(events, at(120));
  const n = Object.keys(w.weeds).length;
  assert.ok(n > 0, 'a neglected plot gets weedy');
  assert.ok(n <= RULES.weeds.maxPerPlot, `weeds capped at ${RULES.weeds.maxPerPlot}, got ${n}`);
});

test('trees advance on active weeks only, and never shrink', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let wk = 0; wk < 8; wk++) events.push(commit(wk * 7));

  const w = replay(events, at(60));
  assert.equal(treeStage(w.projects.vanta), RULES.tree.maxStage, '8 active weeks = full grown');

  // A long silence must not shrink it.
  const later = replay(events, at(400));
  assert.equal(treeStage(later.projects.vanta), RULES.tree.maxStage);
});

test('a project touched twice a year stays a sapling', () => {
  const events = [
    { t: at(0), kind: 'garden.init', seed: 'test' },
    commit(0),
    commit(180),
  ];
  const w = replay(events, at(365));
  assert.equal(treeStage(w.projects.vanta), 1, '2 active weeks = 1 stage');
});

test('rain only falls after an idle day and never two days running', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];
  let rainDays = 0;
  let last = -99;
  for (let d = 1; d <= 60; d++) {
    const w = replay(events, at(d));
    if (w.weather.today === 'rain') {
      rainDays++;
      assert.ok(d - last >= RULES.rain.minGapDays, `rain on ${d} too soon after ${last}`);
      last = d;
    }
  }
  assert.ok(rainDays > 0, 'grace should exist');
});

test('rain waters every plot for free', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];
  for (let d = 1; d <= 40; d++) {
    const w = replay(events, at(d));
    if (w.weather.today === 'rain') {
      assert.equal(w.projects.vanta.moisture, RULES.moisture.max);
      return;
    }
  }
  assert.fail('no rain in 40 idle days');
});

test('the daily tending action is gated on real work', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];

  const idle = replay(events, at(3));
  assert.equal(canTendToday(idle).ok, false, 'cannot play the game instead of working');

  const worked = replay([...events, commit(3)], at(3));
  assert.equal(canTendToday(worked).ok, true);
});

test('one tending action per day', () => {
  const events = [
    { t: at(0), kind: 'garden.init', seed: 'test' },
    commit(0),
    { t: at(0, 10), kind: 'ship', project: 'vanta', branch: 'feat-x', via: 'merge' },
  ];
  const ripe = cropFor(replay(events, at(0)), 'feat-x');
  const w = replay([...events, { t: at(0, 11), kind: 'harvest', cropId: ripe.id }], at(0));
  assert.equal(canTendToday(w).ok, false, 'already tended today');
});

test('session edits water and grow; test runs fertilise', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0)];

  const edits = [...events];
  for (let i = 0; i < RULES.growth.tendPointsPerGrowth; i++) {
    edits.push({ t: at(0, 10), kind: 'session.tool', project: 'vanta', tool: 'edit', n: 1 });
  }
  const w = replay(edits, at(0));
  const withEdits = cropFor(w, 'feat-x').growth;
  const without = cropFor(replay(events, at(0)), 'feat-x').growth;
  assert.equal(withEdits, without + 1, '10 edits = 1 growth point');

  const fertilised = replay(
    [
      ...events,
      { t: at(1, 8), kind: 'session.tool', project: 'vanta', tool: 'test', ok: true },
      commit(1, { subject: 'chore: x' }),
    ],
    at(1)
  );
  const plain = replay([...events, commit(1, { subject: 'chore: x' })], at(1));
  assert.ok(
    cropFor(fertilised, 'feat-x').growth > cropFor(plain, 'feat-x').growth,
    'a passing test run should double the next tick'
  );
});

test('sessions never ripen anything', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let d = 0; d < 30; d++) {
    events.push({ t: at(d), kind: 'session.start', project: 'vanta' });
    for (let i = 0; i < 50; i++) {
      events.push({ t: at(d, 10), kind: 'session.tool', project: 'vanta', tool: 'edit', n: 1 });
    }
  }
  const w = replay(events, at(30));
  assert.equal(liveCrops(w).filter((c) => c.ripe).length, 0);
  assert.equal(w.seeds, 0, 'a month of pairing with an agent, nothing shipped, nothing earned');
});

test('finishing a project is not the same as abandoning it', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let wk = 0; wk < 8; wk++) events.push(commit(wk * 7));

  const abandoned = replay(events, at(200));
  assert.ok(abandoned.projects.vanta.moisture === 0);
  assert.ok(Object.keys(abandoned.weeds).length > 0);

  const finished = replay([...events, { t: at(60), kind: 'project.finish', project: 'vanta' }], at(200));
  assert.equal(finished.projects.vanta.finished, true);
  assert.equal(finished.projects.vanta.moisture, RULES.moisture.max, 'monuments never grey');
  assert.equal(Object.keys(finished.weeds).length, 0);
  assert.equal(treeStage(finished.projects.vanta), RULES.tree.maxStage, 'tree frozen at final size');
});

test('shop: cannot overspend, purchases apply', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let d = 0; d < 12; d++) {
    events.push(commit(d, { branch: `b${d}`, subject: 'feat: x' }));
    events.push({ t: at(d, 10), kind: 'ship', project: 'vanta', branch: `b${d}`, via: 'tag' });
  }
  let w = replay(events, at(12));
  const ripe = Object.values(w.crops).filter((c) => c.ripe && !c.spent);
  assert.ok(ripe.length > 0);

  const withHarvests = [...events];
  ripe.forEach((c, i) => withHarvests.push({ t: at(12 + i, 12), kind: 'harvest', cropId: c.id }));
  w = replay(withHarvests, at(30));
  const banked = w.seeds;
  assert.ok(banked >= RULES.shop.well, `expected enough seeds to shop, got ${banked}`);

  const bought = replay([...withHarvests, { t: at(31), kind: 'shop.buy', item: 'well' }], at(31));
  assert.equal(bought.structures.well, true);
  assert.equal(bought.seeds, banked - RULES.shop.well);

  const broke = replay(
    [{ t: at(0), kind: 'garden.init', seed: 'test' }, commit(0), { t: at(1), kind: 'shop.buy', item: 'barn' }],
    at(1)
  );
  assert.equal(broke.structures.barn, false, 'cannot buy what you have not earned');
  assert.equal(broke.seeds, 0);
});

test('livestock need a barn, and pay out only while fed', () => {
  // Ship and harvest one crop a day: the plot never jams and seeds accrue at
  // the intended pace of one tending action per day.
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let d = 0; d < 20; d++) {
    events.push(commit(d, { branch: `b${d}`, subject: 'feat: x' }));
    events.push({ t: at(d, 10), kind: 'ship', project: 'vanta', branch: `b${d}`, via: 'tag' });
    events.push({ t: at(d, 12), kind: 'harvest', project: 'vanta' });
  }

  const noBarn = replay([...events, { t: at(21), kind: 'shop.buy', item: 'hen' }], at(21));
  assert.equal(Object.keys(noBarn.livestock).length, 0, 'no barn, no animals');

  const withBarn = [
    ...events,
    { t: at(21), kind: 'shop.buy', item: 'barn' },
    { t: at(22), kind: 'shop.buy', item: 'hen' },
  ];
  const bought = replay(withBarn, at(22));
  assert.equal(Object.keys(bought.livestock).length, 1);

  const fed = replay([...withBarn, commit(25, { subject: 'chore: bump deps' })], at(30));
  const starved = replay(withBarn, at(30));
  assert.ok(fed.seeds > starved.seeds, 'a fed hen pays, a neglected one does not');

  const longStarved = replay(withBarn, at(60));
  assert.equal(Object.values(longStarved.livestock)[0].producing, false);
  assert.equal(Object.keys(longStarved.livestock).length, 1, 'but it never dies');
});

test('one tending action a day is enforced by the log, not just the UI', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (const b of ['a', 'b', 'c']) {
    events.push(commit(0, { branch: b }));
    events.push({ t: at(0, 10), kind: 'ship', project: 'vanta', branch: b, via: 'tag' });
  }
  for (let i = 0; i < 3; i++) events.push({ t: at(0, 12 + i), kind: 'harvest', project: 'vanta' });

  const w = replay(events, at(0));
  assert.equal(w.stats.harvests, 1, 'three harvest events on one day still only harvests once');
  assert.equal(Object.values(w.crops).filter((c) => c.ripe && !c.spent).length, 2, 'the rest keep');
});

test('rain is grace, not amnesia — it does not reach an abandoned plot', () => {
  const events = [
    { t: at(0), kind: 'garden.init', seed: 'test' },
    commit(0, { project: 'active' }),
    commit(0, { project: 'stale' }),
  ];
  // `active` keeps getting worked on; `stale` is dropped after day 0.
  for (let d = 1; d <= 60; d++) events.push(commit(d, { project: 'active' }));

  const w = replay(events, at(60));
  assert.equal(w.projects.active.moisture, RULES.moisture.max);
  assert.equal(w.projects.stale.moisture, 0, 'an abandoned plot must visibly fade');
  assert.ok(Object.values(w.weeds).some((x) => x.project === 'stale'));
});

test('rain does reach a plot you worked on last week', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let d = 0; d < 20; d++) events.push(commit(d));
  // Then a short break — a holiday, not an abandonment.
  for (let d = 21; d <= 27; d++) {
    const w = replay(events, at(d));
    if (w.weather.today === 'rain' && d - 19 <= RULES.rain.graceWindowDays) {
      assert.equal(w.projects.vanta.moisture, RULES.moisture.max, 'a holiday is forgiven');
      return;
    }
  }
  assert.fail('expected rain within a week of going idle');
});

test('plots fill up and block planting until tended', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let i = 0; i < 20; i++) events.push(commit(i, { branch: `branch-${i}` }));
  const w = replay(events, at(20));
  const live = liveCrops(w).filter((c) => c.project === 'vanta');
  assert.ok(live.length <= 8, `a 4x2 starting plot holds 8, got ${live.length}`);
  assert.ok(w.journal.some((j) => j.kind === 'blocked'), 'and it says so');
});

test('species assignment is stable for a branch', () => {
  const a = replay([{ t: at(0), kind: 'garden.init', seed: 'x' }, commit(0)], at(0));
  const b = replay([{ t: at(0), kind: 'garden.init', seed: 'x' }, commit(5)], at(5));
  assert.equal(cropFor(a, 'feat-x').species, cropFor(b, 'feat-x').species);
  assert.ok(SPECIES_IDS.includes(cropFor(a, 'feat-x').species));
});

test('timelapse replays every day from the log alone', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let d = 0; d < 30; d++) events.push(commit(d));
  const frames = timelapse(events, at(30));
  assert.equal(frames.length, 31);
  assert.ok(frames[0].world.stats.commits < frames[30].world.stats.commits);
  assert.deepEqual(
    frames.map((f) => f.day),
    frames.map((f) => f.day).sort((x, y) => x - y)
  );
});

test('replaying a prefix matches replaying the whole log up to that date', () => {
  const events = [{ t: at(0), kind: 'garden.init', seed: 'test' }];
  for (let d = 0; d < 25; d++) events.push(commit(d, { branch: d % 3 ? 'feat-x' : 'main' }));

  const prefix = events.filter((e) => Date.parse(e.t) <= Date.parse(at(10, 23)));
  assert.deepEqual(replay(prefix, at(10)).stats, replay(events, at(10)).stats);
});

// ---------------------------------------------------------------------------
// rules helpers
// ---------------------------------------------------------------------------

test('conventional commit parsing', () => {
  assert.equal(commitType('feat: add thing'), 'feat');
  assert.equal(commitType('fix(api)!: repair'), 'fix');
  assert.equal(commitType('just a message'), null);
  assert.equal(growthForCommit({ subject: 'feat: x' }), RULES.growth.feat);
  assert.equal(growthForCommit({ subject: 'nope' }), RULES.growth.commit);
  assert.equal(
    growthForCommit({ subject: 'feat: x', insertions: 500 }),
    RULES.growth.feat + RULES.growth.bigDiffBonus
  );
  assert.ok(clearsWeed('chore: tidy'));
  assert.ok(!clearsWeed('feat: new'));
  assert.equal(feedsAnimal('docs: readme'), 'sheep');
  assert.equal(feedsAnimal('chore: deps'), 'hen');
  assert.equal(feedsAnimal('feat: x'), null);
});

test('every crop stage maps to a real tile', () => {
  for (const id of SPECIES_IDS) {
    assert.equal(cropTile(id, 0), null);
    for (const stage of [1, 2, 3, 4, 5]) {
      const tile = cropTile(id, stage);
      assert.ok(Number.isInteger(tile) && tile >= 0 && tile < 132, `${id}/${stage} -> ${tile}`);
    }
  }
});

test('log validation catches malformed events', () => {
  assert.equal(validateLog([{ t: at(0), kind: 'commit', project: 'x' }]).length, 0);
  assert.ok(validateLog([{ t: 'nope', kind: 'commit', project: 'x' }]).length > 0);
  assert.ok(validateLog([{ t: at(0), kind: 'nonsense' }]).length > 0);
  assert.ok(validateLog([{ t: at(0), kind: 'commit' }]).length > 0, 'commit needs a project');
});

test('day numbers are UTC-stable', () => {
  assert.equal(dayNumber('2026-01-05T00:00:00.000Z'), dayNumber('2026-01-05T23:59:59.000Z'));
  assert.equal(dayNumber('2026-01-06T00:00:00.000Z'), dayNumber('2026-01-05T00:00:00.000Z') + 1);
});
