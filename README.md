# code garden

A small farm that grows from the work you actually ship.

Commits grow your crops. Only shipping ripens them. A field of big, healthy,
unharvestable plants is a month of work that went nowhere — and you can't
un-see it.

> You have five projects and no idea which ones are dying.
> This shows you every morning in one glance.

![the garden](docs/garden.png)

## Try it

No install, no dependencies, no build step. Node 20+.

```bash
node bin/garden.mjs demo     # generate a synthetic 100-day history
node bin/garden.mjs render   # draw it in the terminal
node bin/garden.mjs serve    # or open the pixel farm at localhost:5173
npm test                     # 43 tests
```

The demo farm has four plots, chosen to show every mechanic at once:

| Plot | What it looks like | What it means |
|---|---|---|
| `vanta` | dark watered soil, steady harvests | healthy |
| `notch` | pale parched soil, choked with dead branches | abandoned six weeks ago |
| `newsletter` | drying, but shipping weekly | bursty but alive |
| `code-garden` | lush, four fully-grown crops, nothing ripe | **all activity, no output** |

## How it works

Three plant classes on three timescales:

- **Crops** are units of work — one per branch. Days to weeks.
- **Trees** are projects. They advance one stage per two *active weeks* and
  can't be bought, rushed or faked. Months.
- **Livestock** are maintenance obligations. They need feeding — `chore:`
  commits feed the hen, `docs:`/`test:` the sheep, green CI the cow — and pay
  out seeds while fed. They never die.

**Growth is not ripeness.** Commits take a crop to stage 3 and stop. Only a
merge, tag, release or deploy reaches stage 4, and only stage 4 can be
harvested. Harvest pays seeds; seeds buy land. Your farm's size is a map of
everything you have ever finished.

**Weeds are debt.** A failing CI run or a plot left dry grows debris that
occupies ground you could be planting in. The only things that clear it are
`fix` / `refactor` / `chore` / `test` / `docs` commits — so the unglamorous
work is the work that gets your space back.

**Decay, don't punish.** Plots fade and grow weedy; nothing dies, and one
commit restores a plot fully. Rain falls on idle days and waters everything for
free — but only plots you've touched in the last fortnight, so a holiday is
forgiven while a genuinely abandoned project keeps fading.

Full design, including the complete signal table: **[docs/MECHANICS.md](docs/MECHANICS.md)**.

## Wiring it to your work

```bash
node bin/garden.mjs install-hooks   # Claude Code
node bin/garden.mjs tick            # read git + the hook inbox; cron this
```

Hooks water the garden as you work: a session start waters the plot, edits
count toward growth, a passing test run fertilises it. Git supplies the rest.
Nothing calls a model — **the daily loop costs zero tokens by construction.**

Any harness can feed it:

```bash
echo '{"kind":"session.start","project":"vanta"}' | node bin/garden.mjs ingest
```

## Determinism

`garden.json` is an append-only event log, and `replay(events, asOf)` is a pure
function of it. Same log, same date, same farm — always. That's what makes the
timelapse free (replay day by day from day one), the rules testable without
pixels, and the farm auditable against the log by hand.

## Credits

Art: [Kenney](https://kenney.nl) — *Tiny Farm*, CC0. Free to use, modify and
redistribute, commercially, with no permission required. Credited voluntarily,
because Kenney is a treasure.
