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
  type V3,
} from '@schizo/engine'
import {
  AIR_BLEND,
  APEX_HANG,
  APEX_WINDOW,
  BACKPEDAL_SCALE,
  CAPSULE_HALF,
  CAPSULE_HEIGHT,
  COYOTE_TICKS,
  CROUCH_BLEND,
  CROUCH_HEIGHT,
  CROUCH_SPEED,
  EYE_HEIGHT,
  EYE_HEIGHT_CROUCHED,
  FALL_GRAVITY_MULT,
  FLY_BLEND,
  FLY_BOOST_SPEED,
  FLY_SPEED,
  FLY_STOP_BLEND,
  GRAVITY,
  GROUND_BLEND,
  GROUND_RAY,
  GROUNDED_DIST,
  JUMP_BUFFER_TICKS,
  JUMP_VELOCITY,
  RAGDOLL_COOLDOWN_TICKS,
  RAGDOLL_DV,
  RELEASE_GRAVITY_MULT,
  RUN_SPEED,
  SEAT_EXIT_LIFT,
  SHOVE_MASS_CAP,
  SPRINT_SPEED,
  STAND_HEADROOM,
  STEP_HEIGHT,
  STEP_LIFT_SPEED,
  STEP_MIN_SPEED,
  WALL_SLIDE_PROBE,
} from './tuning'
import { PLAYER_SLOTS, resetForSeat, state, type PlayerState } from './state'
import { driveHang, driveLedgeCatch, driveMantle, driveVaultEngage, driveWallrunActive, driveWallrunEngage } from './moves'
import { runGrab, runInteract, runWield } from './abilities'

/**
 * The player pawn — a solid capsule that walks, jumps, and (when toggled)
 * flies. Walking into things pushes them, which takes authority the same as
 * any interaction. While the owner drives a vehicle the pawn rides the seat
 * (ghosted to a sensor by the seat-swap ops so it never fights the cabin).
 */
export default defineEntity({
  // While seated, every replica derives this pawn's placement from the seat
  // mount instead of the (necessarily stale) owner stream.
  ridesOwnerSeat: true,
  // Crouch collider (ADR 0006): the holder's onTick eases the fold; NON-holder
  // replicas derive it from the replicated CROUCH flag so a remote crouched
  // pawn's short collider tracks its sunk streamed pose instead of a full-
  // height shape penetrating the ground (which shoved the body up → jitter).
  foldCollider: { flag: AnimFlags.CROUCH, stand: CAPSULE_HEIGHT, fold: CROUCH_HEIGHT },
  // The prim-bone character rig lives on the VIEW (./view.ts, M1 split) —
  // the sim's truth is the capsule below; the rig replaces its visual.
  slots: PLAYER_SLOTS,
  // Fallbacks when spawn params carry no palette: [shirt, pants, skin, accent].
  colorSlots: [0x9aa4ad, 0x3a4046, 0xd8b08a, 0xffd166],
  parts: {
    body: {
      // 50th-percentile adult: 1.75m tall. The rig draws the character;
      // this capsule is the sim truth (feet land exactly at its bottom).
      geometry: capsule(CAPSULE_HEIGHT, 0.32),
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
      // Real-mass budget (schizo ADR 0016): an adult at 80 kg. The walk pipeline is
      // velocity-driven so the pawn's own FEEL is mass-free; this number is
      // what the contact solver weighs the pawn at against the now-real world
      // (1/27th of the truck — you lean on it, you don't launch it).
      extraMass: 80,
      lockRotations: true,
      linearDamping: 0.5,
    },
  },
  state,

  onPossess(ctx) {
    // Sync the button-edge state on the first possessed tick, so the same E
    // press that exited a vehicle can't instantly re-trigger interact.
    ;(ctx.state as unknown as PlayerState).justSeated = true
  },

  onTick(ctx) {
    const st = ctx.state as unknown as PlayerState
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
      // Seat velocities are not "impacts" — reset the crash detector; and
      // whatever we were holding or wielding is let go when we board.
      resetForSeat(st)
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
    // Unpossessed and not riding: parked (owner absent) — sleep to zero-cost.
    if (ctx.possessor() === null) return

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
    if (st.prevVel) {
      const dx = vNow[0] - st.prevVel[0]
      const dy = vNow[1] - st.prevVel[1]
      const dz = vNow[2] - st.prevVel[2]
      if (dx * dx + dy * dy + dz * dz > RAGDOLL_DV * RAGDOLL_DV && st.ragdollCooldown === 0) {
        st.ragdollCooldown = RAGDOLL_COOLDOWN_TICKS
        ctx.ragdoll()
        // The swap is in flight — don't also walk/grab/interact this tick.
        // A crash hard enough to ragdoll also knocks the gun loose — and the
        // swap ops are ~RTT in flight, so also block gear beats and draws
        // from firing mid-crash (aim held through a crash was auto-drawing
        // the holstered gun into the tumble).
        st.weapon = null
        st.stowing = null
        st.pendingWear = null
        st.drawLockUntil = ctx.tick + RAGDOLL_COOLDOWN_TICKS
        st.prevVel = vNow
        st.prevButtons = inp.buttons
        return
      }
    }

    if (st.regrab > 0) st.regrab--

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

    if (pressed(Buttons.FLY_TOGGLE)) {
      st.flying = !st.flying
      if (st.flying) {
        st.crouching = false // take off standing, not stuck crouched
        st.wallrun = null // and off the wall — fly owns the body now
      }
    }

    const look = qFromYawPitch(inp.yaw, inp.pitch)
    const fwd = qRotate(look, [0, 0, -1])
    const yawQ = qAxisAngle([0, 1, 0], inp.yaw)
    const v = body.velocity()
    let crouched = false
    let stepping = false // auto step-up this tick → the rig stays grounded (no jump pose)

    if (st.flying) {
      // Flying stands you up: clear the crouch intent and unfold the capsule.
      st.crouching = false
      if (st.crouchAmt > 0) {
        st.crouchAmt = Math.max(0, st.crouchAmt - CROUCH_BLEND)
        body.setCapsuleHeight(CAPSULE_HEIGHT - (CAPSULE_HEIGHT - CROUCH_HEIGHT) * st.crouchAmt)
      }
      // --- Fly: full 3D velocity control, look-relative, Space/Ctrl vertical.
      const speed = inp.buttons & Buttons.BOOST ? FLY_BOOST_SPEED : FLY_SPEED
      const horiz = qRotate(look, [inp.move[0], 0, inp.move[2]])
      const wish = vScale(vClampLen(vAdd(horiz, [0, inp.move[1], 0]), 1), speed)
      const moving = wish[0] !== 0 || wish[1] !== 0 || wish[2] !== 0
      body.setVelocity(vLerp(v, wish, moving ? FLY_BLEND : FLY_STOP_BLEND))
    } else {
      // --- Walk: yaw-relative horizontal wish, script-integrated gravity.
      const hit = ctx.raycast(body.position(), [0, -1, 0], GROUND_RAY)
      const grounded = hit !== null && hit.distance <= GROUNDED_DIST
      st.coyote = grounded ? COYOTE_TICKS : Math.max(0, st.coyote - 1)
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
      if (driveWallrunActive(ctx, st, body, inp, pressed, yawQ, v, grounded)) {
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
      const speed = crouched
        ? CROUCH_SPEED * backpedal
        : (inp.buttons & Buttons.BOOST ? SPRINT_SPEED : RUN_SPEED) * backpedal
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
      if (st.jumpBuffer > 0 && st.coyote > 0) {
        vy = JUMP_VELOCITY + st.rideVel[1] // leap off a rising platform carries its lift
        jumped = true
        st.coyote = 0
        st.jumpBuffer = 0
        st.crouching = false // jumping stands you up (toggle convention)
      }
      // Ride the platform's VERTICAL motion (ramps, suspension bob) when it's
      // moving enough to matter — contacts alone lag a fast-rising bed and let
      // the pawn sink or pop. Flat driving (platVel≈0) falls through to the
      // normal gravity+contact settle, so static ground is untouched.
      if (!jumped && grounded && Math.abs(platVel[1]) > 0.05) vy = platVel[1]
      const blend = grounded ? GROUND_BLEND : AIR_BLEND
      body.setVelocity([
        v[0] + (st.rideVel[0] + wish[0] - v[0]) * blend,
        vy,
        v[2] + (st.rideVel[2] + wish[2] - v[2]) * blend,
      ])

      // --- Vault: SPRINTING into a waist-high static obstacle steps up over it.
      if (driveVaultEngage(ctx, st, body, inp, yawQ, v, grounded, crouched)) {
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
      if (!grounded && !st.wallrun && st.regrab === 0 && driveWallrunEngage(ctx, st, body, inp)) {
        epilogue()
        return
      }

      // --- Ledge catch: airborne, falling (or just past apex), a static wall
      // face ahead whose TOP sits in the overhead window — auto-grab.
      if (driveLedgeCatch(ctx, st, body, inp, yawQ, vy, grounded)) {
        epilogue()
        return
      }
    }

    // --- Facing: yaw the capsule with the camera; the rig shows it remotely.
    body.setRotation(yawQ)

    const eye = vAdd(body.position(), [0, crouched ? EYE_HEIGHT_CROUCHED : EYE_HEIGHT, 0])

    // --- Wield: the item drives its own onUse; the pawn owns the wielder
    // frame + which weapon + the anim flags. Returns whether we're aiming.
    const aiming = runWield(ctx, st, body, inp, pressed, look, fwd, yawQ, eye, crouched)

    ctx.setAnim(
      AnimState.NORMAL,
      (crouched ? AnimFlags.CROUCH : 0) |
        (st.weapon && st.stowing === null ? AnimFlags.WIELD : 0) |
        // HOLSTER now marks only the stow-in-flight beat: the rig keeps its
        // hands off the gun while it travels to the slot; once geared, the
        // worn-item exclusion takes over.
        (st.weapon && st.stowing !== null ? AnimFlags.HOLSTER : 0) |
        (aiming ? AnimFlags.AIM : 0) |
        (stepping ? AnimFlags.STEP : 0),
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

    // --- Interact (E): equip weapons to the hands, wear plain wearables, else
    // hand off to the target's own onInteract (seats etc.).
    runInteract(ctx, st, eye, fwd, pressed)

    // Crash detector baseline: capture POST-script velocity, so per-tick
    // deltas measure only what PHYSICS did to us (impacts) — never our own
    // jumps/steering (landing + buffered jump used to stack into a false
    // ragdoll trigger).
    st.prevVel = body.velocity()
    st.prevButtons = inp.buttons
  },
})
