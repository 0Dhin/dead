import * as THREE from 'three'
import type { View } from '@schizo/client'
import type { Node, UniformNode } from 'three/webgpu'
import {
  cdl,
  exp,
  float,
  fog,
  cameraPosition,
  luminance,
  mix,
  mrt,
  normalView,
  output,
  pass,
  positionView,
  positionWorld,
  rand,
  renderOutput,
  screenSize,
  screenUV,
  select,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { fsr1 } from 'three/addons/tsl/display/FSR1Node.js'
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { surfaceIfBuilt } from '../ui/surface.view'
import { hasPostChain, type Quality } from './quality.view'
import { type Volumetrics } from './volumetric.view'
import { type GodRays } from './godrays.view'
import { FROXEL_GRID, type Froxels } from './froxel.view'
import { GatherDofNode, gatherDof } from './dof.view'
import {
  MIST_AERIAL,
  MIST_ANISOTROPY,
  MIST_BANKS,
  MIST_DENSITY,
  MIST_FLOOR,
  MIST_GLOW,
  MIST_HEIGHT,
  mistBankNode,
  mistColorNode,
  mistTauNode,
} from './mist.view'

/**
 * The post stack — the FRAME around the night, and the half of horror a
 * palette cannot express (ADR 0016).
 *
 * The stack is rebuilt exactly once per quality tier and never again. Every
 * effect that responds to play is already in the graph with a uniform driven
 * to its resting value, because adding a node on a gameplay event recompiles
 * the pipeline on the frame it fires — ADR 0011's headlight stall, moved from
 * materials to the pipeline. `post.view.ts` therefore owns two things and
 * keeps them apart: `makePostUniforms()` (the live handles, built ONCE and
 * outliving every tier switch) and `applyPost()` (the graph, thrown away and
 * rebuilt).
 *
 * ORDER IS LOAD-BEARING, and getting it wrong looks like a washed-out picture
 * rather than an error:
 *
 *   scene ─▸ CA ─▸ ×AO ─▸ +volumetric ─▸ +godrays (or +froxel, superseding both) ─▸ DoF ─▸ +bloom │ renderOutput │ ─▸ FSR1 ─▸ grade ─▸ selective sat ─▸ local contrast (CoC-gated) ─▸ vignette ─▸ grain
 *   ───────────────── linear HDR ─────────────────┤ tone + sRGB  ├─────────────────────── display space ───────────────────────
 *
 * AO multiplies light, so it belongs in linear. Bloom's threshold (1.15) was
 * dialled against the LINEAR pass and would move under a grade. FSR1 and the
 * grain want display space, and a crush applied to linear HDR is not the
 * crush anyone means. So the world takes the output transform off the
 * pipeline (`outputColorTransform = false`) and calls `renderOutput()` itself,
 * mid-chain.
 */

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

// --- Bloom (unchanged from the framework's stock values, restated here
//     because this stack now owns them). Mist-glow on HDR emitters ONLY:
//     lit albedo tops out ~1.1 in the linear pass, so 1.15 keeps every wall
//     crisp and only the muzzle flash, the tracers and the moon disc bloom.
const BLOOM_STRENGTH = 0.35
const BLOOM_RADIUS = 0.3
const BLOOM_THRESHOLD = 1.15
/** `finiteOnly`'s tripwire — a test for `Inf`/`NaN`, not a clamp on the look.
 *  Lit surfaces top out ~1.1 in the linear pass and the HDR pushes above are
 *  small multiples of that (`render/fx.ts`: tracers ×2.2, a metal spark
 *  ×2.6), so a real pixel is thirty orders of magnitude short of this and
 *  passes through untouched. */
const FINITE_LIMIT = 1e30

// --- Mist. The curve, its constants and its colour model live in
//     `mist.view.ts` (ADR 0123), shared with the froxel volume so the two
//     readers of the air cannot disagree; `mistNode` below is the post
//     chain's use of them. The guarantee they carry — feet gone by 40 m, the
//     horde ring at 92 m arriving out of nothing — is pinned by
//     `post.test.ts` against the plain-JS twin, not asserted here.

// --- Grade (ASC CDL, applied AFTER the tone map, in display space), and it
//     is a SPLIT TONE. Offset (the shadows) pulls red and
//     green down hard and blue barely at all, so the darks fall toward
//     blue-black rather than toward grey — grey darks are what make a night
//     scene read as "underexposed daylight". Slope (the highlights) leaves
//     red alone and trims blue, so anything genuinely LIT comes back warm.
//     Cold world, warm light: the two ends of the picture disagree, which is
//     what stops a dark frame reading as a flat one.
//     The SPLIT is free; the CRUSH is not. An earlier pass pushed offset and
//     power harder as well, and the result was simply a darker picture at a
//     moment when readability was already the complaint. The split costs no
//     brightness — it moves colour, not level — so the direction is pushed
//     and the overall crush is left where it was.
// These are now the value the uniforms BOOT at rather than the value the graph
// compiles in — the mood writes them every frame (`mood.view.ts`'s `BASE`
// carries the same triple). Kept here as the shipped night's grade, and pinned
// against `BASE` by `site/test/mood.test.ts` so the two cannot drift.
const GRADE_SLOPE: [number, number, number] = [1.08, 1.0, 0.94]
const GRADE_OFFSET: [number, number, number] = [-0.048, -0.036, -0.012]
const GRADE_POWER: [number, number, number] = [1.1, 1.08, 1.02]

// --- Saturation, and it is SELECTIVE — the one deliberately artistic move in
//     the grade.
//
//     A flat desaturation drains everything equally, including the three
//     things in this world that are supposed to hurt: blood, the zombies'
//     eyes, and brake lights. So the world drains and RED DOES NOT. Anything
//     where red genuinely dominates the other channels keeps its colour (and
//     a little more); everything else falls toward cold grey.
//
//     The result is a night that stays BLUE (the Breath of the Wild half —
//     colour survives the dark) while the hottest colour on screen is still
//     always the thing that wants to kill you (the Left 4 Dead half). Costs
//     a dot product and a mix.
/** Base saturation for the world. This went 0.65 → 0.5 → 0.7, and the walk
 *  back is the Breath of the Wild half of the look asserting itself: at 0.5
 *  the night read as underexposed grey, which is generic horror, not either
 *  reference. BotW's night is a LUMINOUS blue — the colour survives the
 *  dark — and the cel ramp under all of this was built on exactly that rule
 *  ("shadows read as color, not darkness"). 0.7 keeps the L4D drain
 *  legible while letting the blues stay blues. Red rides its own protected
 *  channel below either way. */
const GRADE_SATURATION = 0.7
/** …and what red is allowed to keep. Above 1 on purpose: an ember eye should
 *  read hotter than the scene it sits in. */
const GRADE_SATURATION_RED = 1.25
/** How sharply "red" is decided. The measure is red's dominance over the
 *  brighter of the other two channels, so a warm grey wall stays grey and
 *  only genuine reds qualify. */
const GRADE_RED_GAIN = 6

// --- Vignette. `INNER`/`OUTER` are the radius (in half-heights from centre,
//     aspect-corrected) where the darkening starts and finishes, so the
//     falloff is a circle on any window shape rather than an ellipse on a
//     wide one.
const VIG_INNER = 0.7
const VIG_OUTER = 1.45
/**
 * Resting strength: `1 − VIG_REST` is what the corners keep, so 0.34 leaves
 * them at 66 % brightness.
 *
 * **Halved from 0.65 after playing it.** The intent was "darkness as a
 * mechanic" — the horde arrives in your periphery and the periphery is where
 * the frame is dimmest — and at 0.65 that stopped being a mood and became a
 * tunnel: the corners sat at 35 % before anything had happened, so the effect
 * had nowhere left to GO when something did. A vignette that is already near
 * its floor cannot close in.
 *
 * The falloff moved with it. Starting at 0.55 half-heights put the darkening
 * well inside the readable frame; 0.7 keeps the centre clean and 1.45 makes
 * the ramp longer, so what is left reads as a soft edge rather than a ring.
 * The reactive terms below are unchanged and now have room to be felt.
 */
const VIG_REST = 0.34
/**
 * …and the periphery DESATURATES as well as darkening. Straight out of
 * Source's `postprocess_controller`, whose vignette knob is
 * `SetVignetteBlurStrength` — "the strength of the desaturated blur on the
 * vignette". We take the desaturated half and skip the blur: blurring the
 * ring properly needs the FINAL image in a texture, which is a render-target
 * round trip for an effect nobody consciously notices, while the
 * desaturation is a luminance mix we are already one dot product away from.
 * The read is the same either way — the edges of your vision stop carrying
 * information before they stop carrying light.
 */
const VIG_DESAT = 0.32

// This vignette is BLACK, and deliberately carries no red. `DomHud` already
// draws a red edge wash keyed to health and a directional tick keyed to the
// hit octant — information a full-screen post effect cannot express, since
// it does not know which way the bite came from. So the two split cleanly:
//
//   the HUD says WHAT happened (red, and from where)
//   the frame says what it FEELS like (the walls closing, the colour going)
//
// Layering a second red wash under the first was the first version and it
// read as a screen-wide error state rather than as damage.

// --- Chromatic aberration. The node scales each channel's UV from the
//     centre, so this is 0 in the middle and maximal at the corners. 0.06
//     resting is ~2 px of fringe at 1080p — felt, not seen.
const CA_REST = 0.06

// --- Grain. Deliberately NOT `three`'s FilmNode: that one is MULTIPLICATIVE
//     (`base + base*noise`), so it scales with luminance and does nothing in
//     the blacks — which is exactly where a near-black gradient bands into
//     stripes, and exactly where this world spends most of its pixels. Ours
//     is additive and signed, so it works hardest where there is nothing.
const GRAIN_REST = 0.035
/**
 * …and it FADES OUT of bright areas, which is Valve's rule and their stated
 * reason: applying film grain uniformly "causes players to tire of it fast",
 * so in Left 4 Dead it is "prevalent in very dark areas with lots of
 * shadows, and as an area gets brighter the grain fades into the background,
 * disappearing entirely in very bright areas". The point of it is to imply
 * more detail in the darkness than is actually there — over a lit surface
 * that already has detail, it is just noise on top of the picture.
 *
 * Full grain below `FULL` luminance, none above `NONE`. The plaza at night
 * sits mostly under 0.15, so this keeps the effect where it earns its place
 * and takes it off the headlights, the muzzle flash and the moon.
 */
const GRAIN_DARK_FULL = 0.1
const GRAIN_DARK_NONE = 0.55

// --- Local contrast — the FOURTH of Left 4 Dead's filmic effects, and the
//     one we were missing. Valve's art direction names exactly four: colour
//     correction, film grain, vignette, and local contrast. The first three
//     set the mood; this one is what makes the picture read as *gritty*
//     rather than merely dark, because it puts edge definition back into
//     material that a crushed grade has flattened.
//
//     Implemented as an unsharp mask on LUMINANCE, expressed as a RATIO
//     (centre / neighbourhood) rather than a difference. That is what makes
//     it free to apply in the wrong colour space: a ratio is
//     exposure-invariant, so a detail signal measured on the linear scene
//     texture can be applied to the tone-mapped image without knowing the
//     transfer curve between them. A difference could not — it would be
//     swamped in the shadows, which is where this world lives.
//
//     Four diagonal taps, and they are FREE of a render target: they sample
//     the scene pass's own texture, and `convertToTexture` returns a texture
//     node unchanged. That is also why the chain samples the scene texture
//     for everything lens-like before anything computes on it.
const LC_RADIUS_PX = 2.5 // the neighbourhood, in pixels — small = detail, large = haloing
const LC_STRENGTH = 0.35
/**
 * Clamp on the ratio — and the clamp IS the difference between grit and an
 * outline. At 0.5…2 a silhouette against bright fog swung a full stop each
 * way, which printed a dark/bright doubled line along every building edge
 * and every body — read live as "everything has a black outline", worst on
 * the bright looks. ±~25% keeps the unsharp working INSIDE surfaces (film
 * grit is a texture claim) while an object boundary — the one place centre
 * and neighbourhood genuinely disagree — saturates before it becomes a
 * drawn line.
 */
const LC_RATIO_MIN = 0.78
const LC_RATIO_MAX = 1.28
/** Guard for the divide where both terms are ~0 (most of this frame). */
const LC_EPS = 0.004

// --- Aiming does three things, and together they read as CONCENTRATION:
//     the vignette eases back, the grain thins, and the world outside the
//     focal plane goes soft. The first two open your view; the third is the
//     depth of field below.
const AIM_VIGNETTE_RELIEF = 0.35 // fraction of the vignette lifted at full aim
const AIM_GRAIN_RELIEF = 0.5
const AIM_RAMP = 0.15 // s — part of the raise, not a snap

// --- Depth of field, AUTOFOCUSED.
//
//     The first version fixed the focus at a guessed distance and blurred
//     everything outside it, which meant pressing aim softened the enemy you
//     were aiming at whenever they stood further away than the guess. That is
//     the whole reason a fixed focal plane cannot work in a game: the subject
//     moves, so the focus has to follow it.
//
//     It now follows. `environment.view.ts` casts one ray per frame down the
//     camera's own look direction and reports what it hits; `reactTo` eases
//     the focus toward that distance the way a lens racks rather than
//     snapping, and this drives `focusDistance`. Because the plane tracks the
//     target, the sharp window can be TIGHT — which is what makes the effect
//     read at all. The old one had to be wide enough to cover everything it
//     might be wrong about, and a depth of field that is never wrong about
//     anything is also never visible.
const DOF_FOCUS_MIN = 2 // m — closer than this is your own hands
const DOF_FOCUS_MAX = 55 // …and past this the fog owns the picture anyway
/** Seconds for the focus to rack. Long enough to read as a lens hunting,
 *  short enough that a snap-aim onto a close target is sharp by the time the
 *  gun is up (AIM_RAMP is 0.15). */
const DOF_FOCUS_EASE = 0.18
/** Metres either side of the focal plane before something is fully soft.
 *  Tight, because autofocus earns the right to be. */
const DOF_FOCAL_LENGTH = 9
/**
 * Where local contrast lets go of a defocused pixel, in the DoF's own CoC
 * units (half-res px). An unsharp mask over bokeh re-sharpens the blur into
 * halos — the classic interaction the linear-HDR DoF move exposes
 * (docs/gather-dof.md §2) — so the detail term fades in exactly the window
 * where focus does.
 */
const LC_COC_LO = 1
const LC_COC_HI = 4

/**
 * The probe's range, exported because the two halves of the autofocus live in
 * two files: the CURVE is here (`reactTo` racks toward whatever it is handed)
 * and the PROBE is in `environment.view.ts`, which needs the same clamp to
 * decide how far to cast and what a miss reports. One definition for a number
 * two files share (docs/conventions.md) — the alternative is a second copy of
 * 2 and 55 that drifts the first time either is retuned.
 */
export const FOCUS_RANGE = { min: DOF_FOCUS_MIN, max: DOF_FOCUS_MAX } as const

// --- FSR1 sharpening: 0 = maximum, 2 = none. 0.35 puts back the edges a
//     0.85 render scale ate without haloing the cel bands, which is what a
//     harder setting does to flat-shaded geometry.
const FSR_SHARPNESS = 0.35

// --- GTAO. Half resolution: the effect is low-frequency by nature and the
//     full-res version is not visibly better on flat cel shading, while the
//     scene pass here is already carrying an extra MRT attachment. It is also
//     not an option: measured, full res drops the frame to 71-240 ms (ADR 0044),
//     so this is the setting, not a compromise to revisit.
const AO_RESOLUTION_SCALE = 0.5
/**
 * Occlusion through a sub-1 power before it multiplies the frame. This pass
 * lands on the LIT colour, not the ambient term (the MRT note below), so
 * GTAO's estimate on thin boxy limbs — which reads whole bodies as half
 * enclosed — was coating every character in a grey film with a dark fringe
 * at the silhouette (seen live at noon, 2026-09-01). A gamma keeps the deep
 * creases — the grit AO is here for — while the broad shallow estimate that
 * makes the coat fades toward clean: 0.9 → 0.95, 0.5 → 0.71. BotW-side of
 * the trade, deliberately.
 */
const AO_LIFT = 0.5
/**
 * …and AO IS RETIRED WHERE ITS OWN ESTIMATE STOPS BEING VALID.
 *
 * Found as "the fog has hard wave noise along the top of it": the horizon band
 * — which should be one flat sheet of `fogColor` — carried rows of dark
 * horizontal dashes that drifted as you turned. Bisected by preset, then by
 * feature: `ao: false` alone removes it, and nothing else does.
 *
 * ── WHY GTAO GOES WRONG OUT THERE ─────────────────────────────────────────
 *
 * The search radius is `AO_RADIUS` metres in VIEW space. GTAO offsets by it,
 * projects the offset to the screen, and reads the DEPTH there — so what the
 * estimate is worth depends on how many texels that radius spans:
 *
 *     texels(d) = AO_RADIUS · (H_ao / 2) · P₁₁ / d
 *
 * where `H_ao` is the AO buffer's height and `P₁₁` = 1/tan(fovY/2). That buffer
 * is the CANVAS × `AO_RESOLUTION_SCALE` and not the scene pass's — `GTAONode`
 * sizes off `renderer.getDrawingBufferSize`, so `renderScale` does not enter
 * into it, which is the opposite of the obvious guess. Once that falls to a few
 * texels, every one of the 16 samples snaps to the same handful of texel
 * centres, and the horizon it estimates becomes a function of the SUB-TEXEL
 * PHASE rather than of the scene. On a ground plane at a grazing angle that
 * phase advances smoothly with screen row — so the error is not noise, it is a
 * ramp, and it prints as horizontal bands at the texel grid's own frequency.
 * Measured on the shipped build: exactly 6 screen pixels, which is 3 half-res
 * texels, standing still relative to the world and identical over geometry at
 * 60 m and fog at 300.
 *
 * ── THE NUMBER, AND WHERE IT COMES FROM ───────────────────────────────────
 *
 * Measured: with `AO_RADIUS` 0.25 the banding sets in between 20 and 25 m,
 * which is where the radius spans **≈5 texels**. So five is the floor, and it
 * is a measurement rather than a preference.
 *
 * ── WHY THIS IS COMPUTED AND NOT TWO METRES CONSTANTS ─────────────────────
 *
 * It WAS two metres constants — `AO_FADE_NEAR = 30`, `AO_FADE_FAR = 60` — and
 * they were chosen against the wrong quantity. They were read off the mist's
 * curve ("30 m is already 75 % fog, so nothing is being taken away that anyone
 * could still see"), which answers *where can we afford to lose AO* and not
 * *where does AO stop being true*. Those two windows did not overlap: the
 * estimate degenerates at ~22 m and the fade did not start until 30, so the
 * fade lived entirely inside the broken region and could not reach it. The
 * test pinned the mist coupling, so tightening the numbers failed CI — the
 * mitigation was locked to the criterion that made it useless.
 *
 * Stated in TEXELS it is also the only version that survives contact with a
 * different machine. The threshold moves with the canvas, with the device pixel
 * ratio a preset caps, with the AO scale and with the field of view, and every
 * one of those is a thing a player or a preset changes. A metres constant is
 * right for one window size — which is the shape of bug this codebase has
 * already met once, as the volumetric seam that "only shows fullscreen"
 * (`volumetric.view.ts`).
 */
const AO_TEXELS_MIN = 3.5 // …below this the estimate is phase, not occlusion
const AO_TEXELS_OK = 5.5 // full AO while the radius spans at least this many
/**
 * GTAO's search radius, in metres of view space. Three's default, made
 * explicit because it is now load-bearing: it sets how far AO reaches through
 * the world AND — through `texels(d)` above — how far out the estimate stays
 * honest. At 0.25 m and this buffer the answer is ~20 m; the relationship is
 * linear, so 0.50 buys ~41 m and 0.75 buys ~61 m.
 *
 * Raising it is the lever that buys back distance, and it is NOT free: a wider
 * radius is a broader, softer occlusion footprint (a ground shadow rather than
 * a contact shadow) and it spreads the depth taps over more texels. Both want
 * eyes and a `gpuMs` reading before anyone moves it.
 */
const AO_RADIUS = 0.25
//     Two knobs on this node were tried and rejected, both MEASURED rather
//     than reasoned about, so nobody has to try them again:
//
//     · `samples` (default 16) → 8. Four runs at 8 read 3.15/3.34/3.47/3.67
//       gpu ms against 16's 3.60/3.21 — no difference at all next to a
//       run-to-run spread of half a millisecond. Halving the sample count is
//       a quality cut in exchange for nothing, so the default stands.
//     · `useTemporalFiltering` reads like a performance option and is not:
//       it rotates the sample direction per frame to improve QUALITY, and
//       its own docs warn it "introduces typical TAA artifacts like ghosting
//       and temporal instabilities". On two hundred walking bodies that is
//       shimmer, bought with nothing.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** `@types/three` models 'color' uniforms as float-only in arithmetic; at
 *  runtime a color IS a vec3 — the same typings gap `sky.ts` and `cel.ts`
 *  document, papered over at exactly one seam per file. */
type FloatTsl = ReturnType<typeof float>
type Vec4Tsl = Node<'vec4'>
/** The scene pass's own texture node — kept as its real type, not flattened
 *  to `Vec4Tsl`, because the lens effects need `.sample()` on it. */
type SceneTex = ReturnType<ReturnType<typeof pass>['getTextureNode']>
type Vec3Tsl = Node<'vec3'>
const asFloat = (n: unknown): FloatTsl => n as FloatTsl
const asVec3 = (n: unknown): Vec3Tsl => n as Vec3Tsl
const asVec4 = (n: unknown): Vec4Tsl => n as Vec4Tsl

/**
 * ONE BAD FRAGMENT MUST NOT COST THE FRAME (ADR 0125).
 *
 * A `NaN` in a single pixel does not stay one pixel. The bloom downsamples
 * the picture through five mip levels, so by the third the poison covers a
 * region and by the fifth the whole frame; the composite then adds it back
 * at full resolution and the presented frame is BLACK. Measured exactly that
 * way: one NaN pixel in a 906×893 scene pass, and 48 of 50 frames black.
 *
 * So the colour is tested for finiteness once, here, immediately before the
 * two nodes that SPREAD (the DoF gather and the bloom) and after everything
 * that composes into it. `abs(r+g+b) < LIMIT` is false for `NaN` (every
 * comparison with NaN is) and for `±Inf`, and true for every real picture,
 * so the branch costs an add, an abs, a compare and a select.
 *
 * NOT a licence to leave NaNs in the graph: {@link mistTauNode} is where the
 * one this was written for is prevented, and this catches the next one —
 * which will read as a black speck rather than a black screen, and be
 * findable by looking instead of by bisecting a frame.
 */
const finiteOnly = (c: Vec4Tsl): Vec4Tsl => {
  const rgb = asVec3(c.rgb)
  const sum = asFloat(asFloat(rgb.r).add(rgb.g).add(rgb.b))
  return asVec4(vec4(select(sum.abs().lessThan(FINITE_LIMIT), rgb, vec3(0)), c.a))
}

/**
 * What the mist needs to know about the light in the sky. All three are the
 * sky's OWN LIVE UNIFORMS, so a world driving time-of-day gets the fog
 * following it with nothing wired up.
 *
 * `fogColor` used to be a plain `THREE.Color`, baked into the graph at build
 * time — which was correct while there was one night and quietly fatal the
 * moment there were nine: a dawn whose sky went orange over fog that stayed
 * navy is not a sunrise, it is a bug you can see. It is now expected to BE
 * `sky.uniforms.horizon` rather than a copy of it, which makes `resolveSky`'s
 * fog-colour-equals-horizon coupling structural instead of a value someone
 * has to remember to re-copy.
 */
export interface MistEnv {
  /** The air's colour — the horizon leaned toward the look's `fogTint`.
   *  Unit-typed as `unknown` for the same `@types/three` colour-node gap the
   *  file's other colours carry. */
  fogColor: unknown
  /** …the same in a hollow (`MIST_DEEP`), derived by the environment. */
  deepColor: unknown
  /** The sky's horizon band itself, untinted — what the distance haze fades
   *  to, so the far rim meets the dome without a seam. */
  horizon: unknown
  /** Unit, pointing TOWARD the light. */
  sunDir: unknown
  sunColor: unknown
}

type FloatU = UniformNode<'float', number>

/**
 * The live handles — built ONCE, and deliberately outliving every graph the
 * tiers build over them. That is what lets a player change quality mid-fight
 * without the vignette forgetting it was halfway through a damage spike.
 */
export interface PostUniforms {
  /** Edge darkening, 0…1. Rests at `VIG_REST`; climbs as health drains, as
   *  the ground thickens, and in a spike on every hit. */
  vignette: FloatU
  /** Chromatic fringe strength. */
  aberration: FloatU
  /** Local-contrast strength — climbs with the Director's intensity, so the
   *  picture hardens as the fight does. */
  localContrast: FloatU
  /** Additive grain amplitude, before the darkness gate. */
  grain: FloatU
  /** Metres to the focal plane — driven by the autofocus probe, or by a
   *  shot that wants the lens on its subject (content/world/camera.view.ts). */
  dofFocus: FloatU
  /** Cinema bars: the fraction of the height blacked out top AND bottom.
   *  0 at rest; a camera-owned shot slides them in (ADR 0114). */
  letterbox: FloatU
  /** 0 = pinned sharp, 1 = full bokeh. The aim ramp lives here. */
  dofBokeh: FloatU
  /** Post-grade saturation — drops as you are hurt, so the world literally
   *  loses its colour. */
  saturation: FloatU
  /** Ground-mist density, and the scale height it thins over (`mist.view.ts`). */
  mistDensity: FloatU
  mistHeight: FloatU
  /** The distance haze that survives above the layer. */
  mistAerial: FloatU
  /** The height the layer is measured from — `MIST_FLOOR`, the plaza; the
   *  drown override lifts it. */
  mistFloor: FloatU
  /** Bank-noise amplitude on the ground mist: 0 = an even wall of it,
   *  high = weather. */
  mistBanks: FloatU
  /** How hard the mist lights up looking toward the luminary… */
  mistGlow: FloatU
  /** …and how tightly that glow hugs it — the look's `fogAnisotropy`, the
   *  same dial the froxel volume's phase function reads. */
  mistAniso: FloatU
  /**
   * HOW FAR THE WIND HAS BLOWN, in metres — an integral of `windSpeed`, not a
   * multiple of it.
   *
   * The obvious spelling is `time.mul(wind)`, and it has a bug in it that only
   * shows up once wind can change: the pattern's POSITION is then a function of
   * the current speed, so a mood that doubles the wind at t = 600 s does not
   * speed the fog up, it teleports it half an hour downwind over the length of
   * the fade. Accumulating on the CPU (`environment.view.ts`) and passing the
   * total makes a wind change alter the speed and only the speed.
   */
  windPhase: FloatU
  /** ASC-CDL, per channel — the split tone, a mood's largest colour lever. */
  gradeSlope: UniformNode<'vec3', THREE.Vector3>
  gradeOffset: UniformNode<'vec3', THREE.Vector3>
  gradePower: UniformNode<'vec3', THREE.Vector3>
  /**
   * How many AO texels the search radius spans AT ONE METRE — so the span at
   * any distance is `aoResolve / d`, one divide in the shader.
   *
   * A uniform rather than a constant because every term in it is a thing that
   * changes without the graph being rebuilt: the canvas size, the device pixel
   * ratio, and the camera's own projection. Driven per frame by
   * `environment.view.ts`, which is the only place that can see all three.
   */
  aoResolve: FloatU
}

export function makePostUniforms(): PostUniforms {
  return {
    vignette: uniform(VIG_REST),
    aberration: uniform(0),
    localContrast: uniform(LC_STRENGTH),
    grain: uniform(GRAIN_REST),
    dofFocus: uniform(DOF_FOCUS_MAX),
    dofBokeh: uniform(0),
    letterbox: uniform(0),
    saturation: uniform(GRADE_SATURATION),
    mistDensity: uniform(MIST_DENSITY),
    mistHeight: uniform(MIST_HEIGHT),
    mistAerial: uniform(MIST_AERIAL),
    mistFloor: uniform(MIST_FLOOR),
    mistBanks: uniform(MIST_BANKS),
    mistGlow: uniform(MIST_GLOW),
    mistAniso: uniform(MIST_ANISOTROPY),
    windPhase: uniform(0),
    gradeSlope: uniform(new THREE.Vector3(...GRADE_SLOPE)),
    gradeOffset: uniform(new THREE.Vector3(...GRADE_OFFSET)),
    gradePower: uniform(new THREE.Vector3(...GRADE_POWER)),
    // Overwritten on the first frame; this is only what the graph compiles
    // against. 1e4 reads as "resolves everywhere", so a world that somehow
    // never drives it gets today's behaviour rather than no AO at all.
    aoResolve: uniform(1e4),
  }
}

// ---------------------------------------------------------------------------
// The pieces
// ---------------------------------------------------------------------------

/**
 * Edge falloff, and the periphery losing its colour with it (see VIG_DESAT).
 * Written here rather than imported because three has no vignette node.
 */
/**
 * THE BARS. Hard-edged (a soft letterbox reads as a vignette that forgot its
 * shape), in screen space so they survive FSR1 and the resolution ladder
 * exactly as the vignette does. `a.step(b)` is 1 where a ≥ b — three's
 * receiver-first chaining, the reverse of GLSL, checked against
 * MathNode.js rather than assumed.
 */
function letterboxNode(color: Vec4Tsl, u: PostUniforms): Vec4Tsl {
  const y = screenUV.y
  const inside = y.step(u.letterbox).mul(u.letterbox.oneMinus().step(y))
  return vec4(color.rgb.mul(inside), color.a)
}

function vignetteNode(color: Vec4Tsl, u: PostUniforms): Vec4Tsl {
  const d = screenUV.sub(0.5)
  // ×2 puts 1.0 at the short edge; aspect-correcting x keeps the ring round
  // on a wide monitor. `screenSize` is fed by the renderer, so this needs no
  // uniform and no resize listener — which also keeps this whole module
  // constructible without a window, and therefore testable in node.
  const aspect = screenSize.x.div(screenSize.y)
  const r = vec3(d.x.mul(aspect), d.y, 0).length().mul(2)
  const falloff = r.smoothstep(VIG_INNER, VIG_OUTER)
  const dark = color.rgb.mul(falloff.mul(u.vignette).oneMinus())
  const grey = asFloat(luminance(dark))
  // The desaturation rides the SAME falloff as the darkening, so the two
  // arrive together instead of describing two different rings.
  return vec4(mix(dark, vec3(grey, grey, grey), falloff.mul(VIG_DESAT)), color.a)
}

/**
 * Signed additive grain, gated to the DARK (see GRAIN_DARK_FULL). `time`
 * moves the hash every frame so it reads as film rather than as dirt on the
 * lens. Additive rather than multiplicative — the amplitude must not fall
 * away in the blacks, because implying detail in the blacks is the whole job;
 * the gate takes it off the highlights instead, which is the opposite end and
 * the one Valve found players tire of.
 */
function grainNode(color: Vec4Tsl, u: PostUniforms): Vec4Tsl {
  const n = rand(screenUV.add(time).fract()).sub(0.5)
  const lum = asFloat(luminance(color.rgb))
  const gate = lum.smoothstep(GRAIN_DARK_FULL, GRAIN_DARK_NONE).oneMinus()
  return vec4(color.rgb.add(n.mul(u.grain).mul(gate)), color.a)
}

/**
 * Selective saturation: the world drains, red survives. See
 * GRADE_SATURATION_RED. `sat` is the live (health-driven) global amount, so
 * bleeding out still greys the picture — it just cannot grey the blood.
 */
function selectiveSaturation(color: Vec4Tsl, sat: FloatU): Vec4Tsl {
  const grey = asFloat(luminance(color.rgb))
  // Red's dominance over the BRIGHTER of the other two channels: a warm grey
  // has red ≈ green, so it scores ~0 and stays grey. Only genuine reds pass.
  const redness = asFloat(color.r.sub(color.g.max(color.b)).max(0).mul(GRADE_RED_GAIN).clamp(0, 1))
  const amount = mix(sat, float(GRADE_SATURATION_RED), redness)
  return vec4(mix(vec3(grey, grey, grey), color.rgb, amount), color.a)
}

/**
 * The local-contrast detail signal: centre luminance over its neighbourhood,
 * as a ratio (see LC_RADIUS_PX for why a ratio and not a difference).
 * Sampled off the SCENE texture, which costs no render target, and returned
 * separately so the caller can apply it after the tone map where it belongs.
 */
function localContrastRatio(tex: SceneTex): FloatTsl {
  const step = vec2(1, 1).div(screenSize).mul(LC_RADIUS_PX)
  const at = (dx: number, dy: number): FloatTsl =>
    asFloat(luminance(tex.sample(screenUV.add(vec2(step.x.mul(dx), step.y.mul(dy)))).rgb))
  const neighbourhood = at(-1, -1).add(at(1, -1)).add(at(-1, 1)).add(at(1, 1)).mul(0.25)
  const centre = at(0, 0)
  const ratio = asFloat(centre.add(LC_EPS).div(neighbourhood.add(LC_EPS)))
  // This reads the SCENE texture, five taps of it, and its result is applied
  // after the bloom — so it is the one path a bad fragment takes around
  // `finiteOnly`, spreading over the tap radius instead of the whole frame
  // (ADR 0125). `clamp` is not a scrub: WGSL does not say what `min`/`max` do
  // with a NaN. The select does.
  const finite = ratio.abs().lessThan(FINITE_LIMIT)
  return asFloat(select(finite, ratio, float(1)).clamp(LC_RATIO_MIN, LC_RATIO_MAX))
}

/**
 * The mist. The curve from `mist.view.ts` — the ray-integrated ground layer
 * and the distance haze, each squared, combined as transmittances — and its
 * two-colour mix. Assigned to `scene.fogNode`, which r185's
 * `NodeManager.getFogNode` prefers over the `THREE.Fog` object; setting it
 * back to `null` restores the stock linear band, which is what the OFF tier
 * wants.
 *
 * Distances are AXIAL (`positionView.z`), as they always were and as the
 * froxel slices are: the ray integral is parameterised by the fraction
 * along the ray, so an axial length scales τ by the same cosine the old
 * curve carried, and the two readers land on the same texel.
 */
function mistNode(u: PostUniforms, env: MistEnv, froxTap: ((uv: Node<'vec2'>, dist: Node<'float'>) => Vec4Tsl | null) | null = null): Vec4Tsl {
  const yCam = asFloat(cameraPosition.y)
  const yFrag = asFloat(positionWorld.y)
  const distAx = asFloat(positionView.z.negate())
  // Banks at the fragment — the same 3D field the volume samples per cell,
  // so the air beyond the volume's range is the same weather as inside it.
  const bank = mistBankNode(positionWorld, u.windPhase, asFloat(time), u.mistBanks)
  const tau = asFloat(mistTauNode(distAx, yCam, yFrag, u.mistDensity, u.mistHeight, u.mistFloor).mul(bank))
  const aerial = asFloat(u.mistAerial.mul(distAx))
  const viewDir = asVec3(positionWorld.sub(cameraPosition).normalize())
  const colour = mistColorNode(
    {
      fogColor: asVec3(env.fogColor),
      deepColor: asVec3(env.deepColor),
      aerialColor: asVec3(env.horizon),
      sunColor: asVec3(env.sunColor),
      sunDir: asVec3(env.sunDir),
      glow: u.mistGlow,
      anisotropy: u.mistAniso,
    },
    yFrag,
    u.mistHeight,
    u.mistFloor,
    viewDir,
    tau,
    aerial,
  )

  // ── PHASE 2, on froxel tiers (docs/froxel-fog.md §5): in range the froxel
  //    volume owns the air. The fragment attenuates by the froxel's OWN
  //    transmittance — per-froxel banks, pools and height — and the in-range
  //    in-scatter arrives through the post chain's add slot, so this mix
  //    carries only the BEYOND-range segment of the analytic curve. The
  //    algebra: out = mat·T_f·T_b + C·(1−T_b)·T_f + S_in, expressed through
  //    fog()'s mix(mat, C, F) as F = 1 − T_f·T_b and C' = C·(1−T_b)·T_f/F.
  //    The beyond-range depth is the SAME RAY's integral past the far wall:
  //    τ(d)² − τ(far)², with τ(far) taken to the point where the ray leaves
  //    the volume. At d ≤ far that point is the fragment, T_b = 1 and C' = 0
  //    — pure attenuation, the add slot supplying the light.
  if (froxTap !== null) {
    const tap = froxTap(screenUV, distAx)
    if (tap !== null) {
      const Tf = asFloat(tap.a)
      const far = FROXEL_GRID.far
      const inside = asFloat(float(far).div(distAx.max(far)))
      const dFar = asFloat(distAx.mul(inside))
      const yFar = asFloat(mix(yCam, yFrag, inside))
      const tauFar = asFloat(mistTauNode(dFar, yCam, yFar, u.mistDensity, u.mistHeight, u.mistFloor).mul(bank))
      const groundBeyond = asFloat(tau.mul(tau).sub(tauFar.mul(tauFar)).max(0))
      const hazeBeyond = asFloat(aerial.mul(aerial).sub(u.mistAerial.mul(u.mistAerial).mul(far * far)).max(0))
      const Tb = asFloat(exp(groundBeyond.add(hazeBeyond).negate()))
      const F = asFloat(float(1).sub(Tf.mul(Tb)))
      const C = asVec3(colour.mul(Tb.oneMinus().mul(Tf)).div(F.max(1e-4)))
      return asVec4(fog(C, F))
    }
  }

  const Tg = asFloat(exp(tau.mul(tau).negate()))
  const Ta = asFloat(exp(aerial.mul(aerial).negate()))
  return asVec4(fog(colour, float(1).sub(Tg.mul(Ta))))
}

// ---------------------------------------------------------------------------
// The stack
// ---------------------------------------------------------------------------

/**
 * Build the post graph for a tier, against uniforms that already exist.
 *
 * Replaces `view.scenePass` and disposes the previous one — MSAA is a
 * render-target property rather than a live uniform, so a tier that changes
 * it has no option but a fresh `pass()`, and the old one's render target
 * leaks if nobody frees it. Rare by construction: this runs at boot and on a
 * menu click, never on a gameplay path (ADR 0016).
 *
 * Touches the GRAPH and the scene's fog, and nothing else — `pixelRatio` is
 * the caller's to apply. That is not fastidiousness: it is what keeps this
 * module free of `window`, and therefore buildable in a headless test for
 * every tier.
 */
/** The last graph's DoF node, held so its six render targets are freed on a
 *  tier rebuild — a TempNode inside a discarded graph is garbage-collected,
 *  its GPU targets are not. */
const lastDof = new WeakMap<View, GatherDofNode>()

export function applyPost(
  view: View,
  q: Quality,
  u: PostUniforms,
  env: MistEnv,
  vol: Volumetrics | null = null,
  rays: GodRays | null = null,
  frox: Froxels | null = null,
  retainedResources?: { dispose(): void }[],
): void {
  const previous = view.scenePass
  const previousDof = lastDof.get(view)

  const scenePass = pass(view.scene, view.camera, { samples: q.msaa })
  scenePass.setResolutionScale(q.renderScale)
  view.scenePass = scenePass
  retainedResources?.push(scenePass)

  if (!hasPostChain(q)) {
    // The stock linear band territory — no froxels below this line either.
    view.scene.fogNode = q.mist ? mistNode(u, env) : null
    // THE ESCAPE HATCH MUST ALSO LET GO. This early return used to strand
    // everything the full chain owns: the froxel volumes kept their compute
    // passes DISPATCHING every frame (the update's only guard is "was I
    // built"), the DoF held ~tens of MB of targets, and the volumetric/god-
    // ray passes kept their render targets — all on the one tier that exists
    // for machines that can least afford any of it.
    frox?.buildNode(view, asFloat(scenePass.getViewZNode()), 0, false)
    vol?.release()
    rays?.release()
    if (!retainedResources) previousDof?.dispose()
    lastDof.delete(view)
    // The OFF escape hatch: the scene pass composited straight out, with the
    // pipeline's own tone map and colour transform. Nothing to get wrong.
    //
    // The UI still lands, and it has to: OFF is a real preset a player can
    // pick, and it is the one where the HUD disappearing would look most like
    // the game being broken. `outputColorTransform` stays TRUE here, so unlike
    // the full chain the UI's display-referred canvas gets a transform applied
    // over it — the panels read slightly lifted at OFF, which is a cost worth
    // naming and far better than no interface at all.
    const uiOff = surfaceIfBuilt()
    view.post.outputColorTransform = true
    view.post.outputNode = uiOff ? asVec4(uiOff.composite(scenePass)) : scenePass
    view.post.needsUpdate = true
    if (!retainedResources) previous.dispose()
    return
  }

  // AO reads normals, so the scene pass has to hand them over. One geometry
  // pass, not two: the r185 example runs a dedicated depth+normal PRE-pass so
  // AO can land on the ambient term only, and that costs a second full
  // submission — which this world cannot spend, because every instanced pool
  // sets `frustumCulled = false` and re-submits every zombie alive. Multiplying
  // AO over the lit colour instead is what GTAONode's own docblock shows, and
  // it dirties direct light a little. Watch the flat cel bands for it.
  if (q.ao) scenePass.setMRT(mrt({ output, normal: normalView }))
  else scenePass.setMRT(null)

  // EVERYTHING LENS-LIKE RIDES THE SCENE TEXTURE, and that ordering is a
  // performance decision, not a stylistic one. `convertToTexture` returns a
  // texture node UNCHANGED but materialises anything computed into a fresh
  // render target — so `chromaticAberration` late in the chain silently cost
  // a full-screen write-and-read every frame, to fringe an image that at
  // MEDIUM is not being fringed at all most of the time. Sampling the scene
  // texture instead costs three extra taps and no target. Bloom is happy
  // either side: it evaluates its input inline rather than converting it.
  //
  // It is also the physically honest order. Aberration is a LENS effect: it
  // happens on the way in, before the sensor blooms and long before anyone
  // grades the result.
  const sceneTex = scenePass.getTextureNode()
  let color =
    q.aberration !== 'off'
      ? // Centre passed EXPLICITLY. r185 documents `center = null` as "uses
        // screen center (0.5, 0.5)" and then never implements the fallback —
        // the null reaches a `setLayout` shader input and the whole graph
        // dies at BUILD time with "Cannot read properties of null (reading
        // 'build')", which is a black screen and a console trace, not an
        // exception you can catch. Constructing the node headlessly
        // succeeds, so only real hardware finds this (C3, the hard way).
        asVec4(chromaticAberration(sceneTex, u.aberration, vec2(0.5, 0.5)))
      : asVec4(sceneTex)
  // Measured off the scene texture for free, applied after the tone map.
  const detail = q.localContrast ? localContrastRatio(sceneTex) : null

  if (q.ao) {
    const aoPass = ao(scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), view.camera)
    retainedResources?.push(aoPass)
    // THE TIER'S, not the module's — the top tier runs this at 1 and doubles
    // the distance AO survives to (see `Quality.aoScale`). The constant below
    // is still the shipped default and still what the fade's numbers were
    // measured at; it is just no longer the only value.
    aoPass.resolutionScale = q.aoScale
    // Set explicitly rather than left at three's default: the fade below is
    // derived FROM it, so the two must not be able to drift apart.
    aoPass.radius.value = AO_RADIUS
    // …and it lets go of the picture where its own radius stops resolving
    // (AO_TEXELS_MIN). `getViewZNode` is negative down the view axis and is
    // cached on the pass, so this shares the node the depth of field already
    // asks for.
    const distance = asFloat(scenePass.getViewZNode()).negate()
    const texels = asFloat(u.aoResolve.div(distance.max(0.01)))
    const occlusion = asFloat(
      mix(
        float(1),
        asFloat(aoPass.getTextureNode().r).pow(AO_LIFT),
        texels.smoothstep(AO_TEXELS_MIN, AO_TEXELS_OK),
      ),
    )
    color = asVec4(color.mul(vec4(vec3(occlusion), 1)))
  }

  // Inscattering, ADDED — light the air is sending you, on top of the light
  // the surfaces are. It goes in after AO (fog hanging in the air is not
  // occluded by a screen-space term measured on surfaces) and before bloom,
  // so a bright shaft blooms like any other bright thing.
  //
  // NO SKY MASK HERE, deliberately — an earlier version gated the add on
  // "depth ≈ far plane = sky" and that was doubly wrong. The raw depth buffer
  // is hyperbolic (near 0.05 / far 2000), so depth > 0.99 is everything closer
  // than ~5 m: the mask killed most of the beam AND printed a hard mask edge
  // the denoise blur smeared into another line. The real fix for scattering
  // reaching the sky lives at the SOURCE — the volume's edge fade
  // (VOL_EDGE_FADE_M in volumetric.view.ts), which empties the air before any
  // box face can truncate it. The march stops at scene depth anyway
  // (`depthNode`), so a sky pixel marches through air the edge fade has
  // already emptied and adds zero on its own.
  // THE FROXEL VOLUME SUPERSEDES THE NEXT TWO PASSES where the tier carries
  // it (`Quality.froxel` — docs/froxel-fog.md): one frustum-aligned grid does
  // the local lights AND the key, applied per pixel at the fragment's own
  // depth, so there is no denoise blur left to bleed a shaft across a
  // silhouette. Always CALLED (scale 0 tears the volumes down), so stepping
  // down a tier frees the 3D textures rather than stranding them.
  const froxNode = frox !== null ? frox.buildNode(view, asFloat(scenePass.getViewZNode()), q.froxel, q.shadowMap > 0) : null
  if (froxNode !== null) color = asVec4(color.add(froxNode))

  // Ground mist, or back to the stock linear band — assigned HERE, after the
  // froxel build, because on froxel tiers the mist attenuates by the volume's
  // own transmittance (phase 2, the note inside `mistNode`). Changing this
  // invalidates the scene's material cache key — another reason it belongs to
  // a tier switch and not to a frame.
  view.scene.fogNode = q.mist
    ? mistNode(u, env, froxNode !== null && frox !== null ? (uv, dist) => frox.tap(uv, dist) : null)
    : null

  if (froxNode === null && q.volumetric && vol !== null) {
    color = asVec4(color.add(vol.buildNode(view, asFloat(scenePass.getTextureNode('depth')))))
  } else {
    // Not building the pass this graph must still free the LAST graph's pass,
    // or every trip down the preset ladder strands a quarter-res target.
    vol?.release()
  }

  // …and the KEY light's own shafts, which the raymarch above structurally
  // cannot do (`godrays.view.ts`). Added in the same place and for the same
  // reason: both are INSCATTERING — light arriving at the eye from the air
  // rather than off a surface — so both belong in the linear scene colour
  // before the tone map, and both want to be there before bloom so a bright
  // shaft blooms like every other bright thing.
  //
  // The pass takes the depth texture in its own type rather than flattened to
  // a float: it samples the texture itself, where the volumetric only needs a
  // value.
  if (froxNode === null && q.godRays && rays !== null) {
    const built = rays.buildNode(view, scenePass.getTextureNode('depth'), q.shadowMap > 0)
    if (built !== null) color = asVec4(color.add(built))
  } else {
    rays?.release()
  }

  // Everything that composes into the picture has now done so, and the next
  // two nodes are the ones that SPREAD a bad pixel across it (ADR 0125).
  color = finiteOnly(color)

  // DEPTH OF FIELD, in LINEAR and before bloom — the gather rebuild
  // (docs/gather-dof.md, `dof.view.ts`). Here rather than in display space
  // because bokeh is a lens phenomenon: fed HDR, a defocused muzzle flash
  // makes a bright DISC, and the disc then blooms like any bright thing.
  // At rest the composite hands the source through exactly — the tile
  // classification is the resting-sharpness invariant the old aim-ramp mix
  // only approximated, and the resting cost collapses with it.
  if (!retainedResources) previousDof?.dispose()
  lastDof.delete(view)
  let dofNode: GatherDofNode | null = null
  if (q.dof) {
    dofNode = gatherDof(color, scenePass.getViewZNode(), u.dofFocus, DOF_FOCAL_LENGTH, u.dofBokeh)
    color = asVec4(dofNode)
    lastDof.set(view, dofNode)
    retainedResources?.push(dofNode)
  }

  // Linear HDR, and the last thing that may be: the bloom threshold was
  // dialled here and a grade upstream of it would move what blooms.
  if (q.bloom) {
    const glow = bloom(color, BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD)
    retainedResources?.push(glow)
    color = asVec4(color.add(glow))
  }

  // ── tone map + sRGB. Everything below is display space. ──
  view.post.outputColorTransform = false
  let node = asVec4(renderOutput(color))

  if (q.upscale) {
    const upscale = fsr1(node, FSR_SHARPNESS)
    retainedResources?.push(upscale, { dispose(): void {
      const input = upscale.textureNode as unknown as { isRTTNode?: boolean; renderTarget?: { dispose(): void } }
      if (input.isRTTNode) input.renderTarget?.dispose()
    } })
    node = asVec4(upscale)
  }

  if (q.grade) {
    // LIVE, not baked. These were three `vec3` constants, which made the split
    // tone the one part of the look no mood could reach: every palette came out
    // through the night's cold-shadow grade, including the two that most need
    // their own (`neon`'s violet darks, `bloodmoon`'s red ones).
    const slope = u.gradeSlope
    const offset = u.gradeOffset
    const power = u.gradePower
    // Saturation is NOT cdl's job any more — `selectiveSaturation` below
    // needs to see the graded colour to decide what counts as red, so cdl
    // runs neutral (1) and the drain happens after.
    node = asVec4(cdl(node, slope, offset, power, float(1)))
    node = selectiveSaturation(node, u.saturation)
  }

  // Local contrast lands AFTER the grade, because the grade is what flattens
  // the material this is putting back. `pow` of a ratio is the whole effect:
  // >1 where the pixel is brighter than its neighbourhood, <1 where darker.
  // Gated by the DoF's CoC where one exists (LC_COC_LO/HI): grit belongs to
  // what is in focus, and an unsharp mask over bokeh is halos.
  if (detail !== null) {
    const strength =
      dofNode !== null
        ? asFloat(
            u.localContrast.mul(
              asFloat(dofNode.getCocTextureNode().sample(screenUV).r).abs().smoothstep(LC_COC_LO, LC_COC_HI).oneMinus(),
            ),
          )
        : (u.localContrast as unknown as FloatTsl)
    node = vec4(node.rgb.mul(detail.pow(strength)), node.a)
  }

  if (q.vignette) node = vignetteNode(node, u)
  // Every tier: a uniform at 0 is two multiplies by one, and the death shot
  // wants its bars on a phone's LOW as much as on a desk's ULTRA.
  node = letterboxNode(node, u)

  // Grain last, so nothing downstream smooths it back out.
  if (q.grain) node = grainNode(node, u)

  // ── the UI, and it is genuinely LAST (ADR 0017) ──
  //
  // Everything above is the world's look and none of it may reach the
  // interface: a magazine readout that gets bluer in mist, or whose corners
  // darken with the damage vignette, is describing the wrong thing. Because it
  // lands after `renderOutput` and after FSR1, the UI also runs at full buffer
  // resolution at every preset — `renderScale` only ever scaled the SCENE pass.
  //
  // `surfaceIfBuilt` never CREATES one: this module is imported by the node
  // test suite, where there is no HUD and no document, so headless the chain
  // simply ends at the grain.
  const ui = surfaceIfBuilt()
  if (ui) node = asVec4(ui.composite(node))

  view.post.outputNode = node
  view.post.needsUpdate = true
  if (!retainedResources) previous.dispose()
}

/**
 * WHERE THE PICTURE SITS WHEN NOTHING IS HAPPENING TO YOU.
 *
 * Two of these are the TIER's to say and two are the MOOD's, and the split is
 * the reason they share one struct. A tier answers "what can this machine
 * afford" — a preset without always-on aberration must actually stop fringing,
 * a preset without grain must stay clean however hard you aim. A mood answers
 * "what does the world feel like right now" — `bloodmoon` rests more saturated
 * and more closed-in than `noon` does, before the Director or a wound has
 * added a thing.
 *
 * `reactTo` takes the whole struct and never asks which half a number came
 * from, which is what keeps the reaction one set of curves rather than one per
 * mood. A mood moves the FLOOR; the response on top of it is the same
 * response.
 */
export interface PostRest {
  aberration: number
  grain: number
  vignette: number
  saturation: number
  localContrast: number
}

/** The tier's half, plus the shipped defaults for the mood's three — so a
 *  caller that never drives a mood gets exactly today's frame. Called on every
 *  tier switch. */
export function restFor(q: Quality): PostRest {
  return {
    aberration: q.aberration === 'always' ? CA_REST : 0,
    grain: q.grain ? GRAIN_REST : 0,
    vignette: VIG_REST,
    saturation: GRADE_SATURATION,
    localContrast: LC_STRENGTH,
  }
}

/**
 * Exported for the tests — the window over which ambient occlusion lets go of
 * the picture, and the two facts it is derived from.
 *
 * What is pinned is not the numbers but their RELATION TO THE ESTIMATE: AO may
 * only be shown while its own search radius still spans enough texels to be
 * measuring the scene rather than the texel grid. The previous version pinned
 * the relation to the MIST instead — "only let AO go where the fog has already
 * taken the picture" — which sounds like the same kind of statement and is the
 * opposite one. It asks whether the LOSS would be noticed, not whether the
 * VALUE is true, and it locked the fade into the region it was supposed to fix.
 */
export const AO_VALID = {
  texelsMin: AO_TEXELS_MIN,
  texelsOk: AO_TEXELS_OK,
  radius: AO_RADIUS,
  /** The scale the fade's numbers were measured at, and every tier's default.
   *  The TOP tier overrides it (`Quality.aoScale`); `quality.test.ts` pins that
   *  this and MEDIUM's value stay the same number. */
  resolutionScale: AO_RESOLUTION_SCALE,
} as const

/** The span, in AO texels, of the search radius at `dist` — the same
 *  arithmetic the shader does, in plain JS so the numbers in `AO_TEXELS_MIN`'s
 *  comment are pinned by a test instead of asserted by a comment.
 *  `p11` is the camera's projection [1][1] = 1/tan(fovY/2). */
export function aoTexelsAt(dist: number, aoBufferHeight: number, p11: number, radius = AO_RADIUS): number {
  return (radius * (aoBufferHeight / 2) * p11) / dist
}

/** Exported for the tests — the resting look, so a retune shows up as a diff
 *  in a pinned number rather than as a shrug. */
export const POST_REST = {
  vignette: VIG_REST,
  saturation: GRADE_SATURATION,
  aberration: CA_REST,
  localContrast: LC_STRENGTH,
  grain: GRAIN_REST,
  mistDensity: MIST_DENSITY,
  mistHeight: MIST_HEIGHT,
  mistAerial: MIST_AERIAL,
  mistFloor: MIST_FLOOR,
  mistBanks: MIST_BANKS,
  mistGlow: MIST_GLOW,
  mistAniso: MIST_ANISOTROPY,
  focus: DOF_FOCUS_MAX,
  gradeSlope: GRADE_SLOPE,
  gradeOffset: GRADE_OFFSET,
  gradePower: GRADE_POWER,
} as const

// ---------------------------------------------------------------------------
// The reaction
// ---------------------------------------------------------------------------

// --- How the frame answers what is happening to you. All of this drives
//     UNIFORMS and nothing else — the graph does not change shape when you
//     get bitten (ADR 0016).

/** Matches the curve `DomHud.setHealth` has always used for its red wash, so
 *  the two damage responses ramp together instead of arriving separately. */
const WOUND_CURVE = 1.6
/** Added to the vignette at zero health. Modest on purpose: the walls closing
 *  in should be felt before it is noticed, and the HUD's red is the part that
 *  shouts. */
const VIG_WOUND = 0.22
/**
 * Added at the Director's full intensity — the frame closing in as the fight
 * builds, and opening again in the relax valley.
 *
 * This is the Left 4 Dead lesson, and the signal was already here: the
 * Director keeps a 0…1 `intensity` that rises with how many bodies are
 * pressing and decays through quiet, which is Booth's emotional-intensity
 * estimator with pressure substituted for damage. It already shapes the
 * spawn rate. Having the PICTURE agree with it costs one uniform, and it is
 * what Valve means by the Director creating mood through "emotional cues"
 * rather than only through population.
 *
 * Modest, deliberately: the vignette must not announce the wave before the
 * wave arrives, or the Director's surprise is spent on a filter.
 */
const VIG_TENSION = 0.14
/** The spike on a hit, on top of everything else. */
const VIG_HIT = 0.18
/**
 * Hard ceiling. The periphery going entirely means you cannot see the thing
 * that is eating you, which stops being tension and becomes a blindfold.
 *
 * Lowered with the rest: 0.92 was set against a resting 0.65, where it was
 * only a few tenths of headroom. Against 0.34 it would let the worst case run
 * nearly three times the resting darkness, which is the tunnel this change
 * exists to remove.
 *
 * POSTSCRIPT, once moods could move the rest: this stopped being a number with
 * comfortable headroom and became a real CEILING. `blackout` rests at 0.52, so
 * a bad wound in a pressing wave clamps there rather than summing to 1.06 — and
 * that is the behaviour wanted, not a tuning accident. It is also why
 * `site/test/mood.test.ts` asserts no mood rests above it: a mood that did
 * would have its own resting frame quietly darkened by the clamp, which is a
 * palette bug wearing a physics hat.
 */
const VIG_MAX = 0.72

/** Seconds for a hit spike to fall back to nothing. Linear rather than
 *  exponential: a hit should land and clear, not smear. */
const HIT_DECAY = 0.45
/** Fringe added by a fresh hit and by being badly hurt. */
const CA_HIT = 0.3
const CA_WOUND = 0.1
/** How much colour a dying player loses, as a fraction of the resting grade.
 *  0.45 takes saturation from GRADE_SATURATION (0.7) to ~0.385 at zero health
 *  — grey, not monochrome, and `selectiveSaturation` holds red at its own
 *  level regardless, so blood still reads however far this falls. */
const DESAT_WOUND = 0.45
/** …and the same intensity hardens the picture. Local contrast is the
 *  "gritty" dial, so tying it to the fight makes the world get harsher as it
 *  gets worse, rather than being uniformly harsh. */
const LC_TENSION = 0.25
/** Seconds the tension term takes to follow the Director. The Director's own
 *  intensity already moves slowly (a peak is ~30 s of pressure), so this is
 *  only smoothing the STATE transitions — without it, PEAK_FADE → RELAX
 *  would step the vignette. */
const TENSION_EASE = 1.2

/** The driven half of the look — outputs plus the two values that have to
 *  survive between frames. */
export interface PostDrive {
  vignette: number
  aberration: number
  localContrast: number
  saturation: number
  grain: number
  /** Metres to the focal plane, eased toward what the probe sees. */
  focus: number
  /** Carried: the eased aim ramp, 0 = hip … 1 = fully aimed. */
  aim: number
  /** Carried: the decaying hit envelope, 1 on impact → 0 after HIT_DECAY. */
  hit: number
  /** Carried: the eased tension term, chasing the Director's intensity. */
  tension: number
}

export function initialDrive(): PostDrive {
  return {
    vignette: VIG_REST,
    aberration: 0,
    localContrast: LC_STRENGTH,
    saturation: GRADE_SATURATION,
    grain: GRAIN_REST,
    focus: DOF_FOCUS_MAX,
    aim: 0,
    hit: 0,
    tension: 0,
  }
}

/** What the frame is reacting TO, already reduced to plain numbers — no
 *  engine types, so this stays a pure function of five floats and is
 *  testable without a world. */
export interface ReactInput {
  dt: number
  /** 0 = untouched, 1 = dead. */
  wound: number
  /** True only on the frame a hit lands. */
  hit: boolean
  /** The Director's intensity, 0 = quiet … 1 = peak. */
  tension: number
  aiming: boolean
  /** Metres to whatever the camera is looking at — the autofocus probe's
   *  answer, already clamped by the caller. */
  focusTarget: number
}

/** Exponential approach — frame-rate independent, unlike `a += (b-a)*k`. */
function ease(current: number, target: number, dt: number, tau: number): number {
  return current + (target - current) * (1 - Math.exp(-dt / tau))
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * One frame of reaction: previous state plus what is happening, in; the
 * uniform values, out. Pure, so the curves are pinned by a test rather than
 * by squinting at the screen — which matters because most of these only
 * happen when you are too busy to evaluate them.
 *
 * `rest` is the tier's resting values (`restFor`), because a tier without
 * always-on aberration must still fringe on a hit and must return to zero
 * rather than to `CA_REST` — and a tier without grain must stay at zero
 * however hard you aim.
 */
export function reactTo(inp: ReactInput, prev: PostDrive, rest: PostRest): PostDrive {
  const wound = Math.pow(clamp01(inp.wound), WOUND_CURVE)
  const hit = inp.hit ? 1 : Math.max(0, prev.hit - inp.dt / HIT_DECAY)
  const tension = ease(prev.tension, clamp01(inp.tension), inp.dt, TENSION_EASE)
  const aim = ease(prev.aim, inp.aiming ? 1 : 0, inp.dt, AIM_RAMP)
  // Rack the focus rather than cutting to it — see DOF_FOCUS_EASE.
  const focus = ease(prev.focus, inp.focusTarget, inp.dt, DOF_FOCUS_EASE)
  // Aiming RELIEVES the frame — see AIM_VIGNETTE_RELIEF. Applied last, as a
  // multiplier, so it lifts whatever the damage and the Director have piled
  // on rather than fighting them for the same number.
  const vignette = Math.min(VIG_MAX, rest.vignette + wound * VIG_WOUND + tension * VIG_TENSION + hit * VIG_HIT)
  return {
    vignette: vignette * (1 - aim * AIM_VIGNETTE_RELIEF),
    aberration: rest.aberration + hit * CA_HIT + wound * CA_WOUND,
    localContrast: rest.localContrast + tension * LC_TENSION,
    saturation: rest.saturation * (1 - wound * DESAT_WOUND),
    grain: rest.grain * (1 - aim * AIM_GRAIN_RELIEF),
    focus,
    aim,
    hit,
    tension,
  }
}

/** Copy a drive onto the live uniforms. Separate from `reactTo` so the maths
 *  stays testable without a GPU and the writing stays trivial. */
export function driveUniforms(u: PostUniforms, d: PostDrive): void {
  u.vignette.value = d.vignette
  u.aberration.value = d.aberration
  u.localContrast.value = d.localContrast
  u.saturation.value = d.saturation
  u.grain.value = d.grain
  u.dofFocus.value = d.focus
  u.dofBokeh.value = d.aim
}

/** Exported for the tests — the reaction's shape, so a retune is a visible
 *  diff. */
export const REACT_TUNING = {
  woundCurve: WOUND_CURVE,
  vigWound: VIG_WOUND,
  vigTension: VIG_TENSION,
  vigHit: VIG_HIT,
  vigMax: VIG_MAX,
  hitDecay: HIT_DECAY,
  caHit: CA_HIT,
  desatWound: DESAT_WOUND,
  lcTension: LC_TENSION,
  tensionEase: TENSION_EASE,
  aimRamp: AIM_RAMP,
  aimVignetteRelief: AIM_VIGNETTE_RELIEF,
  aimGrainRelief: AIM_GRAIN_RELIEF,
  focusEase: DOF_FOCUS_EASE,
  focusMin: DOF_FOCUS_MIN,
  focusMax: DOF_FOCUS_MAX,
} as const
