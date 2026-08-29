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
  type HitInfo,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { registerAll } from './fixtures'
import { defs } from '../manifest.sim'
import { emptyPose, retargetToDoll } from '../../content/clips/retarget'
import { CLIPS } from '../../content/clips/sample'
import {
  HAFT_GRIP_ROT,
  MELEE_ROLL,
  MeleeFlags,
  chargeOf,
  clipArc,
  meleeFlags,
} from '../../content/weapons/melee'
import {
  ACTION_IMPACT,
  ACTION_SWING,
  STRIKE_DOWN,
  STRIKE_UP,
  chargeRestPose,
  strikePose,
} from '../../content/weapons/axe/entity'

/**
 * THE AXE (docs/melee.md) — the measured floor under the first melee weapon.
 *
 * The looking half is the studio, as it is for the guns, and it is not optional.
 * What is pinned here is the half a picture cannot answer: that the thing the
 * damage is computed from and the thing the player sees are the same arc, that
 * a swing cannot hit the same body twice or the hand holding it once, and that
 * a fast edge cannot pass through a body between two ticks.
 */

const GRIP: V3 = [0, -0.26, 0]
const HEAD_POINT: V3 = [0, 0.315, 0]
/** The doll's right shoulder in the yaw frame (muscle.ts `dollParts`), for the
 *  reach measurements — armR centres at 0.392 with a 0.33 box. */
const SHOULDER: V3 = [0.26, 0.557, 0]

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

/** Where the axe HEAD is at p, off the pin — the thing that does the cutting. */
const headAt = (clip: Parameters<typeof clipArc>[0], p: number): V3 => {
  const a = clipArc(clip, p, GRIP)
  return vAdd(a.pos, qRotate(a.rot, HEAD_POINT))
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

/** One driven wield tick — the `shot-feedback.test.ts` harness shape. */
const drive = (
  world: SimWorld,
  axeId: number,
  w: Partial<WielderCtx> & { eye: V3; fwd: V3; wielder: number },
  ops?: Parameters<SimWorld['step']>[0],
): void => {
  const axe = world.entities.get(axeId)!
  axe.def.onUse!(axe.ctx, {
    look: qIdent(),
    // The wielder's REAL body centre. The arc is authored against it, so a
    // stand-in a third of a metre out swings the axe over everything — and
    // `PawnTuning.EYE_HEIGHT` (0.76) is the offset, not a guess.
    bodyPos: bodyOf(world, w.wielder).currPos as unknown as V3,
    yaw: qIdent(),
    vel: [0, 0, 0],
    crouched: false,
    use: false,
    aim: false,
    drop: false,
    ...w,
  })
  // Ops ride a DRIVEN tick, never a bare `world.step()`. A wield tick the item
  // does not see reads as a fresh equip (`ctx.tick - lastUseTick > 1`), which
  // re-arms the draw sweep and swallows the next press — the axe behaving
  // exactly as the guns do, and a trap for any test that spawns mid-scenario.
  world.step(ops)
}

/** Hits the AXE dealt. A live scene has other combatants in it — a zombie that
 *  reaches the pawn swipes back, and its hit lands in the same ledger. */
const axeHits = (rs: HitInfo[]) => rs.filter((r) => r.kind === 'axe' || r.kind === 'axe-heavy')

interface AxeStateView {
  t: number
  which: number
  queued: boolean
  hits: number[]
  shotTick: number
  shotHit: number
  shotRef: number
  /** How far the held attack has raised the arm, and what the running swing
   *  was released at — see `the charge`. */
  charge: number
  charged: number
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
     * It was not. The weapon's orientation was changed to ride the forearm and
     * `gripRot` was left describing the older convention, and nothing in the
     * type system or the suite noticed: measured, the conform was asked for a
     * **133° wrist offset** at the carry, which the cone then clamped into a
     * visibly wrung hold on every frame including standing still. The socket is
     * DERIVED from the roll now, and this is the assertion that keeps them one
     * fact rather than two that agree by luck.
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
   * pin computes is the clip's own weapon hand, to within the width of a hand.
   */
  it('pins the grip along the clip\'s own arm, never past what the arm can reach', () => {
    const UPPER = 0.33
    const GRIP_ALONG = 0.29
    // The pin CLAMPS how far out it will ask (`melee.REACH_MAX`), because an
    // IK solver asked for the impossible does not reach as far as it can — it
    // folds. So the invariant is not "the grip is the clip's hand" any more; it
    // is that the grip lies in the clip's own DIRECTION from the shoulder, and
    // never further than the arm goes. Direction is the part that carries the
    // arc's shape; distance is the part the body has to be able to honour.
    //
    // The ceiling tracks `REACH_MAX`, which went 0.42 → 0.48 when the weapon
    // came down to one strike: swept against the drawn hand, 0.48 measured
    // BETTER than 0.42 (0.063 off the haft against 0.066) while buying 0.06 m
    // of forward reach, because a single arc no longer has to share a clamp
    // with two others that peak in different places.
    for (const clip of [STRIKE_UP.clip]) {
      for (let i = 0; i <= 20; i++) {
        const p = i / 20
        const arc = clipArc(clip, p, GRIP)
        const palm = vAdd(arc.pos, qRotate(arc.rot, GRIP))
        const out = vSub(palm, SHOULDER)
        const reach = vLen(out)
        expect(reach, `${p}: past the arm`).toBeLessThanOrEqual(0.481)

        const want = vSub(handFromClip(clip, p, UPPER, GRIP_ALONG), SHOULDER)
        const wl = vLen(want)
        const cos =
          (out[0]! * want[0]! + out[1]! * want[1]! + out[2]! * want[2]!) / (reach * wl)
        expect(cos, `${p}: the pin left the clip's own arm direction`).toBeGreaterThan(0.995)
      }
    }
  })

  it('swings the head out to about a zombie\'s own reach', () => {
    // A zombie's SWIPE_RANGE is 1.6 m centre-to-centre and its capsule is
    // r 0.32, so the axe covers a body at roughly 1.4–1.6 m — level with it,
    // not outside it. The floor here is what stops a refactor quietly
    // shortening the arc into a weapon you have to be bitten to use.
    let far = 0
    for (let i = 0; i <= 40; i++) {
      const arc = clipArc(STRIKE_UP.clip, i / 40, GRIP)
      const head = vAdd(arc.pos, qRotate(arc.rot, HEAD_POINT))
      far = Math.max(far, vLen([head[0]!, 0, head[2]!]))
    }
    expect(far, 'the arc has been shortened').toBeGreaterThan(1.0)
  })

  /**
   * ── THE EDGE REACHES IN FRONT OF THE PLAYER WHILE IT IS LIVE ──────────
   *
   * The assertion this suite was missing, and the one whose absence shipped a
   * follow-up that could not reach anything. Every other measurement here is
   * about the arc's SHAPE — that the pin follows the clip, that the head moves
   * fast enough to need a sweep, that the reach is not silently shortened —
   * and all of them passed while the live window sat 0.32 m in front of a body
   * whose target stands at 1.4 m, sweeping sideways.
   *
   * The FURTHEST tick is what is asserted, not every tick, and the difference
   * matters: this is a cleave that arrives from the wielder's right, so its
   * opening ticks are legitimately outboard and only its later ones are out in
   * front. What must never happen again is a window whose furthest reach is
   * still beside the body — the shipped follow-up peaked at 0.47 m.
   *
   * The bar comes from the geometry rather than from taste: `EDGE_RADIUS` is
   * 0.3 and a normal zombie's capsule is r 0.32, so a head `d` metres in front
   * reaches a target centre at `d + 0.62`. At 0.65 that is 1.27 m — inside a
   * zombie's own 1.6 m swipe, but close enough that one step covers it.
   */
  it('reaches in FRONT of the wielder while the edge is live', () => {
    let far = -Infinity
    let farAt = -1
    for (let t = STRIKE_UP.hitFrom; t <= STRIKE_UP.hitTo; t++) {
      // `strikePose`, not `clipArc` — the pin turns the arc into the blow and
      // draws it back before, and a test that measured the raw clip would be
      // measuring something the player never sees.
      const arc = strikePose(STRIKE_UP, t)
      const head = vAdd(arc.pos, qRotate(arc.rot, HEAD_POINT))
      // −Z is the wielder's facing; the pin is stated in that frame.
      if (-head[2]! > far) { far = -head[2]!; farAt = t }
    }
    expect(far, `the edge never gets past ${far.toFixed(2)} m forward (best at tick ${farAt})`)
      .toBeGreaterThan(0.65)
  })

  /**
   * ── THE CARRY IS THE SWING'S OWN FIRST FRAME ──────────────────────────
   *
   * The property the whole simplification rests on, and the one that would
   * rot silently: if the strike's clip or its `from` moves to a frame that is
   * not the rest pose, the axe teleports every time the player attacks — and
   * every position assertion above would still pass, because each frame is
   * individually correct.
   */
  /**
   * ── THE LOOP CLOSES ON THE SOURCE'S OWN FRAMES ────────────────────────
   *
   * The whole two-strike design rests on three poses being the same pose:
   *
   *   carry  = STRIKE_UP's FIRST frame
   *   guard  = STRIKE_UP's LAST frame
   *   …and STRIKE_DOWN, run on to the end of its clip's descent, lands back on
   *   the carry.
   *
   * Move any clip or any `from`/`span` and the axe starts teleporting between
   * states — while every other assertion here still passes, because each frame
   * is individually correct. This is the one that would rot silently.
   */
  it('falls from the up-stroke\'s side of the body to the carry\'s', () => {
    const at = (a: typeof STRIKE_UP, t: number): V3 => {
      const p = a.from + a.span * (t / a.ticks)
      const arc = clipArc(a.clip, p, GRIP)
      return vAdd(arc.pos, qRotate(arc.rot, HEAD_POINT))
    }
    const carry = at(STRIKE_UP, 0)
    const upEnd = at(STRIKE_UP, STRIKE_UP.ticks)
    const top = at(STRIKE_DOWN, STRIKE_DOWN.hitFrom)
    const low = at(STRIKE_DOWN, STRIKE_DOWN.hitTo)

    // The up-stroke finishes on the FAR side of the body from the carry — that
    // is what makes a second strike a loop rather than a repeat.
    expect(upEnd[0]!, 'the up-stroke no longer finishes across the body').toBeLessThan(carry[0]! - 0.5)
    // …and the chop comes back across it: top-left down to bottom-right, which
    // is the direction the carry is in. Reversed, the chop finishes on the far
    // side and the blend home has to drag the axe back across the body.
    //
    // Measured across the whole GESTURE rather than the clip's live window,
    // because the guard is half of it: the axe is caught left of centre, and
    // the arc carries it from there to the carry's side.
    expect(low[0]! - top[0]!, 'the chop no longer crosses toward the carry').toBeGreaterThan(0.25)
    expect(low[0]!, 'the chop no longer finishes on the carry\'s side').toBeGreaterThan(carry[0]! - 0.2)
    expect(top[1]! - low[1]!, 'the chop does not come down').toBeGreaterThan(0.45)
    // …in front of the player, like the opener.
    expect(-low[2]!, 'the chop lands beside the player, not in front').toBeGreaterThan(0.45)
    // …and close enough to the carry that `blendOut` is a hand relaxing rather
    // than the axe being dragged across the body.
    expect(vLen(vSub(at(STRIKE_DOWN, STRIKE_DOWN.ticks), carry)), 'the chop ends too far from the carry')
      .toBeLessThan(0.7)
  })

  it('opens the swing from the pose it rests in', () => {
    /**
     * The property the whole simplification rests on, and the one that would rot
     * silently: the carry is not authored, it is `clipArc` of the strike's own
     * first frame. Move the strike to a clip whose p 0 is not a rest pose and
     * the axe teleports every time the player attacks — while every position
     * assertion above still passes, because each frame is individually correct.
     *
     * `SwordIdle` is the set's own standing pose, so agreeing with it to within
     * a hand's width is what "this frame is a carry" means.
     */
    const at = (clip: typeof STRIKE_UP.clip, p: number): V3 => {
      const a = clipArc(clip, p, GRIP)
      return vAdd(a.pos, qRotate(a.rot, HEAD_POINT))
    }
    expect(
      vLen(vSub(at(STRIKE_UP.clip, STRIKE_UP.from), at(CLIPS.swordIdle!, 0))),
      'the strike no longer opens from the set\'s own carry',
    ).toBeLessThan(0.1)
  })

  it('moves the edge fast enough that a point test would tunnel', () => {
    // The measured justification for sweeping a segment (docs/melee.md §5). If
    // this ever stops being true the sweep is free to become a point test —
    // and if it silently stops being true, the sweep stops mattering and
    // nobody notices until hits start passing through bodies.
    let step = 0
    const N = STRIKE_UP.ticks
    let prev = headAt(STRIKE_UP.clip, STRIKE_UP.from)
    for (let i = 1; i <= N; i++) {
      const cur = headAt(STRIKE_UP.clip, STRIKE_UP.from + STRIKE_UP.span * (i / N))
      step = Math.max(step, vLen(vSub(cur, prev)))
      prev = cur
    }
    expect(step, 'head travel in one tick, against a ~0.3 m body radius').toBeGreaterThan(0.25)
  })
})

/**
 * A TAP is press-then-RELEASE, because the release is what swings now: the
 * button is a charge, and holding it raises the arm instead of repeating.
 * One tick of hold is 1/34 of a lift, so a tap is still the opener it was.
 */
const tap = (
  world: Parameters<typeof drive>[0],
  axe: number,
  inp: Record<string, unknown>,
): void => {
  drive(world, axe, { ...inp, use: true } as never)
  drive(world, axe, { ...inp, use: false } as never)
}

describe('the swing', () => {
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

  it('a TAP is one swing and it ends', async () => {
    const { world, axe, wielder } = await armed()
    tap(world, axe, { eye, fwd, wielder })
    expect(axeState(world, axe).t, 'the release opens the swing').toBe(0)
    // Released immediately: the chain window never sees the button, so the
    // recovery commits and nothing follows.
    for (let t = 0; t < 60; t++) drive(world, axe, { eye, fwd, wielder })
    expect(axeState(world, axe).t, 'the swing should be over').toBe(-1)
  })

  /**
   * ── HOLDING RAISES THE ARM; RELEASING SWINGS FROM WHERE IT GOT TO ──────
   *
   * This replaced an auto-repeat, and the two genuinely cannot coexist: a hold
   * that re-fires can never also be a hold that loads, because the first repeat
   * spends the charge the player is still building.
   *
   * What the repeat existed for is still handled. The bug it fixed was that
   * opening used to be edge-triggered ONLY, so a panicking player holding the
   * button got one swing and then a walk with a still axe. A held button now
   * visibly does something for every tick it is held, and the release always
   * spends it.
   */
  it('a HELD button raises the arm, and the release swings from there', async () => {
    const { world, axe, wielder } = await armed()
    for (let t = 0; t < 40; t++) drive(world, axe, { eye, fwd, wielder, use: true })
    const held = axeState(world, axe)
    expect(held.charge, 'holding should charge to full').toBe(1)
    expect(held.t, 'and must NOT have swung on its own').toBe(-1)

    drive(world, axe, { eye, fwd, wielder })
    const swinging = axeState(world, axe)
    expect(swinging.t, 'the release opens the swing').toBe(0)
    expect(swinging.charged, 'and it carries the charge it was released at').toBe(1)
    expect(swinging.charge, 'while the builder resets, so the next hold starts clean').toBe(0)
  })

  /** A quick tap spends almost nothing, which is what keeps the opener quick. */
  it('a tap is very nearly an uncharged swing', async () => {
    const { world, axe, wielder } = await armed()
    tap(world, axe, { eye, fwd, wielder })
    expect(axeState(world, axe).charged).toBeLessThan(0.05)
  })

  it('announces the swing and the hit on different ids', async () => {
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
    // The swing sound and the HIT sound are different ids on purpose: a whiff
    // that sounds like a kill is the worst lie a melee weapon tells.
    expect(seen.has(ACTION_SWING), 'the swing announces').toBe(true)
    expect(ACTION_SWING).not.toBe(ACTION_IMPACT)
  })

  it('streams the swing window on its own flags', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    expect(ent.animFlags & MeleeFlags.SWING, 'at rest, no window').toBe(0)
    tap(world, axe, { eye, fwd, wielder })
    expect(ent.animFlags & MeleeFlags.SWING, 'swinging').toBeTruthy()
  })

  /**
   * ── THE GUARD PICKS THE STRIKE, AND HOLDING IT THROUGH A SWING WORKS ───
   *
   * The loop the weapon is built around: swing up, catch the axe in the guard
   * by holding RMB before it lands, chop down, fall back to the carry.
   *
   * The subtle half is the second assertion. The guard used to be refused while
   * a swing ran (`w.aim && st.t < 0`) on the reasoning that the arc owns the
   * weapon — true, but the guard WEIGHT only moves the rest pose, so refusing
   * it bought nothing and cost the whole mechanic: a player pressing RMB during
   * the up-stroke found the arm still hanging when it ended.
   */
  it('swings UP from the carry and DOWN from the guard', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    tap(world, axe, { eye, fwd, wielder })
    expect(ent.animFlags & MeleeFlags.DOWN, 'a swing from the carry is the opener').toBe(0)
    for (let t = 0; t < 80; t++) drive(world, axe, { eye, fwd, wielder })

    // Raise the guard, then attack out of it.
    for (let t = 0; t < 30; t++) drive(world, axe, { eye, fwd, wielder, aim: true })
    expect(ent.animFlags & MeleeFlags.GUARD, 'RMB should raise the guard').toBeTruthy()
    tap(world, axe, { eye, fwd, wielder, aim: true })
    expect(ent.animFlags & MeleeFlags.DOWN, 'a swing from the guard is the chop').toBeTruthy()
  })

  it('lets the guard rise WHILE the up-stroke is still running', async () => {
    const { world, axe, wielder } = await armed()
    const ent = world.entities.get(axe)!
    drive(world, axe, { eye, fwd, wielder, use: true })
    // Hold RMB from the first tick of the swing and never let go.
    let sawGuardMidSwing = false
    for (let t = 0; t < 40; t++) {
      drive(world, axe, { eye, fwd, wielder, aim: true })
      const s = axeState(world, axe)
      if (s.t >= 0 && (ent.animFlags & MeleeFlags.GUARD) !== 0) sawGuardMidSwing = true
    }
    expect(sawGuardMidSwing, 'the guard cannot be armed during a swing, so the loop cannot be timed').toBe(true)
  })
})

/**
 * ── THE CHARGE FANS THE ARC FROM A COMMON FINISH ───────────────────────────
 *
 * The mechanic in one picture: hold to raise the arm, release to swing from
 * whatever height it reached. What makes it AIM rather than just look different
 * is that the finish is pinned — the arcs fan open from one end point, so the
 * charge chooses the LINE the edge travels and therefore what it passes
 * through, instead of sliding the whole stroke upward until it sails over
 * everything.
 */
describe('the charge', () => {
  const headAt = (t: number, charge: number): V3 => {
    const p = strikePose(STRIKE_UP, t, charge)
    return vAdd(p.pos, qRotate(p.rot, HEAD_POINT))
  }

  it('fans the OPENING and pins the FINISH', () => {
    const finish = headAt(STRIKE_UP.hitTo, 0)
    for (const c of [0.25, 0.5, 1]) {
      const open = headAt(STRIKE_UP.hitFrom, c)
      const end = headAt(STRIKE_UP.hitTo, c)
      // Every charge lands in the same place, within a millimetre.
      expect(vLen(vSub(end, finish)), `charge ${c} must finish where the opener does`).toBeLessThan(0.001)
      // …and opens somewhere else, monotonically higher the longer it was held.
      expect(open[1]!, `charge ${c} must open higher than the tap`).toBeGreaterThan(
        headAt(STRIKE_UP.hitFrom, 0)[1]!,
      )
    }
  })

  it('rises monotonically with the hold, so the height is aimable', () => {
    // The property that makes it a CONTROL rather than a flourish: more hold is
    // always more height, at every step of the three-bit grid.
    let last = -Infinity
    for (let i = 0; i <= 7; i++) {
      const y = headAt(STRIKE_UP.hitFrom, i / 7)[1]!
      expect(y, `step ${i} must open above step ${i - 1}`).toBeGreaterThan(last)
      last = y
    }
  })

  it('goes ACROSS rather than up, at every charge', () => {
    const rise = (c: number): number => headAt(STRIKE_UP.hitTo, c)[1]! - headAt(STRIKE_UP.hitFrom, c)[1]!
    const across = (c: number): number =>
      Math.abs(headAt(STRIKE_UP.hitTo, c)[0]! - headAt(STRIKE_UP.hitFrom, c)[0]!)
    // WIDTH BEATS HEIGHT — `SWING_ACROSS` tilts the whole stroke so it crosses
    // the body instead of climbing it. Even the TAP now travels further sideways
    // than up (1.11 m across against 0.35 up); before the tilt it climbed 0.77
    // and finished half a metre over the shoulder, which is a blow passing
    // through where a head was rather than across it.
    expect(across(0), 'even a tap crosses further than it climbs').toBeGreaterThan(rise(0) * 2)
    expect(rise(1), 'and a full charge is flatter still').toBeLessThan(rise(0))
    // …and the finish is a little over the shoulder, not over the head.
    // SHOULDER sits at y 0.557; the stroke lands 0.14 m above it.
    expect(headAt(STRIKE_UP.hitTo, 0)[1]!, 'the finish is shoulder height, not overhead')
      .toBeLessThan(SHOULDER[1]! + 0.25)
    expect(headAt(STRIKE_UP.hitFrom, 1)[1]!, 'a full charge still opens far higher').toBeGreaterThan(
      headAt(STRIKE_UP.hitFrom, 0)[1]! + 0.2,
    )
  })

  /**
   * The reason the lift is a turn about `SHOULDER` and not about anything else.
   * About the arm root the shoulder→grip distance cannot change, so raising the
   * arm asks the IK for exactly the reach it already had — which is what keeps
   * the drawn hand on the haft. About the centreline it would not, and this
   * file has already paid for that mistake once (see `SWING_YAW`).
   */
  it('barely changes what the arm is asked to reach', () => {
    const reachAt = (t: number, c: number): number => {
      const p = strikePose(STRIKE_UP, t, c)
      return vLen(vSub(vAdd(p.pos, qRotate(p.rot, GRIP)), SHOULDER))
    }
    for (let t = 0; t <= STRIKE_UP.hitTo; t++)
      for (const c of [0.25, 0.5, 1])
        // 0.02 and not zero, because the COCK is a translation and translations
        // do not preserve a radius the way the raise's rotation does. It is
        // deliberately tiny (`CHARGE_COCK` is 0.12 m long, and only past the
        // knee): measured worst case 0.023 m, against an arm of 0.58.
        expect(Math.abs(reachAt(t, c) - reachAt(t, 0)), `tick ${t}, charge ${c}`).toBeLessThan(0.03)
  })

  it('bends the elbow as the arm comes up', () => {
    // A straight arm at shoulder height reads as a signpost. Asking for less
    // reach is the whole mechanism — the rig IKs to the pin, so a shorter ask
    // folds the elbow.
    const held = (c: number): number =>
      vLen(vSub(vAdd(chargeRestPose(c).pos, qRotate(chargeRestPose(c).rot, GRIP)), SHOULDER))
    expect(held(1), 'a raised arm is a loaded one').toBeLessThan(held(0) - 0.05)
  })

  it('survives the wire, which is a byte', () => {
    // Three bits of the weapon's own `animFlags`, alongside the window bits —
    // so a replica raises its arm to the height the holder actually held.
    for (const c of [0, 0.25, 0.5, 1]) {
      const packed = meleeFlags({ t: -1 } as never, false, false, c)
      expect(packed & 0xff, 'must fit the u8 the state packet writes').toBe(packed)
      // Within half a step of the three-bit grid, which is what quantising is.
      expect(Math.abs(chargeOf(packed) - c), `charge ${c} round-trips`).toBeLessThanOrEqual(0.5 / 7)
    }
    // …and it must not collide with the window bits it shares the byte with.
    const both = meleeFlags({ t: 0 } as never, true, true, 1)
    expect(both & MeleeFlags.SWING).toBeTruthy()
    expect(both & MeleeFlags.GUARD).toBeTruthy()
    expect(both & MeleeFlags.DOWN).toBeTruthy()
    expect(chargeOf(both)).toBe(1)
  })
})

describe('the strike', () => {
  const eye: V3 = [0, 1.76, 0]
  const fwd: V3 = [0, 0, -1]

  it('cuts what stands where the edge passes — once per swing, never the wielder', async () => {
    const { world, requests, seq } = await setup()
    // A REAL pawn wields it: a pawn brings a capsule and thirteen doll parts,
    // every one of them inside the arc, so "never the hand holding it" is a
    // claim with something to fail against.
    const wielder = seq.spawn('pawn', [0, 1, 0], qIdent(), 0)
    const axe = seq.spawn('axe', [0, 1, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()
    for (let t = 0; t < 25; t++) drive(world, axe, { eye, fwd, wielder })

    // The target goes exactly where the OPENER's edge passes, computed from the
    // arc itself rather than guessed. A crate rather than a zombie on purpose:
    // this test is about the SWEEP, and a zombie walks, hibernates its doll and
    // demotes itself out of the broadphase when no pawn is near — three moving
    // parts that turn a geometry test into a scenario test. The zombie's own
    // damage is asserted below, where the scenario IS the point.
    const arc = clipArc(STRIKE_UP.clip, STRIKE_UP.from + STRIKE_UP.span * (STRIKE_UP.hitFrom + 2) / STRIKE_UP.ticks, GRIP)
    const edge = vAdd(arc.pos, qRotate(arc.rot, HEAD_POINT))
    const at = bodyOf(world, wielder).currPos
    seq.spawn('crate', [at[0]! + edge[0]!, at[1]! + edge[1]!, at[2]! + edge[2]!], qIdent(), 0)
    drive(world, axe, { eye, fwd, wielder }, seq.drain())
    requests.length = 0

    tap(world, axe, { eye, fwd, wielder })
    let hits = 0
    for (let t = 0; t < 50; t++) {
      const before = axeState(world, axe).hits.length
      drive(world, axe, { eye, fwd, wielder })
      hits = Math.max(hits, axeState(world, axe).hits.length)
      void before
    }

    const st = axeState(world, axe)
    expect(hits, 'the swing should connect').toBeGreaterThan(0)
    // A crate is not `hittable()`, so it takes the impulse directly and the
    // record reads SURFACE rather than flesh — the same routing split
    // `kit.fireShot` makes, and the reason the axe does not have to know what
    // it hit in order to hit it.
    expect(st.shotHit, 'a prop is a surface hit').toBe(1)
    expect(st.shotTick).toBeGreaterThan(0)
    // The wielder's own capsule and doll parts sit inside every arc it swings;
    // `nearby` excludes only the WEAPON's bodies.
    expect(st.hits, 'never the hand holding it').not.toContain(wielder)
    // ONE hit per body per swing, however many ticks the window stays open — a
    // seven-tick window that hit every tick would do seven times the damage the
    // table says.
    expect(new Set(st.hits).size).toBe(st.hits.length)
    // …and the CONNECT announced itself on its own id. A landed blow and a
    // whiff are different sounds, and this is the edge that tells them apart —
    // on the replicated lane, so a teammate's hit is audible too.
    expect(world.entities.get(axe)!.animAction).toBe(ACTION_IMPACT)
  })

  it('misses when nothing is in the arc', async () => {
    const { world, requests, seq } = await setup()
    const wielder = seq.spawn('pawn', [0, 1, 0], qIdent(), 0)
    const axe = seq.spawn('axe', [0, 1, 0], qIdent(), 0)
    seq.spawn('zombie', [0, 0.9, -6], qIdent(), 0) // well out of reach
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()
    for (let t = 0; t < 20; t++) drive(world, axe, { eye, fwd, wielder })
    requests.length = 0

    tap(world, axe, { eye, fwd, wielder })
    for (let t = 0; t < 50; t++) drive(world, axe, { eye, fwd, wielder })
    expect(axeHits(requests).length, 'a whiff is a whiff').toBe(0)
  })

  it('lands on a zombie standing where the player is looking, and knocks it down', async () => {
    /**
     * The one that would have caught `SwordAttack`.
     *
     * Every geometric assertion above passes for a clip whose head stays 0.65 m
     * outboard for its whole length — each frame is individually correct, the
     * arc is the clip's, the reach is not shortened. What none of them ask is
     * whether the edge goes anywhere near the thing the player is FACING, and
     * that is the only question a melee weapon has.
     *
     * The impulse is over the pawn's `STAGGER_IMPULSE` of 40 deliberately: a
     * single-strike weapon can afford to be the heavy, because there is no
     * lighter option for it to undercut.
     */
    const { world, requests, seq } = await setup()
    const wielder = seq.spawn('pawn', [0, 1, 0], qIdent(), 0)
    const axe = seq.spawn('axe', [0, 1, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()
    for (let t = 0; t < 20; t++) drive(world, axe, { eye, fwd, wielder })
    seq.spawn('zombie', [0, 0.9, -1.2], qIdent(), 0)
    drive(world, axe, { eye, fwd, wielder }, seq.drain())
    requests.length = 0

    tap(world, axe, { eye, fwd, wielder })
    for (let t = 0; t < 60; t++) drive(world, axe, { eye, fwd, wielder })
    const hits = requests.filter((r) => r.kind === 'axe')
    expect(hits.length, 'the strike never reached a body 1.2 m dead ahead').toBeGreaterThan(0)
    expect(hits[0]!.impulse!, 'the strike bowls a body').toBeGreaterThan(40)
  })
})
