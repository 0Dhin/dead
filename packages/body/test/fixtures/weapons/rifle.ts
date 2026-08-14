import {
  box,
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
} from './kit'

// --- Rifle: a long two-hander. v1 is PROP-GRADE — it carries, draws, tosses,
// and slings across the back (attach: 'longgun' → only the sling slot fits;
// too big for a hip holster, which is the point) — but does not fire yet.
// Its own minimal pin machinery rather than a parameterized deagle: the
// deagle's onUse is feel-tuned, and a firing rifle later deserves its own
// tuning pass anyway.
const RIFLE_HOLD: V3 = [0.24, 0.1, -0.38] // two-hand ready carry across the body
const RIFLE_HOLD_CROUCHED: V3 = [0.24, -0.005, -0.42] // rides the center sink + a touch forward
const RIFLE_TILT = -0.12 // slight muzzle-down at rest
const RIFLE_YAW = 0.35 // carried angled across the body, not squared
const RIFLE_DRAW_TICKS = 16 // a hair slower than the pistol — it's long

interface RifleState {
  drawTicks: number
  drawFrom: V3
  drawFromRot: Q4
  lastUseTick: number
}

/** Ready-carry pin — shared by onUse (holder) and onDerivePlacement (remotes). */
function riflePin(bodyPos: V3, yawQ: Q4, crouched: boolean): { pos: V3; rot: Q4 } {
  const rot = qMul(yawQ, qMul(qAxisAngle([0, 1, 0], RIFLE_YAW), qAxisAngle([1, 0, 0], RIFLE_TILT)))
  const pos = vAdd(bodyPos, qRotate(yawQ, crouched ? RIFLE_HOLD_CROUCHED : RIFLE_HOLD))
  return { pos, rot }
}

export const rifle = defineEntity({
  // Slung FLAT across the back: Ry(-90°) lays the gun on its side (thin width
  // pointing off the back, full profile facing a viewer behind), then Rz sets
  // the diagonal — muzzle over the RIGHT shoulder, stock at the left hip (the
  // right hip belongs to the belt holster). The old Rx-based sling kept the
  // barrel diagonal but left the tall receiver/sight plane sticking OUT of
  // the back instead of lying in it.
  attach: { fits: ['longgun'], rot: qMul(qAxisAngle([0, 0, 1], 1.05), qAxisAngle([0, 1, 0], -Math.PI / 2)) },
  wieldable: {
    muzzle: [0, 0.04, -0.47],
    grip: [0.03, -0.05, 0.14],
    gripRot: PISTOL_GRIP_ROT,
    support: [0, -0.045, -0.16],
    supportRot: PISTOL_SUPPORT_ROT,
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
    drawTicks: 0,
    drawFrom: [0, 0, 0],
    drawFromRot: [0, 0, 0, 1],
    lastUseTick: -999,
  }),
  onUse: (ctx: Ctx, w: WielderCtx): void => {
    const st = ctx.state as unknown as RifleState
    const gun = ctx.part('body')
    if (w.drop) {
      gun.setVelocity(vAdd(w.vel, vAdd(vScale(w.fwd, TOSS_SPEED * 0.8), [0, 2.5, 0])))
      gun.setAngvel([2, 0, 0])
      return
    }
    if (ctx.tick - st.lastUseTick > 1) {
      // Fresh equip: sweep the draw from where it lay (deagle precedent).
      st.drawTicks = RIFLE_DRAW_TICKS
      st.drawFrom = gun.position()
      st.drawFromRot = gun.rotation()
    }
    st.lastUseTick = ctx.tick
    const base = riflePin(w.bodyPos, w.yaw, w.crouched)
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
  },
  onDerivePlacement: (ctx: Ctx, w: WielderCtx): { pos: V3; rot: Q4 } =>
    riflePin(w.bodyPos, w.yaw, w.crouched),
})
