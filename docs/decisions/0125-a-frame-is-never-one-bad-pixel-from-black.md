# 0125 — A frame is never one bad pixel from black

**Status:** accepted, 2026-09-08 (branch `dhin`). Content:
`content/world/mist.view.ts` (the curve saturates), `content/world/post.view.ts`
(`finiteOnly`, before the two nodes that spread). Framework:
`packages/client/src/render/warm.ts` (the compile's binding, and a release for
it), `packages/client/src/createApp.ts` (the watchdog calls it). Tests:
`site/test/post.test.ts` (two), `packages/client/test/warm.test.ts` (new).
Render domain throughout: no CONTENT re-stamp, no golden moved.

## Context

The report: **"on high we get a hitch when we turn fast or cross the water
surface; on medium that is gone, but the screen flickers black all the time,
and it feels different."** [ADR 0124](0124-a-pipeline-is-compiled-before-anyone-is-playing.md)'s
addendum had already instrumented the two faults that present a black frame —
a frame that throws part-way through `view.render()`, and a lost or erroring
GPU device — and had said plainly that it did not know whether either was the
report.

Both halves of the MEDIUM report turned out to be real, and neither was a
throw. They are different bugs with the same symptom.

The instrument was a browser harness on the real adapter (Brave, nvidia/ampere,
a window the compositor sized to 906×893) that wraps `view.render`, reads the
canvas back into a 64×36 2D context and records the mean luma of every frame
beside its interval, pass list and pipeline counts. A frame the player would
call a flicker is a row in that table.

## What was measured

**MEDIUM, camera pinned at a fixed yaw at spawn: 48 of 50 frames black.** Not
occasionally — *at that heading, nearly every frame*. Three headings out of a
90-step sweep did it; the neighbouring heading, 0.07 rad away, was clean.
Scanning the scene pass's own render target for non-finite half-floats found
**exactly one NaN pixel**, at a stable screen position that moved with the
camera, and nothing else wrong in the buffer.

Bisecting the fog node with a URL switch (seven variants, one term each):

| the term replaced | NaN pixels | black frames |
|---|---|---|
| nothing (shipped) | 1 | 48/50 |
| the bank noise → 1 | 1 | 48/50 |
| **`mistTauNode` → a plain σ·d** | **0** | **0/50** |
| **the colour → a constant** | **0** | **0/50** |
| the aerial term → 0 | 1 | 48/50 |
| the view direction → a constant | 1 | 48/50 |
| the fog FACTOR → a constant | 1 | 48/50 |

The factor is innocent and the colour is not, and the only thing they share is
τ. That is the whole diagnosis:

**τ overflowed to `+Inf`, and the colour mix divided Inf by Inf.** The layer is
`exp(−(y − floor) / h)` with `h = 2.555 m`, so a fragment 227 m below the
floor overflows f32. The transmittance survives that — `exp(−Inf²)` is a clean
0, which is why the FACTOR bisect stayed black — but `mistColorNode` weighs the
layer against the haze as `τ² / (τ² + aerial²)`, and Inf/Inf is **NaN**.

And **one NaN pixel is not one pixel**: the bloom downsamples the picture
through five mip levels, so the poison covers a region by the third and the
whole frame by the fifth, and the composite adds it back at full resolution.
The frame is presented black. HIGH draws the same NaN fragment (measured, same
pixel) and does not go black, which is a fact about its post chain and not a
reason to leave the NaN there.

**Then a second cause, in the same runs.** Five of twelve MEDIUM boots printed

```
Render pipeline creation failed (renderPipeline_RenderPipeline_24):
Color target has no corresponding fragment stage output but writeMask ... is not zero.
[Invalid CommandBuffer from CommandEncoder "renderContext_7"] is invalid due to a previous error.
```

and in those runs `__schizo.faults()` read `gpu: 2` and ~20 consecutive frames
came back at luma **0** — not the NaN's 1.0, but nothing drawn at all. An
invalid command buffer is a dropped submission: the swapchain is presented
un-drawn.

Every one of those five runs also printed **`warm timed out — releasing the
frame`**, and no run without that line ever failed a pipeline. The mechanism is
in ADR 0124's own comment, one line above the bug: *"`warming` suppresses the
frame while the compile holds the scene pass's render target."*
`PassNode.compileAsync` binds the pass's target AND its MRT, `await`s the whole
compile, and restores afterwards — so for the compile's duration the renderer
globally has **two** colour attachments bound. The warm's watchdog then sets
`warming = false` while that is still true, and the first frame out of the gate
builds the post chain's output quad — which writes **one** colour — against
them. WebGPU refuses the pipeline, the command buffer that references it is
invalid, and every frame is black until the compile happens to settle.

The watchdog is right to exist (ADR 0124 gives the reasons: a stalled fetch, a
lost adapter, a background tab). It was giving the frame back without giving
the renderer back.

**And giving the renderer back is not enough either.** Forcing the deadline to
land mid-compile with the release in place produced no black frames — and
**36 invalid pipelines and five GPU faults**, because three builds each
remaining material's program against the renderer's CURRENT MRT while the
descriptor still carries the captured context's two attachments. A compile
cannot be cut loose in either direction. It has to be left alone or waited out,
which is what decided the shape of the fix.

## Decision

**The curve saturates — the HEIGHTS, not the exponentials.** `MIST_EXP_CLAMP =
16` clamps each end of the ray in SCALE HEIGHTS — ±41 m of relief either side of the floor, past the
deepest basin and past the rim (+26, +35 with its ridge); only the far land's
climb reaches beyond it — and `MIST_TAU_MAX = 1e4` bounds the optical
depth itself, so its square cannot overflow whatever a mood does to ρ and H.
`MIST_H_MIN` floors the scale height (and the deep shade's band), so a mood
that closes the layer entirely is a clear sky rather than a division by zero.
Both twins clamp in the same place, and off one shared `MIST_LEVEL_EPS`: the
JS the tests pin and the TSL the GPU runs are one curve or they are not a
curve at all.

**Clamping the ends rather than the exponentials is the whole of it**, and the
first cut had it wrong. Saturate `exp(−hc)` and `exp(−hf)` and their DIFFERENCE
is exactly zero for a ray whose ends both saturate — so `(ec − ef)/Δ` is 0, and
the air 41 m under the world reads perfectly CLEAR, with a level ray falling
off the cliff on its own. Saturating `hc` and `hf` keeps Δ meaningful: both
ends clamped means Δ = 0 means the level branch means solid fog, which is the
truth. Inside the band the two forms are identical, which is why no shipped
number moves. `post.test.ts` pins both halves.

Neither number is a look knob, and `post.test.ts` pins that: the shipped τ
agrees with an unclamped recomputation to nine places at every vantage the
world is judged from, and the two gameplay guarantees (`mistFactor` at 25 m and
40 m, a head at 40 m) are untouched.

**A finiteness test guards the picture, once, where it is cheap.** `finiteOnly`
sits immediately before the two nodes that SPREAD — the DoF gather and the
bloom — and after everything that composes into the colour. `abs(r+g+b) < 1e30`
is false for NaN (every comparison with NaN is) and for ±Inf, and true for
every real picture; a failing pixel is written black and stays one pixel. It is
an add, an abs, a compare and a select.

This is not a licence to leave NaNs in the graph, and it is placed to make that
true: the next one reads as a black *speck* — findable by looking — instead of
a black *screen*, findable only by bisecting a frame.

**The warm's binding lives beside its release, and the giving-up is a stall
test rather than a clock.** `warmScene` binds the pass target and MRT itself
(the same two lines `PassNode.compileAsync` runs) and exports
`releaseWarmBinding`, which puts them back; the warm is serialized on one
promise chain, so at most one binding is ever held.

The wait then ends on `WARM_STALL_MS` — eight seconds with **no new pipeline**
— instead of on a deadline. That is the distinction that matters and the one
the old cap could not draw: a compile still creating pipelines is SLOW, and
interrupting it gains nothing (the picture is held either way) while costing
every pipeline it had left. A lost adapter, a background tab and an unsettled
queue all stop producing immediately, which is the case the guard is for. A
cold shader cache is the case it must not fire on, and that is precisely what
overran the old twenty-second cap on every fresh browser profile here.

`createApp`'s deadline therefore covers only the phases BEFORE the compile —
the settle and the crowd's prewarm, which wait on frames and on fetches — and
is cancelled the moment the compile begins. If it does fire it also ABANDONS
the warm, because a compile started after the frame was let go is the same
black frame arriving later.

## Consequences

- **The MEDIUM black frames are gone in the repro that produced them.** Six
  boots on the real adapter, four at the shipped deadline and two with it
  forced to fire:

  | | NaN pixels | pipeline failures | GPU faults | black frames |
  |---|---|---|---|---|
  | before, boots that timed out (5 of 12) | 1 | yes | 2 | ~20 |
  | release only, deadline forced mid-compile | 0 | 36 | 5 | 0 |
  | shipped, deadline forced during prewarm | 0 | 0 | 0 | 0 |
  | shipped, deadline never fires (×4) | 0 | 0 | 0 | 0 |
  | shipped, deadline fired on its own | 0 | 0 | 0 | 0 |

  The last row is the one that was not staged: a later boot's prewarm ran past
  twenty seconds by itself, the deadline fired, the warm was abandoned and the
  session went on with no pipeline failure, no fault and no black frame. That
  is the same event that produced ~20 black frames before this.

  The warm still reports 108 pipelines (MEDIUM, sandbox horde 40, dev build,
  over ~5,000 objects — the count moves with what the world seeded) after the
  bind was moved out of `PassNode`, which is the check that it did not become
  the no-op ADR 0124 warns about. Not comparable to 0124's 109: that was HIGH
  on a production build.
- **The warm still compiles.** Swapping `PassNode.compileAsync` for the same
  bind plus `renderer.compileAsync` risks ADR 0124's central trap — a warm that
  looks like it works and compiles a set of pipelines the frame never uses — so
  the pipeline count it prints is the check, and it is checked on hardware.
- **A slow warm is now survivable rather than black.** What the watchdog costs
  is still what ADR 0124 said: pipelines compile on first draw, i.e. hitches.
  A warm that overruns twenty seconds is itself worth a look; it happened here
  on every fresh browser profile, where the GPU's shader cache is empty.
- **`finiteOnly` has no unit test, and is verified in the compiled shader
  instead.** A TSL node's presence in a graph is not the question — whether
  the GPU still branches on it is, and a headless test would assert its own
  mocks. So it was read out of the WGSL the adapter was handed: `if ( ( abs(
  ( ( nodeVar6.xyz.x + nodeVar6.xyz.y ) + nodeVar6.xyz.z ) ) < 1e30 ) )`,
  present in the post chain's fragment programs and not folded away. The mist
  clamp was confirmed the same way (`clamp(…, -16.0, 16.0)` and the τ ceiling
  in 65 of the 66 shaders that carry the curve). Note the limit of the
  argument the guard rests on: WGSL lets an implementation assume operands are
  not NaN, so "a comparison with NaN is false" is a property of the adapters
  tested rather than a promise of the spec — which is why the SOURCE is fixed
  and this is only the net.
- **Which object put a fragment 227 m down was never identified.** The NaN sat
  at one stable screen position that moved with the camera, so something was
  there; the saturation makes it moot and the hunt was stopped. If it matters
  later, the census in PLAN §2.10's harness note is where to start.
- **The guard covers the post chain, not every graph in the tree.**
  `render/view.ts`'s stock fallback stack (the bare `makeView` a test or the
  studio gets, `scenePass.add(bloom(...))`) has no `finiteOnly`. Harmless
  today — the mist is only attached inside `applyPost` — but "before the two
  nodes that spread" describes this ADR's chain, not the codebase.
- **The two saturating constants are ceilings, not tuning.** A retune that
  wants a taller layer changes `MIST_HEIGHT`; if anything ever wants relief
  past ±41 m, `MIST_EXP_CLAMP` moves and the test says so.
- **Not fixed here: the HIGH hitch.** What was measured about it is in
  PLAN §2.10 — it is a different animal and it is not compilation of the kind
  the warm removes.
