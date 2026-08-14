import type { Node } from 'three/webgpu'
import { mix, mx_noise_float, normalWorldGeometry, time, vec3 } from 'three/tsl'
import { cloudsNode, skyGradientNode, sunNode, type Sky } from '@schizo/client'

/**
 * The NIGHT sky — the first world to actually use schizo ADR 0017's Tier 2.
 *
 * Tier 1 (a palette) got the night as far as "dark blue dome", and that is
 * where it stalled: a featureless gradient overhead reads as a ceiling, not
 * a sky. What makes Breath of the Wild's night feel like a place is that the
 * sky itself is alive — a sky full of stars, a moon big enough to be a
 * character, clouds silhouetted against both. None of that is a palette
 * entry, so this file recomposes the dome from the exported parts
 * (`skyGradientNode` / `sunNode` / `cloudsNode`) and adds the one part the
 * framework doesn't ship: stars.
 *
 * The composition preserves the stock couplings — same uniforms drive
 * everything, so `setSunDir` still moves the moon disc, and the clouds still
 * occlude what is behind them (stars ride UNDER the cloud mix, so a churning
 * overcast swallows them exactly as it swallows the moon).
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

/** The moon's angular radius, in degrees. The palette's 1.2 was sized for a
 *  disc nobody was meant to look at; BotW's moon is a landmark you steer by.
 *  Still passed at COMPOSE time (the one build-time knob `sunNode` takes),
 *  so the palette's own `sunSize` stays untouched for anyone else. */
export const MOON_SIZE_DEG = 2.6

export function starsNode(): Node<'vec3'> {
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
    stars.mul(twinkle).mul(horizon).mul(STAR_BRIGHTNESS),
  ) as unknown as Node<'vec3'>
}

/**
 * The stock composition (gradient + sun, clouds mixed over, grain) with two
 * changes: stars in the base layer, and the moon at its night size. Assign
 * to `scene.backgroundNode`; the sky's own live uniforms keep driving it.
 */
export function composeNightSky(sky: Sky): Node<'vec3'> {
  const u = sky.uniforms
  const clouds = cloudsNode(u)
  const base = skyGradientNode(u).add(sunNode(u, MOON_SIZE_DEG)).add(starsNode())
  // Same whisper of grain the stock sky uses, for the same reason — a smooth
  // gradient over a whole dome bands visibly without it.
  const grain = mx_noise_float(normalWorldGeometry.mul(340)).mul(0.0035)
  return mix(base, clouds.col, clouds.alpha).add(grain) as unknown as Node<'vec3'>
}
