import { describe, expect, it } from 'vitest'
import { DEFAULT_PAWN_TUNING as T } from '@schizo/body'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import type { PoseClipCtx } from '@schizo/client/def'

/**
 * THE PAWN IN THE AIR — the two invariants the airborne lane rests on.
 *
 * Both were broken by the same assumption, and a jetpack is what found it: the
 * ascent clip's phase is `vy` measured against the pawn's own JUMP_VELOCITY, so
 * it is honest for exactly one way of leaving the ground. Thrust cuts at up to
 * THRUST_MAX_UP — twice a jump — and the map ran off the front of the clip into
 * the wind-up gather that ADR 0083 moved to the GROUND. The legs re-gathered in
 * mid-air and kicked out of it: the double pump.
 *
 * So the two things pinned here are the general repairs, not the jetpack
 * (ADR 0085): an airborne body can never reach the ground gather at any launch
 * speed, and a DECLARED FALL never draws the leap's ascent at all — the ascent
 * half of the argument ADR 0078 made about a fall's descent.
 */

type Angles = Record<string, Partial<{ x: number; y: number; z: number }>>

/** Typed as the real `PoseClipCtx` so a field added to the contract fails here
 *  once rather than at every call (the `pawn-landing` fixture's reasoning). */
const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
  phase: 1.0, idleT: 0, runFrac: 0, speed: 0, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0,
  // Far enough off the deck that the landing brace never opens — these are
  // tests about the flight, and the brace is the landing's.
  groundDist: 60, mode: 'air', vy: 0, accel: 0, accelY: 0,
  reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0,
  landT: 99, landSev: 0, id: 3, posture: null, turn: 0, lead: 0, state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0, ...o,
})

const pose = (o: Partial<PoseClipCtx>): Angles => {
  const t: Angles = {}
  pawnPoseClip.apply(t, ctx(o))
  return t
}

/** The four leg channels the pump was visible in. */
const LEGS = ['thighL', 'shinL', 'thighR', 'shinR'] as const

const legsOf = (t: Angles): number[] => LEGS.map((b) => t[b]?.x ?? 0)

describe('no airborne body reaches the GROUND gather (ADR 0083)', () => {
  it('holds the kick above the jump\'s own speed instead of playing backwards', () => {
    // Everything the air painter reads other than the ascent phase is already
    // saturated by JUMP_VELOCITY on the way up, so a floored phase makes every
    // faster launch draw exactly what a jump's first frame draws. Asserted as
    // that equality rather than as an angle: it pins the FLOOR, not a pose.
    const atJump = pose({ vy: T.JUMP_VELOCITY })
    for (const vy of [T.JUMP_VELOCITY + 0.01, 8, T.THRUST_MAX_UP, 25]) {
      const faster = pose({ vy })
      expect(Object.keys(faster).sort(), `vy ${vy}`).toEqual(Object.keys(atJump).sort())
      for (const [bone, e] of Object.entries(faster)) expect(e, `${bone} at vy ${vy}`).toEqual(atJump[bone])
    }
  })

  it('keeps the HIP out of the gather at every launch speed', () => {
    // The hip is the fingerprint, not the knee: the airborne tuck bends a knee
    // further (−125°) than the gather does (−98°), so only the hip tells the
    // two apart. The gather carries it 66° up (1.15 rad) — a body pulling its
    // knees to its chest — against 24° (0.42) at the deepest of an honest rise.
    for (let vy = 0; vy <= 30; vy += 0.25) {
      expect(pose({ vy }).thighL?.x ?? 0, `hip at vy ${vy}`).toBeLessThan(0.9)
      expect(pose({ mode: 'fall', vy }).thighL?.x ?? 0, `hip falling at vy ${vy}`).toBeLessThan(0.9)
    }
  })
})

describe('a declared FALL has no leap behind it (ADR 0078)', () => {
  it('draws the falling body while it is still going UP — a thrust cut is not a takeoff', () => {
    // The jetpack's arc after the cut coasts upward for the better part of a
    // second. The pose it holds there is the fall's, and it is the same pose at
    // every point of that coast: nothing about a spent thrust is a push-off.
    const atApex = pose({ mode: 'fall', vy: 0 })
    for (const vy of [1, 5, T.THRUST_MAX_UP]) {
      const rising = pose({ mode: 'fall', vy })
      for (const [bone, e] of Object.entries(rising)) expect(e, `${bone} at vy ${vy}`).toEqual(atApex[bone])
    }
  })

  it('and a leap still gets its ascent — the gate is the declaration, not the speed', () => {
    // The guard against fixing the fall by flattening the jump: at the same
    // upward speed, an ordinary leap draws a visibly different pose.
    const leap = pose({ mode: 'air', vy: 4 })
    const fall = pose({ mode: 'fall', vy: 4 })
    const apart = LEGS.some((b) => Math.abs((leap[b]?.x ?? 0) - (fall[b]?.x ?? 0)) > 0.1)
    expect(apart, 'the leap and the fall pose the legs differently').toBe(true)
  })

  it('moves the legs ONE way through a whole thrust-cut arc — no pump', () => {
    // The defect, stated as what an eye actually saw: the legs changed
    // direction twice on the way up. Walked as a real ballistic arc (the cut at
    // full climb, then gravity), every leg channel must travel in one direction
    // for the whole flight — the fold into the fall and the unfold into the
    // dive are one continuous motion, not a pump.
    const DEAD = 0.02 // rad (~1°) — ignore the noise floor of a crossfade
    let vy = T.THRUST_MAX_UP
    let prev = legsOf(pose({ mode: 'fall', vy }))
    const dir = LEGS.map(() => 0)
    const reversals = LEGS.map(() => 0)
    for (let i = 0; i < 90; i++) {
      vy -= 9.81 / 30
      const now = legsOf(pose({ mode: 'fall', vy }))
      now.forEach((v, j) => {
        const d = v - prev[j]!
        if (Math.abs(d) < DEAD) return
        const s = d > 0 ? 1 : -1
        if (dir[j] !== 0 && s !== dir[j]) reversals[j]!++
        dir[j] = s
        prev[j] = v
      })
    }
    LEGS.forEach((b, j) => expect(reversals[j], `${b} direction changes`).toBe(0))
  })
})
