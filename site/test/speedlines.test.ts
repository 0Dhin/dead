// The speed lines' INK and gates (ADR 0115) — the content half.
import { describe, expect, it } from 'vitest'
import { AnimFlags } from '@schizo/engine'
import { DEFAULT_PAWN_TUNING } from '@schizo/body'
import { CEL_INK, CEL_INK_FAINT, humanoidStrokes } from '../../content/fx/speedlines.view'
import * as tokens from '../../content/ui/tokens.view'
import pawnView from '../../content/pawn/view'

/** Chroma as max−min across RGB, 0..255 — `ui-tokens.test.ts`'s measure, so
 *  the marks are held to the same bar as the interface. */
function chroma(hex: number): number {
  const r = (hex >> 16) & 255
  const g = (hex >> 8) & 255
  const b = hex & 255
  return Math.max(r, g, b) - Math.min(r, g, b)
}

const hexOf = (css: string): number => parseInt(css.replace('#', ''), 16)

/**
 * COLD LIGHT reaches into the world (ADR 0115).
 *
 * `post.view.ts` runs a `selectiveSaturation` that drains the world and spares
 * RED so the only saturated thing on screen is the thing trying to kill you.
 * The interface is achromatic to protect that (`ui-tokens.test.ts`); a speed
 * line is a mark laid over the same frame, at the same moments a fight is
 * happening, so it is held to the same rule. This is exactly the kind of thing
 * that rots in a comment: somebody makes the marks "just slightly warm", it
 * looks fine in isolation, and the argument for the whole palette is gone.
 */
describe('the marks carry no hue', () => {
  it('keeps both inks neutral', () => {
    for (const [name, ink] of [
      ['CEL_INK', CEL_INK],
      ['CEL_INK_FAINT', CEL_INK_FAINT],
    ] as const) {
      expect(chroma(ink.color), `${name}.color`).toBeLessThanOrEqual(24)
      expect(chroma(ink.rim), `${name}.rim`).toBeLessThanOrEqual(26)
    }
  })

  /** The comment in `speedlines.view.ts` claims these ARE the UI's two values,
   *  duplicated as hex because a CSS string and a three colour cannot share a
   *  constant without a conversion pretending to be a coupling. This is the
   *  coupling: change the design language and it fails here. */
  it('is the interface\'s own ink and ground, to the byte', () => {
    expect(CEL_INK.color).toBe(hexOf(tokens.INK))
    expect(CEL_INK.rim).toBe(hexOf(tokens.GROUND))
  })
})

describe('the ink is a cel, not a shader', () => {
  it('steps its fade in whole levels', () => {
    // THE number. A smooth alpha ramp is the loudest possible tell that a
    // computer drew the mark; 3 is a cel. See StrokeInk.steps.
    expect(CEL_INK.steps).toBe(3)
    expect(CEL_INK_FAINT.steps).toBe(3)
  })

  it('never lays ink solid enough for a cluster to blow out', () => {
    // Alpha-blended, not additive — but ink still accumulates where strokes
    // cross, and at a sprint's density four marks at 0.8 are a white patch.
    for (const ink of [CEL_INK, CEL_INK_FAINT]) {
      expect(ink.alpha).toBeGreaterThan(0)
      expect(ink.alpha).toBeLessThan(0.6)
      expect(ink.core!).toBeGreaterThan(0)
      expect(ink.core!).toBeLessThan(1)
    }
  })

  it('draws the background weight fainter than the body\'s own marks', () => {
    expect(CEL_INK_FAINT.alpha).toBeLessThan(CEL_INK.alpha)
  })
})

/**
 * The gates are set against the pawn's OWN tuning rather than by eye, and that
 * is the whole discipline of the effect: a stylisation that fires during
 * ordinary movement is not a stylisation, it is a filter. If somebody retunes
 * the pawn's speeds, these have to move with them — which is what this fails
 * to say.
 */
describe('the gates sit against the body that has to clear them', () => {
  const S = humanoidStrokes()

  it('leaves a run clean and lets a sprint through', () => {
    expect(S.wake!.gate).toBeGreaterThan(DEFAULT_PAWN_TUNING.RUN_SPEED)
    expect(S.wake!.gate).toBeLessThan(DEFAULT_PAWN_TUNING.SPRINT_SPEED)
  })

  /** Full is left ABOVE sprinting on purpose, so the top of the range belongs
   *  to the things that are genuinely faster than running — a long fall, a
   *  jetpack — and flat-out on foot is not already maxed. */
  it('keeps headroom above a sprint', () => {
    expect(S.wake!.full).toBeGreaterThan(DEFAULT_PAWN_TUNING.SPRINT_SPEED)
  })

  it('has a band, not a step, in every family', () => {
    expect(S.limbs!.full).toBeGreaterThan(S.limbs!.gate)
    expect(S.wake!.full).toBeGreaterThan(S.wake!.gate)
  })
})

describe('the composition', () => {
  const S = humanoidStrokes()

  /** Restraint is the decision. Four limb marks a stride is a bicycle of ink
   *  under a person; the hands are where the gesture is. */
  it('trails two bones, and they are the hands', () => {
    expect(S.limbs!.bones).toEqual(['handL', 'handR'])
  })

  /** The background family must not compete with the body's own marks. The
   *  moment it does, the composition is noise. */
  it('draws the wake thinner than a limb', () => {
    expect(S.wake!.width).toBeLessThan(S.limbs!.width * 0.5)
  })

  /** A mark drawn THROUGH the silhouette reads as a scar. The pawn capsule is
   *  ~0.3 m across, so the scatter has to start outside it. */
  it('scatters the wake clear of the body', () => {
    expect(S.wake!.spread).toBeGreaterThan(0.6)
  })

  /** An inker's rule: a motion line does not touch the thing it belongs to. */
  it('holds the limb marks off the hand', () => {
    expect(S.limbs!.gap).toBeGreaterThan(0.05)
  })

  /** Neither end of `travel` works — see the numbers' comment. At 1 a sprint
   *  buries the arm swing under 11 m/s of travel; at 0 the arc is a logo
   *  pinned to the chest. */
  it('keeps some of the travel and some of the arc', () => {
    expect(S.limbs!.travel).toBeGreaterThan(0.15)
    expect(S.limbs!.travel).toBeLessThan(0.75)
  })

  /** Every mark on a body shares one cel. 12 Hz is action shot on twos; past
   *  ~18 the marks stop being drawings and become a swept surface. */
  it('steps at a rate that reads as drawing', () => {
    expect(S.rate).toBeGreaterThanOrEqual(8)
    expect(S.rate).toBeLessThanOrEqual(16)
  })

  /** Punctuation is punctuation. A burst that outlives its moment is a
   *  starburst decal stuck to the character. */
  it('fires every burst and lets none of them linger', () => {
    const moments = Object.keys(S.bursts!)
    expect(moments.sort()).toEqual(['land', 'pivot', 'skid', 'takeoff', 'wall'])
    for (const [name, b] of Object.entries(S.bursts!)) {
      expect(b!.life, `${name} lingers`).toBeLessThan(0.25)
      expect(b!.inner, `${name} sprays from inside the body`).toBeGreaterThan(0.3)
    }
  })

  /** The times NOT to draw are as much of the design as the times to: aiming
   *  is the one thing done with this body that is a READ rather than a move. */
  it('goes quiet down the sights', () => {
    expect(S.quiet! & AnimFlags.AIM).toBe(AnimFlags.AIM)
  })

  it('scales every length with the body it is drawn on', () => {
    const big = humanoidStrokes(2)
    expect(big.limbs!.width).toBeCloseTo(S.limbs!.width * 2, 6)
    expect(big.wake!.length).toBeCloseTo(S.wake!.length * 2, 6)
    // …but not the SPEEDS or the clocks: a giant's arm still swings in
    // seconds, and a cel step is a cel step at any size.
    expect(big.limbs!.gate).toBe(S.limbs!.gate)
    expect(big.rate).toBe(S.rate)
    expect(big.limbs!.life).toBe(S.limbs!.life)
  })
})

/** These marks say "this is YOU, and you are moving". Said about forty bodies
 *  at once they stop meaning anything — so the pawn carries them and nothing
 *  else in the kit does. */
describe('who wears them', () => {
  it('is the pawn', () => {
    expect(pawnView.speedLines).toBeDefined()
    expect(pawnView.speedLines!.limbs!.bones).toEqual(['handL', 'handR'])
  })
})
