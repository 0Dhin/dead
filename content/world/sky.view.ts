import type { Node, UniformNode } from 'three/webgpu'
import { asFloat, asVec3 } from './tsl.view'
import { float, mix, mx_noise_float, normalWorldGeometry, smoothstep, time, uniform, vec3 } from 'three/tsl'
import { cloudsNode, skyGradientNode, type Sky, type SkyUniforms } from '@schizo/client'

/**
 * THE SKY — schizo ADR 0017's Tier 2, recomposed from the exported parts, and
 * now composed for a whole DAY rather than for one night.
 *
 * Tier 1 (a palette) got the night as far as "dark blue dome", and that is
 * where it stalled: a featureless gradient overhead reads as a ceiling, not a
 * sky. What makes Breath of the Wild's night feel like a place is that the sky
 * itself is alive — stars, a moon big enough to be a character, clouds
 * silhouetted against both. None of that is a palette entry, so this file
 * recomposes the dome from `skyGradientNode` / `sunNode` / `cloudsNode` and
 * adds the one part the framework doesn't ship: stars.
 *
 * ── WHAT THE DAY/NIGHT CYCLE ADDED, AND WHY IT IS SHAPED THIS WAY ──
 *
 * A cycling sky needs three things this composition did not have: stars that
 * FADE, a disc that can be a sun at noon and a moon at midnight, and none of it
 * allowed to rebuild the graph — a sky that recompiled at dawn would stall the
 * frame every ten minutes, which is ADR 0016's rule wearing a hat.
 *
 * So the day and the night are BOTH in the graph, always, and a `SkyDials`
 * uniform picks between them per frame. That is the same answer ADR 0011 and
 * ADR 0016 keep arriving at ("put it in the graph and drive it to zero"), and
 * the cost is what it always is: a few extra ALU in a shader that runs once per
 * background pixel and is not remotely the frame's bottleneck.
 *
 * ── ONE DIRECTION, THREE DISCS ──
 *
 * All three discs read the SAME `sunDir` and the SAME `sunColor` — the sky has
 * exactly one luminary and the mood says what it is tonight. So they only
 * differ in SIZE, which is `sunNode`'s one build-time argument and therefore
 * the one thing a uniform cannot change. Three sizes, three weights, and the
 * mood crossfades them:
 *
 *   · `sunDisc`  at `SUN_SIZE_DEG`  — the stylized day sun
 *   · `moonDisc` at `MOON_SIZE_DEG` — the landmark moon
 *   · `moonHuge` at `MOON_HUGE_DEG` — the moon that is too close (`bloodmoon`)
 *
 * Because they share a direction, the sunset handover is a crossfade in place
 * rather than one body vanishing and another appearing somewhere else. And
 * because they share a colour, nothing has to keep two palettes agreeing: the
 * mood drives `sunColor` warm by day and pale by night, and the disc that
 * happens to be weighted takes it.
 */

// --- The starfield. Procedural, on the dome, from the same noise family the
//     clouds already use — no texture, no points, no extra draw. Two noise
//     fields multiplied: one THRESHOLDED HIGH so only sparse peaks survive
//     (the stars), one slow-moving in time (the twinkle). BotW's stars
//     visibly twinkle; it is half of why its night sky reads as alive.
//
//     Kept deliberately below the bloom threshold: a star that bloomed would
//     read as a UFO. The moon is the only thing in this sky allowed to glow.
const STAR_SCALE = 110 // noise frequency — higher = more, smaller stars
/** Threshold band on [-1,1] noise. The lower edge sets density (raise it for
 *  a sparser sky), the width sets how soft each star's edge is. */
const STAR_GATE_LO = 0.62
const STAR_GATE_HI = 0.8
const STAR_BRIGHTNESS = 0.85
/** Slightly blue-white, like the rest of this night. */
const STAR_TINT = [0.78, 0.85, 1.0] as const
const TWINKLE_SPEED = 0.35
/** How deep the twinkle modulates, 0..1. Full-depth twinkling reads as a
 *  glitching texture; stars breathe, they do not blink. */
const TWINKLE_DEPTH = 0.4

/** Stars fade in above the horizon band — the haze owns the horizon. */
const STAR_HORIZON_FADE_LO = 0.06
const STAR_HORIZON_FADE_HI = 0.3

/**
 * The three disc sizes, in degrees of angular radius. The real sun is 0.27°;
 * every one of these is stylized bigger, because a disc that reads as a
 * pinprick under a soft bloom reads as a dead pixel.
 *
 * `MOON_SIZE_DEG` is the one that pre-dates the cycle: the palette's 1.2 was
 * sized for a disc nobody was meant to look at, and BotW's moon is a landmark
 * you steer by.
 *
 * `MOON_HUGE_DEG` is roughly twenty times the real moon. That is not a number
 * anyone reaches by accident and it is not meant to be plausible — it is the
 * horror image, and it belongs to exactly one mood.
 */
export const SUN_SIZE_DEG = 1.6
export const MOON_SIZE_DEG = 2.6
export const MOON_HUGE_DEG = 6

/**
 * THE CORONA (ADR 0100) — the sun, in three lobes and THREE COLOURS.
 *
 * The framework's `sunNode` is one colour at three intensities: a flat disc at
 * ×3, a tight `cos³⁵⁰` glow at ×0.55 and a broad `cos⁶` wash at ×0.1, the sum
 * multiplied by `sunColor`. Every part of that is defensible on its own and
 * together they wash out, for four reasons that were measured before this was
 * written:
 *
 *  1. THE DISC HAD NO STRUCTURE. A single `smoothstep` gives every pixel of
 *     the sun the same value, so once `NeutralToneMapping` takes the top off
 *     — it compresses from 0.8 and desaturates as it goes — there is nothing
 *     left for the eye to read as a shape. A real sun is darker at its limb;
 *     that gradient is what survives the tone map.
 *  2. THERE WAS NO HUE ACROSS THE CORONA. A painted or photographed sun runs
 *     hot core → saturated ring → the sky's own colour. Ours ran one colour at
 *     three brightnesses, so the only gradient in it was the one the tone map
 *     was busy removing.
 *  3. THE WASH WAS ENORMOUS. `cos⁶` is still half-bright 27° off the sun — a
 *     quarter of the sky tinted one flat colour by what is supposed to be a
 *     lamp. `mistGlow` is the term actually built for wide atmospheric glow.
 *  4. NOTHING CHANGED WITH ELEVATION. A sun 15° up is seen through several
 *     times the air of one at 66° and should be dimmer and redder for it,
 *     while its scattered halo should be BIGGER. Both were constant.
 *
 * The fix for (2) needs no new mood field, which is the good part: the colour
 * the corona should ramp toward is already authored, and it is the HORIZON —
 * the hue the sky already is at the sun's own altitude. So the disc keeps
 * `sunColor`, the ring is half way to the horizon, and the wash IS the
 * horizon. At dusk that makes the corona orange; at noon, pale grey-blue; in
 * `neon`, magenta. Per mood, for free.
 */

/** Peak linear value at the disc's centre, and how far it falls to the limb.
 *  Well past the tone map's knee on purpose — the sun is the one thing in
 *  frame meant to be brighter than the curve can hold, and it needs HEADROOM
 *  over its own sky: at 3.4 over a hot horizon the disc tone-mapped to within
 *  a few percent of the glow around it and disappeared into it. The limb term
 *  is what keeps that from being a white blob — the centre clips and the edge
 *  does not, so a disc still reads as a disc. */
const DISC_PEAK = 6.5
const LIMB = 0.55
/** Degrees of soft edge on the disc. */
const LIMB_SOFT = 0.35
/** The tight ring that carries the hue, and how far toward the horizon it
 *  sits. */
const GLOW_POW = 320
const GLOW_AMP = 0.5
const GLOW_TOWARD_SKY = 0.45
/** The wide wash, in the horizon's own colour. `cos¹⁸` is a ~10° half-angle
 *  against the old `cos⁶`'s 27°. */
const WASH_POW = 18
const WASH_AMP = 0.16
/**
 * AIR MASS, from the luminary's height. Below `LOW` the disc is extinguished
 * to `LOW_DIM` and the scattered halves are multiplied UP — which is the real
 * behaviour and the painterly one at the same time: a low sun is a dim red
 * coin in an enormous glow, and a high one is a hard white point in a clean
 * sky.
 */
const AIR_LOW = 0.2
const AIR_HIGH = 0.78
const LOW_DIM = 0.72
const LOW_GLOW = 1.5
const LOW_WASH = 1.5

/** 0 low in the sky … 1 high overhead. */
const airMass = (u: SkyUniforms) => asFloat(smoothstep(AIR_LOW, AIR_HIGH, u.sunDir.y))

/** The BODY only: a limb-darkened disc of `sizeDeg` angular radius, dimmed by
 *  the air it is seen through. One of these per disc size. */
function discNode(u: SkyUniforms, sizeDeg: number): Node<'vec3'> {
  const cosToSun = normalWorldGeometry.dot(u.sunDir)
  const inner = Math.cos((sizeDeg * Math.PI) / 180)
  const outer = Math.cos(((sizeDeg + LIMB_SOFT) * Math.PI) / 180)
  // r², 0 at the centre and 1 at the limb. The small-angle identity rather
  // than an `acos`: near the disc `1 − cos θ` is proportional to θ², which is
  // exactly the quantity wanted and costs a subtract.
  const rr = asFloat(float(1).sub(cosToSun).div(1 - inner).clamp(0, 1))
  const limb = float(1).sub(rr.mul(LIMB))
  const dim = mix(float(LOW_DIM), float(1), airMass(u))
  return asVec3(asVec3(u.sunColor).mul(cosToSun.smoothstep(outer, inner).mul(limb).mul(DISC_PEAK).mul(dim)))
}

/** The SCATTERED halves — the ring and the wash — which belong to the air
 *  rather than to any one disc, so they are built once and weighted by
 *  whatever body is up rather than three times over. */
function coronaNode(u: SkyUniforms): Node<'vec3'> {
  const cosToSun = normalWorldGeometry.dot(u.sunDir)
  const air = airMass(u)
  const ring = asVec3(mix(asVec3(u.sunColor), asVec3(u.horizon), GLOW_TOWARD_SKY))
  const glow = cosToSun.max(0).pow(GLOW_POW).mul(GLOW_AMP).mul(mix(float(LOW_GLOW), float(1), air))
  const wash = cosToSun.max(0).pow(WASH_POW).mul(WASH_AMP).mul(mix(float(LOW_WASH), float(1), air))
  return asVec3(ring.mul(glow).add(asVec3(u.horizon).mul(wash)))
}

/**
 * The live knobs the mood drives, alongside the framework's own `SkyUniforms`.
 *
 * Built ONCE and outliving every graph built over them, for the same reason
 * `PostUniforms` is (ADR 0016) — and here it matters more, not less: the sky's
 * background node is assigned to the scene, not to a tier, so a preset change
 * never rebuilds it and these are the only handles anyone has.
 */
export interface SkyDials {
  sunDisc: UniformNode<'float', number>
  moonDisc: UniformNode<'float', number>
  moonHuge: UniformNode<'float', number>
  /** 0 = daylight, 1 = a full field. */
  stars: UniformNode<'float', number>
}

/** Defaults are the NIGHT the game shipped with — the moon up, stars full — so
 *  a sky built and never driven looks like the game rather than like nothing. */
export function makeSkyDials(): SkyDials {
  return {
    sunDisc: uniform(0),
    moonDisc: uniform(1),
    moonHuge: uniform(0),
    stars: uniform(1),
  }
}

export function starsNode(brightness: Node<'float'>): Node<'vec3'> {
  const d = normalWorldGeometry
  // The star field: high-frequency noise, gated so only the peaks survive.
  const field = mx_noise_float(d.mul(STAR_SCALE))
  const stars = field.smoothstep(STAR_GATE_LO, STAR_GATE_HI)
  // The twinkle: a second, slower field drifting in TIME. Sampled on a
  // different projection of the dome so its pattern is uncorrelated with the
  // star positions — correlated twinkle pulses whole constellations at once.
  const tw = mx_noise_float(vec3(d.x.mul(STAR_SCALE * 0.7), d.z.mul(STAR_SCALE * 0.7), time.mul(TWINKLE_SPEED)))
  const twinkle = tw.mul(0.5).add(0.5).mul(TWINKLE_DEPTH).add(1 - TWINKLE_DEPTH)
  const horizon = d.y.smoothstep(STAR_HORIZON_FADE_LO, STAR_HORIZON_FADE_HI)
  return vec3(STAR_TINT[0], STAR_TINT[1], STAR_TINT[2]).mul(
    stars.mul(twinkle).mul(horizon).mul(brightness).mul(STAR_BRIGHTNESS),
  ) as unknown as Node<'vec3'>
}

/**
 * The stock composition (gradient + sun, clouds mixed over, grain) with the
 * three weighted discs and a fadeable starfield in the base layer. Assign to
 * `scene.backgroundNode`; the sky's own live uniforms and these dials keep
 * driving it forever after.
 *
 * The ORDER is load-bearing in one place: stars and discs ride UNDER the cloud
 * mix, so a churning overcast swallows them exactly as it swallows the moon.
 * That is the whole reason `cloudCover` is worth having as a mood field.
 */
export function composeSky(sky: Sky, dials: SkyDials): Node<'vec3'> {
  const u = sky.uniforms
  const clouds = cloudsNode(u)
  // The three BODIES crossfade; the corona is built once and weighted by
  // whatever is up. Three discs each carrying their own wash would have laid
  // three washes over each other through every handover.
  const body = discNode(u, SUN_SIZE_DEG)
    .mul(dials.sunDisc)
    .add(discNode(u, MOON_SIZE_DEG).mul(dials.moonDisc))
    .add(discNode(u, MOON_HUGE_DEG).mul(dials.moonHuge))
  const up = asFloat(dials.sunDisc.add(dials.moonDisc).add(dials.moonHuge).clamp(0, 1))
  const base = skyGradientNode(u)
    .add(body)
    .add(coronaNode(u).mul(up))
    .add(starsNode(dials.stars))
  // Same whisper of grain the stock sky uses, for the same reason — a smooth
  // gradient over a whole dome bands visibly without it.
  const grain = mx_noise_float(normalWorldGeometry.mul(340)).mul(0.0035)
  return mix(base, clouds.col, clouds.alpha).add(grain) as unknown as Node<'vec3'>
}
