import type { Node, UniformNode } from 'three/webgpu'
import { mix, mx_noise_float, normalWorldGeometry, time, uniform, vec3 } from 'three/tsl'
import { cloudsNode, skyGradientNode, sunNode, type Sky } from '@schizo/client'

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
  const day = sunNode(u, SUN_SIZE_DEG).mul(dials.sunDisc)
  const night = sunNode(u, MOON_SIZE_DEG).mul(dials.moonDisc)
  const looming = sunNode(u, MOON_HUGE_DEG).mul(dials.moonHuge)
  const base = skyGradientNode(u)
    .add(day)
    .add(night)
    .add(looming)
    .add(starsNode(dials.stars))
  // Same whisper of grain the stock sky uses, for the same reason — a smooth
  // gradient over a whole dome bands visibly without it.
  const grain = mx_noise_float(normalWorldGeometry.mul(340)).mul(0.0035)
  return mix(base, clouds.col, clouds.alpha).add(grain) as unknown as Node<'vec3'>
}
