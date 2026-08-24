import { describe, expect, it } from 'vitest'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'

/**
 * THE PAWN'S AUTHORED STANCES — walk, run, crouch, hover.
 *
 * The sibling of `pawn-landing.test.ts`: that file pins the pawn's REACTIONS
 * (a jump and a landing, each on a physical envelope), this one its
 * LOCOMOTION. The interesting failures here are not "does a clip play" — they
 * are the three that look like art problems and are really policy:
 *
 *  · a walk cycle ARGUING WITH A GUN, because a held weapon is seated in the
 *    chest frame and an authored torso rotation swings it
 *  · a clip driven so far past its authored rate that it reads as a sped-up
 *    walk rather than a run
 *  · a stance still playing in a state that owns its own pose
 */

type Angles = Record<string, Partial<{ x: number; y: number; z: number }>>
const angles = (): Angles => ({})

type Mode = 'ground' | 'air' | 'hover'
const ctx = (
  o: Partial<{
    phase: number; idleT: number; runFrac: number; speed: number
    crouch: number; wield: number; mode: Mode; vy: number; landT: number; landSev: number; id: number
  }> = {},
) => ({
  phase: 1.0, idleT: 0, runFrac: 0, speed: 0, crouch: 0, wield: 0,
  mode: 'ground' as Mode, vy: 0, landT: 99, landSev: 0, id: 3, ...o,
})

/**
 * How much of a bone the clips took, 0..1.
 *
 * By INFLUENCE rather than by pose: seed the same bone with two values and the
 * gap between the results is exactly `1 − authority`, whatever the clip happens
 * to be sampling at that phase. That keeps these assertions about POLICY — who
 * owns the torso and how much — instead of pinning frames of authored motion,
 * which would have to be re-baselined every time a clip is re-baked.
 */
const authority = (o: Parameters<typeof ctx>[0], bone = 'chest'): number => {
  const run = (seed: number): number => {
    const t = angles()
    t[bone] = { x: seed }
    pawnPoseClip.apply(t, ctx(o))
    return t[bone]!.x!
  }
  return 1 - (run(1) - run(0))
}

describe('the walk and the run', () => {
  it('says nothing while the body is standing still', () => {
    // The procedural idle owns a standing pawn — breathing, contrapposto weight
    // shifts and three kinds of idle break, none of which a locomotion clip has.
    const t = angles()
    pawnPoseClip.apply(t, ctx({ speed: 0.1 }))
    expect(Object.keys(t).length).toBe(0)
  })

  it('crosses from the walk to the run on SPEED, not on runFrac', () => {
    // `runFrac` is pinned at 0 for everything below the rig's WALK_REF (2.5 m/s)
    // and the entire walk band lives down there, so it cannot express this
    // crossover at all. The axis has to be the one the decision is about: a
    // clip's authored speed, which is a fact in m/s.
    const slow = angles()
    pawnPoseClip.apply(slow, ctx({ speed: 1 }))
    const fast = angles()
    pawnPoseClip.apply(fast, ctx({ speed: 5 }))
    expect(Object.keys(slow).length, 'the walk plays').toBeGreaterThan(0)
    expect(Object.keys(fast).length, 'the run plays').toBeGreaterThan(0)
    // Different clips at the same phase — a crossover, not one clip throughout.
    expect(slow.chest!.x).not.toBeCloseTo(fast.chest!.x!, 3)
    // …and both are on at the midpoint, which is what makes it a crossfade
    // rather than a switch: neither end owns the whole of it.
    const mid = authority({ speed: 2.2 })
    expect(mid, 'both clips contribute across the band').toBeGreaterThan(0.1)
  })

  it('hands back to the procedural gait as the sprint outruns the clip', () => {
    // Playback rate is `(speed / stride) × duration`, and the bank is authored
    // for a human: by SPRINT_REF the run clip is at 1.95× and its authored arm
    // swing is visibly small for the pace. That is exactly where the procedural
    // amplitudes — which scale with speed by construction — are at their best.
    const run = authority({ speed: 7 })
    const sprint = authority({ speed: 11 })
    expect(run, 'the run keeps its authored share').toBeGreaterThan(0.2)
    expect(sprint, 'the sprint is the generator\'s').toBeLessThan(0.05)
    expect(sprint).toBeLessThan(run)
  })

  it('stands down for a held weapon — the gun, pinned', () => {
    // THE REGRESSION THIS EXISTS FOR. A weapon is seated in the CHEST frame
    // (ADR 0024), so an authored torso rotation does not merely move a torso —
    // it swings the gun. Measured against the live rifle and pistol suites, a
    // stride's worth of chest carried the eye 0.086 m off the sights (budget
    // 0.08) and pushed the two-handed grip 0.191 m apart (budget 0.18).
    const free = authority({ speed: 5 })
    const armed = authority({ speed: 5, wield: 1 })
    expect(free, 'a free-handed body swings').toBeGreaterThan(0.2)
    expect(armed, 'an armed one does not').toBeLessThan(0.001)
    // …and it eases rather than switching: half-drawn is half the authority.
    const half = authority({ speed: 5, wield: 0.5 })
    expect(half).toBeGreaterThan(armed)
    expect(half).toBeLessThan(free)
  })
})

describe('the crouch stance', () => {
  it('rides the crouch weight, so it eases in with the fold', () => {
    // A stance, not a state: `crouch` is the rig's own eased weight, 1 while
    // prowling and mid-way through the fold, so the clip arrives with the body
    // instead of snapping at the button.
    expect(authority({ crouch: 0 }), 'upright: nothing').toBeLessThan(0.001)
    const half = authority({ crouch: 0.5 })
    const full = authority({ crouch: 1 })
    expect(full, 'crouched: the stance reads').toBeGreaterThan(0.3)
    expect(half).toBeGreaterThan(0.001)
    expect(half).toBeLessThan(full)
  })

  it('gives most of it back at a full prowl', () => {
    // Moving, the procedural crouch-walk's legs and the gait clip above both
    // want the body; the stance is there for the hunch, not the footfalls.
    const still = authority({ crouch: 1 })
    const prowling = authority({ crouch: 1, speed: 3 })
    expect(prowling).toBeLessThan(still)
  })

  it('stands down for a weapon too — it poses the same torso', () => {
    expect(authority({ crouch: 1, wield: 1 }), 'armed and crouched').toBeLessThan(0.001)
  })
})

describe('what the stances must not touch', () => {
  it('declares NO stride — the rig keeps its tuned cadence', () => {
    // Declaring one would hand the rig the clip's own 1.31 m per cycle against
    // the rig's 3.2 at a run: a 36% faster gait, smuggled in behind an
    // animation change. The clips ride the phase that stride produces instead.
    expect(pawnPoseClip.stride).toBeUndefined()
  })

  it('is silent in the air, where the jump owns the body', () => {
    // A locomotion stance on an airborne body would fight the jump's own
    // clips — and `speed` is horizontal, so it is still high mid-leap.
    const air = angles()
    pawnPoseClip.apply(air, ctx({ mode: 'air', vy: -12, speed: 7 }))
    // The air lane writes (the fall tuck); what must not appear is a crouch
    // stance riding a crouch flag left over from the takeoff.
    const crouched = angles()
    pawnPoseClip.apply(crouched, ctx({ mode: 'air', vy: -12, speed: 7, crouch: 1 }))
    for (const [bone, e] of Object.entries(air)) expect(e, bone).toEqual(crouched[bone])
  })
})
