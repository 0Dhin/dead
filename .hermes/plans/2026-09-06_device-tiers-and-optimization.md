# The frame budget follows the device — auto-tiering, a handheld tier, and the optimization foundation

*Plan, 2026-09-06, branch `dhin`. Written for agents to execute in pieces.
Verified against the tree that day, not recalled — every claim below carries
a `file:line`. Where a number is a guess it says so. Read §0 before touching
anything.*

**The ask.** Phones through high-end desktops, all looking good and running
well; a device that has never chosen a graphics setting gets the right one
automatically; a foundation that keeps the game optimized as content lands;
and room to make the high end better too.

**The short version.** The kit already has most of the *levers* — a monotone
preset ladder, a resolution row, a grass row, a frame-rate gate, a CPU load
governor, hero/crowd/prim body tiers, hibernation, GPU-driven grass. What it
does not have is (1) any idea what machine it is on, (2) a tier that looks
like the game on a phone, (3) a GPU-side governor, and (4) three fixed costs
that no tier turns off — a full-drawing-buffer copy for the water every frame,
~280 MB of decoded ambience PCM, and a shadow pass that re-submits every
instanced pool. Those four are the plan. Everything else is measured before
it is moved.

---

## 0. How to work this plan (agents: read this first)

1. **The guard is OFF on this checkout** (`.claude/guard-off` exists; it is
   gitignored, so a fresh worktree needs `npm run guard:off` again). Framework
   edits will not prompt. The altitude rule still holds (RULES A1–A5): before
   a `packages/` or `site/` edit, answer *could this be content? which seam?
   which gates?* — and write the answer in the commit message.
2. **Green means all three**, judged by exit code, never by eyeballing tail
   output: `npm test` · `npm run typecheck` · `npm run check`. Run them
   separately; a piped `| tail` hides real errors.
3. **Render-only, by construction.** Nothing in a device profile, a preset, a
   governor or a budget may reach a number the sim reads (`quality.view.ts:9-17`,
   D5). `npm run check` asking for a new CONTENT stamp after a render-only
   change means something leaked — that is the bug, not the stamp. The one
   deliberate sim-side lever in this plan (the solo horde default, WP1 step 7)
   is chosen *before the world exists*, the way `?mode` is (ADR 0042), and is
   refused in a match.
4. **Measure the way `docs/performance.md` says** and §5 restates: focused
   window, Frame Rate on Display (`?fps=off`), switch tiers IN PLACE within one
   page load, read `gpuMs` not fps, take medians over ≥5 s, same sitting only,
   and name the tier and the machine beside every number. A number taken any
   other way is not evidence and must not be quoted into a doc.
5. **Counts are trustworthy headless; milliseconds are not.** SwiftShader lies
   about time and tells the truth about draw calls, triangles and buffer sizes.
   WP0 builds the instrument that exploits that.
6. **Goldens are byte-exact** (G1–G2). Nothing here should move
   `golden-pose`/`golden-scenarios`; if a snapshot changes, stop and find out
   why before re-baselining.
7. **Do not** rebuild the post graph per frame (ADR 0016), toggle a light or
   `castShadow` at runtime (ADR 0011 — it recompiles every pipeline), re-attempt
   ranged instance uploads (reverted; `docs/horde-procgen.md` §5a), use
   `THREE.Points` on WebGPU (1 px), or hand-merge the CONTENT stamp line.
8. **Every WP ends the same way:** tests for each new invariant; an ADR for
   each non-obvious call, cited from the code; `docs/architecture.md`'s map for
   any new folder; STATUS.md replaced not appended; and a plain sentence about
   what was NOT verified (feel, a real phone, a real GPU number).
9. **Commit in the repo's voice** — lowercase, narrative, the *why* in the
   subject — and no attribution lines.
10. **A phone is a phone.** Several acceptance gates below say *on a real
    handheld*. An agent cannot do that; it prepares the URL, the checklist and
    the numbers to read, and says so plainly. Do not mark those gates done.

---

## 1. Where we actually are (verified 2026-09-06)

### 1.1 The levers that exist

| Lever | Where | Shape |
|---|---|---|
| Graphics preset ladder `off < low < medium < high`, monotone, render-only, key-set pinned | `content/world/quality.view.ts:174-526`, `site/test/quality.test.ts` | pure table + resolver; `?gfx=` writes through |
| Resolution row 100/85/75/65/50 %, live (no rebuild) | `quality.view.ts:68-113`, `environment.view.ts:525-528` | multiplies `min(dpr, tier.pixelRatio)` |
| Grass row Off/Sparse/Full/Lush (reach × density) | `quality.view.ts:145-170`, `grass.view.ts:892-899` | sets two uniforms; no rebuild |
| Bodies (Avatars/Prims), polled per frame | `render/avatar.ts:219-229` | `gfx.avatars` |
| Frame Rate 30/60/90/120/144/Display, drift-free gate | `packages/client/src/frame-cap.ts` | render-only; sim steps identically |
| CPU load governor (2 levels, hysteresis 20 up / 240 down frames, 15/10 ms) | `render/governor.ts`, wired `createApp.ts:1028-1035` | halves pose stride + hero-avatar budget |
| Hero avatars ≤32 (shed 32/16/8), drop 50 m, strides 1/2/4 | `render/avatar.ts:267-337`, `:1547-1549` | |
| Crowd skins ≤256 instanced, 60 m, cast no shadow | `render/avatar-crowd.ts:52-60`, `:378-384` | palette texture 0.9 MB/frame upload |
| Far bone LOD past 50 m | `render/rig.ts` `FAR_DROP_BONES` | pinned by `site/test/rig-far-lod.test.ts` |
| Sim hibernation past 20 m of every pawn (~19 µs/body) | ADR 0009, `docs/horde.md:81,276` | |
| GPU-driven grass: compute cull + indirect draws, 11 rings | `grass.view.ts:201-270`, `lattice.view.ts` | 33 dispatches, ~489 k threads/frame |
| Handheld detection `(pointer: coarse) && touch` | `packages/client/src/input/touch.ts:145-148` | used by camera profile, pad, menu, fullscreen shell |
| Fullscreen + landscape lock on first touch | `site/display.ts` | iOS: meta tags only |
| Dev panel: `gpuMs` (timestamp-query), draws, tier, cap, unfocused warning | `content/ui/hud/stats.view.ts`, `createApp.ts:1688-1760` | 4 Hz |
| Live console handle | `createApp.ts:883-915` `window.__schizo` | `renderer`, `camera`, `world`, `rig`, `avatars`, `crowd`… |

### 1.2 What is missing, ranked by what it costs a phone

1. **No device knowledge at all.** No use of `navigator.hardwareConcurrency`,
   `deviceMemory`, `userAgentData`, `screen`, or GPU adapter info anywhere.
   The renderer is `new WebGPURenderer({ antialias: true, trackTimestamp: true })`
   (`render/view.ts:92`) — no `powerPreference`, so a dual-GPU laptop may hand
   us the integrated chip. `PIXEL_RATIO_CAP = 2` (`:59`). Boot reads
   `?gfx` → stored → `QUALITY_DEFAULT` (`environment.view.ts:195-208`); the
   fallback argument of `readSettingIndex` is the one place a derived default
   can enter without persisting.
2. **The LOW tier is a desktop escape hatch, not a phone tier.** `pixelRatio: 1`
   inherited from OFF (`quality.view.ts:343-350`) means an iPhone 15 (393×852
   CSS, DPR 3) renders a **393×852** buffer, then `renderScale 0.85` on top —
   ~0.28 MP on a 3 MP panel. LOW also inherits `grass: 0` and `water: 0`, so
   the meadow and the water's shading vanish; the game's identity goes with
   them.
3. **~280 MB of decoded audio, eagerly.** `soundscape.view.ts:60,219` runs
   `AudioLoader.loadAsync` on all four beds at build: `ambience.mp3` is 415 s
   at 48 kHz stereo → ~160 MB PCM; `baselayerambience` 180 s → ~69 MB;
   `ambience2` 128 s → ~49 MB; the stinger ~4 MB. Plus 19 MB fetched before
   anything plays. `content/creatures/director/ambience.mp3` is a byte-identical
   13 MB duplicate (md5 `96de2ec0…`), unreferenced.
4. **The water copies the whole drawing buffer every frame at every tier.**
   `viewportTexture` in `water.view.ts` (`seenTex`, RGBA16F at drawing-buffer
   size — 16.6 MB at 1080p, 66 MB at HIGH's ratio 2) is copied whenever a pool
   is on screen; `uRefract = 0` only stops the *use*. The ripple-normal graph
   evaluates 12 3-D noises per water fragment regardless of `uTier`
   (`water.view.ts:292-300`); the tier scales outputs, it does not branch.
5. **The shadow pass re-submits everything.** Every prim pool is
   `frustumCulled = false`, `castShadow = true` (`pools.ts:617-619`); the
   terrain casts (131 k triangles, `terrain.view.ts:573`); 143 trees + 166
   rocks + 48 mushrooms are **individual meshes** (496 draws, ~552 k tris),
   all casting (`scenery/tree/view.ts:370`), no LOD, no impostor. The box is
   ±45 m and follows the camera (`environment.view.ts:1245-1269`), so the
   shadow frustum culls most of the scatter — but not the pools.
6. **Press + ripple are gated on grass, not water** (`grass.view.ts:897`,
   `environment.view.ts:1353`): Grass=Off kills the wakes at HIGH; water=0
   with grass on runs two 65 k-thread sims for nothing. Ripple `DT` is a
   hard-coded 1/60 stepped per *frame* (`ripple.view.ts:66`) — the waves run
   at half speed on a 30 fps phone.
7. **Resize never re-reads DPR** and there is no `orientationchange` /
   `visualViewport` handling (`render/view.ts:116-120`). Rotating a phone
   leaves the buffer scale stale until a settings change.
8. **No loading screen, no first-gesture gate, no cache headers, no texture
   or mesh compression.** `site/index.html` is a bare canvas; `site/public`
   has no `_headers`; `GLTFLoader` is bare (`models.ts:128-133`,
   `avatar.ts:827`); the Rapier chunk is 2.2 MB of base64-inlined wasm; JS is
   5.3 MB uncompressed in two big chunks.
9. **Grass compute is fixed-size.** `Ring.w` is a build-time constant, so
   `reach 0.62` still launches all 488,904 scatter threads and rejects more
   of them (`lattice.view.ts:225-246`). Insects are binary on/off with no
   ladder (`bugs.view.ts:522`).
10. **Four independent full-entity scans per frame** in the world systems
    alone (press `:164`, ripple `:189`, water `:554`, carrion `bugs.view.ts:629`),
    each calling `geomHalfExtents`, which allocates (`engine/src/entity/def.ts:200-225`);
    `createApp.ts` adds `detectDriving`, aim assist, `autoHitch`, models,
    audio, avatars, crowd (×2). Six small arrays allocated per frame by the
    grass/bug dispatch calls (`grass.view.ts:888-890`, `bugs.view.ts:514-516`).
    `water.view.ts`'s `wet` map is never pruned (`:522`); every spray particle
    writes the *shared* `sprayMat.opacity` (`:614`).
11. **The terrain shader pays 5 fractal noises + a pool loop per ground
    pixel** everywhere on screen (`terrain.view.ts:259-301`), no LOD.
12. **The governor is CPU-only.** Nothing degrades under GPU overload, and
    `timestamp-query` is usually absent on phones, so `gpuMs` will be null
    there.
13. **The tier ladder's cost sweep is stale** by two changes
    (`quality.view.ts:26-37`) and the GPU numbers after the froxel sitting
    came through a degraded adapter (STATUS "What is owed to MEASUREMENT").

### 1.3 Numbers worth carrying

| Thing | Value | Source |
|---|---|---|
| Frame at MEDIUM/HIGH, grass on | 8 `renderer.compute()` calls, 41 dispatches, ~658 k threads (grass 489 k, press 65 k, ripple 65 k, bugs 38 k) | survey of `lattice/press/ripple/bugs.view.ts` |
| Opaque draws | ≈620: terrain 1 + scenery 496 + grass 11 + bugs 8 + carrion 1 + dust 1 + ≤4 water + ≤96 spray sprites | same |
| Scatter | 357 placements, ~552 k tris, 496 draws, 12 archetypes/kind shared geometry (~16 MB) | `scatter.ts`, `tree/view.ts:104` |
| Terrain | 257² = 131,072 tris, one draw, casts + receives, ~3.4 MB buffers | `terrain.ts:44-51` |
| Froxel (HIGH) | 160×90×64 cells, 2× RGBA16F 3D (≈14.7 MB each), 2 dispatches | `froxel.view.ts:79-81,632-638` |
| Bloom | 11 HalfFloat RTs from 0.5× halving, 10 blur draws | `BloomNode.js` |
| GTAO | half the CANVAS (ignores renderScale), 16 samples, no temporal | `post.view.ts:381-389,856-880` |
| Crowd palette | Float32 `J*4 × 256` RGBA texture, ~0.9 MB uploaded per frame | `avatar-crowd.ts:349-354` |
| Dist | 31 MB: audio 19 MB, JS 5.3 MB, VRM/GLB 4.9 MB | `site/dist` 2026-09-05 build |
| Sim | Rapier is 64–70 % of a moving-horde tick; ~19 µs per hibernating body | STATUS, `docs/horde.md` |
| Presets (2026-08-13, 144 Hz desktop, 200 bodies) | off 1.11 / low 1.51 / medium ~3.3 / high ~4.5 ms GPU | `docs/performance.md` — **stale, re-take in WP0** |

---

## 2. The design

### 2.1 A device profile (framework)

`packages/client/src/device.ts` — two halves, split the way `quality.view.ts`
and `frame-cap.ts` are: a **pure classifier** that a test can feed synthetic
signals, and a **browser probe** that gathers them.

```ts
export interface DeviceSignals {
  handheld: boolean            // isHandheld() — the existing, load-bearing test
  shortSideCss: number         // min(screen.width, screen.height)
  dpr: number
  cores: number | null         // navigator.hardwareConcurrency
  memoryGB: number | null      // navigator.deviceMemory (Chromium only)
  uaMobile: boolean | null     // navigator.userAgentData?.mobile
  adapter: { vendor: string; architecture: string; device: string; description: string } | null
  compat: boolean              // WebGPU compatibility mode: !device.features.has('core-features-and-limits')
  features: { timestampQuery: boolean; float32Filterable: boolean; bc: boolean; astc: boolean; etc2: boolean }
  limits: { maxTextureDimension2D: number; maxStorageBufferBindingSize: number; maxColorAttachmentBytesPerSample: number }
  reducedMotion: boolean
}
export type DeviceClass = 'phone' | 'tablet' | 'laptop' | 'desktop'
/** 0 software/compat/unknown-weak · 1 integrated & mid mobile · 2 flagship mobile, Apple silicon, strong integrated · 3 discrete */
export type GpuTier = 0 | 1 | 2 | 3
export interface DeviceProfile { class: DeviceClass; gpu: GpuTier; signals: DeviceSignals; reasons: string[]; version: number }
export function classify(s: DeviceSignals): DeviceProfile          // pure, tested
export async function probeDevice(renderer): Promise<DeviceSignals>  // browser; never throws — missing = null
```

Rules for `classify`, v1 — deliberately simple, every rule appends to
`reasons` so the dev panel can show *why*:

- `phone` = handheld and `shortSideCss < 600`; `tablet` = handheld otherwise
  (iPad mini is 744, the widest phones 430).
- Not handheld: `laptop` when the adapter vendor is `apple` (Apple silicon
  Macs) or an Intel/AMD *integrated* architecture; `desktop` otherwise
  (a gaming laptop with a discrete GPU is a desktop for our purposes).
- GPU tier from `adapter` first: description matching
  `/swiftshader|llvmpipe|software|basic render/i` → 0; `compat` → min(tier, 1);
  vendor `nvidia`/`amd` discrete → 3; `apple` → 2; `qualcomm` adreno-7xx/8xx →
  2, adreno-6xx → 1, older → 0; `arm` mali 5th-gen/Immortalis → 2, valhall → 1,
  older → 0; `intel` → 1 (Arc → 2); `samsung` xclipse → 2; unknown vendor →
  handheld ? 1 : 2.
- Fallbacks when `adapter` is null (Safari and Firefox may strip it): handheld
  → apple UA → 2, else 1; not handheld → `cores >= 8` → 2 else 1.
- `memoryGB <= 4` caps the tier at 1 on non-handhelds (it is null on phones
  anyway; a phone's tier already assumes ~6 GB).
- Keep the vendor/architecture strings as a **data table** (`KNOWN_GPUS`)
  with a test per row, not as scattered `if`s — real devices will teach us
  strings we did not guess, and a table row is the unit of that learning.
  Log `adapter.info` on every boot at `console.info('[schizo] device: …')` so
  a tester's console paste is enough to add a row.

`version` is a small integer bumped whenever the rules change; WP1 uses it
to know an auto pick came from an older classifier.

**Where it runs.** `makeView` (`render/view.ts:86`) is already async and
already owns the WebGPU door. It gains: `requestAdapter({ powerPreference:
'high-performance' })` for the info read, passes `powerPreference` to the
renderer, and after `renderer.init()` reads `renderer.backend.device.features`
and `compatibilityMode` (both exist in r185, `WebGPUBackend.js:254`). It
returns `view.device: DeviceProfile`. The environment hook already receives
the `View`, so content reads `view.device` with no new seam. The one
synchronous consumer — the solo horde default in `site/main.ts`, decided
before the app boots — uses `isHandheld()` directly, which is enough for it.

**Overrides**, in the spirit of `?gfx`: `?device=phone|tablet|laptop|desktop`
and `?gpu=0..3` force the classification for this tab (session-only, not
written through — a dev testing the phone path on a desk must not poison the
desk's settings). Shown on the dev panel as `device: phone/2 (forced)`.

### 2.2 Auto defaults, and what "hasn't been set" means

A setting is *unset* when `readSetting(key)` is `null` (`ui/hud.ts:15`).
Today every reader collapses null to a hard-coded fallback. The change is
one function in content:

```ts
// content/world/quality.view.ts — pure, tested
export interface AutoDefaults {
  gfx: QualityName; resolution: number /* index */; grass: number /* index */;
  avatarBudget: number; crowdCap: number
}
export function autoDefaults(p: DeviceProfile): AutoDefaults
```

and every boot reader passes `autoDefaults(view.device).X` as the
`readSettingIndex` fallback instead of the constant (`bootQuality`,
`bootResolution`, `bootGrass` in `environment.view.ts:195-250`), and the
matching `SettingSpec.initial` for the menu row (`environment.view.ts:909-1123`)
so the row shows what is running. **Nothing is written to storage by
detection.** The first explicit pick persists and wins forever; a later,
better classifier reaches everyone who never chose, automatically, and
nobody who did. `?gfx=auto` deletes the key (a `clearSetting` helper beside
`writeSetting`) and is the "reset to detected" action, which the Graphics
row also offers as a button (a `SettingAction` in `settings/schema.view.ts`).

Precedence, pinned by a test: **URL param > stored pick > auto default >
`QUALITY_DEFAULT`**. The last rung exists only for a `DeviceProfile` that
could not be built.

The v1 table (starting points — WP3 tunes them against measurements and the
test pins whatever ships):

| class / gpu | gfx | resolution | grass | avatar budget | crowd cap | solo horde default |
|---|---|---|---|---|---|---|
| phone 0 | off | 100 % | Off | 4 | 32 | 50 |
| phone 1 | low | 100 % | Sparse | 8 | 64 | 50 |
| phone 2–3 | low | 100 % | Full | 8 | 64 | 50 |
| tablet 0–1 | low | 100 % | Sparse | 12 | 128 | 100 |
| tablet 2–3 | medium | 75 % | Full | 16 | 128 | 100 |
| laptop 0 | off | 75 % | Off | 8 | 128 | 100 |
| laptop 1 | medium | 75 % | Sparse | 16 | 256 | 100 |
| laptop 2 | medium | 85 % | Full | 32 | 256 | 100 |
| desktop 0 | off | 50 % | Off | 8 | 128 | 100 |
| desktop 1 | low | 100 % | Full | 16 | 256 | 100 |
| desktop 2 | medium | 100 % | Full | 32 | 256 | 100 |
| desktop 3 | high | 100 % | Full | 32 | 256 | 100 |

Invariants the test pins: a tier never exceeds `medium` on a phone by
default; `gpu 0` is always `off`; the table is monotone in `gpu` within a
class; Frame Rate stays the ladder's default (60) everywhere — a 120 Hz phone
drawing 120 frames is heat, not a feature.

`avatarBudget` and `crowdCap` are **budgets, not settings**: consumed by
`AvatarSync` (`AVATAR_MAX`, `avatar.ts:295`) and `AvatarCrowd` (`CROWD_CAP`,
`avatar-crowd.ts:52`) as construction-time caps handed in by `createApp` from
the profile, so the palette texture a phone uploads per frame is a quarter
the size and the hero list stops at 8. The Bodies row is unchanged.

### 2.3 A pixel budget, so a tier costs the same on every panel

`bufferScale` (`quality.view.ts:111-113`) caps the ratio at the tier's
`pixelRatio` — a DPR cap means something different on every display: HIGH's
2 does nothing on a 4K DPR-1 monitor (8.3 MP) and a 5K iMac at DPR 2 renders
14.7 MP; LOW's 1 starves a phone. Cost is *pixels*, so the tier states a
pixel budget:

```ts
maxPixels: number   // new Quality field, megapixels of drawing buffer; monotone up the ladder
bufferScale(tier, dpr, cssW, cssH, resolution) =
  max(0.25, min(dpr, tier.pixelRatio, sqrt(tier.maxPixels * 1e6 / (cssW * cssH))) * resolution)
```

Starting budgets: OFF 1.2 MP, LOW 2.1 MP (1080p), MEDIUM 3.7 MP (1440p),
HIGH 8.4 MP (4K). With `pixelRatio` raised to 2 on OFF/LOW (the budget now
does the capping the ratio used to), the same LOW gives a 1080p desktop its
full 2.07 MP and an iPhone 15 ≈ 1.2 MP (ratio ≈ 1.9) instead of 0.33.
`quality.test.ts` adds `maxPixels` to `NUMERIC` (that is the test asking
"is this render-only?" — it is) and pins the worked examples: iPhone 15,
Pixel 8, iPad Pro 11, MacBook Air 13 at DPR 2, 1080p, 1440p, 4K, 5K.

The scale must be re-derived on **resize and orientation change**
(`environment.view.ts:525` today runs only on a preset/row change): the
environment installs `resize` + `screen.orientation.change` +
`visualViewport.resize` listeners that call `applyResolution()`, and the
framework's resize handler (`render/view.ts:116`) stops assuming the ratio
is constant.

### 2.4 Dynamic resolution — the GPU governor

A sibling of `governorStep` in `render/governor.ts`, pure and tested:

```ts
export interface ResolutionGovernorState { scale: number; hot: number; cool: number; holdUntil: number }
export function resolutionGovernorStep(g, signals: { gpuMs: number | null; frameMs: number; cpuMs: number; budgetMs: number; capped: boolean; focused: boolean; now: number }): number
```

- Ladder of discrete scales `[1, 0.9, 0.8, 0.7, 0.6, 0.5]` (a `setPixelRatio`
  reallocates every render target — GTAO, 11 bloom mips, DoF — so it steps,
  never slides, and never more often than once per ~1.5 s).
- **Overloaded** when `gpuMs > budgetMs` sustained (timestamp-query present),
  or — the phone case, where `gpuMs` is null — when the frame interval EMA
  exceeds the budget while `cpuMs` (sim+rig+avatars) is under 70 % of it:
  the GPU is the only thing left that can be late.
- **Relaxed** when the measured cost is under 70 % of budget for ≥4 s.
- Disabled while `capped` (a frame-rate cap makes the loop idle by design —
  ADR 0043), while unfocused, for 3 s after boot and after every tier switch
  (pipelines compiling), and clamped so it never exceeds 1 (it only ever
  *repairs*; the pixel budget is the ceiling).
- Applied through the same `applyResolution()` in content: the framework sets
  `view.dynamicScale`, content multiplies it in. One owner of the buffer size,
  three inputs (tier, row, governor). The dev panel shows `dyn 0.8×` beside
  `gpuMs` when engaged so a reading is never mistaken for native.
- `budgetMs` is the panel's refresh period when Frame Rate is Display, else
  the cap's; minus 1 ms of headroom.

This is what makes a five-minute-old phone (thermally throttled) keep its
frame rate without the player touching a menu, and what lets the classifier
be wrong by one tier without the game being unplayable.

### 2.5 The handheld tier is LOW, retuned

Not a fifth preset: the ladder is monotone and pinned, and a phone should be
able to pick MEDIUM if it can hold it. LOW becomes *the tier a phone boots
into* and keeps the identity of the picture — mist, the grade, the near
meadow, a water surface that reads as water — at a phone's pixel count:

| field | LOW today | LOW proposed | why |
|---|---|---|---|
| pixelRatio / maxPixels | 1 / — | 2 / 2.1 MP | §2.3 |
| renderScale / upscale | 0.85 / FSR1 | 1 / off **or** 0.85 / FSR1 — measure on a phone | FSR1 is a full-screen pass; at ~1.2 MP native may be cheaper to skip |
| msaa | 0 | 4 **if** measured cheap on TBDR (Apple/Adreno/Mali resolve in tile memory) — else 0 | aliasing at 1 MP reads worse than on a desktop |
| shadowMap | 1024 | 1024, terrain `castShadow = false` on this tier, spot shadows off | the terrain is 131 k tris in the depth pass |
| grade + grain | off | on | they ride the full-screen pass `vignette` already pays for (`post.view.ts:961-1018`) — near-zero cost, most of the look |
| grass | 0 | 0.35, sward near ring + one flower ring only (rings declare `minGrass`) | the near field IS the meadow; the far rings hide in the mist anyway |
| water | 0 | 0.5 → a **cheap material variant**: one ripple noise, fresnel + sky tint, shore foam, no viewport copy, no caustics, no sparkle | §1.2 (4) |
| dust | 0 | 0 | one instanced draw with a depth tap per fragment over a big volume — keep off |
| bloom / ao / volumetric / dof / froxel | off | off | unchanged |

Monotonicity is preserved (every change turns something ON at LOW that is
already on above it, or raises a number that stays ≤ MEDIUM's), so
`quality.test.ts`'s ladder rule passes without exemptions. OFF stays the
escape hatch (now `maxPixels 1.2`, still no shadows, no grass, flat water).

### 2.6 Budgets per class (the contract WP8 writes into `docs/performance.md`)

At 60 Hz the frame is 16.6 ms; the sim and the render share one thread. The
budget names who may spend what, so a regression has an owner:

| class | sim (60 Hz) | rig + avatars + view CPU | GPU | boot to first frame | resident memory |
|---|---|---|---|---|---|
| phone | ≤ 5 ms | ≤ 3 ms | ≤ 7 ms at LOW | ≤ 6 s on 4G | ≤ 600 MB |
| tablet | ≤ 6 | ≤ 3 | ≤ 8 at MEDIUM | ≤ 6 s | ≤ 900 MB |
| laptop (integrated) | ≤ 7 | ≤ 3 | ≤ 8 at MEDIUM | ≤ 4 s | — |
| desktop (discrete) | ≤ 7 | ≤ 3 | ≤ 6 at HIGH, 1440p | ≤ 3 s | — |

Numbers are targets to argue with, not measurements. They exist so that
"is this too expensive?" has an answer before a PR, and so the counts golden
(WP0) has a reason to exist.

---

## 3. Work packages

Each is sized for one agent session. Order matters where §4 says so.

### WP0 — Instruments first: stations, the counts golden, the device line

**Why.** Every later WP claims a cost. Without a repeatable place to stand
and a way to read counts without a GPU, those claims are opinions
(`quality.view.ts:26-37` is what an unrepeatable sweep decays into).

**Do.**
1. `?probe=stations` (framework, `createApp.ts` beside `?smoothdebug`,
   `:199-201`): on boot, step the sim to a fixed tick (deterministic — same
   seed, same world), pin `?tod=0.5` and `?mood=deadlight`, then for each of
   N authored stations (camera position + look; start with five — spawn
   platform, open meadow at eye height, pool edge, forest edge, the plaza
   from the warehouse roof) set the camera, render 30 frames, and record
   `renderer.info.render` (draws, triangles), `renderer.info.memory`
   (geometries, textures), `renderer.info.compute` if exposed, the dev-panel
   numbers (`simMs`, `rigMs`, `avatarMs`, `gpuMs` or null), the drawing
   buffer size, `view.device`, and the tier. Expose as `__schizo.probe()`
   returning the JSON and `__schizo.probe.stations`. Stations are content
   (`content/world/probe.view.ts`) — a list of `{ name, pos, yaw, pitch }`.
2. `scripts/probe.mjs` + `npm run probe -- --gfx=low`: drives the system
   Chrome headless (`puppeteer-core`, devDependency; `--headless=new
   --enable-unsafe-webgpu --use-angle=swiftshader`) against `npm run dev`,
   loads `?probe=stations&gfx=<tier>&fps=off` per tier, collects the JSON,
   writes `site/test/probe-baseline.json` with **counts only** (ms fields
   dropped — SwiftShader lies about them, RULES C3). A vitest
   `site/test/probe-golden.test.ts` compares a fresh run's counts against the
   baseline when `PROBE=1` (opt-in like `HORDE_BENCH`), so a change to what
   the frame *submits* is a deliberate re-baseline with a commit line, the way
   the pose goldens are.
3. Dev panel (`content/ui/hud/stats.view.ts`): a `device` line — class/tier,
   adapter description (trimmed), DPR × buffer size, `compat`, `ts-query`,
   and `(forced)` when overridden; plus `dyn N×` when WP4 lands.
4. Re-take the preset sweep on this machine's real GPU per §5, in place, at
   the meadow station and the plaza station, `?mode=sandbox&horde=200`, and
   replace the stale table in `docs/performance.md` "What the presets cost".
   Record the adapter description with it.

**Don't.** Don't make the probe change any sim number; don't quote SwiftShader
milliseconds anywhere; don't add a station that depends on a mood the
Director paints.

**Verify.** `npm run probe` produces identical counts on two consecutive
runs (determinism of the frame's shape); the golden test passes; the panel
line renders headlessly in `ui-layout.test.ts`'s sweep; the three gates.

**Deliver.** `docs/performance.md` gains "The stations" and the fresh sweep;
STATUS names the adapter the numbers came from.

### WP1 — The device profile and auto defaults (the ask)

**Why.** §1.2 (1), §2.1–2.2.

**Do.**
1. `packages/client/src/device.ts` per §2.1: `classify` + `KNOWN_GPUS` table +
   `probeDevice`. Export from `index.ts`. `packages/client/test/device.test.ts`:
   one case per table row, the fallbacks, the software adapter, compat mode,
   the `?device`/`?gpu` override parser, and that `classify` never throws on
   an all-null signal set.
2. `render/view.ts`: `requestAdapter({ powerPreference: 'high-performance' })`
   → read `adapter.info` (guard: absent on some browsers) and
   `adapter.features`; construct the renderer with `powerPreference`; after
   `init()`, read `compatibilityMode` and the device's features/limits off
   `renderer.backend`; `view.device = classify(signals)`. The door
   (`webgpuDoor`) is unchanged. Resize handler: also fire a `view.onResize`
   hook content can subscribe to (or dispatch a DOM event — pick the one that
   needs no new type in `View`).
3. `content/world/quality.view.ts`: `autoDefaults(profile)` per the §2.2
   table, as data, plus `maxPixels` and the new `bufferScale` per §2.3.
   Update `site/test/quality.test.ts` deliberately (the key-set test is the
   gate asking whether the field is render-only — answer in the commit).
4. `content/world/environment.view.ts`: `bootQuality/Resolution/Grass` take
   the auto fallback; the three rows' `initial` become the auto index; the
   Graphics row gains a "Reset to detected" action; `?gfx=auto` clears the
   key (`clearSetting` in `ui/hud.ts` beside `writeSetting`, exported).
   `applyResolution` takes css size and `view.dynamicScale` (1 until WP4)
   and is re-run from the resize/orientation/visualViewport listeners.
5. `createApp.ts`: hand `autoDefaults(view.device).avatarBudget/crowdCap`
   to `AvatarSync`/`AvatarCrowd` constructors as caps (framework — these are
   budgets; the content table decides the number, the kit enforces it).
6. Precedence test (`site/test/boot-defaults.test.ts`, stubbing
   `localStorage`/`location` the way `display.test.ts` does): URL > stored >
   auto > default, for each of the three keys, and that detection writes
   nothing.
7. `site/main.ts`: the solo horde fallback becomes
   `isHandheld() ? hordeIndexOf(50) : hordeIndexOf(HORDE_DEFAULT)` when
   `HORDE_KEY` is unset. Refused in a match already (`:297`). Say in the
   commit why this is legal (chosen before the world exists, ADR 0042 shape;
   `content/modes/kit.ts` untouched, no stamp change).
8. Log one line at boot: `[schizo] device: phone/2 — apple, "Apple A17 Pro";
   auto: low @100%, grass Sparse` so a phone tester's console paste is the
   whole report.
9. ADR 0116 *"a device picks its own tier, and a tier is a pixel budget"*:
   why detection never persists, why the ladder stays four rungs, why the
   budget is pixels, why `high-performance`, what the classifier does not
   know and how the governor covers for it. Cite it from `device.ts`,
   `quality.view.ts` and `bootQuality`.

**Don't.** Don't persist the detected value. Don't read `userAgent` strings
for anything but the Apple/handheld fallback. Don't let `?device=` write
through. Don't change `QUALITY_DEFAULT` — it is the last rung, not the
first. Don't add a fifth preset.

**Verify.** Three gates; `device.test.ts`, `quality.test.ts`, the precedence
test; on this machine: the dev panel shows `desktop/3` and boots HIGH on a
cleared profile (`localStorage.clear()`), and `?device=phone&gpu=1` boots LOW
at ≈2 MP; `?gfx=auto` after a manual pick returns to the detected tier.
**On a real phone** (human): the console line, the panel, the buffer size;
does it boot at all in compat mode.

**Deliver.** ADR 0116; `docs/ui.md` "Add a setting" gains the auto-default
paragraph; `docs/performance.md` gains "What the game knows about the
machine"; STATUS; PLAN pointer.

### WP2 — Boot, memory and the network on a phone

**Why.** §1.2 (3), (8). A phone's first minute is the download, the decode,
the black screen and the memory watermark; none of these are frame costs and
none are fixed by a tier.

**Do.**
1. **Audio.** Beds become streamed: `HTMLMediaElement` + `MediaElementAudioSourceNode`
   into the existing `Soundscape` gain graph (the crossfade timing off
   `AudioContext.currentTime` still works; `loop` on the element replaces
   `setLoop`). The 11 s stinger stays a decoded buffer. Re-encode the three
   beds: 96 kbps Opus in WebM **with** an AAC/M4A fallback for Safari (or MP3
   at 96 kbps if one format is simpler — measure size, not taste): 13 MB →
   ~5 MB for `ambience.mp3`. Nothing is fetched until the AudioContext is
   running (first gesture — the same gesture WP2.3 introduces). Delete
   `content/creatures/director/ambience.mp3` (unreferenced duplicate). Test:
   `soundscape` builds headlessly with a stub element; the file list has no
   bed over 6 MB (a size test, like the flame-ramp test pins an authoring rule).
2. **Textures & meshes.** Run `npx @gltf-transform/cli inspect` on the five
   shipped VRMs and the pistol GLB; record texture dimensions and counts in
   the PR. Resize anything above 1024² for the zombies and 2048² for the
   pawn; convert to KTX2 (UASTC for the pawn, ETC1S for crowd zombies) with
   `gltf-transform` and register `KTX2Loader` (basis transcoder in
   `site/public`) on both `GLTFLoader` sites (`models.ts:128`, `avatar.ts:827`)
   — WebGPU picks BC/ASTC/ETC2 from `renderer.hasFeature`. **Gate:** verify
   MToon materials still load through the VRM plugin with KTX2 textures on
   real hardware before converting the crowd zombies; if the total texture
   memory before conversion is under ~40 MB, resizing alone is the deliverable
   and KTX2 is written up as not worth its loader. Add `meshopt` only if
   inspect shows VRM geometry over 1 MB per file.
3. **A splash and a first gesture.** `site/index.html` gets an inline
   loading screen (no JS dependency: a title, a bar driven by
   `main.ts` progress events, and a *tap to start* that is the one gesture
   `display.ts` needs for fullscreen/orientation and the audio unlock needs
   for the context). `createApp` reports phases (wasm, world, first VRM,
   first frame) through `SchizoAppOptions.onProgress`. Desktop shows it too
   (a click), so there is one boot path. Keep `display.ts`'s arm-on-any-touch
   as the fallback if the splash is dismissed some other way.
4. **Cache headers.** `site/public/_headers`: `/assets/*` →
   `Cache-Control: public, max-age=31536000, immutable`; `/` and
   `/index.html` → `no-cache`. First check with `curl -I` what deadaxe.com
   serves today and put the before/after in the PR. Workers static assets
   honour `_headers`; confirm under `npm run preview`.
5. **JS.** `vite.config.ts` `build.target: 'es2022'`, `modulePreload` for the
   Rapier chunk, `manualChunks` splitting `three` from the app so a content
   change does not re-download the renderer. Try the non-`compat` Rapier
   package for the browser (`@dimforge/rapier3d-deterministic` is already a
   root dependency): a real `.wasm` streamed and compiled off-thread instead
   of 2.2 MB of base64 parsed on the main thread. **Gates:** it is the same
   wasm — `server/test/parity.test.ts` and the determinism canary must pass
   unchanged and the CONTENT stamp must not move; workerd keeps the alias to
   `site/rapier-workerd.ts`; measure boot on this machine with CPU throttling
   ×6 in DevTools before and after, and abandon if the win is under 200 ms or
   it needs a wasm plugin that fights vite's dedupe.
6. `deviceMemory`/phone class → cap the shadow map at 2048 and the froxel at
   0 regardless of tier (a `capForDevice(q, profile)` in `quality.view.ts`
   applied after resolve, tested): a player who picks HIGH on a 4 GB phone
   should get HIGH's look, not a device-lost.

**Don't.** Don't lazy-load the pawn's VRM behind gameplay (the player is the
one avatar that must be there at first frame). Don't strip the Rapier alias
for workerd. Don't ship a service worker in this WP (offline is a separate
decision with its own cache-invalidation story).

**Verify.** Boot with DevTools "Fast 4G" + CPU ×6: time to first frame,
total bytes before first frame, JS heap + `renderer.info.memory` at the
meadow station, before/after in the PR. Memory: `performance.memory` or the
DevTools memory panel shows the audio PCM gone (~280 MB). Three gates.
**On a phone** (human): boots, tap starts audio and fullscreen, memory
survives ten minutes.

**Deliver.** `docs/platform.md` gains "What the CDN caches"; ADR only if the
Rapier packaging changes (it touches D6's wording: the *build* is still the
pinned deterministic one, the *packaging* differs).

### WP3 — The handheld tier, and the fixed costs no tier turned off

**Why.** §1.2 (2), (4), (6), (9), (11); §2.5.

**Do.** (all content, `content/world/`)
1. **Water, two materials.** Build `full` and `cheap` fragment graphs once at
   construction (`water.view.ts` `makeWater`); `setTier` swaps `mesh.material`
   (a swap is not a rebuild — the pipelines for both are compiled at boot,
   ADR 0016's rule is about *rebuilding the post graph*). `cheap` = one
   ripple noise + the storage-texture tap, fresnel to the sky tint, shore
   foam, wakes; no `viewportTexture`, no caustics, no sparkle, no rain rings.
   **The viewport copy must not exist in the cheap graph** — a node that is
   built but unused still copies. `q.water` stays a float (0/0.5/1) so OFF
   keeps the flat sheet.
2. **Spray as one draw.** The 96 `THREE.Sprite`s (`water.view.ts:454-459`)
   become one instanced quad with per-instance opacity, the `emitters.ts`
   shape. Fixes the shared-`opacity` bug at `:614` by construction.
3. **Press/ripple ownership.** `press.enabled = grass > 0 || water > 0`;
   `ripple.enabled = water > 0 && (a body was near water this frame)` —
   sleep the wave sim when nothing has stamped it for ~3 s (it decays to
   flat). Step the ripple on a fixed 60 Hz accumulator (`ripple.view.ts:66`),
   max 2 steps per frame, so a 30 fps device gets the same wave speed.
4. **Grass rings declare `minGrass`** (`grass.view.ts:201-270` `RINGS`): a
   ring below the tier's `q.grass × row.density` is not built at all —
   no window, no record texture, no dispatch. At LOW that is the near sward
   + one flower ring (≈2 rings, ≈140 k threads). Also size `Ring.w` from
   `reach` at build so Sparse dispatches fewer threads rather than rejecting
   more (§1.2 (9)); this makes the row a rebuild — acceptable, it is a menu
   click, and `setTier` already rebuilds nothing today only because it could
   not. Hoist the six per-frame `rings.map` arrays (`grass.view.ts:888-890`,
   `bugs.view.ts:514-516`) and the `cull.drive` literals (`lattice.view.ts:126`)
   to construction.
5. **Insects get the same `minGrass` gate**, and the carrion flies' per-frame
   entity scan moves onto WP5's shared gather.
6. **Terrain at LOW:** `castShadow = false` on tiers with `shadowMap ≤ 1024`
   (a `terrain.setTier`); and the **baked ground**: render the static half of
   `groundAlbedo` (macro, fine, dry, crack, paved, land) once at boot into a
   2048² RGBA8 texture over the 512 m map (25 cm/texel) with one full-screen
   pass; the fragment graph samples it and keeps only `cloudShade` and the
   `waterLevel` loop live. Measure before/after at the meadow station on this
   GPU; ship it for every tier if it wins there (it should — five fractal
   noises per pixel is the most expensive thing the ground does, and a phone
   has more ground on screen than anything else).
7. **The LOW table** per §2.5, `quality.view.ts`; `grade`/`grain` on;
   `pixelRatio 2`; `maxPixels`. Update the tier's docblock — it is the tier's
   ADR — and `quality.test.ts` if any invariant moved.
8. **Compat-mode caps** (with WP2.6): MRT normals + GTAO off when
   `view.device.signals.compat`, because `maxColorAttachmentBytesPerSample`
   may be 32 there and an MSAA-4 HalfFloat MRT will not fit.

**Don't.** Don't add a `mobile` preset. Don't move a Quality field's meaning
without updating its docblock. Don't touch `post.view.ts`'s chain order.
Don't let the cheap water lose depth writes (the sheet must still occlude —
`water.view.ts` explains why it depth-writes).

**Verify.** Counts golden re-baselined on purpose with the diff in the
commit; in-place sweep at the pool station: HIGH's `gpuMs` must not move
(the full graph is unchanged), LOW's must drop; the water still occludes,
still shows wakes at HIGH with Grass=Off (the bug §1.2 (6) is fixed); the
ripple speed is the same at `?fps=30` and Display (film both). Three gates.
**On a phone** (human): LOW at the meadow station — does it read as the
game; does the water read as water; the panel's numbers.

**Deliver.** STATUS; `docs/water.md` and `docs/landscape.md` gain a "what a
tier buys" table each; ADR only for the baked ground if it changes the look
(it must not — compare stills at the same station before/after).

### WP4 — Dynamic resolution and device budgets for the governor

**Why.** §1.2 (12), §2.4.

**Do.**
1. `resolutionGovernorStep` in `render/governor.ts` per §2.4, with
   `governor.test.ts` cases: engages after sustained overload, not on a
   hitch; steps once per hold; releases after 4 s relaxed; disabled under a
   cap, unfocused, and during the boot/tier-switch hold; the null-`gpuMs`
   proxy engages only when CPU is under 70 % of budget; never exceeds 1.
2. Wire in `createApp.ts` beside the CPU governor (`:1028-1035`): feed
   `gpuMs` (already resolved at 4 Hz — resolve it every frame when the
   governor is armed, `resolveTimestampsAsync` is cheap), the frame interval,
   `simMs+rigMs+avatarMs`, `frameCap.cap`, `document.hasFocus()`. Set
   `view.dynamicScale`; content's `applyResolution` (WP1.4) multiplies it in
   and is called when it changes.
3. The CPU governor's thresholds become budget-relative (`GOV_HI_MS`/`LO_MS`
   as fractions of the frame budget) so a 30 fps cap has a 33 ms frame to
   fill; and `AVATAR_MAX` shedding uses the device budget from WP1.5 as its
   ceiling.
4. Dev panel: `dyn 0.8×` beside `gpuMs`; `shed 1` already shown.

**Don't.** Don't step more than one rung per hold. Don't touch the sim's
`MAX_CATCHUP_STEPS` (`net/authority.ts:54`). Don't drive `setPixelRatio`
from inside the render (it must happen between frames, before
`environment.update`).

**Verify.** Tests; on this machine force overload (`?mode=sandbox&horde=800`,
HIGH, `?fps=off`) and watch the panel step down and, on returning to the
platform, step back up after seconds not frames; `?device=phone&gpu=1` with
DevTools GPU throttling is not a thing, so the phone proof is a human's.

**Deliver.** ADR 0117 *"resolution is a governor, and it only ever
repairs"* (or fold into 0116 if WP1 and WP4 land together); STATUS.

### WP5 — The fixed-cost audit: what every frame pays that it need not

**Why.** §1.2 (5), (10). These are CPU and shadow-pass costs, and the CPU is
the wall on a phone (Rapier 64–70 % of a moving tick; `docs/horde.md`).

**Do.**
1. **One near-body gather.** `content/world/near.view.ts`: once per frame,
   one pass over `world.bodies` within `max(PRESS_RANGE, SPRAY_RANGE)` of the
   camera producing a reused array of `{ id, body, pos, halfExtents,
   waterLevel }`, with `geomHalfExtents` cached per geom key (it is a pure
   function of the geom — cache in a `WeakMap` on the geom object, or add a
   cached accessor beside it in `engine/src/entity/def.ts` if the geom is a
   plain object). Press, ripple, water and carrion read the gather. Prune
   `water.view.ts`'s `wet` map on the gather's misses.
2. **Scatter as instanced meshes.** `content/world/scatter.ts` +
   `scenery/*/view.ts`: one `InstancedMesh` per archetype per kind (≤48 tree
   + 12 rock + 12 mushroom draws instead of 496), with a per-instance
   `aFade` so the existing cel fade keeps working. Bounding sphere set from
   the placements so frustum culling still works per pool — **not**
   `frustumCulled = false`. Keep the grown geometry exactly as is (the look
   is ADR 0094/0098's; this changes draws, not triangles). Shadow pass falls
   with it.
3. **Shadow-caster policy.** Add a `?casters=` debug param that toggles
   `castShadow` per class (pools, terrain, scatter, avatars) for a sweep, and
   measure the depth pass on this GPU. Then decide, with numbers, whether
   pools past the shadow box (bodies are `frustumCulled = false` because
   instances have no bounds — `pools.ts:619`) can be split into a near and a
   far pool per geometry so the far one does not cast. Write the numbers
   into `docs/performance.md` whichever way it goes.
4. **Frame-path allocations** in `createApp.ts` (`:1179`, `:1183`,
   `:1454`, `:1515-1552`, `:1762-1782`, the `assistCandidates` generator
   `:497`) and `render/audio.ts:160,257`: hoist to module/instance scratch the
   way `rig/ctx.ts` does. Take a Chrome allocation profile at
   `?mode=sandbox&horde=300` before and after and put the per-frame
   allocation count in the commit — that is the only honest instrument for
   this (STATUS says so).
5. **Gate the O(entities) scans** the way the remote-shot scan is
   (`createApp.ts:1368-1437`, `ticks > 0`): `detectDriving`, `autoHitch`,
   models/audio membership can run when the sim actually ticked.
6. **Crowd palette upload** sized to `crowdCap` (WP1.5) — a phone uploads a
   quarter of 0.9 MB.

**Don't.** Don't change what a tree looks like; don't re-attempt ranged
instance uploads; don't touch the rig's hot path (it has its own rules and
its own goldens).

**Verify.** Counts golden: scenery draws 496 → ≤72, triangles unchanged;
`site/test/scatter*.test.ts` (placements unchanged — the sim's trunks and
crowns are untouched); allocation profile before/after; `simMs`/`rigMs`
unchanged (this WP is view-side only); three gates.

**Deliver.** STATUS; `docs/performance.md` "Allocation discipline" gains the
gather as the worked example.

### WP6 — The sim on a handheld

**Why.** A 200-body moving tick is ~6.4 ms on this desktop
(`quality.view.ts:22-24`); a phone's single core is roughly half as fast and
shares the thread with the render. The horde default (WP1.7) is the
mitigation; this WP measures the wall and points at the real fix.

**Do.**
1. Read `docs/horde.md` §"regimes" and run `HORDE_BENCH=1 HORDE_SCENE=arc
   HORDE_N=50` and `=100` headless; record ms/tick and the `hib` column.
   Node is ~1.6× the browser; a phone is ~2–3× slower again — say which
   population fits 5 ms.
2. `?probe=stations` already records `simMs`; the phone checklist (§5.2)
   collects it at horde 50 and 100 in the sandbox.
3. Hibernation reach on a handheld: if 50 does not fit, the next lever is
   the promotion line (ADR 0009's 20 m) as a **hub/bootstrap** parameter —
   it is sim state, so it is chosen pre-world like the horde, and it must be
   the same for every client of a match (in solo it is free). Design it,
   do not build it, unless step 2's numbers say 50 does not fit.
4. Point at, and do not start, the worker split: PLAN.md §4's
   "SharedArrayBuffer transform mirror — shape (a)" is the architectural
   answer (the sim off the render thread). Write one paragraph in
   `docs/performance.md` on what it would change for a phone and what it
   costs (input latency of one frame, the mirror's copy), so the decision
   has a place to be made.

**Verify.** Bench tables in the commit, read as ratios (`docs/performance.md`
says why).

**Deliver.** `docs/horde.md` gains a "handheld" row in its population table;
PLAN.md's worker item gains the phone argument.

### WP7 — The high end

**Why.** The ask includes making a strong PC look better. Most of HIGH's
levers already exist; the wins here are the ones the pixel budget and
`powerPreference` (WP1) do not already buy.

**Do.** Each candidate is measured at the plaza and meadow stations on this
GPU, in place, before it is kept:
1. **Cascaded shadows** at HIGH: three r185 ships `CSMShadowNode`
   (`three/addons/csm/CSMShadowNode.js`) for the WebGPU renderer; two or
   three cascades replace the ±45 m box the view already flags as the
   limit (`render/view.ts:182-183`). It is the only thing on this list that
   changes *what* a desktop sees rather than how sharply: shadows past 45 m.
   Gate on the depth-pass cost from WP5.3 — cascades multiply exactly that.
   The froxel's "outside the box is lit" rule (`froxel.view.ts:493-495`) has
   to learn about cascades or keep the first one.
2. Promote god rays and the froxel to MEDIUM once measured on a second
   machine (`quality.view.ts:484-512` names this bar exactly).
3. `AVATAR_MAX 64` / `CROWD_CAP 512` as the desktop-3 budget if the
   allocation profile (WP5.4) shows headroom.
4. GTAO `useTemporalFiltering` as a HIGH quality option (it was rejected as
   a *cost* lever; it is a quality one — `post.view.ts:445-448`), and
   `AO_RADIUS` up at `aoScale 1` (`:424-436` asks for eyes and a number).
5. **No `ultra` rung** unless HIGH at 1440p measures under 6 ms on this
   discrete GPU with cascades on; then ULTRA is HIGH + cascades 3 +
   `maxPixels 16` + `froxel 1.25` + Lush grass allowed, and the ladder test
   grows a rung deliberately.

**Don't.** Don't add MSAA 8 (WebGPU caps at 4). Don't spend on a 4K feature
before the 1440p number exists.

**Verify.** In-place sweep numbers in the commit; screenshots at the same
station before/after for the cascade seam.

**Deliver.** `docs/performance.md`'s tier table; STATUS.

### WP8 — The foundation: keeping it optimized

**Why.** The ask: *a solid foundation that our game uses to always stay
optimized.* A foundation is a budget, an instrument and a habit.

**Do.**
1. `docs/performance.md` is rewritten around §2.6: the device classes, the
   budgets, the stations, the counts golden, the pixel budgets per tier, the
   sweep table with its adapter, and the reading procedure — one document,
   the one a new render system's author reads first.
2. **The render-system checklist**, in `docs/RECIPES.md` "Add a render
   system": (a) it takes a `setTier(q)` and names which `Quality` field
   gates it, or it is a new field and the key-set test is updated with the
   reason; (b) it declares cast/receive/`frustumCulled` on purpose with a
   comment; (c) no per-frame allocation in its `update`; (d) any full-entity
   scan goes through the near gather; (e) `npm run probe` re-baselined with
   the delta in the commit; (f) a `gpuMs` before/after at a station in the
   PR. `packages/client/src/render/CLAUDE.md` and `content/CLAUDE.md` point
   at it.
3. `npm run green` stays the gate; `npm run probe` is documented as the
   fourth check for any change under `content/world/*.view.ts` or
   `packages/client/src/render/` — cultural until it rots once, then the
   golden test stops being opt-in.
4. The phone checklist (§5.2) lives in `docs/performance.md` so a human can
   run it in five minutes and paste one block back.
5. STATUS.md replaced: what the frame costs on the named machine at each
   tier, what was seen on a phone and what was not.

**Verify.** A new agent given only `docs/performance.md` and RECIPES can add
a tiered render system correctly — try it: hand the docs to a fresh agent
with a toy system (a camera-anchored particle field) and see whether it
lands with a tier, a probe delta and no scans. Fix the doc where it did not.

---

## 4. Sequencing and parallelism

```
WP0 ──► WP1 ──► WP3 ──► WP4
 │        │        └───► WP7
 │        └───► WP2 (parallel with WP3: disjoint files)
 └──────► WP5 (parallel with WP1/WP2; touches scatter, press/ripple/water CPU side,
                createApp allocations — coordinate with WP3 on water.view.ts)
WP6 after WP1.7 and WP0 (needs the probe)
WP8 last, and continuously
```

File-overlap matrix (who must not run at the same time):

| | quality.view.ts | environment.view.ts | water.view.ts | createApp.ts | view.ts |
|---|---|---|---|---|---|
| WP1 | table + budget | boot readers, rows, resolution | — | budgets to constructors | adapter + device |
| WP3 | LOW table | setTier wiring | two materials, spray | — | — |
| WP4 | — | applyResolution × dyn | — | governor wiring | — |
| WP5 | — | near gather wiring | reads the gather | allocations, scan gating | — |

WP1 and WP3 both edit the quality table — serialize them. WP3 and WP5 both
touch `water.view.ts` — WP3 owns the material, WP5 owns the CPU side; run in
sequence or agree on the split in the first commit.

---

## 5. Measurement protocol

### 5.1 On this machine (agents can do this)

1. `npm run dev`; open Chrome (the real GPU — never the headless SwiftShader
   path for a millisecond); `?mode=sandbox&horde=200&fps=off&probe=stations`
   plus the tier under test. Focus the window and leave it focused.
2. Press ` for the panel. Wait for `gpuMs` to settle (≥5 s; the first
   seconds are pipeline compiles). Read the median, not a glance.
3. Switch tiers **in the menu, in place**. Never compare across reloads —
   the pawn's fate between loads moves the number more than a tier does
   (`docs/performance.md`, "Method").
4. If `gpuMs` goes null mid-session the adapter degraded (`no
   timestamp-query`): every number after that is void. Reload and re-take.
   This has happened twice; the machine also drifts ~4 ms/hour with heat, so
   before/after pairs are taken in one sitting, alternating.
5. Counts come from `__schizo.probe()` and are exact; put them beside the
   milliseconds.
6. Record: adapter description (from the device line), tier, resolution row,
   grass row, horde, station, `gpuMs` median, draws, buffer size.

### 5.2 On a phone (a human does this; the agent prepares it)

Open `https://akuma.deadaxe.com/?probe=stations&fps=off` (or the LAN dev
URL) in Chrome/Safari on the phone; desktop `chrome://inspect` for Android
or Safari's Develop menu for iOS gives the console. Paste back:

1. The `[schizo] device:` boot line.
2. The panel's device line and `gpuMs`/`n/a`, draws, buffer size, `dyn`.
3. `__schizo.probe()` JSON (counts + `simMs`/`rigMs` at horde 50 and 100).
4. Three answers in words: does LOW look like the game; does it hold 60
   after five minutes; did anything fail to draw (compat mode).
5. Rotate the phone once: does the buffer size follow.

---

## 6. Definition of done for the whole plan

- A cleared profile boots the right tier on: this desktop (HIGH), a MacBook
  Air (MEDIUM 85 %), an iPhone and an Android flagship (LOW, ≈1.2 MP,
  grass Sparse/Full, water cheap), and a mid Android (LOW, Sparse, or OFF in
  compat mode) — with the console line saying why.
- A phone holds its frame rate for ten minutes with no menu touched (the
  governor steps resolution, the panel shows it), boots inside the memory
  budget with audio streamed, and shows a splash rather than black.
- The fixed costs are gone: no viewport copy at `water < 1`, no wave sim
  without water, no press field without grass or water, scatter in ≤72
  draws, one near-body gather.
- `npm run probe` exists, its baseline is committed, and the tier sweep in
  `docs/performance.md` names the adapter it came from and is under a month
  old.
- The desktop at HIGH is not slower than before WP0's sweep, and has
  cascaded shadows if they measured in.
- ADR 0116 (+0117) cited from the code; `docs/performance.md`, `docs/ui.md`,
  `docs/RECIPES.md`, STATUS.md, PLAN.md all describe the tree as it is.
- Every gate marked *on a real phone* was either done by a human or is
  listed in STATUS under "What is owed to a phone".

---

## Appendix A — Pitfalls, from the ADRs and from having been bitten

- **`Number('')` is 0**, and 0 is a valid index — every setting reader goes
  through `readSettingIndex` (`ui/hud.ts:36-48`); the auto fallback must too.
- **`setPixelRatio` is live, `pass({samples})` is not** — MSAA rebuilds the
  scene pass (`post.view.ts:784`); resolution and the governor must never
  route through `applyPost`.
- **A `viewportTexture` node copies whether or not it is read.** Build it
  only in the graph that uses it.
- **`castShadow` and light count changes recompile every pipeline** (ADR
  0011) — tier-time only, never per frame or per station.
- **`frustumCulled = false` on a pool means the shadow pass draws it from
  anywhere.** A pool with real bounds can be culled; a virtual-instance pool
  cannot — split, don't toggle.
- **`DataTexture` defaults to nearest filtering**, which is why the R32F
  height texture and the Float32 crowd palette survive on adapters without
  `float32-filterable`; keep it that way, and let three's binding utils pick
  the sampler (`WebGPUBindingUtils.js:541`).
- **Compat mode** (`!features.has('core-features-and-limits')`) is the path
  most Android phones will take first: fewer storage textures per stage,
  smaller color-attachment budgets, no `bgra8unorm` storage. Gate MRT/AO on
  it and test on one real device before trusting any of it.
- **`timestamp-query` is a desktop luxury.** Anything that needs `gpuMs`
  needs a null path.
- **The refocus glide walks every body twice** (`createApp.ts:1005-1058`)
  — a backgrounded phone comes back through it; do not add work there.
- **`THREE.Points` is 1 px on WebGPU.** Sprites or instanced quads.
- **The ripple's `DT` is per frame.** Fixed in WP3; do not copy the pattern.
- **Three r185's ranged instance uploads are 16–20× slower than whole-buffer**
  (`docs/horde-procgen.md` §5a). Whole-buffer, dirty-flagged, as `pools.ts`
  does.
- **The CONTENT stamp** (`site/config.ts`) moves only when sim code moves;
  nothing in this plan should move it except by accident — treat a stamp
  request as a leak to find, not a value to paste.

## Appendix B — Files this plan names

Framework: `packages/client/src/device.ts` (new), `render/view.ts`,
`render/governor.ts`, `createApp.ts`, `ui/hud.ts` (`clearSetting`),
`render/avatar.ts`, `render/avatar-crowd.ts`, `render/models.ts`,
`render/pools.ts` (WP5.3 only if the numbers say so), `net/authority.ts`
(untouched), `scripts/probe.mjs` (new), `site/index.html`, `site/main.ts`,
`site/vite.config.ts`, `site/public/_headers` (new).

Content: `content/world/quality.view.ts`, `environment.view.ts`,
`water.view.ts`, `ripple.view.ts`, `press.view.ts`, `grass.view.ts`,
`lattice.view.ts`, `bugs.view.ts`, `terrain.view.ts`, `scatter.ts`,
`soundscape.view.ts`, `probe.view.ts` (new), `near.view.ts` (new),
`content/scenery/tree/view.ts`, `rock/view.ts`, `mushroom/view.ts`,
`content/ui/hud/stats.view.ts`, `content/ui/settings/schema.view.ts`.

Docs: `docs/performance.md`, `docs/ui.md`, `docs/RECIPES.md`,
`docs/platform.md`, `docs/water.md`, `docs/landscape.md`, `docs/horde.md`,
`docs/decisions/0116-*.md` (+0117), `STATUS.md`, `PLAN.md`.
