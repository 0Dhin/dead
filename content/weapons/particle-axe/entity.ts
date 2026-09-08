import {
  DT,
  box,
  defineEntity,
  dCos,
  dSin,
  qAxisAngle,
  qMul,
  qNlerp,
  qRotate,
  smoothstep,
  vAdd,
  vLen,
  vLerp,
  vScale,
  vSub,
  type Ctx,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { TOSS_SPEED } from '../kit'
import { HAFT_GRIP_ROT } from '../melee'

/**
 * THE PARTICLE AXE — a throwing axe made entirely of light, and the first
 * weapon in this game that fights while it is out of your hands.
 *
 * The shape and the throw are a port of Axe Arcade's boomerang axe: the
 * point cloud is that game's `AXE_POINTS` (see `cloud.view.ts` for the bake
 * and the one deliberate departure — a LONGER haft), and every number in the
 * flight table below is that game's number, cited where it sits. What is new
 * here is that its chain is not a power-up you find on a corpse: chaining is
 * what this weapon IS.
 *
 * ── THE ONE VERB ──────────────────────────────────────────────────────────
 *
 * **SHOOT throws it.** The fire button, the same one every other weapon in
 * this game answers to — press, the arm winds up over WIND_TICKS, and the axe
 * goes. That is the reference's shape exactly (Axe Arcade winds for 0.38 s off
 * its attack button and launches out of the wind-up), and it is the only
 * mapping a player will guess.
 *
 * It cost a seam to do properly, and the seam is the point (ADR 0124). `w.drop`
 * is a PRESS THE PAWN READ; an item that wants to leave on its own trigger has
 * nothing to write. So `WielderCtx` grew a third thing an item may ask of the
 * body holding it, beside `push` and `guard`: `release` — *I have taken myself
 * out of your hands this tick* — handled on exactly the path a THROW press
 * takes (ADR 0124). The alternative was rebinding this weapon onto the THROW button,
 * which is what the first build did, and answering "shoot" with a different
 * button is a control scheme the player did not agree to.
 *
 * The pawn then does the whole hand-off for free: the wield clears, `autoSkip`
 * remembers what left, and the automatic pickup (`packages/body/src/shared.ts`)
 * is what CATCHES the axe on the way back. There is no bespoke catch code here
 * and there should not be — the body already knows how to take a loose weapon
 * off the floor, and a boomerang landing in your hand is that, arriving
 * faster. ADR 0123.
 *
 * THROW and DROP still put it down, gently, like any other weapon. A player
 * who wants rid of it is not throwing it at anything.
 *
 * ── THE FLIGHT, AND WHY IT IS PHANTOM ─────────────────────────────────────
 *
 * A thrown axe is NOT a rigid body with a velocity on it. It is flown by the
 * script, tick by tick, over a `setPhantom(true)` body (ADR 0047): colliders
 * stripped, transform written by hand, momentum restored on landing. Three
 * things stop being possible at once — the axe cannot be batted off course by
 * the crowd it is cutting through, it cannot shove a horde sideways on its way
 * past, and it cannot wedge itself inside a zombie and sit there. The wall is
 * the one thing a colliderless axe still has to answer for, so the flight
 * casts one ray along each tick's step and turns for home when it bites
 * something it cannot cut.
 *
 * ── FOUR PHASES ───────────────────────────────────────────────────────────
 *
 *   HAND    in the hand: the pin, and nothing else
 *   OUT     thrown: ballistic, cutting the first thing it touches
 *   CHAIN   it cut something: hunt the neighbours, one bounce at a time
 *   HOME    out of targets, out of range, or out of time: fly back
 *
 * The chain is the weapon. One cut buys the crowd around it, so the throw is
 * aimed at a CLUMP rather than at a zombie — and a throw into an empty plaza
 * costs you your axe for the two seconds it takes to come back.
 */

// --- THE FLIGHT TABLE (Axe Arcade's numbers, in ticks) ---------------------
/** m/s the axe leaves the hand at (`AXE_THROW_SPEED`). */
const THROW_SPEED = 18
/** m it may travel from the launch point before it gives up and turns home
 *  (`AXE_MAX_RANGE`). Past this the throw was a miss, and a miss should cost
 *  the round trip rather than the axe. */
const MAX_RANGE = 14
/** m/s the return leg closes at (`AXE_RETURN_SPEED`) — faster than the throw,
 *  so a miss is punished by the wait and not by the walk. */
const RETURN_SPEED = 22
/** m/s between chain targets (`AXE_CHAIN_SPEED`). The fastest leg of the
 *  three: the chain should read as a snap, not as a second throw. */
const CHAIN_SPEED = 26
/** m around the axe a next victim may stand (`AXE_CHAIN_BOUNCE_RADIUS`). */
const CHAIN_RADIUS = 8
/** How many bounces one throw is worth (`AXE_CHAIN_MAX_BOUNCES`). Six is the
 *  reference's number and it is the right shape: enough that a packed crush
 *  visibly comes apart, few enough that the axe is not a wave-clear button. */
const MAX_BOUNCES = 6
/** Ticks the outbound leg may fly before turning home — 0.8 s at 60 Hz
 *  (`axeFlightTimeout`), which at THROW_SPEED is just past MAX_RANGE, so the
 *  range is what normally ends the leg and this is the backstop. */
const OUT_TICKS = 48
/** m/s² of droop on the way out. The reference throws under a THIRD of real
 *  gravity: a boomerang that falls at 9.81 is a boomerang you aim above the
 *  target, and this weapon is aimed AT things. */
const DROOP = 5
/** m from the axe's centre a body is cut. Measured off the flying silhouette
 *  in the reference (its own model's bound, halved); stated rather than
 *  derived because the cloud's bound is a render fact and this is a sim one. */
const CUT_RADIUS = 0.55
/** m at which a chain leg counts as ARRIVED at its target. Wider than the cut
 *  radius on purpose — the axe is steering at a moving capsule, and homing
 *  exactly onto a centre that is walking away is a circle, not a hit. */
const CHAIN_REACH = 0.8
/** m from the catch point at which the flight ends and the body goes solid
 *  again — inside the pawn's own automatic-pickup radius, so the hand-off is
 *  the body's and not this script's. */
const CATCH_REACH = 0.6
/** Ticks the whole throw may last before the axe simply falls where it is.
 *  A boomerang that can be lost forever is a weapon nobody throws; a
 *  boomerang that CANNOT be lost is one nobody thinks about. This is the
 *  compromise: it always comes down, and if the way home was blocked you walk. */
const FLIGHT_TIMEOUT = 420

// --- WHAT A CUT IS WORTH ---------------------------------------------------
/** The first bite. Over a normal zombie's 100, under an elite's — the throw
 *  itself is decisive against the horde and an opener against anything bigger. */
const CUT_DAMAGE = 120
/** …and every bounce after it. Still lethal to a normal, so the chain reads
 *  the way the brief asks: it cuts one, and the ones close to it go too. */
const CHAIN_DAMAGE = 100
/** N·s. Well past the pawn kit's stagger shelf — a chained body should leave
 *  its feet, because the knockdown is how you SEE the chain happen. */
const CUT_IMPULSE = 55
/** The hit's world vocabulary — the engine never reads it; the creature's
 *  `onHit` and the view's impact chord do. */
const CUT_KIND = 'axe'

// --- THE WEAPON FRAME ------------------------------------------------------
/** Grip-butt to crown, metres — the cloud is baked to exactly this (0.75 m of
 *  haft under 0.32 m of head, against the melee axe's 0.62 under 0.28). */
export const AXE_LENGTH = 1.06
/** Where the head starts in the local frame — the view tints from it, and the
 *  business end of the throw is measured from it. */
export const HEAD_FLOOR = 0.215
/** The bit, local frame: the point effects and the shot record hang off. */
export const EDGE_POINT: V3 = [0, 0.42, -0.16]
/** Where the palm closes — low on the long haft, which is what a throwing
 *  grip is and what makes the head lead the spin. */
export const GRIP: V3 = [0, -0.34, 0]

/** Carry: hung at the wielder's side, in the yaw frame. */
const HOLD: V3 = [0.3, -0.06, 0.14]
const HOLD_CROUCHED: V3 = [0.28, -0.24, 0.12]
/** …and the cocked frame the throw releases from: up, back and outboard. */
const COCK: V3 = [0.34, 0.42, -0.1]

/** m in front of the eye the axe is put on its way — clear of the wielder's
 *  own capsule, so the first tick's ray cannot find the thrower's shoulder. */
const LAUNCH_CLEAR = 0.55

/** Ticks the axe takes to sweep from wherever it lay into the carry. */
const DRAW_TICKS = 12
/**
 * Ticks between the press and the axe leaving — the arm coming up and over.
 *
 * 23 is Axe Arcade's 0.38 s at this game's 60 Hz, copied rather than retuned:
 * the reference's throw is a commitment you can see coming, on both ends of
 * it, and the wind-up is most of what makes the release land. It is NOT free —
 * a third of a second is a zombie's step — and that is the trade the weapon is
 * built on.
 */
export const WIND_TICKS = 23
/** How fast the cocked pose is reached. Faster than the wind-up itself, so the
 *  arm is up and WAITING for the last few ticks rather than still rising when
 *  the axe goes. */
const COCK_TICKS = 9

// --- The replicated one-shots the view listens for -------------------------
/** The throw itself — the whoosh, and the pawn's overhead. */
export const ACTION_THROW = 1
/** A cut landed. */
export const ACTION_IMPACT = 2
/** Back in the hand. */
export const ACTION_CATCH = 3

/** Flight, on the item's own replicated anim-flag lane — the view drives its
 *  trail off this rather than off a script state it cannot see (ADR 0031). */
export const AxeFlags = { FLYING: 1 << 0, CHAINING: 1 << 1 } as const

const PHASE_HAND = 0
const PHASE_OUT = 1
const PHASE_CHAIN = 2
const PHASE_HOME = 3

interface AxeState {
  phase: number
  /** Ticks since the axe left the hand. */
  t: number
  /** Out-leg velocity, m/s — integrated by hand, drooped by DROOP. */
  vel: V3
  /** Where the throw started, so MAX_RANGE measures from the hand. */
  origin: V3
  /** Who threw it: the return leg's home, and the one entity the cut skips. */
  owner: number
  /** The chain's current victim, or -1. */
  target: number
  bounces: number
  /** Everything this throw has already cut — one bite each, per throw. */
  hits: number[]
  /** End-over-end angle, radians. */
  spin: number
  /** The wind-up's own weight, 0..1 — what the pin rides while the arm comes
   *  up and over. */
  cock: number
  /** Ticks left of the wind-up, or -1 when the trigger is not down. The throw
   *  fires when this reaches 0. */
  wind: number
  /** Last tick's trigger, so the throw is an EDGE — a held button must not
   *  start a second wind-up the instant the axe is back in the hand. */
  prevUse: boolean
  /** The draw sweep out of wherever it lay. */
  drawTicks: number
  drawFrom: V3
  drawFromRot: Q4
  lastUseTick: number
}

/** The carry pin — shared by the holder's live drive and a remote's derived
 *  placement, so both agree about where a held axe is. */
const carryPose = (w: WielderCtx, cock: number): { pos: V3; rot: Q4 } => {
  const base = w.crouched ? HOLD_CROUCHED : HOLD
  const anchor = vLerp(base, COCK, cock)
  // Haft down and a little forward at rest; hauled up and back as it cocks.
  const tilt = qMul(
    qAxisAngle([1, 0, 0], 2.55 - 3.0 * cock),
    qAxisAngle([0, 0, 1], -0.24 + 0.5 * cock),
  )
  const rot = qMul(w.yaw, tilt)
  return { pos: vSub(vAdd(w.bodyPos, qRotate(w.yaw, anchor)), qRotate(rot, GRIP)), rot }
}

/** Where the axe is caught: the wielder's chest, which is close enough to the
 *  hand for the body's own pickup to finish the job and needs no rig read. */
const catchPoint = (ctx: Ctx, owner: number): V3 | null => {
  const b = ctx.body({ entityId: owner, part: 'body' })
  if (!b) return null
  const p = b.position()
  return [p[0], p[1] + 0.25, p[2]]
}

/**
 * The next victim: the nearest crowd body inside CHAIN_RADIUS that this throw
 * has not already cut.
 *
 * `ctx.peers` rather than `ctx.nearby`, and the difference matters at horde
 * scale — the peer index holds ONE root body per crowd entity and answers
 * from JS, where the broadphase would hand back thirteen doll parts per
 * neighbour for this to throw away (ctx.ts, "the CROWD sense"). It is sorted
 * by entity id, so every replica walks the same candidates in the same order.
 */
const nextTarget = (ctx: Ctx, st: AxeState, at: V3): number => {
  let best = -1
  let bestD = CHAIN_RADIUS * CHAIN_RADIUS
  for (const p of ctx.peers(at, CHAIN_RADIUS)) {
    if (p.entityId === st.owner) continue
    if (st.hits.includes(p.entityId)) continue
    const dx = p.x - at[0]
    const dy = p.y - at[1]
    const dz = p.z - at[2]
    const d = dx * dx + dy * dy + dz * dz
    if (d < bestD) {
      bestD = d
      best = p.entityId
    }
  }
  return best
}

/** Bite one entity, once. Returns false when there was nothing there to bite. */
const cut = (ctx: Ctx, st: AxeState, id: number, at: V3, dir: V3, amount: number): boolean => {
  const ref = { entityId: id, part: 'body' }
  const b = ctx.body(ref)
  if (!b || !b.hittable()) return false
  st.hits.push(id)
  ctx.requestHit(ref, { point: at, dir, amount, impulse: CUT_IMPULSE, kind: CUT_KIND, source: st.owner })
  ctx.triggerAnim(ACTION_IMPACT)
  return true
}

/** Turn for home, and forget the chain — including on the flag lane the view
 *  drives its trail from, or a homing axe keeps burning at chain intensity all
 *  the way back. */
const goHome = (ctx: Ctx, st: AxeState): void => {
  st.phase = PHASE_HOME
  st.target = -1
  ctx.setAnim(0, AxeFlags.FLYING)
}

/** Land where we are: solid again, inert, and the pawn's automatic pickup
 *  owns what happens next. */
const settle = (ctx: Ctx, st: AxeState, vel: V3): void => {
  st.phase = PHASE_HAND
  st.target = -1
  st.hits.length = 0
  st.bounces = 0
  st.t = 0
  ctx.setPhantom(false)
  ctx.setAnim(0, 0)
  const body = ctx.part('body')
  body.setVelocity(vel)
  body.setAngvel([0, 0, 0])
}

export default defineEntity({
  attach: { fits: ['tool'], rot: qAxisAngle([1, 0, 0], 2.7) },
  wieldable: {
    // The bit, not a barrel — this weapon's business end is across its haft.
    muzzle: EDGE_POINT,
    grip: GRIP,
    gripRot: HAFT_GRIP_ROT,
    fireAction: ACTION_THROW,
    // No `mount`: like the melee axe, this seats against nothing — the pin
    // owns the pose, and the arm is IK'd to it.
    viewmodel: {
      pos: [0.32, -0.5, -0.6],
      aimPos: [0.2, -0.36, -0.64],
      rot: qMul(qAxisAngle([1, 0, 0], 0.5), qAxisAngle([0, 0, 1], -0.3)),
      aimRot: qMul(qAxisAngle([1, 0, 0], 0.2), qAxisAngle([0, 0, 1], -0.44)),
      hideSupport: true,
    },
    holdAnchor: HOLD,
    holdTilt: 0,
    holsterAnchor: [0.3, -0.1, 0.3],
    holsterTilt: 2.7,
  },
  parts: {
    body: {
      // The collider is a PROXY and always was — the silhouette is 206 dots
      // the view draws (`cloud.view.ts`), and a hull of those would be a
      // hundred-plane collider for a thing that spends its life either pinned
      // to a hand or flying phantom.
      geometry: box(0.11, AXE_LENGTH, 0.12),
      density: 1,
      extraMass: 1.1,
      friction: 0.7,
      color: 0xdfe9ff,
    },
  },
  state: (): AxeState & Record<string, unknown> => ({
    phase: PHASE_HAND,
    t: 0,
    vel: [0, 0, 0],
    origin: [0, 0, 0],
    owner: -1,
    target: -1,
    bounces: 0,
    hits: [],
    spin: 0,
    cock: 0,
    wind: -1,
    prevUse: false,
    drawTicks: 0,
    drawFrom: [0, 0, 0],
    drawFromRot: [0, 0, 0, 1],
    lastUseTick: -999,
  }),

  /**
   * IN THE HAND. The pin, the wind-up, and the one press that ends both.
   *
   * Nothing here integrates anything: the moment the axe leaves, the pawn
   * clears its wield and this stops being called at all. The flight is
   * `onTick`'s, below, and the two never run on the same tick.
   */
  onUse: (ctx: Ctx, w: WielderCtx): void => {
    const st = ctx.state as unknown as AxeState
    const body = ctx.part('body')

    /**
     * THE LAUNCH, and it is a closure rather than a branch because two
     * different things end a wind-up: the trigger's own countdown, and a stow
     * that has to get the axe out of the air before the hands go away.
     *
     * Launched from the EYE, not from the hand, and that is a correction
     * rather than a shortcut. The carry hangs the axe at the wielder's hip —
     * measured, 0.53 m off the deck — and a boomerang leaving from there under
     * any droop at all is in the dirt inside four metres, which is what the
     * first build did: it turned for home at z -3.6 having touched nothing. A
     * thrown axe leaves from over the shoulder, so it leaves from the aim
     * ray's own origin, pushed clear of the wielder's own capsule.
     *
     * Along `w.fwd`, which is the AIM-CORRECTED look: the axe goes where the
     * crosshair promised, exactly like every shot in this game. The wielder's
     * own motion is added at half weight — a throw from a sprint is genuinely
     * a faster throw, and full inheritance makes a backpedal cancel it.
     */
    const launch = (): void => {
      const from = vAdd(w.eye, vScale(w.fwd, LAUNCH_CLEAR))
      st.phase = PHASE_OUT
      st.t = 0
      st.spin = 0
      st.cock = 0
      st.wind = -1
      st.bounces = 0
      st.target = -1
      st.hits.length = 0
      st.owner = w.wielder
      st.origin = [from[0], from[1], from[2]]
      st.vel = vAdd(vScale(w.fwd, THROW_SPEED), vScale(w.vel, 0.5))
      ctx.setPhantom(true)
      body.setPosition(from)
      ctx.setAnim(0, AxeFlags.FLYING)
      ctx.triggerAnim(ACTION_THROW)
      // …and the half the pawn owns. Written for it to read after this
      // returns; it clears the wield exactly as a THROW press would (ADR 0124).
      w.release = true
    }

    if (w.drop) {
      // THROW / DROP: put it down. Not a boomerang — a player reaching for
      // "get rid of this" is not aiming at anything, and the melee axe's own
      // toss is the right amount of motion for it.
      body.setVelocity(vAdd(w.vel, vAdd(vScale(w.fwd, TOSS_SPEED * 0.8), [0, 2.2, 0])))
      body.setAngvel([4, 0, 1])
      st.wind = -1
      st.cock = 0
      st.prevUse = false
      return
    }

    if (w.stow) {
      // A wind-up interrupted by the hands being taken (a ledge catch, a seat)
      // simply does not happen. Throwing anyway would send the axe out of a
      // pose nobody aimed from.
      st.wind = -1
      st.cock = 0
      st.prevUse = false
      ctx.setAnim(0, 0)
      return
    }

    // Fresh equip: sweep the axe from wherever it lay into the carry.
    if (ctx.tick - st.lastUseTick > 1) {
      st.drawTicks = DRAW_TICKS
      st.drawFrom = body.position()
      st.drawFromRot = body.rotation()
      st.cock = 0
    }
    st.lastUseTick = ctx.tick

    /**
     * THE TRIGGER, on its EDGE.
     *
     * A press starts the wind-up; the wind-up runs to zero whether the finger
     * stays down or not, and the axe goes. Committed rather than held on
     * purpose, and the reference does the same: once the arm is coming over,
     * letting go of the button should not put it back. The alternative — a
     * throw you can cancel — is a wind-up nobody reads, because it might mean
     * nothing.
     *
     * The edge is what stops a held fire button from starting a second
     * wind-up on the tick the axe lands back in the hand.
     */
    if (w.use && !st.prevUse && st.wind < 0) st.wind = WIND_TICKS
    st.prevUse = w.use
    if (st.wind >= 0 && --st.wind <= 0) {
      launch()
      return
    }

    const wantCock = st.wind >= 0 ? 1 : 0
    st.cock = st.cock + (wantCock - st.cock) / COCK_TICKS

    const base = carryPose(w, smoothstep(st.cock))
    let pos = base.pos
    let rot = base.rot
    if (st.drawTicks > 0) {
      st.drawTicks--
      const d = smoothstep(1 - st.drawTicks / DRAW_TICKS)
      pos = vLerp(st.drawFrom, pos, d)
      rot = qNlerp(st.drawFromRot, rot, d)
    }
    body.setPosition(pos)
    body.setRotation(rot)
    body.setVelocity(w.vel) // ride the wielder, never the teleport delta
    body.setAngvel([0, 0, 0])
  },

  /** A remote's copy of the carry — the same function, with no draw sweep and
   *  no wind-up (both are holder-side state that never rides the wire). */
  onDerivePlacement: (_ctx: Ctx, w: WielderCtx): { pos: V3; rot: Q4 } => carryPose(w, 0),

  /**
   * IN THE AIR. Four phases, one integrator, and a body with no colliders on
   * it (see the header). Runs on every tick of every replica for an axe that
   * is simply lying on the ground too — hence the first line, which is the
   * whole cost of this script for a weapon nobody has thrown.
   */
  onTick(ctx: Ctx) {
    const st = ctx.state as unknown as AxeState
    if (st.phase === PHASE_HAND) return

    const body = ctx.part('body')
    const at = body.position()
    st.t++

    // The safety net: down it comes, wherever it is. A boomerang that can
    // strand itself behind a wall is a weapon you stop throwing.
    if (st.t > FLIGHT_TIMEOUT) {
      settle(ctx, st, [0, 0, 0])
      return
    }

    let step: V3 = [0, 0, 0]

    if (st.phase === PHASE_OUT) {
      st.vel = [st.vel[0], st.vel[1] - DROOP * DT, st.vel[2]]
      step = vScale(st.vel, DT)
    } else if (st.phase === PHASE_CHAIN) {
      const tb = st.target >= 0 ? ctx.body({ entityId: st.target, part: 'body' }) : null
      if (!tb) {
        // It died, despawned or retired mid-leg. Look once more from here,
        // then give up — a chain that re-hunts forever never comes home.
        st.target = nextTarget(ctx, st, at)
        if (st.target < 0) goHome(ctx, st)
        return
      }
      const tp = tb.position()
      const to = vSub([tp[0], tp[1] + 0.35, tp[2]], at)
      const d = vLen(to)
      if (d <= CHAIN_REACH) {
        const dir: V3 = d > 1e-4 ? vScale(to, 1 / d) : [0, 0, 1]
        cut(ctx, st, st.target, at, dir, CHAIN_DAMAGE)
        st.bounces++
        st.target = st.bounces >= MAX_BOUNCES ? -1 : nextTarget(ctx, st, at)
        if (st.target < 0) goHome(ctx, st)
        return
      }
      step = vScale(to, (CHAIN_SPEED * DT) / d)
    } else {
      const home = catchPoint(ctx, st.owner)
      if (!home) {
        // The thrower is gone (dead, despawned, disconnected). Drop it: an
        // axe orbiting a corpse forever is worse than an axe on the floor.
        settle(ctx, st, [0, 0, 0])
        return
      }
      const to = vSub(home, at)
      const d = vLen(to)
      if (d <= CATCH_REACH) {
        ctx.triggerAnim(ACTION_CATCH)
        settle(ctx, st, [0, 0, 0])
        return
      }
      step = vScale(to, (RETURN_SPEED * DT) / d)
    }

    const span = vLen(step)
    let to: V3 = vAdd(at, step)

    if (span > 1e-5) {
      const dir = vScale(step, 1 / span)
      /**
       * ONE RAY PER TICK, and it does two jobs.
       *
       * A phantom axe has no contacts, so this is the only thing between the
       * flight and a boomerang that swims through the warehouse. A body it
       * finds is cut (the crowd, and the crowd only — the chain then takes
       * over); anything else is a WALL, and a wall turns it home. `phantoms`
       * so a far zombie stripped out of the broadphase is still cuttable, the
       * same opt-in every weapon in this game makes.
       */
      const hit = ctx.raycast(at, dir, span + CUT_RADIUS, {
        excludeSensors: true,
        exclude: st.owner,
        phantoms: true,
      })
      if (hit) {
        const id = hit.ref.entityId
        const cuttable = id !== st.owner && !st.hits.includes(id) && hit.body.hittable()
        if (cuttable) {
          if (cut(ctx, st, id, hit.point, dir, st.hits.length === 1 ? CUT_DAMAGE : CHAIN_DAMAGE)) {
            /**
             * THE CHAIN OPENS HERE. One cut, and the neighbours are the throw.
             *
             * The bounce is counted on THIS path too, not only on a chain
             * leg's arrival. A chaining axe still casts its ray, so it cuts
             * whatever it flies through on the way to the target it picked —
             * and counting only the arrivals let those freebies run past
             * MAX_BOUNCES. The cap is a cap on CUTS, which is what a player
             * counts.
             */
            st.bounces++
            st.target = st.bounces >= MAX_BOUNCES ? -1 : nextTarget(ctx, st, hit.point)
            if (st.target < 0) goHome(ctx, st)
            else {
              st.phase = PHASE_CHAIN
              ctx.setAnim(0, AxeFlags.FLYING | AxeFlags.CHAINING)
            }
          }
        } else if (!hit.body.hittable() && st.phase === PHASE_OUT) {
          // Bit a wall on the way out. Turn for home from the contact, not
          // from inside it.
          to = vSub(hit.point, vScale(dir, CUT_RADIUS))
          goHome(ctx, st)
        }
      }
    }

    // Never below the dirt: the flight is written by hand, so keeping it out
    // of the ground is written by hand too.
    const floor = ctx.groundAt(to[0], to[2]) + CUT_RADIUS * 0.6
    if (to[1] < floor) {
      to = [to[0], floor, to[2]]
      if (st.phase === PHASE_OUT) goHome(ctx, st)
    }

    // Out of range on the way out, or simply out of time on the leg: home.
    if (st.phase === PHASE_OUT && (vLen(vSub(to, st.origin)) >= MAX_RANGE || st.t >= OUT_TICKS)) goHome(ctx, st)

    // END OVER END. The spin is the flight's whole read at distance — a
    // boomerang that holds one attitude is a thrown stick. It turns about the
    // axe's own X (across the haft, through the bit), which is the axis a real
    // throw leaves the hand on.
    st.spin += (st.phase === PHASE_CHAIN ? 0.62 : 0.44)
    const half = st.spin * 0.5
    const face: Q4 = [dSin(half), 0, 0, dCos(half)]
    body.setPosition(to)
    body.setRotation(face)
    body.setVelocity([0, 0, 0])
    body.setAngvel([0, 0, 0])
  },
})
