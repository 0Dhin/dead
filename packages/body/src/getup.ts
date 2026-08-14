import {
  DT, clamp, qNlerp, qRel, qRotate, qToRotVec, smoothstep,
  type Ctx, type Q4, type V3,
} from '@schizo/engine'
import { armFwd, spineRot, type Pose, type Tones } from './muscle'

/**
 * Getting up (docs/getup.md) — classification, the roll, the authored
 * sequence, and the pins that put a hand or a foot where the body needs it.
 *
 * The shipped get-up before this was, measured, a levitation followed by a
 * teleport: one canned pose sequence played regardless of how the body had
 * landed, the feet 0.68–0.97 m from the centre of mass throughout, and the
 * only righting torque blind to orientation, singular face-down, and applied
 * to 15 kg of a 78 kg body. It ended with the pelvis up-vector at 0.05–0.23
 * (standing is 1.0) and `dollRecover` snapping the capsule upright.
 *
 * The shape here is the one every implementation of this converges on:
 *
 *     settle → CLASSIFY → ROLL to a canonical pose → play an authored
 *     sequence for it → exit on being upright, not on a tick count
 *
 * with two departures from production practice, both forced and both fine:
 * we have no animation assets (this kit's poses are code — docs/animation.md),
 * so the "clip" is a keyframe table in git driven through the muscles; and
 * the sim domain bans every inverse trig function (det-guard.ts — no acos,
 * asin, atan2, pow, hypot), so limb PLACEMENT is done with world-space pins
 * rather than an IK solve. Pins are the technique ragdoll.md §2 already cites
 * from Unity active-ragdoll practice, and they need only sqrt.
 *
 * The division of labour is the important part: the pose table says what
 * SHAPE the body is in, and the pins say where a hand or a foot has to
 * actually BE. Hand-solving IK for every key would be brittle; letting a
 * bounded force drag the palm to the floor is not.
 *
 * SIM DOMAIN (det-guard scans this file): IEEE-exact arithmetic, dSin/dCos.
 */

/** Every doll part, for the centre-of-mass sum. */
const PARTS = [
  'pelvis', 'torso', 'head', 'armL', 'armR', 'foreArmL', 'foreArmR',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
] as const

// ---------------------------------------------------------------------------
// Reading the body
// ---------------------------------------------------------------------------

/** Mass-weighted centre of mass over the 13 parts. The support-polygon
 *  reasoning the whole get-up rests on needs this, and nothing else provides
 *  it — a pawn's `body` capsule carries the pawn's mass but not its pose. */
export function centreOfMass(ctx: Ctx): { c: V3; m: number } {
  let m = 0
  let x = 0
  let y = 0
  let z = 0
  for (const n of PARTS) {
    const b = ctx.part(n)
    const w = b.mass()
    const p = b.position()
    m += w
    x += p[0] * w
    y += p[1] * w
    z += p[2] * w
  }
  const inv = m > 0 ? 1 / m : 0
  return { c: [x * inv, y * inv, z * inv], m }
}

/** How the body is lying, from the pelvis's own axes against world up.
 *
 *  `head` is the long axis (+1 standing, 0 flat, −1 inverted) — it says how
 *  UPRIGHT the body is. `chest` is the nose direction (+1 face-up, −1
 *  face-down) — it says PRONE from SUPINE, and it is the one the old
 *  `rightPelvis` never looked at. `right` disambiguates the sides. */
export interface Lie {
  head: number
  chest: number
  right: number
  klass: number
}

/** Pose classes. Numbers, not strings — this rides script state. */
export const Lying = {
  UPRIGHT: 0, // already mostly stood/sat up — no roll needed
  PRONE: 1, // face down: the canonical pose everything funnels to
  SUPINE: 2, // face up
  SIDE_L: 3, // lying on the left side
  SIDE_R: 4,
} as const

/** Above this the body counts as already up enough to skip the roll (sitting,
 *  slumped on a step, propped on a wall). */
const UPRIGHT_HEAD = 0.55
/** |chest| above this is committed prone/supine; below it, a side. */
const FACE_COMMIT = 0.5

export function classify(ctx: Ctx): Lie {
  const q = ctx.part('pelvis').rotation()
  const x = q[0]
  const y = q[1]
  const z = q[2]
  const w = q[3]
  // The pelvis's local axes' world Y, expanded rather than three qRotate
  // calls — this runs every tick of a get-up.
  const head = 1 - 2 * (x * x + z * z) // local +Y (toward the head)
  const chest = 2 * (w * x - y * z) // local −Z (out of the chest)
  const right = 2 * (x * y + w * z) // local +X
  let klass: number = Lying.UPRIGHT
  if (head <= UPRIGHT_HEAD) {
    if (chest < -FACE_COMMIT) klass = Lying.PRONE
    else if (chest > FACE_COMMIT) klass = Lying.SUPINE
    else klass = right >= 0 ? Lying.SIDE_L : Lying.SIDE_R
  }
  return { head, chest, right, klass }
}

/** The body's ACTUAL joint state, in the same vocabulary the pose tables use.
 *
 *  Joint local frames are body local frames (muscle.ts), so the relative
 *  rotation of two parts IS the pose value; a hinge's angle is its rotation
 *  vector's x. Reading this is what lets a sequence be interpolated INTO from
 *  wherever the body is, instead of stepping to a target and having the
 *  muscles chase it — which is what made every stage change snap. */
export function readPose(ctx: Ctx): Pose {
  const rel = (a: string, b: string): Q4 => qRel(ctx.part(a).rotation(), ctx.part(b).rotation())
  const hinge = (a: string, b: string): number => qToRotVec(rel(a, b))[0]
  return {
    shoulderL: rel('torso', 'armL'),
    shoulderR: rel('torso', 'armR'),
    elbowL: hinge('armL', 'foreArmL'),
    elbowR: hinge('armR', 'foreArmR'),
    hipL: rel('pelvis', 'thighL'),
    hipR: rel('pelvis', 'thighR'),
    spine: rel('pelvis', 'torso'),
    neck: rel('torso', 'head'),
    kneeL: hinge('thighL', 'shinL'),
    kneeR: hinge('thighR', 'shinR'),
    ankleL: hinge('shinL', 'footL'),
    ankleR: hinge('shinR', 'footR'),
  }
}

/** Mirror a pose across the sagittal plane: swap the sides, and flip each
 *  quaternion's y and z (a rotation about x — an arm swinging forward — is
 *  unchanged by the mirror; twist and splay reverse).
 *
 *  This is what buys a second get-up for free. Shipped games get their
 *  variety from a MATRIX rather than from alternates — GTA V's 256 get-up
 *  clips are one small matrix of style × fallen-orientation × exit-direction
 *  × push-off SIDE — and push-off side is the axis a mirror gives us
 *  outright, so which knee comes under the body first is a coin flip per
 *  body instead of always the left. */
export function mirrorPose(p: Pose): Pose {
  const m = (q: Q4): Q4 => [q[0], -q[1], -q[2], q[3]]
  return {
    shoulderL: m(p.shoulderR), shoulderR: m(p.shoulderL),
    elbowL: p.elbowR, elbowR: p.elbowL,
    hipL: m(p.hipR), hipR: m(p.hipL),
    spine: m(p.spine), neck: m(p.neck),
    kneeL: p.kneeR, kneeR: p.kneeL,
    ankleL: p.ankleR, ankleR: p.ankleL,
  }
}

/** Blend two poses. Quaternion joints nlerp (shortest path); hinges lerp. */
export function poseLerp(a: Pose, b: Pose, t: number): Pose {
  const n = (x: number, y: number): number => x + (y - x) * t
  return {
    shoulderL: qNlerp(a.shoulderL, b.shoulderL, t),
    shoulderR: qNlerp(a.shoulderR, b.shoulderR, t),
    elbowL: n(a.elbowL, b.elbowL),
    elbowR: n(a.elbowR, b.elbowR),
    hipL: qNlerp(a.hipL, b.hipL, t),
    hipR: qNlerp(a.hipR, b.hipR, t),
    spine: qNlerp(a.spine, b.spine, t),
    neck: qNlerp(a.neck, b.neck, t),
    kneeL: n(a.kneeL, b.kneeL),
    kneeR: n(a.kneeR, b.kneeR),
    ankleL: n(a.ankleL, b.ankleL),
    ankleR: n(a.ankleR, b.ankleR),
  }
}

// ---------------------------------------------------------------------------
// Pins — bounded world-space position assists
// ---------------------------------------------------------------------------

/** Pin gains: a spring-damper on POSITION expressed as an acceleration, so
 *  the same numbers behave the same on a 1.2 kg foot and a 1.5 kg hand. The
 *  acceleration cap is what keeps a pin an assist rather than a teleport —
 *  a limb yanked to its target reads exactly as wrong as one that never
 *  arrives. */
const PIN_K = 90
const PIN_C = 14
const PIN_ACCEL_CAP = 55

/** Drag `part` toward `target` with a bounded force. `w` 0..1 scales it, so a
 *  pin can fade in and out across a sequence instead of switching. */
function pinTo(ctx: Ctx, part: string, target: V3, w: number, len = 1): void {
  if (w <= 0) return
  const b = ctx.part(part)
  const p = b.position()
  const v = b.velocity()
  const m = b.mass()
  // Gains fall as 1/len (ADR 0007): they turn a POSITION error into an
  // acceleration, and on a bigger body every error is proportionally bigger,
  // so a fixed gain would yank it that much harder. The accel CAP does NOT
  // scale — it is sized against gravity, which is the same at every size.
  // (Scaling it was tried while chasing a big body's over-fast rise and
  // measured a 1% difference, so the cap is not what governs that.)
  const pk = PIN_K / len
  const pc = PIN_C / len
  const cap = PIN_ACCEL_CAP
  let ax = (target[0] - p[0]) * pk - v[0] * pc
  let ay = (target[1] - p[1]) * pk - v[1] * pc
  let az = (target[2] - p[2]) * pk - v[2] * pc
  const mag = Math.sqrt(ax * ax + ay * ay + az * az)
  if (mag > cap) {
    const s = cap / mag
    ax *= s
    ay *= s
    az *= s
  }
  const k = m * w * DT
  b.applyImpulse([ax * k, ay * k, az * k])
}

/** The horizontal frame a lying body defines: where its head points along the
 *  floor, and the right-hand perpendicular. Pin targets are placed in this
 *  frame, so they follow the body round instead of assuming a world axis. */
export function groundFrame(ctx: Ctx): { fwd: V3; right: V3 } {
  const q = ctx.part('pelvis').rotation()
  const head = qRotate(q, [0, 1, 0]) // toward the head
  let fx = head[0]
  let fz = head[2]
  let len = Math.sqrt(fx * fx + fz * fz)
  if (len < 1e-4) {
    // Standing (or inverted): the long axis is vertical and its horizontal
    // projection is meaningless — fall back to the body's facing.
    const nose = qRotate(q, [0, 0, -1])
    fx = nose[0]
    fz = nose[2]
    len = Math.sqrt(fx * fx + fz * fz)
    if (len < 1e-4) return { fwd: [0, 0, -1], right: [1, 0, 0] }
  }
  const inv = 1 / len
  fx *= inv
  fz *= inv
  // right = fwd × worldUp
  return { fwd: [fx, 0, fz], right: [-fz, 0, fx] }
}

// ---------------------------------------------------------------------------
// The upright assist
// ---------------------------------------------------------------------------

/** Upright assist during the stand (see GetupKey.upright). */
const UPRIGHT_GAIN = 26
const UPRIGHT_DAMP = 5.5
/** Trunk inertia scale — the torque is specified as an acceleration so it can
 *  be reasoned about, then multiplied by roughly the trunk's moment. */
const TRUNK_I = 0.9

// ---------------------------------------------------------------------------
// The authored sequence
// ---------------------------------------------------------------------------

/**
 * Which parts are LOAD-BEARING at a key.
 *
 * Contact used to be implicit — a foot was planted when `stepState` returned
 * `u = −1`, and that was the only contact the system could talk about. A
 * hands-and-knees pose has four, and we could name none of them, so the hands
 * and the knees slid out from under the body while the feet were managed
 * correctly two lines away.
 *
 * Naming it is borrowed from MotionBricks, which carries foot contacts as
 * explicit binary channels alongside positions and rotations rather than
 * deriving them (ADR 0004). Ours covers hands and knees too, because those
 * are the ones our intermediates stand on.
 */
export const Grip = {
  HAND_L: 1,
  HAND_R: 2,
  KNEE_L: 4,
  KNEE_R: 8,
  FOOT_L: 16,
  FOOT_R: 32,
} as const

/** The friction a planted sole grips at — muscle.ts's `footL` value, and
 *  doll.ts's `SOLE_GRIP` for the standing case. Restated rather than imported
 *  because doll.ts already imports this module.
 *
 *  Contacts other than feet deliberately do NOT get a friction change. That
 *  was tried and MEASURED: raising the hands and knees to 1.1 while gripping
 *  moved the slide numbers by under 4 cm, in the wrong direction. A limb held
 *  by a positional pin is not held by friction — the pin simply overrules the
 *  coefficient — and the knees never register floor contact at all. `grip`
 *  earns its place by choosing plant-vs-reach and by being checkable against
 *  the step windows, not by tuning materials. */
const CONTACT_GRIP = 1.1

/** Mirror a grip mask: swap the L and R bit of each pair. */
export function mirrorGrip(g: number): number {
  let out = 0
  if (g & Grip.HAND_L) out |= Grip.HAND_R
  if (g & Grip.HAND_R) out |= Grip.HAND_L
  if (g & Grip.KNEE_L) out |= Grip.KNEE_R
  if (g & Grip.KNEE_R) out |= Grip.KNEE_L
  if (g & Grip.FOOT_L) out |= Grip.FOOT_R
  if (g & Grip.FOOT_R) out |= Grip.FOOT_L
  return out
}

export interface GetupKey {
  p: number
  pose: Pose
  /** Load-bearing parts here, as `Grip.*` bits. Not interpolated — a hand is
   *  on the floor or it is not — so the nearer key wins. */
  grip: number
  core: number
  arms: number
  legs: number
  /** Hand pins: weight PER SIDE, and where the palms plant relative to the
   *  anchor. Per side because a side push-up posts on the underneath arm
   *  ONLY — pinning both palms to the floor either side of a body lying on
   *  its side does not sit it up, it presses it face-down, which is exactly
   *  what one shared weight did. */
  handL: number
  handR: number
  handFwd: number
  handWide: number
  /** ROOT: the pelvis's own trajectory — weight, height above the floor, and
   *  fore/aft against the anchor. Plus how far ABOVE the pelvis the chest is
   *  asked to ride, which is what separates a sit-up (pelvis stays down, the
   *  chest comes up) from a press (both rise together).
   *
   *  This is the piece that makes any of it work. A prone body cannot tuck a
   *  knee, because flexing the hip drives the knee into the floor its chest
   *  is lying on; a supine body cannot sit up on spine flexion, because the
   *  spine's cone is ±0.5 rad and a sit-up is 90°. Both need the trunk moved.
   *
   *  It is an assist, and honestly so — `ragdoll.md` §4.3 already declares
   *  balance the capability this design cheats around, and §3.3's survey
   *  found the same cheat shipped everywhere (EA's patent calls it "a little
   *  extra external force to help the doll actually get up"; TABS calls its
   *  version marionette strings). What matters is that it traces the RIGHT
   *  PATH, and the path is different for every way of falling over. */
  root: number
  rootUp: number
  rootFwd: number
  /** Where the chest rides RELATIVE TO THE PELVIS TARGET — up, and fore/aft.
   *
   *  `chestUp` separates a sit-up (the seat stays down, the ribcage comes to
   *  it) from a press (both rise together). `chestFwd` is what makes standing
   *  from a sit look like standing: the trunk pitches forward so the centre
   *  of mass crosses from behind the feet to over them, and only then do the
   *  legs extend. Without it the torso pin was Y-ONLY — the fold-forward beat
   *  existed in the pose table and in the pelvis path, but nothing carried
   *  the chest horizontally, so the body rose leaning BACKWARD out of the sit
   *  with its feet out front. It looked like being winched. */
  chestUp: number
  chestFwd: number
  /** How hard the trunk is held UPRIGHT here. The pins are positional only,
   *  so without this nothing controls the pelvis's ORIENTATION and the body
   *  settles at whatever angle the hips leave it. Ramped in late. */
  upright: number
}

/** A step: the window over `p` in which one foot swings, and where it goes
 *  (metres along the ground frame from the anchor). Outside the window the
 *  foot is PLANTED — full grip, no pin, the body travels over it. */
export interface StepDef {
  from: number
  to: number
  atFrom: number
  atTo: number
}

/**
 * One authored get-up, or one half of one.
 *
 * Sequences come in ENTRY + EXIT pairs — a transition into a canonical
 * intermediate, then a rise from it. That is not an invention; it is the
 * structure GTA V's shipped animation table uses (`prone_to_knees`,
 * `prone_to_seated`, then `from_knees`, `from_seated`), and it is worth far
 * more than authoring one long sequence per landing: three entries and two
 * exits cover every orientation, each is short, and the expensive half — the
 * rise — is shared.
 */
export interface GetupClip {
  keys: GetupKey[]
  /** How long this half takes, in ticks. */
  ticks: number
  /** Where the anchor sits. `feet` for routes where the feet stay put and
   *  the hips travel over them (prone); `pelvis` for routes where the body
   *  folds around its own hips and draws the feet in (supine, side). */
  anchor: 'feet' | 'pelvis'
  lead?: StepDef
  trail?: StepDef
}

const A = (pitch: number, splay: number): Q4 => armFwd(pitch, splay)

// ---------------------------------------------------------------------------
// ENTRIES — into a canonical intermediate
// ---------------------------------------------------------------------------

/**
 * PRONE → HANDS AND KNEES. The push-up, then a knee comes under the chest.
 *
 * Every key is a pose the body could HOLD: the static-stability criterion
 * from the Learning-to-Get-Up work (docs/getup.md §3.2), which is what
 * separates a rise from a scramble.
 */
export const PRONE_TO_KNEES: GetupClip = {
  ticks: 62,
  anchor: 'feet',
  keys: [
    // Face down, arms coming in under the shoulders.
    {
      p: 0,
      pose: {
        shoulderL: A(0.55, -0.75), shoulderR: A(0.55, 0.75), elbowL: 1.9, elbowR: 1.9,
        hipL: A(0.05, -0.05), hipR: A(0.05, 0.05), spine: spineRot(-0.1), neck: spineRot(0.15),
        kneeL: -0.15, kneeR: -0.15, ankleL: -0.5, ankleR: -0.5,
      },
      // Still REACHING — the arms are coming in under the shoulders and the
      // hands have to travel to get there. They plant at p=0.3, and from then
      // on they stay where they landed.
      grip: 0,
      core: 0.5, arms: 0.7, legs: 0.35,
      handL: 0.5, handR: 0.5, handFwd: 1.36, handWide: 0.34,
      root: 0.3, rootUp: 0.16, rootFwd: 0.86, chestUp: 0.1, chestFwd: 0.42, upright: 0,
    },
    // Palms planted, elbows deep, head up — the bottom of the push-up.
    {
      p: 0.3,
      pose: {
        shoulderL: A(0.7, -0.8), shoulderR: A(0.7, 0.8), elbowL: 2.2, elbowR: 2.2,
        hipL: A(0.05, -0.05), hipR: A(0.05, 0.05), spine: spineRot(-0.2), neck: spineRot(0.3),
        kneeL: -0.2, kneeR: -0.2, ankleL: -0.6, ankleR: -0.6,
      },
      grip: Grip.HAND_L | Grip.HAND_R,
      core: 0.75, arms: 1, legs: 0.45,
      handL: 1, handR: 1, handFwd: 1.33, handWide: 0.34,
      root: 0.5, rootUp: 0.2, rootFwd: 0.84, chestUp: 0.16, chestFwd: 0.4, upright: 0,
    },
    // The press: elbows drive out, chest lifts, toes tuck under.
    {
      p: 0.62,
      pose: {
        shoulderL: A(1.1, -0.6), shoulderR: A(1.1, 0.6), elbowL: 0.55, elbowR: 0.55,
        hipL: A(0.5, -0.05), hipR: A(0.5, 0.05), spine: spineRot(0.15), neck: spineRot(0.25),
        kneeL: -0.35, kneeR: -0.35, ankleL: 0.35, ankleR: 0.35,
      },
      grip: Grip.HAND_L | Grip.HAND_R | Grip.FOOT_R,
      core: 1, arms: 1, legs: 0.7,
      handL: 1, handR: 1, handFwd: 1.3, handWide: 0.32,
      root: 0.85, rootUp: 0.46, rootFwd: 0.7, chestUp: 0.3, chestFwd: 0.3, upright: 0.05,
    },
    // Hands and knees: the lead knee has come forward under the chest. Wide
    // support, and the pose the rise starts from.
    {
      p: 1,
      pose: {
        shoulderL: A(1.35, -0.4), shoulderR: A(1.35, 0.4), elbowL: 0.35, elbowR: 0.35,
        hipL: A(1.5, -0.12), hipR: A(1.1, 0.1), spine: spineRot(0.3), neck: spineRot(0.1),
        kneeL: -1.75, kneeR: -1.5, ankleL: -0.3, ankleR: -0.3,
      },
      grip: Grip.HAND_L | Grip.HAND_R | Grip.KNEE_L | Grip.KNEE_R,
      core: 1, arms: 1, legs: 0.9,
      handL: 1, handR: 1, handFwd: 1.24, handWide: 0.3,
      root: 1, rootUp: 0.44, rootFwd: 0.5, chestUp: 0.26, chestFwd: 0.26, upright: 0.15,
    },
  ],
  // The lead foot draws forward under the body during the press, when the
  // pike has unweighted it — that is what the pike is FOR.
  lead: { from: 0.62, to: 0.9, atFrom: 0, atTo: 0.42 },
}

/**
 * SUPINE → SEATED. The sit-up.
 *
 * NOT a roll. A person who falls on their back sits up; rolling them face
 * down first to reuse the prone sequence is what the first cut did, and it
 * read exactly as wrong as it was — the body could not even complete the
 * roll (a fully supine body has no lever arm for it) so it played the
 * push-up while still on its back.
 *
 * The lift is at the CHEST, not the pelvis: the spine's cone is ±0.5 rad and
 * a sit-up is ninety degrees, so the curl has to come from hip flexion with
 * the legs weighted plus the trunk being carried — which is what a real
 * sit-up is, abs pulling the ribcage toward the pelvis.
 */
export const SUPINE_TO_SEATED: GetupClip = {
  ticks: 66,
  anchor: 'pelvis',
  keys: [
    // Flat on the back. The chin tucks first — a curl starts at the head.
    {
      p: 0,
      pose: {
        shoulderL: A(0.1, -0.15), shoulderR: A(0.1, 0.15), elbowL: 0.25, elbowR: 0.25,
        hipL: A(0.05, -0.05), hipR: A(0.05, 0.05), spine: spineRot(0), neck: spineRot(-0.3),
        kneeL: -0.1, kneeR: -0.1, ankleL: -0.2, ankleR: -0.2,
      },
      grip: 0,
      core: 0.5, arms: 0.4, legs: 0.4,
      handL: 0, handR: 0, handFwd: 0.5, handWide: 0.3,
      root: 0.3, rootUp: 0.13, rootFwd: 0, chestUp: 0.04, chestFwd: -0.14, upright: 0,
    },
    // Knees draw up, heels start sliding in, the arms swing forward to lead.
    {
      p: 0.36,
      pose: {
        shoulderL: A(0.9, -0.25), shoulderR: A(0.9, 0.25), elbowL: 0.5, elbowR: 0.5,
        hipL: A(1.0, -0.08), hipR: A(1.0, 0.08), spine: spineRot(0.25), neck: spineRot(-0.15),
        kneeL: -1.3, kneeR: -1.3, ankleL: 0.2, ankleR: 0.2,
      },
      grip: 0,
      core: 0.8, arms: 0.7, legs: 0.85,
      handL: 0, handR: 0, handFwd: 0.5, handWide: 0.3,
      root: 0.6, rootUp: 0.15, rootFwd: 0.02, chestUp: 0.26, chestFwd: -0.05, upright: 0.1,
    },
    // The curl: the torso comes up and the weight rocks onto the tailbone.
    {
      p: 0.72,
      pose: {
        shoulderL: A(1.1, -0.3), shoulderR: A(1.1, 0.3), elbowL: 0.75, elbowR: 0.75,
        hipL: A(1.55, -0.1), hipR: A(1.55, 0.1), spine: spineRot(0.4), neck: spineRot(0),
        kneeL: -1.65, kneeR: -1.65, ankleL: 0.35, ankleR: 0.35,
      },
      // The trail heel is still sliding in until p=0.76 — a foot mid-swing is
      // in the air, and cannot be bearing weight.
      grip: Grip.FOOT_L,
      core: 1, arms: 0.85, legs: 1,
      handL: 0, handR: 0, handFwd: 0.5, handWide: 0.3,
      root: 0.9, rootUp: 0.17, rootFwd: 0.04, chestUp: 0.5, chestFwd: 0.06, upright: 0.4,
    },
    // Sitting, feet flat and close, hands forward as a counterweight.
    {
      p: 1,
      pose: {
        shoulderL: A(0.8, -0.35), shoulderR: A(0.8, 0.35), elbowL: 0.9, elbowR: 0.9,
        hipL: A(1.6, -0.12), hipR: A(1.6, 0.12), spine: spineRot(0.3), neck: spineRot(0.05),
        kneeL: -1.8, kneeR: -1.8, ankleL: 0.4, ankleR: 0.4,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.85, legs: 1,
      handL: 0, handR: 0, handFwd: 0.5, handWide: 0.3,
      root: 1, rootUp: 0.19, rootFwd: 0.05, chestUp: 0.55, chestFwd: 0.1, upright: 0.6,
    },
  ],
  // Both heels slide in toward the seat — the beat that makes standing
  // possible at all, because the feet have to be under the body before it
  // can rise over them.
  lead: { from: 0.3, to: 0.66, atFrom: 0.72, atTo: 0.34 },
  trail: { from: 0.4, to: 0.76, atFrom: 0.72, atTo: 0.3 },
}

/**
 * SIDE → SEATED. Post on the underneath elbow, then the hand, and swing the
 * hips under.
 *
 * Authored for a body lying on its LEFT (its left side down); the router
 * mirrors it for the right. Again not a roll — nobody flips 180° to stand
 * up, they push up on the arm they are already lying on.
 */
export const SIDE_TO_SEATED: GetupClip = {
  ticks: 62,
  anchor: 'pelvis',
  keys: [
    // On the side, the underneath arm folding in to take weight.
    {
      p: 0,
      pose: {
        shoulderL: A(0.5, -0.95), shoulderR: A(0.25, 0.4), elbowL: 1.9, elbowR: 0.5,
        hipL: A(0.5, -0.1), hipR: A(0.45, 0.08), spine: spineRot(0.05, 0.15, -0.25),
        neck: spineRot(0.05, 0.25), kneeL: -0.95, kneeR: -0.8, ankleL: -0.25, ankleR: -0.25,
      },
      grip: Grip.HAND_L,
      core: 0.55, arms: 0.75, legs: 0.5,
      handL: 0.6, handR: 0, handFwd: 0.34, handWide: 0.42,
      root: 0.35, rootUp: 0.14, rootFwd: 0, chestUp: 0.08, chestFwd: -0.1, upright: 0,
    },
    // Up onto the elbow: the shoulder stacks over it and the ribs lift.
    {
      p: 0.4,
      pose: {
        shoulderL: A(0.45, -1.05), shoulderR: A(0.7, 0.35), elbowL: 1.2, elbowR: 0.7,
        hipL: A(0.95, -0.12), hipR: A(0.9, 0.1), spine: spineRot(0.2, 0.28, -0.15),
        neck: spineRot(0, 0.2), kneeL: -1.3, kneeR: -1.2, ankleL: 0.1, ankleR: 0.1,
      },
      grip: Grip.HAND_L,
      core: 0.85, arms: 1, legs: 0.8,
      handL: 1, handR: 0, handFwd: 0.3, handWide: 0.44,
      root: 0.7, rootUp: 0.19, rootFwd: 0.02, chestUp: 0.3, chestFwd: 0, upright: 0.25,
    },
    // Onto the hand, hips swinging under into a side-sit.
    {
      p: 0.75,
      pose: {
        shoulderL: A(0.6, -0.95), shoulderR: A(0.85, 0.3), elbowL: 0.5, elbowR: 0.8,
        hipL: A(1.4, -0.12), hipR: A(1.35, 0.1), spine: spineRot(0.3, 0.15, -0.05),
        neck: spineRot(0.05, 0.1), kneeL: -1.65, kneeR: -1.6, ankleL: 0.3, ankleR: 0.3,
      },
      // Trail still swinging until p=0.8; the down hand is still posted.
      grip: Grip.HAND_L | Grip.FOOT_L,
      core: 1, arms: 0.95, legs: 1,
      handL: 0.7, handR: 0, handFwd: 0.28, handWide: 0.42,
      root: 0.95, rootUp: 0.19, rootFwd: 0.04, chestUp: 0.46, chestFwd: 0.06, upright: 0.5,
    },
    // Squared up to seated — the SAME terminal pose the sit-up reaches, so
    // one rise serves both.
    {
      p: 1,
      pose: {
        shoulderL: A(0.8, -0.35), shoulderR: A(0.8, 0.35), elbowL: 0.9, elbowR: 0.9,
        hipL: A(1.6, -0.12), hipR: A(1.6, 0.12), spine: spineRot(0.3), neck: spineRot(0.05),
        kneeL: -1.8, kneeR: -1.8, ankleL: 0.4, ankleR: 0.4,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.85, legs: 1,
      handL: 0.2, handR: 0, handFwd: 0.3, handWide: 0.35,
      root: 1, rootUp: 0.19, rootFwd: 0.05, chestUp: 0.55, chestFwd: 0.1, upright: 0.6,
    },
  ],
  lead: { from: 0.35, to: 0.7, atFrom: 0.7, atTo: 0.34 },
  trail: { from: 0.45, to: 0.8, atFrom: 0.7, atTo: 0.3 },
}

// ---------------------------------------------------------------------------
// EXITS — the rise, shared
// ---------------------------------------------------------------------------

/**
 * SEATED → STAND.
 *
 * The beat that sells this is p≈0.35: the torso pitches forward over the
 * knees so the centre of mass crosses from BEHIND the feet to over them.
 * Skip it and the body is being levitated out of a sit, which is exactly
 * what the single-sequence version looked like.
 */
export const SEATED_TO_STAND: GetupClip = {
  // 52, was 58 — and the drive key moved 0.86 -> 0.80, so the DRIVE segment
  // carries the cut (13.9 -> 9.4 ticks) while the settle keeps its damping
  // room. The rise reads as force, not levitation; safe only since the
  // interrupt watches DEVIATION from the commanded path, not raw speed.
  ticks: 52,
  anchor: 'feet',
  keys: [
    // Seated, feet flat and close — the entries' terminal pose.
    {
      p: 0,
      pose: {
        shoulderL: A(0.8, -0.35), shoulderR: A(0.8, 0.35), elbowL: 0.9, elbowR: 0.9,
        hipL: A(1.6, -0.12), hipR: A(1.6, 0.12), spine: spineRot(0.3), neck: spineRot(0.05),
        kneeL: -1.8, kneeR: -1.8, ankleL: 0.4, ankleR: 0.4,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.8, legs: 1,
      handL: 0, handR: 0, handFwd: 0.5, handWide: 0.3,
      root: 1, rootUp: 0.2, rootFwd: -0.34, chestUp: 0.52, chestFwd: 0.1, upright: 0.55,
    },
    // THE weight transfer: fold forward over the knees, nose past the toes.
    {
      p: 0.35,
      pose: {
        shoulderL: A(1.0, -0.25), shoulderR: A(1.0, 0.25), elbowL: 0.5, elbowR: 0.5,
        hipL: A(1.7, -0.1), hipR: A(1.7, 0.1), spine: spineRot(0.45), neck: spineRot(-0.1),
        kneeL: -1.85, kneeR: -1.85, ankleL: 0.45, ankleR: 0.45,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.8, legs: 1,
      handL: 0, handR: 0, handFwd: 0.45, handWide: 0.3,
      root: 1, rootUp: 0.24, rootFwd: -0.16, chestUp: 0.44, chestFwd: 0.3, upright: 0.3,
    },
    // The hips leave the ground.
    {
      p: 0.62,
      pose: {
        shoulderL: A(0.75, -0.22), shoulderR: A(0.75, 0.22), elbowL: 0.6, elbowR: 0.6,
        hipL: A(1.35, -0.08), hipR: A(1.3, 0.08), spine: spineRot(0.4), neck: spineRot(0),
        kneeL: -1.5, kneeR: -1.45, ankleL: 0.35, ankleR: 0.35,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.8, legs: 1,
      handL: 0, handR: 0, handFwd: 0.4, handWide: 0.3,
      root: 1, rootUp: 0.48, rootFwd: -0.04, chestUp: 0.36, chestFwd: 0.16, upright: 0.7,
    },
    // The drive: legs extend, torso comes up over them.
    {
      p: 0.8,
      pose: {
        shoulderL: A(0.35, -0.2), shoulderR: A(0.35, 0.2), elbowL: 0.45, elbowR: 0.45,
        hipL: A(0.6, -0.05), hipR: A(0.55, 0.05), spine: spineRot(0.16), neck: spineRot(0),
        kneeL: -0.65, kneeR: -0.6, ankleL: 0.12, ankleR: 0.12,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.8, legs: 1,
      handL: 0, handR: 0, handFwd: 0.35, handWide: 0.3,
      root: 0.92, rootUp: 0.78, rootFwd: 0, chestUp: 0.3, chestFwd: 0.04, upright: 0.95,
    },
    STAND_KEY(),
  ],
}

/**
 * HANDS AND KNEES → STAND. A foot steps through between the hands, the hands
 * leave, and the body rises over that foot.
 */
export const KNEES_TO_STAND: GetupClip = {
  // 52/0.84, was 58/0.88 — same drive-carries-the-cut retiming as the seated
  // rise (10.4 -> 7.3 drive ticks).
  ticks: 52,
  // The PELVIS, not the feet — unlike the seated rise. On hands and knees the
  // feet are half a metre BEHIND the body and a foot has to step forward to
  // under it, so the feet are not a fixed point to build on; the hips roughly
  // are. Anchoring this one at the feet put the finished stance half a metre
  // from where the root pin was carrying the pelvis, and the body simply
  // never stood: measured, up-vector 0.15 at the start of the rise and 0.32
  // at the end of it.
  anchor: 'pelvis',
  keys: [
    // Hands and knees — the entry's terminal pose.
    {
      p: 0,
      pose: {
        shoulderL: A(1.35, -0.4), shoulderR: A(1.35, 0.4), elbowL: 0.35, elbowR: 0.35,
        hipL: A(1.5, -0.12), hipR: A(1.1, 0.1), spine: spineRot(0.3), neck: spineRot(0.1),
        kneeL: -1.75, kneeR: -1.5, ankleL: -0.3, ankleR: -0.3,
      },
      grip: Grip.HAND_L | Grip.HAND_R | Grip.KNEE_L | Grip.KNEE_R,
      core: 1, arms: 1, legs: 0.9,
      handL: 1, handR: 1, handFwd: 0.62, handWide: 0.3,
      root: 1, rootUp: 0.44, rootFwd: 0, chestUp: 0.26, chestFwd: 0.26, upright: 0.15,
    },
    // The lead foot plants flat, near the hands.
    {
      p: 0.38,
      pose: {
        shoulderL: A(1.05, -0.32), shoulderR: A(1.05, 0.32), elbowL: 0.6, elbowR: 0.6,
        hipL: A(1.55, -0.12), hipR: A(0.9, 0.1), spine: spineRot(0.38), neck: spineRot(0),
        kneeL: -1.5, kneeR: -1.9, ankleL: 0.35, ankleR: -0.2,
      },
      grip: Grip.HAND_L | Grip.HAND_R | Grip.KNEE_R | Grip.FOOT_L,
      core: 1, arms: 0.95, legs: 1,
      handL: 0.85, handR: 0.85, handFwd: 0.56, handWide: 0.3,
      root: 1, rootUp: 0.5, rootFwd: 0.05, chestUp: 0.3, chestFwd: 0.24, upright: 0.4,
    },
    // Hands leave; the weight goes over the lead foot and the trail comes up.
    {
      p: 0.7,
      pose: {
        shoulderL: A(0.55, -0.25), shoulderR: A(0.55, 0.25), elbowL: 0.6, elbowR: 0.6,
        hipL: A(1.2, -0.08), hipR: A(0.8, 0.08), spine: spineRot(0.32), neck: spineRot(0),
        kneeL: -1.2, kneeR: -1.05, ankleL: 0.3, ankleR: 0.25,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.8, legs: 1,
      handL: 0.2, handR: 0.2, handFwd: 0.46, handWide: 0.3,
      root: 0.95, rootUp: 0.7, rootFwd: 0.02, chestUp: 0.3, chestFwd: 0.12, upright: 0.8,
    },
    // The drive.
    {
      p: 0.84,
      pose: {
        shoulderL: A(0.3, -0.18), shoulderR: A(0.3, 0.18), elbowL: 0.45, elbowR: 0.45,
        hipL: A(0.5, -0.05), hipR: A(0.45, 0.05), spine: spineRot(0.12), neck: spineRot(0),
        kneeL: -0.55, kneeR: -0.5, ankleL: 0.1, ankleR: 0.1,
      },
      grip: Grip.FOOT_L | Grip.FOOT_R,
      core: 1, arms: 0.8, legs: 1,
      handL: 0, handR: 0, handFwd: 0.4, handWide: 0.3,
      root: 0.92, rootUp: 0.84, rootFwd: 0, chestUp: 0.28, chestFwd: 0.04, upright: 0.95,
    },
    STAND_KEY(),
  ],
  lead: { from: 0.06, to: 0.36, atFrom: -0.45, atTo: 0.04 },
  trail: { from: 0.44, to: 0.7, atFrom: -0.5, atTo: -0.08 },
}

/** The pose both rises finish on: stood, knees soft, weight over the feet.
 *  A function so the two clips cannot accidentally share a mutable object. */
function STAND_KEY(): GetupKey {
  return {
    p: 1,
    pose: {
      shoulderL: A(0.12, -0.1), shoulderR: A(0.12, 0.1), elbowL: 0.28, elbowR: 0.28,
      hipL: A(0.12, -0.03), hipR: A(0.12, 0.03), spine: spineRot(0.04), neck: spineRot(0),
      kneeL: -0.22, kneeR: -0.22, ankleL: 0.05, ankleR: 0.05,
    },
    grip: Grip.FOOT_L | Grip.FOOT_R,
    core: 1, arms: 0.85, legs: 1,
    handL: 0, handR: 0, handFwd: 0.35, handWide: 0.3,
    // The carry stays HIGH at the top. It used to taper to 0.3 "so the legs
    // finish", and they do not: the muscles are acceleration-based motors
    // that cannot hold a body's weight, so the pin let go and the body sank
    // back down. Measured, both the prone and the side routes rose to within
    // 12 cm of standing and then sagged 30 cm over the next fifty ticks,
    // handing back in a collapse. The taper is honest about the muscles doing
    // some of the work; 0.85 is as honest as they can actually be.
    root: 0.85, rootUp: 0.94, rootFwd: 0, chestUp: 0.28, chestFwd: 0, upright: 1,
  }
}

/**
 * Which pair of sequences a landing takes. Three entries, two exits — and
 * `mirror` flips a side entry so one authored clip serves both sides.
 *
 * An UPRIGHT landing (slumped on a step, sat against a wall) skips the entry
 * entirely: it is already at the seated intermediate, which is the whole
 * point of having intermediates.
 */
export interface Route {
  entry: GetupClip | null
  exit: GetupClip
  mirror: boolean
}

export function routeFor(lie: Lie): Route {
  switch (lie.klass) {
    case Lying.PRONE:
      return { entry: PRONE_TO_KNEES, exit: KNEES_TO_STAND, mirror: false }
    case Lying.SUPINE:
      return { entry: SUPINE_TO_SEATED, exit: SEATED_TO_STAND, mirror: false }
    case Lying.SIDE_L:
      return { entry: SIDE_TO_SEATED, exit: SEATED_TO_STAND, mirror: false }
    case Lying.SIDE_R:
      return { entry: SIDE_TO_SEATED, exit: SEATED_TO_STAND, mirror: true }
    default:
      return { entry: null, exit: SEATED_TO_STAND, mirror: false }
  }
}

/** The clips, by the id stored in behaviour state (which is serialised, so
 *  it has to be a number, not a reference). */
export const CLIPS: GetupClip[] = [
  PRONE_TO_KNEES, SUPINE_TO_SEATED, SIDE_TO_SEATED, KNEES_TO_STAND, SEATED_TO_STAND,
]
export const clipId = (c: GetupClip): number => CLIPS.indexOf(c)

export interface Sampled {
  pose: Pose
  tones: Tones
  handL: number
  handR: number
  handFwd: number
  handWide: number
  root: number
  rootUp: number
  rootFwd: number
  chestUp: number
  chestFwd: number
  upright: number
  grip: number
  /** Per-foot step state, derived from progress and the clip's own windows. */
  lead: { u: number; fwd: number }
  trail: { u: number; fwd: number }
}

/** A foot's step state at progress `p`: `u` 0..1 through its swing, or −1
 *  when planted, plus where it is headed along the ground frame.
 *
 *  When a foot steps, and to where, is a property of the SEQUENCE, not of
 *  get-ups in general: the prone route swings a foot forward under a piked
 *  body, and the sit-up draws both heels back toward the seat. Those are
 *  opposite motions and one pair of module constants cannot express both.
 *  That single wrong assumption is most of why the first cut looked the same
 *  whichever way the body had landed. */
const stepState = (p: number, d?: StepDef): { u: number; fwd: number } => {
  if (!d) return { u: -1, fwd: 0 }
  if (p < d.from) return { u: -1, fwd: d.atFrom }
  if (p > d.to) return { u: -1, fwd: d.atTo }
  const u = (p - d.from) / (d.to - d.from)
  return { u, fwd: d.atFrom + (d.atTo - d.atFrom) * smoothstep(u) }
}

/**
 * Sample a clip at progress `p`, smoothstepped between keys so a stage is
 * eased into rather than stepped to.
 *
 * `len` is THIS body's length scale (ADR 0007) and every metric field of the
 * result is in metres: where the palms plant, how high the hips ride, how far
 * the chest leads. The clips are authored for the canonical adult, so a body of
 * another size that sampled them raw would reach for a floor at the wrong
 * distance and stand up to the wrong height — visibly, and worse the further
 * from 1.75 m it got. Scaling HERE rather than at each use site is deliberate:
 * this is the one funnel every consumer goes through, so a new metric key
 * cannot be added and forgotten.
 *
 * Weights (`handL/R`, `root`), tones and `upright` are fractions and stay put;
 * `grip` is a bitmask.
 */
export function sampleGetup(clip: GetupClip, p: number, mirror = false, len = 1): Sampled {
  const keys = clip.keys
  let i = 0
  while (i < keys.length - 2 && keys[i + 1].p < p) i++
  const a = keys[i]
  const b = keys[i + 1] ?? a
  const span = b.p - a.p
  const t = span > 1e-6 ? smoothstep(clamp((p - a.p) / span, 0, 1)) : 0
  const n = (x: number, y: number): number => x + (y - x) * t
  // …and the same lerp for a value in METRES, scaled to this body.
  const m = (x: number, y: number): number => (x + (y - x) * t) * len
  const pose = poseLerp(a.pose, b.pose, t)
  return {
    pose: mirror ? mirrorPose(pose) : pose,
    tones: {
      head: n(a.core, b.core), spine: n(a.core, b.core),
      armL: n(a.arms, b.arms), armR: n(a.arms, b.arms),
      legL: n(a.legs, b.legs), legR: n(a.legs, b.legs),
    },
    handL: mirror ? n(a.handR, b.handR) : n(a.handL, b.handL),
    handR: mirror ? n(a.handL, b.handL) : n(a.handR, b.handR),
    handFwd: m(a.handFwd, b.handFwd),
    handWide: m(a.handWide, b.handWide),
    root: n(a.root, b.root),
    rootUp: m(a.rootUp, b.rootUp),
    rootFwd: m(a.rootFwd, b.rootFwd),
    chestUp: m(a.chestUp, b.chestUp),
    chestFwd: m(a.chestFwd, b.chestFwd),
    // Contact is a step function, not a ramp.
    grip: mirror ? mirrorGrip(t < 0.5 ? a.grip : b.grip) : t < 0.5 ? a.grip : b.grip,
    upright: n(a.upright, b.upright),
    // Step targets are ground distances — a long-legged body steps further.
    lead: stepScaled(p, mirror ? clip.trail : clip.lead, len),
    trail: stepScaled(p, mirror ? clip.lead : clip.trail, len),
  }
}

/** A foot's step state with its ground distance scaled to this body. */
const stepScaled = (p: number, w: Parameters<typeof stepState>[1], len: number): { u: number; fwd: number } => {
  const s = stepState(p, w)
  return len === 1 ? s : { u: s.u, fwd: s.fwd * len }
}

/** Torque the trunk toward vertical. Uses `bodyUp × worldUp`, which is
 *  singular at exactly inverted — fine HERE, unlike in the roll, because this
 *  only ever runs once the body is most of the way up; below horizontal it
 *  bails and leaves the job to the roll, which has a non-singular axis.
 *
 *  `moment` is this trunk's moment of inertia relative to the canonical one
 *  (ADR 0007). TRUNK_I below is a single number calibrated for an 80 kg,
 *  1.75 m trunk; a body of 1.8× height and 1.6× girth has roughly FIFTEEN
 *  times the moment, so an unscaled righting torque is a fifteenth of what it
 *  needs. Measured: such a body rose to an up-vector of 0.79 — almost
 *  standing — and then toppled and restarted the whole sequence, twice, until
 *  the failsafe handed it back. It looked exactly like a get-up that was too
 *  slow, which is why it is worth naming: it was a get-up that was too WEAK. */
export function uprightAssist(ctx: Ctx, gain: number, moment = 1): void {
  if (gain <= 0) return
  const q = ctx.part('pelvis').rotation()
  const ux = 2 * (q[0] * q[1] - q[3] * q[2])
  const uy = 1 - 2 * (q[0] * q[0] + q[2] * q[2])
  const uz = 2 * (q[1] * q[2] + q[3] * q[0])
  if (uy < 0) return
  // axis = bodyUp × worldUp
  for (const name of ['pelvis', 'torso'] as const) {
    const b = ctx.part(name)
    const av = b.angvel()
    const g = UPRIGHT_GAIN * gain * TRUNK_I * moment * DT
    const d = UPRIGHT_DAMP * TRUNK_I * moment * DT
    b.applyTorqueImpulse([-uz * g - av[0] * d, -av[1] * d * 0.3, ux * g - av[2] * d])
  }
}

/** Half the stance width the feet are pinned to, and how far apart the hands
 *  plant. Both are the body's own dimensions, not free numbers. */
const STANCE_HALF = 0.11
/** Foot/hand centre heights above the floor when planted. */
const FOOT_H = 0.035
const HAND_H = 0.06
/** Sole friction while a foot is mid-SWING. The soles run at 1.1 so a
 *  standing body can push off them, which is exactly wrong for a foot in the
 *  air about to land. Restored the moment it plants. */
const FOOT_SLIP = 0.15
/** Peak clearance of a step's arc. A parabola, not a sine — the sim domain
 *  has no trig beyond dSin/dCos and a parabola is the honest shape anyway. */
const STEP_LIFT = 0.13

/** One foot's step. `sw` is its swing state: `u` 0..1 through the step, or
 *  −1 when planted. */
function step(
  ctx: Ctx, part: string, sw: { u: number; fwd: number },
  anchor: V3, fwd: V3, right: V3, side: number, floorY: number, len: number,
): void {
  const b = ctx.part(part)
  if (sw.u < 0) {
    b.setFriction(CONTACT_GRIP) // planted: grip, and no pin at all
    return
  }
  b.setFriction(FOOT_SLIP)
  const u = sw.u
  const tx = anchor[0] + fwd[0] * sw.fwd + right[0] * side
  const tz = anchor[2] + fwd[2] * sw.fwd + right[2] * side
  // Arc: clear the floor in the middle of the step, land flat at the end.
  const ty = floorY + FOOT_H * len + 4 * u * (1 - u) * STEP_LIFT * len
  // Ease the pin in and out so the foot is not snatched off the ground.
  const w = u < 0.15 ? u / 0.15 : u > 0.85 ? (1 - u) / 0.15 + 0.35 : 1
  pinTo(ctx, part, [tx, ty, tz], w > 1 ? 1 : w, len)
}
/** Root-pin gains, kept separate and much softer than a limb's: the pelvis
 *  is being guided along the get-up's PATH. The cap has to be able to carry
 *  real load, because the muscles cannot: Rapier's motors here are
 *  ACCELERATION-based (mass-independent by design — that is what lets one
 *  gain per region work across a 25 kg torso and a 1.2 kg foot), so a joint
 *  will happily track a pose in free space and then fail completely to press
 *  a body off the floor. Measured: with the hands pinned down and the elbow
 *  commanded to extend, it sat at its 2.6 rad flexion limit for the entire
 *  sequence — the press simply never happened.
 *
 *  So the root pin carries the body, and the honest description of that is a
 *  cheat — the same one `ragdoll.md` §4.3 already declares around balance.
 *  What makes it a better cheat than the hoist it replaces is the PATH: up,
 *  back over the feet, then up, with the weight tapering off at the end so
 *  the legs finish. The old hoist pushed a horizontal body straight upward. */
const ROOT_ACCEL_CAP = 34
/** How far ahead/behind the anchor a rise ever reaches (hands 0.62, steps to
 *  ~0.5, root ±0.34) — the clearance probes look this far. */
export const GETUP_ROOM = 0.9
/** Kept between a clamped reach and the wall face — a palm's depth. */
export const GETUP_WALL_PAD = 0.12
const ROOT_K = 42
const ROOT_C = 11
/** Rapier's world gravity — the feed-forward support has to cancel it. */
const GRAVITY = 9.81
/** How the carried weight splits pelvis / torso. */
const ROOT_SHARE = 0.62

/**
 * Place this moment's pins.
 *
 * Everything is relative to the ANCHOR — a floor point latched once when the
 * clip starts, and re-latched between the entry and the exit because by then
 * the body is somewhere else.
 *
 * WHERE the anchor sits is the clip's call, and the two answers are genuinely
 * different motions. `feet` for the routes where the feet stay put and the
 * HIPS travel over them — getting up from prone, a person's feet do not move.
 * `pelvis` for the routes where the body folds around its own hips and draws
 * the feet IN — a sit-up moves the feet and leaves the seat.
 *
 * The first cut anchored everything at the centre of mass and dragged the
 * feet 0.86 m forward to meet the body, which is both wrong and the reason
 * they skated.
 */
export function applyPins(
  ctx: Ctx, s: Sampled, anchor: V3, floorY: number, bodyMass: number, len = 1,
  clearF = 99, clearB = 99,
): V3 | null {
  const { fwd, right } = groundFrame(ctx)
  // Room-aware reach (see BehaviorState.clearF): every distance the clip
  // asks for ALONG the frame is clamped into the space that actually exists.
  // Open field both clearances are 99 and every clamp is the identity, so
  // nothing that was measured before moves.
  const fitF = (x: number): number => Math.min(clearF, Math.max(-clearB, x))
  // A hand is REACHING or PLANTED, and the difference is `grip` — the same
  // two-state rule the feet have had since the first cut, finally applied to
  // the other two limbs that touch the floor.
  //
  // Reaching: pinned to the target, which moves between keys. Planted: pinned
  // to WHERE IT ALREADY IS, which reduces the controller to pure damping.
  //
  // Honestly: this is a correctness change with NO measured effect. Floor-
  // contact travel for a forearm is 0.206 m with it and 0.209 m without, and
  // most of that is not sliding at all — `foreArmL/R` is the forearm's
  // CENTRE, which necessarily travels ~0.15 m as the elbow extends through a
  // press-up even with the palm perfectly still. It is kept because
  // commanding a limb the clip says is planted toward a target that moves is
  // wrong on its face, and because it is what makes `grip` mean something at
  // runtime rather than being decoration.
  const hy = floorY + HAND_H * len
  const reach = (part: string, side: number, weight: number, planted: boolean): void => {
    if (weight <= 0) return
    if (planted) {
      const p0 = ctx.part(part).position()
      pinTo(ctx, part, [p0[0], hy, p0[2]], weight, len)
      return
    }
    const hf = fitF(s.handFwd)
    const hx = anchor[0] + fwd[0] * hf
    const hz = anchor[2] + fwd[2] * hf
    pinTo(ctx, part, [hx + right[0] * side * s.handWide, hy, hz + right[2] * side * s.handWide], weight, len)
  }
  reach('foreArmL', -1, s.handL, (s.grip & Grip.HAND_L) !== 0)
  reach('foreArmR', 1, s.handR, (s.grip & Grip.HAND_R) !== 0)
  // A foot is either PLANTED — full grip, no pin, the body travels over it —
  // or SWINGING: lifted clear of the floor along an arc, pinned to where it
  // is going, and slippery so it cannot catch. There is no third state.
  //
  // Dragging a grounded foot toward a target was the single worst thing in
  // the first cut: measured 1.15 m of skating across the floor in one get-up.
  // Feet slide or they don't, and the eye is merciless about it.
  // Steps stay UNCLAMPED: the swing path interpolates from where the foot
  // physically IS (atFrom), and clamping that origin yanks the foot to the
  // anchor (measured, clearB 0 collapsed a −0.45 start to 0). The fight worth
  // clamping was always the hands/chest/root at wall height.
  step(ctx, 'footL', s.lead, anchor, fwd, right, -STANCE_HALF * len, floorY, len)
  step(ctx, 'footR', s.trail, anchor, fwd, right, STANCE_HALF * len, floorY, len)
  let rootTarget: V3 | null = null
  if (s.root > 0) {
    const b = ctx.part('pelvis')
    const p0 = b.position()
    const v = b.velocity()
    const rf = fitF(s.rootFwd)
    const tx = anchor[0] + fwd[0] * rf
    const ty = floorY + s.rootUp
    const tz = anchor[2] + fwd[2] * rf
    rootTarget = [tx, ty, tz]
    // A spring alone cannot do this. At a 0.7 m error the pelvis's own
    // spring asked for 30 m/s², which on 15 kg is 450 N against a 765 N body
    // — measured, the pelvis rose to 0.55 m and sagged back. So the support
    // is FED FORWARD: the key names a fraction of total body weight to carry,
    // and the spring only has to steer. That separation is also what lets the
    // weight taper to nothing at the end without the path falling apart.
    const hold = bodyMass * GRAVITY * s.root
    // Same 1/len law as the limb pins, and for the same reason. `hold` above
    // needs no scaling: it is already mass × g, and the mass is MEASURED off
    // the (scaled) parts.
    const rk = ROOT_K / len
    const rc = ROOT_C / len
    const rcap = ROOT_ACCEL_CAP // invariant, see pinTo
    let ax = (tx - p0[0]) * rk - v[0] * rc
    let ay = (ty - p0[1]) * rk - v[1] * rc
    let az = (tz - p0[2]) * rk - v[2] * rc
    const mag = Math.sqrt(ax * ax + ay * ay + az * az)
    if (mag > rcap) {
      const k = rcap / mag
      ax *= k
      ay *= k
      az *= k
    }
    const m = b.mass()
    const k = m * s.root * DT
    b.applyImpulse([ax * k, (ay * m * s.root + hold * ROOT_SHARE) * DT, az * k])
    // …and a share on the torso. Hanging a whole body off its pelvis alone
    // leaves it draped like a wet towel; TABS's shipped "standing handler"
    // puts its marionette strings on the torso and head for the same reason.
    // …and a share on the torso — in all THREE axes. Hanging a whole body off
    // its pelvis alone leaves it draped like a wet towel; TABS's shipped
    // "standing handler" puts its marionette strings on the torso and head
    // for the same reason. The horizontal half is what lets a clip say "lean
    // forward over your knees now" and have it mean something.
    const t = ctx.part('torso')
    const tv = t.velocity()
    const tp = t.position()
    const cf = fitF(s.rootFwd + s.chestFwd)
    const tm = t.mass()
    const cw = tm * s.root * DT
    t.applyImpulse([
      ((anchor[0] + fwd[0] * cf - tp[0]) * ROOT_K - tv[0] * ROOT_C) * cw,
      ((floorY + s.rootUp + s.chestUp - tp[1]) * ROOT_K - tv[1] * ROOT_C) * cw
        + hold * (1 - ROOT_SHARE) * DT,
      ((anchor[2] + fwd[2] * cf - tp[2]) * ROOT_K - tv[2] * ROOT_C) * cw,
    ])
  }
  return rootTarget
}
