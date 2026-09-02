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
  ARM_TO_WRIST,
  EDGE_GATE,
  HAFT_GRIP_ROT,
  MELEE_ROLL,
  MELEE_COCKED,
  MeleeFlags,
  REACH_MAX,
  SHOULDER,
  chargeOf,
  clipArc,
  meleeFlags,
  swingAt,
  type Strike,
} from '../../content/weapons/melee'
import {
  ACTION_HEAVY,
  ACTION_IMPACT,
  ACTION_SWING,
  EDGE,
  HEAD_POINT,
  STRIKE_RIPOSTE,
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
 * arc, that the EDGE leads every cut, that no strike or stance puts the arm
 * where an arm cannot go, that a swing cannot hit the same body twice or the
 * hand holding it once, and that the three verbs — quick cut, aimed overhead,
 * riposte from the block — are the three the input grammar promises.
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
  kind: 'quick' | 'heavy' | 'riposte'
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
    const haftRake = 0.5 // `HAFT_RAKE` — the hammer grip (ADR 0093), not exported on purpose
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
    // All three CUT. Every strike carries a blunt profile as well, because an
    // edge that trails its travel is a hammer whatever the table says.
    for (const a of [STRIKE_QUICK, STRIKE_HEAVY, STRIKE_RIPOSTE]) {
      expect(a.hitKind).toBe('axe')
      expect(a.blunt, 'every strike says what a poll contact is worth').toBeDefined()
      expect(a.blunt!.damage).toBeLessThanOrEqual(a.damage)
      // …and every strike is a SEGMENT OF A CLIP (ADR 0090): the arm goes
      // only where the actor's arm went.
      expect(a.clip).toBeDefined()
      expect(a.span).toBeGreaterThan(0)
    }
    expect(STRIKE_HEAVY.damage, 'the overhead is the heavy').toBeGreaterThan(STRIKE_QUICK.damage * 1.5)
    // The riposte's whole point is the shove: over the pawn's own stagger
    // shelf, for a cut that scratches.
    expect(STRIKE_RIPOSTE.impulse).toBeGreaterThanOrEqual(STRIKE_QUICK.impulse)
    expect(STRIKE_RIPOSTE.damage).toBeLessThan(STRIKE_QUICK.damage)
    // The short one — it opens on the guard, so it has no wind-up to spend
    // ticks on, where the quick cut spends twelve of its eighteen being
    // raised (ADR 0092). Against the quick's STROKE it is the same length.
    expect(STRIKE_RIPOSTE.ticks, 'and it is the short one').toBeLessThan(STRIKE_QUICK.ticks)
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
   * ── THE WIND-UP'S OWN TICKS ARE NOT THE STROKE'S (ADR 0092) ────────────
   *
   * `swingAt` is the one place a strike's clock becomes a clip position, and
   * `hold` is the whole of what makes a wind-up possible: the pin stands on
   * the opening frame while it is being raised, and the stroke then plays
   * over what is left rather than being stretched across both.
   *
   * The second half is the compatibility contract, and it is the reason the
   * riposte's numbers did not have to move: a strike that declares no hold
   * walks exactly `t / ticks`, so the expression is the old one.
   */
  it('holds the stroke\'s opening frame for the length of the wind-up', () => {
    const a = STRIKE_QUICK
    const hold = a.hold!
    expect(hold, 'the quick cut is the strike this exists for').toBeGreaterThan(0)
    for (let t = 0; t <= hold; t++) {
      expect(swingAt(a, t).p, `tick ${t} has walked off the opening frame`).toBeCloseTo(a.from, 6)
    }
    // …and then the WHOLE span plays over what is left, which is what makes
    // the fall faster rather than the same fall spread thinner.
    expect(swingAt(a, hold + 1).p, 'the stroke never starts').toBeGreaterThan(a.from)
    expect(swingAt(a, a.ticks).p, 'the stroke never finishes').toBeCloseTo(a.from + a.span, 6)
    const mid = swingAt(a, Math.round((hold + a.ticks) / 2)).p
    expect(mid, 'the halfway frame is not halfway through the span')
      .toBeCloseTo(a.from + a.span / 2, 2)
  })

  it('walks t/ticks exactly for a strike that declares no wind-up', () => {
    const a = STRIKE_RIPOSTE
    expect(a.hold, 'the riposte opens on the guard — there is nothing to raise').toBeUndefined()
    for (let t = 0; t <= a.ticks; t++) {
      expect(swingAt(a, t).p).toBeCloseTo(a.from + a.span * (t / a.ticks), 6)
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

  it('the riposte is a POLL BASH — a backhand at a forehand\'s roll trails its edge', () => {
    // The roll is the chop's (`MELEE_ROLL`), a forehand's, and the hook is
    // a backhand: the two travel antiparallel, so what leads the hook is the
    // hammer face, on every tick, and the gate lands it on the blunt profile
    // (ADR 0093). No wrist can turn it — swept, the best `leadRoll` for the
    // edge was 2.6 rad, a hand re-cranked onto the haft — so there is none.
    expect(STRIKE_RIPOSTE.leadRoll, 'a wrist that could only wring').toBeUndefined()
    for (let t = STRIKE_RIPOSTE.hitFrom; t <= STRIKE_RIPOSTE.hitTo; t++) {
      expect(edgeLead(STRIKE_RIPOSTE, t), `tick ${t}: the bit is leading — this is not a bash`).toBeLessThan(0)
    }
    // …and the two profiles are one, so nothing depends on which a contact
    // happens to gate onto.
    expect(STRIKE_RIPOSTE.blunt!.damage).toBe(STRIKE_RIPOSTE.damage)
    expect(STRIKE_RIPOSTE.blunt!.impulse).toBe(STRIKE_RIPOSTE.impulse)
  })
  /**
   * ── EVERY CUT DESCENDS ───────────────────────────────────────────────────
   *
   * One head, one bit, one roll: a stroke that came UP would lead with the
   * poll. So both cuts fall, and they fall from a height that matters — the
   * quick cut's window opens at the neck and closes below the hip, which is
   * what makes a head hit a matter of timing rather than luck.
   */
  it('the chop opens out to the right at neck height and crosses the front, blade to the target', () => {
    // The one axe stroke in the bank (ADR 0093): a forehand from the
    // carrying side into the front. It does not fall — a zombie's head is
    // at neck height and this is the line through it — so what is pinned is
    // the CROSSING and the FACING: the head starts well outboard, finishes
    // at the centreline a metre out, and the bit looks at a chest in front
    // through the first half of the window rather than at the floor.
    const open = headAt(STRIKE_QUICK, STRIKE_QUICK.hitFrom)
    const close = headAt(STRIKE_QUICK, STRIKE_QUICK.hitTo)
    expect(open[0]!, 'the window should open outboard, on the carrying side').toBeGreaterThan(0.5)
    expect(close[0]!, 'and close across the centreline').toBeLessThan(0)
    expect(-open[2]!, 'out in front the whole way').toBeGreaterThan(0.8)
    expect(-close[2]!).toBeGreaterThan(0.8)
    for (let t = STRIKE_QUICK.hitFrom; t <= STRIKE_QUICK.hitTo; t++) {
      expect(headAt(STRIKE_QUICK, t)[1]!, `tick ${t}: not at neck height`).toBeGreaterThan(SHOULDER[1]!)
      expect(headAt(STRIKE_QUICK, t)[1]!, `tick ${t}: over the head`).toBeLessThan(SHOULDER[1]! + 0.45)
    }
    // Facing: the bit against the line to a chest 1.2 m out, first two live
    // ticks — 0.93 / 0.95 measured. The stroke this replaced scored −0.58.
    const chest: V3 = [0, 0.6, -1.2]
    for (let t = STRIKE_QUICK.hitFrom; t <= STRIKE_QUICK.hitFrom + 1; t++) {
      const p = strikePose(STRIKE_QUICK, t)
      const bit = qRotate(p.rot, EDGE.edgeNormal)
      const to = vSub(chest, headAt(STRIKE_QUICK, t))
      const l = vLen(to)
      expect((bit[0]! * to[0]! + bit[1]! * to[1]! + bit[2]! * to[2]!) / l, `tick ${t}: the bit is not looking at the target`)
        .toBeGreaterThan(0.8)
    }
  })
  it('the heavy opens on the cocked still and is the fast one', () => {
    // Same chop, from its ready frame — which IS the still — so the release
    // has nothing to throw; and it moves faster than the quick cut, because
    // the same stroke plays over fewer ticks (ADR 0093). That, the hold it
    // came from, the aim, the step-in and the hit-stop are its whole weight.
    const still = chargeRestPose(1)
    const open = strikePose(STRIKE_HEAVY, 0, 1)
    expect(vLen(vSub(open.pos, still.pos)), 'the heavy does not open where the hold left it').toBeLessThan(0.02)
    expect(headAt(STRIKE_HEAVY, 0, 1)[1]!, 'the opening is not high').toBeGreaterThan(SHOULDER[1]! + 0.25)
    const stepOf = (a: Strike, c: number): number => {
      let step = 0
      for (let t = a.hitFrom; t <= a.hitTo; t++) step = Math.max(step, vLen(vSub(headAt(a, t, c), headAt(a, t - 1, c))))
      return step
    }
    expect(stepOf(STRIKE_HEAVY, 1), 'the heavy should be faster than the quick cut').toBeGreaterThan(stepOf(STRIKE_QUICK, 0) * 1.3)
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

  /**
   * ── NO STRIKE PUTS THE ARM WHERE AN ARM CANNOT GO ──────────────────────
   *
   * The report that retired the authored arcs: "the arm bends backwards and
   * then finishes the backwards circle". A palm behind the shoulder plane is
   * a target the two-bone solve can only reach by flipping the elbow, and
   * every clip frame keeps it in front — so every strike does, at every tick.
   */
  it('keeps the palm in front of the shoulder plane on every strike', () => {
    for (const [name, a, c] of [['quick', STRIKE_QUICK, 0], ['overhead', STRIKE_HEAVY, 1], ['riposte', STRIKE_RIPOSTE, 0]] as const) {
      for (let t = 0; t <= a.ticks; t++) {
        expect(palmAt(a, t, c)[2]! - SHOULDER[2]!, `${name} tick ${t}: the palm is behind the shoulder`).toBeLessThan(0.05)
      }
    }
  })

  it('never asks the arm for more than it has, on any strike', () => {
    // A stroke may raise its own ceiling (`Strike.reach`, ADR 0093 — the
    // chop's clip is two-handed and its hand is out past `REACH_MAX` on
    // every frame), but never past the arm's own wrist.
    for (const [name, a, c] of [['quick', STRIKE_QUICK, 0], ['overhead', STRIKE_HEAVY, 1], ['riposte', STRIKE_RIPOSTE, 0]] as const) {
      const ceiling = a.reach ?? REACH_MAX
      expect(ceiling, `${name}: a reach past the arm`).toBeLessThan(ARM_TO_WRIST)
      for (let t = 0; t <= a.ticks; t++) {
        expect(vLen(vSub(palmAt(a, t, c), SHOULDER)), `${name} tick ${t}`).toBeLessThanOrEqual(ceiling + 0.001)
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
  it('raises the axe over the RIGHT shoulder, in front, without folding the arm', () => {
    const palmOf = (c: number): V3 => vAdd(chargeRestPose(c).pos, qRotate(chargeRestPose(c).rot, GRIP))
    const reachOf = (c: number): number => vLen(vSub(palmOf(c), SHOULDER))
    // The still is pinned at the heavy's own reach (it is the heavy's frame 0).
    const ceiling = STRIKE_HEAVY.reach ?? REACH_MAX
    for (let i = 0; i <= 8; i++) {
      const c = i / 8
      // Never inside the shoulder (the IK folds), never past the arm.
      expect(reachOf(c), `step ${i} is inside the shoulder`).toBeGreaterThan(0.3)
      expect(reachOf(c), `step ${i} is past the arm`).toBeLessThanOrEqual(ceiling + 0.001)
      // …and never BEHIND the shoulder plane — the raise crosses the chest.
      expect(palmOf(c)[2]! - SHOULDER[2]!, `step ${i} takes the fist behind the shoulder`).toBeLessThan(0.05)
    }
    const top = chargeRestPose(1)
    const head = vAdd(top.pos, qRotate(top.rot, HEAD_POINT))
    expect(head[1]!, 'the head should be well above the shoulder').toBeGreaterThan(SHOULDER[1]! + 0.2)
    // The carrying side, since ADR 0093: the chop's own ready frame. It was
    // over the LEFT shoulder (a backhand's cock, on a forehand weapon), and
    // watched as a stick held out sideways over the shoulder.
    expect(head[0]!, 'and out over the RIGHT shoulder — an axe raised to chop').toBeGreaterThan(0.5)
    expect(head[2]!, 'and in front of the body').toBeLessThan(-0.5)
    // A mocap frame: the still IS the clip's own hand — at the heavy's reach,
    // since the still is the heavy's frame 0 (ADR 0093).
    const frame = clipArc(MELEE_COCKED.clip, MELEE_COCKED.from, GRIP, { reach: STRIKE_HEAVY.reach ?? REACH_MAX })
    expect(vLen(vSub(top.pos, frame.pos))).toBeLessThan(1e-6)
  })

  /**
   * ── IT RISES UP THE CARRYING SIDE (ADR 0093) ───────────────────────────
   *
   * The cock is the chop's ready frame, out over the right shoulder, so the
   * raise from a right-hip carry never has to cross the body — and the
   * pathology ADR 0092 routed around (the head sweeping the knees on its way
   * to a cock over the LEFT shoulder) has no way to happen. Pinned so it
   * stays that way: the head keeps to the carrying side the whole hold, and
   * the fist is at shoulder height by the halfway point.
   */
  it('rises up the carrying side, and never crosses it', () => {
    const headOf = (c: number): V3 => {
      const p = chargeRestPose(c)
      return vAdd(p.pos, qRotate(p.rot, HEAD_POINT))
    }
    for (let i = 0; i <= 40; i++) {
      expect(headOf(i / 40)[0]!, `charge ${(i / 40).toFixed(3)}: the head has crossed to the off side`).toBeGreaterThan(0.2)
    }
    // …and it RISES, monotonically: the fist never dips on its way up, which
    // is the one-line statement of "raising in the right direction".
    let last = -Infinity
    for (let i = 0; i <= 40; i++) {
      const p = chargeRestPose(i / 40)
      const y = vAdd(p.pos, qRotate(p.rot, GRIP))[1]!
      expect(y, `charge ${(i / 40).toFixed(3)}: the fist dipped`).toBeGreaterThan(last - 0.01)
      last = y
    }
    const top = vAdd(chargeRestPose(1).pos, qRotate(chargeRestPose(1).rot, GRIP))
    expect(top[1]!, 'the fist ends above the shoulder').toBeGreaterThan(SHOULDER[1]!)
  })
  it('the heavy opens ON the cocked still', () => {
    // The still is the stroke's own frame 0 (ADR 0093), so the release has
    // nothing to throw and `blendIn` is a beat, not a travel. It used to be a
    // four-tick throw from a wind-up clip's frame onto another clip's fall.
    const still = chargeRestPose(1)
    const open = strikePose(STRIKE_HEAVY, 0, 1)
    const stillPalm = vAdd(still.pos, qRotate(still.rot, GRIP))
    const openPalm = vAdd(open.pos, qRotate(open.rot, GRIP))
    expect(vLen(vSub(openPalm, stillPalm))).toBeLessThan(0.02)
    expect(STRIKE_HEAVY.blendIn, 'a beat, so the handover is a blend and not a cut').toBeGreaterThanOrEqual(1)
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
    expect(both & MeleeFlags.RIPOSTE).toBeTruthy()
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
    expect(ent.animFlags & MeleeFlags.RIPOSTE).toBe(0)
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

  /**
   * ── THE STRIKE IS THE FASTEST PART OF THE STRIKE (ADR 0092) ────────────
   *
   * Driven through the sim rather than read off `strikePose`, because the
   * thing this is about lives in the BLEND: the wind-up is the pin walking
   * from the carry up to the stroke's opening frame, and `strikePose` alone
   * cannot see it.
   *
   * The failure it pins is not a crash and not a miss — it is a read. The
   * shipped quick cut flung the head 1.72 m in seven ticks (32.3 m/s) to
   * open a cut that then fell at 5.0, so the fastest thing on screen was
   * the RISE. On a single-bitted axe the rise is the stroke that leads with
   * the poll (`MELEE_ROLL`), and a player reported exactly what that adds
   * up to: the axe attacks with the back of its head.
   *
   * Two properties, both of which the report is about:
   *   · the live window's peak is not slower than the wind-up's, by much
   *   · and the wind-up does not lead with the poll while it is fast
   */
  const headTrace = async (
    hold: number,
  ): Promise<{ t: number; head: V3; bit: V3; swinging: boolean }[]> => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    const rec = bodyOf(world, axe)
    const out: { t: number; head: V3; bit: V3; swinging: boolean }[] = []
    for (let t = 0; t < hold + 70; t++) {
      drive(world, axe, { eye, fwd, wielder, use: t < hold })
      const rot = rec.currRot as unknown as Q4
      const pos = rec.currPos as unknown as V3
      out.push({
        t,
        head: vAdd(pos, qRotate(rot, HEAD_POINT)),
        bit: qRotate(rot, EDGE.edgeNormal),
        swinging: (ent.animFlags & MeleeFlags.SWING) !== 0,
      })
    }
    return out
  }

  /** Peak head speed, and how squarely the bit faced its own travel, over the
   *  ticks of a driven swing between `from` and `to` of its own clock. */
  const phase = (
    rows: { head: V3; bit: V3; swinging: boolean }[],
    from: number,
    to: number,
  ): { peak: number; lead: number } => {
    const swing = rows.map((r, i) => ({ ...r, prev: rows[i - 1] })).filter((r) => r.swinging && r.prev)
    let peak = 0
    let num = 0
    let den = 0
    swing.slice(from, to + 1).forEach((r) => {
      const d = vSub(r.head, r.prev!.head)
      const l = vLen(d)
      if (l < 1e-5) return
      peak = Math.max(peak, l * 60)
      // Weighted BY SPEED, which is what an eye does: a tick where the head
      // has barely moved cannot read as anything, poll-first or otherwise.
      num += ((r.bit[0]! * d[0]! + r.bit[1]! * d[1]! + r.bit[2]! * d[2]!) / l) * l
      den += l
    })
    return { peak, lead: den > 0 ? num / den : 0 }
  }

  it('swings faster than it winds up, and winds up edge-on, on the quick cut', async () => {
    const rows = await headTrace(1)
    const wind = phase(rows, 0, STRIKE_QUICK.hold!)
    const live = phase(rows, STRIKE_QUICK.hitFrom, STRIKE_QUICK.hitTo)
    expect(wind.peak, 'the wind-up should be a raise, not a throw').toBeLessThan(18)
    expect(live.peak, 'the cut should be a cut').toBeGreaterThan(11)
    // Not "strictly faster": the raise covers 1.94 m against the cut's 0.97,
    // so an axe that never out-paced its own wind-up would need a wind-up
    // twice as long as the blow — half a second for a TAP. What has to be
    // true is that they are the same order, which was the whole complaint.
    expect(wind.peak / live.peak, 'the wind-up is outrunning the strike again').toBeLessThan(1.5)
    expect(live.lead, 'the cut leads with the edge').toBeGreaterThan(EDGE_GATE)
    // Speed-weighted, and the bar is where the wrist stops being free rather
    // than at zero: `windRoll` −1.00 measures −0.22 here against −0.71 with
    // no wrist at all, and the rolls that reach zero pin a quarter of the
    // swing's frames at the rig's grip cone (`STRIKE_QUICK.windRoll`).
    expect(
      wind.lead,
      'the raise is ploughing the poll through the air — see STRIKE_QUICK.windRoll',
    ).toBeGreaterThan(-0.35)
  })

  it('the overhead is thrown slower than it falls', async () => {
    // The one that has always been right, kept honest: it opens from the
    // cocked still, so its `blendIn` covers 0.9 m rather than 1.9, and the
    // fall out of it is the fastest thing the weapon does.
    const rows = await headTrace(40)
    const wind = phase(rows, 0, STRIKE_HEAVY.hold!)
    const live = phase(rows, STRIKE_HEAVY.hitFrom, STRIKE_HEAVY.hitTo)
    expect(live.peak, 'the killing blow is not the fast one').toBeGreaterThan(wind.peak)
    expect(live.lead).toBeGreaterThan(EDGE_GATE)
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
   * RMB raises the block; LMB from it is the riposte. The block is a
   * REQUEST to the pawn (`WielderCtx.guard`) — the damage path honours it.
   */
  it('raises a guard on RMB, asks the pawn to block, and ripostes from it', async () => {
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
    expect(s.kind, 'LMB from the block is the riposte').toBe('riposte')
    expect(ent.animFlags & MeleeFlags.RIPOSTE, 'and it streams as one').toBeTruthy()
    expect(ent.animFlags & MeleeFlags.SWING, 'and it is a swing').toBeTruthy()
    expect(ent.animFlags & MeleeFlags.DOWN).toBe(0)
    // The block drops for the length of the swing: the arm is busy.
    expect(driveCtx(world, axe, { eye, fwd, wielder, aim: true }).guard).toBeUndefined()
    for (let t = 0; t < 40; t++) wc = driveCtx(world, axe, { eye, fwd, wielder, aim: true })
    expect(axeState(world, axe).t, 'the riposte is short').toBe(-1)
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

  it('the riposte from the guard bashes and it shoves', async () => {
    const { world, requests, axe, wielder } = await armedWith((seq) => {
      seq.spawn('zombie', [0, 0.9, -1.0], qIdent(), 0)
    })
    for (let t = 0; t < 20; t++) drive(world, axe, { eye, fwd, wielder, aim: true })
    tap(world, axe, { eye, fwd, wielder, aim: true })
    expect(axeState(world, axe).kind).toBe('riposte')
    for (let t = 0; t < 30; t++) drive(world, axe, { eye, fwd, wielder, aim: true })
    const hits = axeHits(requests)
    expect(hits.length, 'the riposte never reached a body a metre ahead').toBeGreaterThan(0)
    // The poll led — a backhand at a forehand's roll (ADR 0093), scored by
    // the gate as the hammer blow it is.
    expect(hits[0]!.kind, 'the poll led').toBe('blunt')
    expect(hits[0]!.impulse!, 'over the stagger shelf').toBeGreaterThanOrEqual(40)
    expect(hits[0]!.amount).toBeLessThan(STRIKE_QUICK.damage)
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
