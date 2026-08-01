/**
 * A synthetic 100-day history, so the proof of concept shows a real farm
 * rather than an empty field.
 *
 * The four projects are chosen to make each mechanic visible at a glance:
 *
 *   vanta       healthy — commits, merges, releases, regular harvests
 *   newsletter  bursty  — quiet most of the week, ships every Sunday
 *   notch       dying   — strong start, abandoned around day 40, greys and weeds
 *   code-garden busy    — heavy recent commits, nothing shipped yet
 *
 * That last one is the whole thesis on screen: a big green plot full of mature
 * crops that will not ripen.
 */

import { rngFrom } from './sim/rng.js';
import { replay } from './sim/replay.js';
import { dayToDate, dayNumber } from './sim/state.js';

const DAY = 86400000;

const FEATURES = [
  'search', 'auth', 'billing', 'export', 'onboarding', 'filters', 'webhooks',
  'dark-mode', 'cache', 'uploads', 'settings', 'digest', 'api-keys', 'sitemap',
];

export function generateDemo({ endDate = new Date(), days = 100, seed = 'demo-v3' } = {}) {
  const rand = rngFrom(seed);
  const endDay = Math.floor(endDate.getTime() / DAY);
  const startDay = endDay - days;
  const at = (day, h = 10, m = 0) =>
    new Date(day * DAY + h * 3600000 + m * 60000).toISOString();

  const events = [{ t: at(startDay, 0), kind: 'garden.init', seed }];
  const pick = (arr) => arr[Math.floor(rand() * arr.length) % arr.length];

  /** Run a branch: commits over several days, then merge (and sometimes tag). */
  function runBranch({ project, day, name, length, tag = false, ciFail = false }) {
    const branch = name;
    for (let i = 0; i < length; i++) {
      const d = day + i;
      if (d > endDay) return;
      const n = 1 + Math.floor(rand() * 3);
      for (let c = 0; c < n; c++) {
        events.push({
          t: at(d, 9 + c * 2, Math.floor(rand() * 59)),
          kind: 'commit',
          project,
          branch,
          subject: `${pick(['feat', 'feat', 'fix', 'refactor', 'test', 'chore'])}: ${pick([
            'wire up', 'tidy', 'handle edge case', 'extract helper', 'cover',
          ])} ${branch}`,
          insertions: 20 + Math.floor(rand() * 400),
          deletions: Math.floor(rand() * 120),
          agent: rand() < 0.6,
        });
      }
      if (rand() < 0.5) {
        events.push({ t: at(d, 8), kind: 'session.start', project });
        events.push({
          t: at(d, 11),
          kind: 'session.tool',
          project,
          tool: 'edit',
          n: 5 + Math.floor(rand() * 30),
        });
        if (rand() < 0.6) {
          events.push({ t: at(d, 12), kind: 'session.tool', project, tool: 'test', ok: rand() < 0.8 });
        }
      }
    }
    const shipDay = Math.min(endDay, day + length);
    if (ciFail) events.push({ t: at(shipDay, 13), kind: 'ci', project, ok: false });
    events.push({
      t: at(shipDay, 16),
      kind: 'ship',
      project,
      branch,
      via: tag ? 'tag' : 'merge',
      ref: tag ? `v0.${Math.floor(rand() * 9)}.0` : undefined,
    });
    events.push({ t: at(shipDay, 17), kind: 'ci', project, ok: true });
  }

  // --- vanta: the healthy one -------------------------------------------
  for (let d = startDay; d < endDay - 2; d += 4 + Math.floor(rand() * 3)) {
    runBranch({
      project: 'vanta',
      day: d,
      name: `${pick(FEATURES)}-${d - startDay}`,
      length: 2 + Math.floor(rand() * 3),
      tag: rand() < 0.3,
      ciFail: rand() < 0.15,
    });
  }

  // --- newsletter: quiet all week, ships on Sundays ----------------------
  for (let d = startDay; d < endDay; d++) {
    if (new Date(d * DAY).getUTCDay() !== 0) continue;
    const branch = `issue-${Math.floor((d - startDay) / 7) + 1}`;
    for (let i = 0; i < 2; i++) {
      events.push({
        t: at(d - 1 - i, 20),
        kind: 'commit',
        project: 'newsletter',
        branch,
        subject: `feat: draft ${branch}`,
        insertions: 300 + Math.floor(rand() * 400),
        deletions: 20,
        agent: rand() < 0.4,
      });
    }
    events.push({ t: at(d, 18), kind: 'ship', project: 'newsletter', branch, via: 'publish' });
  }

  // --- notch: abandoned around day 40 -----------------------------------
  for (let d = startDay; d < startDay + 40; d += 5) {
    runBranch({
      project: 'notch',
      day: d,
      name: `${pick(FEATURES)}-${d - startDay}`,
      length: 2,
      tag: rand() < 0.2,
    });
  }
  events.push({ t: at(startDay + 41, 12), kind: 'ci', project: 'notch', ok: false });

  // --- code-garden: all activity, no output ------------------------------
  for (let d = endDay - 26; d <= endDay; d++) {
    if (rand() < 0.25) continue;
    const branch = `garden-${['sim', 'render', 'signals', 'cli'][Math.floor(rand() * 4)]}`;
    const n = 1 + Math.floor(rand() * 4);
    for (let c = 0; c < n; c++) {
      events.push({
        t: at(d, 19 + Math.floor(rand() * 3), Math.floor(rand() * 59)),
        kind: 'commit',
        project: 'code-garden',
        branch,
        subject: `feat: ${pick(['growth rules', 'tilemap', 'replay', 'hooks', 'scene'])}`,
        insertions: 50 + Math.floor(rand() * 500),
        deletions: Math.floor(rand() * 100),
        agent: true,
      });
    }
    events.push({ t: at(d, 18), kind: 'session.start', project: 'code-garden' });
    events.push({
      t: at(d, 21),
      kind: 'session.tool',
      project: 'code-garden',
      tool: 'edit',
      n: 10 + Math.floor(rand() * 40),
    });
    events.push({ t: at(d, 22), kind: 'session.tool', project: 'code-garden', tool: 'test', ok: true });
  }

  events.sort((a, b) => (a.t < b.t ? -1 : 1));

  // --- tending pass: harvest and shop, one action a day -------------------
  return addTending(events, startDay, endDay, at, rand);
}

/**
 * Replays day by day and inserts the daily tending action plus shop purchases,
 * because what you can afford depends on what you already harvested.
 */
function addTending(events, startDay, endDay, at, rand) {
  const all = [...events];
  const wishlist = ['well', 'barn', 'hen', 'sheep', 'region', 'cow'];

  for (let d = startDay; d <= endDay; d++) {
    const world = replay(all, at(d, 23));

    const ripe = Object.values(world.crops)
      .filter((c) => c.ripe && !c.spent)
      .sort((a, b) => a.plantedDay - b.plantedDay);

    if (!world.tendedOnDay[d]) {
      if (ripe.length && rand() < 0.85) {
        all.push({ t: at(d, 20, 30), kind: 'harvest', project: ripe[0].project, cropId: ripe[0].id });
      } else {
        const weed = Object.values(world.weeds)[0];
        if (weed && rand() < 0.3) {
          all.push({ t: at(d, 20, 30), kind: 'weed.clear', project: weed.project });
        }
      }
    }

    for (const item of wishlist) {
      if (item === 'well' && world.structures.well) continue;
      if (item === 'barn' && world.structures.barn) continue;
      if (item === 'region' && world.unlockedRegions.length > 1) continue;
      if (['hen', 'sheep', 'cow'].includes(item)) {
        if (!world.structures.barn) continue;
        if (Object.values(world.livestock).some((a) => a.kind === item)) continue;
      }
      const cost = { well: 30, barn: 50, hen: 15, sheep: 25, cow: 40, region: 25 }[item];
      if (world.seeds >= cost) {
        all.push({ t: at(d, 21), kind: 'shop.buy', item });
        break;
      }
    }
  }

  all.sort((a, b) => (a.t < b.t ? -1 : 1));
  return all;
}

export { dayNumber, dayToDate };
