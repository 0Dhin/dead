import { describe, expect, it } from 'vitest'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import { CLIPS } from '../../content/clips/sample'
import type { PoseClipCtx } from '@schizo/client/def'

/**
 * THE HURT POSTURE — the pose that covers the snare (ADR 0062).
 *
 * A zombie swipe slows you to 0.55× with no sprint for 89 ticks (1.48 s), and
 * for a long time the only thing that said so was the impact: the drawn eye
 * jumps 137 mm on the frame it lands and is back inside its 5.9 mm standing
 * wander by t+60, with a third of the window still to run. You were snared and
 * nothing told you.
 *
 * `VRM|Tired` covers the rest. It is an idle STANCE, and what earns it is the
 * fold — measured against the neutral `idleLoop`, 17° more spine pitch and 14°
 * more head drop, held flat across its whole 1.67 s while it breathes ±1.4°.
 *
 * What these pin is POLICY, in the shape `pawn-gait.test.ts` established:
 * influence rather than authored frames, so a re-bake of the clip cannot make
 * them fail and a change of mind about who owns the torso must.
 */

type Angles = Record<string, Partial<{ x: number; y: number; z: number }>>
const angles = (): Angles => ({})

/** Typed as the real `PoseClipCtx` rather than re-listing its fields: a field
 *  added to the contract then fails HERE, once, instead of at every call. */
const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
  phase: 1.0, idleT: 0, runFrac: 0, speed: 3, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0, groundDist: 1,
  reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0, mode: 'ground', vy: 0, accel: 0, accelY: 0, landT: 99, landSev: 0, id: 3, posture: null, turn: 0, lead: 0, state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0,
  ...o,
})

/** How much of a bone the clip lane took, 0..1 — `pawn-gait.test.ts`'s own
 *  probe: seed one bone with two values and the gap between the results is
 *  exactly `1 − authority`, whatever phase the clip happens to be sampling. */
const authority = (o: Partial<PoseClipCtx>, bone: string): number => {
  const run = (seed: number): number => {
    const t = angles()
    t[bone] = { x: seed }
    pawnPoseClip.apply(t, ctx(o))
    return t[bone]!.x!
  }
  return 1 - (run(1) - run(0))
}

/** The drawn back line this frame: chest pitch, degrees, forward-positive. */
const foldOf = (o: Partial<PoseClipCtx>): number => {
  const t = angles()
  pawnPoseClip.apply(t, ctx(o))
  return -(t.chest?.x ?? 0) * 180 / Math.PI
}

describe('the hurt posture', () => {
  it('says nothing at all until the body is staggered', () => {
    // The lane must be invisible on an unhurt body — this is what keeps every
    // golden pose byte-identical, and the reason the goldens could not have
    // caught the gap this file exists for.
    const calm = foldOf({ stagger: 0 })
    expect(foldOf({ stagger: 0.0005 }), 'a stagger under the lane epsilon moved the pose')
      .toBeCloseTo(calm, 12)
    // …and it is a gate, not a dead lane: past the epsilon it plainly writes.
    expect(Math.abs(foldOf({ stagger: 0.2 }) - calm), 'a real stagger wrote nothing')
      .toBeGreaterThan(0.5)
  })

  it('folds the torso forward, and more the deeper the stagger', () => {
    const calm = foldOf({ stagger: 0 })
    const half = foldOf({ stagger: 0.5 })
    const full = foldOf({ stagger: 1 })
    expect(full - calm, 'a fully staggered body did not fold forward').toBeGreaterThan(5)
    // Monotone in the weight: the pose has to arrive and leave WITH the window,
    // or the ease the renderer puts on the flag buys nothing.
    expect(half - calm, 'half a stagger did not fold half as far').toBeGreaterThan(1)
    expect(half - calm, 'half a stagger folded as far as a whole one').toBeLessThan(full - calm)
  })

  it('takes the spine and the head, and leaves the legs and the arms alone', () => {
    // THE WHOLE POINT of the split, and both halves are load-bearing.
    //
    // The LEGS are carrying the slowed locomotion — that is the mechanic
    // itself, and a stance clip's standing legs written over it would erase the
    // thing the posture exists to announce.
    //
    // The ARMS are holding a weapon, which is seated in the chest frame
    // (ADR 0024). The torso fold moves the drawn gun with it and that is
    // wanted — a heavy weapon is the first-person half of this signal — but an
    // authored ARM would fight the wield IK for the grip.
    for (const bone of ['thighL', 'thighR', 'shinL', 'shinR']) {
      expect(authority({ stagger: 1, speed: 3 }, bone), `the hurt posture took ${bone}`)
        .toBeCloseTo(authority({ stagger: 0, speed: 3 }, bone), 10)
    }
    for (const bone of ['armL', 'armR', 'foreArmL', 'foreArmR']) {
      expect(authority({ stagger: 1, speed: 3 }, bone), `the hurt posture took ${bone}`)
        .toBeCloseTo(authority({ stagger: 0, speed: 3 }, bone), 10)
    }
    expect(authority({ stagger: 1 }, 'chest'), 'the spine was not taken at all')
      .toBeGreaterThan(authority({ stagger: 0 }, 'chest') + 0.05)
  })

  it('can be entered and left at any phase — the clip closes its own loop', () => {
    // Sampled on the WALL CLOCK rather than on time-since-the-hit, which is
    // only safe because the clip loops: measured, frame 0 to the last frame
    // closes to 0.1°, tighter than `idleLoop`'s own 0.2–0.4°. A clip that did
    // not close would pop once per 1.67 s for as long as the window lasted.
    const d = CLIPS.tired!.duration
    const at = (idleT: number): number => foldOf({ stagger: 1, idleT })
    // Degrees of drawn back line, both of them.
    const seam = Math.abs(at(d * 0.999) - at(0))
    const ordinary = Math.abs(at(d * 0.5) - at(d * 0.5 - d / 40))
    expect(seam, `the loop seam moved the back line ${seam.toFixed(3)}°`).toBeLessThan(0.1)
    // …and it is no bigger than an ordinary frame-to-frame step of the clip's
    // own breathing, which is the honest way to say "you cannot see it".
    expect(seam, 'the seam is a bigger step than the clip takes anywhere else')
      .toBeLessThanOrEqual(ordinary * 1.5)
  })

  it('stands down for a landing, so a body clubbed mid-air still absorbs', () => {
    // The two reactions can overlap — get hit, get knocked off something, land.
    // The landing is the sharper and shorter of the two and has to read
    // through, which is why the hurt posture is applied UNDER it: the landing
    // blends TOWARD its own pose, so it lerps out of whatever fold this left
    // rather than adding to it.
    const hurtOnly = authority({ stagger: 1 }, 'chest')
    const both = authority({ stagger: 1, landT: 0.02, landSev: 1 }, 'chest')
    expect(both, 'the landing lost the chest to the hurt posture').toBeGreaterThan(hurtOnly)
  })
})
