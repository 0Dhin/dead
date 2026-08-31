import type { ParticleEmitter } from '@schizo/client/def'

/**
 * FIRE — the ramps, and one builder that spends them.
 *
 * A shared content module (no `entity.ts`), so any folder may import it, the
 * `content/clips/` arrangement. `.view.ts` because a colour is render domain.
 *
 * Fire does not read as fire because it is orange; it reads as a TEMPERATURE
 * GRADIENT along one plume. `ParticleEmitter.ramp` walks the stops over each
 * particle's life, so one pooled stream carries the whole gradient — two
 * emitters would be two clouds and would drift apart.
 *
 * The ramps ship separately from the builder on purpose: a burning barrel
 * wants `FLAME` with its own physics, not a jetpack with the rate turned down.
 *
 * ADR 0077 and 0080 have the reasoning and the mistakes; this file is the
 * numbers.
 */

/**
 * The default ramp — white-hot core cooling to a dark ember.
 *
 * TWO RULES, both learned the hard way (ADR 0080's addendum), and both pinned
 * by `site/test/flame-ramps.test.ts`:
 *
 *  · ONLY THE HEAD MAY BLOOM. An emissive emitter multiplies by 2.6 to clear
 *    the post chain's threshold (1.15), so a stop at `0xff` anything stays
 *    over it. Author every stop past the second BELOW that or the plume
 *    saturates to white and the gradient is invisible — which it was, for
 *    three rounds.
 *  · THE TAIL IS DIM RED, NOT GREY. Additive blending has no dark: a "smoke"
 *    stop still ADDS light and brightens the scene where it should dirty it.
 *    Real smoke is a second, non-emissive emitter.
 */
export const FLAME: readonly number[] = [0xffe8c0, 0xd8913a, 0x8f4614, 0x431a07, 0x140702]

/** Hotter and shorter — a thruster or a muzzle, where the fuel is under
 *  pressure and most of what you see is the core. */
export const FLAME_JET: readonly number[] = [0xfff2dc, 0xe8a24a, 0x9c4d16, 0x431a07, 0x120602]

interface FlameSpec {
  /** Where it burns — in `bone`'s frame when given, else the body's. */
  offset: [number, number, number]
  /** The DRAWN bone to burn from. Prefer it on anything whose collider is a
   *  proxy: that is where the nozzle you can see actually is. */
  bone?: string
  /** Which way it throws, m/s, same frame. Reach ≈ |jet| × life. */
  jet: [number, number, number]
  /** 0..1 this frame. Fire is never simply "on" — this is the channel that
   *  says how hard. */
  drive: ParticleEmitter['drive']
  ramp?: readonly number[]
  /** Sprite scale [birth, death]. Birth must exceed `|jet| / rate`, or
   *  neighbours are born too far apart to overlap and the plume beads. */
  size?: [number, number]
  life?: number
  rate?: number
  /** Additive, so this is "how much light", not "how solid". */
  opacity?: number
  /** `false` for the SECOND of a pair: two point lights a hand's width apart
   *  are one light at twice the cost. */
  light?: { color: number; range: number; intensity: number } | false
}

/** Warm, short-range, and bright enough to matter at night without flattening
 *  the mood grade. Its colour is the ramp's SECOND stop — lighting a courtyard
 *  with the white core reads as a floodlight. */
const FLAME_LIGHT = { color: 0xffb257, range: 7, intensity: 9 }

/**
 * Build a flame emitter. The defaults are the point: every one is a fire
 * default rather than the emitter's own smoke-shaped one.
 *
 * The four that are not obvious:
 *
 *  · `opacity` is very low because additive overlap ACCUMULATES — at any real
 *    density a higher value saturates to white whatever the ramp says.
 *  · `spread`/`turbulence` are high because a fast plume with low values is
 *    laminar, and a laminar plume reads as a painted bar.
 *  · `stretch` is mild. A strongly stretched teardrop reads as a repeated
 *    DART, and a recognisable repeated shape gives a particle system away
 *    faster than a blob does.
 *  · `flicker` is not decoration: a constant emission rate is the loudest tell
 *    of a particle system, and the eye reads steadiness as "decal".
 *
 * No `soft` (additive fire has no intersection seam to hide, so the depth
 * sample would buy nothing) and no `spin` (a stretched sprite's rotation
 * belongs to its velocity).
 */
export const flame = (s: FlameSpec): ParticleEmitter => {
  const ramp = s.ramp ?? FLAME
  return {
    offset: s.offset,
    bone: s.bone,
    jet: s.jet,
    drive: s.drive,
    rate: s.rate ?? 200,
    // Most of the emitter's motion, so the plume flies WITH the thing making
    // it rather than being left behind a particle at a time. Not all: the gas
    // decouples at once, and at 1 the flame reads as a rigid attachment.
    inherit: 0.75,
    // The single-tint fallback, which the ramp overrides everywhere. The
    // ramp's hottest stop, so a caller that strips the ramp still gets fire.
    color: ramp[0],
    ramp: [...ramp],
    size: s.size ?? [0.14, 0.55],
    life: s.life ?? 0.34,
    opacity: s.opacity ?? 0.1,
    emissive: true,
    texture: 'flame',
    stretch: 0.6,
    flicker: 0.35,
    light: s.light === false ? undefined : (s.light ?? FLAME_LIGHT),
    // Positive even on a downward jet: a flame's tail curls up once the thrust
    // in it is spent, and without it the plume is a rigid painted cone.
    buoyancy: 1.4,
    spread: 1.7,
    turbulence: 2.4,
    sizeJitter: 0.35,
  }
}
