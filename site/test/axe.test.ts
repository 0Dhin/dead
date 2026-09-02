import { describe, expect, it } from 'vitest'
import {
  LocalSequencer,
  Registry,
  SimWorld,
  qAxisAngle,
  qIdent,
  qMul,
  qRotate,
  qToRotVec,
  vAdd,
  vLen,
  vSub,
  type HitEvent,
  type HitInfo,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { ACTION_BLOCKED, type PlayerState } from '@schizo/body'
import { registerAll } from './fixtures'
import { defs } from '../manifest.sim'
import { emptyPose, retargetToDoll } from '../../content/clips/retarget'
import {
  EDGE_GATE,
  HAFT_GRIP_ROT,
  MELEE_ROLL,
  MeleeFlags,
  REACH_MAX,
  SHOULDER,
  chargeOf,
  clipArc,
  meleeFlags,
  type Strike,
} from '../../content/weapons/melee'
import {
  ACTION_HEAVY,
  ACTION_IMPACT,
  ACTION_SWING,
  EDGE,
  HEAD_POINT,
  STRIKE_BASH,
  STRIKE_HEAVY,
  STRIKE_QUICK,
  chargeRestPose,
  strikePose,
} from '../../content/weapons/axe/entity'

/**
 * THE AXE (docs/melee.md, ADR 0089) — the measured floor under the first
 * melee weapon.
 *
 * The looking half is the studio, as it is for the guns, and it is not
 * optional. What is pinned here is the half a picture cannot answer: that the
 * thing the damage is computed from and the thing the player sees are the same
 * arc, that the EDGE leads every cut and the POLL leads the bash, that a swing
 * cannot hit the same body twice or the hand holding it once, and that the
 * three verbs — quick cut, aimed overhead, poll bash — are the three the input
 * grammar promises.
 */

const GRIP: V3 = [0, -0.26, 0]

/** The clip's OWN weapon hand, FK'd down the doll's arm — the thing the pin is
 *  supposed to be following. `retargetToDoll` is the same call `clipArc` makes,
 *  so a divergence here is the pin's, not the retarget's. */
const pose = emptyPose()
const handFromClip = (clip: Parameters<typeof clipArc>[0], p: number, upper: number, along: number): V3 => {
  retargetToDoll(clip, p, pose, false)
  const armQ = pose.shoulderR as Q4
  const foreQ = qMul(armQ, qAxisAngle([1, 0, 0], pose.elbowR as number))
  return vAdd(vAdd(SHOULDER, qRotate(armQ, [0, -upper, 0])), qRotate(foreQ, [0, -along, 0]))
}

/** Where the axe HEAD is at tick `t` of a strike, in the yaw frame. */
const headAt = (a: Strike, t: number, charge = 0): V3 => {
  const p = strikePose(a, t, charge)
  return vAdd(p.pos, qRotate(p.rot, HEAD_POINT))
}
const palmAt = (a: Strike, t: number, charge = 0): V3 => {
  const p = strikePose(a, t, charge)
  return vAdd(p.pos, qRotate(p.rot, GRIP))
}
/** How squarely the bit faces the direction the head travelled INTO tick `t`
 *  — the same dot `sweepEdge` gates a cut on. */
const edgeLead = (a: Strike, t: number, charge = 0): number => {
  const p = strikePose(a, t, charge)
  const n = qRotate(p.rot, EDGE.edgeNormal)
  const v = vSub(headAt(a, t, charge), headAt(a, t - 1, charge))
  const l = vLen(v)
  return l > 1e-5 ? (n[0]! * v[0]! + n[1]! * v[1]! + n[2]! * v[2]!) / l : 1
}

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 21, localClient: 1 })
  const requests: HitInfo[] = []
  world.reconfigure({ localClient: 1, onLocalHitRequest: (req) => requests.push(req) })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, requests, seq }
}

/** One driven wield tick — the `shot-feedback.test.ts` harness shape. Returns
 *  the wielder frame, because the item WRITES to it (`push`, `guard`). */
const driveCtx = (
  world: SimWorld,
  axeId: number,
  w: Partial<WielderCtx> & { eye: V3; fwd: V3; wielder: number },
  ops?: Parameters<SimWorld['step']>[0],
): WielderCtx => {
  const axe = world.entities.get(axeId)!
  const wc: WielderCtx = {
    look: qIdent(),
    // The wielder's REAL body centre. The arc is authored against it, so a
    // stand-in a third of a metre out swings the axe over everything.
    bodyPos: bodyOf(world, w.wielder).currPos as unknown as V3,
    yaw: qIdent(),
    vel: [0, 0, 0],
    crouched: false,
    use: false,
    aim: false,
    drop: false,
    ...w,
  }
  axe.def.onUse!(axe.ctx, wc)
  // Ops ride a DRIVEN tick, never a bare `world.step()`. A wield tick the item
  // does not see reads as a fresh equip (`ctx.tick - lastUseTick > 1`), which
  // re-arms the draw sweep and swallows the next press.
  world.step(ops)
  return wc
}
const drive = (
  world: SimWorld,
  axeId: number,
  w: Partial<WielderCtx> & { eye: V3; fwd: V3; wielder: number },
  ops?: Parameters<SimWorld['step']>[0],
): void => {
  driveCtx(world, axeId, w, ops)
}

/** Hits the AXE dealt, by kind. A live scene has other combatants in it — a
 *  zombie that reaches the pawn swipes back, and its hit lands in the same
 *  ledger. */
const axeHits = (rs: HitInfo[]) => rs.filter((r) => r.kind === 'axe' || r.kind === 'blunt')

interface AxeStateView {
  t: number
  hits: number[]
  stop: number
  kind: 'quick' | 'heavy' | 'bash'
  shotTick: number
  shotHit: number
  shotRef: number
  charge: number
  charged: number
  warpQ: Q4
  warpDy: number
  warpDz: number
}
const axeState = (world: SimWorld, id: number): AxeStateView =>
  world.entities.get(id)!.state as unknown as AxeStateView

const bodyOf = (world: SimWorld, id: number) => {
  const ent = world.entities.get(id)!
  return world.bodies.get(ent.partIds.values().next().value!)!
}

describe('the axe is a weapon, declared', () => {
  it('takes a hip slot, one-handed, with no seat', () => {
    const w = defs.axe.wieldable!
    // `tool` is what makes carrying it a belt DECISION: the hip slots accept
    // pistols and tools alike, so the axe and a sidearm compete for one spot.
    expect(defs.axe.attach?.fits).toContain('tool')
    // One hand. A support socket would put the off hand on a haft the source
    // animation never puts it on (measured: every melee clip leaves it free).
    expect(w.support, 'the axe is one-handed').toBeUndefined()
    expect(w.supportRest).toBeUndefined()
    // No seat: an axe touches nothing, so the pin owns the pose outright —
    // which for a weapon whose arc is its hitbox is the only correct owner.
    expect(w.mount, 'an axe seats against nothing').toBeUndefined()
  })

  it('holds the haft with a wrist, not a wrench', () => {
    /**
     * THE HOLD, as arithmetic.
     *
     * The rig conforms the palm to `weaponRot ⊗ gripRot`, and the pin puts the
     * weapon at `foreQ ⊗ foreToWeapon(MELEE_ROLL)`. For the hand to be HOLDING
     * the axe rather than being cranked onto it, those have to compose back to
     * the forearm — i.e. `foreToWeapon(roll) ⊗ gripRot` must be identity.
     *
     * It was not, once: the weapon's orientation was changed to ride the
     * forearm and `gripRot` was left describing the older convention, and the
     * conform was asked for a **133° wrist offset**. The socket is DERIVED from
     * the roll now, and this is the assertion that keeps them one fact.
     */
    const haftRake = 0.22
    const foreToWeapon = qMul(
      qAxisAngle([1, 0, 0], Math.PI - haftRake),
      qAxisAngle([0, 1, 0], MELEE_ROLL),
    )
    const asked = qMul(foreToWeapon, HAFT_GRIP_ROT)
    const off = (vLen(qToRotVec(asked)) * 180) / Math.PI
    expect(off, 'the grip socket and the pin disagree about which way the axe is held').toBeLessThan(1)
  })

  it('declares the swing window (ADR 0074)', () => {
    expect(defs.axe.wieldable!.swingFlag).toBe(MeleeFlags.SWING)
  })

  it('is three strikes, and they are not the same strike', () => {
    // The quick and the overhead CUT; the bash is blunt by declaration and —
    // below — by geometry. Every strike carries a blunt profile, because an
    // edge that trails its travel is a hammer whatever the table says.
    expect(STRIKE_QUICK.hitKind).toBe('axe')
    expect(STRIKE_HEAVY.hitKind).toBe('axe')
    expect(STRIKE_BASH.hitKind).toBe('blunt')
    for (const a of [STRIKE_QUICK, STRIKE_HEAVY, STRIKE_BASH]) {
      expect(a.blunt, 'every strike says what a poll contact is worth').toBeDefined()
      expect(a.blunt!.damage).toBeLessThanOrEqual(a.damage)
    }
    expect(STRIKE_HEAVY.damage, 'the overhead is the heavy').toBeGreaterThan(STRIKE_QUICK.damage * 1.5)
    // The bash's whole point is the shove: over the pawn's own stagger shelf,
    // for a strike that barely scratches.
    expect(STRIKE_BASH.impulse).toBeGreaterThanOrEqual(STRIKE_QUICK.impulse)
    expect(STRIKE_BASH.damage).toBeLessThan(STRIKE_QUICK.damage / 3)
    // Authored arcs for the two that leave the clip bank; the quick IS a clip.
    expect(STRIKE_HEAVY.arc, 'the overhead walks its own keys').toBeDefined()
    expect(STRIKE_BASH.arc, 'the bash walks its own keys').toBeDefined()
    expect(STRIKE_QUICK.arc, 'the quick cut is the descending clip').toBeUndefined()
  })
})

describe('the arc the damage is computed from IS the arc that is drawn', () => {
  /**
   * THE INVARIANT THE WHOLE DESIGN RESTS ON.
   *
   * The sim pins the axe along `clipArc`, and the drawn body is posed from the
   * same clip at the same p. If those ever drift, the player watches a hit land
   * somewhere the blade visibly is not — the one failure a melee weapon cannot
   * survive, and the reason the arc is SAMPLED from the clip rather than
   * authored to resemble it.
   *
   * So this asserts the property that makes the drift impossible: the grip the
   * pin computes lies in the clip's own DIRECTION from the shoulder, and never
   * further than the arm goes (`REACH_MAX`) — an IK solver asked for the
   * impossible does not reach as far as it can, it folds.
   */
  it('pins the grip along the clip\'s own arm, never past what the arm can reach', () => {
    const UPPER = 0.33
    const GRIP_ALONG = 0.29
    const clip = STRIKE_QUICK.clip
    for (let i = 0; i <= 20; i++) {
      const p = STRIKE_QUICK.from + STRIKE_QUICK.span * (i / 20)
      const arc = clipArc(clip, p, GRIP)
      const palm = vAdd(arc.pos, qRotate(arc.rot, GRIP))
      const out = vSub(palm, SHOULDER)
      const reach = vLen(out)
      expect(reach, `${p}: past the arm`).toBeLessThanOrEqual(REACH_MAX + 0.001)

      const want = vSub(handFromClip(clip, p, UPPER, GRIP_ALONG), SHOULDER)
      const wl = vLen(want)
      const cos =
        (out[0]! * want[0]! + out[1]! * want[1]! + out[2]! * want[2]!) / (reach * wl)
      expect(cos, `${p}: the pin left the clip's own arm direction`).toBeGreaterThan(0.995)
    }
  })

  /**
   * ── THE EDGE LEADS EVERY CUT ─────────────────────────────────────────────
   *
   * The requirement this whole pass was for: the BIT is what hits, facing
   * the way it travels. `sweepEdge` gates a cut on exactly this dot
   * (`EDGE_GATE`, cos 55°), so a stroke that failed it would not miss — it
   * would land as a hammer blow. Every live tick of both cuts is asserted, not
   * the best one: one trailing tick is one hit that reads wrong.
   */
  it('leads with the edge through every live tick of the quick cut', () => {
    for (let t = STRIKE_QUICK.hitFrom; t <= STRIKE_QUICK.hitTo; t++) {
      expect(edgeLead(STRIKE_QUICK, t), `tick ${t}: the bit is not facing its travel`).toBeGreaterThan(EDGE_GATE)
    }
  })

  it('leads with the edge through every live tick of the overhead, charged or not', () => {
    for (const c of [0.3, 1]) {
      for (let t = STRIKE_HEAVY.hitFrom; t <= STRIKE_HEAVY.hitTo; t++) {
        expect(edgeLead(STRIKE_HEAVY, t, c), `tick ${t} at charge ${c}`).toBeGreaterThan(EDGE_GATE)
      }
    }
  })

  it('leads with the POLL on the bash, so the gate calls it blunt', () => {
    // The outward half of the live window is the shove; the return travels
    // into nothing. `DEAD_TAIL` in the axe ends the live window before the
    // return anyway — this pins the geometry the gate sees.
    const out = STRIKE_BASH.hitFrom + Math.floor((STRIKE_BASH.hitTo - STRIKE_BASH.hitFrom) * 0.85)
    for (let t = STRIKE_BASH.hitFrom; t <= out; t++) {
      expect(edgeLead(STRIKE_BASH, t), `tick ${t}: the bit is leading a bash`).toBeLessThan(EDGE_GATE)
    }
    // …and it is a thrust: the fist goes forward of the guard and comes back.
    const thrust = palmAt(STRIKE_BASH, Math.round(STRIKE_BASH.ticks * 0.4))[2]! - palmAt(STRIKE_BASH, 0)[2]!
    expect(-thrust, 'the bash does not go forward').toBeGreaterThan(0.1)
    expect(vLen(vSub(palmAt(STRIKE_BASH, STRIKE_BASH.ticks), palmAt(STRIKE_BASH, 0))), 'the bash ends on the guard').toBeLessThan(0.01)
  })

  /**
   * ── EVERY CUT DESCENDS ───────────────────────────────────────────────────
   *
   * One head, one bit, one roll: a stroke that came UP would lead with the
   * poll. So both cuts fall, and they fall from a height that matters — the
   * quick cut's window opens at the neck and closes below the hip, which is
   * what makes a head hit a matter of timing rather than luck.
   */
  it('the quick cut opens at the neck and falls past the hip', () => {
    const open = headAt(STRIKE_QUICK, STRIKE_QUICK.hitFrom)
    const close = headAt(STRIKE_QUICK, STRIKE_QUICK.hitTo)
    expect(open[1]!, 'the window should open near shoulder height').toBeGreaterThan(SHOULDER[1]! - 0.15)
    expect(close[1]!, 'and close below the hip').toBeLessThan(0)
    expect(open[1]! - close[1]!, 'a cut, not a poke').toBeGreaterThan(0.5)
  })

  it('the overhead goes over the top and lands at head height, out in front', () => {
    let peak = -Infinity
    for (let t = 0; t <= STRIKE_HEAVY.ticks; t++) peak = Math.max(peak, headAt(STRIKE_HEAVY, t, 1)[1]!)
    expect(peak, 'the head should clear the wielder\'s own head').toBeGreaterThan(SHOULDER[1]! + 0.6)
    // The strike key: haft out, edge down, the head at a standing target's
    // neck and nearly a metre out. The aim moves it from here by ±0.25.
    const strike = headAt(STRIKE_HEAVY, Math.round(STRIKE_HEAVY.ticks * 0.5), 1)
    expect(-strike[2]!, 'the strike key is not out in front').toBeGreaterThan(0.85)
    expect(Math.abs(strike[1]! - 0.5), 'the strike key is not at head height').toBeLessThan(0.15)
    expect(headAt(STRIKE_HEAVY, STRIKE_HEAVY.hitTo, 1)[1]!, 'and it follows through low').toBeLessThan(0)
  })

  it('reaches in FRONT of the wielder while the edge is live', () => {
    // The bar comes from the geometry: the tracer ball is 0.13 and a normal
    // zombie's capsule is r 0.32, so a head `d` metres in front reaches a
    // target centre at `d + 0.45`. At 0.65 that is 1.1 m — inside a zombie's
    // own 1.6 m swipe, but close enough that one step covers it.
    for (const [name, a, c] of [['quick', STRIKE_QUICK, 0], ['overhead', STRIKE_HEAVY, 1]] as const) {
      let far = -Infinity
      for (let t = a.hitFrom; t <= a.hitTo; t++) far = Math.max(far, -headAt(a, t, c)[2]!)
      expect(far, `the ${name}'s edge never gets far enough forward`).toBeGreaterThan(0.65)
    }
  })

  it('moves the edge further than the tracer ball in one tick, so a point test would tunnel', () => {
    // The measured justification for sweeping the tracers (docs/melee.md §5).
    // The overhead is the fast one: if it ever stops being true the sweep is
    // free to become a point test — and if it silently stops being true, the
    // sweep stops mattering and nobody notices until hits pass through bodies.
    let step = 0
    for (let t = STRIKE_HEAVY.hitFrom; t <= STRIKE_HEAVY.hitTo; t++) {
      step = Math.max(step, vLen(vSub(headAt(STRIKE_HEAVY, t, 1), headAt(STRIKE_HEAVY, t - 1, 1))))
    }
    expect(step, 'head travel in one tick, against the tracer ball').toBeGreaterThan(EDGE.radius)
  })

  it('never asks the arm for more than it has, on any strike', () => {
    for (const [name, a, c, slack] of [['quick', STRIKE_QUICK, 0, 0], ['overhead', STRIKE_HEAVY, 1, 0], ['bash', STRIKE_BASH, 0, 0.08]] as const) {
      for (let t = 0; t <= a.ticks; t++) {
        expect(vLen(vSub(palmAt(a, t, c), SHOULDER)), `${name} tick ${t}`).toBeLessThanOrEqual(REACH_MAX + slack + 0.001)
      }
    }
  })
})

/**
 * ── THE COCKED STANCE ────────────────────────────────────────────────────
 *
 * Hold to raise: the fist goes from the hip to above and behind the shoulder,
 * AROUND the arm root rather than through it, and the overhead opens on
 * exactly the still it arrives at.
 */
describe('the charge', () => {
  it('raises the head above and behind the shoulder, reach falling all the way', () => {
    const reachOf = (c: number): number =>
      vLen(vSub(vAdd(chargeRestPose(c).pos, qRotate(chargeRestPose(c).rot, GRIP)), SHOULDER))
    let last = Infinity
    for (let i = 0; i <= 8; i++) {
      const r = reachOf(i / 8)
      // Non-increasing: a raise that dipped through the shoulder is an IK
      // solve folding the arm into the chest — measured, and fixed, once.
      expect(r, `step ${i} reaches further than step ${i - 1}`).toBeLessThanOrEqual(last + 1e-6)
      expect(r, `step ${i} is inside the shoulder`).toBeGreaterThan(0.2)
      last = r
    }
    const top = chargeRestPose(1)
    const head = vAdd(top.pos, qRotate(top.rot, HEAD_POINT))
    expect(head[1]!, 'the head should be well above the shoulder').toBeGreaterThan(SHOULDER[1]! + 0.4)
    expect(head[2]!, 'and behind it').toBeGreaterThan(0)
    // A bent, loaded arm — not a signpost.
    expect(reachOf(1), 'a raised arm is a loaded one').toBeLessThan(reachOf(0) - 0.15)
  })

  it('the overhead opens on the cocked still', () => {
    const still = chargeRestPose(1)
    const open = strikePose(STRIKE_HEAVY, 0, 1)
    expect(vLen(vSub(open.pos, still.pos)), 'the release would jump').toBeLessThan(0.02)
  })

  it('survives the wire, which is a byte', () => {
    // Three bits of the weapon's own `animFlags`, alongside the window bits —
    // so a replica raises its arm to the height the holder actually held.
    for (const c of [0, 0.25, 0.5, 1]) {
      const packed = meleeFlags({ t: -1 } as never, false, false, c)
      expect(packed & 0xff, 'must fit the u8 the state packet writes').toBe(packed)
      expect(Math.abs(chargeOf(packed) - c), `charge ${c} round-trips`).toBeLessThanOrEqual(0.5 / 7)
    }
    // …and it must not collide with the window bits it shares the byte with.
    const both = meleeFlags({ t: 0 } as never, true, true, 1, true)
    expect(both & 0xff).toBe(both)
    expect(both & MeleeFlags.SWING).toBeTruthy()
    expect(both & MeleeFlags.GUARD).toBeTruthy()
    expect(both & MeleeFlags.DOWN).toBeTruthy()
    expect(both & MeleeFlags.BASH).toBeTruthy()
    expect(chargeOf(both)).toBe(1)
  })
})

/**
 * A TAP is press-then-RELEASE, because the release is what swings: the button
 * is a charge, and holding it raises the arm instead of repeating.
 */
const tap = (
  world: Parameters<typeof drive>[0],
  axe: number,
  inp: Record<string, unknown>,
): void => {
  drive(world, axe, { ...inp, use: true } as never)
  drive(world, axe, { ...inp, use: false } as never)
}

describe('the input grammar', () => {
  const eye: V3 = [0, 1.76, 0]
  const fwd: V3 = [0, 0, -1]

  /** Equip the axe and settle the draw sweep. */
  const armed = async () => {
    const s = await setup()
    const wielder = s.seq.spawn('pawn', [0, 1, 0], qIdent(), 0)
    const axe = s.seq.spawn('axe', [0, 1, 0], qIdent(), 0)
    s.world.step(s.seq.drain())
    for (let t = 0; t < 30; t++) s.world.step()
    for (let t = 0; t < 20; t++) drive(s.world, axe, { eye, fwd, wielder })
    return { ...s, wielder, axe }
  }

  it('a TAP is the quick cut, and it ends', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    tap(world, axe, { eye, fwd, wielder })
    const s = axeState(world, axe)
    expect(s.t, 'the release opens the swing').toBe(0)
    expect(s.kind).toBe('quick')
    expect(s.charged, 'a tap spends nothing').toBe(0)
    expect(ent.animFlags & MeleeFlags.SWING, 'swinging').toBeTruthy()
    expect(ent.animFlags & MeleeFlags.DOWN, 'the quick cut streams the DOWN bit').toBeTruthy()
    expect(ent.animFlags & MeleeFlags.BASH).toBe(0)
    expect(chargeOf(ent.animFlags)).toBe(0)
    for (let t = 0; t < 60; t++) drive(world, axe, { eye, fwd, wielder })
    expect(axeState(world, axe).t, 'the swing should be over').toBe(-1)
    expect(ent.animFlags & MeleeFlags.SWING, 'at rest, no window').toBe(0)
  })

  /**
   * ── HOLDING RAISES THE ARM; RELEASING SWINGS THE OVERHEAD ───────────────
   *
   * A hold that re-fires can never also be a hold that loads, because the
   * first repeat spends the charge the player is still building. A held
   * button visibly does something for every tick it is held, and the release
   * always spends it.
   */
  it('a HELD button cocks the axe, and the release is the aimed overhead', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    for (let t = 0; t < 40; t++) drive(world, axe, { eye, fwd, wielder, use: true })
    const held = axeState(world, axe)
    expect(held.charge, 'holding should charge to full').toBe(1)
    expect(held.t, 'and must NOT have swung on its own').toBe(-1)
    expect(chargeOf(ent.animFlags), 'the stance streams the charge').toBe(1)

    const wc = driveCtx(world, axe, { eye, fwd, wielder })
    const swinging = axeState(world, axe)
    expect(swinging.t, 'the release opens the swing').toBe(0)
    expect(swinging.kind).toBe('heavy')
    expect(swinging.charged, 'and it carries the charge it was released at').toBe(1)
    expect(swinging.charge, 'while the builder resets, so the next hold starts clean').toBe(0)
    expect(chargeOf(ent.animFlags), 'the running overhead streams its charge').toBe(1)
    expect(ent.animFlags & MeleeFlags.DOWN, 'the overhead is not the quick cut').toBe(0)
    // THE STEP-IN: the item asks the pawn for a lunge, forward, once.
    expect(wc.push, 'the overhead asks for a step-in').toBeDefined()
    expect(-wc.push![2]!, 'forward').toBeGreaterThan(1)
    expect(driveCtx(world, axe, { eye, fwd, wielder }).push, 'and only on the release tick').toBeUndefined()
  })

  it('a hold that changes its mind below the commit point is the quick cut', async () => {
    const { world, axe, wielder } = await armed()
    for (let t = 0; t < 5; t++) drive(world, axe, { eye, fwd, wielder, use: true })
    expect(axeState(world, axe).charge).toBeGreaterThan(0)
    expect(axeState(world, axe).charge).toBeLessThan(0.3)
    drive(world, axe, { eye, fwd, wielder })
    expect(axeState(world, axe).kind).toBe('quick')
    expect(axeState(world, axe).t).toBe(0)
  })

  it('announces the cuts and the hit on different ids', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    const seen = new Set<number>()
    let lastSeq = ent.animActionSeq
    for (let t = 0; t < 200; t++) {
      // MASHING, not holding: a held button charges, so a test that never lets
      // go never swings.
      drive(world, axe, { eye, fwd, wielder, use: t % 4 === 0 })
      if (ent.animActionSeq !== lastSeq) {
        lastSeq = ent.animActionSeq
        seen.add(ent.animAction)
      }
    }
    expect(seen.has(ACTION_SWING), 'the quick cut announces').toBe(true)
    // A whiff that sounds like a kill is the worst lie a melee weapon tells.
    expect(new Set([ACTION_SWING, ACTION_HEAVY, ACTION_IMPACT]).size).toBe(3)
    expect(STRIKE_QUICK.action).toBe(ACTION_SWING)
    expect(STRIKE_HEAVY.action).toBe(ACTION_HEAVY)
  })

  /**
   * RMB raises the block; LMB from it is the poll bash. The block is a
   * REQUEST to the pawn (`WielderCtx.guard`) — the damage path honours it.
   */
  it('raises a guard on RMB, asks the pawn to block, and bashes from it', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    let wc = driveCtx(world, axe, { eye, fwd, wielder })
    expect(wc.guard, 'no block at the carry').toBeUndefined()
    for (let t = 0; t < 30; t++) wc = driveCtx(world, axe, { eye, fwd, wielder, aim: true })
    expect(ent.animFlags & MeleeFlags.GUARD, 'RMB should raise the guard').toBeTruthy()
    expect(wc.guard, 'a raised guard asks the pawn to stop most of a frontal hit').toBeGreaterThan(0.5)
    expect(wc.guard!).toBeLessThan(1)

    tap(world, axe, { eye, fwd, wielder, aim: true })
    const s = axeState(world, axe)
    expect(s.kind, 'LMB from the block is the bash').toBe('bash')
    expect(ent.animFlags & MeleeFlags.BASH, 'and it streams as one').toBeTruthy()
    expect(ent.animFlags & MeleeFlags.SWING, 'and it is a swing').toBeTruthy()
    expect(ent.animFlags & MeleeFlags.DOWN).toBe(0)
    // The block drops for the length of the swing: the arm is busy.
    expect(driveCtx(world, axe, { eye, fwd, wielder, aim: true }).guard).toBeUndefined()
    for (let t = 0; t < 40; t++) wc = driveCtx(world, axe, { eye, fwd, wielder, aim: true })
    expect(axeState(world, axe).t, 'the bash is short').toBe(-1)
    expect(wc.guard, 'and the block is back when it ends').toBeGreaterThan(0.5)
  })

  it('lets the guard rise WHILE a swing is still running', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    drive(world, axe, { eye, fwd, wielder, use: true })
    let sawGuardMidSwing = false
    for (let t = 0; t < 40; t++) {
      drive(world, axe, { eye, fwd, wielder, aim: true })
      const s = axeState(world, axe)
      if (s.t >= 0 && (ent.animFlags & MeleeFlags.GUARD) !== 0) sawGuardMidSwing = true
    }
    expect(
      sawGuardMidSwing,
      'a held RMB during a blow should arm the rest pose so the block is waiting when it ends',
    ).toBe(true)
  })
})

describe('the strike', () => {
  const eye: V3 = [0, 1.76, 0]
  const fwd: V3 = [0, 0, -1]

  const armedWith = async (spawnTarget?: (seq: LocalSequencer, at: V3) => void) => {
    const s = await setup()
    const wielder = s.seq.spawn('pawn', [0, 1, 0], qIdent(), 0)
    const axe = s.seq.spawn('axe', [0, 1, 0], qIdent(), 0)
    s.world.step(s.seq.drain())
    for (let t = 0; t < 30; t++) s.world.step()
    for (let t = 0; t < 25; t++) drive(s.world, axe, { eye, fwd, wielder })
    if (spawnTarget) {
      spawnTarget(s.seq, bodyOf(s.world, wielder).currPos as unknown as V3)
      drive(s.world, axe, { eye, fwd, wielder }, s.seq.drain())
    }
    s.requests.length = 0
    return { ...s, wielder, axe }
  }

  it('cuts what stands where the edge passes — once per swing, never the wielder', async () => {
    // A REAL pawn wields it: a pawn brings a capsule and thirteen doll parts,
    // every one of them inside the arc, so "never the hand holding it" is a
    // claim with something to fail against. A crate rather than a zombie on
    // purpose: this test is about the SWEEP, and a zombie walks, hibernates
    // its doll and demotes itself out of the broadphase when no pawn is near.
    const { world, axe, wielder } = await armedWith((seq, at) => {
      const edge = headAt(STRIKE_QUICK, STRIKE_QUICK.hitFrom + 3)
      seq.spawn('crate', [at[0]! + edge[0]!, at[1]! + edge[1]!, at[2]! + edge[2]!], qIdent(), 0)
    })
    tap(world, axe, { eye, fwd, wielder })
    let hits = 0
    for (let t = 0; t < 50; t++) {
      drive(world, axe, { eye, fwd, wielder })
      hits = Math.max(hits, axeState(world, axe).hits.length)
    }
    const st = axeState(world, axe)
    expect(hits, 'the swing should connect').toBeGreaterThan(0)
    // A crate is not `hittable()`, so it takes the impulse directly and the
    // record reads SURFACE rather than flesh — the same routing split
    // `kit.fireShot` makes.
    expect(st.shotHit, 'a prop is a surface hit').toBe(1)
    expect(st.shotTick).toBeGreaterThan(0)
    expect(st.hits, 'never the hand holding it').not.toContain(wielder)
    // ONE hit per body per swing, however many ticks the window stays open.
    expect(new Set(st.hits).size).toBe(st.hits.length)
    // …and the CONNECT announced itself as a CUT: the crate met the bit.
    expect(world.entities.get(axe)!.animAction).toBe(ACTION_IMPACT)
  })

  it('misses when nothing is in the arc', async () => {
    const { world, requests, axe, wielder } = await armedWith((seq) => {
      seq.spawn('zombie', [0, 0.9, -6], qIdent(), 0) // well out of reach
    })
    tap(world, axe, { eye, fwd, wielder })
    for (let t = 0; t < 50; t++) drive(world, axe, { eye, fwd, wielder })
    expect(axeHits(requests).length, 'a whiff is a whiff').toBe(0)
    expect(axeState(world, axe).stop, 'and nothing to stop on').toBe(0)
  })

  it('lands on a zombie in front, on its skin, bowls it, and the pin stops in it', async () => {
    /**
     * The one that would have caught `SwordAttack`: whether the edge goes
     * anywhere near the thing the player is FACING. The impulse is over the
     * pawn's `STAGGER_IMPULSE` of 40 deliberately.
     *
     * And the reaction contract (ADR 0089): the hit's POINT is on the target's
     * skin — projected from the tracer sample — with the edge's own travel as
     * its direction, so the victim's narrow phase (ADR 0069) finds the part
     * the edge went into and the doll answers there. Then the pin STOPS: for
     * `stop` ticks the axe does not move, which is the bite.
     */
    let zombie = -1
    const { world, requests, axe, wielder } = await armedWith((seq) => {
      zombie = seq.spawn('zombie', [0, 0.9, -1.2], qIdent(), 0)
    })
    tap(world, axe, { eye, fwd, wielder })
    let stopped: { pos: V3; t: number } | null = null
    let frozen = 0
    for (let t = 0; t < 60; t++) {
      drive(world, axe, { eye, fwd, wielder })
      const s = axeState(world, axe)
      // In the WIELDER's frame: the pin rides the body, and a stopped pin is
      // one that holds still against it, not against the world. The tolerance
      // is the pawn's own drift within a tick (the pin is placed before the
      // step, the body read after it) — a stroke moves the head 0.06–0.19.
      const p = vSub(bodyOf(world, axe).currPos as unknown as V3, bodyOf(world, wielder).currPos as unknown as V3)
      if (s.stop > 0 && !stopped) stopped = { pos: [p[0]!, p[1]!, p[2]!], t: s.t }
      else if (stopped && s.stop > 0) {
        expect(s.t, 'the clock holds while the pin is stopped').toBe(stopped.t)
        expect(vLen(vSub(p, stopped.pos)), 'the pin moved during the stop').toBeLessThan(0.02)
        frozen++
      }
    }
    const hits = axeHits(requests)
    expect(hits.length, 'the strike never reached a body 1.2 m dead ahead').toBeGreaterThan(0)
    const h = hits[0]!
    expect(h.kind, 'the edge led, so it is a cut').toBe('axe')
    expect(h.impulse!, 'the strike bowls a body').toBeGreaterThan(40)
    const zc = bodyOf(world, zombie).currPos as unknown as V3
    const r = world.entities.get(zombie)!.ctx.part('body').boundRadius()
    expect(vLen(vSub(h.point!, zc)), 'the contact point should sit on the target\'s skin').toBeLessThan(r + 0.05)
    expect(h.dir![1]!, 'a descending cut travels DOWN into the part').toBeLessThan(0)
    expect(stopped, 'the pin should stop in the body').not.toBeNull()
    expect(frozen, 'for more than a frame').toBeGreaterThanOrEqual(2)
  })

  it('the overhead aims onto a target off the line, and hits harder', async () => {
    let zombie = -1
    const { world, requests, axe, wielder } = await armedWith((seq) => {
      // A quarter-metre off the wielder's line: inside the 20° the aim may
      // turn, outside where an unaimed overhead would land.
      zombie = seq.spawn('zombie', [-0.25, 0.9, -1.2], qIdent(), 0)
    })
    void zombie
    for (let t = 0; t < 40; t++) drive(world, axe, { eye, fwd, wielder, use: true })
    drive(world, axe, { eye, fwd, wielder })
    const s = axeState(world, axe)
    expect(s.kind).toBe('heavy')
    expect(s.warpQ[3], 'the line should have turned toward the target').toBeLessThan(1 - 1e-6)
    // A turn of at most 20° about the shoulder.
    expect((vLen(qToRotVec(s.warpQ)) * 180) / Math.PI).toBeLessThanOrEqual(20.01)
    expect(Math.abs(s.warpDy)).toBeLessThanOrEqual(0.25)
    for (let t = 0; t < 60; t++) drive(world, axe, { eye, fwd, wielder })
    const hits = axeHits(requests)
    expect(hits.length, 'the aimed overhead never reached the body').toBeGreaterThan(0)
    expect(hits[0]!.kind).toBe('axe')
    expect(hits[0]!.amount, 'a full-charge overhead').toBeGreaterThanOrEqual(STRIKE_HEAVY.damage)
  })

  it('the bash from the guard is blunt and it shoves', async () => {
    const { world, requests, axe, wielder } = await armedWith((seq) => {
      seq.spawn('zombie', [0, 0.9, -0.9], qIdent(), 0)
    })
    for (let t = 0; t < 20; t++) drive(world, axe, { eye, fwd, wielder, aim: true })
    tap(world, axe, { eye, fwd, wielder, aim: true })
    expect(axeState(world, axe).kind).toBe('bash')
    for (let t = 0; t < 30; t++) drive(world, axe, { eye, fwd, wielder, aim: true })
    const hits = axeHits(requests)
    expect(hits.length, 'the bash never reached a body at arm\'s length').toBeGreaterThan(0)
    expect(hits[0]!.kind, 'the poll led, so it is blunt').toBe('blunt')
    expect(hits[0]!.impulse!, 'over the stagger shelf').toBeGreaterThanOrEqual(40)
    expect(hits[0]!.amount).toBeLessThan(STRIKE_QUICK.damage / 2)
  })
})

/**
 * ── THE BLOCK, on the pawn's side ────────────────────────────────────────
 *
 * The item asks (`WielderCtx.guard`), the pawn remembers (`PlayerState.guard`)
 * and the damage path answers: a frontal hit is scaled by the guard, plays the
 * block's own beat and does not stagger. A hit from behind is a hit.
 */
describe('the block', () => {
  const hitFrom = (dir: V3, amount = 40): HitEvent => ({
    part: 'body',
    point: [0, 1, 0],
    dir,
    amount,
    impulse: 20,
    kind: 'axe',
    source: 99,
  })

  const pawnUp = async () => {
    const s = await setup()
    const pawn = s.seq.spawn('pawn', [0, 1, 0], qIdent(), 0)
    s.world.step(s.seq.drain())
    for (let t = 0; t < 30; t++) s.world.step()
    const ent = s.world.entities.get(pawn)!
    const st = ent.state as unknown as PlayerState
    return { ...s, pawn, ent, st }
  }

  it('scales a frontal hit by the guard and plays the block instead of the flinch', async () => {
    const { ent, st, world } = await pawnUp()
    const full = st.health
    // Unguarded first: the reference cost of this hit.
    ent.def.onHit!(ent.ctx, hitFrom([0, 0, 1]))
    const unguarded = full - st.health
    expect(unguarded).toBeGreaterThan(0)
    expect(st.staggerTicks, 'an unguarded hit staggers').toBeGreaterThan(0)
    world.step()
    st.health = full
    st.staggerTicks = 0
    // The item asked for a 0.65 block this tick.
    st.guard = 0.65
    ent.def.onHit!(ent.ctx, hitFrom([0, 0, 1]))
    const guarded = full - st.health
    expect(guarded, 'the guard should stop most of it').toBeLessThan(unguarded * 0.5)
    expect(guarded, 'but not all of it').toBeGreaterThan(0)
    expect(st.staggerTicks, 'a blocked hit does not stagger').toBe(0)
    expect(ent.animAction, 'and plays the block\'s beat').toBe(ACTION_BLOCKED)
  })

  it('a hit from behind ignores the guard', async () => {
    const { ent, st } = await pawnUp()
    const full = st.health
    st.guard = 0.65
    ent.def.onHit!(ent.ctx, hitFrom([0, 0, -1]))
    const fromBehind = full - st.health
    st.health = full
    st.guard = 0
    ent.def.onHit!(ent.ctx, hitFrom([0, 0, -1]))
    expect(fromBehind, 'a guard faces forward').toBe(full - st.health)
    expect(ent.animAction).not.toBe(ACTION_BLOCKED)
  })
})
