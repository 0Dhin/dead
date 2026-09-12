/**
 * The graphics presets — pure data, no `three`, headlessly testable, the same
 * shape `resolveSky` has (schizo ADR 0017): a table plus a resolver, so the
 * numbers can be argued about in a test instead of on a GPU.
 *
 * TWO RULES LIVE HERE, and both are enforced by `quality.test.ts` rather than
 * by this comment (ADR 0016):
 *
 *  1. **A preset is RENDER-ONLY.** Not one field below may reach a number the
 *     sim reads. Two clients on different presets running different sim
 *     numbers is a desync, and a desync announces itself as a divergent world
 *     minutes later rather than as an error (D5, N4). `?horde=N` is
 *     deliberately not here, and is refused outright in a match for the same
 *     reason — as is the game mode, which is chosen before the world exists
 *     rather than toggled inside it (ADR 0042). The test pins the exact key
 *     set: growing this record is a failing test until someone has thought
 *     about which side of that line the new key falls on.
 *  2. **Down is never dearer.** Every numeric falls (or holds) as you step
 *     down and every feature turns off; a preset that made something more
 *     expensive on the way down would be a preset nobody can use to escape.
 *
 * The costs behind the ordering, measured on real hardware at 200 bodies
 * (sim 6.4 / rig 2.1 / GPU 4.0 ms): the GPU has room and the CPU does not,
 * which is why every lever here is a GPU lever.
 *
 * ⚠ **Re-take that sweep before trusting the ordering**, and there are now TWO
 * reasons. It was measured with a static field that `ffcd6ea` deleted, and for
 * a while afterwards there was no way to reproduce it at all — `?horde=200`
 * had quietly become a Director ceiling that early waves never reach. The
 * instrument is back as a game mode (ADR 0042); the command is now
 * `?mode=sandbox&horde=200`, with ` for the fps / draws / gpu readout.
 *
 * The second reason is that the field is no longer the one those numbers were
 * taken in. ADR 0102 spread it over the whole bowl, and a body far from you
 * hibernates — so 200 over 15 ha is a different frame from 200 in a 58 m ring,
 * and it is the cheaper one. The numbers above have not been re-taken since
 * either change.
 */

// Type-only, and load-bearing: this module is swept headlessly and must pull
// in no `three`. A type import erases, so the auto-default table can speak
// the framework's `DeviceProfile` without its runtime.
import type { DeviceClass, DeviceProfile } from '@schizo/client'

/**
 * THE RESOLUTION LADDER — a multiplier on whatever the preset already caps the
 * device pixel ratio at, and deliberately NOT a rung on the preset ladder.
 *
 * The presets are monotone ("down is never dearer") and resolution is
 * orthogonal to every one of them: a Retina laptop may want the whole filmic
 * stack and a quarter of the pixels, and a desktop on a 1× panel may want the
 * opposite. As a tier field neither could move alone — which is the same
 * argument `Bodies` and `Frame Rate` already make for themselves.
 *
 * ── WHY THE PIXEL RATIO AND NOT `renderScale` ──
 *
 * `renderScale` shrinks the SCENE PASS only. Everything after `renderOutput` —
 * the grade, the selective saturation, local contrast, depth of field, the
 * vignette, the grain — and the UI composite all run at the FULL drawing
 * buffer, whatever the scene pass did. So on a 2× panel `renderScale` leaves
 * most of the post chain paying full price, and the pixel ratio is the only
 * lever that moves all of it. That is exactly the MacBook-Air case: a 1440×900
 * window at HIGH is a 2880×1800 buffer, 5.2 megapixels of post per frame.
 *
 * The cost of using it: the UI softens with the world, because they share the
 * buffer. Every game's resolution slider does this; it is worth knowing rather
 * than worth avoiding.
 *
 * It is applied LIVE — `setPixelRatio` resizes the drawing buffer and the
 * passes follow, so unlike the preset row this one rebuilds no graph at all
 * and can be swept while looking at the frame.
 */
export const RESOLUTION_LABELS = ['100%', '85%', '75%', '65%', '50%'] as const

/** Parallel to `RESOLUTION_LABELS`, and LINEAR — 50% is half the pixel ratio,
 *  which is a quarter of the pixels. That is the convention every render-scale
 *  slider uses and the one players read it with. */
export const RESOLUTION_SCALES = [1, 0.85, 0.75, 0.65, 0.5] as const

/**
 * 100%, as the SHIPPED default: every tier states its own resolution intent
 * and a default below it would make those false. The row exists to be reached
 * for — and since the pixel budget (`maxPixels`) there is less to reach for,
 * because the case it rescued (a HiDPI laptop drawing five megapixels of post
 * at the default tier) is handled by the tier itself. `autoDefaults` may still
 * boot a strong HiDPI laptop at 85%; that is a detected fallback, never
 * written, and this constant remains what a machine with no profile gets.
 */
export const RESOLUTION_DEFAULT_INDEX = 0

/** The settings key the resolution is remembered under. Bare — the framework's
 *  `writeSetting` adds the `schizo.setting.` namespace. */
export const RESOLUTION_KEY = 'gfx.resolution'

/** The URL override, in the spirit of `?gfx`: `?res=75`. */
export const RESOLUTION_PARAM = 'res'

/**
 * The drawing-buffer scale a preset, a resolution pick, a panel and the
 * governor imply together (ADR 0116).
 *
 * WHY A PIXEL BUDGET AS WELL AS A RATIO CAP: a ratio is a statement about a
 * CSS pixel and cost is a statement about fragments, and the two come apart
 * violently — `pixelRatio: 2` bought HIGH nothing on a 1× desktop while a 5K
 * iMac drew 14.7 megapixels of it, and `pixelRatio: 1` starved an iPhone at
 * LOW to a third of a megapixel. So a tier states both: `maxPixels` is what
 * it COSTS, the same everywhere, and `pixelRatio` is what a CSS pixel may
 * become — a legibility bound, since the UI shares this buffer. The row and
 * the governor scale AFTER both, so each still means "a fraction of what this
 * preset would have used". Floored at 0.25: a buffer with no pixels is not a
 * cheap frame, it is a crash.
 */
export function bufferScale(
  q: Pick<Quality, 'pixelRatio' | 'maxPixels'>,
  devicePixelRatio: number,
  cssWidth: number,
  cssHeight: number,
  resolution: number,
  dynamic = 1,
): number {
  // NaN is the case the floor does not catch (`Math.max(0.25, NaN)` is NaN),
  // and every argument here comes from a browser API or a stored string.
  const finite = (v: number, fallback: number): number => (Number.isFinite(v) && v > 0 ? v : fallback)
  const cssPixels = Math.max(1, finite(cssWidth, 1) * finite(cssHeight, 1))
  const budgetRatio = Math.sqrt((finite(q.maxPixels, 1) * 1e6) / cssPixels)
  const capped = Math.min(finite(devicePixelRatio, 1), finite(q.pixelRatio, 1), budgetRatio)
  return Math.max(0.25, capped * finite(resolution, 1) * finite(dynamic, 1))
}

/**
 * THE GRASS ROW — how much meadow, and how far out (ADR 0098).
 *
 * A second row that is deliberately NOT a rung on the preset ladder, for the
 * same reason resolution is not: the presets are monotone and this is a knob
 * you want to move ALONE. A machine may want the whole filmic stack over a
 * thin field, or a bare post chain over a thick one, and no single preset can
 * say either.
 *
 * It MULTIPLIES the tier's `Quality.grass` rather than replacing it, so the
 * preset keeps its statement of intent (`off` still means no field at all,
 * whatever this row says) and the row says how much of it you want.
 *
 * ── WHY REACH AND NOT JUST COUNT ──
 *
 * The old lever was count alone: `Quality.grass` scaled the survival
 * probability, so turning grass DOWN made a field that was already too
 * separated more separated, which is the wrong failure. Reach is the better
 * lever and it was not available before — thinning saved almost nothing when
 * a dead blade still cost its whole vertex shader, and it saves properly now
 * that the compute culls before the draw exists. So a low row pulls the rings
 * IN, where the mist is already doing most of the hiding, and keeps the near
 * field looking like grass.
 *
 * Reach only ever SHRINKS. Each ring's window is sized to just contain its
 * own reach (`TIERS` in `grass.view.ts`), so a row that pushed past 1 would
 * fade the field against the window's square edge instead of against its own
 * ring — a visible box around the camera. `Lush` therefore buys density, not
 * distance.
 */
export interface GrassRow {
  /** Multiplier on every ring's out-distance. Never above 1 — see above. */
  reach: number
  /** Multiplier on the tier's blade share. */
  density: number
}

export const GRASS_LABELS = ['Off', 'Sparse', 'Full', 'Lush'] as const

/** Parallel to `GRASS_LABELS`. */
export const GRASS_TIERS: readonly GrassRow[] = [
  { reach: 0, density: 0 },
  { reach: 0.62, density: 0.6 },
  { reach: 1, density: 1 },
  { reach: 1, density: 1.45 },
]

/** `Full` — the tier's own say, unmodified. The row exists to be reached for,
 *  the way the resolution row does; arriving at it should change nothing. */
export const GRASS_DEFAULT_INDEX = 2

/** The settings key. Bare — `writeSetting` adds the `schizo.setting.` prefix. */
export const GRASS_KEY = 'gfx.grass'

/** The URL override, in the spirit of `?gfx` and `?res`: `?grass=sparse`. */
export const GRASS_PARAM = 'grass'

/** Cheapest first — this order IS the ordering the monotonicity rule is
 *  checked against, and the order the sidebar shows. */
export const QUALITY_NAMES = ['off', 'low', 'medium', 'high'] as const

export type QualityName = (typeof QUALITY_NAMES)[number]

/** How the frame fringes: never / only when something hits you / always.
 *  Ordinal — `off` < `damage` < `always` — because the monotonicity rule has
 *  to be able to compare them. */
export type Aberration = 'off' | 'damage' | 'always'

export interface Quality {
  /** Cap on `devicePixelRatio` — a LEGIBILITY bound (the UI shares this
   *  buffer), not the cost one. `bufferScale` takes the smaller of this and
   *  {@link maxPixels}. */
  pixelRatio: number
  /** What this tier COSTS, in megapixels of drawing buffer, on every panel —
   *  the scene pass, every post stage and the UI composite run at this size
   *  or a fixed fraction of it. Sized so the commonest desktop cases are
   *  unchanged from the ratio-cap era and only the cases it handled badly
   *  move (ADR 0116 has the table). */
  maxPixels: number
  /** Scene-pass resolution scale. Below 1 the pass renders small and the
   *  composite stretches it back — bilinear on its own, FSR1 when
   *  `upscale`. */
  renderScale: number
  /** Spend a little GPU on FSR1's edge reconstruction instead of taking the
   *  bilinear smear. Only meaningful when `renderScale` < 1, and pointless
   *  at the bottom tier — a machine that needs 0.70 does not have the
   *  headroom to reconstruct it. */
  upscale: boolean
  /** MSAA samples on the scene pass. NOT live: samples are a render-target
   *  property, so changing this rebuilds the pass (ADR 0016). */
  msaa: number
  /** Moon shadow-map edge, 0 = the moon stops casting. Every instanced pool
   *  sets `frustumCulled = false`, so a shadow-casting light re-renders the
   *  WHOLE instance set — this is priced per pass, not per pixel (ADR 0011's
   *  postscript). */
  shadowMap: number
  /** Exponential HEIGHT fog instead of the stock linear band — mist that
   *  pools on the ground and thins as you climb. Costs the same as the fog
   *  it replaces: it is a term the fragment shader already pays. */
  mist: boolean
  /** Soft glow on HDR emitters (muzzle flash, tracers, the moon disc). */
  bloom: boolean
  /** ASC-CDL crush + desaturation, after the tone map. */
  grade: boolean
  /** Unsharp-on-luminance, the fourth of Left 4 Dead's filmic effects and
   *  the one that makes a dark picture read as gritty rather than muddy.
   *  Four taps on the scene texture and no render target, so it rides with
   *  the grade rather than earning its own tier. */
  localContrast: boolean
  /** Raymarched light scattering through the mist — the headlight beam
   *  visible in the air, with real shadows cutting shafts out of it. Quarter
   *  resolution over a camera-sized box, so its cost is set by step count
   *  rather than by scene complexity. */
  volumetric: boolean
  /** Ambient dust density — a multiplier on the mote count of the
   *  camera-anchored dust volume (`dust.view.ts`), 0 = no field drawn at all.
   *  One instanced draw call whose cost is the count, so this scales linearly
   *  and exactly. It rides with `volumetric` rather than below it: the two are
   *  the same statement about air, one as light and one as matter, and dust
   *  alone over a scene with no scattering reads as a dirty lens. */
  dust: number
  /** Edge falloff, and the carrier for the damage response. */
  vignette: boolean
  /** Film grain — cheap, and the thing that keeps a near-black gradient from
   *  banding into stripes. */
  grain: boolean
  aberration: Aberration
  /** Screen-space ambient occlusion (GTAO, half res). The most expensive
   *  line here and the one that most makes a body look like it is standing
   *  ON the ground. */
  ao: boolean
  /**
   * The AO buffer's size, as a fraction of the canvas.
   *
   * A quality lever with an unusually direct consequence, because the AO fade
   * is DERIVED from it: `aoTexelsAt` measures how many AO texels the search
   * radius spans at a distance, and `post.view.ts` fades the term out once
   * that drops below what an estimate needs. So the buffer's height is
   * literally the distance at which ambient occlusion stops existing —
   * doubling the scale doubles how far contact shadows survive, on top of
   * making the near ones sharper.
   *
   * Half is what the look was tuned at and what every tier below the top gets
   * (measured at ~0.3 ms, the best quality-per-millisecond in the stack).
   * Ignored entirely where `ao` is false.
   */
  aoScale: number
  /** Autofocused depth of field, engaged by aiming. The focal plane tracks a
   *  per-frame camera raycast, so the subject is sharp and the world behind
   *  it is not. ~1.2 ms and twelve draw calls — the priciest line here, and
   *  paid every frame because the graph cannot be rebuilt on a keypress
   *  (ADR 0016). */
  dof: boolean
  /**
   * Shafts of the KEY light through the world's own geometry
   * (`godrays.view.ts`) — the sun and moon half of scattering, which the
   * volumetric raymarch structurally cannot do.
   *
   * It marches the key's SHADOW MAP, so it is only meaningful where there is
   * one: a tier with `shadowMap: 0` has nothing to sample and the pass is not
   * built at all. Half resolution over 32 steps, and like everything else that
   * marches, its cost is set by step count rather than by scene complexity.
   */
  godRays: boolean
  /**
   * FROXEL VOLUMETRIC FOG (docs/froxel-fog.md) — the grid scale, 0 = the
   * passes do not exist. Where this is > 0 it SUPERSEDES the passes that
   * `volumetric` and `godRays` gate: one frustum-aligned volume does both
   * jobs (local lights AND the key, which the box march never could), so the
   * post chain builds the froxel tap instead of the two old passes. The two
   * booleans deliberately stay true on such a tier — they still answer "does
   * this tier light the air", and flipping them false on the way UP would
   * break the ladder's monotonicity for a cheaper-AND-better replacement.
   * Cost is froxel count (~scale³), not canvas size.
   */
  froxel: number
  /**
   * THE GRASS (`grass.view.ts`, ADR 0094): the share of the field's blades
   * that grow, 0 = no field drawn and no press field computed. Three
   * instanced draws (two blade rings and the flowers) whose vertex work is
   * the count, plus one small compute; the CPU writes a few uniforms.
   * Render-only by construction — the sim has no blades.
   */
  grass: number
  /**
   * THE WATER (`water.view.ts`, ADR 0105): how much of the surface's shading
   * a tier pays for. 0 — a flat tinted sheet with a fresnel, one noise layer
   * and no sparkle; 1 — the full surface: two ripple layers, the sky
   * reflection with the sun's glint and its sparkle, shore foam and the wakes
   * off the press field, caustics in the shallows. The surfaces themselves
   * are drawn at every tier — a pool that vanished with a preset would be a
   * pool a player could not see they were about to walk into. Fragment cost
   * only, over the pixels the water covers.
   */
  water: number
  /**
   * THE PLANAR REFLECTION (`water.view.ts`): the scene rendered once more from
   * under the water plane, at a quarter of the buffer, so the far bank and its
   * trees are in the lake. A PASS, which `water` (fragment cost only) must not
   * be made to pay for — hence its own field. Only the ground and the grown
   * scenery are in it (`REFLECT_LAYER`), never the bodies or the grass.
   */
  waterReflect: boolean
}

/**
 * OFF is a real escape hatch, not a low setting: the scene pass composited
 * straight out, with the stock output transform. Today's picture minus even
 * bloom, at 70% resolution and no shadows. If a machine cannot hold this, the
 * problem is not the post stack.
 */
const OFF: Quality = {
  // 1.5 rather than 1, and cheaper than the old cap everywhere it matters
  // because the budget binds: 1.0 MP on a 1080p desktop (half the old), 0.75
  // on a phone (twice the old). A ratio cap starved the HiDPI machines most
  // likely to need the escape hatch and let a big desktop panel spend freely.
  pixelRatio: 1.5,
  maxPixels: 1.0,
  renderScale: 0.7,
  upscale: false,
  msaa: 0,
  shadowMap: 0,
  mist: false,
  bloom: false,
  grade: false,
  localContrast: false,
  volumetric: false,
  dust: 0,
  vignette: false,
  grain: false,
  aberration: 'off',
  ao: false,
  aoScale: 0.5,
  dof: false,
  godRays: false,
  froxel: 0,
  grass: 0,
  water: 0,
  waterReflect: false,
}

/**
 * LOW IS THE TIER A PHONE BOOTS INTO (ADR 0116), and until 2026-09-06 it was
 * a desktop escape hatch with the shadows switched back on: it inherited
 * `pixelRatio: 1`, `grass: 0` and `water: 0` from OFF, so an iPhone drew a
 * third of a megapixel with no meadow and no water shading. It ran fast and
 * did not look like the game, which is the one thing a low preset must not do.
 *
 * It keeps OFF's statement about the expensive stack — no bloom, AO,
 * volumetrics, DoF or froxels — at a phone's real pixel count, with the cheap
 * half of the look back: grade, local contrast and grain (inline nodes in the
 * one full-screen pass `vignette` already pays for), the near meadow
 * (`grass: 0.35` — rings below it are not built at all), the cheap water
 * (one ripple layer, no viewport copy), and the damage fringe. Still off:
 * dust and MSAA. Shadows stay 1024: under a 0.5-intensity moon, ~8.8 cm per
 * texel over the ±45 m box is invisible.
 *
 * OPEN: whether `renderScale: 0.85` + FSR1 still pays on a phone, where the
 * reconstruction is a bigger share of a smaller frame. Kept because it is the
 * cheaper guess; the A/B is one line.
 */
const LOW: Quality = {
  ...OFF,
  pixelRatio: 2,
  // 1.7 MP, argued down from 2.4. The ratio must be 2 or a DPR-3 phone is
  // starved again, but 2 on a HiDPI laptop is a large rise over the old 1 —
  // and LOW is what you reach for when already losing. 1.7 keeps the phone
  // win exactly (the RATIO binds there, at 1.34 MP), halves the laptop rise
  // to +31%, and makes a 1080p desktop cheaper at LOW than it was (2.07 →
  // 1.70). OFF is the escape hatch for a machine that still cannot cope.
  maxPixels: 1.7,
  renderScale: 0.85,
  upscale: true,
  shadowMap: 1024,
  mist: true,
  vignette: true,
  grade: true,
  localContrast: true,
  grain: true,
  aberration: 'damage',
  grass: 0.35,
  water: 0.5,
}

/**
 * MEDIUM is the default, and the tier the look was tuned in: native
 * resolution, MSAA back on, the full filmic layer (bloom + grade + local
 * contrast + grain), and ambient occlusion. The fringe stays on the damage
 * response only — always-on aberration is a taste a player should have to
 * opt into.
 *
 * AO IS HERE BECAUSE IT WAS MEASURED, and the measurement contradicted the
 * plan. It was assumed to be the expensive line and budgeted into the top
 * tier; at half resolution over this scene it costs **~0.3 ms**, less than
 * the grade-and-grain layer sitting beside it, and it is the single thing
 * that stops a zombie reading as a decal painted on the plaza. Best
 * quality-per-millisecond in the whole stack, so it belongs in the tier most
 * people will actually run.
 *
 * VOLUMETRIC LIGHTING is here for the same reason, and it is the reason to
 * run this tier at all: ~0.9 ms for light that is actually IN the air, so the
 * headlight throws a cone through the mist and a body standing in it cuts a
 * shaft out of the beam. Fog is this game's entire aesthetic; putting its
 * best expression behind the top preset would mean almost nobody saw it.
 */
const MEDIUM: Quality = {
  ...LOW,
  pixelRatio: 2,
  // 4.2 MP, chosen so 1080p and 1440p still render native, exactly as before,
  // while a 4K or 5K panel stops drawing 8.3 MP of the full stack at the
  // DEFAULT tier. THE ONE CASE THAT COSTS MORE: a HiDPI laptop at 100% draws
  // 26–44% more than it did (a MacBook Air 2.92 → 4.20 MP). Unavoidable — a
  // ratio cap and a cost cap cannot both be reproduced — and the alternative
  // was softening every 1440p desktop by 21% forever. Two things cover it:
  // `autoDefaults` boots such a laptop at 85% (3.03 MP, within 4% of before),
  // and the resolution governor repairs a chosen 100% the machine cannot hold.
  maxPixels: 4.2,
  renderScale: 1,
  upscale: false,
  msaa: 4,
  shadowMap: 2048,
  bloom: true,
  grade: true,
  localContrast: true,
  grain: true,
  aberration: 'damage',
  ao: true,
  volumetric: true,
  dust: 1,
  grass: 0.6,
  water: 1,
}

/**
 * HIGH is the full-resolution tier, and the one genuinely expensive effect in
 * the stack — AUTOFOCUSED depth of field.
 *
 * ── IT USED TO FRINGE AT REST, AND THAT WAS BACKWARDS ──
 *
 * `aberration: 'always'` was HIGH's other signature, and on a HiDPI panel it
 * reads as a lens. On a 1× panel it reads as a fault, because of what the tier
 * does NOT do there: `bufferScale` clamps to `min(devicePixelRatio, …)`, so
 * HIGH's `pixelRatio: 2` collapses to 1 and the tier buys no pixels at all
 * over MEDIUM. What was left was the difference — ~2 px of colour fringing
 * toward the corners — with nothing bought to pay for it, so on the commonest
 * desktop display the TOP preset was the softest one. Measured side by side at
 * an identical 1893×946 buffer, MEDIUM was visibly the crisper picture.
 *
 * So HIGH fringes on damage like every other tier and rests clean. The
 * mechanism is untouched: `'always'` is still a legal value, `CA_REST` is
 * still what a tier that wants it rests at, and every tier still fringes when
 * something hits you — which is the read the effect was bought for.
 *
 * ── AND IT WAS STILL SOFTER, AND THAT WAS THE DEPTH OF FIELD ──
 *
 * With the fringe gone MEDIUM still read crisper, because r185's DoF
 * composite blends by CoC alone — resting bokeh 0 still replaced everything
 * outside the focal band with a half-resolution copy of itself, every frame.
 * `post.view.ts` now mixes the DoF result in on the aim ramp, so the tier
 * rests on the sharp chain; the full note lives there, beside the fix.
 *
 * It is priced honestly at ~1.2 ms and twelve draw calls, more than the whole
 * rest of the post chain together, and paid every frame whether or not you
 * are aiming, because the graph cannot be rebuilt on a keypress (ADR 0016).
 *
 * It was briefly removed. The version that existed then focused at a FIXED
 * distance, so pressing aim softened any enemy standing further away than the
 * guess — and widening the window far enough to stop that left it blurring
 * only what fog already hid. Both problems were the fixed plane, not the
 * effect: the focus now tracks a per-frame camera raycast, which lets the
 * sharp window be tight enough to actually read. A depth of field that is
 * never wrong about anything is also never visible.
 */
const HIGH: Quality = {
  ...MEDIUM,
  pixelRatio: 2,
  // 9.0 MP — above 4K, so the panel this tier was written for renders native
  // and the budget only binds on a 5K or 6K display at 2×, which used to ask
  // for 14.7 megapixels of depth of field and full-resolution AO.
  maxPixels: 9.0,
  // Damage-only, like MEDIUM — see the note above.
  aberration: 'damage',
  dust: 1.5,
  grass: 1,
  dof: true,
  /**
   * FULL-RESOLUTION AMBIENT OCCLUSION, and it buys more than sharper contact
   * shadows.
   *
   * The fade is derived from the buffer height (`aoTexelsAt`), so this is the
   * one field on the tier that changes WHERE an effect exists rather than how
   * well it is drawn: at half resolution AO gives up a few metres out, and at
   * full it survives twice as far. On a plaza whose whole read is bodies
   * standing on ground, that is the difference between the near ones being
   * planted and all of them being planted.
   *
   * Priced as four times the AO fill — but AO was measured at ~0.3 ms at half
   * resolution and called the best quality-per-millisecond in the stack, so
   * four times it is still around a millisecond, which is what a top tier is
   * for spending.
   */
  aoScale: 1,
  /**
   * THE FULL SHADOW MAP, and it is back because its removal rested on a fact
   * that stopped being true.
   *
   * `defaultLights` builds 4096² and every tier down to MEDIUM cut it to 2048.
   * The argument for that cut was written when the key light was ALWAYS the
   * moon at 0.5 intensity — "at 0.5 the moon barely draws an edge at all", so
   * a quarter of the fill bought a texel size nobody could see. The day/night
   * cycle made the key anything from 0.14 to 2.2, and at noon it draws a hard
   * edge on a flat cel backdrop, which is the case 4096 was sized for in the
   * first place.
   *
   * The numbers: ±45 m over 2048 is ~4.4 cm per texel, and the same comment
   * puts stair-stepping and self-shadowing at ~7 cm. So 2048 is not broken at
   * noon — it is inside its own margin, with about a third of it left. 4096
   * halves the texel to ~2.2 cm and takes the margin back, which is what the
   * top tier is FOR: MEDIUM is where the look is tuned and HIGH is where it is
   * shown at its best.
   *
   * Priced honestly, because this is the expensive kind of lever: the depth
   * pass re-renders the WHOLE instanced set (every pool sets
   * `frustumCulled = false` — ADR 0011's postscript), so this is 4× the fill
   * on one of the two or three most expensive passes in the frame. Measured
   * back-to-back at noon, where the shadows are hardest and the map is worked
   * hardest — see STATUS.
   */
  shadowMap: 4096,
  /**
   * GOD RAYS, and they start here because that is where they were MEASURED —
   * not because the price turned out to be high.
   *
   * Back-to-back on one machine in one sitting, `goldenhour` at this tier,
   * seven samples each way: **3.91 ms mean with them off, 4.20 with them on**.
   * That is ~0.3 ms, and the honest reading of it is a BOUND rather than a
   * number, because the run-to-run spread was ~0.7 ms — wider than the effect,
   * with the two ranges overlapping (off peaked at 4.33, on troughed at 3.80).
   * What can be said is that the pass costs under about half a millisecond at
   * half resolution and 32 steps on that GPU. What cannot be said is what it
   * costs anywhere else.
   *
   * On that evidence they would probably survive in MEDIUM, which is where the
   * look was tuned and where most people will see it. They are not there yet
   * for one reason: MEDIUM is the tier that is already choosing between AO and
   * MSAA, and "probably" is not what the ladder's monotonicity rule is built
   * on. Moving them down is one line, once somebody has a second machine.
   */
  godRays: true,
  /**
   * THE FROXEL VOLUME, full grid — and at this tier it REPLACES the box
   * march and the god-ray screen march above (see `Quality.froxel`): the
   * same air, one model, with the key light finally scattering in colour
   * through its own shadow map. MEDIUM keeps the box march until the
   * froxels are measured against it on a second machine — the same bar
   * god rays are still waiting at.
   */
  froxel: 1,
  /**
   * THE PLANAR REFLECTION, **OFF — and this is a retreat, not a judgement
   * about the look.**
   *
   * It shipped `true` here and it stalled the frame: a reported "giant lag
   * spike, constantly, while turning and moving; standing still is fine" was
   * bisected to exactly this pass on the reporting machine — `?water=off`
   * removed the hitch and `?reflect=off` removed it too, which clears the
   * surface's fragment shading and leaves the pass alone holding it.
   *
   * The pass is the scene rendered a SECOND time from a virtual camera under
   * the plane — the ground and every grown tree, its own render list, its own
   * draws — and it runs on the frames a water sheet is in the frustum, which
   * is why turning toward a pool starts it and standing still never does.
   *
   * What is NOT yet understood is the shape: an extra pass should read as
   * steady cost, and this read as a periodic multi-hundred-millisecond stall.
   * Three explanations are already closed (PLAN §2.10). Until the fourth is
   * found, the top tier must not ship a feature that stalls the frame, so it
   * is off and the mirror is the price.
   *
   * **`?reflect=on` forces it back**, because a thing nobody can switch on is
   * a thing nobody will fix — see `reflectionMode` in `water.view.ts`.
   */
  waterReflect: false,
}

export const QUALITY: Record<QualityName, Quality> = {
  off: OFF,
  low: LOW,
  medium: MEDIUM,
  high: HIGH,
}

/** MEDIUM on a machine that has never chosen: native resolution, the full
 *  filmic layer, AO and volumetrics — everything except the one line that
 *  costs real money (depth of field, ~1.2 ms paid every frame) and the
 *  always-on fringe, both of which HIGH exists to add. */
export const QUALITY_DEFAULT: QualityName = 'medium'

/**
 * Does this tier need a post chain at all, or can the scene pass go straight
 * to the screen?
 *
 * Lives HERE, beside the fields it reads, rather than as a conjunction
 * inlined in `applyPost`. That is not tidiness: a flag added to `Quality` and
 * forgotten here does not fail — it makes the tier carrying it silently take
 * the escape hatch and render with no post at all, which looks like the
 * effect "not working" rather than like a bug. Next to the interface, the
 * omission is visible; `quality.test.ts` pins it against the same key lists
 * that already have to be updated for a new field.
 */
export function hasPostChain(q: Quality): boolean {
  return (
    q.bloom ||
    q.grade ||
    q.localContrast ||
    q.volumetric ||
    q.vignette ||
    q.grain ||
    q.aberration !== 'off' ||
    q.ao ||
    q.dof ||
    q.froxel > 0 ||
    q.upscale
  )
}

/** Is this a preset name? (Narrows, so a URL string can be trusted after.) */
export function isQualityName(name: string): name is QualityName {
  return (QUALITY_NAMES as readonly string[]).includes(name)
}

/** The preset for a name — anything unrecognized falls back to the default
 *  rather than throwing, because the callers are a URL param and a
 *  localStorage value, and neither is trustworthy. */
export function resolveQuality(name: string | null | undefined): Quality {
  return QUALITY[name != null && isQualityName(name) ? name : QUALITY_DEFAULT]
}

// ── WHAT A MACHINE THAT HAS NEVER CHOSEN GETS ────────────────────────────

/**
 * The picks a device gets when it has never chosen (ADR 0116). Every boot
 * reader hands one to `readSettingIndex` as its FALLBACK, so URL beats stored
 * beats this beats shipped, and detection persists nothing: a player's choice
 * outranks any future classifier, and a better classifier reaches every
 * unset machine with no migration. Writing the key would make a guess
 * indistinguishable from a decision. The body budgets are here because the
 * kit owns the mechanism and the NUMBER is a statement about this world's
 * look — the split `RigDef.poseClip` makes.
 */
export interface AutoDefaults {
  gfx: QualityName
  /** Index into {@link RESOLUTION_LABELS}. */
  resolution: number
  /** Index into {@link GRASS_LABELS}. */
  grass: number
  /** Skinned hero avatars drawn at once — `AVATAR_MAX`'s ceiling. */
  avatarBudget: number
  /** Rows in the instanced crowd skin — `CROWD_CAP`'s ceiling. Also the
   *  height of the per-frame bone-palette texture upload, so it is a
   *  BANDWIDTH number as much as a body count. */
  crowdCap: number
  /** Bodies the solo world seeds when the Gameplay row has never been set.
   *  The ONE number here the sim reads — which is why it is chosen before the
   *  world exists and refused in a match, exactly as `?horde` is (ADR 0042).
   *  It never reaches a `Quality`. */
  horde: number
}

/**
 * The table, as data: down the class, across the GPU tier. Three rules,
 * pinned by `quality.test.ts`: a phone never boots above MEDIUM (a wrong guess
 * up is a stuttering first minute, a wrong guess down is one click, and the
 * governor closes the gap from below); tier 0 always boots OFF (software, or
 * an unrecognised compat part); and a better GPU never gets a cheaper pick.
 * Resolution is 100% except on the strong HiDPI laptop and tablet, where 85%
 * lands MEDIUM within a hair of what the old ratio cap gave a MacBook Air.
 */
const AUTO: Record<DeviceClass, readonly AutoDefaults[]> = {
  // gpu:            0                            1                            2                            3
  phone: [
    { gfx: 'off', resolution: 0, grass: 0, avatarBudget: 4, crowdCap: 32, horde: 50 },
    { gfx: 'low', resolution: 0, grass: 1, avatarBudget: 8, crowdCap: 64, horde: 50 },
    { gfx: 'low', resolution: 0, grass: 2, avatarBudget: 8, crowdCap: 64, horde: 50 },
    { gfx: 'low', resolution: 0, grass: 2, avatarBudget: 8, crowdCap: 64, horde: 50 },
  ],
  tablet: [
    { gfx: 'off', resolution: 0, grass: 0, avatarBudget: 8, crowdCap: 64, horde: 50 },
    { gfx: 'low', resolution: 0, grass: 1, avatarBudget: 12, crowdCap: 128, horde: 100 },
    { gfx: 'medium', resolution: 1, grass: 2, avatarBudget: 16, crowdCap: 128, horde: 100 },
    { gfx: 'medium', resolution: 1, grass: 2, avatarBudget: 16, crowdCap: 128, horde: 100 },
  ],
  laptop: [
    { gfx: 'off', resolution: 0, grass: 0, avatarBudget: 8, crowdCap: 128, horde: 100 },
    { gfx: 'medium', resolution: 1, grass: 1, avatarBudget: 16, crowdCap: 256, horde: 100 },
    { gfx: 'medium', resolution: 1, grass: 2, avatarBudget: 32, crowdCap: 256, horde: 100 },
    { gfx: 'high', resolution: 1, grass: 2, avatarBudget: 32, crowdCap: 256, horde: 100 },
  ],
  desktop: [
    { gfx: 'off', resolution: 0, grass: 0, avatarBudget: 8, crowdCap: 128, horde: 100 },
    { gfx: 'low', resolution: 0, grass: 2, avatarBudget: 16, crowdCap: 256, horde: 100 },
    { gfx: 'medium', resolution: 0, grass: 2, avatarBudget: 32, crowdCap: 256, horde: 100 },
    { gfx: 'high', resolution: 0, grass: 2, avatarBudget: 32, crowdCap: 256, horde: 100 },
  ],
}

/** What this machine gets, having never chosen. Total over its inputs — an
 *  unknown class or an out-of-range tier resolves to the desktop/medium row
 *  rather than throwing, because the callers are a boot path. */
export function autoDefaults(p: DeviceProfile | null | undefined): AutoDefaults {
  const rows = AUTO[p?.class ?? 'desktop'] ?? AUTO.desktop
  return rows[p?.gpu ?? 2] ?? AUTO.desktop[2]!
}

/**
 * The ceiling a device puts on a player's own pick — for the case auto
 * defaults cannot cover: someone on a compat-mode phone picks HIGH, and should
 * get HIGH's LOOK rather than a lost device. Compat is not a slow mode but a
 * SMALL one (tighter colour-attachment budgets, fewer storage textures), so
 * an MSAA-4 half-float MRT does not run slowly there, it fails to allocate.
 * Only ever caps down, so the ladder stays monotone under it.
 */
export function capForDevice(q: Quality, p: DeviceProfile | null | undefined): Quality {
  if (p == null) return q
  let out = q
  const clamp = (patch: Partial<Quality>): void => {
    out = { ...out, ...patch }
  }
  if (p.signals.compat) {
    // MRT + MSAA + AO is the combination that does not fit; the froxel and
    // DoF ask for storage and render targets compat need not grant.
    if (out.ao || out.msaa > 0 || out.froxel > 0 || out.dof) {
      clamp({ ao: false, msaa: 0, froxel: 0, dof: false })
    }
  }
  const tight = p.class === 'phone' || (p.signals.memoryGB !== null && p.signals.memoryGB <= 4)
  if (tight) {
    // A 4096 shadow map is 64 MB of depth and the froxel pair ~30 more —
    // neither fits beside a drawing buffer and five VRM skins on a phone.
    if (out.shadowMap > 2048) clamp({ shadowMap: 2048 })
    if (out.froxel > 0) clamp({ froxel: 0 })
    // …and a second scene render is the last thing a tight machine wants.
    if (out.waterReflect) clamp({ waterReflect: false })
  }
  return out
}
