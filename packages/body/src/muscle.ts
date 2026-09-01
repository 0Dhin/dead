import {
  DEFAULT_MORPH, box, isIdentityMorph, morphAxis, packUnitLanes, revolute, scaleByAxis, slot, spherical,
  type BodyMorph, type Ctx, type JointDef, type MorphRegion, type PartDef, type Q4,
  qAxisAngle, qMul,
} from '@schizo/engine'

/**
 * The doll and its muscles (schizo ADR 0026) — the ONE physical skeleton both
 * active-ragdoll surfaces assemble: the crash double (`ragdoll.ts`, collides
 * with the world) and the standing doll riding the pawn (`doll.ts`, R2 —
 * ghosted via collision groups, invisibly tracking the drive pose). One
 * anatomy, one mass budget, one set of gains; the two differ only in
 * collision regime and in who writes the muscle targets.
 *
 * SIM DOMAIN (det-guard scans this file): IEEE-exact arithmetic only.
 */

// ---------------------------------------------------------------------------
// Muscle gains — ACCELERATION-based (mass-independent, rad/s² per rad of
// error); damping ≈ 2·√k is critical, we run slightly over (arrive, don't
// ring). The R0 spike's chain measured a root muscle needing ~2× a limb's
// gain to hold under load — same shape here.
// ---------------------------------------------------------------------------
export const HIP_K = 6000
export const SHOULDER_K = 3500
export const SPINE_K = 7000
export const NECK_K = 2500
export const KNEE_K = 4500
/** Elbow and ankle (the 13-part anatomy). Both drive light segments, so they
 *  need far less gain than the root joints — an over-stiff ankle turns the
 *  foot into a lever that flips the whole leg on first ground contact. The
 *  ankle sits lowest on purpose: it is the joint in contact with the world,
 *  and it should yield to the floor rather than argue with it. */
export const ELBOW_K = 2200
export const ANKLE_K = 1400
/** Overdamp factor on the critical 2·√k. */
export const DAMP = 1.4

/** Collision-group membership bit for ghosted doll parts (collidesWith 0 →
 *  no contacts AND ray-invisible; the membership bit is reserved so later
 *  regimes — stagger, doll-vs-doll — can be turned on by filter alone). */
export const DOLL_GROUP = 0x0002
/** …and the pawn CAPSULE's membership (R3). Exclusive — not 0xffff — so a
 *  staggering doll's filter can exclude capsules: group semantics match on
 *  ANY shared bit, so only an exclusive membership is excludable. */
export const PAWN_GROUP = 0x0004
/** What the capsule collides with: everything but dolls — a doll must
 *  never trade momentum with the carrier that pins it (one-way, always) —
 *  and, since the crowd-separation change, NOT other capsules either.
 *  Capsule-vs-capsule solver contact resolved differently on every replica
 *  (the remote capsule is a streamed pose, a playout interval stale) and
 *  the ejection Δv forked the stagger/crash regimes replica-vs-hub on 69 %
 *  of contact ticks; pawns now keep apart through the deterministic script
 *  force in pawn.ts (CROWD_RADIUS/CROWD_PUSH), which mispredicts by
 *  centimetres and heals instead of forking. Doll-vs-doll contact stays —
 *  bodies still brush physically. */
export const PAWN_FILTER = 0xffff & ~DOLL_GROUP & ~PAWN_GROUP
/** The STAGGER regime's doll filter (schizo ADR 0026 R3): the world, props, other
 *  dolls — everything except capsules (one-way vs carriers, both bodies'
 *  sides). Applied live to the UPPER body only; legs stay ghosted (the
 *  capsule does the footwork) and the locked pelvis must never collide
 *  (a solver-immovable box would bulldoze whatever it touched). */
export const DOLL_STAGGER_FILTER = 0xffff & ~PAWN_GROUP

/** One joint's muscle command: spherical target (shoulders/hips), gains
 *  pre-scaled by tone. `dampScale` (default 1 = critically-overdamped as
 *  tuned at R1) lets a caller UNDERDAMP a slack muscle — a struck region
 *  that keeps critical damping merely leans; one that loses damper with
 *  tone swings and wobbles, which is what a hit looks like. */
export const track = (ctx: Ctx, joint: string, target: Q4, k: number, tone: number, dampScale = 1): void => {
  const kk = k * tone
  ctx.motor(joint).trackRotation(target, kk, DAMP * 2 * Math.sqrt(kk) * dampScale)
}
/** …and the revolute equivalent (spine/neck/knees). */
export const bend = (ctx: Ctx, joint: string, angle: number, k: number, tone: number, dampScale = 1): void => {
  const kk = k * tone
  // targetAngle keeps motors configured even at tone 0 (stiffness epsilon is
  // handled inside trackRotation only), so relax explicitly.
  ctx.motor(joint).targetAngle(angle, kk > 0 ? kk : 1e-9, DAMP * 2 * Math.sqrt(kk) * dampScale)
}

/**
 * Whole-body muscle targets for one tick — relative rotations from the
 * standing rest pose (arms hanging, legs straight: the def's joint frames).
 *
 * Spherical joints take a quaternion, revolute joints a scalar angle. The
 * spine and neck are spherical since the 13-part anatomy: with a pitch-only
 * spine and a pitch-only neck the body could physically only move in the
 * sagittal plane, which is why every tumble read stiff no matter how the
 * tone was tuned — a DOF problem wearing a tuning problem's clothes.
 */
export interface Pose {
  shoulderL: Q4
  shoulderR: Q4
  /** Elbow flexion (rad, + folds the hand forward and up). */
  elbowL: number
  elbowR: number
  hipL: Q4
  hipR: Q4
  /** Pitch · twist · side-bend, as one rotation. */
  spine: Q4
  /** Pitch · yaw · tilt — the physical head turn, no longer a render-only fake. */
  neck: Q4
  kneeL: number
  kneeR: number
  /** Ankle (rad, + is toes UP / dorsiflexion, − points the toes). */
  ankleL: number
  ankleR: number
}

/** Per-region tone (0..1) — THE dial (ragdoll.md §4.1): 1 tracks the target
 *  exactly, 0 is dead weight. Regions match the behavior vocabulary:
 *  head/neck ride `head`, spine rides `spine`, limbs are per-side. */
export interface Tones {
  head: number
  spine: number
  armL: number
  armR: number
  legL: number
  legR: number
}

/** The symmetric spread the crash behaviors speak in: one core tone (spine +
 *  head), one arms tone, one legs tone. */
export const tones3 = (core: number, arms: number, legs: number): Tones => ({
  head: core, spine: core, armL: arms, armR: arms, legL: legs, legR: legs,
})

/**
 * Lane order for the replicated tone word (`ctx.setTone`, engine math.ts).
 *
 * THE sim↔render contract for the doll blend: the sim packs tone in this
 * order, and each `DollTrack.region` in the rig def indexes into it, so a
 * drawn bone's blend weight is `1 − tone[its lane]` — ragdoll.md §4.2's
 * cohesion contract, now literally rather than approximately.
 *
 * The engine relays the word without knowing any of this (it is as opaque
 * there as an AnimFlags bit); this module is where the vocabulary lives, and
 * `doll-render.test.ts` pins that every track names a lane this enum defines.
 */
export const ToneLane = {
  HEAD: 0,
  SPINE: 1,
  ARM_L: 2,
  ARM_R: 3,
  LEG_L: 4,
  LEG_R: 5,
} as const

/** Pack the region tones for the wire, in `ToneLane` order. */
export const packTones = (t: Tones): number =>
  packUnitLanes([t.head, t.spine, t.armL, t.armR, t.legL, t.legR])

/** Every lane at zero: physics owns the body completely (the RAGDOLL mode
 *  statement — the doll IS the body, so the drawn pose is all doll). */
export const TONES_LIMP = packUnitLanes([0, 0, 0, 0, 0, 0])

/** The standing doll's register knobs (R4, threaded from PawnTuning — the
 *  world's dials, not the kit's). Both are exactly neutral at tone 1 /
 *  default values, so the goldens never move. */
export interface MuscleOpts {
  /** Damper slope 0..1: a slack region loses this fraction of its damper
   *  with tone — dampScale = (1 − wobble) + wobble·tone (exactly 1 at
   *  tone 1). A struck muscle that keeps critical damping merely LEANS;
   *  one that loses damper swings through and overshoots — the hit look.
   *  Omit → critically damped at every tone (the crash behaviors' R1
   *  tuning; they live at low tone by design, and underdamping them would
   *  bounce every settle). */
  wobble?: number
  /** Park the four arm writes here instead of issuing them — see `ArmSlot`. */
  arms?: ArmSlot
  /** Multiplier on every muscle gain — the grounded↔floppy register dial. */
  gainScale?: number
}

/** Write every muscle for one tick, gains scaled by the region tones. The
 *  distal joints ride their limb's region: an elbow is part of its arm, an
 *  ankle part of its leg — a hit that slackens an arm must slacken the whole
 *  arm, or the forearm stays rigid off a limp shoulder. */
export const applyPose = (ctx: Ctx, p: Pose, t: Tones, opts?: MuscleOpts): void => {
  const w = opts?.wobble ?? 0
  const g = opts?.gainScale ?? 1
  const ds = (tone: number): number => 1 - w + w * tone
  const a = opts?.arms
  if (a) {
    a.pending = true
    a.shoulderL = p.shoulderL; a.shoulderR = p.shoulderR; a.elbowL = p.elbowL; a.elbowR = p.elbowR
    a.g = g; a.toneL = t.armL; a.toneR = t.armR; a.dsL = ds(t.armL); a.dsR = ds(t.armR)
  } else {
    track(ctx, 'shoulderL', p.shoulderL, SHOULDER_K * g, t.armL, ds(t.armL))
    track(ctx, 'shoulderR', p.shoulderR, SHOULDER_K * g, t.armR, ds(t.armR))
    bend(ctx, 'elbowL', p.elbowL, ELBOW_K * g, t.armL, ds(t.armL))
    bend(ctx, 'elbowR', p.elbowR, ELBOW_K * g, t.armR, ds(t.armR))
  }
  track(ctx, 'hipL', p.hipL, HIP_K * g, t.legL, ds(t.legL))
  track(ctx, 'hipR', p.hipR, HIP_K * g, t.legR, ds(t.legR))
  track(ctx, 'spine', p.spine, SPINE_K * g, t.spine, ds(t.spine))
  track(ctx, 'neck', p.neck, NECK_K * g, t.head, ds(t.head))
  bend(ctx, 'kneeL', p.kneeL, KNEE_K * g, t.legL, ds(t.legL))
  bend(ctx, 'kneeR', p.kneeR, KNEE_K * g, t.legR, ds(t.legR))
  bend(ctx, 'ankleL', p.ankleL, ANKLE_K * g, t.legL, ds(t.legL))
  bend(ctx, 'ankleR', p.ankleR, ANKLE_K * g, t.legR, ds(t.legR))
}

/**
 * `applyPose`'s four arm writes, PARKED instead of issued (`MuscleOpts.arms`)
 * so a later writer in the same tick can either take the arms — the zombie's
 * reach overlay rewrote all four every tick, which made the pose's own writes
 * dead wasm crossings — or `flushArms` them exactly as they would have gone.
 * The final motor state is identical either way (ADR 0086). Tones and damper
 * scales are copied at park time, so a tone edited afterwards cannot leak into
 * the flush; the quaternions are the pose's own, which no overlay mutates.
 */
export interface ArmSlot {
  pending: boolean
  shoulderL: Q4
  shoulderR: Q4
  elbowL: number
  elbowR: number
  g: number
  toneL: number
  toneR: number
  dsL: number
  dsR: number
}
export const armSlot = (): ArmSlot => ({
  pending: false, shoulderL: [0, 0, 0, 1], shoulderR: [0, 0, 0, 1], elbowL: 0, elbowR: 0,
  g: 1, toneL: 1, toneR: 1, dsL: 1, dsR: 1,
})
/** Issue the parked arm writes, if nobody took the arms. */
export const flushArms = (ctx: Ctx, a: ArmSlot): void => {
  if (!a.pending) return
  a.pending = false
  track(ctx, 'shoulderL', a.shoulderL, SHOULDER_K * a.g, a.toneL, a.dsL)
  track(ctx, 'shoulderR', a.shoulderR, SHOULDER_K * a.g, a.toneR, a.dsR)
  bend(ctx, 'elbowL', a.elbowL, ELBOW_K * a.g, a.toneL, a.dsL)
  bend(ctx, 'elbowR', a.elbowR, ELBOW_K * a.g, a.toneR, a.dsR)
}

// Rotation vocabulary (joint local frames = body local frames; the body faces
// -z, +x is its right): about +x swings a hanging limb FORWARD (-z), about z
// it splays sideways.
export const armFwd = (pitch: number, splay: number): Q4 =>
  qMul(qAxisAngle([0, 0, 1], splay), qAxisAngle([1, 0, 0], pitch))

/** A spine/neck target: pitch (fold forward) · twist (yaw) · tilt (side-bend).
 *  Applied in that order so pitch reads as pure flexion however the others
 *  are set. Keep the composed magnitude modest — Rapier drives the three axes
 *  independently and they stop composing faithfully past ~1.5 rad (see
 *  `qToRotVec`), which is far beyond anything a spine should do anyway. */
export const spineRot = (pitch: number, twist = 0, tilt = 0): Q4 =>
  qMul(qMul(qAxisAngle([0, 1, 0], twist), qAxisAngle([0, 0, 1], tilt)), qAxisAngle([1, 0, 0], pitch))

export const REST: Pose = {
  shoulderL: [0, 0, 0, 1],
  shoulderR: [0, 0, 0, 1],
  elbowL: 0,
  elbowR: 0,
  hipL: [0, 0, 0, 1],
  hipR: [0, 0, 0, 1],
  spine: [0, 0, 0, 1],
  neck: [0, 0, 0, 1],
  kneeL: 0,
  kneeR: 0,
  ankleL: 0,
  ankleR: 0,
}

// ---------------------------------------------------------------------------
// The anatomy — proportions mirror the 1.75m player rig (Drillis–Contini
// landmarks); entity origin = the pawn's capsule center (0.875m above its
// feet). Real-mass budget (schizo ADR 0016): ~77.5 kg total, matching the 80 kg pawn
// it stands in for — per-segment targets follow the same anthropometry as
// the proportions: pelvis 15, torso 25, head 5.5, upper arm 2.0 ea,
// forearm+hand 1.5 ea, thigh 8 ea, shin 3.3 ea, foot 1.2 ea; density = kg/vol.
//
// THIRTEEN parts since 2026-08 (the review's DOF pass), up from nine. What
// changed and why it was not cosmetic:
//
//   · FEET + ankles. The shin used to run knee-to-floor with the foot folded
//     into it ("shin+foot 4.5 ea"), so the body had no foot to stand, push or
//     catch on. The cost showed up as cheats elsewhere: the get-up's hoist
//     assist had to be dialled to 102 % of body weight — a near-hover —
//     because, in its own comment, "feetless shins push poorly".
//   · FOREARMS + elbows. A single shoulder-to-wrist stick cannot make any
//     pose that involves a bent arm, so `PROTECT` had to fake a head-guard by
//     over-pitching the shoulder to 2.35 rad — past the range where Rapier's
//     three per-axis motors still compose (46° of settled error). With an
//     elbow the shoulder stays inside the honest envelope and the fold is
//     where the fold belongs.
//
// The HAND is deliberately still welded to the forearm (which runs
// elbow-to-fingertip). A wrist buys little at prim scale and costs two more
// replicated bodies; the grasp joint that WOULD justify it is still future
// work. The drawn hand rides the forearm through FK exactly as it always has.
// ---------------------------------------------------------------------------

/** The 13-part doll. `ghosted` parts carry the DOLL group with an empty
 *  filter: no contacts, no ray hits (the upright regime) — flipped live via
 *  setCollisionGroups when a later regime wants the world back. `lockedRoot`
 *  locks the pelvis's rotation for the STANDING doll (doll.ts): its root is
 *  script-pinned to the carrier every tick, and a rotationally-dynamic root
 *  loses that fight — the muscles' correction impulses land on whichever
 *  side has less inertia, which is the pelvis, and the whole doll settles
 *  visibly tilted between teleports (measured 0.42 rad at rest). Locked,
 *  every angular correction goes into the limbs — what a carried root
 *  should do (translations too: the position-correction otherwise sagged
 *  the whole doll ~7 cm below its pin). The crash double keeps its tumbling
 *  root. */
export const dollParts = (
  opts?: { ghosted?: boolean; lockedRoot?: boolean; morph?: BodyMorph },
): Record<string, PartDef> => {
  const g = opts?.ghosted ? { group: DOLL_GROUP, collidesWith: 0 } : {}
  const root = opts?.lockedRoot ? { ...g, lockRotations: true, lockTranslations: true } : g
  const parts = {
    pelvis: { geometry: box(0.34, 0.17, 0.22), pos: [0, 0.085, 0], density: 1180, friction: 0.7, color: slot(1), ...root },
    torso: { geometry: box(0.36, 0.44, 0.23), pos: [0, 0.395, 0], density: 686, friction: 0.7, color: slot(0), ...g },
    head: { geometry: box(0.24, 0.235, 0.26), pos: [0, 0.795, 0], density: 375, friction: 0.7, color: slot(0), ...g },
    // Upper arm: shoulder (y 0.557) → elbow (y 0.227), 0.33 long, 2.0 kg.
    armL: { geometry: box(0.11, 0.33, 0.12), pos: [-0.26, 0.392, 0], density: 459, friction: 0.7, color: slot(0), ...g },
    armR: { geometry: box(0.11, 0.33, 0.12), pos: [0.26, 0.392, 0], density: 459, friction: 0.7, color: slot(0), ...g },
    // Forearm: elbow → fingertip (the hand is welded in), 0.34 long, 1.5 kg —
    // 0.255 forearm + 0.085 hand, so shoulder→tip matches BODY.armReach 0.67.
    foreArmL: { geometry: box(0.095, 0.34, 0.105), pos: [-0.26, 0.057, 0], density: 442, friction: 0.7, color: slot(2), ...g },
    foreArmR: { geometry: box(0.095, 0.34, 0.105), pos: [0.26, 0.057, 0], density: 442, friction: 0.7, color: slot(2), ...g },
    thighL: { geometry: box(0.15, 0.43, 0.17), pos: [-0.095, -0.162, 0], density: 729, friction: 0.7, color: slot(1), ...g },
    thighR: { geometry: box(0.15, 0.43, 0.17), pos: [0.095, -0.162, 0], density: 729, friction: 0.7, color: slot(1), ...g },
    // Shin: knee (y −0.376) → ankle (y −0.807), 0.43 long, 3.3 kg. It used to
    // run all the way to the floor with no foot on the end.
    shinL: { geometry: box(0.12, 0.43, 0.14), pos: [-0.095, -0.591, 0], density: 457, friction: 0.7, color: 0x2e343a, ...g },
    shinR: { geometry: box(0.12, 0.43, 0.14), pos: [0.095, -0.591, 0], density: 457, friction: 0.7, color: 0x2e343a, ...g },
    // Foot: matches the drawn foot exactly (0.26 long, forward of the ankle),
    // sole at y −0.875 — the capsule's own sole. Higher friction than the rest
    // of the doll: this is the segment that grips when the body pushes up, and
    // the whole point of having it. The capsule stays frictionless; these are
    // the only feet in the system that can bite.
    footL: { geometry: box(0.1, 0.07, 0.26), pos: [-0.095, -0.84, -0.045], density: 659, friction: 1.1, color: 0x23282d, ...g },
    footR: { geometry: box(0.1, 0.07, 0.26), pos: [0.095, -0.84, -0.045], density: 659, friction: 1.1, color: 0x23282d, ...g },
  } as Record<string, PartDef>
  return sizeParts(parts, opts?.morph ?? DEFAULT_MORPH)
}

// ---------------------------------------------------------------------------
// Sizing the doll (ADR 0007). The doll postdates the morph by a whole
// milestone, so unlike the capsule and the rig it had no scaling to restore —
// this is new.
// ---------------------------------------------------------------------------

/** Which morph region governs each doll segment — the same split the rig's
 *  bone table uses, so the drawn body and the physical one scale together.
 *  Exported so a test can pin that agreement: eleven of these names are ALSO
 *  bone names, and a disagreement on any of them would scale a limb's physics
 *  one way and its drawing another. */
export const PART_REGION: Record<string, MorphRegion> = {
  pelvis: 'torso', torso: 'torso',
  head: 'head',
  armL: 'arm', armR: 'arm', foreArmL: 'arm', foreArmR: 'arm',
  thighL: 'leg', thighR: 'leg', shinL: 'leg', shinR: 'leg',
  footL: 'foot', footR: 'foot',
}

/** Every segment's LENGTH runs down Y — except the foot, which points forward.
 *  The axis maths itself is `scaleByAxis`, shared with the renderer's skeleton
 *  scaler through the engine so the drawn body and this one cannot drift. */
const isFoot = (name: string): boolean => PART_REGION[name] === 'foot'

/**
 * Scale the segment boxes and re-lay the skeleton for a morph.
 *
 * Positions are RE-DERIVED from the joint chain rather than multiplied,
 * because a per-region morph moves joints relative to each other: long legs
 * push the pelvis up without moving the head down. Every part's centre is
 * exactly `parent + anchorA − anchorB` (verified against the authored table),
 * so walking the joints in declaration order — which is parents-before-children
 * — reproduces the layout at any size.
 *
 * The identity morph returns the AUTHORED table untouched, and that
 * short-circuit is load-bearing rather than an optimisation: re-deriving the
 * chain at identity lands `foreArm` and `thigh` 7e-18 and 3e-17 off their
 * authored centres, which is enough to change contact bit-patterns and move
 * the goldens. Measured, not assumed.
 */
function sizeParts(parts: Record<string, PartDef>, morph: BodyMorph): Record<string, PartDef> {
  if (isIdentityMorph(morph)) return parts
  const joints = sizeJoints(dollJointsRaw(), morph)
  const out: Record<string, PartDef> = {}
  for (const [name, p] of Object.entries(parts)) {
    const a = morphAxis(morph, PART_REGION[name] ?? 'torso')
    const foot = isFoot(name)
    const gm = p.geometry
    out[name] = {
      ...p,
      // Boxes only — the doll's every segment is one. DENSITY is deliberately
      // untouched: mass = density × volume and the box already carries the
      // volume, so a 2× body is 8× heavy for free. Scaling density too would
      // cube the cube.
      geometry: gm.kind === 'box' ? box(...scaleByAxis(gm.he, a, foot).map((x) => x * 2) as [number, number, number]) : gm,
      pos: p.pos,
    }
  }
  // Re-lay: the pelvis holds its (scaled) authored spot, everyone else hangs
  // off the chain.
  const pelvisA = morphAxis(morph, 'torso')
  out.pelvis = { ...out.pelvis, pos: scaleByAxis(parts.pelvis.pos ?? [0, 0, 0], pelvisA, false) }
  for (const j of Object.values(joints)) {
    const parent = out[j.a]
    if (!parent?.pos) continue
    const aA = j.anchorA
    const aB = j.anchorB
    out[j.b] = {
      ...out[j.b],
      pos: [parent.pos[0] + aA[0] - aB[0], parent.pos[1] + aA[1] - aB[1], parent.pos[2] + aA[2] - aB[2]],
    }
  }
  return out
}

/** Scale each joint's anchors. An anchor is a point in ITS OWN body's local
 *  frame, so `anchorA` takes the PARENT's region and `anchorB` the child's —
 *  mixing them up hangs a long arm off a joint that never moved.
 *
 *  LIMITS are angles and must NOT scale: a cone is a cone at every size, and
 *  it is the safety net that keeps a slack body's flail anatomical. */
function sizeJoints(joints: Record<string, JointDef>, morph: BodyMorph): Record<string, JointDef> {
  if (isIdentityMorph(morph)) return joints
  const out: Record<string, JointDef> = {}
  for (const [name, j] of Object.entries(joints)) {
    out[name] = {
      ...j,
      anchorA: scaleByAxis(j.anchorA, morphAxis(morph, PART_REGION[j.a] ?? 'torso'), isFoot(j.a)),
      anchorB: scaleByAxis(j.anchorB, morphAxis(morph, PART_REGION[j.b] ?? 'torso'), isFoot(j.b)),
    }
  }
  return out
}

// Landmarks the damage router needs to tell WHICH part a hit found, in the
// entity frame (origin = the capsule centre). The capsule is a single
// collider, so a shot's ray only ever reports "the pawn" — these turn its
// hit POINT into a limb. Pinned against the part table by anatomy.test.ts.
/** Half-width of the torso box: beyond this at chest height you hit an arm,
 *  not a chest (the arms hang at ±0.26, the torso is 0.36 wide). */
export const TORSO_HALF_W = 0.18
/** Elbow height — above it an arm hit is upper arm, below it forearm. */
export const ELBOW_Y = 0.227
/** Knee and ankle heights — a leg hit picks thigh / shin / foot the same way
 *  an arm hit picks upper arm / forearm. */
export const KNEE_Y = -0.376
export const ANKLE_Y = -0.807

/** The 12 joints. Anatomical cones (R0 per-axis spherical limits): x =
 *  fwd/back swing (arm overhead to slightly behind; leg high-kick to a short
 *  back extension), y = twist, z = splay (outward sign flips per side) —
 *  the muscle's safety net: however low tone drops, the flail stays a
 *  person's.
 *
 *  Hinge signs follow muscle.ts's rotation vocabulary (+x swings a hanging
 *  limb FORWARD): an elbow flexes POSITIVE (the hand comes up in front), a
 *  knee flexes NEGATIVE (the heel comes up behind), and an ankle is positive
 *  toes-up. Get one of these backwards and the joint bends the wrong way at
 *  full tone, which reads as a broken limb rather than a subtle error. */
export const dollJoints = (morph: BodyMorph = DEFAULT_MORPH): Record<string, JointDef> =>
  sizeJoints(dollJointsRaw(), morph)

/** The authored joints at the canonical size — the identity table every scaled
 *  one is derived from, and what `dollJoints()` returns unchanged by default. */
const dollJointsRaw = (): Record<string, JointDef> => ({
  // Spine and neck are SPHERICAL, not pitch-only hinges: without twist and
  // side-bend the whole body could only ever move in the sagittal plane, and
  // a physically un-turnable neck is why the threat-glance had to be faked as
  // a render overlay. Cones stay tight — a spine is not a shoulder.
  spine: spherical('pelvis', 'torso', [0, 0.087, 0], [0, -0.223, 0], { x: [-0.5, 0.5], y: [-0.5, 0.5], z: [-0.35, 0.35] }),
  neck: spherical('torso', 'head', [0, 0.255, 0], [0, -0.145, 0], { x: [-0.6, 0.4], y: [-1.2, 1.2], z: [-0.5, 0.5] }),
  shoulderL: spherical('torso', 'armL', [-0.26, 0.162, 0], [0, 0.165, 0], { x: [-0.8, 2.9], y: [-1.1, 1.1], z: [-2.6, 0.35] }),
  shoulderR: spherical('torso', 'armR', [0.26, 0.162, 0], [0, 0.165, 0], { x: [-0.8, 2.9], y: [-1.1, 1.1], z: [-0.35, 2.6] }),
  elbowL: revolute('armL', 'foreArmL', { anchorA: [0, -0.165, 0], anchorB: [0, 0.17, 0], axis: 'x', limits: [-0.05, 2.6] }),
  elbowR: revolute('armR', 'foreArmR', { anchorA: [0, -0.165, 0], anchorB: [0, 0.17, 0], axis: 'x', limits: [-0.05, 2.6] }),
  hipL: spherical('pelvis', 'thighL', [-0.095, -0.032, 0], [0, 0.215, 0], { x: [-0.5, 1.9], y: [-0.6, 0.6], z: [-1.0, 0.3] }),
  hipR: spherical('pelvis', 'thighR', [0.095, -0.032, 0], [0, 0.215, 0], { x: [-0.5, 1.9], y: [-0.6, 0.6], z: [-0.3, 1.0] }),
  kneeL: revolute('thighL', 'shinL', { anchorA: [0, -0.214, 0], anchorB: [0, 0.215, 0], axis: 'x', limits: [-2.2, 0.05] }),
  kneeR: revolute('thighR', 'shinR', { anchorA: [0, -0.214, 0], anchorB: [0, 0.215, 0], axis: 'x', limits: [-2.2, 0.05] }),
  // Ankle: plantarflex 0.9 (toes down, the push-off), dorsiflex 0.5 (toes up).
  // The anchor carries the drawn foot's 0.02 forward offset so the physical
  // and drawn ankles are the same point.
  ankleL: revolute('shinL', 'footL', { anchorA: [0, -0.216, 0.02], anchorB: [0, 0.033, 0.065], axis: 'x', limits: [-0.9, 0.5] }),
  ankleR: revolute('shinR', 'footR', { anchorA: [0, -0.216, 0.02], anchorB: [0, 0.033, 0.065], axis: 'x', limits: [-0.9, 0.5] }),
})

// ---------------------------------------------------------------------------
// DISMEMBERMENT — which joints may be cut, and what comes off with each
// (ADR 0015). Lives here because it is anatomy, beside the joints it names.
// ---------------------------------------------------------------------------

/**
 * Severable joint → the parts distal to it, which become debris when it is cut.
 *
 * The two omissions are the policy, not an oversight:
 *
 * · **`spine`** — cutting it would separate the whole upper body from the
 *   PELVIS, which is the doll's root, the thing the capsule pins, and the
 *   thing that walks. A body bisected at the waist is not a dismembered
 *   character, it is a broken one.
 * · **`ankleL`/`ankleR`** — a foot coming off on its own reads as a glitch at
 *   prim scale (it is a 26 cm box) and costs a whole extra case for it.
 *
 * `neck` IS here. Decapitation is the single most legible thing a shotgun can
 * do to a crowd, and a headshot is already lethal (HEADSHOT_LETHAL), so
 * content that wants it only has to ask on a kill.
 */
export const SEVER_PARTS: Record<string, readonly string[]> = {
  neck: ['head'],
  shoulderL: ['armL', 'foreArmL'],
  shoulderR: ['armR', 'foreArmR'],
  elbowL: ['foreArmL'],
  elbowR: ['foreArmR'],
  hipL: ['thighL', 'shinL', 'footL'],
  hipR: ['thighR', 'shinR', 'footR'],
  kneeL: ['shinL', 'footL'],
  kneeR: ['shinR', 'footR'],
}

/**
 * …and the TONE LANE each severable joint belongs to. A severed lane is pinned
 * at 0 forever, which is how the drawn limb ends up on the floor with the
 * physical one: the rig blends a tracked bone toward its doll part by
 * `1 − tone` (ADR 0006), so 0 means "the physics is the truth here, entirely".
 *
 * Bones the doll does not track — hands, fingers, eyes — ride their blended
 * ancestor through FK and come along for free, which is the whole reason this
 * costs a table instead of a mesh pipeline.
 */
export const SEVER_LANE: Record<string, keyof Tones> = {
  neck: 'head',
  shoulderL: 'armL',
  elbowL: 'armL',
  shoulderR: 'armR',
  elbowR: 'armR',
  hipL: 'legL',
  kneeL: 'legL',
  hipR: 'legR',
  kneeR: 'legR',
}

/** The joint that comes off when a given PART is destroyed — the mapping a
 *  damage model wants (it knows what the bullet hit, not what to cut). Distal
 *  parts name the nearest joint above them, so shooting a forearm takes the
 *  forearm and shooting an upper arm takes the whole arm. */
export const SEVER_AT: Record<string, string> = {
  head: 'neck',
  armL: 'shoulderL',
  armR: 'shoulderR',
  foreArmL: 'elbowL',
  foreArmR: 'elbowR',
  thighL: 'hipL',
  thighR: 'hipR',
  shinL: 'kneeL',
  shinR: 'kneeR',
  footL: 'kneeL', // no ankle cut — take the shin with it
  footR: 'kneeR',
}
