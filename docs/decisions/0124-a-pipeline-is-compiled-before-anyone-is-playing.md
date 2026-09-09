# 0124 — A pipeline is compiled before anyone is playing

**Status:** accepted, 2026-09-08 (branch `dhin`). Framework:
`packages/client/src/hitch.ts` (new), `render/warm.ts` (new),
`render/avatar-crowd.ts` (`prewarm`, `build` takes a morph), `createApp.ts`
(the sample, the warm, the frame suppression), `render/view.ts` (`View.warm`),
`api.ts` (`SchizoApp.warm`), `ui/hud.ts` (`p99Ms`, `hitches`). Content:
`content/ui/hud/stats.view.ts` (the `p99` row), `content/world/environment.view.ts`
(warm after a tier change). Site: `site/main.ts` (both boot paths). Tests:
`packages/client/test/hitch.test.ts`. Render domain throughout: no CONTENT
re-stamp, no golden moved. The plan is
[.hermes/plans/2026-09-08_smooth-frame.md](../../.hermes/plans/2026-09-08_smooth-frame.md).

## Context

The report was "we randomly get frame drops and then it comes back up", plus
one reproducible case: crossing the water surface with the camera. Two
different things wear that description. A **stall** is one long frame — the
picture freezes, and the sim's fixed accumulator then runs a double tick to
catch up, which is the "comes back" half. **Load** is a frame that is always
near its budget. The frame's load was already measured
([docs/performance.md](../performance.md) §4) and is not what a stall is.

Nothing in the tree could see a stall. Every timing the perf panel shows is
EMA-smoothed over ~20 frames, so a 120 ms frame arrives as a bump in a moving
average and is gone before anyone looks — the frame that stalled was never in
evidence, and every hypothesis about it was a hypothesis.

Reading for the cause found one that is structural rather than incidental:
**three's WebGPU renderer creates a render pipeline synchronously the first
time a material is drawn** (`WebGPUPipelineUtils` — the async path exists only
inside `compileAsync`), and this game never called `compileAsync`. So the first
zombie of a variant, the first muzzle flash, the first blood, the first
headlight and the first sheet of water were each a main-thread compile on the
frame they appeared. `lamps.ts` has warmed its own beams for eight frames since
ADR 0011 for exactly this reason; nothing did it in general.

## Decision

**The frame that stalled is kept, with the counters that name it.**
`hitch.ts` holds a ring of 240 raw frame intervals and, beside each, the
counters a stall can be blamed on: pipelines and shader programs created,
geometries and textures allocated, entities and bodies that arrived, sim ticks
stepped, both governors, the JS heap. A frame over both an absolute floor
(25 ms) and a ratio to the running median (2.5×) is kept as an event with its
DELTAS, sampled at the TOP of the frame so the interval and the counters
describe the same one — the difference between "something hitched" and "a pipeline was
compiled". Always sampled, because the sample is ten number reads into held
objects and the readouts are worth more than the flag would save; `?hitch`
only adds the console line, since a console write is itself work. The panel
gains `p99` and a hitch count beside it, the pair "smooth" is actually defined
on. Both reset on a tier change, by the same signal the resolution governor
settles on and for the same reason.

**Everything is compiled before anyone is playing.** `warmScene` runs the
scene through `PassNode.compileAsync`, which is the one entry point that binds
the pass's own render target and MRT first — and that matters more than it
looks: the colour format, the depth format and the MSAA sample count are all
in the pipeline's cache key (`WebGPUBackend.getRenderCacheKey`), so a warm
against the canvas would compile a set of pipelines the frame never uses. A
warm that looks like it works and does nothing at all was the trap here.

> **Superseded in part by [ADR 0125](0125-a-frame-is-never-one-bad-pixel-from-black.md)
> (2026-09-08):** `warmScene` no longer calls `PassNode.compileAsync`. It makes
> the same two bindings itself and then calls `renderer.compileAsync`, because
> `PassNode`'s version holds the pass's target AND its MRT across the whole
> await with no way for anyone else to put them back — and this ADR's own
> watchdog, below, releases the frame into exactly that state, which presents
> BLACK. The reasoning in this paragraph is unchanged and is why the bind is
> still made: it just belongs beside a release. The check that it did not
> become the no-op described here is the pipeline count, still 108.

The compile walks the scene the way a frame does, so it skips what a frame
skips: anything invisible (every FX pool at rest) and anything outside the
frustum (most of the map) — precisely the materials that are not compiled yet.
So the walk is made to see everything for the length of the projection, and
the flags are restored SYNCHRONOUSLY with the call, before the await: the
projection and the pipeline creation happen before `compileAsync` yields, and
restoring in a `.then()` would leave every hidden particle in the game visible
for however long the compile takes.

**Drawing stops for the compile**, because the pass's render target is bound
for its duration; `last` moves with it so the resuming frame owes one frame of
`dt` rather than the whole compile. (The settle frames and the crowd's binds
before it run with the loop drawing normally.) The picture holding is why this
belongs to a loading beat: the site calls it between seeding and handing over
control, on both boot paths, and content calls it after a preset change, where
a menu is open and a preset that moved MSAA or the MRT has just invalidated
the pipelines behind it. Two calls can queue — a player changes preset
twice in a second — so the warm is serialized on a promise chain, and that
chain catches: `.then` alone propagates a rejection and SKIPS every later
link, so one malformed avatar would silently disable warming for the rest of
the session. It is also bounded, because everything it waits on can fail to
arrive rather than fail: rAF stops in a background tab, a fetch can stall, and
a lost adapter leaves the pipeline queue unsettled — and `warming` held true
would be a frozen picture with nothing in the console, the exact failure
`frame-guard.ts` exists to abolish.

**The crowd builds every group it can, not the ones it has seen.**
`AvatarCrowd.build` took an entity id purely to read a morph; it now takes the
morph, so `prewarm` can build a def with nobody wearing it yet, at
`DEFAULT_MORPH`. A def already on the map still binds at a live body's morph,
exactly as the lazy path did, so nothing about the shipped look moves. Gated
on the same avatars setting as the lazy path: 'Prims' from boot must still
never parse a VRM.

## Measured (2026-09-08, nvidia/ampere, production build, HIGH, sandbox horde 40)

| event | pipelines created |
|---|---|
| the warm, once, during the beat | **109** |
| first arrival at the mere | 12 |
| the same spot a second time | **0** |
| the camera crossing the surface | **−1** (one released, none made) |
| first visit to a dry region far off | 1 |

And `crowd.groups` after the warm contains `zombie-super`, a def with no body
in the world: the VRM bind and skinned pipeline that used to land on the frame
a wave first brought one into view is now paid for during loading.

The title path was walked end to end on the same build — Play, Sandbox, the
`PREPARING` beat, `warm: 150 pipelines over 5209 objects`, then the game, with
all five crowd groups built. The warm lands inside the beat the title already
had, which is the whole placement argument, and Play cannot hang on it: the
settle waits on frames that the title is already drawing.

The crossing — the reproducible complaint — creates no pipelines at all. What
remains is the FIRST approach to water, whose extra ~11 over a dry region is
the planar reflector: at HIGH it renders the scene a second time into its own
target, a different render context, so the materials it draws need their own
pipelines and `compileAsync` over the main pass cannot reach them. Once per
session, and named in PLAN rather than fixed here.

## Addendum: the two faults that present a black frame

A later report — "MEDIUM flashes black from time to time" — found the log
blind to the one class of fault that looks exactly like that. `frame-guard.ts`
drops a throwing frame and reports only the FIRST of each distinct fault, by
design, because a frame path repeats itself sixty times a second; a frame that
throws part-way through `view.render()` leaves the swapchain cleared and not
drawn, which is a black flash, and every repeat after the first is silent. A
lost or erroring GPU device is the same story from the other side: three logs
it once and the picture goes black.

So both are counted and shown. `guard.faults()` and a wrapper on the
renderer's own `onDeviceLost`/`onError` feed a `faults` row that the panel
draws only when it is not zero, in the threat ink; `__schizo.faults()` names
the distinct frame faults. The console still gets the detail. A number there
that is not zero is the whole diagnosis, and nothing had been able to say it.

Not diagnosed here: whether that is what the report was. It is now visible if
it happens, which it was not before.

> **Answered by [ADR 0125](0125-a-frame-is-never-one-bad-pixel-from-black.md)
> (2026-09-08):** it was, twice over, and neither was a throw. A fog term
> overflowed to `+Inf` on one fragment and the colour mix turned it into a
> `NaN` that the bloom spread over the whole picture; and this ADR's warm
> watchdog released the frame while the compile still held the scene pass's
> MRT, which invalidates the command buffer. The `gpu` half of the counter
> added here is what caught the second one, so the addendum's closing claim —
> "it is now visible if it happens" — is the reason it was found at all.

## Consequences

- The warm's cost is real and lands in the loading beat by construction. Its
  duration was NOT measured on a live frame loop (see below).
- **There is no wardrobe list, and that is the point.** The plan called for one
  — an authored list of every material, plus a test that it cannot drift from
  the defs and the fx. Walking the real scene with everything forced visible
  needs no list and cannot drift: a new emitter, a new def, a new decal is
  compiled because it is THERE. What it needs instead is that the thing exists
  by warm time, which is what the settle frames and `prewarm` are for.
- `prewarm` has no unit test: the crowd's build path wants a VRM loader, a
  skeleton and three's skinning, and a harness for it would assert its own
  mocks. It is verified live instead, by the `zombie-super` group above.
- **Pre-sizing the prim pools was investigated and dropped.** The plan listed
  a pool's doubling as a suspected stall; `START_CAPACITY` is 512, so the
  capsule pool doubles about twice in a session and each doubling copies only
  the instances in use. The path is also already hardened — `pools.ts` records
  a fixed bug where every spawn triggered a spurious grow. Not worth a change.
- A tier change now holds the picture briefly while it recompiles, instead of
  recompiling one first-draw at a time over the following minute.
- `readPipelineCounts` reads one three-internal field (`renderer._pipelines`).
  It is written defensively and writes -1 rather than throwing if a three
  upgrade renames it, and -1 is visible where 0 would lie. Pipeline creation is
  the most likely cause of a stall in a WebGPU renderer and `renderer.info`
  does not count it; the alternative was a log that says "a frame stalled and
  nothing we can see changed".
- **WP6 of the plan is refused, and the reason belongs here.** It proposed
  `MAX_CATCHUP_STEPS = 1` in solo so a stall sheds its debt instead of
  doubling the next frame. That is wrong: at a steady 50 fps each frame owes
  1.2 ticks, and a ceiling of 1 sheds 0.2 of them every frame — the world would
  run at 83 % speed there, and worse as the frame rate falls. The ceiling of 2
  already bounds a stall's tail to a single doubled frame, because the
  accumulator sheds whole ticks past it (`authority.ts`). Do not implement it.
- **Not verified: milliseconds.** The Chrome extension driving this session
  pulls the game tab to `document.hidden` on nearly every action, so rAF stops
  and every interval the log recorded is a forced-frame artifact (33-second
  "frames"). Pipeline COUNTS are exact under those conditions and are what the
  table above rests on. The frame-time half of the plan's exit criteria —
  `p99` within 1.5× the median, zero hitches in five minutes of play — needs a
  human at the keyboard, and the instrument to do it with is now in the game
  (`?hitch`, the panel's two rows, `__schizo.hitches.all()`).
- Also not done, and now instrumented rather than guessed: the GC pass (the
  log carries `heapMB` per event) and the resolution governor's step cost (it
  carries `dynamicScale`). Both are in PLAN.
