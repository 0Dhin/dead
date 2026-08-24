# What being procedural buys the horde — a research pass

> **Items 1–3 of Part 6 have LANDED** (2026-08-13): the population ledger
> (A1), dismemberment ([ADR 0015](decisions/0015-a-limb-is-a-row-in-a-table.md)),
> and wound-driven gait + gait signatures (A5). Their findings have graduated
> to STATUS.md and to that ADR; what stays here is the reasoning that chose
> them, and items 4–10, which have not been started.

*(A companion to [horde.md](horde.md), not a replacement. That doc is the
measured present + the phased plan, phases 0–5 struck. This one answers a
different question: **our characters and our animation are generated, not
authored — does that help us hold more enemies, and what does the outside
research say we should do with it?** Every claim is marked measured /
verified-in-source / estimated, and the estimates are the ones a probe should
kill first. Written before anything was built; Part 6's first three items have
since been, and are struck there.)*

---

## Part 0 — The thing that must happen before any of this

**The live pre-flight is still owed** ([horde.md](horde.md) part 6). Phases 3, 4
and 5 landed without eyes on hardware: the loiter's look, the flow field routing
around the warehouse, and — decisive for everything below — **the `?mode=sandbox&horde=N` fps
sweep with the sidebar**. The last honest live reading predates the whole
`6200744` query-layer pass, the loiter, and the render fix.

That matters more than usual here because this repo has already retracted a
performance thesis once ("render is the bigger half" — retracted 2026-08-12) and
then half-retracted the replacement (`sim-is-the-wall-not-render`: true
pre-plan, probably not true now). **No FRAME-cost item in Part 6 is decidable
until the sweep says which of sim / rig / GPU is the wall at 200 and at 800** —
that is items 5 through 9, and they are a menu ordered by my estimate, not an
order to execute.

What the sweep does **not** gate: Part 6's items 1–3. Those are game work — the
population ledger and the A5 dividend — and they are worth building whether the
frame is tight or not.

---

## Part 1 — What "fully procedural" actually means in this codebase

Worth being literal, because the advantages are specific to which layers are
generated and which are not.

| layer | generated from | the artifact it replaces |
|---|---|---|
| **body size/shape** | `deriveBodyDims(morph)` — a pure function of ~14 floats (`engine/src/body.ts`) | a rigged character mesh per body type |
| **skeleton** | a bone TABLE, 27 bones, **every one a `box`** (`body/src/view.ts`) | a skinned skeleton + weights |
| **physics doll** | `dollParts(morph)` — a function returning 13 part defs + 12 joints | a hand-built ragdoll asset |
| **animation** | `pose()` — a pure function of (velocity, gait phase, aim, flags, tone, ground) | clips, blend trees, a state machine, per-character animation memory |
| **behaviour** | a script over `ctx` | a behaviour-tree asset |
| **navigation** | `FlowField` — 1 m raster + BFS off live static colliders (ADR 0013) | a baked navmesh |
| **the world** | **hand-authored today** (`content/world/world.ts` — the plaza, the warehouse, the ring) | — |

Two honest corrections to the premise:

- **The world is not procedural yet.** It is a curated scene. The flow field is
  what makes a generated one *possible* (nothing is baked), and horde.md treats
  proc-gen as a constraint on the plan rather than a thing that exists. This
  matters below: the single biggest advantage on this list needs a generated
  world to pay off fully, and pays off partially today.
- **A few clips do exist** — emotes and one-shots in `rig/clips.ts`. They are
  keyframed data and they are a rounding error. Everything a zombie does is
  generated.

The number that carries most of Part 2: **a drawn zombie is 27 boxes ≈ 324
triangles, all in ONE `InstancedMesh`** (`geomKey('box')` → `'box'`, so bone size
rides the per-instance matrix and never forks a pool). There is no skin, no
skinning matrix palette, no per-character mesh, no texture.

---

## Part 2 — Five advantages, ranked by what they are worth here

### A1. A character is a seed, so its EXISTENCE is optional — and that is the only unbounded lever

L4D's population lives in the world as **an integer per nav area**, materialized
into entities inside the active set and dissolved back into counts behind
(horde.md part 2). horde.md logged "wanderers as sector COUNTS" as the phase-2
leftover and it is still open.

In an authored game that trick is lossy: dissolving an NPC to a count throws
away which NPC it was, so you either persist a description per body or accept
that the world forgets. **Here identity IS a seed.** `morph` is a pure function
of `ctx.rng`, and `deriveBodyDims` is a pure function of `morph` — so
(sector, count, seed) re-materializes the *same* crowd, byte-for-byte, on every
replica, for the cost of an integer. Dissolve/materialize is lossless and free.

And the substrate is already built, which is the part I did not expect to find:

- `FlowField` already stores **16×16 m sectors** with a per-cell `blocked`
  raster (`engine/src/sim/flow.ts`). A sector's walkable cell count is its
  natural capacity — L4D's "route length × density", derived from geometry
  instead of annotated by hand.
- `distAt` is already **a flow-distance scalar**. In L4D that one field answers
  ahead/behind, spawn direction, progress and boss spacing, and Booth's slide
  says the whole spawn system dies when it breaks. Ours measures distance to
  players rather than to a safehouse, which is the right version for an open
  night rather than a level with an exit.
- `distAt(...) !== UNREACHED` is already the validity test for a spawn cell,
  and the flow test already pins the L4D invariant (nowhere a pawn can stand
  that a zombie cannot reach).

So the ledger is a content-altitude structure over sectors the sim already
owns: nominal population becomes O(sectors) instead of O(zombies), and a
**generated** world gets a correct population with nobody placing a spawner —
which is exactly the thesis Valve reached after failing twice with hand-placed
mob spawners.

**This is the advantage I would spend on first.** It is the only lever that
makes "2,000 on the map" cost nothing, it is mostly content, and it converts a
proc-gen world from a cost into the thing that feeds the horde.

### A2. An animation LOD is a shorter expression, not a second asset

With clips, a cheap animation tier is a second baked set (or a VAT) plus a
cross-fade problem at the seam. Here the far tier is already *the same function
with terms removed* — `inst.far` drops foot IK and reuses the ground answer, and
nobody authored a "cheap shamble".

There is a lot of headroom left in that direction, and it is nearly free:

**Eleven of the 27 bones are sub-pixel past the near gate** — `eyeL/R`,
`indexL/R`, `fingersL/R`, `thumbL/R`, `neck`, `shoulderL/R`. At 50 m a finger
segment is not resolvable at all. Drop the two `hand` bones as well (a judgment
call: it ends the arm at the wrist) and a far body is 14 bones instead of 27 —
roughly halving the far field's per-frame matrix composes and instance writes.

This is precisely what Unreal's Mass framework does with *representation LOD*
(skeletal 0–30 m → static mesh 30–80 → instanced static 80–200 → culled), and
what the crowd literature does with impostors. We get the same staircase
**per bone**, with no assets and no popping mesh swap — the tier boundary is a
few bones going to zero scale inside fog.

The catch is a feel one, not a technical one: an arm that ends at the wrist at
50 m in 25→150 m fog is probably invisible and possibly not. **That needs eyes,
not a test.**

### A3. The pose is a pure function of a small state vector — which is the shape GPUs want

This is the one the outside research points at hardest, and the one where our
architecture starts *past* where everyone else finishes.

The entire GPU-crowd literature is a story about getting animation onto the GPU
in spite of it being authored data: bake clips into **Vertex Animation
Textures** and read them in the vertex shader; store skeletons and skinning
weights in buffers; compute bone hierarchies in compute shaders. The
[80.lv stadium case](https://80.lv/articles/6-000-agents-on-one-game-thread-novel-high-performance-framework-for-gpu-driven-crowd-systems)
is representative: 6,000 agents, VAT + instanced meshes, **game thread 34.15 ms
→ 0.66 ms (51.7×)**, draw calls 21,369 → 276. All of that machinery exists to
work around the fact that the animation is a pile of keyframes.

**We have nothing to bake.** Our pose is already an expression. The per-character
inputs are a handful of scalars (root transform, gait phase, speed, aim pitch,
flags, tone lanes, morph factors); the outputs are 27 box matrices in one pool;
the material is one shared cel material; and `three/tsl` + `three/webgpu` are
already imported throughout `packages/client/src/render`.

What the codebase does **not** have today: any compute usage at all. No
`instancedArray`, no storage buffers, no `.compute()`. The WebGPU compute path is
entirely unexploited.

The honest scope, and it is the whole difficulty: **do not port `pose()`.** It is
~2,000 lines with two-bone IK, ground probes, the ordered arm-pass chain, the
doll blend, the overlay stack, and a golden contract that must stay byte-exact.
What is portable is the **far tier only** — a shambling biped's FK gait, which is
also the tier with the volume. Near bodies (≤ 25 m, where the fight is) keep the
CPU rig unchanged, and the goldens run with no `lodCenter` and therefore never
touch the GPU path at all.

The prize, from the last live sweep: **`rig.frame` is 7.0 ms at 800** (2.1 at
200) — and 23.4 ms at 200 with the LOD off, which is the measure of how much the
pose actually costs when you stop hiding from it.

The hard constraint that shapes all of this — stated here because it kills most
of the crowd literature outright — is in Part 3, and Part 4 is the full account
of why nothing runs on the GPU yet.

### A4. The physics body is generated too, so a CHEAPER body is generatable

`dollParts()` is a function returning a table. A 5-part far doll (pelvis, torso,
head, two legs) is expressible today without touching the doll machinery.

**I do not recommend building it**, and the reason is worth writing down so it is
not re-proposed: part count is *structural* — it goes through ops and the wire,
so a doll cannot shed parts while alive; it would have to be a spawn-time tier
plus a re-spawn on promotion. And ADR 0009's hibernate already takes the far
doll to ~0. The lever is real and the target is already dead.

### A5. Variety is a continuum, and that opens gameplay other games have to buy

L4D got ~20,000 looks out of 5 head + 5 body textures with zoned gradient tints,
and their slide notes it never touches the sim. Ours is a continuous morph
space, so the same effect is free — but the *interesting* half is that the same
property makes several mechanics nearly free that are normally expensive:

- **Dismemberment.** A drawn limb is one row in a bone table; a physical limb is
  one row in a part table. Removing an arm is: hide two bones, drop two doll
  parts, drop their joint. No mesh cutting, no cap geometry, no authored gore
  variants, no LOD variants of the variants. Very few games can do this at horde
  scale; ours can, and it is the single most legible feedback a shotgun can
  give a crowd.
- **Wound-driven gait.** Shoot a leg → drop that leg's muscle tone and stride
  scale → it drags. One parameter, no clips. A keyframed game needs a limp set
  per direction per speed; we need a multiplier.
- **A per-zombie gait signature** off the same seed as the morph: stride
  asymmetry, lean, head droop, arm-sway phase and amplitude. A crowd reads as
  individuals at zero cost and zero authoring — and it is the *movement*, not
  the silhouette, that makes a crowd look like people (Booth's commons are
  deliberately dumb; their movement is the weapon).

These are the "what would add to our game" answers, and none of them is a
performance feature. They are the dividend of the architecture.

---

## Part 3 — The research, filtered by OUR constraints

**The filter that eliminates most of the field: our simulation is deterministic
and CPU-side, because the hub runs the same `SimWorld`.** Every GPU crowd
technique that moves *behaviour* to the GPU — position-based crowd solvers, GPU
boids, GPU flow-field integration, compute-shader avoidance — is unavailable at
any price. Not "expensive": unavailable. Steering that runs on a graphics driver
cannot be bit-identical between a hub and a client.

What IS available is everything that moves *drawing* to the GPU, because
`packages/client` is derived state by construction (docs/architecture.md's
one-way seam) and can do whatever it likes.

| technique | source | verdict for us |
|---|---|---|
| **Compute-shader bone hierarchies** for the far tier | the GPU-crowd line generally; [three.js TSL compute](https://threejs.org/docs/TSL.html) is in-engine | **FITS — the big one (A3).** Render-only, goldens untouched, no determinism surface. Scope discipline is everything: far tier only |
| **Partial instance-buffer uploads** | three r185 source | **FITS, small, verified.** See 5a |
| **GPU frustum culling / indirect draw** (`BatchedMesh` + compute culling) | [three PR #28753](https://github.com/mrdoob/three.js/pull/28753) | **FITS-WITH-DOUBT.** Our pools are `frustumCulled = false` *by necessity* (a bounding sphere over world-spanning instances is meaningless), so per-instance GPU culling is the architecturally correct answer — and the GPU has never passed 8.1 ms even at 800. Do not build it until the sweep says the GPU is the wall |
| **Vertex Animation Textures / GPU skinning** | [80.lv, 51.7× game-thread win](https://80.lv/articles/6-000-agents-on-one-game-thread-novel-high-performance-framework-for-gpu-driven-crowd-systems); [NVIDIA GPU Gems 3 ch. 2](https://developer.nvidia.com/gpugems/gpugems3/part-i-geometry/chapter-2-animated-crowd-rendering) | ⚠ **THIS VERDICT'S PREMISE HAS EXPIRED — see [animation-scale.md](animation-scale.md) §4.** It read "N/A — and that is a win, not a gap. The entire technique is a workaround for authored clips and skinned meshes. **We have neither.**" Both halves are now false: `content/animlib.glb` carries 116 authored clips (12 of them zombie), and every pawn and zombie has worn a VRM since 2026-08-23 — 112 draw calls at horde 800 against the prim pool's 57, and 870 before the avatar LOD landed. The CONCLUSION still holds, but on a different argument: a baked skin competes with PRIMS at the far tier, not with skinned meshes, and 324 untextured triangles beats any decimated skin. Read it for the *architecture* (all per-instance state in buffers, CPU sends scalars), and re-argue the method against the sweep |
| **Representation LOD tiers** | [UE Mass Entity](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-mass-gameplay-in-unreal-engine): skeletal 0–30 m, static 30–80, ISM 80–200, culled 200+, plus an "Off" significance | **SHAPE TRANSFERS.** Ours is the same staircase expressed per-bone (A2), plus A1's fourth tier — *not drawn, not simulated, a count in a sector* |
| **Impostors / octahedral billboards** for the far field | [Amplify Impostors](https://80.lv/articles/new-optimization-solution-amplify-impostors); the standard crowd answer | **DECLINE, and say why once.** This is the technique the literature pushes hardest and the one our art style makes pointless: a far zombie is already 324 triangles of untextured boxes, cheaper than most impostor setups, and the night fog (25→150 m) plus A1's despawn band already delete the distance an impostor would serve |
| **Swarm-as-unit, individuals near the player** | [WWZ / Saber Swarm Engine](https://blog.de.playstation.com/2019/12/16/entwickler-von-world-war-z-erklren-euch-wie-sie-einen-schwarm-von-500-rennenden-zombies-erschaffen/), 500–1,000 | **ALREADY CONVERGED** — packs + the attack budget + the depth LOD |
| **Gaussian-splat crowds** | [CrowdSplat, 2025](https://arxiv.org/pdf/2501.17792) | **N/A** — photoreal avatars, wrong art direction, and it re-introduces per-character baked data (the thing we are free of) |
| **Anything that runs steering on the GPU** | [webgpu-crowd-simulation](https://github.com/wayne-wu/webgpu-crowd-simulation) and the PBD-crowd line | **CONFLICTS — structurally.** See the filter above. Worth reading for the *spatial-hash* pattern only, which we already have on the CPU as `ctx.peers` |

---

## Part 4 — The GPU question: why nothing runs there yet, and what could

*(Asked directly, 2026-08-13: "everything is running on the CPU — shouldn't we
be using the GPU more?" It is the right question and it gets re-asked every
time the horde grows, so the answer lives here rather than in a chat log. The
short version: **the GPU is about half-loaded, not idle, and only ~30 % of the
CPU bill is even eligible to move.**)*

### 4a. Where the frame actually goes

Last live sweep, 800 bodies, Chrome/WebGPU, ms per frame:

| | cost | can it move? |
|---|---|---|
| **sim** | 17.7 | **No** — structurally, not for want of trying (4b) |
| **rig** (procedural posing) | 7.0 | **The far tier, yes** (4c) |
| **GPU** | 8.1 | already there — and that is half a 16.7 ms budget |

One caveat that cuts in our favour: that 17.7 predates `6200744`'s query-layer
halving. If live sim is now ~9–10 ms, the rig is ~40 % of the CPU rather than
28 %, and the case below gets stronger. **Unmeasured** — the owed sweep again.

### 4b. The sim cannot move, for three independent reasons

Any one of these would be fatal on its own.

1. **Bit-exact determinism.** The hub and every client must produce identical
   floats (D1–D7, docs/determinism.md). GPU float behaviour is not reproducible
   across vendors or drivers — FMA contraction, transcendental precision, and
   reduction order all vary. The measure of how strict this bar is: we run
   `@dimforge/rapier3d-deterministic` precisely because `enhanced-determinism`
   forbids Rapier's *own* SIMD and parallel paths. A GPU cannot clear a bar
   that CPU SIMD already fails.
2. **Latency.** GPU work is submitted and read back asynchronously, typically
   1–3 frames. `auth.step` runs the 60 Hz ticks synchronously inside the rAF
   callback (`client/src/createApp.ts`): tick N must be finished before tick
   N+1 begins. There is nowhere to hide a readback.
3. **Rapier is wasm on the CPU.** There is no GPU Rapier, and writing one is
   not a project.

This is a structural fact, not a performance judgement, and it settles more
than physics: it is also why crowd steering, separation and flow-following for
**real** zombies stay on the CPU forever. `ctx.peers` is not a stopgap.

### 4c. The rig has not moved for reasons that are specific — and fixable

Not reluctance. Four things, in the order they bite:

- **`pose()` reaches into the world.** It raycasts Rapier (ground probes,
  foot-plant IK, the wall ward, the frontal brace), reads sim part transforms
  for the doll blend, and reads wield pairs and seat occupancy. A compute
  shader reaches none of that. **This is the actual blocker.**
- **The far tier is the exception, and it is already probe-light.** `inst.far`
  drops foot IK and caches the ground answer to one ray per `GROUND_RECHECK`
  (8) poses — at stride 4 that is one ray per ~32 frames. Small enough to hand
  *in* as an input instead of querying, which is exactly what makes the far
  tier portable and the near tier not.
- **The goldens pin the rig byte-exact**, and they call `frame()` with no
  `lodCenter`, so they take the full-rate CPU path. That cuts both ways: a GPU
  far tier structurally *cannot* move a golden, and the near-field rig can
  never move without giving up the contract.
- **No profile ever pointed here.** The GPU has never passed 8.1 ms, even at
  800 bodies and 1.45 M triangles. This repo's rule is that estimates lose to
  profiles, and it has already retracted "render is the bigger half" once.

### 4d. WebGPU is already here; compute is not

`three/tsl` and `three/webgpu` are used throughout `packages/client/src/render`
— cel, sky, skids, emitters, tire. That is the **node-material** path. Compute
(`instancedArray`, storage buffers, `.compute()`) is a separate API and the repo
contains **zero** usage of it. Unexplored, not rejected.

### 4e. What CAN move, ranked

**1 — A render-only far horde.** The one that changes what "larger numbers"
means, and the natural twin of A1: *A1 makes population unbounded in the sim
ledger; this makes it unbounded on screen.*

Past the retirement band (~95 m) inside fog that saturates at 150 m, a body does
not need to exist in the sim — it needs to be a silhouette on the horizon. That
can be a pure GPU crowd: a compute shader advancing a few thousand agents with
crude separation, drawn as instanced boxes. **Zero sim presence, zero wire cost,
zero determinism obligation** — it is render-only like `fx`, so two clients
seeing different distant silhouettes desyncs nothing. Nothing ever "converts":
the Director still spawns real bodies at 52–78 m, and the decoration is never
that close.

What it would need and what it costs, honestly:

- The flow field is `private` on `SimWorld`, reachable only through
  `ctx.flowAt`. A render system would need a read-only accessor — a small
  framework edit with no determinism surface. Or skip it: at 100 m in fog,
  "walks vaguely toward the players" is indistinguishable from pathfinding.
- It is a **second implementation of a shambler**, which is an architecture
  smell and should be named as one. The mitigation is keeping it tiny (position,
  heading, gait phase) and keeping the boundary hard — a decoration must never
  be close enough to shoot at.
- It **adds** GPU load, and needs eyes: a distant crowd that moves wrong reads
  wrong even in fog.

**2 — The far-tier pose in a compute shader.** The measured CPU prize: up to
~7 ms/frame at 800. Inputs are ~16–20 floats per character (root transform, gait
phase, speed, aim, ground Y, morph factors); outputs are 14–16 bone matrices
written *straight into the instance buffer*, which also deletes that pool's
upload traffic for far bodies (5a becomes moot for them). Goldens untouched.

**3 — GPU per-instance culling with indirect draw.** *Do this one first*,
because it **reduces** GPU load and buys the headroom 1 and 2 spend. Our pools
are `frustumCulled = false` by necessity, so all ~21,600 bone instances at 800
are submitted in the main pass **and in every shadow pass** — including the
moon's, whose box is only ±45 m around the origin, so most of an 800-body ring
is submitted and then clipped. Supported in three r185
([PR #28753](https://github.com/mrdoob/three.js/pull/28753)), but be honest
about the size: it means migrating `pools.ts` from `InstancedMesh` to
`BatchedMesh`/indirect. Framework altitude, ADR-worthy, not a flag flip.

**4 — Sim-body interpolation in the vertex shader.** `pools.frame` composes a
matrix per visible body per frame (prev→curr lerp + error decay + slerp). Upload
prev+curr once per *tick* and let the shader lerp by a uniform alpha. Small for
zombies (their drawn body is rig bones, not sim bodies) but real for everything
else, and it composes with 2.

**5 — FX and particles as compute.** `emitters`/`skids`/`puff` are CPU-driven
billboards. Standard work, not our wall, low priority.

### 4f. What must never move

The sim, in any part. Crowd steering for real bodies. The near-field rig
(goldens + probes + doll blend). See 4b and 4c for which reason applies to
which.

### 4g. Two caveats worth more than they look

- **The GPU is not idle.** 8.1 ms of a 16.7 ms budget at 800, with up to three
  shadow-casting lights. Options 1 and 2 spend GPU to save CPU; option 3 is the
  one that funds them.
- **The bigger untapped resource may be the other CPU cores.** We use exactly
  one thread — no workers, no `SharedArrayBuffer`, anywhere in the repo. The sim
  cannot go to the GPU, but a fixed-tick sim in a **worker** stays perfectly
  deterministic (still one thread, still ordered) and would decouple a sim hitch
  from frame rate. The cost is real: `packages/client` reads `world.bodies`
  records directly all over, so the boundary means copying ~11k transforms per
  tick or a SharedArrayBuffer redesign. Bigger than anything else on this page,
  and only worth looking at if the sweep says the sim is still the wall *after*
  A1 caps how many bodies exist at all.

---

## Part 5 — Two concrete leads, both verified in source, neither measured

### 5a. The instance buffer re-uploads at full CAPACITY every frame — ATTEMPTED AND REVERTED 2026-08-24, and the post-mortem is the valuable part

Built exactly as sketched (one merged span per pool per flush, `touch()`-only
marking, ranges never cleared pool-side), correct by its own headless tests —
and **reported as lower fps the first time anyone ran it live.** Measured in
the browser, same scene (`?mode=sandbox&horde=300`), `GPUQueue.writeBuffer`
patched to count:

| | whole-buffer uploads | ranged uploads |
|---|---|---|
| writeBuffer traffic | 39 MB/s | **792 MB/s** |
| writeBuffer CPU | 6.6 ms/s | **504 ms/s** |
| render CPU per pass | 1.36 ms | 19.6 ms |

A subrange that uploads TWENTY TIMES the bytes of the full buffer it was
meant to shrink. The span arithmetic caps at buffer size, so the inflation is
inside three r185's WebGPU backend: the WebGL fallback's `updateAttribute`
verifiably honours float-indexed ranges (and clears them after upload — this
section's original sketch was read from that path), but on WebGPU an
instanced attribute's update flows through the node/binding machinery, whose
own range bookkeeping speaks of "uniform indices" — different units. The ~16×
byte inflation is consistent with a float-indexed range being re-scaled by an
item stride a second time. Not diagnosed to the exact line; diagnosed to the
backend, by measurement, twice.

**Re-attempting this requires reading `WebGPUAttributeUtils`/`NodeUniformsGroup`
in three's current release first, and a live writeBuffer count as the gate**
— the headless tests pinned the attribute-side contract perfectly and were
blind to the backend, which is exactly what "NOT MEASURED, and it may be
nothing" was warning about. It was not nothing; it was negative.

Phase 5 made uploads *dirty-tracked per pool* (`pool.dirty`), which fixed the
pools that never change. It did not help the one pool that matters: **every bone
of every character in the world lives in the single `box` pool**, so any moving
character marks it dirty, every frame.

What that costs, read out of three r185's WebGPU backend
(`WebGPUAttributeUtils.updateAttribute`): with no update ranges set, the upload
is `device.queue.writeBuffer(buffer, 0, array, 0)` — **the whole array, which is
`capacity`, not `used`**, and `PrimPools.grow()` doubles capacity.

| horde | bone instances | pool capacity | bytes/frame | at 60 fps |
|---|---|---|---|---|
| 200 | ~5,400 | 8,192 | 512 KiB | ~31 MiB/s |
| 800 | ~21,600 | 32,768 | 2.0 MiB | ~126 MiB/s |

(27 bones × N, plus the world's other boxes; 64 B per instance matrix.)

Most of that is waste by construction: the LOD stride means only ~¼ of the far
field re-poses on any given frame, and the rest of the buffer is bit-identical
to what the GPU already holds.

**The fix is available and small:** the same `updateAttribute` path honours
`attribute.updateRanges` and issues one `writeBuffer` per range —
`addUpdateRange(start, count)` on `instanceMatrix`, tracked as a dirty span (or
a few spans) per pool instead of a boolean. Slots are already dense and
swap-packed, so a min/max span per pool is a one-line-per-write bookkeeping
change.

**NOT MEASURED, and it may be nothing.** A 2 MiB `writeBuffer` to a
`DynamicDrawUsage` buffer is fast on desktop, and the GPU has never been the
wall in a sweep. This repo's rule applies to my estimate as much as anyone's:
*estimates lose to profiles.* It is on this list because it is cheap to try and
trivially reversible, not because I know it wins.

### 5b. `RigidBody.setEnabled(false)` is a different primitive from sleep

Phase 3's most useful finding was a negative: **Rapier wakes any translated body
on the next `step()`, even with `wakeUp: false`** — so "sleep the far capsule and
carry it by placement" is impossible, measured, reverted, and recorded. The
phase settled for the loiter (bodies that genuinely stop moving) and retired its
≤ 6 ms target as unreachable *while far bodies stay physical*.

The pinned build is `@dimforge/rapier3d-deterministic 0.19.3`, and it exposes
`RigidBody.setEnabled(enabled)` — documented in the shipped typings as *"disable
this rigid-body **and all its attached colliders**"*, and in Rapier's own docs as
excluded from collision detection and dynamics. **That is not sleep.** The reason
sleep-and-carry failed — a body that is stepped gets woken by the step — does not
apply to a body the pipeline does not step.

Before anyone designs on this, it wants the same five-line probe phase 3 wrote:

1. **Does it actually leave the step cost?** Take `rest-800` (12.2 ms today,
   ~60 % Rapier) and disable every hibernating body's capsule. The frozen-capsule
   probe already measured the ceiling of this shape at **4.00 ms**.
2. **What happens to queries?** A disabled collider leaves the broad-phase, so
   sight rays, bullets and the truck's bumper will pass through it. Everything
   phase 3 already specified applies — promotion before contact matters, a
   promotion budget, marked waves exempt — and the failure mode is worse than
   before, because a body that is merely asleep still stops a bullet and a
   disabled one does not.
3. **Determinism.** Enable/disable must be a pure function of replicated state,
   identical on hub and client, or the two worlds step different body sets. The
   hibernate LOD already lives under exactly this discipline, so the pattern
   exists — but this one changes what Rapier integrates, not just what a script
   writes.

And one thing that is **not** on the menu, checked so nobody looks: there is no
per-body way to make a far doll cheaper to solve.
`RigidBody.setAdditionalSolverIterations` only ADDS iterations;
`numSolverIterations` is world-wide.

---

## Part 6 — What to build, ranked by what it buys the GAME

Performance work that nobody can feel is not worth doing, and this page has
plenty of it. So the ranking is by **what a player would notice**, with the
frame cost as the second column rather than the first.

| # | the work | what a PLAYER gets | what the FRAME gets | altitude | gated on |
|---|---|---|---|---|---|
| ~~1~~ | **A1 — LANDED** (`1ce0925`) — population as a pure function of place | a world that stays full however far you walk; the horde stops being a thing placed near spawn | O(sectors) instead of O(zombies); nominal 2,000+ | mostly content | nothing — buildable now |
| ~~2~~ | **A5 — LANDED** (`28bfc92`, ADR 0015) — dismemberment | the single most legible feedback a shotgun can give a crowd; a horde you are visibly carving into | ~free (a bone row + a doll part row) | content + a small body seam | nothing |
| ~~3~~ | **A5 — LANDED** (`f31cc8a`) — wound gait + gait signature | crippling a leg *reads*; a crowd that moves like individuals instead of one animation | free (parameters, no clips) | content | nothing |
| **4** | **4e-1** — the render-only far horde on the GPU | the horizon is full of them; "endless" becomes something you can SEE, not infer | GPU-only, no sim/wire cost at all | render + one read-only accessor | eyes, and the GPU headroom from #6 |
| **5** | **A2** — far-tier bone LOD (14–16 of 27 bones past 50 m) | nothing, if it is right | roughly halves far-field pose + write cost | render | **eyes** (does an arm ending at the wrist read at 50 m in fog?) |
| **6** | **4e-3** — GPU per-instance culling / indirect draw | nothing directly — it *funds* #4 and #7 | cuts the main pass and every shadow pass to what is actually visible | framework, ADR | sweep says the GPU matters |
| **7** | **A3 / 4e-2** — far-tier pose in a compute shader | nothing directly; it is what lets the numbers above go up | up to ~7 ms/frame at 800 | framework, ADR | sweep says the rig is the wall |
| **8** | **5a** — update-range instance uploads | nothing | unknown, possibly nothing — cheap to find out | render | measure first |
| **9** | **5b** — the `setEnabled` probe, then the phase | more bodies affordable at once | the far field's remaining Rapier cost | probe: trivial. Phase: engine ADR | probe result + sweep |
| **10** | **horde.md phase 6** — multiplayer hordes | hordes with a friend | interest management | netcode ADR | when match hordes matter |

**Order, with the dependencies made explicit** (1–3 are struck):

0. **The live pre-flight sweep** — owed since phase 5, and 6/7/8/9 are guesses
   without it. (horde.md part 6: the Director played, the loiter's look, waves
   around the warehouse, the boost drive-through, a two-player localhost match.)
   It does **not** gate 1, 2 or 3 — those are game work, not frame work.
1. ~~**1 → 2 → 3.**~~ **DONE.** All three were things a player feels and none
   needed the sweep. None has been seen on real hardware, which is now the
   largest owed item on this page: whether a limp reads at prim scale, whether
   an arm coming off reads in fog at night, and whether the density geography
   is legible while walking are all questions tests cannot answer.
2. **6 before 4 and 7**, because 6 gives GPU headroom and the other two spend it.
3. **9's probe early** (it is five lines); its phase only if the probe holds AND
   the sweep still says the sim is the wall at the population we ship.
4. **10 last**, unchanged — and note A1's active set IS the natural interest
   set, so 1 and 10 are one design with two consumers.

## Part 7 — Explicitly NOT recommended

Written down so they are not re-proposed on instinct:

- **Impostors / billboards for the far crowd** — our far body is already cheaper
  than the impostor would be (Part 3).
- **GPU simulation of any body that MATTERS** — structurally impossible under
  the deterministic hub, not merely expensive (Part 4b). The render-only far
  horde (4e-1) is not an exception to this rule; it is decoration that never
  touches the sim, and keeping that boundary hard is the whole design.
- **VAT / GPU skinning** — solves a problem we do not have.
- **Runtime Recast/Detour** — already declined in horde.md and settled by
  [ADR 0013](decisions/0013-flow-over-procedural-ground.md).
- **ORCA / RVO** — already declined; zombies in a crush should shove, not yield.
- **Per-body solver-iteration tuning** — the API only goes up (Part 5b).
- **Re-bucketing the capsule pools** — phase 5's `visible = false` already took
  the ~200 morph-varied capsule pools out of every pass; a biped never draws its
  capsule at all.
- **A reduced-part far doll** — expressible, but hibernate already took that
  cost to ~0 (A4).

---

## Sources

- Michael Booth, *The AI Systems of Left 4 Dead* — [deck](https://steamcdn-a.akamaihd.net/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf) (the population/pacing spine; already digested in horde.md part 2)
- [80.lv — a GPU-driven crowd framework, 6,000 agents](https://80.lv/articles/6-000-agents-on-one-game-thread-novel-high-performance-framework-for-gpu-driven-crowd-systems) (VAT + instancing; the 51.7× game-thread number)
- [NVIDIA GPU Gems 3, ch. 2 — Animated Crowd Rendering](https://developer.nvidia.com/gpugems/gpugems3/part-i-geometry/chapter-2-animated-crowd-rendering)
- [Unreal Mass Entity / Mass Gameplay overview](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-mass-gameplay-in-unreal-engine) (representation LOD tiers)
- [three.js TSL specification](https://threejs.org/docs/TSL.html) and [StorageBufferNode](https://threejs.org/docs/pages/StorageBufferNode.html)
- [three.js PR #28753 — BatchedMesh instancing, sorting, frustum culling on WebGPU](https://github.com/mrdoob/three.js/pull/28753)
- [wayne-wu/webgpu-crowd-simulation](https://github.com/wayne-wu/webgpu-crowd-simulation) (GPU PBD crowds — read for the spatial hash, not the method)
- [CrowdSplat, 2025](https://arxiv.org/pdf/2501.17792) (Gaussian-splat crowds)
- [Saber's Swarm Engine on WWZ's 500+ zombies](https://blog.de.playstation.com/2019/12/16/entwickler-von-world-war-z-erklren-euch-wie-sie-einen-schwarm-von-500-rennenden-zombies-erschaffen/)
- [Rapier rigid-bodies guide](https://rapier.rs/docs/user_guides/rust/rigid_bodies) + the shipped `@dimforge/rapier3d-deterministic-compat@0.19.3` typings (`setEnabled`, `setAdditionalSolverIterations`)
- In-repo, and the load-bearing half: [horde.md](horde.md), [STATUS.md](../STATUS.md), ADRs [0009](decisions/0009-the-doll-hibernates.md) / [0010](decisions/0010-creature-lod-is-distance-not-capability.md) / [0012](decisions/0012-the-horde-is-not-a-sum-of-creatures.md) / [0013](decisions/0013-flow-over-procedural-ground.md), `engine/src/sim/flow.ts`, `body/src/view.ts`, `client/src/render/pools.ts`
