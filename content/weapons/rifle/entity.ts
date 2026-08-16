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

// --- Rifle: the long two-hander FIRES now — full-auto, a
// climbing recoil that rewards bursts, a 30-round mag, and a tighter aimed
// cone than the pistol (it's a rifle) that still blooms under movement.
// Carries, draws, tosses, and slings exactly as before (attach: 'longgun').
// Its own tuning table, not a parameterized deagle — per-weapon feel is the
// kit's contract.
const MUZZLE: V3 = [0, 0.04, -0.47]
// Low-port carry: muzzle up-LEFT across the chest, stock down at the right
// hip — the classic two-hand ready. Placed from MEASURED shoulder data, not
// aesthetics-first: the left shoulder rides at [-0.21, 0.47, -0.07] body-rel
// while walking, and the old muzzle-right carry hung the forend 0.72 m from
// it — 14 cm past the whole 0.58 m arm chain — so the moment the carry
// became genuinely two-handed (supportRest) the off hand hovered 15 cm off
// the wood. This diagonal puts the support point ~0.48 m out: on the
// forend, elbows soft. (The stock brushing the capsule footprint is fine —
// the shouldered AIM pose already parks it deeper and the pin tolerates.)
const RIFLE_HOLD: V3 = [0.05, 0.09, -0.31]
const RIFLE_HOLD_CROUCHED: V3 = [0.05, -0.015, -0.35] // rides the center sink + a touch forward
const RIFLE_TILT = 0.52 // muzzle UP — the port diagonal
const RIFLE_YAW = 0.75 // across the body, muzzle left of the facing
const RIFLE_DRAW_TICKS = 16 // a hair slower than the pistol — it's long
// --- Point-shoot (hip-fire): firing UN-SHOULDERED squares the ready carry
// onto the LOOK — pitch included — so hip full-auto reads as a gun pointed
// at what it hits, not an across-the-body carry emitting sideways tracers.
// The deagle has the pattern's full why; the rifle's point sits chest-low
// where the ready carry already rides.
// Braced close (stock at the hip, muzzle out along the look) so the forend
// stays inside the left arm's reach — measured like the carry above.
const HIP_POINT: V3 = [0.06, 0.18, -0.32]
const HIP_POINT_CROUCHED: V3 = [0.06, 0.075, -0.36] // rides the center sink like the carry
const HIP_EASE = 0.22 // shoulder-flick, a touch slower than the pistol's
const HIPFIRE_HOLD_TICKS = 45 // ~0.75s: the point lingers after the last shot
// Aim frame: shoulder-mounted, stock in tight — sits lower and closer than
// the pistol's extended arm (crouched variants ride the center sink).
const AIM_SHOULDER: V3 = [0.16, 0.52, -0.05]
const AIM_SHOULDER_CROUCHED: V3 = [0.16, 0.415, -0.05]
const AIM_EXTEND: V3 = [0, 0.05, -0.42]
const AIM_EASE = 0.16 // a touch slower to shoulder than the pistol raises
const AIM_SWAY = 0.008 // two hands steady it — half the pistol's wander
// Fire: 10 rounds/s, light per-round punch, felt through VOLUME of fire.
const FIRE_RANGE = 160
const FIRE_DAMAGE = 18 // ~6 rounds on the body; at 6-tick cadence that is a ~0.6 s TTK
const FIRE_IMPULSE = 4
const FIRE_COOLDOWN_TICKS = 6
const RECOIL_KICK = 0.16 // per round — small, but it COMPOUNDS:
const RECOIL_MAX = 1.1 // …a held trigger climbs toward this
const RECOIL_DECAY = 0.88 // slower recovery than the pistol — bursts, not hoses
const HIP_SPREAD = 0.028
const AIM_SPREAD = 0.004 // near-true aimed — rifle-tight, not laser (deagle keeps the 0)
const MOVE_BLOOM = 0.004
const MAG_SIZE = 30
// Two lengths — the deagle's entity has the full why. The rifle pays more for
// both (it is a longer gun with a longer magazine) and more again for running
// dry, where the bolt has to be released on top of the swap.
const RELOAD_TICKS = 90 // ~1.5 s — a tactical magazine change
const RELOAD_EMPTY_TICKS = 120 // ~2.0 s — dry: plus the bolt
const RELOAD_EASE = 8
// The reload pose: the rifle comes off the across-the-body carry, squares up
// a little and rolls the magwell out to meet the support hand. Less cant than
// the pistol's — a rifle is worked with two hands and barely turns.
const RELOAD_HOLD: V3 = [0.02, 0.14, -0.3]
const RELOAD_HOLD_CROUCHED: V3 = [0.02, 0.035, -0.34] // rides the centre sink like the carry
const RELOAD_YAW = 0.34 // squared up from RIFLE_YAW's 0.75 across the body
const RELOAD_TILT = -0.22 // muzzle just below level
const RELOAD_CANT = 0.5 // magwell over toward the off hand
const FALLOFF = { falloffNear: 35, falloffFar: 120, falloffFloor: 0.65 }

// The rifle's own action namespace (per-def).
export const ACTION_FIRE = 1
export const ACTION_RELOAD = 2

interface RifleState {
  recoil: number
  aimW: number
  /** Eased carry↔point-shoot raise (hip-fire; aim overrides). Holder-only
   *  flourish like recoil/draw — remote replicas keep the plain carry. */
  hipW: number
  fireCooldown: number
  drawTicks: number
  drawFrom: V3
  drawFromRot: Q4
  lastUseTick: number
  shotTick: number
  shotFrom: V3
  shotTo: V3
  shotHit: number
  mag: number
  reload: number
  /** …and the length this one was started at — two lengths, and the pose
   *  needs the fraction (the deagle has the why). */
  reloadLen: number
  /** Flashlight latch (F) — OFF at spawn, persists through stow/drop like
   *  the mag (the deagle has the full why). */
  light: boolean
}

/** The reload's pose weight — a pure function of the countdown, ramping in
 *  and out over RELOAD_EASE. The deagle's entity has the why. */
function reloadWeight(reload: number, len: number): number {
  if (reload <= 0 || len <= 0) return 0
  const elapsed = Math.max(0, len - reload)
  return smoothstep(Math.min(1, elapsed / RELOAD_EASE, reload / RELOAD_EASE))
}

/** Carry↔shoulder pin — shared by onUse (holder, + recoil/draw) and
 *  onDerivePlacement (remotes, recoil-free), so both agree. */
function pinPose(bodyPos: V3, yawQ: Q4, look: Q4, crouched: boolean, aimW: number, hipW: number, recoil: number, tick: number, reloadW = 0): { pos: V3; rot: Q4 } {
  let holdRot = qMul(yawQ, qMul(qAxisAngle([0, 1, 0], RIFLE_YAW), qAxisAngle([1, 0, 0], RIFLE_TILT + recoil * 0.3)))
  let holdPos = vAdd(bodyPos, qRotate(yawQ, crouched ? RIFLE_HOLD_CROUCHED : RIFLE_HOLD))
  if (hipW > 0) {
    // Point-shoot blend UNDER the aim blend (aim wins the outer lerp); the
    // hipW === 0 skip keeps the untouched carry byte-identical.
    const hw = smoothstep(hipW)
    holdRot = qNlerp(holdRot, qMul(look, qAxisAngle([1, 0, 0], recoil * 0.35)), hw)
    holdPos = vLerp(holdPos, vAdd(bodyPos, qRotate(yawQ, crouched ? HIP_POINT_CROUCHED : HIP_POINT)), hw)
  }
  const swayP = dSin(tick * 0.047) * AIM_SWAY
  const swayY = dSin(tick * 0.035 + 1.7) * AIM_SWAY
  const aimRot = qMul(qMul(look, qAxisAngle([1, 0, 0], recoil * 0.35 + swayP)), qAxisAngle([0, 1, 0], swayY))
  const shoulder = vAdd(bodyPos, qRotate(yawQ, crouched ? AIM_SHOULDER_CROUCHED : AIM_SHOULDER))
  const aimPos = vAdd(shoulder, qRotate(aimRot, vAdd(AIM_EXTEND, [0, 0, recoil * 0.06])))
  const blend = smoothstep(aimW)
  const pos = vLerp(holdPos, aimPos, blend)
  const rot = qNlerp(holdRot, aimRot, blend)
  if (reloadW <= 0) return { pos, rot } // …and the untouched pose stays byte-identical
  // OUTSIDE the hip↔aim blend, like the deagle's: the reload should read the
  // same whichever stance you asked from.
  const reloadRot = qMul(
    qMul(yawQ, qAxisAngle([0, 1, 0], RELOAD_YAW)),
    qMul(qAxisAngle([1, 0, 0], RELOAD_TILT), qAxisAngle([0, 0, 1], RELOAD_CANT)),
  )
  const reloadPos = vAdd(bodyPos, qRotate(yawQ, crouched ? RELOAD_HOLD_CROUCHED : RELOAD_HOLD))
  return { pos: vLerp(pos, reloadPos, reloadW), rot: qNlerp(rot, reloadRot, reloadW) }
}

export default defineEntity({
  // Slung FLAT across the back: Ry(-90°) lays the gun on its side (thin width
  // pointing off the back, full profile facing a viewer behind), then Rz sets
  // the diagonal — muzzle over the RIGHT shoulder, stock at the left hip (the
  // right hip belongs to the belt holster).
  attach: { fits: ['longgun'], rot: qMul(qAxisAngle([0, 0, 1], 1.05), qAxisAngle([0, 1, 0], -Math.PI / 2)) },
  wieldable: {
    muzzle: MUZZLE,
    grip: [0.03, -0.05, 0.14],
    gripRot: PISTOL_GRIP_ROT,
    support: [0, -0.045, -0.16],
    supportRot: PISTOL_SUPPORT_ROT,
    // A long gun's ready carry IS two-handed (RIFLE_HOLD says so) — keep
    // the off hand on the forend through walk and sprint, not just at aim.
    supportRest: 1,
    holdAnchor: RIFLE_HOLD,
    holdTilt: RIFLE_TILT,
    // Transitional stow-flight pose (the ticks between Q and the hub's gear
    // op landing): upright at the sling anchor, muzzle up — matches where
    // the worn pin will put it, so the confirm tick doesn't snap.
    holsterAnchor: [0, 0.22, 0.52],
    holsterTilt: 1.45,
  },
  parts: {
    body: {
      geometry: box(0.075, 0.14, 0.95),
      density: 1,
      extraMass: 3, // rifle-class heft — throws shorter, bumps harder
      friction: 0.6,
      color: BLACK,
    },
  },
  state: (): RifleState & Record<string, unknown> => ({
    recoil: 0,
    aimW: 0,
    hipW: 0,
    fireCooldown: 0,
    drawTicks: 0,
    drawFrom: [0, 0, 0],
    drawFromRot: [0, 0, 0, 1],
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
    const st = ctx.state as unknown as RifleState
    const gun = ctx.part('body')
    if (w.drop) {
      gun.setVelocity(vAdd(w.vel, vAdd(vScale(w.fwd, TOSS_SPEED * 0.8), [0, 2.5, 0])))
      gun.setAngvel([2, 0, 0])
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
      return
    }
    if (ctx.tick - st.lastUseTick > 1) {
      // Fresh equip: sweep the draw from where it lay (deagle precedent).
      st.drawTicks = RIFLE_DRAW_TICKS
      st.drawFrom = gun.position()
      st.drawFromRot = gun.rotation()
      st.recoil = 0
      st.aimW = 0
      st.hipW = 0
      st.fireCooldown = 0
      // A mid-reload FREEZES while stowed/dropped (onUse not driven) and
      // RESUMES on redraw — mag progress is real, matching the deagle.
    }
    st.lastUseTick = ctx.tick

    // F: the flashlight latch → the gun's own animFlags (deagle precedent).
    if (w.light) st.light = !st.light
    ctx.setAnim(0, st.light ? WeaponFlags.LIGHT : 0)

    // R: reload EARLY — the deagle's entity has the three silent refusals and
    // why a refused press is better than a queued one.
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
    // Point-shoot raise: trigger held or a recent shot, and NOT shouldered
    // (deagle precedent — the gate also keeps aimed-fire goldens identical).
    const pointing = !w.aim && (w.use || (st.shotTick > 0 && ctx.tick - st.shotTick < HIPFIRE_HOLD_TICKS))
    st.hipW += ((pointing ? 1 : 0) - st.hipW) * HIP_EASE
    if (st.hipW < 1e-4) st.hipW = 0
    else if (st.hipW > 1 - 1e-4) st.hipW = 1

    const base = pinPose(w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, st.hipW, st.recoil, ctx.tick, reloadWeight(st.reload, st.reloadLen))
    let pos = base.pos
    let rot = base.rot
    if (st.drawTicks > 0) {
      st.drawTicks--
      const d = smoothstep(1 - st.drawTicks / RIFLE_DRAW_TICKS)
      pos = vLerp(st.drawFrom, pos, d)
      rot = qNlerp(st.drawFromRot, rot, d)
    }
    gun.setPosition(pos)
    gun.setRotation(rot)
    gun.setVelocity(w.vel) // ride the wielder, never the teleport delta (see deagle)
    gun.setAngvel([0, 0, 0])

    if (st.fireCooldown > 0) st.fireCooldown--
    if (st.reload > 0) {
      // Last-round reloads start one tick LONG and announce HERE, one tick
      // after the shot (same-tick would stomp the FIRE edge on the lane).
      if (st.reload === st.reloadLen + 1) ctx.triggerAnim(ACTION_RELOAD)
      if (--st.reload === 0) st.mag = MAG_SIZE
    }
    // FULL-AUTO: no edge detect — a held trigger fires on every cooldown beat.
    if (w.use && st.fireCooldown === 0 && st.reload === 0) {
      if (st.mag === 0) {
        // A dry trigger is still a player asking to reload (deagle's why).
        st.reloadLen = RELOAD_EMPTY_TICKS
        st.reload = st.reloadLen
        ctx.triggerAnim(ACTION_RELOAD)
      } else {
        st.fireCooldown = FIRE_COOLDOWN_TICKS
        st.recoil = Math.min(st.recoil + RECOIL_KICK, RECOIL_MAX)
        st.mag--
        // Spread: aimed near-true, hip loose, movement blooms, and the
        // CLIMB — sustained fire wears the recoil as extra cone. Never
        // exactly 0, so full-auto always draws rng (rifle-owned feel; the
        // deagle owns the true-zero aimed promise).
        const hs = Math.sqrt(w.vel[0] * w.vel[0] + w.vel[1] * w.vel[1] + w.vel[2] * w.vel[2])
        const bloom = hs > 0.5 ? hs * MOVE_BLOOM : 0
        const aimed = st.aimW > 0.5
        const cone =
          (aimed ? AIM_SPREAD : HIP_SPREAD) + bloom * (aimed ? 0.35 : 1) + st.recoil * 0.012
        const muzzle = vAdd(pos, qRotate(rot, MUZZLE))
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
        ctx.triggerAnim(ACTION_FIRE)
        if (st.mag === 0) {
          st.reloadLen = RELOAD_EMPTY_TICKS
          st.reload = st.reloadLen + 1
        }
      }
    }
  },
  // Remote replicas derive the pin from the wielder pawn they see (recoil/
  // draw are holder flourish) — the deagle pattern.
  onDerivePlacement: (ctx: Ctx, w: WielderCtx): { pos: V3; rot: Q4 } => {
    const st = ctx.state as unknown as RifleState
    st.aimW += ((w.aim ? 1 : 0) - st.aimW) * AIM_EASE
    if (st.aimW < 1e-4) st.aimW = 0
    else if (st.aimW > 1 - 1e-4) st.aimW = 1
    // hipW 0 and reloadW 0: holder-only flourishes, like recoil and the draw
    // — the deagle's entity has why a replica cannot see the reload yet.
    return pinPose(w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, 0, 0, ctx.tick)
  },
})
