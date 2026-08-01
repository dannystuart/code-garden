# Code Garden — Game Mechanics

> You have five projects and no idea which ones are dying.
> This shows you every morning in one glance.

A farm that you do not play. You *work*, and the farm reacts. The only thing
you do inside the game is a sixty-second tending round once a day.

Everything below is implemented in `src/sim/`. Numbers live in one place —
`src/sim/rules.js` — so balance is a config change, not a rewrite.

---

## 1. The three things that grow

The Kenney Tiny Farm sheet gives us six crop species, four tree sprites and
three animals. Those three asset classes map cleanly onto three genuinely
different timescales of a builder's work, which is why the farm reads as
information rather than decoration.

| Class | Represents | Timescale | Bought? |
|---|---|---|---|
| **Crop** | A unit of work in flight — a branch, a feature, a task | Days to weeks | Yes, with seeds |
| **Tree** | A project / repo | Months | **Never.** Only time + consistency |
| **Livestock** | A recurring maintenance obligation | Forever | Yes, with seeds |

One project = one **plot**: a tree, a patch of tilled soil, and whatever is
growing in it. Five projects, five plots. The plot is the unit of diagnosis.

### Crops

A crop is planted when work starts on something and harvested when that thing
ships. Species is assigned deterministically by hashing the branch name, so the
same branch is always the same vegetable — carrots are carrots forever.

### Trees

The tree is the project itself, and it is the only thing in the garden that
cannot be bought, rushed, or faked. It advances one stage per two *active
weeks* (a week containing at least one commit). Sapling → small → medium →
large takes six active weeks minimum.

Gaps do not reset it — a tree never shrinks. But an inactive week simply
doesn't count, so a project you touch twice a year stays a sapling for years.
The tree is the honest long-run record.

### Livestock

Animals are the answer to "what represents work that is never *done*". They
don't grow. They need feeding, and they produce a small trickle of seeds when
fed.

| Animal | Obligation | Fed by |
|---|---|---|
| Hen | Dependency & chore hygiene | `chore:` commits |
| Sheep | Docs & tests | `docs:` / `test:` commits |
| Cow | CI health | a passing CI run |

Fed within 3 days → produces 1 seed/day. Unfed → produces nothing and the
sprite desaturates. **An animal never dies and never punishes you.** It just
stops paying out, which is exactly what neglected maintenance actually does.

---

## 2. The central mechanic: growth is not ripeness

This is the whole design. Everything else is scaffolding around it.

```
  stage 1        stage 2        stage 3            stage 4
  sprout   ──▶   growing  ──▶   MATURE      ──╳──▶ RIPE
    └───── commits ─────────────┘                    ▲
                                                     │
                          a ship signal, and nothing else
```

**Commits grow a crop to stage 3 and stop there.** No amount of committing
will ripen it. Only a *ship* signal — a merge to the default branch, a tag, a
release, a successful deploy, a published post — moves stage 3 to stage 4.

Only stage 4 can be harvested. Only harvest yields seeds. Only seeds buy land.

So a field of big, healthy, mature, unripe crops is a picture of a month of
work that shipped nothing. You cannot un-see it, and no amount of commit
volume papers over it. This is the doc's "activity masquerading as output"
turned into a rule the simulation enforces rather than a metric you're asked
to interpret.

The corollary matters just as much: a plot with one small ripe crop beats a
plot with eight mature ones.

---

## 3. Moisture — the decay model

Every plot has `moisture`, 0–100.

- Any signal on that project sets it to **100**
- It drops **20/day** (12/day once you've built the Well)
- Below **25** the plot renders desaturated and drifting grey
- At **0**, growth points are **halved** — never zeroed

Nothing dies. Ever. The doc's "decay, don't punish" is enforced by making the
worst case *slow*, not *fatal*: an abandoned plot greys out and gets weedy, and
a single commit brings it straight back to full colour. Earn-back, not loss.

**Rain is the grace mechanic.** On a day with zero signals across the entire
garden, rain has a chance to fall and water plots back to 100. It is weighted
by how consistent you've been recently — so a good run buys you a holiday — and
it never falls two days running.

**Rain is grace, not amnesia.** It only reaches plots with a real work signal
in the last **14 days**. This turned out to be load-bearing: without the
window, rain waters abandoned projects forever and they never visibly fade,
which destroys the one thing the garden exists to show you. A holiday is
forgiven; a project you dropped six weeks ago keeps drying out. The
distinction is why `lastSignalDay` (work only) and `lastWaterDay` (includes
rain) are tracked separately in the state.

Weather is rendered as a code-drawn overlay. This pack has no weather sprites,
so rain is tint + particles, not art.

**Moisture is rendered in the soil itself.** The tile pack ships tilled soil in
two shades, and dark-means-watered is the convention Stardew already taught
everyone. A dry plot draws in pale, parched furrows rather than a desaturated
version of a wet one — the art carries the information, not a filter.

---

## 4. Weeds — debt takes up space

Weeds are the mechanic that makes unglamorous work worth doing.

**Spawn:** one weed per failing CI run; one weed per 3 consecutive days at zero
moisture. Capped at 6 per plot.

**Cost:** a weed occupies a soil tile. You cannot plant there. Debt literally
consumes the ground you'd otherwise grow in.

**Clearing:** one weed per `fix` / `refactor` / `chore` / `test` / `docs`
commit. That's the entire point — the commit types that grow nothing are the
only ones that clear the ground, so the boring work has a visible payoff
instead of being invisible.

Rendered strictly from *dead* debris — bare branches, a stump, a rock pile —
and never a green tuft, because the background decoration uses tufts. If debt
can be mistaken for scenery, the plot stops being readable at a glance.

---

## 5. Seeds, the shop, and building something

**One currency: Seeds.** You get them by shipping, and you spend them on more
capacity to ship. `ship → seeds → plant more → ship` is the compounding loop a
builder is already in; the farm just makes it visible.

**Harvest yield:** 3 seeds, +2 if the ship was a tag or release (rather than a
plain merge), +1 if the crop was fertilised. Plus 1 seed/day per fed animal.

| Shop item | Cost | Effect |
|---|---|---|
| Soil | 4 | +1 furrow row on a plot (starts at 2 rows, max 4) |
| **Region** | 25 | Unlock the next area of land |
| Well | 30 | Moisture decay 20/day → 12/day |
| Fence | 2 | Cosmetic plot boundary |
| Barn | 50 | Required before any livestock |
| Hen / Sheep / Cow | 15 / 25 / 40 | A maintenance obligation that pays out |
| Market stall | 20 | Per-species trophy; needs 5 harvests of that species |

**Land expansion is the long game.** The map is four regions of 12×8, only the
first unlocked, the rest shaded woodland. Each region holds two plots, so eight
projects fit. Regions unlock only by spending seeds, and seeds only come from
shipping. Your farm's physical size is therefore a literal map of everything
you have ever finished — the thing that survives a broken streak, and the thing
that makes month six feel different from week one.

A plot is 4 furrows wide and starts 2 rows deep, so it holds 8 crops. Fill it
and planting blocks until you harvest or clear a weed — capacity pressure is
what stops a plot becoming an infinite parking lot of unfinished branches.

---

## 6. When a project ends

The doc asked what happens when a project is genuinely finished rather than
abandoned. They must not look the same, or finishing is punished.

- **Abandoned** — no signals. Greys, weeds up, tree stops advancing. Fully
  recoverable at any time by one commit.
- **Finished** — explicitly retired via `garden finish <project>`. The plot is
  cleared to grass, the tree is **frozen at its final stage and immune to
  decay forever**, and it gets a market stall. A permanent monument.

Finishing things makes your farm more beautiful. Abandoning them makes it
greyer. That asymmetry is deliberate.

---

## 7. What your work does — the signal table

This is the contract. Everything is derived from things you already do; nothing
is self-reported, and nothing costs a token.

### From git (read by the daily tick, zero tokens)

| Signal | Detection | Effect |
|---|---|---|
| Commit | `git log` | +1 growth on the active crop |
| `feat:` commit | conventional-commit subject | +2 growth |
| `fix:` commit | subject | +1 growth, clears 1 weed |
| `refactor:` / `chore:` | subject | clears 1 weed, feeds the hen |
| `test:` / `docs:` | subject | clears 1 weed, feeds the sheep |
| Large diff (>400 lines) | `--shortstat` | +1 bonus growth, capped once/day |
| `Co-Authored-By: Claude` | commit trailer | tags the crop agent-grown (tracked, not scored) |
| New branch | first commit on a ref | **plants a crop** |
| Merge to default branch | `git log --merges` | **ripens** the crop → stage 4 |
| Tag / release | `git tag` | **ripens**, +2 harvest yield |
| First commit in a new repo | tick config | offers to **plant a tree** (new project) |

### From Claude Code / Codex (hooks, zero tokens)

| Harness event | Hook | Effect |
|---|---|---|
| Session starts in a project | `SessionStart` | moisture → 100; plot marked tended |
| File edited or written | `PostToolUse` on `Edit\|Write\|MultiEdit` | +1 tend point (10 points = +1 growth) |
| Test command run and passed | `PostToolUse` on `Bash`, exit 0, test-shaped command | **fertilises** the plot — next growth tick counts double |
| Test command failed | same, non-zero exit | no penalty; recorded for the weekly view |
| Session ends | `SessionEnd` | records duration + edit/test counts |

Sessions water and fertilise; they never ripen. You can pair with an agent all
week and, if nothing merges, nothing ripens. That is the intended reading.

### From CI / deploys (optional, GitHub Actions)

| Signal | Effect |
|---|---|
| Deploy succeeded | **ripens** the crop, +2 yield |
| CI run passed | feeds the cow |
| CI run failed | +1 weed on that plot |

### Deliberately *not* signals

Lines of code, tokens burned, session duration, time-in-editor, number of
prompts. All of them reward looking busy, which is the exact failure the garden
exists to expose.

---

## 8. Wiring it up

Every harness path funnels into one generic entry point, so no mechanic depends
on the internals of any particular tool:

```
echo '{"kind":"session.start","project":"vanta"}' | node bin/garden.mjs ingest
```

Claude Code hooks call that directly. Install with `node bin/garden.mjs install-hooks`,
which writes to `.claude/settings.json`:

```jsonc
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command",
      "command": "node .../hooks/garden-hook.mjs session.start" }] }],
    "PostToolUse": [{ "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command",
      "command": "node .../hooks/garden-hook.mjs tool.edit" }] }],
    "PostToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command",
      "command": "node .../hooks/garden-hook.mjs tool.bash" }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command",
      "command": "node .../hooks/garden-hook.mjs session.end" }] }]
  }
}
```

The hook script reads the harness's JSON payload on stdin, extracts `cwd` /
`tool_name` / `tool_input`, and appends one line to `garden.json`. It never
calls a model, never blocks, and exits 0 unconditionally — a broken garden must
never break someone's coding session.

**Codex** exposes session logs and a notify hook rather than the same event
names. The adapter for it is a thin translation into the same `ingest` calls;
the shape is stubbed in `src/signals/harness.js` and marked for verification
against a live Codex install. Nothing in the simulation depends on getting
Codex's specifics right.

---

## 9. The daily loop

**Shorter than a coffee.** Every feature gets tested against that sentence.

1. Overnight: a cron job runs `garden tick` — reads git, appends events, pushes.
   Zero tokens, no LLM.
2. Morning: you open the garden. The state of the farm *is* the standup.
3. You get **one tending action per day**, unlocked only once that day has a
   real work signal behind it: **harvest**, **clear a weed**, or **plant**.
4. Done. Sixty seconds.

The daily action is deliberately singular. It is a ritual, not a session — and
gating it behind a real signal means the game cannot be played instead of
working, which is the failure mode a productivity toy has to design against.

Both halves of that rule are enforced in the **reducer**, not the UI, so a
hand-edited log can't buy its way around them. Ship five things in a day and
you collect one; the rest keep, ripe, until tomorrow. That paces the game, and
a few crops waiting for you is a much better reason to open it in the morning
than a notification is.

---

## 10. Determinism

`garden.json` is an append-only event log. `replay(events, asOf)` is a pure
function: same log + same date → same world, always. There is no hidden state,
no mutable save file, and no clock read inside the simulation.

That buys three things for free:

- **Timelapse.** Replay day by day from day one. That's the share mechanic.
- **Testability.** The whole rule set is unit-testable with no rendering.
- **Trust.** You can read the log and check the farm isn't lying to you.

Randomness (rain, weed placement, tile jitter) comes from a seeded PRNG keyed
on the world seed plus the day, so it is stable across replays.

---

## 11. Scope — what this PoC is and isn't

**In:** the simulation, the signal adapters, the git tick, Claude Code hooks,
a browser renderer, a terminal renderer, timelapse replay.

**One deliberate departure from the brainstorm doc:** it locked in Phaser 3;
this renders with plain canvas2d. For a proof of concept a tile grid with
stage-swap sprites is ~150 lines, and going dependency-free means the whole
thing runs with no install and no build step — which matters more right now
than a camera or tweened growth. `buildScene()` is the seam: both renderers
consume a draw list, so moving to Phaser later touches one file. Worth
revisiting the moment we want animation or a camera.

**Out, on purpose:** the dashboard; any public/shared garden (and therefore all
auth, privacy and egress concerns); real-time agent telemetry; the shop UI
beyond a CLI; sound; animation beyond stage swaps.

**Open, and genuinely undecided:**

1. Is one crop per *branch* right, or should it be per issue/PR? Branch is
   implemented because it's the only one that works with zero configuration.
2. Should agent-grown commits look different from hand-written ones? The data
   is captured either way. Rendering it is a values question, not a technical one.
3. Seasons mapped to real calendar quarters — cheap to add, but the pack has no
   seasonal variants, so it's a tint. Worth it or twee?
4. Does the tending action need to be *interactive* (click the plant) or is a
   CLI command enough to feel like a ritual?

**Resolved by having the assets in hand:** the licence question is dead. Kenney
Tiny Farm is CC0 — usable, modifiable and redistributable in a paid starter kit
with no permission needed and no attribution required (we credit anyway).

---

## 12. The seven open questions, answered

These are §4.12 of the brainstorm doc. Each is now a decision with a reason,
implemented in this PoC. Reopen any of them, but reopen them deliberately.

**1. Which weather model?** *Rain as grace, with a 14-day reach.* Option 1 from
the doc, plus a constraint the doc didn't anticipate: unrestricted rain waters
abandoned plots forever and erases Pain 1. Seasons (option 3) are deferred —
the pack has no seasonal variants, so it's a tint, and a tint is not worth
spending the daily-loop budget on yet. Option 4, weather-as-telling-off, is
rejected outright: it's the punishment model wearing a hat.

**2. Do animals earn a place?** *Yes — as maintenance obligations.* They're the
only good answer to "what represents work that is never finished". Plants
finish; chores don't. Feeding is by commit type, they pay a trickle while fed,
and they never die. This is the doc's open question closed in the affirmative.

**3. What is the harvest currency, and what does the shop sell?** *One currency:
Seeds. Both.* One currency, not two — the `ship → seeds → plant more → ship`
loop is the compounding loop a builder is already in, and a second currency
would only add bookkeeping. The shop sells capacity (land, plot rows, the well,
the barn), obligations (animals) and trophies (market stalls).

**4. How does a new project get planted?** *Auto-detected, on first signal.* Any
commit or session in an unknown project plants a plot if there's a free slot,
and says so in the journal if there isn't. Requiring a manual step means the
garden is wrong by default every time you start something, which is exactly
when you're least likely to go and fix it.

**5. Finished vs abandoned?** *Finished is a monument; abandoned just fades.*
`garden finish <project>` clears the plot, freezes the tree at its final size,
and makes it permanently immune to decay. Finishing things makes your farm more
beautiful. Abandoning them makes it greyer. If those looked the same, the
garden would quietly punish you for completing work.

**6. Does the public plot ship in v1?** *No.* It's the only feature that drags
in auth, privacy, other people's data and Vercel egress — the exact bill you've
already paid once on Materials. The timelapse export is the share mechanic and
it needs none of that. Revisit once the thing survives your own use for a month.

**7. Naming.** *Deferred, `code-garden` as the working name* — it's the repo
name and it's honest. The trademark check on "vibegarden" is still worth doing
before anyone gets attached, but naming is cheap to change and shouldn't block
the build.
