import { describe, expect, it } from 'vitest'
import { qFromYawPitch, qRotate, type V3 } from '@schizo/engine'
import {
  AimAssist,
  CONE_MAX,
  CONE_MIN,
  SLOW_MIN,
  aimError,
  assistFalloff,
  assistSlowdown,
  coneFor,
  pullFraction,
  type AssistCandidate,
} from '../src/input/aim-assist'

/**
 * Aim assist (ADR 0014's constraint, `input/aim-assist.ts`).
 *
 * The feature is easy to write and easy to ship broken, and the broken
 * versions all pass a naive test: an assist that pulls while the stick is at
 * rest still "assists", an assist with no hysteresis still "picks the nearest
 * target", and an assist that overshoots still "converges" on average. Every
 * test here is aimed at one of those.
 */

const ORIGIN: V3 = [0, 0, 0]
/** Looking down -Z, which is this engine's forward (`qRotate(q, [0,0,-1])`). */
const FWD: V3 = [0, 0, -1]

/** A humanoid's bounding radius (`geomBoundRadius` of a pawn capsule). */
const BODY_R = 1.2
/** A candidate `deg` degrees to the RIGHT of forward, at 10 m. */
const at = (id: number, deg: number, dist = 10): AssistCandidate => {
  const r = (deg * Math.PI) / 180
  return { id, point: [Math.sin(r) * dist, 0, -Math.cos(r) * dist], radius: BODY_R }
}
/** The cone every default-distance candidate above is judged against. */
const CONE = coneFor(10, BODY_R)
/** …in degrees, so a test can place a candidate just outside it. */
const CONE_DEG = (CONE * 180) / Math.PI

const lockedOn = (a: AimAssist): number | null => a.debug()?.id ?? null

describe('the falloff and the two techniques', () => {
  it('is 1 dead on target and 0 at the cone edge', () => {
    expect(assistFalloff(0, CONE)).toBeCloseTo(1)
    expect(assistFalloff(CONE, CONE)).toBe(0)
    expect(assistFalloff(CONE * 2, CONE)).toBe(0)
    // …and monotone in between, or the assist strengthens as you look away.
    let prev = 1.1
    for (let i = 0; i <= 10; i++) {
      const f = assistFalloff((CONE * i) / 10, CONE)
      expect(f).toBeLessThanOrEqual(prev)
      prev = f
    }
  })

  it('never speeds the look UP, and never stops it dead', () => {
    // Both ends matter. A scale over 1 would be an accelerator; a scale of 0
    // is a reticle the player cannot move off a target, which is the classic
    // way sticky aim ships broken — you become unable to switch targets.
    for (const s of [0, 0.5, 1]) {
      for (let e = 0; e <= CONE * 1.5; e += CONE / 12) {
        const scale = assistSlowdown(assistFalloff(e, CONE), s)
        expect(scale).toBeLessThanOrEqual(1)
        expect(scale).toBeGreaterThanOrEqual(SLOW_MIN)
      }
    }
  })

  it('slows most on target and not at all off it', () => {
    expect(assistSlowdown(assistFalloff(0, CONE), 1)).toBeCloseTo(SLOW_MIN)
    expect(assistSlowdown(assistFalloff(CONE, CONE), 1)).toBe(1)
    // Strength 0 is off, exactly as rumble intensity 0 is silent.
    expect(assistSlowdown(assistFalloff(0, CONE), 0)).toBe(1)
  })

  it('CANNOT overshoot, at any frame rate', () => {
    // The property that makes the pull proportional rather than a fixed rate.
    // A fixed rate has to be tuned against dt and oscillates around the target
    // when a frame runs long — and a long frame is exactly what a horde does.
    // Expressed on the FRACTION, because a fraction that never exceeds 1 is
    // the same statement for every error there could be.
    for (const dt of [1 / 144, 1 / 60, 1 / 20, 0.25, 10]) {
      const k = pullFraction(1, 1, 1, dt)
      expect(k).toBeGreaterThanOrEqual(0)
      expect(k, `dt ${dt} overshot`).toBeLessThanOrEqual(1)
    }
  })
})

describe('the stick gate — the property the feature lives on', () => {
  it('pulls NOTHING while the stick is at rest', () => {
    // An assist that moves the reticle on its own is not an assist, it is the
    // game playing itself, and it is the single most common complaint about
    // the feature. `stick` gates it at every level: the pure function, and the
    // class.
    expect(pullFraction(1, 1, 0, 1 / 60)).toBe(0)

    const a = new AimAssist()
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 2)], share: 1 })
    expect(lockedOn(a), 'precondition: it did lock on').toBe(1)
    expect(a.pull(0, 1 / 60, 0, 0), 'a resting stick must move nothing').toEqual([0, 0])
    // …and the same target with the stick moving does pull, so the assertion
    // above is not passing because the assist is simply inert.
    const [dy] = a.pull(1, 1 / 60, 0, 0)
    expect(Math.abs(dy)).toBeGreaterThan(0)
  })

  it('is ONE definition — the class pulls exactly what the pure core says', () => {
    // There were briefly THREE spellings of this expression: `pullFraction`,
    // an `assistPull` that multiplied it by the error, and a third copy
    // written inline in `AimAssist.pull`. Two of them were reachable only from
    // a test, so the tested code and the shipped code were free to drift.
    // One definition now, and this is what says so.
    const a = new AimAssist()
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 3)], share: 1 })
    const err = a.debug()!.error
    const expected = err * pullFraction(assistFalloff(err, CONE), a.tuning.strength, 1, 1 / 60)
    // The class applies the same fraction to a wrapped yaw; from a look angle
    // of 0 the wrap is a no-op, so the magnitudes must match exactly.
    expect(Math.abs(a.pull(1, 1 / 60, 0, 0)[0])).toBeCloseTo(expected, 12)
  })

  it('scales with how hard the stick is pushed', () => {
    const a = new AimAssist()
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 3)], share: 1 })
    const soft = Math.abs(a.pull(0.25, 1 / 60, 0, 0)[0])
    const hard = Math.abs(a.pull(1, 1 / 60, 0, 0)[0])
    expect(hard).toBeGreaterThan(soft)
  })
})

describe('the cone is an angular SIZE, not an angle', () => {
  it('widens as a body gets closer, and is bounded at both ends', () => {
    // The correction that made the feature helpful. A fixed half-angle covers
    // eight body-widths at 25 m and barely one at 4 m — most generous where it
    // is least needed, tightest in the knife fight this game is made of.
    expect(coneFor(4, BODY_R)).toBeGreaterThan(coneFor(20, BODY_R))
    expect(coneFor(20, BODY_R)).toBeGreaterThan(coneFor(40, BODY_R))
    // Bounded, because the raw term goes as 1/distance: unbounded it is a
    // soft lock-on at point blank and unusable at range.
    expect(coneFor(0.2, BODY_R), 'point blank must not explode').toBe(CONE_MAX)
    expect(coneFor(500, BODY_R), 'a distant body must stay assistable').toBe(CONE_MIN)
  })

  it('gives a bigger body a bigger cone at the same distance', () => {
    // Morph scales the spawned geometry (ADR 0007), so a giant carries its own
    // radius here for free and is easier to help with than a small one —
    // which is both fair and what a player expects.
    expect(coneFor(10, BODY_R * 1.8)).toBeGreaterThan(coneFor(10, BODY_R))
  })

  it('prefers the body in your face over one further off that is nearer the crosshair', () => {
    // What the normalization buys, and it came free. Ranking by `error / cone`
    // means a body 8° off-axis at 3 m beats one 3° off-axis at 25 m — the near
    // one wins despite being further from the crosshair in absolute terms.
    // Right twice over: it is the one you can see, and the one your bullet
    // reaches first.
    const a = new AimAssist()
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 8, 3), at(2, 3, 25)], share: 1 })
    expect(lockedOn(a)).toBe(1)
  })
})

describe('target selection in a crowd', () => {
  it('takes the one nearest the crosshair and ignores what is outside the cone', () => {
    const a = new AimAssist()
    const outside = CONE_DEG * 1.5
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 5), at(2, 1), at(3, outside)], share: 1 })
    expect(lockedOn(a)).toBe(2)
  })

  it('locks onto nothing when the cone is empty', () => {
    const a = new AimAssist()
    const outside = CONE_DEG * 1.2
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, outside)], share: 1 })
    expect(lockedOn(a)).toBe(null)
    expect(a.slowdown(), 'no target means the look is untouched').toBe(1)
    expect(a.pull(1, 1 / 60, 0, 0)).toEqual([0, 0])
  })

  it('does not hand the lock around a shuffling crowd', () => {
    // THE ONE THIS GAME NEEDS. Forty bodies inside the cone, several within a
    // fraction of a degree, re-sorting every frame as they shuffle. Without
    // hysteresis the winner changes constantly and the pull tears the reticle
    // between them — and it only shows up in a crowd, which is to say never
    // while testing and always while playing.
    const a = new AimAssist()
    const held = at(7, 2.0)
    const rival = at(8, 1.95) // very slightly better, every frame
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [held, rival], share: 1 })
    const first = lockedOn(a)
    for (let i = 0; i < 30; i++) {
      // Order flips each frame, as a Map iteration over a live crowd would.
      a.refresh({
        origin: ORIGIN,
        dir: FWD,
        candidates: i % 2 === 0 ? [held, rival] : [rival, held],
        share: 1,
      })
      expect(lockedOn(a), `swapped target on frame ${i}`).toBe(first)
    }
  })

  it('…but still yields to a clearly better target', () => {
    // Stickiness that never lets go is a lock-on, not an assist: swinging onto
    // the zombie actually in your face must take the lock off the one behind.
    const a = new AimAssist()
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 6)], share: 1 })
    expect(lockedOn(a)).toBe(1)
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 6), at(2, 0.2)], share: 1 })
    expect(lockedOn(a)).toBe(2)
  })

  it('asks about line of sight ONCE, for the winner only', () => {
    // A raycast per candidate is the per-body wasm cost the sim spent two
    // phases of docs/horde.md removing; re-introducing it on the render thread
    // at horde scale would be the same mistake facing the other way.
    const a = new AimAssist()
    let calls = 0
    a.refresh({
      origin: ORIGIN,
      dir: FWD,
      candidates: [at(1, 5), at(2, 1), at(3, 3)],
      share: 1,
      los: () => (calls++, true),
    })
    expect(calls).toBe(1)
    expect(lockedOn(a)).toBe(2)
  })

  it('drops a target behind a wall', () => {
    const a = new AimAssist()
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 1)], share: 1, los: () => false })
    expect(lockedOn(a)).toBe(null)
  })
})

describe('the three ways it must stay silent', () => {
  const only = (a: AimAssist): void => {
    expect(lockedOn(a)).toBe(null)
    expect(a.slowdown()).toBe(1)
    expect(a.pull(1, 1 / 60, 0, 0)).toEqual([0, 0])
  }

  it('is off when the setting is off', () => {
    const a = new AimAssist()
    a.tuning.enabled = false
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 0)], share: 1 })
    only(a)
  })

  it('is off at zero strength — the slider bottoming out IS the toggle', () => {
    const a = new AimAssist()
    a.tuning.strength = 0
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 0)], share: 1 })
    only(a)
  })

  it('is off with no weapon out', () => {
    // Otherwise the reticle tugs at bodies while the player is just walking
    // around, which in a game where you are constantly surrounded would be
    // felt as the camera being possessed.
    const a = new AimAssist()
    a.refresh({ origin: ORIGIN, dir: FWD, candidates: [at(1, 0)], share: 0 })
    only(a)
  })

  it('helps less from the hip than down the sights', () => {
    const ads = new AimAssist()
    const hip = new AimAssist()
    const c = [at(1, 2)]
    ads.refresh({ origin: ORIGIN, dir: FWD, candidates: c, share: 1 })
    hip.refresh({ origin: ORIGIN, dir: FWD, candidates: c, share: 0.6 })
    expect(hip.slowdown()).toBeGreaterThan(ads.slowdown())
    expect(Math.abs(hip.pull(1, 1 / 60, 0, 0)[0])).toBeLessThan(Math.abs(ads.pull(1, 1 / 60, 0, 0)[0]))
  })
})

describe('the angles it resolves', () => {
  it('measures the error from the look direction, not from a distance', () => {
    // Two bodies at very different ranges on the SAME bearing are equally
    // on-target; an assist that scored by distance would prefer the near one
    // and swing the reticle down at the floor as it closed.
    expect(aimError(ORIGIN, FWD, at(1, 3, 5).point)).toBeCloseTo(aimError(ORIGIN, FWD, at(1, 3, 30).point))
  })

  it('takes the short way round the yaw seam', () => {
    // A target across the -pi/pi boundary chased the long way is a reticle
    // that spins all the way round. The look accumulator is wrapped to
    // [-pi, pi] at the source, so the seam is reachable in ordinary play.
    const a = new AimAssist()
    // Looking just past -pi (i.e. behind), with a target just the other side.
    const dir: V3 = [Math.sin(Math.PI - 0.01), 0, -Math.cos(Math.PI - 0.01)]
    a.refresh({
      origin: ORIGIN,
      dir,
      candidates: [
        { id: 1, point: [Math.sin(-Math.PI + 0.01) * 10, 0, -Math.cos(-Math.PI + 0.01) * 10], radius: BODY_R },
      ],
      share: 1,
    })
    expect(lockedOn(a), 'precondition: the target is inside the cone').toBe(1)
    const [dYaw] = a.pull(1, 1, Math.PI - 0.01, 0)
    expect(Math.abs(dYaw), 'went the long way round').toBeLessThan(0.1)
  })

  it('converges without oscillating when driven frame after frame', () => {
    // The integration test for the pull: run it like a real frame loop and the
    // assist's OWN error must fall monotonically to ~0 and stay there.
    //
    // Read the error off `debug()` rather than comparing yaw against a number
    // this file computed: the first version of this test hand-rolled a look
    // basis with the opposite yaw sign to the engine's, so it measured the
    // reticle converging while asserting it diverged. Driving the real
    // `qFromYawPitch` keeps the test honest about the convention under test.
    const a = new AimAssist()
    let yaw = 0
    let prev = Infinity
    for (let i = 0; i < 120; i++) {
      a.refresh({
        origin: ORIGIN,
        dir: qRotate(qFromYawPitch(yaw, 0), [0, 0, -1]),
        candidates: [at(1, 4)],
        share: 1,
      })
      const err = a.debug()?.error ?? Infinity
      expect(err, `error grew on frame ${i}`).toBeLessThanOrEqual(prev + 1e-9)
      prev = err
      yaw += a.pull(1, 1 / 60, yaw, 0)[0]
    }
    expect(prev, 'never actually converged').toBeLessThan(0.005)
  })
})
