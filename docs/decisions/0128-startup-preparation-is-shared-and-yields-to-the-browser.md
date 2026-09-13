# 0128 — Startup preparation is shared and yields to the browser

Local follow-up to `8c91845`, 2026-09-13.

## Evidence

In the local Brave preview, Low → High froze the picture while menu sounds
continued. Vite captured undefined WebGPU depth-format errors at 23:44:27,
the eight-second warm watchdog at 23:44:35, and more pipeline errors through
23:44:49. The user also reported delayed browser tabs during loading, less
severe on Low, and a short hitch when choosing Survival. These observations
do not establish a complete GPU timing breakdown or a driver-level cause.

The code rendered the covered world while crowd assets were prepared. The
title warmed avatar files, but waited until Play to warm the full scene.
Survival seeds only an invisible director, yet paid for that scene warm too.
Graphics changes replaced/disposed targets outside the warm queue. Timing
out a `compileAsync` did not cancel its remaining work.

## Change

- Prepare crowd groups and scene shaders during initial loading on both
  title and direct-play paths. Survival reuses that work; Sandbox still warms
  its newly seeded field. Shared preparation completes before mode seeding.
- Pause the 3D loop during avatar preparation as well as shader preparation.
  A DOM loading indicator remains available during graphics changes and has
  a retry action if preparation takes unusually long.
- Serialize graphics graph replacement with its shader preparation. Allocate
  the scene pass at its actual drawing-buffer size before compilation.
- Compile at most eight drawable roots per batch, retaining original parent
  ownership and the real scene for lights/caches. Yield with background task
  priority between batches and wait while the document is hidden. A root
  can contain drawable children; this is not a hard millisecond budget.
- On a stall, stop scheduling batches and wait for the active batch before
  releasing its target. A stalled driver promise cannot safely be cancelled
  by resuming draws into a different target; Retry reloads the page.
- Await crowd builds already started during settle frames. Build remaining
  groups one at a time with a browser yield between them.
- Resolve compute timestamp queries as well as render queries, addressing
  the repeated query-pool overflow warnings in the same live log.

## Limits and verification

Promise ordering, scene ownership, batch limits, hidden-tab yielding and
Survival's bodyless seed are covered by automated tests. These tests do not
prove browser responsiveness or shader correctness on a real adapter.
The prior computer-use attempt was stopped because its policy check could
not reliably identify Brave's URL. No post-change real-GPU timing or visual
approval is claimed. Individual shader builds, avatar parsing and first-use
shadow pipelines can still stall; zero latency is not promised.

Initial loading can take longer in elapsed time because work formerly done
at Play is now included and browser interaction takes priority. Logs report
initial preparation, each shader warm and mode-entry duration separately.

## Live diagnostic follow-up (13 September)

The user reproduced browser-wide stalls in Brave on the optimized build.
A local, opt-in recorder captured 138 synchronous render-pipeline and 67
synchronous compute-pipeline creations before the startup warm could begin,
plus 2044 ms and 2871 ms JavaScript long tasks. The three settle frames draw
the world, so this early path bypasses asynchronous scene compilation. A
20-second settle timeout was also observed while switching browser tabs.

Generated WGSL exposed another concrete problem: `waterLevel` reduced the
eight pools as `inside ? max(previous, height) : previous`. Three emitted
the previous branch tree twice at each step. A captured 401,297-character
compute shader contains 256 references to the first pool; `liliesAt` has
the same graph shape. Both now mask each candidate before taking the max,
so the accumulated expression occurs only once. The eight fixed checks
remain unrolled, retaining ADR 0121's workaround for vertex-stage loops.

Regression tests compile the real TSL through Three's WGSL builder and bound
the emitted shader size and branch count. These are compiler checks, not
driver timing or visual tests. A repeat user-driven capture is needed to
measure the improvement and check the remaining first-render path. Raw
diagnostic output is outside the repository in `../dead-diagnostics`.

The repeated user capture verified largest-shader size fell from 434,573 to
100,242 characters and total generated shader text from 9,648,990 to
5,490,033 characters (352 shader modules in each trace). The user still
reported delayed browser tooltips. This is a confirmed reduction in code
size, not sufficient evidence of a responsiveness fix.

The next change therefore removes rendering from the warm's settle frames.
Content's compute submissions use `computeView`, which delegates directly
during normal play and queues work while CPU systems settle. During warm,
queued nodes execute in dependency order, yielding between nodes and awaiting
WebGPU queue completion after each dispatch. Live array submissions retain
their original batching. Graph changes get one CPU settle frame; seeded
worlds get three. The pre-compile watchdog does not release a settle that is
waiting for animation frames in a background tab. It is disarmed before GPU
work, which cannot safely be cancelled by resuming ordinary rendering.

Queue ordering, completion gating, cancellation and device-failure behavior
have focused tests. This startup change still requires a user-driven GPU
capture; post-processing and shadow first-use work remain outside scene warm.

That capture completed compute preparation in 5821 ms and asynchronously
compiled 79 scene pipelines in 42,337 ms. The user reported intervals of
smooth browser interaction, with intermittent lag remaining. The first real
render then created 103 synchronous pipelines (starting with shadow material
variants); a 6821 ms long task followed. Scene preparation alone therefore
does not meet the responsiveness goal.

`warmRenderPasses` now executes the real shadow and post chain behind the
cover. During that interval it adapts the backend's render-pipeline calls
to Three's existing asynchronous path (the non-null promise queue), waits
for completion, and renders again until a pass requests no new pipelines.
This preserves Three's actual shadow-material overrides and target context;
it does not synthesize a different depth material or mutate GPU descriptors.
Three's own pipeline-readiness check skips unfinished draws. The backend
method is restored after all work settles, including on an exception. This
last addition has ordering/restoration tests but awaits a live capture.

The subsequent Brave capture completed shadow/post preparation with 102
pipelines in 2941 ms. Total asynchronous render creations rose to 181; eight
synchronous creations remained (two mipmap helpers and six late variants).
The largest JS long task was 1131 ms rather than 6821 ms in the previous
capture. The user reported "Mostly responsive, only brief hitches". Initial
preparation still took 54,959 ms, so this is a responsiveness improvement,
not a claim of a short load or no remaining stalls. Mode entry and preset
changes still need their own user-driven checks.

The user localized the remaining lag to "Finishing up". Six late shadow,
toon and water variants were created synchronously immediately after the
preparation callback returned. Calling `view.render()` alone does not apply
the CPU frame's avatar/water updates, so the handoff now runs full frames
through `warmRenderPasses` while its async backend adapter remains active.
The normal loop stays held between those frames. The adapter's deferred-frame
lifetime is covered by a focused regression test; live verification pending.

That run left four late synchronous variants after one quiet frame, with
handoff long tasks of 118 and 232 ms. The adapter now stays active for six
consecutive frames without new pipeline requests, covering deferred updates
across the same stability window used by the initial reveal. A regression
test introduces a pipeline after a quiet frame and verifies it is still
prepared asynchronously. This last settling-window adjustment awaits a trace.

The user confirmed the stable-handoff build was "way better". Its trace
recorded Survival preparation at 0 ms. A quality change, however, repeated
the entire hidden-scene warm: 111 pipelines in 47,234 ms. The user explicitly
asked for both High→Low and Low→High to change in place without the apparent
reload. Quality reconfiguration now skips crowd asset prewarm and whole-scene
prewarm, retaining CPU settlement, paced compute and asynchronous real-pass
preparation. It emits a distinct `quality` preparation phase; the host shows
a small "Applying graphics…" status while keeping the game visible, rather
than restoring the boot cover. The world, player and mode are retained.
First-time variants can still require compilation; live timings pending.

The in-place build's Brave trace (`mtyzwvt2`) recorded 18,180 ms for the
first switch and 2779 ms for the return. The user saw the canvas turn grey
while "Applying graphics" remained visible. The trace also exposed a real
froxel compute failure: the shadow depth texture was sampled with a float
LOD (`textureSampleLevel(..., 0.0)`), which WGSL rejects for depth textures.
This appeared once the existing shadow map, with its comparison mode, was
bound during a quality rebuild. Repeated invalid compute submissions followed.
The froxel now reads a clamped depth texel with `textureLoad`, whose generated
LOD is integer. A regression compiles the actual bundled Three shader before
and after binding replacement shadow maps, including comparison textures.

Quality preparation also retains a copy of the last complete canvas frame,
captured immediately after rendering and before changing the preset. The
temporary canvas sits below the live HUD while the actual new passes prepare;
it is released after pipeline readiness and final GPU submission completion,
or on failure. This briefly holds the picture; it does not reload the page,
world, player or mode. The copy avoids explicit pixel readback and encoding,
and its backing store is freed after each switch. Capture lifetime and shader
regressions pass; the resulting transition still needs the user's Brave check.

The `mtz0aht6` Brave run verified build `index-B6eAenfq.js`: both quality
switches completed without recorded shader errors, in 18,149 ms and 2684 ms.
The user confirmed the game picture remained visible (held still) throughout.
This resolves the grey presentation and invalid fog shader, not switching
latency. The upward transition still contained a 3554 ms JavaScript long task:
109 asynchronous pipeline starts and 171 shader modules were generated in
that single frame. Asynchronous driver compilation does not pace CPU TSL work.

Quality-only real-pass preparation now stops entering further render objects
after eight new pipeline submissions in a frame. Later frames revisit the
scene, using cached pipelines to progress to remaining objects. The adapter
preserves actual pass arguments and shadow overrides, and restores the object
renderer on every exit. An object may spawn nested passes, so eight is a
cooperative budget rather than a strict maximum. Tests cover progress across
batches and restoration after failure. Initial-load preparation is unchanged.
This batching change awaits a Brave timing capture; it does not promise
instant switching or eliminate the cost of rebuilding post effects.

### Opening-view preparation and bounded preset reuse

Startup now explicitly requests `warm('visible')`: CPU settlement and avatar
assets remain prepared, but the whole hidden-scene compile is omitted. Real
scene/shadow/post passes prepare in batches before reveal. Full seeded-scene
preparation remains available via `warm()` / `warm('all')`. First-use render
pipelines after reveal also use Three's asynchronous backend path; pending
objects can appear after their pipeline finishes rather than blocking on a
synchronous driver compile. This does not remove CPU shader-generation cost
or guarantee zero first-use visual delay. Survival still shares initial
preparation; its first wave and effects need live regression checking.

The environment retains its two most recently used post presets. Each owns
its complete RenderPipeline, scene pass, fog graph and disposable effect
resources. Returning to a retained preset restores those same objects, rather
than changing the output graph on one shared full-screen material. `View.render`
now follows `view.post` so a restored pipeline is actually rendered. Shared
mood/gameplay uniforms stay live. Froxel compute state and legacy fog passes
are detached when inactive and restored with their graph; inactive compute
does not dispatch. Selecting a third preset evicts the oldest and disposes
its targets, including AO, bloom, DoF, upscaling and volumetric blur resources.
This intentionally retains some GPU memory to avoid repeated compilation;
the limit is two presets, not an unbounded history. The cache is per live
view and does not survive page refresh.

Regression coverage verifies Low/High graph and compute identity, inactive
compute, preserved uniforms, eviction disposal, failed-build restoration,
and the asynchronous first-use pipeline queue. The client suite (500 tests),
targeted site tests and TypeScript checks pass. Cold-load timing, repeat-switch
timing, graphics appearance and first-wave behavior await Brave verification.

Brave capture `mtz0tzc9` verified `index-DyDJkybx.js`. The user reported a
large improvement in initial loading and effectively instant return switches.
Initial High preparation took 26,123 ms (5900 ms compute, 19,186 ms real-pass
preparation, 148 pipelines). The first High→Low switch took 10,206 ms and
prepared 57 new pipelines. Low→High then took 344 ms; the next High→Low took
261 ms, and Low→High took 358 ms. All three returns logged graph reuse and
zero new render pipelines. No shader errors or first-use failure warnings
were recorded. The largest JS long task during the first Low switch was
288 ms; during initial loading it was 820 ms. This verifies reuse and much
shorter blocking bursts, but initial preparation and the first visit to an
unprepared preset remain substantial. Survival first-wave behavior has not
yet been verified in this capture.

### Refill preparation slots as individual pipelines finish

The first Low switch in `mtz0tzc9` showed batch-tail waits: most pipelines in
an eight-object batch finished while one 1.6–2.0 second pipeline held up the
entire next batch. Initial High preparation also had shaders lasting roughly
four seconds. The preparation adapter now tracks individual outstanding
promises and refills freed slots on subsequent yielded frames. It retains
the eight-pipeline cooperative budget, both per frame and outstanding, rather
than increasing the submitted workload. Nested passes can exceed that soft
limit by the current object's own work, as before. Readiness still requires
no pending work plus six stable frames, and failures drain all outstanding
jobs before restoring renderer adapters. Unbudgeted full-scene callers retain
their original await-all behavior. Regression tests demonstrate progress past
a slow first shader with no increase in outstanding work, plus cleanup after
an out-of-order failure. Timing and browser responsiveness await a new capture.

Capture `mtz14apb` verified `index-CD0ueVl_.js`. Results were mixed: the first
High→Low switch fell from 10,206 ms to 6931 ms (55 new pipelines), and the
cached return took 445 ms with zero new pipelines. Initial High preparation
increased from 26,123 ms to 33,498 ms: compute took 10,932 ms rather than
5900 ms, and real-pass preparation took 21,675 ms rather than 19,186 ms.
Compute dispatch count remained 198 and its implementation was unchanged;
10,562 ms of its latest duration was measured waiting for GPU queue completion
(previously 5661 ms). This establishes where the extra time occurred, not why
the GPU waits increased. No errors or warning events were recorded. The
largest JS long task was 698 ms during startup and 304 ms during the first
quality switch. The refill change improved first-switch latency in this run
but has not demonstrated an overall startup speedup.

### Simplify the plant-placement shaders

Matching the first compute creations to queue-completion waits in `mtz14apb`
identified the thirteen grass scatter shaders (shader IDs 52 through 88,
every third ID) as roughly 7.9 seconds of the 10.9-second compute phase.
This timing includes driver preparation and execution; it is not a direct
measurement of shader compilation alone. A later OS snapshot showed one large
Brave renderer plus a small renderer, about 8.7 GiB free system memory, and
5020/8192 MiB GPU memory used. It did not establish duplicate game instances
or explain the earlier run-to-run increase in GPU wait time.

The nearest-clump selection in `grass.view.ts` generated two nested conditional
chains across nine candidate centres. Distance now uses a minimum reduction,
and the first attempt used TSL's `uniformFlow()` native vector select for the
winning centre (subsequently removed after the regression below).
Both candidate expressions are pure arithmetic; the comparison still uses
the previous minimum and retains the first candidate on a tie. This changes
the compute and vertex shader representation without intending to change the
authored plant distribution, density or quality settings. The generated scatter shaders
drop from 39 branches to 21 for eleven rings, and from 54/55 to 37 for the
other two; source sizes fall about 6%. A regression compiles all thirteen
actual scatter nodes and bounds both branch counts and shader size. Compute
nodes also carry plant/ring labels for subsequent captures. TypeScript and
the targeted grass/water shader tests pass. Actual loading performance and
vegetation appearance still need the next Brave run.

Capture `mtz1hf8u` verified `index-BiKEf1m2.js`. Initial High preparation
completed in 22,907 ms, versus 33,498 ms in the preceding run: compute took
5750 ms and real-pass preparation 15,776 ms. The tab was hidden for about
one second during preparation; these are elapsed timings without adjustment.
The first High→Low switch took 5517 ms (57 pipelines), then cached returns
took 302 ms, 230 ms and 333 ms with zero new pipelines. Survival logged zero
additional preparation. No errors or warnings were recorded. The largest JS
long task was 834 ms during startup. This run is faster, but previous compute
timings varied substantially (including a 5900 ms run before this shader
change), so the full observed improvement cannot be attributed to the change
from a single comparison. Vegetation appearance still requires user feedback.

The user then reported grass missing immediately on entering Survival. This
invalidates the last capture as a successful performance comparison. The
captured scatter shader 52 reads private `nodeVar10` as the clump centre for
density, but never assigns it. WGSL zero-initializes it, the centre hash is
zero, and the clump's alive mask rejects every blade. There is no shader error.
Three r185's ConditionalNode uniform-flow path stores a property name before
returning an inline select; a second use returns that unwritten property.

Removed `uniformFlow()` from centre selection; retained the minimum-distance
reduction. A regression now checks the actual generated scatter entry points
for referenced, never-assigned private vectors across all thirteen rings. It
failed on `nodeVar10` before the fix and passes after it. The size-only checks
were insufficient. Normal centre selection retains nine more branches, with
bounds of 30 for eleven rings and 46 for the others. All 24 targeted grass and
water shader tests pass, as do site typecheck, engine check and production
build. Radko subsequently reported that grass looks fine and requested
Dhin's final visual review. Fresh timings with the corrected meadow remain
pending; the invalid capture above is not evidence of a performance gain.
