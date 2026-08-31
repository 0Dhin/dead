import type { ParticleEmitter } from '@schizo/client/def'

/**
 * FIRE — the look, as data, and one builder that spends it.
 *
 * A shared content module (no `entity.ts`), so any folder may import it — the
 * `content/clips/` arrangement, for the same reason: this is a vocabulary, not
 * a thing. It is `.view.ts` because a colour is render domain, and the checker
 * classifies content by filename.
 *
 * ── WHY A RAMP IS THE WHOLE IDEA ──
 *
 * Fire does not read as fire because it is orange. It reads as fire because it
 * is a TEMPERATURE GRADIENT: white-hot where the fuel burns, yellow and orange
 * as it cools, deep red at the edge, then smoke. One plume, one gradient. The
 * emitter's `ramp` walks these stops over each particle's life, so a single
 * pooled sprite stream carries the whole gradient — where two emitters (a
 * bright short one, a grey long one) give you two clouds that drift apart,
 * because they are two clouds.
 *
 * ── AND WHY IT IS ADDITIVE ──
 *
 * `emissive: true` puts the sprites over the bloom threshold the post chain
 * reads (1.15, `view.ts`) and blends them additively, so overlapping particles
 * ACCUMULATE toward white at the core exactly the way flame does, and the
 * bloom does the glow for free. That is the one thing this game's frame already
 * had that a fire system needs and could not fake.
 *
 * ── WHAT THIS IS FOR ──
 *
 * The jetpack's thrusters are the first caller. It is written to be the second
 * and third too — a flamethrower, a burning barrel, a molotov, a muzzle bloom —
 * which is why the ramps are exported separately from the builder: a barrel
 * wants `FLAME` with different physics, not a jetpack with the rate turned
 * down.
 */

/**
 * The default blackbody-ish ramp: white-hot core → straw → orange → deep red →
 * a dark ember that reads as the smoke it becomes as opacity runs out.
 *
 * The last stop is deliberately NOT grey smoke. Additive blending has no dark:
 * a grey stop still ADDS light, so a "smoke" tail brightens the scene instead
 * of dirtying it. The tail goes dim-red and lets the opacity fade finish the
 * job; a plume that genuinely needs smoke wants a second, non-emissive emitter
 * with a longer life, which is a different look and should say so.
 */
export const FLAME: readonly number[] = [0xffe8c0, 0xd8913a, 0x8f4614, 0x431a07, 0x140702]

/** Hotter and shorter — a thruster or a muzzle, where the fuel is under
 *  pressure and most of what you see is the white core. */
export const FLAME_JET: readonly number[] = [0xfff2dc, 0xe8a24a, 0x9c4d16, 0x431a07, 0x120602]

/** Cooler and lazier — a burning barrel, a torch, anything at rest. Starts at
 *  straw rather than white: nothing at atmospheric pressure burns that hot. */
export const FLAME_LAZY: readonly number[] = [0xf0c073, 0xc47a2a, 0x77330e, 0x2e1005, 0x0e0401]

export interface FlameSpec {
  /** Where it burns — in the named `bone`'s frame when given, else the anchor
   *  part's body frame. */
  offset: [number, number, number]
  /** The DRAWN bone to burn from. Strongly preferred over a body offset on
   *  anything whose collider is a proxy: that is where the nozzle you can see
   *  actually is. */
  bone?: string
  /** Which way it throws, m/s, same frame. The jet IS the flame's direction and
   *  length: particles live `life` seconds, so reach ≈ |jet| × life. */
  jet: [number, number, number]
  /** 0..1 this frame — the caller's own predicate. Fire is never "on": it
   *  swells and dies, and this is the channel that says so. */
  drive: ParticleEmitter['drive']
  /** Ramp (default {@link FLAME}). */
  ramp?: readonly number[]
  /** Sprite scale [birth, death]. A jet flame GROWS as it cools and slows. */
  size?: [number, number]
  /** Seconds. With `jet`, this sets the plume's length as much as its life. */
  life?: number
  /** Particles/sec at full drive. */
  rate?: number
  /** Peak opacity. Additive, so this is "how much light", not "how solid". */
  opacity?: number
  /**
   * Cast light, or `false` for none.
   *
   * On by default, because a flame that does not light the ground reads as a
   * decal of a flame — it is the single biggest thing separating this from a
   * particle demo. Pass `false` for the SECOND of a pair: two point lights
   * sixteen centimetres apart are one light at twice the cost.
   */
  light?: { color: number; range: number; intensity: number } | false
}

/** A flame's own light: warm, short-range, and bright enough to matter at
 *  night without flattening the mood grade. Its colour is the ramp's second
 *  stop rather than the white core — the core is a highlight, and lighting a
 *  whole courtyard with it reads as a floodlight. */
const FLAME_LIGHT = { color: 0xffb257, range: 7, intensity: 9 }

/**
 * Build a flame emitter. Every default here is a fire default rather than the
 * emitter's own smoke-shaped ones — that is most of what this function is for.
 *
 * `buoyancy` is small and POSITIVE even on a downward jet: the tail of a flame
 * curls up once the thrust in it is spent, and without it a jetpack's plume
 * reads as a rigid painted cone. `turbulence` does the same job sideways;
 * `spin` keeps the billboards from stacking into a visible grid.
 *
 * NOT `soft: true`. The depth fade exists to stop smoke showing a hard seam
 * where it intersects the ground, and it costs a depth sample per fragment.
 * Additive fire has no seam to hide — it adds light on both sides of the
 * intersection — so it would be paying for nothing, on the effect most likely
 * to be filling the screen.
 *
 * `flicker` is not decoration either. A constant emission rate is the loudest
 * tell that fire is a particle system: real flame guts and surges, and the eye
 * reads steadiness as "decal" long before it can say why.
 */
export const flame = (s: FlameSpec): ParticleEmitter => ({
  offset: s.offset,
  bone: s.bone,
  jet: s.jet,
  drive: s.drive,
  // 110/s ≈ 1.8 particles per 60 Hz frame. The first pass ran 55 and the plume
  // read as a string of dots the moment the pack moved — sub-frame spawning and
  // `inherit` fixed the SPACING, and this is what fills it in. Cheap: the pool
  // is `rate × life × 1.3`, so a 0.26 s flame is ~37 sprites.
  rate: s.rate ?? 200,
  // Most of the emitter's motion, so the plume flies with the pack rather than
  // being left behind it a particle at a time. Not all of it — the gas
  // decouples almost at once, and at 1 the flame reads as a rigid attachment.
  inherit: 0.75,
  // `color` is the single-tint fallback and the ramp overrides it everywhere.
  // It is the ramp's hottest stop rather than a neutral, so a caller that
  // strips the ramp still gets fire rather than a white puff.
  color: (s.ramp ?? FLAME)[0],
  ramp: [...(s.ramp ?? FLAME)],
  // Wider at birth than the spacing between two particles, which is the other
  // half of "spaced apart": at 7 m/s and 110/s they are born 6.4 cm apart, so
  // a 0.11 sprite barely touched its neighbour. 0.2 overlaps properly, and
  // additive blending turns overlap into a continuous plume.
  size: s.size ?? [0.14, 0.55],
  life: s.life ?? 0.34,
  opacity: s.opacity ?? 0.10,
  emissive: true,
  // The teardrop, evaluated per fragment — no texture (ADR 0080). A DISC is
  // the wrong silhouette for fire at any density, and it is what makes a plume
  // read as a row of circles however tightly the particles are packed.
  texture: 'flame',
  // …and turned to lie along its own motion. This is the half that stops them
  // reading as separate objects: a stretched particle reaches its neighbour's
  // birthplace, so the plume closes up instead of beading. 2.6 is a 3.6:1
  // tongue at full pace, relaxing back to a disc as drag takes the tail.
  stretch: 0.6,
  flicker: 0.35,
  light: s.light === false ? undefined : (s.light ?? FLAME_LIGHT),
  buoyancy: 1.4,
  spread: 1.7,
  turbulence: 2.4,
  // No `spin`: a stretched sprite's rotation belongs to its velocity, and the
  // two are exclusive. The variety comes from `sizeJitter` and the ramp.
  sizeJitter: 0.35,
})
