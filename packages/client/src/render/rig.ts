import * as THREE from 'three'
import {
  AnimFlags,
  AnimState,
  DT,
  carryAnchorFor,
  decodeFlinch,
  ease,
  geomBoundRadius,
  smoothstep,
  UNIT_LANES,
  unitLane,
  deriveBodyDims,
  type BodyRec,
  type EntityInst,
  type Q4,
  type RaycastHit,
  type SimWorld,
  type V3,
  type WieldMount,
  type WieldViewmodel,
  geomHalfExtents,
} from '@schizo/engine'
import type { BoneDef, CustomRigCtx, PartMotionCtx, RigDef, Views, PoseClipCtx } from '../def'
import { weaponStateOf } from '../pawn-state'
import { sampleBodyPose, type CustomPoolMaterial, type PrimPools } from './pools'
import {
  ACCEL_EASE, BANK, BANK_LEAD, BOB, PATH_MIN_SPEED, PATH_REVERSE_COS, PATH_REVERSE_SPEED, PATH_SMOOTH,
  BRACE_VEHICLE_MASS, BRACE_CROUCH_DROP, BRACE_EASE, BRACE_ENGAGE, BRACE_FOLLOW, BRACE_HAND_SPREAD, BRACE_HIT_DECAY,
  BRACE_HIT_DROP, BRACE_HIT_SPEED, BRACE_NEAR,
  BRACE_PROBE_H, BRACE_RAY, BRACE_RELEASE,
  CROUCH_DROP,
  DEFAULT_BONE_COLOR, EASE_AIR_SCALE, EASE_OMEGA, EASE_ZETA_CORE, EASE_ZETA_LIMB,
  DOLL_ARM_BONES, FP_ARM_BONES, FP_SUPPORT_BONES, GAIT_CROUCH, GAIT_RUN, GAIT_WALK, GROUNDED_DIST, GROUND_RAY,
  HAND_OPEN, HAND_PISTOL, HAND_POINT, HAND_RELAX,
  HOVER_AFTER, HOVER_POSE, HOVER_VY, IDLE_BREAK_DUR, IDLE_BREAK_MAX,
  FALL_RAY, IDLE_BREAK_MIN, LAND_DIP, LAND_DIP_HARD,
  LAUNCH_DUR,
  LAND_COMPRESS, LAND_RECOVER, LAND_HAND_SEV, LAND_HAND_FWD, LAND_HAND_SIDE, SOFT_VY, HARD_VY, landAbsorb,
  ARM_MIN_D, MIDLINE_HAND, MIDLINE_HAND_MOUNTED,
  MOUNT_LAG_EASE, MOUNT_LAG_GAIN, MOUNT_LAG_MAX, MOUNT_MIN_W, MOUNT_SPRING, MOUNT_DAMP,
  VM_LAG_EASE, VM_LAG_YAW, VM_LAG_PITCH, VM_LAG_MAX, VM_ROT_LAG, VM_ROT_MAX,
  VM_PITCH_RATE_MAX, VM_BOB_WALK, VM_BOB_IDLE, VM_BOB_RATE, VM_BOB_RATE_SPEED, VM_AIM_CALM,
  MOUNT_OVERSHOOT_MAX, MOUNT_FOLLOW_MAX, RELOAD_BLEND_EASE, RELOAD_RETURN_EASE, SWING_BLEND_EASE, PALM_PIVOT_OFFSET,
  FLINCH_DOLL_SNAP,
  FLINCH_TIME, GLANCE_TIME, STAGGER_POSE_IN, STAGGER_POSE_OUT, TONE_EASE, TONE_EPS,
  GRIP_ROLL_MIN_MOUNTED, GRIP_WRIST_MAX, RECOIL_TIME,
  RECOIL_ENV, RECOIL_HEAD_ENV, recoilEnv,
  RECOIL_LEAD_ARM, RECOIL_LEAD_ELBOW, RECOIL_SUPPORT_ARM, RECOIL_SUPPORT_ELBOW,
  POSTURE_POSES, RUN_REF, SEATED_POSE, SETTLE_DECEL, SETTLE_DIP, SETTLE_IN, SETTLE_TIME, STANCE_IN_EASE,
  SPRINT_REF, SPRINT_STRIDE,
  SKID_DECEL, SKID_FULL_SPEED, SKID_MIN_SPEED, SKID_PEAK_DECAY, SKID_REFRACTORY, SKID_STOP_FRAC,
  PIVOT_ANGLE, PIVOT_FULL_ANGLE, PIVOT_MIN_SPEED, PIVOT_REFRACTORY,
  STRIDE_RUN,
  STRIDE_WALK, SWING_MAX, TOUCH_AVOID_EASE, TOUCH_EASE, TOUCH_ENGAGE, TOUCH_FOLLOW, TOUCH_LEAD, TOUCH_MAX_SPEED,
  TOUCH_RAY, TOUCH_RELEASE, TOUCH_WALL_NY, VEL_ACCEL_CLAMP, VEL_SMOOTH, WALK_REF,
  applyPose, buildRagdollLimp, mixTuning,
  type Euler3, type GaitTuning, type HandPose, type PostureName,
} from './rig/tuning'
import { blendAngle, solveTwoBone } from './rig/ik'
import { PoseCtx } from './rig/ctx'
import { NO_MOVES, moveFrame } from './rig/moves'
import { decayReach, reachOverlay } from './rig/states/air'
import {
  aimPitchOverlay, aimStanceOverlay, crouchOverlay, flinchOverlay, hardLandOverlay,
  pointStanceOverlay,
  momentumOverlay, recoilOverlay, threatGlanceOverlay, wallAvoidOverlay, wallBraceOverlay,
} from './rig/overlays'

/**
 * The camera, when it is inside a character's head. Handed to `frame()` by
 * whoever owns the camera (the app, or the studio's first-person mode) — the
 * rig cannot ask, and only one entity per client is ever in here.
 */
export interface FirstPersonView {
  /** Whose head. */
  entity: number
  pos: V3
  quat: Q4
}

/** Shared zero vector for optional-offset fallbacks (hot path: no allocs). */
const ZERO3: V3 = [0, 0, 0]
/** mixTuning scratch for the walk→run→crouch chain (hot path: no allocs).
 *  A feeds the inner mix, B the outer — never aliased. */
const GAIT_MIX_A: GaitTuning = { swingScale: 0, strideScale: 0, kneeBase: 0, leanBase: 0, leanRun: 0 }
const GAIT_MIX_B: GaitTuning = { swingScale: 0, strideScale: 0, kneeBase: 0, leanBase: 0, leanRun: 0 }
import { ACTIONS } from './rig/actions'
import { airTargets, gaitTargets, idleTargets } from './rig/poses'
import { gaitSigOf, mkRigInst, type BodyScale, type BraceState, type RigInst } from './rig/types'
import { morphRig } from './rig/morph'
import { footPlant, type CapsuleDims } from './rig/foot-ik'

/**
 * The rigid move from where a PRIM bone is to where the AVATAR draws the same
 * bone: `p ↦ pos + rot·(p − primPos)`. Filled by `AvatarSync`, read by the rig.
 *
 * All three fields are published together from ONE retarget, which is the
 * point of shipping a transform rather than two positions to subtract. The rig
 * writes the drawn weapon out during `rig.frame` and the retarget runs after
 * it, so the delta the rig reads is always one frame old; if it instead paired
 * a fresh prim bone with a stale avatar bone, the result would be a WRONG
 * delta rather than a late one, and it would depend on entity iteration order.
 *
 * One frame late is cheap here because what actually gets applied is a DELTA,
 * not a position — `pos + (af.pos − af.primPos)` once the algebra settles — and
 * a delta is very nearly fixed in the bone's own frame, so it changes only as
 * fast as that bone ROTATES. At 0.136 m and a brisk 5 rad/s flick that is ~1 cm
 * for one frame at 60 Hz, against the 13.6 cm it exists to remove, and exactly
 * zero whenever the bone is steady.
 *
 * That argument holds ONLY while the frame is internally consistent — `pos`
 * and `primPos` sampled from the same instant, so translation cancels in the
 * delta. It silently wasn't for hand frames (the pose loop's maintained-
 * matrix walk skipped unmapped intermediates — `AvatarTarget.gap` is the fix
 * and has the measured ±6 cm oscillation), and the residual one-frame
 * rotation phase is now gone too for the paths that matter: the rig re-glues
 * wielded weapons the moment fresh frames publish (`reglueWielded`), and GLB
 * skins place after `avatars.frame` (createApp order). `wield-glue.test.ts`
 * pins all of it at interleaved render alphas.
 *
 * Zero-initialised is deliberately a NO-OP (`p − 0`, rotated by identity,
 * `+ 0`), which is what makes the one frame between an avatar binding and its
 * first retarget harmless rather than a pop through the origin.
 */
export interface AttachFrame {
  /** Where the prim bone was when this delta was published. */
  primPos: THREE.Vector3
  /** …and where the avatar drew the same bone. */
  pos: THREE.Vector3
  /** Prim basis → avatar basis. `faceFix` in practice: the retarget already
   *  makes the drawn limb point where the prim's does, so all that is left is
   *  the optional whole-body yaw. Computed rather than assumed. */
  rot: THREE.Quaternion
  /**
   * Per-axis factor for a WORN item's `SlotDef.boneOffset`, in the prim bone's
   * axes. Moving the socket onto the avatar's bone is only half the job: those
   * offsets are authored as *body surface + item clearance* — the holster's
   * `x: 0.21` is spelled out in its own comment as "pelvis half-width 0.17 +
   * the gun's thin half ~0.03" — so an avatar built to different proportions
   * needs the body half of that number rebuilt, or the pack floats off a
   * narrower back and the holster hangs beside a narrower hip.
   *
   * Measured from the two skeletons, never guessed, and exactly `1,1,1` when
   * the avatar's proportions match the prim's — so an avatar built to this
   * body's measurements gets the authored numbers untouched.
   */
  scale: THREE.Vector3
}

/**
 * Apply an `AttachFrame` in place: `p ↦ pos + rot·(p − primPos)`, and rotate
 * the frame with it. Shared by the wielded-weapon root, the muzzle point and
 * the worn-item socket so the three cannot drift apart — they are the same
 * rigid move, and the only reason there are three call sites is that they
 * arrive carrying different things.
 */
/** The bone a wielded weapon rides. `wieldArm` solves the RIGHT arm to the
 *  grip, so this is not a choice so much as the other half of that one.
 *  Exported for `avatar.ts`, which publishes this bone's drawn frame — one
 *  definition, or the two halves of the decision could drift. */
export const WIELD_BONE = 'handR'

function applyAttach(af: AttachFrame, pos: THREE.Vector3, rot: THREE.Quaternion | null): void {
  pos.sub(af.primPos).applyQuaternion(af.rot).add(af.pos)
  rot?.premultiply(af.rot)
}

/**
 * Rebuild a worn slot's `boneOffset` for the body actually being drawn — the
 * wearer's morphed SIZE (`authored` vs `drawn` bone geometry) composed with the
 * avatar's proportions (`avatarRatio`), through one law, because a giant
 * wearing a VRM needs both and neither is a special case of the other.
 *
 * These offsets are two things added together, and `PLAYER_SLOTS` says so in
 * its own comments: **where this body's surface is**, plus **how far the item
 * stands off it**. The holster's `x: 0.21` is "pelvis half-width 0.17 + the
 * gun's thin half ~0.03"; the pack's `z: 0.2` is "chest half-depth 0.12 + the
 * straps reaching ~0.085"; the hat's `y: 0.28` is the head box's crown at
 * 0.2375 plus 0.0425 of hat.
 *
 * Only the first half belongs to the body. Scaling the whole number by the
 * avatar's proportion would shrink the item's clearance too — on the stock VRM
 * (crown ratio 1.95) that puts the hat 4 cm above the head it should be
 * sitting on. So the surface MOVES and the clearance is carried across
 * unchanged:
 *
 *     offset' = offset + sign(offset) · primSurface · (ratio − 1)
 *
 * …but only on axes where the offset actually clears the surface. A component
 * smaller than the bone's own half-extent is not a clearance at all — it is a
 * nudge inside the silhouette, like the hat's `z: −0.03` tucking back into a
 * head 0.13 deep — and those take the plain proportion instead. Shifting them
 * by a surface they never touched would fling the hat off the back of the head.
 *
 * `ratio = 1` (an avatar proportioned like the prim, or an unmeasurable one)
 * leaves every component exactly as authored, on both branches.
 *
 * Exported because it is a FIT LAW, not plumbing — the same reason
 * `avatarFitScale` is. It is worth pinning on its own, without a world.
 */
export function fitGearOffset(
  off: V3,
  authored: BoneDef | undefined,
  drawn: BoneDef | undefined,
  avatarRatio: THREE.Vector3 | null,
  out: THREE.Vector3,
): void {
  const a = authored && authored.geom ? geomHalfExtents(authored.geom) : null
  const d = drawn && drawn.geom ? geomHalfExtents(drawn.geom) : null
  for (let i = 0; i < 3; i++) {
    const o = off[i]
    const av = avatarRatio ? avatarRatio.getComponent(i) : 1
    if (o === 0 || !a || !authored) {
      out.setComponent(i, o * av)
      continue
    }
    const sgn = o < 0 ? -1 : 1
    // The bone's own skin along this axis, measured from its pivot.
    const surface = Math.abs(authored.offset[i] + sgn * a[i])
    // Two scalings compose into one ratio: the MORPH (this body's size against
    // the authored one) and then the AVATAR (the drawn skin's proportions
    // against this body's). A giant in a VRM needs both, and neither is a
    // special case of the other.
    const morphed = d && drawn ? Math.abs(drawn.offset[i] + sgn * d[i]) : surface
    const k = (surface > 1e-6 ? morphed / surface : 1) * av
    out.setComponent(i, Math.abs(o) > surface ? o + sgn * surface * (k - 1) : o * k)
  }
}

/**
 * Render-side procedural rigs: prim bones posed every frame from state every
 * replica already has (interpolated body transform, per-tick velocity, seat
 * occupancy). No sim, no netcode, no determinism concerns — animation is
 * derived state. Bones draw through the same instanced pools as bodies.
 *
 * This file is the DRIVER: instance lifecycle, per-frame setup and state
 * classification, the blend lifecycle, the FK dispatch, the ordered arm-pass
 * chain, foot-plant IK, and the write-out. The pieces it composes live in
 * `rig/` — tuning constants + pose tables (`tuning.ts`), per-instance state
 * (`types.ts`), the shared scratch + pose toolkit (`ctx.ts`), two-bone IK
 * (`ik.ts`), the FK locomotion generators (`poses.ts`), the movement-state
 * modules (`states/hang|vault|wallrun|air.ts` — schizo ADR 0009: one module per
 * whole-body AnimState; a new state is a new module + a few deliberate
 * insertions here, never another inline block), the always-on body-language
 * overlays (`overlays.ts`), and the triggered-action registry (`actions.ts`).
 */
// --- Distance LOD (the horde work, ADR 0009's render half; ADR 0010 for why
// detail is banded by DISTANCE rather than declared per creature). Past the gate a
// biped's full procedural pose runs on a stride instead of every frame, and
// the stride RAMPS with distance rather than stepping straight to its
// coarsest: measured at 200 zombies, flat-4 saved 5.5 ms/frame but a body
// just past the gate is still big enough on screen to read its 4-frame
// position quantization as a micro-stutter. A body only re-poses when the
// pose is written, so the stride is also the position update rate.
const RIG_LOD_NEAR = 25 // m — inside this, every frame (the whole fight is here)
const RIG_LOD_FAR = 50 // m — the band boundary
const RIG_LOD_STRIDE_MID = 2 // 25–50 m: every other frame (~2.5 cm of travel)
const RIG_LOD_STRIDE_FAR = 4 // beyond 50 m: every 4th (a few pixels tall)
/** Poses a FAR body may reuse its last ground answer for before probing
 *  again. Raycasts dominate the render frame at horde scale; "is there floor
 *  under me" is stable over a handful of frames for a body that far away, and
 *  a wrong answer costs at most a few frames of the wrong locomotion branch
 *  on a body a few pixels tall. Near bodies never reuse. */
const GROUND_RECHECK = 8

/** Bones a FAR body (band 2, past `RIG_LOD_FAR` and well into the fog) does
 *  not write: at 50 m a 4.5 cm eye or a 6 cm finger is under a pixel, and the
 *  shoulder caps sit inside the chest∘arm overlap. They are still COMPOSED —
 *  the crowd tier reads `boneWorld` for a body that can be far and skinned at
 *  once — but their instance write is a latched zero, so the far field pays
 *  17 prim writes per posed body instead of 27. UNWATCHED on hardware as of
 *  2026-09-01: the arms end at the wrist out there, and whether that reads
 *  through the fog is a look, not a test. The neck is deliberately kept — a
 *  gap between head and chest reads as a floating head at any distance. */
const FAR_DROP_BONES: ReadonlySet<string> = new Set([
  'eyeL', 'eyeR', 'indexL', 'indexR', 'fingersL', 'fingersR', 'thumbL', 'thumbR', 'shoulderL', 'shoulderR',
])

/** Arms and legs take the limb damping; everything else is trunk. */
const LIMB_BONE = /^(arm|foreArm|hand|thigh|shin|foot)/

/**
 * One axis of a damped spring, stepped EXACTLY over `dt` (ADR 0110): the
 * closed-form solution of the second-order system, so it is stable at any
 * frame time and lands on the same answer at 30 fps and 240. Critically
 * damped at ζ = 1 (no overshoot), under-damped below it (a little).
 */
function springTo(cur: Euler3, vel: Euler3, axis: 'x' | 'y' | 'z', target: number, dt: number, omega: number, zeta: number): void {
  const j0 = cur[axis] - target
  const v0 = vel[axis]
  if (zeta >= 1) {
    const e = Math.exp(-omega * dt)
    const j1 = v0 + omega * j0
    cur[axis] = e * (j0 + j1 * dt) + target
    vel[axis] = e * (v0 - j1 * omega * dt)
    return
  }
  const wd = omega * Math.sqrt(1 - zeta * zeta)
  const e = Math.exp(-zeta * omega * dt)
  const b = (v0 + zeta * omega * j0) / wd
  const c = Math.cos(wd * dt)
  const sn = Math.sin(wd * dt)
  cur[axis] = e * (j0 * c + b * sn) + target
  vel[axis] = e * ((-zeta * omega * j0 + wd * b) * c + (-zeta * omega * b - wd * j0) * sn)
}

/** One posed frame's worth of facts for a content `poseClip`. */
const poseClipCtx = (
  inst: RigInst, id: number, flags: number, speed: number, fwdFrac: number, latFrac: number, runFrac: number,
  airborne: boolean, hovering: boolean, falling: boolean, winding: boolean, swimming: boolean, vy: number,
  posture: string | null = null,
): PoseClipCtx => ({
  posture, turn: inst.yawRate, lead: inst.pathLead,
  // The state clock and the fired reactions (ADR 0106, 0108): clocks the rig
  // keeps, envelopes content states — the landing's shape, three times over.
  state: inst.curState, prevState: inst.prevState, stateT: inst.stateT, flags, prevFlags: inst.prevFlags,
  skidT: inst.skid.clock, skidSev: inst.skid.sev, skidDir: inst.skid.dir,
  pivotT: inst.pivot.clock, pivotSev: inst.pivot.sev, pivotDir: inst.pivot.dir,
  phase: inst.phase, idleT: inst.idle, runFrac, speed, fwdFrac, latFrac, crouch: inst.crouch, wield: inst.wieldBlend,
  aim: inst.aimBlend, mount: inst.mountBlend, point: inst.pointBlend,
  stagger: inst.stagger,
  reload: inst.reloadBlend, reloadT: inst.reloadT,
  swing: inst.swingBlend, swingT: inst.swingT, melee: inst.meleeBlend, stance: inst.meleeStance,
  groundDist: inst.groundDist,
  // SWIM first (ADR 0105): a swimmer is airborne to the probe (the bed is
  // metres down) and slow enough to hover, and is neither.
  mode: swimming ? 'swim' : hovering ? 'hover' : falling ? 'fall' : airborne ? 'air' : winding ? 'wind' : 'ground', vy,
  accel: inst.accel, accelY: inst.accelY,
  landT: inst.land.clock, landSev: inst.land.sev, id,
  far: inst.far,
})

export class RigRenderer {
  private instances = new Map<number, RigInst>()
  /** Entities whose rig is not drawn (own pawn in first person). */
  /** The load governor's current shed level (render/governor.ts): each level
   *  doubles every pose stride, band 0 included, except player-possessed
   *  bodies. Written by the app's frame loop; 0 = full quality. */
  loadShed = 0

  readonly hiddenEntities = new Set<number>()
  /**
   * Entities whose body is drawn by ANOTHER backend — a VRM avatar
   * (`render/avatar.ts`). Their prims never draw, unconditionally.
   *
   * Deliberately NOT `hiddenEntities`, which the avatar used to reuse. That
   * set means "first person", and the write-out has two exceptions carved out
   * of it FOR first person: the gun arm stays as a viewmodel, and a RAGDOLL
   * shows your own crumpling body. Both exceptions fired for any avatar-bound
   * pawn in THIRD person too, so a wielding character drew a prim arm holding
   * the gun beside its avatar, and a ragdolling one drew the entire prim body
   * inside the VRM. The two meanings had been conflated; this separates them.
   */
  readonly replacedEntities = new Set<number>()
  /** Entities whose fade driver asked for something under solid on the last
   *  `dissolve` pass — read through {@link isFading}, rebuilt there and
   *  nowhere else. The crowd tier's exit gate (ADR 0046, ADR 0060). */
  private readonly fading = new Set<number>()
  /** Bones a procedural skin draws instead of the pools — their prim
   *  instances are suppressed. Per ENTITY, not per def: a skin binds per
   *  character.
   *
   *  RESERVED, and empty in this kit: the procedural-skin backend
   *  (schizo ADR 0024) was never ported, so nothing writes this map and both
   *  read sites always fall through to "draw every bone as a prim". Kept as
   *  the seam a skin backend would fill — the rig needs no other change to
   *  gain one. The two backends that DO ship are prim pools and the VRM
   *  avatar (`avatar.ts`, which fills `avatarBones` the same way). */
  readonly skinnedBones = new Map<number, ReadonlySet<string>>()
  /**
   * Entities whose avatar has YIELDED the first-person gun arms this frame.
   *
   * `replacedEntities` is otherwise absolute — another backend owns the body,
   * so no first-person exception may bring a prim back. That rule is right and
   * it had one hole: `AvatarSync` collapses the VRM's shoulders/arms/hands in
   * first person while wielding (a short VRM's paws sit in the lens and make
   * the hold read low), and the prim viewmodel arms were suppressed at the same
   * time. Neither backend drew a hand, so a first-person gun floated with
   * nothing holding it — invisible while the pawn shipped with no avatar, and
   * the default the moment it got one.
   *
   * So the avatar declares the frames it is NOT drawing, and the viewmodel
   * exceptions apply again for exactly those bones. Exactly one backend draws
   * the arms at any moment, which is what the absolute rule was protecting.
   * Owned by `AvatarSync`; the rig only reads it, like `avatarBones`.
   */
  readonly avatarYieldedArms = new Set<number>()
  /**
   * Avatar bone frames — the world frame of the bone a VRM actually DRAWS,
   * expressed in the prim bone's own basis so the two are interchangeable.
   * Owned by `AvatarSync` (which fills it at bind and rewrites it each
   * retarget); the rig only reads it, the same arrangement as `skinnedBones`.
   *
   * It exists because a wielded weapon is a SIM-pinned body, and the sim pins
   * it where the PRIM hand reaches. An avatar keeps its own limb proportions,
   * so its hand is somewhere else entirely — 0.136 m away on the stock VRM,
   * whose arm spans 0.427 m against the prim's 0.585 — and the weapon hung in
   * space beside it. The drawn weapon now rides the drawn hand (ADR 0007).
   */
  readonly avatarBones = new Map<number, ReadonlyMap<string, AttachFrame>>()
  /** Wielded weapon → the pawn whose drawn hand it should ride, when that pawn
   *  draws as an avatar. Rebuilt each frame. Worn gear needs no such map: it
   *  already knows its wearer and its bone through `wornMeta` + `SlotDef`. */
  private attachHost = new Map<number, number>()
  /** Scratch for a worn item's avatar-remapped socket (see `avatarSocket`). */
  private mSocket = new THREE.Matrix4()
  /** Scratch for one moved static bone (`RigDef.partMotion`) — the cached local
   *  stays the authored rest, so the offset needs somewhere to live. */
  private mPart = new THREE.Matrix4()
  /** Wielded gun id → this frame's sim→drawn rigid delta (ADR 0014): the
   *  static pass writes it when it glues the drawn gun to the drawn hand;
   *  `remapPoint` applies it so muzzle FX leave the barrel the player SEES.
   *  Entries go stale by frameNo when a gun stops being wielded and are
   *  dropped with the instance. */
  private wieldDelta = new Map<number, { m: THREE.Matrix4; frameNo: number }>()

  /**
   * Everything needed to RE-GLUE a wielded weapon after the avatar retarget
   * republishes its bone frames. The static pose glues the gun during
   * `rig.frame`, when `avatarBones` still holds LAST frame's delta — one
   * render frame of staleness the AttachFrame doc priced at "a centimetre"
   * for rotation. What it did not price is the interpolation-time mismatch:
   * at 30 fps and 7 m/s the drawn gun oscillated ±6 cm fore-aft against the
   * hand every frame (measured, wield-lag probe) — "the gun is not attached
   * to our player". So the pose stores its PRE-remap root here, and
   * `reglueWielded` — called by AvatarSync the moment the fresh frames are
   * published — re-applies the remap and re-writes the weapon's few bones.
   * `pos`/`rot` are the prim-glued root; `socket` (when socketed) re-derives
   * `wieldDelta` so the muzzle fx follow the re-glued barrel too.
   */
  private wieldGlueCtx = new Map<number, {
    host: number
    pos: THREE.Vector3
    rot: THREE.Quaternion
    socket: THREE.Matrix4
    socketed: boolean
    hide: boolean
    inst: RigInst
    frameNo: number
  }>()

  /** Capture the pre-remap glue of `ctx.vA`/`ctx.qB` for {@link reglueWielded}.
   *  Alloc-once per weapon; `socket` null on the socket-less path (no
   *  wieldDelta to re-derive there). */
  private storeWieldGlue(entId: number, host: number, inst: RigInst, hide: boolean, socket: THREE.Matrix4 | null): void {
    let g = this.wieldGlueCtx.get(entId)
    if (!g) {
      this.wieldGlueCtx.set(entId, (g = {
        host: 0,
        pos: new THREE.Vector3(),
        rot: new THREE.Quaternion(),
        socket: new THREE.Matrix4(),
        socketed: false,
        hide: false,
        inst,
        frameNo: 0,
      }))
    }
    g.host = host
    g.pos.copy(this.ctx.vA)
    g.rot.copy(this.ctx.qB)
    g.socketed = socket !== null
    if (socket) g.socket.copy(socket)
    g.hide = hide
    g.inst = inst
    g.frameNo = this.frameNo
  }

  /** Re-glue every wielded weapon of `hostId` against the attach frames just
   *  published. No-op (and free) for hosts that wield nothing this frame. */
  reglueWielded(hostId: number): void {
    for (const [entId, g] of this.wieldGlueCtx) {
      if (g.host !== hostId || g.frameNo !== this.frameNo) continue
      this.ctx.vA.copy(g.pos)
      this.ctx.qB.copy(g.rot)
      if (!this.fp || this.fp.entity !== hostId) this.remapToAvatarHand(entId, this.ctx.vA, this.ctx.qB)
      this.ctx.mRoot.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1))
      if (g.socketed) {
        let d = this.wieldDelta.get(entId)
        if (!d) this.wieldDelta.set(entId, (d = { m: new THREE.Matrix4(), frameNo: 0 }))
        d.m.copy(this.ctx.mRoot).multiply(g.socket)
        d.frameNo = this.frameNo
      }
      this.writeStaticBones(g.inst, g.hide)
    }
  }
  /** One shared per-frame pass: first loose entity each client holds. */
  private heldByOwner = new Map<number, EntityInst>()
  /** …and the weapon each client wields (pinned by their pawn script). */
  private wieldedByOwner = new Map<number, EntityInst>()
  /** This frame's wielded weapon for a client, off the pass-2 map above —
   *  the same `world.wieldPairs()` answer, already computed once per frame.
   *  `AimSystem` reads it through here so the frame pays for the two-scan
   *  pairing walk exactly once (rig poses before aim probes in the app's
   *  frame; a consumer that runs earlier would read one frame stale). */
  wieldedWeaponOf(owner: number): EntityInst | undefined {
    return this.wieldedByOwner.get(owner)
  }
  /** Current aim-raise weight for a pawn (0 carry … 1 aimed). */
  aimBlendOf(entityId: number): number {
    return this.instances.get(entityId)?.aimBlend ?? 0
  }
  /**
   * The state clock and the fired reactions (ADR 0106, 0108), for a test or
   * the studio to read back — the numbers content's beats ride on.
   *
   * `air` is here for the same reason the skid and the pivot are: whether the
   * feet are down is a fact nothing outside this class can see. A jump leaves
   * and returns to `AnimState.NORMAL`, so the state word says nothing about it
   * at all, and the physics cannot be asked from the render side without a
   * second ground probe.
   *
   * It is deliberately NOT `land.sev`, which the speed lines (ADR 0115) wanted
   * first and must not have: that clock only resets above `SOFT_VY` (4 m/s),
   * because the absorb POSE should not fold a body that stepped off a kerb —
   * correct there, and it means an ordinary jump's landing never fires it.
   * A consumer that wants every touchdown watches this edge and weighs it by
   * a descent of its own; one that wants the ABSORB is reading the pose.
   *
   * One frame old, like everything else on this struct: it is the flag the
   * frame just finished with.
   */
  beatsOf(entityId: number): { state: number; prevState: number; stateT: number; skidT: number; skidSev: number; pivotT: number; pivotSev: number; pivotDir: number; air: boolean; flyPitch: number; climbBlend: number; lead: number; pathX: number; pathZ: number } | null {
    const i = this.instances.get(entityId)
    if (!i) return null
    return {
      state: i.curState, prevState: i.prevState, stateT: i.stateT,
      skidT: i.skid.clock, skidSev: i.skid.sev, pivotT: i.pivot.clock, pivotSev: i.pivot.sev, pivotDir: i.pivot.dir,
      air: i.prevAirborne,
      flyPitch: i.fly.pitch * i.fly.blend, climbBlend: i.climb.blend, lead: i.pathLead, pathX: i.phx, pathZ: i.phz,
    }
  }

  /** …and the SEAT weight, which is not a second reading of it: it comes down
   *  for a reload, and it OVERSHOOTS 1 on the way up (the raise is a spring —
   *  see `pose()`). Exposed so the settle can be measured rather than inferred
   *  from a drawn position that several other things also move. */
  mountBlendOf(entityId: number): number {
    return this.instances.get(entityId)?.mountBlend ?? 0
  }

  /**
   * Seat a skinned gun on the posed palm (ADR 0014). Same invert the deagle
   * static skin uses — IK may miss on a short VRM; the mesh follows the hand,
   * not the viewmodel target. Starts from the sampled sim pose in `pos`/`rot`
   * and lerps toward the palm by wieldBlend. Avatar remap included.
   */
  glueToHand(weapon: EntityInst, pos: THREE.Vector3, rot: THREE.Quaternion): boolean {
    const hostId = this.attachHost.get(weapon.id)
    const winst = hostId !== undefined ? this.instances.get(hostId) : undefined
    const grip = weapon.def.wieldable?.grip
    const gripRot = weapon.def.wieldable?.gripRot
    const handM = winst?.posed ? winst.boneWorld.get(WIELD_BONE) : undefined
    if (!handM || !winst || !grip || !gripRot || winst.wieldBlend <= 0.001) return false
    const wb = winst.wieldBlend
    this.ctx.qD.setFromRotationMatrix(handM)
    this.ctx.vT.setFromMatrixPosition(handM)
    this.ctx.vT.addScaledVector(
      this.ctx.vG.set(PALM_PIVOT_OFFSET[0], PALM_PIVOT_OFFSET[1], PALM_PIVOT_OFFSET[2]).applyQuaternion(this.ctx.qD),
      -winst.body.arm,
    )
    this.ctx.qD.multiply(this.ctx.qC.set(gripRot[0], gripRot[1], gripRot[2], gripRot[3]).invert())
    this.ctx.vT.sub(this.ctx.vG.set(grip[0], grip[1], grip[2]).applyQuaternion(this.ctx.qD))
    pos.lerp(this.ctx.vT, wb)
    rot.slerp(this.ctx.qD, wb)
    // First person keeps the deagle viewmodel height. Remapping onto a
    // short VRM hand pulls the gun down into the lap.
    if (!this.fp || this.fp.entity !== hostId) this.remapToAvatarHand(weapon.id, pos, rot)
    return true
  }
  /** The camera, when it is inside somebody's head — see `WieldViewmodel`.
   *  Null in third person, which is every replica except one. */
  private fp: FirstPersonView | null = null
  /** ?rigdebug: name the exact pairing gate that leaves a wielding
   *  pawn's arms hanging, and stamp every pawn's animState edges — one
   *  glance attributes "gun in hand, arms down" / "moves but won't animate"
   *  instead of a guessing session. URL-gated, permanently available. */
  debugPairing = false
  private dbgAnimState = new Map<number, number>()
  private dbgUnpaired = new Set<number>()
  /** Clients whose pawn has a stow IN FLIGHT (HOLSTER flag) this frame —
   *  the traveling weapon is excluded from the hand passes so the hands stay
   *  free while it rides to its slot (once geared, wornIds takes over). */
  private holsteringOwners = new Set<number>()
  /** Entities currently worn in someone's gear slot this frame — never
   *  hand-classified (a worn hat is authority-held forever; without this it
   *  would read as carried and block real carries). */
  private wornIds = new Set<number>()
  /** …and who wears each, for the render SOCKETS: a worn item draws riding
   *  its wearer's BONE (SlotDef.bone), not its physics body — the capsule
   *  can't lean/bob/turn its head; the rig does. */
  private wornMeta = new Map<number, { wearer: EntityInst; slot: string }>()

  /** Per-frame scratch + the shared geometry toolkit (rig/ctx.ts) — one
   *  instance, handed to state modules by reference. */
  private ctx = new PoseCtx()

  /** Frame counter for the distance-LOD stride (staggered by entity id so a
   *  far crowd re-poses in rotation, never in lockstep). */
  private frameNo = 0

  constructor(
    private pools: PrimPools,
    /** The world's ViewDefs, keyed by registry name — rigs live here (M1
     *  sim/view split), not on the sim def the entity instance carries. */
    private views: Views,
    /** The local biped capsule half-heights for the foot-plant ground
     *  fallback. Defaults match fy's 1.75m/1.2m pawn; a world with a
     *  different pawn supplies its own via the app options. */
    private bipedDims: CapsuleDims = { half: 0.875, halfCrouched: 0.6 },
  ) {}

  /** This entity's rig, from its ViewDef (same registry name as the sim def). */
  private rigOf(ent: EntityInst): RigDef | undefined {
    return this.views[ent.defName]?.rig
  }

  /** Which distance band this body is in: 0 near (full detail, every frame),
   *  1 the mid band, 2 the far field. Distance reads the body's raw sim
   *  transform — a frame of interpolation error cannot matter to a 25 m gate.
   *  Band 0 for a body with no `body` part, which is the conservative answer. */
  private lodBand(world: SimWorld, inst: RigInst, center: V3): 0 | 1 | 2 {
    const bid = inst.ent.partIds.get('body')
    if (bid === undefined) return 0
    const rec = world.bodies.get(bid)
    if (!rec) return 0
    const dx = rec.currPos[0] - center[0]
    const dy = rec.currPos[1] - center[1]
    const dz = rec.currPos[2] - center[2]
    const d2 = dx * dx + dy * dy + dz * dz
    inst.lodD2 = d2
    if (d2 < RIG_LOD_NEAR * RIG_LOD_NEAR) return 0
    return d2 < RIG_LOD_FAR * RIG_LOD_FAR ? 1 : 2
  }

  /**
   * Sync instances with the world, then pose everything. Call per frame.
   *
   * `lodCenter` (optional — the camera position) turns on the distance LOD:
   * a biped farther than RIG_LOD_DIST re-poses every RIG_LOD_STRIDE-th
   * frame instead of every frame — the full procedural pose (FK, foot-IK
   * probes, arm passes) is the render side's per-character cost, and a
   * horde pays it 200-fold. Between strides the bones hold their last WORLD
   * pose; at shamble speed that lags the capsule by centimetres, invisible
   * past the gate. Omitting the parameter (the golden tests do) keeps every
   * rig full-rate, byte-for-byte.
   */
  frame(world: SimWorld, alpha: number, dt: number, lodCenter?: V3, fp?: FirstPersonView): void {
    this.fp = fp ?? null
    this.frameNo++
    this.heldByOwner.clear()
    this.wieldedByOwner.clear()
    // Pass 1: register new rigs, and gather the worn/holstering exclusions.
    // Everything here derives from REPLICATED facts (gear ops, animFlags) —
    // never the wielder's LOCAL-only st.weapon. (Reading st.weapon here left
    // remote pawns treating the gun as CARRIED — both hands reaching for it,
    // not gripping. The rig must derive only from replicated state:
    // transforms, animFlags, aimPitch, authority.)
    const holstering = this.holsteringOwners
    const worn = this.wornIds
    holstering.clear()
    worn.clear()
    this.wornMeta.clear()
    for (const ent of world.entities.values()) {
      if (this.rigOf(ent) && !this.instances.has(ent.id)) this.add(ent)
      // WORN items occupy a body slot, not a hand — exclude them from the
      // hand passes below or a permanently-authority-held hat/holstered gun
      // would register as carried/wielded forever. gear replicates (op lane).
      for (const slot in ent.gear) {
        worn.add(ent.gear[slot])
        this.wornMeta.set(ent.gear[slot], { wearer: ent, slot })
      }
      if (ent.def.seats) continue
      if (!ent.def.wieldable && (ent.animFlags & AnimFlags.HOLSTER) !== 0) holstering.add(ent.owner)
    }
    // Pass 2: the wield arm's weapon comes from THE shared pairing rule,
    // `world.wieldPairs()` — the exact map the sim derive-pin pass
    // reads, so a gun pinned to the hand with arms refusing to reach is
    // impossible by construction. Any other held entity → the carry arms
    // (a carried, not equipped, gun reaches the hands like a crate).
    // Players/ragdolls get neither. All inputs replicate, so every replica
    // agrees.
    this.attachHost.clear()
    for (const [owner, pair] of world.wieldPairsForTick()) {
      this.wieldedByOwner.set(owner, pair.weapon)
      this.attachHost.set(pair.weapon.id, pair.pawn.id)
    }
    for (const ent of world.entities.values()) {
      if (ent.def.seats) continue
      if (worn.has(ent.id)) continue // on a body slot — no hand reaches for it
      const holder = world.effectiveHolder(ent)
      if (holder === null) continue
      if (ent.def.wieldable) {
        if (this.wieldedByOwner.get(holder) === ent) continue // the wield arm owns it
        if (holstering.has(holder)) continue // stowed — no hand reaches for it
        if (!this.heldByOwner.has(holder)) this.heldByOwner.set(holder, ent)
        continue
      }
      if (this.rigOf(ent)) continue // players/ragdolls are not carry-armed
      if (!this.heldByOwner.has(holder)) this.heldByOwner.set(holder, ent)
    }
    if (this.debugPairing) this.debugReport(world)
    for (const [id, inst] of this.instances) {
      if (!world.entities.has(id)) {
        this.drop(inst)
        this.instances.delete(id)
      }
    }
    // Animated rigs FIRST, static skins second: a worn item's socket reads its
    // wearer's boneWorld, which must be this frame's — the instance map is in
    // spawn order and items usually predate their wearer.
    for (const inst of this.instances.values()) {
      if (inst.rig.pose === 'custom') this.poseCustom(world, inst, alpha, dt)
      else if (inst.rig.pose !== 'static') {
        // Distance decides two things: how OFTEN this body re-poses (the
        // stride) and how much DETAIL that pose carries (inst.far, read by
        // pose() to drop the raycast-backed passes). Without a LOD center
        // both are off — band 0, far false — so the goldens are untouched.
        const band = lodCenter !== undefined ? this.lodBand(world, inst, lodCenter) : 0
        // DETAIL is cut only in the FAR field (band 2, past RIG_LOD_FAR), not
        // the moment a body crosses the near gate. Both detail cuts have a
        // transition: foot IK re-acquires its plants, and the cached ground
        // answer is re-probed. At 25 m a body is still big enough for that to
        // register as a hitch when it walks toward you; at 50 m it is a few
        // pixels. The STRIDE still steps at 25 — sampling the pose less often
        // has no engage/disengage edge to see.
        inst.far = band === 2
        // Published whole for `AvatarSync` (see `RigInst.lod`) — the avatar
        // layer had no distance LOD of its own and undid this one.
        inst.lod = band
        // THE GOVERNOR'S SHED (render/governor.ts) widens every stride —
        // including band 0, because a press is all band 0 and range-gated
        // LODs are exactly what a press deletes. Player-POSSESSED bodies are
        // exempt: the player's own pose is the feel, and it never degrades.
        // Zero for the goldens by construction (nothing sets loadShed there).
        const shed = inst.ent.possessedBy !== null ? 0 : this.loadShed
        const stride =
          (band === 0 ? 1 : band === 1 ? RIG_LOD_STRIDE_MID : RIG_LOD_STRIDE_FAR) << shed
        // A skipped frame BANKS its dt (RigInst.lodDt) rather than dropping
        // it: the pose is sampled coarsely out there, but every clock it
        // integrates still advances in real time.
        if (stride > 1 && inst.posed && (this.frameNo + inst.ent.id) % stride !== 0) {
          inst.lodDt += dt
          this.glide(world, inst, alpha)
          continue
        }
        this.pose(world, inst, alpha, dt + inst.lodDt)
        inst.lodDt = 0
        inst.posed = true
      }
    }
    for (const inst of this.instances.values()) {
      if (inst.rig.pose === 'static') this.pose(world, inst, alpha, dt)
    }
    this.dissolve()
  }

  /**
   * THE DISSOLVE PASS — a body fading out, driven by content.
   *
   * A character is DRAWN as bones (virtual pool instances), not as its sim
   * parts, which are rig-hidden; fading the parts of a zombie would fade
   * nothing anybody can see. So this hangs off the rig rather than off pools
   * or the entity binder, because the rig is what owns the bone→instance map.
   *
   * The driver is a `ViewDef.fade` function living in the entity's own
   * `view.ts` — the same escape hatch shape as a `pose: 'custom'` driver, and
   * for the same reason: WHICH bones fade and WHEN is a fact about a
   * particular creature (a severed arm runs its own clock, ahead of the corpse
   * it came off), and none of that belongs in the framework. It reads
   * replicated state and returns numbers; the renderer only applies them.
   *
   * Nothing is written for a body that is solid and was already solid —
   * `fadeOf` is the cheap read that keeps a horde of undissolving zombies off
   * the fade buffer entirely.
   */
  private dissolve(): void {
    this.fading.clear()
    for (const inst of this.instances.values()) {
      const drive = this.views[inst.ent.defName]?.fade
      if (drive === undefined) continue
      const out = drive(inst.ent)
      if (out === null) {
        // Solid. Written back once, then latched (`fadeSolid`): nothing but
        // this loop writes a prim's fade, so a body that was solid last frame
        // still is — 27 map reads per body per frame said so at horde 800.
        if (!inst.fadeSolid) {
          for (const vid of inst.vids.values()) if (this.pools.fadeOf(vid) !== 1) this.pools.setFade(vid, 1)
          inst.fadeSolid = true
        }
        continue
      }
      inst.fadeSolid = false
      // A driver that returns numbers is not the same as one that is FADING —
      // a corpse lying out its linger returns a solid 1 for its whole life.
      // `isFading` is what the crowd tier reads, so the difference is taken
      // here, inside the write loop that was walking these values anyway.
      if (typeof out === 'number') {
        if (out < 1) this.fading.add(inst.ent.id)
        for (const vid of inst.vids.values()) this.pools.setFade(vid, out)
        continue
      }
      let any = false
      for (const [name, vid] of inst.vids) {
        const f = out[name] ?? 1
        if (f < 1) any = true
        this.pools.setFade(vid, f)
      }
      if (any) this.fading.add(inst.ent.id)
    }
  }

  /** Read-only view of a rig's posed bone world matrices — the VRM avatar
   *  retarget and the golden tests sample bones through this one seam. */
  boneWorldOf(entityId: number): ReadonlyMap<string, THREE.Matrix4> | null {
    return this.instances.get(entityId)?.boneWorld ?? null
  }

  /**
   * Where a bone is actually DRAWN, in world space — the prim bone, moved onto
   * the avatar's when one is bound.
   *
   * `boneWorldOf` above answers where the PRIM skeleton put it, which is the
   * right answer for the retarget and the goldens and the wrong one for
   * anything that has to leave a mark on screen: with a stylised VRM on, the
   * two are 0.30 m apart at the chest, and a smear that leaves the wrong hand
   * is worse than no smear. The rigid move is `applyAttach`'s — the same one
   * the wielded weapon, the muzzle and the worn socket take, so there is no
   * fourth definition of it to drift.
   *
   * As fresh as the caller's slot: `boneWorld` is filled by `frame()` and the
   * avatar delta by `avatars.frame`, so a caller running after BOTH (the speed
   * lines do) gets two halves of the same instant, and one running between
   * them gets the delta a frame late — harmless, for the reason `AttachFrame`
   * documents. Returns false (leaving `out` untouched) when the body is not
   * posed this frame at all.
   */
  drawnBonePos(entityId: number, bone: string, out: THREE.Vector3): boolean {
    const m = this.instances.get(entityId)?.boneWorld?.get(bone)
    if (!m) return false
    out.setFromMatrixPosition(m)
    const af = this.avatarBones.get(entityId)?.get(bone)
    if (af) applyAttach(af, out, null)
    return true
  }

  /** The pool instance id a drawn bone writes to — pair with
   *  `PrimPools.matrixOf` to read back what was actually drawn. Tests. */
  vidOf(entityId: number, bone: string): number | undefined {
    return this.instances.get(entityId)?.vids.get(bone)
  }

  /**
   * Is this body mid-DISSOLVE — did its content fade driver actually ask for
   * anything under solid on the last pass?
   *
   * The crowd tier (ADR 0046) draws every body in one instanced skin and
   * cannot fade one of them, so a dissolving body has to leave it for the
   * prims. It used to ask the entity's own state (`gone > 0`), which is a
   * content field the renderer had no business knowing and, worse, went true
   * the moment a corpse LANDED — fine when a corpse lasted 1.5 s, and a pile
   * of prim boxes now that `content/creatures/corpse.ts` holds one for 45 s.
   *
   * The honest question is "is it fading", and the fade driver is the only
   * thing that can answer it. Recorded by the pass that already calls it, so
   * this costs a set membership test rather than a second drive.
   */
  isFading(entityId: number): boolean {
    return this.fading.has(entityId)
  }

  /**
   * This entity's distance band this frame — 0 near, 1 mid, 2 far.
   *
   * The rig has already measured the distance to decide its own stride, so a
   * second render system striding on the same bands should read the answer
   * rather than measure it again. Returns 0 for anything unknown and for every
   * frame with no LOD center, which is the full-rate path the goldens take.
   */
  lodBandOf(entityId: number): 0 | 1 | 2 {
    return this.instances.get(entityId)?.lod ?? 0
  }

  /**
   * Squared metres from this frame's LOD center, or 0 with no center.
   *
   * The raw number, for a consumer whose transition is expensive enough to
   * need its own hysteresis — a band boundary gives it nowhere to put one.
   * Squared because nothing here needs the root and `Math.sqrt` on every body
   * every frame is a real cost at horde scale; compare against squared radii.
   */
  lodDist2Of(entityId: number): number {
    return this.instances.get(entityId)?.lodD2 ?? 0
  }

  /**
   * How much of this entity's drawn pose is the physics DOLL rather than the
   * rig (0..1, eased — schizo ADR 0027). Read by the avatar retarget, which has to
   * switch off a correction that is only true of a body standing on its legs.
   */
  ragdollBlendOf(entityId: number): number {
    return this.instances.get(entityId)?.ragBlend ?? 0
  }

  /** The frontal brace weight (0..1) — read-only, for tests: the vehicle
   *  exception is a gate on this blend, and physics-noise metrics on drawn
   *  hands cannot isolate it (the doll's own stagger catch-arms dominate). */
  braceBlendOf(entityId: number): number {
    return this.instances.get(entityId)?.brace.blend ?? 0
  }

  /**
   * The HANDS-BEARING weight (0..1) — hang, mantle and vault, eased.
   *
   * `mv.ownsBody`'s own blend, published because the avatar retarget needs the
   * one thing this weight means: *the pelvis is being placed by the arms, not
   * by the legs*. Everything the avatar does to make a differently-proportioned
   * body's FEET land where the prim's do is wrong in exactly those frames
   * (render/avatar.ts, ADR 0065).
   */
  climbBlendOf(entityId: number): number {
    return this.instances.get(entityId)?.climbBlend ?? 0
  }

  /**
   * The AFLOAT weight (0..1) — the swim move's eased blend (ADR 0105).
   *
   * Published for the same reason `climbBlendOf` is: a swimmer's pelvis is
   * placed by the WATER — the sim's surface spring and the move's own lift —
   * not by its legs, so the avatar's leg-length correction is wrong in
   * exactly those frames. Measured on the stock VRM: with it left on, the hips
   * sat 0.19 m under the prim pelvis and a prone swimmer showed as a head.
   */
  swimBlendOf(entityId: number): number {
    return this.instances.get(entityId)?.swim.blend ?? 0
  }

  /** This entity's rig — the bone table actually drawn and IK-solved
   *  for it, not the shared def. A procedural skin builds from this so a
   *  tall/short pawn's mesh matches its own proportions. */
  rigDefOf(entityId: number): RigDef | null {
    return this.instances.get(entityId)?.rig ?? null
  }

  /** Per-bone squash-and-stretch factor this frame (bone-local Y). The prim
   *  path applies it as an instance scale; a skin has to apply the same thing
   *  to its bone matrix or the trunk stops breathing when the mesh binds. */
  boneSquashOf(entityId: number): Readonly<Record<string, number>> | null {
    return this.instances.get(entityId)?.squash ?? null
  }

  /** The ?rigdebug pass. Two feeds, both edge-triggered so the
   *  console stays readable: (1) a rigged pawn's animState transitions,
   *  stamped with tick + speed + the WALLRUN_L side bit — if a wallrun
   *  moves but never logs a WALLRUN edge HERE, the script never entered
   *  the state (own-pawn reality); if the holder's log shows the edge and
   *  a remote viewer's doesn't, it's a replication gap. (2) a pawn
   *  wielding with NO paired weapon — every wieldable is named with the
   *  exact gate that excluded it ('holder-null' on a remote = the stuck
   * unconfirmed-claim signature the retry exists to kill). */
  private debugReport(world: SimWorld): void {
    for (const ent of world.entities.values()) {
      if (!this.rigOf(ent)) continue
      const prev = this.dbgAnimState.get(ent.id)
      if (prev !== ent.animState) {
        this.dbgAnimState.set(ent.id, ent.animState)
        const name = (v: number | undefined): string =>
          Object.entries(AnimState).find(([, n]) => n === v)?.[0] ?? String(v)
        const rec = world.bodies.get(ent.partIds.values().next().value ?? -1)
        const v = rec?.rb.linvel()
        const speed = v ? Math.hypot(v.x, v.z).toFixed(1) : '?'
        const side = (ent.animFlags & AnimFlags.WALLRUN_L) !== 0 ? ' L' : ''
        console.info(
          `[rigdebug] #${ent.id} c${ent.owner} ${name(prev)}→${name(ent.animState)}${side} @${world.tick} v=${speed}`,
        )
      }
      if ((ent.animFlags & AnimFlags.WIELD) === 0 || ent.def.wieldable || ent.def.seats) continue
      const paired = this.wieldedByOwner.has(ent.owner)
      if (paired) {
        if (this.dbgUnpaired.delete(ent.owner))
          console.info(`[rigdebug] c${ent.owner} wield pairing RECOVERED @${world.tick}`)
        continue
      }
      if (this.dbgUnpaired.has(ent.owner)) continue
      this.dbgUnpaired.add(ent.owner)
      const why: string[] = []
      for (const w of world.entities.values()) {
        if (!w.def.wieldable) continue
        const holder = world.effectiveHolder(w)
        const gate = this.wornIds.has(w.id) ? 'worn-excluded'
          : holder === null ? 'holder-null'
          : holder !== ent.owner ? `held-by-c${holder}`
          : this.holsteringOwners.has(holder) ? 'holster-excluded'
          : 'pairable?!'
        why.push(`#${w.id}=${gate}`)
      }
      console.warn(
        `[rigdebug] c${ent.owner} WIELDs but NO weapon paired @${world.tick} — ${why.join(' ') || 'no wieldables in world'}`,
      )
    }
  }

  /** Drop every instance (releases virtuals, unhides parts) — for callers
   *  that rebuild the world wholesale (importState): entity objects are
   *  replaced, so instances must rebind to fresh ones on the next `frame()`. */
  reset(): void {
    for (const inst of this.instances.values()) this.drop(inst)
    this.instances.clear()
  }

  private add(ent: EntityInst): void {
    // This character's own skeleton (ADR 0007). `morphRig` returns the shared
    // rig OBJECT unchanged at the identity morph, so the overwhelmingly common
    // default pawn allocates nothing here and draws byte-identically; a sized
    // one gets a scaled copy, once, at setup. Scaling the RigDef rather than
    // the drawn output is what keeps the arm IK honest: the solver reads limb
    // lengths off these very pivots, so it solves against the same skeleton
    // the FK draws and the hands land on the true world point at any size.
    const rig = morphRig(this.rigOf(ent)!, ent.morph)
    const dims = deriveBodyDims(ent.morph)
    // The metre-valued tuning (stride, grounded probe, bob/dip, foot plant)
    // reads these; at identity every factor is exactly 1.
    const body: BodyScale = {
      half: this.bipedDims.half * dims.heightFactor,
      halfCrouched: this.bipedDims.halfCrouched * dims.crouchFactor,
      height: dims.heightFactor,
      leg: dims.legFactor,
      arm: dims.armFactor,
      radius: dims.radiusFactor,
    }
    // Parents-first order (bone trees are tiny — repeated passes are fine).
    const order: string[] = []
    const placed = new Set<string>()
    const names = Object.keys(rig.bones)
    while (order.length < names.length) {
      let progressed = false
      for (const n of names) {
        if (placed.has(n)) continue
        const p = rig.bones[n].parent
        if (p === undefined || placed.has(p)) {
          order.push(n)
          placed.add(n)
          progressed = true
        }
      }
      if (!progressed) break // cyclic/missing parent — render what we can
    }
    const vids = new Map<string, number>()
    const boneWorld = new Map<string, THREE.Matrix4>()
    // The def's own material, if it declares one — see `boneMaterial`.
    const custom = this.boneMaterial(ent.defName)
    for (const n of order) {
      vids.set(n, this.pools.acquireVirtual(rig.bones[n].geom, this.boneColor(ent, n), custom))
      boneWorld.set(n, new THREE.Matrix4())
    }
    const hiddenPartIds: number[] = []
    for (const part of rig.hideParts) {
      const bodyId = ent.partIds.get(part)
      if (bodyId !== undefined) {
        this.pools.hide(bodyId)
        hiddenPartIds.push(bodyId)
      }
    }
    const inst = mkRigInst(ent, rig, body, order, vids, boneWorld, hiddenPartIds)
    if (rig.signature === true) {
      // This character's OWN walk, from its id (rig/types.ts `gaitSigOf`). The
      // phase is seeded rather than added later because it is a starting
      // condition, not a modifier: a crowd that begins in step and is nudged
      // apart still shows the moment it was in step.
      inst.sig = gaitSigOf(ent.id)
      inst.phase = inst.sig.phase
    }
    this.instances.set(ent.id, inst)
  }

  private drop(inst: RigInst): void {
    for (const vid of inst.vids.values()) this.pools.releaseVirtual(vid)
    for (const bodyId of inst.hiddenPartIds) this.pools.unhide(bodyId)
    this.hiddenEntities.delete(inst.ent.id)
    this.replacedEntities.delete(inst.ent.id)
    this.wieldDelta.delete(inst.ent.id)
    this.wieldGlueCtx.delete(inst.ent.id)
  }

  /**
   * A def's `ViewDef.material` factory, as the pool's material key — built
   * once per def and cached (ADR 0124).
   *
   * The KEY is the bare def name, deliberately identical to the one
   * `createApp` builds for that def's PARTS. Two keys would be two pools and
   * two compiles of the same material for one weapon; one key means the axe's
   * hidden collider and its 208 dots are the same draw call.
   *
   * `partMaterial` is NOT consulted, and that is the rule rather than an
   * omission: it maps PART names, and a bone is not a part. A def wanting one
   * bone lit differently from another is a per-bone material, which is a
   * different feature and does not exist yet.
   */
  private boneMats = new Map<string, CustomPoolMaterial | undefined>()
  private boneMaterial(defName: string): CustomPoolMaterial | undefined {
    let m = this.boneMats.get(defName)
    if (m === undefined && !this.boneMats.has(defName)) {
      const make = this.views[defName]?.material
      m = make ? { key: defName, make: make as CustomPoolMaterial['make'] } : undefined
      this.boneMats.set(defName, m)
    }
    return m
  }

  private boneColor(ent: EntityInst, bone: string): number {
    return this.boneColorOf(ent, this.rigOf(ent)!.bones[bone])
  }

  /** A bone's resolved colour for this entity (colour slots applied) — the
   *  pools take it per instance; a skin bakes it into vertex colours. */
  boneColorOf(ent: EntityInst, bone: BoneDef): number {
    const c = bone.color
    if (typeof c === 'number') return c
    if (c && typeof c === 'object') {
      const colors = ent.params.colors as number[] | undefined
      return colors?.[c.slot] ?? ent.def.colorSlots?.[c.slot] ?? DEFAULT_BONE_COLOR
    }
    return DEFAULT_BONE_COLOR
  }

  /**
   * `pose: 'custom'` — the creature escape hatch. The world's driver (an
   * anim/*.view.ts module in the entity's own folder) writes local eulers
   * into inst.angles; this runs the same FK-compose + instanced write-out
   * the built-in paths use, from the same interpolated root. A deliberately
   * PARALLEL loop: the biped driver in pose() stays byte-identical (the
   * golden digests pin it).
   */
  private poseCustom(world: SimWorld, inst: RigInst, alpha: number, dt: number): void {
    const { ent, rig } = inst
    const rec = world.bodies.get(ent.partIds.values().next().value ?? -1)
    if (!rec) return
    const hidden = this.hiddenEntities.has(ent.id)
    for (const name of inst.order) inst.angles[name] ??= { x: 0, y: 0, z: 0 }
    const c = (inst.customCtx ??= (() => {
      const ctx: CustomRigCtx = {
        world, ent, dt: 0, angles: inst.angles, bobY: 0, swayX: 0,
        // Typed part-motion read (def.ts contract): resolves against the
        // ctx's LIVE world/ent, so it stays correct across importState swaps.
        partMotion(part?: string) {
          const w = ctx.world as SimWorld
          const e = ctx.ent as EntityInst
          const id = part !== undefined ? e.partIds.get(part) : e.partIds.values().next().value
          const r = w.bodies.get(id ?? -1)
          if (!r) return null
          return {
            pos: [r.currPos[0], r.currPos[1], r.currPos[2]] as V3,
            rot: [r.currRot[0], r.currRot[1], r.currRot[2], r.currRot[3]] as Q4,
            vel: [
              (r.currPos[0] - r.prevPos[0]) / DT,
              (r.currPos[1] - r.prevPos[1]) / DT,
              (r.currPos[2] - r.prevPos[2]) / DT,
            ] as V3,
          }
        },
        // Typed anim-intent read (def.ts contract): the same replicated
        // lanes the biped reads directly off `ent` — surfaced so custom
        // drivers don't cast the escape hatch.
        intent() {
          const e = ctx.ent as EntityInst
          return { state: e.animState, flags: e.animFlags, action: e.animAction, actionSeq: e.animActionSeq }
        },
      }
      return ctx
    })())
    c.world = world
    c.dt = dt
    c.bobY = 0
    c.swayX = 0
    rig.driver?.(c)

    sampleBodyPose(rec, alpha, this.ctx.vA, this.ctx.qB)
    this.ctx.mRoot.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1))
    const skinned = this.skinnedBones.get(ent.id)
    for (const name of inst.order) {
      const bone = rig.bones[name]
      const parentWorld = bone.parent ? inst.boneWorld.get(bone.parent)! : this.ctx.mRoot
      this.ctx.boneLocal(bone, inst.angles[name], bone.parent ? 0 : c.swayX, bone.parent ? 0 : c.bobY, this.ctx.mLocal)
      const worldM = inst.boneWorld.get(name)!
      worldM.multiplyMatrices(parentWorld, this.ctx.mLocal)
      this.ctx.vB.set(bone.offset[0], bone.offset[1], bone.offset[2]).applyMatrix4(worldM)
      this.ctx.qA.setFromRotationMatrix(worldM)
      this.pools.setVirtualFrom(
        inst.vids.get(name)!,
        this.ctx.vB,
        this.ctx.qA,
        hidden || skinned?.has(name) === true,
      )
    }
  }

  /**
   * Re-anchor a wielded weapon's drawn transform from the PRIM hand it was
   * pinned to onto the AVATAR hand actually on screen — a rigid frame change,
   * applied in place to `pos`/`rot`. No-op (and free) for every entity that is
   * not a wielded weapon, and for every wielder without a bound avatar, which
   * is the whole world in the default kit.
   *
   * The sim pins the weapon where the prim hand reaches, and must keep doing
   * so: the pin is replicated truth and the shot ray is cast from it. Only the
   * DRAWING moves. That divergence is the deliberate trade — the alternative,
   * bending the avatar's arm to the pinned grip, cannot work on an avatar
   * whose arm is shorter than the reach it is being asked to cover, and the
   * stock VRM's is by 0.158 m (ADR 0007). `fx.shot` re-anchors the muzzle
   * through `remapPoint` so the flash and tracer leave the drawn barrel.
   */
  private remapToAvatarHand(entId: number, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    const host = this.attachHost.get(entId)
    const af = host !== undefined && this.avatarBones.get(host)?.get(WIELD_BONE)
    if (af) applyAttach(af, pos, rot)
  }

  /** The same rigid remap, for a world POINT belonging to a wielded weapon —
   *  the muzzle, so the flash and tracer leave the DRAWN barrel instead of the
   *  pinned one. A gun glued to the hand (ADR 0014) publishes its EXACT
   *  sim→drawn delta each frame — avatar remap folded in — so that wins;
   *  the attach-frame path remains for socket-less wieldables. Returns `p`
   *  itself when there is nothing to remap, so that path allocates nothing. */
  remapPoint(entId: number, p: V3): V3 {
    const d = this.wieldDelta.get(entId)
    if (d && this.frameNo - d.frameNo <= 1) {
      this.ctx.vT.set(p[0], p[1], p[2]).applyMatrix4(d.m)
      return [this.ctx.vT.x, this.ctx.vT.y, this.ctx.vT.z]
    }
    const host = this.attachHost.get(entId)
    const af = host !== undefined && this.avatarBones.get(host)?.get(WIELD_BONE)
    if (!af) return p
    applyAttach(af, this.ctx.vT.set(p[0], p[1], p[2]), null)
    return [this.ctx.vT.x, this.ctx.vT.y, this.ctx.vT.z]
  }

  /** The socket a WORN item hangs off: the wearer's prim bone, moved onto the
   *  bone the avatar actually draws. Returns the avatar's `AttachFrame` (whose
   *  `scale` the caller needs for the offset) or null when the wearer draws as
   *  prims, which leaves `out` untouched and the authored behaviour exact. */
  private avatarSocket(wearerId: number, bone: string, boneM: THREE.Matrix4, out: THREE.Matrix4): AttachFrame | null {
    const af = this.avatarBones.get(wearerId)?.get(bone)
    if (!af) return null
    this.ctx.vB.setFromMatrixPosition(boneM)
    this.ctx.qC.setFromRotationMatrix(boneM)
    applyAttach(af, this.ctx.vB, this.ctx.qC)
    out.compose(this.ctx.vB, this.ctx.qC, this.ctx.vS.set(1, 1, 1))
    return af
  }

  /** The static skin's bone write-out, rooted at `ctx.mRoot`. Extracted so
   *  `reglueWielded` can re-run it with a re-remapped root — byte-identical
   *  to the inline loop it replaced for every other caller. */
  private writeStaticBones(inst: RigInst, hide: boolean): void {
    const locals = inst.staticLocals!
    const move = inst.partMove
    for (const name of inst.order) {
      const bone = inst.rig.bones[name]
      const parentWorld = bone.parent ? inst.boneWorld.get(bone.parent)! : this.ctx.mRoot
      const worldM = inst.boneWorld.get(name)!
      // A part content has SLID (`RigDef.partMotion`) — a slide, a bolt, a
      // magazine. The cached local is authored and shared; the offset is added
      // into a scratch copy so the cache stays the rest pose. Translation only,
      // in the parent's frame, which is the weapon's own axes for every bone
      // that hangs off its root.
      const mv = move?.[name]
      let local = locals.get(name)!
      if (mv !== undefined && (mv.x !== 0 || mv.y !== 0 || mv.z !== 0)) {
        local = this.mPart.copy(local)
        local.elements[12] += mv.x
        local.elements[13] += mv.y
        local.elements[14] += mv.z
      }
      worldM.multiplyMatrices(parentWorld, local)
      this.ctx.vB.set(bone.offset[0], bone.offset[1], bone.offset[2]).applyMatrix4(worldM)
      this.ctx.qA.setFromRotationMatrix(worldM)
      this.pools.setVirtualFrom(inst.vids.get(name)!, this.ctx.vB, this.ctx.qA, hide)
    }
  }

  private pose(world: SimWorld, inst: RigInst, alpha: number, dt: number): void {
    const { ent, rig } = inst
    const rec = world.bodies.get(ent.partIds.values().next().value ?? -1)
    if (!rec) return
    // The glide anchor (ADR 0088): where the root body is sampled for THIS
    // pose. A skipped frame carries the pose to wherever it has moved since.
    sampleBodyPose(rec, alpha, this.ctx.vA, this.ctx.qB)
    inst.anchor.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1))
    inst.glideCum.identity()

    // Static skins (weapons, decorated props): bones ride the body rigidly —
    // none of the locomotion machinery below runs.
    if (rig.pose === 'static') {
      let hide = this.hiddenEntities.has(ent.id)
      // WORN items draw riding the wearer's BONE socket, not the physics body:
      // the sim pins the body to the rigid capsule (replication truth), but
      // the capsule can't lean, bob, fold, or turn its head — the rig does.
      // Socketed, a hat turns with the head and a pack rides the run lean;
      // remote views also inherit the wearer's error smoothing for free.
      const wornM = this.wornMeta.get(ent.id)
      const winst = wornM ? this.instances.get(wornM.wearer.id) : undefined
      const sd = wornM ? wornM.wearer.def.slots?.[wornM.slot] : undefined
      const boneM = winst && sd?.bone !== undefined ? winst.boneWorld.get(sd.bone) : undefined
      // Hidden wearer hides its gear (own FP body, a ragdolled pawn) — on the
      // fallback path too, or a socket-less worn item would float visibly at
      // the capsule anchor of an invisible wearer.
      if (wornM) {
        hide ||=
          this.hiddenEntities.has(wornM.wearer.id) ||
          (world.ownerSeatOf(wornM.wearer)?.hideRider ?? false)
      }
      if (wornM && sd && boneM && winst) {
        // A wearer drawn as an avatar hangs its gear off the bone the AVATAR
        // draws, not the prim one underneath — the two are 0.30 m apart at the
        // chest on the stock VRM, which is a backpack floating clear of the
        // back. Must run BEFORE the offset composition below: it borrows the
        // same vB/qC scratch. Null (no avatar) leaves the authored path exact.
        const af = this.avatarSocket(wornM.wearer.id, sd.bone!, boneM, this.mSocket)
        const socket = af ? this.mSocket : boneM
        // The whenWorn variant swaps the socket while its trigger slot is
        // occupied (a slung rifle straps to the pack's side instead of the
        // bare back). Its rot is self-contained — no attach.rot composition.
        const alt = sd.whenWorn
        const useAlt = alt !== undefined && wornM.wearer.gear[alt.slot] !== undefined
        const off = useAlt ? alt.boneOffset : sd.boneOffset ?? ZERO3 // module const — no per-frame allocation
        // …and the offset is rebuilt for the body actually being drawn: this
        // wearer's SIZE first (a slot offset is a length on a body — ADR 0007 —
        // and at 1.8× the authored 0.21 lands 0.096 INSIDE the hip), then the
        // avatar's proportions on top. `winst.rig` is the morphed skeleton,
        // `rigOf` the authored one; equal when neither applies, and the fit is
        // then exactly the authored number.
        fitGearOffset(off, this.rigOf(wornM.wearer)?.bones[sd.bone!], winst.rig.bones[sd.bone!], af?.scale ?? null, this.ctx.vB)
        if (useAlt) {
          if (alt.boneRot) this.ctx.qB.set(alt.boneRot[0], alt.boneRot[1], alt.boneRot[2], alt.boneRot[3])
          else this.ctx.qB.identity()
        } else {
          if (sd.boneRot) this.ctx.qB.set(sd.boneRot[0], sd.boneRot[1], sd.boneRot[2], sd.boneRot[3])
          else this.ctx.qB.identity()
          const att = ent.def.attach
          if (att?.rot) this.ctx.qB.multiply(this.ctx.qC.set(att.rot[0], att.rot[1], att.rot[2], att.rot[3]))
        }
        this.ctx.mLocal.compose(this.ctx.vB, this.ctx.qB, this.ctx.vS.set(1, 1, 1))
        this.ctx.mRoot.multiplyMatrices(socket, this.ctx.mLocal)
      } else {
        sampleBodyPose(rec, alpha, this.ctx.vA, this.ctx.qB)
        // WIELDED: the drawn gun rides the drawn HAND (ADR 0014). The sim pin
        // stays replication truth — the shot ray casts from it — but the drawn
        // body leans, bobs, and absorbs prediction error the pin never sees,
        // and the arm chain clamps (reach, wrist cone, midline), so a gun
        // drawn at the pin floats out of the hand that "holds" it. Worn gear
        // solved this by drawing on the wearer's BONE (above); this is the
        // same move for the wield pair: invert the grip socket off the
        // wielder's REAL posed handR (animated rigs draw before static skins —
        // frame() ordering — so the matrix is this frame's), blended by the
        // wielder's arm engagement so equip and stow still travel. Aim stays
        // honest because the BALLISTICS are aim-true (kit.fireShot converges
        // on the crosshair): the drawn gun may diverge, the shot cannot.
        const hostId = this.attachHost.get(ent.id)
        const winst = hostId !== undefined ? this.instances.get(hostId) : undefined
        const wspec = ent.def.wieldable
        const grip = wspec?.grip
        const gripRot = wspec?.gripRot
        const handM = winst?.posed ? winst.boneWorld.get(WIELD_BONE) : undefined
        if (handM && winst && grip && gripRot && winst.wieldBlend > 0.001) {
          const wb = winst.wieldBlend
          // Streamed pose's inverse FIRST — the delta below maps sim → drawn.
          this.mSocket.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1)).invert()
          // wrist = grip + palmPivot·palmRot (reachArm's relation), inverted
          // off the posed hand to recover the gun frame that puts the grip
          // exactly in the palm.
          this.ctx.qD.setFromRotationMatrix(handM)
          this.ctx.vT.setFromMatrixPosition(handM)
          this.ctx.vT.addScaledVector(
            this.ctx.vG.set(PALM_PIVOT_OFFSET[0], PALM_PIVOT_OFFSET[1], PALM_PIVOT_OFFSET[2]).applyQuaternion(this.ctx.qD),
            -winst.body.arm,
          )
          this.ctx.qD.multiply(this.ctx.qC.set(gripRot[0], gripRot[1], gripRot[2], gripRot[3]).invert())
          this.ctx.vT.sub(this.ctx.vG.set(grip[0], grip[1], grip[2]).applyQuaternion(this.ctx.qD))
          this.ctx.vA.lerp(this.ctx.vT, wb)
          this.ctx.qB.slerp(this.ctx.qD, wb)
          this.storeWieldGlue(ent.id, hostId!, inst, hide, this.mSocket)
          this.remapToAvatarHand(ent.id, this.ctx.vA, this.ctx.qB)
          this.ctx.mRoot.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1))
          let d = this.wieldDelta.get(ent.id)
          if (!d) this.wieldDelta.set(ent.id, (d = { m: new THREE.Matrix4(), frameNo: 0 }))
          d.m.copy(this.ctx.mRoot).multiply(this.mSocket)
          d.frameNo = this.frameNo
        } else {
          if (hostId !== undefined) this.storeWieldGlue(ent.id, hostId, inst, hide, null)
          this.remapToAvatarHand(ent.id, this.ctx.vA, this.ctx.qB)
          this.ctx.mRoot.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1))
        }
      }
      // A static bone's local matrix has no animation inputs — compose each
      // one once and reuse it every frame (performance.md's known cleanup).
      // Only the root moves: the body for a free-lying item, the socket for
      // a worn one.
      let locals = inst.staticLocals
      if (!locals) {
        locals = inst.staticLocals = new Map()
        for (const name of inst.order) {
          const m = new THREE.Matrix4()
          this.ctx.boneLocal(rig.bones[name], undefined, 0, 0, m)
          locals.set(name, m)
        }
      }
      // The weapon's own moving parts, before the write-out (see PartMotionCtx).
      if (rig.partMotion !== undefined) {
        const c = (inst.partCtx ??= (() => {
          const move: Record<string, { x: number; y: number; z: number }> = {}
          for (const name of inst.order) move[name] = { x: 0, y: 0, z: 0 }
          const ctx: PartMotionCtx = {
            ent, dt: 0, move,
            intent() {
              const e = ctx.ent as EntityInst
              return { state: e.animState, flags: e.animFlags, action: e.animAction, actionSeq: e.animActionSeq }
            },
          }
          return ctx
        })())
        c.ent = ent
        c.dt = dt
        inst.partMove = c.move
        rig.partMotion(c)
      }
      this.writeStaticBones(inst, hide)
      return
    }

    const seat = world.ownerSeatOf(ent)
    // hideRider seats (ragdolls) replace the rider's visual entirely.
    const hidden = this.hiddenEntities.has(ent.id) || (seat?.hideRider ?? false)

    // Root transform: THE shared body-sampling convention (pools.ts).
    sampleBodyPose(rec, alpha, this.ctx.vA, this.ctx.qB)

    // Locomotion state, derived per tick from replicated data only.
    const vy = (rec.currPos[1] - rec.prevPos[1]) / DT
    // Raw tick-to-tick HORIZONTAL velocity from the position delta — then EMA-
    // smoothed. Pressing/sliding on a wall makes the raw delta wobble in
    // magnitude AND direction (physics stick-slip), which spikes the momentum
    // lean and flips the gait/lean direction; the EMA absorbs that so strafing
    // into a wall doesn't snap the body a direction and back. Everything below
    // reads the smoothed vx/vz/speed. (vy stays raw — jump/land dynamics use it.)
    // VEL_SMOOTH huge → effectively raw (rollback without reverting).
    const rvx = (rec.currPos[0] - rec.prevPos[0]) / DT
    const rvz = (rec.currPos[2] - rec.prevPos[2]) / DT
    const vsk = dt > 0 ? Math.min(1, dt * VEL_SMOOTH) : 1
    inst.svx += (rvx - inst.svx) * vsk
    inst.svz += (rvz - inst.svz) * vsk
    const vx = inst.svx
    const vz = inst.svz
    const speed = Math.sqrt(vx * vx + vz * vz)
    // The smoothed root PATH: a slow EMA of the travel direction. Held (not
    // decayed) below walking pace, so stopping does not spin the remembered
    // path around while the last of the velocity noise bleeds off.
    if (speed > PATH_MIN_SPEED) {
      const psk = dt > 0 ? Math.min(1, dt * PATH_SMOOTH) : 1
      const hx = vx / speed
      const hz = vz / speed
      // Is this step turning the path BACK on itself? An EMA of unit vectors
      // renormalised every step can never pass through a reversal: the step
      // shrinks the vector along its own axis and the normalise restores it,
      // forever — measured, a sprint turned straight round held a lead of π
      // for as long as it ran (ADR 0108). So past `PATH_REVERSE_COS` the
      // normalise stands down and the path shrinks through zero, flips at the
      // crossing and regrows, which is the commit a reversal is. A corner of
      // 90° sits exactly at cos 0, above the gate, so every existing curve —
      // the strafe box among them — is byte-identical.
      // …measured against the path's DIRECTION, not its shrinking length: a
      // half-shrunk path pointing the old way is still reversing.
      const plen = Math.sqrt(inst.phx * inst.phx + inst.phz * inst.phz)
      const reversing = speed > PATH_REVERSE_SPEED && plen > 1e-4 && (inst.phx * hx + inst.phz * hz) / plen < PATH_REVERSE_COS
      inst.phx += (hx - inst.phx) * psk
      inst.phz += (hz - inst.phz) * psk
      const pl = Math.sqrt(inst.phx * inst.phx + inst.phz * inst.phz)
      if (pl > 1e-4 && !reversing) {
        inst.phx /= pl
        inst.phz /= pl
      }
    }
    const seated = seat !== null
    // Grounded by probe, not velocity guess — walking reads grounded even
    // over bumps, and sustained low-|vy| air is recognizably FLIGHT.
    // Probe distances scale with body height — a tall pawn's feet are farther
    // below its centre, so a fixed threshold would read a standing giant as
    // airborne (and gate the whole locomotion-vs-air branch wrong).
    // Both are measured from the body CENTRE, so they are body heights
    // (ADR 0007) — the sim's own pair scales the same way. Held fixed, a body
    // taller than the probe can never be grounded: a 1.8× character's centre
    // sits 1.575 m up against a 1.35 m ray, so the rig believed it was
    // AIRBORNE while it stood on the floor — foot IK off, air pose on, and
    // after HOVER_AFTER it read as hovering. That is what "the giant floats"
    // was. Nothing in the sim was wrong; the renderer could not see the ground.
    // Far bodies REUSE the last answer for a few poses instead of probing
    // every one. This ray is the rig's most expensive line at horde scale —
    // measured at 500 characters, raycasts were the largest single item in
    // the frame — and "is there floor under me" does not change between two
    // poses of a body 30 m away. Near bodies probe every pose, unchanged.
    let grounded: boolean
    if (inst.far && inst.groundAge > 0) {
      inst.groundAge--
      grounded = inst.groundedCache
    } else {
      // FALLING BODIES PROBE FURTHER, on the same ray. A pose that wants to
      // brace for an impact needs to know one is coming, and `vy` cannot say:
      // it saturates half a second into any fall, so a body 60 m up and a body
      // 2 m up are the same number. The DISTANCE is the honest driver, and it
      // costs nothing extra to ask for — this ray is already cast every posed
      // frame, and lengthening it cannot change `grounded`, which compares the
      // hit distance against its own threshold either way (a raycast returns
      // the FIRST hit, so nothing inside the short range moves).
      const reach = inst.groundedCache ? GROUND_RAY : FALL_RAY
      const ray = world.raycast([rec.currPos[0], rec.currPos[1], rec.currPos[2]], [0, -1, 0], reach * inst.body.height, ent.id, undefined, {
        excludeSensors: true, // ghosted pawns parked at mounts are not floors
      })
      grounded = ray !== null && ray.distance <= GROUNDED_DIST * inst.body.height
      // Metres of clear air below the body CENTRE, or Infinity past the probe.
      // The sole sits `capsuleHalf` under that, which is content's to subtract
      // if it cares — this stays the raw measurement.
      inst.groundDist = ray !== null ? ray.distance : Infinity
      inst.groundedCache = grounded
      inst.groundAge = inst.far ? GROUND_RECHECK : 0
    }
    // Auto step-up: the pawn briefly rises in front of the obstacle (over the
    // low floor), which would read as airborne → a jump pose. The STEP flag
    // pins it grounded so the gait + foot-plant IK run and it STEPS onto the
    // object (lead foot on top, trailing foot pushing off) instead.
    const stepping = (ent.animFlags & AnimFlags.STEP) !== 0 && !seated
    const airborne = !seated && !grounded && !stepping
    // Which movement module owns this tick, and what it declares it switches
    // off (rig/moves.ts). Everything below reads THIS instead of naming states.
    const mv = moveFrame(rig.moves ?? NO_MOVES, ent.animState)
    // THE STATE CLOCK (ADR 0106): which state, which before, how long since.
    // Every edge beat — an ignition, a thrust cut, a wall catch, a kick, a
    // peel — is a quarter-second thing that happens AT a change of state, and
    // this is the one honest driver for it. Kept here rather than derived in
    // content because the edge is the rig's to see: content gets a mode.
    if (ent.animState !== inst.curState) {
      inst.prevState = inst.curState
      inst.prevFlags = inst.curFlags
      inst.curState = ent.animState
      inst.stateT = 0
    } else {
      inst.stateT += dt
    }
    inst.curFlags = ent.animFlags
    // The speed the GAIT runs at. Horizontal for every body on the ground and
    // for a run along a wall; a move that runs UP one says so
    // (`MoveModule.gaitSpeed`), and with no such move this IS `speed`.
    const gaitSpeed = mv.active?.gaitSpeed?.(inst, vx, vy, vz) ?? speed
    // A low-|vy| WALL-RUN is not a hover — its pose owns the body below.
    inst.hoverTime = airborne && Math.abs(vy) < HOVER_VY && !mv.blocksHover ? inst.hoverTime + dt : 0
    // DECLARED first, inferred second. A body that says it is flying hovers from
    // the frame it says so — no 0.45 s of jump pose while the physics catches
    // up, and no walk cycle for the first few centimetres off the floor either,
    // since this also outranks `grounded` in the dispatch below. The timer stays
    // for anything that floats WITHOUT declaring it (a wisp, a lift-borne body),
    // which is the case it was written for.
    const hovering = ent.animState === AnimState.FLY || inst.hoverTime > HOVER_AFTER
    /**
     * A descent nothing pushed off into (ADR 0078) — a jetpack cut, a foot off
     * a ledge, a body dropped in.
     *
     * DECLARED, not inferred, for the same reason `hovering` above stopped
     * being inferred: a leap and a fall are the same downward velocity, so
     * there is nothing here to measure. A body that does not publish it still
     * gets the ordinary air pose, which is what every creature and every older
     * replica does.
     *
     * `airborne` still gates it: the sim publishes FALL off its own ground
     * test, and this one is the renderer's (a stepped-up body reads as
     * grounded here and would otherwise flash a dive on a kerb).
     */
    const falling = airborne && ent.animState === AnimState.FALL
    // Declared by the sim's swim branch (ADR 0105). The swim move keeps the
    // driver's hover off and leaves the body to the pawn's clips, so this is
    // what tells the pose-clip seam which lane it is in.
    const swimming = ent.animState === AnimState.SWIM
    // The jump's grounded gather (ADR 0083) — the sim says so, because the
    // physics cannot: a winding body and a standing one are identical to a
    // probe. Gated on !airborne like `falling`'s inverse, so a stale state on
    // a body already launched cannot hold the ground pose in the air.
    const winding = !airborne && ent.animState === AnimState.WIND
    // Landing absorb: a severity-graded, two-phase envelope played from the
    // touchdown clock. Severity (from impact |vy|) sets the DEPTH — a flat jump
    // lands light, a big drop lands hard (deep knee + hip fold + a hand plant
    // below). landF is the arms-catch / torso-absorb weight the gait & idle
    // poses read; hardLand drives the severity-only overlays (clamps the pop).
    if (inst.prevAirborne && !airborne && inst.prevVy < -SOFT_VY) {
      inst.land.sev = Math.min(1, (Math.abs(inst.prevVy) - SOFT_VY) / (HARD_VY - SOFT_VY))
      inst.land.clock = 0
    }
    inst.land.clock += dt
    const landEnv = landAbsorb(inst.land.clock) // −overshoot..1 (spring rebound past 0)
    const landF = landEnv * (0.5 + 0.5 * inst.land.sev)
    const hardLand = Math.max(0, landEnv) * inst.land.sev
    // Blink cycle (render-side randomness is fine — nothing sim-side).
    inst.nextBlink -= dt
    if (inst.nextBlink < -0.12) inst.nextBlink = 2 + Math.random() * 3.5
    const eyeSquash = inst.nextBlink < 0 ? 0.12 : 1

    // Movement decomposed in the BODY frame — the gait swings along travel,
    // so backpedaling reverses the cycle and strafing swings legs sideways.
    this.ctx.vB.set(0, 0, -1).applyQuaternion(this.ctx.qB) // facing (yaw only — pawn is rotation-locked)
    const faceX = this.ctx.vB.x // captured now — vB is scratch and gets reused below
    const faceZ = this.ctx.vB.z
    inst.faceX = faceX
    inst.faceZ = faceZ
    const yaw = Math.atan2(-this.ctx.vB.x, -this.ctx.vB.z)
    const fwdSpeed = vx * this.ctx.vB.x + vz * this.ctx.vB.z
    const latSpeed = vx * -this.ctx.vB.z + vz * this.ctx.vB.x // + = rightward travel
    // Banking into turns: wrap-aware yaw rate, softly smoothed.
    let dyaw = yaw - inst.prevYaw
    if (dyaw > Math.PI) dyaw -= Math.PI * 2
    if (dyaw < -Math.PI) dyaw += Math.PI * 2
    inst.prevYaw = yaw
    if (dt > 0) inst.yawRate = ease(inst.yawRate, dyaw / dt, dt, 10)
    // How far the LIVE travel heading has swung off the smoothed path — the
    // lead. Same angle convention as `yaw` above, so it adds to `yawRate`'s
    // contribution rather than fighting it.
    let pathLead = 0
    if (speed > PATH_MIN_SPEED && (inst.phx !== 0 || inst.phz !== 0)) {
      pathLead = Math.atan2(-vx / speed, -vz / speed) - Math.atan2(-inst.phx, -inst.phz)
      if (pathLead > Math.PI) pathLead -= Math.PI * 2
      if (pathLead < -Math.PI) pathLead += Math.PI * 2
    }
    inst.pathLead = pathLead

    // Recoil: a new shot on the wielded weapon kicks a brief upper-body
    // reaction that recovers. A gun that names its fire action
    // (WieldSpec.fireAction) is read off the REPLICATED action seq lane, so a
    // teammate's gun kicks their body too; the holder sees identical timing
    // (triggerAnim lands the same sim tick shotTick does). The script-state
    // fallback below is the old holder-only read, kept for guns that don't.
    const wieldedGun = this.wieldedByOwner.get(ent.owner)
    const fireAction = wieldedGun?.def.wieldable?.fireAction
    if (wieldedGun && fireAction !== undefined) {
      const seq = wieldedGun.animActionSeq
      if (inst.recoilGunId !== wieldedGun.id || inst.recoilSeqSeen < 0) {
        // First sighting of THIS gun (join, swap): record, never replay.
        inst.recoilGunId = wieldedGun.id
        inst.recoilSeqSeen = seq
      } else if (seq !== inst.recoilSeqSeen) {
        // One value rides one bump — a reload announce must not kick.
        if (wieldedGun.animAction === fireAction) inst.recoilT = 0
        inst.recoilSeqSeen = seq
      }
    } else {
      inst.recoilGunId = -1
      inst.recoilSeqSeen = -1
      const shotTick = weaponStateOf(wieldedGun).shotTick ?? 0
      if (shotTick > inst.recoilSeen) inst.recoilT = 0
      inst.recoilSeen = shotTick
    }

    // First-person viewmodel sway (VM_* in rig/tuning.ts): computed ONCE here
    // — `viewmodelWeapon` runs twice a frame (lead + support passes) and an
    // ease there would double-integrate. Camera-space offsets, read-only
    // after; only the pawn the camera is inside pays for it. Lag signs are a
    // feel call (drift-roll precedent) — confirm live.
    if (this.fp?.entity === ent.id) {
      const vs = inst.vmSway
      let pitchRate = dt > 0 ? (ent.aimPitch - vs.prevPitch) / dt : 0
      // Stale-frame guard: entering FP after a while divides an old delta by
      // one frame's dt — clamp instead of spiking the gun across the screen.
      if (pitchRate > VM_PITCH_RATE_MAX) pitchRate = VM_PITCH_RATE_MAX
      else if (pitchRate < -VM_PITCH_RATE_MAX) pitchRate = -VM_PITCH_RATE_MAX
      vs.prevPitch = ent.aimPitch
      vs.lagYaw = ease(vs.lagYaw, inst.yawRate, dt, VM_LAG_EASE)
      vs.lagPitch = ease(vs.lagPitch, pitchRate, dt, VM_LAG_EASE)
      const calm = 1 - VM_AIM_CALM * inst.aimBlend
      vs.clock += dt * (VM_BOB_RATE + Math.min(speed, 11) * VM_BOB_RATE_SPEED)
      const amp = (VM_BOB_IDLE + Math.min(1, speed / 7) * VM_BOB_WALK) * calm
      const lagX = Math.max(-VM_LAG_MAX, Math.min(VM_LAG_MAX, -vs.lagYaw * VM_LAG_YAW)) * calm
      const lagY = Math.max(-VM_LAG_MAX, Math.min(VM_LAG_MAX, -vs.lagPitch * VM_LAG_PITCH)) * calm
      vs.x = lagX + Math.sin(vs.clock) * amp
      vs.y = lagY + Math.sin(vs.clock * 2) * amp * 0.6
      vs.rotYaw = Math.max(-VM_ROT_MAX, Math.min(VM_ROT_MAX, -vs.lagYaw * VM_ROT_LAG)) * calm
      vs.rotPitch = Math.max(-VM_ROT_MAX, Math.min(VM_ROT_MAX, -vs.lagPitch * VM_ROT_LAG)) * calm
    } else if (inst.vmSway.x !== 0 || inst.vmSway.y !== 0) {
      // Out of FP: zero the result so a later re-entry starts from rest
      // (state eases from live rates; the RESULT must not be stale).
      inst.vmSway.x = inst.vmSway.y = inst.vmSway.rotYaw = inst.vmSway.rotPitch = 0
      inst.vmSway.lagYaw = inst.vmSway.lagPitch = 0
      inst.vmSway.prevPitch = ent.aimPitch
    }
    if (inst.recoilT >= 0) {
      inst.recoilT += dt / RECOIL_TIME
      if (inst.recoilT >= 1) inst.recoilT = -1
    }
    // The kick, sampled off the measured envelopes (rig/tuning.ts) rather than
    // decayed linearly: the arms peak on the shot tick and recover THROUGH rest
    // into a small undershoot, while the head lags and never crosses it. Two
    // curves because they are two different motions, not one scaled twice.
    const recoilU = inst.recoilT >= 0 ? inst.recoilT : -1
    const recoilA = recoilU >= 0 ? recoilEnv(RECOIL_ENV, recoilU) : 0 // arms (signed)
    const recoilH = recoilU >= 0 ? recoilEnv(RECOIL_HEAD_ENV, recoilU) : 0 // head/chest
    // How much of it THIS weapon puts into the body. The tables were measured
    // off a heavy pistol; a carbine round moves a braced shooter less, and a
    // full-auto weapon re-triggering every six ticks would otherwise hold the
    // body at a pistol's full absorb continuously.
    const recoilScale = wieldedGun?.def.wieldable?.recoilAbsorb ?? 1

    // Gait speed anchors: this def's own walk/run references when it declares
    // them (a zombie whose chase IS its run), the player calibration otherwise.
    // Byte-identical for every def that omits `gait` — the goldens' pawn among
    // them — because the fallbacks ARE the old constants.
    const gWalk = rig.gait?.walk ?? WALK_REF
    const gRun = rig.gait?.run ?? RUN_REF
    const runFrac = Math.min(Math.max((gaitSpeed - gWalk) / (gRun - gWalk), 0), 1)
    // Sprint punch above the run reference (7→11): extra lean/arm/stride.
    const sprintFrac = Math.min(Math.max((gaitSpeed - gRun) / (SPRINT_REF - gRun), 0), 1)
    // Momentum: the FELT acceleration (eased) leans the torso into a start and
    // rocks it back on a stop; a hard deceleration plants a decaying settle
    // (knee absorb) so pulling up from a sprint reads with weight.
    // Clamp the felt-acceleration spike so a residual velocity wobble (or a
    // snapshot-cadence step divided by a render-frame dt) can't jerk the
    // momentum lean. VEL_ACCEL_CLAMP huge → unclamped (rollback).
    const rawAccel = dt > 0 ? (speed - inst.prevSpeed) / dt : 0
    const felt = Math.max(-VEL_ACCEL_CLAMP, Math.min(VEL_ACCEL_CLAMP, rawAccel))
    inst.prevSpeed = speed
    inst.accel = ease(inst.accel, felt, dt, ACCEL_EASE)
    // The vertical twin (ADR 0081). `accel` above is the change in HORIZONTAL
    // speed and says nothing about a thruster — the whole event is on the
    // other axis. Same clamp and the same ease, so a pose reading both gets
    // one coherent momentum sense rather than two differently-tuned ones.
    // `prevVy` is the landing detector's and is written at the END of the
    // frame, so it still holds LAST frame's value here — shared rather than
    // copied, and read-only from this line.
    const rawAccelY = dt > 0 ? (vy - inst.prevVy) / dt : 0
    inst.accelY = ease(
      inst.accelY,
      Math.max(-VEL_ACCEL_CLAMP, Math.min(VEL_ACCEL_CLAMP, rawAccelY)),
      dt,
      ACCEL_EASE,
    )
    // THE SETTLE IS AN ENVELOPE (ADR 0112): in over SETTLE_IN, held at full
    // depth for as long as the deceleration lasts, then the linear tail. It
    // used to land at 1 on the frame it fired — a whole body dropping 30–43 mm
    // in a sixtieth of a second, the first of the three pops a hard stop made.
    inst.settleT += dt
    if (-inst.accel > SETTLE_DECEL) {
      inst.settleT = inst.settleT > SETTLE_IN + SETTLE_TIME ? 0 : Math.min(inst.settleT, SETTLE_IN)
    }
    inst.settle =
      inst.settleT < SETTLE_IN ? smoothstep(inst.settleT / SETTLE_IN)
      : Math.max(0, 1 - (inst.settleT - SETTLE_IN) / SETTLE_TIME)
    // THE SKID AND THE PIVOT (ADR 0108) — two fired reactions, on their own
    // clocks like the landing, for the two things a body does at speed that a
    // weight cannot describe: pulling up hard, and cutting hard. Both are
    // graded by what the body was DOING, not by the frame they register on —
    // this sim sheds 40% of its speed per tick, so by the frame a stop is
    // felt the speed is already gone, and the peak is what remembers it.
    inst.speedPeak = Math.max(speed, inst.speedPeak - SKID_PEAK_DECAY * dt)
    const canBeat = !seated && !airborne && !hovering && !mv.active
    // A pivot is an EDGE on the lead: the live heading swinging past the
    // threshold, once, with a refractory so a long curve is one pivot and not
    // a train of them. It outranks a skid fired in the same beat — a reversal
    // dips through zero speed on its way round, and that dip is the plant the
    // pivot already draws.
    const leadAbs = Math.abs(pathLead)
    if (canBeat && speed > PIVOT_MIN_SPEED && leadAbs > PIVOT_ANGLE && inst.pivot.clock > PIVOT_REFRACTORY) {
      inst.pivot.clock = 0
      inst.pivot.sev = Math.min(1, (leadAbs - PIVOT_ANGLE) / (PIVOT_FULL_ANGLE - PIVOT_ANGLE))
      inst.pivot.dir = pathLead > 0 ? 1 : -1
      inst.skid.clock = 99
    }
    if (
      canBeat && felt < -SKID_DECEL && inst.speedPeak > SKID_MIN_SPEED &&
      speed < inst.speedPeak * SKID_STOP_FRAC && inst.skid.clock > SKID_REFRACTORY && inst.pivot.clock > PIVOT_REFRACTORY
    ) {
      inst.skid.clock = 0
      inst.skid.sev = Math.min(1, (inst.speedPeak - SKID_MIN_SPEED) / (SKID_FULL_SPEED - SKID_MIN_SPEED))
      // Which foot is out front at the plant: the gait's own phase says.
      inst.skid.dir = Math.sin(inst.phase) >= 0 ? 1 : -1
    }
    inst.skid.clock += dt
    inst.pivot.clock += dt
    // Crouch weight from the replicated intent — grounded stances only; a
    // jump or takeoff unfolds it.
    const wantCrouch = (ent.animFlags & AnimFlags.CROUCH) !== 0 && !seated && !airborne && !hovering
    inst.crouch = ease(inst.crouch, wantCrouch ? 1 : 0, dt, 10)
    // …and the STAGGER window, eased here for the reason the crouch is: the
    // flag is replicated intent and the shape of the transition is the
    // renderer's, and content can derive neither. ASYMMETRIC on purpose — a
    // hit arrives, so the posture drops onto the body with it; recovering is
    // something the body does, so it straightens back up over its own time.
    const wantStagger = (ent.animFlags & AnimFlags.STAGGER) !== 0 && !seated
    inst.stagger = ease(inst.stagger, wantStagger ? 1 : 0, dt, wantStagger ? STAGGER_POSE_IN : STAGGER_POSE_OUT)
    const cr = inst.crouch
    // Aim-stance weight (replicated intent) — used by the pose overlay below
    // and the wield arm IK, eased here so both agree.
    inst.aimBlend = ease(inst.aimBlend, (ent.animFlags & AnimFlags.AIM) !== 0 ? 1 : 0, dt, 10)
    // …and the SEAT weight, which is the aim minus the one thing that takes a
    // shouldered weapon off the shoulder. The stance (blade, cheek) stays: you
    // do not un-blade to change a magazine, you just bring the gun down.
    // Holder-view like the recoil above — a remote replica's script never ticks
    // the countdown, so it keeps the weapon mounted through the swap.
    // RELOADING, off the weapon's own REPLICATED flag where it names one
    // (`WieldSpec.reloadFlag`, ADR 0031) and off the holder's script countdown
    // where it does not. The flag is the one that works on a teammate: script
    // state never rides the wire, so before this a remote reload was a sound
    // with the weapon still welded to the shoulder and the off hand still on
    // the magwell.
    const reloadFlag = wieldedGun?.def.wieldable?.reloadFlag
    const reloading =
      reloadFlag !== undefined
        ? (wieldedGun!.animFlags & reloadFlag) !== 0
        : (weaponStateOf(wieldedGun).reload ?? 0) > 0
    // ASYMMETRIC, and the asymmetry is the movement: a hand LETS GO fast and
    // COMES BACK slowly. Eased in at RELOAD_BLEND_EASE the off hand is off the
    // weapon before the weapon has left the shoulder, which is the order it
    // happens in; eased out at RELOAD_RETURN_EASE it travels back from the
    // magwell to the grip over about a quarter-second instead of snapping.
    if (reloading && inst.reloadT > 0.2 && inst.reloadBlend < 0.5) inst.reloadT = 0
    inst.reloadT += dt
    inst.reloadBlend = ease(
      inst.reloadBlend, reloading ? 1 : 0, dt,
      reloading ? RELOAD_BLEND_EASE : RELOAD_RETURN_EASE,
    )
    if (inst.reloadBlend < 1e-4) inst.reloadBlend = 0
    // THE SWING WINDOW (`WieldSpec.swingFlag`, ADR 0074) — the same replicated
    // -flag trick a third time, for the melee case the other two cannot cover.
    //
    // SYMMETRIC where the reload's ease is deliberately not: a hand letting go
    // and coming back are different movements, but a swing simply is or is not
    // happening, and the clip's own tail is what softens the exit. Fast enough
    // (SWING_BLEND_EASE) that the body is already committed by the strike —
    // measured, the light attack strikes 0.23 s in, so anything slower would
    // land the hit before the torso had turned.
    const swingFlag = wieldedGun?.def.wieldable?.swingFlag
    const swinging =
      swingFlag !== undefined && wieldedGun !== undefined && (wieldedGun.animFlags & swingFlag) !== 0
    // The rising edge restarts the clock. Gated on the WEIGHT rather than on
    // the flag's own edge so a combo's second hit — which raises the flag again
    // while the first is still easing out — is a fresh envelope, exactly as the
    // reload's guard does it.
    if (swinging && inst.swingT > 0.1 && inst.swingBlend < 0.5) inst.swingT = 0
    inst.swingT += dt
    inst.swingBlend = ease(inst.swingBlend, swinging ? 1 : 0, dt, SWING_BLEND_EASE)
    if (inst.swingBlend < 1e-4) inst.swingBlend = 0
    // …and the STATE the window sits inside: a weapon that declares a swing is
    // a weapon whose holder should be STANDING like they are holding it. Rides
    // `wieldBlend` rather than easing separately, so drawing and stowing carry
    // the stance in and out with the weapon and there is no second clock.
    inst.meleeBlend = swingFlag !== undefined ? inst.wieldBlend : 0
    // WHICH stance — live while anything is up, latched while a swing eases
    // out. The weapon drops its flags on the tick the arc ends and the weight
    // takes a few more frames, so a live read would call the follow-through
    // "some other swing" for exactly the frames it is being drawn.
    const mask = wieldedGun?.def.wieldable?.stanceMask ?? 0
    if (mask !== 0 && (swinging || inst.swingBlend === 0)) {
      inst.meleeStance = (wieldedGun!.animFlags & mask) >>> 0
    } else if (mask === 0) inst.meleeStance = 0
    // POINT-SHOOTING, the same replicated-flag trick. Eased slower than the
    // weapon's own raise (its HIP_EASE snaps up in ~8 ticks): the gun flicks up
    // and the BODY leans in behind it, which is the order it happens in.
    const pointFlag = wieldedGun?.def.wieldable?.pointFlag
    const pointing =
      pointFlag !== undefined && wieldedGun !== undefined &&
      (wieldedGun.animFlags & pointFlag) !== 0 && (ent.animFlags & AnimFlags.AIM) === 0
    inst.pointBlend = ease(inst.pointBlend, pointing ? 1 : 0, dt, 8)
    if (inst.pointBlend < 1e-4) inst.pointBlend = 0
    // THE RAISE IS A SPRING, not a lerp (docs/weapon-hold.md, "still owed").
    // A weapon eased into the shoulder arrives and stops, which is what a
    // weightless thing does; a real one comes up a shade past its seat and
    // settles back into it. Under-damped by design — MOUNT_DAMP against
    // MOUNT_SPRING is ζ ≈ 0.68, one visible overshoot of ~7% and gone.
    //
    // Settling is only meaningful on the way UP. Coming down (aim released, or
    // a reload taking the weapon off the shoulder) is a controlled movement,
    // not a release, so it keeps the old ease and cannot bounce below zero.
    const mountTarget = (ent.animFlags & AnimFlags.AIM) !== 0 ? 1 - inst.reloadBlend : 0
    // `|| mountVel > 0` is what makes the overshoot exist at all. Branching on
    // the instantaneous comparison alone hands the weight to the ease on the
    // very frame it crosses the seat — which zeroes the velocity and caps the
    // travel at one step, measured at 0.2% instead of the ~6% intended.
    if (mountTarget >= inst.mountBlend || inst.mountVel > 0) {
      inst.mountVel += (mountTarget - inst.mountBlend) * MOUNT_SPRING * dt
      inst.mountVel -= inst.mountVel * Math.min(1, MOUNT_DAMP * dt)
      inst.mountBlend = Math.min(MOUNT_OVERSHOOT_MAX, inst.mountBlend + inst.mountVel * dt)
    } else {
      // Coming DOWN — off the shoulder for a reload, or the aim released — and
      // also the last of the overshoot easing back onto the seat. Both are
      // controlled movements rather than releases, so neither should ring.
      inst.mountBlend = ease(inst.mountBlend, mountTarget, dt, 10)
      inst.mountVel = 0
    }
    if (inst.mountBlend < 1e-4) inst.mountBlend = 0
    // Weapon inertia: ease a shadow of the aim direction and hand the mount
    // the miss. Seeded on first sight so a spawn does not start with the gun
    // swung 180° behind the character, and yaw-unwrapped so crossing ±π reads
    // as a turn rather than a whip all the way round the other way.
    if (!inst.mountLagSeen) {
      inst.mountLagY = yaw
      inst.mountLagX = ent.aimPitch
      inst.mountLagSeen = true
    }
    let dY = yaw - inst.mountLagY
    if (dY > Math.PI) dY -= Math.PI * 2
    else if (dY < -Math.PI) dY += Math.PI * 2
    inst.mountLagY = ease(inst.mountLagY, inst.mountLagY + dY, dt, MOUNT_LAG_EASE)
    // …and wrapped back into (−π, π]. Without this the shadow ACCUMULATES —
    // it followed a spinning character to 4.7 rad and climbing — and the
    // single-wrap correction above only survives while the two stay within one
    // turn of each other. Caught in the studio on the turnaround beat.
    if (inst.mountLagY > Math.PI) inst.mountLagY -= Math.PI * 2
    else if (inst.mountLagY <= -Math.PI) inst.mountLagY += Math.PI * 2
    inst.mountLagX = ease(inst.mountLagX, ent.aimPitch, dt, MOUNT_LAG_EASE)
    // Hang/mantle/vault: the catch snaps in (dt·16 — it IS a catch), lets
    // go soft. The vault runs on its own short clock; the mantle's beats
    // (pull → over → plant) key off body height vs the remembered lip.
    // RAGDOLL (schizo ADR 0027): the doll owns the whole body. The blend below
    // reads every DollTrack at the eased ragBlend weight (pelvis included —
    // the root rotation IS the tumble); FK, IK and the arm passes sit out.
    const ragdolling = ent.animState === AnimState.RAGDOLL
    inst.ragBlend = ease(inst.ragBlend, ragdolling ? 1 : 0, dt, ragdolling ? 12 : 5)
    // A move that owns the body owns the overlay, action, plant and reach
    // exclusions too — THE single gate they all consult, now declared by the
    // module rather than listed here (rig/moves.ts, ADR 0005).
    const climbing = mv.ownsBody
    inst.climbBlend = ease(inst.climbBlend, climbing ? 1 : 0, dt, climbing ? 16 : 8)
    // Every registered module updates EVERY frame, active or not — blends have
    // to decay after exit, which is the bug the old hand-written call list kept
    // reintroducing.
    for (const m of rig.moves ?? NO_MOVES) {
      m.update?.(inst, ent, dt, this.ctx, m === mv.active)
    }
    // Hard-landing hand-plant weight: the near hand posts on the ground on a
    // heavy touchdown (superhero absorb), easing in on the compress and
    // releasing through the first half of the recover (the hand pushes off).
    // Free hands only — a wield/carry owns the arm (last frame's blend is fine).
    const wantPlant =
      inst.land.sev >= LAND_HAND_SEV &&
      inst.land.clock < LAND_COMPRESS + LAND_RECOVER * 0.5 &&
      !airborne && !hovering && !climbing &&
      inst.wieldBlend < 0.1 && inst.carryBlend < 0.1
    inst.land.plantBlend = ease(inst.land.plantBlend, wantPlant ? 1 : 0, dt, 14)
    decayReach(inst, dt, airborne, climbing)
    // Triggered one-shot: the authority bumps animActionSeq when it fires an
    // action; latch the change and start our own clock. Every replica plays it
    // derived from the id — no bone data on the wire, drop-tolerant. The
    // flinch block is intercepted here: it drives the overlay
    // below, not a clip, so a hit never cancels a playing emote.
    if (ent.animActionSeq !== inst.action.seen) {
      inst.action.seen = ent.animActionSeq
      const fl = decodeFlinch(ent.animAction)
      if (fl) {
        inst.flinch.oct = fl.octant
        inst.flinch.zone = fl.zone
        inst.flinch.t = 0
        inst.flinch.glanceT = 0
      } else {
        inst.action.id = ent.animAction
        inst.action.t = 0
      }
    }
    if (inst.flinch.t >= 0) {
      inst.flinch.t += dt / FLINCH_TIME
      if (inst.flinch.t >= 1) inst.flinch.t = -1
    }
    const flinchK = inst.flinch.t >= 0 ? 1 - inst.flinch.t : 0 // sharp jerk, linear recover
    // The threat glance (R4): a sin-bell on its own longer clock — peaks
    // once the physical jerk is releasing. Doll rigs only; since ADR 0073 the
    // FK flinch carries a share of the head-turn too (FLINCH_DOLL_SNAP), and
    // the two reinforce — same sign, and this one's bell is near zero exactly
    // where the flinch's share is largest.
    if (inst.flinch.glanceT >= 0) {
      inst.flinch.glanceT += dt / GLANCE_TIME
      if (inst.flinch.glanceT >= 1) inst.flinch.glanceT = -1
    }
    const glanceK =
      rig.doll !== undefined && inst.flinch.glanceT >= 0 ? Math.sin(Math.PI * inst.flinch.glanceT) : 0
    // Gait: relaxed WALK → driving RUN by speed, then folded toward the crouch.
    const tune = mixTuning(mixTuning(GAIT_WALK, GAIT_RUN, runFrac, GAIT_MIX_A), GAIT_CROUCH, cr, GAIT_MIX_B)
    // Stride length scales with leg length, so a long-legged pawn covers more
    // ground per cycle (its legs don't cycle frantically) and a short one takes
    // proportionally shorter steps (no moon-walk glide).
    // …and the stride length scales with LEG length (ADR 0007), so a
    // long-legged pawn covers more ground per cycle instead of cycling its
    // legs frantically, and a short one takes proportionally shorter steps
    // instead of moon-walking. Mirrors the sim's DRIVE_STRIDE, which takes
    // the same factor — the drawn gait and the doll's must agree.
    // An AUTHORED gait declares its own metres-per-cycle, because the clip's
    // feet travel a fixed distance and the phase has to advance at exactly the
    // rate that keeps them on the ground (`GaitClipSource.stride`). Only the
    // WALK term is substituted: the clip fades out as a run builds, so the run
    // end of the lerp stays the generator's.
    //
    // With no `poseClip` the two terms fold back to
    // `(STRIDE_WALK + runFrac * (STRIDE_RUN - STRIDE_WALK)) * tune.strideScale`
    // exactly — the same multiplication in the same order, so the goldens
    // cannot move.
    //
    // Two spellings of the same algebra, and the split is NOT tidiness: IEEE
    // multiplication is not associative, so folding `tune.strideScale` inside
    // the lerp rounds differently in the last bits. The goldens caught exactly
    // that on the first attempt. The no-clip branch is therefore the original
    // expression, character for character.
    let stride: number
    if (rig.poseClip?.stride !== undefined) {
      // Content returns the metres-per-cycle for THIS blend point, so the rig
      // does no lerp of its own — a walk clip and a run clip cover different
      // ground and only content knows which pair this body is between.
      stride = rig.poseClip.stride!(ent.id, runFrac) *
        (1 + sprintFrac * SPRINT_STRIDE) * inst.body.leg * inst.sig.stride
    } else {
      stride =
        (STRIDE_WALK + runFrac * (STRIDE_RUN - STRIDE_WALK)) *
        (1 + sprintFrac * SPRINT_STRIDE) * tune.strideScale * inst.body.leg * inst.sig.stride
    }
    inst.phase += (gaitSpeed * dt * Math.PI * 2) / stride
    inst.idle += dt
    // Idle breaks: while genuinely idle, count down to an occasional larger
    // shift, play it over its duration, then reschedule. Moving cancels it.
    const canIdle = speed < 0.25 && !seated && !airborne && !hovering && inst.climbBlend < 0.02 && !mv.ownsBody
    const reschedule = (): number => IDLE_BREAK_MIN + Math.random() * (IDLE_BREAK_MAX - IDLE_BREAK_MIN)
    if (!canIdle) {
      inst.idleBreak.t = -1 // moving / not idle — hold a fresh countdown for next time
      if (inst.idleBreak.next <= 0) inst.idleBreak.next = reschedule()
    } else if (inst.idleBreak.t >= 0) {
      inst.idleBreak.t += dt / IDLE_BREAK_DUR // playing a break
      if (inst.idleBreak.t >= 1) {
        inst.idleBreak.t = -1
        inst.idleBreak.next = reschedule()
      }
    } else {
      inst.idleBreak.next -= dt // waiting for the next break
      if (inst.idleBreak.next <= 0) {
        inst.idleBreak.t = 0
        inst.idleBreak.kind = Math.floor(Math.random() * 3) // render-side rng is fine
      }
    }
    const swing = Math.min(gaitSpeed / gRun, 1.25) * SWING_MAX * tune.swingScale
    const swingN = Math.min(swing / SWING_MAX, 1)
    const fwdFrac = speed > 0.01 ? fwdSpeed / speed : 1
    const latFrac = speed > 0.01 ? latSpeed / speed : 0

    // Launch burst: full-body extension in the first beats of a jump. The
    // stride lead comes from where the legs VISIBLY are (pose continuity —
    // no mid-air scissor snap); a dominant-lateral jump leads with the leg
    // on the travel side instead.
    if (!inst.prevAirborne && airborne && vy > 1.5) {
      inst.launchTimer = LAUNCH_DUR
      inst.leadLeft =
        Math.abs(latFrac) > Math.abs(fwdFrac)
          ? latFrac < 0
          : (inst.angles.thighL?.x ?? 0) >= (inst.angles.thighR?.x ?? 0)
    }
    inst.launchTimer = Math.max(0, inst.launchTimer - dt)
    const launchF = inst.launchTimer / LAUNCH_DUR
    inst.prevAirborne = airborne
    inst.prevVy = vy

    // Per-bone local rotation targets (YXZ euler). The driver owns the
    // bone-name contract; unknown bones (face…) just follow their parent.
    let swayX = 0 // idle weight-shift: pelvis translates laterally at the root
    let breathSquash = 1
    const t: Record<string, Partial<Euler3>> = {}
    // Reactive roll (the realized yaw rate) PLUS anticipatory roll (the path
    // lead). The second term is what makes the body commit into a curve
    // instead of reporting one that already happened.
    const bank =
      Math.max(-0.35, Math.min(0.35, inst.yawRate * BANK + pathLead * BANK_LEAD)) *
      Math.min(1, speed / WALK_REF)
    // Not standing until the idle says so — every branch below that is not the
    // standing idle leaves it cleared, so `stance` means what its doc says and a
    // body settling out of a vault or a seat gets a fresh transfer rather than
    // resuming a stale one.
    inst.stance = 0
    // …and how far it has SETTLED onto one (ADR 0112): the held weight shift
    // eases in from square over the first half-second of standing, and is
    // dropped the moment the body does anything else — a walk starts from
    // wherever the pelvis is, and the gait's own sway takes over.
    const standing =
      !ragdolling && !seated && !mv.ownsBody && !mv.active?.overGait && !hovering && !airborne && speed <= 0.25
    inst.stanceIn = ease(inst.stanceIn, standing ? 1 : 0, dt, standing ? STANCE_IN_EASE : 20)
    if (ragdolling) {
      // The write-out blend owns every TRACKED bone. The rest (neck, hands,
      // plus whatever the doll has no part for) get an explicit LIMP target
      // here — without one they receive no target at all, and the easing loop
      // below only walks bones present in `t`, so they held their last
      // pre-crash angle for the entire tumble (measured: an ankle frozen at
      // exactly 10.124° across 280 ticks while its knee swung to 111°).
      // Built once per instance; doll-tracked bones are skipped, so adding a
      // doll part retires its entry automatically.
      applyPose(t, inst.limp ?? (inst.limp = buildRagdollLimp(rig.bones, rig.doll)))
    } else if (seated) {
      // The seat's posture tag (default 'chair') picks the sitting pose — an
      // upright chair vs a ledge sit. Posture is an OPEN string (engine
      // holds no posture knowledge); an unknown tag falls back to the default sit.
      const seatPose = POSTURE_POSES[(seat!.posture ?? 'chair') as PostureName] ?? SEATED_POSE
      applyPose(t, seatPose)
    } else if (mv.ownsBody) {
      mv.active!.targets?.(t, inst, ent)
    } else if (mv.active?.overGait) {
      // The run gait keeps PUMPING (real speed along the face drives it)
      // inside the whole-skeleton root tilt applied at mRoot below; the move
      // shapes the body onto the face over it.
      gaitTargets(t, tune, inst.phase, swing, swingN, fwdFrac, latFrac, runFrac, sprintFrac, landF, bank, inst.sig)
    } else if (hovering) {
      applyPose(t, HOVER_POSE)
      t.chest!.z = bank
    } else if (airborne) {
      airTargets(t, inst, vy, speed, fwdFrac, latFrac, launchF, bank)
    } else if (speed > 0.25) {
      gaitTargets(t, tune, inst.phase, swing, swingN, fwdFrac, latFrac, runFrac, sprintFrac, landF, bank, inst.sig)
    } else {
      const idle = idleTargets(t, inst, landF, inst.stanceIn)
      swayX = idle.swayX
      breathSquash = idle.breathSquash
      inst.stance = idle.stance
    }

    // AUTHORED POSE — content's clips, blended OVER whatever the state dispatch
    // just wrote, never instead of it. Over rather than instead is what keeps
    // everything downstream working: these are the same euler targets the
    // overlays, the action lane, the foot IK and the doll blend all read, so a
    // clip-driven body can still flinch, swing, plant and be knocked down.
    //
    // ONE call site, after the chain rather than inside its branches. Content
    // sees the composed pose and decides for itself which state it is in, which
    // is what stops this file needing a new hook every time content reaches for
    // another clip. A move that OWNS the body (vault, hang, mantle, wallrun)
    // and a seat both sit it out — they have already claimed the pose, and a
    // clip layered over a mantle would fight the thing carrying the body.
    //
    // A move that KEEPS THE BOB is a body running while airborne — the
    // wallrun — and content is told it is on the ground, because that is the
    // gait it keeps (ADR 0091). Told `'air'`, the pawn's clips laid the jump's
    // legs over the run at 0.9 authority and the body glided along the face
    // with its legs frozen on the fall hold.
    // A CLIP-ONLY BONE HAS AN OWNER EVERY FRAME (ADR 0113). The write-out
    // eases only the bones present in `t`, and the neck is written by nothing
    // above — only by a clip. When the clip stood down (a weapon coming up,
    // a stop into the authored idle, which leaves the neck alone) the neck
    // FROZE at the clip's last angle: measured 6.7° of neck held through a
    // whole rifle hold, which put the eye 2 cm off the sight line. Given a
    // rest target here, a clip blends it away and its absence brings it home.
    if (!ragdolling && !seated && rig.bones.neck !== undefined && t.neck === undefined) t.neck = {}
    if (rig.poseClip !== undefined && !mv.ownsBody && !seated) {
      rig.poseClip.apply(t, poseClipCtx(inst, ent.id, ent.animFlags, gaitSpeed, fwdFrac, latFrac, runFrac, airborne && !mv.keepsBob, hovering, falling, winding, swimming, vy))
    }
    // …and the SEAT's own lane, over the posture pose the dispatch just wrote
    // (`PoseClipSource.seated`). A seat switches every other pass off because
    // a pinned body's drivers all describe the vehicle rather than the person
    // — which is right for a truck driver's hand on a wheel and wrong for a
    // machine somebody drives with their arms. Optional and additive: with no
    // `seated` on the source this is exactly the static posture it always was.
    if (seated && rig.poseClip?.seated !== undefined) {
      rig.poseClip.seated(t, poseClipCtx(inst, ent.id, ent.animFlags, gaitSpeed, fwdFrac, latFrac, runFrac, false, false, false, false, false, vy, seat!.posture ?? 'chair'))
    }
    // …and a move that composes OVER the gait shapes the body after the
    // authored gait too: its press-in and eversion are offsets on the stride,
    // and a clip lerping the legs toward its own frame would scale them away
    // if they were written first. With no `poseClip` this is the order it
    // always was.
    if (mv.active?.overGait && !ragdolling && !seated && !mv.ownsBody) mv.active.targets?.(t, inst, ent)

    // The airborne reach/gaze telegraph (states/air.ts) — no whole-body
    // state may own the pose (hanging owns the hands, the tilt owns a run).
    if (airborne && !climbing && !mv.active) {
      reachOverlay(this.ctx, world, t, inst, ent.id, faceX, faceZ, vx, vy, vz, dt)
    }

    // Body-language overlays (rig/overlays.ts), layered in fixed order — the
    // gates HERE are the cross-state contract: what folds under crouch, what
    // a hang/vault owns, whose hands are busy. Change a gate consciously.
    if (cr > 0.01) crouchOverlay(t, inst, cr, swingN)
    if (!seated && !airborne && !hovering && !climbing) {
      momentumOverlay(t, inst, cr, fwdFrac, latFrac)
    }
    if (hardLand > 0.001 && !seated && !airborne && !hovering && !climbing) {
      hardLandOverlay(t, hardLand)
    }
    if (recoilU >= 0 && !seated && !climbing) recoilOverlay(t, recoilH * recoilScale)
    // Flinch runs even airborne (you CAN be shot mid-jump) — only a seat or a
    // climb owns the torso harder than a hit does. A doll rig takes the
    // PHYSICAL flinch and keeps a SEASONING of this one (FLINCH_DOLL_SNAP):
    // direction is the half tone cannot carry (ADR 0073).
    const snapK = rig.doll !== undefined ? flinchK * FLINCH_DOLL_SNAP : flinchK
    if (snapK > 0.001 && !seated && !climbing) flinchOverlay(t, inst.flinch, snapK)
    if (glanceK > 0.001 && !seated && !climbing) threatGlanceOverlay(t, inst.flinch, glanceK)
    // Air poses own the head; a hanging head stays on the player's look.
    if ((!airborne && !hovering) || mv.keepsAim) aimPitchOverlay(t, ent.aimPitch)
    if (inst.aimBlend > 0.01 && !seated && !airborne && !hovering) {
      // The STANCE belongs to what is in the hands (WieldMount): a long gun
      // blades the other way from a pistol and welds a cheek to its comb.
      const mount = wieldedGun?.def.wieldable?.mount
      aimStanceOverlay(t, inst.aimBlend, ent.aimPitch, mount?.blade, mount?.weldPitch, mount?.weldRoll)
    }
    // …and the point-shoot's, which is the same slot for the opposite pose: the
    // aim stance above runs when the sights are up, this when they are not and
    // the trigger is down. They cannot both be on (the flag is gated on the aim
    // being off), so there is no order to get wrong between them.
    if (inst.pointBlend > 0.01 && !seated && !airborne && !hovering) {
      pointStanceOverlay(t, inst.pointBlend, wieldedGun?.def.wieldable?.mount?.blade)
    }
    if (inst.touch.avoid > 0.01 && !seated && !airborne && !hovering) wallAvoidOverlay(t, inst)
    if (
      (inst.brace.blend > 0.01 || inst.brace.hit > 0.01) &&
      !seated && !airborne && !hovering && !climbing
    ) {
      wallBraceOverlay(t, inst, cr)
    }

    // Action overlay: an emote/one-shot writes bone targets OVER the active
    // Hands relax as the BASE, before actions: the relax pass REPLACES the
    // four hand-bone targets wholesale, so it must not run after an action
    // that posed them (a clip's hand/finger keys were silently stomped —
    // "why can't I rotate the hand while waving"). Holds (carry/wield/beam)
    // still override in post-IK — a one-time grip must not linger.
    this.handTargets(t, 'L', HAND_RELAX)
    this.handTargets(t, 'R', HAND_RELAX)

    // pose (wave while walking — the legs keep striding). Grounded normal
    // stances only; a hang/vault/seat/air pose owns the whole body, so an
    // action in progress is cancelled if the state leaves normal locomotion.
    if (inst.action.t >= 0) {
      // The DEF's own actions first: the id space is per-def, and a rigged
      // creature that names its swipe `1` would otherwise get the stock WAVE.
      const def = rig.actions?.[inst.action.id] ?? ACTIONS[inst.action.id]
      const canAct = def !== undefined && !seated && !climbing && !airborne && !hovering
      if (canAct) {
        inst.action.t += dt / def.duration
        if (inst.action.t >= 1) inst.action.t = -1
        else def.apply(t, inst.action.t, Math.sin(inst.action.t * Math.PI))
      } else {
        inst.action.t = -1
      }
    }

    // Spring every animated bone toward its target (ADR 0110) — no pops
    // between states, and no REVERSALS either: a limb mid-swing when the
    // state changes carries its velocity into the new target instead of
    // turning on the frame. Air poses run a faster spring so launch → tuck →
    // reach read as distinct beats instead of mushing together on short hops.
    const omega = airborne && !hovering ? EASE_OMEGA * EASE_AIR_SCALE : EASE_OMEGA
    for (const name of Object.keys(t)) {
      const cur = inst.angles[name] ?? (inst.angles[name] = { x: 0, y: 0, z: 0 })
      const vel = inst.angVel[name] ?? (inst.angVel[name] = { x: 0, y: 0, z: 0 })
      const tgt = t[name]
      const zeta = LIMB_BONE.test(name) ? EASE_ZETA_LIMB : EASE_ZETA_CORE
      springTo(cur, vel, 'x', tgt.x ?? 0, dt, omega, zeta)
      springTo(cur, vel, 'y', tgt.y ?? 0, dt, omega, zeta)
      springTo(cur, vel, 'z', tgt.z ?? 0, dt, omega, zeta)
    }

    // Pelvis bob rides the gait at double frequency; landing dips it hard;
    // crouch carries the whole pelvis down and lets the leg IK bend to reach.
    // The wall-run keeps the gait bob — the root is TILTED there, so the same
    // bob reads as the stride kicking the body off the face and back.
    // Vertical amplitudes scale with body height (a giant's bob/dip/crouch-drop
    // is proportionally as tall as a default pawn's, not a fixed few cm that
    // read as stiff on a big body or exaggerated on a small one).
    const vAmp = inst.body.height
    let bobY =
      (!seated && (!airborne || mv.keepsBob) ? BOB * vAmp * swing * (0.5 - 0.5 * Math.cos(2 * inst.phase)) : 0) -
      LAND_DIP * vAmp * Math.max(0, landF) - // knee absorb (the leg IK bends to reach the dip)
      LAND_DIP_HARD * vAmp * hardLand - // …deeper on a hard landing
      SETTLE_DIP * vAmp * inst.settle - // stop-settle knee absorb (the leg IK bends to reach)
      CROUCH_DROP * vAmp * cr

    // Wall-run root tilt (states/wallrun.ts): mutates vA/qB in place — must
    // stay immediately before the mRoot.compose below.
    for (const m of rig.moves ?? NO_MOVES) m.rootTilt?.(this.ctx, inst)
    this.ctx.mRoot.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1))

    // ------------------------------------------------------------------
    // Foot-plant IK: grounded only; the FK pose owns air/hover/seats.
    // ------------------------------------------------------------------
    // Foot-plant IK is raycast-backed and pins feet to the exact floor —
    // invisible past the near band, so the far field lets the gait carry the
    // feet (the same path an airborne body takes). ikBlend eases it back in
    // when a body walks close again, so there is no pop at the boundary.
    // A move that OWNS the body owns its feet too (ADR 0112): a mantle places
    // its own on the ledge and hands them to this IK as plants when it ends.
    // Left running underneath, the IK planted a foot under the hip the frame
    // the probe found the top — 138 mm of foot and 73 mm of pelvis in one
    // frame, two thirds of the way up the climb.
    const wantIK = !seated && !airborne && !hovering && !ragdolling && !mv.ownsBody && !inst.far && rig.bones.thighL !== undefined
    inst.ikBlend = ease(inst.ikBlend, wantIK ? 1 : 0, dt, 24)
    if (!wantIK) {
      inst.footL.planted = inst.footR.planted = false
      inst.footL.hasTarget = inst.footR.hasTarget = false
      inst.footL.stepT = inst.footR.stepT = -1
      // The reach drop is a fact about planted feet; with none it is nothing,
      // and a stale one was applied whole on the first frame the IK came back
      // (31 mm of pelvis at the top of a mantle — ADR 0112).
      inst.drop = 0
      inst.sink = 0
    }
    if (wantIK && inst.ikBlend > 0.01) {
      ;({ swayX, bobY } = footPlant(this.ctx, world, inst, dt, runFrac, sprintFrac, speed, latFrac, swingN, cr, stride, vx, vz, faceX, faceZ, swayX, bobY))
    }

    // ------------------------------------------------------------------
    // Arm IK — carrying and beam-pointing, fully DERIVED: a loose body
    // authority-held by this character's owner near the chest anchor is
    // being CARRIED (hands reach to its sides); any other held body gets a
    // pointing lead arm along the beam. Zero netcode: authority replicates
    // and the object's position streams.
    // ------------------------------------------------------------------
    if (!seated && !ragdolling && rig.bones.armL?.parent && rig.bones.foreArmL && rig.bones.handL) {
      // Every arm overlay below solves against the chest frame, and they all
      // see the SAME spine angles + sway/bob (only arm/hand bones change hands
      // from here on). Build it lazily once this pass; the rest reuse it.
      this.ctx.chestBuilt = false
      // Hanging owns BOTH hands (hook the lip); a vault owns the plant
      // hand. Everything below (wield/carry/beam/touch) waits its turn.
      if (inst.climbBlend > 0.02 && mv.ownsArms) mv.active!.arms?.(this.ctx, world, inst, swayX, bobY)
      const busy = inst.climbBlend > 0.3
      // Wielded weapon first, then carry/beam — each owns arms via the
      // hoisted passes below (same file: they share this.heldByOwner etc).
      const gunRec = this.wieldArm(world, inst, alpha, dt, busy, recoilA * recoilScale, swayX, bobY, yaw)
      // Lead-arm trim AFTER the IK, so a hold dress is not overwritten by
      // the two-bone solve (ADR 0075). Absent = this call is a no-op.
      if (rig.poseClip?.afterIk !== undefined && !mv.ownsBody && !seated) {
        rig.poseClip.afterIk(inst.angles, poseClipCtx(inst, ent.id, ent.animFlags, gaitSpeed, fwdFrac, latFrac, runFrac, airborne && !mv.keepsBob, hovering, falling, winding, swimming, vy))
      }
      const { heldRec, carried } = this.carryArms(world, inst, alpha, dt, busy, gunRec, swayX, bobY)

      // Whatever hand is left free may reach for a nearby wall: wield owns
      // the right arm, a carry owns both, the beam points with the right.
      // BOTH wall passes gate on `inst.far`: past the far band a palm on a
      // wall is sub-pixel, and these were the last per-frame raycasts a
      // distant body still paid (3 rays × every posed frame × the whole far
      // horde). Feeding the gate through `ok` (not skipping the call) keeps
      // the ease-out: a body crossing the boundary lowers its arm instead of
      // freezing mid-ward. Goldens run with no lodCenter, so `far` is never
      // set there and this cannot move them.
      const freeL = !busy && !(heldRec !== undefined && carried)
      const freeR = !busy && gunRec === undefined && heldRec === undefined
      this.wallTouch(
        world, inst, rec,
        freeL, freeR, grounded && !inst.far,
        vx, vz, speed, swingN, cr, swayX, bobY, dt,
      )
      // Frontal brace: a wall dead ahead with no reachable lip (not climbing).
      // AFTER the lateral ward so a brace wins the hands at an inside corner.
      this.wallBrace(
        world, inst, rec,
        freeL, freeR, grounded && !climbing && !hovering && !inst.far,
        fwdSpeed, cr, swayX, bobY, dt,
      )
      // A move's own free-hand overlay — the wall-run's palm riding the face
      // as it rushes past. Last of the wall overlays; while running, ward and
      // brace are gated grounded. Self-gated on the module's blend, so it
      // eases out after the state ends instead of cutting.
      for (const m of rig.moves ?? NO_MOVES) {
        m.freeArm?.(this.ctx, world, inst, rec, freeL, freeR, vx, vz, swayX, bobY, dt)
      }
      // Hard landing: the near hand posts on the ground (superhero absorb) —
      // last so it wins the arm over a wall-touch on a heavy touchdown.
      if (inst.land.plantBlend > 0.02) this.plantArms(world, inst, swayX, bobY)
    }

    // Standing-doll blend weight (schizo ADR 0026 R2, the cohesion contract):
    // drawn bone = slerp(rig, doll, 1 − tone), parents-first so descendants
    // ride blended ancestors. The tone is the SIM's, replicated (ctx.setTone)
    // rather than guessed — this used to be a decaying render-side flinch
    // envelope times a per-zone per-bone table, plus a second table for the
    // stagger flag, both hand-tuned to approximate a number the sim already
    // knew. They drifted from it by construction: the envelope ran a fixed
    // 0.38 s while the sim's recovery is a per-WORLD dial, and a shot arm
    // (the biggest, slowest reaction) was still 13 % deviated when the
    // envelope hit zero, so its settle was replaced by a linear fade.
    // (ADR 0073 gives a doll rig back FLINCH_DOLL_SNAP of the FK pose — the
    // DIRECTION the six lanes cannot encode, never a second magnitude.)
    //
    // Gates are unchanged, and at tone 1 the weight is exactly 0, so the
    // write-out below is untouched byte-for-byte (the goldens pin that).
    // Busy arms keep their solved grip: a wielded gun must stay gripped
    // through a chest hit, so the arm chains sit the blend out (the biped
    // driver owns the bone-name contract — this is its call to make).
    // A rig with no doll never leaves rest tone, so it skips the lane work
    // entirely rather than easing six values toward the 1 they already hold —
    // this runs per visible character per frame, and most characters in most
    // games have no doll at all.
    // A move that owns the body takes its pose back from the doll, unless it
    // declares `Keep.DOLL` — which a hang does, because its legs are gravity's
    // (ADR 0063). Read off the registry rather than named here: the driver
    // knowing a move by name is exactly what `moves.test.ts` guards against,
    // and it is what made a move undroppable in the first place.
    const dollGate = rig.doll !== undefined && !seated && (!climbing || mv.keepsDoll)
    let dollSlack = false
    // Lanes the sim has pinned at EXACTLY zero — "the physics is the truth
    // here, entirely". Two things say it and both mean the same thing to the
    // draw loop below: a full ragdoll (`TONES_LIMP`) and a SEVERED limb, whose
    // lane `SEVER_LANE` pins at 0 forever precisely so the drawn bone ends up
    // on the floor with the physical one. Read off the RAW word rather than
    // the eased value, because the ease approaches 0 and does not reach it.
    let limpLanes = 0
    if (rig.doll !== undefined) {
      for (let i = 0; i < UNIT_LANES; i++) {
        // Off-gate (seated, climbing) reads as fully toned: the rig takes its
        // pose back. Eased rather than cut, so boarding a seat mid-flinch
        // releases the blend over a few frames instead of snapping.
        const want = dollGate ? unitLane(ent.animTone, i) : 1
        if (want === 0) limpLanes |= 1 << i
        // Eased both ways — see TONE_EASE — with ONE exception. A body that
        // has just become a RAGDOLL is not flinching, it is being handed to
        // physics wholesale, and there is no standing pose left to ease from:
        // the sim publishes TONES_LIMP on the crash tick and the drawn body
        // has to follow it there and then. Easing that one dip left the rig's
        // own launch pose showing at 57 % for a frame, which put an avatar
        // foot 59 mm under the floor (`avatar.test.ts`).
        const v = ragdolling && want < inst.tone[i] ? want : ease(inst.tone[i], want, dt, TONE_EASE)
        inst.tone[i] = v
        // The skip that keeps a fully-toned body byte-identical: below this
        // the blend is not merely weighted 0, it never runs.
        if (v < 1 - TONE_EPS) dollSlack = true
      }
    }
    // The RAGDOLL lane (schizo ADR 0027): full weight on every track while the
    // doll owns the body; the slow ease-out rides the muscles pulling the
    // body back to standing so the handback is a motion, not a cut.
    const dollR = rig.doll !== undefined && !seated && inst.ragBlend > 0.005 ? inst.ragBlend : 0
    const dollArmsBusy = (inst.wieldBlend > 0.1 || inst.carryBlend > 0.1) && dollR < 0.5

    // First person hides the rig — except the gun arm while wielding, the
    // classic viewmodel (the streamed gun otherwise floats with no hand) —
    // and except a RAGDOLL: your own crumpling body is the whole show
    // (schizo ADR 0027 — the old swap's visible double, without the double).
    // Never while seated: a hideRider seat freezes wieldBlend at ~1 because
    // the arm block above is skipped, so a severed forearm would draw.
    const replaced = this.replacedEntities.has(ent.id)
    const yieldedArms = this.avatarYieldedArms.has(ent.id)
    const fpArm = hidden && !seated && inst.wieldBlend > 0.3
    const fpSupport = fpArm && inst.supportOn > 0.3
    const showRagdoll = inst.ragBlend > 0.3
    // Bones a procedural skin would draw for us — their prims stay dark,
    // but the pose above still ran. Always empty in this kit (see the
    // `skinnedBones` declaration): no skin backend was ported.
    const skinned = this.skinnedBones.get(ent.id)
    for (const name of inst.order) {
      const bone = rig.bones[name]
      const parentWorld = bone.parent ? inst.boneWorld.get(bone.parent)! : this.ctx.mRoot
      this.ctx.boneLocal(bone, inst.angles[name], swayX, bobY, this.ctx.mLocal)
      const worldM = inst.boneWorld.get(name)!
      worldM.multiplyMatrices(parentWorld, this.ctx.mLocal)

      // The doll blend: rot-slerp this bone's world toward its tracked part's
      // interpolated pose, and take the POSITION from the skeleton. Tone and
      // the RAGDOLL lane combine by max — a tumble owns every bone outright
      // regardless of what the muscles are doing, and a hit mid-stumble simply
      // means a deeper dip, which the sim's own min-composed tone already
      // expresses.
      //
      // THE POSITION IS THE SKELETON'S, and that is what keeps the body in one
      // piece. Both halves used to lerp: every bone was pulled toward its OWN
      // part independently, so a chain came apart by (roughly) f·(1−f) times
      // however much the rig and the doll disagreed — worst exactly halfway,
      // which is where a slack arm lives. Measured on a shambling zombie
      // (tone 0.6, so f = 0.4): the drawn elbow sat 61.5 mm from the end of
      // its own upper arm, mean, peaking at 92 mm around f = 0.6 — on a 330 mm
      // bone. That is the reported "arms look disconnected".
      //
      // Rotation blends; position is FK from the already-blended parent, so
      // the chain is continuous at EVERY weight by construction. At tone 1 no
      // blend runs at all — the goldens pin that — and the three cases below
      // still take the part's own position, so a ragdoll is untouched too.
      if (dollSlack || dollR > 0) {
        const track = rig.doll![name]
        if (track !== undefined && !(dollArmsBusy && DOLL_ARM_BONES.has(name))) {
          const f = Math.max((1 - inst.tone[track.region]) * (track.weight ?? 1), dollR)
          const drec = f > 0 ? world.bodies.get(ent.partIds.get(track.part) ?? -1) : undefined
          if (drec) {
            sampleBodyPose(drec, alpha, this.ctx.vDoll, this.ctx.qDoll)
            // Where the doll puts this bone's PIVOT.
            this.ctx.vDoll.add(
              this.ctx.vDoll2.set(track.offset[0], track.offset[1], track.offset[2]).applyQuaternion(this.ctx.qDoll),
            )
            // …and where the skeleton does.
            this.ctx.vDoll2.setFromMatrixPosition(worldM)
            // Three cases still want the part's own position, and all three
            // are the sim saying the physics owns this bone OUTRIGHT rather
            // than merely tinting it:
            //
            //  · the ROOT of the tracked chain, which has no blended parent to
            //    hang from and is therefore the one anchor the body follows;
            //  · a LIMP lane — a limb CUT OFF (ADR 0015), whose lane
            //    `SEVER_LANE` pins at 0 forever for exactly this reason.
            //    Everything below such a bone rides it through FK, so a
            //    severed upper arm carries its forearm and hand down with it
            //    without either being named here;
            //  · a RAGDOLL, where the drawn body IS the doll and every drawn
            //    bone belongs on its own part. Left bit-for-bit as it was:
            //    positioning a tumble off the skeleton instead put a foot
            //    59 mm under the floor through the crash (`avatar.test.ts`).
            //
            // Everything else — the standing-doll blend, which is a flinch, a
            // stagger, or a zombie's slack arms — takes the skeleton's.
            if (bone.parent === undefined || dollR > 0 || (limpLanes & (1 << track.region)) !== 0) {
              this.ctx.vDoll2.lerp(this.ctx.vDoll, f)
            }
            this.ctx.qDoll2.setFromRotationMatrix(worldM).slerp(this.ctx.qDoll, f)
            worldM.compose(this.ctx.vDoll2, this.ctx.qDoll2, this.ctx.vS.set(1, 1, 1))
          }
        }
      }

      // Instance = bone world ∘ offset; pools apply prim scale.
      this.ctx.vB.set(bone.offset[0], bone.offset[1], bone.offset[2]).applyMatrix4(worldM)
      this.ctx.qA.setFromRotationMatrix(worldM)
      // Squash & stretch: the trunk stretches on launch, squashes on landing.
      const squash =
        name === 'eyeL' || name === 'eyeR'
          ? eyeSquash
          : name === 'belly' || name === 'chest'
            ? (1 + 0.07 * launchF - 0.09 * landF) * breathSquash
            : 1
      inst.squash[name] = squash
      // Far-band bone LOD (FAR_DROP_BONES): composed above, not drawn. The
      // hidden write is latched by the pools, so this is free after the
      // first far frame and the bone comes back on the first near one.
      if (inst.far && FAR_DROP_BONES.has(name)) {
        this.pools.setVirtualFrom(inst.vids.get(name)!, this.ctx.vB, this.ctx.qA, true, squash)
        continue
      }
      // The first-person viewmodel exceptions: the firing forearm and hand,
      // and the off hand while it is genuinely on the weapon.
      const fpKeep =
        (fpArm && FP_ARM_BONES.has(name)) || (fpSupport && FP_SUPPORT_BONES.has(name))
      // `replaced` is absolute — another backend owns this body — EXCEPT for
      // bones that backend has said it is NOT drawing (`avatarYieldedArms`).
      // Without that hole a first-person gun floated with no hands at all:
      // the avatar collapses its own arms while wielding and the prims stayed
      // suppressed, so neither backend drew one.
      const hide =
        (replaced && !(yieldedArms && fpKeep)) ||
        (hidden && !showRagdoll && !fpKeep) ||
        skinned?.has(name) === true
      inst.hiddenAtPose[name] = hide // a glide re-issues exactly this write
      this.pools.setVirtualFrom(inst.vids.get(name)!, this.ctx.vB, this.ctx.qA, hide, squash)
    }
  }

  private readonly mGlideNow = new THREE.Matrix4()
  private readonly mGlideDelta = new THREE.Matrix4()

  /**
   * A skipped frame GLIDES (ADR 0088): the last pose is carried rigidly to
   * wherever the root body has moved since it was struck, instead of standing
   * still until the stride comes round. The stride was the LOD's visible cost
   * — a body posed every 2nd or 4th frame, and EVERY non-possessed body under
   * the governor's shed, held its frame and then jumped; at 5 m under shed
   * level 2 that is tens of pixels at 15 Hz, which is what "the horde looks
   * jittery at 60 fps" was. Limb angles still update on the stride; the
   * silhouette moves every frame. Cost: 27 matrix multiplies and the ordinary
   * write-out, a fraction of a pose — and one compare for a body at rest.
   */
  private glide(world: SimWorld, inst: RigInst, alpha: number): void {
    // The far band holds its frame unless the governor is stretching it:
    // past 50 m a walker's jump between poses is about a pixel, and the far
    // field is where the bodies are — at 800, gliding it cost 1.2 ms/frame
    // headless for motion nobody can see. Under shed its stride is 8 or 16
    // and the jump grows with it, so then it glides like everyone else.
    if (inst.far && this.loadShed === 0) return
    const rec = world.bodies.get(inst.ent.partIds.values().next().value ?? -1)
    if (!rec) return
    sampleBodyPose(rec, alpha, this.ctx.vA, this.ctx.qB)
    const now = this.mGlideNow.compose(this.ctx.vA, this.ctx.qB, this.ctx.vS.set(1, 1, 1))
    if (now.equals(inst.anchor)) return // a resting body samples bit-identically
    const d = this.mGlideDelta.copy(inst.anchor).invert().premultiply(now)
    inst.anchor.copy(now)
    inst.glideCum.premultiply(d)
    const { rig } = inst
    for (const name of inst.order) {
      const worldM = inst.boneWorld.get(name)!
      worldM.premultiply(d)
      if (inst.far && FAR_DROP_BONES.has(name)) continue // holds its latched zero
      const bone = rig.bones[name]
      this.ctx.vB.set(bone.offset[0], bone.offset[1], bone.offset[2]).applyMatrix4(worldM)
      this.ctx.qA.setFromRotationMatrix(worldM)
      this.pools.setVirtualFrom(
        inst.vids.get(name)!, this.ctx.vB, this.ctx.qA, inst.hiddenAtPose[name] === true, inst.squash[name] ?? 1,
      )
    }
  }

  /** The rigid motion a body's pose has GLIDED by since its last full pose
   *  (identity on a posed frame) — the skinned tiers carry their copies of the
   *  pose by it on the frames they skip. */
  glideCumOf(entityId: number): THREE.Matrix4 | null {
    return this.instances.get(entityId)?.glideCum ?? null
  }

  /**
   * Seat a mounted weapon (`WieldMount`, ADR 0024) against the DRAWN body:
   * move the weapon so its butt point lands in the shoulder pocket, in the
   * chest frame, at the aim weight. Mutates the sampled pose in `ctx.vT` in
   * place, so every grip/support solve downstream reads the seated weapon.
   *
   * The pocket is a place on the torso, not a place in the world, which is the
   * entire point: expressed in the chest frame it rides the gait bob, the
   * momentum lean, the aim blade and the crouch fold, none of which the sim's
   * yaw-frame pin can see. What the sim keeps is the weapon's ORIENTATION (its
   * aim sway, recoil and reload pose all still read) and its ballistics.
   *
   * This is the PRIM chest. With an avatar bound the gun is rigidly remapped
   * onto the avatar's HAND afterwards (ADR 0014), so the seat improves but does
   * not follow — the plate lands wherever that hand does. Closing that needs
   * the pocket to ride `avatarBones` like the hand already does, which is worth
   * doing when the VRM comes back on.
   *
   * `buildChestFrame` must be current; `wieldArm` builds it just above.
   */
  private mountWeapon(inst: RigInst, mount: WieldMount | undefined, wieldW: number, aimYaw: number): void {
    if (!mount) return
    const mw = wieldW * inst.mountBlend
    if (mw <= MOUNT_MIN_W) return
    // INERTIA, before the seat: swing the weapon back toward where the look
    // WAS by the fraction of the miss it wears, in the weapon's own frame (a
    // local yaw/pitch is exactly "the muzzle swings left and up"). Rotating
    // here and re-deriving the position from the pocket below pivots the whole
    // thing about its BUTT — stock stays in the shoulder, muzzle trails.
    let dY = aimYaw - inst.mountLagY
    if (dY > Math.PI) dY -= Math.PI * 2
    else if (dY < -Math.PI) dY += Math.PI * 2
    const lagY = Math.max(-MOUNT_LAG_MAX, Math.min(MOUNT_LAG_MAX, dY * MOUNT_LAG_GAIN)) * mw
    const dX = inst.ent.aimPitch - inst.mountLagX
    const lagX = Math.max(-MOUNT_LAG_MAX, Math.min(MOUNT_LAG_MAX, dX * MOUNT_LAG_GAIN)) * mw
    if (lagY !== 0 || lagX !== 0) {
      this.ctx.qD.multiply(this.ctx.qMount.setFromEuler(this.ctx.tEuler.set(-lagX, -lagY, 0, 'YXZ')))
    }
    // …and the FOLLOW, for a weapon with no seat. The sim pinned it in the yaw
    // frame off the rigid capsule, which cannot bob, fold or lean — while the
    // eye it is supposed to sit under rides the drawn head, which does all
    // three. Take the fraction of that offset the weapon asked for.
    //
    // Before the seat below, and skipped entirely when a weapon has one: a
    // pocket already puts the thing ON the drawn chest, so this would be the
    // same correction applied twice.
    const { pocket, butt } = mount
    if (mount.follow !== undefined && (!pocket || !butt)) {
      this.ctx.buildFollowDelta(inst, inst.rig)
      // Bounded — see MOUNT_FOLLOW_MAX. The scale is applied to the CLAMPED
      // vector rather than clamping afterwards, so a weapon asking for half the
      // follow gets half of a correction that is already inside the envelope.
      const len = this.ctx.vFollow.length()
      if (len > MOUNT_FOLLOW_MAX) this.ctx.vFollow.multiplyScalar(MOUNT_FOLLOW_MAX / len)
      this.ctx.vT.addScaledVector(this.ctx.vFollow, mount.follow * mw)
    }
    if (!pocket || !butt) return
    // ADR 0007: x/z are measured off the body's SHELL, y off its height.
    const b = inst.body
    this.ctx.vMount
      .set(pocket[0] * b.radius, pocket[1] * b.height, pocket[2] * b.radius)
      .applyMatrix4(this.ctx.mChest)
      // `vG` is scratch the grip/support offsets re-`set()` before every read.
      .sub(this.ctx.vG.set(butt[0], butt[1], butt[2]).applyQuaternion(this.ctx.qD))
    this.ctx.vT.lerp(this.ctx.vMount, mw)
  }

  /**
   * Place a weapon in FIRST PERSON (ADR 0025): its `viewmodel` offset in camera
   * space,
   * instead of wherever the body put it. Mutates the sampled pose in
   * `ctx.vT`/`ctx.qD` like `mountWeapon` does, so both hands and the static
   * conform follow it for free — the arms solve to the grip wherever the grip
   * is, and it is now in front of the camera rather than on the chest.
   *
   * Returns whether it took the weapon, so the caller knows to skip the seat.
   * A seat is a body relationship and there is no body in view to seat against.
   *
   * Blended by `wieldBlend` so an equip sweep still travels, and between the
   * two authored placements by `aimBlend` — a weapon comes UP to aim in first
   * person, which is most of what aiming looks like from in here.
   */
  private viewmodelWeapon(inst: RigInst, vm: WieldViewmodel | undefined, wieldW: number): boolean {
    const fp = this.fp
    if (!vm || !fp || fp.entity !== inst.ent.id || wieldW <= MOUNT_MIN_W) return false
    const a = inst.aimBlend
    const to = vm.aimPos ?? vm.pos
    // Camera space → world: the eye, plus the offset turned by the camera.
    // The sway offsets ride camera space too — computed once per frame in the
    // driver (see the VM_* block), so this stays idempotent across the lead
    // and support passes.
    const vs = inst.vmSway
    this.ctx.vMount.set(
      vm.pos[0] + (to[0] - vm.pos[0]) * a + vs.x,
      vm.pos[1] + (to[1] - vm.pos[1]) * a + vs.y,
      vm.pos[2] + (to[2] - vm.pos[2]) * a,
    )
    this.ctx.qMount.set(fp.quat[0], fp.quat[1], fp.quat[2], fp.quat[3])
    if (vs.rotYaw !== 0 || vs.rotPitch !== 0) {
      // Small-angle quat (<0.1 rad by the caps): the gun turns a touch into
      // the lag, which is most of what "the gun has mass" reads as.
      this.ctx.qC.set(vs.rotPitch * 0.5, vs.rotYaw * 0.5, 0, 1).normalize()
      this.ctx.qMount.multiply(this.ctx.qC)
    }
    this.ctx.vMount.applyQuaternion(this.ctx.qMount)
    this.ctx.vMount.x += fp.pos[0]
    this.ctx.vMount.y += fp.pos[1]
    this.ctx.vMount.z += fp.pos[2]
    // FIRST PERSON SWINGS (ADR 0089): a melee weapon's swing IS the weapon,
    // so for the length of the window the camera seat yields to the pin's
    // own arc — `vT`/`qD` hold the pin's world pose on entry — and eases
    // back to the seat as the window closes. A gun never swings, so `seat`
    // is `wieldW` there, byte for byte.
    const seat = wieldW * (1 - inst.swingBlend)
    const r = vm.rot
    const ra = vm.aimRot ?? r
    if (r || ra) {
      this.ctx.qC.set(r?.[0] ?? 0, r?.[1] ?? 0, r?.[2] ?? 0, r?.[3] ?? 1)
      if (ra && ra !== r) this.ctx.qC.slerp(this.ctx.qA.set(ra[0], ra[1], ra[2], ra[3]), a)
      this.ctx.qMount.multiply(this.ctx.qC)
    }
    this.ctx.vT.lerp(this.ctx.vMount, seat)
    if (seat >= 1) this.ctx.qD.copy(this.ctx.qMount)
    else this.ctx.qD.slerp(this.ctx.qMount, seat)
    return true
  }

  /**
   * Wielded-weapon arm IK (hoisted from pose() verbatim): grip-socket reach,
   * wrist conformance, pistol fingers, two-handed support as the aim raises,
   * recoil elbow absorb. Returns the gun body so the carry pass can tell a
   * busy lead arm from free hands.
   */
  private wieldArm(
    world: SimWorld, inst: RigInst, alpha: number, dt: number,
    busy: boolean, recoil: number, swayX: number, bobY: number, aimYaw: number,
  ): BodyRec | undefined {
    const rig = inst.rig
    const ent = inst.ent
    // Wielded weapon first: the owner's pawn script pins it to a hand
    // anchor (hip at rest, out along the look ray while aiming), so the
    // lead arm just reaches for the streamed body — the aim pose falls out
    // of where the weapon IS. Same derived-state trick as carrying.
    const wielded =
      !busy && (ent.animFlags & AnimFlags.WIELD) !== 0 ? this.wieldedByOwner.get(ent.owner) : undefined
    const gunRec = wielded ? world.bodies.get(wielded.partIds.values().next().value ?? -1) : undefined
    inst.wieldBlend = ease(inst.wieldBlend, gunRec ? 1 : 0, dt, 10)
    inst.supportOn = 0 // …re-earned below; a stale weight would draw a hand that is not there
    if (gunRec && wielded && inst.wieldBlend > 0.02) {
      const w = inst.wieldBlend
      const spec = wielded.def.wieldable
      // (The aim-stance twist rides the pose targets above — by the time
      // we solve the arm, the eased chest already blades toward the aim.)
      this.ctx.buildChestFrame(inst, rig, swayX, bobY)

      // Grip socket in world: palm-center point, and (if the weapon
      // defines one) the hand orientation the palm conforms to.
      sampleBodyPose(gunRec, alpha, this.ctx.vT, this.ctx.qD)
      if (!this.viewmodelWeapon(inst, spec?.viewmodel, w)) this.mountWeapon(inst, spec?.mount, w, aimYaw)
      const grip = spec?.grip
      if (grip) this.ctx.vT.add(this.ctx.vG.set(grip[0], grip[1], grip[2]).applyQuaternion(this.ctx.qD))
      const socket = spec?.gripRot
      if (socket) {
        // Desired hand world rotation — and from it, the WRIST point the
        // arm chain must reach (the palm pivot rides above the grip).
        this.ctx.qC.set(socket[0], socket[1], socket[2], socket[3]).premultiply(this.ctx.qD)
        this.ctx.vT.add(this.ctx.vG.set(PALM_PIVOT_OFFSET[0], PALM_PIVOT_OFFSET[1], PALM_PIVOT_OFFSET[2]).multiplyScalar(inst.body.arm).applyQuaternion(this.ctx.qC))
      }
      this.ctx.vT.applyMatrix4(this.ctx.mChestInv)
      // Midline guard, relaxed by however far the weapon is MOUNTED (the free-
      // hand bound multiplies by an exact 1 when it is not, so the goldens hold).
      // The clamp relaxations below answer to the SEAT, not to the mount: they
      // exist because a weapon pinned to the shoulder drags the lead hand
      // across the chest's midline. A pistol's stance needs none of it — its
      // hands are out front where the free-hand bounds are already right.
      const seatW = spec?.mount?.pocket ? inst.mountBlend : 0
      const mountW = spec?.mount ? inst.mountBlend : 0
      /**
       * …and a SWING relaxes them exactly as a seat does (ADR 0074).
       *
       * The clamps above answer to the seat because a weapon pinned to the
       * shoulder drags the lead hand across the chest's midline, and the
       * free-hand bounds are wrong for a hand that is not free. A swing is the
       * same situation arriving from the other direction: the pin owns the arm
       * for the length of the window, and the arc it owns it along crosses the
       * body — the opener's hand finishes a quarter-metre PAST the centreline.
       *
       * Measured with the free-hand guard still applied: the drawn hand sat
       * 0.45 m off the haft at the peak of the swing, because the midline
       * clamp was holding it on the right side of a body the weapon had
       * already left. The axe carried on through the air beside a hand that
       * was no longer holding it.
       *
       * Exactly 0 for a weapon that never swings, so every gun in the kit — and
       * every golden — is byte-identical (G1).
       *
       * …and for a weapon that CAN swing, the whole time it is held, not only
       * through the window (ADR 0090): its pin goes wherever the clip's hand
       * went — before the LEFT shoulder for the cocked wind-up, to the
       * sternum for the riposte's opening — and a midline clamp on a held
       * axe measured 0.29 m of hand off the haft on the still, 0.31 on the
       * punch out of the guard. A gun's clamps are a gun's.
       */
      const swingW = spec?.swingFlag !== undefined ? Math.max(inst.swingBlend, inst.meleeBlend) : 0
      const freeW = Math.max(seatW, swingW)
      const leadRollMin = -0.3 * (1 - freeW) + GRIP_ROLL_MIN_MOUNTED * freeW
      this.ctx.vT.x = Math.max(
        this.ctx.vT.x,
        MIDLINE_HAND * inst.body.radius * (1 - freeW) + MIDLINE_HAND_MOUNTED * inst.body.radius * freeW,
      )
      const armDef = rig.bones.armR
      // Two sources, summed: the SEATED ask (scaled by how seated the weapon
      // is) and the unseated one, which a weapon with no `mount` has no other
      // way to express. Both default to 0, so this is the old expression
      // exactly whenever neither is set.
      //
      // NOTHING SETS THE UNSEATED ONE YET, and that is a finding rather than an
      // oversight. A pose session asked the axe's guard for −0.668: held, it
      // costs nothing (the settled carry stays 0.043 m off the grip socket and
      // its wrist improves), but through a SWING it takes the drawn hand 0.20 m
      // off the haft — and so does every smaller value (0.369 at −0.15, worse
      // than the full ask), and so does easing it out across the swing (0.380,
      // worse again, because the harm lives in the intermediate values). A pole
      // vector the weapon chose fights the refinement pass that keeps the hand
      // on a MOVING weapon. See docs/melee.md, "Still open".
      const leadSwivel = (spec?.mount?.leadSwivel ?? 0) * mountW + (spec?.leadSwivel ?? 0)
      const ik = solveTwoBone(
        this.ctx.vT.x - armDef.pivot[0],
        this.ctx.vT.y - armDef.pivot[1],
        this.ctx.vT.z - armDef.pivot[2],
        -rig.bones.foreArmR.pivot[1], -rig.bones.handR.pivot[1],
        1,
        leadRollMin, // roll far inward: a SEATED gun crosses the chest
        1.5, ARM_MIN_D * inst.body.arm, inst.body.arm,
        leadSwivel, // the elbow the weapon ASKED for
      )
      blendAngle(inst.angles, 'armR', w, ik.pitch, ik.roll, ik.twist)
      blendAngle(inst.angles, 'foreArmR', w, ik.bend)
      // The same refinement pass the support arm has, for the same reason and
      // now on the same side of the body: `solveTwoBone`'s pitch/roll split is
      // approximate (roll = asin(x/d)), and it is worst exactly where a MOUNTED
      // weapon puts the lead hand — across the chest's midline. Measured 7 cm
      // short there, which the drawn gun then wore as the butt lifting out of
      // its pocket. FK the solved chain, mirror the miss onto the target, solve
      // again. Gated on the mount — or on a SWING, which needs it for the same
      // reason and more: `roll = asin(x/d)` is worst where the hand crosses the
      // midline, and an arc that crosses it at 11 m/s spends most of its live
      // window there. Still exactly 0 for a weapon that neither mounts nor
      // swings, so an unmounted grip keeps its bytes (G1).
      if (mountW > 0.001 || swingW > 0.001) {
        this.ctx.boneLocal(rig.bones.armR, inst.angles.armR, 0, 0, this.ctx.mWield)
        this.ctx.boneLocal(rig.bones.foreArmR, inst.angles.foreArmR, 0, 0, this.ctx.mLocal)
        this.ctx.mWield.multiply(this.ctx.mLocal)
        const hpv = rig.bones.handR.pivot
        this.ctx.vG.set(hpv[0], hpv[1], hpv[2]).applyMatrix4(this.ctx.mWield)
        const rex = this.ctx.vT.x - this.ctx.vG.x
        const rey = this.ctx.vT.y - this.ctx.vG.y
        const rez = this.ctx.vT.z - this.ctx.vG.z
        if (rex * rex + rey * rey + rez * rez > 1e-4) {
          const ik2 = solveTwoBone(
            this.ctx.vT.x + rex - armDef.pivot[0],
            this.ctx.vT.y + rey - armDef.pivot[1],
            this.ctx.vT.z + rez - armDef.pivot[2],
            -rig.bones.foreArmR.pivot[1], -rig.bones.handR.pivot[1],
            1, leadRollMin, 1.5,
            ARM_MIN_D * inst.body.arm, inst.body.arm,
            leadSwivel,
          )
          blendAngle(inst.angles, 'armR', w, ik2.pitch, ik2.roll, ik2.twist)
          blendAngle(inst.angles, 'foreArmR', w, ik2.bend)
        }
        // boneLocal clobbered qC — rebuild the palm target for the conform.
        if (socket) this.ctx.qC.set(socket[0], socket[1], socket[2], socket[3]).premultiply(this.ctx.qD)
      }
      // Recoil absorb BEFORE the wrist conform: the elbow gives on the kick and
      // the wrist then re-conforms against the bent forearm. The gun rides the
      // hand now (ADR 0014), so a post-conform elbow bend rotated the whole
      // weapon skyward instead of reading as absorb.
      //
      // The SHOULDER goes with it, which the single-bone version could not say:
      // in the clip the upper arm rolls a full 11° into the kick, and an elbow
      // folding under a shoulder that has not moved is the read of a hinge
      // rather than a body taking a shove.
      if (recoil !== 0) {
        const aR = inst.angles.armR
        if (aR) {
          aR.x += RECOIL_LEAD_ARM[0] * recoil * w
          aR.y += RECOIL_LEAD_ARM[1] * recoil * w
          aR.z += RECOIL_LEAD_ARM[2] * recoil * w
        }
        const fR = inst.angles.foreArmR
        if (fR) fR.x += RECOIL_LEAD_ELBOW * recoil * w
      }

      if (socket) {
        // Wrist conformance: the palm lands exactly on the socket frame
        // (this.ctx.qC), solved against the forearm the IK just placed —
        // under the GRIP cone, not the anatomical wall-touch one (see
        // GRIP_WRIST_MAX: what this clamp bleeds now rotates the GUN).
        this.ctx.conformHand(inst, rig, 'R', w, GRIP_WRIST_MAX)
      } else {
        blendAngle(inst.angles, 'handR', w, 0.3) // no socket: soft wrap
      }
      // The fingers — the weapon's own where it names them (`WieldSpec.hand`,
      // ADR 0113: a pistol grip, a rifle's grip and a forend are three
      // different hands), the stock pistol hand otherwise. The index leaves
      // the guard for the trigger as the aim raises (discipline at the carry,
      // on the trigger when aiming).
      const hand = spec?.hand
      blendAngle(inst.angles, 'indexR', w, (hand?.index ?? HAND_PISTOL.index) + inst.aimBlend * 0.2)
      blendAngle(inst.angles, 'fingersR', w, hand?.fingers ?? HAND_PISTOL.fingers)
      blendAngle(inst.angles, 'thumbR', w, hand?.thumb ?? HAND_PISTOL.thumb)

      // Support hand (two-handed aim): the OFF (left) arm reaches the weapon's
      // support socket as the aim raises — a braced two-handed grip — and
      // releases to a relaxed one-hand carry at rest, unless the weapon
      // declares a resting support (WieldSpec.supportRest: a rifle's ready
      // carry keeps both hands on through walk and sprint). Mirrors the
      // primary solve; no midline clamp (both hands meet at the centered
      // weapon).
      const support = spec?.support
      // …and the RELOAD takes it off again. Without this the off hand stays
      // welded to the socket for the whole magazine swap — worst on a long gun,
      // whose `supportRest: 1` glues it to the magwell through a reload that is
      // supposed to be emptying that magwell. Released here, the arm keeps
      // whatever the pose targets left in it, which is where content's reload
      // clip lands (`content/pawn/gun-clips.view.ts`).
      const supportW =
        w * Math.max(inst.aimBlend, spec?.supportRest ?? 0) * (1 - inst.reloadBlend)
      // …and whether that hand is DRAWN in first person, which the pistol
      // opts out of (see WieldViewmodel.hideSupport). Third person never reads
      // this — the arm is posed and drawn either way.
      const fpHidesSupport =
        spec?.viewmodel?.hideSupport === true && this.fp?.entity === inst.ent.id
      inst.supportOn = support && !fpHidesSupport ? supportW : 0
      if (support && supportW > 0.02) {
        // Re-sample the weapon's own pose FIRST. `vT` is still carrying the
        // lead arm's target — in CHEST space, and clamped — and both branches
        // below either overwrite it or blend from it, so a placement that
        // blends (the viewmodel does, by `wieldBlend`) would otherwise
        // interpolate a chest-space vector toward a world one for the length of
        // an equip sweep. Right at full weight, nonsense on the way there.
        sampleBodyPose(gunRec, alpha, this.ctx.vT, this.ctx.qD)
        // A VIEWMODEL gun is anchored to the camera, not derived from the lead
        // hand, so the off hand should be told where it actually is rather than
        // where a replay of the lead arm's chain predicts it. Predicting it
        // here sent the support hand 2.4 cm from the lens on a walking aim:
        // the prediction inverts the grip socket off a conformed hand, and any
        // clamp in that chain lands somewhere the weapon is not.
        if (this.viewmodelWeapon(inst, spec?.viewmodel, w)) {
          // …placed. `vT`/`qD` are the viewmodel weapon; fall through.
        } else if (grip && socket) {
          // The gun DRAWS glued to the lead hand (ADR 0014, the static-pass
          // conform), so the off hand must reach for it THERE — aiming at the
          // sim pin instead hands the off hand the lead arm's whole reach
          // shortfall as float. Predict the drawn hand by replaying the lead
          // arm's just-blended FK chain (same boneLocal the draw loop runs),
          // then invert the grip socket to recover the drawn gun frame.
          this.ctx.mWield.copy(this.ctx.mChest)
          this.ctx.boneLocal(rig.bones.armR, inst.angles.armR, 0, 0, this.ctx.mLocal)
          this.ctx.mWield.multiply(this.ctx.mLocal)
          this.ctx.boneLocal(rig.bones.foreArmR, inst.angles.foreArmR, 0, 0, this.ctx.mLocal)
          this.ctx.mWield.multiply(this.ctx.mLocal)
          this.ctx.boneLocal(rig.bones.handR, inst.angles.handR, 0, 0, this.ctx.mLocal)
          this.ctx.mWield.multiply(this.ctx.mLocal)
          this.ctx.qD.setFromRotationMatrix(this.ctx.mWield)
          this.ctx.vT.setFromMatrixPosition(this.ctx.mWield)
          // wrist = grip + palmPivot·palmRot (reachArm's relation), inverted:
          this.ctx.vT.addScaledVector(
            this.ctx.vG.set(PALM_PIVOT_OFFSET[0], PALM_PIVOT_OFFSET[1], PALM_PIVOT_OFFSET[2]).applyQuaternion(this.ctx.qD),
            -inst.body.arm,
          )
          this.ctx.qD.multiply(this.ctx.qC.set(socket[0], socket[1], socket[2], socket[3]).invert())
          this.ctx.vT.sub(this.ctx.vG.set(grip[0], grip[1], grip[2]).applyQuaternion(this.ctx.qD))
        } else {
          this.mountWeapon(inst, spec?.mount, w, aimYaw) // socket-less: the seat, off the pose just sampled
        }
        this.ctx.vT.add(this.ctx.vG.set(support[0], support[1], support[2]).applyQuaternion(this.ctx.qD))
        const sSocket = spec?.supportRot
        if (sSocket) {
          this.ctx.qC.set(sSocket[0], sSocket[1], sSocket[2], sSocket[3]).premultiply(this.ctx.qD)
          this.ctx.vT.add(this.ctx.vG.set(PALM_PIVOT_OFFSET[0], PALM_PIVOT_OFFSET[1], PALM_PIVOT_OFFSET[2]).multiplyScalar(inst.body.arm).applyQuaternion(this.ctx.qC))
        }
        this.ctx.vT.applyMatrix4(this.ctx.mChestInv)
        const armL = rig.bones.armL
        const ikL = solveTwoBone(
          this.ctx.vT.x - armL.pivot[0],
          this.ctx.vT.y - armL.pivot[1],
          this.ctx.vT.z - armL.pivot[2],
          -rig.bones.foreArmL.pivot[1], -rig.bones.handL.pivot[1],
          1, -0.5, 2.1, ARM_MIN_D * inst.body.arm, inst.body.arm, // roll far inward: a forend grip crosses the midline (hip-braced rifle measured 5.7cm short at rollMax 1.6)
          (spec?.mount?.supportSwivel ?? 0) * mountW,
        )
        blendAngle(inst.angles, 'armL', supportW, ikL.pitch, ikL.roll, ikL.twist)
        blendAngle(inst.angles, 'foreArmL', supportW, ikL.bend)
        // One refinement pass for the cross-body reach: solveTwoBone's
        // pitch/roll split is approximate (roll = asin(x/d)), which leaves a
        // forend grip across the midline ~5 cm short of the wood (measured,
        // hip-braced rifle). FK the solved chain, mirror the miss onto the
        // target, solve again. Gated at 1 cm so a reach the split already
        // lands (the near-midline aimed pose — the goldens) keeps its bytes.
        this.ctx.boneLocal(rig.bones.armL, inst.angles.armL, 0, 0, this.ctx.mWield)
        this.ctx.boneLocal(rig.bones.foreArmL, inst.angles.foreArmL, 0, 0, this.ctx.mLocal)
        this.ctx.mWield.multiply(this.ctx.mLocal)
        const hpv = rig.bones.handL.pivot
        this.ctx.vG.set(hpv[0], hpv[1], hpv[2]).applyMatrix4(this.ctx.mWield)
        const rex = this.ctx.vT.x - this.ctx.vG.x
        const rey = this.ctx.vT.y - this.ctx.vG.y
        const rez = this.ctx.vT.z - this.ctx.vG.z
        if (rex * rex + rey * rey + rez * rez > 1e-4) {
          const ik2 = solveTwoBone(
            this.ctx.vT.x + rex - armL.pivot[0],
            this.ctx.vT.y + rey - armL.pivot[1],
            this.ctx.vT.z + rez - armL.pivot[2],
            -rig.bones.foreArmL.pivot[1], -rig.bones.handL.pivot[1],
            1, -0.5, 2.1, ARM_MIN_D * inst.body.arm, inst.body.arm,
            (spec?.mount?.supportSwivel ?? 0) * mountW,
          )
          blendAngle(inst.angles, 'armL', supportW, ik2.pitch, ik2.roll, ik2.twist)
          blendAngle(inst.angles, 'foreArmL', supportW, ik2.bend)
          // boneLocal clobbered qC — rebuild the palm target for the conform.
          if (sSocket) this.ctx.qC.set(sSocket[0], sSocket[1], sSocket[2], sSocket[3]).premultiply(this.ctx.qD)
        }
        // Same order as the lead arm: absorb, THEN the conform. The support
        // side takes 85% of the firing elbow and rolls the other way (the two
        // arms close on the weapon from opposite sides), both measured.
        if (recoil !== 0) {
          const aL = inst.angles.armL
          if (aL) {
            aL.x += RECOIL_SUPPORT_ARM[0] * recoil * supportW
            aL.y += RECOIL_SUPPORT_ARM[1] * recoil * supportW
            aL.z += RECOIL_SUPPORT_ARM[2] * recoil * supportW
          }
          const fL = inst.angles.foreArmL
          if (fL) fL.x += RECOIL_SUPPORT_ELBOW * recoil * supportW
        }
        if (sSocket) this.ctx.conformHand(inst, rig, 'L', supportW, GRIP_WRIST_MAX)
        else blendAngle(inst.angles, 'handL', supportW, 0.3)
        const sh = spec?.supportHand
        blendAngle(inst.angles, 'indexL', supportW, sh?.index ?? HAND_PISTOL.fingers)
        blendAngle(inst.angles, 'fingersL', supportW, sh?.fingers ?? HAND_PISTOL.fingers)
        blendAngle(inst.angles, 'thumbL', supportW, sh?.thumb ?? HAND_PISTOL.thumb)
      }
    }
    return gunRec
  }

  /**
   * Carry / beam-point arm IK (hoisted from pose() verbatim): the carry
   * anchor hysteresis, plausibility gates for the beam, and the two-hand /
   * lead-arm solve. Returns what it classified so the wall passes know which
   * hands stayed free.
   */
  private carryArms(
    world: SimWorld, inst: RigInst, alpha: number, dt: number,
    busy: boolean, gunRec: BodyRec | undefined, swayX: number, bobY: number,
  ): { heldRec: BodyRec | undefined; carried: boolean } {
    const rig = inst.rig
    const ent = inst.ent
    // A wielded weapon owns the lead arm — carry/beam only with free hands.
    const held = busy || gunRec ? undefined : this.heldByOwner.get(ent.owner) // one shared pass, O(1) here
    let heldRec: BodyRec | undefined
    let carried = false
    if (held && held.id !== ent.id) {
      const r = world.bodies.get(held.partIds.values().next().value ?? -1)
      if (r && !r.fixed) {
        heldRec = r
        if (held.partIds.size === 1) {
          // Carry anchor: SAME size-adaptive formula as the pawn script
          // (carryAnchorFor — single source), with enter/stay hysteresis
          // so spring lag during sprints can't flicker the pose.
          const anchor = carryAnchorFor(geomBoundRadius(r.geom))
          this.ctx.vG.set(anchor[0], anchor[1], anchor[2]).applyQuaternion(this.ctx.qB).add(this.ctx.vA)
          const dx = r.currPos[0] - this.ctx.vG.x
          const dy = r.currPos[1] - this.ctx.vG.y
          const dz = r.currPos[2] - this.ctx.vG.z
          const rr = inst.carryId === held.id ? 0.95 : 0.6
          carried = dx * dx + dy * dy + dz * dz < rr * rr
        }
        if (!carried) {
          // Beam-point only when it plausibly reads as held: in front of
          // the character, within beam range, and actually moving —
          // authority also lingers on merely-bumped props, and pointing
          // at those reads as a broken rig.
          const ox = r.currPos[0] - this.ctx.vA.x
          const oy = r.currPos[1] - this.ctx.vA.y
          const oz = r.currPos[2] - this.ctx.vA.z
          this.ctx.vN.set(0, 0, -1).applyQuaternion(this.ctx.qB)
          const dist = Math.sqrt(ox * ox + oy * oy + oz * oz)
          const front = dist > 0.01 ? (ox * this.ctx.vN.x + oy * this.ctx.vN.y + oz * this.ctx.vN.z) / dist : 0
          const ovx = (r.currPos[0] - r.prevPos[0]) / DT
          const ovy = (r.currPos[1] - r.prevPos[1]) / DT
          const ovz = (r.currPos[2] - r.prevPos[2]) / DT
          const objSpeed = Math.sqrt(ovx * ovx + ovy * ovy + ovz * ovz)
          if (dist > 30 || front < 0.25 || objSpeed < 0.6) heldRec = undefined
        }
      }
    }
    inst.carryId = carried && held ? held.id : 0
    inst.carryBlend = ease(inst.carryBlend, heldRec ? 1 : 0, dt, 12)
    if (heldRec && inst.carryBlend > 0.02) {
      this.ctx.buildChestFrame(inst, rig, swayX, bobY)

      // Interpolated object pose (shared convention) + hand spread.
      sampleBodyPose(heldRec, alpha, this.ctx.vT, this.ctx.qA)
      const gh = geomHalfExtents(heldRec.geom)
      const halfW = carried ? Math.min(0.45, Math.max(0.08, Math.max(gh[0], gh[2]))) + 0.045 : 0
      this.ctx.vN.set(1, 0, 0).applyQuaternion(this.ctx.qB) // pawn right axis

      const L1 = -rig.bones.foreArmL.pivot[1]
      const L2 = -rig.bones.handL.pivot[1]
      const w = inst.carryBlend * (carried ? 1 : 0.85)
      for (const side of ['L', 'R'] as const) {
        if (!carried && side === 'L') continue // far point: lead arm only
        const armDef = rig.bones[`arm${side}`]
        const sgn = side === 'L' ? -1 : 1
        this.ctx.vG.copy(this.ctx.vT).addScaledVector(this.ctx.vN, sgn * halfW)
        this.ctx.vG.applyMatrix4(this.ctx.mChestInv)
        // Hands never cross the midline — arms can't pass through the chest.
        if (side === 'L') this.ctx.vG.x = Math.min(this.ctx.vG.x, -MIDLINE_HAND * inst.body.radius)
        else this.ctx.vG.x = Math.max(this.ctx.vG.x, MIDLINE_HAND * inst.body.radius)
        // Per-side roll: wide outward, small inward (never into the torso).
        const ik = solveTwoBone(
          this.ctx.vG.x - armDef.pivot[0],
          this.ctx.vG.y - armDef.pivot[1],
          this.ctx.vG.z - armDef.pivot[2],
          L1, L2, 1, // elbows bend FORWARD (opposite of knees)
          side === 'L' ? -1.5 : -0.3,
          side === 'L' ? 0.3 : 1.5,
          ARM_MIN_D * inst.body.arm,
          inst.body.arm,
        )
        blendAngle(inst.angles, `arm${side}`, w, ik.pitch, ik.roll)
        blendAngle(inst.angles, `foreArm${side}`, w, ik.bend)
        // Carried props get flat palms pressed on the sides; the beam
        // points — index out, the rest curled.
        this.ctx.blendHandPose(inst, side, w, carried ? HAND_OPEN : HAND_POINT)
      }
    }
    return { heldRec, carried }
  }

  /** Per-frame hand pose target (pre-easing) — the resting default. */
  private handTargets(t: Record<string, Partial<Euler3>>, side: 'L' | 'R', p: HandPose): void {
    t[`hand${side}`] = { x: p.palm }
    t[`index${side}`] = { x: p.index }
    t[`fingers${side}`] = { x: p.fingers }
    t[`thumb${side}`] = { x: p.thumb }
  }

  /**
   * Hard-landing hand-plant: the right hand posts on the ground down-and-forward
   * of the pelvis (the "superhero" absorb), palm-down. Probed straight down from
   * a point ahead of the body; weight is the eased plantBlend. Same derived IK as
   * the vault plant — probe + solve on every replica, zero netcode.
   */
  private plantArms(world: SimWorld, inst: RigInst, swayX: number, bobY: number): void {
    const rig = inst.rig
    const w = inst.land.plantBlend
    if (w < 0.02 || !rig.bones.armR) return
    this.ctx.vN.setFromMatrixColumn(this.ctx.mRoot, 2).negate()
    this.ctx.vN.y = 0
    if (this.ctx.vN.lengthSq() < 1e-4) return
    this.ctx.vN.normalize()
    const fx = this.ctx.vN.x
    const fz = this.ctx.vN.z
    // Plant point: forward of the pelvis and a hair to the (right) plant side.
    const hx = this.ctx.vA.x + fx * LAND_HAND_FWD - fz * LAND_HAND_SIDE
    const hz = this.ctx.vA.z + fz * LAND_HAND_FWD + fx * LAND_HAND_SIDE
    const g = world.raycast([hx, this.ctx.vA.y + 0.3, hz], [0, -1, 0], 1.6, inst.ent.id, undefined, {
      excludeSensors: true,
    })
    if (!g || g.normal[1] < 0.6) return
    this.ctx.buildChestFrame(inst, rig, swayX, bobY)
    // Palm DOWN on the ground: fingertips forward (−y_h), palm to the up-normal.
    this.ctx.vB.set(fz, 0, -fx)
    this.ctx.vG.set(-fx, 0, -fz)
    this.ctx.vN.set(0, 1, 0)
    this.ctx.mLocal.makeBasis(this.ctx.vB, this.ctx.vG, this.ctx.vN)
    this.ctx.qC.setFromRotationMatrix(this.ctx.mLocal)
    this.ctx.reachArm(inst, rig, 'R', g.point[0], g.point[1] + 0.015, g.point[2], w, -0.3, 1.5)
    this.ctx.conformHand(inst, rig, 'R', w, 1.9)
    blendAngle(inst.angles, 'indexR', w, HAND_OPEN.index)
    blendAngle(inst.angles, 'fingersR', w, HAND_OPEN.fingers)
    blendAngle(inst.angles, 'thumbR', w, HAND_OPEN.thumb)
  }

  /**
   * Wall avoidance (the Uncharted / AC move). Probes for a nearby static wall
   * beside the character and drives two things: a proximity `avoid` weight that
   * the whole-body skirt reads (see the body overlay above — works even with no
   * free hand), and, when a hand IS free, a ward/brace where the palm conforms
   * flat to the surface with the contact point trailing the body. Pure derived
   * state: probes + IK on every replica, zero netcode, same trick as foot plants.
   */
  private wallTouch(
    world: SimWorld, inst: RigInst, rec: BodyRec,
    freeL: boolean, freeR: boolean, ok: boolean,
    vx: number, vz: number, speed: number, swingN: number,
    cr: number, swayX: number, bobY: number, dt: number,
  ): void {
    const t = inst.touch
    const rig = inst.rig
    if (rig.bones.armL?.parent === undefined) return
    // Probe both free sides at chest height (drops with the crouch).
    const ox = rec.currPos[0]
    const oy = rec.currPos[1] + 0.4 - cr * 0.3
    const oz = rec.currPos[2]
    this.ctx.vB.setFromMatrixColumn(this.ctx.mRoot, 0) // pawn right axis (unit, flat)
    let side: 'L' | 'R' | null = null
    let hit: RaycastHit | null = null
    // Probe BOTH sides whenever grounded — NOT gated on a free hand — so the
    // body skirts a nearby wall even while the hands are busy (wielding). A
    // free hand adds the ward/brace on top (below).
    if (ok && speed < TOUCH_MAX_SPEED) {
      const probe = (sx: number): RaycastHit | null =>
        world.raycast([ox, oy, oz], [this.ctx.vB.x * sx, 0, this.ctx.vB.z * sx], TOUCH_RAY * inst.body.arm, inst.ent.id, undefined, {
          excludeSensors: true,
        })
      // A live avoidance holds on through the wider release band (hysteresis);
      // dynamic bodies are excluded — skirting a crate that then moves reads
      // broken.
      const staggering = (inst.ent.animFlags & AnimFlags.STAGGER) !== 0
      const valid = (h: RaycastHit | null, engaged: boolean): boolean =>
        h !== null &&
        h.distance < (engaged ? TOUCH_RELEASE : TOUCH_ENGAGE) * inst.body.radius &&
        Math.abs(h.normal[1]) < TOUCH_WALL_NY &&
        // …or a VEHICLE while staggering — the side-ward palm on the door
        // panel; same exception as wallBrace, same two gates.
        (!h.body.isDynamic() || (staggering && h.body.mass() > BRACE_VEHICLE_MASS))
      const hL = probe(-1)
      const hR = probe(1)
      const vL = valid(hL, t.side === 'L' && t.avoid > 0.1)
      const vR = valid(hR, t.side === 'R' && t.avoid > 0.1)
      if (vL && vR) side = hL!.distance <= hR!.distance ? 'L' : 'R'
      else if (vL) side = 'L'
      else if (vR) side = 'R'
      hit = side === 'L' ? hL : side === 'R' ? hR : null
    }
    // Switching sides fades the old avoidance out before the new one engages.
    if (side !== null && side !== t.side) {
      if (t.avoid < 0.06) t.side = side
      else {
        side = null
        hit = null
      }
    }
    // Presence fades across the top of the speed band instead of gating, so
    // breaking into a sprint STRAIGHTENS the body rather than toggling it.
    const presence =
      side !== null && hit !== null ? Math.min(1, Math.max(0, (TOUCH_MAX_SPEED - speed) / 1.2)) : 0
    // Body-avoid needs no free hand; the ward/brace weight does.
    const handFree = side === 'L' ? freeL : side === 'R' ? freeR : false
    if (t.avoid < 0.06 && presence > 0.01) t.glance = 0.8 // just noticed the wall — glance
    t.glance = Math.max(0, t.glance - dt)
    t.avoid = ease(t.avoid, presence, dt, TOUCH_AVOID_EASE)
    t.blend = ease(t.blend, handFree ? presence : 0, dt, TOUCH_EASE)
    if (presence > 0.01 && hit) {
      // Contact target: led ahead along travel (projected onto the wall),
      // riding the gait with a whisper of bob plus a slow height wander so
      // a long wall never reads as a laser line. The eased point TRAILS the
      // target — that drag is what reads as touching rather than tracking.
      this.ctx.vN.set(hit.normal[0], hit.normal[1], hit.normal[2])
      const vdotn = vx * this.ctx.vN.x + vz * this.ctx.vN.z
      this.ctx.vG.set(vx - this.ctx.vN.x * vdotn, 0, vz - this.ctx.vN.z * vdotn).multiplyScalar(TOUCH_LEAD)
      if (this.ctx.vG.length() > 0.35) this.ctx.vG.setLength(0.35)
      this.ctx.vT.set(
        hit.point[0] + this.ctx.vG.x,
        hit.point[1] +
          Math.sin(inst.phase * 2) * 0.015 * swingN +
          Math.sin(inst.idle * 0.6 + (t.side === 'L' ? 2.1 : 0)) * 0.035,
        hit.point[2] + this.ctx.vG.z,
      )
      if (t.avoid < 0.06) {
        t.point.copy(this.ctx.vT)
        t.normal.copy(this.ctx.vN)
      } else {
        t.point.lerp(this.ctx.vT, Math.min(1, dt * TOUCH_FOLLOW))
        t.normal.lerp(this.ctx.vN, Math.min(1, dt * TOUCH_FOLLOW)).normalize()
      }
      // Finger tilt follows travel through its own ease — palm roll can't
      // snap when the body starts or stops.
      this.ctx.vG.set((vx - this.ctx.vN.x * vdotn) * 0.12, 0, (vz - this.ctx.vN.z * vdotn) * 0.12)
      if (this.ctx.vG.length() > 0.9) this.ctx.vG.setLength(0.9)
      t.tangent.lerp(this.ctx.vG, Math.min(1, dt * 6))
    }
    // Closeness: fingertips-only at reach's edge, full flat palm close in.
    // Stored on the state (the body overlay reads it too); needs t.point, so
    // it's computed here whether or not a hand is free.
    const dx = t.point.x - ox
    const dz = t.point.z - oz
    // Closeness runs across the SAME scaled band the engage test used, or a
    // big body reads as pressed against a wall it is still a stride from.
    const tRel = TOUCH_RELEASE * inst.body.radius
    t.close = Math.min(1, Math.max(0, (tRel - Math.sqrt(dx * dx + dz * dz)) / (tRel - 0.55 * inst.body.radius)))
    if (t.blend < 0.02) return // no free hand → body avoid is updated; skip the hand ward
    // Smoothstepped weight: the ward eases INTO the contact and settles,
    // rather than lerping linearly onto it.
    const w = smoothstep(t.blend)
    const s = t.side
    const c = t.close

    this.ctx.buildChestFrame(inst, rig, swayX, bobY)
    // Fingers tilt toward the eased travel tangent as the palm lands.
    this.ctx.handOnWall(inst, rig, s, t.point, t.normal, t.tangent.x, t.tangent.z, c, w)
  }

  /**
   * Frontal wall brace: probe straight ahead; if a wall with no reachable lip
   * is close in front (the caller gates out climbing states), the free hand(s)
   * plant flat on it — BOTH when both are free (a run brace), one near-center
   * when the other is busy (wielding/carrying). The torso pull-up + running-slam
   * absorb ride the pose targets (see the wall-brace body-language block).
   * Derived: probe + IK per replica, zero netcode — the sibling of the ward.
   */
  private wallBrace(
    world: SimWorld, inst: RigInst, rec: BodyRec,
    freeL: boolean, freeR: boolean, ok: boolean,
    fwdSpeed: number, cr: number, swayX: number, bobY: number, dt: number,
  ): void {
    const b = inst.brace
    const rig = inst.rig
    if (rig.bones.armL?.parent === undefined) return
    // Probe from chest/shoulder height along facing, DROPPING with the crouch so
    // the braced hands land at the (lowered) chest, not up in the air. The pawn
    // is yaw-locked, so mRoot's Z column is horizontal; forward is its negation.
    const ox = rec.currPos[0]
    const oy = rec.currPos[1] + (BRACE_PROBE_H - cr * BRACE_CROUCH_DROP) * inst.body.height
    const oz = rec.currPos[2]
    this.ctx.vG.setFromMatrixColumn(this.ctx.mRoot, 2)
    const fLen = Math.sqrt(this.ctx.vG.x * this.ctx.vG.x + this.ctx.vG.z * this.ctx.vG.z) || 1
    const fx = -this.ctx.vG.x / fLen
    const fz = -this.ctx.vG.z / fLen
    let hit: RaycastHit | null = null
    if (ok && fwdSpeed > -0.1) {
      const h = world.raycast([ox, oy, oz], [fx, 0, fz], BRACE_RAY * inst.body.arm, inst.ent.id, undefined, {
        excludeSensors: true,
      })
      const engaged = b.blend > 0.1
      // Static geometry as always — plus THE VEHICLE EXCEPTION (combat-feel
      // 3/5): while the pawn is staggering, a massive dynamic body counts as
      // a wall too, which is the GTA IV read the whole internet still
      // praises — shoved by a car, the hands go to the bonnet and push. Mass
      // gates it to vehicles (a truck is ~2000 kg; the heaviest carryable
      // crate is 30), the replicated STAGGER flag gates it to the stumble,
      // and both gates keep the goldens byte-identical (nothing golden
      // staggers). Derived per replica: probe + IK, zero netcode.
      const staggering = (inst.ent.animFlags & AnimFlags.STAGGER) !== 0
      if (
        h !== null &&
        h.distance < (engaged ? BRACE_RELEASE : BRACE_ENGAGE) * inst.body.radius &&
        Math.abs(h.normal[1]) < TOUCH_WALL_NY &&
        (!h.body.isDynamic() || (staggering && h.body.mass() > BRACE_VEHICLE_MASS))
      ) {
        hit = h
      }
    }
    const target = hit
      ? Math.min(1, Math.max(0, (BRACE_RELEASE * inst.body.radius - hit.distance) / ((BRACE_RELEASE - BRACE_NEAR) * inst.body.radius)))
      : 0
    // A running slam: a fast approach that suddenly stalls against the wall.
    if (hit && b.prevFwd > BRACE_HIT_SPEED && fwdSpeed < b.prevFwd - BRACE_HIT_DROP) b.hit = 1
    b.prevFwd = fwdSpeed
    b.hit = Math.max(0, b.hit - dt / BRACE_HIT_DECAY)
    b.blend = ease(b.blend, target, dt, BRACE_EASE)
    if (hit) {
      this.ctx.vN.set(hit.normal[0], hit.normal[1], hit.normal[2])
      this.ctx.vT.set(hit.point[0], hit.point[1], hit.point[2])
      if (b.blend < 0.06) {
        b.point.copy(this.ctx.vT)
        b.normal.copy(this.ctx.vN)
      } else {
        b.point.lerp(this.ctx.vT, Math.min(1, dt * BRACE_FOLLOW))
        b.normal.lerp(this.ctx.vN, Math.min(1, dt * BRACE_FOLLOW)).normalize()
      }
    }
    if (b.blend < 0.02) return
    const w = smoothstep(b.blend)
    this.ctx.buildChestFrame(inst, rig, swayX, bobY)
    // Both palms when both hands are free (the run brace); a single hand plants
    // near-center when the other is busy. Fingers up (zero tangent), full palm.
    const both = freeL && freeR
    const spread = BRACE_HAND_SPREAD * inst.body.radius
    if (freeL) this.braceHand(inst, rig, 'L', b, both ? -spread : -spread * 0.4, w)
    if (freeR) this.braceHand(inst, rig, 'R', b, both ? spread : spread * 0.4, w)
  }

  /** One braced palm: contact = the brace point offset along the wall by `off`
   *  (the surface lateral axis = up × normal), then the shared hand-on-wall IK. */
  private braceHand(inst: RigInst, rig: RigDef, s: 'L' | 'R', b: BraceState, off: number, w: number): void {
    this.ctx.vP.set(0, 1, 0).cross(b.normal)
    if (this.ctx.vP.lengthSq() < 1e-4) this.ctx.vP.set(1, 0, 0)
    else this.ctx.vP.normalize()
    this.ctx.vP.multiplyScalar(off).add(b.point)
    this.ctx.handOnWall(inst, rig, s, this.ctx.vP, b.normal, 0, 0, 1, w)
  }

}
