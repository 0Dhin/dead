# STATUS — where we are right now

*(This file answers ONE question: what is true of the tree today. It is
**replaced, never appended**. The narrative is `git log -- STATUS.md`, the
reasoning is [docs/decisions/](docs/decisions/), the map is
[docs/architecture.md](docs/architecture.md), and what is LEFT is
[PLAN.md](PLAN.md).*

*It was cut back once at 1,400 lines and had grown to 6,809 by 2026-09-01 —
106 dated entries — and by then it was contradicting itself in ways an agent
would act on. A status file you have to date-check is not a status file. Cut
it again the moment it starts reading like a changelog.)*

---

**2026-09-06, branch `dhin`** — **the game knows what machine it is on, a
tier costs the same on every panel, and a corpse stays on the ground**
([ADR 0116](docs/decisions/0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md),
[ADR 0117](docs/decisions/0117-resolution-is-a-governor-and-it-only-ever-repairs.md),
[ADR 0118](docs/decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)).
Nine work packages against
[the plan](.hermes/plans/2026-09-06_device-tiers-and-optimization.md), then a
day measuring what the frame actually costs and fixing what that found. All
three gates green. The device and frame work moved no sim code at all; the
stamp moved once, for ADR 0118's two constants, and the goldens did not.

## What is true now

**A machine that has never chosen gets a tier that suits it.**
`packages/client/src/device.ts` classifies the adapter, the screen, the cores,
the memory and WebGPU's compatibility mode into a class (phone / tablet /
laptop / desktop) and a GPU tier (0 software … 3 discrete), once, at the door,
from the adapter the renderer was about to request anyway. The renderer now
also *asks* for the discrete GPU (`powerPreference: 'high-performance'`),
which it never did.

**Detection is a fallback and never writes.** Every boot reader hands
`autoDefaults(view.device)` to `readSettingIndex`, so the order is URL → the
player's pick → detected → shipped. A player's choice outranks any future
classifier forever, and a better classifier reaches every unset machine with
no migration. `?gfx=auto` and the settings row's default both forget rather
than write. `?device=phone&gpu=1` forces a classification for one tab.

**A tier states a pixel budget, not just a ratio cap.** `Quality.maxPixels`,
in megapixels of drawing buffer, so a preset means the same thing everywhere.
The commonest desktop cases are unchanged by construction — 1080p and 1440p at
MEDIUM still render native, 4K at HIGH still renders native — and the cases
the ratio cap handled badly are the ones that moved:

| | before | after |
|---|---|---|
| iPhone at LOW | 0.33 MP on a 3 MP panel | ~1.34 MP |
| MEDIUM on a 4K panel | 8.3 MP of the full filmic stack | 4.2 MP |
| HIGH on a 5K panel at 2× | 14.7 MP | 9.0 MP |

The buffer follows the window now: resize, `orientationchange` and
`visualViewport` all re-derive it, which they did not.

**LOW is the tier a phone boots into, and it looks like the game.** It was a
desktop escape hatch with the shadows switched back on, inheriting `grass: 0`
and `water: 0` from OFF — so a phone got no meadow and no water shading, on a
third of a megapixel. It now carries the grade, local contrast, grain and the
damage fringe (all of which compose into the *same* full-screen node it was
already running for the vignette), the near meadow at `grass: 0.35`, and the
cheap water material. Still off: bloom, ambient occlusion, volumetrics, depth
of field, froxels, dust, MSAA.

**A device can cap a player's own pick.** `capForDevice` drops what
compatibility mode cannot *allocate* — an MSAA-4 half-float MRT for the AO
normals does not run slowly there, it fails — and holds the shadow map and the
froxel down on a phone. It only ever caps down, so the ladder stays monotone.

**The review caught four real bugs and they are fixed.** Worth naming because
three of them were created by this change and one was made reachable by it:
the crowd's row pool could hand an arriving body `undefined` and kill the
frame once the cap was a phone's 32 rather than 256; the resolution governor
took the panel's refresh as its budget, so a 144 Hz display read a healthy 90
fps as permanent overload and halved the picture; a frame-rate cap froze the
governor at whatever rung it had reached, because a capped loop idles to ~100%
of its budget and could never satisfy a 70% recovery threshold; and the settle
window keyed only on the pixel ratio, which MEDIUM→HIGH does not move on a 1×
panel — so the commonest desktop preset change looked like a machine failing.

**Two governors, and the second one is new.** The CPU shed was alone; nothing
degraded when the GPU was behind, which left the lower half of the device
range with one answer to a slow frame: open the menu. Dynamic resolution now
steps the buffer down under sustained overload and gives it back slowly. It
only ever *repairs* — it can never sharpen past what the tier and the player
asked for — and it works without `timestamp-query`, which most phones lack, by
blaming the GPU only when the CPU half is provably clear.

**Boot and memory.** The three ambience beds stream through media elements
instead of decoding: **~282 MB of PCM → ~4 MB**, and nothing is fetched before
the first gesture. Re-encoded at 96 kbps (19.5 MB → 8.7 MB), a byte-identical
13 MB duplicate deleted, `site/dist` **31.4 MB → 20.7 MB**. There is a splash
with one tap that dismisses it, takes a handheld fullscreen and starts the
audio. `_headers` makes hashed assets immutable — production currently serves
`max-age=0, must-revalidate` on all 20 MB.

**The fixed costs a preset could not turn off are gone.** The water built one
graph and multiplied its outputs by the tier, so every machine paid for a
full drawing-buffer copy (16.6 MB at 1080p, ~66 MB at HIGH's ratio) and 19
noise calls per fragment and threw them away below MEDIUM; there are two
prebuilt materials now and the cheap one does not contain the copy node at
all. The press field was owned by the grass, so turning grass off silently
killed the water's wakes; both fields have explicit owners now. The ripple sim
ran once per *frame* at a hard-coded 1/60, so waves were half speed at 30 fps
and double at 144; it runs at 60/s at any frame rate and sleeps after 3 s
unstamped. The spray was 96 sprites each overwriting one shared opacity; it is
one instanced draw.

**The grass rings know which tier wants them.** A ring below the effective
density is not built at all — no window, no record texture, no dispatch, no
draw. LOW·Full is **15 dispatches / 161,040 threads / 5 draws** against 57 /
526,616 / 19 before. MEDIUM·Full and HIGH·Full are unchanged, which is the
point.

**The frame has an instrument.** `npm run probe` drives Chromium over the
DevTools protocol at five named stations, at every tier, and writes
`site/test/probe-baseline.json` with **the milliseconds stripped** — headless
GPU is SwiftShader and lies about time, and does not lie about draws,
triangles, passes or buffer sizes. `probe-golden.test.ts` pins it.

## The numbers, counted

Headless, 1280×577, `?mode=sandbox&horde=0`, 2026-09-06. Counts are exact.

| tier | passes | meadow draws | meadow tris |
|---|---|---|---|
| off | 3 | 238 | 714 k |
| low | 8 | 272 | 1,058 k |
| medium | 20 | 287 | 1,192 k |
| high | 25 | 291 | 1,191 k |

The pass count is the ladder made visible. The draw count rises only ~15%
across it, which says the frame at these stations is dominated by geometry
every tier draws.

## Two findings that overturned their own plan

**Instancing the scatter is a regression, and it was measured before it was
believed.** The 496 loose meshes are the total, not the submission: each has
its own bounding sphere, so three culls them one by one and the median frame
submits **172 opaque draws / 187 k triangles and 12 shadow draws / 13 k
triangles**. Pooling by archetype gives 106 opaque draws — and **88 shadow
draws with 464 k triangles**, a 35× rise, because the ±45 m shadow box culls
~97% of the scatter today and a pool's bounds are the union of placements
spread over a 512 m map. No cell size fixes it. The shape that would win is
`BatchedMesh` with `perObjectFrustumCulled`; that is an ADR's worth of work.
`site/test/scenery-draws.test.ts` pins the ratios so nobody repeats this.

**A render driven from outside the app loop measures nothing.** On the WebGPU
backend a frame the app drew reported 356 draw calls over 21 passes; the same
`view.render()` from a console reported one of each. The probe pins the camera
and waits for the loop's own frames because of it.

## Seen on a real GPU

The review pass of 2026-09-06 put the game on this machine's discrete GPU
(`desktop/3 — nvidia/ampere` by the classifier's own line) in a focused Chrome
window, and looked. The splash reads as deliberate and one click dismisses
it. The classifier is right about this machine. The pixel budget binds where
it should: LOW at `0.976×` on a 1.79 MP window, OFF at `0.748×`, HIGH native.
The four tiers at spawn with 100 bodies, GPU median over twelve samples:

| tier | gpu ms | passes | draws | triangles |
|---|---|---|---|---|
| off | (not comparable — the timestamp brackets only the blit) | 3 | 196 | 0.99 M |
| low | 2.95 | 8 | 262 | 4.28 M |
| medium | 4.46 | 20 | 245 | 5.66 M |
| high | 4.33 | 25 | 249 | 5.66 M |

**HIGH costs no more than MEDIUM here** — the froxel replacing the volumetric
march pays for the DoF and the full-resolution AO — which is the first
measurement behind `quality.view.ts`'s note that the froxel belongs at MEDIUM.
One machine; the bar is still a second.

The looks that were owed, taken at the real LOW·Full a phone boots into
(this profile's own Grass row is Lush, which builds five more rings — the
first pass was fooled by it): the **meadow station** reads as a meadow — near
sward and flower discs, the dirt track, the mist taking the ring's edge — and
not as a mown circle; thinner than MEDIUM, which is what a low tier is for.
The **cheap water** is a flat sheet under the sky's gradient with a foam rim,
and it reads as water; HIGH's full graph beside it is visibly richer, which
is the right relationship. Two of the five stations were not looking at what
their names said — `pool` faced the plaza, `wood` stood in a reed bed — and
both were moved; a station that is not looking at its subject measures
nothing.

## What is owed to a phone

Nobody has run any of this on a handheld. Specifically:

1. **Does LOW read as the game?** The meadow ends hard at 26 m with flowers to
   21 m. The far rings' "the mist hides them anyway" argument is untested at
   that distance, and this is the one judgement call in the whole change.
2. **Does the cheap water read as water?** One noise layer, no caustics, no
   sparkle, no refraction.
3. **Does the splash work?** One tap must dismiss it, go fullscreen landscape
   and start the audio. All three ride the same gesture by design and none has
   been exercised.
4. **Does iOS play a streamed media element?** WebAudio needed the context
   resumed; an element additionally needs its own play permission. This is the
   likeliest way the ambience is silent on an iPhone and nowhere else.
5. **Is the resolution governor's step visible?** A rung on a 1.3 MP buffer is
   a bigger fraction of the picture than the same step on a desktop. If it
   pops rather than softens, the fix is a shorter ladder, not a faster one.
6. **Does the classifier name real hardware?** Every table row is tested
   against a string, not a device. The first real phone will correct some, and
   a correction is one row and one test case.

## What the frame costs, and what was stopped from growing

Measured 2026-09-06 on the desktop, 60 Hz display, HIGH, horde 100, a mob at
10 m ([docs/performance.md](docs/performance.md) §4, "The frame's CPU"):
**CPU-bound at 16–18 ms with the GPU at 4.2 ms.** The render submit is 8–9 ms
of it — three's per-object work across the passes — and it had no panel row,
so the panel's `cpu` line said 6 ms and the rest read as GPU. It has a
`render` row now and the `cpu` total includes it. The rest: sim 3–5 ms
(Rapier, 2,457 bodies), rig 2, avatars 1.5. Every per-object saving on our
side of the seam measured at ~0.04 ms; the levers that are real are in
PLAN §2.9 — the scenery as a `BatchedMesh` (1.3 ms, measured by hiding it),
the solver default (`?solver=8` is 1.1 ms a tick, a feel call), and the sim
off the main thread.

What was leaking or stuck, and is not now:

- **The load governor could not release.** Release needed 240 consecutive
  relaxed frames and any 33 ms hitch reset it to zero, so a machine that
  hitched every few seconds ran at `shedding L2` forever — half the pose
  rate, half the avatars. A hitch now costs the release half a second
  (`GOV_COOL_PENALTY`), pinned in `site/test/governor.test.ts` and again over
  1,800 frames of hitching load in `resolution-governor.test.ts`.
- **The prim pools grew without bound.** A pool was keyed by a capsule's raw
  morph floats, so every distinct body size made a new `InstancedMesh` —
  two render objects each, forever. Keyed to the centimetre now, and the
  `restore` set no longer holds ids the pools never seated.
- **The fx pools had no ceiling** (tracers, wisps, bursts) — capped, oldest
  recycled. **Hidden sprites, static model skins and pool meshes** leave the
  matrix walk (correct, and worth ~0.04 ms — see above).
- **Blood is bounded by design** and was never the leak: drops recycle in
  under a second, splats live 4 minutes in a ring of 768, pools 8 minutes in a
  ring of 40 (ADR 0070; `POOL_CAP`/`POOL_LIFE`/`SPLAT_LIFE` in `blood.ts`).
  Corpses cap at 150 and despawn past 95 m.
- **An expired decal no longer rasterizes.** Every ring draws its whole
  capacity every frame, so a stain at alpha 0 still cost its quad through the
  vertex stage and a texture sample per fragment. Speed lines and blood
  collapse dead instances to a point in the vertex shader off the same life
  clock the fragment reads; tyre marks and bullet holes park the instance
  matrix the frame they run out. Counts are byte-identical at all 20 probe
  stations, as they must be — the saving is fragment work. Not yet watched
  reaching the end of a life on a real screen.

**Zombies no longer fling into the sky when something dies**
([ADR 0118](docs/decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)).
Two doors [ADR 0033](docs/decisions/0033-a-headshot-death-may-not-go-to-zero-tone.md)
left open, both the same free-chain pop it measured: the player's death drain
reached a literal zero tone at tick 55 (every joint freed in one step; a
forearm at 54 m/s), and a far or crowd-hidden zombie's stale doll was re-laid
onto its capsule on the very tick its root went free (whole bodies at 80 to
240 m/s). The drain now lands on a floor and a re-laid crash holds its root
for one tick; headshot deaths went from 8 of 8 seeds launching to 0 of 8, the
goldens did not move, and `site/test/corpse-launch.test.ts` pins it. Every
number is headless; nobody has shot a zombie in a browser since. A packed
crowd killed at once still whips one forearm for six ticks without leaving
the ground — measured, unchanged, and left in the ADR.

## What is owed to MEASUREMENT

- **The GPU side is still not current.** The CPU split above is; the preset
  table in docs/performance.md was taken 2026-08-13 in a ring the world no
  longer has, before the landscape and before LOW was retuned. Re-take all
  four at the stations, in one sitting, on a healthy adapter.
- **The unmeasured lines**: the terrain, the grass, the scatter, both depth-of-
  field states, bloom at full resolution.
- **God rays and the froxel** are still waiting at the same bar — a second
  machine — to move down to MEDIUM, which the froxel's own numbers say would
  be cheaper *and* better.
- **MEDIUM·Sparse now falls to 2 grass rings** (effective density 0.36, a hair
  above LOW·Full's 0.35). That follows from the gate and is defensible; it is
  also a visible change at a tier that otherwise did not move, and it wants an
  eye.
