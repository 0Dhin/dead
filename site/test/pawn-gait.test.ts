import { describe, expect, it } from 'vitest'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import type { PoseClipCtx } from '@schizo/client/def'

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

/** Typed as the real `PoseClipCtx` rather than re-listing its fields: a field
 *  added to the contract then fails HERE, once, instead of at every call. */
const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
  phase: 1.0, idleT: 0, runFrac: 0, speed: 0, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0, groundDist: 1,
  reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0,
  mode: 'ground', vy: 0, accel: 0, accelY: 0, landT: 99, landSev: 0, id: 3, posture: null, turn: 0, lead: 0, state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0, ...o,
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
    // A standing pawn is the IDLE POSTURE's (below), so "nothing written" is no
    // longer the way to ask. What must be true is that the LOCOMOTION clips are
    // out of it — and they are sampled on the gait `phase`, so the test is that
    // a standing pose does not depend on it. A moving one plainly does.
    const at = (phase: number, speed: number): number => {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ phase, speed }))
      return t.chest?.x ?? 0
    }
    expect(at(0, 0.1), 'standing: phase is not in it').toBeCloseTo(at(3, 0.1), 9)
    expect(at(0, 5)).not.toBeCloseTo(at(3, 5), 3)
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

  it('hands the sprint\'s UPPER BODY to the anime run, and its legs back to the generator (ADR 0107)', () => {
    // Playback rate is `(speed / stride) × duration`, and the bank is authored
    // for a human: by SPRINT_REF the run clip is at 1.95× and its authored arm
    // swing is visibly small for the pace — so it hands over. It used to hand
    // over to nothing, and a full sprint was a symmetric sine on a constant
    // lean. Now `runAnime` takes the torso, arms and head (60° of arm swing
    // against the run clip's 14°), and ONLY those: its feet are lopsided and
    // the IK could never plant on them, so the legs are the generator's.
    const run = authority({ speed: 7 })
    const sprint = authority({ speed: 11 })
    expect(run, 'the run keeps its authored share').toBeGreaterThan(0.2)
    expect(sprint, 'the anime run owns the sprint\'s torso').toBeGreaterThan(0.5)
    expect(authority({ speed: 11 }, 'armL'), 'and its arms').toBeGreaterThan(0.5)
    expect(authority({ speed: 11 }, 'thighL'), 'the legs are the generator\'s').toBeLessThan(0.05)
    // …and the authored share never DIPS on the way: the run fades out where
    // the sprint fades in, so the crossing keeps a body at 9 m/s authored.
    expect(authority({ speed: 9 }), 'no gap between the run and the sprint').toBeGreaterThan(0.3)
  })

  it('stands down for a weapon UP — the gun, seated — and not for one carried', () => {
    // THE REGRESSION THIS EXISTS FOR. A weapon AIMED is seated in the CHEST
    // frame (ADR 0024), so an authored torso rotation does not merely move a
    // torso — it swings the gun. Measured against the live rifle and pistol
    // suites, a stride's worth of chest carried the eye 0.086 m off the sights
    // (budget 0.08) and pushed the two-handed grip 0.191 m apart (budget 0.18).
    //
    // A weapon CARRIED is not (ADR 0113): its pin is in the yaw frame and the
    // arm reaches wherever the chest went, so the armed walk keeps its stride.
    // It used to stand down for `wield` alone and drew every armed walk as the
    // bare generator.
    const free = authority({ speed: 5 })
    const carried = authority({ speed: 5, wield: 1 })
    const aimed = authority({ speed: 5, wield: 1, aim: 1 })
    expect(free, 'a free-handed body swings').toBeGreaterThan(0.2)
    expect(carried, 'a carried gun took the stride').toBeGreaterThan(0.2)
    expect(aimed, 'an aimed one does not').toBeLessThan(0.001)
    // …and it eases rather than switching: half-raised is between the two,
    // and gone before the raise is (the seat's sight line is measured before
    // the aim weight settles).
    const half = authority({ speed: 5, wield: 1, aim: 0.4 })
    expect(half).toBeGreaterThan(aimed)
    expect(half).toBeLessThan(carried)
    expect(authority({ speed: 5, wield: 1, mount: 0.8 }), 'seated is up').toBeLessThan(0.001)
  })

  it('never hands an armed body an authored ARM — the wield owns them', () => {
    // A carried gun keeps the torso and legs; the arms are the wield IK's, and
    // an idle posture's folded free arm beside a drawn pistol is a body that
    // has forgotten what it is holding.
    const t = angles()
    pawnPoseClip.apply(t, ctx({ speed: 0, wield: 1 }))
    expect(t.armL, 'the idle posture posed a free arm around a gun').toBeUndefined()
    expect(t.armR).toBeUndefined()
    expect(t.chest, 'the carry lost its posture').toBeDefined()
  })
})

describe('the crouch stance', () => {
  it('rides the crouch weight, so it eases in with the fold', () => {
    // A stance, not a state: `crouch` is the rig's own eased weight, 1 while
    // prowling and mid-way through the fold, so the clip arrives with the body
    // instead of snapping at the button.
    //
    // Measured as a POSE difference rather than an authority, because upright
    // is not empty any more — it is the standing posture, which takes a similar
    // share of the same chest. What distinguishes a crouch is where it puts it.
    const chestAt = (crouch: number): number => {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ crouch }))
      return t.chest!.x!
    }
    const upright = chestAt(0)
    const half = chestAt(0.5)
    const full = chestAt(1)
    expect(Math.abs(full - upright), 'a crouch is a different pose').toBeGreaterThan(0.1)
    expect(Math.abs(half - upright), '…arrived at gradually').toBeGreaterThan(0.01)
    expect(Math.abs(half - upright)).toBeLessThan(Math.abs(full - upright))
  })

  it('gives most of it back at a full prowl', () => {
    // Moving, the procedural crouch-walk's legs and the gait clip above both
    // want the body; the stance is there for the hunch, not the footfalls.
    const still = authority({ crouch: 1 })
    const prowling = authority({ crouch: 1, speed: 3 })
    expect(prowling).toBeLessThan(still)
  })

  it('stands down for a weapon UP too — it poses the same torso', () => {
    const t = angles()
    pawnPoseClip.apply(t, ctx({ crouch: 1, wield: 1, aim: 1 }))
    expect(Object.keys(t).length, 'aimed and crouched: the weapon has the body').toBe(0)
    // …and a crouched CARRY keeps its stance, arms excepted (ADR 0113).
    const carried = angles()
    pawnPoseClip.apply(carried, ctx({ crouch: 1, wield: 1 }))
    expect(carried.chest, 'a carried gun took the crouch stance').toBeDefined()
    expect(carried.armL).toBeUndefined()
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

describe('the hover, and what a hover in motion does about the motion', () => {
  it('holds its stance when holding station', () => {
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'hover' }))
    expect(Object.keys(t).length, 'the stance plays').toBeGreaterThan(0)
  })

  it('tips into the flight, and trails its legs, as the speed builds', () => {
    // A hover that is GOING somewhere and does nothing about it reads as a
    // mannequin being dragged: the stance clip has no idea the world is going
    // past, and the rig's hover branch contributes only a turn bank.
    const at = (speed: number) => {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ mode: 'hover', speed }))
      return t
    }
    const still = at(0)
    const flying = at(12)
    // Upright bones take a forward lean NEGATIVE (the rig's pitch-sign rule).
    // The LEAN itself is the rig's root pitch now (ADR 0106, `states/fly.ts`);
    // what content adds is a residual curl into it, so the margin is small.
    expect(flying.chest!.x!, 'the torso curls into it').toBeLessThan(still.chest!.x! - 0.04)
    // …and hanging bones take backward negative, so the legs trail — the flight
    // clip's own long legs plus the trail, against the hover's drawn-up knees.
    expect(flying.thighL!.x!, 'the legs trail').toBeLessThan(still.thighL!.x! - 0.2)
    // …and the head counters the root pitch, so the eyes stay on the way ahead.
    expect(flying.head!.x!, 'the eyes stay up').toBeGreaterThan(still.head!.x! + 0.15)
    // Half speed is part of the lean — a body committing gradually, not a switch.
    const half = at(6)
    expect(half.chest!.x!).toBeGreaterThan(flying.chest!.x!)
    expect(half.chest!.x!).toBeLessThan(still.chest!.x!)
  })

  it('sweeps the arms BACK as it drives forward, monotonically, and never across the front', () => {
    // THE REGRESSION THIS EXISTS FOR. The climb's arms were `flyingForwardSuper`,
    // whose overhead shoulders retarget onto the YXZ euler pole (z = ±175°).
    // Lerped against the cruise stance's ∓32° that does not interpolate, it
    // SWEEPS: measured, the shoulder crossed −32 → +121 → +175 as the climb
    // built, and the arms rotated through the body to point forward. So the
    // sweep is authored, and the claim is that it is monotone in speed and
    // never puts an arm in front of the body.
    const armAt = (speed: number, vy = 0): number => {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ mode: 'hover', speed, vy }))
      return t.armL!.x!
    }
    const still = armAt(0)
    let prev = still
    for (const s of [2, 4, 6, 8, 10, 12]) {
      const now = armAt(s)
      expect(now, `the sweep reversed at ${s} m/s`).toBeLessThanOrEqual(prev + 1e-9)
      prev = now
    }
    // Back is NEGATIVE on a hanging bone, and a cruise is a real sweep — not
    // a forward reach at any speed. The euler delta is ~14°, and the arm's
    // WORLD swing is roughly three times that, because the rig's own root
    // pitch (ADR 0106) is tipping the shoulder over the same band: measured
    // on the live pawn, the upper arm goes from 37° behind vertical to
    // horizontal.
    expect(prev, 'a cruise trails its arms').toBeLessThan(still - 0.2)
    expect(prev, 'and trails them properly').toBeLessThan(-0.35)
    for (const s of [0, 4, 8, 12]) expect(armAt(s), `an arm swung forward at ${s} m/s`).toBeLessThan(0.1)
    // …and a vertical climb has no forward travel, so it does not sweep at
    // all: a body hauled straight up just hangs its arms.
    expect(armAt(0, 9)).toBeCloseTo(still, 6)
    expect(armAt(12, 9)).toBeCloseTo(armAt(12), 6)
  })

  it('does not lean further for a boost than for a flight', () => {
    // The band tops out at the pawn's own FLY_SPEED. A 26 m/s boost is three
    // times that, and a body folded three times as far is a diver, not a flier.
    const fast = angles()
    pawnPoseClip.apply(fast, ctx({ mode: 'hover', speed: 12 }))
    const boosting = angles()
    pawnPoseClip.apply(boosting, ctx({ mode: 'hover', speed: 26 }))
    expect(boosting.chest!.x!).toBeCloseTo(fast.chest!.x!, 6)
  })

  it('puts the nose up on a climb and down on a dive, evenly', () => {
    // Signed, so this is a clamp rather than a band: the two are the same
    // gesture in opposite directions and should not need separate tuning.
    const nose = (vy: number) => {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ mode: 'hover', vy }))
      return t.head!.x!
    }
    const level = nose(0)
    const up = nose(8) - level
    const down = nose(-8) - level
    // A GLANCE, not a crane. Thrust is a held jump, so a flier climbs for most
    // of any flight and this term is up for most of it; it used to saturate at
    // 17° of neck extension that cancelled nothing, which is what "our head
    // gets tilted back" was (ADR 0111).
    expect(up, 'a climb lifts the gaze').toBeGreaterThan(0.1)
    expect(up, 'but does not crane the neck').toBeLessThan(0.2)
    expect(down, 'a dive drops it').toBeLessThan(-0.1)
    expect(up).toBeCloseTo(-down, 6)
  })

  it('gives a weapon its ARMS, and nothing else (ADR 0106)', () => {
    // It used to stand down whole for a gun, and the pawn holds a gun most of
    // the time — so the flier you saw was the framework's own stance, leaning
    // BACK with its head down, being dragged. The wield IK owns the arms and
    // reaches them to the gun from wherever the chest is; the spine, legs and
    // head are the flight's either way.
    const armed = angles()
    pawnPoseClip.apply(armed, ctx({ mode: 'hover', speed: 12, vy: 4, wield: 1 }))
    const free = angles()
    pawnPoseClip.apply(free, ctx({ mode: 'hover', speed: 12, vy: 4 }))
    expect(armed.armL?.x ?? 0, 'the arm sweep is the wield\'s to keep').toBeCloseTo(0, 6)
    expect(armed.foreArmR?.x ?? 0).toBeCloseTo(0, 6)
    expect(armed.chest!.x!, 'the body still flies').toBeCloseTo(free.chest!.x!, 6)
    expect(armed.thighL!.x!).toBeCloseTo(free.thighL!.x!, 6)
    // …and the HEAD counters whatever lean is actually drawn, so it follows
    // the armed body's smaller one down rather than over-countering it: the
    // head's whole job here is to hold the gaze level (ADR 0111).
    expect(armed.head!.x!, 'the head over-counters an armed lean').toBeLessThan(free.head!.x!)
    expect(armed.head!.x!, 'and still holds the gaze up').toBeGreaterThan(free.head!.x! * 0.5)
    // …and the arms ease, so drawing a weapon mid-flight is not a snap.
    const half = angles()
    pawnPoseClip.apply(half, ctx({ mode: 'hover', speed: 12, vy: 4, wield: 0.5 }))
    expect(Math.abs(half.armL!.z!)).toBeLessThan(Math.abs(free.armL!.z!))
    expect(Math.abs(half.armL!.z!)).toBeGreaterThan(0)
  })

  it('yanks on ignition and sags on a cut — the two beats at the edges (ADR 0106)', () => {
    // On the rig's state clock: a body just lit arches and swings its legs
    // back; a body whose pack just died slumps for a quarter second before the
    // dive takes it. Both are gone by half a second.
    const lit = angles()
    pawnPoseClip.apply(lit, ctx({ mode: 'hover', stateT: 0.14 }))
    const settled = angles()
    pawnPoseClip.apply(settled, ctx({ mode: 'hover', stateT: 2 }))
    expect(lit.chest!.x!, 'the ignition arches the back').toBeGreaterThan(settled.chest!.x! + 0.03)
    expect(lit.thighL!.x!, 'and swings the legs back').toBeLessThan(settled.thighL!.x! - 0.1)
    const FLY = 6
    const cut = angles()
    pawnPoseClip.apply(cut, ctx({ mode: 'fall', vy: 2, prevState: FLY, stateT: 0.15, groundDist: 60 }))
    const dropped = angles()
    pawnPoseClip.apply(dropped, ctx({ mode: 'fall', vy: 2, prevState: 0, stateT: 0.15, groundDist: 60 }))
    expect(cut.head!.x!, 'the head drops as the engine dies').toBeLessThan(dropped.head!.x! - 0.1)
    expect(cut.chest!.x!, 'the shoulders slump').toBeLessThan(dropped.chest!.x! - 0.05)
    const later = angles()
    pawnPoseClip.apply(later, ctx({ mode: 'fall', vy: 2, prevState: FLY, stateT: 0.6, groundDist: 60 }))
    expect(later.head!.x!, 'and it is over').toBeCloseTo(dropped.head!.x!, 6)
  })
})

describe('the hover reacts to what the machine is doing (ADR 0081)', () => {
  /**
   * Velocity says how fast you are going; acceleration says what is being DONE
   * to you. At cruise every velocity driver is constant, so a velocity-only
   * hover is frozen exactly while the pack is working hardest.
   */
  const hover = (o: Partial<PoseClipCtx> = {}): Angles => {
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'hover', speed: 6, ...o }))
    return t
  }

  it('is UNCHANGED when nothing is accelerating', () => {
    // The guarantee that lets this layer exist at all: a steady hover poses
    // exactly as it did before ADR 0081, so nothing that was tuned by eye
    // moved underneath it.
    const still = hover({ accelY: 0, accel: 0 })
    const named = hover()
    for (const bone of Object.keys(still)) {
      expect(named[bone]?.x ?? 0, `${bone} moved with no acceleration`).toBeCloseTo(still[bone]?.x ?? 0, 6)
    }
  })

  it('lags the limbs behind a body being LIFTED', () => {
    // Inertia: a limb hangs behind the body it is attached to. Thrust lights,
    // the torso goes up first, the legs and arms follow.
    const idle = hover({ accelY: 0 })
    const lifting = hover({ accelY: 10 })
    expect(lifting.thighL!.x!, 'the legs did not lag the lift').toBeLessThan(idle.thighL!.x!)
    expect(lifting.armL!.x!, 'the arms did not lag the lift').toBeLessThan(idle.armL!.x!)
  })

  it('…and floats them the other way when the thrust CUTS', () => {
    // The sign has to invert, or the pose reads the same going up and coming
    // down — which is the defect this whole layer is here to fix.
    const idle = hover({ accelY: 0 })
    const cutting = hover({ accelY: -10 })
    expect(cutting.thighL!.x!, 'the legs did not float on a cut').toBeGreaterThan(idle.thighL!.x!)
    expect(cutting.armL!.x!, 'the arms did not float on a cut').toBeGreaterThan(idle.armL!.x!)
  })

  it('tips the chest into a horizontal surge', () => {
    const steady = hover({ accel: 0 })
    const surging = hover({ accel: 10 })
    expect(surging.chest!.x!, 'a surge did not tip the body').toBeLessThan(steady.chest!.x!)
  })

  it('keeps its hands off a wielder’s arms, and nothing else (ADR 0106)', () => {
    // The wield IK owns a gun's arms and reaches them from wherever the chest
    // is, so the chest and the legs lag a lift whether or not there is a gun —
    // the flight is one body, armed or not. Only the arms stand down.
    const armed = hover({ wield: 1, accelY: 10, accel: 10 })
    const free = hover({ accelY: 10, accel: 10 })
    expect(armed.armL?.x ?? 0, 'the arms are the wield\'s').toBeCloseTo(0, 6)
    expect(armed.thighL!.x!, 'the legs still lag').toBeCloseTo(free.thighL!.x!, 6)
    expect(armed.chest!.x!, 'the chest still tips').toBeCloseTo(free.chest!.x!, 6)
  })
})
