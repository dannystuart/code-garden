# Code Garden — invariants

Read `docs/MECHANICS.md` for the design. This file is the short list of things
that must stay true, so successive agent sessions don't quietly erode them.

## The one rule that matters

**Commits grow a crop to stage 3. Only a ship signal takes it to stage 4.**

Everything else is scaffolding around that. If a change would let activity
alone produce a harvest, it is wrong, however convenient. The whole product is
the visible gap between "busy" and "shipped".

## Architecture

```
src/sim/       pure simulation — no DOM, no fs, no clock, no Math.random
src/signals/   work -> events (git, agent harnesses)
src/render/    scene builder + canvas and ASCII renderers
src/store.js   the only file that touches disk
bin/garden.mjs CLI
hooks/         Claude Code hook entry point
```

Dependency direction is one-way: `sim` knows nothing about `render`, `signals`
or `store`. Keep it that way — it's what makes the whole rule set testable
without pixels, and what lets the browser import the simulation directly with
no build step.

## Hard invariants

1. **The simulation is pure.** No `Date.now()`, no `Math.random()`, no `fs`
   under `src/sim/`. Randomness comes from `dayRng(seed, purpose, day)`.
   Violating this breaks replay, and replay is what gives us the timelapse.

2. **`replay(events, asOf)` is deterministic.** Same log + same date = same
   world, every time, regardless of event order in the array. There is a test
   for this; don't delete it.

3. **The log is append-only.** Never rewrite or delete events to change the
   present. Correct the world by appending, the way you'd correct a ledger.

4. **Every generated event carries a `source`.** That's what makes `garden
   tick` idempotent. A cron job that fires twice must not grow the farm twice.

5. **Time-derived state is recomputed, not accumulated.** Moisture is
   `f(day - lastWaterDay)`, not a counter you decrement. Accumulating drifts
   when a prefix of the log is replayed.

6. **Nothing ever dies.** Plots fade and grow weeds; they never disappear, and
   one commit restores them fully. Animals stop producing; they never starve.
   Decay, don't punish — see the Duolingo note in the brainstorm doc.

7. **Zero tokens in the daily loop.** `tick` and the hooks must never call a
   model. Adding an LLM call to the daily path breaks the core promise.

8. **Hooks must never break a coding session.** `hooks/garden-hook.mjs` catches
   everything and always exits 0. It only ever appends one line to
   `.garden/inbox.jsonl` — never read-modify-write, because hooks fire
   concurrently.

9. **Growth comes from verified signals.** Git, CI, deploys, harness hooks.
   Never anything self-reported, and never a metric that rewards looking busy
   (lines of code, tokens, time in editor).

10. **One tending action per day**, gated on that day having a real work
    signal. Enforced in the reducer, not just the UI, so the log can't cheat it.

## Working with the tile pack

`assets/kenney-tiny-farm` is Kenney's Tiny Farm, **CC0** — free to use, modify
and redistribute, commercially, with no permission and no attribution required.
We credit anyway. There is no licence obstacle to shipping it inside a paid kit.

Two things about this sheet that will bite you if you forget them:

- **There is no seamless grass tile.** 105/106/107 are a three-tile strip with
  hard dark edges and a path stripe. The ground is a flat `#84c669` fill with
  scattered tufts, matching how Kenney's own sample was made.
- **The soil set is furrows, not a blob autotile** — caps and middles, in two
  shades. Dark soil means watered, pale means parched, and moisture is rendered
  through that rather than by desaturating sprites.

`src/sim/tiles.js` is the only place tile indices should appear.

## Commands

```
npm test                      43 tests, no network, no install
node bin/garden.mjs demo      synthetic 100-day history
node bin/garden.mjs render    the farm in the terminal
node bin/garden.mjs serve     the pixel farm at localhost:5173
node bin/garden.mjs tick      read git + hooks, append events
```

## Scope discipline

This is a proof of concept for the mechanics. The recurring risk on this
project, called out in every brainstorm session, is building a productivity
system instead of producing. Before adding a feature, check it against:
**the daily loop must be shorter than a coffee.**

Explicitly out of scope: the dashboard, any public/shared garden (and with it
all auth, privacy and egress work), real-time agent telemetry, sound.
