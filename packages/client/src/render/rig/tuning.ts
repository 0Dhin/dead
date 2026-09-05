/**
 * Rig tuning — the render-feel constants, pose tables, and small pure helpers
 * the procedural biped is built from. Pure data + math: no THREE, no state,
 * safe to tweak (feel-test in the running playground; the golden digests pin
 * the defaults). The driver that reads these lives in `../rig.ts`; the
 * per-instance mutable state is in `./types.ts`.
 */

import { smoothstep, type V3 } from '@schizo/engine'

export type Euler3 = { x: number; y: number; z: number }

// --- Biped gait tuning (render feel — safe to tweak).
// Sign conventions (character faces -Z): +X pitch swings a hanging limb
// (thigh/arm) FORWARD — but tips an UPWARD bone (belly/chest/head) BACKWARD,
// it's the same rotation seen from the other end. Forward torso lean is
// NEGATIVE x. Knee bend is NEGATIVE shin pitch; +Z roll leans LEFT.
export const WALK_REF = 2.5 // speed of a relaxed walk
export const RUN_REF = 7 // speed at which the gait reaches full run
export const SPRINT_REF = 11 // …and full sprint (matches player SPRINT_SPEED) — sprintFrac drives the extra punch
export const STRIDE_WALK = 1.5 // meters per full gait cycle at walk (2 steps, 1.75m adult)
export const STRIDE_RUN = 3.2 // …and at full run (~180 steps/min cadence)
export const SWING_MAX = 0.95 // thigh swing amplitude at full run (rad)
export const KNEE_BASE = 0.08 // resting knee softness
export const KNEE_SWING = 1.05 // knee bend while the leg swings through
export const KNEE_PHASE = 0.55 // knee bend leads the thigh swing (rad)
export const FOOT_LEVEL = 0.75 // how strongly feet counter thigh+shin to stay level
export const TOE_OFF = 0.5 // plantar flex at push-off
export const HEEL_UP = 0.35 // toes-up at heel strike
export const ARM_SWING = 0.75 // upper-arm swing vs leg swing, counter-phased
// Self-intersection guards: bones have no collision, so the driver clamps.
// (+Z roll moves a hanging limb toward +X, the character's RIGHT.)
export const ARM_SPLAY = 0.1 // arms hang slightly OUT (L: -z, R: +z) — clear of the chest
export const MIDLINE_HAND = 0.05 // hands never cross the body midline (chest space)
/** …except a hand on a MOUNTED weapon, which is authored rather than derived
 *  and genuinely crosses: a bladed long-gun stance turns the chest 40° off the
 *  target, which puts a rifle seated on the right shoulder LEFT of the chest's
 *  own midline. Measured with the free-hand guard still applied, it shoved the
 *  whole weapon 15 cm outboard of its pocket. Still bounded — the hand may
 *  cross the centreline, not leave by the far side. */
export const MIDLINE_HAND_MOUNTED = -0.14
// A dynamic body this heavy counts as a WALL for the stagger's brace/touch
// (hands on the bonnet, palm on the door). Between the heaviest carryable
// prop (30 kg) and the lightest vehicle (~800): a shove from a crate stays a
// stumble; a shove from a truck gets hands on it.
export const BRACE_VEHICLE_MASS = 300
// Near guard for an arm's two-bone solve: a hand target closer than this to the
// shoulder is clamped out, because the solve is ill-conditioned as d → 0. Named
// because FOUR arm passes need it and an unnamed 0.15 in each is exactly how the
// legs got body-scaled (`0.2 * inst.body.leg`) while the arms did not. Multiply
// by `inst.body.arm` at every site — it is a length on a limb (ADR 0007).
export const ARM_MIN_D = 0.15
export const MIDLINE_FOOT = 0.06 // feet never cross the body midline (pelvis space)
export const ELBOW_BASE = 0.3 // relaxed elbow bend
export const ELBOW_RUN = 0.85 // extra carry at full run
export const PELVIS_YAW = 0.1 // pelvis rotates toward the leading leg
export const PELVIS_ROLL = 0.07 // weight shift over the stance leg
export const TORSO_COUNTER = 1.1 // shoulders counter-rotate vs pelvis (fraction)
export const HEAD_STABLE = 0.6 // head cancels this fraction of torso motion
export const BOB = 0.045 // pelvis bob amplitude at full swing (m)
export const LEAN = 0.26 // forward torso lean at full run (rad)
export const BANK = 0.09 // body roll into turns (rad per rad/s of yaw rate)
/** The SMOOTHED ROOT PATH (docs/animation.md; KIMODO's representation uses "a
 *  smoothed root that emulates paths drawn in practical animation tools").
 *
 *  Banking off `yawRate` alone LAGS: that value is eased at dt·10, so the body
 *  starts rolling after the turn has already happened. A person commits weight
 *  into a curve BEFORE the heading change finishes — the lean is what makes
 *  the turn, not a reaction to it.
 *
 *  So the rig keeps a slow EMA of the travel direction, and the angle between
 *  the LIVE heading and that smoothed path is a lead indicator: it moves the
 *  instant the curve starts, while the eased yaw rate is still catching up.
 *  4/s ≈ 250 ms of memory — long enough to lag a turn, short enough that a
 *  corridor of straight running collapses it back to zero. */
export const PATH_SMOOTH = 4
/** Below this the travel direction is noise, not a path (m/s). */
export const PATH_MIN_SPEED = 0.6
/** cos of the heading-vs-path angle past which a step is a REVERSAL and the
 *  path is let shrink through zero instead of being renormalised (see the
 *  driver). −0.2 is ~100°: a right-angle corner (cos 0) still rotates, and a
 *  hard cut or a turn straight round commits at the crossing. */
export const PATH_REVERSE_COS = -0.2
/** …and only at a real pace. A body bumping off a wall at walking speed
 *  reverses for a tick too, and that is a stumble the path should hold
 *  through, not a commit — it is also what keeps the hang scenario's run-up
 *  into its crate byte-identical. */
export const PATH_REVERSE_SPEED = 2.5
/** Roll per radian of lead. Deliberately under the reactive term: this is
 *  anticipation, not a second bank. */
export const BANK_LEAD = 0.22
export const GROUND_RAY = 1.35 // grounded probe length from the body center (bottom at 0.875)
export const GROUNDED_DIST = 1.05 // …counts as grounded within this
/**
 * …and how far an AIRBORNE body looks instead (body heights).
 *
 * Long enough to brace at the speeds a long fall reaches: 9 body heights is
 * 15.75 m, which at the 28 m/s of a 60 m drop is 0.56 s of warning — enough for
 * a 0.45 s anticipation to play out rather than being clipped by the probe's
 * own reach, which 7 heights (0.43 s) was. Short enough to stay cheap: it is the same ray the ground probe already casts every posed
 * frame, only extended while there is nothing under the feet, and a raycast
 * returns its first hit — so `grounded` is bit-identical either way.
 */
export const FALL_RAY = 9
export const HOVER_VY = 1.5 // airborne with |vy| below this long enough = flying
export const HOVER_AFTER = 0.45 // long enough that a held jump's apex hang can't trigger it
// --- Landing absorb. A two-phase envelope (fast compress → eased recover with
// a small spring rebound) whose DEPTH scales with impact severity: a flat jump
// lands light (a knee dip), a big drop lands hard (deep knee + hip fold +
// forward lean + a hand plant). The compress TIMING is ~fixed regardless of
// height (biomechanics: peak impact ~50ms after contact); only the depth grows.
export const SOFT_VY = 4 // |vy| at/below this barely absorbs (a light step-down)
export const HARD_VY = 11 // |vy| at/above this is a full-severity crash-absorb
export const LAND_COMPRESS = 0.06 // s to reach the deepest absorb (roughly fixed)
export const LAND_RECOVER = 0.4 // s to settle back out (heavier read = slower)
export const LAND_OVERSHOOT = 0.14 // spring rebound past neutral on recover (0..1)
export const LAND_DIP = 0.12 // pelvis dip at a MID landing (m) — the knee absorb
export const LAND_DIP_HARD = 0.16 // extra pelvis dip added at full severity (m)
export const LAND_LEAN_HARD = 0.5 // forward torso fold at a hard land (rad, ×sev)
export const LAND_PELVIS_PITCH = 0.22 // hip hinge (pelvis tips forward) hard land (rad)
export const LAND_HAND_SEV = 0.6 // severity above which a hand plants on the ground
export const LAND_HAND_FWD = 0.42 // hand-plant probe: meters forward of the pelvis
export const LAND_HAND_SIDE = 0.18 // …and to the plant (right) side
export const EASE_TAU = 14 // 1/s — pose blending speed between states (the first-order ease this rig used until ADR 0110; kept as the reference the spring below is matched to)
// --- The write-out SPRING (ADR 0110): every bone tracks its target through a
// damped spring rather than a first-order ease, so a change of state carries
// the limb's velocity through it instead of reversing it on the frame. The
// natural frequency is matched to the old ease's settle (τ 14 → 95 % in
// ~0.21 s; a critically damped spring settles the same in 4.7/ω), so
// everything tuned by eye lands where it did — what changes is the SHAPE of
// every transition: an S-curve start, and follow-through on the limbs.
export const EASE_OMEGA = 22 // 1/s — natural frequency of the write-out spring
export const EASE_ZETA_CORE = 1.0 // damping on the trunk and head: critical — a spine that overshoots reads as wobble
export const EASE_ZETA_LIMB = 0.82 // …and on the arms and legs: a touch under critical, ~1.5 % of overshoot, the follow-through a swung limb has
export const EASE_AIR_SCALE = 1.6 // ω scales up airborne, as the ease did (×2.2) — launch → tuck → reach read as beats, not mush; less than before because the spring already carries momentum through them

/** Landing absorb envelope: seconds since touchdown → absorb weight. A fast
 *  compress to 1, then an eased recover to 0 with a small spring rebound (dips
 *  slightly below 0 = a pop back up past neutral — nothing stops instantly).
 *  Multiply by severity for depth. Zero once the recover completes. */
export const landAbsorb = (clock: number): number => {
  if (clock < 0 || clock >= LAND_COMPRESS + LAND_RECOVER) return 0
  if (clock < LAND_COMPRESS) return smoothstep(clock / LAND_COMPRESS) // squash in
  const r = (clock - LAND_COMPRESS) / LAND_RECOVER // 0..1 across the recover
  // Two beats: deepest → a spring pop past neutral (−overshoot) → settle to 0.
  if (r < 0.6) return 1 - (1 + LAND_OVERSHOOT) * smoothstep(r / 0.6)
  return -LAND_OVERSHOOT * (1 - smoothstep((r - 0.6) / 0.4))
}

// --- Foot-plant IK: feet are WORLD-LOCKED during stance (zero slide by
// construction), swing arcs to a raycast-predicted landing (slopes, crates),
// two-bone IK bends the knee to reach, the pelvis drops when a leg runs out
// of reach, and idle steps-when-needed (turn in place = actual steps).
export const STANCE_WALK = 0.6 // stance fraction of the gait cycle at a walk
export const STANCE_RUN = 0.34 // …at a run (shorter contact, airborne gaps)
// Ankle height above the sole (0.039H). Scaled by the body's LEG factor at the
// use site, and it HAS to be: the authored anatomy reaches this target with
// about a millimetre of margin — a 0.927 m hip over a 0.860 m leg chain needs
// 0.859 — so a body whose legs grew while this did not simply cannot reach the
// floor. The two-bone IK clamps and the foot hangs in the air. Measured before
// the fix: a 1.8× character's leg fell 5.3 cm short and it floated visibly.
export const ANKLE_H = 0.068
export const CLEARANCE = 0.05 // base swing-arc foot clearance (m)
export const PLANT_RAY = 1.6 // ground probe below the hip for plants
/** 1/s the standing idle settles onto its held weight shift after a stop. A body
 *  that has just stopped is square; it takes about half a second to lounge
 *  onto a hip. Entered at full shift the pelvis jumped 55 mm on the frame the
 *  gait let go (ADR 0112). */
export const STANCE_IN_EASE = 4
export const IDLE_STEP_DIST = 0.26 // planted foot this far from home → take a step
export const IDLE_STEP_TIME = 0.24 // idle repositioning step duration (s)
/** How fast the pelvis TAKES a reach drop a newly planted foot needs, and how
 *  slowly it gives one back once nothing does (ease rates). Taking is the
 *  hurried one: lagging it leaves a leg a few millimetres over-extended for a
 *  frame, while lagging the release only ever leaves the pelvis lower than
 *  anything asked for. */
export const DROP_TAKE = 30
export const DROP_RELEASE = 12
// Foot-plant robustness (these fix the legs "going crazy" near walls/objects and
// while carrying). Each is disabled by setting it out of range: FOOT_MAX_RISE
// huge → never reject a hit; BRACE_LEG_GATE > 1 → never clamp the swing.
export const FOOT_MAX_RISE = 0.5 // m — ignore plant hits this far ABOVE the pawn's
// ground (a carried prop, a wall top, a high ledge) — planting there flings the leg
export const BRACE_LEG_GATE = 0.25 // brace weight above which the swing foot is kept
// forward-of-hip: running into a wall bounces the velocity, which would aim the
// swing BEHIND the hip and kick the leg back — the wall-ahead brace gates it so
// backpedal (no wall ahead) is untouched
// Reach management — the leg is ~0.86m under a ~0.87m hip, so raw plants
// overstretch instantly. Humans fix this with the foot ROCKER (heel-strike
// and toe-off extend the effective leg at both ends of stance) plus a slight
// walking crouch; plants also RELEASE early when they run out of reach.
export const SPREAD_MAX = 0.36 // farthest a plant may lead the hip horizontally
export const WALK_SINK = 0.045 // pelvis lowers while moving (reach headroom)
export const SINK_EASE = 10 // 1/s the sink follows the speed — ~100 ms, so a stop stands the body up over a few frames rather than one (ADR 0112)
// A fast run rides LOWER (deeper stance-knee bend) and drives the swing knee
// HIGHER (foot tucks up in recovery) — scaled by run/sprint so the walk, which
// already reads fine, is untouched. These fight the "legs too straight" look.
export const RUN_SINK = 0.055 // extra pelvis drop at full run (m) — stance knees bend
export const RUN_LIFT = 0.11 // extra swing-foot lift at full run (m) — high-knee drive
export const RUN_TUCK = 0.28 // mid-swing pull of the foot toward the hip — the shin folds (heel to hip), a driven recovery
export const ROCKER_TOE = 0.13 // ankle rise rolling onto the toes in late stance
export const ROCKER_HEEL = 0.03 // small ankle rise at heel strike (toes up)

export const fract = (x: number): number => x - Math.floor(x)

/** Push-off extension pose (static — hoisted out of the per-frame path). */
export const LAUNCH_POSE: Record<string, number> = {
  thighL: -0.5, thighR: -0.42, shinL: -0.08, shinR: -0.08,
  footL: -0.55, footR: -0.55, armL: -1.5, armR: -1.5,
  foreArmL: 0.15, foreArmR: 0.15, belly: -0.04, chest: -0.06,
}

/** The gather the launch COILS through before springing to LAUNCH_POSE — knees
 *  up, arms cocked back-down, a slight fold — so the push-off reads explosive.
 *  Visual only: the jump impulse already fired the same tick (zero latency). */
export const LAUNCH_COIL: Record<string, number> = {
  thighL: 0.72, thighR: 0.72, shinL: -1.15, shinR: -1.15,
  footL: 0.15, footR: 0.15, armL: 0.2, armR: 0.2,
  foreArmL: 0.6, foreArmR: 0.6, belly: -0.03, chest: -0.05,
}
export const LAUNCH_DUR = 0.2 // launch burst duration (s): coil (first ~28%) → spring
export const LAUNCH_LEAD = 0.14 // lead leg extends a hair more than the trail (anti-twin)

// --- Apex: hold a clearer, tucked silhouette through the hang-time the sim
// grants (player APEX_HANG). Exaggerated past physical accuracy — the "float".
export const APEX_VEL = 2.2 // |vy| below which the apex tuck fades in
export const APEX_TUCK = 0.3 // knees pull up / shins fold at the apex (rad)
export const APEX_ARM = 0.28 // arms compose down from the launch throw (rad)
export const APEX_CURL = -0.05 // a slight forward gather in the spine (rad)

// --- Static stance pose tables. applyPose COPIES per bone — targets are
// mutated downstream (overlays, bank), so bones must never share objects.
export type PoseTable = Record<string, Partial<Euler3>>

/** Car/truck driver — upright in the seat: thighs forward into the footwell,
 *  shins down to the pedals, feet angled onto them, hands raised onto the
 *  wheel. Seated gates OFF foot IK and every arm pass, so this table IS the
 *  whole seated look (legs + hands-on-wheel and all). */
export const SEATED_POSE: PoseTable = {
  pelvis: {},
  thighL: { x: 1.2 }, thighR: { x: 1.2 },
  shinL: { x: -0.75 }, shinR: { x: -0.75 },
  footL: { x: -0.2 }, footR: { x: -0.2 },
  armL: { x: 0.9, z: -0.1 }, armR: { x: 0.9, z: 0.1 },
  foreArmL: { x: 0.7 }, foreArmR: { x: 0.7 },
  belly: { x: 0.03 }, chest: { x: 0.04 }, head: {},
}

/** Ledge sit (truck bed, wall edges): butt ON the surface, legs straight out
 *  ahead — no footwell, so the chair pose reads wrong here. Torso leans back
 *  a touch (+x tips upright bones BACK), arms relaxed just off the lap. */
export const LEDGE_SIT: PoseTable = {
  pelvis: {},
  thighL: { x: 1.5 }, thighR: { x: 1.5 },
  shinL: { x: -0.15 }, shinR: { x: -0.15 },
  footL: { x: 0.4 }, footR: { x: 0.4 },
  armL: { x: 0.35, z: -0.15 }, armR: { x: 0.35, z: 0.15 },
  foreArmL: { x: 0.35 }, foreArmR: { x: 0.35 },
  belly: { x: 0.05 }, chest: { x: 0.08 }, head: { x: -0.04 },
}

/**
 * WHEELCHAIR (content/vehicles/wheelchair) — hips forward on the sling, knees
 * up and out onto the footplates, hands down and OUT on the handrims.
 *
 * Neither stock posture fits and the difference is the whole read of the
 * chair. The truck's `chair` puts the shins down into a footwell and the hands
 * up in front on a wheel; `ledge` puts the legs straight out. A wheelchair
 * user sits with the knees HIGHER than a car seat (the footplates are 0.12 m
 * off the ground and 0.44 m forward, so the shin is short and steep), the
 * ankles near 90° on the plates, the torso a touch forward of the backrest —
 * you cannot reach a rim leaning back — and, the tell, the arms hanging DOWN
 * AND OUTBOARD, because the handrims are beside the hips, not in front of the
 * chest.
 *
 * This is the RESTING pose. The push cycle is layered over it by content
 * (`content/pawn/chair-clips.view.ts`) through `PoseClipSource.seated`.
 */
export const WHEELCHAIR_SIT: PoseTable = {
  pelvis: {},
  // Solved rather than eyeballed, from the chair's own numbers: hip on the
  // sling at 0.56 m, ankle on the footplate at (0.14, −0.45) in the chair's
  // frame, thigh 0.42 and shin 0.40. That triangle puts the thigh 1.50 rad off
  // vertical and folds the knee 1.30 — knees ABOVE the seat, which is the
  // wheelchair silhouette and the thing a car-seat pose gets wrong.
  thighL: { x: 1.5, z: -0.06 }, thighR: { x: 1.5, z: 0.06 },
  shinL: { x: -1.3 }, shinR: { x: -1.3 },
  footL: { x: -0.3 }, footR: { x: -0.3 },
  armL: { x: 0.3, z: -0.3 }, armR: { x: 0.3, z: 0.3 },
  foreArmL: { x: 0.45 }, foreArmR: { x: 0.45 },
  belly: { x: 0.06 }, chest: { x: 0.08 }, head: { x: -0.02 },
}

/** The stock posture names. The engine's `SeatDef.posture` is an OPEN string
 *  (it holds no posture knowledge); the client owns the known set here, and an
 *  unrecognized tag falls back to the default sit at the read site. Add a
 *  posture: extend this union, add a table above, add one entry below. */
export type PostureName = 'chair' | 'ledge' | 'wheelchair'

/** Seat posture → the sitting pose table it applies. The rig picks by the
 *  occupied SeatDef's `posture` (default 'chair'). */
export const POSTURE_POSES: Record<PostureName, PoseTable> = {
  chair: SEATED_POSE,
  ledge: LEDGE_SIT,
  wheelchair: WHEELCHAIR_SIT,
}

// --- Ledge climb (mantle) and speed vault. Both moves are DROPPABLE
// (ADR 0005), so their private feel lives beside them — `HANG_POSE`,
// `CLIMB_RISE` and `CLIMB_HAND_RELEASE` in `states/hang.ts`, `VAULT_LAND_SEV`
// in `states/vault.ts`. What is left here is the pair that cannot follow,
// because each is a sim↔render SHARED number with exactly one definition:
// `pawn-coupling.test.ts` pins CLIMB_HANG to the pawn's HANG_DROP and
// VAULT_DUR to its VAULT_TICKS·DT. The pin drops the body and the pose has to
// reach the lip it was dropped at; the scripted vault curve and the vault pose
// have to agree on how long a vault takes. Keep them in sync — or rather, keep
// them pinned, because the test does.
export const CLIMB_HANG = 1.0 // body center below the lip at the hang (≈ HANG_DROP)
export const CLIMB_IN = 0.4 // metres past the lip the climb lands the body (≈ MANTLE_IN) — the stand-up unfolds over this walk (ADR 0112)
export const VAULT_DUR = 0.5 // seconds the vault pose takes to cross (≈ VAULT_TICKS/60)

// --- M2 "the reach": while airborne the gaze (and, near a grabbable ledge, the
// hands) lead toward intent — the Uncharted affordance telegraph. Derived from a
// local render probe that mirrors the hang geometry; no stream, no grab decision.
export const REACH_RANGE = 1.3 // forward probe for a grabbable lip ahead (m)
export const REACH_HEAD = 0.7 // how strongly the gaze turns to the target (0..1)
export const REACH_ARM = -1.45 // arm pitch reaching up toward the lip (rad, up)
export const REACH_ARM_SPLAY = 0.12 // hands spread on the reach (L −z, R +z)
export const REACH_FOREARM = 0.15 // forearm extension on the reach (near-straight)

/** Flight: superman-lite — swept arms, trailing legs, forward intent. */
export const HOVER_POSE: PoseTable = {
  pelvis: {},
  thighL: { x: -0.2 }, thighR: { x: -0.32 },
  shinL: { x: -0.18 }, shinR: { x: -0.1 },
  footL: { x: 0.35 }, footR: { x: 0.35 },
  armL: { x: -0.95, z: -0.28 }, armR: { x: -0.95, z: 0.28 },
  foreArmL: { x: 0.2 }, foreArmR: { x: 0.2 },
  belly: { x: 0.22 }, chest: { x: 0.28 }, head: { x: -0.4 },
}

/**
 * RAGDOLL limp angles (schizo ADR 0027) for the bones the doll does NOT track.
 *
 * In a ragdoll the write-out blend owns every TRACKED bone, and the FK
 * dispatch runs no locomotion pose — so an untracked bone gets no target at
 * all, and the easing loop only walks bones present in the target map. The
 * result was that they held whatever angle the crash interrupted, for the
 * whole tumble (measured 2026-08: a drawn ankle frozen at exactly 10.124°
 * across 280 ticks while its knee swung to 111°).
 *
 * These are the DEAD-WEIGHT angles a slack joint hangs at. Anything the rig
 * has but this table omits eases to 0, which is its rest pose — so the table
 * only needs the joints whose limp pose ISN'T rest. `buildRagdollLimp` skips
 * doll-tracked bones, so adding a doll part automatically retires its entry
 * here (physics takes over) with no edit.
 *
 * Signs follow the house rule: +x on a hanging bone pitches it forward, so a
 * plantarflexed (pointed) ankle is NEGATIVE, and a lolling head is negative
 * on the upward-bone neck.
 */
export const RAGDOLL_LIMP: PoseTable = {
  neck: { x: -0.25 }, // the head lolls off a slack neck
  foreArmL: { x: 0.3 }, foreArmR: { x: 0.3 }, // a dead elbow never locks straight
  footL: { x: -0.4 }, footR: { x: -0.4 }, // ankles point — the corpse-toe read
}

/** The limp target set for one rig: every bone the doll does not track, at
 *  its RAGDOLL_LIMP angle or rest. Bone topology is fixed per rig def, so the
 *  driver builds this ONCE per instance and reuses it (docs/performance.md —
 *  no per-frame allocation in the pose path). */
export const buildRagdollLimp = (
  bones: Record<string, unknown>,
  tracked: Record<string, unknown> | undefined,
): PoseTable => {
  const out: PoseTable = {}
  for (const name of Object.keys(bones)) {
    if (tracked?.[name] !== undefined) continue // physics owns this bone
    out[name] = RAGDOLL_LIMP[name] ?? {}
  }
  return out
}

export function applyPose(t: Record<string, Partial<Euler3>>, table: PoseTable): void {
  for (const k of Object.keys(table)) t[k] = { ...table[k] }
}

// --- Hand poses: x-curl per segment (palm keeps the old whole-hand curl
// slot; thumbs curl inside their splayed base frame). A hand IS its pose —
// these four numbers are the entire vocabulary, blended like any stance.
export interface HandPose {
  palm: number
  index: number
  fingers: number
  thumb: number
}
export const HAND_RELAX: HandPose = { palm: 0.08, index: 0.35, fingers: 0.5, thumb: 0.2 }
export const HAND_OPEN: HandPose = { palm: 0.1, index: 0.06, fingers: 0.08, thumb: 0.12 }
export const HAND_PISTOL: HandPose = { palm: 0, index: 0.12, fingers: 1.32, thumb: 0.65 }
export const HAND_POINT: HandPose = { palm: 0.1, index: 0.04, fingers: 1.25, thumb: 0.55 }

/** First-person: the gun arm renders even while the rig is hidden. */
export const FP_ARM_BONES = new Set(['foreArmR', 'handR', 'indexR', 'fingersR', 'thumbR'])
/** …and the SUPPORT side, which was missing entirely: every two-handed weapon
 *  drew one-handed in first person, the off arm simply absent from a pose built
 *  around both hands being on the gun.
 *
 *  Its own set because it is CONDITIONAL, and the condition is not optional. A
 *  free off hand belongs to a body the first-person camera is standing inside,
 *  so it hangs somewhere around the lens — drawn unconditionally, the pistol's
 *  one-handed ready pose put a hand 3 mm from the near plane. It draws only
 *  while it is actually on the weapon.
 *
 *  Forearms and hands only, both sides: an upper arm starts at a shoulder that
 *  is behind the camera. */
export const FP_SUPPORT_BONES = new Set(['foreArmL', 'handL', 'indexL', 'fingersL', 'thumbL'])

/** Arm bones the standing-doll blend must treat as ONE unit. Busy arms (a
 *  wielded gun, a carried prop) sit the blend out so the grip survives a hit
 *  — and the whole chain has to sit out together. Blending a forearm toward
 *  the doll while its upper arm stays on the IK solution tears the arm open
 *  at the elbow, which is exactly what happened the moment forearms became
 *  doll parts and this list still only named `armL`/`armR`. */
export const DOLL_ARM_BONES = new Set(['armL', 'armR', 'foreArmL', 'foreArmR'])


/** Wrist cone: how far the conformed palm may rotate off the forearm. */
export const WRIST_MAX = 1.5
/** Wrist cone while conforming to a WEAPON GRIP (ADR 0014). A hand on a
 *  grip articulates far past a flat wall-plant, and the gun now draws glued
 *  to the hand — so whatever this clamp bleeds rotates the GUN, not just
 *  the wrist: the aimed rifle measured 40–57° of skyward muzzle under
 *  WRIST_MAX. Wide, not infinite — a transition frame with a genuinely
 *  impossible chain still gets bounded instead of spinning the hand. */
export const GRIP_WRIST_MAX = 2.4
/** How far INWARD the lead arm may roll once a weapon is MOUNTED. The free
 *  bound is -0.3, which is right for an arm that hangs and reaches forward and
 *  wrong for one holding a bladed long gun: that stance turns the chest 40° off
 *  the target, so a rifle on the right shoulder sits LEFT of the chest midline
 *  and the firing arm has to roll -0.62 rad to follow it. Clamped at -0.3 the
 *  chain simply stopped 15 cm short — and since the drawn gun rides the drawn
 *  hand (ADR 0014), it took the whole rifle outboard with it, back out of the
 *  pocket the mount had just put it in. The support arm has had its own wide
 *  bound (2.1) for the same reason, in the other direction. */
export const GRIP_ROLL_MIN_MOUNTED = -1.1

/** Palm pivot: the grip/plant contact sits this far off the wrist joint, in the
 *  hand's local frame — the fleshy palm center (a small lift +y, slight reach
 *  +z), not the wrist bone. Every hand anchor (wield / hang / vault / plant /
 *  wall-run) offsets its target by it, quaternion-rotated into world. One knob:
 *  nudge the whole grip here, not at six call sites. */
export const PALM_PIVOT_OFFSET: V3 = [0, 0.0425, 0.025]

// --- Aim stance: what the body does when a wielded weapon comes up. The blade
// is the load-bearing one and a weapon may override it (`WieldMount.blade`) —
// a pistol pushes out square and opens the gun shoulder into the target, a
// long gun leads with the SUPPORT shoulder or the off hand cannot reach the
// forend at all. These are the DEFAULTS, which is to say the pistol's.
// --- POINT-SHOOTING, the stance. Hip fire had none: the aim overlay keys on
// `aimBlend`, which is 0 by definition when the trigger is down and the sights
// are not up, so the body stood square and slack behind a weapon at its waist.
//
// What it should read as is COMMITMENT — a shooter who cannot use the sights
// leans into the weapon, squares to the target and drops the head over the
// barrel. Smaller than the aimed stance in every term, because that is the
// difference between shooting from the hip and shooting properly.
export const POINT_LEAN = 0.13 // chest tips FORWARD into the weapon (rad)
export const POINT_BELLY = 0.45 // …the belly's share of it
export const POINT_HEAD = 0.1 // head comes down over the barrel
export const POINT_BLADE = 0.12 // a small square-up, a third of the aimed blade
export const AIM_BLADE = 0.3 // total torso yaw (rad), + = firing shoulder toward the target
export const AIM_BLADE_BELLY = 0.1 // …the belly's share of it
export const AIM_BLADE_CHEST = 0.2 // …and the chest's (one hinge reads stiff, two read alive)
export const AIM_HEAD_YAW = 0.26 // head counter-yaw at AIM_BLADE — it stays on the target
export const AIM_TORSO_PITCH = 0.2 // chest pitch per rad of aim pitch UP — the socket rides toward the line
export const AIM_TORSO_PITCH_DOWN = 0.42 // …and per rad of aim pitch DOWN: measured off the bank's pistolAimDown, the chest folds 23° for a 25° aim down where pistolAimUp leans back 8° for 45° up — a body leans INTO a downward shot (ADR 0113)
// --- Weapon inertia. A mounted weapon that tracks the look exactly reads as
// painted on the camera; a real one trails a turn and settles into it. The lag
// is an EASE on the replicated aim direction, and the weapon rotates about its
// own seat — the stock stays in the shoulder and the muzzle swings, which is
// what a pinned butt makes happen. Derived on every replica, nothing streamed.
// --- The raise, as a spring. A weapon eased into the shoulder arrives and
// stops — the read of something weightless. These give it one overshoot and a
// settle: simulated at the fixed step, ~5.7% past the seat at 0.25 s and back
// inside half a percent by 0.52. Snappier than the 10/s ease it replaces (which
// was still at 92% when this peaks), which is also what a gun coming up wants.
//
// The ceiling is a BACKSTOP, not a target: the seat lerp EXTRAPOLATES past the
// pocket at weights over 1 — that IS the effect — and an unbounded spring would
// drive the buttplate through the far shoulder on a frame where dt spiked.
export const MOUNT_SPRING = 300 // 1/s² — stiffness of the raise
export const MOUNT_DAMP = 18 // 1/s — …and its damping
export const MOUNT_OVERSHOOT_MAX = 1.1
/** How fast the drawn body answers the weapon's replicated RELOAD flag (1/s).
 *  Matched to the guns' own `RELOAD_EASE` (8 ticks ≈ 0.13 s to full), so the
 *  body and the weapon swing on the same clock. */
export const RELOAD_BLEND_EASE = 18
/** …and how fast it comes back OUT of one (1/s). Slower on purpose: the hand
 *  travels from the magwell back to the grip, which is a reach, where letting
 *  go is a release. Symmetric easing made the return read as a snap. */
export const RELOAD_RETURN_EASE = 9
/**
 * How fast the drawn body answers a weapon's replicated SWING flag (1/s, both
 * directions — ADR 0074).
 *
 * Faster than either reload ease, and the light attack's own measurement is
 * why: it strikes 0.23 s after the swing begins (`VRM|SwordRegularA`, p 0.54 of
 * 0.42 s), so a body that took the reload's 0.13 s to commit would still be
 * arriving when the blade landed. At 26 the weight is past 0.9 in 0.09 s — the
 * torso is turning before the arc opens, which is the order it happens in.
 *
 * Symmetric, unlike the reload: letting go and reaching back are two different
 * movements, but a swing is simply on or off, and what softens its exit is the
 * clip's own recovery rather than the weight.
 */
export const SWING_BLEND_EASE = 26
// --- First-person viewmodel sway (ADR 0025 addendum). The FP gun is glued
// to the camera, so without this it is the one thing in view with NO inertia
// at all — a decal on the lens. A turn drags it a few cm behind (and rolls it
// a few degrees into the turn), walking floats it on a small figure-8, and
// aiming calms most of it. Camera-space metres/radians; the drawn arms
// follow the gun for free (they solve to wherever the grip is).
export const VM_LAG_EASE = 10 // 1/s — how fast the lag chases the turn rate
export const VM_LAG_YAW = 0.012 // m of sideways trail per rad/s of yaw
export const VM_LAG_PITCH = 0.009 // m of vertical trail per rad/s of pitch
export const VM_LAG_MAX = 0.04 // m cap — a whipped 180 must not yank the gun offscreen
export const VM_ROT_LAG = 0.05 // rad of counter-rotation per rad/s of turn…
export const VM_ROT_MAX = 0.1 // …capped
export const VM_PITCH_RATE_MAX = 10 // rad/s — clamps the stale-frame spike on FP entry
export const VM_BOB_WALK = 0.007 // m of figure-8 at full run
export const VM_BOB_IDLE = 0.0016 // m of breathing at a standstill
export const VM_BOB_RATE = 1.9 // clock rad/s at rest…
export const VM_BOB_RATE_SPEED = 0.85 // …plus per m/s of ground speed
export const VM_AIM_CALM = 0.7 // fraction of all of it ADS removes

export const MOUNT_LAG_EASE = 9 // 1/s — how fast the weapon catches the look up
export const MOUNT_LAG_GAIN = 0.55 // fraction of the miss the muzzle actually wears
export const MOUNT_LAG_MAX = 0.16 // rad — hard cap; a whipped 180 must not spin the gun
/** Seat blend floor: a mounted weapon travels to its pocket over the aim
 *  raise, and below this the seat is not worth computing — the sim pin already
 *  puts an un-raised weapon where it belongs (that is the hip carry, which was
 *  never the broken half). */
/**
 * How far `WieldMount.follow` may carry the drawn weapon off its sim pin (m).
 *
 * A bound, not a taste. The drawn gun and the pin are allowed to part company —
 * ADR 0014 built that on purpose and publishes the delta so the flash and the
 * tracer stay on the weapon you can see — but the BULLET still leaves the sim
 * muzzle, so a large divergence is a shot starting somewhere the player's gun
 * is not. Uncapped, the follow reached 21 cm crouch-walking, which is the same
 * number the fake-swivel bug produced and for the same reason: the drawn body
 * had gone somewhere the capsule could not.
 *
 * Capped, the correction takes the whole of a stand and a walk (1–11 cm of
 * drawn-vs-rest offset) and saturates in a deep crouch-walk, where the weapon's
 * own crouched anchor is doing the bulk of the work anyway.
 */
export const MOUNT_FOLLOW_MAX = 0.08
export const MOUNT_MIN_W = 0.02

// --- Environmental wall avoidance (the Uncharted / AC move): lateral probes
// find static walls beside the character and the WHOLE body skirts them — the
// torso leans and blades AWAY, the hips roll weight onto the far leg, the head
// keeps a wary eye, and a free hand wards/braces on the surface. Proximity-
// driven, so the body reacts even while the hands are busy (wielding). Purely
// derived (probes + IK per replica, zero netcode) — every replica avoids the
// same wall for free, the same trick as the foot plants.
export const TOUCH_ENGAGE = 0.72 // wall distance that starts avoidance (m, from center)
export const TOUCH_RELEASE = 0.9 // …the wider band that keeps one alive (hysteresis)
export const TOUCH_RAY = 1.0
export const TOUCH_MAX_SPEED = 8.5 // a run (7) still reacts; a sprint (11) straightens up
export const TOUCH_EASE = 5 // hand-ward engage/disengage weight (1/s) — casual, not snappy
export const TOUCH_AVOID_EASE = 6 // body-avoid engage/disengage weight (1/s) — a hair snappier
export const TOUCH_FOLLOW = 8 // contact point trail speed (1/s) — the drag sells the hand
export const TOUCH_LEAD = 0.12 // seconds of travel the touch leads the body
export const TOUCH_WALL_NY = 0.4 // |normal.y| below this counts as a wall — also
// the wallrun's palm probe, one of the few driver numbers a move borrows (moves.ts)

// Whole-body avoid magnitudes — scaled by the eased avoid weight. Kept modest so
// the body SKIRTS, not moonwalks, past every wall. Sign convention: +z rolls an
// upright bone LEFT, +y yaws it LEFT — so a wall on the RIGHT is avoided LEFT.
export const TOUCH_LEAN_AWAY = 0.14 // torso ROLL away from the wall at full weight (rad ~8°)
export const TOUCH_BELLY_SHARE = 0.4 // belly takes 40% of the torso lean/blade, chest the rest
export const TOUCH_BLADE = 0.1 // torso YAW that eases the near shoulder back off the wall (rad)
export const TOUCH_HIP_ROLL = 0.07 // pelvis rolls weight onto the FAR leg — the skirt (rad)
export const TOUCH_LOOK = 0.14 // sustained head yaw — a wary eye toward the skirted wall (rad)
export const TOUCH_GLANCE = 0.18 // extra head yaw on first noticing the wall (rad, transient)

// --- Frontal wall brace (walking / running straight into a wall): a FORWARD
// probe finds a wall dead ahead with no reachable lip (the pawn isn't climbing —
// low obstacles auto-vault, grabbable tops auto-grab), and the free hand(s)
// plant flat on it while the torso pulls up; a run into it adds a brief absorb.
// The forward sibling of the lateral avoid — derived (probe + IK), zero netcode.
export const BRACE_RAY = 1.1 // forward probe length (m, from body center)
export const BRACE_ENGAGE = 0.62 // wall distance ahead that starts a brace (m)
export const BRACE_RELEASE = 0.8 // …the wider band that keeps one alive (hysteresis)
export const BRACE_NEAR = 0.42 // distance at which the brace is full — ≈ pressed against it
export const BRACE_EASE = 7 // engage/disengage weight (1/s) — hands come up promptly
export const BRACE_FOLLOW = 12 // contact-point trail speed (1/s)
export const BRACE_PROBE_H = 0.5 // probe + plant height above body center — chest/shoulder
export const BRACE_CROUCH_DROP = 0.125 // hands plant this much LOWER at full crouch, ON TOP of
// the ~0.28m the body center (the probe origin) already sinks with the crouch collider — so a
// crouched brace still reaches the wall at chest height, not up in the air
export const BRACE_CROUCH_RELAX = 0.7 // fraction the torso pull-up relaxes at full crouch — a
// crouched brace stays folded instead of standing up off the wall
export const BRACE_HAND_SPREAD = 0.22 // half-distance between the two braced palms (m)
export const BRACE_TORSO_BACK = 0.1 // chest pitch back OFF the wall at full brace (rad)
export const BRACE_LOOK = 0.08 // head tuck toward the wall / the planting hands (rad)
export const BRACE_HIT_SPEED = 4.0 // approach speed above which a sudden stall is a slam (m/s)
export const BRACE_HIT_DROP = 2.5 // one-frame fwd-speed drop that triggers the slam (m/s)
export const BRACE_HIT_FOLD = 0.32 // forward torso jackknife on a running slam (rad)
export const BRACE_HIT_DECAY = 0.45 // slam-absorb decay time (s)

/**
 * Stance-dependent gait parameters. The gait machinery (phase, plants,
 * rocker, arm counter-swing) is stance-agnostic; a stance changes HOW it
 * moves through these numbers. Crouch-walk etc. are parameter sets, not
 * new animations — blend tunings, not code paths.
 */
export interface GaitTuning {
  /** Limb swing amplitude multiplier (thighs, arms, bob inherit). */
  swingScale: number
  /** Gait cycle length multiplier. */
  strideScale: number
  /** Resting knee softness. */
  kneeBase: number
  /** Forward torso lean: floor + extra at full run. */
  leanBase: number
  leanRun: number
}

// Distinct gaits blended by speed: a relaxed walk vs a driving run. The base
// swing/stride already scale with speed; these shape the ENDS — a walk with
// shorter, softer steps and an upright carriage, a run with longer strides,
// a touch more knee, and a stronger forward lean.
export const GAIT_WALK: GaitTuning = {
  swingScale: 0.85,
  strideScale: 0.9,
  kneeBase: KNEE_BASE,
  leanBase: 0.03,
  leanRun: LEAN,
}
export const GAIT_RUN: GaitTuning = {
  swingScale: 1.05,
  strideScale: 1.08,
  kneeBase: KNEE_BASE + 0.02,
  leanBase: 0.07,
  leanRun: LEAN,
}

// --- Velocity stability: the rig derives velocity from the tick-to-tick position
// delta, which WOBBLES (magnitude + direction) when the pawn presses/slides on a
// wall — physics stick-slip. That wobble spikes the momentum lean and flips the
// gait/lean direction, so strafing into a wall can snap the body a direction and
// back. A short EMA on the horizontal velocity + a clamp on the felt-acceleration
// spike absorb it. TO DISABLE (roll back the fix without reverting): set
// VEL_SMOOTH to a huge value (→ raw velocity) and VEL_ACCEL_CLAMP likewise.
export const VEL_SMOOTH = 22 // 1/s — EMA rate for the derived horizontal velocity (~45ms)
export const VEL_ACCEL_CLAMP = 40 // m/s² — cap on the felt-acceleration spike into the lean

// --- Momentum & weight: the rig leans INTO acceleration and rocks BACK with a
// brief settle on a hard stop, so starts/stops carry weight instead of snapping.
export const ACCEL_EASE = 6 // 1/s — how fast the felt acceleration tracks the real one
export const ACCEL_LEAN = 0.014 // torso lean per m/s² of felt accel (rad)
export const ACCEL_LEAN_MAX = 0.24 // clamp on the momentum lean (rad)
export const SETTLE_DECEL = 9 // deceleration (m/s²) past which a stop plants a settle
export const SETTLE_IN = 0.06 // s for the settle to reach full depth — the landing's own compress; it used to land in one frame, 30–43 mm of whole body (ADR 0112)
export const SETTLE_TIME = 0.34 // settle absorb duration (s)
export const SETTLE_DIP = 0.06 // pelvis drop at full settle (m) — the leg IK bends the knees to absorb

// --- The skid and the pivot (ADR 0108): the two fired reactions at speed. The
// rig fires the CLOCK and grades the SEVERITY; the pose is content's
// (`PoseClipCtx.skidT` / `pivotT`), the way a landing's is.
export const SKID_DECEL = 20 // felt decel (m/s²) that reads as pulling up — this sim sheds 40 %/tick, so a real stop saturates VEL_ACCEL_CLAMP and a stride's wobble does not reach this
export const SKID_MIN_SPEED = 5 // the peak speed a stop has to come down FROM to be a skid at all (a walk stops, it does not skid)
export const SKID_FULL_SPEED = 9.5 // …and the peak at which the skid is a full sprint's — under SPRINT_REF because the peak has decayed a few frames by the time the stop registers
export const SKID_STOP_FRAC = 0.5 // the speed must have fallen to this fraction of the peak — sprint→run (11→7) is a release, not a stop
export const SKID_PEAK_DECAY = 16 // m/s² the remembered peak decays at — ~0.7 s of memory across a sprint's worth of speed
export const SKID_REFRACTORY = 0.5 // s between skids; a stop is one event
export const PIVOT_ANGLE = 1.05 // rad (60°) of lead that fires a pivot — a corner taken at a run, not a lane change
export const PIVOT_FULL_ANGLE = 2.6 // rad (150°) — a reversal is a full pivot
export const PIVOT_MIN_SPEED = 4.5 // m/s below which a turn is a step, not a plant
export const PIVOT_REFRACTORY = 0.5 // s — a curve is one pivot, not a train of them

// --- Sprint punch: above RUN_REF, extra lean + arm drive + stride (7→11).
export const SPRINT_LEAN = 0.12 // extra forward lean at full sprint (rad)
export const SPRINT_ARM = 0.35 // extra arm drive at full sprint (fraction)
export const SPRINT_STRIDE = 0.25 // extra stride at full sprint (fraction)

// --- Turning: the head leads the turn (looks where you're going); the torso banks.
export const TURN_LEAD = 0.14 // head yaw into the turn per rad/s of yaw rate
export const TURN_LEAD_MAX = 0.38 // clamp on the head turn-lead (rad)

// --- Backpedal: careful and upright — shorter steps, a glance back over a shoulder.
export const BACK_SWING = 0.72 // swing scale while backpedaling (shorter, careful)
export const BACK_GLANCE = 0.16 // head yaw glancing back while backpedaling (rad)

// --- Strafe: lean into the side-step.
export const STRAFE_LEAN = 0.13 // torso roll into the strafe direction (rad)
// Sideways walking reads as WEIGHTED alternating steps (not "both legs at once")
// when each swing foot LIFTS clearly and the body ROCKS over the planted foot.
// The base gait keeps its clean 0.5-out-of-phase alternation; these just make it
// visible. Both scale with the lateral fraction, so forward/diagonal is untouched.
export const STRAFE_LIFT = 0.09 // extra swing-foot clearance while strafing (m) — each step lifts, so you SEE it alternate (crouch's own swing lift is ~nil)
export const STRAFE_SWAY = 0.05 // lateral pelvis rock over the stance foot while strafing (m). Flip the sign if the body rocks toward the LIFTING foot instead of the planted one
export const STRAFE_SWAY_MIN = 0.25 // m/s — below the gait's own idle line there is no rock…
export const STRAFE_SWAY_FULL = 1.0 // …and it is whole by a slow walk, so the last of a strafe eases it out instead of dropping it on the frame the gait lets go (ADR 0112)
/** Metres a foot may still be above its ground at the moment the gait lets go
 *  before it takes a STEP down rather than planting in place. A sole this
 *  close reads as already down; higher, and a plant would be a teleport. */
export const STOP_STEP_HEIGHT = 0.035

// --- Idle breaks: occasional larger shifts break the loop so idle reads alive.
export const IDLE_BREAK_MIN = 7 // seconds between idle breaks (min)
export const IDLE_BREAK_MAX = 15 // …and max
export const IDLE_BREAK_DUR = 2.6 // seconds an idle break plays

/**
 * THE WEIGHT SHIFT — how a standing body stands on one leg, then the other.
 *
 * Measured over 30 s of the idle before this existed: the whole body moved
 * inside a 7° envelope, and the left foot travelled 0.9 cm. The sway was a
 * continuous `sin(idle · 0.35)` — a body gliding side to side forever, which
 * is the one thing a person standing still never does. Real weight goes over a
 * hip and STAYS there for a few seconds.
 *
 * So the sway holds: `STANCE_HOLD` seconds on one leg, `STANCE_EASE` to
 * transfer, and the transfer is what lets the free foot adjust its plant
 * (`foot-ik.ts`). The offset is a body WIDTH, not a metre value — a wide body
 * stands wider (ADR 0007).
 */
export const STANCE_HOLD = 6.5 // seconds standing on one hip…
export const STANCE_EASE = 1.1 // …and to transfer to the other
/**
 * How far the pelvis rides over the weighted hip (m, times the body's radius
 * FACTOR — 1 at the canonical size, ADR 0007).
 *
 * 5.5 cm: double the old sine's 2.8 and, more to the point, HELD, which is the
 * part that reads. Bounded from above by the foot IK's own midline guard — a
 * hip pivot sits 9.5 cm off centre, so a pelvis riding past ~7.5 cm puts the
 * near foot on the wrong side of its own hip and the idle re-steps it every
 * cycle. Measured at 18 cm: 39 cm of pelvis travel and a body shuffling in
 * place rather than standing on a hip.
 */
export const STANCE_SHIFT = 0.055
/** …and how far the hip DROPS on the unweighted side (rad), which is the half
 *  of contrapposto that reads even when the lateral offset is subtle. */
export const STANCE_ROLL = 0.055
/** How often a weight transfer also lets the freed foot re-place itself. Not
 *  every time: at one adjust per transfer a body taps a foot down every 15 s
 *  forever, which is its own kind of mechanical. */
export const STANCE_ADJUST_CHANCE = 0.4

// --- Recoil reaction: a shot kicks a brief upper-body reaction that recovers.
// Holder-view (the shot tick is the wielder's local state; remote replicas see
// the steady gun). Tune per feel.
/**
 * THE RECOIL, MEASURED OFF `VRM|PistolShoot` — not invented.
 *
 * What was here was one number on one bone: `RECOIL_ELBOW = 0.18` added to the
 * firing forearm, decaying linearly to zero over 0.22 s. The bank holds an
 * authored pistol shot, and putting the two side by side is the whole argument
 * for these tables. The clip is a shoulders-and-arms event lasting 0.58 s: the
 * firing elbow gives **0.32 rad**, nearly twice what we had; the SUPPORT elbow
 * gives 0.28 and we moved it not at all; both upper arms roll into the kick;
 * and the recovery is not a ramp — it passes THROUGH rest and undershoots 26%
 * before settling, which is the part that reads as a gun being controlled
 * rather than a limb relaxing.
 *
 * We cannot play the clip itself here (a full-auto rifle re-triggers every 6
 * ticks and a clip restarted every 0.1 s never leaves its first frames), so
 * what the clip contributes is its SHAPE, sampled per bone as a ratio of the
 * loudest channel. That is the same trade the pawn's landing makes: shape from
 * the clip, timing from the game.
 */
// The envelope, one entry per source frame, 0.0417 s apart. The clip's own
// frame 0 is the pre-shot rest and is DROPPED: the game raises recoil ON the
// shot tick, so u = 0 has to be the peak — which also makes a re-trigger
// seamless, where starting from zero flickered the arm open for a frame on
// every round of a burst.
export const RECOIL_ENV = [
  1.000, 0.943, 0.825, 0.666, 0.484, 0.294, 0.105,
  -0.068, -0.195, -0.257, -0.229, -0.141, -0.071, -0.023, -0.002,
] as const
/** …and the HEAD's, which is a different curve, not a scaled one: it keeps
 *  rising for 0.125 s after the arms have peaked and then decays without ever
 *  crossing rest. A head nods after a shot; it does not recoil with it. */
export const RECOIL_HEAD_ENV = [
  0.25, 0.69, 0.98, 1.00, 0.93, 0.82, 0.67, 0.50, 0.34, 0.22, 0.13, 0.06, 0.03, 0.01, 0.00,
] as const
export const RECOIL_TIME = 0.583 // the envelope's own length (s), 15 frames at 24fps

/** Sample an envelope table at 0..1, linearly, holding the last entry past the
 *  end. Two callers and one shape — the arms and the head must not drift onto
 *  different sampling rules or the beat splits in two. */
export const recoilEnv = (table: readonly number[], u: number): number => {
  if (u <= 0) return table[0]!
  const last = table.length - 1
  const x = u * last
  if (x >= last) return table[last]!
  const i = x | 0
  const f = x - i
  return table[i]! + (table[i + 1]! - table[i]!) * f
}

// Peak amplitudes (rad), read off the clip at the frame its firing elbow peaks.
// Signs are the rig's: +x folds an arm bone forward, and the y/z pair on an
// upper arm is the shoulder rolling into the kick.
export const RECOIL_LEAD_ELBOW = 0.325
export const RECOIL_LEAD_ARM: readonly [number, number, number] = [0.147, -0.194, -0.141]
export const RECOIL_SUPPORT_ELBOW = 0.276
export const RECOIL_SUPPORT_ARM: readonly [number, number, number] = [0.091, 0.065, 0.153]
export const RECOIL_HEAD = 0.042 // head rides back a touch — the clip's own 2.4°
/**
 * The chest, and the clip says ZERO — it does not move at all, on any axis, for
 * the whole shot. Kept at a token amount rather than deleted because this one
 * is not only a pose: the drawn chest carries the seated weapon (ADR 0024), so
 * a little tip back is what puts the visible kick INTO the gun on a body whose
 * arms are already absorbing. Cut from 0.05 to a fifth of it, which is as far
 * as the measurement can justify keeping it at all.
 */
export const RECOIL_CHEST = 0.01

// --- Flinch: the directional hit reaction. Every replica
// poses it from the action lane's flinch block (octant + zone in the id) —
// the victim's sim computed those on its own authority. GROUNDED amplitudes:
// a read, not a launch; the impulse knock and the stagger carry the weight.
export const FLINCH_TIME = 0.38 // s: sharp jerk, linear recover (recoil envelope)
export const FLINCH_CHEST = 0.16 // rad: torso pitch off a dead-ahead hit (+x tips back)
export const FLINCH_LEAN = 0.12 // rad: torso rolls AWAY from a side hit
export const FLINCH_TWIST = 0.14 // rad: the hit-side shoulder twists back
export const FLINCH_HEAD = 0.1 // rad: the head rides the jerk
export const FLINCH_HEAD_TURN = 0.25 // rad: glance TOWARD the hit (0 when it came from behind)
export const FLINCH_HEAD_ZONE = 1.8 // head-zone hits snap the head this much harder (torso halves)
/**
 * How much of the FK flinch a body with standing-doll tracks still gets
 * (ADR 0073).
 *
 * That body takes the PHYSICAL flinch, and re-deriving the whole reaction in
 * FK is the drift `rig.ts`'s write-out note describes. But tone is SIX
 * SCALARS: it carries how hard a body was hit and never from where, while the
 * action id carries the octant on the same replicated event. This is that
 * half — a direction read off sim truth, not a second guess at the magnitude.
 *
 * A share, because the write-out blend then weights it by `tone`: a deep dip
 * hands the moment to physics, a light one keeps the jerk.
 */
export const FLINCH_DOLL_SNAP = 0.45
export const FLINCH_LEG_DIP = 0.1 // rad: leg-zone pelvis hinge — the foot IK reads it as a buckle

// --- Standing-doll blend (schizo ADR 0026 R2 / ADR 0006): the weight is
// `1 − tone`, read off the sim's replicated tone word rather than any
// envelope of ours. These two are the only render-side numbers left in it,
// and neither is a duration — the sim owns how long a reaction lasts.
/**
 * The STAGGER pose weight's two ease rates, 1/s (`PoseClipCtx.stagger`).
 *
 * Asymmetric, and the asymmetry is the point: a hit is something that HAPPENS
 * to the body, so the posture drops onto it with the hit — 0.13 s, inside the
 * window where the impact's own flinch and camera kick are still landing, so
 * the two read as one event. Straightening back up is something the body DOES,
 * so it takes its own time: 0.37 s, trailing the moment the sim gives the legs
 * their speed back rather than snapping upright on the same tick.
 */
export const STAGGER_POSE_IN = 16
export const STAGGER_POSE_OUT = 6

/**
 * 1/s, BOTH ways: smooths the 20 Hz, 4-bit tone staircase on the rise, and
 * carries the dip on the frame a hit lands. ~1.5 frames of lag at 60 fps —
 * under the 3-tick snapshot spacing it exists to hide.
 *
 * The dip used to be taken INSTANTLY, and that was right while the blend moved
 * each bone's POSITION toward its own part: a weight step largely cancelled
 * itself, because the bone was dragged toward the very part it was meant to
 * follow. The blend takes position from the skeleton now (rig.ts), so a weight
 * step turns entirely into ROTATION, multiplied by the lever arm of everything
 * hanging off it. Measured on the frame a hit lands, drawn hand against the
 * 51 mm its own physics part actually moved: **614 mm** — not a flinch, a
 * teleport.
 *
 * At this one rate the same hit reads 318 → 186 → 117 → 40 mm over four
 * frames: a decaying burst instead of a cut, the same peak magnitude the
 * positional blend used to produce (292 mm), and 43 % of the drop still lands
 * on the frame the hit does. So the asymmetry went with the thing that needed
 * it, and there is one number again instead of two.
 */
export const TONE_EASE = 26
export const TONE_EPS = 1e-4 // tone this close to 1 counts as fully toned, and
// the blend is skipped outright. Not a feel number: 4-bit lanes decode 15 to
// exactly 1, so this only absorbs the ease's asymptotic approach to it.

// --- Threat glance (schizo ADR 0026 R4) — doll rigs only: the physical blend
// replaced the FK flinch (whose head-turn read as "who did that?"), so the
// look-at comes back as its own LONGER envelope, peaking after the jerk.
export const GLANCE_TIME = 1.3 // s: sin-bell — snaps in behind the flinch, releases slow
export const GLANCE_YAW = 0.5 // rad: head turn toward the hit's octant (nil from dead behind)
export const GLANCE_CHEST = 0.14 // rad: the chest lends a share of the turn
export const GLANCE_DOWN = 0.22 // rad: a LEG hit glances DOWN at the wound instead

/** Crouch-walk: short careful steps, knees never straighten, strong lean.
 *  This tuning governs the STEPS; the prowl SHAPE (blade, asymmetric arms,
 *  head-up) is the CROUCH_* constants below + the overlay in rig.ts. */
export const GAIT_CROUCH: GaitTuning = {
  swingScale: 0.55,
  strideScale: 0.6, // short, deliberate steps
  kneeBase: 0.6, // deeper coil — the knees stay well bent through the cycle
  leanBase: 0.38, // strong forward lean — carries the torso low and the shoulders ahead of the legs
  leanRun: 0.12,
}

// --- Crouch stance SHAPE (render feel, all derived — safe to tweak).
// The Uncharted move: a coiled, BLADED prowl, not a squared-up tactical squat.
// The torso folds AND twists so one shoulder leads and drops back; the low-side
// arm hangs long with the hand trailing near the ground (dipping on the gait
// beat); the other arm tucks up by the chest; the head stays up and level to
// lead with the eyes. Flip CROUCH_LOW_SIDE to mirror the whole asymmetry.
export const CROUCH_DROP = 0.105 // EXTRA pelvis fold at full crouch (m), on top of the ~0.28m the body center now sinks with the crouch collider — together ~0.38m of pelvis drop. EYE_HEIGHT_CROUCHED + the deagle crouched anchors track the same total
export const CROUCH_LOW_SIDE: 'L' | 'R' = 'L' // which hand hangs low (L clears a right-hand gun)
export const CROUCH_FOLD = 0.24 // forward fold at the belly (rad) — deeper, sits the body lower
export const CROUCH_FOLD_CHEST = 0.17 // …the chest takes a bit less
export const CROUCH_HEAD_UP = 0.28 // head counter-fold: stay level-eyed and alert under the fold
// Blade = the TOTAL world shoulder twist off the travel line, DISTRIBUTED down
// the spine so the HIPS share it: the pelvis turn feeds the leg IK, planting a
// committed, turned stance (the low side's hip trails with its arm) instead of
// square hips under a bladed torso. Shares below; belly takes the remainder.
export const CROUCH_BLADE = 0.46 // total shoulder twist (rad)
export const CROUCH_PELVIS_BLADE = 0.28 // …share carried by the pelvis (turns the stance)
export const CROUCH_CHEST_BLADE = 0.42 // …share carried by the chest (belly = the rest)
export const CROUCH_LEAN = 0.12 // chest roll toward the low side (rad) — that shoulder dips to the hand
export const CROUCH_PELVIS_LEAN = 0.05 // pelvis roll toward the low side — weight settles on the trailing hip
export const CROUCH_HEAD_COUNTER = 0.7 // fraction of the blade/lean the head cancels to stay square on target
export const CROUCH_SWAY = 0.05 // extra hip roll over the base gait — the prowl weight-shift
// Gun in hand relaxes the stylistic spine twist/roll: the weapon pins to the
// YAW frame (hip/aim anchors), so a bladed-away gun shoulder makes the wield arm
// reach a mismatched target. Aiming squares up further (its own aim-stance blade
// takes over) and lifts the torso toward the sight line.
export const CROUCH_ARMED_UNBLADE = 0.7 // holding a gun cancels this much of the prowl twist/roll
export const CROUCH_AIM_UNBLADE = 0.5 // …aiming cancels this much more (summed, clamped to full)
export const CROUCH_AIM_UNFOLD = 0.35 // aiming lifts the torso this fraction toward the sight line
// Low ("trailing") arm — long, hung slightly FORWARD of vertical and splayed
// OUT so it clears the swinging thigh; a forward-biased gait swing trails it.
export const CROUCH_LOW_ARM = 0.2 // shoulder pitch (rad) — forward of straight-down, ahead of the leg
export const CROUCH_LOW_ELBOW = 0.12 // near-straight elbow — a long hang
export const CROUCH_LOW_SPLAY = 0.22 // shoulder out from the body so the arm clears the thigh
export const CROUCH_LOW_SWING = 0.13 // fore/aft sway (< base, so the hand never swings back into the leg)
// High ("tucked") arm — elbow up, forearm raised toward the chest: coiled, ready.
export const CROUCH_HIGH_ARM = 0.26 // shoulder pitch (rad, forward)
export const CROUCH_HIGH_ELBOW = 0.9 // strong elbow bend — forearm up by the chest
export const CROUCH_HIGH_SPLAY = 0.04 // tucked slightly inward

/** Blend two gait tunings. Below-threshold w returns `a` UNTOUCHED (the
 *  tables are shared constants); otherwise fills `out` (pass per-caller
 *  scratch on the frame path — no allocation) or a fresh object. */
export const mixTuning = (a: GaitTuning, b: GaitTuning, w: number, out?: GaitTuning): GaitTuning => {
  if (w < 0.001) return a
  const o = out ?? ({} as GaitTuning)
  o.swingScale = a.swingScale + (b.swingScale - a.swingScale) * w
  o.strideScale = a.strideScale + (b.strideScale - a.strideScale) * w
  o.kneeBase = a.kneeBase + (b.kneeBase - a.kneeBase) * w
  o.leanBase = a.leanBase + (b.leanBase - a.leanBase) * w
  o.leanRun = a.leanRun + (b.leanRun - a.leanRun) * w
  return o
}

export const DEFAULT_BONE_COLOR = 0x9aa4ad

