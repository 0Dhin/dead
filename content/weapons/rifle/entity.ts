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
  askReload,
  fireShot,
  reloadWeight,
  remoteReloadWeight,
  startReload,
  tickReload,
  recordShot,
  shotState,
  weaponFlags,
  WeaponFlags,
  type FireSpec,
  type MagSpec,
  type MagState,
  type ShotState,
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
// forend, elbows soft. (The stock brushing the capsule footprint is fine: it
// is a low port, and nothing here touches. The AIM pose used to park it deeper
// still and call that fine too, which it was not — see the mount below.)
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
// --- The shouldered aim, authored from the CONTACT POINT.
//
// The pistol's aim frame is a shoulder anchor plus a reach out along the look,
// and copying that shape here is what put the buttplate 11 cm inside the chest
// (ADR 0024): a rifle's grip sits 0.14 BEHIND its centre and the plate 0.42
// behind that, so "centre, 0.42 m out front" is a stock somewhere in the
// ribcage and a firing hand folded into the armpit — measured at 0.20 m from
// the shoulder joint on a 0.58 m arm.
//
// So the pose is authored the way the thing is actually held: the PLATE goes in
// the pocket, and the rest of the rifle follows from where that is. The pocket
// is a place on the torso, which is why the numbers below are in the CHEST
// frame and why `wieldable.mount` hands the same two to the rig — it seats the
// weapon against the DRAWN shoulder, which bobs and blades and folds where this
// yaw-frame approximation cannot. One definition, read by both sides.
const AIM_BUTT: V3 = [0, -0.05, 0.42] // the buttplate, in the rifle's own frame
const AIM_POCKET: V3 = [0.15, 0.185, -0.105] // …and its seat, in the wielder's chest frame
// The chest bone itself, from the body centre (content/pawn/view.ts: pelvis
// 0.03 → belly 0.145 → chest 0.19). Only the SIM needs it — the rig already
// has the drawn bone. Crouched, the whole frame rides the collider's centre
// sink like every other anchor here.
const CHEST: V3 = [0, 0.365, 0]
const CHEST_CROUCHED: V3 = [0, 0.26, 0]
// The torso blade this stance asks for, and the weapon's cant in it. Negative
// blade leads with the SUPPORT shoulder, which is the only way the off hand
// reaches the forend at all (see WieldMount.blade); the rig applies the same
// number to the torso, so the seat above tracks the shoulder it names.
//
// The cant is the SIM's, not the mount's, on purpose: it is a rotation, and
// the sim owns the weapon's orientation end to end (aim sway, recoil, the
// reload roll). Applying it both places is the same 0.3 rad twice, which is
// how it was found — the drawn rifle sat a clean 17.19° off its own pin.
const AIM_BLADE = -0.45
const AIM_CANT = 0.3
const AIM_EASE = 0.16 // a touch slower to shoulder than the pistol raises
const AIM_SWAY = 0.008 // two hands steady it — half the pistol's wander
// Fire: 10 rounds/s, felt through VOLUME of fire.
const FIRE_RANGE = 160
const FIRE_DAMAGE = 18 // ~6 rounds on the body; at 6-tick cadence that is a ~0.6 s TTK
/**
 * The round's REACTION, not its damage (ADR 0073). `dollImpact` scales dip
 * depth by `clamp(impulse / DIP_REF_IMPULSE, 0.5, 1.4)`, and 4 sat ON that
 * floor — a 0.54 spine where the deagle reaches 0.08, so the gun fired most
 * was the one whose hits did not read. 7 gives a 0.36 spine on one round;
 * held down, the suppression stack bleeds `ACCUM_DECAY` between rounds, so
 * the THIRD lands at 0.08 — the deagle's single-hit depth — and the fourth at
 * 0.03. Still under every shipped body's `STAGGER_IMPULSE`: a bullet can
 * never shove on its own.
 */
const FIRE_IMPULSE = 7
const FIRE_COOLDOWN_TICKS = 6
const RECOIL_KICK = 0.16 // per round — small, but it COMPOUNDS:
const RECOIL_MAX = 1.1 // …a held trigger climbs toward this
const RECOIL_DECAY = 0.88 // slower recovery than the pistol — bursts, not hoses
const HIP_SPREAD = 0.028
const AIM_SPREAD = 0.004 // near-true aimed — rifle-tight, not laser (deagle keeps the 0)
const MOVE_BLOOM = 0.004
// The reload pose: the rifle comes off the across-the-body carry, squares up
// a little and rolls the magwell out to meet the support hand. Less cant than
// the pistol's — a rifle is worked with two hands and barely turns.
const RELOAD_HOLD: V3 = [0.02, 0.4, -0.34]
const RELOAD_HOLD_CROUCHED: V3 = [0.02, 0.295, -0.38] // rides the centre sink like the carry
const RELOAD_YAW = 0.34 // squared up from RIFLE_YAW's 0.75 across the body
const RELOAD_TILT = -0.22 // muzzle just below level
const RELOAD_CANT = 0.5 // magwell over toward the off hand
const FALLOFF = { falloffNear: 35, falloffFar: 120, falloffFloor: 0.65 }
/**
 * The ballistic identity, whole and exported: `fireShot` takes it (cone is
 * the tick's published spread), and a future loadout/stats UI reads THIS
 * object rather than a copy of its numbers. One definition per gun.
 */
export const FIRE: FireSpec = { range: FIRE_RANGE, damage: FIRE_DAMAGE, impulse: FIRE_IMPULSE, cone: 0, kind: 'bullet', ...FALLOFF }

// The rifle's own action namespace (per-def).
export const ACTION_FIRE = 1
export const ACTION_RELOAD = 2

// The magazine — mechanism from the kit, numbers from the gun. The deagle's
// entity has the why for the two lengths; the rifle pays more for both (a
// longer gun with a longer magazine) and more again for running dry, where
// the bolt has to be released on top of the swap.
export const MAG: MagSpec = { size: 30, ticks: 90, emptyTicks: 120, action: ACTION_RELOAD }

interface RifleState extends MagState, ShotState {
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
  /** Flashlight latch (F) — OFF at spawn, persists through stow/drop like
   *  the mag (the deagle has the full why). */
  light: boolean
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
  const blend = smoothstep(aimW)
  const aimRot = qMul(
    qMul(qMul(look, qAxisAngle([1, 0, 0], recoil * 0.35 + swayP)), qAxisAngle([0, 1, 0], swayY)),
    qAxisAngle([0, 0, 1], AIM_CANT * blend),
  )
  // The pocket, through the blade the stance turns the torso by: the chest
  // carries the seat around with it, which is exactly why the off hand can
  // reach the forend from there and could not before.
  const pocket = vAdd(
    bodyPos,
    qRotate(qMul(yawQ, qAxisAngle([0, 1, 0], AIM_BLADE * blend)), vAdd(crouched ? CHEST_CROUCHED : CHEST, AIM_POCKET)),
  )
  // Recoil rides the gun back INTO the shoulder rather than sliding the whole
  // weapon along the look — a plate in a pocket is where the kick goes.
  const aimPos = vSub(pocket, qRotate(aimRot, vAdd(AIM_BUTT, [0, 0, -recoil * 0.04])))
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
    // The rig reads a reload off THIS bit (ADR 0031's level flag), not off
    // the holder's countdown — script state never rides the wire, so before
    // this a teammate's swap left their weapon welded to the shoulder with
    // the off hand still on the magwell it was emptying.
    reloadFlag: WeaponFlags.RELOAD,
    // …and the POINT level, which is what gives hip fire a BODY. Without it the
    // rig sees an un-aimed carry and poses one: measured before this, the
    // point-shoot was a weapon at the waist under a torso doing nothing at all.
    pointFlag: WeaponFlags.POINT,
    // Which action id IS the shot (deagle precedent): the rig recoil and the
    // remote-shot scanner key on this replicated edge.
    fireAction: ACTION_FIRE,
    // How much of the shot the BODY wears: a braced long gun eats more of its own round than a hand does — and this one
    // fires every six ticks, so the envelope is always re-triggering: at a
    // pistol's amplitude the arms would sit folded at full absorb for as long as
    // the trigger is down.
    recoilAbsorb: 0.5,
    grip: [0.03, -0.05, 0.14],
    gripRot: PISTOL_GRIP_ROT,
    // The firing hand on the pistol grip; the support hand WRAPPED round the
    // magwell — all four fingers and the thumb closed on it, a different hand
    // from a pistol's cup (WieldSpec.hand, ADR 0113).
    hand: { index: 0.15, fingers: 1.3, thumb: 0.7 },
    supportHand: { index: 1.35, fingers: 1.4, thumb: 0.9 },
    // The off hand grips the MAGWELL, not the forend's nose — the modern
    // compact hold, and here it is arithmetic before it is style. From the far
    // shoulder, across the body, a nose grip sits 1.30× the arm's length away
    // and the hand simply floated 18 cm off the wood; every centimetre it
    // comes back is a centimetre of blade the stance does not have to spend
    // turning the torso away from the target to buy reach. The forend grip and
    // a 40-degree blade both measured fine and both read as the rifle being
    // HUGGED across the chest (watched, ADR 0024) — this hold and a 26-degree
    // blade land the same hand with the body still facing the fight.
    support: [0, -0.055, -0.02],
    supportRot: PISTOL_SUPPORT_ROT,
    // A long gun's ready carry IS two-handed (RIFLE_HOLD says so) — keep
    // the off hand on the forend through walk and sprint, not just at aim.
    supportRest: 1,
    // How it comes to the shoulder (WieldMount): the plate seats in the pocket,
    // the torso leads with the support side so the off arm can reach, and the
    // head comes DOWN onto the comb rather than the rifle floating up under a
    // level eye — a rifle's sight line sits ~16 cm below a standing eye, and
    // that gap closes at the neck.
    mount: {
      butt: AIM_BUTT,
      pocket: AIM_POCKET,
      blade: AIM_BLADE,
      weldPitch: 0.3,
      weldRoll: 0.07,
      // The elbows — the half of a gun hold no amount of correct contact
      // geometry will give you, because the solver picks them as a by-product
      // of its own decomposition. Swept in the studio and read off the
      // shoulder: the firing elbow's arc runs from 0.12 OUT at −0.6 to 0.18
      // INBOARD and rising at +0.9, and −0.5 is where it hangs out and down
      // (0.10 out, 0.20 below) and reads as a shooter rather than a chicken
      // wing. The support elbow tucks forward and under as the swivel goes
      // positive; +0.3 puts it 5 cm lower and 8 cm further forward than the
      // solver's own guess.
      //
      // Both numbers were re-swept when `swivel` became a REAL pole (it used
      // to rotate about bone-space Y, which is only near the limb axis for an
      // arm that hangs). The sign of the useful direction flipped, which is
      // exactly the sort of thing a value tuned against a broken mechanism
      // does when the mechanism is fixed.
      leadSwivel: -0.5,
      supportSwivel: 0.3,
    },
    // FIRST PERSON (WieldViewmodel): camera space, +x right, +y up, −z forward.
    // The mount seats this weapon's plate in the shoulder pocket, which from
    // inside the head is the stock AT the eye — measured 0.038 m against a
    // 0.05 m near plane, the rifle spanning nearly five half-widths of screen.
    // Correct third-person geometry, and unusable from here.
    //
    // Carried low and right, brought up and inboard to aim, and above all
    // pushed FORWARD: a 0.42 m stock behind the grip is what puts the plate on
    // the near plane, so the whole weapon has to sit far enough out that its
    // own back end clears the lens.
    viewmodel: {
      pos: [0.26, -0.33, -0.8],
      aimPos: [0.16, -0.24, -0.72],
    },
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
    ...shotState(),
    mag: MAG.size,
    magSize: MAG.size, // static, but the HUD contract reads it generically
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

    // F: the flashlight latch → the gun's own animFlags (deagle precedent),
    // with the RELOAD level beside it for remote derive paths (ADR 0031).
    if (w.light) st.light = !st.light
    ctx.setAnim(0, weaponFlags(st.light, st, st.hipW > 0.5))

    // R: reload EARLY — the kit owns the rule, the gun owns what counts as busy.
    askReload(ctx, st, MAG, w.reload === true, st.drawTicks > 0)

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

    // Spread the NEXT shot would wear: aimed near-true, hip loose, movement
    // blooms, and the CLIMB — sustained fire wears the recoil as extra cone.
    // Republished every tick (deagle precedent) so the crosshair blooms with
    // the real deterministic cone and visibly settles as the recoil decays.
    // One function for the tick's readout and the shot itself, because the
    // fire edge samples it AFTER its own kick lands. No rng drawn here.
    const hs = Math.sqrt(w.vel[0] * w.vel[0] + w.vel[1] * w.vel[1] + w.vel[2] * w.vel[2])
    const bloom = hs > 0.5 ? hs * MOVE_BLOOM : 0
    const aimed = st.aimW > 0.5
    const spreadAt = (recoil: number): number =>
      (aimed ? AIM_SPREAD : HIP_SPREAD) + bloom * (aimed ? 0.35 : 1) + recoil * 0.012
    st.spread = spreadAt(st.recoil)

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
    tickReload(ctx, st, MAG)
    // FULL-AUTO: no edge detect — a held trigger fires on every cooldown beat.
    if (w.use && st.fireCooldown === 0 && st.reload === 0) {
      if (st.mag === 0) {
        // A dry trigger is still a player asking to reload (deagle's why).
        startReload(ctx, st, MAG)
      } else {
        st.fireCooldown = FIRE_COOLDOWN_TICKS
        st.recoil = Math.min(st.recoil + RECOIL_KICK, RECOIL_MAX)
        st.mag--
        // Never exactly 0, so full-auto always draws rng (rifle-owned feel;
        // the deagle owns the true-zero aimed promise). Sampled after the
        // kick above, so this round wears its own recoil.
        const cone = spreadAt(st.recoil)
        const muzzle = vAdd(pos, qRotate(rot, MUZZLE))
        const res = fireShot(ctx, w, muzzle, { ...FIRE, cone })
        recordShot(st, ctx.tick, res)
        ctx.triggerAnim(ACTION_FIRE)
        if (st.mag === 0) startReload(ctx, st, MAG, true)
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
    // hipW 0: a holder-only flourish, like recoil and the draw. The reload
    // rides the gun's replicated RELOAD flag (ADR 0031 — the deagle's
    // entity has the full story).
    return pinPose(
      w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, 0, 0, ctx.tick,
      remoteReloadWeight(ctx.state, w.itemFlags),
    )
  },
})
