# Performance

This is a real-time multiplayer game: two hot paths dominate, and the scaling
ceiling is architectural, not micro. Optimize with that order in mind.

## The budgets

- **Render rate is a player setting, and it defaults to 60.** Settings →
  Graphics → Frame Rate gates how often the loop draws at all (ADR 0043); the
  ladder is 30 / 60 / 90 / 120 / 144 / Display. It changes nothing below —
  `dt` accumulates across the callbacks the gate refuses, so the sim steps the
  same ticks either way — but it does mean **the frame rate a player sees is
  not evidence about the frame's cost** unless the cap is off. Two consequences
  worth carrying: a cap that is not an integer divisor of the panel's refresh
  cannot be evenly paced (60 on 144 Hz alternates 13.9 and 20.8 ms gaps, at an
  exact 60 average), and `input.pump` runs once per DRAWN frame, so the pad is
  polled at the cap rather than at the panel's. Taps and mouse deltas survive
  either way — `keyPulse` exists for exactly this, and look is accumulated from
  events.
- **Sim: 60Hz fixed tick.** Every entity's `onTick` + one Rapier step must fit in
  ~16.6ms, and the *server* runs the sim too (its own replica, plus every held
  client's world). Per-tick work is multiplied by entity count and, on the hub,
  by client count.
- **Render: per frame, per rig.** `rig.ts`'s `pose()` runs for every visible
  character every frame (60–144Hz). Arm-IK, chest-frame builds, and probe
  raycasts here are the render hot path.

## The two hot loops

1. **`SimWorld.step()`** ([`sim/world.ts`](../packages/engine/src/sim/world.ts)) —
   op application, the per-entity script loop, the authority/island pass, Rapier
   step, hashing. Work added inside the per-entity loop scales with world size.
2. **`RigRenderer.pose()`** ([`render/rig.ts`](../packages/client/src/render/rig.ts)) —
   procedural animation. Overlay systems (wield, carry, wall-touch, hang, vault)
   each add IK solves and raycasts; they compound.

## Allocation discipline

The hot loops run thousands of times per second — per-iteration allocations feed
the GC and stutter frames.

- **Reuse scratch objects.** The rig's per-frame temporaries (vectors, quats,
  matrices, the chest-frame cache) live on ONE shared `PoseCtx`
  ([`render/rig/ctx.ts`](../packages/client/src/render/rig/ctx.ts)); state
  modules receive it by reference — never a per-module copy. Three.js
  convention is the same: reuse temp vectors. Don't `new Vector3()` / build
  fresh arrays inside `pose()` or per contact.
- **Don't rebuild what didn't change.** Cache per-frame intermediates
  (e.g. a chest frame used by several overlays) instead of recomputing them for
  each overlay in the same frame.
- **Gate raycasts on their precondition.** A probe that only matters while
  hanging shouldn't fire during the mantle/fade-out; a wall-touch that's engaged
  needn't probe the far side every frame. Cheapest check first.
- **Pool GPU resources.** Effects that recur (tracers, flashes) should reuse one
  geometry/material, not allocate-and-dispose per event.

## Known perf cleanup (from the code review)

Applied: `buildChestFrame` is cached per pose pass (`chestBuilt`); `ShotFX`
pools its tracers; the static-skin path composes each bone's constant LOCAL
matrix once (`RigInst.staticLocals` — the chain multiply keeps its order, so
the numbers are bit-identical and the goldens cannot move); the weapons snap
`aimW`/`recoil` to their limits once the geometric ease is within 1e-4 —
honest framing: the pin math still runs every tick while wielded (the holder
moves), so the snap only ends the sub-normal-float tail and makes the rest
state exactly 0/1, not a measurable frame win.

## The real ceiling: everyone simulates everything

The 100-client fleet test found the bottleneck is **not** the hub — it's that
every client simulates the entire world. That's the wall between 100 and 2000
clients. The designed answer is **regions** — spatial partitioning into
independent deterministic worlds — still NOT built: flat worlds are fine at
this scale.

**Half of it now exists.** Interest-managed subscriptions landed for the
horde ([ADR 0028](decisions/0028-interest-is-a-filter-on-the-state-lane.md)):
the hub collects the awake world once, then filters and encodes PER CLIENT,
so what a client RECEIVES is already bounded by distance. What a client
SIMULATES is not — every replica still steps the whole world, and that is
the half regions would change. So the seam is open and half-used: the same
`collectOwnedStates`/`encodeStatePacketFor` pair a region scheme would hang
off is already carrying a per-client filter. Micro-optimizing the tick buys
headroom; regions change the asymptote. Keep per-entity tick cost low, but
don't mistake it for the fix.

Two lessons from building the near half, both cheap to inherit: interest
radii must ENCLOSE the local population band (inside it, every body lives on
the boundary and the churn costs more than no filter at all), and a
per-client filter breaks any "the receiver has already seen this" assumption
in the encoder — the settled-tail trim needed an explicit corrective.

## Measuring

- **Press ` for the dev panel.** It leads with real GPU frame time
  (`X.XX ms gpu`, via WebGPU timestamp-query where the adapter has it) and
  names the graphics tier beside it, because a perf number without its preset
  means nothing. fps is shown small and labelled with WHAT is limiting it —
  `vsync-capped`, or `60 cap` when the player has picked a frame rate — and it
  says the frame fit, never by how much. Below that: draw calls (the one to watch
  when adding visuals — instancing should keep them flat; each active impact
  burst is 12 sprite draws), entity/body counts, tick, the camera, and the net
  block. `pointer: UNLOCKED` is a bug detector rather than a statistic — it is
  why the camera "died".
- **The panel warns you when the window is unfocused**, in red, because that is
  the state in which every number on it is noise. See the next bullet for why
  that warning exists at all.
- The presets live in the MENU now, not the panel, and the panel hides while
  the menu is open — they both want the top-left corner. So the sweep is
  open · change · close · read. Still ONE page load, which is the part that
  matters.
- **Read it in a FOCUSED window, or not at all.** A backgrounded tab has
  `document.hidden` true: rAF is paused, the sim stops, and
  `renderer.info.render.timestamp` keeps reporting whatever partial frame was
  last forced. Measured that way the HIGH graphics preset read *cheaper* than
  MEDIUM, which is the tell. Screenshot capture forces a real frame, so
  automation can verify what the GPU DRAWS without being able to say what it
  COSTS.
- Graphics presets (`content/world/quality.view.ts`) change what the frame
  costs by design, so a perf claim has to name the tier it was taken at.
  Sweep with `?gfx=off|low|medium|high` alongside `?mode=sandbox&horde=N`
  (a bare `?horde` is only the Director's ceiling in survival — ADR 0042).

### The two headless benches (opt-in, `HORDE_BENCH=1`)

Both are dev tools rather than tests — minutes, not milliseconds — and both
report a table you read as RATIOS, not frames (node runs ~1.6× the browser).

- **`site/test/horde-bench.test.ts`** — the SIM. Six scenes, because they
  fail differently: `rest` (the far field), `crush` (density), `approach`
  (a wave walking in as a RING — every body its own front rank, so the
  crowd LOD cannot help and is right not to), `arc` (the same walk-in in
  the Director's REAL geometry: packs on one bearing, stacked in depth —
  this is where depth LOD shows), `dynamic` (regime churn) and `driving`
  (the only one that makes ragdolls). Knobs: `HORDE_SCENE`, `HORDE_N`,
  `HORDE_PROF=<path>` for a V8 cpuprofile of the measured window.
  **Read the regime columns** (`hib`/`rag`/`peak`), not just the mean — a
  5× regression once hid entirely in `hib`.
- **`site/test/horde-net-bench.test.ts`** — the MATCH, which the sim bench
  cannot see at all (it runs solo/authoritative and never derives remote
  state). A real hub, a Director-maintained horde, two clients far apart;
  reports bytes/s per client, hub ms/tick and each mirror's ms/tick. Every
  run is its own interest off/on A/B, in one process, because cross-sitting
  numbers are not comparable.

**Measure at more than one population, and same-sitting only.** The machine
drifts: the same commit has read 13.1 and 17.0 ms an hour apart.

### What the presets cost

Measured 2026-08-13 on real hardware (Chrome/WebGPU, 144 Hz panel, DPR 1.07),
`?horde=200` standing at spawn. **Switched IN PLACE via the ` sidebar**, not
by reloading — see the method note below for why that matters. Median GPU ms
over 5 s, forward sweep then reverse:

| preset | gpu ms | draws | Δ over off |
|---|---|---|---|
| off | 1.11 | 9 | — |
| low | 1.51 | 18 | +0.40 |
| medium | ~3.3 † | 31 | +2.2 |
| high | ~4.5 † | 43 | +3.4 |

† Both figures are INFERRED, not measured — 2.4 measured before volumetrics
plus the 0.9 measured for them, plus DoF's 1.2 on HIGH — and the window kept
losing focus before either could be taken directly. Re-measure both.

Broken down, because the breakdown **contradicted the plan** and moved an
effect between tiers:

| line | gpu ms | note |
|---|---|---|
| mist · bloom · grade · local contrast · vignette · grain | ~0.8 | the whole filmic layer, together |
| ambient occlusion (GTAO, half res) | **~0.3** | assumed to be the expensive one; it is not. Fades out by ~30 m — where its own search radius stops resolving, ADR 0044 — so a distant scene pays less than this |
| volumetric lighting (quarter res, 16 steps) | **~0.9**, +4 draws | measured on HIGH before froxels; now MEDIUM-and-below only |
| froxel fog (160×90×64, two compute passes) | **~0.2 compute** | replaces the volumetric AND god rays at HIGH (ADR 0084); one healthy-adapter sitting, night scene. Compute time is NOT in `gpuMs` — the panel reads render timestamps only |
| the terrain (ADR 0094) | **unmeasured on a healthy adapter** — one draw, 131k triangles, in the shadow pass too | headless, the SIM side is settled: 1.27 → 1.29 ms/tick at 200 walkers slab → trimesh, +120 ms boot |
| the plants | **GPU-driven since [ADR 0098](decisions/0098-a-clump-is-a-denser-part-of-a-sward.md), a vocabulary of eight species since [0099](decisions/0099-a-drift-is-one-species-not-four.md), and the millisecond is still unmeasured.** Counts ARE exact, read off the indirect buffers at eye height over open meadow: eleven indirect draws, **30,647 plants and 337k vertices** out of ~463k compute threads (arm/scatter/cap over eleven rings), plus the press field's 65k-texel compute. The old field drew 79,028 instances and 917k vertices for ~8,100 visible blades of ONE species. Seven of the eight species are gated to a habitat, so a ring outside its own ground costs its compute and no draw at all. `Quality.grass` × the **Grass** settings row scales it | CPU: a few uniform writes, four corner rays for the cone, and a scan of entities near the camera for the press stamps. The blade count never reaches the CPU |
| the scatter | **unmeasured** — ~380 grown skins, ~1.5 M triangles and ~700 draws, in the shadow pass too | the first landscape number to take on a healthy adapter |
| depth of field (autofocused) | ~1.2, +12 draws → **replaced** | the gather rebuild (`dof.view.ts`) is 6 draws, tile-classified so the resting work collapses; engaged/rest costs not yet measured on a healthy adapter |

Volumetric cost is set by (pixels × steps) and **not** by scene complexity —
the pass draws one box, not two hundred zombies. The volume is deliberately
small (70 m), which the dense mist pays for: nobody can see past it anyway,
so a fixed step count buys dense steps. Quality and cost move the same way,
which is not how this usually goes.

Depth of field WAS the one line that cost real money whether or not you were
aiming. The gather rebuild keeps the graph static (ADR 0016) but classifies
work by tile, so an all-sharp frame runs five nearly-empty passes — the
resting cost story inverted. Re-measure both states before quoting numbers.

It was briefly removed and brought back. The version that existed then focused
at a FIXED distance, so aiming softened any enemy standing further away than
the guess; widening the window to fix that left it blurring only what fog
already hid, which made it look like a millisecond spent on nothing. Both
problems were the fixed plane. The focus now tracks a per-frame camera
raycast, which lets the sharp window be tight enough to read.

All of it sits inside a frame whose CPU half is 7–12 ms at this count — the
sim is still the wall, and the post stack is not close to being it.

Two GTAO knobs were tried and rejected on measurement: `samples` 16→8 made no
difference at all (3.15/3.34/3.47/3.67 against 3.60/3.21), and
`useTemporalFiltering` is a quality option, not a cost one.

**Method, because two obvious approaches both lie:**

- **Do not compare across reloads.** The pawn stands still and gets eaten,
  and a dead-and-ragdolling pawn cost 18 fps on the SAME preset (108.7 → 90.1
  at `off`) — as large as the entire preset range. Switch tiers in the
  sidebar within one page load instead; `gpuMs` then reproduces within
  ±0.1 ms.
- **Do not use fps.** It is vsync-capped (144 here), so `off` and `low` are
  pinned to the panel and the reading says nothing about headroom. `gpuMs` is
  the only preset-sensitive number.
- **Sweep with Frame Rate on `Display`** (Settings → Graphics, or `?fps=off`).
  A capped loop is deliberately idling: it refuses callbacks it could have
  drawn, so `gpuMs` measures a frame the machine was in no hurry to finish and
  says nothing about what it could do. The dev panel names the cap beside fps
  for exactly this reason — `60 cap` there invalidates the sweep the same way
  an unfocused window does (ADR 0043).
- **`?horde=500` is not measurable this way at all.** Three medium runs
  minutes apart read 30.4 / 53.5 / 49.8 fps and 5.51 / 4.00 / 4.13 gpu ms —
  the crush's own variance swamps any preset delta, and `high` even read
  *cheaper* than `medium` once. What is solid at 500: the frame is 19–33 ms
  with only 4–5.5 ms of it GPU. Whatever limits 500, it is not the post stack.
- No soak/bot harness was ported to this kit yet. The ancestor's soak bots
  (headless clients driving load + hash-checking) are how fy found its O(N²)
  fanout melt at ~40 clients — rebuild that shape against `site/server.ts`
  when multiplayer load matters.
- Chrome DevTools performance profiles the render loop; the sim loop is plain JS
  and profiles cleanly there too.
