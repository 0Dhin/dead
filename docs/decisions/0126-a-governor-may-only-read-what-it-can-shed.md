# 0126 — A governor may only read what it can shed, and a scene is not one object per thing

**Status:** accepted, 2026-09-09 (branch `dhin`). The scenery batching shipped,
was reported broken, and is fixed by a redesign — see "The rocks" below;
`?batch=off` is its dial. Framework:
`packages/client/src/render/governor.ts` (`governorSignals`),
`packages/client/src/createApp.ts` (it calls it),
`packages/client/src/render/rig.ts` (the far band's glide cadence),
`packages/client/src/render/batches.ts` (new — the per-cell scenery batches),
`packages/client/src/render/models.ts` (the `static` latch hands over to them),
`packages/client/src/render/warm.ts` + `view.ts` (`WarmView`, the addendum).
Tests: `packages/client/test/scenery-batches.test.ts` (new),
`site/test/scenery-draws.test.ts` (rewritten around the new mechanism),
`site/test/rig-far-lod.test.ts` and `site/test/rig-glide.test.ts` (the cadence),
`site/test/governor.test.ts` (the signals). Render domain throughout: **no
CONTENT re-stamp, no golden moved.**

## Context

The report was **"even with the graphics on low we are getting a low fps, and
it is worse around zombies."** It is true, it is not the zombies, and the
reason no preset helps is that the frame was never GPU-bound.

Measured live on `desktop/3 — nvidia/ampere`, LOW, frame cap off, standing at
spawn, by wrapping `world.step`, `rig.frame`, `avatars.frame`, `view.render`
and three's own `_bindings.updateForRender` / `_nodes.updateForRender` /
`backend.draw` in the page:

| world | frame | sim | rig | avatars | render submit | GPU | draws |
|---|---|---|---|---|---|---|---|
| `horde=0` | 9.9 ms (96 fps) | 0.6 | 0.2 | — | **8.0** | 2.3 | 288 |
| `horde=100` | 17–20 ms (45–56) | 3.3–6.6 | 1.4–2.2 | 0.8–1.5 | **9.7–10.7** | 2.4–4.0 | 314 |
| `horde=400` | 26 ms (39) | 7.5 | 4.8 | prims | **9.6** | 3.9 | 288 |

The GPU never passes 4 ms of a 26 ms frame. Every lever a graphics preset owns
buys GPU time, so LOW changes nothing that matters — and **the world with no
zombies in it already costs 9.9 ms, 8 of them in the submit.**

Three findings came out of that sitting. They are one ADR because they are one
loop: the scenery makes the frame long, the long frame makes the governor shed,
and the shed makes the far field more expensive, which makes the frame longer.

## 1. The scenery was 821 render objects

Hiding the ~694 scenery groups, same page load, is the whole size of it:

| | frame | render submit | bindings | node graphs | draws | GPU |
|---|---|---|---|---|---|---|
| `horde=0`, as shipped | 9.9 | 7.9 | 1.83 | 1.07 | 288 | 2.1 |
| `horde=0`, scenery hidden | **4.9** (187 fps) | **3.7** | 0.77 | 0.24 | 62 | 1.4 |
| `horde=400`, as shipped | 26.1 | 9.6 | — | — | 288 | 3.9 |
| `horde=400`, scenery hidden | **16.9** | **5.7** | — | — | 62 | 2.7 |

**3.1–4.2 ms, and the GPU barely notices.** It is per-render-object CPU:
three updates a binding and a node graph and issues a draw for each of 821
meshes, of which ~226 survive culling. `docs/performance.md` had this at
**1.3 ms** — a number taken before [ADR 0120](0120-a-rock-is-stood-on-where-it-is-seen.md)
put 491 rocks on the map, and stale by 3×.

**Why `BatchedMesh` and not the obvious thing.** Instancing was built, measured
and reverted: a pool's bounds are the union of its placements, the scatter
averages 3.6 placements per archetype over a 512 m map, and the ±45 m shadow
box then drags nearly every pool in — 88 shadow draws and 464 k triangles
against 12 and 13 k, a 35× regression, with no cell size that recovers it.
`BatchedMesh` is the one shape that keeps both halves: many geometries behind
ONE render object, and `perObjectFrustumCulled` testing every instance on its
own bounds — including from `onBeforeShadow`, with the shadow camera, which is
exactly what instancing lost.

**Be precise about what collapses, because the probe will not show it.** On
three r185's WebGPU backend a batch is not one multi-draw call: `WebGPUBackend`
loops `passEncoderGPU.draw()` once per surviving instance and calls
`info.update` for each, so `renderer.info.render.drawCalls` is **unchanged** by
this work. What collapses is the RENDER OBJECT — one `_projectObject` visit,
one binding update, one node-graph update, one pipeline and bind-group set,
instead of 682 of each. Which is exactly where the measurement said the time
was: hiding the scenery moved `bindings` 1.83 → 0.77 ms and `nodes`
1.07 → 0.24, while `backend.draw` was 0.57 ms in total.

The shipped map folds **682 of 821 meshes into 178 per-cell batches** (the
bucketing is "The rocks" below; the first cut used one batch per material and
had to be redesigned). The remaining
139 are the tree leaves, and the reason is a real boundary rather than caution:
three assigns the per-instance matrix INTO `positionLocal` before a material's
own `positionNode` runs (`three/src/nodes/accessors/Batch.js`), so a graph that
reads `positionLocal` reads a different quantity once batched — and the leaf
sway's amplitude is `positionLocal.y`, the card's height up the trunk, which
would become its height above the batch origin. A tree on a hill would sway
with the hill. Making the leaves batchable means baking the local height into
an attribute, which belongs beside the sway in content, not here.

Everything else two meshes could disagree about — attribute layout,
indexed-ness, `castShadow`, `receiveShadow`, layer mask, `renderOrder` — is in
the batch KEY rather than assumed, and every call that can throw is inside a
`try` that falls back to leaving the mesh exactly where it was. **A batching
bug has to be able to cost a frame's worth of draw calls, never a missing tree.**

A second saving rides along: a root whose every drawable has been adopted is
removed from the scene, so those nodes leave `scene.updateMatrixWorld` too —
a walk that costs ~2.2 ms over ~4,500 nodes, most of them scatter.

## 2. The load governor was reading a cost it cannot shed

`governorStep`'s overload signal was `ticks >= 2 || sim+rig+avatars > GOV_HI_MS`,
and its relax signal required `ticks <= 1`. The tick term is the bug, and the
argument is one line long:

> **At a 60 Hz sim, "the frame stepped two ticks" is very nearly "the frame
> rate is under 60."**

Any frame longer than DT eventually owes a second step. So a machine held under
60 by its *render submit* — a cost with no lever in this governor — trips the
signal several times a second for ever. Measured at `horde=100` on a discrete
desktop: **the level sat at 2 for 287 consecutive frames while the work it can
shed ran at 5.8 ms of its 15 ms allowance**, 39%, with 4% of frames stepping
twice. That is exactly the failure `GOV_COOL_PENALTY`'s own note describes
("shed level 2 on a machine at 36% of its CPU budget, halving the pose rate
twice for nothing"), arriving by a second road — and 4% of frames is enough to
drain the cool counter faster than the calm ones repay it.

`governorSignals` derives both halves from one predicate: a catch-up step is
evidence only when there is something worth shedding, and a machine whose
sheddable half is inside `GOV_LO_MS` is relaxed whether or not it is closing a
60 Hz frame.

## 3. …and the shed made the far field more expensive

`rig.ts`'s glide (the rigid carry that stops a strided body holding still,
[ADR 0088](0088-a-skipped-frame-glides.md)) was gated `inst.far && loadShed === 0`
— switched ON for the whole far field the moment the governor engaged, on the
reasoning that a shed stride of 8 or 16 makes the held jump grow. The reasoning
is right; the cure was far too strong. Measured at `horde=400` under shed 2:

| in `rig.frame` | calls/frame | ms/frame |
|---|---|---|
| `glide` | **359** | **2.79** |
| `pose` | 35 | 2.03 |

The biggest single row in the rig, spent on bodies past 50 m inside a fog that
starts at 25 — and spent only while the machine was already behind. Patching
the early-out to unconditional, same sitting: rig **5.13 → 2.93 ms**, frame
26.3 → 23.0 (38.6 → 42.9 fps).

The rule that landed is narrower than that patch and states the intent: **the
shed may stretch how often a far body is POSED, never how often it MOVES.** Its
silhouette advances every `RIG_LOD_STRIDE_FAR` frames at every level, written
as the stride's own phase so the guarantee is structural. At shed 0 that is
bit-identical to the old behaviour — the pose stride already *is* the far
stride, so every frame the glide could run on is a frame the pose already ran,
and no far body glides at all. Under shed 2 it is three glides per sixteen
frames where it was fifteen.

**Measured after, by driving `rig.frame` directly at `horde=400` with the sim
stepping between frames** (404 instances, bands 22/39/344):

| shed | `rig.frame` ms | poses/frame | pose ms | glides/frame | glide ms |
|---|---|---|---|---|---|
| 0 | 9.04 | 127.2 | 8.15 | 276.8 | **0.30** |
| 1 | 8.11 | 66.1 | 6.50 | 337.9 | **0.98** |
| 2 | 5.55 | 35.6 | 3.48 | 368.9 | **1.52** |

Read the RATIO, not the milliseconds. **Glide was 79% of `rig.frame` before
this change (2.79 of 3.51 ms) and is 27% after (1.52 of 5.55).** The absolute
numbers across the two sittings are not comparable and must not be quoted as a
delta: the machine drifted about 2× between them, which the sim's own tick
shows plainly — 4.31 ms/tick for the same 400 bodies in the morning, 7.9–10.2
in the afternoon (`docs/performance.md` §3, "the machine drifts with heat").

The second row of that table is the one that says the fault is gone: **the
shed's ladder now runs the right way**, 9.04 → 8.11 → 5.55, because shedding
buys pose time and no longer spends it on glide.

## Consequences

- **`npm run probe`'s baseline is UNCHANGED, and that is correct**, because
  the probe boots the default build and the default no longer batches. Taken
  once with `?batch=on` it moves in three ways worth knowing before anyone
  reads the fourth as a failure: `geometries` drops from 159–228 to a flat
  **94** at every station and tier (the per-archetype geometries live inside
  three batch geometries); `textures` rises by 20 (each batch carries its
  matrices, indirect and bounds textures); `triangles` rises 0.5–1.5%, because
  a batch culls an instance on the geometry's bounding sphere where a loose
  mesh used its own, which is very slightly more conservative. And
  **`drawCalls` does not move at all**, for the backend reason above. Pass
  counts are untouched. Re-baseline when the default flips.
- **`site/test/scenery-draws.test.ts` was rewritten, not deleted.** It pinned
  "every scenery mesh carries real bounds and is individually culled", which is
  still exactly the property at risk — it now asks three's own
  `BatchedMesh.onBeforeRender` what a camera would submit, which is a better
  measurement than the frustum test it used to do by hand. Its stub also gained
  `fixed: true` on the scatter's bodies, which is what the real world has and
  what the `static` latch reads; without it the suite measured a pre-adoption
  scene and would have passed for ever.
- **[ADR 0088](0088-a-skipped-frame-glides.md) is amended, not reversed.** A
  skipped frame still glides, and a glided frame is still a rigid carry of the
  last pose; the far band's cadence is now stated instead of being a
  side-effect of the governor's level.
- **What is NOT verified.** Nothing here has been looked at by a human on real
  hardware yet: the far field's motion at shed 2 is a quarter of the glide it
  had for two days, and the honest question is whether a body at 60 m in fog
  advancing at 15 Hz reads — the same question ADR 0088 left open at 15 Hz
  LIMBS, now asked of the silhouette. The batched scatter has not been looked
  at either, and a batch is exactly the kind of change that is correct in a
  count and wrong in a frame.
- **Still open, and now the largest thing left:** the frame is CPU-bound with
  the sim and the submit serial in one `rAF` (PLAN §2.9), and the far tier's
  pose is still CPU work (PLAN §4). Neither moved here.

## The rocks — reproduced, and fixed by removing the mapping

**Reported: "with `?batch=on` the rocks flip to different types constantly, and
parts of trees do it too; `?batch=off` stops it."** The first cut of the
batching was the cause.

**Everything on the CPU side was correct**, which is what made it hard to see:
all 189 batch geometries had their data at exactly the arena offset their draw
range pointed to (the check a wrong SHAPE fails), 680 of 682 instances mapped
to the geometry the source mesh had at that same world matrix, and
`getBoundingSphereAt` copies rather than mutating.

**The fault was WHEN the mapping reached the GPU.** three builds the COMPACTED
draw list in `onBeforeRender` — `_multiDrawStarts` / `_multiDrawCounts`, read
straight off the object at draw time — but the instance→matrix mapping travels
through `_indirectTexture`, whose upload is gated by `Nodes.needsRefresh` →
`NodeMaterialObserver`. That observer judges "changed" from the object's world
matrix, its material's properties and its geometry, and **a `BatchedMesh` whose
indirect texture just changed looks unchanged by all three**: identity matrix,
same material, same geometry object. So the draw list could be this frame's
while the mapping was an older frame's, and every instance took a neighbour's
transform.

The reproduction is two frames: pin the camera at station A, then at station B,
and screenshot B twice. Nothing in the world moves and the camera does not
move — and the two frames differed, in speckle falling exactly on the rocks and
trees and nowhere else. A stable cull set makes the stale mapping identical to
the fresh one, which is why every earlier pinned still looked clean and why the
report was about walking.

**The fix is that there is no mapping any more.** It exists only because the
list is compacted, so `perObjectFrustumCulled` is OFF: no instance is ever
skipped, the list is every instance in index order, `indirectArray[i] === i`
for ever, and `onBeforeRender` even early-outs after the first build. What that
gives up is per-placement culling — which is exactly what reverted the
`InstancedMesh` attempt — so the culling moved UP: **a batch per (material ×
48 m map cell)**, culled whole on its own bounds by three's ordinary
`Frustum.intersectsObject`.

That inverts the arithmetic `horde-procgen.md` ran against bucketing, for a
reason worth keeping straight: a POOL is per archetype and the scatter averages
~1 placement per (archetype, cell), so bucketing pools just multiplies pools. A
BATCH holds every archetype in the cell at once, so a cell is one object however
many shapes stand in it.

**What it costs and what it keeps**, swept over the shipped scatter's 682
batchable placements at the same 40 stances (medians, render OBJECTS submitted):

| cell | batches | opaque objects | shadow objects | shadow tris |
|---|---|---|---|---|
| loose (before) | 821 | 172 | 12 | 13 k |
| 16 m | 447 | 147 | 10 | 11 k |
| 32 m | 280 | 97 | 9 | 14 k |
| **48 m (shipped)** | **177** | **61** | **10** | **20 k** |
| 64 m | 126 | 44 | 8 | 29 k |

Every cell size beats the loose scene on BOTH passes — no batch can drag the
far side of the map into the ±45 m shadow box, because its bounds are a cell
wide. What grows with the cell is triangles, in the depth pass, which is the
GPU's half and was measured at 2–4 ms of a 26 ms frame. 48 m is the
conservative side of the knee on that axis.

On the shipped map, with the leaves that cannot join: **821 render objects →
317**, and the opaque pass's median submission **172 → 108**.

**The evidence it is gone.** The two-frame test now reads a pixel-exact zero
where it read a mean of 1.19 with speckle on the scenery, and
`packages/client/test/scenery-batches.test.ts` pins the mechanism's absence
directly: from three different cameras, `_multiDrawCount` is every instance and
`indirectArray[i] === i` for all i. **Still owed: somebody walking the wood.**
A still cannot prove the absence of a motion artefact, only its presence.
`?batch=off` is the dial if it is ever wanted again.

## Addendum — the water's hitch, and the warm's second views

**Reported with the rocks: "we get a hitch when we move the screen a lot, and
it seems to be when water comes into view — the draw call jumps a couple of
hundred and then we get a stutter."**

The jump is by design: on the tier with `waterReflect`, the planar reflector
renders the whole `REFLECT_LAYER` a second time from a virtual camera, measured
at +127…+194 draws. The STALL was that those objects were meeting a second
camera and a second render target for the first time, and **a pipeline's cache
key holds the target's formats and sample count** — so the reflector's pass
needs its own compile, and [ADR 0124](0124-a-pipeline-is-compiled-before-anyone-is-playing.md)'s
warm only ever bound the scene pass.

`warmScene` now takes a list of `WarmView`s — `{ name, camera, target }` — and
compiles each as a COMPLETE, SEQUENTIAL cycle: force visibility, bind, compile,
restore visibility synchronously, **await**, then the next one.

**That sequencing is the correctness of the whole thing, and the first cut got
it wrong in a way worth recording.** It started every view's compile inside one
visibility window and chained the promises, which looks equivalent and is not:
`compileAsync` projects synchronously and then creates pipelines from a queue
that drains across awaits, *while the renderer's bound target and MRT go on
being read*. So the second `setRenderTarget` finished the FIRST view's
pipelines against the SECOND view's attachments. On a real adapter that is a
one-output fragment shader against the scene pass's two-target framebuffer
(`Color target has no corresponding fragment stage output ... validating
targets[1]`) and a single-sampled depth binding against an MSAA depth texture
(`Sample count (4) ... doesn't match expectation`) — **every pipeline in the
warm failed**, the count never moved, and the stall watchdog gave up on a warm
that had compiled nothing. Shipped for one turn; caught on the tier that has a
reflector. `packages/client/test/warm.test.ts` now pins the ordering directly:
the second compile may not begin until the first has settled, and each records
what was bound when it began. Which second views a world has is the world's business, so the
list is declared by content (`Environment.warmViews`, delegated to the water,
which is the only thing that owns a reflector) and warmed by the framework: the
framework still does not learn what water is (ADR 0016). A target content has
not sized yet is skipped rather than bound, because binding a 0×0 target is a
GPU error rather than a warm.


## Addendum — a per-batch reserve may not be a constant sized against a count of batches

**2026-09-12 (branch `dhin`).** `packages/client/src/render/batches.ts`
(`MIN_VERTS` replaces `START_VERTS`, `START_INSTANCES` 128 → 8, `make` sizes
the arena). Tests: `packages/client/test/scenery-batches.test.ts` ("grows its
vertex arena past the geometry that opened it"),
`site/test/scenery-draws.test.ts` ("reserves a vertex arena proportionate to
what each cell holds"). Render domain: no CONTENT re-stamp, no golden moved.

The report was **"the game runs fine, then a giant lag spike, constantly, while
we turn and move — standing still it is fine"**, and it arrived with the water
and the trees. It was this decision's own constant.

**What the hitch log said, which is why nothing above was the answer.** Eleven
of twelve events moved NO counter at all — no pipelines, no textures, no
geometries, no entities — and neither governor appeared (`dyn` absent, so the
resolution governor never stepped; `shed` absent, so the load governor never
engaged). What moved was `heap 2150 → 2228 MB` of a 4192 MB V8 limit. `sim ×2`
was the catch-up tail, not a cause. That is garbage collection, and a heap
snapshot named the holder: **744 MB of `JSArrayBufferData`, 532 MB of it under
`BufferAttribute.array` <= `BufferGeometry.attributes` <= `BatchedMesh.geometry`.**

**The defect.** A fresh batch reserved `START_VERTS = 96 * 1024` vertices, and
its why-comment sized that against *"the shipped map's **three** scenery
batches … 140 k / 167 k / 67 k of distinct geometry"* — one batch per MATERIAL,
three of them. The bucketing decided above makes a batch one per (material ×
48 m cell), and this ADR's own sweep table says what that is: **177**. The batch
count went up ~59× and the per-batch reserve did not move. Measured on the
shipped scatter: 178 batches × 98,304 vertices × 40 B (`position`, `normal`,
`color` at 12 B, `aFade` at 4) = **667.5 MB of arena against 44.8 MB used**,
14.9× over, allocated during seeding and held for the session.
`START_INSTANCES = 128` was stale the same way — a cell holds a median of three
placements and at most twenty-one — but instances are cheap and it was a
rounding error beside the vertices.

**Nothing this ADR measured could have caught it.** Draws, triangles, culling
and the two pass medians were all exactly right the whole time; the arena is
invisible to every one of them, and to `npm run probe`. The batch count was in
the sweep table on the same screen as the constant, and the two were simply
never multiplied together.

**The fix is to stop guessing.** A batch is now sized from the geometry that
OPENS it — real information about that cell — and `reserve` doubles from there
as it always did, which lands the arena within 2× of what the cell holds:
**1.64 M vertices reserved against 1.17 M used, 62.5 MB instead of 667.5 MB, a
605 MB saving** with the batch count, the folded placements and every draw
number unchanged.

Two things worth keeping from it. First, **`reserve`'s vertex doubling had
never once run**: at 96 k nothing on the map came close, so all 178 batches sat
at exactly 98,304 and three's `setGeometrySize` copy was dead code that looked
covered — the growth test above it grew INSTANCES past 128 and stopped there.
It is pinned directly now. Second, the golden this needed is a **ratio, not a
count**: `site/test/scenery-draws.test.ts` asserts reserved-against-used stays
under 3×, because that is the shape of the claim "the reserve is a function of
the cell" and it fails loudly on any return to a fixed slab. A count would have
had to be re-baselined every time the scatter moved, and would have been.

### The correction: the over-reservation was real, the diagnosis was not

**The GC reading above is retired.** The fix shipped and the heap on the
reporting machine went **2150 → 1024 MB — and the hitches were completely
unchanged**, same cadence, same 46–196 ms, same "nothing moved". Halving the
heap changed nothing, so heap size was not what the frames were waiting on,
and "eleven events moved no counter, therefore GC" was an inference from an
absence rather than a measurement. The heap was also never seen to DROP across
those twelve events (2150 → 2228, monotonic), which is not what a major
collection looks like; that was the counter-signal, and it was under-weighted.

What the arena finding deserves on its own: 667.5 MB reserved against 44.8 MB
used is a real defect, the boot heap did fall 835 → 223 MB, and every draw
number held. Keep the fix. Do not keep the story.

**The rule this leaves.** `nothing moved` is the hitch log's weakest line,
because its counters count CREATION — and the thing a later DevTools trace
actually found was a texture that already existed being uploaded AGAIN, 52.5 %
of the self-time inside the stalled frames, through `Bindings._update →
Textures.updateTexture` in the transparent pass. No counter three keeps moves
for that. `?texlog` ([docs/performance.md](../performance.md)) was built to
name it. A frame that reports no cause has not told you there is none; it has
told you the instrument is blind, and the answer is a sharper instrument, not
a better guess.
