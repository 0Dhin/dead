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
  vLerp,
  vScale,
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
  WeaponFlags,
  fireShot,
} from '../kit'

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
// --- Point-shoot (hip-fire): firing UN-AIMED raises the gun from the thigh
// carry to a waist-level point ALONG THE LOOK — pitch included — so what
// you see shooting is a gun pointed at what you hit, not a muzzle-down
// carry emitting sideways tracers. Aim (RMB) still owns the raised pose.
const HIP_POINT: V3 = [0.24, 0.18, -0.4] // waist point, yaw frame
const HIP_POINT_CROUCHED: V3 = [0.24, 0.07, -0.42] // rides the center sink like the carry
const HIP_EASE = 0.25 // snap up in ~8 ticks — a flick, faster than the aim raise
const HIPFIRE_HOLD_TICKS = 45 // ~0.75s: the point lingers after the last shot
const DRAW_TICKS = 14 // equip: sweep from where the gun lay into the carry (~0.23s)
const AIM_EASE = 0.2 // carry ↔ aim raise per tick (90% in ~10 ticks)
const FIRE_RANGE = 120
// Punch at the hit point, sized for the real-mass world (schizo ADR 0016,
// "punchy-realistic"): ~0.5 m/s knock on a 20 kg crate, a visible spin on a
// drum, and 0.005 m/s on the 2.2 t truck — i.e. nothing, correctly. A true
// .50AE is ~9 N·s; this sits just above for game feel.
const FIRE_IMPULSE = 10
// Damage per round, in the world's 100-hp vocabulary: a heavy pistol — TWO
// body shots down a pawn; a .50AE should feel decisive (zone policy
// lands on top of this, and a headshot kills outright regardless).
const FIRE_DAMAGE = 50
const FIRE_COOLDOWN_TICKS = 16 // ~0.27s: heavy semi-auto cadence
const RECOIL_KICK = 0.5 // muzzle rise per shot (rad, decays into the pin)
const RECOIL_DECAY = 0.8 // per-tick recovery
const AIM_SWAY = 0.013 // breathing wander on the aimed muzzle (rad) — alive, not locked. Aim-true ballistics converge on the crosshair, so accuracy is unaffected.
// --- Spread: AIMED SHOTS STAY TRUE (the aim-true promise — cone 0
// draws no rng, so the wield+fire golden stays byte-identical). Hip fire
// wears a cone; real movement blooms it. The 0.5 m/s gate keeps a settled
// stand at EXACTLY zero (a 1e-9 drift must not perturb the rng stream).
const HIP_SPREAD = 0.02 // rad (~1.1°)
const MOVE_BLOOM = 0.0035 // rad per m/s of horizontal speed
// --- Magazine: heavy pistol, seven rounds. Reloads on R, and still reloads
// itself on a dry trigger — a dry press is a player asking for exactly this
// and it would be perverse to make them ask twice.
const MAG_SIZE = 7
/**
 * TWO reload lengths, and the split is most of what makes the button worth
 * having. Topping up is a magazine swap; running dry is a magazine swap plus
 * racking the slide, because the last round took the action back with it.
 *
 * That difference is the whole decision the button buys: reload in the gap
 * you chose and pay 1.1 s, or fight the magazine down to nothing and pay 1.5
 * — the same trade every shooter is built on, and it does not exist at all
 * while the only way to reload is to run out.
 */
const RELOAD_TICKS = 66 // ~1.1 s — a tactical top-up
const RELOAD_EMPTY_TICKS = 90 // ~1.5 s — dry: the slide has to come back too
/** Ticks the gun takes to swing into the reload pose, and back out of it at
 *  the end. Short — this is a hand moving, not a blend you watch. */
const RELOAD_EASE = 8
/**
 * The reload pose, in the yaw frame: the gun comes IN toward the centreline
 * and up off the thigh, and rolls the magazine well over toward the support
 * hand — which is what a real reload looks like from behind, and is the only
 * part of it a prim skin can express. It rides OUTSIDE the hip↔aim blend
 * (see `pinPose`), so it reads the same whether you were carrying low or
 * shouldered when you asked.
 */
const RELOAD_ANCHOR: V3 = [0.15, 0.1, -0.32]
const RELOAD_ANCHOR_CROUCHED: V3 = [0.15, -0.005, -0.36] // rides the centre sink, like the carry
const RELOAD_TILT = -0.5 // muzzle down, but less than the carry's — it is being worked on
const RELOAD_CANT = 0.75 // roll about the barrel: the magwell turns out to meet the off hand
// Damage falloff: full to 25 m, sliding to 60% at 90 m.
const FALLOFF = { falloffNear: 25, falloffFar: 90, falloffFloor: 0.6 }
// The deagle's own action namespace (per-def, like anim flags): FIRE is the
// one-shot the shot rides to remote replicas — flash/tracer derive from it.
// Exported for the sibling view (the bang plays on the same edge).
export const ACTION_FIRE = 1
/** Reload started — the view plays the mag-click pair on this edge. */
export const ACTION_RELOAD = 2

interface DeagleState {
  recoil: number
  /** Eased carry↔aim raise (0 = low carry, 1 = extended). */
  aimW: number
  /** Eased carry↔point-shoot raise (hip-fire; aim overrides). HOLDER-ONLY
   *  flourish like recoil/draw — remote replicas keep the plain carry. */
  hipW: number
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
  /** What the shot struck: 0 miss, 1 surface, 2 flesh (an onHit target) —
   * keys the local impact burst. */
  shotHit: number
  /** Rounds left + reload countdown (0 = not reloading). The mag PERSISTS
   *  through stow/drop — a half-spent gun stays half-spent. */
  mag: number
  reload: number
  /** …and the length THIS reload was started at. Held rather than inferred
   *  because there are two of them (RELOAD_TICKS) and the pose needs the
   *  FRACTION — `reload` alone cannot say how far through it is. */
  reloadLen: number
  /** Flashlight latch (F). A physical switch on the gun: OFF at spawn, and
   *  it persists through stow/drop like the mag — a tossed lit gun keeps
   *  lighting the alley it lands in. */
  light: boolean
}

/**
 * The reload's pose weight — a pure function of the countdown, so nothing has
 * to be carried between frames to draw it. Ramps in over the first
 * RELOAD_EASE ticks and out over the last, so the gun swings into the reload
 * and back rather than snapping to it.
 *
 * `reload` can sit one tick ABOVE `len` for the deferred last-round announce,
 * which is why the elapsed term is clamped rather than trusted.
 */
function reloadWeight(reload: number, len: number): number {
  if (reload <= 0 || len <= 0) return 0
  const elapsed = Math.max(0, len - reload)
  return smoothstep(Math.min(1, elapsed / RELOAD_EASE, reload / RELOAD_EASE))
}

/**
 * The hip↔aim pin pose — a pure function of the wielder's frame + aim blend.
 * Shared by the wielder's own onUse (which adds recoil + the draw sweep) and
 * the derived placement on remote replicas (recoil-free), so both agree.
 */
function pinPose(bodyPos: V3, yawQ: Q4, look: Q4, crouched: boolean, aimW: number, hipW: number, recoil: number, tick: number, reloadW = 0): { pos: V3; rot: Q4 } {
  // Carry pose: grip up by the hip, muzzle down (recoil kicks it a bit).
  let holdRot = qMul(yawQ, qAxisAngle([1, 0, 0], HOLD_TILT + recoil * 0.5))
  let holdPos = vAdd(bodyPos, qRotate(yawQ, crouched ? HOLD_ANCHOR_CROUCHED : HOLD_ANCHOR))
  if (hipW > 0) {
    // Point-shoot blend UNDER the aim blend (aim wins the outer lerp). The
    // hipW === 0 skip keeps the untouched carry byte-identical — a golden
    // that never hip-fires never sees this branch.
    const hw = smoothstep(hipW)
    holdRot = qNlerp(holdRot, qMul(look, qAxisAngle([1, 0, 0], recoil * 0.5)), hw)
    holdPos = vLerp(holdPos, vAdd(bodyPos, qRotate(yawQ, crouched ? HIP_POINT_CROUCHED : HIP_POINT)), hw)
  }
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
  const pos = vLerp(holdPos, aimPos, blend)
  const rot = qNlerp(holdRot, aimRot, blend)
  if (reloadW <= 0) return { pos, rot } // …and the untouched pose stays byte-identical
  // The reload sits OUTSIDE the hip↔aim blend rather than under it: you can
  // ask for it from any stance, and what it looks like should not depend on
  // which one you asked from. Same guard as `hipW` above — a golden that
  // never reloads never enters this branch.
  const reloadRot = qMul(qMul(yawQ, qAxisAngle([1, 0, 0], RELOAD_TILT)), qAxisAngle([0, 0, 1], RELOAD_CANT))
  const reloadPos = vAdd(bodyPos, qRotate(yawQ, crouched ? RELOAD_ANCHOR_CROUCHED : RELOAD_ANCHOR))
  return { pos: vLerp(pos, reloadPos, reloadW), rot: qNlerp(rot, reloadRot, reloadW) }
}

/**
 * Desert Eagle — a hand-held weapon (def.wieldable). One box collider is the
 * sim truth; the sibling view.ts draws the gun as a static prim skin over the
 * hidden part. Local frame: muzzle -Z, sights +Y, origin at the collider center.
 *
 * The pawn equips it (E) and each tick drives `onUse` with the wielder's frame
 * (ctx.useWielded). Here the gun pins ITS OWN body to a hand anchor — low carry
 * at the hip at rest, extended along the look ray while aiming — sweeps the draw
 * on equip, kicks recoil, and fires a converging hitscan on LMB. All behavior
 * lives with the item; the pawn only owns which weapon + the WIELD/AIM flags.
 */
export default defineEntity({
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
    hipW: 0,
    fireCooldown: 0,
    drawTicks: 0,
    drawFrom: [0, 0, 0],
    drawFromRot: [0, 0, 0, 1],
    prevUse: false,
    lastUseTick: -999,
    shotTick: 0,
    shotFrom: [0, 0, 0],
    shotTo: [0, 0, 0],
    shotHit: 0,
    mag: MAG_SIZE,
    magSize: MAG_SIZE, // static, but the HUD contract reads it generically
    reload: 0,
    reloadLen: 0,
    light: false, // flashlight ships OFF — the player asks for it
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

    if (w.stow) {
      // PUT AWAY — the switch goes off with it.
      //
      // A notification, not a drive (see `WielderCtx.stow`): settle and
      // return, and deliberately WITHOUT touching `lastUseTick`, so the next
      // draw still reads as a fresh equip and plays its sweep.
      //
      // The beam is already gated on being wielded, so a latch that survived
      // the holster was invisible right up until you drew the gun again and it
      // came out lit — and the lens kept glowing on your hip in the meantime.
      st.light = false
      ctx.setAnim(0, 0)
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
      st.hipW = 0
      st.fireCooldown = 0
      st.prevUse = w.use // no fire-edge on the equip tick
    }
    st.lastUseTick = ctx.tick

    // F: the flashlight latch (edge-detected by the pawn — one press, one
    // flip). Published on the gun's OWN animFlags below, so every replica's
    // LampSync throws the beam with nothing new on the wire.
    if (w.light) st.light = !st.light
    ctx.setAnim(0, st.light ? WeaponFlags.LIGHT : 0)

    // R: RELOAD EARLY, which is the only thing the button adds — a dry gun
    // already reloads itself below. Three silent refusals, and silence is the
    // right answer to all three: a full magazine has nothing to gain, a
    // reload already running must not restart (a mashed key would hold the
    // gun empty forever), and the draw sweep owns the gun for its ~0.23 s.
    //
    // Refused rather than QUEUED on purpose. A queued reload fires at a
    // moment the player has stopped asking for, which in a fight is the gun
    // going away exactly when it came back.
    if (w.reload && st.mag < MAG_SIZE && st.reload === 0 && st.drawTicks === 0) {
      st.reloadLen = st.mag === 0 ? RELOAD_EMPTY_TICKS : RELOAD_TICKS
      st.reload = st.reloadLen
      ctx.triggerAnim(ACTION_RELOAD)
    }

    st.recoil *= RECOIL_DECAY
    // Snap the geometric tails to their limits: the ease never reaches them,
    // so a resting gun otherwise multiplies denormals forever and its state
    // hashes as almost-zero instead of zero. No observable pose change (the
    // snap band is far below a visible blend step).
    if (st.recoil < 1e-4) st.recoil = 0
    st.aimW += ((w.aim ? 1 : 0) - st.aimW) * AIM_EASE
    if (st.aimW < 1e-4) st.aimW = 0
    else if (st.aimW > 1 - 1e-4) st.aimW = 1
    // Point-shoot raise: trigger held or a recent shot, and NOT aiming (the
    // aim pose owns the raised gun; gating here also keeps the aimed-fire
    // goldens byte-identical). st.shotTick > 0 skips the fresh-spawn window.
    const pointing = !w.aim && (w.use || (st.shotTick > 0 && ctx.tick - st.shotTick < HIPFIRE_HOLD_TICKS))
    st.hipW += ((pointing ? 1 : 0) - st.hipW) * HIP_EASE
    if (st.hipW < 1e-4) st.hipW = 0
    else if (st.hipW > 1 - 1e-4) st.hipW = 1

    const base = pinPose(w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, st.hipW, st.recoil, ctx.tick, reloadWeight(st.reload, st.reloadLen))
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
    if (st.reload > 0) {
      // A last-round reload starts one tick LONG and announces HERE, one tick
      // after the shot — triggering both on the fire tick would stomp the
      // FIRE edge on the one-shot lane (one action value per seq bump).
      if (st.reload === st.reloadLen + 1) ctx.triggerAnim(ACTION_RELOAD)
      if (--st.reload === 0) st.mag = MAG_SIZE
    }
    const fire = w.use && !st.prevUse // semi-auto: one shot per press
    st.prevUse = w.use
    if (fire && st.fireCooldown === 0 && st.reload === 0) {
      if (st.mag === 0) {
        // Dry press: reload anyway. R exists now, but pulling the trigger on
        // an empty gun IS a player asking to reload, and making them ask
        // twice would be a worse game for the sake of a purer rule.
        st.reloadLen = RELOAD_EMPTY_TICKS
        st.reload = st.reloadLen
        ctx.triggerAnim(ACTION_RELOAD)
      } else {
        st.fireCooldown = FIRE_COOLDOWN_TICKS
        st.recoil = Math.min(st.recoil + RECOIL_KICK, 1)
        st.mag--
        // Spread this shot wears: aimed = TRUE (cone 0, no rng —
        // the golden's promise), hip = the cone, real movement blooms both.
        const hs = Math.sqrt(w.vel[0] * w.vel[0] + w.vel[2] * w.vel[2])
        const bloom = hs > 0.5 ? hs * MOVE_BLOOM : 0
        const cone = (st.aimW > 0.5 ? 0 : HIP_SPREAD) + bloom * (st.aimW > 0.5 ? 0.3 : 1)
        const muzzle = vAdd(gunPos, qRotate(gunRot, MUZZLE))
        // The shot itself (kit.fireShot): aim-true convergence, falloff,
        // and the routing split — sequenced hit op for onHit targets (their
        // authority reacts, schizo ADR 0014), direct impulse for plain dynamics.
        const res = fireShot(ctx, w, muzzle, {
          range: FIRE_RANGE,
          damage: FIRE_DAMAGE,
          impulse: FIRE_IMPULSE,
          cone,
          kind: 'bullet',
          ...FALLOFF,
        })
        st.shotTick = ctx.tick
        st.shotFrom = res.from
        st.shotTo = res.to
        st.shotHit = res.hit
        // The shot rides the anim-intent ONE-SHOT lane (never a new stream):
        // remote replicas see the seq edge and derive flash/tracer from the
        // gun pose they already have. A flags bit was rejected — a 1-tick bit
        // can fall between 20 Hz state sends; the action seq lane is built for
        // exactly this fire-and-forget shape.
        ctx.triggerAnim(ACTION_FIRE)
        // Last round spent: the reload starts (and announces) next tick.
        if (st.mag === 0) {
          st.reloadLen = RELOAD_EMPTY_TICKS
          st.reload = st.reloadLen + 1
        }
      }
    }
  },
  // Remote replicas derive the gun's placement from the wielder's pawn (this
  // replica's smooth view of it) instead of physics-simulating the streamed
  // body between packets — kills the aim jitter. Ease aimW locally toward the
  // replicated AIM flag; no recoil/draw here (holder-only flourish).
  onDerivePlacement: (ctx: Ctx, w: WielderCtx): { pos: V3; rot: Q4 } => {
    const st = ctx.state as unknown as DeagleState
    st.aimW += ((w.aim ? 1 : 0) - st.aimW) * AIM_EASE
    // hipW 0 and reloadW 0: both are holder-only flourishes, like recoil and
    // the draw. This is a real gap rather than a decision I like — a remote
    // player's reload is AUDIBLE (the action lane carries it) and invisible.
    //
    // It is where it is because of what a replica can actually see. The
    // derive path is fed the WIELDER's replicated animFlags (crouch, aim) and
    // nothing of the item's own; script state does not ride the state lane at
    // all, so `st.reload` here is stale. The fix is a way to read the item's
    // OWN replicated flags — `setAnim`'s contract currently says sim logic
    // must never read them, and reversing that is an ADR, not a line.
    return pinPose(w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, 0, 0, ctx.tick)
  },
})
