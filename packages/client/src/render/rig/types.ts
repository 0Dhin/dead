import * as THREE from 'three'
import { AnimAction, UNIT_LANES, type EntityInst } from '@schizo/engine'
import type { CustomRigCtx, PartMotionCtx, RigDef } from '../../def'
import { STANCE_WALK, type Euler3, type PoseTable } from './tuning'

/**
 * Per-rig-instance mutable state: the eased pose, the foot-plant/arm-IK
 * bookkeeping, and the per-state clocks — ONE sub-object per movement state
 * (its `states/` module is the only writer; the driver reads the blends for
 * its gates). One `RigInst` per visible character; the driver in `../rig.ts`
 * advances it every frame; `mkRigInst` below is the ONE init recipe.
 */

export interface FootState {
  planted: boolean
  plant: THREE.Vector3
  normal: THREE.Vector3
  lift: THREE.Vector3
  /** Idle repositioning step: 0..1 while stepping, -1 when not. */
  stepT: number
  /** World ankle target for the solver. */
  target: THREE.Vector3
  hasTarget: boolean
  /** Where in the cycle this foot lifted (early when reach ran out). */
  swingFrom: number
  released: boolean
  /** The stance this foot has already reacted to — so one transfer offers it
   *  one adjustment, not one per frame. */
  stanceSeen: number
  prevU: number
}

export const mkFoot = (): FootState => ({
  planted: false,
  plant: new THREE.Vector3(),
  normal: new THREE.Vector3(0, 1, 0),
  lift: new THREE.Vector3(),
  stepT: -1,
  target: new THREE.Vector3(),
  hasTarget: false,
  swingFrom: STANCE_WALK,
  released: false,
  stanceSeen: 0,
  prevU: 0,
})

export interface TouchState {
  side: 'L' | 'R'
  /** Body-avoid weight (proximity — engages even with no free hand). */
  avoid: number
  /** Hand-ward weight (only when a hand is free to reach the wall). */
  blend: number
  /** Closeness 0..1 (0 at reach's edge, 1 pressed close) — drives brace firmness. */
  close: number
  /** Eased world contact point + surface normal (toward the character). */
  point: THREE.Vector3
  normal: THREE.Vector3
  /** Eased finger-tilt tangent — palm roll can't snap on starts/stops. */
  tangent: THREE.Vector3
  /** First-contact head glance, seconds remaining. */
  glance: number
}

export interface BraceState {
  /** Eased brace weight — hands plant on a wall dead ahead. */
  blend: number
  /** Eased world contact point + surface normal (toward the character). */
  point: THREE.Vector3
  normal: THREE.Vector3
  /** Running-slam absorb 0..1 (decays) — a fast approach that stalls on the wall. */
  hit: number
  /** Last frame's forward speed — to detect the slam (a sudden drop). */
  prevFwd: number
}

/** Ledge hang + mantle (`states/hang.ts`). */
export interface HangState {
  /** Climber feet: wall at knee height → toes braced on it (eased + want). */
  braced: number
  bracedWant: boolean
  /** Mantle beats (0 pull → 1 stand), height-based progress up the climb. */
  mantlePhase: number
  /** Lip memory from hangArms — the phase driver reads last frame's probe, and
   *  the edge (x/z) persists through the mantle so the hands keep pressing on
   *  it as the body climbs past (grip → press-up, never thrown overhead). */
  lipX: number
  lipY: number
  lipZ: number
  lipHit: boolean
  /**
   * THE SHIMMY, derived rather than streamed — signed speed along the lip in
   * m/s (+ = the body's right), eased, and the distance-driven phase the
   * hand-over-hand runs on.
   *
   * Derived because the sim publishes nothing about it: `driveHang` pins the
   * capsule and calls `setAnim(HANG, 0, pitch)` with no flags at all, and
   * `AnimFlags` has no bit left to spend (ADR 0040 took the last one). It does
   * not need one — the body's own POSITION is streamed to every replica, and a
   * shimmy is exactly a body moving along a wall. Same argument ADR 0040 makes
   * for the corpse dissolve: derive from facts every replica already has.
   *
   * `lastX/lastZ` is last frame's body position, and `has` guards the first
   * frame (where there is no delta yet and the difference against a zeroed
   * vector would read as a teleport).
   */
  shimmy: number
  shimmyPhase: number
  lastX: number
  lastZ: number
  has: boolean
  /**
   * THE END OF THE LEDGE (ADR 0112). How far along the lip, from the remembered
   * edge point, each side's ledge runs out — `Infinity` where it does not. Found
   * by probing under each hand's grip and bisecting toward the body, so a hand
   * that would hang in the air past a corner grips the corner instead.
   */
  endL: number
  endR: number
  /** The corner reaction's eased weight, and which side it is on (+1 = the
   *  body's right). The side latches so the ease-out keeps its direction. */
  cornerW: number
  cornerDir: number
  /** The reach past the end — the sim says the stick is pushing into the void
   *  (`AnimFlags.HANG_REACH_*`) — eased, with its own clock for the feeling
   *  motion. */
  reach: number
  reachT: number
  /**
   * THE MANTLE'S FEET: where the lead foot hooks the ledge top and where the
   * trailing one lands beside it, in the world. Found once per climb from the
   * remembered lip, pinned by a leg solve while the move owns the body, and
   * handed to the foot IK as its plants when the state ends — so the walk
   * starts from feet that are already where they are drawn.
   */
  footLead: THREE.Vector3
  footTrail: THREE.Vector3
  feetFound: boolean
  /** How far IN over the top the body has walked, 0..1 of `CLIMB_IN` — the
   *  stand-up unfolds over this, because the height is spent before the sim
   *  walks the hips in and a stand cut on height alone stood the body upright
   *  at the edge and slid it forward. */
  mantleIn: number
}

/** Wall-run (`states/wallrun.ts`): eased weight, the latched side (true =
 *  face on the LEFT — the flag drops with the state, so the fade-out needs a
 *  memory), and the eased wall contact the palm rides. */
export interface WallrunState {
  blend: number
  left: boolean
  point: THREE.Vector3
  normal: THREE.Vector3
}

/** M2 "the reach" (`states/air.ts`): eased weight + the last grabbable-lip
 *  target found while airborne (the gaze/hands lead toward it — Uncharted
 *  affordance telegraph). */
export interface ReachState {
  blend: number
  hit: boolean
  x: number
  y: number
  z: number
}

/** Swimming (ADR 0105, `states/swim.ts`): the eased weight, how far the body
 *  has laid out from a tread to a crawl, and the surface clock the bob and
 *  the crawl's roll ride (ADR 0121). */
export interface SwimState {
  blend: number
  prone: number
  bob: number
}

/** Flight (ADR 0106): the move's weight, the eased whole-skeleton pitch into
 *  the travel, and the eased roll into a turn. */
export interface FlyState {
  blend: number
  pitch: number
  roll: number
}

/** The wall climb (ADR 0109): the move's weight, and the eased contact the
 *  reaching hand rides up the face. */
export interface ClimbState {
  blend: number
  point: THREE.Vector3
  normal: THREE.Vector3
}

/** A fired REACTION clock (ADR 0108): seconds since it fired, its severity
 *  0..1, and a signed direction where one applies. The skid and the pivot. */
export interface BeatState {
  clock: number
  sev: number
  dir: number
}

/** Landing absorb: seconds since touchdown (drives the envelope), the impact
 *  severity 0..1 (depth), and the eased hand-plant arm-IK weight. */
export interface LandState {
  clock: number
  sev: number
  plantBlend: number
}

/** Idle breaks: seconds until the next, the play clock (0..1, -1 idle), and
 *  which break is playing. */
export interface IdleBreakState {
  next: number
  t: number
  kind: number
}

/** Triggered one-shot: last seen trigger sequence, the action currently
 *  playing, and its local clock (0..1 while playing, -1 idle). */
export interface ActionState {
  seen: number
  id: number
  t: number
}

/** Directional hit reaction: the flinch block of the action
 *  lane decodes here (engine `decodeFlinch`); the overlay poses off it. */
export interface FlinchState {
  /** Body-local octant the hit came FROM (0 = ahead, clockwise). */
  oct: number
  /** 0 = head, 1 = chest, 2 = legs. */
  zone: number
  /** Local clock (0..1 while reacting, -1 idle). */
  t: number
  /** Threat-glance clock (0..1, -1 idle) — the LONGER envelope (R4): after
   *  the physical jerk, the head turns toward where the hit came from.
   *  Doll rigs only. It used to be their ONLY head-turn, the write-out blend
   *  having replaced the FK flinch; since ADR 0073 the flinch is back at
   *  `FLINCH_DOLL_SNAP` and carries a share of it too. The two reinforce
   *  rather than fight — same sign, and the envelopes barely overlap (this
   *  one is a 1.3 s sin-bell peaking at 0.65 s, by which point the flinch's
   *  0.38 s linear decay is long done). */
  glanceT: number
}

/**
 * The posed entity's own body scale (ADR 0007) — its capsule half-heights in
 * metres, plus the factors the rig's metre-valued tuning multiplies by.
 *
 * Every factor is EXACTLY 1 for the canonical body, so the driver multiplies
 * unconditionally and a default pawn's poses are byte-identical. Which factor
 * a constant takes is the whole content of the thing: a stride is a LEG, a
 * wall probe is a RADIUS, a reach is an ARM, a bob is a HEIGHT. Scaling a
 * reach by height gives a long-armed body hands that stop short of the ledge
 * it can visibly touch.
 */
export interface BodyScale {
  half: number
  halfCrouched: number
  /** Total-height scale — bob, dip, crouch drop, ground probes. */
  height: number
  /** Leg-length scale — stride, step clearance, foot-plant spread and reach. */
  leg: number
  /** Arm-reach scale — hand plants, wall touches, ledge grips. */
  arm: number
  /** Capsule-radius scale — anything measured off the body's SHELL, which is
   *  a girth question and not a height one. */
  radius: number
}

/**
 * One character's own walk (`RigDef.signature`, docs/horde-procgen.md A5).
 *
 * Everything here is a MULTIPLIER or an OFFSET on the shared gait, never a
 * second gait: the machine stays one machine, which is the same rule the
 * crouch-walk follows (a parameter set, not a new path).
 */
export interface GaitSig {
  /** rad added to the gait phase at birth — the one that matters most. Without
   *  it a crowd at one speed puts the same foot down on the same frame. */
  phase: number
  /** Stride length multiplier: some bodies take shorter steps than others. */
  stride: number
  /**
   * A permanent slight favour of one leg. Signed: `> 0` the LEFT leg is the
   * weak one, `< 0` the right; magnitude is how pronounced. Small by default —
   * this is a personal hitch, not an injury. The injured version is the doll's
   * tone lane, which is physical and comes from being shot.
   */
  limp: number
}

/** The plain walk: no offset, no favour, exactly the gait as authored. Shared
 *  and frozen, so every def that does not ask for a signature multiplies by 1
 *  and the golden digests cannot move. */
export const GAIT_PLAIN: GaitSig = Object.freeze({ phase: 0, stride: 1, limp: 0 })

/**
 * This entity's signature, derived from its id alone — no state, no wire, and
 * the same answer on every replica because the id is already replicated.
 *
 * Irrational fractions of the id, the same trick `world.ts` uses to place
 * morphs: a crowd fed by an incrementing counter never falls into a visible
 * pattern and no two neighbours match.
 */
const fr = (n: number): number => n - Math.floor(n)
export const gaitSigOf = (id: number): GaitSig => ({
  phase: fr(id * 0.618033988749895) * Math.PI * 2,
  // ±12 %: enough that two bodies side by side are visibly out of step within
  // a few strides, small enough that nobody reads it as a different creature.
  stride: 0.88 + 0.24 * fr(id * 0.754877666246693),
  // Most bodies are near-even; a minority have a real hitch. Cubing a uniform
  // draw is what makes that a minority instead of everybody limping a little.
  limp: (fr(id * 0.569840290998053) * 2 - 1) ** 3 * 0.5,
})

export interface RigInst {
  ent: EntityInst
  rig: RigDef
  /** Posed at least once — the driver's distance-LOD stride may only skip a
   *  rig whose bones already hold a real pose (fresh ones are zero-scaled
   *  virtuals; a skipped first pose would leave them invisible for frames). */
  posed: boolean
  /**
   * DETAIL TIER for this frame: true once the body is outside the LOD's near
   * band. Set by the driver, read by `pose()` to drop the passes whose cost
   * is RAYCASTS — the ground probe (strided, see `groundAge`) and foot-plant
   * IK. Measured at 500 characters, raycasts were the single largest line in
   * the render frame (~1.4 M calls at ~2.4 µs), and a body 25 m away needs
   * neither: its feet are a few pixels and its gait carries them fine.
   * Always false without a LOD center, so the goldens never see this path.
   */
  far: boolean
  /** Every prim of this body has been written solid (fade 1) since the last
   *  frame something faded it — `dissolve` skips the per-bone fade re-check
   *  while this holds. Render-only. */
  fadeSolid: boolean
  /** The root body's interpolated transform at the last FULL pose, and the
   *  rigid motion skipped frames have carried that pose by since (identity on
   *  a posed frame). A strided body glides between poses instead of holding
   *  its frame (ADR 0088); the skinned tiers read `glideCum` to follow. */
  anchor: THREE.Matrix4
  glideCum: THREE.Matrix4
  /** Per bone, the hidden flag the last pose wrote with, so a glide re-issues
   *  the same write without re-deciding it. */
  hiddenAtPose: Record<string, boolean>
  /**
   * This frame's distance band, 0 near / 1 mid / 2 far — the same number
   * `far` is derived from, kept whole so ANOTHER render system can stride on
   * it rather than re-deriving a distance the rig has already measured.
   *
   * `AvatarSync` is the consumer: it used to retarget 23 bones, run the
   * humanoid transfer and solve spring bones for every avatar every frame,
   * including bodies whose rig re-poses once in four. The rig's LOD was
   * defeated one layer above it. Always 0 without a LOD center, so the
   * goldens never see a strided path.
   */
  lod: 0 | 1 | 2
  /**
   * Squared metres from this frame's LOD center, or 0 when there is none.
   *
   * Published alongside the band because a consumer with an EXPENSIVE
   * transition needs the raw number, not the bucket: `AvatarSync` binds and
   * tears down whole skinned clones, so it needs its own hysteresis and a
   * band boundary gives it nowhere to put one. The rig has already measured
   * this to pick its own stride; measuring it twice is how two answers drift.
   */
  lodD2: number
  /** Last ground-probe answer and how many more poses may reuse it (far
   *  bodies only; near ones probe every pose exactly as before). */
  groundedCache: boolean
  /** Metres of clear air below the body centre, Infinity past the probe.
   *  Published to content as `PoseClipCtx.groundDist`. */
  groundDist: number
  /** The eased reach-backstop drop (m) — see `foot-ik.ts`. */
  drop: number
  /** The eased walking sink — the pelvis riding low while moving so the leg
   *  solve has headroom (`WALK_SINK`, `RUN_SINK`). Eased because the sim sheds
   *  40 % of its speed a tick: read raw, a sprint stop stood the body up 27 mm
   *  in one frame as the run's sink let go (ADR 0112). */
  sink: number
  groundAge: number
  /** Seconds banked by distance-LOD frames this rig SKIPPED, handed to the
   *  next real pose as part of its `dt`. Every time-integrated quantity in
   *  the driver — gait phase above all, but also the velocity EMA, the land
   *  and recoil clocks, the blink — advances by the dt it is given, so a
   *  strided rig paid one frame of dt for four frames of travel: the legs
   *  cycled at quarter speed under a body sliding at full speed. That is the
   *  "far zombies' legs lag behind them" read. Banking makes a strided pose
   *  cover the time it actually spans, so the gait is merely SAMPLED coarsely
   *  instead of running slow. Always 0 without a LOD center (the goldens). */
  lodDt: number
  /** Body-size scale for the metre-valued tuning (see BodyScale). */
  body: BodyScale
  /** Bone names, parents before children. */
  order: string[]
  vids: Map<string, number>
  boneWorld: Map<string, THREE.Matrix4>
  /** Static rigs only (pose: 'static'): per-bone LOCAL matrices, composed
   *  once on first pose — a static bone's local never changes, only its
   *  root (the body, or a worn item's socket) does. Cached as locals, not
   *  collapsed chains, so the per-frame chain multiply keeps its exact
   *  order and the numbers stay bit-identical to the uncached path. */
  staticLocals?: Map<string, THREE.Matrix4>
  /** This frame's squash-and-stretch factor per bone (bone-local Y). The
   *  pools take it as an instance scale; a procedural skin reads it back
   *  through `RigRenderer.boneSquashOf` and folds it into the bone matrix. */
  squash: Record<string, number>
  /** Eased local rotation per animated bone (YXZ euler). */
  angles: Record<string, Euler3>
  /** …and each bone's angular velocity through the write-out spring (ADR 0110). */
  angVel: Record<string, Euler3>
  /** pose:'custom' driver scratch — allocated on first frame, reused. */
  customCtx?: CustomRigCtx
  phase: number
  /** This character's own walk (`RigDef.signature`) — see `GaitSig`. Shared
   *  frozen identity object for every def that does not ask, so the goldens'
   *  path allocates nothing and multiplies by exactly 1. */
  sig: GaitSig
  idle: number
  prevYaw: number
  yawRate: number
  /** EMA-smoothed horizontal velocity (m/s) — absorbs wall-contact wobble. */
  svx: number
  svz: number
  /** The SMOOTHED ROOT PATH's heading (unit, xz). A slow EMA of the travel
   *  direction — the curve an animator would draw through the footprints,
   *  rather than the direction of this instant's velocity. The live heading
   *  LEADS it through a turn, and that lead is the anticipation signal. */
  phx: number
  phz: number
  /** Life pass: blink cycle + hover detection. */
  nextBlink: number
  hoverTime: number
  /** Landing absorb (driver-owned; `states/vault.ts` hands it the vault exit). */
  land: LandState
  /** Launch burst: clock + which leg was swinging forward at liftoff (the
   *  stride-leap lead), and the airborne edge detection. */
  launchTimer: number
  prevAirborne: boolean
  prevVy: number
  /** Foot-plant IK state. */
  footL: FootState
  footR: FootState
  ikBlend: number
  leadLeft: boolean
  /** Arm IK weight (carrying / beam-pointing) + hysteresis on the target. */
  carryBlend: number
  carryId: number
  /** Wielded-weapon arm IK weight + eased aim-stance weight (AnimFlags). */
  wieldBlend: number
  aimBlend: number
  /** …and how far a MOUNTED weapon is seated in its shoulder pocket
   *  (`WieldMount`). Tracks the aim EXCEPT through a reload, which is the one
   *  thing that takes a shouldered weapon off the shoulder — so it is its own
   *  weight rather than a second reading of `aimBlend`. */
  mountBlend: number
  /**
   * …and how far through a RELOAD the weapon is, eased, 0..1.
   *
   * Off the weapon's own replicated `animFlags` (`WieldSpec.reloadFlag`), not
   * the holder's script countdown — which is why a remote teammate's reload now
   * takes their weapon off the shoulder and puts their off hand on a magazine,
   * instead of being a sound with no picture (ADR 0031 streamed the fact; this
   * is the first thing in the RENDERER to read it).
   *
   * Two consumers, and they pull in opposite directions on purpose: the mount
   * comes DOWN by it, and the support hand comes OFF the weapon by it — that is
   * what a reload is.
   */
  reloadBlend: number
  /** …and how far into a POINT-SHOOT (`WieldSpec.pointFlag`) — the stance a
   *  weapon fired from the hip asks for. Replicated like the reload, so a
   *  teammate hosing from the waist reads as one. */
  pointBlend: number
  /** Seconds since the current reload's flag went up, for content to map a
   *  clip onto — the REACTION pattern (docs/animation.md): a swap rides its own
   *  envelope, not a stride and not a wall clock. Reset on the rising edge. */
  reloadT: number
  /**
   * …and the SWING pair (`WieldSpec.swingFlag`, ADR 0074) — the melee window.
   *
   * Same shape as the reload's weight and clock, and eased fast in BOTH
   * directions where the reload's ease is asymmetric: a hand lets go slowly and
   * comes back slowly, but a swing is over when it is over. The clip's own tail
   * is what softens the exit, not the weight.
   */
  swingBlend: number
  swingT: number
  /** …and the STATE beside that window: how much of a swung weapon's stance the
   *  body is wearing (`PoseClipCtx.melee`). `wieldBlend` gated on the held
   *  weapon declaring `swingFlag`, so it is 0 for every gun. */
  meleeBlend: number
  /** …and WHICH stance (`WieldSpec.stanceMask`), latched while the swing weight
   *  is up so the follow-through still knows what it is following through.
   *  `meleeStance`, not `stance`: this instance already has one of those, and it
   *  is the idle's hip weight. */
  meleeStance: number
  /**
   * Weapon INERTIA: the aim direction the mounted weapon is lagging toward,
   * eased (yaw, pitch) — and `mountLagSeen`, whether it has been seeded.
   *
   * A weapon that tracks the look exactly is the loudest tell that it has no
   * mass; it reads as painted on the camera. The muzzle should trail a turn by
   * a few degrees and settle into it. Derived from replicated facts (the
   * entity's facing and `aimPitch`), so every replica lags for free and
   * nothing goes on the wire.
   */
  mountLagY: number
  mountLagX: number
  mountLagSeen: boolean
  /** A STATIC rig's own moving parts (`RigDef.partMotion`): the driver's live
   *  ctx, and the offset map `writeStaticBones` reads. Both undefined for the
   *  rigs — every animated character — that declare no such driver. */
  partCtx?: PartMotionCtx
  partMove?: Record<string, { x: number; y: number; z: number }>
  /** The mount raise's spring velocity — see the settle in `pose()`. Zeroed on
   *  the way down, where the movement is controlled rather than released. */
  mountVel: number
  /** How far the SUPPORT hand is on the weapon this frame (0 = off it). Kept
   *  because the first-person write-out has to know, and by then the weapon
   *  and its `supportRest` are long out of scope. */
  supportOn: number
  /**
   * Smoothed per-region muscle tone, read off the replicated tone word
   * (`ctx.setTone`). One lane per `ToneLane`; the standing-doll blend weight
   * is `1 − tone[lane]`.
   *
   * Smoothed at ONE rate both ways (`TONE_EASE`). It used to be asymmetric —
   * a dip taken instantly, so a hit read as a jerk on the frame it landed —
   * and that was right while the blend moved each bone's POSITION toward its
   * own part, where a weight step largely cancelled itself. The blend takes
   * position from the skeleton now, so a step turns entirely into rotation
   * times a lever arm; the constant's own doc carries the measurement.
   */
  tone: Float32Array
  /** Eased AnimState.RAGDOLL weight (schizo ADR 0027): full-body blend to the
   *  doll — pelvis included — while the doll owns the body. Snaps in with
   *  the crash, releases slower as the muscles pull back to standing. */
  ragBlend: number
  /** Recoil: last-seen weapon shot tick + the reaction clock (0..1, -1 idle). */
  recoilSeen: number
  recoilT: number
  /** …and the replicated path (WieldSpec.fireAction): which gun the seq
   *  high-water belongs to (-1 none — a swap must re-seed, not replay), and
   *  the last-seen action seq (-1 = first sighting, record without kicking). */
  recoilGunId: number
  recoilSeqSeen: number
  /** First-person viewmodel sway (rig/tuning VM_*): eased turn-rate lags, the
   *  bob clock, and the RESULT offsets — computed once per frame in the
   *  driver (viewmodelWeapon runs twice a frame and easing there would
   *  double-integrate), read-only after. */
  vmSway: { lagYaw: number; lagPitch: number; prevPitch: number; clock: number; x: number; y: number; rotYaw: number; rotPitch: number }
  /** Directional hit reaction: octant/zone decoded from the
   *  action lane's flinch block + the local clock (0..1, -1 idle). */
  flinch: FlinchState
  /** Environmental touch (one free hand on a nearby wall). */
  touch: TouchState
  /** Frontal wall brace (hands plant on a wall dead ahead). */
  brace: BraceState
  /** Hang/mantle/vault arms-ownership weight — snappy in (it's a catch), soft
   *  out. THE `busy` gate every other arm pass consults. */
  climbBlend: number
  hang: HangState
  wallrun: WallrunState
  /** Speed-vault clock (the motion is too brief for geometric phasing). */
  vaultT: number
  reach: ReachState
  swim: SwimState
  fly: FlyState
  climb: ClimbState
  /**
   * The STATE CLOCK (ADR 0106): the replicated state this body is in, the one
   * before it, and seconds since the change. What every edge beat — an
   * ignition, a cut, a catch, a kick, a peel — is driven by, in the rig and in
   * content alike (`PoseClipCtx.stateT`).
   */
  curState: number
  prevState: number
  stateT: number
  /** The flags byte as it stood on the last frame of the previous state. */
  prevFlags: number
  curFlags: number
  /** The turn LEAD this frame (live heading off the smoothed path), kept so
   *  the pose-clip seam can hand it on. */
  pathLead: number
  /** This body's flat FACING, as the driver derives it each frame. Kept on the
   *  instance because a move's `update` runs before the root frame is composed
   *  and still has to know which way "forward" is (ADR 0111). */
  faceX: number
  faceZ: number
  /** The speed this body was recently doing — a peak that decays — so a stop
   *  can be graded by what it stopped FROM rather than by the frame it
   *  registered on, by which time the speed is already gone. */
  speedPeak: number
  /** The skid and the pivot (ADR 0108): fired reactions on their own clocks. */
  skid: BeatState
  pivot: BeatState
  /** Eased crouch weight (from replicated AnimFlags). */
  crouch: number
  /** Eased STAGGER weight (from replicated AnimFlags), 0..1 — the doll's
   *  stumble window as a blend axis. Asymmetric: in with the hit, out slower,
   *  so a body straightens up rather than snapping upright. See
   *  `PoseClipCtx.stagger`. */
  stagger: number
  /** Momentum: last frame's speed, the eased felt acceleration (lean into
   *  starts / rock back on stops), and the decaying stop-settle weight. */
  prevSpeed: number
  accel: number
  settle: number
  /** Seconds since the settle fired (99 = never). The weight above is its
   *  envelope: in over `SETTLE_IN`, held while the deceleration lasts, then
   *  the linear tail — where it used to land at 1 on the frame. */
  settleT: number
  /**
   * How far the standing idle has SETTLED onto its stance, 0..1. A body that
   * has just stopped is square on both feet; the held weight shift eases in
   * from there. Without this the idle entered at full shift — measured, 55 mm
   * of pelvis in one frame on a sprint stop (ADR 0112).
   */
  stanceIn: number
  /** …and the VERTICAL twin, for a body being held up by something (ADR 0081).
   *  `accel` is the change in HORIZONTAL speed, which says nothing about a
   *  thruster: the whole event is on the other axis. Same ease and the same
   *  clamp, so the two read as one momentum sense. Its "last frame" is
   *  `prevVy` above — the landing detector's, deliberately shared rather than
   *  a second copy of the same number. */
  accelY: number
  idleBreak: IdleBreakState
  /** Which hip the idle's weight is on: +1 the body's right, −1 its left, 0
   *  while it is not standing. A transfer is what frees the other foot to
   *  adjust its plant (`foot-ik.ts`). */
  stance: number
  action: ActionState
  hiddenPartIds: number[]
  /** Chest parent chain (root → armL.parent), resolved once on first use —
   *  bone topology never changes per instance (PoseCtx.buildChestFrame). */
  chestChain?: string[]
  /** RAGDOLL limp targets for the bones the doll doesn't track, built once
   *  on the first ragdoll frame (`buildRagdollLimp`) — same
   *  resolved-once-per-instance rule as `chestChain`. */
  limp?: PoseTable
}

/** The ONE `RigInst` init recipe (the driver's `add()` calls this): every
 *  clock idle, every blend zero. The action lane seeds the seen sequence so
 *  a rig created mid-emote doesn't replay it. */
export function mkRigInst(
  ent: EntityInst,
  rig: RigDef,
  body: BodyScale,
  order: string[],
  vids: Map<string, number>,
  boneWorld: Map<string, THREE.Matrix4>,
  hiddenPartIds: number[],
): RigInst {
  return {
    ent, rig, body, order, vids, boneWorld, posed: false, lodDt: 0,
    far: false, fadeSolid: false, anchor: new THREE.Matrix4(), glideCum: new THREE.Matrix4(), hiddenAtPose: {}, lod: 0, lodD2: 0, groundedCache: true, groundAge: 0, groundDist: Infinity, drop: 0, sink: 0, squash: {},
    angles: {}, angVel: {}, phase: 0, sig: GAIT_PLAIN, idle: 0, prevYaw: 0, yawRate: 0, svx: 0, svz: 0, phx: 0, phz: 0,
    nextBlink: 1 + Math.random() * 3, hoverTime: 0,
    land: { clock: 99, sev: 0, plantBlend: 0 },
    launchTimer: 0, prevAirborne: false, prevVy: 0,
    footL: mkFoot(), footR: mkFoot(), ikBlend: 0, leadLeft: true,
    carryBlend: 0, carryId: 0, wieldBlend: 0, aimBlend: 0, mountBlend: 0,
    reloadBlend: 0, reloadT: 99, pointBlend: 0, ragBlend: 0,
    // 99 for the same reason `reloadT`/`landT` are: "never swung" should read
    // as far past any window, not as "swinging right now, at t=0".
    swingBlend: 0, swingT: 99, meleeBlend: 0, meleeStance: 0,
    mountLagY: 0, mountLagX: 0, mountLagSeen: false, mountVel: 0, supportOn: 0,
    // Fully toned: an instance starts with the rig owning its pose outright,
    // so the very first frame blends nothing (a doll that has not been
    // streamed yet must never yank a fresh character toward part origins).
    tone: Float32Array.from({ length: UNIT_LANES }, () => 1),
    recoilSeen: 0, recoilT: -1, recoilGunId: -1, recoilSeqSeen: -1,
    vmSway: { lagYaw: 0, lagPitch: 0, prevPitch: 0, clock: 0, x: 0, y: 0, rotYaw: 0, rotPitch: 0 },
    flinch: { oct: 0, zone: 1, t: -1, glanceT: -1 },
    touch: {
      side: 'R', avoid: 0, blend: 0, close: 0, point: new THREE.Vector3(),
      normal: new THREE.Vector3(1, 0, 0), tangent: new THREE.Vector3(), glance: 0,
    },
    brace: {
      blend: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1),
      hit: 0, prevFwd: 0,
    },
    climbBlend: 0,
    hang: {
      braced: 0, bracedWant: false, mantlePhase: 0, lipX: 0, lipY: 0, lipZ: 0, lipHit: false,
      shimmy: 0, shimmyPhase: 0, lastX: 0, lastZ: 0, has: false,
      endL: Infinity, endR: Infinity, cornerW: 0, cornerDir: 1, reach: 0, reachT: 0,
      footLead: new THREE.Vector3(), footTrail: new THREE.Vector3(), feetFound: false, mantleIn: 0,
    },
    wallrun: { blend: 0, left: false, point: new THREE.Vector3(), normal: new THREE.Vector3(1, 0, 0) },
    vaultT: 0,
    reach: { blend: 0, hit: false, x: 0, y: 0, z: 0 },
    swim: { blend: 0, prone: 0, bob: 0 },
    fly: { blend: 0, pitch: 0, roll: 0 },
    climb: { blend: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1) },
    curState: ent.animState, prevState: ent.animState, stateT: 99, prevFlags: ent.animFlags, curFlags: ent.animFlags, pathLead: 0, faceX: 0, faceZ: -1, speedPeak: 0,
    skid: { clock: 99, sev: 0, dir: 0 }, pivot: { clock: 99, sev: 0, dir: 0 },
    crouch: 0, stagger: 0, prevSpeed: 0, accel: 0, settle: 0, settleT: 99, stanceIn: 0, accelY: 0,
    idleBreak: { next: 5, t: -1, kind: 0 }, stance: 0,
    action: { seen: ent.animActionSeq, id: AnimAction.NONE, t: -1 },
    hiddenPartIds,
  }
}
