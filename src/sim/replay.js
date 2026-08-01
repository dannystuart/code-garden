/**
 * replay(events, asOf) is the whole public surface of the simulation.
 *
 * It is a pure function: the same log and the same date always produce the
 * same world. That single property is what buys the timelapse, the tests, and
 * the ability to audit the farm against the log by hand.
 */

import { createWorld, applyEvent, stepDay, refresh, dayNumber, dayToDate } from './state.js';

function byTime(a, b) {
  return a.t < b.t ? -1 : a.t > b.t ? 1 : 0;
}

/**
 * @param {Array} events append-only event log
 * @param {string} asOf ISO timestamp to evaluate the world at
 */
export function replay(events, asOf) {
  const sorted = [...events].sort(byTime);
  const asOfDay = dayNumber(asOf);
  const init = sorted.find((e) => e.kind === 'garden.init');
  const startDay = sorted.length ? dayNumber(sorted[0].t) : asOfDay;

  const world = createWorld(init?.seed || 'code-garden', startDay);
  let cursor = startDay;

  for (const e of sorted) {
    const d = dayNumber(e.t);
    if (d > asOfDay) break;
    while (cursor < d) stepDay(world, ++cursor);
    world.day = d;
    applyEvent(world, e);
  }

  while (cursor < asOfDay) stepDay(world, ++cursor);
  world.day = asOfDay;
  refresh(world);
  return world;
}

/**
 * Daily snapshots from the first event to `asOf`. This is the timelapse — it
 * costs nothing beyond CPU because the log already contains every frame.
 */
export function timelapse(events, asOf, { maxFrames = 400 } = {}) {
  if (!events.length) return [];
  const sorted = [...events].sort(byTime);
  const first = dayNumber(sorted[0].t);
  const last = dayNumber(asOf);
  const total = last - first + 1;
  const stride = Math.max(1, Math.ceil(total / maxFrames));

  const frames = [];
  for (let d = first; d <= last; d += stride) {
    frames.push({ day: d, date: dayToDate(d), world: replay(sorted, `${dayToDate(d)}T23:59:59.000Z`) });
  }
  return frames;
}
