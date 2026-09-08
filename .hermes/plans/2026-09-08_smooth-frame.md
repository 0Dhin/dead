# Smooth as butter — a frame that never stalls

> **PARTLY BUILT 2026-09-08 — read [ADR 0124](../../docs/decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md)
> before this file.** Shipped: WP0 without its `performance.measure` track,
> WP1 (measured — the crossing needed no fix of its own), WP2 in a shape this
> file did not imagine (no wardrobe list: the real scene, forced visible), and
> the crowd half of WP3. **WP6 is REFUSED** — a catch-up ceiling of 1 puts a
> 50 fps machine at 83 % speed and a 40 fps one at 67 %, and the ceiling of 2
> already bounds a stall's tail to one doubled frame. Pool pre-sizing was
> dropped on evidence. Not built: the timings track, the lamp-beam warm, WP4,
> WP5, WP7. **No frame-TIME criterion here was measured** — the Chrome harness
> cannot hold a game tab visible (§5.3 was right and it did not improve), so
> everything rests on pipeline counts. PLAN.md §2.10 carries what is left.

*Plan, 2026-09-08, branch `dhin`. Written for agents to execute in pieces.
Verified against the tree that day, not recalled — every claim carries a
`file:line`. Where a number is a guess it says so. Read §0 before touching
anything.*

**The ask.** Random frame drops that recover on their own, a reliable hitch
when the camera crosses a water surface, and the wish behind both: a frame
that is the same length every time, on the tiers people play.

**The short version.** There are two different problems wearing one name.
A **stall** is one long frame — the picture freezes for 50–200 ms and the
sim then runs two ticks a frame to catch up (`authority.ts:54`), which is
the "drops then comes back" shape. **Load** is a frame that is always near
its budget and judders at the vsync edge. Stalls are fixed by removing the
thing that stalls; load is fixed by removing milliseconds. This plan does
stalls first, because a single 100 ms stall is felt more than 3 ms of
steady load, and because the code already names most of its own stalls.

The strongest structural fact found: **three's WebGPU renderer compiles a
render pipeline SYNCHRONOUSLY the first time a material is drawn**
(`node_modules/three/src/renderers/webgpu/utils/WebGPUPipelineUtils.js:261-263`
— the async path at `:292` only runs inside `compileAsync`), and **this game
never calls `compileAsync`** (grep: no hit under `packages/` or `content/`).
Every material that first appears mid-play — a zombie variant's skin, a
lamp beam, a prim pool for a new shape, blood, spray, a muzzle flash, the
water's tier graph — is a main-thread stall on the frame it appears. The
tree already knows this in three places (`lamps.ts:28-33` warms beams for
8 frames "so the depth pipelines compile during load rather than on the
first press of the light switch"; ADR 0011; ADR 0119's idle-time skin warm)
and has never had the general fix. That is WP2.

Nothing below is measured yet. The Chrome harness used for this plan could
not keep a game tab visible for the 30 s a trace needs (§5.3), so WP0 builds
the instrument a human runs once. **Do WP0 before WP2–WP6**: the ranking in
§1.3 is from reading the code, and the trace decides the order.

---

## 0. How to work this plan (agents: read this first)

1. **The guard.** `npm run guard:off` before a stretch of framework edits,
   `npm run guard:on` before pushing. The altitude rule still holds (RULES
   A1–A5): before a `packages/` or `site/` edit, answer *could this be
   content? which seam? which gates?* in the commit message.
2. **Green means all three**, judged by exit code, never by eyeballing tail
   output: `npm test` · `npm run typecheck` · `npm run check`.
3. **Render-only, by construction.** Nothing here may reach a number the sim
   reads (D5). `npm run check` asking for a new CONTENT stamp after a
   render-only change means something leaked. The one sim-adjacent lever
   (WP6, the catch-up shape) changes when ticks RUN, never what a tick does,
   and must leave the goldens byte-identical (G1–G2).
4. **Measure the way `docs/performance.md` §3 says** and §5 below restates:
   production build (`npm run preview`), focused window, `?fps=off`, tiers
   switched in place, same sitting, the tier and the machine named beside
   every number. A hitch count without the recorder's counter deltas beside
   it is an anecdote, not evidence.
5. **A stall is fixed when it cannot happen, not when it is rarer.** "Warm
   most materials" leaves the one that stalls; the exit criterion for WP2 is
   *zero pipeline creations after seed* on a whole playthrough, read from the
   recorder, not "fewer".
6. **Do not** rebuild the post graph per frame (ADR 0016), add or remove a
   light or toggle `castShadow` at runtime (ADR 0011), use `THREE.Points` on
   WebGPU, re-attempt ranged instance uploads (`docs/horde-procgen.md` §5a),
   or hand-merge the CONTENT stamp line.
7. **Every WP ends the same way:** a test for each new invariant; an ADR for
   each non-obvious call, cited from the code; STATUS.md replaced not
   appended; and a plain sentence about what was NOT verified.

---

## 1. Where we are (verified 2026-09-08)

### 1.1 The instruments that exist

- **The dev panel** (backtick; `content/ui/hud/stats.view.ts`): real GPU ms
  via timestamp-query, fps with its cap, the CPU split — `sim` with a `×N`
  when catch-up ticks ran (`stats.view.ts:161`), `rig`, `avatars`, `render`
  (the submit, `:168`) — draw calls, entity and body counts, `dyn 0.80×`
  when the resolution governor is repairing, `UNFOCUSED` in red.
- **The frame guard** (`packages/client/src/frame-guard.ts`): a throwing
  frame is a DROPPED frame, reported once per distinct fault. A recurring
  exception on the frame path is indistinguishable from a random hitch until
  the console is read.
- **The stations and the counts golden** (`content/world/probe.view.ts`,
  `npm run probe`, `docs/performance.md` §3): five named camera poses and
  what each submits. Counts are trustworthy headless; milliseconds are not.
- **The CPU split measured once** (`docs/performance.md` §4 "The frame's
  CPU, measured"): at horde 100 on HIGH the frame is CPU-bound at 16–18 ms,
  GPU 4.2 — submit 8–9, sim 3–5, rig 2, avatars 1.5. That is the LOAD half,
  and it is already diagnosed; its levers are §2.7.

### 1.2 What is missing

- **No per-frame record.** The panel smooths everything (`createApp.ts:1082-1090`:
  `fps`, `frameMs`, `simMs` are EMAs), so a 120 ms frame reads as a small
  bump in a moving average and is gone by the time anyone looks. Nothing
  keeps the frame that stalled, or what changed on it.
- **No warm pass.** `renderer.compileAsync` exists (`Renderer.js:740`) and
  is never called. Skins are warmed (`site/main.ts:380-414`, `defaultLoader.warm`
  — the GLB FETCH and parse), but a warmed skin is not a compiled pipeline:
  the first DRAW still compiles.
- **Four things are built lazily on the frame they first appear:**
  - the crowd's skinned group per def (`avatar-crowd.ts:582-591` → `build`
    at `:313`, a VRM load + bind + skinned-mesh creation, awaited but with
    its bind and mesh creation on the main thread);
  - lamp beams, on the first frame their entity is drawn (`lamps.ts:45-48`,
    `volumetric.view.ts:192-196`);
  - prim pools per geometry, and each pool DOUBLES by re-creating its
    `InstancedMesh` at capacity (`pools.ts:288`, `:631-650`);
  - anything drawn once: blood, spray, muzzle, speed lines, puffs, the
    corpse — 19 `NodeMaterial` construction sites under `render/`,
    `content/world/`, `content/fx/` (grep), each a pipeline on first draw,
    plus a depth variant for every one that casts.

### 1.3 The suspects, ranked from the code (the trace re-ranks them)

| # | suspect | where | shape | 1-minute test (after WP0) |
|---|---|---|---|---|
| 1 | first-draw pipeline compile | `WebGPUPipelineUtils.js:261`; every lazy site in §1.2 | one long frame at a first: a variant's first zombie, the first shot, headlights on, the first death, the first spray | recorder shows `dPipes > 0` or `dProgs > 0` on the hitch frame |
| 2 | lazy crowd group build | `avatar-crowd.ts:582`, `:313-338` | a long frame when a NEW def first appears (tank, tiny, super), i.e. mid-wave | `dPipes` AND the def's first body: `dEnts` with a new defName |
| 3 | pool doubling | `pools.ts:650` | a hitch each time a pool crosses a power of two | `dGeo > 0` with no new def |
| 4 | GC | anywhere allocating per frame | periodic, ~seconds apart, no counter delta | heap sawtooth in the recorder (`gcDrops`), DevTools Memory allocation sampling names the site |
| 5 | resolution governor step | `governor.ts:98-100`, `environment.view.ts:572-589` | a hitch AT the step (targets reallocate), then a visibly softer picture, then sharp again 4 s later | `dyn` changes on or just before the hitch frame |
| 6 | sim catch-up tail | `authority.ts:54-58`, `:358-378` | two ticks a frame for a few frames after any stall | `ticks == 2` on the frames after; the CAUSE is whichever row above |
| 7 | a throwing frame | `frame-guard.ts` | a dropped frame, repeatable at one action | the console's first-seen fault line; the panel's fault tally |
| 8 | asset decode on the main thread | `models.ts:142-152` (GLTF parse), `AudioLoader` (`audio.ts:119`) | a hitch after a fetch | Network track shows a fetch just before; `dTex`/`dGeo` up |
| 9 | the sky's/water's per-frame passes (planar reflector at HIGH, `water.view.ts:502`) | steady, not a stall | rules itself out: no hitch, just load |

### 1.4 The water crossing (the reproducible one)

What crossing the surface actually does, per frame, today:

- `water.view.ts:962-972`: `submerged` ramps 0→1 over ~0.15 m of camera
  height; `environment.view.ts:1462` hands it to `drown`, which writes
  fog and exposure UNIFORMS only (`:1370-1400`) — no rebuild.
- `camera.view.ts:41, :199-201, :394`: swimming switches the shot to
  `swim` (higher over the water), a lerp of the same shot fields.
- HIGH's planar reflector (`water.view.ts:502-505`): three's reflector
  detects the camera behind its plane (`ReflectorNode.js:464`) and CLEARS its
  target instead of rendering it (`:466-478`) — a state flip every crossing.
- `water.view.ts:870-898`: the plop and the swish are synthesised ONCE and
  cached; the FIRST plop is a synthesis on the frame.

None of those is a stall by inspection, so the crossing hitch is a
first-use compile (the sheet drawn from BELOW is the same `DoubleSide`
material, `water.view.ts:515`, so probably not that) or something the
recorder will name in one crossing. WP1 reproduces it with the probe and
reads the deltas; do not fix it from this table.

### 1.5 What was NOT measured, and why

The Chrome extension pulled the game tab to `document.hidden` on every tool
action, so rAF never ran long enough for a trace; nine forced frames were
recorded twice. The recorder script is ready (§5.2) and needs a human to
leave the tab in front for 30 s. Until then §1.3's order is a reading of the
code, and the plan's first deliverable is the number.

---

## 2. The design

### 2.1 A hitch logger (framework, `packages/client/src/hitch.ts`)

A ring of the last ~240 frames, sampled INSIDE the frame loop after
`view.render()` (`createApp.ts`, beside the smoothed rows), each entry the
raw frame interval and the counters that name a cause: pipeline cache size
(`renderer._pipelines.caches.size`) and program count, `info.memory`
geometries and textures, entity and body counts, ticks this frame, both
governor levels, `dynamicScale`, the camera's height, JS heap where Chrome
exposes it. When a frame exceeds `max(25 ms, 2.5 × running median)`, the
logger emits one console line with the frame's deltas against the previous
one and keeps the event in `__schizo.hitches`. `?hitch` turns it on; the
panel gets a `hitches/min` row and a `p99` row (the numbers §6 is defined
on). Also: `performance.mark`/`measure` around the four CPU buckets so a
DevTools recording shows `sim`/`rig`/`avatars`/`render` as a Timings track
beside Chrome's own flame chart.

Pure JS, testable headlessly (the detector over a synthetic frame series),
render-only, no seam into the sim.

### 2.2 The wardrobe warm (framework + content)

Every material the game can draw is compiled BEFORE play, in the title's
idle time and again before seed, through `renderer.compileAsync` over a
"wardrobe" — a hidden scene holding one instance of each: every def's skin
(hero and crowd variants, both the posed-VRM path and the crowd group's
skinned mesh), one pool per prim shape (`pools.ts` — cube, capsule, sphere,
convex, heightfield…), each with the pool material AND the custom-material
path, every emitter and sprite material (blood, spray, puff, muzzle, speed
lines, dust), the lamp beam's shadow-casting variants, the water's three
graphs, the corpse. Shadow casters are compiled for the DEPTH pass too: a
warm that renders only the colour pass leaves the depth pipeline to the
first shadow frame (the lesson `lamps.ts:28-33` already records).

Content owns the wardrobe list (`content/world/wardrobe.view.ts`: the defs
come from `worldViews`, the fx from their modules' exports); the framework
owns `warmMaterials(view, wardrobe)` and the `compileAsync` call. The title
already has the hook (`hud.titleOpts.warm`, `site/main.ts:387`) and the
await before seed (`:414`); the wardrobe rides both. Exit: a whole
playthrough at `?hitch` with `dPipes == 0 && dProgs == 0` after seed.

### 2.3 No lazy builds on the frame (framework)

- Crowd groups (`avatar-crowd.ts:582`): build a group for EVERY def with an
  avatar at seed time (the skins are already warm), not on first sighting.
  The setting "Prims" still skips them all.
- Prim pools (`pools.ts:288`): pre-size from the def table — a mode knows
  its horde count — so a pool never doubles mid-wave; keep doubling as the
  fallback and log it through the hitch logger when it happens.
- Lamp beams (`lamps.ts:45`): build for every lamp-bearing def in the
  wardrobe pass; the 8-frame warm stays as belt and braces.
- Asset decode: `GLTFLoader.parse` and `AudioLoader` off the frame — a
  worker for the parse is the honest fix and a separate WP; the cheap one
  is to have warmed everything (2.2) so no parse happens after seed.

### 2.4 The crossing (content)

Reproduce with the probe alternating a station 0.4 m above and 0.4 m below
the mere's level (`x −100, z −62`, surface −4.2 m; `absolute: true`), the
recorder running, at HIGH and at MEDIUM (no reflector). Read the deltas on
the hitch frames. Fix what they name; the likely fixes, in order: warm the
material that first appears (2.2 covers it), or stop the reflector's
behind-the-plane state flip from clearing and re-allocating anything
(force a cheap `hasOutput` path), or move the first plop synthesis to the
wardrobe pass. Exit: twenty crossings, zero hitches.

### 2.5 The governors made invisible (framework)

A resolution step reallocates the AO, eleven bloom mips and six DoF targets
(`governor.ts:98-100`) on the frame it lands — a step is itself the hitch it
exists to prevent. Two changes: (a) reallocate OFF the step frame — build
the next rung's targets over a few idle-ish frames, then swap; failing
that, (b) a `Steady` graphics row: dynamic resolution off, the player picks
the rung. The CPU governor is already invisible (strides only). Exit: a
forced step (`?dyn=0.8` in a dev flag) produces no frame over 25 ms.

### 2.6 GC discipline, verified (framework + content)

`docs/performance.md` §4 "Allocation discipline" states the rule; nobody has
checked it under a horde since the landscape landed. DevTools Memory →
allocation sampling for 60 s at `wood` with horde 100; every site above a
few KB/s on the frame path is a bug to fix (a `Map` per frame, a closure in
a hot loop, a `Vector3` in an update). Exit: no major GC in a 60 s
recording at HIGH, horde 100; minor GCs under 1 ms.

### 2.7 The steady state (the load half — after the stalls are gone)

The measured levers, from `docs/performance.md` §4, unchanged by this plan:
the scenery's ~395 loose groups as a `BatchedMesh` per material with
per-object culling (−1.3 ms of submit); the sim off the main thread (3–5 ms
in parallel with the 8–9 ms submit — the largest single win and the largest
risk: determinism across a worker boundary is a D-rules question and wants
its own plan); solver iterations as a feel decision (`?solver=8`). These are
WP7 and are not started until §6's stall criteria are met, because a 3 ms
saving under a 100 ms stall is invisible.

---

## 3. Work packages

### WP0 — The instrument (framework; ½ day)

1. `packages/client/src/hitch.ts`: the ring, the detector, the counters
   (§2.1). Sample after `view.render()` in `createApp.ts`'s frame body.
   `?hitch` enables; `__schizo.hitches` exposes; one console line per event.
2. `performance.mark` at the four bucket boundaries in `createApp.ts` and
   `performance.measure` after each.
3. The panel: `p99` and `hitches/min` rows (`stats.view.ts`), reset on tier
   change like `gpuMs`'s settle.
4. Test: the detector over a synthetic series (a 100 ms frame in 16 ms
   frames is an event; a 20 ms frame is not; the median tracks a 33 ms cap).
5. **A human runs it once**: §5.1, at HIGH and MEDIUM, sandbox horde 60,
   five minutes of play including a wave arriving, a death, headlights, a
   swim. Paste `__schizo.hitches` into the WP's ADR. This re-ranks §1.3.

Exit: the ADR carries a real hitch table with deltas.

### WP1 — The crossing (content; ½ day, after WP0)

§2.4 as written. The probe recipe for a hidden-tab harness is in §5.3.

### WP2 — The wardrobe warm (framework + content; 1–2 days)

§2.2. Steps: enumerate every `NodeMaterial` construction site (19 today,
grep them, list them in the ADR); build the wardrobe scene in content;
`warmMaterials` in the framework with `compileAsync` for the colour pass
and a forced depth pass for casters; hook the title's `warm` and the
pre-seed await; a test that the wardrobe names every def with an avatar and
every fx module's material export (so a new fx cannot ship un-warmed — the
same shape as the CONTENT stamp: a list the tree cannot drift from).

Exit: `dPipes == 0 && dProgs == 0` after seed on a full playthrough at HIGH
and MEDIUM, read from `__schizo.hitches`.

### WP3 — No lazy builds (framework; 1 day)

§2.3: crowd groups at seed, pools pre-sized from the mode's counts, beams
in the wardrobe. Exit: `dGeo`, `dTex` flat after seed except at spawns of
genuinely new geometry (corpses excluded by design — count them).

### WP4 — GC (framework + content; ½ day)

§2.6. Exit as stated.

### WP5 — The governors (framework; 1 day)

§2.5. Exit as stated. Note the settle logic at `createApp.ts:1122-1131`
already distinguishes its own step from a preset change; the reallocation
is the only cost left.

### WP6 — The catch-up shape (framework; ½ day, sim-adjacent)

`MAX_CATCHUP_STEPS = 2` (`authority.ts:54`) is right for a match, where the
clock is shared. In SOLO a stall followed by two-ticks-a-frame is a second
visible dip after the first; running the world a stall's worth SLOWER
(shedding the owed ticks, which `:378` already does past two) is invisible.
Make the ceiling 1 in solo and 2 online — a client-only decision about when
ticks run, not what they do; goldens must not move. Exit: after a forced
100 ms stall (a dev flag), no frame with `ticks == 2` in solo.

### WP7 — The steady state (later; its own plan)

§2.7. Not in this plan's definition of done.

---

## 4. Sequencing

WP0 first and alone. Then WP1 and WP2 in parallel (the crossing may turn
out to BE a WP2 case; if WP1's deltas show `dPipes > 0`, WP1 waits for WP2).
WP3 after WP2 (it moves builds into the warm WP2 creates). WP4, WP5, WP6
are independent of each other and of WP2/WP3 and can run in parallel on
separate worktrees. WP7 after §6 is met.

---

## 5. Measurement protocol

### 5.1 On this machine (a human at the keyboard)

`npm run preview` (the production build through workerd; vite dev hitches
on its own — unbundled modules, HMR). Open
`http://localhost:8787/?mode=sandbox&horde=60&fps=off&gfx=high&hitch`.
Click into the canvas. Play for five minutes: let the wave arrive, fire,
die once, switch the headlights on, swim across the mere and dive twice.
Press backtick for the panel; read `p99` and `hitches/min`. In the console:
`copy(JSON.stringify(__schizo.hitches))`. Repeat at `gfx=medium`. Same
sitting, both tiers, before and after every WP.

### 5.2 The recorder, until WP0 lands

`.hermes/plans/2026-09-08_hitch-recorder.js` does §2.1 from the console for
30 s: paste it into the console of a focused game tab, play, then read
`__rec.hitches` (and `__rec.med`, `__rec.p99`, `__rec.gcDrops`). It is the
prototype of `hitch.ts`; WP0 turns it into code.

### 5.3 From the Chrome extension (an agent)

A tab the extension drives goes `document.hidden` on most tool actions and
rAF stops; a screenshot forces exactly one frame. A trace is therefore not
possible from the extension alone. What IS possible: `__schizo.probe` with
`Array(6)` stations (longer holds never finish in a hidden tab), one
screenshot per frame, and reading counters between them — enough to check
`dPipes` across a single crossing (WP1), not enough for `hitches/min`.

### 5.4 DevTools, for a frame the recorder cannot explain

Performance panel, 20 s, no screenshots. Click the long frame. Main thread:
purple GC blocks → WP4; `createRenderPipeline` in the stack → WP2;
`GLTFLoader`/`decodeAudioData` → WP3; main thread idle with the GPU track
long → a GPU stall (shadow pass, texture upload), note it for WP7. The
Timings track from WP0's marks says which bucket owned the frame.

---

## 6. Definition of done for the whole plan

On this machine, production build, HIGH and MEDIUM, sandbox horde 60, a
five-minute play as §5.1 describes, in one sitting:

- **zero hitch events after seed** (`hitches/min == 0` for a frame over
  `max(25 ms, 2.5 × median)`) on both tiers;
- **twenty water crossings, zero hitches**, at both tiers;
- `p99` frame interval within 1.5× the median on both tiers;
- `dPipes == 0 && dProgs == 0` after seed on both tiers;
- no major GC in a 60 s DevTools recording at HIGH;
- the goldens byte-identical, the CONTENT stamp unchanged, all three gates
  green, an ADR per WP with its measured table, STATUS replaced.

---

## Appendix A — Pitfalls

- `renderer.info.render.calls` is cumulative (autoReset off) — read deltas
  inside the frame. `frameCalls` is per frame.
- `new Profiler({sampleInterval: 1})` really samples every ~10 ms — useless
  for a 1 ms question; wrap prototypes instead (the 2026-09-06 measurement).
- Any edit under `packages/` or `content/` makes vite full-reload the tab;
  a measurement mid-way is garbage. Use the preview build.
- `compileAsync` compiles what a scene CAN draw with a camera; a material
  never reached by the traversal (a hidden mesh, `visible = false`) is not
  compiled. The wardrobe must be visible to the warm's camera and off-screen
  for the player's, or drawn once into a discarded target.
- A depth pipeline is a different pipeline. Casters need a shadow pass in
  the warm.
- The `BEAM_WARM_FRAMES` note is the precedent: "the pools are built lazily
  as bodies stream in, so the set of shadow-casting materials is still
  growing" — pre-sizing pools (WP3) is what makes a one-shot warm complete.
- Ranged instance uploads were tried and reverted (`docs/horde-procgen.md`
  §5a); pool pre-sizing is a capacity choice, not an upload strategy.

## Appendix B — Files this plan names

`packages/client/src/createApp.ts` (frame loop, governors, `__schizo`),
`packages/client/src/render/governor.ts`, `packages/client/src/net/authority.ts`
(catch-up), `packages/client/src/render/avatar-crowd.ts`, `lamps.ts`, `pools.ts`,
`models.ts`, `audio.ts`, `frame-guard.ts`; `content/world/environment.view.ts`
(`applyResolution`, `drown`), `water.view.ts`, `camera.view.ts`, `probe.view.ts`;
`content/ui/hud/stats.view.ts`; `site/main.ts` (the title's warm);
`docs/performance.md` §3–4; ADRs 0011, 0016, 0043, 0064, 0117, 0119.
