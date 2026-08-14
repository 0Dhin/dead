import {
  box,
  dSin,
  defineEntity,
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
import {
  BLACK,
  PISTOL_GRIP_ROT,
  PISTOL_SUPPORT_ROT,
  TOSS_SPEED,
} from './kit'

// --- Behavior tuning (the deagle's own — not generic wield data). Aim geometry
// pivots the gun around the ARM SOCKET, not the eye, so the extended arm reads
// right at any pitch; the rig's hand chases the streamed body, so the draw and
// aim animate themselves on every replica.
const MUZZLE: V3 = [0, 0.052, -0.185] // shot rays/flash start here (also the spec)
const AIM_SHOULDER: V3 = [0.21, 0.555, -0.05] // yaw frame, from body center
const AIM_SHOULDER_CROUCHED: V3 = [0.21, 0.45, -0.05] // from the body center — which itself sinks ~0.28m crouched (crouch collider), so this sits ~0.28m ABOVE the old fixed-center value: the shoulder still lands ~0.38m below standing in the world
const AIM_EXTEND: V3 = [0, 0.065, -0.6] // look frame, from the shoulder
const HOLD_ANCHOR: V3 = [0.26, 0.02, -0.4] // low carry at the thigh (yaw frame)
const HOLD_ANCHOR_CROUCHED: V3 = [0.26, -0.085, -0.44] // from the body center, which sinks ~0.28m crouched (crouch collider); raised that much vs the old fixed-center value so the carry still rides ~0.38m lower in the world, a touch forward under the fold
const HOLD_TILT = -0.85 // muzzle-down carry tilt
const DRAW_TICKS = 14 // equip: sweep from where the gun lay into the carry (~0.23s)
const AIM_EASE = 0.2 // carry ↔ aim raise per tick (90% in ~10 ticks)
const FIRE_RANGE = 120
// Punch at the hit point, sized for the real-mass world (schizo ADR 0016,
// "punchy-realistic"): ~0.5 m/s knock on a 20 kg crate, a visible spin on a
// drum, and 0.005 m/s on the 2.2 t truck — i.e. nothing, correctly. A true
// .50AE is ~9 N·s; this sits just above for game feel.
const FIRE_IMPULSE = 10
const FIRE_COOLDOWN_TICKS = 16 // ~0.27s: heavy semi-auto cadence
const RECOIL_KICK = 0.5 // muzzle rise per shot (rad, decays into the pin)
const RECOIL_DECAY = 0.8 // per-tick recovery
const AIM_SWAY = 0.013 // breathing wander on the aimed muzzle (rad) — alive, not locked. Aim-true ballistics converge on the crosshair, so accuracy is unaffected.
// The deagle's own action namespace (per-def, like anim flags): FIRE is the
// one-shot the shot rides to remote replicas — flash/tracer derive from it.
const ACTION_FIRE = 1

interface DeagleState {
  recoil: number
  /** Eased carry↔aim raise (0 = low carry, 1 = extended). */
  aimW: number
  fireCooldown: number
  /** Draw sweep on equip: ticks remaining, and where the gun started. */
  drawTicks: number
  drawFrom: V3
  drawFromRot: Q4
  /** Fire edge-detection + fresh-equip detection (gap since last driven). */
  prevUse: boolean
  lastUseTick: number
  /** Last shot, for render-side effects (read via the wielder's st.weapon). */
  shotTick: number
  shotFrom: V3
  shotTo: V3
}

/**
 * The hip↔aim pin pose — a pure function of the wielder's frame + aim blend.
 * Shared by the wielder's own onUse (which adds recoil + the draw sweep) and
 * the derived placement on remote replicas (recoil-free), so both agree.
 */
function pinPose(bodyPos: V3, yawQ: Q4, look: Q4, crouched: boolean, aimW: number, recoil: number, tick: number): { pos: V3; rot: Q4 } {
  // Carry pose: grip up by the hip, muzzle down (recoil kicks it a bit).
  const holdRot = qMul(yawQ, qAxisAngle([1, 0, 0], HOLD_TILT + recoil * 0.5))
  const holdPos = vAdd(bodyPos, qRotate(yawQ, crouched ? HOLD_ANCHOR_CROUCHED : HOLD_ANCHOR))
  // Aim pose: the gun orbits the arm socket at extension, muzzle on the look
  // ray. Recoil pivots it up around the shoulder and shoves it back; a slow
  // two-frequency breathing sway keeps the aim ALIVE (deterministic dSin — the
  // blend below gates it to the aimed pose, so the carry sits still).
  const swayP = dSin(tick * 0.055) * AIM_SWAY
  const swayY = dSin(tick * 0.041 + 1.7) * AIM_SWAY
  const aimRot = qMul(qMul(look, qAxisAngle([1, 0, 0], recoil + swayP)), qAxisAngle([0, 1, 0], swayY))
  const shoulder = vAdd(bodyPos, qRotate(yawQ, crouched ? AIM_SHOULDER_CROUCHED : AIM_SHOULDER))
  const aimPos = vAdd(shoulder, qRotate(aimRot, vAdd(AIM_EXTEND, [0, 0, recoil * 0.12])))
  const blend = smoothstep(aimW)
  return { pos: vLerp(holdPos, aimPos, blend), rot: qNlerp(holdRot, aimRot, blend) }
}

/**
 * Desert Eagle — a hand-held weapon (def.wieldable). One box collider is the
 * sim truth; the rig draws the gun as a static prim skin over the hidden part.
 * Local frame: muzzle -Z, sights +Y, origin at the collider center.
 *
 * The pawn equips it (E) and each tick drives `onUse` with the wielder's frame
 * (ctx.useWielded). Here the gun pins ITS OWN body to a hand anchor — low carry
 * at the hip at rest, extended along the look ray while aiming — sweeps the draw
 * on equip, kicks recoil, and fires a converging hitscan on LMB. All behavior
 * lives with the item; the pawn only owns which weapon + the WIELD/AIM flags.
 */
export const deagle = defineEntity({
  // A pistol holsters on a hip slot; the tilt lays it muzzle-down in the
  // holster (the slot supplies the anchor, the item its own orientation).
  attach: { fits: ['pistol'], rot: qAxisAngle([1, 0, 0], -1.15) },
  wieldable: {
    muzzle: MUZZLE,
    // Primary hand: seated a touch lower + further to the RIGHT on the grip so
    // the palm sits on the handle instead of clipping through the gun.
    grip: [0.055, -0.07, 0.108],
    gripRot: PISTOL_GRIP_ROT,
    // Support hand: the off hand wraps UNDER the primary on the grip, cupping
    // it from the mirror orientation — the rig brings the free arm here as the
    // aim raises, so the pistol reads two-handed. Pulled IN close to the grip.
    support: [0.018, -0.095, 0.1],
    supportRot: PISTOL_SUPPORT_ROT,
    // Rest-carry pose (shared with the pawn's hang/mantle pinHip): grip up by
    // the hip, muzzle down. The gun clears the pawn capsule (r 0.32) so the pin
    // never fights the contact solver.
    holdAnchor: HOLD_ANCHOR,
    holdTilt: HOLD_TILT,
    // Stowed pose: at the rear-right waist, muzzle down — close to the body but
    // BEHIND it so it clears the pawn capsule (r 0.32). A holster tucked inside
    // the capsule footprint makes the pin fight the contact solver, which at
    // high strafe speed shakes the body and throws the foot IK off.
    holsterAnchor: [0.26, -0.14, 0.32],
    holsterTilt: -1.15,
  },
  parts: {
    body: {
      geometry: box(0.06, 0.17, 0.31),
      density: 1,
      extraMass: 1.2, // prim volume is nothing — this is the 2kg-class heft
      friction: 0.6,
      color: BLACK,
    },
  },
  state: (): DeagleState & Record<string, unknown> => ({
    recoil: 0,
    aimW: 0,
    fireCooldown: 0,
    drawTicks: 0,
    drawFrom: [0, 0, 0],
    drawFromRot: [0, 0, 0, 1],
    prevUse: false,
    lastUseTick: -999,
    shotTick: 0,
    shotFrom: [0, 0, 0],
    shotTo: [0, 0, 0],
  }),
  onUse: (ctx: Ctx, w: WielderCtx): void => {
    const st = ctx.state as unknown as DeagleState
    const gun = ctx.part('body')

    if (w.drop) {
      // F: toss it — velocity out and up, a little spin. The pawn clears the
      // wield after we react; don't pin this tick, let it fly.
      gun.setVelocity(vAdd(w.vel, vAdd(vScale(w.fwd, TOSS_SPEED), [0, 2.5, 0])))
      gun.setAngvel([3, 0, 0])
      st.prevUse = false
      return
    }

    // Fresh equip (a gap since we were last driven): sweep the draw from where
    // the gun lies — the rig's hand chases the streamed body, so reaching down
    // to snatch it up animates itself on every replica.
    if (ctx.tick - st.lastUseTick > 1) {
      st.drawTicks = DRAW_TICKS
      st.drawFrom = gun.position()
      st.drawFromRot = gun.rotation()
      st.recoil = 0
      st.aimW = 0
      st.fireCooldown = 0
      st.prevUse = w.use // no fire-edge on the equip tick
    }
    st.lastUseTick = ctx.tick

    st.recoil *= RECOIL_DECAY
    st.aimW += ((w.aim ? 1 : 0) - st.aimW) * AIM_EASE

    const base = pinPose(w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, st.recoil, ctx.tick)
    let gunPos = base.pos
    let gunRot = base.rot
    if (st.drawTicks > 0) {
      st.drawTicks--
      const d = smoothstep(1 - st.drawTicks / DRAW_TICKS)
      gunPos = vLerp(st.drawFrom, gunPos, d)
      gunRot = qNlerp(st.drawFromRot, gunRot, d)
    }
    gun.setPosition(gunPos)
    gun.setRotation(gunRot)
    // Velocity rides with the wielder's body (NOT the gun's teleport delta):
    // the pin sets position every tick, so a real per-tick velocity would make
    // the physics step overshoot the pin and shake. Remote-view smoothing of
    // the pin is handled by deriving placement, not by this velocity.
    gun.setVelocity(w.vel)
    gun.setAngvel([0, 0, 0])

    if (st.fireCooldown > 0) st.fireCooldown--
    const fire = w.use && !st.prevUse // semi-auto: one shot per press
    st.prevUse = w.use
    if (fire && st.fireCooldown === 0) {
      st.fireCooldown = FIRE_COOLDOWN_TICKS
      st.recoil = Math.min(st.recoil + RECOIL_KICK, 1)
      // Aim-true ballistics: the eye ray (aim-corrected) finds the point the
      // crosshair promises; the bullet leaves the MUZZLE and converges on that
      // point. Both rays exclude the gun (the ctx entity, auto-excluded) AND
      // the wielder — the aim ray starts at the wielder's eye, inside its
      // capsule, so without excluding it every shot would hit the shooter and
      // fire backwards.
      const rayOpts = { excludeSensors: true, exclude: w.wielder }
      const aimHit = ctx.raycast(w.eye, w.fwd, FIRE_RANGE, rayOpts)
      const target = aimHit ? aimHit.point : vAdd(w.eye, vScale(w.fwd, FIRE_RANGE))
      const muzzle = vAdd(gunPos, qRotate(gunRot, MUZZLE))
      const toTarget = vSub(target, muzzle)
      const span = vLen(toTarget)
      // A target closer than the muzzle would fire backwards — eye ray wins.
      const fireDir = span > 0.25 ? vScale(toTarget, 1 / span) : w.fwd
      const hit = ctx.raycast(vAdd(muzzle, vScale(fireDir, 0.02)), fireDir, FIRE_RANGE, rayOpts)
      if (hit && hit.body.isDynamic()) {
        hit.body.applyImpulseAt(vScale(fireDir, FIRE_IMPULSE), hit.point)
      }
      st.shotTick = ctx.tick
      st.shotFrom = muzzle
      st.shotTo = hit ? hit.point : vAdd(muzzle, vScale(fireDir, FIRE_RANGE))
      // The shot rides the anim-intent ONE-SHOT lane (never a new stream):
      // remote replicas see the seq edge and derive flash/tracer from the
      // gun pose they already have. A flags bit was rejected — a 1-tick bit
      // can fall between 20 Hz state sends; the action seq lane is built for
      // exactly this fire-and-forget shape.
      ctx.triggerAnim(ACTION_FIRE)
    }
  },
  // Remote replicas derive the gun's placement from the wielder's pawn (this
  // replica's smooth view of it) instead of physics-simulating the streamed
  // body between packets — kills the aim jitter. Ease aimW locally toward the
  // replicated AIM flag; no recoil/draw here (holder-only flourish).
  onDerivePlacement: (ctx: Ctx, w: WielderCtx): { pos: V3; rot: Q4 } => {
    const st = ctx.state as unknown as DeagleState
    st.aimW += ((w.aim ? 1 : 0) - st.aimW) * AIM_EASE
    return pinPose(w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, 0, ctx.tick)
  },
})
