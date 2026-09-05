import { describe, expect, it } from 'vitest'
import type { PoseClipCtx } from '@schizo/client/def'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import { PUSH_PER_GAIT } from '../../content/pawn/chair-clips.view'

/** `phase` radians in one full push cycle — the clip divides the rig's
 *  distance-driven phase down by its own pushes-per-gait, so this is the
 *  window a single stroke occupies. Derived from the clip's own constant
 *  rather than copied, or the samples below drift the day it is re-tuned. */
const CYCLE = (Math.PI * 2) / PUSH_PER_GAIT

/**
 * THE WHEELCHAIR PUSH, as a POLICY (ADR 0095) — `content/pawn/chair-clips.view.ts`
 * through the pawn's `PoseClipSource.seated` lane.
 *
 * The same shape as `pawn-gait.test.ts`: drive the real clip source with a
 * synthetic `PoseClipCtx` and assert what it OWNS and when, rather than
 * snapshotting frames of authored motion that a re-tune would churn.
 *
 * The first assertion is the load-bearing one. `seated` is a new framework
 * hook and every other seat in the game must be exactly as still as it was
 * before it existed — a truck driver's hands are on a wheel and do not move.
 */

type Angles = Record<string, Partial<{ x: number; y: number; z: number }>>

/** Typed as the real `PoseClipCtx` rather than re-listing its fields: a field
 *  added to the contract then fails HERE, once, instead of at every call. */
const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
  phase: 0, idleT: 0, runFrac: 0, speed: 2, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0, groundDist: 1,
  reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0,
  mode: 'ground', vy: 0, accel: 0.4, accelY: 0, landT: 99, landSev: 0, id: 3, lead: 0, state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0,
  posture: 'wheelchair', turn: 0, ...o,
})

/** The pose the seated lane writes, from an empty start. */
const posed = (o: Partial<PoseClipCtx> = {}): Angles => {
  const t: Angles = {}
  pawnPoseClip.seated!(t, ctx(o))
  return t
}

/** How far a bone's channel travels across one full cycle of the push. */
const sweep = (bone: string, ch: 'x' | 'z', o: Partial<PoseClipCtx> = {}): number => {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < 40; i++) {
    // `phase` is the rig's distance-driven cycle in radians; the clip divides
    // it down by its own pushes-per-gait, so a wide sweep covers several.
    const v = posed({ ...o, phase: (i / 40) * CYCLE })[bone]?.[ch]
    if (v === undefined) continue
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  return hi - lo
}

describe('the seated lane', () => {
  it('leaves EVERY other seat exactly as still as it was', () => {
    // The whole additive claim in one assert: the hook exists, the pawn
    // declares it, and a truck cab or a truck bed comes back untouched — so
    // those seats are their static posture, byte for byte as before.
    for (const posture of ['chair', 'ledge', 'saddle', null] as const) {
      const t: Angles = {}
      pawnPoseClip.seated!(t, ctx({ posture }))
      expect(Object.keys(t), `posture ${String(posture)}`).toEqual([])
    }
  })

  it('does nothing while the chair is stopped — the posture already sits there', () => {
    // WHEELCHAIR_SIT puts the hands on the rims; a parked rider is that pose
    // and no more. Only a rolling chair has arms to animate.
    expect(Object.keys(posed({ speed: 0, accel: 0 }))).toEqual([])
  })
})

describe('the push cycle', () => {
  it('sweeps both arms through a real stroke', () => {
    // Shoulder and elbow both travel: the hand goes back and down the rim
    // while the elbow opens out, which is the stroke. A pose that only
    // rotated the shoulder would read as a swinging arm, not a push.
    expect(sweep('armL', 'x')).toBeGreaterThan(0.2)
    expect(sweep('armR', 'x')).toBeGreaterThan(0.2)
    expect(sweep('foreArmL', 'x')).toBeGreaterThan(0.3)
  })

  it('extends the elbow through the push and flexes it LATE in the recovery', () => {
    // The semicircular pattern, which is the efficient one and the one that
    // reads as somebody who knows what they are doing: the hand drops BELOW
    // the rim with the arm still extended and only folds up at the end, to
    // come over the top for the next catch. An arc pattern would flex
    // immediately and the hand would retrace the rim backwards.
    const elbow = (p: number): number => posed({ phase: CYCLE * p }).foreArmL!.x!
    const catchE = elbow(0.02)
    const releaseE = elbow(0.32)
    const lowE = elbow(0.55)
    const nearCatch = elbow(0.95)
    expect(catchE).toBeGreaterThan(releaseE) // the push OPENS the elbow
    expect(lowE).toBeLessThan(releaseE + 0.1) // still extended under the rim
    expect(nearCatch).toBeGreaterThan(lowE + 0.3) // and folds up at the end
  })

  it('leans the trunk into the catch and comes upright out of it', () => {
    const chest = (p: number): number => posed({ phase: CYCLE * p }).chest!.x!
    // Trunk flexion at the catch, extension through the push — where most of
    // the EFFORT reads from any distance.
    expect(chest(0.02)).toBeGreaterThan(chest(0.32))
  })

  it('works harder when the chair is being accelerated', () => {
    // `accel` is the effort axis (ADR 0081): a wheelchair is only ever
    // accelerated by a hand on a rim, so it IS the stroke, with no flag and
    // nothing on the wire. A coasting chair's hands ride their rims.
    const hard = Math.abs(posed({ accel: 1.2, phase: 3 }).armL!.x!)
    const coast = Math.abs(posed({ accel: -0.15, phase: 3 }).armL!.x!)
    expect(hard).toBeGreaterThan(coast)
  })
})

describe('the two hands do different jobs', () => {
  it('a turn stands the INSIDE hand down', () => {
    // Positive `turn` is a left turn (the rig's own bank convention), so the
    // left hand stops pushing and rides its rim while the right keeps
    // stroking. The chair is doing the same thing in the sim — this is the
    // body agreeing with it.
    const straightL = Math.abs(posed({ phase: 3, turn: 0 }).armL!.x!)
    const turningL = Math.abs(posed({ phase: 3, turn: 1.6 }).armL!.x!)
    const turningR = Math.abs(posed({ phase: 3, turn: 1.6 }).armR!.x!)
    expect(turningL).toBeLessThan(straightL)
    expect(turningR).toBeGreaterThan(turningL)
  })

  it('rolls the trunk into the turn', () => {
    expect(posed({ phase: 3, turn: 1.6 }).chest!.z!).toBeGreaterThan(0.05)
    expect(posed({ phase: 3, turn: -1.6 }).chest!.z!).toBeLessThan(-0.05)
  })
})

describe('braking', () => {
  it('clamps both palms on the rims instead of finishing a stroke', () => {
    // Checked before the cycle, because a body hauling itself to a stop is
    // not mid-stroke and must not be blended halfway into one. Well past the
    // 0.21 m/s² of rolling resistance, so an ordinary coast never trips it.
    const brake = posed({ accel: -2.5, speed: 2 })
    // Both arms land on the same pose, which a stroke never does…
    expect(brake.armL!.x!).toBeCloseTo(brake.armR!.x!, 2)
    // …and the wrists grip.
    expect(brake.handL!.x!).toBeGreaterThan(0.15)
    // A coast at rolling resistance is NOT a brake.
    const coast = posed({ accel: -0.21, speed: 2 })
    expect(Math.abs(coast.armL!.x! - coast.armR!.x!)).toBeLessThan(0.01)
    expect(coast.handL!.x!).toBeLessThan(0.15)
  })
})
