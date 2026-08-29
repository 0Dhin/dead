import { describe, expect, it } from 'vitest'
import { qConj, qMul, qRotate, qToRotVec, type Q4, type V3 } from '@schizo/engine'
import { CLIPS, type Clip } from '../../content/clips/sample'
import { emptyPose, retargetToDoll } from '../../content/clips/retarget'

/**
 * THE MELEE SET'S MEASUREMENTS, MADE EXECUTABLE (docs/melee.md §1).
 *
 * The axe's whole design was read off fourteen clips: which hand swings, where
 * the strike lands, whether an attack chains into its recovery, and how much of
 * the body each one spends. Those are facts about `animlib.glb`, and a re-bake
 * from a changed bank would move them silently — the numbers would still look
 * like numbers, the axe would still swing, and the arc it swings would no
 * longer be the one its pin was authored against.
 *
 * So this file is the provenance net for the DESIGN, the way `clip-bake`'s own
 * assertions are the net for the SOURCE. Every tolerance below is loose enough
 * to survive a re-bake of the same animation and tight enough to fail a
 * different one.
 *
 * ── THE FK, AND WHY IT CAN BE TRUSTED ─────────────────────────────────────
 *
 * The doll pose gives joint rotations, not hand positions, so the weapon hand
 * is recovered by forward kinematics down the arm. That reconstruction is
 * checked against a measurement this repo already published rather than
 * asserted: `content/pawn/gun-clips.view.ts` states `VRM|PistolReload`'s `armL`
 * at (22.9, −47.7, −77.8) with the elbow at 56.5° at p 0, and at
 * (−13.4, 57.9, −35.7) / 91.9° at p 0.25. The first test below re-derives both.
 */

// Segment lengths at the canonical body (engine/body.ts CANON.armReach:
// upperArm 0.33 + foreArm 0.255 + hand 0.085). A grip sits INSIDE the hand,
// not at the fingertip, hence the fraction.
const UPPER = 0.33
const FORE = 0.255
const GRIP = 0.051
// The doll's shoulder sockets sit ~0.2 m either side of the centreline.
const SHOULDER_X = 0.2

const rx = (a: number): Q4 => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)]
const len = (v: readonly number[]): number => Math.hypot(v[0]!, v[1]!, v[2]!)
const deg = (r: number): number => (r * 180) / Math.PI
/** Angle between two orientations, degrees. */
const qAng = (a: Q4, b: Q4): number => deg(len(qToRotVec(qMul(qConj(a), b))))

/** A hand's position in BODY space, FK'd from its own shoulder. */
const handOf = (shoulder: Q4, elbow: number, sx: number): V3 => {
  const u = qRotate(shoulder, [0, -UPPER, 0])
  const f = qRotate(qMul(shoulder, rx(elbow)), [0, -(FORE + GRIP), 0])
  return [sx + u[0]! + f[0]!, u[1]! + f[1]!, u[2]! + f[2]!]
}

interface Sample {
  pose: ReturnType<typeof emptyPose>
  /** The WEAPON hand (right) and the free one, in body space. */
  r: V3
  l: V3
}

const at = (clip: Clip, p: number): Sample => {
  const pose = emptyPose()
  retargetToDoll(clip, p, pose, false)
  return {
    pose,
    r: handOf(pose.shoulderR as Q4, pose.elbowR as number, SHOULDER_X),
    l: handOf(pose.shoulderL as Q4, pose.elbowL as number, -SHOULDER_X),
  }
}

/** YXZ euler, the vocabulary rig targets are stated in (`rig/clips.ts`). */
const toYXZ = (q: readonly number[]): [number, number, number] => {
  const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!
  const m13 = 2 * (x * z + w * y)
  const m21 = 2 * (x * y + w * z)
  const m22 = 1 - 2 * (x * x + z * z)
  const m23 = 2 * (y * z - w * x)
  const m33 = 1 - 2 * (x * x + y * y)
  return [Math.asin(-Math.max(-1, Math.min(1, m23))), Math.atan2(m13, m33), Math.atan2(m21, m22)]
}

/** Peak weapon-hand speed and where it happens — THE STRIKE. */
const strikeOf = (clip: Clip, steps = 240): { p: number; speed: number; at: Sample } => {
  const dt = clip.duration / steps
  let best = 0
  let bi = 0
  let prev = at(clip, 0)
  for (let i = 1; i <= steps; i++) {
    const cur = at(clip, i / steps)
    const s = len([cur.r[0]! - prev.r[0]!, cur.r[1]! - prev.r[1]!, cur.r[2]! - prev.r[2]!]) / dt
    if (s > best) {
      best = s
      bi = i
    }
    prev = cur
  }
  return { p: bi / steps, speed: best, at: at(clip, bi / steps) }
}

/** The largest angle a group reaches from the clip's own frame 0. */
const sweep = (clip: Clip, pick: (s: Sample) => Q4, steps = 60): number => {
  const first = pick(at(clip, 0))
  let m = 0
  for (let i = 1; i <= steps; i++) m = Math.max(m, qAng(first, pick(at(clip, i / steps))))
  return m
}

const legSweep = (clip: Clip, steps = 60): number =>
  Math.max(sweep(clip, (s) => s.pose.hipL as Q4, steps), sweep(clip, (s) => s.pose.hipR as Q4, steps))

/** How far apart the two hands run across a clip — a two-handed grip holds them
 *  close AND constant, because they are on the same haft. */
const separation = (clip: Clip, steps = 60): { min: number; max: number } => {
  let min = Infinity
  let max = 0
  for (let i = 0; i <= steps; i++) {
    const s = at(clip, i / steps)
    const d = len([s.r[0]! - s.l[0]!, s.r[1]! - s.l[1]!, s.r[2]! - s.l[2]!])
    min = Math.min(min, d)
    max = Math.max(max, d)
  }
  return { min, max }
}

const clip = (name: string): Clip => {
  const c = (CLIPS as Record<string, Clip>)[name]
  if (!c) throw new Error(`the melee set is missing '${name}' — is it still in WANTED?`)
  return c
}

describe('the FK this file measures with', () => {
  it("reproduces gun-clips.view.ts's published pistolReload table", () => {
    const p0 = toYXZ(at(clip('pistolReload'), 0).pose.shoulderL as Q4).map(deg)
    expect(p0[0]!).toBeCloseTo(22.9, 0)
    expect(p0[1]!).toBeCloseTo(-47.7, 0)
    expect(p0[2]!).toBeCloseTo(-77.8, 0)
    expect(deg(at(clip('pistolReload'), 0).pose.elbowL as number)).toBeCloseTo(56.5, 0)

    const belt = at(clip('pistolReload'), 0.25)
    const p25 = toYXZ(belt.pose.shoulderL as Q4).map(deg)
    expect(p25[0]!).toBeCloseTo(-13.4, 0)
    expect(p25[1]!).toBeCloseTo(57.9, 0)
    expect(p25[2]!).toBeCloseTo(-35.7, 0)
    expect(deg(belt.pose.elbowL as number)).toBeCloseTo(91.9, 0)
  })
})

describe('the melee set is ONE-HANDED', () => {
  /**
   * The load-bearing risk of the whole plan: a sword set authored for a
   * two-handed grip is the wrong vocabulary for a one-handed axe, and no
   * tuning fixes it.
   *
   * The controls calibrate the scale — `idleFoldArmsLoop` is a real
   * two-handed hold and `pistolReload` brings both hands to one weapon, so
   * anything that behaves like them would be disqualifying.
   */
  it('holds the hands nowhere near a shared haft, unlike the two-handed controls', () => {
    const folded = separation(clip('idleFoldArmsLoop'))
    expect(folded.max, 'the two-handed control should hold the hands close').toBeLessThan(0.3)
    expect(folded.max - folded.min, '…and hold them there').toBeLessThan(0.1)
    const reload = separation(clip('pistolReload'))
    expect(reload.min, 'both hands meet at the magwell').toBeLessThan(0.1)

    for (const name of ['swordIdle', 'swordRegularA', 'swordRegularB', 'treeChoppingLoop', 'defend']) {
      const s = separation(clip(name))
      expect(s.max - s.min > 0.35 || s.min > 0.45, `${name} reads as a two-handed grip`).toBe(true)
    }
  })
})

describe('the combo is authored, not invented', () => {
  /** How far apart two clips are at a join: the pose gap, and the hand gap. */
  const join = (a: string, b: string): { arm: number; spine: number; hand: number } => {
    const end = at(clip(a), 1)
    const start = at(clip(b), 0)
    return {
      arm: Math.max(
        qAng(end.pose.shoulderR as Q4, start.pose.shoulderR as Q4),
        qAng(end.pose.shoulderL as Q4, start.pose.shoulderL as Q4),
      ),
      spine: qAng(end.pose.spine as Q4, start.pose.spine as Q4),
      hand: len([end.r[0]! - start.r[0]!, end.r[1]! - start.r[1]!, end.r[2]! - start.r[2]!]),
    }
  }

  it('chains an attack into its own recovery with no blend to hide', () => {
    for (const [a, b] of [
      ['swordRegularA', 'swordRegularARec'],
      ['swordRegularB', 'swordRegularBRec'],
    ]) {
      const j = join(a!, b!)
      expect(j.arm, `${a} -> ${b} arms`).toBeLessThan(10)
      expect(j.spine, `${a} -> ${b} spine`).toBeLessThan(10)
      expect(j.hand, `${a} -> ${b} hand`).toBeLessThan(0.08)
    }
  })

  it('chains the light attack into its FOLLOW-UP, which is what makes a combo', () => {
    const j = join('swordRegularA', 'swordRegularB')
    expect(j.arm).toBeLessThan(15)
    expect(j.hand).toBeLessThan(0.12)
  })

  it('does NOT chain a recovery into the follow-up — the window is a real window', () => {
    // If this ever passed, the follow-up would have no cost and no timing:
    // you could take the second hit after the first had already walked home.
    const j = join('swordRegularARec', 'swordRegularB')
    expect(j.arm, 'the recovery ends somewhere the follow-up cannot start from').toBeGreaterThan(90)
    expect(j.hand).toBeGreaterThan(0.5)
  })
})

describe('the strike frames the hit window is built on', () => {
  it('puts the light attack forward at near-full reach, just past half way', () => {
    const s = strikeOf(clip('swordRegularA'))
    expect(s.p).toBeCloseTo(0.54, 1)
    expect(s.speed).toBeGreaterThan(9)
    // Forward of the body (−z) and around shoulder height: a weapon arc, not a
    // flail. The arm is at ~0.93 of full extension here, which is also why the
    // elbow swivel is no use as a tuning knob (weapon-hold.md).
    expect(s.at.r[2]!, 'the strike reaches forward').toBeLessThan(-0.45)
    expect(len([s.at.r[0]! - SHOULDER_X, s.at.r[1]!, s.at.r[2]!])).toBeGreaterThan(0.55)
  })

  it('puts the follow-up higher and faster — the second hit is the bigger one', () => {
    const a = strikeOf(clip('swordRegularA'))
    const b = strikeOf(clip('swordRegularB'))
    expect(b.speed).toBeGreaterThan(a.speed)
    expect(b.at.r[1]!, 'B finishes high').toBeGreaterThan(a.at.r[1]!)
  })

  it('lands the chop early and furthest forward of the whole set', () => {
    const chop = strikeOf(clip('treeChoppingLoop'))
    expect(chop.p).toBeLessThan(0.25)
    expect(chop.at.r[2]!).toBeLessThan(-0.55)
  })

  /**
   * THE TUNNELLING FACT, and it is why the axe sweeps a segment rather than
   * testing a point (docs/melee.md §5).
   *
   * The head rides further out on the same arc than the hand does, so it moves
   * faster still — at 60 Hz the hand alone already crosses a body's width in
   * two ticks.
   */
  it('swings fast enough that a point test would miss between ticks', () => {
    const perTick = strikeOf(clip('swordRegularB')).speed / 60
    expect(perTick, 'the HAND alone travels this far in one tick').toBeGreaterThan(0.25)
  })
})

describe('what each clip spends, which decides what it can play over', () => {
  it('keeps the carry and the guard to the upper body', () => {
    for (const name of ['swordIdle', 'defend']) {
      expect(legSweep(clip(name)), `${name} legs`).toBeLessThan(15)
      expect(sweep(clip(name), (s) => s.pose.spine as Q4), `${name} spine`).toBeLessThan(15)
    }
  })

  it('spends the legs on the light attack and barely any on the chop', () => {
    // The consequence: the chop can play over a stride, the light attack needs
    // its legs weighted down or gated.
    expect(legSweep(clip('swordRegularA'))).toBeGreaterThan(80)
    expect(legSweep(clip('treeChoppingLoop'))).toBeLessThan(45)
  })

  it('closes the chop loop, so it can be entered and left anywhere', () => {
    const first = at(clip('treeChoppingLoop'), 0)
    const last = at(clip('treeChoppingLoop'), 1)
    expect(qAng(first.pose.shoulderR as Q4, last.pose.shoulderR as Q4)).toBeLessThan(3)
    expect(len([first.r[0]! - last.r[0]!, first.r[1]! - last.r[1]!, first.r[2]! - last.r[2]!])).toBeLessThan(0.03)
  })

  it('separates the guard STANCE from the parry REACTION, despite the names', () => {
    // `Defend` holds a pose on the free arm; `SwordBlock` is a movement. Two
    // names that sound like one thing and measure like two.
    expect(legSweep(clip('defend')), 'Defend is a held stance').toBeLessThan(15)
    expect(legSweep(clip('swordBlock')), 'SwordBlock is a reaction').toBeGreaterThan(40)
    // …and the stance guards with the OFF hand while the weapon hand stays low,
    // which is the shape a one-handed weapon can actually afford.
    const d = at(clip('defend'), 0)
    expect(d.l[1]!, 'the off hand comes up').toBeGreaterThan(0)
    expect(d.r[1]!, 'the weapon hand stays down').toBeLessThan(-0.3)
  })
})
