import {
  AnimAction,
  AnimFlags,
  AnimState,
  Buttons,
  DT,
  capsule,
  defineEntity,
  qAxisAngle,
  qFromYawPitch,
  qRotate,
  slot,
  vAdd,
  vClampLen,
  vLerp,
  vScale,
  type Ctx,
  type EntityDef,
  type V3,
} from '@schizo/engine'
import { FALLBACK_OUTFIT, autoStow, runAutoPickup, stowedOrPinned } from './shared'
import { DEFAULT_PAWN_TUNING, type PawnTuning } from './tuning'
import { deriveBodyDims, morphOf } from '@schizo/engine'
import { pawnTakeHit } from './damage'
import { PAWN_FILTER, PAWN_GROUP, dollJoints, dollParts } from './muscle'
import { dollCrash, dollStagger, driveDoll } from './doll'
import { DOLL_GROUP, DOLL_STAGGER_FILTER } from './muscle'
import { ANIM_LIGHT, PLAYER_SLOTS, resetForSeat, state, type PlayerState } from './state'
import { driveHang, driveLedgeCatch, driveMantle, driveVaultEngage, driveWallclimbActive, driveWallclimbEngage, driveWallrunActive, driveWallrunEngage } from './moves'
import { runGrab, runInteract, runSlots, runWield } from './abilities'

/**
 * How far a NO-SEATBELT seat has to go over before its rider comes out of it,
 * as the seat's own up-axis dotted with world up, and for how long.
 *
 * 0.35 is about 70° — well past anything a chair does on purpose (a 20°
 * nose-up wheelie still reads 0.94) and unmistakably "on its side or its
 * back". A fifth of a second of it, so a bounce is not a rollover.
 */
const SEAT_OVER_COS = 0.35
const SEAT_OVER_TICKS = 12

/**
 * À-la-carte options for {@link pawnEntity} (ADR 0002). The generic pawn is
 * LEAN by default — walk/jump/fly, hang/vault/wallrun, grab + E-interact.
 * Locomotion moves and grab/interact are always on (the core sandbox).
 */
export interface PawnEntityOptions {
  /** Wire the WIELD ability — equip/stow/draw/fire + the humanoid gear slots
   *  (hips/sling/back/head) for holstering and worn gear. Off by default: a
   *  lean pawn ships no weapons or slots. */
  wield?: boolean
  /**
   * WHO MAY FLY (ADR 0076).
   *
   * `'always'` — the default, and what this pawn has always done: the toggle
   * works, unconditionally, for anyone holding the bit. That is right for a
   * starter kit whose lean pawn is a sandbox to poke at.
   *
   * `'granted'` — the toggle answers only while `PlayerState.canFly` is set,
   * and the flight cuts the moment it clears or the tank runs dry. Flight
   * becomes something the world hands out: a jetpack you wear, a vehicle, a
   * powerup. dead uses this.
   *
   * It is an option rather than a `canFly` default of `true` because the two
   * failure directions are not symmetric. Defaulting to granted would silently
   * ground every pawn in every game built on this kit, with the fly code still
   * there and no error to read. Defaulting to always keeps the kit's promise
   * and makes the restriction something a world asks for out loud.
   */
  fly?: 'always' | 'granted'
  /**
   * WHO MAY USE THE GRAB BEAM (ADR 0076) — `fly`'s twin, same two words and
   * the same asymmetry behind the default.
   *
   * `'always'` (default) is the kit's sandbox: empty hands beam and carry
   * anything dynamic. `'granted'` waits for `PlayerState.canGrab`, so
   * telekinesis becomes a thing you hold rather than a thing you are.
   */
  grab?: 'always' | 'granted'
}

/**
 * Crowd separation (replaces capsule-vs-capsule solver contact — see
 * PAWN_FILTER): a bounded horizontal push away from every nearby crowd body
 * (def.repelPeers), quadratic falloff, zero beyond CROWD_RADIUS. A smooth
 * function of position, so under prediction it mispredicts by centimetres
 * and heals — where the solver's contact ejection forked the stagger/crash
 * regimes replica-vs-hub on 69 % of contact ticks (the bump probe). Exactly
 * coincident centres (a spawn overlap) split deterministically by entity-id
 * order so both sides agree which way is out.
 */
/**
 * The crowd force: a bounded positional push away from peers, quadratic
 * falloff, entity-id tiebreak when two bodies coincide exactly.
 *
 * EXPORTED because the creatures use it too. It was module-local, and the
 * zombie carried a line-for-line copy with a comment explaining that content
 * cannot reach `pawn.ts` internals — true of internals, and the answer was to
 * stop making it one. Two identical implementations of one force is exactly
 * the drift the comment was worried about: both sides must push with the same
 * strength or a pawn and a zombie disagree about who moves.
 */
export const crowdSep = (ctx: Ctx, pos: V3, radius: number, push: number): [number, number] => {
  let sx = 0
  let sz = 0
  // `ctx.peers`, not `ctx.nearby`: the crowd index already holds exactly the
  // root bodies of peers that repel, in entity-id order, so the part/flag
  // filter this loop used to open with is the index's own definition now — and
  // the query costs no trip through the physics broadphase. Identical maths on
  // an identically ordered set; what changed is only what it took to get here.
  for (const n of ctx.peers(pos, radius)) {
    const dx = pos[0] - n.x
    const dz = pos[2] - n.z
    const d = Math.sqrt(dx * dx + dz * dz)
    const f = 1 - d / radius
    if (f <= 0) continue
    if (d < 1e-6) {
      sx += (ctx.id < n.entityId ? 1 : -1) * push
      continue
    }
    const s = (push * f * f) / d
    sx += dx * s
    sz += dz * s
  }
  return [sx, sz]
}

/**
 * The player pawn — a solid capsule that walks, jumps, and (when toggled)
 * flies. Walking into things pushes them, which takes authority the same as
 * any interaction. While the owner drives a vehicle the pawn rides the seat
 * (ghosted to a sensor by the seat-swap ops so it never fights the cabin).
 */
export function pawnEntity(
  t: PawnTuning = DEFAULT_PAWN_TUNING,
  opts: PawnEntityOptions = {},
): EntityDef {
  // Weapons + gear slots ride together, opt-in; a lean pawn gets neither.
  const wield = opts.wield ?? false
  // Resolved once at define time, not per tick: a def does not change its mind
  // about whether flight is grantable.
  const flyAlways = (opts.fly ?? 'always') === 'always'
  const grabAlways = (opts.grab ?? 'always') === 'always'
  const gearSlots = wield ? PLAYER_SLOTS : undefined
  // The body model (engine/src/body.ts) is read per-spawn below: capsule
  // geometry, mass, crouch-fold heights and the doll all derive from the same
  // morph, so the SIM body and the rig cannot drift — at any size.
  return defineEntity({
    // While seated, every replica derives this pawn's placement from the seat
    // mount instead of the (necessarily stale) owner stream.
    ridesOwnerSeat: true,
    // Non-holder replicas puppet the doll from the stream while it is down
    // or slack — its muscles run only where this script runs, so left
    // dynamic it collapses between packets while the stream says it is
    // RISING (the remote get-up sawtooth). The groups are the crash
    // regime's (dollCrash applies the same pair hub-side), so a corpse is
    // solid on every replica. See EntityDef.streamPuppet.
    streamPuppet: { ragdollGroup: DOLL_GROUP, ragdollFilter: DOLL_STAGGER_FILTER },
    // Part 0 is the capsule — the object. Parts 1..13 are the standing doll,
    // which at full tone is a pose the rig draws and nothing can touch
    // (ghosted: collidesWith 0). A world that sets SimConfig.trimPose stops
    // sending them while that holds; see ADR 0032 for the three conditions
    // and the flinch edge they exist to protect.
    poseTail: 1,
    // Pawns keep each other apart through the crowdSep script force, not
    // solver contact (PAWN_FILTER excludes PAWN_GROUP) — see crowdSep.
    repelPeers: true,
    // Crouch collider (ADR 0006): the holder's onTick eases the fold; NON-holder
    // replicas derive it from the replicated CROUCH flag so a remote crouched
    // pawn's short collider tracks its sunk streamed pose instead of a full-
    // height shape penetrating the ground (which shoved the body up → jitter).
    foldCollider: (params) => {
      const d = deriveBodyDims(morphOf(params))
      return { flag: AnimFlags.CROUCH, stand: d.capsuleHeight, fold: d.crouchHeight }
    },
    // As a rider, the pawn's STANDING capsule half sizes the seat pin: the
    // engine shifts a seat's mount by this minus the seat's tuned riderHalf.
    // The body model lives here, not in the engine's seat code.
    riderHalf: (params) => deriveBodyDims(morphOf(params)).capsuleHalf,
    // The prim-bone character rig lives on the VIEW (./view.ts, M1 split) —
    // the sim's truth is the capsule below; the rig replaces its visual.
    // Gear slots are present only when the world opts into wield/gear.
    slots: gearSlots,
    // Fallbacks when spawn params carry no palette (shared with the ragdoll).
    colorSlots: FALLBACK_OUTFIT,
    parts: (params) => {
      // This pawn's body (ADR 0007) — the capsule, the mass and the doll all
      // come from one replicated morph, so a sized pawn is a genuinely bigger
      // and heavier body rather than a re-skin.
      const morph = morphOf(params)
      const d = deriveBodyDims(morph)
      return {
        // 'body' stays FIRST: the entity's root part (rig anchor, gear frame).
        body: {
          // The sim truth: 1.75 m × r 0.32 for the canonical 50th-percentile
          // adult, scaled by the morph. The rig draws the character; feet land
          // exactly at this capsule's bottom at any size.
          geometry: capsule(d.capsuleHeight, d.capsuleRadius),
          color: slot(0),
          gravityScale: 0, // gravity is script-integrated (walk) or absent (fly)
          // Movement is velocity-driven, so surface friction only ever FIGHTS the
          // script. A low friction alone doesn't cut it: the default combine rule
          // AVERAGES in the other surface's μ, and holding into a wall mid-air
          // pressed hard enough that contact friction beat the scripted gravity —
          // the frozen-on-the-wall bug. 'min' + 0 is truly frictionless.
          friction: 0,
          frictionCombine: 'min',
          restitution: 0,
          // Real-mass budget (schizo ADR 0016): 80 kg for the canonical adult, and
          // the morph's per-region volume budget for anyone else — so shoves
          // and leans against the real world carry that body's weight.
          extraMass: d.mass,
          lockRotations: true,
          linearDamping: 0.5,
          // R3: an EXCLUSIVE membership (not the 0xffff default) so the
          // staggering doll's filter can exclude capsules — group semantics
          // match on any shared bit. The filter drops only the DOLL bit:
          // a doll must never trade momentum with a carrier. Every other
          // pairing is exactly the default.
          group: PAWN_GROUP,
          collidesWith: PAWN_FILTER,
        },
        // The standing doll (schizo ADR 0026 R2): the shared anatomy, GHOSTED —
        // no contacts, no ray hits (shots still land on the capsule; the
        // sim forwards them to the struck part, damage.ts → dollImpact).
        // driveDoll pins its pelvis to this capsule and its muscles track
        // the drive pose; the render rig blends drawn bones toward these
        // parts by 1 − tone. Strictly one-way: nothing here ever pushes
        // the capsule.
        ...dollParts({ ghosted: true, lockedRoot: true, morph }),
      }
    },
    joints: (params) => dollJoints(morphOf(params)),
    // Freeze the doll's joints on replicas that don't hold this pawn (ADR
    // 0026; review 2026-08 H5). Scripts run on the holder only, so a pawn
    // possessed by ANOTHER client has no muscles here — without the hold its
    // limbs free-swung under gravity for the 3 ticks between 20 Hz snapshots
    // and got yanked back by each packet. Derived from `dollJoints` rather
    // than listed, so an added joint is held by construction.
    //
    // The def-contract caveat above is satisfied: a pawn that goes NEUTRAL
    // runs `driveDoll` on every replica, and its muscle writes overwrite
    // these velocity motors with position motors on the same axes.
    remoteHoldJoints: Object.keys(dollJoints()),
    state: (params) => state(t, params),

    onPossess(ctx) {
      // Sync the button-edge state on the first possessed tick, so the same E
      // press that exited a vehicle can't instantly re-trigger interact.
      const st = ctx.state as unknown as PlayerState
      st.justSeated = true
      const body = ctx.part('body')
      // First possession records the respawn point (the hub's spawn spot).
      if (st.spawnPos === null) st.spawnPos = body.position()
      // Belt-and-braces heal on possession: since schizo ADR 0027 death resolves
      // inline (the doll's corpse timer respawns in place), so this only
      // catches a possession landing on a zero-health pawn whose death
      // never played (a stale save, a mid-death handoff). Never while the
      // doll owns the body — the corpse timer is mid-flight then.
      if (st.health <= 0 && st.doll.mode === 0) {
        st.health = st.t.MAX_HEALTH
        st.staggerTicks = 0
        st.lastHit = null
        st.prevVel = null
        st.ragdollCooldown = 60 // spawn grace, as at first spawn
        body.setPosition(st.spawnPos)
        body.setVelocity([0, 0, 0])
      }
    },

    // Always on (not gated by opts.wield): damage sources beyond guns —
    // vehicles, hazards — reach the same handler.
    onHit: pawnTakeHit,

    onTick(ctx) {
      const st = ctx.state as unknown as PlayerState
      // The standing doll shadows the capsule EVERY tick — first, so every
      // early return below (seats, traversal moves, parked) is covered.
      driveDoll(ctx, st, st.crouchAmt)
      // RAGDOLL (schizo ADR 0027): the doll owns the body — the capsule is a
      // ghosted anchor riding the pelvis (driveDoll). Movement, seats, and
      // combat input all sit out; every replica's rig reads the state and
      // draws the doll at full weight. E skips the lie-down once the tumble
      // has had its beat (never a corpse — deadTicks owns those).
      if (st.doll.mode === 1) {
        if (ctx.possessor() !== null) {
          // E used to call dollRecover DIRECTLY here — an instant capsule
          // stand that skipped the whole get-up ("missing movements to stand
          // up", verbatim from the watch report). Getting up is a SEQUENCE
          // now, and every path in runs through it: E, like the stick, is
          // read by the settled gate as intent (behaviors.ts) and plays the
          // full entry + rise. The button falls through untouched.
          st.prevButtons = ctx.input().buttons
        }
        ctx.setAnim(AnimState.RAGDOLL, 0, 0)
        st.prevVel = null
        return
      }
      // Read the SIZE-SCALED tuning off state (resolvePawnTuning at spawn),
      // not the base def — these are THIS body's constants (ADR 0007), and
      // for a pawn spawned without a morph they are the base ones exactly.
      const {
        AIR_BLEND,
        APEX_HANG,
        APEX_WINDOW,
        BACKPEDAL_SCALE,
        CAPSULE_HALF,
        CAPSULE_HEIGHT,
        COYOTE_TICKS,
        CROUCH_BLEND,
        CROUCH_HEIGHT,
        AIM_SPEED_MULT,
        CROUCH_SPEED,
        CROWD_PUSH,
        CROWD_RADIUS,
        EYE_HEIGHT,
        EYE_HEIGHT_CROUCHED,
        FALL_GRAVITY_MULT,
        FLY_BLEND,
        FLY_BOOST_SPEED,
        FLY_BURN,
        FLY_BURN_BOOST,
        FLY_REFUEL,
        JUMP_WIND_TICKS,
        THRUST_DRAG,
        THRUST_KICK,
        THRUST_MAX_H,
        THRUST_MAX_UP,
        THRUST_STEER,
        THRUST_UP,
        THRUST_UP_BOOST,
        FLY_SPEED,
        FLY_STOP_BLEND,
        GRAVITY,
        GROUND_BLEND,
        GROUND_RAY,
        GROUNDED_DIST,
        SWIM_BLEND,
        SWIM_DEPTH,
        SWIM_HOP,
        SWIM_LIFT,
        SWIM_RISE_MAX,
        SWIM_SETTLE,
        SWIM_SINK,
        SWIM_SPEED,
        SWIM_SPRINT_SPEED,
        WADE_JUMP_CUT,
        WADE_SLOW,
        JUMP_BUFFER_TICKS,
        JUMP_VELOCITY,
        RAGDOLL_DV,
        RELEASE_GRAVITY_MULT,
        RUN_SPEED,
        SEAT_EXIT_LIFT,
        SHOVE_MASS_CAP,
        SPRINT_SPEED,
        STAGGER_BODY_TICKS,
        STAGGER_DV,
        STAGGER_SPEED_MULT,
        STAND_HEADROOM,
        STEP_HEIGHT,
        STEP_LIFT_SPEED,
        STEP_MIN_SPEED,
        WALL_SLIDE_PROBE,
      } = st.t
      // Owner seated in something? Ride the mount, so the character visibly
      // sits in the vehicle and exits right where it is.
      // Drivers arrive here unpossessed (their input routes to the vehicle);
      // passengers arrive here still possessing the pawn.
      const seat = ctx.ownerSeat()
      if (seat) {
        st.wasRiding = true
        const body = ctx.part('body')
        body.setPosition(seat.pos)
        body.setRotation(seat.rot)
        body.setVelocity(seat.vel)
        // Seat velocities are not "impacts" — reset the crash detector, and
        // let go of whatever the seat now owns. The WIELDED weapon is stowed
        // rather than released: it goes to the holster or the sling and is
        // still there when you climb out (and a stowed light stops throwing
        // its beam on its own, so boarding puts the flashlight away too —
        // that is `gun-flashlight.test.ts`'s "a holstered lit gun keeps its
        // lens", not a second mechanism).
        //
        // Both calls, and the second is the one that is easy to leave out:
        // `autoStow` only REQUESTS the gear op, and the confirmation lives in
        // `stowedOrPinned` — which the traversal states already call for
        // exactly this reason, being the other place that early-returns before
        // the wield block. Without it the request is made every tick and never
        // lands, so the weapon stays half-stowed forever.
        resetForSeat(st)
        // …AND THE SEAT ITSELF WENT OVER. A seat that declares an eject
        // impulse is a seat with no seatbelt (`SeatDef.ejectImpulse`), and
        // that fact has a second consequence nothing was reading: a rider does
        // not stay in an upended chair. Without this the wheelchair could be
        // slammed onto its side and its occupant went with it — pinned, seated,
        // upside down, at doll mode 0, with no way out but the vehicle's own
        // recover key (measured).
        //
        // Held for a beat rather than judged on one tick, because the quantity
        // is physical and noisy: a kerb drop, a bounce or the far side of a
        // wheelie all dip it briefly. `SEAT_OVER_COS` sits far past any
        // wheelie (a 20° nose-up seat still reads 0.94) so only a real
        // rollover spends the counter, and coming back up clears it.
        if (seat.eject !== null) {
          const su = qRotate(seat.rot, [0, 1, 0])
          st.seatOverTicks = su[1] < SEAT_OVER_COS ? st.seatOverTicks + 1 : 0
          if (st.seatOverTicks >= SEAT_OVER_TICKS) {
            st.seatOverTicks = 0
            dollCrash(ctx, st)
            return
          }
        } else st.seatOverTicks = 0
        autoStow(ctx, st, { pos: seat.pos, yaw: seat.rot, vel: seat.vel })
        stowedOrPinned(ctx, st, seat.pos, seat.rot, seat.vel)
        if (ctx.possessor() !== null) {
          // Passenger: input still flows to the pawn, so E exits the seat.
          // (The driver's E is handled by the vehicle script instead.)
          const inp = ctx.input()
          if (st.justSeated) {
            st.justSeated = false
            st.prevButtons = inp.buttons
          }
          const pressed = (inp.buttons & Buttons.INTERACT) !== 0 && (st.prevButtons & Buttons.INTERACT) === 0
          if (pressed) ctx.unseat()
          st.prevButtons = inp.buttons
        }
        // Passengers' heads track their look; a driver's input is on the vehicle.
        ctx.setAnim(AnimState.NORMAL, 0, ctx.possessor() !== null ? ctx.input().pitch : 0)
        return
      }
      // Unpossessed and not riding: parked (owner absent) — sleep to
      // zero-cost. NPC parity (schizo ADR 0026 R4 / 0027): the FULL Δv escalation
      // runs — a plaza pawn nudged by a truck stumbles, and one hit square
      // ragdolls, exactly like a player. Safe for a neutral script since
      // 0027: ragdoll is local physics + doll state, no ops — every replica
      // computes the same crash.
      if (ctx.possessor() === null) {
        // The anim lane must be written HERE too (neutral scripts run
        // identically on every replica): without it a parked pawn kept its
        // LAST state forever — the rig went on drawing the doll long after
        // a recovery, and parked staggers never surfaced their flag.
        ctx.setAnim(AnimState.NORMAL, st.doll.stagger > 0 ? AnimFlags.STAGGER : 0, 0)
        const bodyN = ctx.part('body')
        const vN = bodyN.velocity()
        if (st.ragdollCooldown > 0) st.ragdollCooldown--
        // A reconcile snap is not an impact — disarm for its tick, exactly
        // like the scripted-pin epilogue (see ctx.wasCorrected).
        if (ctx.wasCorrected()) st.prevVel = null
        if (st.prevVel) {
          const dx = vN[0] - st.prevVel[0]
          const dy = vN[1] - st.prevVel[1]
          const dz = vN[2] - st.prevVel[2]
          if (dx * dx + dy * dy + dz * dz > RAGDOLL_DV * RAGDOLL_DV && st.ragdollCooldown === 0) {
            dollCrash(ctx, st, { jolt: [dx, dy, dz] })
            return
          }
          const dvh2 = dx * dx + dz * dz
          if (dvh2 > STAGGER_DV * STAGGER_DV && st.doll.stagger === 0 && st.ragdollCooldown === 0) {
            const dvh = Math.sqrt(dvh2)
            // Same static-face carve-out as the possessed band below: a
            // post-shove slide ARRESTED by a wall must not re-stagger the
            // recovery.
            const wall = ctx.raycast(bodyN.position(), [-dx / dvh, 0, -dz / dvh], 0.9, { excludeSensors: true })
            if (wall === null || wall.body.isDynamic()) {
              dollStagger(
                st.doll,
                Math.round(STAGGER_BODY_TICKS * Math.min(2, dvh / STAGGER_DV)),
                [dx / dvh, 0, dz / dvh],
              )
            }
          }
        }
        // Parked pawns still FALL: gravity is script-integrated (the capsule
        // has gravityScale 0) and the walk branch is possessed-only, so a
        // shoved-airborne parked pawn drifted upward forever (found at R5 —
        // nothing could shove a parked pawn before R4). Grounded pawns are
        // untouched, so parked-and-sleeping stays free.
        const hitG = ctx.raycast(bodyN.position(), [0, -1, 0], GROUND_RAY, { excludeSensors: true })
        if (hitG === null || hitG.distance > GROUNDED_DIST) {
          bodyN.setVelocity([vN[0], vN[1] - GRAVITY * FALL_GRAVITY_MULT * DT, vN[2]])
        } else if (vN[1] < -2) {
          bodyN.setVelocity([vN[0], -2, vN[2]]) // contacts hold us; don't wind up fall speed
        }
        // A parked pawn yields to a walker pressing into it (crowdSep, like
        // the possessed branch) — applied only when someone is actually
        // inside the radius, so parked-and-sleeping stays zero-cost.
        const sepN = crowdSep(ctx, bodyN.position(), CROWD_RADIUS, CROWD_PUSH)
        if (sepN[0] !== 0 || sepN[1] !== 0) {
          const vs = bodyN.velocity()
          bodyN.setVelocity([vs[0] * 0.5 + sepN[0], vs[1], vs[2] * 0.5 + sepN[1]])
        }
        st.prevVel = bodyN.velocity()
        return
      }

      const inp = ctx.input()
      const body = ctx.part('body')
      if (st.justSeated) {
        st.justSeated = false
        st.prevButtons = inp.buttons
      }
      if (st.wasRiding) {
        // Solid again after a ride — pop above the cabin so re-enabled
        // colliders don't shove us out of the bodywork.
        st.wasRiding = false
        body.setPosition(vAdd(body.position(), [0, SEAT_EXIT_LIFT, 0]))
      }
      const pressed = (b: number): boolean => (inp.buttons & b) !== 0 && (st.prevButtons & b) === 0
      // Traversal states own the body, then early-return through this ONE
      // epilogue: the crash detector is disarmed (a scripted pin is not an
      // impact) and the button edge advances. The NORMAL tail below instead
      // captures the post-physics velocity — do not merge the two.
      const epilogue = (): void => {
        st.prevVel = null
        st.prevButtons = inp.buttons
      }

      // Hard-impact detector: a violent per-tick velocity change (car hit,
      // hard fall, boost-flying into a wall) swaps the pawn for a ragdoll.
      const vNow = body.velocity()
      if (st.ragdollCooldown > 0) st.ragdollCooldown--
      // A reconcile snap is not an impact — disarm for its tick, exactly
      // like the scripted-pin epilogue (see ctx.wasCorrected).
      if (ctx.wasCorrected()) st.prevVel = null
      if (st.prevVel) {
        const dx = vNow[0] - st.prevVel[0]
        const dy = vNow[1] - st.prevVel[1]
        const dz = vNow[2] - st.prevVel[2]
        if (dx * dx + dy * dy + dz * dz > RAGDOLL_DV * RAGDOLL_DV && st.ragdollCooldown === 0) {
          // The top shelf (schizo ADR 0027): the doll takes the body over IN PLACE
          // — no swap, no ops. Momentum continuity is free: the doll's
          // parts already move at exactly this velocity through the pin.
          // dollCrash owns the bookkeeping (hands emptied, draw locked,
          // detector cooldown armed). The jolt rides along so the crash can
          // SHAPE the entry — a bumper-class shove sweeps the legs.
          dollCrash(ctx, st, { jolt: [dx, dy, dz] })
          st.prevButtons = inp.buttons
          return
        }
        // The middle shelf (R3): a HORIZONTAL jolt under the crash bar
        // staggers — a shove, a vehicle nudge. Horizontal-only so landings
        // never trip it (they have their own absorb; a crash-grade fall
        // took the branch above). One carve-out, learned from the hang
        // scenarios: a STATIC face along the direction we were stopped
        // from is a wall WE ran into — that keeps the brace/absorb and the
        // parkour flow (a stagger here would gate the very ledge-catch the
        // run-up was for); only a jolt a static wall can't explain is a
        // shove. The jolt itself rides into the doll through the pelvis
        // pin — no injected impulse — so the limbs whiplash exactly as
        // hard as the hit.
        else if (
          dx * dx + dz * dz > STAGGER_DV * STAGGER_DV &&
          st.ragdollCooldown === 0 &&
          st.doll.stagger === 0
        ) {
          const dh = Math.sqrt(dx * dx + dz * dz)
          const wall = ctx.raycast(body.position(), [-dx / dh, 0, -dz / dh], 0.9, { excludeSensors: true })
          if (wall === null || wall.body.isDynamic()) {
            // Window scales with the jolt (impulse-scaled selection, capped
            // ×2); the direction feeds grabForSupport's probe (R4).
            const w = Math.round(STAGGER_BODY_TICKS * Math.min(2, dh / STAGGER_DV))
            dollStagger(st.doll, w, [dx / dh, 0, dz / dh])
            st.staggerTicks = Math.max(st.staggerTicks, w)
          }
        }
      }

      if (st.regrab > 0) st.regrab--
      if (st.staggerTicks > 0) st.staggerTicks-- // hit stagger (HIT-2) winds down everywhere

      // --- Mantle/vault playback owns the body until it lands.
      if (driveMantle(ctx, st, body, inp)) {
        epilogue()
        return
      }

      // --- Hang: pinned under the lip, facing the wall.
      if (driveHang(ctx, st, body, inp, pressed)) {
        epilogue()
        return
      }

      // THE TWO GRANTS (ADR 0076), resolved onto STATE rather than kept as
      // locals — which matters because the client reads them. The crosshair
      // decides whether to offer a `beam`/`carry` bracket, and the only
      // correct answer is the sim's own; a second copy in `createApp` is a
      // promise the pawn is free to break.
      //
      // An `'always'` pawn simply asserts the grant every tick. That is the
      // kit's unconditional behaviour, spelled as data instead of as a
      // branch, so everything downstream has one field to read.
      if (flyAlways) st.canFly = true
      if (grabAlways) st.canGrab = true

      // MAY I FLY? Under `'granted'` this is the grant — set by whoever
      // composes the pawn, from something it is WEARING — AND a non-empty tank.
      //
      // Checked every tick rather than only on the press, which is the whole
      // reason it is a gate and not a permission: drop the pack in mid-air, or
      // run the tank dry, and the flight ends where you are. A permission
      // checked once would leave you hovering on a grant you no longer hold.
      const mayFly = st.canFly && st.flyFuel > 0
      const wasFlying = st.flying
      if (flyAlways) {
        // THE DEV NOCLIP: a latching toggle on its own bit, 6-DOF, free.
        if (mayFly && pressed(Buttons.FLY_TOGGLE)) st.flying = !st.flying
      } else {
        /**
         * A GRANTED FLIGHT IS A JETPACK, AND A JETPACK IS A HELD BUTTON.
         *
         * Hold JUMP while off the ground and it thrusts; let go and you fall.
         * No new key, no toggle, and it is the button that already means "up" —
         * so the verb costs nothing to teach and reads the same on a pad, where
         * jump is A. The dev toggle it replaces was an arbitrary `X` nobody
         * would guess.
         *
         * A HOLD rather than a latch is the feel decision: thrust is a resource
         * you are spending, and a button you must keep down is the only input
         * that says so continuously.
         *
         * `st.coyote === 0` does two jobs with one number. It gates takeoff on
         * being genuinely airborne, so a held jump on flat ground is still an
         * ordinary jump and the coyote window is the beat that separates the
         * two verbs. And being a WINDOW rather than an instant, it catches you
         * when you walk off a ledge and then hold — the manoeuvre a jetpack
         * exists for. The walk branch owns it and does not run while flying, so
         * it stays 0 for the flight and re-arms on landing.
         */
        st.flying = mayFly && (inp.buttons & Buttons.JUMP) !== 0 && st.coyote === 0
      }
      if (st.flying && !mayFly) st.flying = false
      if (st.flying && !wasFlying) {
        st.crouching = false // take off standing, not stuck crouched
        st.wallrun = null // and off the wall — fly owns the body now
        // …and the leap that got you here is spent (ADR 0078). Thrust is a
        // held jump, so every takeoff begins with an ordinary jump — and
        // without this the descent afterwards is still flagged as that leap's
        // arc, so it draws the stride split this whole state exists to stop.
        // Once the pack is holding you up, how you left the ground is history.
        st.leapt = false
      }

      const look = qFromYawPitch(inp.yaw, inp.pitch)
      const fwd = qRotate(look, [0, 0, -1])
      const yawQ = qAxisAngle([0, 1, 0], inp.yaw)
      const v = body.velocity()
      let crouched = false
      let stepping = false // auto step-up this tick → the rig stays grounded (no jump pose)
      // Dry until the walk branch reads the water; a flier is over it, not in it.
      st.wade = 0
      st.swimming = false

      if (st.flying) {
        // Flying stands you up: clear the crouch intent and unfold the capsule.
        st.crouching = false
        if (st.crouchAmt > 0) {
          st.crouchAmt = Math.max(0, st.crouchAmt - CROUCH_BLEND)
          body.setCapsuleHeight(CAPSULE_HEIGHT - (CAPSULE_HEIGHT - CROUCH_HEIGHT) * st.crouchAmt)
        }
        // The tank drains while the thing is holding you up, faster under
        // boost — which is what makes a jetpack an item with a cost rather
        // than a noclip key. `flyAlways` pawns burn nothing: the kit's toggle
        // is a dev affordance and a dev affordance that runs out is a bug.
        if (!flyAlways) st.flyFuel = Math.max(0, st.flyFuel - (inp.buttons & Buttons.BOOST ? FLY_BURN_BOOST : FLY_BURN))
        const boosting = (inp.buttons & Buttons.BOOST) !== 0
        if (flyAlways) {
          // --- NOCLIP (the dev toggle): full 3D velocity control, look-relative,
          // Space/Ctrl vertical. Instant, weightless and exact, which is what a
          // debug camera should be and what a jetpack should not.
          const speed = boosting ? FLY_BOOST_SPEED : FLY_SPEED
          const horiz = qRotate(look, [inp.move[0], 0, inp.move[2]])
          const wish = vScale(vClampLen(vAdd(horiz, [0, inp.move[1], 0]), 1), speed)
          const moving = wish[0] !== 0 || wish[1] !== 0 || wish[2] !== 0
          body.setVelocity(vLerp(v, wish, moving ? FLY_BLEND : FLY_STOP_BLEND))
        } else {
          /**
           * --- THRUST (ADR 0078): a FORCE, not a velocity.
           *
           * The noclip above SETS velocity, which is right for a debug camera
           * and wrong for an item: direction changes are instant, the machine
           * has no weight, and releasing is a switch rather than an arc.
           * Everything that makes flying fun is momentum, so gravity pulls the
           * whole time and the pack pushes back against it.
           *
           * The feel is in the `THRUST_*` constants, each with its own why.
           */
          const up = boosting ? THRUST_UP_BOOST : THRUST_UP
          // Gravity NEVER stops. Thrust out-pulls it; it does not replace it,
          // which is what makes running out of fuel a fall rather than a stop.
          let vy = v[1] + (up - GRAVITY) * DT
          if (vy > THRUST_MAX_UP) vy = THRUST_MAX_UP
          // Look-relative steering, horizontal only: the vertical channel is
          // the thruster's, so `move[1]` is not read here — holding jump is
          // already the whole "up".
          const steer = qRotate(look, [inp.move[0], 0, inp.move[2]])
          const wish = vClampLen([steer[0], 0, steer[2]], 1)
          let vxN = (v[0] + wish[0] * THRUST_STEER * DT) * THRUST_DRAG
          let vzN = (v[2] + wish[2] * THRUST_STEER * DT) * THRUST_DRAG
          // Capped on the PLANE, not per axis — a per-axis clamp makes a
          // diagonal 1.41x faster, the oldest bug in movement code.
          const h = Math.sqrt(vxN * vxN + vzN * vzN)
          if (h > THRUST_MAX_H) {
            const k = THRUST_MAX_H / h
            vxN *= k
            vzN *= k
          }
          // The kick, once, on the frame the engine lights.
          if (!wasFlying) vy += THRUST_KICK
          body.setVelocity([vxN, vy, vzN])
        }
      } else {
        // --- Walk: yaw-relative horizontal wish, script-integrated gravity.
        // `excludeSensors` matters and was missing here: every other probe in
        // this file passes it, and so does the doll's own ground ray — so a
        // sensor volume (a seated pawn, worn gear, a trigger) could satisfy
        // the pawn's grounded test while failing the doll's, and the two
        // disagreed about whether the body was standing on anything.
        const hit = ctx.raycast(body.position(), [0, -1, 0], GROUND_RAY, { excludeSensors: true })
        const grounded = hit !== null && hit.distance <= GROUNDED_DIST
        st.coyote = grounded ? COYOTE_TICKS : Math.max(0, st.coyote - 1)

        // --- THE WATER (ADR 0105): how deep the feet stand, and whether the
        // bottom is gone. Read off the engine's liquid volumes every tick —
        // the capsule integrates its own gravity (`gravityScale: 0`), so it
        // integrates its own water too; the step floats only what the solver
        // owns. Feet are measured off the FOLDED capsule, so a crouch that
        // walked into a pool does not read as a dive.
        const p0 = body.position()
        const waterTop = ctx.waterAt(p0[0], p0[2])
        const wade = waterTop - (p0[1] - (CAPSULE_HALF - (CAPSULE_HEIGHT - CROUCH_HEIGHT) * 0.5 * st.crouchAmt))
        st.wade = wade > 0 ? wade : 0
        st.swimming = st.wade >= SWIM_DEPTH && st.mantle === null && st.wallrun === null
        if (st.swimming) {
          /**
           * SWIMMING. The body is held at the surface by a spring on its
           * CENTRE — a velocity toward `waterTop − SWIM_SINK`, capped at
           * `SWIM_RISE_MAX` so a plunge surfaces over a beat rather than
           * popping, blended in at `SWIM_SETTLE` so the bob dies out. Sideways
           * it is driven at swim pace with a slow blend, because water is
           * thick. Crouch means nothing here and the fold is undone; JUMP is a
           * hop — enough to get a hand on a low bank — and while a hop is
           * still rising the spring stands back and lets it fly.
           *
           * Its own branch, like the traversal moves: no wield, no interact,
           * no vault out of the middle of a lake. The facing and the anim are
           * set here for the same reason those moves set theirs.
           */
          st.crouching = false
          if (st.crouchAmt > 0) {
            st.crouchAmt = 0
            body.setCapsuleHeight(CAPSULE_HEIGHT)
          }
          st.coyote = COYOTE_TICKS
          st.rideVel = [0, 0, 0]
          st.jumpBuffer = 0
          st.jumpWind = 0
          let vy: number
          if (pressed(Buttons.JUMP)) {
            vy = SWIM_HOP
            st.leapt = true
          } else if (st.leapt && v[1] > 0.3) {
            vy = v[1] - GRAVITY * DT
          } else {
            st.leapt = false
            const want = Math.max(-SWIM_RISE_MAX, Math.min(SWIM_RISE_MAX, (waterTop - SWIM_SINK - p0[1]) * SWIM_LIFT))
            vy = v[1] + (want - v[1]) * SWIM_SETTLE
          }
          const pace = (inp.buttons & Buttons.BOOST ? SWIM_SPRINT_SPEED : SWIM_SPEED) * (inp.move[2] > 0 ? BACKPEDAL_SCALE : 1)
          const swimDir = vClampLen(qRotate(yawQ, [inp.move[0], 0, inp.move[2]]), 1)
          const sep = crowdSep(ctx, p0, CROWD_RADIUS, CROWD_PUSH)
          body.setVelocity([
            v[0] + (swimDir[0] * pace - v[0]) * SWIM_BLEND + sep[0],
            vy,
            v[2] + (swimDir[2] * pace - v[2]) * SWIM_BLEND + sep[1],
          ])
          body.setRotation(yawQ)
          ctx.setAnim(AnimState.SWIM, st.light ? ANIM_LIGHT : 0, inp.pitch)
          epilogue()
          return
        }
        // The tank refills with your feet on something, and only there —
        // touching down IS the recharge, so a flight has a rhythm (climb,
        // cross, land, wait) instead of being a resource you watch a bar for.
        // Deliberately NOT while airborne after a burnout: falling out of the
        // sky and gliding back up on a trickle is the failure this avoids.
        if (!flyAlways && grounded && st.flyFuel < 1) st.flyFuel = Math.min(1, st.flyFuel + FLY_REFUEL)
        // Moving-platform support: while standing on a DYNAMIC body (a driven
        // truck's bed, a lift, the seesaw) the pawn RIDES it — the wish below is
        // composed on top of the support's velocity at the contact point
        // (velocityAt folds in the platform's spin, so a rider off-centre tracks
        // the yaw too). A still pawn (wish 0) then matches the platform instead
        // of being blended toward world-zero and left behind; a jump inherits
        // the momentum because it's already in v at takeoff. Static ground is
        // not dynamic → zero → every existing path is byte-identical.
        const platVel: V3 = grounded && hit!.body.isDynamic() ? hit!.body.velocityAt(hit!.point) : [0, 0, 0]
        // While grounded, rideVel tracks the support live (0 on static ground);
        // airborne it HOLDS its last value, so a jump off a moving platform sails
        // ballistically until you touch down (air-control below adds to it, not
        // replaces it). Static play keeps rideVel 0 — every existing path byte-
        // identical.
        if (grounded) st.rideVel = platVel

        // --- Wall-run (active): re-probe the face; a corner, the wall's end,
        // landing, timeout, or steering away all release. Space kicks off, Ctrl
        // drops. When it LEAVES it falls through to normal movement mid-air.
        if (st.wallrunCd > 0 && --st.wallrunCd === 0) st.wallrunCdN = null
        if (
          st.wallrun?.up === true
            ? driveWallclimbActive(ctx, st, body, inp, pressed, yawQ, v, grounded)
            : driveWallrunActive(ctx, st, body, inp, pressed, yawQ, v, grounded)
        ) {
          epilogue()
          return
        }

        const backpedal = inp.move[2] > 0 ? BACKPEDAL_SCALE : 1
        // Crouch is a TOGGLE (not hold): each CROUCH press flips the intent. It
        // only takes hold on the ground — airborne unfolds (the jump/fall wins)
        // and takeoff clears it below. The toggle lives here in the walk branch,
        // not the input sampler, so the same keys can still mean "descend" while
        // flying and "drop" while hanging.
        if (pressed(Buttons.CROUCH)) st.crouching = !st.crouching
        // Crouch collider: fold the capsule while crouched (fits under low
        // overhangs); the shorter body settles lower via contact + gravity, feet
        // planted. Standing back up GROWS the capsule, so it's gated on headroom —
        // a ceiling overhead holds the fold until there's room for the tall shape.
        let targetCrouch = grounded && st.crouching ? 1 : 0
        if (targetCrouch < st.crouchAmt) {
          const head = ctx.raycast(body.position(), [0, 1, 0], STAND_HEADROOM, { excludeSensors: true })
          if (head !== null) targetCrouch = st.crouchAmt // ceiling too low — hold the crouch
        }
        st.crouchAmt += (targetCrouch - st.crouchAmt) * CROUCH_BLEND
        if (st.crouchAmt < 0.002) st.crouchAmt = 0
        else if (st.crouchAmt > 0.998) st.crouchAmt = 1
        body.setCapsuleHeight(CAPSULE_HEIGHT - (CAPSULE_HEIGHT - CROUCH_HEIGHT) * st.crouchAmt)
        crouched = st.crouchAmt > 0.5
        // Stagger: a fresh hit breaks the sprint and damps ground
        // speed for the window — brief by design, so parkour flow survives.
        const staggered = st.staggerTicks > 0
        let speed = crouched
          ? CROUCH_SPEED * backpedal
          : (inp.buttons & Buttons.BOOST && !staggered ? SPRINT_SPEED : RUN_SPEED) * backpedal
        // AIMED movement is slower (AIM_SPEED_MULT). Off LAST tick's answer:
        // `runWield` owns the whole rule for what counts as aiming and runs
        // later in this one (see PlayerState.aimingPrev).
        if (st.aimingPrev) speed *= AIM_SPEED_MULT
        if (staggered) speed *= STAGGER_SPEED_MULT
        // Wading (ADR 0105): the deeper the feet, the slower — to `WADE_SLOW`
        // gone by the depth a swim takes over at.
        if (st.wade > 0) speed *= 1 - WADE_SLOW * Math.min(1, st.wade / SWIM_DEPTH)
        const wishDir = vClampLen(qRotate(yawQ, [inp.move[0], 0, inp.move[2]]), 1)
        const wish = vScale(wishDir, speed)

        // A wish INTO a nearby face becomes a sustained press the solver has to
        // cancel every tick — shave it to the face tangent so we brush along it
        // instead of pinning ourselves to it. Two cases share the projection:
        // mid-air against STATIC faces (the frozen-on-the-wall fix — grounded
        // static presses stay untouched, byte-identical to the tuned feel), and
        // HEAVY dynamic bodies at any groundedness (schizo ADR 0016: the re-pumped wish
        // is an unbounded force source, so without this a walking pawn creeps a
        // parked 2.2 t truck — above SHOVE_MASS_CAP you lean and slide along,
        // you don't budge it; lighter props stay real shoving gameplay).
        if (wish[0] !== 0 || wish[2] !== 0) {
          const wl = Math.sqrt(wish[0] * wish[0] + wish[2] * wish[2])
          const ahead = ctx.raycast(body.position(), [wish[0] / wl, 0, wish[2] / wl], WALL_SLIDE_PROBE, { excludeSensors: true })
          if (ahead && Math.abs(ahead.normal[1]) < 0.35) {
            const dyn = ahead.body.isDynamic()
            const immovable = dyn ? ahead.body.mass() > SHOVE_MASS_CAP : !grounded
            const nl = Math.sqrt(ahead.normal[0] * ahead.normal[0] + ahead.normal[2] * ahead.normal[2])
            if (immovable && nl > 0.5) {
              const nx = ahead.normal[0] / nl
              const nz = ahead.normal[2] / nl
              const into = wish[0] * nx + wish[2] * nz
              if (into < 0) {
                wish[0] -= nx * into
                wish[2] -= nz * into
              }
            }
          }
        }

        // Variable-height jump: full arc while Space is held, cut short on
        // release; falls are heavier than rises (game-feel classic); a press
        // just before touchdown is buffered so bunny-hops never eat inputs.
        if (pressed(Buttons.JUMP)) st.jumpBuffer = JUMP_BUFFER_TICKS
        else if (st.jumpBuffer > 0) st.jumpBuffer--
        let gMul =
          v[1] < 0 ? FALL_GRAVITY_MULT : inp.buttons & Buttons.JUMP ? 1 : RELEASE_GRAVITY_MULT
        // Apex hang: gravity relaxes in a narrow band around the peak — a
        // beat of float to aim the landing (the platformer classic).
        if (!grounded && Math.abs(v[1]) < APEX_WINDOW) gMul *= APEX_HANG
        let vy = v[1] - GRAVITY * gMul * DT
        if (grounded && vy < -2) vy = -2 // contacts hold us up; don't wind up fall speed
        let jumped = false
        // Landing clears the leap: from here the next descent is a FALL until
        // something pushes off again (ADR 0078). Cleared on the ground rather
        // than at the apex, because the whole DOWN half of a jump is still a
        // jump — it is the arc you chose, and it keeps the stride split.
        if (grounded) {
          st.leapt = false
          st.fell = false
        }
        /**
         * THE WIND-UP (ADR 0083): a jump is press → gather → liftoff, not
         * press → liftoff. The press COMMITS the jump and starts the count;
         * the body stays grounded for JUMP_WIND_TICKS while the renderer
         * draws the push-off gather (AnimState.WIND + the crouch fold); the
         * velocity lands when the count runs out.
         *
         * Committed means committed: the count runs down even if the ground
         * disappears mid-wind (a ledge walked off) — the buffer and coyote
         * were both spent at the press, and a jump that silently vanished
         * because the gather outlived the floor would read as an eaten input.
         * `rideVel` is read at LIFTOFF, not at the press, so a rising
         * platform's lift is the platform's lift at the moment that matters.
         */
        const liftoff = (): void => {
          // Shorter from the shallows (ADR 0105): the same curve the walk
          // slows on. Nobody springs out of thigh-deep water.
          vy = JUMP_VELOCITY * (1 - WADE_JUMP_CUT * Math.min(1, st.wade / SWIM_DEPTH)) + st.rideVel[1]
          jumped = true
          st.leapt = true
          st.coyote = 0
        }
        if (st.jumpWind > 0) {
          st.jumpWind--
          if (st.jumpWind === 0) liftoff()
        } else if (st.jumpBuffer > 0 && st.coyote > 0) {
          st.jumpBuffer = 0
          st.crouching = false // jumping stands you up (toggle convention)
          // Zero wind is the INSTANT jump, on this very tick — not a wind of
          // zero pending, which would be a jump that never fires. The parity
          // suite runs the shipped pawn this way against the frozen fixture.
          if (JUMP_WIND_TICKS > 0) st.jumpWind = JUMP_WIND_TICKS
          else liftoff()
        }
        // Ride the platform's VERTICAL motion (ramps, suspension bob) when it's
        // moving enough to matter — contacts alone lag a fast-rising bed and let
        // the pawn sink or pop. Flat driving (platVel≈0) falls through to the
        // normal gravity+contact settle, so static ground is untouched.
        if (!jumped && grounded && Math.abs(platVel[1]) > 0.05) vy = platVel[1]
        const blend = grounded ? GROUND_BLEND : AIR_BLEND
        // Crowd separation rides OUTSIDE the blend: it is a positional
        // spring, not an intent, and blending it would let a sprint wish
        // cancel it (two sprinters would clip through each other).
        const sep = crowdSep(ctx, body.position(), CROWD_RADIUS, CROWD_PUSH)
        body.setVelocity([
          v[0] + (st.rideVel[0] + wish[0] - v[0]) * blend + sep[0],
          vy,
          v[2] + (st.rideVel[2] + wish[2] - v[2]) * blend + sep[1],
        ])

        // --- Vault: SPRINTING into a waist-high static obstacle steps up over it.
        // Traversal STARTS are stagger-gated (a hit interrupts the flow for a
        // beat); moves already in flight above are never cancelled.
        if (!staggered && driveVaultEngage(ctx, st, body, inp, yawQ, v, grounded, crouched)) {
          epilogue()
          return
        }

        // --- Auto step-up: moving into a LOW obstacle (below the vault window)
        // whose top is within step height, with clear space above, gets climbed
        // smoothly — no button, no run. Just an upward nudge scaled to the height
        // left (so it eases onto the top, no hop); the solver holds us against
        // the face until the feet clear it, and the foot-plant IK steps the legs.
        // Probed along TRAVEL, so it works at any approach angle.
        const vc = body.velocity()
        if (grounded && !crouched) {
          const pos = body.position()
          const feetY = pos[1] - CAPSULE_HALF
          const hs = Math.sqrt(vc[0] * vc[0] + vc[2] * vc[2])
          if (hs >= STEP_MIN_SPEED) {
            const dx = vc[0] / hs
            const dz = vc[2] / hs
            const face = ctx.raycast([pos[0], feetY + 0.1, pos[2]], [dx, 0, dz], 0.45, { excludeSensors: true })
            if (face && !face.body.isDynamic() && Math.abs(face.normal[1]) < 0.5) {
              const top = ctx.raycast(
                [face.point[0] + dx * 0.1, feetY + STEP_HEIGHT + 0.12, face.point[2] + dz * 0.1],
                [0, -1, 0], STEP_HEIGHT + 0.2, { excludeSensors: true },
              )
              if (top && !top.body.isDynamic() && top.normal[1] > 0.7) {
                const rel = top.point[1] - feetY
                if (rel > 0.05 && rel <= STEP_HEIGHT) {
                  const head = ctx.raycast([top.point[0], top.point[1] + 0.05, top.point[2]], [0, 1, 0], 1.6, { excludeSensors: true })
                  if (!head) {
                    body.setVelocity([vc[0], Math.min(STEP_LIFT_SPEED, rel / DT), vc[2]])
                    stepping = true // tell the rig to step, not jump
                  }
                }
              }
            }
          }
        }

        // --- Wall-run engage: airborne with real speed, a tall static face
        // beside us, moving mostly ALONG it, well off the ground, and not a
        // face we just left.
        if (!grounded && !st.wallrun && st.regrab === 0 && !staggered && driveWallrunEngage(ctx, st, body, inp)) {
          epilogue()
          return
        }
        // --- Wall-climb engage (ADR 0109): the same jump, HEAD-ON into a tall
        // face, runs straight up it. After the run's own engage, whose gate
        // (0.55 along) and this one's (0.8 into) never both hold.
        if (!grounded && !st.wallrun && st.regrab === 0 && !staggered && driveWallclimbEngage(ctx, st, body, inp)) {
          epilogue()
          return
        }

        // --- Ledge catch: airborne, falling (or just past apex), a static wall
        // face ahead whose TOP sits in the overhead window — auto-grab.
        if (!staggered && driveLedgeCatch(ctx, st, body, inp, yawQ, vy, grounded)) {
          epilogue()
          return
        }
      }

      // --- Facing: yaw the capsule with the camera; the rig shows it remotely.
      body.setRotation(yawQ)

      const eye = vAdd(body.position(), [0, crouched ? EYE_HEIGHT_CROUCHED : EYE_HEIGHT, 0])

      // --- Slots (opt-in with wield): "that slot ↔ my hands", plus the drop.
      // BEFORE the wield block, so a slot press that draws a weapon is wielded
      // on the tick it was asked for rather than one later — which the player
      // would feel as the draw lagging their own keypress.
      if (wield) runSlots(ctx, st, inp, pressed, { pos: body.position(), yaw: yawQ, vel: body.velocity() })

      // --- Wield (opt-in): the item drives its own onUse; the pawn owns the
      // wielder frame + which weapon + the anim flags. Returns whether we're
      // aiming. Lean pawns skip it — st.weapon stays null, so the WIELD/HOLSTER/
      // AIM flags below all read 0.
      // Walk over a weapon with empty hands and it is yours — BEFORE runWield,
      // so the gun it just took is driven and pinned on this same tick rather
      // than spending one unpinned frame on the floor.
      if (wield) runAutoPickup(ctx, st, body, yawQ)

      const aiming = wield ? runWield(ctx, st, body, inp, pressed, look, fwd, yawQ, eye, crouched) : false
      st.aimingPrev = aiming

      if (pressed(Buttons.LIGHT)) st.light = !st.light

      ctx.setAnim(
        // FLY and FALL are both intents the physics cannot show, and they are
        // the same problem twice. A driven ascent and a jump are the same
        // upward velocity; a fall and a jump's descent are the same downward
        // one. The renderer had a single airborne pose — the jump's, which
        // splits the legs along travel because a running leap does — so a
        // hover entrance drew a leap for 0.45 s, and every drop that never
        // pushed off drew one for its whole duration (ADR 0078).
        //
        // Declaring costs nothing: `state` is a u8 with room, and anim is
        // derived on every replica rather than hashed.
        //
        // FALL is gated on `!grounded` from the LAST resolved frame via coyote
        // rather than a fresh probe — the traversal states above have already
        // returned by here, so what is left is walking, jumping and falling,
        // and coyote is the ground truth all three already run on.
        st.flying ? AnimState.FLY
        : st.jumpWind > 0 ? AnimState.WIND
        // …or off a wall without a push-off (`fell`, ADR 0109): a droop or a
        // peel is a fall from its first tick, coyote window or not.
        : !st.leapt && (st.coyote === 0 || st.fell) ? AnimState.FALL
        : AnimState.NORMAL,
        // A winding jump borrows the CROUCH flag for its gather: the rig's
        // crouch fold is the machinery that sinks the hips with the feet
        // planted, which is exactly what a push-off looks like — and it is
        // already replicated, so a remote pawn gathers too (ADR 0083).
        (crouched || st.jumpWind > 0 ? AnimFlags.CROUCH : 0) |
          (st.weapon && st.stowing === null ? AnimFlags.WIELD : 0) |
          // HOLSTER now marks only the stow-in-flight beat: the rig keeps its
          // hands off the gun while it travels to the slot; once geared, the
          // worn-item exclusion takes over.
          (st.weapon && st.stowing !== null ? AnimFlags.HOLSTER : 0) |
          (aiming ? AnimFlags.AIM : 0) |
          (stepping ? AnimFlags.STEP : 0) |
          // R3: the doll's stagger window, surfaced so every replica's rig
          // reveals the stumble for its whole duration (the flinch envelope
          // alone is too short for a 1.25 s stagger).
          (st.doll.stagger > 0 ? AnimFlags.STAGGER : 0) |
          (st.light ? ANIM_LIGHT : 0),
        inp.pitch,
      )
      // One-shot emote on the rising edge — a fire-and-forget action the rig
      // plays on its own clock (see ctx.triggerAnim). Cheap to add more.
      if (pressed(Buttons.EMOTE)) ctx.triggerAnim(AnimAction.WAVE)

      // --- Grab beam / carry: spring-damper at the grabbed point, empty hands only.
      runGrab(ctx, st, body, inp, fwd, yawQ, eye, pressed)

      // Swap-wear second beat: the freed slot's clear op landed → wear the new one.
      if (st.pendingWear !== null && ctx.gear()[st.pendingWear.slot] === undefined) {
        ctx.requestGear(st.pendingWear.slot, st.pendingWear.ref)
        st.pendingWear = null
      }

      // --- Interact (E): equip weapons to the hands (wield only), wear plain
      // wearables, else hand off to the target's own onInteract (seats etc.).
      runInteract(ctx, st, eye, fwd, pressed, wield, body, yawQ)

      // Crash detector baseline: capture POST-script velocity, so per-tick
      // deltas measure only what PHYSICS did to us (impacts) — never our own
      // jumps/steering (landing + buffered jump used to stack into a false
      // ragdoll trigger).
      st.prevVel = body.velocity()
      st.prevButtons = inp.buttons
    },
  })
}
