# Performance

This is a real-time game that has to hold a frame on a phone and look like
itself on a desktop. Two hot paths dominate, the scaling ceiling is
architectural rather than micro, and **the most expensive mistake available is
measuring badly** — three of the numbers in this document's history were taken
in an unfocused window, on a degraded adapter, or across a reload, and every
one of them pointed the wrong way.

So this document is in four parts: what a machine is allowed to spend, how the
game decides what to spend it on, how to measure honestly, and what is known.

---

## 1. The budgets

A frame at 60 Hz is 16.6 ms and the sim and the render share one thread. These
name who may spend what, so a regression has an owner and "is this too
expensive?" has an answer before a pull request rather than after a report.

| class | sim (60 Hz) | rig + avatars + view CPU | GPU | boot to first frame | resident |
|---|---|---|---|---|---|
| phone | ≤ 5 ms | ≤ 3 ms | ≤ 7 ms at LOW | ≤ 6 s on 4G | ≤ 600 MB |
| tablet | ≤ 6 | ≤ 3 | ≤ 8 at MEDIUM | ≤ 6 s | ≤ 900 MB |
| laptop (integrated) | ≤ 7 | ≤ 3 | ≤ 8 at MEDIUM | ≤ 4 s | — |
| desktop (discrete) | ≤ 7 | ≤ 3 | ≤ 6 at HIGH, 1440p | ≤ 3 s | — |

**These are targets to argue with, not measurements.** They were set when the
device tiers landed ([ADR 0116](decisions/0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md))
and no handheld has been measured against them. Move one when a real device
disagrees; do not quietly exceed it.

Three standing rules underneath them:

- **Render rate is a player setting, and it defaults to 60.** Settings →
  Graphics → Frame Rate gates how often the loop draws at all
  ([ADR 0043](decisions/0043-the-frame-rate-is-a-players-choice.md)); the
  ladder is 30 / 60 / 90 / 120 / 144 / Display. It changes nothing below —
  `dt` accumulates across refused callbacks, so the sim steps the same ticks
  either way — but **the frame rate a player sees is not evidence about the
  frame's cost** unless the cap is off. Two consequences worth carrying: a cap
  that is not an integer divisor of the panel's refresh cannot be evenly paced
  (60 on 144 Hz alternates 13.9 and 20.8 ms gaps at an exact 60 average), and
  `input.pump` runs once per DRAWN frame.
- **Sim: 60 Hz fixed tick.** Every entity's `onTick` plus one Rapier step must
  fit in ~16.6 ms, and the *server* runs the sim too. Per-tick work is
  multiplied by entity count and, on the hub, by client count.
- **Render: per frame, per rig.** `rig.ts`'s `pose()` runs for every visible
  character every frame. Arm IK, chest-frame builds and probe raycasts here
  are the render hot path.

---

## 2. What the game decides for itself

Four systems, and they answer four different questions. Confusing them is how
you end up with two things owning one number.

### The device profile — *what machine is this?*

`packages/client/src/device.ts`, [ADR 0116](decisions/0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md).
A pure classifier over adapter info, screen size, cores, memory and WebGPU
compatibility mode, producing a class (phone / tablet / laptop / desktop) and
a GPU tier (0 software … 3 discrete). Asked **once**, at the door.

It picks defaults for a machine that has never chosen, as the **fallback** of
every boot reader — so a player's own pick outranks it forever and a better
classifier reaches every unset machine with no migration. `?device=phone&gpu=1`
forces it for one tab; `?gfx=auto` forgets a stored pick so detection applies
again.

### The pixel budget — *what does this tier cost?*

`Quality.maxPixels`, the same ADR. A tier states its cost in megapixels of
drawing buffer, so a preset means the same thing on a phone, a 1080p desktop
and a 5K display. `pixelRatio` survives beside it as the *legibility* bound —
the UI shares the buffer — and `bufferScale` takes the smaller.

The drawing buffer has exactly **one owner** (content's `applyResolution`) and
three inputs: the tier's budget, the player's Resolution row, and the
governor's factor.

### The load governor — *is the CPU behind?*

`render/governor.ts`. Two levels, engaging after ~0.3 s of sustained overload
and releasing after ~4 s of headroom — a hitch during the release costs it a
half-second, not the whole four, or a shed level was never released on a
machine that hitched every few seconds. Halves the pose sample rate and the
hero-avatar budget; the player's own body is exempt. It reads sim + rig +
avatars, the work it can shed; the render submit is not in its budget.

### The resolution governor — *is the GPU behind?*

The same file, [ADR 0117](decisions/0117-resolution-is-a-governor-and-it-only-ever-repairs.md).
Steps the drawing buffer down a discrete ladder under sustained overload and
gives it back slowly. **It only ever repairs** — it can never sharpen past
what the tier and the player asked for.

It works without `timestamp-query`, which most phones lack: a frame that
misses its budget while the CPU half is comfortably clear can only be late for
one reason. It refuses to read a capped loop or an unfocused window, and
re-arms whenever something else changes the buffer.

---

## 3. Measuring, and the four ways it lies

### The instrument for a human: the dev panel

Press ` for it. It leads with **real GPU frame time** (`X.XX ms gpu`, via
WebGPU timestamp-query where the adapter has it) and names the graphics tier
beside it, because a perf number without its preset means nothing. Since the
device work it also names:

- **the machine** — class, GPU tier, and the adapter's own description. A
  mis-classified device has no other symptom than a preset somebody did not
  expect, and a bug report has to be able to contain that line.
- **the drawing buffer** in device pixels. A tier states a pixel budget now,
  so two machines on the same preset legitimately draw different amounts and a
  millisecond without its buffer is not comparable to anybody else's.
- **`dyn 0.80×`** whenever the resolution governor is repairing. A `gpuMs`
  taken then is a reading of what the frame was *allowed* to cost.
- **`render`** — the submit, measured around `view.render()`. It is three's
  per-object CPU across every pass, and at horde 100 it is the largest row
  (§4, "The frame's CPU"). Until it had a row, an 18 ms frame showed 6 ms of
  CPU and the difference was read as GPU.
- **`p99`, and `N/min hitch` beside it** — the pair SMOOTHNESS is defined on
  ([ADR 0124](decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md)).
  The timings above are EMA-smoothed, which is right for "what is this frame
  costing" and useless for "does it ever stop": a 120 ms frame is a bump in a
  mean and then it is gone. `p99` is the 99th-percentile frame of the last
  ~4 s, so a RUN of long frames shows there; one stall shows in the counter
  beside it, which is frames that overran both 25 ms and 2.5× the running
  median. The panel could not say either until these two rows existed.
- **`faults`, in the threat ink, and only when it is not zero** — frames
  dropped to a throw plus GPU device errors, the two ways a frame comes back
  BLACK and then says nothing more about it ([ADR 0124](decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md)'s
  addendum). It is not a performance number and it is the first thing to read
  when somebody reports a flicker: a number here that is not zero is the whole
  diagnosis, and it is what found the second of the two black-frame bugs in
  [ADR 0125](decisions/0125-a-frame-is-never-one-bad-pixel-from-black.md).
  `__schizo.faults()` names the distinct ones.

Below that: draw calls, entity and body counts, tick, `sim×N`, the camera and
the net block. `pointer: UNLOCKED` is a bug detector rather than a statistic.

### The instrument for a stall: the hitch log

`?hitch` prints one line per hitch as it happens, and `__schizo.hitches.all()`
holds the last 64 of them whether or not the flag is on. Each carries the
DELTAS across the frame that stalled — pipelines and shader programs created,
geometries, textures, entities, bodies — plus the sim's tick count, both
governors and the JS heap. That is what turns "it drops and comes back" into a
cause:

| what the event says | what it means |
|---|---|
| `pipelines +N` | a material was drawn for the first time — the warm missed it ([ADR 0124](decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md)) |
| `geometries +N` / `textures +N` | an allocation: a pool doubling, a model parsed, a target resized |
| `entities +N` / `bodies +N` | a spawn burst — a wave arriving |
| `dyn 0.90×` changed | the resolution governor stepped, and the step reallocates every buffer-sized target |
| nothing moved | nothing was CREATED — which is not the same as nothing happening; see `?texlog` below |

Both readouts reset on a tier change, because the frames after one are
legitimately long and the median before it described a different machine.

### The instrument for "nothing moved": the texture upload log

`nothing moved` is the hitch log's weakest line, because its counters count
CREATION. A texture that already exists and is uploaded AGAIN — every frame —
costs a full `copyExternalImageToTexture` and moves no counter at all, so the
frame reads as a GC and is not one. A DevTools trace of this game put **52 % of
the time inside its stalled frames** in exactly that.

`?texlog` names it. It wraps `Textures.updateTexture` — the one place three
decides to send a texture — and re-derives three's own early-out, so a call
that does no work is not reported as one that does. On every hitch it prints
the worst textures **of the window since the last report** (boot uploads four
hundred textures once each; leaving those in the totals would bury the one
uploading every frame), and for the worst it prints the game-side stack that
set `needsUpdate` on it. Two causes, counted apart because they are not fixed
in the same place:

| the log says | what it means |
|---|---|
| `dirtied N×` with a stack | a repaint. Fix it at the line in the stack — usually a `rev` keyed on a number that moves every frame |
| `cold` | the backend copy was gone: the texture is being destroyed and rebuilt. Look for churn, not for a painter |

Off unless the flag is in the URL, and it reports rather than throws if a three
upgrade renames the private it reads.

### The instrument for "is it that thing?": the bisect flags

Naming a cost is one way in; REMOVING it is the other, and it needs no
instrument to read. Two things the frame draws can be turned off from the URL:

| flag | what stops | what does NOT stop |
|---|---|---|
| `?trees=off` | every tree is drawn as an empty scene, so nothing is folded into a scenery batch | the trees still EXIST — placed, collidable, shot at, in the sim |
| `?water=off` | the surfaces, and with them the planar reflection pass, the spray, the fish and the leaves | the sim's liquid volumes — a body still floats, swims and drowns in water nobody can see |
| `?reflect=off` | the planar reflection PASS only — the scene rendered again from under the plane | the water itself, which still draws through the FULL graph |
| `?reflect=on` | nothing — it PUTS the reflection back, over a tier that no longer asks for it | — |

Both are **render only**, and that is what makes them worth trusting: each
changes exactly one thing, so a frame time that does not move has told you
something. `content/world/scatter.ts` has no `.view.ts` suffix because it is
in the determinism domain — gating a tree's SPAWN there would move the CONTENT
stamp, desync multiplayer and delete the trunk colliders as well, and an A/B
that changed three things at once would not be an A/B.

Two rules they follow, both the opposite of the settings flags above:

- **Only the word `off` turns a thing off.** `?water=0`, `?water=false` and a
  bare `?water` all still draw. An experiment that silently ran A twice is
  worse than one that refuses.
- **Nothing is written to the profile.** `?gfx`, `?res`, `?grass` and `?mood`
  write through on purpose, so a sweep's override survives the reloads a sweep
  does. A bisect flag must not: it answers one question in one session, and a
  persisted answer is a tab that keeps running the experiment for every session
  after, with the pool invisible and nobody remembering why.

**The planar reflection is OFF at every tier today, and that is a retreat.**
It shipped on at HIGH and it stalled the frame: a reported "giant lag spike,
constantly, while turning and moving; standing still is fine" was bisected to
exactly this pass — `?water=off` removed the hitch and `?reflect=off` removed
it too, which clears the surface's shading and leaves the pass alone holding
it. `Quality.waterReflect` is false everywhere until the stall is understood,
so **`?reflect=on` is the only way to wear it** — and that direction exists
because a feature nobody can switch back on is a feature nobody will fix. The
open question is the SHAPE: an extra pass should read as steady cost, and this
read as a periodic multi-hundred-millisecond stall (PLAN §2.10).

**Water is two costs, so it has two flags.** The surface is fragment work over
the pixels the water covers. The reflection is a PASS — the scene rendered
again from a virtual camera under the plane, the ground and every grown tree
(`REFLECT_LAYER`), a second render list and a second set of draws into a
quarter-buffer half-float target, and it is worn only on the top tier. So the
bisect is two steps, not one: if `?water=off` cures a stall, `?reflect=off`
says which half did it. `?reflect=off` needs no machinery of its own — the
tier already wears the planar graph only when `Quality.waterReflect` asks, and
both the per-frame reflector drive and its warm key off that same choice.

`?water=off` is deliberately NOT a `Quality` rung. `Quality.water` scales the
surface's shading and never its existence, because "a pool that vanished with a
preset would be a pool a player could not see they were about to walk into" —
a preset is a thing a player picks, and this is a thing a developer types.

One solo-only knob rides the URL for feel-testing the sim's biggest CPU cost:
`?solver=8` sets the Rapier solver iterations for that tab's world (engine
default 16, Rapier's own 4). It is not remembered and a match ignores it.

### The four ways a reading lies

1. **An unfocused window.** `document.hidden` pauses rAF, the sim stops, and
   the timestamp keeps reporting whatever partial frame was last forced.
   Measured that way, HIGH once read *cheaper* than MEDIUM. The panel says so
   in red.
2. **A reload.** The pawn stands still and gets eaten; a dead-and-ragdolling
   pawn cost 18 fps on the *same* preset (108.7 → 90.1 at `off`), which is
   larger than the entire preset range. **Switch tiers in the menu, within one
   page load.** `gpuMs` then reproduces within ±0.1 ms.
3. **fps.** It is vsync-capped, so `off` and `low` are pinned to the panel and
   say nothing about headroom. Sweep with Frame Rate on `Display`
   (`?fps=off`): a capped loop is deliberately idling.
4. **A degraded adapter.** It has happened twice: the adapter drops
   `timestamp-query` mid-session and every number after that came through a
   different device. If `gpuMs` goes null, reload and re-take. The machine also
   drifts with heat — the same commit has read 13.1 and 17.0 ms an hour apart —
   so before/after pairs are taken in one sitting, alternating.

### The stations

`content/world/probe.view.ts` — five named places, because two readings at
`meadow` are comparable and two readings "in the game" are not. Each is
dominated by a different cost: `spawn` (the opening frame), `meadow` (the
grass compute and the ground shader), `pool` (the water's fragment graph and,
on HIGH, its planar reflection — from the mere's east bank at 8 m, the whole
sheet in frame; the first `pool` stood in a cattail bed and saw the pond
through reeds), `wood` (the scatter's draws and the shadow pass), `plaza` (all
of it at once).

Heights are resolved against the real terrain at probe time, so a station
survives somebody editing the heightfield in the studio. Every station was
looked at on a real GPU when it was placed — the first `pool` was facing the
plaza, and a station that is not looking at what its name says measures
nothing.

### The counts golden: `npm run probe`

The one thing that CAN be automated. Headless GPU is SwiftShader and it lies
about time (RULES C3) — it does not lie about **draw calls, triangles, render
passes or buffer sizes**, which are what the renderer submitted and are
identical on every adapter. Most render regressions live exactly there: the
scatter stopped being culled, a tier stopped building its post chain, a grass
ring that should be gated off is still dispatching.

```bash
npm run probe                 # drive Chromium over CDP, re-baseline every tier
npm run probe -- --gfx=low    # one tier, printed, not written
PROBE=1 npx vitest run site/test/probe-golden.test.ts
```

The baseline is committed with **the milliseconds stripped**, and a change to
it is a deliberate re-baseline with a line in the commit — the goldens'
discipline (G1/G2) applied to the shape of the frame.

It also collects every page **exception and `console.error`** and commits them
beside the counts, empty. That is the other half of running a real browser: a
frame can submit exactly the right number of draws while a system throws every
tick, and the counts would look perfect.

Two things it taught us on the first run, both worth keeping:

- **A render driven from outside the app loop measures nothing.** On the
  WebGPU backend, a frame the app drew reported 356 draw calls over 21 passes;
  the same `view.render()` called from a console reported **one of each**. The
  post chain's passes do not all run when it is re-entered inside a single
  task. So the probe pins the camera and waits for the loop's own frames.
- **The software rasterizer takes the page down on the heavy tiers, once.**
  MSAA-4 with an MRT, six depth-of-field targets and a pair of 3D storage
  textures is a lot to ask of a CPU, and the first attempt at MEDIUM crashed
  the tab. One retry on a fresh tab gets it, so the runner retries and records
  a tier it still cannot reach as `unavailable` rather than losing the whole
  run. All four tiers are in the current baseline.
- **The classifier is right about SwiftShader.** The baseline's own device line
  reads `laptop/0 — google/swiftshader`, which is the software row of
  `KNOWN_GPUS` doing its job — and it means every `npm run probe` is also an
  end-to-end check that detection still classifies something.

### The two headless benches (opt-in, `HORDE_BENCH=1`)

Dev tools rather than tests — minutes, not milliseconds — and both report a
table you read as RATIOS, not frames (node runs ~1.6× the browser).

- **`site/test/horde-bench.test.ts`** — the SIM. Six scenes, because they fail
  differently: `rest`, `crush`, `approach` (a ring, so crowd LOD cannot help),
  `arc` (the Director's real geometry, where depth LOD shows), `dynamic` and
  `driving`. Knobs: `HORDE_SCENE`, `HORDE_N`, `HORDE_PROF=<path>`. **Read the
  regime columns** (`hib`/`rag`/`peak`) — a 5× regression once hid entirely in
  `hib`.
- **`site/test/horde-net-bench.test.ts`** — the MATCH, which the sim bench
  cannot see. A real hub, two clients far apart; bytes/s per client, hub
  ms/tick, each mirror's ms/tick, with its own interest off/on A/B in one
  process.

---

## 4. What is known

### Allocation discipline

The hot loops run thousands of times per second; per-iteration allocations
feed the GC and stutter frames.

- **Reuse scratch objects.** The rig's per-frame temporaries live on ONE
  shared `PoseCtx` (`render/rig/ctx.ts`); state modules receive it by
  reference. The app loop's camera scratch (`juiceOut`, `subjVel`,
  `juiceOffScratch`) is hoisted for the same reason.
- **Cache what is a pure function of its input.** `geomHalfExtents` allocated
  a fresh 3-array per call and was called per near body per frame by three
  separate systems; it is memoised on the geom now (`press.view.ts`'s
  `halfExtentsOf`).
- **Gate a scan on what can actually change it.** `detectDriving` and
  `autoHitch` walk every entity and neither can change without the sim
  advancing, so both run only on a frame that stepped a tick — at 144 Hz on a
  60 Hz sim that is two frames in three saved.
- **Gate raycasts on their precondition**, cheapest check first.
- **Pool GPU resources.** Effects that recur reuse one geometry and material.

### The sim, and why a handheld seeds fifty

`HORDE_BENCH=1 HORDE_SCENE=arc`, 2026-09-06, this machine, node. The `arc`
scene is the Director's real geometry — packs on one bearing, stacked in depth
— which is the one that exercises depth LOD honestly.

| bodies | hibernating | mean ms/tick | p95 | browser ≈ ×0.6 |
|---|---|---|---|---|
| 50 | 38 | **3.33** | 5.85 | ~2.0 mean, ~3.5 p95 |
| 100 | 83 | **5.91** | 10.43 | ~3.5 mean, ~6.3 p95 |
| 200 | 181 | **9.47** | 16.05 | ~5.7 mean, ~9.6 p95 |

Read against §1's budgets. A desktop at the default 100 spends ~3.5 ms of a
7 ms allowance — comfortable. A phone core is roughly two to two-and-a-half
times slower than this desktop's, which puts 100 at **7–9 ms against a 5 ms
budget** and 50 at 4–5 ms mean. So a handheld that has never touched the
Gameplay row seeds 50 (ADR 0116), and that is not a guess: 100 does not fit,
and the p95 at 50 is already outside budget, which is what a phone will feel
as an occasional hitch rather than a low frame rate.

**This is also the number no graphics preset can move.** Rapier's step is
64–70% of a moving-horde tick and it runs on the same thread as the render.
Every lever in §2 buys GPU time; none of them buys this.

### The real ceiling: everyone simulates everything

The 100-client fleet test found the bottleneck is **not** the hub — every
client simulates the entire world. The designed answer is **regions**, still
not built.

Half of it exists: interest-managed subscriptions landed for the horde
([ADR 0028](decisions/0028-interest-is-a-filter-on-the-state-lane.md)), so
what a client RECEIVES is bounded by distance. What it SIMULATES is not.
Micro-optimizing the tick buys headroom; regions change the asymptote.

Two lessons from building the near half: interest radii must ENCLOSE the local
population band, and a per-client filter breaks any "the receiver has already
seen this" assumption in the encoder.

### The frame's shape, counted

From the first `npm run probe`, headless, 1280×577 buffer, `?mode=sandbox&horde=0`.
**Counts are exact; there are deliberately no milliseconds here.**

| tier | passes | meadow draws / tris | wood draws / tris | pool draws / tris |
|---|---|---|---|---|
| off | 3 | 238 / 714 k | 377 / 853 k | 109 / 553 k |
| low | 8 | 272 / 1,058 k | 447 / 1,224 k | 154 / 909 k |
| medium | 20 | 287 / 1,192 k | 462 / 1,359 k | 169 / 1,043 k |
| high | 25 | 291 / 1,191 k | 466 / 1,357 k | 173 / 1,042 k |

**Re-taken 2026-09-07** after the rocks ([ADR 0120](decisions/0120-a-rock-is-stood-on-where-it-is-seen.md):
491 placements where there were 165, each its own culled mesh) and the water's
second pass ([ADR 0121](decisions/0121-the-water-mirrors-the-sky-and-the-shore-is-a-gradient.md):
a planar reflection on HIGH, the `pool` station moved to the mere's east bank
so its numbers are not comparable with the row above):

| tier | passes | meadow draws / tris | wood draws / tris | pool draws / tris |
|---|---|---|---|---|
| off | 3 | 353 / 637 k | 580 / 797 k | 136 / 431 k |
| low | 8 | 391 / 873 k | 673 / 1,066 k | 166 / 654 k |
| medium | 21 | 441 / 1,374 k | 780 / 1,601 k | 210 / 1,143 k |
| high | 27 | 568 / 1,711 k | 974 / 2,046 k | 266 / 1,359 k |

Two things this says. **The stones are draw calls**: +150 at `meadow` and
+318 at `wood` on MEDIUM, every one a CPU submit — the first cut of the
stones pass (752 rocks) read 974 at `wood` on MEDIUM and was cut to this
before it was kept; the pebbles between the stones went to the grass pipeline,
which draws them in one indirect call. If a station's `gpuMs` or the render
submit says so, the lever is `BatchedMesh` per palette with per-object culling,
which keeps the culling that `scenery-draws.test.ts` pins. **The mirror is a
second submission**: HIGH now adds two passes (the reflector's render and its
resolve) and +127…+194 draws — the ground and the trees seen from under the
plane. The rocks were in it for one probe (1619 at `wood`) and were taken out.

`wood` is the draw-call station, as its name says: the map's densest stand,
the tarn behind it and the buildings across the water in one frame. `pool`
is the cheapest, and the one whose triangle count moves most between OFF and
LOW because the reed bed is a ring the low tier builds.

**The pass count is the number to watch, and it is the ladder made visible:**
3 at OFF is the escape hatch's near-empty chain, 8 at LOW is mist plus the one
composed filmic node plus FSR1 plus the UI, 20 at MEDIUM adds ambient
occlusion, the volumetric march and eleven bloom mips, and 25 at HIGH adds the
gather depth of field and the froxel. `probe-golden.test.ts` asserts that
ordering directly — a tier that stopped building its chain would show up as a
pass count that stopped rising, which is the failure `hasPostChain` exists to
prevent and the one that reads as "the effect doesn't work" rather than as a
bug.

The draw counts rise only ~15% from OFF to HIGH, which says what it should: at
these stations the frame is dominated by geometry that every tier draws, and
the presets buy passes over the same scene rather than more scene.

### The frame's CPU, measured

**Re-taken 2026-09-09 at LOW** — the tier a low-fps report was made at, on the
same desktop (`desktop/3 — nvidia/ampere`), frame cap off, standing at spawn,
by wrapping `world.step`, `rig.frame`, `avatars.frame`, `view.render` and
three's own `_bindings.updateForRender` / `_nodes.updateForRender` /
`backend.draw` in the page. **The GPU never passes 4 ms of a 26 ms frame**,
which is the whole answer to "the preset does not help": every lever a preset
owns buys GPU time.

| world | frame | sim | rig | avatars | render submit | GPU | draws |
|---|---|---|---|---|---|---|---|
| `horde=0` | 9.9 ms (96 fps) | 0.6 | 0.2 | — | **8.0** | 2.3 | 288 |
| `horde=100` | 17–20 ms (45–56) | 3.3–6.6 | 1.4–2.2 | 0.8–1.5 | **9.7–10.7** | 2.4–4.0 | 314 |
| `horde=400` | 26 ms (39) | 7.5 | 4.8 | prims | **9.6** | 3.9 | 288 |

Two things that table says and the HIGH one below could not. **The world with
no zombies in it already costs 9.9 ms, 8 of them in the submit** — most of a
frame, before a single body exists. And the sim's share of a frame grows with
the horde (6% at 0, 17–33% at 100, 29% at 400), which is what makes the worker
question worth more the bigger the world gets.

Where those milliseconds went, and what [ADR 0126](decisions/0126-a-governor-may-only-read-what-it-can-shed.md)
did about them, is in that ADR: the scenery was 821 render objects (3.1–4.2 ms
of submit), the load governor was reading a catch-up step — very nearly "the
frame rate is under 60" — as a reason to shed pose quality it did not need to
lose, and the shed then switched the far band's glide on, which cost 2.79 ms a
frame at `horde=400` against `pose`'s 2.03.

The sim at `horde=400`, stepped directly for 240 ticks (4.31 ms/tick):
Rapier ~1.9, the brains ~1.8, and **every physics query together 0.55 ms —
12.8% of the tick** (ground rays 12.8/tick at 0.105 ms, wall and sight rays
20.1 at 0.133, `nearby` 130.6 at 0.312). The 2026-08-12 crush profile in
`horde.md` had rays at 30.5% and `nearby` at 39.9%; five phases of work later
the tick is solver-and-script bound and the query well is dry. `nearby` is the
one term left that grows with DENSITY rather than count, and `horde.md`'s
technique catalogue already rates its replacement (a shared per-tick uniform
grid) as FITS.

#### The earlier HIGH reading, kept

Desktop (nvidia/ampere), 60 Hz display, HIGH, `?mode=sandbox&horde=100`, a
mob at ~10 m with 14 hero avatars bound. The frame is **CPU-bound at
16–18 ms** with the GPU at 4.2 ms, and it splits like this (in-page, each
piece timed around its own call, so the pieces are exact and the sum is the
frame):

| where | ms | what it is |
|---|---|---|
| render submit | 8–9 | three's WebGPU renderer, per render object per pass — see below |
| sim | 3–5 | Rapier over 2,457 bodies at 16 solver iterations |
| rig | 2 | the pose driver, already strided by distance |
| avatars | 1.5 | retarget + springs, already strided by distance |
| the rest | ~1 | input, HUD, GC |

The submit, split by wrapping the renderer's own methods: 2.1 ms updating
bindings, 2.0 ms in `updateMatrixWorld` (14 posed VRM hierarchies — legitimate
skinning work; `avatar.ts` already keeps `matrixAutoUpdate` off and composes
only written bones), 1.2 ms updating node graphs, 0.9 ms culling, 1.1 ms of
buffer and texture uploads, 0.6 ms issuing draws. Hiding the scenery's ~395
loose model groups saves 1.3 ms of it; hiding the skinned bodies, the prim
pools or the sprites saves nothing measurable. **The post chain is not the
cost**: the OFF tier's scene-only submit is still 8.3 ms.

What that rules out: every per-object micro-saving on our side of the seam —
skipping static subtrees in the matrix walk, composing fewer pool matrices —
measured at ~0.04 ms, because the walk over a clean subtree is already cheap
and the pools already skip still bodies. What it points at, in order of size:

1. **The sim off the main thread.** Its 3–5 ms is the one block that could run
   in parallel with the submit; today they are serial in one `rAF`.
2. **Fewer render objects.** ~~The scenery as a `BatchedMesh` per material~~ —
   **LANDED 2026-09-09** as one batch per (material × 48 m map cell)
   ([ADR 0126](decisions/0126-a-governor-may-only-read-what-it-can-shed.md)):
   821 render objects → 317, opaque-pass median 172 → 108. Per-material was
   built first and had to be redesigned — per-instance culling compacts the
   draw list, and the mapping a compacted list needs can reach the GPU a frame
   late. Note the 1.3 ms below was already stale when written: re-measured at
   LOW after 491 rocks landed, the scenery is worth **3.1–4.2 ms**.
   Note the 1.3 ms below was already stale when it was written: re-measured at
   LOW after [ADR 0120](decisions/0120-a-rock-is-stood-on-where-it-is-seen.md)
   put 491 rocks on the map, hiding the scenery is worth **3.1–4.2 ms**, not
   1.3. `perObjectFrustumCulled` keeps the culling that instancing lost.
3. **Solver iterations.** Measured in place on the same mob: 16 → 5.4 ms per
   tick, 8 → 4.0–4.5, 4 → 3.6. A feel decision, so it is `?solver=` today and
   not a default.

On a 60 Hz display the game cannot show more than 60, and a frame at the
16.7 ms edge judders between 60 and 30 under vsync — the reading that feels
like "low fps". The fixes above are worth more than their milliseconds for
that reason: 3 ms off a 17 ms frame is the difference between judder and
steady.

### The scatter is already culled, and instancing it is a regression

Measured 2026-09-06, and it overturned the assumption that motivated the work.
The 357 placements (143 trees, 166 rocks, 48 mushrooms, ~552 k triangles) are
496 individual meshes — but that is the TOTAL, not the submission. Each is its
own node with its own bounding sphere, so three culls them one by one.

Medians over 40 camera stances:

| | opaque draws | opaque tris | shadow draws | shadow tris |
|---|---|---|---|---|
| today, 496 loose meshes | **172** | **187 k** | **12** | **13 k** |
| one InstancedMesh per archetype (139 pools) | 106 | 495 k | 88 | **464 k** |

The shadow pass is the killer. The box is ±45 m riding 18 m ahead of the
camera, so it culls ~97% of the scatter today; a pool's bounding sphere is the
union of its placements and the scatter averages 3.57 placements per archetype
spread over a 512 m map, so nearly every pool intersects the box and drags all
its instances in. Spatial bucketing does not rescue it — pools go 139 → 291 at
256 m cells → 471 at 64 m, because there is barely one placement per cell.

**The shape that would win is `BatchedMesh`** — many geometries in one
multi-draw with `perObjectFrustumCulled`, which three r185 supports on WebGPU.
It needs a data-texture path for the fade and tint, and a real GPU to verify.
That is an ADR's worth of work. `site/test/scenery-draws.test.ts` pins the
current ratios so the finding survives.

### What the presets cost

**Measured 2026-09-06** on this machine — `desktop/3 — nvidia/ampere` by the
classifier's own line — in a focused window, `?fps=off`, `?mode=sandbox&horde=100`,
standing at `spawn`, a 1891×887 CSS window at DPR 1. Twelve samples of
`gpuMs` per tier at 300 ms, read as the median. Across reloads rather than in
place (the in-scene menu is not scriptable), which at spawn inside the first
fifteen seconds is close to the same frame — the pawn has not moved.

| preset | gpu ms (median) | range | passes | draws | triangles | buffer |
|---|---|---|---|---|---|---|
| off | 0.13 * | 0.07–0.52 | 3 | 196 | 0.99 M | 1460×684 (0.77×) |
| low | **2.95** | 1.84–4.19 | 8 | 262 | 4.28 M | 1891×887 |
| medium | **4.46** | 3.67–5.05 | 20 | 245 | 5.66 M | 1891×887 |
| high | **4.33** | 3.54–4.46 | 25 | 249 | 5.66 M | 1891×887 |

Two things this says that the old table could not:

- **HIGH is not dearer than MEDIUM here.** The froxel replaces the volumetric
  march (cheaper and better, as [ADR 0084](decisions/0084-the-air-is-one-volume.md)
  claimed) and that pays for the gather DoF and full-resolution AO at this
  pixel count. It is the first reading that backs `quality.view.ts`'s own note
  that the froxel belongs at MEDIUM — still one machine, and still the same
  bar (a second one) before the ladder moves.
- \* **OFF's `gpuMs` is not comparable.** A million triangles are not 0.13 ms;
  with `hasPostChain` false the timestamp brackets only the final blit. Read
  OFF's cost from its counts, or add the scene pass to the query before
  quoting it.

The previous table (2026-08-13, 200 bodies in a ring the world no longer has,
before the landscape) read off / low / medium / high as 1.11 / 1.51 / ~3.3 /
~4.5 ms at 9 / 18 / 31 / 43 draws. Not comparable; kept only so the shape of
the ladder then can be seen against the shape now.

The breakdown, which contradicted the plan and moved an effect between tiers:

| line | gpu ms | note |
|---|---|---|
| mist · bloom · grade · local contrast · vignette · grain | ~0.8 | the whole filmic layer, together, as ONE composed node |
| ambient occlusion (GTAO, half res) | **~0.3** | assumed to be the expensive one; it is not |
| volumetric lighting (quarter res, 16 steps) | **~0.9**, +4 draws | MEDIUM-and-below only |
| froxel fog (160×90×80 over 160 m, two compute passes) | **~0.2 compute** at 160×90×64 over 64 m, the grid before [ADR 0123](decisions/0123-the-fog-has-a-top-not-a-lid.md) grew it by 1.25× — the new number is owed | replaces the volumetric AND god rays at HIGH ([ADR 0084](decisions/0084-the-air-is-one-volume.md)); compute time is NOT in `gpuMs` |
| god rays | **< 0.5** | a BOUND, not a number: 3.91 vs 4.20 ms means with a 0.7 ms run-to-run spread |
| the terrain | one draw, 131,072 triangles, in the shadow pass at MEDIUM and above | headless, the SIM side is settled: 1.27 → 1.29 ms/tick at 200 walkers, +120 ms boot |
| the plants | GPU-driven, eleven indirect draws, **30,647 plants and 337k vertices** out of ~463k compute threads at MEDIUM·Full | the millisecond is still unmeasured |
| the scatter | ~172 draws and 187 k triangles submitted (above) | still unmeasured in ms |
| depth of field (autofocused) | ~1.2, +12 draws → **replaced** | the gather rebuild is 6 draws, tile-classified; both states unmeasured on a healthy adapter |

Volumetric cost is set by (pixels × steps), **not** by scene complexity — the
pass draws one box, not two hundred zombies.

Two GTAO knobs were tried and rejected on measurement: `samples` 16→8 made no
difference at all, and `useTemporalFiltering` is a quality option rather than
a cost one.

### What the tier work changed, in counts

| | before | after |
|---|---|---|
| iPhone at LOW, drawing buffer | 0.33 MP | ~1.34 MP |
| 1080p desktop at LOW | 2.07 MP | 1.70 MP |
| MEDIUM on a 4K panel | 8.3 MP | 4.2 MP |
| HIGH on a 5K panel at 2× | 14.7 MP | 9.0 MP |
| resident audio PCM | ~282 MB | ~4 MB (streamed) |
| `site/dist` | 31.4 MB | 20.7 MB |
| `mx_noise` per water fragment, LOW | 19 | 6 |
| full-buffer copy for the water | every tier, every frame | FULL tier only — the node is not built below it |
| ripple sim rate | once per *frame* (144/s at 144 Hz) | 60/s at any frame rate, 0 when unstamped for 3 s |
| grass dispatches / threads at LOW·Full | 57 / 526,616 | 15 / 161,040 |
| spray draws | up to 96 sprites | 1 instanced, or 0 |

MEDIUM·Full and HIGH·Full are unchanged at 57 dispatches and 526,616 threads,
which is the point: the tiers where the look was tuned did not move.

---

## 5. Adding something that draws

The checklist, so a new render system arrives already tiered. The long form
lives in [RECIPES.md](RECIPES.md).

1. **Name the `Quality` field that gates it**, or add one — and `quality.test.ts`'s
   key-set assertion will make you answer out loud whether it is render-only.
   A number the sim reads is a desync, not a setting.
2. **Declare `castShadow` / `receiveShadow` / `frustumCulled` on purpose**,
   with a comment. `frustumCulled = false` means the shadow pass draws it from
   anywhere on the map.
3. **Allocate nothing in `update`.** Hoist to construction; memoise pure
   functions of a stable input.
4. **Route a full-entity scan through the shared near-body gather** rather
   than adding a fifth walk of `world.entities`.
5. **Re-baseline the probe** (`npm run probe`) and put the delta in the commit.
6. **Take a `gpuMs` before and after at a station**, in one page load, in a
   focused window, with `?fps=off`.

And the limit that no checklist removes: **a number from the probe is
trustworthy, a screenshot is evidence, and neither is a verdict on feel.**
Headless GPU is SwiftShader and lies; the studio gets a human to the right
frame in one click, and does not replace them (RULES C2/C3).
