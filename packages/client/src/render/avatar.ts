import * as THREE from 'three'
import { geomHalfExtents, BODY, deriveBodyDims, AnimFlags, AnimState, type EntityInst, type SimWorld } from '@schizo/engine'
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
 * Exported so content declares the setting against the same string this file
 * reads. The framework cannot import content, so the alternative is the string
 * written twice — which is what the audio volumes do, and what a rename would
 * silently break. One definition, imported from `@schizo/client`.
 *
 * RENDER-ONLY, and that is what makes it legal as a per-client setting at all
 * (`content/world/quality.view.ts`, rule 1): the prim rig and the avatar are
 * posed by the SAME procedural animation off the same replicated state, so
 * this changes what draws and nothing the sim reads. Two players on different
 * settings see the same fight. Contrast the game mode, which had to be a world
 * seed for exactly the opposite reason (ADR 0042).
 *
 * Why it earns a switch: an avatar has no distance LOD and cannot be
 * instanced — ~200 draw calls at horde 200, against ~1 for the prim pool. It
 * is the largest single GPU lever in the game and, until this existed, the
 * only one with no way to measure it. It is also the only way to WATCH
 * dismemberment (ADR 0015): a severed limb cannot travel on a bone welded to
 * its parent, which is why every zombie in the kit ships with `LIMB_DETACH`
 * off. Turning bodies to prims does not turn that flag on — that is sim state
 * and stays a spawn param.
 *
 * Stored as a choice INDEX over `['Avatars', 'Prims']`, so `'1'` is prims and
 * anything else — including absent — is avatars.
 */
export const AVATARS_SETTING_KEY = 'gfx.avatars'

/** Read once per frame, the way `render/audio.ts` reads its volumes: a
 *  setting is a plain localStorage key with no change event, so polling it is
 *  what makes the menu toggle land on the very next frame.
 *
 *  Through `readSetting` rather than rebuilding `schizo.setting.` here —
 *  a third hand-built copy of that prefix is exactly what this file's own
 *  docblock criticises the audio volumes for, and it already swallows the
 *  throw a sandboxed iframe raises. */
export function avatarsEnabled(): boolean {
  return readSetting(AVATARS_SETTING_KEY) !== '1'
}

/** One pose owner. Clips own the walk; the doll owns the crash.
 *
 * ATTACK-ONLY since the procgen revert: a bound clip bank means the SCRATCH
 * one-shot on the landed swipe — nothing else. Walk/idle/rise stay procedural
 * (procgen gait + signature limp own them), so ownership flips PER FRAME:
 * procgen retargets every frame except the ~1.2 s a scratch is actually on
 * screen, when the mixer's baked pose wins outright. The doll still owns the
 * crash — a ragdoll cuts the scratch dead, which is the right death.
 */
export function clipOwnsPose(animState: number, clipReady: boolean, attackPlaying: boolean): boolean {
  return clipReady && attackPlaying && animState !== AnimState.RAGDOLL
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
 * This is the lever that stops draw calls scaling with horde size. A skinned
 * mesh cannot be instanced — its pose lives in a bone palette, which is a
 * bound resource, so N characters in N poses need N draws. MEASURED at
 * `?mode=sandbox&horde=800`: 870 draw calls with avatars against 57 without.
 * The prim rig has no palette at all (every bone is an instance of a box in
 * one shared `InstancedMesh`), so the far field costs no additional draws
 * however many bodies are in it.
 *
 * 50 m because that is where the rig's own far band starts, and because the
 * night fog begins at 25 m and is deep by here — the swap happens where a
 * body is already a silhouette. A far prim body is 324 untextured triangles
 * against the VRM's 9,021, which is also why `docs/horde-procgen.md` declined
 * impostors: our far body is already cheaper than one.
 *
 * HYSTERESIS, and it is not optional. A bind clones a whole scene graph and
 * rebuilds its spring-bone manager; a body loitering exactly on the boundary
 * would do that every frame. 8 m of gap is a few seconds of zombie walking,
 * which is long enough that the cost is amortised and short enough that a
 * player running at a crowd is not followed by a wave of bodies changing
 * representation behind them. Same shape as the doll's own 20/16 m sleep/wake.
 */
const AVATAR_DROP_M = 50
const AVATAR_KEEP_M = 42
const AVATAR_DROP_D2 = AVATAR_DROP_M * AVATAR_DROP_M
const AVATAR_KEEP_D2 = AVATAR_KEEP_M * AVATAR_KEEP_M

const CLIP_FADE = 0.28 // s — hide the snap; shorter than a step
const YAW_BLEND = 10 // 1/s toward pelvis yaw — snap was the turn hitch
const SWIPE_ACTION = 1 // zombie-brain triggerAnim(1) on the landed swipe
const PLANT_BLEND = 8 // 1/s — kill hover without following every toe flick

/** Idle↔walk hysteresis thresholds. Exported so they cannot drift silently.
 *  ATTACK-ONLY note: the mixer no longer decides idle↔walk — the procgen gait
 *  does — but the exported pair stays as the documented clip-era calibration. */
export const ZOMBIE_WALK_HYSTERESIS = { on: 0.42, off: 0.16 }

/** Drop so the stance ankle sits on the sole. Mixamo walk bends the knees;
 *  rotation-only clips keep standing hips, so the feet hang in the air. */
export function clipFootPlant(minFootY: number, soleY: number, ankleY: number): number {
  const gap = minFootY - (soleY + ankleY)
  return gap > 0 ? gap : 0
}

/** Animlib writes TRS on every bone. Positions/scales are the source
 *  bind — slamming them onto a differently-proportioned VRM is the
 *  crumpled-plaza pretzel. Rotation-only keeps the gait. */
export function rotationOnlyClip(clip: THREE.AnimationClip): THREE.AnimationClip {
  return new THREE.AnimationClip(
    clip.name,
    clip.duration,
    clip.tracks.filter((t) => t.name.endsWith('.quaternion')),
  )
}

/** Blender-VRM raw name → three-vrm humanoid name. Null = skip (root/mesh).
 *  GLTFLoader sanitizes `upper_arm.L` to `upper_armL` (dot is a path char). */
export function libToHumanoid(name: string): string | null {
  if (name in LIB_FIXED) return LIB_FIXED[name]
  const m = name.match(/^(.*?)[._]?([LR])$/)
  if (!m) return null
  const part = LIB_PART[m[1]]
  if (!part) return null
  return (m[2] === 'L' ? 'left' : 'right') + part
}

const LIB_FIXED: Record<string, string | null> = {
  hips: 'hips', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head', root: null,
}

const LIB_PART: Record<string, string> = {
  eye: 'Eye', shoulder: 'Shoulder',
  upper_arm: 'UpperArm', lower_arm: 'LowerArm', hand: 'Hand',
  upper_leg: 'UpperLeg', lower_leg: 'LowerLeg', foot: 'Foot', toes: 'Toes',
  thumb_proximal: 'ThumbProximal', thumb_intermediate: 'ThumbIntermediate', thumb_distal: 'ThumbDistal',
  index_proximal: 'IndexProximal', index_intermediate: 'IndexIntermediate', index_distal: 'IndexDistal',
  middle_proximal: 'MiddleProximal', middle_intermediate: 'MiddleIntermediate', middle_distal: 'MiddleDistal',
  ring_proximal: 'RingProximal', ring_intermediate: 'RingIntermediate', ring_distal: 'RingDistal',
  little_proximal: 'LittleProximal', little_intermediate: 'LittleIntermediate', little_distal: 'LittleDistal',
}

const clipBank = new Map<string, Promise<THREE.AnimationClip[]>>()

const loadClipBank = (src: string): Promise<THREE.AnimationClip[]> => {
  let hit = clipBank.get(src)
  if (!hit) {
    hit = (async () => {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
      const gltf = await new GLTFLoader().loadAsync(src)
      gltf.scene.updateMatrixWorld(true)
      return (gltf.animations ?? [])
        .filter((c) => /VRM\|Zombie(?:IdleLoop|WalkFwd|Scratch)|ZombieRise|ZombieWalk2|ZombieWalk@|ZombieYell/.test(c.name))
        .map((c) => retargetLibClip(c, gltf.scene))
    })()
    hit.catch(() => clipBank.delete(src))
    clipBank.set(src, hit)
  }
  return hit
}

const qTrack = new THREE.Quaternion()
const qRestInv = new THREE.Quaternion()
const qParentRest = new THREE.Quaternion()

function findLibNode(root: THREE.Object3D, name: string): THREE.Object3D | undefined {
  return root.getObjectByName(name)
    ?? root.getObjectByName(name.replace(/([LR])$/, '.$1'))
    ?? root.getObjectByName(name.replace('.', ''))
}

/**
 * Mixamo-rest → three-vrm normalized locals.
 * Same bake as yexzu `createEmoteFactory` / pixiv three-vrm#1032:
 * rest pose becomes identity, so identity-rest VRMs keep their bind.
 * World-copy of Mixamo dirs is what crumpled the plaza.
 */
export function retargetLibClip(clip: THREE.AnimationClip, srcRoot: THREE.Object3D): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = []
  for (const track of clip.tracks) {
    if (!(track instanceof THREE.QuaternionKeyframeTrack)) continue
    const dot = track.name.lastIndexOf('.')
    const boneName = dot > 0 ? track.name.slice(0, dot) : track.name
    const src = findLibNode(srcRoot, boneName)
    const hum = libToHumanoid(src?.name ?? boneName)
    if (!src?.parent || !hum) continue
    src.getWorldQuaternion(qRestInv).invert()
    src.parent.getWorldQuaternion(qParentRest)
    const values = track.values.slice()
    for (let i = 0; i < values.length; i += 4) {
      qTrack.fromArray(values, i)
      qTrack.premultiply(qParentRest).multiply(qRestInv)
      qTrack.toArray(values, i)
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${hum}.quaternion`, track.times, values))
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks)
}

function bindClipToVrm(clip: THREE.AnimationClip, vrm: VrmLike): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = []
  const flip = vrm.vrm0
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.')
    const hum = dot > 0 ? track.name.slice(0, dot) : track.name
    const node = destBone(vrm, hum)
    if (!node) continue
    const next = track.clone()
    next.name = `${node.name}.quaternion`
    if (flip) {
      const v = next.values
      for (let i = 0; i < v.length; i += 4) {
        v[i] = -v[i]
        v[i + 2] = -v[i + 2]
      }
    }
    tracks.push(next)
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks)
}

function destBone(vrm: VrmLike, hum: string): THREE.Object3D | null {
  return vrm.humanoid.getRawBoneNode?.(hum) ?? vrm.humanoid.getNormalizedBoneNode(hum)
}

function firstSkinned(root: THREE.Object3D): THREE.Object3D {
  let mesh: THREE.Object3D | null = null
  root.traverse((o) => {
    if (!mesh && (o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o
  })
  return mesh ?? root
}

/** The slice of three-vrm's VRM object this layer touches (injectable). */
export interface VrmLike {
  scene: THREE.Object3D
  humanoid: {
    getNormalizedBoneNode(name: string): THREE.Object3D | null
    getRawBoneNode?(name: string): THREE.Object3D | null
    autoUpdateHumanBones?: boolean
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
 * Frustum culling was disabled outright on every avatar object, and the reason
 * was sound: three culls a skinned mesh from `object.boundingSphere` transformed
 * by `object.matrixWorld`, the mesh's bounds are its static BIND POSE, and this
 * renderer leaves the VRM's scene root at the world origin and drives the body
 * by posing its bones. So the sphere sat at the origin while the character
 * walked away from it, and the avatar vanished whenever the camera looked away
 * from world-origin. The old comment ends "it's one character, always worth
 * drawing" — true when the pawn was the only avatar in the world, and expired
 * the moment the horde got skins. Every avatar is currently submitted in the
 * main pass AND every shadow pass, on screen or not.
 *
 * The fix is to give the sphere the body's position rather than to give up. The
 * scene root carries only a yaw and the uniform fit scale (both set every
 * frame), so the local-space centre three wants is the world position with that
 * transform undone: rotate by −yaw, divide by the fit. `Sphere.applyMatrix4`
 * then scales the radius by the same uniform factor and lands the sphere back
 * exactly where the body is.
 *
 * The radius is the bind-pose extent × `CULL_SLACK`, and generous on purpose: a
 * ragdoll sprawls well outside the standing silhouette the bind pose measures,
 * and a body wrongly culled VANISHES — much worse than a draw call wasted on a
 * body just off screen. This is a conservative bound, not a tight one.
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

/** One fetch+parse per src, shared by every pawn wearing it. Parsing a VRM
 *  is the expensive half of avatar pop-in — each parse builds its own
 *  geometry and compiles its own MToon node materials into fresh WebGPU
 *  pipelines, and N pawns in the stock world used to do all of it N times
 *  over for the same file. The cache holds one pristine TEMPLATE per src
 *  (never added to the scene, never posed) and every instance — including
 *  the first — is a clone of it: `SkeletonUtils.clone` shares geometry and
 *  materials (so pipelines compile once), while each clone gets its own
 *  `VRMHumanoid` proxy rig and its own rebuilt spring-bone joints, so every
 *  pawn still poses and sways independently. */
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

export const makeSharedVrmLoader = (parse: (src: string) => Promise<VrmTemplate> = parseVrm): VrmLoader => {
  const templates = new Map<string, Promise<VrmTemplate>>()

  return async (src) => {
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
    const { vrm: template, mod, SkeletonUtils } = await tpl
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
}

const defaultLoader: VrmLoader = makeSharedVrmLoader()

export class AvatarSync {
  private instances = new Map<number, AvatarInst>()
  private pending = new Set<number>()
  /** Frames since mount — the phase the distance stride is staggered against,
   *  so a far crowd updates in rotation rather than all on one frame. */
  private frameNo = 0
  private qB = new THREE.Quaternion()
  private qParent = new THREE.Quaternion()
  private qC = new THREE.Quaternion()
  private vA = new THREE.Vector3()
  private mA = new THREE.Matrix4()

  private eA = new THREE.Euler()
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
  debugVrm(entityId: number): VrmLike | null {
    return this.instances.get(entityId)?.vrm ?? null
  }

  /** Call after the rig frame (needs this frame's bone worlds) and after
   *  the app's first-person toggle (it re-hides the prim rig itself). */
  frame(world: SimWorld, dt: number, firstPersonEntity: number | null): void {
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
    const avatarsOn = avatarsEnabled()
    if (avatarsOn) {
      for (const ent of world.entities.values()) {
        const view = this.views[ent.defName]
        if (!view?.avatar || !view.rig) continue
        if (this.instances.has(ent.id) || this.pending.has(ent.id)) continue
        // The FAR side of the hysteresis: a body only takes a skin once it is
        // comfortably inside the keep radius, so one that is drifting around
        // the drop boundary does not bind, tear down and bind again.
        if (this.rig.lodDist2Of(ent.id) > AVATAR_KEEP_D2) continue
        this.pending.add(ent.id)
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
      if (!ent || !avatarsOn || this.rig.lodDist2Of(id) > AVATAR_DROP_D2) {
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
      // ATTACK-ONLY: the mixer owns the pose only while a scratch is live.
      const attackLive = inst.playing === 'attack' && inst.action !== null
      const clipped = clipOwnsPose(ent.animState, inst.mixer !== null, attackLive)
      if (inst.vrm.humanoid.autoUpdateHumanBones !== undefined) {
        inst.vrm.humanoid.autoUpdateHumanBones = !clipped
      }
      if (clipped) {
        this.driveClips(world, ent, inst, useDt)
      } else {
        inst.mixer?.stopAllAction()
        inst.action = null
        inst.playing = ''
        inst.vrm.scene.position.set(0, 0, 0)
        inst.vrm.scene.rotation.set(0, 0, 0)
        this.retarget(world, ent, inst)
        inst.vrm.update(useDt)
      }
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
    if (!world.entities.has(ent.id) || !avatarsEnabled()) {
      this.pending.delete(ent.id)
      return
    }
    const rigDef = this.views[ent.defName]!.rig!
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
        correction.set(fyName, new THREE.Quaternion())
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
      avatarFitScale(vrmH, skin.scale ?? 1, deriveBodyDims(ent.morph).capsuleHeight),
    )
    // The avatar's meshes stay at the scene origin; we drive it to the pawn by
    // posing its BONES (hips → pawn position). Three.js frustum-culls skinned
    // meshes from their static bind-pose bounds at the scene origin, so it
    // would cull the avatar whenever the camera looks away from world-origin
    // (the "avatar vanishes in certain views" bug). Disable culling on the
    // avatar's objects — it's one character, always worth drawing.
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
      const d = deriveBodyDims(ent.morph)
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
      const d = deriveBodyDims(ent.morph)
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
    const sitDims = deriveBodyDims(ent.morph)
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
    this.pending.delete(ent.id)
    // Resolve the retarget list once: bone-map entries whose VRM node exists,
    // with their correction baked in — retarget() just walks this array.
    const gearScale = measureGearScale(vrm, map, morphRig(rigDef, ent.morph), restOf, fitted, skin)
    const attachBones = attachBonesOf(ent)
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
      targets.push({ fyName, node, c, hips: vrmName === 'hips', cInv })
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
    // Published to the rig, which reads it when it draws a wielded weapon.
    // Allocated ONCE here and rewritten in place per retarget — the rig holds
    // this exact map, so a per-frame rebuild would allocate for every avatar
    // in the world every frame for no gain.
    if (attach.size > 0) this.rig.avatarBones.set(ent.id, attach)
    this.instances.set(ent.id, {
      vrm,
      attach,
      targets,
      faceFix: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), skin.faceYaw ?? 0),
      faceYaw: skin.faceYaw ?? 0,
      hipOffsetY,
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
      skins: [],
      cullR: 1,
      // `true` so the first frame always runs the traverse: a fresh clone has
      // every mesh visible, which is only correct in third person.
      fpMeshes: true,
      yaw: Number.NaN,
      dissolve: null,
    })
    this.scene.add(vrm.scene)

    // Arm frustum culling, now that there is a sphere to point at the body.
    // `fitted` is the bind pose measured in WORLD units (the scale is already
    // on the scene root), so its half-diagonal is the standing silhouette's
    // radius; CULL_SLACK widens it to cover a sprawl.
    const inst = this.instances.get(ent.id)!
    const size = new THREE.Vector3()
    fitted.getSize(size)
    inst.cullR = Number.isFinite(size.length()) ? (size.length() / 2) * CULL_SLACK : 4
    vrm.scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh
      if (!m.isSkinnedMesh && !(o as THREE.Mesh).isMesh) return
      // A skinned mesh carries its own `boundingSphere`, which is what
      // `Frustum.intersectsObject` prefers over the geometry's; give it one to
      // own so `cullTo` has somewhere to write each frame.
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), inst.cullR)
      m.frustumCulled = true
      inst.skins.push(m)
    })

    if (skin.attackClips) void this.bindClips(ent.id, skin.attackClips, vrm)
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
    const root = inst.targets[0]?.node.parent
    root?.updateWorldMatrix(true, false)

    for (const tgt of inst.targets) {
      const worldM = bones.get(tgt.fyName)
      if (!worldM) continue
      const node = tgt.node
      const parent = node.parent!
      // The fy bone world (already faces where the pawn faces), turned so the
      // VRM bone's own local limb axis lands where fy's does: qFyWorld ∘ C.
      this.qB.setFromRotationMatrix(worldM)
      if (tgt.c) this.qB.multiply(tgt.c)
      if (inst.faceYaw) this.qB.premultiply(inst.faceFix) // optional whole-body yaw
      // node local = parentWorld⁻¹ ∘ target_world. The parent's world matrix is
      // current: it is either the refreshed root or a target processed earlier.
      parent.matrixWorld.decompose(_decP, this.qParent, _decS)
      this.qParent.invert()
      node.quaternion.copy(this.qParent.multiply(this.qB))
      // This node only — descendants are either targets we reach later or
      // leaves nothing reads before three's own pre-draw update.
      node.updateMatrix()
      node.matrixWorld.multiplyMatrices(parent.matrixWorld, node.matrix)

      // Publish the drawn frame for anything that attaches to this bone. The
      // node's world rotation is `faceFix ∘ primWorld ∘ c`, so undoing `c`
      // leaves it in the prim bone's basis and the rig can swap one for the
      // other without knowing anything about VRMs. Read AFTER updateMatrixWorld
      // above, or it would publish last frame's pose.
      if (tgt.cInv) {
        const slot = inst.attach.get(tgt.fyName)
        if (slot) {
          slot.primPos.setFromMatrixPosition(worldM)
          // From the matrix maintained above, not `getWorldPosition` — that
          // re-walks the ancestor chain to recompute what we just wrote.
          slot.pos.setFromMatrixPosition(node.matrixWorld)
          // rot = (nodeWorld ∘ c⁻¹) ∘ primWorld⁻¹ — the avatar bone's rotation
          // put back in the prim's basis, then referred to the prim's own.
          node.matrixWorld.decompose(_decP, slot.rot, _decS)
          slot.rot.multiply(tgt.cInv)
          slot.rot.multiply(this.qC.setFromRotationMatrix(worldM).invert())
        }
      }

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
        const seated = world.ownerSeatOf(ent) !== null
        const onLegs = seated ? 0 : 1 - this.rig.ragdollBlendOf(ent.id)
        this.vA.setFromMatrixPosition(worldM)
        this.vA.y += inst.hipOffsetY * onLegs
        this.mA.copy(node.parent!.matrixWorld).invert()
        node.position.copy(this.vA.applyMatrix4(this.mA))
        node.updateMatrixWorld()
      }
    }
  }

  private async bindClips(id: number, src: string, vrm: VrmLike): Promise<void> {
    try {
      const bank = await loadClipBank(src)
      const inst = this.instances.get(id)
      if (!inst || inst.vrm !== vrm) return
      inst.mixer = new THREE.AnimationMixer(firstSkinned(vrm.scene))
      inst.clips = bank.map((c) => bindClipToVrm(c, vrm))
    } catch (err) {
      console.error(`avatar clips failed (${src}) — retarget stays the owner:`, err)
    }
  }

  private fadeTo(inst: AvatarInst, clip: THREE.AnimationClip, kind: string, loop: boolean): void {
    if (!inst.mixer) return
    if (inst.playing === kind && inst.action) return
    const next = inst.mixer.clipAction(clip)
    next.enabled = true
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1)
    next.clampWhenFinished = !loop
    next.reset()
    if (inst.action && inst.action !== next) {
      next.play()
      inst.action.crossFadeTo(next, CLIP_FADE, false)
    } else {
      next.fadeIn(CLIP_FADE).play()
    }
    inst.action = next
    inst.playing = kind
  }

  private driveClips(world: SimWorld, ent: EntityInst, inst: AvatarInst, dt: number): void {
    if (!inst.mixer || !inst.clips) return
    const bodyId = ent.partIds.get('body')
    const rec = bodyId !== undefined ? world.bodies.get(bodyId) : undefined
    // ATTACK-ONLY: reached ONLY while a scratch is live (clipOwnsPose gates on
    // it). Hold the one-shot until its fade-out would clip the tail, then drop
    // ownership — the retarget branch above takes over mid-fade and procgen
    // walks them out of the attack. No idle/walk/rise here; those are
    // procedural again. A swipe edge DURING a live scratch re-triggers.
    if (inst.seenActionSeq < 0) inst.seenActionSeq = ent.animActionSeq
    const swiped = ent.animActionSeq !== inst.seenActionSeq && ent.animAction === SWIPE_ACTION
    inst.seenActionSeq = ent.animActionSeq

    const oneshot = inst.playing === 'attack'
    const clipDur = inst.action ? inst.action.getClip().duration : 0
    const holding = !!(oneshot && inst.action && inst.action.time < clipDur - CLIP_FADE)

    if (!holding || swiped) {
      // Scratch is the zombie claw. MeleeHook is a boxing punch — looked like a fighter.
      // Only on the landed swipe (they're at reach, usually stopped). Windup stays
      // procgen so a 1.8 s scratch does not ice-skate the close-in.
      const attack = inst.clips.find((c) => /VRM\|ZombieScratch/.test(c.name))
      if (attack) this.fadeTo(inst, attack, 'attack', false)
    }

    inst.mixer.update(dt)
    const bones = this.rig.boneWorldOf(ent.id)
    const pelvis = bones?.get('pelvis')
    inst.vrm.scene.position.set(0, 0, 0)
    const face = inst.faceYaw
    if (pelvis) {
      this.eA.setFromRotationMatrix(pelvis, 'YXZ')
      const target = this.eA.y + face
      if (!Number.isFinite(inst.yaw)) inst.yaw = target
      let d = target - inst.yaw
      while (d > Math.PI) d -= Math.PI * 2
      while (d < -Math.PI) d += Math.PI * 2
      inst.yaw += d * Math.min(1, YAW_BLEND * dt)
      inst.vrm.scene.rotation.set(0, inst.yaw, 0)
    } else {
      inst.vrm.scene.rotation.set(0, face, 0)
    }
    inst.vrm.scene.updateMatrixWorld(true)
    const hips = destBone(inst.vrm, 'hips')
    if (hips?.parent && pelvis) {
      const seated = world.ownerSeatOf(ent) !== null
      const onLegs = seated ? 0 : 1 - this.rig.ragdollBlendOf(ent.id)
      this.vA.setFromMatrixPosition(pelvis)
      // XZ from the posed pelvis; Y from the capsule. Prim bobY is ~8 cm
      // at walk and the clip already has its own weight shift.
      this.vA.y = rec
        ? rec.currPos[1] + inst.clipSitY * onLegs
        : this.vA.y + inst.clipHipY * onLegs
      this.mA.copy(hips.parent.matrixWorld).invert()
      hips.position.copy(this.vA.applyMatrix4(this.mA))
      hips.updateMatrixWorld()
      // Rotation-only walk keeps standing hips + bent knees. Drop until the
      // stance ankle sits on the capsule sole. Skip rise — that clip is a lie-down.
      if (rec && inst.playing !== 'rise' && onLegs > 0) {
        let minFoot = Infinity
        for (const name of ['leftFoot', 'rightFoot'] as const) {
          const foot = destBone(inst.vrm, name)
          if (!foot) continue
          foot.getWorldPosition(this.vA)
          if (this.vA.y < minFoot) minFoot = this.vA.y
        }
        if (Number.isFinite(minFoot)) {
          const sole = rec.currPos[1] - deriveBodyDims(ent.morph).capsuleHalf
          const want = clipFootPlant(minFoot, sole, inst.ankleY)
          inst.plantY += (want - inst.plantY) * Math.min(1, PLANT_BLEND * dt)
          if (inst.plantY > 1e-4) {
            hips.getWorldPosition(this.vA)
            this.vA.y -= inst.plantY
            this.mA.copy(hips.parent.matrixWorld).invert()
            hips.position.copy(this.vA.applyMatrix4(this.mA))
            hips.updateMatrixWorld()
          }
        }
      } else {
        inst.plantY = 0
      }
    }
    inst.vrm.update(dt)
  }
}
