# Froxel volumetric fog — one volume for the air

**Status: BUILT through phase 2, at HIGH — 2026-08-31; the curve, the
colour, the range and the first of phase 3 reworked 2026-09-08.** The
record is [ADR 0084](decisions/0084-the-air-is-one-volume.md), then
[ADR 0123](decisions/0123-the-fog-has-a-top-not-a-lid.md), and STATUS; this
doc remains the design rationale. Where the build departed from the text
below: the grid is 160×90×**80** over **160 m** (§3 says 64 over 64); the
mist is a scale-height layer integrated along the ray rather than the
height-clipped `MIST_*` curve §5 names, and the extinction is derived from
THAT (`mist.view.ts`, one definition for both readers); the ambient is
coloured per cell (ground mist shaded by the hollow, haze the horizon); the
key scatters under the ground's cloud shade; the pools' wisps inject their
own density (§8 phase 3's "local fog volumes", in the form the map already
had); erosion is built (§4). Still as first shipped: spot lights are
unshadowed in the volume (the headlight-shaft-cut is the named follow-up);
the phase-0 spike and phase 1 were built as one motion; the temporal A/B is
not started. The §6 jitter stance was refined by hardware: white-noise
jitter blotches — slice centres + a volume-space cross blur + an
IGN-dithered read is what shipped.

## 1. The thesis

The air is currently three systems that agree by convention:

| module | half | mechanism | honest limit (its own words) |
|---|---|---|---|
| `post.view.ts` mist | absorption | analytic height + aerial terms in `scene.fogNode` | banks "sampled at the FRAGMENT's world position, not along the view ray" — patchy surfaces, never sheets in the air |
| `volumetric.view.ts` | inscattering, local lights | 70 m camera box, 16 steps, quarter res + gaussian denoise | the moon "CANNOT scatter" (`VolumeNodeMaterial` skips directionals); box walls need `VOL_EDGE_FADE_M` to hide; cost scales with canvas |
| `godrays.view.ts` | inscattering, key light | `GodraysNode` marches the shadow map, half res | output is colourless accumulation; `GODRAY_SHAPE`'s power curve is a rescue, not a model |

Each limit is the seam between two of them. A froxel system is the three
becoming ONE participating-media volume where they agree **by construction**:
a camera-frustum-aligned 3D grid (froxel = frustum voxel), filled and lit by
compute, sampled by everything that needs to know what the air is doing.

What that buys, concretely, over what we have:

- **The moon finally scatters.** The key light samples its own shadow map per
  froxel — god-ray shafts fall out of the model with real occlusion, real
  colour and a real phase function, instead of a greyscale screen march
  shaped by an exponent.
- **Banks become weather.** 3D noise sampled per froxel means sheets of fog
  HANGING IN SPACE — the exact thing the mist's comment says it cannot do —
  and the air and the surfaces read the same banks, because they read the
  same volume.
- **No walls.** The volume is the view frustum; there are no box faces to
  print seams, so the `VOL_EDGE_FADE_M` class of bug ceases to exist
  structurally rather than being faded out.
- **No silhouette bleed.** Today the quarter-res scattering is gaussian-blurred
  with no depth awareness before being added — by construction a bright shaft
  behind a body halos onto the body. Froxels are applied per pixel at the
  fragment's own depth (a trilinear tap), so the edge is exact.
- **Canvas-independent cost.** The march cost today is (pixels × steps); a
  froxel grid is a fixed number of cells whatever the window. The apply pass
  is the only per-pixel part, and it is a texture tap.

## 2. Why it is now possible

Verified in the installed three (r185): `Storage3DTexture`,
`StorageTexture3DNode` (`textureStore` into a 3D target from compute),
`texture3D` sampling, and `compute(node, count, workgroupSize)` dispatch.
The renderer is WebGPU-only behind the `navigator.gpu` door (schizo ADR 0015),
so compute is ALWAYS available — no WebGL fallback burden exists.

The one caveat this repo has already paid for (C3, the chromatic-aberration
null-centre): TSL constructs headlessly and dies on hardware. Phase 0 exists
because of it.

## 3. The design

Grid: **160×90×64** at HIGH (X/Y match screen aspect), covering camera near →
**~64 m**. Short on purpose, and the fog pays for it exactly as it pays for
the 70 m box today: ground visibility is ~40 m and the horde ring (92 m) is
design-invisible, so every froxel is spent on air someone can actually see.
Slices are distributed exponentially (fine near the camera, coarse at the
far wall); the mapping is a pure function pinned by a test, the way
`mistFactor` is.

Three compute passes per frame, then two application points:

1. **Media** — density per froxel: the mood's height falloff × 3D fractal
   banks (slid on the accumulated `windPhase`, churned on time — the
   `time.mul(wind)` teleport bug is already solved once, reuse the answer)
   × the near clearance (`VOL_NEAR_CLEAR` survives: a beam must not veil the
   thing it lights).
2. **Injection** — in-scattered light per froxel: key light (sample the
   shadow map; Henyey-Greenstein phase, anisotropy ~0.5 so the glow tightens
   toward the luminary — this RETIRES the `MIST_SUN_POWER` dot-product
   approximation by implementing the thing it approximated) + a loop over a
   small uniform-array light registry for the spots (headlights, torches,
   lamps; cone/range test per froxel, shadow tap for the ones that have a
   map) + an ambient/hemisphere term so unlit fog is never black. ADR 0011
   holds: the registry is a fixed-capacity uniform array with a live count —
   light population changes never recompile anything.
3. **Integration** — front-to-back scan through slices accumulating
   scattering and transmittance, so texel (x, y, z) answers "what has the air
   done to a ray reaching depth z" in one tap. Both volumes RGBA16F
   (~7.5 MB each at HIGH).

Applied at two points that already exist:

- the post chain's inscattering slot (`color.add(...)` before bloom, where
  the volumetric add sits today): per pixel, trilinear tap at scene depth.
- `scene.fogNode` (phase 2 only — see §5): surfaces attenuate by the froxel
  transmittance in range, analytic beyond.

Jitter: a per-froxel blue-noise offset on the sample position, FIXED per
froxel (no time dimension), then a small spatial blur on the scattering
volume. Deliberately no temporal reprojection in phase 1 — see §6.

## 4. What makes it look GOOD, not just correct

The checklist to hold the build against, in rough order of visible payoff:

- **Phase function per light, mood-drivable.** Anisotropy is THE artistic
  dial of volumetric fog — g≈0.6 key at `goldenhour` is drama, g≈0.2 in
  `blackout` is dead air. One new `Look` field (`fogAnisotropy`), lerped like
  every other, pinned against `BASE` like every other.
- **Erosion, not just modulation.** Banks read as fog when noise EATS density
  at their edges (`max(base − erosion, floor)`) rather than scaling it —
  ragged sheets instead of brightness waves. Two octaves base + one finer
  erosion octave.
- **The energy ceiling stays.** `GODRAY_MAX` exists because a low sun through
  thick air washes the frame to white; the froxel key term keeps a per-mood
  ceiling for the same reason. Scattering lands in linear HDR before bloom,
  so a bright shaft blooms like every other bright thing (the seam already
  says so).
- **The near field is protected.** `VOL_NEAR_CLEAR`/`VOL_NEAR_FULL` carry
  over untouched — a readability rule, not a tuning preference.
- **The far edge is a blend, not a wall.** The last froxel slices fade toward
  the analytic aerial term so froxel-range air and beyond-range haze meet
  without a visible boundary at 64 m.
- **The mood owns everything a mood can see.** Density, height, banks,
  anisotropy, ambient scatter, key gain (`godRays` keeps its meaning as the
  key-scatter strength — through a mapping: the dial was authored against
  `GODRAY_SHAPE`'s peak-extraction, so the froxel compresses it above the
  shipped night's product before scattering it, `KEY_DIAL_ANCHOR` in
  `froxel.view.ts`; obeyed raw it painted every low sun into a capped sheet,
  judged live 2026-09-01). Nine stops must each land — `deadlight` proves fog,
  `goldenhour` proves shafts, `blackout` proves the floor, `neon` proves that
  local lights carry a whole look.

## 5. The gameplay guarantee (the one thing that must not move)

The mist curve is DESIGN TRUTH, not a look: feet gone by 40 m, the horde ring
at 92 m arriving out of nothing. `mistFactor`'s numbers are pinned by tests.

So the build splits absorption from scattering deliberately:

- **Phase 1: froxels are SCATTERING ONLY.** They replace `volumetric` +
  `godRays` in the post chain's add slot; the analytic mist keeps absorption
  and the fogNode. The guarantee cannot move because nothing touching it
  changed. (The banks disagree slightly between the two systems in this
  phase — same as today, one honest limit for one phase.)
- **Phase 2: one fog.** The froxel extinction is DERIVED from the same
  `MIST_*` constants, and a plain-JS reference integrator pins that the
  froxel transmittance matches `mistFactor` within tolerance through the
  range, before `fogNode` is allowed to sample the volume. Beyond range the
  analytic terms continue exactly as today. The pin is the licence to unify.

## 6. The temporal question, named honestly

Industry froxel fog leans on temporal reprojection inside the VOLUME. The
crowd-ghosting verdict ("shimmer, bought with nothing") was measured on
screen-space temporal filtering over walking bodies — a different failure
domain: volume reprojection lags FOG, not silhouettes, at 64-slice depth
resolution. It may well be fine here. It is still temporal accumulation, so
it enters the same door everything temporal now has to: measured on the
horde, judged by eye, phase 3, off by default until then. Phase 1 ships
spatial-only (fixed blue noise + volume-space blur), which is why the grid
starts at 160×90×64 rather than something a reprojector would let us shrink.

## 7. Cost model and tiers

Injection dominates: W×H×D froxels × (few lights + noise). 160×90×64 is
~920k cells — the arithmetic footprint of a ~960×960 image with cheap
per-texel work. Expected total: inside the ~1.2 ms the volumetric (0.9) +
god rays (0.3) currently spend, replacing both. Measured by the standing
protocol (focused window, OFF anchors, in-place tier switch, `gpuMs` only),
not asserted.

Tier shape: one new `Quality` field — `froxel: 0 | 0.5 | 1` (grid scale,
0 = the pass does not exist) — which trips the key-set test on purpose;
`volumetric`/`godRays` keep gating the OLD passes until retirement. HIGH
first. If the measurement lands where the arithmetic says, MEDIUM follows
(the volumetric's own argument: fog is the aesthetic; MEDIUM is where people
live) — that promotion is the measured decision, not the default.

## 8. Phases

- **Phase 0 — the spike (the C3 tax).** One compute pass writes a gradient
  into a `Storage3DTexture`; the post chain taps it; verified ON HARDWARE.
  Exit: pixels prove the storage-3D + compute + sample loop end to end.
  Riskiest single integration: sampling the key's shadow map from compute —
  prove it here too, or fall back to per-slice fragment injection (64
  instanced layer draws) and say so.
- **Phase 1 — scattering.** Media/injection/integration passes; key + spot
  registry; HG phase; blue-noise jitter + spatial blur; applied in the
  existing add slot at HIGH. The old volumetric + god rays retire AT HIGH
  once side-by-side eyes prefer the froxels (they stay for lower tiers).
  Exit: measured cost, nine moods eyeballed, headless graph tests per tier,
  slice-mapping pin.
- **Phase 2 — one fog.** Extinction derived from `MIST_*`; integrator-match
  pin; `fogNode` samples the volume in range. Exit: the pin, plus the horde
  ring still arrives out of nothing at 92 m by eye.
- **Phase 3 — the artistic ceiling.** Authored local fog volumes (a
  `layout.ts`-adjacent list: the doorway spill, the graveyard pool),
  per-mood anisotropy sweeps, emissive injection (muzzle light already IS a
  light — it scatters for free the moment it is in the registry), and the
  temporal A/B from §6.

## 9. What this touches

All content-altitude: `content/world/froxel.view.ts` (new),
`post.view.ts` (the add slot), `quality.view.ts` (+field),
`mood.view.ts` (+`fogAnisotropy`, lerp, BASE pin), `environment.view.ts`
(drive + light registry sweep), and the tests beside each. No `packages/`
edit is expected; if one becomes necessary the altitude rule applies as
written. Render-domain throughout — no CONTENT re-stamp, goldens cannot
move. An ADR when phase 1 lands: "the air is one volume".
