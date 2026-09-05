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

// --- Behavior tuning (the deagle's own — not generic wield data). The aim
// pivots about a point and extends along the look; the rig's hands chase the
// streamed body, so the draw and aim animate themselves on every replica.
//
// That pivot used to be the firing ARM SOCKET (x 0.21), which is right for the
// one-handed reach it was written for and wrong the moment the off hand joins:
// it puts the gun out at the right shoulder, so the support arm has to cross
// 33 cm of chest to get there. Measured at the shipped numbers — firing arm at
// 0.73 of its length and folded, support arm at 0.99 and LOCKED STRAIGHT, and
// a head pointing 17.6° away from its own gun. Two arms doing visibly
// different jobs is the read that says nobody chose this.
//
// So the pivot moved to the STERNUM and the gun came back and up: both arms
// now work at 0.78/0.86 with a bend in each, and the barrel sits 1.6 cm under
// the shooting eye instead of 14 cm below and 10 cm outboard of it. This is
// the isoceles a two-handed pistol actually wants, which is also why the mount
// below squares the torso — the +0.3 rad blade every weapon gets by default
// leads with the FIRING shoulder, and that is the thing that was stretching
// the support arm in the first place.
const MUZZLE: V3 = [0, 0.052, -0.185] // shot rays/flash start here (also the spec)
const AIM_ROOT: V3 = [-0.005, 0.555, -0.05] // yaw frame, from body center — sternum, not shoulder
// Crouched the torso FOLDS, which carries both shoulders forward — so the
// gun has to go forward with them or the arms fold up to meet it (measured
// 0.53 of the firing arm's length at the standing offset, against a 0.55 floor).
const AIM_ROOT_CROUCHED: V3 = [-0.005, 0.52, -0.13] // from the body center — which itself sinks ~0.28m crouched (crouch collider), so this sits ~0.28m ABOVE the old fixed-center value
// Out to 0.56 rather than 0.53: the bank's aim clips hold the pistol at arm's
// length — the firing elbow at 24°, against the 87° ours folded to — and a
// two-handed pistol is EXTENDED, not tucked. Short of a lock: the hold test's
// 0.95 ceiling on the reach is the floor of what still bends.
const AIM_EXTEND: V3 = [0, 0.1, -0.56]
/**
 * …and how much of that height a STEEP look gives back.
 *
 * The extension rides the look frame, so the gun pitches 1:1 with the aim while
 * the HEAD only pitches 0.45 of it (`aimPitchOverlay`) plus the cheek's own
 * nudge. At a level aim the two agree; at 40° down the gun has gone half a
 * radian further than the eye that is supposed to be behind it, and the eye
 * ends up 10.3 cm off the barrel line against 7.0 standing.
 *
 * So the gun is lifted, in its own look frame, by the sine of the aim pitch —
 * which comes free off the look quaternion (`qRotate(look, FWD)[1]`) and needs
 * no trig, which sim code may not have anyway (D1).
 *
 * UNSIGNED, which is the part that had to be measured rather than reasoned.
 * The obvious form is signed — lift looking down, drop looking up — and it made
 * the up case worse, 10.7 cm off the barrel to 13.3. Steep in EITHER direction
 * wants the gun higher in its own look frame, because the arm pivots at a
 * shoulder well below the eye and the geometry is not symmetric about level.
 * Measured at ±0.5–0.7 rad, `|sin|` lands both inside 7.1.
 */
const AIM_PITCH_LIFT = 0.075
const FWD: V3 = [0, 0, -1] // look frame, from the root — eye height, and inside both arms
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
/**
 * The reload pose, in the yaw frame: the gun comes IN toward the centreline and
 * UP to where hands work, and rolls the magazine well over toward the support
 * hand. It rides OUTSIDE the hip↔aim blend (see `pinPose`), so it reads the same
 * whether you were carrying low or shouldered when you asked.
 *
 * ── WHY IT NO LONGER GOES TO THE HIP ──────────────────────────────────────
 *
 * It used to sit at y 0.10 — thigh height — which is where a gun goes when you
 * are putting it AWAY, not when you are working on it. Measured off
 * `VRM|PistolReload` (the clip the pawn's off hand now plays,
 * `content/pawn/gun-clips.view.ts`): across the whole swap the weapon hand
 * never drops. It holds 0.32–0.38 of an arm's length ABOVE the chest — shoulder
 * height — and comes in and across instead, ending 0.25 of an arm left of the
 * chest centreline with the elbow folded to 0.80 of its reach.
 *
 * Taken literally that would put the gun at eye height and a quarter-metre past
 * the midline, which is a two-handed isoceles bringing the weapon to a hand
 * that is already up; ours sends the hand DOWN to a belt and back. So this is
 * the clip's direction at a measured fraction of its distance: centreline, low
 * chest, forearm's length out — a workspace both hands can meet in.
 */
const RELOAD_ANCHOR: V3 = [0.02, 0.42, -0.4]
const RELOAD_ANCHOR_CROUCHED: V3 = [0.02, 0.315, -0.44] // rides the centre sink, like the carry
const RELOAD_TILT = -0.35 // muzzle down, but less than the carry's — it is being worked on
const RELOAD_CANT = 0.75 // roll about the barrel: the magwell turns out to meet the off hand
// Damage falloff: full to 25 m, sliding to 60% at 90 m.
const FALLOFF = { falloffNear: 25, falloffFar: 90, falloffFloor: 0.6 }
/**
 * The ballistic identity, whole and exported: `fireShot` takes it (cone is
 * the tick's published spread), and a future loadout/stats UI reads THIS
 * object rather than a copy of its numbers. One definition per gun.
 */
export const FIRE: FireSpec = { range: FIRE_RANGE, damage: FIRE_DAMAGE, impulse: FIRE_IMPULSE, cone: 0, kind: 'bullet', ...FALLOFF }
// The deagle's own action namespace (per-def, like anim flags): FIRE is the
// one-shot the shot rides to remote replicas — flash/tracer derive from it.
// Exported for the sibling view (the bang plays on the same edge).
export const ACTION_FIRE = 1
/** Reload started — the view plays the mag-click pair on this edge. */
export const ACTION_RELOAD = 2

/**
 * The magazine: a heavy pistol, seven rounds, and the two reload lengths that
 * are most of what makes the button worth having. Topping up is a magazine
 * swap; running dry is a magazine swap plus racking the slide, because the
 * last round took the action back with it.
 *
 * That difference is the whole decision the button buys: reload in the gap you
 * chose and pay 1.1 s, or fight the magazine down to nothing and pay 1.5 — the
 * same trade every shooter is built on, and it does not exist at all while the
 * only way to reload is to run out. The mechanism is the kit's; these four
 * numbers are the gun's. (Declared after ACTION_RELOAD because it holds it.)
 */
export const MAG: MagSpec = { size: 7, ticks: 66, emptyTicks: 90, action: ACTION_RELOAD }

interface DeagleState extends MagState, ShotState {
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
  /** Flashlight latch (F). A physical switch on the gun: OFF at spawn, and
   *  it persists through stow/drop like the mag — a tossed lit gun keeps
   *  lighting the alley it lands in. */
  light: boolean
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
  const shoulder = vAdd(bodyPos, qRotate(yawQ, crouched ? AIM_ROOT_CROUCHED : AIM_ROOT))
  // The head under-pitches the look; the gun does not. Lift it back toward the
  // eye by the pitch's own sine — see AIM_PITCH_LIFT.
  const lift = Math.abs(qRotate(look, FWD)[1]) * AIM_PITCH_LIFT
  const aimPos = vAdd(shoulder, qRotate(aimRot, vAdd(AIM_EXTEND, [0, lift, recoil * 0.12])))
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
    // The rig reads a reload off THIS bit (ADR 0031's level flag), not off
    // the holder's countdown — script state never rides the wire, so before
    // this a teammate's swap left their weapon welded to the shoulder with
    // the off hand still on the magwell it was emptying.
    reloadFlag: WeaponFlags.RELOAD,
    // …and the POINT level, which is what gives hip fire a BODY. Without it the
    // rig sees an un-aimed carry and poses one: measured before this, the
    // point-shoot was a weapon at the waist under a torso doing nothing at all.
    pointFlag: WeaponFlags.POINT,
    // …and which action id IS the shot (same shape as reloadFlag): the rig's
    // recoil and the remote-shot scanner key on this replicated edge, so a
    // teammate's gun kicks — and their reload stops drawing a tracer.
    fireAction: ACTION_FIRE,
    // How much of the shot the BODY wears: a heavy .50AE — the reference the rig's recoil tables were measured off.
    recoilAbsorb: 1,
    // Primary hand: seated a touch lower + further to the RIGHT on the grip so
    // the palm sits on the handle instead of clipping through the gun.
    grip: [0.055, -0.07, 0.108],
    gripRot: PISTOL_GRIP_ROT,
    // A pistol grip: fingers wrapped hard, the thumb high along the frame
    // (WieldSpec.hand, ADR 0113); the support hand cups the firing hand — a
    // shallower wrap with the thumb laid forward.
    hand: { index: 0.12, fingers: 1.32, thumb: 0.65 },
    supportHand: { index: 1.05, fingers: 1.1, thumb: 0.35 },
    // Support hand: the off hand wraps UNDER the primary on the grip, cupping
    // it from the mirror orientation — the rig brings the free arm here as the
    // aim raises, so the pistol reads two-handed. Pulled IN close to the grip.
    // The support hand cups the firing hand from below and BEHIND it (ADR
    // 0113): measured off the bank's `pistolAimNeutral`, the authored isoceles
    // has the firing arm near straight (a 24° elbow) and the support arm bent
    // (54°) — the hands sit nearer the support shoulder. Moving the gun itself
    // left buys that and costs the sight line (the eye's budget over the
    // barrel is spent looking up); moving the OFF hand back along the grip
    // buys the same asymmetry for free.
    support: [-0.035, -0.12, 0.125],
    supportRot: PISTOL_SUPPORT_ROT,
    // How a PISTOL is held — a stance and no seat (WieldMount): it is pushed
    // out into empty air and touches nothing, so there is no `butt`/`pocket`
    // here and the sim's extended-arm pin stays the place it goes.
    //
    // What it does declare is the stance, and the blade is the load-bearing
    // one again: the framework default opens the FIRING shoulder toward the
    // target, which for a two-handed pistol is the wrong shoulder to lead with
    // — it drives the support arm straight. Nearly square is the isoceles, and
    // the small residual keeps the torso from reading like a turret.
    mount: {
      // No seat — nothing on this weapon touches the body — but it still has to
      // ride the drawn one, or the sight line walks away from it (see
      // WieldMount.follow). Short of 1: a pistol held out in front of a bobbing
      // body is what stabilising looks like, and taking all of the bob would
      // weld it to the chest like a rifle.
      follow: 0.9,
      blade: 0.1,
      weldPitch: 0.06, // the head addresses the gun; a pistol has no comb to weld to
      // The elbows, swept in the studio: the arc runs from 0.04 OUT at −1.2 to
      // 0.22 INBOARD at +0.6, and the pistol wants the out end — an isoceles
      // puts both elbows under their own shoulders and slightly down, which is
      // what −0.7/+0.5 measures ([−0.01, −0.09] and [0.02, −0.10]). Left to
      // the solver they both tucked 13–15 cm inboard against the ribs, which
      // is a Weaver the rest of the pose was not built for.
      //
      // Symmetry here is the stance rather than twinning — an isoceles IS
      // mirrored, and what breaks it is the hands: one on the grip, one
      // wrapping it.
      leadSwivel: -0.7,
      supportSwivel: 0.5,
    },
    // FIRST PERSON (WieldViewmodel): camera space, +x right, +y up, −z forward.
    // The third-person isoceles puts this pistol under the shooting eye, which
    // in third person is right and from inside the head is directly ON the
    // crosshair — the slide covering the thing you are aiming at. It has no
    // sights to look through, so centring it hides the target rather than
    // framing it.
    //
    // So first person carries it low and right, and brings it UP and inboard to
    // aim without ever crossing the middle: the gun rises into frame, which is
    // most of what aiming looks like from in here, and the centre stays clear.
    viewmodel: {
      pos: [0.23, -0.27, -0.56],
      aimPos: [0.14, -0.19, -0.52],
      // One hand in here. The support socket sits 4.5 cm from the grip — close
      // enough that the two box hands can only intersect, and at viewmodel
      // range that is a knot of overlapping wedges with the grip lost inside
      // it rather than two hands on a pistol. The rifle keeps both: its
      // sockets are 16 cm apart and read as what they are.
      hideSupport: true,
    },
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
    ...shotState(),
    mag: MAG.size,
    magSize: MAG.size, // static, but the HUD contract reads it generically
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
    // flip). Published on the gun's OWN animFlags below — with the RELOAD
    // level beside it — so every replica's LampSync throws the beam and
    // every remote derive path can pose the reload, nothing new on the wire.
    if (w.light) st.light = !st.light
    ctx.setAnim(0, weaponFlags(st.light, st, st.hipW > 0.5))

    // R: reload EARLY — the kit owns the rule (three silent refusals, and no
    // queueing), the gun owns what counts as busy.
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
    // Point-shoot raise: trigger held or a recent shot, and NOT aiming (the
    // aim pose owns the raised gun; gating here also keeps the aimed-fire
    // goldens byte-identical). st.shotTick > 0 skips the fresh-spawn window.
    const pointing = !w.aim && (w.use || (st.shotTick > 0 && ctx.tick - st.shotTick < HIPFIRE_HOLD_TICKS))
    st.hipW += ((pointing ? 1 : 0) - st.hipW) * HIP_EASE
    if (st.hipW < 1e-4) st.hipW = 0
    else if (st.hipW > 1 - 1e-4) st.hipW = 1

    // Spread the NEXT shot would wear: aimed = TRUE (cone 0, no rng — the
    // golden's promise), hip = the cone, real movement blooms both. Computed
    // every tick rather than on the fire edge because it is also the
    // crosshair — the HUD blooms with the real deterministic cone instead of
    // a decorative constant. No draw happens here; rng stays inside fireShot.
    const hs = Math.sqrt(w.vel[0] * w.vel[0] + w.vel[2] * w.vel[2])
    const bloom = hs > 0.5 ? hs * MOVE_BLOOM : 0
    st.spread = (st.aimW > 0.5 ? 0 : HIP_SPREAD) + bloom * (st.aimW > 0.5 ? 0.3 : 1)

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
    tickReload(ctx, st, MAG)
    const fire = w.use && !st.prevUse // semi-auto: one shot per press
    st.prevUse = w.use
    if (fire && st.fireCooldown === 0 && st.reload === 0) {
      if (st.mag === 0) {
        // Dry press: reload anyway. R exists now, but pulling the trigger on
        // an empty gun IS a player asking to reload, and making them ask
        // twice would be a worse game for the sake of a purer rule.
        startReload(ctx, st, MAG)
      } else {
        st.fireCooldown = FIRE_COOLDOWN_TICKS
        st.recoil = Math.min(st.recoil + RECOIL_KICK, 1)
        st.mag--
        const muzzle = vAdd(gunPos, qRotate(gunRot, MUZZLE))
        // The shot itself (kit.fireShot): aim-true convergence, falloff,
        // and the routing split — sequenced hit op for onHit targets (their
        // authority reacts, schizo ADR 0014), direct impulse for plain dynamics.
        // The cone is the one published above — the shot and the crosshair
        // cannot disagree.
        const res = fireShot(ctx, w, muzzle, { ...FIRE, cone: st.spread })
        recordShot(st, ctx.tick, res)
        // The shot rides the anim-intent ONE-SHOT lane (never a new stream):
        // remote replicas see the seq edge and derive flash/tracer from the
        // gun pose they already have. A flags bit was rejected — a 1-tick bit
        // can fall between 20 Hz state sends; the action seq lane is built for
        // exactly this fire-and-forget shape.
        ctx.triggerAnim(ACTION_FIRE)
        // Last round spent: the reload starts (and announces) next tick.
        if (st.mag === 0) startReload(ctx, st, MAG, true)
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
    // hipW 0: a holder-only flourish, like recoil and the draw. The RELOAD
    // pose is NOT (ADR 0031): the holder streams a RELOAD level on the gun's
    // own animFlags, `w.itemFlags` hands it to this derive path, and the
    // eased weight swings the remote gun to the magwell exactly as the
    // holder's countdown does — a teammate's reload used to be audible (the
    // action lane) and invisible (`st.reload` here is a stale local copy;
    // script state never rides the wire).
    return pinPose(
      w.bodyPos, w.yaw, w.look, w.crouched, st.aimW, 0, 0, ctx.tick,
      remoteReloadWeight(ctx.state, w.itemFlags),
    )
  },
})
