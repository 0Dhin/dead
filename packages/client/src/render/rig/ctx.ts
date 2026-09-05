import * as THREE from 'three'
import type { SimWorld } from '@schizo/engine'
import type { BoneDef, RigDef } from '../../def'
import {
  ARM_MIN_D, FOOT_MAX_RISE, HAND_OPEN, MIDLINE_HAND, PALM_PIVOT_OFFSET, PLANT_RAY, WRIST_MAX,
  type Euler3, type HandPose,
} from './tuning'
import { blendAngle, solveTwoBone } from './ik'
import type { RigInst } from './types'

/**
 * The shared pose toolkit: per-frame scratch (docs/performance.md — no
 * allocations in the pose path) plus the geometry helpers every overlay
 * reaches through. ONE instance, owned by the driver (`rig.ts`), passed to
 * state modules (`rig/states/*`) BY REFERENCE — never copied, so the
 * scratch-aliasing idioms survive extraction (e.g. `vP` holding the brace
 * plant point across a `handOnWall` call, the chest frame built once and
 * read by every arm pass).
 */
export class PoseCtx {
  // scratch
  readonly mRoot = new THREE.Matrix4()
  readonly mLocal = new THREE.Matrix4()
  readonly mPelvis = new THREE.Matrix4()
  readonly mPelvisInv = new THREE.Matrix4()
  readonly mChest = new THREE.Matrix4()
  readonly mChestInv = new THREE.Matrix4()
  /** The chest's REST position under the same root — see `buildRestChestFrame`. */
  readonly mRest = new THREE.Matrix4()
  /** …and the same pair carried up to the HEAD, plus the delta between them —
   *  see `buildFollowDelta`. */
  readonly mFollow = new THREE.Matrix4()
  readonly mFollowRest = new THREE.Matrix4()
  readonly vFollow = new THREE.Vector3()
  /** Wield scratch: the predicted drawn-hand world matrix (ADR 0014) — the
   *  support-hand pass rebuilds the lead arm's FK chain here to aim at the
   *  gun WHERE IT WILL DRAW, and must not alias the chest/draw matrices. */
  readonly mWield = new THREE.Matrix4()
  /** Mount scratch (WieldMount): the world shoulder-pocket point and the
   *  inertia lag. Their own, because the seat is computed BEFORE the grip
   *  offsets that own `vG`/`qC` and must not be read back through them. */
  readonly vMount = new THREE.Vector3()
  readonly qMount = new THREE.Quaternion()
  chestBuilt = false // mChest/mChestInv already built THIS pose pass — reset per instance
  readonly qA = new THREE.Quaternion()
  readonly qB = new THREE.Quaternion()
  readonly qC = new THREE.Quaternion()
  readonly qD = new THREE.Quaternion()
  readonly vA = new THREE.Vector3()
  readonly vB = new THREE.Vector3()
  readonly vS = new THREE.Vector3()
  readonly vT = new THREE.Vector3()
  readonly vG = new THREE.Vector3()
  readonly vN = new THREE.Vector3()
  readonly vP = new THREE.Vector3() // brace hand-plant point (survives handOnWall's scratch)
  // Standing-doll blend scratch (schizo ADR 0026 R2) — dedicated so the write-out
  // loop's vB/qA/mLocal idioms stay untouched.
  readonly vDoll = new THREE.Vector3()
  readonly vDoll2 = new THREE.Vector3()
  readonly qDoll = new THREE.Quaternion()
  readonly qDoll2 = new THREE.Quaternion()
  readonly tEuler = new THREE.Euler()

  /** Bone-local matrix: pivot (+root sway/bob) ∘ eased YXZ rotation. ONE
   *  implementation for the pelvis build, the chest chain, and the draw
   *  loop — they must never disagree about where a bone is. */
  boneLocal(bone: BoneDef, a: Euler3 | undefined, swayX: number, bobY: number, out: THREE.Matrix4): void {
    if (a) this.qA.setFromEuler(this.tEuler.set(a.x, a.y, a.z, 'YXZ'))
    else this.qA.identity()
    // Base rotation (angled static details) — animation applies within it.
    if (bone.rot) this.qA.premultiply(this.qC.set(bone.rot[0], bone.rot[1], bone.rot[2], bone.rot[3]))
    const isRoot = bone.parent === undefined
    this.vB.set(bone.pivot[0] + (isRoot ? swayX : 0), bone.pivot[1] + (isRoot ? bobY : 0), bone.pivot[2])
    out.compose(this.vB, this.qA, this.vS.set(1, 1, 1))
  }

  /** Ground point + normal under (x,z), probed down from hip height. `reach`
   *  scales the probe span + step-up tolerance with body height (a tall pawn's
   *  feet are farther below its hip), 1 at identity. */
  groundAt(
    world: SimWorld,
    excludeEnt: number,
    x: number,
    yFrom: number,
    z: number,
    fallbackY: number,
    outP: THREE.Vector3,
    outN: THREE.Vector3,
    exclude2 = 0,
    reach = 1,
  ): void {
    // exclude2 skips a second entity — the CARRIED object, so a foot never plants
    // on the crate held in front of the body (which otherwise flings the leg up).
    const hit = world.raycast([x, yFrom + 0.4 * reach, z], [0, -1, 0], PLANT_RAY * reach, excludeEnt, undefined, {
      excludeSensors: true,
      exclude: exclude2 || undefined,
    })
    // Reject implausibly HIGH hits — a foot never plants far above the pawn's own
    // ground (a wall top, a high ledge, a stray prop); planting there kicks the
    // leg. Fall back to flat ground under the probe instead.
    if (hit && hit.point[1] <= fallbackY + FOOT_MAX_RISE * reach) {
      outP.set(hit.point[0], hit.point[1], hit.point[2])
      outN.set(hit.normal[0], hit.normal[1], hit.normal[2])
      if (outN.y < 0.35) outN.set(0, 1, 0) // walls aren't floors
    } else {
      outP.set(x, fallbackY, z)
      outN.set(0, 1, 0)
    }
  }

  /** Blend a hand pose over the eased angles (post-IK holds). */
  blendHandPose(inst: RigInst, side: 'L' | 'R', w: number, p: HandPose): void {
    blendAngle(inst.angles, `hand${side}`, w, p.palm)
    blendAngle(inst.angles, `index${side}`, w, p.index)
    blendAngle(inst.angles, `fingers${side}`, w, p.fingers)
    blendAngle(inst.angles, `thumb${side}`, w, p.thumb)
  }

  /**
   * Wrist conformance: write hand-local angles so the hand's WORLD rotation
   * equals this.qC — solved against the forearm's eased chain (mChest must
   * be current), base rot stripped (boneLocal composes base ∘ anim), and
   * clamped to an anatomical wrist cone so extreme targets bleed off
   * instead of breaking the wrist. Shared by grip sockets and wall touches.
   */
  conformHand(inst: RigInst, rig: RigDef, side: 'L' | 'R', w: number, maxAng = WRIST_MAX): void {
    this.qB.setFromRotationMatrix(this.mChest)
    const aA = inst.angles[`arm${side}`]
    if (aA) this.qB.multiply(this.qA.setFromEuler(this.tEuler.set(aA.x, aA.y, aA.z, 'YXZ')))
    const aF = inst.angles[`foreArm${side}`]
    if (aF) this.qB.multiply(this.qA.setFromEuler(this.tEuler.set(aF.x, aF.y, aF.z, 'YXZ')))
    this.qB.invert().multiply(this.qC) // hand local = forearm⁻¹ ∘ target
    const hBase = rig.bones[`hand${side}`].rot
    if (hBase) this.qB.premultiply(this.qA.set(hBase[0], hBase[1], hBase[2], hBase[3]).invert())
    const ang = 2 * Math.acos(Math.min(1, Math.abs(this.qB.w)))
    if (ang > maxAng) this.qB.slerp(this.qA.identity(), 1 - maxAng / ang)
    this.tEuler.setFromQuaternion(this.qB, 'YXZ')
    const h = inst.angles[`hand${side}`] ?? (inst.angles[`hand${side}`] = { x: 0, y: 0, z: 0 })
    h.x = h.x * (1 - w) + this.tEuler.x * w
    h.y = h.y * (1 - w) + this.tEuler.y * w
    h.z = h.z * (1 - w) + this.tEuler.z * w
  }

  /**
   * The shared arm-plant tail. Given a WORLD contact point and the palm frame
   * already in `this.qC`, offset by the palm pivot, pull into chest space, clamp
   * the hand off the body midline, then two-bone-solve the arm and blend it over
   * the FK pose at weight `w`. Grip / hang / vault / land / wall all reach the
   * SAME way — only the target point and the elbow-roll cone (`rollMin`..`rollMax`)
   * differ; wrist conform + finger curl stay at the call site (each surface
   * shapes the hand its own way). Arms are symmetric, so L1/L2 come from this
   * side's own bones. `buildChestFrame` must be current.
   */
  reachArm(
    inst: RigInst, rig: RigDef, side: 'L' | 'R',
    px: number, py: number, pz: number,
    w: number, rollMin: number, rollMax: number,
    /** Metres the hand may cross PAST the midline clamp. 0 for every reach
     *  but one: a hand wrapped round a corner beside the body, with the chest
     *  rolled toward it, sits near the chest's midline by construction and the
     *  clamp pushed it 9 cm off the corner (ADR 0112). */
    midlineIn = 0,
  ): void {
    // Every metre here belongs to a BODY and takes its factor (ADR 0007): the
    // palm pivot is a hand, the midline clamp is measured off the shell (the
    // foot's twin already reads `MIDLINE_FOOT * inst.body.radius`), and the
    // solver's near/far guards are the arm's own. This is the ARM half of the
    // sweep that reached the legs — `foot-ik.ts` had twenty body-scaled
    // lengths and this file had none, which is what a partial sweep looks like.
    const arm = inst.body.arm
    this.vT.set(px, py, pz).add(
      this.vB
        .set(PALM_PIVOT_OFFSET[0], PALM_PIVOT_OFFSET[1], PALM_PIVOT_OFFSET[2])
        .multiplyScalar(arm)
        .applyQuaternion(this.qC),
    )
    this.vT.applyMatrix4(this.mChestInv)
    const midline = MIDLINE_HAND * inst.body.radius - midlineIn
    if (side === 'L') this.vT.x = Math.min(this.vT.x, -midline)
    else this.vT.x = Math.max(this.vT.x, midline)
    const armDef = rig.bones[`arm${side}`]
    const ik = solveTwoBone(
      this.vT.x - armDef.pivot[0],
      this.vT.y - armDef.pivot[1],
      this.vT.z - armDef.pivot[2],
      -rig.bones[`foreArm${side}`].pivot[1], -rig.bones[`hand${side}`].pivot[1],
      1, rollMin, rollMax, ARM_MIN_D * arm, arm,
    )
    blendAngle(inst.angles, `arm${side}`, w, ik.pitch, ik.roll)
    blendAngle(inst.angles, `foreArm${side}`, w, ik.bend)
  }

  /**
   * Place one hand flat on a wall: build the palm frame (fingers up, tilted by
   * the tangent, Gram-Schmidt against the surface normal), solve the arm to a
   * wrist just off the contact point (the `(1 − w)` term is the approach ARC —
   * the hand closes on the wall as the weight completes), then conform the
   * wrist and ripple the fingers on. `mChest`/`mChestInv` must be current (call
   * `buildChestFrame` first). Shared by the lateral ward (`wallTouch`) and the
   * frontal brace (`wallBrace`).
   */
  handOnWall(
    inst: RigInst, rig: RigDef, s: 'L' | 'R',
    point: THREE.Vector3, normal: THREE.Vector3, tanX: number, tanZ: number,
    c: number, w: number,
  ): void {
    this.vN.copy(normal) // z_h — the palm's back faces away from the wall
    this.vG.set(tanX, 1, tanZ).normalize().negate() // y_h
    this.vG.addScaledVector(this.vN, -this.vG.dot(this.vN)).normalize()
    this.vB.crossVectors(this.vG, this.vN) // x_h = y × z
    this.mLocal.makeBasis(this.vB, this.vG, this.vN)
    this.qC.setFromRotationMatrix(this.mLocal)
    // Contact rides just off the wall along the normal — the approach ARC (the
    // (1−w) term) closes the palm onto it as the weight completes.
    const off = 0.01 + (1 - c) * 0.05 + (1 - w) * 0.14
    this.reachArm(
      inst, rig, s,
      point.x + normal.x * off, point.y + normal.y * off, point.z + normal.z * off,
      w, s === 'L' ? -1.5 : -0.3, s === 'L' ? 0.3 : 1.5,
    )
    this.conformHand(inst, rig, s, w)
    // Staggered placement: the index settles first, the block follows, the
    // thumb last — the palm lands with a ripple instead of a stamp.
    blendAngle(inst.angles, `index${s}`, w, HAND_OPEN.index + (1 - c) * 0.3)
    blendAngle(inst.angles, `fingers${s}`, w * Math.sqrt(w), HAND_OPEN.fingers + (1 - c) * 0.35)
    blendAngle(inst.angles, `thumb${s}`, w * w, HAND_OPEN.thumb + (1 - c) * 0.2)
  }

  /** Chest world matrix (mChest/mChestInv): walk the parent chain with the
   *  eased angles — same boneLocal the draw loop uses, so the arm IK and the
   *  draw can never disagree about where the shoulders are. The chain is
   *  resolved once per instance (topology never changes) — no per-frame array. */
  buildChestFrame(inst: RigInst, rig: RigDef, swayX: number, bobY: number): void {
    if (this.chestBuilt) return // built earlier this pass — spine + sway/bob are unchanged
    let chain = inst.chestChain
    if (!chain) {
      chain = []
      let cn: string | undefined = rig.bones.armL.parent
      while (cn !== undefined) {
        chain.unshift(cn)
        cn = rig.bones[cn].parent
      }
      inst.chestChain = chain
    }
    this.mChest.copy(this.mRoot)
    for (const link of chain) {
      this.boneLocal(rig.bones[link], inst.angles[link], swayX, bobY, this.mLocal)
      this.mChest.multiply(this.mLocal)
    }
    this.mChestInv.copy(this.mChest).invert()
    this.chestBuilt = true
  }

  /**
   * …and where that same chest would be with the body UNANIMATED — the rest
   * chain under the same interpolated root.
   *
   * The difference between the two is everything the drawn body is doing that
   * the rigid capsule is not: the gait bob, the crouch fold, the momentum lean,
   * the landing dip. An unseated weapon rides a fraction of it
   * (`WieldMount.follow`), which is the only way a pistol pinned in the yaw
   * frame can stay on a sight line carried by the drawn head.
   *
   * Reuses `chestChain`, so it must run after `buildChestFrame` — which is also
   * where the chain is discovered.
   */
  buildRestChestFrame(inst: RigInst, rig: RigDef): void {
    this.mRest.copy(this.mRoot)
    for (const link of inst.chestChain ?? []) {
      this.boneLocal(rig.bones[link], undefined, 0, 0, this.mLocal)
      this.mRest.multiply(this.mLocal)
    }
  }

  /**
   * How far the drawn HEAD has moved from where an unanimated body would put
   * it — written into `vFollow`, for `WieldMount.follow`.
   *
   * SPLIT, and the split is the measurement. HEIGHT comes from the head,
   * because the head is what carries the shooting eye and a crouch folds the
   * chest AND counters at the neck (`CROUCH_HEAD_UP`, `CROUCH_AIM_UNFOLD`) —
   * a chest-only follow left the aimed barrel swinging 9.8 cm between a still
   * crouch and a crouch-walk. REACH comes from the chest, because a crouch
   * pitches the head forward and following that pushed the gun to 61.5 cm out,
   * past the arm's own 58. How far the weapon sits in front of the body is the
   * ARM's business and the sim pin already has it right; only the sight line
   * was broken.
   *
   * Position only. The head's ROTATION is the look, and the gun's direction is
   * the sim's — following it would hand the aim to the renderer.
   *
   * `buildChestFrame` must have run (it discovers `chestChain`).
   */
  buildFollowDelta(inst: RigInst, rig: RigDef): void {
    this.buildRestChestFrame(inst, rig)
    this.mFollow.copy(this.mChest)
    this.mFollowRest.copy(this.mRest)
    for (const link of ['neck', 'head'] as const) {
      const bone = rig.bones[link]
      if (bone === undefined) continue
      this.boneLocal(bone, inst.angles[link], 0, 0, this.mLocal)
      this.mFollow.multiply(this.mLocal)
      this.boneLocal(bone, undefined, 0, 0, this.mLocal)
      this.mFollowRest.multiply(this.mLocal)
    }
    this.vFollow.set(
      this.mChest.elements[12] - this.mRest.elements[12],
      this.mFollow.elements[13] - this.mFollowRest.elements[13],
      this.mChest.elements[14] - this.mRest.elements[14],
    )
  }
}
