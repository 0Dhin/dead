import * as THREE from 'three'
import { geomHalfExtents, BODY, deriveBodyDims, qRotate, AnimFlags, type BodyMorph, type EntityInst, type SimWorld } from '@schizo/engine'
import type { RigDef, Views } from '../def'
import { morphRig } from './rig/morph'
import { applyAvatarDissolve } from './cel'
import { readSetting } from '../ui/hud'
import { WIELD_BONE, type AttachFrame, type RigRenderer } from './rig'

/**
 * VRM avatars (ViewDef.avatar): a skinned humanoid draped over the POSED
 * prim skeleton. The rig driver keeps computing exactly what it always has
 * (the golden digests never move); this layer retargets the posed bone WORLD
 * transforms onto the VRM's normalized humanoid bones each frame:
 *
 *   rest correspondence is defined in the BODY frame — the fy bone's rest
 *   orientation there is its BoneDef.rot chain; a normalized VRM bone's is
 *   identity. So per bone:
 *     target_world = qBody ∘ faceFix ∘ (qBody⁻¹ ∘ q_fyWorld ∘ chain⁻¹)
 *   and the node's local rotation = parentWorld⁻¹ ∘ target_world.
 *
 * Same-proportioned avatars track the animation exactly; different
 * proportions inherit rotation-true poses with foot-contact drift (the
 * normalized-bone trade every retargeter makes). Spring bones (hair/cloth)
 * run via vrm.update. The prim rig hides once the avatar binds. First
 * person hides named head meshes on the posed body. three-vrm setup()
 * copies do not follow our rebuilt humanoid — they sit at bind pose.
 */

export interface AvatarSkin {
  /** .vrm asset URL (vite `?url` import, or a user-dropped blob URL). */
  src: string
  /** fy rig bone → VRM humanoid bone. Defaults cover the stock biped. */
  boneMap?: Record<string, string>
  /** Manual scale TRIM multiplied on top of the auto-fit (the VRM is scaled to
   *  the pawn's body height by default). 1 / omitted = pure auto-fit; use this
   *  only to nudge an avatar whose mesh runs tall/short of its skeleton. */
  scale?: number
  /** Extra yaw (rad) if an avatar's authoring convention faces backwards —
   *  three-vrm normalizes VRM0/VRM1 facing, so the default is 0. */
  faceYaw?: number
  /** Optional clip bank (animlib.glb) — ATTACK ONE-SHOTS ONLY. Mixamo-rest
   *  bake, then clipAction on the raw skeleton (yexzu). Normalized T-pose is
   *  what put arms up. The mixer plays the scratch on the landed swipe and
   *  owns the pose for its duration; walk/idle stay procedural. */
  attackClips?: string
  /** Extra metres on the CLIP hip sit. Negative drops the mesh onto the
   *  floor — Mixamo idle/walk sit above the capsule sole. Doll retarget
   *  keeps the measured offset. */
  hipFit?: number
  /** Manual TRIM on the hanging grip's palm nudge (`GRIP_TRIM_IN`/`UP`). The
   *  LIFT that puts a hanging avatar's hands on the ledge is measured and needs
   *  nothing here; this scales only the last knuckle-sized push onto the hold,
   *  which no humanoid bone reports. 1 / omitted = the stock knuckle. */
  gripFit?: number
  /** Manual TRIM on the measured gear fit (see `measureGearScale`), for the
   *  case the measurement cannot cover: how far a pack stands off a back is
   *  set by torso DEPTH, and no humanoid bone reports it, so the fit borrows
   *  the lateral span. Raise this if gear sits too tight on a barrel-chested
   *  avatar, lower it if it floats off a slim one. 1 / omitted = pure fit. */
  gearFit?: number
}

/** The stock biped's bones → VRM humanoid names (VRM 1.0 vocabulary). */
export const DEFAULT_VRM_BONE_MAP: Record<string, string> = {
  pelvis: 'hips',
  belly: 'spine',
  chest: 'chest',
  neck: 'neck',
  head: 'head',
  // NOTE the shoulders are deliberately absent. The prim rig's `shoulderL/R`
  // are decorative CAPS — parented to the chest, with no children, because the
  // arm hangs off the chest too. A VRM's `leftShoulder` is a real joint with a
  // positional offset to the upper arm, so driving it from the cap can only
  // DISPLACE where the arm starts: it cannot help the arm's orientation,
  // because `leftUpperArm`'s world rotation is set absolutely on the next line
  // regardless of its parent. Driving it therefore swung the arm root into the
  // torso and the arms read as glued to the body with no shoulder line.
  // Left at their bind rest, the VRM's own shoulders keep the arm roots
  // anatomically placed and the upper arm carries all the motion — which is
  // what every retargeter does when the source rig has no true shoulder joint.
  armL: 'leftUpperArm',
  foreArmL: 'leftLowerArm',
  handL: 'leftHand',
  armR: 'rightUpperArm',
  foreArmR: 'rightLowerArm',
  handR: 'rightHand',
  thighL: 'leftUpperLeg',
  shinL: 'leftLowerLeg',
  footL: 'leftFoot',
  thighR: 'rightUpperLeg',
  shinR: 'rightLowerLeg',
  footR: 'rightFoot',
  indexL: 'leftIndexProximal',
  indexR: 'rightIndexProximal',
  fingersL: 'leftMiddleProximal',
  fingersR: 'rightMiddleProximal',
  thumbL: 'leftThumbProximal',
  thumbR: 'rightThumbProximal',
}

/**
 * THE JOINTS BELOW THE KNUCKLE — why a retargeted hand needs a second pass.
 *
 * The bone map above drives ONE joint per finger, because the prim rig has one
 * bone per finger. A VRM has three, and the two below the knuckle are mapped by
 * nothing: `leftIndexIntermediate` and `leftIndexDistal` sit at their rest
 * forever. Worse, `fingers` on the prim is the middle/ring/little BLOCK, so the
 * ring and little fingers have no driver at all — measured on the stock avatar
 * at idle, the drawn hand bent 39.5° at the index knuckle, 44.2° at the middle,
 * and 0.0° everywhere else: two bent knuckles and three dead-straight fingers,
 * which is the play-paddle.
 *
 * So each mapped knuckle lends its bend to the joints under it, and the two
 * fingers nobody maps take the middle's — which is what that block already
 * means on the prim.
 *
 * ANATOMY, not a guess: a relaxed hand carries roughly MCP 25° / PIP 40° /
 * DIP 15°, a firm grip roughly 75° / 90° / 60°. One fixed pair of ratios cannot
 * hit both, and this pair splits the difference where it matters — it draws
 * HAND_RELAX as 29°/29°/17° (a soft curl) and HAND_PISTOL as 76°/76°/45° (a
 * closed fist), which are the two poses the game actually holds a hand in.
 */
const FINGER_MID = 1 // the middle joint bends with the knuckle…
const FINGER_TIP = 0.6 // …and the tip takes rather less
/** The thumb opposes rather than curls, and one that rolls up like a finger
 *  reads as a claw — so it lends less of its bend down the chain. */
const THUMB_MID = 0.6
const THUMB_TIP = 0.4

/** VRM finger families and which prim bone bends each. Ring and little are
 *  deliberately driven by `fingers`: on the prim they ARE the middle. */
const FINGER_FAMILIES = [
  { fy: 'index', vrm: 'Index' },
  { fy: 'fingers', vrm: 'Middle' },
  { fy: 'fingers', vrm: 'Ring' },
  { fy: 'fingers', vrm: 'Little' },
  { fy: 'thumb', vrm: 'Thumb' },
] as const

/**
 * The bones a hands-bearing pose puts on the hold — the ones whose landing
 * `gripLift` is measured against. Both, averaged: a hang grips the lip with
 * two hands and a vault plants one, and averaging what is there is right for
 * both (one hand's own sideways offset is not a vertical error to chase).
 */
const GRIP_BONES = new Set(['handL', 'handR'])

/**
 * How far the grip correction may move a body, in metres.
 *
 * Same reasoning and the same quarter-of-a-body scale as `hipOffsetY`'s clamp:
 * past this the avatar is not differently proportioned, it is the wrong rig,
 * and silently dragging it into place would hide that. Absolute rather than a
 * fraction because this one is applied to bodies of every size in the same
 * scene, and the shipped spread already runs from −0.04 m (superzombie, which
 * over-reaches) to +0.26 m (tinyzombie).
 */
const GRIP_LIFT_LIMIT = 0.45

/**
 * THE LAST MILLIMETRES, and the one part of the grip that is a TRIM rather than
 * a measurement (ADR 0065).
 *
 * `gripLift` aligns the two skeletons' WRISTS exactly. It cannot align their
 * PALMS, because the prim's authored grip puts its own palm box on the lip —
 * 85 mm long and 50 mm thick, with the knuckles a further 60 mm on — and no
 * humanoid bone reports where a VRM's palm surface is. A rig that stops at the
 * wrist (`body-alt.vrm`, 21 bones) has nothing to measure even in principle.
 * Same shape of gap as `gearFit`'s: "DEPTH has no skeletal span to measure".
 *
 * So wrists aligned still drew the bent knuckles a knuckle's depth INSIDE the
 * face. These aim the avatar's hand at `primHand + trim` instead of at the prim
 * hand itself — IN along the facing direction and UP along the lip's normal,
 * along the body's own facing (which the sim holds square to the wall through
 * a hang) so the nudge follows the hold rather than a world axis.
 *
 * Sized as a knuckle, not by taste: 20 mm is the prim palm's half-thickness
 * plus a little, 12 mm lifts the palm clear of the edge it is resting on. Both
 * scale with the body (a giant's knuckles are a giant's), and `skin.gripFit`
 * trims them per avatar for a hand far off the usual proportions.
 */
export const GRIP_TRIM = { in: 0.02, up: 0.012 } as const
const GRIP_TRIM_IN = GRIP_TRIM.in
const GRIP_TRIM_UP = GRIP_TRIM.up

/** Identity, for slerping a partial bend out of a full one. Module-level and
 *  never written — the per-frame pass must not allocate. */
const NO_BEND = new THREE.Quaternion()

/**
 * Uniform scale that fits a VRM of measured standing height `vrmHeight` to the
 * canonical BODY height, times an optional manual trim. Pure so the fit law is
 * unit-tested without three.js/VRM. A zero/degenerate measurement falls back to
 * no fit (just the trim), so a mesh that fails to measure isn't crushed.
 */
export function avatarFitScale(vrmHeight: number, manualScale = 1, bodyHeight = BODY.capsuleHeight): number {
  const fit = vrmHeight > 1e-3 ? bodyHeight / vrmHeight : 1
  return manualScale * fit
}

/**
 * THE AVATARS SWITCH — off draws the PRIM rig instead of the skinned mesh.
 *
 * Exported so content declares the setting against the string this file reads;
 * the framework cannot import content, and the alternative is the name written
 * twice, which is what the audio volumes do.
 *
 * RENDER-ONLY, which is what makes it legal as a per-client setting at all
 * (`content/world/quality.view.ts`, rule 1): both halves are posed by the same
 * procedural animation off the same replicated state, so two players on
 * different settings see the same fight. The game mode had to be a world seed
 * for exactly the opposite reason (ADR 0042).
 *
 * Why it is worth having, and what it measured: docs/animation-scale.md.
 *
 * It does NOT turn dismemberment on. `LIMB_DETACH` is sim state and stays a
 * spawn param; prims only make ADR 0015's result visible.
 *
 * Stored as a choice INDEX over `['Avatars', 'Prims']`, so `'1'` is prims and
 * `'0'` avatars. ABSENT is the game's call (`setAvatarsDefault`): the framework
 * says avatars, and this game's boot says prims (user call, 2026-10-14 — prims
 * are the body dismemberment can be seen on). The key was renamed from
 * `gfx.avatars` so a phone that once stored the old default starts fresh.
 */
export const AVATARS_SETTING_KEY = 'gfx.bodies'

let avatarsDefault = true

/** What `avatarsEnabled` answers when nothing is stored. A game sets it once
 *  at boot, before the first frame; tests never call it, so they keep avatars. */
export function setAvatarsDefault(on: boolean): void {
  avatarsDefault = on
}

/** Polled per frame, like `render/audio.ts`'s volumes: a setting is a plain
 *  localStorage key with no change event, so polling is what makes the menu
 *  toggle land on the next frame rather than the next reload. */
export function avatarsEnabled(): boolean {
  const v = readSetting(AVATARS_SETTING_KEY)
  return v === null ? avatarsDefault : v !== '1'
}

/**
 * How often a strided avatar updates, by the rig's own distance band.
 *
 * The same numbers `rig.ts` uses (`RIG_LOD_STRIDE_MID`/`_FAR`), and
 * deliberately so: the retarget reads the rig's posed skeleton, so an avatar
 * sampling on a DIFFERENT stride than the pose it is copying would alias
 * against it — beating slowly in and out of step instead of simply being
 * coarse. Same beat, one frame behind, which is what the rig's own
 * publish-a-whole-transform rule already accounts for.
 */
const AVATAR_STRIDE_MID = 2
/**
 * ⚠ COUPLED TO `AVATAR_DROP_M` BELOW, and currently near-unreachable because
 * of it: the drop radius is 50 m and the rig's far band also begins at 50 m,
 * so a skinned body is torn down at the same distance the far stride would
 * start carrying it. It survives as the safety net for the case where somebody
 * pushes the drop radius out — raise that and this immediately starts doing
 * work again, which is the intended relationship rather than a leftover.
 */
const AVATAR_STRIDE_FAR = 4

/**
 * THE AVATAR DISTANCE LOD — past this, a body draws as the prim rig it has
 * been posing all along (docs/animation-scale.md §5 phase 4).
 *
 * Why this is the lever that stops draw calls scaling with horde size, and
 * what it measured: docs/animation-scale.md §5 phase 4.
 *
 * 50 m is where the rig's own far band starts, so the body already has no foot
 * IK and no wall probes there — one fidelity cliff rather than two. The fog
 * starts at 25 and is deep by here.
 *
 * THE 8 m GAP IS NOT OPTIONAL. A bind clones a whole scene graph and rebuilds
 * its spring-bone manager, so a body loitering on the boundary would do that
 * every frame. Same shape as the doll's own 20/16 m sleep/wake.
 */
const AVATAR_DROP_M = 50
const AVATAR_KEEP_M = 42
const AVATAR_DROP_D2 = AVATAR_DROP_M * AVATAR_DROP_M
const AVATAR_KEEP_D2 = AVATAR_KEEP_M * AVATAR_KEEP_M

/**
 * THE AVATAR BUDGET — at most this many skinned bodies exist at once, the
 * nearest ones, whatever the crowd density (2026-08-24).
 *
 * Distance alone does not bound the count: measured live at
 * `?mode=sandbox&horde=300`, 83 bodies stood inside 50 m, and 83 VRM subtrees
 * is ~10,000 extra Object3Ds that every world pass traverses and
 * matrix-updates — render CPU read 15.4 ms/frame with avatars against 3.0
 * with prims, GPU 4.5 against 1.6, and the fps halved. The cost is
 * ~0.15 ms/avatar/frame and it scales with CROWD DENSITY, which is the one
 * thing a horde game guarantees.
 *
 * A cap is honest about what fidelity buys: nobody visually parses eighty
 * skinned zombies — the nearest two dozen carry the look, and a prim body at
 * rank 30 in a crush is indistinguishable in the press. 24 puts the avatar
 * pass near 3.5 ms CPU at worst, inside a 60 fps frame's render share.
 *
 * The RANK hysteresis is the same argument as the 42/50 m distance pair one
 * block up: a bind clones a scene graph and rebuilds a spring-bone manager,
 * so a body oscillating around rank 24 must not bind and tear down per
 * crossing. Bound bodies survive to rank `AVATAR_MAX + AVATAR_MAX_HYST`;
 * candidates bind only while a slot is genuinely free.
 */
const AVATAR_MAX = 32
const AVATAR_MAX_HYST = 6
/**
 * Rank penalty for a body OUTSIDE the camera frustum: added to its d² so
 * every on-screen candidate outranks every off-screen one, with distance
 * ordering preserved inside each group.
 *
 * The budget's first live viewing found the miss (2026-08-24): "some zombies
 * stay as prims" in a big horde — and several of the skinned slots were
 * standing BEHIND the camera. A skin you cannot see is a slot spent on
 * nothing, so visibility outranks distance. Larger than any reachable d²
 * (DROP_D2 is 2500), so the two groups can never interleave.
 */
const AVATAR_OFFSCREEN_PENALTY = 1e6
/**
 * …and what a CORPSE adds, for the same reason one tier down: a corpse now
 * lies where it fell for 45 s (`content/creatures/corpse.ts`), so on distance
 * alone a body at your feet takes one of the 32 skins from the one walking at
 * you. Half the off-screen penalty, so the four groups stay ordered and can no
 * more interleave than the two above: visible-living (≤ 2 500) →
 * visible-dead (≤ 502 500) → hidden-living (≤ 1 002 500) → hidden-dead.
 */
const AVATAR_DEAD_PENALTY = 5e5
/** Metres of slack on the frustum test, so a body half a step off-screen
 *  keeps its skin — the camera pans back and it is already dressed. */
const AVATAR_FRUSTUM_SLACK = 2
/**
 * Frames a body must stay evicted-ranked before its skin is torn down. Rank
 * hysteresis handles bodies drifting across the boundary; this handles the
 * CAMERA — a quick look behind re-ranks the whole field twice in a second,
 * and without the grace that is a teardown-and-rebind storm for bodies that
 * were on screen the whole fight. ~0.75 s: a flick comes back inside it, a
 * real turn commits past it.
 */
const AVATAR_EVICT_GRACE_FRAMES = 45
/**
 * Binds admitted per frame. A wave crossing the keep radius together would
 * otherwise clone up to `AVATAR_MAX` scene graphs in one frame — a visible
 * hitch on the exact frame the horde arrives. Two per frame fills an empty
 * budget in ~0.2 s, which reads as bodies resolving out of the fog rather
 * than as a stall.
 */
const AVATAR_BINDS_PER_FRAME = 2
/** Exported for the tests — the budget's three numbers, so the suite pins the
 *  contract against the real constants instead of retyping them. */
export const AVATAR_BUDGET = {
  max: AVATAR_MAX,
  hyst: AVATAR_MAX_HYST,
  bindsPerFrame: AVATAR_BINDS_PER_FRAME,
} as const

/** Hoisted for the per-frame frozen-subtree recompose — a fresh closure per
 *  avatar per frame is the allocation the hot loops ban. */
const refreshNode = (n: THREE.Object3D): void => n.updateMatrix()

function destBone(vrm: VrmLike, hum: string): THREE.Object3D | null {
  return vrm.humanoid.getRawBoneNode?.(hum) ?? vrm.humanoid.getNormalizedBoneNode(hum)
}

/** The slice of three-vrm's VRM object this layer touches (injectable). */
export interface VrmLike {
  scene: THREE.Object3D
  humanoid: {
    getNormalizedBoneNode(name: string): THREE.Object3D | null
    getRawBoneNode?(name: string): THREE.Object3D | null
    autoUpdateHumanBones?: boolean
    /** three-vrm's normalized→raw pose transfer, alone — the crowd tier calls
     *  this instead of `VrmLike.update`, which would also run the springs. */
    update?(): void
  }
  /** VRM 0.0 dest — yexzu flips quat X/Z when playing baked clips on raw bones. */
  vrm0?: boolean
  update(dt: number): void
}

export type VrmLoader = (src: string) => Promise<VrmLike>

/** One retargeted bone, fully resolved at bind — the per-frame loop does no
 *  name lookups and allocates nothing. `c` is the constant correction C:
 *  maps the VRM bone's local limb axis onto the fy bone's, so matching the
 *  fy bone's world ROTATION makes the VRM limb point the right DIRECTION
 *  (the two skeletons use different bone-local axes — fy arm is -Y, a VRM
 *  arm is +X). */
/** One finger chain's followers: the joints under a driven knuckle (and, for
 *  the ring and little, the knuckle itself), resolved at bind. */
interface FingerFollow {
  /** The knuckle the retarget drives — where the bend is read from. */
  driver: THREE.Object3D
  /**
   * The inverse of that knuckle's local rotation when the prim finger sits at
   * its OWN rest.
   *
   * Identity is not this joint's zero: its local rotation carries both
   * skeletons' axis corrections baked in (`c_hand⁻¹ ∘ rot ∘ c_finger`), which
   * is why the stock avatar's straight-fingered idle measures 39.5° at the
   * index knuckle rather than the 20° `HAND_RELAX` actually asks for. Measuring
   * the bend from here is what stops that offset being lent down the finger —
   * most visibly on the thumb, whose prim bone rests splayed.
   */
  restInv: THREE.Quaternion
  joints: Array<{ node: THREE.Object3D; k: number }>
}

interface AvatarTarget {
  fyName: string
  node: THREE.Object3D
  c: THREE.Quaternion | null
  hips: boolean
  /** `c⁻¹`, precomputed, for the bones we publish an `AttachFrame` for: the
   *  node's world rotation is `faceFix ∘ primWorld ∘ c`, so right-multiplying
   *  by this recovers a rotation in the PRIM bone's basis. Null when this bone
   *  is not published (most of the skeleton — see `attachBonesOf`). */
  cInv: THREE.Quaternion | null
  /**
   * NON-target ancestors between this node and its nearest maintained
   * ancestor (a shallower target, or the refreshed root), top-down. The pose
   * loop recomposes these before trusting `parent.matrixWorld` — its old
   * claim, "the parent is either the refreshed root or a target processed
   * earlier", is FALSE across an unmapped intermediate like the VRM's
   * shoulder: nothing maintains that node mid-frame, so every attach frame
   * below it published a world position one render frame old. Measured with
   * the wield-lag probe: the drawn gun oscillated ±6 cm fore-aft against
   * the hand every frame at a 7 m/s run. Their locals are static (the
   * frozen subtree — springs move RAW bones, never these), so recomposing
   * is two matrix multiplies for the usual body: the two shoulders.
   */
  gap: readonly THREE.Object3D[]
}

/**
 * Bones whose drawn world frame gets published to the rig (`avatarBones`) so
 * things attached to the character ride the AVATAR instead of the prim under
 * it. The prim bone and the avatar's are far apart on a stylised body — 0.30 m
 * at the chest on the stock VRM, which is a backpack floating clear of a back.
 *
 * ASKED of the entity rather than listed here. A hard-coded set would be a
 * second copy of what `EntityDef.slots` already says, and the copy is what
 * rots: add a slot on a new bone and gear silently keeps hanging off the prim
 * skeleton, with nothing to notice it. This way a def that mounts to `armL`
 * gets `armL` published because it asked for it.
 */
function attachBonesOf(ent: EntityInst): Set<string> {
  const out = new Set<string>([WIELD_BONE])
  for (const slot in ent.def.slots) {
    const bone = ent.def.slots[slot].bone
    if (bone !== undefined) out.add(bone)
  }
  return out
}

/**
 * Per-axis rescale for each gear bone's `SlotDef.boneOffset`, from the two
 * skeletons' own measurements.
 *
 * The offsets are authored as *this body's surface + the item's clearance*
 * (`PLAYER_SLOTS` spells the arithmetic out: the holster's 0.21 is "pelvis
 * half-width 0.17 + the gun's thin half ~0.03"). Moving the socket to the
 * avatar's bone without touching the offset therefore hangs gear at the PRIM's
 * width off an avatar of a different one — 0.21 m out from a hip that is only
 * 0.11 m wide is a holster floating in the air beside the leg.
 *
 * Each axis takes the span that actually governs it — the same "scale by
 * dimension, not by taste" rule as ADR 0007's morph table:
 *
 * | bone | x, z | y |
 * |---|---|---|
 * | pelvis (holsters) | leg-root separation | hips→neck |
 * | chest (pack, sling) | shoulder separation | hips→neck |
 * | head (hats) | crown above the head bone | same |
 *
 * DEPTH (z) has no skeletal span to measure — no humanoid bone sits at the
 * front or back of a torso — so it borrows the lateral one. Bodies do not
 * generally narrow without also getting shallower, and being a little wrong on
 * how tightly a pack hugs is a far smaller error than the one this removes.
 *
 * A missing measurement scales by 1 rather than by a guess, and an avatar
 * proportioned like the prim gets exactly 1 on every axis — so the authored
 * numbers survive untouched, which is the same identity property the morph
 * rides on.
 */
function measureGearScale(
  vrm: VrmLike,
  map: Record<string, string>,
  rig: RigDef,
  restOf: (name: string) => THREE.Quaternion,
  fitted: THREE.Box3,
  skin: AvatarSkin,
): Map<string, THREE.Vector3> {
  const out = new Map<string, THREE.Vector3>()
  // Prim bone REST positions: each pivot is in its parent's frame, so it turns
  // by the parent's rest rotation before it adds (identity down the torso, but
  // the rule is the rule).
  const seen = new Map<string, THREE.Vector3>()
  const primPos = (name: string): THREE.Vector3 => {
    const hit = seen.get(name)
    if (hit) return hit
    const p = new THREE.Vector3()
    const bone = rig.bones[name]
    if (bone) {
      const piv = new THREE.Vector3(bone.pivot[0], bone.pivot[1], bone.pivot[2])
      if (bone.parent) p.copy(primPos(bone.parent)).add(piv.applyQuaternion(restOf(bone.parent)))
      else p.copy(piv)
    }
    seen.set(name, p)
    return p
  }
  const avatarPos = (fyName: string): THREE.Vector3 | null => {
    const node = map[fyName] ? vrm.humanoid.getNormalizedBoneNode(map[fyName]) : null
    return node ? node.getWorldPosition(new THREE.Vector3()) : null
  }
  /** avatar span ÷ prim span, or 1 when either is unmeasurable. */
  const ratio = (a: number, b: number): number =>
    Number.isFinite(a) && Number.isFinite(b) && a > 1e-4 && b > 1e-4 ? a / b : 1

  const span = (l: string, r: string, at: (n: string) => THREE.Vector3 | null): number => {
    const a = at(l)
    const b = at(r)
    return a && b ? a.distanceTo(b) : NaN
  }
  const lateralChest = ratio(span('armL', 'armR', avatarPos), span('armL', 'armR', primPos))
  const lateralHip = ratio(span('thighL', 'thighR', avatarPos), span('thighL', 'thighR', primPos))
  const torso = ratio(
    (avatarPos('neck')?.y ?? NaN) - (avatarPos('pelvis')?.y ?? NaN),
    primPos('neck').y - primPos('pelvis').y,
  )
  // A hat clears the CROWN, and a stylised avatar's crown is nowhere near
  // where its head bone is — measure the mesh, not the skeleton.
  const headBone = avatarPos('head')
  const primHead = rig.bones.head
  const primCrown = primHead
    ? primHead.offset[1] + geomHalfExtents(primHead.geom)[1]
    : NaN
  const crown = ratio(headBone ? fitted.max.y - headBone.y : NaN, primCrown)

  const trim = skin.gearFit ?? 1
  out.set('pelvis', new THREE.Vector3(lateralHip, torso, lateralHip).multiplyScalar(trim))
  out.set('chest', new THREE.Vector3(lateralChest, torso, lateralChest).multiplyScalar(trim))
  out.set('head', new THREE.Vector3(crown, crown, crown).multiplyScalar(trim))
  // The wield hand is a rigid remap of a whole transform, not an offset — it
  // has no `boneOffset` to rescale, so it must stay exactly 1. Any OTHER bone a
  // def mounts gear to gets no entry and therefore no proportion fit: it still
  // rides the avatar's bone (the part that matters), just with the authored
  // offset. Measuring a span for an arbitrary bone would be guesswork.
  out.set(WIELD_BONE, new THREE.Vector3(1, 1, 1))
  return out
}

function isHeadMesh(o: THREE.Object3D): boolean {
  const n = o.name.toLowerCase()
  return n.includes('(erase)') || /head|hair|face|bangs|scalp|eye/.test(n)
}

function setHeadScale(vrm: VrmLike, s: number): void {
  const raw = vrm.humanoid as { getRawBoneNode?: (n: string) => THREE.Object3D | null }
  for (const name of ['head', 'leftEye', 'rightEye'] as const) {
    vrm.humanoid.getNormalizedBoneNode(name)?.scale.setScalar(s)
    raw.getRawBoneNode?.(name)?.scale.setScalar(s)
  }
}

/** Collapse the gun-arms in first person while wielding. A short VRM's
 *  hands sit below the deagle viewmodel; leaving them up puts paws in the
 *  lens and makes the hold look low. Torso/legs stay. */
const FP_WIELD_HIDE = [
  'leftShoulder', 'rightShoulder',
  'leftUpperArm', 'rightUpperArm',
  'leftLowerArm', 'rightLowerArm',
  'leftHand', 'rightHand',
] as const

function setWieldArmScale(vrm: VrmLike, s: number): void {
  const raw = vrm.humanoid as { getRawBoneNode?: (n: string) => THREE.Object3D | null }
  for (const name of FP_WIELD_HIDE) {
    vrm.humanoid.getNormalizedBoneNode(name)?.scale.setScalar(s)
    raw.getRawBoneNode?.(name)?.scale.setScalar(s)
  }
}

function stripEraseMeshes(root: THREE.Object3D): void {
  const kill: THREE.Object3D[] = []
  root.traverse((o) => { if (o.name.includes('(erase)')) kill.push(o) })
  for (const o of kill) o.removeFromParent()
}

/**
 * Give this avatar its OWN materials, made fadeable, and hand back the uniforms
 * to write.
 *
 * The clone is the point. Every instance of a `.vrm` shares the template's
 * materials so the pipelines compile once per file — that is what makes a
 * hundred-body horde affordable — and writing a fade onto one of them would
 * dissolve every zombie wearing that file simultaneously. So the first body to
 * actually need it forks its own, and pays a pipeline compile for the corpse it
 * is about to become.
 *
 * One uniform per distinct material, not per mesh: a VRM commonly draws body
 * and face from two, and they must fade together.
 */
function makeDissolvable(scene: THREE.Object3D): {
  uniforms: { value: number }[]
  /** The CLONES, so a teardown can free them. Everything else this instance
   *  draws with is shared with the template by `SkeletonUtils.clone` and must
   *  NOT be disposed — these forks are the only per-instance GPU resource an
   *  avatar owns, and each one compiled its own pipeline. */
  materials: THREE.Material[]
} {
  // Keyed by the ORIGINAL material, so two meshes that shared one on the
  // template still share one clone. Keying by the clone instead looks the same
  // and never hits, which forks a material per mesh and compiles a pipeline for
  // each — the exact cost the sharing exists to avoid.
  const forked = new Map<THREE.Material, THREE.Material>()
  const uniforms: { value: number }[] = []
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const swap = (m: THREE.Material): THREE.Material => {
      const already = forked.get(m)
      if (already !== undefined) return already
      const clone = m.clone()
      uniforms.push(applyAvatarDissolve(clone))
      forked.set(m, clone)
      return clone
    }
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((m) => swap(m))
      : swap(mesh.material)
  })
  return { uniforms, materials: [...forked.values()] }
}

/**
 * Free what this avatar instance OWNS, and nothing it merely borrows.
 *
 * `SkeletonUtils.clone` shares geometry, materials and textures with the
 * template — disposing those would blank every other body wearing the same
 * `.vrm`, and the template itself. The only per-instance GPU resources are the
 * materials `makeDissolvable` forked, each of which compiled its own pipeline.
 * Disposing a clone does not touch the textures it shares, which is what makes
 * this safe.
 *
 * Cheap and usually a no-op: `dissolve` is null for every body that is alive
 * and intact, which is nearly all of them.
 */
function disposeAvatar(inst: AvatarInst): void {
  if (inst.dissolve === null) return
  for (const m of inst.dissolve.materials) m.dispose()
  inst.dissolve = null
}

/**
 * Point an avatar's cull volume at where its body actually IS.
 *
 * Culling was off entirely, for a real reason: three culls a skinned mesh from
 * `boundingSphere × matrixWorld`, those bounds are the static BIND POSE, and
 * this renderer leaves the VRM's scene root at the origin and drives the body
 * by posing bones — so the sphere sat at the origin while the character walked
 * away, and the avatar vanished when the camera looked elsewhere. Without a
 * sphere that follows, every avatar is submitted in the main pass and every
 * shadow pass, on screen or not.
 *
 * The radius is the bind-pose extent × `CULL_SLACK`, generous on purpose: a
 * ragdoll sprawls outside the standing silhouette the bind pose measures, and
 * a wrongly culled body VANISHES — much worse than a wasted draw call.
 */
const CULL_SLACK = 1.75

// Scratch for decomposing a world matrix into its rotation. DECOMPOSE, not
// `setFromRotationMatrix`: the VRM's scene root carries a uniform fit scale,
// and `setFromRotationMatrix` on a scaled basis returns a quaternion that is
// quietly wrong — measured as 3.5 cm of hip drift and a gun a centimetre off
// the hand. `getWorldQuaternion` decomposes for exactly this reason; the win
// here is skipping its ancestor WALK, not its arithmetic.
const _decP = new THREE.Vector3()
const _decS = new THREE.Vector3()

const _cullM = new THREE.Matrix4()
const _cullV = new THREE.Vector3()
const _cullS = new THREE.Vector3()

function cullTo(inst: AvatarInst, x: number, y: number, z: number): void {
  for (const m of inst.skins) {
    const sp = (m as THREE.SkinnedMesh).boundingSphere
    if (sp === null || sp === undefined) continue
    // Through the MESH's own world matrix, not the scene root's. The two are
    // not the same: a VRM's mesh carries its own local offset inside the
    // armature, and assuming the root's transform put the sphere most of a
    // body-height off — close enough to look right and wrong enough to cull a
    // body standing in front of you.
    _cullM.copy(m.matrixWorld).invert()
    _cullV.set(x, y, z).applyMatrix4(_cullM)
    sp.center.copy(_cullV)
    // `Sphere.applyMatrix4` scales the radius by the largest axis scale, so
    // divide by it here to land on `cullR` in world units.
    _cullS.setFromMatrixScale(m.matrixWorld)
    const s = Math.max(_cullS.x, _cullS.y, _cullS.z) || 1
    sp.radius = inst.cullR / s
  }
}

function setFirstPersonMeshes(scene: THREE.Object3D, firstPerson: boolean): void {
  scene.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return
    o.visible = firstPerson ? !isHeadMesh(o) : true
  })
}

interface AvatarInst {
  vrm: VrmLike
  /** The frames this avatar publishes to `rig.avatarBones` (same map object
   *  the rig holds), rewritten in place each retarget. */
  attach: Map<string, AttachFrame>
  targets: AvatarTarget[]
  /** Finger joints the bone map cannot reach (see FINGER_MID). Empty for an
   *  avatar with no finger bones, which is the whole cost it pays. */
  fingers: FingerFollow[]
  faceFix: THREE.Quaternion
  faceYaw: number
  /**
   * Vertical correction applied to the hips, in metres (ADR: see `bind`).
   *
   * The hips ride the prim pelvis EXACTLY, and the avatar is fitted by total
   * HEIGHT while keeping its own limb proportions — so a VRM whose legs are a
   * different fraction of its height than the prim's stands with its feet off
   * the floor. That is the "foot-contact drift" this file's header names, and
   * it reads as the character hovering or sinking. This is its correction:
   * how far the VRM's hips sit above its soles MINUS how far the prim's sit
   * above its own, measured once in the bind pose. Negative for the common
   * case of an avatar with shorter legs than the prim — it hangs DOWN.
   *
   * Get the sign backwards and the error doubles instead of cancelling: the
   * stock avatar (hips 0.715 of a 1.75 m fit, where the prim's are 0.905)
   * floated 0.38 m, which is what "the character hovers, pokes out the top of
   * its selection box, and holds its gun below its hand" all were.
   */
  hipOffsetY: number
  /**
   * THE OTHER END OF THE SAME PROBLEM: how far to MOVE the hips, in world
   * metres, so a hanging avatar's HANDS land where the prim's do (ADR 0065).
   *
   * A VECTOR, not a height. An arm at the grip points 0.62 out and 0.78 up, so
   * a shortfall along it lands in both: on the stock body.vrm's 158 mm, 123 mm
   * of it is vertical and **99 mm is horizontal**. Correcting only the vertical
   * put the hand at the right HEIGHT and left it a hand's length short of the
   * wall — which is exactly "we are a little too far away and only our
   * fingertips are touching". One axis of a three-axis error only moves which
   * part of the hand misses.
   *
   * `hipOffsetY` above makes the feet meet the floor, because a standing body
   * is placed by its legs. A HANGING one is placed by its arms — and the
   * retarget copies bone ANGLES, not hand positions, so an avatar whose arms
   * are shorter than the prim's reaches less far with the same angles and its
   * hands come up short of the ledge the prim is gripping. Every shipped VRM is
   * short: the stock body.vrm reaches 0.883 m above its hips where the prim
   * reaches 1.112, and the lip sits 0.970 up, so it cannot touch the ledge with
   * its arms straight. That is the "hanging too low, not holding the top of the
   * ledge" report.
   *
   * MEASURED, not authored, because the requirement is "any VRM the player
   * picks": each frame the loop already has both hands' prim matrix and the
   * avatar node it drove, so it reads the shortfall off the pose actually drawn
   * and asks for exactly that lift. Lifting the hips by `d` moves the hands by
   * exactly `d` (the subtree is rigid), so the correction is EXACT after one
   * frame rather than an approach — no gain, no oscillation, and no pose-shape
   * assumption for it to be wrong about.
   */
  gripLift: THREE.Vector3
  /** `AvatarSkin.gripFit`, resolved at bind — the palm trim's per-skin scale. */
  gripFit: number
  /** hipOffsetY measured on the RAW hips, plus skin.hipFit. Add to pelvis. */
  clipHipY: number
  /** Clip hip world-Y minus body centre. Capsule Y, not the bobbing pelvis. */
  clipSitY: number
  /** Bind-pose ankle above mesh sole. Foot bone is not the sole. */
  ankleY: number
  /** Smoothed stance-foot drop. Rotation-only walk leaves hips standing. */
  plantY: number
  mixer: THREE.AnimationMixer | null
  clips: THREE.AnimationClip[] | null
  action: THREE.AnimationAction | null
  playing: string
  seenActionSeq: number
  /** Seconds banked by distance-LOD frames this avatar SKIPPED, handed to the
   *  next real update. Spring bones integrate time, so a strided avatar given
   *  one frame of dt for four frames of travel swings at quarter speed under a
   *  body moving at full speed — the same bug `RigInst.lodDt` exists to avoid,
   *  one layer up. */
  lodDt: number
  /** The rig's `glideCum` for this body as of this avatar's last retarget —
   *  a skipped frame carries the clone by whatever the rig has glided the
   *  pose since (ADR 0088). */
  glideAnchor: THREE.Matrix4
  /** Consecutive frames this instance has ranked past eviction — the grace
   *  countdown (AVATAR_EVICT_GRACE_FRAMES). */
  evictT: number
  /** What `setFirstPersonMeshes` was last called with, so a full scene
   *  traverse only happens when the answer actually changes. */
  fpMeshes: boolean
  /** The skinned meshes this avatar draws, and a world-space radius that
   *  generously contains its posed body. Together they are what let frustum
   *  culling work at all — see `cullTo`. */
  skins: THREE.Mesh[]
  cullR: number
  yaw: number
  dissolve: { uniforms: { value: number }[]; materials: THREE.Material[] } | null
}

/** The slice of a parsed three-vrm VRM (plus the modules that made it) the
 *  clone step needs — the injectable seam that lets a node test drive the
 *  real clone code with real three-vrm classes and no GLTFLoader/fetch. */
export type VrmTemplate = {
  vrm: {
    scene: THREE.Object3D
    humanoid: {
      rawHumanBones: Record<string, { node?: THREE.Object3D | null } | undefined>
      normalizedHumanBonesRoot: THREE.Object3D
    }
    meta?: { metaVersion?: string }
    springBoneManager?: {
      joints: Set<{
        bone: THREE.Object3D
        child: THREE.Object3D | null
        settings: { gravityDir: THREE.Vector3 } & Record<string, unknown>
        colliderGroups: Array<{ colliders: Array<THREE.Object3D & { shape: unknown }> }>
        center: THREE.Object3D | null
      }>
    }
  }
  mod: typeof import('@pixiv/three-vrm')
  SkeletonUtils: typeof import('three/addons/utils/SkeletonUtils.js')
}

export const parseVrm = async (src: string): Promise<VrmTemplate> => {
  const [{ GLTFLoader }, vrmMod, { MToonNodeMaterial }, SkeletonUtils] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('@pixiv/three-vrm'),
    import('@pixiv/three-vrm/nodes'),
    import('three/addons/utils/SkeletonUtils.js'),
  ])
  const loader = new GLTFLoader()
  // MToon must load as its NODE material — the GLSL MToonMaterial cannot
  // compile under WebGPURenderer (schizo ADR 0015: there is no WebGL to fall back
  // to). three-vrm + three move as a pinned pair for exactly this seam.
  loader.register(
    (parser) =>
      new vrmMod.VRMLoaderPlugin(parser, {
        mtoonMaterialPlugin: new vrmMod.MToonMaterialLoaderPlugin(parser, {
          materialType: MToonNodeMaterial,
        }),
      }),
  )
  const gltf = await loader.loadAsync(src)
  const vrm = gltf.userData.vrm as VrmTemplate['vrm']
  vrmMod.VRMUtils.combineSkeletons?.(vrm.scene)
  stripEraseMeshes(vrm.scene)
  return { vrm, mod: vrmMod, SkeletonUtils }
}

/** One fetch+parse per src, shared by every pawn wearing it. Parsing a VRM is
 *  the expensive half of avatar pop-in — each parse builds its own geometry and
 *  compiles its own MToon node materials into fresh WebGPU pipelines, and N
 *  pawns in the stock world used to do all of it N times over for the same
 *  file. The cache holds one pristine TEMPLATE per src (never added to the
 *  scene, never posed) and every instance — including the first — is a clone:
 *  `SkeletonUtils.clone` shares geometry and materials, so pipelines compile
 *  once, while each clone gets its own `VRMHumanoid` proxy rig and its own
 *  rebuilt spring-bone joints, so every pawn poses and sways independently. */
/** A shared loader, plus the one thing a caller may do to it besides load:
 *  fill its template cache ahead of time (ADR 0119 — the title screen warms
 *  the skins the game is about to wear, while the player reads). */
export interface SharedVrmLoader extends VrmLoader {
  /** Fetch and parse `src` into the cache and stop there — no clone, no
   *  scene. Resolves when a later `load` would be a clone rather than a
   *  fetch; rejects as the fetch would, and leaves the cache clean. */
  warm(src: string): Promise<void>
}

export const makeSharedVrmLoader = (parse: (src: string) => Promise<VrmTemplate> = parseVrm): SharedVrmLoader => {
  const templates = new Map<string, Promise<VrmTemplate>>()

  const templateOf = (src: string): Promise<VrmTemplate> => {
    let tpl = templates.get(src)
    if (!tpl) {
      tpl = parse(src)
      // A failed parse must not poison the cache — the sticky-failure
      // behavior belongs to bind()'s per-entity `pending` set, not to the
      // shared template (a transient network error would otherwise brick
      // the src for every later pawn in the session).
      tpl.catch(() => templates.delete(src))
      templates.set(src, tpl)
    }
    return tpl
  }

  const load: VrmLoader = async (src) => {
    const { vrm: template, mod, SkeletonUtils } = await templateOf(src)
    stripEraseMeshes(template.scene)
    const scene = SkeletonUtils.clone(template.scene)
    // Node correspondence by zip traversal: clone preserves structure and
    // child order exactly, so index i in both walks is the same node.
    const src2clone = new Map<THREE.Object3D, THREE.Object3D>()
    const a: THREE.Object3D[] = []
    const b: THREE.Object3D[] = []
    template.scene.traverse((n) => a.push(n))
    scene.traverse((n) => b.push(n))
    if (a.length !== b.length) throw new Error('VRM clone diverged from template')
    a.forEach((n, i) => src2clone.set(n, b[i]))

    // The clone carries a dead copy of the template's normalized proxy rig
    // (plain Object3Ds — VRMHumanoid's internals stayed with the template).
    // Drop it and build this instance its OWN humanoid on the clone's raw
    // bones: the constructor derives the whole normalized↔raw transfer from
    // the bones' rest state, which the never-posed template guarantees.
    src2clone.get(template.humanoid.normalizedHumanBonesRoot)?.removeFromParent()
    const bones: Record<string, { node: THREE.Object3D }> = {}
    for (const [name, bone] of Object.entries(template.humanoid.rawHumanBones)) {
      const node = bone?.node && src2clone.get(bone.node)
      if (node) bones[name] = { node }
    }
    const humanoid = new mod.VRMHumanoid(bones as ConstructorParameters<typeof mod.VRMHumanoid>[0])
    scene.add(humanoid.normalizedHumanBonesRoot)

    // Spring bones re-join per clone: same shapes and settings, this clone's
    // nodes. New colliders parent under the cloned collider nodes at
    // identity, inheriting their authored transforms.
    let springs: { update(dt: number): void } | null = null
    const tm = template.springBoneManager
    if (tm && tm.joints.size > 0) {
      const manager = new mod.VRMSpringBoneManager()
      const colliderOf = new Map<THREE.Object3D, InstanceType<typeof mod.VRMSpringBoneCollider>>()
      const cloneCollider = (c: THREE.Object3D & { shape: unknown }) => {
        let made = colliderOf.get(c)
        if (!made) {
          made = new mod.VRMSpringBoneCollider(c.shape as ConstructorParameters<typeof mod.VRMSpringBoneCollider>[0])
          ;(src2clone.get(c) ?? scene).add(made)
          colliderOf.set(c, made)
        }
        return made
      }
      for (const j of tm.joints) {
        const bone = src2clone.get(j.bone)
        if (!bone) continue
        const joint = new mod.VRMSpringBoneJoint(
          bone,
          j.child ? (src2clone.get(j.child) ?? null) : null,
          { ...j.settings, gravityDir: j.settings.gravityDir.clone() },
          j.colliderGroups.map((g) => ({ colliders: g.colliders.map(cloneCollider) })),
        )
        if (j.center) joint.center = src2clone.get(j.center) ?? null
        manager.addJoint(joint)
      }
      // The joints capture their rest axes from world matrices — mirror the
      // library's own load order (updateMatrixWorld THEN setInitState), or
      // every re-joined strand flips π on its first update.
      scene.updateMatrixWorld(true)
      manager.setInitState()
      springs = manager
    }

    return {
      scene,
      humanoid,
      vrm0: template.meta?.metaVersion === '0',
      update: (dt: number) => {
        humanoid.update()
        springs?.update(dt)
      },
    }
  }
  return Object.assign(load, {
    warm: async (src: string): Promise<void> => {
      await templateOf(src)
    },
  })
}

/** The module's shared template cache — exported so the crowd tier (ADR
 *  0046) parses each src once for BOTH tiers instead of twice, and so a site
 *  can warm it (ADR 0119). */
export const defaultLoader: SharedVrmLoader = makeSharedVrmLoader()

/** Module scratch for `poseTargets` — one set, reused per bone per body per
 *  frame (the hot-loop allocation rule). Safe as module state: a frame is
 *  single-threaded and every value is written before it is read. */
const _pQ = new THREE.Quaternion()
const _pParent = new THREE.Quaternion()
const _pV = new THREE.Vector3()
const _pM = new THREE.Matrix4()
/** Scratch for the grip measurement and the summed hip offset — same hot-loop
 *  allocation rule as `_pQ` above: one set, reused per body per frame. */
const _gripErr = new THREE.Vector3()
const _gripOne = new THREE.Vector3()
const _gripHand = new THREE.Vector3()
const _hipLift = new THREE.Vector3()
const _gripTrim = new THREE.Vector3()

/**
 * Drive a bound VRM's targets from posed prim-bone world matrices — the
 * per-frame half of the retarget, shared by the hero tier and (ADR 0046) the
 * crowd tier's reference clone. `hipLift` is the caller's already-resolved hip
 * correction IN WORLD METRES — vertical only for a body on its legs, but a full
 * offset for one on its hands (ADR 0065): the arm-length shortfall that leaves
 * a short-armed avatar below a ledge leaves it short of the WALL by the same
 * proportion, and correcting one axis of a three-axis error just moves which
 * part of the hand misses. `perTarget` is the hero's attach-frame publish,
 * called with the node's matrices freshly maintained by the loop.
 */
export function poseTargets(
  targets: readonly AvatarTarget[],
  faceFix: THREE.Quaternion,
  faceYaw: number,
  bones: ReadonlyMap<string, THREE.Matrix4>,
  hipLift: THREE.Vector3,
  perTarget?: (tgt: AvatarTarget, node: THREE.Object3D, worldM: THREE.Matrix4) => void,
): void {
    const root = targets[0]?.node.parent
    root?.updateWorldMatrix(true, false)

    for (const tgt of targets) {
      const worldM = bones.get(tgt.fyName)
      if (!worldM) continue
      const node = tgt.node
      const parent = node.parent!
      // Refresh the unmapped ancestors first — see AvatarTarget.gap. Their
      // parents are maintained (a shallower target or the root), so one
      // multiply each brings the chain current.
      for (let i = 0; i < tgt.gap.length; i++) {
        const g = tgt.gap[i]!
        g.matrixWorld.multiplyMatrices(g.parent!.matrixWorld, g.matrix)
      }
      // The fy bone world (already faces where the pawn faces), turned so the
      // VRM bone's own local limb axis lands where fy's does: qFyWorld ∘ C.
      _pQ.setFromRotationMatrix(worldM)
      if (tgt.c) _pQ.multiply(tgt.c)
      if (faceYaw) _pQ.premultiply(faceFix) // optional whole-body yaw
      // node local = parentWorld⁻¹ ∘ target_world. The parent's world matrix is
      // current: it is either the refreshed root or a target processed earlier.
      parent.matrixWorld.decompose(_decP, _pParent, _decS)
      _pParent.invert()
      node.quaternion.copy(_pParent.multiply(_pQ))
      // This node only — descendants are either targets we reach later or
      // leaves nothing reads before three's own pre-draw update.
      node.updateMatrix()
      node.matrixWorld.multiplyMatrices(parent.matrixWorld, node.matrix)

      if (tgt.hips) {
        // Hips ride the pelvis bone's world position, lifted or dropped by
        // this avatar's own leg-proportion difference so its FEET land where
        // the prim's do (see AvatarInst.hipOffsetY) — but ONLY while the body
        // is standing on those legs.
        //
        // The correction assumes the prim's pelvis is a leg's length above the
        // floor; that assumption is the entire reason "my legs are shorter,
        // drop me" is the right answer. Where the pelvis is placed by
        // something OTHER than legs, subtracting a leg-length difference from
        // it just buries the avatar. Both cases measured on the stock VRM,
        // both were shipping:
        //
        //   ragdoll — the pelvis is wherever physics left it, already resting
        //     on the ground. Settled on its back the prim pelvis sits at 0.109
        //     and the avatar's hips were dragged to −0.081: a body half under
        //     the world, which is what "the ragdoll is halfway through the
        //     ground" was. Fades on the doll blend's own eased weight, so it
        //     releases with the crash and returns as the character gets up.
        //   seated — the pelvis is pinned to the seat mount. The truck seats a
        //     rider at hip 1.011 and the avatar sat at 0.820, 0.19 m down
        //     through the cushion. No ease: entering a seat is a hard pose
        //     switch in the rig too, so matching it is what avoids a slide.
        _pV.setFromMatrixPosition(worldM)
        _pV.add(hipLift)
        _pM.copy(node.parent!.matrixWorld).invert()
        node.position.copy(_pV.applyMatrix4(_pM))
        // Explicit compose, not `updateMatrixWorld()`: the subtree is frozen
        // (`matrixAutoUpdate` off — see `bind`), so the implicit call skips
        // both the compose and the world multiply and the hip socket goes a
        // frame stale — the EXACT holstered-pistol bug, and the pin below in
        // avatar.test.ts fired the moment the freeze landed without this.
        node.updateMatrix()
        node.matrixWorld.multiplyMatrices(parent.matrixWorld, node.matrix)
      }
      // Publish the drawn frame for anything that attaches to this bone. The
      // node's world rotation is `faceFix ∘ primWorld ∘ c`, so undoing `c`
      // leaves it in the prim bone's basis and the rig can swap one for the
      // other without knowing anything about VRMs. Read AFTER updateMatrixWorld
      // above, or it would publish last frame's pose.
      //
      // …and after the HIPS correction below, which is why that block now runs
      // first. The hips are the one bone whose POSITION this loop overrides, and
      // publishing before it read `node.position` from the previous frame — so
      // a hip socket was a frame older than the prim bone it is paired against,
      // and `applyAttach`'s delta could not close the gap. Measured on a pawn
      // running at 7 m/s with a holstered pistol: the gun sat 11.5 cm behind the
      // hip, which is one frame of travel exactly, and it read as the holster
      // floating along behind the body. Gear on the CHEST was always fine —
      // nothing overrides that node's position — which is why a slung rifle
      // looked attached while a holstered pistol did not.
      perTarget?.(tgt, node, worldM)

    }
}

/**
 * THE ENTITY-INDEPENDENT HALF OF A BIND (ADR 0046) — corrections, fit,
 * targets, attach frames, fingers — everything derivable from a fresh VRM
 * clone, a rig definition and a body size, with no world, no entity and no
 * AvatarSync in sight.
 *
 * Split out so the crowd tier can bind a REFERENCE clone per src through the
 * SAME derivation the hero tier uses: the correction machinery here (limb-axis
 * selection, roll pinning, the missing-child wrist rule) is hundreds of lines
 * of hard-won geometry, and a second derivation against another rest basis is
 * "a second retarget with its own basis to get wrong". One implementation,
 * two callers — the hero `bind` is bookkeeping around this.
 *
 * MUTATES `vrm.scene` (the fit scale) — callers hand in a clone they own.
 */
export interface BoundVrmCore {
  targets: AvatarTarget[]
  fingers: FingerFollow[]
  attach: Map<string, AttachFrame>
  hipOffsetY: number
  clipHipY: number
  clipSitY: number
  ankleY: number
  /** Cull-sphere radius for the standing silhouette, sprawl-widened. */
  cullR: number
}

export function bindCore(
  vrm: VrmLike,
  rigDef: RigDef,
  skin: AvatarSkin,
  morph: BodyMorph,
  attachBones: Set<string>,
): BoundVrmCore {
  const map = skin.boneMap ?? DEFAULT_VRM_BONE_MAP

    // Which mapped fy bones are children of which (for the limb-axis pass).
    const fyChildren = new Map<string, string[]>()
    for (const name of Object.keys(map)) {
      const bone = rigDef.bones[name]
      if (bone?.parent && map[bone.parent]) {
        ;(fyChildren.get(bone.parent) ?? fyChildren.set(bone.parent, []).get(bone.parent)!).push(name)
      }
    }

    // Each fy bone's REST world rotation — the composition of `BoneDef.rot`
    // down its parent chain. Identity for most of the biped; the hands carry a
    // 90° yaw ("thumbs forward") and the thumbs their own splay. Needed to
    // express a world reference direction in a bone's own rest frame.
    const fyRest = new Map<string, THREE.Quaternion>()
    const restOf = (name: string): THREE.Quaternion => {
      const hit = fyRest.get(name)
      if (hit) return hit
      const bone = rigDef.bones[name]
      const q = new THREE.Quaternion()
      if (bone) {
        if (bone.parent) q.copy(restOf(bone.parent))
        if (bone.rot) q.multiply(new THREE.Quaternion(bone.rot[0], bone.rot[1], bone.rot[2], bone.rot[3]))
      }
      fyRest.set(name, q)
      return q
    }

    /**
     * The correction for one bone, with its ROLL pinned.
     *
     * `setFromUnitVectors` alone gives the SHORTEST arc between two limb
     * directions, which says nothing about rotation ABOUT that limb — so the
     * roll came out arbitrary. On an upper arm that puts the elbow's bend
     * plane wherever the arc happened to land; on a forearm it twists the
     * wrist; and the fingers inherit both. That is one cause behind "the arms
     * are stiff", "the wrists point wrong" and "the fingers are strange".
     *
     * The fix is the one this file already uses for the HAND (which pins its
     * roll with the thumb), generalised: align a whole FRAME rather than a
     * direction. The second reference is the body's forward axis, expressed in
     * each skeleton's own rest frame — available for every bone, unlike a
     * thumb. Where the limb runs nearly parallel to it the frame is
     * ill-conditioned, and we fall back to the old shortest-arc rather than
     * amplify noise.
     */
    const pinnedC = (fyName: string, fyDir: THREE.Vector3, vrmDir: THREE.Vector3): THREE.Quaternion => {
      const FWD = new THREE.Vector3(0, 0, -1)
      // Forward in each bone's own rest frame. A normalized VRM bone's rest
      // world rotation is identity by definition, so its frame IS the world's.
      const fySec = FWD.clone().applyQuaternion(restOf(fyName).clone().invert())
      const vrmSec = FWD.clone()
      // Orthogonalise each against its own limb axis.
      const fyPerp = fySec.addScaledVector(fyDir, -fySec.dot(fyDir))
      const vrmPerp = vrmSec.addScaledVector(vrmDir, -vrmSec.dot(vrmDir))
      if (fyPerp.lengthSq() < 1e-4 || vrmPerp.lengthSq() < 1e-4) {
        return new THREE.Quaternion().setFromUnitVectors(vrmDir, fyDir)
      }
      fyPerp.normalize()
      vrmPerp.normalize()
      const mf = new THREE.Matrix4().makeBasis(fyDir, fyPerp, new THREE.Vector3().crossVectors(fyDir, fyPerp))
      const mv = new THREE.Matrix4().makeBasis(vrmDir, vrmPerp, new THREE.Vector3().crossVectors(vrmDir, vrmPerp))
      return new THREE.Quaternion()
        .setFromRotationMatrix(mf)
        .multiply(new THREE.Quaternion().setFromRotationMatrix(mv).invert())
    }

    // Per bone, the correction C mapping the VRM bone's local child-direction
    // onto the fy bone's. We match world ROTATIONS at pose time; C makes that
    // also match limb DIRECTIONS despite the skeletons' differing local axes.
    const correction = new Map<string, THREE.Quaternion>()
    const af = new THREE.Vector3()
    const av = new THREE.Vector3()
    const wp = new THREE.Vector3()
    const wc = new THREE.Vector3()
    const qi = new THREE.Quaternion()
    for (const [fyName, vrmName] of Object.entries(map)) {
      const bone = rigDef.bones[fyName]
      const node = vrm.humanoid.getNormalizedBoneNode(vrmName)
      if (!bone || !node) continue
      const kids = fyChildren.get(fyName) ?? []
      // Primary child: the one whose pivot best continues this bone's own axis
      // (so at a branch — chest → neck/arms — we follow the spine, not an arm).
      const bdir = af.set(bone.offset[0], bone.offset[1], bone.offset[2])
      const blen = bdir.length()
      if (kids.length === 0 || blen < 1e-4) {
        // Leaf bone → identity by default. EXCEPT finger/thumb tips: those
        // point wrong (splayed thumb, weird fingers) without a direction
        // correction, since their VRM local axis differs from fy's. Scoped to
        // fingers BY NAME so the SHOULDER stubs (also leaves) stay identity —
        // correcting those rotates the arm into the body (learned the hard way).
        if (blen >= 1e-4 && /Thumb|Index|Middle|Ring|Little/.test(vrmName)) {
          const child = node.children.find((c) => c.position.lengthSq() > 1e-8)
          if (child) {
            correction.set(fyName, pinnedC(fyName, bdir.normalize(), av.copy(child.position).normalize()))
            continue
          }
        }
        correction.set(fyName, new THREE.Quaternion())
        continue
      }
      bdir.multiplyScalar(1 / blen)
      let best = kids[0]
      let bestDot = -Infinity
      for (const k of kids) {
        const p = rigDef.bones[k].pivot
        const d = av.set(p[0], p[1], p[2])
        if (d.lengthSq() < 1e-9) continue
        const dot = d.normalize().dot(bdir)
        if (dot > bestDot) { bestDot = dot; best = k }
      }
      const pf = rigDef.bones[best].pivot
      af.set(pf[0], pf[1], pf[2])
      const childNode = map[best] ? vrm.humanoid.getNormalizedBoneNode(map[best]) : null
      if (af.lengthSq() < 1e-9 || !childNode) {
        // THE CHILD IS NOT IN THIS AVATAR — and that is normal, not exotic. A
        // minimal humanoid stops at the wrist: the stock `body.vrm` is a
        // 21-bone Mixamo rig with NO finger bones at all, so `leftMiddleProximal`
        // resolves to nothing and there is no child direction to read.
        //
        // Identity was the old answer here and it is the wrong one — it asserts
        // the two skeletons' bone axes ALREADY agree, and they never do: a prim
        // hand runs down its own −Y, a VRM hand runs outward along the arm.
        // Measured on the stock avatar at idle, that left both hands 90.0° out,
        // pointing straight forward from the wrist while the arm hung down —
        // which is what "the hands are bent outwards" was. The forearms were
        // exact in the same frame, because THEIR child (`leftHand`) exists.
        //
        // What is still known with the child missing is the axis the limb
        // ARRIVES on: a normalized bone's own `position` is its offset from its
        // parent bone, in world axes (rest rotations are identity), and a hand
        // continues its forearm. Paired with the fy bone's OWN `offset` and the
        // same roll pin every other bone gets, the wrist lands.
        //
        // True leaves (`kids.length === 0`, above) keep identity deliberately —
        // that is where the shoulder-stub lesson lives.
        af.set(bone.offset[0], bone.offset[1], bone.offset[2])
        av.copy(node.position)
        if (af.lengthSq() < 1e-9 || av.lengthSq() < 1e-9) {
          correction.set(fyName, new THREE.Quaternion())
          continue
        }
        correction.set(fyName, pinnedC(fyName, af.normalize(), av.normalize()))
        continue
      }
      // VRM child direction in THIS node's local frame.
      if (childNode.parent === node) {
        av.copy(childNode.position)
      } else {
        childNode.getWorldPosition(wc)
        node.getWorldPosition(wp)
        av.copy(wc).sub(wp).applyQuaternion(node.getWorldQuaternion(qi).invert())
      }
      if (av.lengthSq() < 1e-9) {
        correction.set(fyName, new THREE.Quaternion())
        continue
      }
      av.normalize()
      af.normalize()

      // A HAND needs its ROLL pinned or the wrist twists. Use the THUMB as a
      // second reference — real anatomy, not an axis-convention guess: align
      // BOTH the middle-finger direction (av→af above) AND the thumb
      // direction, which fixes the palm orientation. Scoped to hands only
      // (a bone with a mapped *Thumb* child); every other bone keeps the
      // baseline direction-only correction below, so arms/legs are untouched.
      const thumbChild = kids.find((k) => map[k]?.includes('Thumb'))
      const thumbNode = thumbChild ? vrm.humanoid.getNormalizedBoneNode(map[thumbChild]) : null
      if (thumbChild && thumbNode) {
        const tp = rigDef.bones[thumbChild].pivot
        const fyThumb = new THREE.Vector3(tp[0], tp[1], tp[2])
        const vrmThumb = new THREE.Vector3()
        if (thumbNode.parent === node) {
          vrmThumb.copy(thumbNode.position)
        } else {
          thumbNode.getWorldPosition(wc)
          node.getWorldPosition(wp)
          vrmThumb.copy(wc).sub(wp).applyQuaternion(node.getWorldQuaternion(qi).invert())
        }
        // Y = thumb component perpendicular to the limb; Z completes the frame.
        const yF = fyThumb.addScaledVector(af, -fyThumb.dot(af))
        const yV = vrmThumb.addScaledVector(av, -vrmThumb.dot(av))
        if (yF.lengthSq() > 1e-6 && yV.lengthSq() > 1e-6) {
          yF.normalize()
          yV.normalize()
          const mf = new THREE.Matrix4().makeBasis(af, yF, new THREE.Vector3().crossVectors(af, yF))
          const mv = new THREE.Matrix4().makeBasis(av, yV, new THREE.Vector3().crossVectors(av, yV))
          const qf = new THREE.Quaternion().setFromRotationMatrix(mf)
          const qv = new THREE.Quaternion().setFromRotationMatrix(mv)
          correction.set(fyName, qf.multiply(qv.invert())) // C: vrm frame → fy frame
          continue
        }
      }
      correction.set(fyName, pinnedC(fyName, af, av))
    }

    // Auto-fit: scale the VRM so its measured standing height matches the
    // canonical BODY height, so a VRM authored at any scale lands at the
    // pawn's size. Since the hips ride the pelvis and seating pins the hips
    // (SeatDef.riderHalf), a fitted avatar sits at the right place instead of
    // clipping the roof. The VRM keeps its OWN limb proportions
    // (uniform fit only), so its hands are approximate against exact world
    // contact points — the prim rig is exact, the avatar is close. skin.scale
    // is a manual trim multiplied on top. Measured before we pose/add it, in
    // the bind pose (≈ standing height).
    vrm.scene.updateMatrixWorld(true)
    const bbox = new THREE.Box3().setFromObject(vrm.scene, true)
    const vrmH = bbox.max.y - bbox.min.y
    // …to THIS body's height (ADR 0007), not the canonical adult's: a sized
    // pawn wearing an avatar fitted to 1.75 m would stand in a capsule of a
    // different size, which is the roof-clipping bug this fit exists to stop,
    // reintroduced one level up.
    vrm.scene.scale.setScalar(
      avatarFitScale(vrmH, skin.scale ?? 1, deriveBodyDims(morph).capsuleHeight),
    )
    // The avatar's meshes stay at the scene origin; we drive it to the pawn by
    // posing its BONES (hips → pawn position), which is why culling needs a
    // sphere that follows the body rather than the bind-pose bounds — `cullTo`.
    // Foot contact. The fit above matches total HEIGHT; legs are whatever
    // fraction of it this avatar was authored with. Since the hips are pinned
    // to the prim pelvis exactly, any difference in that fraction shows up as
    // the whole character hovering above the floor or sunk into it. Measure
    // both hip-above-sole heights in the bind pose and carry the difference.
    vrm.scene.updateMatrixWorld(true)
    const fitted = new THREE.Box3().setFromObject(vrm.scene, true)
    const hipsNode = vrm.humanoid.getNormalizedBoneNode('hips')
    let hipOffsetY = 0
    if (hipsNode && Number.isFinite(fitted.min.y)) {
      const vrmHip = new THREE.Vector3()
      hipsNode.getWorldPosition(vrmHip)
      const vrmHipAboveSole = vrmHip.y - fitted.min.y
      // The prim's: its pelvis bone sits `pivot.y` above the body centre, and
      // the centre sits `capsuleHalf` above the soles — both size-scaled.
      const d = deriveBodyDims(morph)
      const pelvisPivotY = (rigDef.bones.pelvis?.pivot[1] ?? 0) * d.heightFactor
      // The hips are DRIVEN to the prim pelvis, so the avatar's soles land at
      // (primPelvis + offset) − vrmHipAboveSole. Setting that to the prim's own
      // sole plane (primPelvis − primHipAboveSole) gives the offset below.
      // Sign matters and reads backwards at a glance: an avatar with SHORTER
      // legs than the prim needs its hips pulled DOWN, because pinning short
      // legs to a tall hip is precisely what leaves it hanging in the air.
      // Both heights are measured legs-straight — the VRM in its bind pose, the
      // prim at rest — so they are comparable; the live pelvis then dips with
      // the stance and the avatar dips with it, which is what we want.
      const raw = vrmHipAboveSole - (d.capsuleHalf + pelvisPivotY)
      // Degenerate measurements fall back to NO correction rather than to a
      // broken one — an unmeasurable mesh gives min.y = +Infinity, and an
      // infinite hip offset is a character that vanishes rather than one that
      // hovers. (The site's avatar test caught exactly that.) The clamp bounds
      // it to a quarter of the body: past that the avatar is not merely
      // differently proportioned, it is the wrong rig, and silently dragging
      // it into place would hide that.
      const limit = d.capsuleHeight * 0.25
      hipOffsetY = Number.isFinite(raw) ? Math.max(-limit, Math.min(limit, raw)) : 0
    }
    // Clips drive RAW hips. The offset above is from the normalized proxy —
    // seating raw with it leaves them hovering. Measure the raw sit too.
    let clipHipY = hipOffsetY + (skin.hipFit ?? 0)
    const rawHips = vrm.humanoid.getRawBoneNode?.('hips')
    if (rawHips && Number.isFinite(fitted.min.y)) {
      const rawHip = new THREE.Vector3()
      rawHips.getWorldPosition(rawHip)
      const d = deriveBodyDims(morph)
      const pelvisPivotY = (rigDef.bones.pelvis?.pivot[1] ?? 0) * d.heightFactor
      const raw = rawHip.y - fitted.min.y - (d.capsuleHalf + pelvisPivotY)
      const limit = d.capsuleHeight * 0.25
      if (Number.isFinite(raw)) {
        clipHipY = Math.max(-limit, Math.min(limit, raw)) + (skin.hipFit ?? 0)
      }
    }
    // Rest pelvis is bodyY + pivot. Clips must sit on THAT, not the live
    // pelvis — gait bobY is still written on the prim and would bounce the
    // whole mesh (and walk the drawn skull out of the head hit band).
    const sitDims = deriveBodyDims(morph)
    const sitPivot = (rigDef.bones.pelvis?.pivot[1] ?? 0) * sitDims.heightFactor
    const clipSitY = clipHipY + sitPivot
    let ankleY = 0.05
    const bindFoot = destBone(vrm, 'leftFoot') ?? destBone(vrm, 'rightFoot')
    if (bindFoot && Number.isFinite(fitted.min.y)) {
      const fy = new THREE.Vector3()
      bindFoot.getWorldPosition(fy)
      const a = fy.y - fitted.min.y
      if (Number.isFinite(a) && a > 0.01 && a < 0.2) ankleY = a
    }
    // Culling stays OFF for the scene graph in general (bones and helpers are
    // not drawn, and their bind-pose bounds are meaningless) and is re-enabled
    // per skinned MESH below, once that mesh has a bounding sphere that
    // actually follows the body.
    vrm.scene.traverse((o) => { o.frustumCulled = false })
    stripEraseMeshes(vrm.scene)
    vrm.scene.userData.schizoAvatar = 1
    // Resolve the retarget list once: bone-map entries whose VRM node exists,
    // with their correction baked in — retarget() just walks this array.
    const gearScale = measureGearScale(vrm, map, morphRig(rigDef, morph), restOf, fitted, skin)
    const targets: AvatarTarget[] = []
    const attach = new Map<string, AttachFrame>()
    for (const [fyName, vrmName] of Object.entries(map)) {
      const node = vrm.humanoid.getNormalizedBoneNode(vrmName)
      if (!node) continue
      const c = correction.get(fyName) ?? null
      let cInv: THREE.Quaternion | null = null
      if (attachBones.has(fyName)) {
        cInv = c ? c.clone().invert() : new THREE.Quaternion()
        attach.set(fyName, {
          primPos: new THREE.Vector3(),
          pos: new THREE.Vector3(),
          rot: new THREE.Quaternion(),
          scale: gearScale.get(fyName) ?? new THREE.Vector3(1, 1, 1),
        })
      }
      targets.push({ fyName, node, c, hips: vrmName === 'hips', cInv, gap: [] })
    }
    // The gap walk needs to know which nodes ARE targets — resolvable only
    // now that the full list exists. See AvatarTarget.gap.
    {
      const targetNodes = new Set(targets.map((t) => t.node))
      const sceneRoot = vrm.scene
      for (const t of targets) {
        const gap: THREE.Object3D[] = []
        for (let p = t.node.parent; p && p !== sceneRoot && !targetNodes.has(p); p = p.parent) {
          gap.unshift(p)
        }
        if (gap.length > 0) (t as { gap: readonly THREE.Object3D[] }).gap = gap
      }
    }
    // PARENT-FIRST, once, here — `retarget` depends on it every frame and the
    // map's own order is alphabetical-ish, not topological. Depth in the node
    // tree is the sort key: a bone is only ever reached after everything it
    // hangs off, so its parent's world matrix is current when it is read.
    const depthOf = (n: THREE.Object3D): number => {
      let d = 0
      for (let p = n.parent; p; p = p.parent) d++
      return d
    }
    targets.sort((a, b) => depthOf(a.node) - depthOf(b.node))
    // …and the finger joints the map cannot reach (FINGER_MID). Resolved here,
    // once: who follows which knuckle, by how much, and from what rest. An
    // avatar with no finger bones resolves to an empty list and the per-frame
    // pass walks nothing.
    const fingers: FingerFollow[] = []
    for (const side of ['L', 'R'] as const) {
      const handName = map[`hand${side}`]
      const hand = handName ? vrm.humanoid.getNormalizedBoneNode(handName) : null
      if (!hand) continue
      const cHandInv = (correction.get(`hand${side}`) ?? new THREE.Quaternion()).clone().invert()
      const lead = side === 'L' ? 'left' : 'right'
      for (const fam of FINGER_FAMILIES) {
        const fyName = `${fam.fy}${side}`
        const driverName = map[fyName]
        const driver = driverName ? vrm.humanoid.getNormalizedBoneNode(driverName) : null
        // The rest below is stated in the HAND's frame, so a chain hanging off
        // anything else is not ours to drive.
        if (!driver || driver.parent !== hand) continue
        const thumb = fam.vrm === 'Thumb'
        const ks = [1, thumb ? THUMB_MID : FINGER_MID, thumb ? THUMB_TIP : FINGER_TIP]
        const joints: FingerFollow['joints'] = []
        ;(['Proximal', 'Intermediate', 'Distal'] as const).forEach((joint, i) => {
          const node = vrm.humanoid.getNormalizedBoneNode(`${lead}${fam.vrm}${joint}`)
          // Skip the knuckle the retarget already drives — for Middle that IS
          // the driver; for Ring and Little it is nobody's, and takes the
          // middle's bend whole.
          if (node && node !== driver) joints.push({ node, k: ks[i] })
        })
        if (joints.length === 0) continue
        const rot = rigDef.bones[fyName]?.rot
        const rest = cHandInv.clone()
          .multiply(rot ? new THREE.Quaternion(rot[0], rot[1], rot[2], rot[3]) : new THREE.Quaternion())
          .multiply(correction.get(fyName) ?? new THREE.Quaternion())
        fingers.push({ driver, restInv: rest.invert(), joints })
      }
    }
    // The standing silhouette's radius, from the bind pose measured in WORLD
    // units (the fit scale is already on the scene root) — the cull sphere's
    // size, widened to cover a sprawl.
    const cullSize = new THREE.Vector3()
    fitted.getSize(cullSize)
    const cullR = Number.isFinite(cullSize.length()) ? (cullSize.length() / 2) * CULL_SLACK : 4
    return { targets, fingers, attach, hipOffsetY, clipHipY, clipSitY, ankleY, cullR }
}

export class AvatarSync {
  private instances = new Map<number, AvatarInst>()
  private pending = new Set<number>()
  /** Bumped by `reset()`: a load still in flight from the world before it
   *  lands in a world whose ids it no longer names (joinMatch, the studio). */
  private gen = 0

  /**
   * Bind skins even when the player has chosen Prims.
   *
   * `avatarsEnabled()` is a per-client QUALITY setting (`gfx.avatars`, the
   * Settings menu's Avatars/Prims choice) and the game is right to obey it. A
   * DEV TOOL is not: the studio's `skin` button is a direct instruction to show
   * the skin, and a graphics preference silently overruling it is a trap —
   * the button stays lit, the VRM never appears, and the tool looks broken.
   * Reported as exactly that.
   *
   * It bites there and nowhere else because the studio and the game share an
   * origin, so they share `localStorage`: switching the GAME to prims (which is
   * a reasonable thing to do while studying prim models) turned the studio's
   * skins off too, in a different tab, with nothing said.
   *
   * Off by default, so every shipped path still answers to the setting.
   */
  forceAvatars = false

  /**
   * Is this id ACTUALLY wearing a hero skin? Bound only — a PENDING bind does
   * not count, and that is the fix for a reported flash: the crowd used to
   * exclude pending ids too, and the un-dress sweep kept their prims hidden
   * because "the hero has it" — so for the frames an async bind takes, a body
   * approaching the hero radius was drawn by NOBODY. A blink of nothing at
   * exactly the moment a zombie gets close enough to matter. The crowd now
   * dresses a body straight through the pending window and hands over on the
   * same frame the hero instance appears.
   */
  isBound(id: number): boolean {
    return this.instances.has(id)
  }
  /** Rank scratch, reused per frame (hot-loop allocation rule): candidate
   *  ids, their distances, and the resulting rank. The comparator is built
   *  ONCE and reads `rankD2` — (distance, id) ordering, so equal distances
   *  cannot flap ranks between frames. */
  private readonly rankScratch: number[] = []
  private readonly rankD2 = new Map<number, number>()
  private readonly rankOf = new Map<number, number>()
  private readonly rankCmp = (a: number, b: number): number =>
    (this.rankD2.get(a)! - this.rankD2.get(b)!) || (a - b)
  /** Frames since mount — the phase the distance stride is staggered against,
   *  so a far crowd updates in rotation rather than all on one frame. */
  private frameNo = 0
  /** The load governor's shed level (render/governor.ts): each level halves
   *  the hero budget — the evicted bodies hand their skins to the crowd tier,
   *  which costs ~nothing per body since K_j. 0 = full budget. */
  private loadShed = 0
  setLoadShed(level: number): void {
    this.loadShed = level
  }
  /** The device's ceiling on the hero budget, ≤ `AVATAR_MAX` (ADR 0116). A
   *  skinned mesh cannot be instanced, so this is the biggest render-CPU
   *  lever there is (83 avatars in 50 m: 15.4 ms against 3.0 for prims), and
   *  32 was chosen on a desktop. The number is content's; only ever caps down. */
  private deviceMax = AVATAR_MAX
  setDeviceBudget(max: number): void {
    this.deviceMax = Math.max(1, Math.min(AVATAR_MAX, Math.floor(max)))
  }
  /** The budget under the current shed (32 → 16 → 8, or the device's own
   *  ceiling halving the same way). The hysteresis margin rides on top
   *  unscaled — flap protection matters MORE under load. */
  private budgetMax(): number {
    return Math.max(1, this.deviceMax >> this.loadShed)
  }
  private qF = new THREE.Quaternion()
  private qC = new THREE.Quaternion()

  private swept = false

  constructor(
    private scene: THREE.Scene,
    private views: Views,
    private rig: RigRenderer,
    private loader: VrmLoader = defaultLoader,
  ) {}

  /** Dev-console seam (kept on purpose, not dead): the loaded VRM for an
   *  entity, reached via `window.__schizo.avatars.debugVrm(id)` to inspect
   *  bones/materials live while tuning a retarget. */
  /**
   * Drop every bound skin, so the next frame binds fresh.
   *
   * Exists for the STUDIO, whose scrub model is reset-and-replay: `stepTo`
   * throws the whole `SimWorld` away and boots a new one, and `stage.reset()`
   * calls `rig.reset()` alongside it. That clears render-side sets an avatar
   * owns but only writes at BIND time (`replacedEntities`, `avatarBones`), so a
   * skin left bound across a reset draws its prim body AND an un-driven VRM
   * parked at the world origin in bind pose.
   *
   * The game never needs this — its world outlives its renderer — which is why
   * the gap existed until a tool rebuilt a world underneath one.
   */
  reset(): void {
    for (const [id, inst] of this.instances) {
      disposeAvatar(inst)
      inst.vrm.scene.removeFromParent()
      this.rig.replacedEntities.delete(id)
      this.rig.avatarBones.delete(id)
      this.rig.avatarYieldedArms.delete(id)
    }
    this.instances.clear()
    this.pending.clear()
    this.gen++
  }

  debugVrm(entityId: number): VrmLike | null {
    return this.instances.get(entityId)?.vrm ?? null
  }

  /** Call after the rig frame (needs this frame's bone worlds) and after
   *  the app's first-person toggle (it re-hides the prim rig itself). */
  /** Frustum scratch, rebuilt per frame from the camera the app hands in —
   *  reused objects, the hot-loop allocation rule. */
  private readonly frustum = new THREE.Frustum()
  private readonly frustumMat = new THREE.Matrix4()
  private readonly frustumSphere = new THREE.Sphere(new THREE.Vector3(), AVATAR_FRUSTUM_SLACK)

  frame(world: SimWorld, dt: number, firstPersonEntity: number | null, camera?: THREE.Camera): void {
    this.frameNo++
    // One-shot: HMR and old setup() copies leave T-pose VRMs in the world.
    if (!this.swept) {
      this.swept = true
      stripEraseMeshes(this.scene)
      const owned = new Set<THREE.Object3D>()
      for (const inst of this.instances.values()) owned.add(inst.vrm.scene)
      for (const child of [...this.scene.children]) {
        if (owned.has(child)) continue
        let skinned = false
        child.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = true })
        if (skinned) child.removeFromParent()
      }
    }
    // The master switch, read once for the whole pass rather than per entity.
    const avatarsOn = this.forceAvatars || avatarsEnabled()
    // Rank every candidate by the rig's cached distance — the same number the
    // distance LOD already reads, so this adds no measurement of its own. The
    // scratch arrays are reused (hot-loop allocation rule); the sort is a few
    // hundred numbers and stable-ordered by (distance, id) so equal distances
    // cannot flap ranks between frames.
    const cand = this.rankScratch
    cand.length = 0
    if (avatarsOn) {
      // Visibility first, then distance: an off-screen body's d² is pushed
      // past every on-screen one (AVATAR_OFFSCREEN_PENALTY). No camera — the
      // tests, a headless world — degrades to pure distance.
      const frustum = camera ? this.frustum : null
      if (camera && frustum) {
        this.frustumMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        frustum.setFromProjectionMatrix(this.frustumMat)
      }
      this.rankD2.clear()
      for (const ent of world.entities.values()) {
        const view = this.views[ent.defName]
        if (!view?.avatar || !view.rig) continue
        let d2 = this.rig.lodDist2Of(ent.id)
        if (d2 > AVATAR_DROP_D2) continue
        if (frustum) {
          const bid = ent.partIds.get('body')
          const rec = bid !== undefined ? world.bodies.get(bid) : undefined
          if (rec) {
            this.frustumSphere.center.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
            if (!frustum.intersectsSphere(this.frustumSphere)) d2 += AVATAR_OFFSCREEN_PENALTY
          }
        }
        // THE LIVING OUTRANK THE DEAD, at any distance. Penalised rather than
        // excluded: with the field quiet the corpses still get skins, which is
        // the whole point of keeping them around.
        if (((ent.animFlags ?? 0) & AnimFlags.DEAD) !== 0) d2 += AVATAR_DEAD_PENALTY
        cand.push(ent.id)
        this.rankD2.set(ent.id, d2)
      }
      cand.sort(this.rankCmp)
      this.rankOf.clear()
      for (let i = 0; i < cand.length; i++) this.rankOf.set(cand[i]!, i)

      // First person jumps the queue entirely: it binds regardless of rank
      // and outside the budget (one extra slot at most). It is the avatar the
      // camera is inside — the eviction exemption below keeps it, and this is
      // what admits it in the first place even when the budget is spoken for.
      if (firstPersonEntity !== null && !this.instances.has(firstPersonEntity) && !this.pending.has(firstPersonEntity)) {
        const fpEnt = world.entities.get(firstPersonEntity)
        const fpView = fpEnt ? this.views[fpEnt.defName] : undefined
        if (fpEnt && fpView?.avatar && this.rig.lodDist2Of(firstPersonEntity) <= AVATAR_KEEP_D2) {
          this.pending.add(firstPersonEntity)
          void this.bind(world, fpEnt, fpView.avatar)
        }
      }

      let binds = 0
      for (let i = 0; i < cand.length && binds < AVATAR_BINDS_PER_FRAME; i++) {
        // Slots include in-flight binds, or a slow load would over-admit.
        if (this.instances.size + this.pending.size >= this.budgetMax()) break
        const id = cand[i]!
        if (this.instances.has(id) || this.pending.has(id)) continue
        const ent = world.entities.get(id)
        if (!ent) continue
        // The FAR side of the hysteresis: a body only takes a skin once it is
        // comfortably inside the keep radius, so one that is drifting around
        // the drop boundary does not bind, tear down and bind again.
        if (this.rig.lodDist2Of(id) > AVATAR_KEEP_D2) continue
        const view = this.views[ent.defName]
        if (!view?.avatar) continue
        this.pending.add(id)
        binds++
        void this.bind(world, ent, view.avatar)
      }
    }
    for (const [id, inst] of this.instances) {
      const ent = world.entities.get(id)
      // Gone, or no longer wanted. The second case is what makes the switch
      // LIVE: the same teardown a despawn takes, so flipping the setting drops
      // every skinned mesh on the next frame and `replacedEntities` stops
      // suppressing the prims underneath — which have been posed all along.
      // `pending` is cleared too, or a body torn down mid-load could never
      // bind again when the switch comes back on.
      // …or too far away to be worth a skinned mesh. Dropping it is the same
      // teardown a despawn takes, and the prim rig underneath has been posed
      // the whole time — `replacedEntities` was the only thing hiding it.
      // Rank eviction rides the same teardown as distance: a bound body past
      // `AVATAR_MAX + AVATAR_MAX_HYST` in the sorted candidates hands its skin
      // to whoever pushed it out — after the GRACE, so a camera flick that
      // re-ranks the whole field twice in a second is not a teardown storm.
      // The first-person body is exempt — it is the avatar the camera is
      // inside, and its hands are the viewmodel.
      const rank = this.rankOf.get(id)
      const evictRanked =
        id !== firstPersonEntity &&
        (rank === undefined || rank >= this.budgetMax() + AVATAR_MAX_HYST)
      inst.evictT = evictRanked ? inst.evictT + 1 : 0
      const evicted = evictRanked && inst.evictT > AVATAR_EVICT_GRACE_FRAMES
      if (!ent || !avatarsOn || evicted || this.rig.lodDist2Of(id) > AVATAR_DROP_D2) {
        disposeAvatar(inst)
        inst.vrm.scene.removeFromParent()
        this.instances.delete(id)
        this.rig.replacedEntities.delete(id)
        this.rig.avatarBones.delete(id)
        this.rig.avatarYieldedArms.delete(id)
        continue
      }
      // The avatar REPLACES the prim body — a separate set from
      // `hiddenEntities`, which means "first person" and carries two
      // exceptions (the gun-arm viewmodel, the ragdoll's own body) that must
      // not resurrect a prim under a VRM. First person scales the head/eyes
      // to 0 (combined-mesh verts collapse) and hides named head/eye meshes.
      this.rig.replacedEntities.add(id)
      const isFp = id === firstPersonEntity

      // Point the cull volume at the body. Cheap, and OUTSIDE the LOD stride
      // on purpose: a strided avatar still moves every frame, and a cull sphere
      // updated once in four would trail the body far enough to pop it out of
      // view at the screen edge — the failure this whole mechanism has to avoid.
      const bid = ent.partIds.get('body')
      const rec = bid !== undefined ? world.bodies.get(bid) : undefined
      if (rec) cullTo(inst, rec.currPos[0], rec.currPos[1], rec.currPos[2])

      // THE DISTANCE LOD, read from the rig rather than measured again
      // (`RigRenderer.lodBandOf`). This layer used to have none at all: a body
      // at 60 m whose rig re-poses once in four still paid a 23-bone retarget,
      // a humanoid transfer and a spring solve EVERY frame, so the one LOD the
      // game has was undone one layer above it.
      //
      // Skipped frames BANK their dt, the way `RigInst.lodDt` does, because
      // spring bones integrate time: handing a strided avatar one frame of dt
      // for four frames of travel makes its hair and coat swing at quarter
      // speed under a body moving at full speed. Same stride constants as the
      // rig, and staggered by entity id so a far crowd updates in rotation
      // rather than all on the same frame.
      //
      // The FIRST PERSON body is never strided — it is the one avatar the
      // camera is inside, and its own hands are the viewmodel.
      const band = isFp ? 0 : this.rig.lodBandOf(id)
      inst.lodDt += dt
      if (band > 0 && (this.frameNo + id) % (band === 1 ? AVATAR_STRIDE_MID : AVATAR_STRIDE_FAR) !== 0) {
        this.glide(inst, id)
        continue
      }
      const useDt = inst.lodDt
      inst.lodDt = 0

      inst.vrm.scene.visible = true
      // Only when it CHANGES. This is a full `scene.traverse` — 55 nodes on the
      // zombie VRM — and it was running per avatar per frame to set a boolean
      // that is true for at most one entity in the world.
      if (inst.fpMeshes !== isFp) {
        setFirstPersonMeshes(inst.vrm.scene, isFp)
        inst.fpMeshes = isFp
      }
      // THE RETARGET OWNS THE DRAWN POSE, ALWAYS.
      //
      // There was a second owner here: a `THREE.AnimationMixer` that could
      // seize the pose for a clip's duration. It was unreachable from the day
      // it shipped — its gate needed `inst.mixer`, which only `bindClips` sets,
      // which only ran for content declaring `attackClips`, which nothing does
      // — and it is superseded rather than merely dead. Authored motion reaches
      // a body through the MUSCLES now (`content/clips/retarget.ts`),
      // where physics can interrupt it, and through the gait seam, which blends
      // over the pose instead of replacing it.
      //
      // TRUE, and it is the load-bearing line in this whole block. A VRM has
      // two skeletons: `retarget` writes the NORMALIZED bones (that is what
      // `bind` collects into `inst.targets`), and the mesh is skinned to the
      // RAW ones. `autoUpdateHumanBones` is the only thing that carries one to
      // the other — three-vrm: "copies pose from normalizedHumanBones to
      // rawHumanBones on update". Set it false and every write still happens,
      // every normalized assertion still passes, and the character freezes in
      // its bind pose at the world origin while `replacedEntities` keeps the
      // prim body hidden underneath. That shipped once. It is pinned now by
      // `site/test/avatar.test.ts` → "the retarget's writes have to reach the
      // skinned skeleton".
      if (inst.vrm.humanoid.autoUpdateHumanBones !== undefined) {
        inst.vrm.humanoid.autoUpdateHumanBones = true
      }
      inst.vrm.scene.position.set(0, 0, 0)
      inst.vrm.scene.rotation.set(0, 0, 0)
      this.retarget(world, ent, inst)
      // The pose just copied includes every glide the rig has applied so far;
      // a skipped frame carries the clone by whatever comes after this.
      const cum = this.rig.glideCumOf(id)
      if (cum) inst.glideAnchor.copy(cum)
      else inst.glideAnchor.identity()
      inst.vrm.update(useDt)
      setHeadScale(inst.vrm, isFp ? 0 : 1)
      const hideArms = isFp && (ent.animFlags & AnimFlags.WIELD) !== 0
      setWieldArmScale(inst.vrm, hideArms ? 0 : 1)
      // …and SAY SO, or nobody draws a hand. Collapsing these bones without
      // telling the rig left the prim viewmodel arms suppressed by
      // `replacedEntities` at the same moment the VRM stopped drawing its own —
      // a first-person gun with nothing holding it. The rig re-enables its
      // viewmodel exceptions for exactly the frames we have vacated.
      if (hideArms) this.rig.avatarYieldedArms.add(id)
      else this.rig.avatarYieldedArms.delete(id)
      this.dissolve(ent, inst)
      // The one recompose per posed frame (see the freeze note in `bind`).
      // After `vrm.update` (springs moved raw bones) and the head/arm scale
      // writes above — everything that mutates node transforms this frame has
      // run. A strided skip frame changes no transforms, so its stale-but-
      // static matrices are exactly what the renderer should keep drawing.
      inst.vrm.scene.traverse(refreshNode)
      inst.vrm.scene.updateMatrixWorld(true)
    }
  }

  /**
   * THE DISSOLVE, for a skinned avatar.
   *
   * The prim rig has driven `ViewDef.fade` since it landed, and a body wearing
   * a VRM got nothing at all from it — `replacedEntities` zero-scales the very
   * prims the fade was written to, so the effect drove invisible boxes. A
   * corpse lay fully solid for its whole retirement and then vanished in one
   * frame, which is the pop the feature exists to remove, arriving later than
   * it used to.
   *
   * WHOLE-BODY ONLY, deliberately. The driver may return per-BONE numbers — a
   * severed arm runs its own clock — but a skinned mesh has no per-bone
   * material to fade, and the pieces a map describes are drawn by the prim path
   * anyway. So a map collapses to its strongest value: whatever is going, the
   * body goes with it, which is right for the case that produces one (a corpse
   * whose limbs are ahead of it) and harmless for the case that does not.
   */
  private dissolve(ent: EntityInst, inst: AvatarInst): void {
    const drive = this.views[ent.defName]?.fade
    if (drive === undefined) return
    const out = drive(ent)
    // Solid, and cheap to say so — the answer for nearly every body at nearly
    // every moment. Nothing is written unless this avatar has already paid for
    // its own materials.
    if (out === null) {
      if (inst.dissolve !== null) for (const u of inst.dissolve.uniforms) u.value = 1
      return
    }
    let f = 1
    if (typeof out === 'number') f = out
    else for (const v of Object.values(out)) if (v < f) f = v
    if (f >= 1) {
      if (inst.dissolve !== null) for (const u of inst.dissolve.uniforms) u.value = 1
      return
    }
    inst.dissolve ??= makeDissolvable(inst.vrm.scene)
    for (const u of inst.dissolve.uniforms) u.value = f
  }

  private async bind(world: SimWorld, ent: EntityInst, skin: AvatarSkin): Promise<void> {
    const gen = this.gen
    let vrm: VrmLike
    try {
      vrm = await this.loader(skin.src)
    } catch (err) {
      // Leave `pending` SET on purpose: a failed URL fails identically every
      // frame, and retrying it at 60 Hz would bury the console and hammer the
      // network. The cost is that the failure is sticky for the session —
      // which is what a renamed or missing .vrm looks like: prims, forever,
      // with one error at the top of the log. Say so in the message.
      console.error(
        `avatar failed to load (${skin.src}) — keeping the prim rig for this session; ` +
          'fix the path and reload:',
        err,
      )
      return
    }
    // Despawned mid-load — or the switch went off while this was in flight.
    // Both are the same answer (drop it, clear the reserve) and both must be
    // checked AFTER the await, which is the lifecycle every binder here keeps.
    // A reset in between means `world` is not the world any more at all.
    if (gen !== this.gen) return
    if (!world.entities.has(ent.id) || !(this.forceAvatars || avatarsEnabled())) {
      this.pending.delete(ent.id)
      return
    }
    const rigDef = this.views[ent.defName]!.rig!
    this.pending.delete(ent.id)
    const { targets, fingers, attach, hipOffsetY, clipHipY, clipSitY, ankleY, cullR } = bindCore(
      vrm, rigDef, skin, ent.morph, attachBonesOf(ent),
    )
    // Published to the rig, which reads it when it draws a wielded weapon.
    // Allocated ONCE here and rewritten in place per retarget — the rig holds
    // this exact map, so a per-frame rebuild would allocate for every avatar
    // in the world every frame for no gain.
    if (attach.size > 0) this.rig.avatarBones.set(ent.id, attach)
    this.instances.set(ent.id, {
      vrm,
      attach,
      targets,
      fingers,
      faceFix: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), skin.faceYaw ?? 0),
      faceYaw: skin.faceYaw ?? 0,
      hipOffsetY,
      gripLift: new THREE.Vector3(),
      gripFit: skin.gripFit ?? 1,
      clipHipY,
      clipSitY,
      ankleY,
      plantY: 0,
      mixer: null,
      clips: null,
      action: null,
      playing: '',
      seenActionSeq: -1,
      lodDt: 0,
      glideAnchor: new THREE.Matrix4(),
      evictT: 0,
      skins: [],
      cullR: 1,
      // `true` so the first frame always runs the traverse: a fresh clone has
      // every mesh visible, which is only correct in third person.
      fpMeshes: true,
      yaw: Number.NaN,
      dissolve: null,
    })
    // FROZEN OUT OF THE PER-PASS MATRIX RECURSION (2026-08-24). Three's
    // `updateMatrixWorld` walk always VISITS every node, but with
    // `matrixAutoUpdate` off and no dirty flags a visit is two boolean checks
    // — the compose and the world multiply are skipped. The pose loop below
    // already maintains its targets' matrices by hand, and `refreshFrozen`
    // recomposes the whole subtree exactly once per POSED frame (after the
    // springs, which move raw bones outside the target set) — so the extra
    // world passes (shadow, volumetric) stop re-doing ~118 nodes × every
    // avatar × every pass, and stop re-doing even the scene pass's copy of
    // work the loop had already done.
    //
    // The attach-frame publish is untouched by construction: it reads the
    // pose loop's own maintained `matrixWorld`, never `getWorldPosition` —
    // which is what keeps this out of the holstered-pistol class of bug, and
    // the pistol-offset pin in `avatar.test.ts` is the tripwire if that ever
    // stops being true.
    vrm.scene.traverse((n) => { n.matrixAutoUpdate = false })
    this.scene.add(vrm.scene)
    vrm.scene.traverse((n) => n.updateMatrix())
    vrm.scene.updateMatrixWorld(true)

    // Arm frustum culling, now that there is a sphere to point at the body —
    // the radius came out of `bindCore` with the rest of the bind-pose facts.
    const inst = this.instances.get(ent.id)!
    inst.cullR = cullR
    vrm.scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh
      if (!m.isSkinnedMesh && !(o as THREE.Mesh).isMesh) return
      // A skinned mesh carries its own `boundingSphere`, which is what
      // `Frustum.intersectsObject` prefers over the geometry's; give it one to
      // own so `cullTo` has somewhere to write each frame.
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), inst.cullR)
      m.frustumCulled = true
      /**
       * AN AVATAR CASTS A SHADOW. It did not, and nothing said so.
       *
       * `Object3D.castShadow` defaults to false, and this backend never set it
       * — so with the shipped default (Bodies: Avatars) NO CHARACTER IN THE
       * GAME cast a shadow, the player included. Everything else did: the prim
       * pools set it, so the world, the truck and every dropped weapon threw
       * one onto a plaza where nobody standing on it threw anything.
       *
       * It surfaced as a WEAPON bug, which is why it survived this long. A held
       * or holstered gun is a prim entity riding a pawn, so its shadow was the
       * only one anywhere near a character — a small gun-shaped mark on the
       * ground beside a person who cast nothing. That reads as the gun's shadow
       * being in the wrong place, and it is the one part of it that was always
       * right.
       *
       * THE CROWD TIER STAYS OFF, and its reason does not apply here.
       * `avatar-crowd.ts` skins in a `positionNode` override and notes that the
       * depth pass may ignore it and "cast one giant unskinned blob at the
       * origin". This path has no such override — it is three's own skinning on
       * an ordinary `SkinnedMesh`, which the depth material skins the same way
       * it draws. Different backend, different answer.
       *
       * Priced: the hero budget is `AVATAR_MAX` (32), so this is at most 32
       * skinned meshes added to the depth pass, and in the common case one
       * player plus whatever is close enough to matter. Measured — see STATUS.
       */
      m.castShadow = true
      m.receiveShadow = true
      inst.skins.push(m)
    })

  }

  private readonly mGlide = new THREE.Matrix4()

  /**
   * A skipped frame GLIDES (ADR 0088): the whole clone is carried by the rigid
   * motion the rig has applied to this body's pose since this avatar last
   * copied it — one matrix on the scene root, then the recompose the posed
   * path runs anyway. The root sits at identity after a retarget (`refreshNode`
   * recomposes it from the zeroed position), so the delta accumulates on it
   * cleanly until the next one. Springs stay put; the silhouette moves.
   */
  private glide(inst: AvatarInst, id: number): void {
    const cum = this.rig.glideCumOf(id)
    if (!cum || cum.equals(inst.glideAnchor)) return
    const d = this.mGlide.copy(inst.glideAnchor).invert().premultiply(cum)
    inst.glideAnchor.copy(cum)
    inst.vrm.scene.matrix.premultiply(d)
    inst.vrm.scene.updateMatrixWorld(true)
  }

  private retarget(world: SimWorld, ent: EntityInst, inst: AvatarInst): void {
    const bones = this.rig.boneWorldOf(ent.id)
    if (!bones) return

    // PARENT-FIRST, and every world matrix maintained by hand. This loop used
    // to cost O(bones × skeleton) per body per frame from two three.js habits
    // that are individually reasonable and quadratic together:
    //
    //   · `parent.getWorldQuaternion()` calls `updateWorldMatrix(true, false)`,
    //     which walks the WHOLE ancestor chain to the root — once per bone.
    //   · `node.updateMatrixWorld()` force-recurses every DESCENDANT, so posing
    //     `hips` walked all 55 nodes, then `spine` walked ~50, then chest ~45.
    //
    // Sorted by depth at bind time, a parent's `matrixWorld` is already current
    // when its child is reached, so the walk up is a matrix read and the walk
    // down is not needed at all — each node is touched exactly once. Measured
    // on the panel: the avatar pass was 7.0 ms of a 35.9 ms frame at 100 bodies.
    //
    // The ancestors ABOVE the first target still need one refresh, because the
    // scene root's own transform is set per frame and three only rebuilds it at
    // draw time. One walk per avatar, not one per bone.
    // The seat/ragdoll hip context is the hero tier's to resolve; the loop
    // itself is shared with the crowd tier (`poseTargets`).
    const seated = world.ownerSeatOf(ent) !== null
    // HANGING IS THE THIRD CASE THE LEG CORRECTION MUST SIT OUT (ADR 0065).
    // `hipOffsetY`'s own docblock already states the rule — it assumes the
    // pelvis is a leg's length above the floor, so "where the pelvis is placed
    // by something OTHER than legs, subtracting a leg-length difference from it
    // just buries the avatar". Seated and ragdoll were carved out for exactly
    // that. A body hanging by its hands is placed by its ARMS, and was not.
    const onHands = seated ? 0 : this.rig.climbBlendOf(ent.id) * (1 - this.rig.ragdollBlendOf(ent.id))
    // …and AFLOAT is the fourth (ADR 0105): a swimmer's pelvis is placed by
    // the water, and the leg correction dragged the stock VRM 0.19 m under
    // the prim's pelvis — a prone body reduced to a head at the surface.
    const onLegs = seated ? 0 : (1 - this.rig.ragdollBlendOf(ent.id)) * (1 - this.rig.climbBlendOf(ent.id)) * (1 - this.rig.swimBlendOf(ent.id))
    // …and what the arms need instead. The two weights PARTITION: whatever
    // fraction of the body's weight is on the hands is the fraction that wants
    // the hands corrected and the feet left alone, so a mantle crosses from one
    // law to the other on the same eased blend the arms themselves ride.
    _gripErr.set(0, 0, 0)
    let gripN = 0
    // The two laws, summed into one world offset: the feet correction is
    // vertical by construction (a leg-length difference along gravity), the
    // grip correction is a full vector (an arm reaches up AND out).
    _hipLift.set(0, inst.hipOffsetY * onLegs, 0).addScaledVector(inst.gripLift, onHands)
    // THE PALM TRIM GOES IN THE TARGET, NOT IN THE LIFT. The loop below drives
    // the measured hand error to zero, so a nudge added to the applied offset is
    // a nudge the very next frame cancels — it would read as no change at all.
    // Aiming the avatar's hand at `primHand + trim` instead makes the trim the
    // thing the loop CONVERGES ON, and it survives.
    //
    // In the GRIP's own frame rather than the world's, so it stays "onto the
    // hold" whichever way the body is facing (`states/hang.ts` builds that
    // basis: −y_h is forward over the edge, +z_h is up).
    _gripTrim.set(0, 0, 0)
    if (onHands > 0.001) {
      // FACING, from the body itself — the same `qRotate(yaw, [0,0,-1])` that
      // `driveLedgeCatch` used to find this wall, and while hanging the sim
      // holds the body square to it. NOT the hand bone's own matrix: `handL`
      // and `handR` carry opposite quarter-turn base rotations (view.ts, so a
      // relaxed arm rests palm-to-thigh), so their columns are the grip basis
      // turned 90° apart and a trim read off one goes sideways on both.
      const bid = ent.partIds.get('body')
      const rec = bid !== undefined ? world.bodies.get(bid) : undefined
      if (rec) {
        const f = qRotate(rec.currRot, [0, 0, -1])
        const fl = Math.hypot(f[0], f[2])
        if (fl > 1e-4) {
          const k = onHands * inst.gripFit * deriveBodyDims(ent.morph).heightFactor
          _gripTrim.set((f[0] / fl) * GRIP_TRIM_IN * k, GRIP_TRIM_UP * k, (f[2] / fl) * GRIP_TRIM_IN * k)
        }
      }
    }
    poseTargets(inst.targets, inst.faceFix, inst.faceYaw, bones, _hipLift, (tgt, node, worldM) => {
      // The GRIP measurement, before the attach early-outs below: this needs
      // the hands, and a hand is only an attach bone on a body that wields.
      if (GRIP_BONES.has(tgt.fyName)) {
        _gripOne.setFromMatrixPosition(worldM).add(_gripTrim)
          .sub(_gripHand.setFromMatrixPosition(node.matrixWorld))
        _gripErr.add(_gripOne)
        gripN++
      }
      if (!tgt.cInv) return
      const slot = inst.attach.get(tgt.fyName)
      if (!slot) return
      slot.primPos.setFromMatrixPosition(worldM)
      // From the matrix maintained by the pose loop, not `getWorldPosition` —
      // that re-walks the ancestor chain to recompute what was just written.
      slot.pos.setFromMatrixPosition(node.matrixWorld)
      // rot = (nodeWorld ∘ c⁻¹) ∘ primWorld⁻¹ — the avatar bone's rotation
      // put back in the prim's basis, then referred to the prim's own.
      node.matrixWorld.decompose(_decP, slot.rot, _decS)
      slot.rot.multiply(tgt.cInv)
      slot.rot.multiply(this.qC.setFromRotationMatrix(worldM).invert())
    })

    // WHAT THE LIFT SHOULD HAVE BEEN, from the pose just drawn. `gripErr` is
    // the shortfall that SURVIVED the lift already applied, so adding the two
    // back together gives the full correction — and because the hip lift moves
    // the hands one-for-one, that sum is exact rather than a step toward the
    // answer. Tracked every frame, including frames where none of it is applied
    // (`onHands` 0), so a grab finds the number already right instead of easing
    // into it over the first few frames of the hang.
    if (gripN > 0) {
      _gripErr.divideScalar(gripN).addScaledVector(inst.gripLift, onHands)
      if (_gripErr.lengthSq() > GRIP_LIFT_LIMIT * GRIP_LIFT_LIMIT) _gripErr.setLength(GRIP_LIFT_LIMIT)
      if (Number.isFinite(_gripErr.lengthSq())) inst.gripLift.copy(_gripErr)
      else inst.gripLift.set(0, 0, 0)
    }

    this.poseFingers(inst)
    // The attach frames above are now THIS frame's — re-glue any weapon this
    // body wields before anything draws (rig.reglueWielded's block comment
    // has the measured oscillation the stale frame caused).
    if (inst.attach.size > 0) this.rig.reglueWielded(ent.id)
  }

  /**
   * Lend each driven knuckle's bend to the joints under it (FINGER_MID).
   *
   * Local rotations only, and deliberately: three-vrm's normalized → raw copy
   * reads `node.quaternion` against rest constants captured at setup, and three
   * composes the matrices before it draws, so nothing here needs a matrix
   * maintained by hand the way the loop above does. That also makes it cheap —
   * a handful of slerps against the twenty-odd decompose/multiply pairs the
   * retarget already pays — and it rides the caller's distance stride, so a far
   * body works its fingers exactly as often as it works the rest of itself.
   */
  private poseFingers(inst: AvatarInst): void {
    for (const f of inst.fingers) {
      // The knuckle's own bend, measured from where its rest leaves it.
      this.qF.copy(f.restInv).multiply(f.driver.quaternion)
      for (const j of f.joints) j.node.quaternion.slerpQuaternions(NO_BEND, this.qF, j.k)
    }
  }
}
