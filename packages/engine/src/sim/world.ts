import type * as RAPIER from '@dimforge/rapier3d-deterministic-compat'
import { initPhysics, type RapierModule } from './physics'
import { initHash, hashBytes } from '../util/hash'
import { rngNext } from '../util/rng'
import { base64ToBytes, bytesToBase64 } from '../util/base64'
import { ByteWriter } from '../util/bytes'
import {
  AnimFlags,
  AnimState,
  axisV3,
  geomBoundRadius,
  geomHalfExtents,
  heightfieldAt,
  heightfieldMesh,
  resolveFactory,
  type EntityDef,
  type JointDef,
  type PartDef,
  type PrefabData,
  type PrimGeom,
  type SeatPosture,
  type SpawnParams,
} from '../entity/def'
import type { Registry } from '../entity/registry'
import type { EntityStateMsg } from '../net/state'
import { neutralInput, type InputFrame } from '../entity/input'
import type { BodyCap, Ctx, ExternalBodyRef, MotorCap, NearbyBody, PeerBody, RaycastHit, WielderCtx } from '../entity/ctx'
import { FlowField, type FlowObstacle } from './flow'
import type { HitInfo, Op, OpEnvelope } from './ops'
import { BODY, DEFAULT_MORPH, MORPH_RANGE, deriveBodyDims, normalizeMorph, scaleSlotAnchor, type BodyDims, type BodyMorph, type PartialMorph } from '../body'
import {
  UNIT_LANES_FULL,
  qAxisAngle,
  qConj,
  qIdent,
  qMul,
  qNorm,
  qToRotVec,
  qRotate,
  rayCapsuleT,
  raySphereT,
  vAdd,
  vCross,
  vScale,
  vSub,
  type Q4,
  type V3,
} from '../math'

export const TICK_RATE = 60
export const DT = 1 / TICK_RATE

const DEFAULT_PALETTE = [0xd9d9d9, 0x8899aa, 0x99aa88]

/** Per-tick ease of a remote entity's aim pitch toward the streamed value —
 *  turns the 20Hz (STATE_SEND_INTERVAL_TICKS) wire steps into smooth 60Hz aim
 *  for the derived gun pin + rig head. First-order → ~1-tick lag, negligible on
 *  top of the playout delay. Render-only, not hashed. */
const AIM_SMOOTH = 0.5

/**
 * Ticks a part's transform must have been bit-identical (`BodyRec.still`)
 * before `collectOwnedStates` stops sending it — see the trim there.
 *
 * It has to comfortably exceed the snapshot cadence
 * (STATE_SEND_INTERVAL_TICKS, 3), because the guarantee being bought is
 * "the replica has already received the pose this part settled at". At 12
 * ticks a settling part rides four more snapshots before it goes quiet, so
 * a single dropped packet cannot leave a replica holding a stale pose.
 */
const STREAM_STILL_HOLD = 12

/**
 * Ticks the pose-tail conditions must hold CONTINUOUSLY before ADR 0032's
 * trim engages. Release is instant — the asymmetry is the point, and it is
 * the same shape as STREAM_STILL_HOLD above: cheap in one direction, safe in
 * the other.
 *
 * Without it the trim chatters. Tone is quantized to 4 bits, and the
 * anticipation brace CAPS the arm lanes at `1 - 0.55·braceT` (doll.ts) off a
 * boolean threat test that eases in at 0.35/tick — so a pawn near anything
 * marginal crosses 15↔14 on a single lane, and an all-lanes-equal gate flips
 * with it, tick by tick. Each flip used to cost two segments of unwritten
 * puppet parts; carrying the tail (applyEntityState) fixed the falling, and
 * this stops the flapping that made it constant.
 */
const POSE_TRIM_HOLD = 12

/**
 * A PART whose prev→curr segment **relative to its root** exceeds this is
 * snapped, never interpolated (the root classifier reads only part 0 and
 * cannot see a limb the hub re-laid underneath it).
 *
 * Honest limb travel between samples is bounded by swing speed — ~0.3 m at
 * 20 Hz — and the relays this exists to catch (dollCrash's stale-doll re-lay,
 * the get-up SNAP, the doll LOD's wake) move parts metres.
 *
 * RELATIVE TO THE ROOT is the whole classifier, and the absolute form it
 * replaced was a measured regression on both lanes: honest whole-body
 * ballistic motion — a zombie hit by the truck at ~21 m/s, a long fall —
 * moves EVERY part more than a metre per 50 ms sample while the root stays
 * inside its own 2 m teleport bound. Every part therefore read as a teleport
 * and remote ragdolls stepped at raw sample rate instead of interpolating.
 * A limb the hub re-laid moves while its root does not; a flying body moves
 * WITH it. The residual separates them; an absolute length cannot.
 *
 * Metres on a character, so it scales with the body (ADR 0007) —
 * `partSnapDist2`. A giant's limbs sweep proportionally further per sample and
 * must not read as teleports for being big.
 */
const PART_SNAP_M = 1

/** This body's snap threshold, squared. Every ADR 0007 factor is exactly 1 on
 *  the canonical body, so a default character keeps PART_SNAP_M untouched and
 *  the goldens cannot move. */
const partSnapDist2 = (dims: BodyDims): number => {
  const d = PART_SNAP_M * dims.heightFactor
  return d * d
}

/**
 * The smallest threshold ANY body can ask for: `heightFactor` is a weighted
 * mean of the length axes times global height, so it bottoms out at
 * `MORPH_RANGE.min` squared. Nothing snaps below this at any size, which lets
 * the per-tick hot loop reject on one compare before it resolves whose body a
 * part belongs to.
 */
const PART_SNAP_MIN = PART_SNAP_M * MORPH_RANGE.min * MORPH_RANGE.min
const PART_SNAP_MIN_SQ = PART_SNAP_MIN * PART_SNAP_MIN

/**
 * The positional contract as a function: a SHORT part list means "the tail is
 * unchanged", so extend it from the last sample instead of dropping those
 * parts on the floor. Returns `next` untouched in the common case.
 *
 * "Unchanged" has to mean RELATIVE TO THE ROOT, not in world space. Holding a
 * trimmed doll at its last absolute pose leaves it standing where the player
 * was while the capsule walks off — measured at 20 m of separation in 5 s,
 * and the moment tone dips the render blends toward a body two rooms away.
 * So the tail is carried rigidly on the root's delta, the same transform
 * `Predictor.reconcileHeld` uses to move a vehicle without re-seating its
 * joints against each other. Velocities come along unchanged: these parts are
 * a frozen pose, and the puppet derives its own playback slope anyway.
 */
const carryTail = (
  next: Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }>,
  last: Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }>,
): Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }> => {
  if (next.length >= last.length) return next
  const r1 = next[0]
  const r0 = last[0]
  if (!r1 || !r0) return next
  const dr = qNorm(qMul(r1.rot, qConj(r0.rot)))
  const out = next.slice()
  for (let i = next.length; i < last.length; i++) {
    const p = last[i]
    const rel = qRotate(dr, [p.pos[0] - r0.pos[0], p.pos[1] - r0.pos[1], p.pos[2] - r0.pos[2]])
    out.push({
      pos: [r1.pos[0] + rel[0], r1.pos[1] + rel[1], r1.pos[2] + rel[2]],
      rot: qNorm(qMul(dr, p.rot)),
      linvel: p.linvel,
      angvel: p.angvel,
    })
  }
  return out
}

/**
 * Local ticks without a fresh puppet sample before a replica PARKS the
 * puppet: velocities zeroed, parts slept, placement skipped until the stream
 * resumes (ADR 0028 clause 5 — the freeze that makes "out of interest" and
 * "hibernating between packets" the same cheap state). Must comfortably
 * exceed steady-state delivery age — packet tick lags local tick by the
 * jitter playout (up to PLAYOUT_MAX 18) plus the send interval — so 45
 * (0.75 s) parks only genuinely silent streams, never a laggy live one.
 */
const STREAM_STALE_TICKS = 45

/**
 * The match session's stream-puppet lead (SimConfig.puppetLead — ADR 0039):
 * how many ticks of its own measured slope a remote puppet is drawn AHEAD of
 * its interpolated playback. What it buys: a puppet's information age is
 * transit + jitter playout + up to a send interval (measured 84 ms on
 * loopback, 150 ms at 120 ms RTT, 280 ms with loss) and the playback never
 * extrapolates — so the body a player must dodge is always a stride behind
 * truth, which is how "he died to a zombie he couldn't see" happens at a
 * 1.3 m attack window (a lunging body crosses the whole window in ~180-380 ms).
 * Four ticks (67 ms) claws back roughly half the steady-state age at zero
 * wire cost.
 *
 * Why 4 and not the full age: the lead is a GUESS past the newest sample,
 * and every guess wrong at a direction change is overshoot the ease has to
 * walk back — at 4 ticks the worst overshoot is bounded by
 * 4·DT·speed (~0.48 m on a 7.2 m/s lunge, centimetres on a walk), inside
 * the error the un-led playback already carries in the OTHER direction.
 * The lead is applied as one eased, root-rigid offset (never per-part, so
 * limbs cannot sweep; never while RAGDOLL, so a tumble plays exact; zeroed
 * on teleport segments) — see deriveRemoteState. PUPPET_LEAD_EASE is the
 * per-tick approach rate toward the target offset: 0.25 reaches ~90 % in
 * eight ticks, fast enough to track a lunge, slow enough that a packet
 * swap's slope change never reads as a step.
 */
export const PUPPET_LEAD_TICKS = 4
const PUPPET_LEAD_EASE = 0.25
/** Hard cap on the lead offset magnitude (m) — a mis-measured slope (one
 *  sparse segment, one quantization spike) must stay a flicker, not a leap. */
const PUPPET_LEAD_MAX_M = 0.6

/**
 * Identical-transform ticks before the still pass hints `BodyRec.asleep` on
 * its own (explicit sleeps hint immediately). Bit-identical readback in
 * practice means the island already sleeps — the margin exists for the rare
 * still-but-awake dynamic body, and the hint is attempted exactly ONCE per
 * stillness run (`still ===` the threshold, not `>=`) so a failed verify
 * can never oscillate into paying MORE wasm calls than the plain reads.
 */
const STILL_ASLEEP_HINT = 4

/**
 * Entity ids below SCRIPT_ID_BASE are allocated by the sequencer (local or
 * server). Ids at/above it are allocated deterministically inside the sim for
 * script-driven spawns: every replica runs the same scripts at the same tick,
 * so they all allocate the same ids — no network round-trip needed.
 */
export const SCRIPT_ID_BASE = 1 << 20

export interface SimConfig {
  registry: Registry
  gravity?: V3
  seed?: number
  /**
   * Rapier solver iterations (default DEFAULT_SOLVER_ITERATIONS; Rapier's own
   * default is 4). Impulse joints are soft constraints — at 4 iterations a
   * chassis hanging on wheels through revolutes visibly sags and cambers
   * under load. Part of the determinism domain: must be identical on every
   * replica.
   */
  solverIterations?: number
  /** Which client this replica is (0/undefined = pure observer, e.g. server). */
  localClient?: number
  /**
   * THE authoritative replica (the hub). One override does all the work:
   * `effectiveHolder` answers `localClient` for every entity, so every
   * script runs here (possessed pawns step with their client's freshest
   * `setInput` frame), remote-derivation and derived-placement passes skip
   * (the owning scripts ran locally), and `collectOwnedStates` collects the
   * whole awake world — which is exactly what the snapshot lane broadcasts.
   */
  authoritative?: boolean
  /**
   * Honour `EntityDef.poseTail` on the state lane (ADR 0032): stop sending
   * the parts an entity declares as a drawn pose while no replica can read
   * them. Off by default — it changes what a snapshot MEANS, and the flinch
   * edge it introduces has to be watched on real hardware before it becomes
   * the default. Hub-side only in practice; a client's own collect is
   * unaffected because a client holds nothing with a poseTail.
   */
  trimPose?: boolean
  /**
   * Stream-puppet LEAD (ADR 0039): bias remote puppets forward along their
   * own measured stream slope by this many ticks, eased, root-rigid, so the
   * body a player must dodge is drawn closer to where the hub says it IS
   * rather than a full pipeline-latency behind. 0/undefined = off (the
   * default — raw worlds and every existing test keep exact playback); the
   * SESSION turns it on for a match client (PUPPET_LEAD_TICKS). Presentation
   * only: puppeted entities are already outside the D5 parity claim.
   */
  puppetLead?: number
  /** Local optimistic take happened — session should submit a claim request. */
  onLocalTake?: (entityId: number) => void
  /** Held-script spawns/despawns route HERE when set (the hub wires these
   *  for its hubDriven entities — sequenced ops every replica applies).
   *  Unset (clients), a held script's spawn/despawn is refused loudly:
   *  its replica-local pendingScriptOps would exist nowhere else (F2). */
  onHeldScriptSpawn?: (def: string, at: { pos: V3; rot: Q4; params?: SpawnParams }, owner: number) => void
  onHeldScriptDespawn?: (entityId: number) => void
  /** A held island rested — session should submit a rest request. */
  /** A held island slept → publish exact poses AND the holder's script
   * state + rng for the release (schizo ADR 0012): non-holders froze
   *  their copies at the claim tick, and the released NEUTRAL script runs
   *  everywhere — resuming on divergent state forks the world. */
  onLocalRest?: (
    entityId: number,
    parts: Array<{ pos: V3; rot: Q4 }>,
    state?: Record<string, unknown>,
    rng?: number,
  ) => void
  /** A local script asked to seat this replica's client in an entity. */
  onLocalSeatRequest?: (entityId: number, seat: string) => void
  /** A local script asked to leave its seat (back to the pawn). */
  onLocalUnseat?: () => void
  /** A local script asked to wear/stow an item in a slot (item null = clear). */
  onLocalGearRequest?: (wearerId: number, slot: string, itemId: number | null) => void
  /** A local script took a hard hit — ask the hub for the ragdoll swap.
   *  opts: exact crash velocity + the death marker (see Ctx.ragdoll). */
  onLocalRagdoll?: (opts?: { vel?: V3; deadTicks?: number; wound?: number }) => void
  /** A local script landed a hit on an entity it doesn't hold (ctx.requestHit)
   *  — ask the hub to sequence the hit op so the TARGET's authority reacts. */
  onLocalHitRequest?: (req: HitInfo) => void
  /** A local script wants to break a part off itself (crash panel) — ask the
   *  hub for the detach op. entityId is the script's own entity. */
  onLocalDetach?: (entityId: number, joint: string) => void
  /** A runtime def was registered (defineDef op / baseline import) — palette hook. */
  onDefAdded?: (name: string) => void
}

/** Serializable creation data of a runtime weld/hinge joint — kept so
 *  save-as-prefab can convert it into a def joint. */
export interface WorldJointOp {
  kind: 'fixed' | 'revolute' | 'spherical'
  aPart: string
  bPart: string
  anchorA: V3
  anchorB: V3
  /** A-local hinge axis (computed at creation). */
  axis?: V3
}

/** Ticks an entire held entity must sleep before release-to-neutral. */
export const REST_RELEASE_TICKS = 30

/**
 * Below this many held non-fixed parts the island poll runs ungated, exactly
 * as it always did (ADR 0045). The grid exists to spare a CRUSH its four
 * hundred no-op contact queries; at rest the held set is a pawn and maybe a
 * truck, and building an 11k-insert grid of the neutral far field to gate two
 * queries would cost more than the queries. 32 parts is ~2 vehicles + a pawn
 * — comfortably above anything solo play holds at rest, comfortably below the
 * first wave of a crush.
 */
const ISLAND_DIRECT_MAX = 32
/**
 * Island-grid cell edge (m). Must comfortably exceed the widest COMMON
 * contact reach (two ~1 m parts touching) so the 3x3 neighbourhood sweep is
 * conservative for ordinary bodies; anything wider (a blueprint slab) widens
 * the sweep itself via `neutralMaxHoriz`, so correctness never depends on
 * this number — only the constant factor does.
 */
const ISLAND_CELL = 8
/** Contact slack added to the sweep reach (m) — colliders touch at surfaces,
 *  positions are centres, and prediction margins let pairs form slightly
 *  before overlap. Generous because a false positive costs one query. */
const ISLAND_SLOP = 0.5

/** The kill floor: any dynamic body below this Y is parked in place — zero
 *  velocity, put to sleep. Worlds are finite and floors can be tunneled by
 *  fast debris (measured live: a crash-detached truck mirror at y = −4.6e6 m
 *  after ~16 min of free fall at ~9.5 km/s — never sleeping, so its 81-part
 *  entity streamed at 20 Hz forever and every replica banked 100–370 m of
 *  error per packet time-yanking it). −256 sits far under any legitimate
 *  play space (the stock floor's top is y = 0) while catching every escapee
 *  within ~7 s of falling. A pure function of position applied at the same
 *  tick everywhere — deterministic by construction. */
export const KILL_FLOOR_Y = -256

/**
 * THE WATER'S HAND ON A BODY (ADR 0105, `floatBodies`). Buoyancy is a
 * multiple of the body's WEIGHT at full submersion rather than of a volume:
 * 1.15 puts a fully-under body on a slow rise and settles a floater with
 * ~87% of its bound sphere under — the read of a corpse or a crate. Drag
 * is per second of velocity, so a plunge stops in about half a second and
 * a bob dies out rather than ringing; spin drag is the same for tumbling.
 */
export const LIQUID_BUOYANCY = 1.15
export const LIQUID_DRAG = 2.2
export const LIQUID_SPIN_DRAG = 3

/** Rapier solver iterations when SimConfig doesn't override (see the
 *  solverIterations doc above; restore paths must mirror init paths). */
export const DEFAULT_SOLVER_ITERATIONS = 16

export const bodyIdOf = (entityId: number, partIdx: number): number => (entityId << 8) | partIdx

/** Rapier InteractionGroups packing: high 16 = membership, low 16 = filter.
 *  `>>> 0` forces unsigned — (0xffff << 16) is negative in JS and wasm-bindgen
 *  wants a u32. ONE definition for the spawn path and the runtime mutator. */
const packGroups = (group: number, collidesWith: number): number =>
  (((group & 0xffff) << 16) | (collidesWith & 0xffff)) >>> 0

// Raw-API enums, pinned by the compat build (rapier_wasm3d.d.ts). The typed
// wrapper exposes neither spherical motors nor spherical limits, so the
// muscle primitive (schizo ADR 0026) reaches the raw layer — same precedent as the
// live-joint revolute limits below. AngX..AngZ are the three angular axes.
const RAW_ANG_X = 3 // RawJointAxis.AngX (AngY = 4, AngZ = 5)
/** What `JointData.spherical` builds at the RAW layer in this build. Probed,
 *  not assumed: the compat wasm reports our spherical joints as GENERIC (6),
 *  not Spherical (5) — a plain-Spherical guard silently rejected every real
 *  joint (the R0 spike caught it: motors "worked" and nothing moved). Both
 *  accepted; both carry three free angular axes for the per-axis motors. */
const RAW_SPHERICAL = 5 // RawJointType.Spherical
const RAW_GENERIC = 6 // RawJointType.Generic — JointData.spherical lands here
/** RawMotorModel.AccelerationBased — gains are then rad/s² per rad of error,
 *  i.e. MASS-INDEPENDENT, which is the whole premise of the muscle gains in
 *  `@schizo/body`'s muscle.ts (one number per region, not one per segment
 *  mass). It happens to be this build's default, so nothing was visibly
 *  wrong; but "correct because the vendor's default agrees with us" is not a
 *  contract, and a default flip would silently re-scale every muscle. Set it
 *  explicitly at joint creation instead. */
const RAW_MOTOR_ACCEL = 0

/**
 * The raw joint API. The typed wrapper has no spherical motors and no
 * per-axis limits at all on this build (`SphericalImpulseJoint` and
 * `GenericImpulseJoint` are EMPTY classes — not merely missing a method), so
 * every spherical path has to reach through here. This is the one place that
 * cast lives; it used to be re-declared inline at five call sites, which is
 * how one of them came to call a method that does not exist on the joints it
 * was aimed at (see `deriveRemoteState`).
 */
interface RawJoints {
  jointType(h: number): number
  jointSetLimits(h: number, axis: number, min: number, max: number): void
  jointConfigureMotorModel(h: number, axis: number, model: number): void
  jointConfigureMotorPosition(h: number, axis: number, t: number, s: number, d: number): void
  jointConfigureMotorVelocity(h: number, axis: number, t: number, f: number): void
}
const rawJoints = (set: unknown): RawJoints => (set as { raw: RawJoints }).raw
/** True for the joints that carry three free angular axes (see RAW_GENERIC). */
const isSpherical = (raw: RawJoints, handle: number): boolean => {
  const jt = raw.jointType(handle)
  return jt === RAW_SPHERICAL || jt === RAW_GENERIC
}

export const entityIdOf = (bodyId: number): number => bodyId >>> 8

/** Rapier InteractionGroups for a shape query that belongs to every group and
 *  collides with every group: membership 0xffff in the high half, filter
 *  0xffff in the low half. It matches everything EXCEPT colliders whose own
 *  filter is 0 — the things that collide with nothing and are therefore not
 *  physically there. See `nearby`. */
const QUERY_ALL_INTERACTING = 0xffffffff

/**
 * Cell size of the peer index, in metres. Sized against the crowd radius it
 * serves (0.9 m base, morph-scaled to ~1.3 for a giant) so a separation query
 * touches a 2×2 block of cells: bigger cells scan more bodies per query,
 * smaller ones scan more cells for the same answer.
 */
const PEER_CELL = 2

/**
 * Mass floor of the heavy index — the set `nearby`'s `minMass` filter answers
 * from. Sits above every creature capsule (a body model is ~75 kg) and every
 * carryable prop (`CARRY_MAX_MASS` 30), below any vehicle part worth bracing
 * against. A query asking for LESS than this cannot be served from the index
 * (it would be missing members) and correctly falls back to the broadphase.
 */
const HEAVY_MASS = 150

/** Spatial hash of a cell coordinate. `Math.imul` rather than `*` because the
 *  products overflow 32 bits and must do so IDENTICALLY everywhere — a float
 *  multiply would round differently once the mantissa ran out. */
const peerHash = (cx: number, cz: number, mask: number): number =>
  (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & mask

/** Serialized world: Rapier snapshot + the entity layer. JSON-safe. */
export interface WorldState {
  tick: number
  seed: number
  scriptNextId: number
  pendingScriptOps: Op[]
  rapier: string
  worldJoints: Array<{ jointId: number; a: number; b: number; handle: number; op?: WorldJointOp }>
  /** Runtime (save-as-prefab) defs — absent in older saves. */
  defs?: Record<string, PrefabData>
  entities: Array<{
    id: number
    def: string
    params: SpawnParams
    owner: number
    possessedBy: number | null
    possessedSeat: string
    /** Absent in pre-multi-seat saves — treated as {}. */
    occupants?: Record<string, number>
    /** Absent in pre-gear saves — treated as {}. */
    gear?: Record<string, number>
    authHolder: number | null
    authSeq: number
    state: Record<string, unknown>
    rngState: number
    bodyHandles: Array<{ part: string; handle: number }>
    /** `latch`: the last values written through the joint's MotorCap (the
     *  identical-write latch). Rapier's snapshot preserves motor CONFIG
     *  bit-exactly (probed), so the latch must survive with it — a resumed
     *  world whose latch was dropped would re-apply its first identical
     *  write with a WAKE its uninterrupted twin never fired, and the
     *  motor-track round-trip test diverges on exactly that. Absent in
     *  pre-latch saves — first write then configures + wakes, once. */
    jointHandles: Array<{ name: string; handle: number; latch?: Record<string, number> }>
    /** Present on a LITE state (`exportStateLite`): the entity is rebuilt by
     *  spawning, not restored from `rapier` (which is then an empty world). */
    lite?: LiteEntity
  }>
}

/**
 * One entity of a LITE state (protocol v12). `root` is the spawn pose its
 * fixed parts hang off — re-derived from part 0 — and `parts` follows the
 * def's part order: null for a part that is exactly where spawning puts it
 * (a fixed part, untouched by any runtime op), else its live body.
 */
export interface LiteEntity {
  root: [V3, Q4]
  parts: Array<LitePart | null>
}

export interface LitePart {
  p: V3
  q: Q4
  v: V3
  w: V3
  /** BodyRec.fixed / .phantom / .sensor, the collider groups, asleep. */
  fx: boolean
  ph: boolean
  sn: boolean
  g: number
  sl: boolean
}

export interface BodyRec {
  id: number
  entityId: number
  /** The owning entity's registry def name — def-static, carried here so
   *  render systems (per-def material pools, schizo ADR 0016) can resolve the def
   *  at onBodyAdded time, which fires BEFORE the entity lands in
   *  `entities` on both the spawn and snapshot-restore paths. */
  defName: string
  part: string
  geom: PrimGeom
  geomRot: Q4
  color: number
  fixed: boolean
  sensor: boolean
  /**
   * Live collision filter is EMPTY (`PartDef.collidesWith: 0`, or a runtime
   * `setCollisionGroups(_, 0)`): the body interacts with NOTHING, so rays
   * skip it too — Rapier's own ray-vs-group semantics, which the predicate
   * raycast path otherwise bypasses. A group-ghosted body (a standing doll,
   * schizo ADR 0026 R2) must not eat shots and probes meant for tangible bodies.
   * Distinct from `sensor`, which stays raycastable by design.
   */
  ghosted: boolean
  /** Def-static visual surface tag (PartDef.surface) — carried here like
   *  `color` so a raycast can report it (RaycastHit.surface) without a def
   *  lookup. Render-only consumer (vehicle tire marks / dust); never hashed. */
  surface?: string
  /**
   * THE WATER (ADR 0105): this fixed sensor is a LIQUID VOLUME. `waterAt`
   * reads its top, the step floats and drags every dynamic body inside it,
   * the flow raster blocks it where it is deep, and the prim pools never draw
   * it. Def-static (`PartDef.liquid`), like `surface`.
   */
  liquid: boolean
  /** `PartDef.gravityScale` is 0: the body integrates its own gravity (a
   *  pawn, a horde walker — `setVelocity` every tick), so it integrates its
   *  own water too and the buoyancy pass leaves it alone. Def-static. */
  selfGravity: boolean
  /**
   * Last collision-group word and friction WRITTEN through the part
   * capability, so a re-assertion of the value already on the collider costs
   * nothing (see `setCollisionGroups` / `setFriction`).
   *
   * The regime derivations re-assert these EVERY tick on purpose — remembering
   * is not an option, because a snapshot import can bring back a differently
   * configured collider under a script that thinks it has already set it. That
   * discipline is right and stays; this just stops it paying the wasm call
   * when the value has not moved.
   *
   * Safe against exactly the hazard the discipline exists for, and
   * STRUCTURALLY rather than by anyone remembering: `importState` builds fresh
   * `BodyRec`s, so an imported body arrives with no cache and the next derive
   * writes for real. Direct collider writes elsewhere in this file clear it by
   * hand — grep `groupBits = undefined`.
   */
  groupBits?: number
  frictionSet?: number
  /** Same latch, for `setLockedMotion` (bit 0 rotations, bit 1 translations):
   *  the upright doll re-asserts the pelvis lock every tick, two wasm calls
   *  per awake doll. Same structural safety — fresh `BodyRec`s carry no
   *  cache, and nothing else writes the lock after creation. */
  lockBits?: number
  /**
   * Rapier's computed mass, cached. Mass is derived from a body's colliders
   * and changes only when they do (creation, a capsule reshape, a snapshot
   * restore), so re-reading it per body per tick to answer "is anything heavy
   * near me" was thousands of wasm calls for an answer that had not moved.
   * Read by the heavy index behind `nearby`'s `minMass` filter.
   */
  mass: number
  /** `mass` has been read on a tick later than the body's first — see the
   *  comment where it is set. Until then the heavy index refreshes it. */
  massFresh: boolean
  /** The `stepEpoch` this body was created on, so the refresh above can tell
   *  "later than its first tick" without a clock. */
  bornEpoch: number
  /** Live Rapier body type — creation + the three setBodyType sites keep it
   *  true. Read by the per-tick body passes so 10k+ bodies stop paying an
   *  isDynamic() wasm call each to answer a question that almost never
   *  changes. Restore mirrors init from the LIVE body (the `sensor` rule). */
  dynamic: boolean
  /**
   * "Probably asleep — verify with ONE wasm call before trusting." Set where
   * WE sleep a body (hibernate grant via the cap, kill floor, rest op) and
   * when a still run reaches STILL_ASLEEP_HINT; cleared by cap.wake, the rest
   * op's wake, and any observation that the body is actually awake — so a
   * contact- or joint-woken body self-heals on the next still pass. The one
   * mover that does NOT wake what it moves (pinParts, wake:false by design)
   * clears the hint by hand; keep that invariant if another wake-false
   * transform write ever appears.
   */
  asleep: boolean
  /**
   * PHANTOM (ADR 0047): the body is fixed-type and colliderless — a free
   * transform holder the owning script moves by hand. Set/cleared only by
   * `setEntityPhantom`; import re-derives it from the live body (a fixed
   * Rapier type under a non-fixed PartDef can mean nothing else). While
   * true: the caps route `velocity`/`setVelocity` through `phantomVel`, the
   * still pass trusts the sleep hint without a wasm verify, the wire's
   * awake gate reads `still` instead of `isSleeping` (a fixed body reports
   * awake forever), and the opt-in ray sweep tests the primitive by hand.
   */
  phantom: boolean
  /**
   * The phantom's LOGICAL velocity — what `setVelocity` stored and what the
   * wire streams so replicas integrate smoothly. A pure cache of the owning
   * script's hashed state (the brain re-asserts it every think), so it is
   * NOT hashed and arrives zeroed after an import, self-healing within one
   * think. Alloc-once; only meaningful while `phantom`.
   */
  phantomVel: V3
  /**
   * The sim tick on which this body was last woken through `cap.wake` or a
   * motor write. A second `wakeUp()` in the same tick is a crossing that
   * changes nothing — the wake resets a sleep timer that is already zero —
   * so the motor path skips it; `cap.sleep()` clears the stamp so a
   * wake→sleep→wake sequence still lands (ADR 0086).
   */
  wokeTick: number
  /**
   * Cached script capabilities for this body, keyed by the entity acting
   * through them (`via` decides authority-taking, everything else reads live
   * state through `ref()`). A crowd's proximity queries were building a
   * ~25-closure BodyCap per RESULT per tick — measured 2026-08-12: memoizing
   * this was −64% of a 60-zombie crush tick and −37% at 800 spread. Safe for
   * the same STRUCTURAL reason as `groupBits`: `importState` builds fresh
   * BodyRecs, so a resynced body arrives with no cache, and despawn drops the
   * rec — a cap can never outlive the body it wraps. WeakMap so a despawned
   * via-entity's entry is GC-able, and never iterated (determinism-safe).
   */
  caps?: WeakMap<EntityInst, BodyCap>
  capNeutral?: BodyCap
  /** Def-local part placement — the rider mount-snap re-applies the def layout. */
  localPos: V3
  localRot: Q4
  rb: RAPIER.RigidBody
  // Double-buffered transforms for render interpolation.
  prevPos: V3
  prevRot: Q4
  currPos: V3
  currRot: Q4
  // Visual error offsets banked when remote authoritative state is applied;
  // the renderer adds these (decaying) so corrections never pop.
  errPos: V3
  errRot: Q4
  /**
   * Ticks the transform has been EXACTLY unchanged (a sleeping island reads
   * back bit-identical floats) — maintained by the post-step interpolation
   * copy, consumed by the render pools: a still body with a written matrix
   * and an empty error bank composes to the bits the slot already holds, so
   * the per-frame lerp/slerp/compose is skipped. A horde's worth of parked
   * doll parts made this loop a measured frame cost. Self-healing: any real
   * move (physics, teleport, stream re-seat) resets it through the compare.
   */
  still: number
  /** The pools wrote this body's matrix while `still` ≥ 1 — the skip is
   *  valid only after the constant pose has actually landed in the buffer.
   *  Render-owned (set in pools.frame), like the errPos decay. */
  stillWritten: boolean
}

export class EntityInst {
  possessedBy: number | null = null
  possessedSeat = ''
  /**
   * Who sits where — real SeatDef seats only (control possession of a pawn
   * has no SeatDef and no entry here). The `drives` seat's occupant is also
   * possessedBy; everyone else is a passenger riding a mount.
   */
  occupants: Record<string, number> = {}
  /** What's worn where: slot name → item entity id (op-replicated, hashed).
   *  The worn item's pose is DERIVED from this on every replica (the gear pin
   *  pass) — it never streams. See EntityDef.slots / AttachSpec. */
  gear: Record<string, number> = {}
  partIds = new Map<string, number>()
  joints = new Map<string, RAPIER.ImpulseJoint>()
  /** Serializable PRNG state — survives export/import and authority handoff. */
  rngState = 0
  /** Confirmed authority (from the ordered op stream). */
  authHolder: number | null = null
  authSeq = 0
  /** Local optimistic take, awaiting server confirmation. */
  optimisticMine = false
  restTicks = 0
  restPending = false
  /** Sim tick a prediction correction last shifted this entity's bodies —
   *  replica-local, never serialized. Scripts read it via ctx.wasCorrected
   *  to disarm Δv-based impact detectors for that one tick: a reconcile
   *  snap is not a physical hit (the forged-stagger fix). */
  correctedAtTick = -1
  /**
   * Replicated animation intent — base pose (AnimState), modifier bits
   * (AnimFlags), one-shot action (AnimAction) + its trigger sequence, and aim
   * pitch (rad). Written by the holder's script via ctx.setAnim/triggerAnim,
   * carried on the state stream, read only by the render-side rig — never by
   * sim logic, never hashed. (WIELD/CROUCH/AIM are also read by the replica
   * derived-pin pass in step(), which is render-adjacent, not authority sim.)
   */
  animState = 0
  animFlags = 0
  animAction = 0
  animActionSeq = 0
  /**
   * Replicated muscle TONE, as six packed unit lanes (math.ts) — written by
   * the holder's script via `ctx.setTone`, carried on the state stream, read
   * only by the render-side rig.
   *
   * OPAQUE here on purpose: the engine no more knows that lane 2 is a left
   * arm than it knows what `animFlags` bit 3 means. A character's script owns
   * the region vocabulary (`@schizo/body`'s muscle.ts for the stock humanoid)
   * and its rig names the lane per drawn bone, so this stays one more
   * render-intent number rather than the engine learning about anatomy.
   *
   * Defaults to every lane at 1 = "fully toned" = the rig owns the pose
   * completely, which is what an entity with no muscles at all should say.
   */
  animTone = UNIT_LANES_FULL
  /** Eased aim pitch the derivations use (gun pin, rig head). On a NON-holder
   *  it eases toward aimPitchWire each tick so remote aim is smooth 60Hz, not
   *  20Hz-stepped; on the holder it's the live value from its own script. */
  aimPitch = 0
  /** The last streamed aim pitch — the ease target on remotes. */
  aimPitchWire = 0
  ctx!: Ctx

  /** Resolved crouch-fold collider spec (def.foldCollider run through the spawn
   *  params). The
   *  derive path reads this, not the def, so it never re-resolves per tick. */
  readonly foldCollider?: { flag: number; stand: number; fold: number }

  /** Resolved rider capsule half-height (def.riderHalf run through spawn params)
   *  — this entity's OWN half when it rides a seat. The seat pin reads it to
   *  size-shift the mount (see SeatDef.riderHalf), so the engine needs no
   *  body-model knowledge; a rider def without it → no size shift. */
  readonly riderHalf?: number

  /**
   * This body's size & shape (ADR 0007), resolved once from the `morph` spawn
   * param. Authoritative SIM state, not decoration: it sizes the capsule, the
   * mass and the doll, so it has to ride the spawn op where every replica and
   * every late joiner sees the same value.
   *
   * Every entity has one because the common case costs nothing — no `morph`
   * param means the shared `DEFAULT_MORPH` reference, not a fresh identity
   * object — and a branch-free read beats an optional here. A crate's morph is
   * the identity, which is exactly as meaningful as a crate's arm reach: read
   * this only for entities that ARE bodies. Dims are deliberately NOT stored
   * beside it; `deriveBodyDims` memoizes per morph object (morphs never mutate
   * after spawn), so per-tick readers like the gear pin cost a WeakMap hit and
   * a world of props pays nothing for a measurement it will never read.
   */
  readonly morph: BodyMorph

  constructor(
    public readonly id: number,
    public readonly defName: string,
    public readonly def: EntityDef,
    public readonly params: SpawnParams,
    public state: Record<string, unknown>,
    public owner: number,
  ) {
    this.foldCollider = def.foldCollider ? resolveFactory(def.foldCollider, params) : undefined
    this.riderHalf = def.riderHalf !== undefined ? resolveFactory(def.riderHalf, params) : undefined
    const m = params.morph
    this.morph = m === undefined ? DEFAULT_MORPH : normalizeMorph(m as PartialMorph)
  }
}

export class SimWorld {
  /** Stream-puppet samples (def.streamPuppet): the last two applied part
   *  states per entity, so deriveRemoteState can place a script-less doll
   *  ALONG the stream between packets instead of letting gravity collapse
   *  what the authority says is rising. */
  /** ADR 0032's dwell counter, hub-side only: how many consecutive ticks an
   *  entity's pose tail has been unreadable. Not hashed, not serialized — a
   *  send-side heuristic, so a replica that never trims simply never fills
   *  it. Cleared with the puppet track on despawn. */
  private poseTrimHold = new Map<number, { tick: number; held: number }>()
  private puppetTrack = new Map<number, {
    prevTick: number
    prev: Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }>
    currTick: number
    curr: Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }>
    /** RAW length of the newest sample, BEFORE the carried tail extends it —
     *  growth against this is a stream re-entry, which snaps (see below). */
    rawLen?: number
    /** The root collider's packed groups saved while the derived RAGDOLL
     *  ghost holds (restored when the pawn stands). */
    rootGroups?: number
    /** Per-part packed groups saved while the RAGDOLL crash groups hold. */
    partGroups?: number[]
    /** Parts switched to kinematic while RAGDOLL-puppeted — they push the
     *  world (a solid corpse, as on the hub) but cannot be pushed (no
     *  teleport-into-solver energy pump). */
    kinematic?: boolean
    /** The stream went silent (STREAM_STALE_TICKS) and the parts were parked
     *  asleep at their last pose — placement is skipped until it resumes. */
    staleParked?: boolean
    /** The eased root-rigid lead offset (m) — ADR 0039, SimConfig.puppetLead.
     *  Kept on the track so it decays continuously across segments instead
     *  of stepping with them. */
    leadX?: number
    leadY?: number
    leadZ?: number
  }>()

  /** Entities whose `remoteHoldJoints` velocity-0 hold has been applied while
   *  remote-held. The hold is idempotent (velocity 0, unlimited force —
   *  nothing else touches those motors on a non-holder), so re-writing all 12
   *  of a doll's joints every tick was ~30 wasm calls per remote creature for
   *  a no-op — the match client's single biggest horde tax. Cleared per
   *  entity on any tick it is NOT remote-held (a returning local script may
   *  have reconfigured motors) and wholesale on importState (fresh joints,
   *  same structural argument as BodyRec.groupBits). Dead ids linger
   *  harmlessly — ids are never reused. */
  private remoteHoldApplied = new Set<number>()

  /** Remote-held stream puppets parked WITHOUT ever having streamed — born
   *  outside this client's interest (ADR 0028), so no packet ever built a
   *  puppet track. Parked once at their spawn pose; the first packet that
   *  arrives creates the track and its placement wakes the parts. */
  private unstreamedParked = new Set<number>()

  tick = 0
  /** The identity every entity ctx hands out as `ctx.worldKey` — see the Ctx
   *  doc for the contract. One per SimWorld for its whole life (snapshot
   *  restore keeps it: same world object, same key). */
  readonly worldKey: object = Object.freeze({})
  readonly entities = new Map<number, EntityInst>()
  readonly bodies = new Map<number, BodyRec>()
  /** Bodies that jumped further than any body could honestly move this tick,
   *  awaiting root-relative classification (`classifySnaps`). Reused across
   *  ticks rather than reallocated — it is empty on nearly every one, and this
   *  sits in the per-tick body loop. Render-only; never hashed or serialized,
   *  and always drained within the tick that fills it. */
  private snapCandidates: BodyRec[] = []
  private colliderToBody = new Map<number, number>()
  /**
   * Narrow-phase contact filter honoring EntityDef.selfCollide === false: drop
   * any contact whose two colliders belong to the same entity INSTANCE. Only
   * colliders of flagged entities carry the FILTER_CONTACT_PAIRS hook bit, so
   * Rapier invokes this for just their candidate pairs — everyone else never
   * reaches it. Pure function of colliderToBody, so it's deterministic and
   * identical on every replica; nothing about it goes on the wire.
   */
  private readonly physicsHooks: RAPIER.PhysicsHooks = {
    filterContactPair: (c1: number, c2: number): RAPIER.SolverFlags | null => {
      const b1 = this.colliderToBody.get(c1)
      const b2 = this.colliderToBody.get(c2)
      return b1 !== undefined && b2 !== undefined && entityIdOf(b1) === entityIdOf(b2)
        ? null
        : this.R.SolverFlags.COMPUTE_IMPULSE
    },
    // Sensors keep default behavior — the intersection hook bit is never set.
    filterIntersectionPair: () => true,
  }
  /** Reverse gear index: worn item id → who wears it where. Maintained by the
   *  gear op / import / despawn; read by the stream skip, rest skip, and pin —
   *  and, through {@link wornOn}, by the render side. */
  private wornBy = new Map<number, { wearer: number; slot: string }>()
  private inputs = new Map<number, InputFrame>()
  private neutral = neutralInput()
  private scriptNextId = SCRIPT_ID_BASE
  private pendingScriptOps: Op[] = []
  /** Runtime inter-entity joints (weld/hinge tools). */
  private worldJoints = new Map<
    number,
    { joint: RAPIER.ImpulseJoint; a: number; b: number; op?: WorldJointOp }
  >()

  onBodyAdded: ((rec: BodyRec) => void) | null = null
  onBodyRemoved: ((rec: BodyRec) => void) | null = null

  /**
   * Required for physicsHooks to run AT ALL: the JS glue only routes hooks
   * into wasm on the stepWithEvents path — world.step(undefined, hooks)
   * silently drops them (verified in rapier.mjs). autoDrain keeps it empty;
   * no collider sets ActiveEvents, so nothing is ever collected anyway.
   */
  private eventQueue: RAPIER.EventQueue

  private constructor(
    private R: RapierModule,
    public world: RAPIER.World,
    private cfg: SimConfig,
  ) {
    this.eventQueue = new R.EventQueue(true)
  }

  static async create(cfg: SimConfig): Promise<SimWorld> {
    const R = await initPhysics()
    await initHash()
    const g = cfg.gravity ?? [0, -9.81, 0]
    const world = new R.World({ x: g[0], y: g[1], z: g[2] })
    world.timestep = DT
    world.numSolverIterations = cfg.solverIterations ?? DEFAULT_SOLVER_ITERATIONS
    return new SimWorld(R, world, cfg)
  }

  /** Release the WASM-side physics world (bodies/colliders/joints included).
   *  The SimWorld must not be touched afterward. Anything that churns worlds
   *  (the anim studio's scrub resets, world-per-case tests) must call this —
   *  the wasm heap only grows, and GC of the JS wrapper never frees the
   *  rust-side memory, so abandoned worlds are a hard leak. */
  dispose(): void {
    this.world.free()
    this.eventQueue.free() // wasm-owned like the world — leaks per studio reset otherwise
  }

  setInput(client: number, frame: InputFrame): void {
    this.inputs.set(client, frame)
  }

  /** Bind replica identity + authority hooks (e.g. once the server assigns us a client id). */
  reconfigure(
    patch: Pick<
      SimConfig,
      | 'localClient'
      | 'onLocalTake'
      | 'onLocalRest'
      | 'onLocalSeatRequest'
      | 'onLocalUnseat'
      | 'onLocalGearRequest'
      | 'onLocalRagdoll'
      | 'onLocalHitRequest'
      | 'onLocalDetach'
      | 'onHeldScriptSpawn'
      | 'onHeldScriptDespawn'
      | 'onDefAdded'
      | 'puppetLead'
    >,
  ): void {
    Object.assign(this.cfg, patch)
  }

  /** Advance one fixed tick: ops → scripts → physics. */
  step(envelopes?: OpEnvelope[]): void {
    // Stale every per-tick index that rebuilds on demand (the peer index).
    this.stepEpoch++
    if (envelopes && envelopes.length > 0) {
      const sorted = [...envelopes].sort((a, b) => a.seq - b.seq)
      for (const env of sorted) this.applyOp(env.op)
    }
    // Script-driven ops queued during the previous tick — identical on every
    // replica, so they apply locally with deterministic ids.
    if (this.pendingScriptOps.length > 0) {
      const sops = this.pendingScriptOps
      this.pendingScriptOps = []
      for (const op of sops) this.applyOp(op)
    }
    // Every op that can move a client between seats has now been applied, so
    // the seat index is rebuilt exactly once here and read O(1) all tick.
    this.rebuildSeatIndex()
    // The flow field's budgeted expansion (ADR 0013) — only if it exists.
    if (this.flowField) this.flow().tick()
    const me = this.cfg.localClient ?? 0
    for (const ent of this.entities.values()) {
      if (!ent.def.onTick) continue
      // Scripts run on the authority holder only. Neutral entities run
      // everywhere — they're deterministic, so every replica agrees.
      const holder = this.effectiveHolder(ent)
      if (holder !== null && holder !== me) continue
      try {
        ent.def.onTick(ent.ctx)
      } catch (err) {
        console.error(`script error in ${ent.defName}#${ent.id} onTick:`, err)
      }
    }
    // Derive per-tick remote state for non-holders BEFORE the step: ease aim
    // pitch (smooth 60Hz, not 20Hz steps) and fold the crouch collider from the
    // replicated flag (ADR 0006). Entities we own were driven above.
    this.deriveRemoteState(me)
    // The water's forces (ADR 0105) — after every script has had its say and
    // before the solver reads the impulses.
    this.floatBodies()
    this.world.step(this.eventQueue, this.physicsHooks)
    // NOT read here: Rapier's active set (`forEachActiveRigidBody`). It looked
    // like the way to make every "is it asleep?" below a field compare, and
    // it measured +4–7 % at rest-800: one wasm→JS callback per awake body
    // costs more than the boolean `isSleeping()` queries it replaces, which
    // return no wrapper object and are cheap (ADR 0086).
    // The kill floor (constant above): park escapees where they are. Sleep
    // stops the stream (anyAwake) and the local churn; zeroed velocity means
    // an improbable later wake resumes at rest, not at terminal velocity.
    // Kinematic (stream-puppeted) parts are exempt — their pose belongs to
    // the stream that drives them.
    for (const rec of this.bodies.values()) {
      // `asleep` is trusted un-verified here: a sleeping body cannot be
      // falling, and a stale hint is cleared by the still pass below this
      // same tick — the check is merely deferred one tick, for a net that
      // exists to catch multi-second free-falls.
      if (!rec.dynamic || rec.asleep) continue
      // A phantom is moved by its script, which owns its grounding — and a
      // fixed body cannot be slept or velocity-parked anyway (ADR 0047).
      if (rec.phantom) continue
      const rb = rec.rb
      if (rb.isSleeping()) continue
      if (rb.translation().y < KILL_FLOOR_Y) {
        rb.setLinvel({ x: 0, y: 0, z: 0 }, false)
        rb.setAngvel({ x: 0, y: 0, z: 0 }, false)
        rb.sleep()
        rec.asleep = true
      }
    }
    this.tick++
    if (me !== 0) this.authorityPass(me)
    // Derived-state placement: on replicas that don't run the owning script,
    // pin riders / wielded weapons / worn gear to what WE see, never the
    // owner's laggy stream. Runs right after the step + authority pass so the
    // pins win each tick. (Extracted from step() — same three passes.)
    this.applyDerivedPlacements(me)
    for (const rec of this.bodies.values()) {
      if (rec.fixed) continue
      // Sleeping fast path: a verified-asleep body cannot have moved, so the
      // two transform reads + seven compares below collapse to one boolean
      // wasm call. Verification is NOT optional — every mover wakes what it
      // moves (or clears the hint by hand: pinParts), so isSleeping() false
      // here is exactly "something moved this body"; fall through and track.
      // still must already be > 0 so prev/curr hold the settled pose.
      if (rec.asleep && rec.still > 0) {
        // A phantom's hint needs no wasm verify: nothing but the caps can
        // move it, and those clear the hint by hand (ADR 0047). A fixed body
        // would in fact verify-FAIL forever — Rapier reports it awake.
        if (rec.phantom || rec.rb.isSleeping()) {
          rec.still++
          continue
        }
        rec.asleep = false
      }
      const t = rec.rb.translation()
      const r = rec.rb.rotation()
      // Stillness bookkeeping for the render pools' matrix skip (see
      // BodyRec.still). Exact-equality on the read-back floats: a sleeping
      // body reproduces them bit-for-bit; anything that moved — solver,
      // teleport, stream re-seat — misses and resets. At still ≥ 1 the
      // window is already prev == curr == rb, so the copy itself can skip.
      const same =
        t.x === rec.currPos[0] && t.y === rec.currPos[1] && t.z === rec.currPos[2] &&
        r.x === rec.currRot[0] && r.y === rec.currRot[1] && r.z === rec.currRot[2] && r.w === rec.currRot[3]
      if (same && rec.still > 0) {
        rec.still++
        // Once per stillness run (===, see the constant), dynamic bodies only:
        // an at-rest kinematic puppet never sleeps and would verify-fail every
        // tick forever.
        if ((rec.dynamic || rec.phantom) && rec.still === STILL_ASLEEP_HINT) rec.asleep = true
        continue
      }
      rec.still = same ? 1 : 0
      if (!same) rec.stillWritten = false
      rec.prevPos[0] = rec.currPos[0]; rec.prevPos[1] = rec.currPos[1]; rec.prevPos[2] = rec.currPos[2]
      rec.prevRot[0] = rec.currRot[0]; rec.prevRot[1] = rec.currRot[1]; rec.prevRot[2] = rec.currRot[2]; rec.prevRot[3] = rec.currRot[3]
      rec.currPos[0] = t.x; rec.currPos[1] = t.y; rec.currPos[2] = t.z
      rec.currRot[0] = r.x; rec.currRot[1] = r.y; rec.currRot[2] = r.z; rec.currRot[3] = r.w
      // A TELEPORT IS NOT A MOVE — snap the render window instead of playing
      // it ([ADR 0034](../../../../docs/decisions/0034-a-local-teleport-snaps-the-render-window.md)).
      // `sampleBodyPose` is a raw prev→curr lerp, so a script that teleports a
      // body leaves the renderer a segment to sweep along: the thing is drawn
      // strung out across the gap for that tick's frames. PART_SNAP_M already
      // states this doctrine — and its own comment names dollCrash's
      // stale-doll re-lay — but it was only ever applied on the PUPPET lane
      // (applyEntityState), so every LOCAL relay went on sweeping. Solo has no
      // puppets at all, so solo had no guard whatsoever.
      //
      // Measured on a six-zombie fight: 167 drawn limb sweeps in 2600 ticks,
      // worst 18.8 m of forearm crossing the screen in one tick — the
      // "flickering limbs in the air" report. The doll LOD's wake is the big
      // source (the doll parks where it slept, the capsule walks tens of
      // metres on, and the pin's SNAP re-lays the whole doll at once).
      //
      // Classification is DEFERRED to `classifySnaps` below, because deciding
      // it needs the part's motion relative to its ROOT (see PART_SNAP_M) and
      // the root's own window is only current once this pass has reached it —
      // which depends on `bodies` iteration order. Collecting first and
      // judging after is order-independent by construction.
      //
      // What stays here is the cheap rejection: PART_SNAP_MIN_SQ is the
      // smallest jump any body of any size could call a teleport, so the
      // common case (a body moving at a plausible speed, or not at all) costs
      // one compare and never touches the candidate list. Render-only fields —
      // not hashed, not streamed.
      const jx = rec.currPos[0] - rec.prevPos[0]
      const jy = rec.currPos[1] - rec.prevPos[1]
      const jz = rec.currPos[2] - rec.prevPos[2]
      if (jx * jx + jy * jy + jz * jz > PART_SNAP_MIN_SQ) this.snapCandidates.push(rec)
    }
    this.classifySnaps()
  }

  /**
   * Second half of the local-lane teleport gate (ADR 0034): decide which of
   * this tick's jumpers were TELEPORTED and collapse their render window onto
   * the new pose, so `sampleBodyPose` draws them AT it instead of sweeping to
   * it.
   *
   * A part snaps when EITHER test fires, which is the same two-level shape the
   * puppet lane uses (`teleport || residual`):
   *
   * - **Its root's ABSOLUTE jump.** A root that moved a body length in one
   *   tick was placed, not driven, and the whole assembly went with it — so
   *   every part of it snaps. Without this half a placed body's limbs would
   *   have a residual of ~zero and get swept the entire distance.
   * - **Its own jump RELATIVE to that root.** This is what keeps a tumbling
   *   body smooth: an arm whipping faster than the root it hangs off is
   *   honest motion, while a limb the doll LOD re-laid moves under a root
   *   that did not.
   *
   * Note what this does NOT buy on this lane, so nobody re-derives it: when a
   * body flies fast enough for its LIMBS to clear the gate, its ROOT usually
   * has too (they travel together at 60 Hz), so the first test fires and the
   * assembly snaps anyway. That cost is ADR 0034's, taken knowingly — one tick
   * of smoothing on a body already doing 87 m/s. The win here is the narrower
   * case of a part outrunning its own root, plus the body scaling.
   *
   * Runs only over bodies that cleared PART_SNAP_MIN_SQ, which is nearly
   * always none — the list is reused rather than reallocated for the same
   * reason.
   *
   * ORDER-INDEPENDENT, though it reads as if it might not be: a root that has
   * already snapped reports a zero window, so a limb judged after it measures
   * its own full jump as the residual — and that jump is at least the root's,
   * which already cleared the limit. Snapping first or last reaches the same
   * verdict, which is why this needs no pre-pass over the roots.
   */
  private classifySnaps(): void {
    const cands = this.snapCandidates
    if (cands.length === 0) return
    for (const rec of cands) {
      const ent = this.entities.get(rec.entityId)
      // No entity (a body mid-despawn) leaves the canonical threshold and the
      // absolute test — the pre-0034 behaviour, which is the safe default.
      const dims = ent === undefined ? BODY : deriveBodyDims(ent.morph)
      const limit = partSnapDist2(dims)
      let dx = rec.currPos[0] - rec.prevPos[0]
      let dy = rec.currPos[1] - rec.prevPos[1]
      let dz = rec.currPos[2] - rec.prevPos[2]
      const rootId = ent?.partIds.values().next().value
      let rooted = false
      if (rootId !== undefined && rootId !== rec.id) {
        const root = this.bodies.get(rootId)
        if (root !== undefined) {
          const rx = root.currPos[0] - root.prevPos[0]
          const ry = root.currPos[1] - root.prevPos[1]
          const rz = root.currPos[2] - root.prevPos[2]
          if (rx * rx + ry * ry + rz * rz > limit) rooted = true
          dx -= rx
          dy -= ry
          dz -= rz
        }
      }
      if (rooted || dx * dx + dy * dy + dz * dz > limit) {
        rec.prevPos[0] = rec.currPos[0]; rec.prevPos[1] = rec.currPos[1]; rec.prevPos[2] = rec.currPos[2]
        rec.prevRot[0] = rec.currRot[0]; rec.prevRot[1] = rec.currRot[1]; rec.prevRot[2] = rec.currRot[2]; rec.prevRot[3] = rec.currRot[3]
      }
    }
    cands.length = 0
  }

  /**
   * Pin every derived-placement entity for this tick — riders to their seat,
   * wielded weapons to their onDerivePlacement pose, worn gear to its slot — on
   * replicas that don't run the owning script (the holder pins them itself). All
   * three suppress error-smoothing via pinParts so no replica eases toward the
   * stale streamed body.
   */
  private applyDerivedPlacements(me: number): void {
    // Riders are derived state: pin flagged entities whose owner is seated
    // to the mount, on replicas that don't run their script. Their owner's
    // stream lags OUR view of the vehicle by the playout delay — trusting
    // it drags the rider out of the seat at speed (and back when stopped).
    for (const ent of this.entities.values()) {
      if (!ent.def.ridesOwnerSeat) continue
      const holder = this.effectiveHolder(ent)
      if (holder === null || holder === me) continue // script-side rides it
      const seat = this.ownerSeatRecOf(ent)
      if (!seat) continue
      this.pinParts(ent.partIds.values(), seat.pos, seat.rot, seat.vel, true, seat.rec)
    }
    // Wielded weapons are derived the same way: on a NON-holder, pin the weapon
    // to the pose its onDerivePlacement computes from the wielder pawn WE see —
    // not the streamed body, which a remote replica would physics-simulate
    // between packets (gravity sag + the pin's fake velocity → jitter). The
    // holder pins it itself via onUse. WHICH weapon rides WHICH hand is the
    // shared `wieldPairs` rule — the same answer the render rig
    // reads, so the pin and the reaching arms can never disagree.
    for (const { weapon: ent, pawn } of this.wieldPairsForTick().values()) {
      if (!ent.def.onDerivePlacement) continue
      const holder = this.effectiveHolder(ent)
      if (holder === null || holder === me) continue // holder's onUse pins it
      const prec = this.bodies.get(pawn.partIds.values().next().value ?? -1)
      if (!prec) continue
      const pt = prec.rb.translation()
      const pr = prec.rb.rotation()
      const yawQ: Q4 = [pr.x, pr.y, pr.z, pr.w]
      const wc: WielderCtx = {
        eye: [0, 0, 0],
        fwd: [0, 0, 0],
        look: qMul(yawQ, qAxisAngle([1, 0, 0], pawn.aimPitch)),
        bodyPos: [pt.x, pt.y, pt.z],
        yaw: yawQ,
        vel: [0, 0, 0],
        crouched: (pawn.animFlags & AnimFlags.CROUCH) !== 0,
        wielder: pawn.id,
        use: false,
        aim: (pawn.animFlags & AnimFlags.AIM) !== 0,
        drop: false,
        // The item's own replicated flags (ADR 0031): the one channel a
        // derive script has into the holder's script-side facts (a reload
        // in progress, a latch) — its local script state is stale here.
        itemFlags: ent.animFlags,
      }
      let pose: { pos: V3; rot: Q4 }
      try {
        pose = ent.def.onDerivePlacement(ent.ctx, wc)
      } catch (err) {
        console.error(`script error in ${ent.defName}#${ent.id} onDerivePlacement:`, err)
        continue
      }
      // The derived pose is used verbatim (no localPos compose) — a wielded
      // item is one body pinned exactly where onDerivePlacement put it.
      // errFrom = the wielder: the gun eases through packet corrections in
      // lockstep with the hands that hold it.
      this.pinParts(ent.partIds.values(), pose.pos, pose.rot, [0, 0, 0], false, prec)
    }
    // Worn gear is derived state (the rider-pin sibling): EVERY replica —
    // including the wearer's own — pins each geared item to its wearer's slot
    // anchor. The gear map is op-replicated, the wearer's body streams anyway,
    // so the item itself costs zero bandwidth (its stream is skipped/dropped).
    for (const ent of this.entities.values()) {
      const slotDefs = ent.def.slots
      if (!slotDefs) continue
      let wrec: BodyRec | undefined // lazily resolved — only wearers with gear pay
      for (const slot in ent.gear) {
        const sd = slotDefs[slot]
        const item = this.entities.get(ent.gear[slot])
        if (!sd || !item) continue
        wrec ??= this.bodies.get(ent.partIds.values().next().value ?? -1)
        if (!wrec) break
        const wt = wrec.rb.translation()
        const wq = wrec.rb.rotation()
        const wRot: Q4 = [wq.x, wq.y, wq.z, wq.w]
        const crouched = (ent.animFlags & AnimFlags.CROUCH) !== 0
        const authored = crouched && sd.anchorCrouched ? sd.anchorCrouched : sd.anchor
        // A slot anchor is a spot ON A BODY, so it scales with that body
        // (ADR 0007): laterally and fore-aft with the shell, vertically with
        // height. Left authored, a 1.8× wearer holsters its pistol 0.096 m
        // INSIDE its own hip and a 0.65× one wears it floating 0.099 m clear.
        // At identity every factor is exactly 1 and this is bit-identical, so
        // the goldens do not move. The ITEM's own `attach.offset` is added
        // after and deliberately does NOT scale — a pistol is the same pistol
        // whoever wears it.
        const anchor = scaleSlotAnchor(authored, deriveBodyDims(ent.morph))
        const att = item.def.attach
        const local: V3 = att?.offset ? vAdd(anchor, att.offset) : anchor
        const base = vAdd([wt.x, wt.y, wt.z], qRotate(wRot, local))
        let rot: Q4 = wRot
        if (sd.rot) rot = qMul(rot, sd.rot)
        if (att?.rot) rot = qMul(rot, att.rot)
        rot = qNorm(rot)
        const wv = wrec.rb.linvel()
        this.pinParts(item.partIds.values(), base, rot, [wv.x, wv.y, wv.z], true, wrec)
      }
    }
  }

  /**
   * THE wielder↔weapon pairing: which held wieldable rides which
   * client's hand, from REPLICATED inputs only — confirmed-or-own
   * authority (effectiveHolder), the WIELD/HOLSTER flags, and the
   * op-replicated gear map. ONE rule, three consumers: the sim derive-pin
   * pass, the stream-drop guard, and the render rig's arm maps — so "gun
   * pinned to the hand but arms refusing to reach" is impossible by
   * construction (they read the same answer). Exclusions, mirrored from
   * the rig's hard-won rules: WORN items live on a body slot (no hand
   * reaches, the gear pin owns them); a HOLSTERING wielder's weapons are
   * mid-stow (no hand); seats-def entities never contribute flags (their
   * animFlags carry per-def lamp namespaces, not the pawn vocabulary).
   * First qualifying weapon per client in entity order wins — ambiguity
   * exists only while a client holds several non-worn wieldables (the
   * swap window), and both sides of the render agree on the winner.
   */
  /**
   * Who wears this entity, and in which slot? Null when nothing does.
   *
   * A READ of the reverse index the gear op already maintains — no scan, no
   * second copy. It is exposed because the render side keeps needing it and
   * kept rebuilding it: `RigRenderer` walks every entity's `gear` once a frame
   * to draw a worn item on its wearer's bone socket, and the particle emitters
   * need the same answer to know whether a jetpack's host is flying
   * (ADR 0077). Two private reconstructions of a map the sim maintains is the
   * duplication, not the accessor.
   *
   * Read-only by construction: the returned record is the index's own, and
   * nothing outside the op handlers ever writes it.
   */
  wornOn(itemId: number): { wearer: number; slot: string } | null {
    return this.wornBy.get(itemId) ?? null
  }

  wieldPairs(): Map<number, { weapon: EntityInst; pawn: EntityInst }> {
    const wielding = new Map<number, EntityInst>()
    const holstering = new Set<number>()
    for (const e of this.entities.values()) {
      if (e.def.wieldable || e.def.seats) continue
      if ((e.animFlags & AnimFlags.WIELD) !== 0 && !wielding.has(e.owner)) wielding.set(e.owner, e)
      if ((e.animFlags & AnimFlags.HOLSTER) !== 0) holstering.add(e.owner)
    }
    const pairs = new Map<number, { weapon: EntityInst; pawn: EntityInst }>()
    for (const e of this.entities.values()) {
      if (!e.def.wieldable) continue
      if (this.wornBy.has(e.id)) continue
      const holder = this.effectiveHolder(e)
      if (holder === null || holstering.has(holder)) continue
      const pawn = wielding.get(holder)
      if (!pawn || pairs.has(holder)) continue
      pairs.set(holder, { weapon: e, pawn })
    }
    return pairs
  }

  private wieldPairsMemo: Map<number, { weapon: EntityInst; pawn: EntityInst }> | null = null
  private wieldPairsMemoTick = -1
  private wieldPairsMemoRev = -1

  /**
   * `wieldPairs()` for callers that run AFTER this tick's ops and scripts —
   * the derive-pin pass and the render systems (rig, models, aim), which
   * between them rebuilt it up to four times a frame from two full entity
   * walks each. Nothing can change a pairing between the step that produced
   * it and the next one, so one build per (tick, entity revision) is the same
   * map. The replica's applyEntityState path keeps the live builder: a state
   * packet lands between ticks.
   */
  wieldPairsForTick(): Map<number, { weapon: EntityInst; pawn: EntityInst }> {
    if (!this.wieldPairsMemo || this.wieldPairsMemoTick !== this.tick || this.wieldPairsMemoRev !== this.entitiesRev) {
      this.wieldPairsMemo = this.wieldPairs()
      this.wieldPairsMemoTick = this.tick
      this.wieldPairsMemoRev = this.entitiesRev
    }
    return this.wieldPairsMemo
  }

  /**
   * Pin an entity's parts to a derived anchor (rider seat / wielded pose / gear
   * slot). The pinned item never eases toward its OWN laggy stream — instead it
   * INHERITS the anchor body's visual error bank (`errFrom`) so it rides
   * through packet corrections in lockstep with the body it's attached to,
   * rather than snapping while that body eases. `composeLocal` folds each
   * part's local offset onto the anchor (riders + gear); a wielded body uses
   * the anchor pose VERBATIM. This is the one shared inner loop behind the
   * three derived-placement passes in step() — a fourth derived kind (mount,
   * tow-rope) reuses it, not a 4th copy.
   */
  private pinParts(
    partIds: Iterable<number>,
    anchorPos: V3,
    anchorRot: Q4,
    vel: V3,
    composeLocal: boolean,
    errFrom?: BodyRec,
  ): void {
    for (const bodyId of partIds) {
      const rec = this.bodies.get(bodyId)
      if (!rec || rec.fixed) continue
      const p = composeLocal ? vAdd(anchorPos, qRotate(anchorRot, rec.localPos)) : anchorPos
      const q = composeLocal ? qNorm(qMul(anchorRot, rec.localRot)) : anchorRot
      rec.rb.setTranslation({ x: p[0], y: p[1], z: p[2] }, false)
      rec.rb.setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }, false)
      rec.rb.setLinvel({ x: vel[0], y: vel[1], z: vel[2] }, false)
      rec.rb.setAngvel({ x: 0, y: 0, z: 0 }, false)
      // The one transform writer that deliberately does NOT wake its target:
      // a pinned body is being MOVED, so the sleep hint must not stand or the
      // still pass would skip the very reads that track the pin.
      rec.asleep = false
      if (errFrom) {
        // Inherit the ANCHOR's decaying visual error bank: the pin
        // pose tracks the anchor's post-correction sim body, so without
        // this the pinned item SNAPS through a packet correction while the
        // body it rides eases — the remote gun-vs-hands jitter. SET (never
        // add) a BY-VALUE copy each pin: the renderer decays both banks
        // with the same curve between pins (equal magnitude → same rate
        // branch) and each pin re-syncs them; aliasing the arrays would
        // double-decay the shared copy in pools.frame. Render-only fields
        // (the pools.ts exception) — never hashed, never on the wire.
        // Known approximation: the copied errRot rotates about the item's
        // own centre, not the anchor's (~cm-scale transient at grip
        // radius, decaying). The exact form composes the anchor's error
        // rotation around the anchor centre — build it only if this shows.
        rec.errPos[0] = errFrom.errPos[0]
        rec.errPos[1] = errFrom.errPos[1]
        rec.errPos[2] = errFrom.errPos[2]
        rec.errRot = [errFrom.errRot[0], errFrom.errRot[1], errFrom.errRot[2], errFrom.errRot[3]]
      } else {
        rec.errPos[0] = 0; rec.errPos[1] = 0; rec.errPos[2] = 0
        rec.errRot = qIdent()
      }
    }
  }

  /** Resize a capsule body's collider to `total` height (radius preserved),
   *  waking it to re-resolve contacts. Shared by ctx.setCapsuleHeight (the
   *  holder eases the fold) and deriveRemoteState (non-holders derive it).
   *  Collider dims are not hashed (ADR 0006). */
  setCapsuleShape(rec: BodyRec, total: number): void {
    if (rec.geom.kind !== 'capsule' || rec.rb.numColliders() === 0) return
    const radius = rec.geom.r
    const hh = Math.max(0, total / 2 - radius) // cylinder half-height, mirrors the capsule() helper
    if (hh === rec.geom.hh) return // already this size — skip the shape swap + wake (called every tick)
    // Fresh geom object — never mutate: BodyRec.geom aliases the shared def prim.
    rec.geom = { kind: 'capsule', hh, r: radius }
    rec.rb.collider(0).setShape(this.R.ColliderDesc.capsule(hh, radius).shape)
    rec.rb.wakeUp() // the smaller/larger collider must re-resolve its contacts
    rec.massFresh = false // the shape changed, so the cached mass did too
  }

  /**
   * Per-tick derivation for entities held by ANOTHER replica (our own are driven
   * by their script + authority). Runs before the physics step. Nothing hashed:
   * - **Aim pitch**: ease `aimPitch` toward the streamed `aimPitchWire`, turning
   *   the 20Hz wire steps into smooth 60Hz aim for the derived gun pin + rig head.
   * - **Crouch collider** (ADR 0006): SNAP the fold from the replicated flag —
   *   snapped, not eased, so every replica has an identical collider at a tick
   *   (a frame-timing ease would diverge a neutral prop resting on the pawn).
   */
  private deriveRemoteState(me: number): void {
    for (const ent of this.entities.values()) {
      const holder = this.effectiveHolder(ent)
      if (holder === null || holder === me) {
        // Not remote-held this tick: drop the motor-hold cache so a future
        // remote spell re-applies (the local script may reconfigure motors).
        if (ent.def.remoteHoldJoints !== undefined) this.remoteHoldApplied.delete(ent.id)
        continue // neutral / owned
      }
      ent.aimPitch += (ent.aimPitchWire - ent.aimPitch) * AIM_SMOOTH
      // Stream puppet (def.streamPuppet): place a script-less doll ALONG the
      // stream between packets — the muscles that hold it up run only where
      // the script does, so left dynamic it collapses for 3 ticks and the
      // next packet yanks it back (a whole get-up of ~1 m sawtooth, live).
      // Parts beyond the FIRST puppet whenever tone < full; ALL parts while
      // RAGDOLL (the capsule is ghosted-following there anyway). Capped
      // extrapolation past the newest sample; stream velocities throughout.
      if (ent.def.streamPuppet) {
        const track = this.puppetTrack.get(ent.id)
        // Never streamed at all (born outside this client's interest, ADR
        // 0028): park it once at its spawn pose — the same freeze a silent
        // stream gets below. The first packet to arrive builds the track and
        // its placement wakes the parts.
        if (track === undefined && !this.unstreamedParked.has(ent.id)) {
          this.unstreamedParked.add(ent.id)
          for (const bodyId of ent.partIds.values()) {
            const rec = this.bodies.get(bodyId)
            if (!rec || rec.fixed) continue
            rec.rb.setLinvel({ x: 0, y: 0, z: 0 }, false)
            rec.rb.setAngvel({ x: 0, y: 0, z: 0 }, false)
            rec.rb.sleep()
            rec.asleep = true
          }
        }
        const isRag = ent.animState === AnimState.RAGDOLL
        // Seated riders are derived, not streamed — their stream is dropped
        // (applyEntityState's ridesOwnerSeat return), so the track is stale;
        // the mount-snap pass owns their placement entirely.
        const seated = ent.def.ridesOwnerSeat === true && this.ownerSeatOf(ent) !== null
        // Derive the RAGDOLL capsule ghost, exactly like the crouch fold
        // above: hub-side the holder's script ghosts the capsule for the
        // tumble, but no script runs here — and an UN-ghosted capsule being
        // puppeted along the stream gets teleported INTO whatever stands
        // beside it every tick. The solver ejects the bystander, the
        // ejection trips ITS crash detector, the new local-only ragdoll adds
        // more contacts — the shove explosion, measured live at 250 km of
        // error bank. Membership stays, filter zeroes (the canonical ghost);
        // the def-authored groups come back the tick the pawn stands.
        if (track) {
          const rootRec = this.bodies.get(ent.partIds.values().next().value ?? -1)
          if (rootRec && !rootRec.fixed) {
            if (isRag && track.rootGroups === undefined) {
              // ENGAGE: ghost the capsule (hub-side the script did), give the
              // doll parts the crash-regime groups the def supplies (solid
              // corpse, as on the hub), and make EVERY puppeted part
              // KINEMATIC — it pushes bystanders exactly like the hub's
              // copy, but nothing can push IT, so teleporting it along the
              // stream cannot pump energy into the solver.
              track.rootGroups = rootRec.rb.collider(0).collisionGroups()
              for (let i = 0; i < rootRec.rb.numColliders(); i++)
                rootRec.rb.collider(i).setCollisionGroups(track.rootGroups & 0xffff0000)
              rootRec.groupBits = undefined // wrote the collider behind the cap
              // Mirror the flag the holder-side script write would have set:
              // nearby() skips ghosted bodies, and an unflagged ghost made a
              // replica's crowd force repel a corpse the hub walks through.
              rootRec.ghosted = true
              const sp = ent.def.streamPuppet
              const rag = typeof sp === 'object' ? sp : null
              track.partGroups = []
              track.kinematic = true
              let pi = 0
              for (const bodyId of ent.partIds.values()) {
                const i = pi++
                const rec = this.bodies.get(bodyId)
                if (!rec || rec.fixed) { track.partGroups.push(-1); continue }
                rec.rb.setBodyType(this.R.RigidBodyType.KinematicPositionBased, true)
                rec.dynamic = false
                if (i === 0 || !rag) { track.partGroups.push(-1); continue }
                track.partGroups.push(rec.rb.collider(0).collisionGroups())
                const bits = ((rag.ragdollGroup & 0xffff) << 16) | (rag.ragdollFilter & 0xffff)
                for (let c = 0; c < rec.rb.numColliders(); c++) rec.rb.collider(c).setCollisionGroups(bits)
                rec.groupBits = undefined // wrote the collider behind the cap
              }
            } else if (!isRag && track.rootGroups !== undefined) {
              // RELEASE: def-authored groups and dynamics come back the tick
              // the pawn stands; the regular regimes own it from here.
              for (let i = 0; i < rootRec.rb.numColliders(); i++)
                rootRec.rb.collider(i).setCollisionGroups(track.rootGroups)
              rootRec.groupBits = undefined // wrote the collider behind the cap
              rootRec.ghosted = (track.rootGroups & 0xffff) === 0
              track.rootGroups = undefined
              let pi = 0
              for (const bodyId of ent.partIds.values()) {
                const i = pi++
                const rec = this.bodies.get(bodyId)
                if (!rec || rec.fixed) continue
                if (track.kinematic) {
                  rec.rb.setBodyType(this.R.RigidBodyType.Dynamic, true)
                  rec.dynamic = true
                }
                const saved = track.partGroups?.[i] ?? -1
                if (saved >= 0) {
                  for (let c = 0; c < rec.rb.numColliders(); c++) rec.rb.collider(c).setCollisionGroups(saved)
                  rec.groupBits = undefined // wrote the collider behind the cap
                }
              }
              track.partGroups = undefined
              track.kinematic = undefined
            }
          }
        }
        // The puppet drives EVERY part of a live remote pawn, at every tone —
        // not just the downed one. At full tone the doll parts are dynamic
        // bodies NOTHING drives between packets (muscles run only where the
        // script does, at any tone), and walking is the worst case: feet
        // oscillate at stride frequency, so the between-packet coast misses
        // by half a stride and every packet teleport-yanks them back — 0.2 to
        // 0.7 m of error bank 20×/s on whichever player is MOVING (the
        // "one player is still twitching" live log, named by the bank probe).
        // THE STALE-STREAM FREEZE (ADR 0028 clause 5): a puppet whose stream
        // has gone silent — hibernating and fully settled, or filtered out
        // of this client's interest — is parked ONCE at its last pose
        // (velocities zeroed, parts slept) and placement is skipped until
        // the stream resumes. Without this a silent puppet was re-placed at
        // t=1 every tick forever: wasm writes for a body that cannot move.
        if (track && !seated) {
          const stale = this.tick - track.currTick > STREAM_STALE_TICKS
          if (stale && track.staleParked !== true) {
            track.staleParked = true
            for (const bodyId of ent.partIds.values()) {
              const rec = this.bodies.get(bodyId)
              if (!rec || rec.fixed) continue
              rec.rb.setLinvel({ x: 0, y: 0, z: 0 }, false)
              rec.rb.setAngvel({ x: 0, y: 0, z: 0 }, false)
              rec.rb.sleep()
              rec.asleep = true
            }
          } else if (!stale && track.staleParked === true) {
            track.staleParked = false
            for (const bodyId of ent.partIds.values()) {
              const rec = this.bodies.get(bodyId)
              if (!rec || rec.fixed) continue
              rec.rb.wakeUp()
              rec.asleep = false
            }
          }
        }
        if (track && !seated && track.staleParked !== true) {
          const span = Math.max(1, track.currTick - track.prevTick)
          // Play the stream prev→curr as INTERPOLATION, held at the newest
          // sample past t=1 — never extrapolated. Interpolation makes sample
          // swaps continuous by construction (the old segment's endpoint IS
          // the new segment's start); the hold makes LATE swaps continuous
          // too (extrapolating past the sample meant the next packet
          // snapped the overshoot back — a 0.25 m yank on a sprinting foot
          // whenever the application gap ran a tick long; the continuity
          // test measures all three regimes). Costs one send interval
          // (~50 ms) of extra remote latency, and a stream that dies simply
          // freezes at its last pose. Smooth-and-slightly-late beats yanked.
          let t = Math.min((this.tick - track.currTick) / span, 1)
          // A TELEPORT-class segment (respawn, a scripted setTranslation)
          // must SNAP, not play: interpolating it streaks the body across
          // the map, and the playback-slope velocity below would turn it
          // into a physical battering ram (a 1.2 m hub-side reseat became a
          // 24 m/s capsule on the replica — measured as a 206 m explosion
          // in the bystander test). Root-segment length classifies it.
          const r0p = track.prev[0]
          const r0c = track.curr[0]
          const tdx = r0c !== undefined && r0p !== undefined ? r0c.pos[0] - r0p.pos[0] : 0
          const tdy = r0c !== undefined && r0p !== undefined ? r0c.pos[1] - r0p.pos[1] : 0
          const tdz = r0c !== undefined && r0p !== undefined ? r0c.pos[2] - r0p.pos[2] : 0
          const teleport = tdx * tdx + tdy * tdy + tdz * tdz > 4 // > 2 m root jump
          if (teleport) t = 1
          // THE PUPPET LEAD (ADR 0039, SimConfig.puppetLead — see
          // PUPPET_LEAD_TICKS for the why and the numbers). One offset for
          // the WHOLE body, computed from the root segment's slope and eased
          // toward its target, then added to every part below. Root-rigid so
          // limbs can never sweep (the flail bug class); eased so a segment
          // swap or a direction change is a curve, not a step; excluded
          // while RAGDOLL (a tumble is the one motion where the exact
          // sample IS the point) and zeroed across teleports (their slope is
          // garbage). Contrast with plain extrapolation past t=1, which was
          // tried and reverted (the 0.25 m foot yank two comments up): the
          // ease absorbs exactly the overshoot the yank was.
          const leadTicks = this.cfg.puppetLead ?? 0
          let leadX = track.leadX ?? 0
          let leadY = track.leadY ?? 0
          let leadZ = track.leadZ ?? 0
          if (leadTicks > 0) {
            let tx = 0
            let ty = 0
            let tz = 0
            if (!teleport && !isRag && span <= 4) {
              tx = (tdx / span) * leadTicks
              ty = (tdy / span) * leadTicks
              tz = (tdz / span) * leadTicks
              const m2 = tx * tx + ty * ty + tz * tz
              if (m2 > PUPPET_LEAD_MAX_M * PUPPET_LEAD_MAX_M) {
                const s = PUPPET_LEAD_MAX_M / Math.sqrt(m2)
                tx *= s
                ty *= s
                tz *= s
              }
            }
            if (teleport || isRag) {
              // Instant, not eased: a teleport's slope is garbage, and a
              // RAGDOLL's parts go kinematic — a decaying lead on a
              // kinematic corpse is a battering ram nothing can push back.
              leadX = 0
              leadY = 0
              leadZ = 0
            } else {
              leadX += (tx - leadX) * PUPPET_LEAD_EASE
              leadY += (ty - leadY) * PUPPET_LEAD_EASE
              leadZ += (tz - leadZ) * PUPPET_LEAD_EASE
            }
            track.leadX = leadX
            track.leadY = leadY
            track.leadZ = leadZ
          }
          // This entity's per-part threshold, hoisted out of the part loop —
          // it is a property of the BODY (ADR 0007), not of the part.
          const partSnap2 = partSnapDist2(deriveBodyDims(ent.morph))
          // Rotation rides the same clock (nlerp — samples are 50 ms apart,
          // well inside nlerp's small-angle regime).
          const rt = t
          let idx = 0
          for (const bodyId of ent.partIds.values()) {
            const i = idx++
            const p = track.prev[i]
            const c = track.curr[i]
            const rec = this.bodies.get(bodyId)
            if (!p || !c || !rec || rec.fixed) continue
            // PER-PART teleport (PART_SNAP_M): the root classifier above
            // cannot see a limb the hub re-laid while the root stood still.
            // Interpolating one sweeps the limb across the gap over a span —
            // the "arms flail" read the moment tone makes it visible.
            //
            // Measured RELATIVE TO THE ROOT's own segment, which is what tells
            // a re-laid limb from a body in flight: subtracting the root
            // leaves a launched doll's limbs with a small residual (they
            // travel WITH it) while a limb moved underneath a standing root
            // keeps its whole jump. On part 0 the residual is exactly zero by
            // construction — the root is `teleport`'s job, not this one.
            const rdx = c.pos[0] - p.pos[0] - tdx
            const rdy = c.pos[1] - p.pos[1] - tdy
            const rdz = c.pos[2] - p.pos[2] - tdz
            const partSnap = teleport || rdx * rdx + rdy * rdy + rdz * rdz > partSnap2
            const pt = partSnap ? 1 : t
            // Kinematic parts take next-pose targets (the solver derives
            // their contact velocities from the motion itself); dynamic
            // ones teleport.
            const px = p.pos[0] + (c.pos[0] - p.pos[0]) * pt
            const py = p.pos[1] + (c.pos[1] - p.pos[1]) * pt
            const pz = p.pos[2] + (c.pos[2] - p.pos[2]) * pt
            const prt = partSnap ? 1 : rt
            const sgn = p.rot[0] * c.rot[0] + p.rot[1] * c.rot[1] + p.rot[2] * c.rot[2] + p.rot[3] * c.rot[3] < 0 ? -1 : 1
            const rot = qNorm([
              p.rot[0] + (sgn * c.rot[0] - p.rot[0]) * prt,
              p.rot[1] + (sgn * c.rot[1] - p.rot[1]) * prt,
              p.rot[2] + (sgn * c.rot[2] - p.rot[2]) * prt,
              p.rot[3] + (sgn * c.rot[3] - p.rot[3]) * prt,
            ])
            if (track.kinematic) {
              rec.rb.setNextKinematicTranslation({ x: px, y: py, z: pz })
              rec.rb.setNextKinematicRotation({ x: rot[0], y: rot[1], z: rot[2], w: rot[3] })
              continue
            }
            // The lead rides only the dynamic branch: kinematic (RAGDOLL)
            // parts play the exact sample by design, and their offset was
            // zeroed above.
            rec.rb.setTranslation({ x: px + leadX, y: py + leadY, z: pz + leadZ }, true)
            rec.rb.setRotation({ x: rot[0], y: rot[1], z: rot[2], w: rot[3] }, true)
            // Velocity = the PLAYBACK slope, not the sample's own linvel:
            // the solver integrates the body one dt past the placed pose
            // before the next placement, and the sample velocity is a full
            // interval ahead of the interpolated motion — at a foot-swing
            // reversal that mismatch spiked the per-tick step by ~0.15 m.
            // The slope is the velocity of the motion the body is actually
            // performing, so contacts and the integration both agree. On a
            // teleport segment the slope is meaningless — the sample's own
            // velocity is the truth there.
            const vs = TICK_RATE / span
            if (partSnap) {
              rec.rb.setLinvel({ x: c.linvel[0], y: c.linvel[1], z: c.linvel[2] }, true)
            } else {
              rec.rb.setLinvel({
                x: (c.pos[0] - p.pos[0]) * vs,
                y: (c.pos[1] - p.pos[1]) * vs,
                z: (c.pos[2] - p.pos[2]) * vs,
              }, true)
            }
            rec.rb.setAngvel({ x: c.angvel[0], y: c.angvel[1], z: c.angvel[2] }, true)
          }
        }
      }
      const fc = ent.foldCollider
      if (fc) {
        const rec = this.bodies.get(ent.partIds.values().next().value ?? -1)
        if (rec) this.setCapsuleShape(rec, (ent.animFlags & fc.flag) !== 0 ? fc.fold : fc.stand)
      }
      // Motor-held articulations freeze between stream snaps (see
      // EntityDef.remoteHoldJoints): the holder's script isn't running here,
      // so without this the joints' DOFs run free and flop under load until
      // the next packet yanks them back (the remote steered-wheel thrash).
      // Raw Rapier semantics: velocity-motor factor 0 = UNLIMITED force —
      // a hard velocity-0 hold. Snaps (setRotation) still own all motion.
      //
      // Applied ONCE per remote spell, not per tick: the hold is idempotent
      // and nothing else configures these motors while the entity is
      // remote-held, so the cache (`remoteHoldApplied`) turns ~30 wasm
      // calls per remote doll per tick into ~30 per acquisition. Cleared on
      // every non-remote tick above and on importState — a severed joint
      // needs nothing (the loop already tolerates missing joints, and the
      // survivors keep the motors they were configured with).
      const holdNames = ent.def.remoteHoldJoints
      if (holdNames !== undefined && holdNames.length > 0 && !this.remoteHoldApplied.has(ent.id)) {
        this.remoteHoldApplied.add(ent.id)
        for (const name of holdNames) {
          const j = ent.joints.get(name)
          if (!j) continue
          const typed = j as unknown as { configureMotorVelocity?: (t: number, f: number) => void }
          if (typed.configureMotorVelocity !== undefined) {
            typed.configureMotorVelocity(0, 0) // revolute / prismatic
            continue
          }
          // SPHERICAL joints have no typed motor API whatsoever here, so the
          // optional-call form this loop used to be silently did nothing — and
          // did nothing on precisely the joints where floppiness shows most (a
          // pawn's shoulders and hips are spherical; only its spine, neck and
          // knees are revolute). A remote doll therefore free-swung between
          // 20 Hz snapshots no matter what the def declared. Same raw per-axis
          // path the muscle primitive uses.
          const raw = rawJoints(this.world.impulseJoints)
          if (!isSpherical(raw, j.handle)) continue
          raw.jointConfigureMotorVelocity(j.handle, RAW_ANG_X, 0, 0)
          raw.jointConfigureMotorVelocity(j.handle, RAW_ANG_X + 1, 0, 0)
          raw.jointConfigureMotorVelocity(j.handle, RAW_ANG_X + 2, 0, 0)
        }
      }
    }
  }

  /**
   * Canonical state digest: every bit of simulation-relevant state (body
   * dynamics + entity/script layer), and nothing else. Raw Rapier snapshot
   * bytes are NOT hashed — they contain internal bookkeeping (broadphase
   * counters etc.) that differs harmlessly after a snapshot restore while
   * the trajectory stays bit-identical (verified empirically over 1200
   * ticks). Replicas with equal digests are behaviorally identical.
   */
  hash(): string {
    const w = new ByteWriter(8192)
    w.u32(this.tick)
    const bodyIds = [...this.bodies.keys()].sort((a, b) => a - b)
    for (const id of bodyIds) {
      const rec = this.bodies.get(id)!
      w.u32(id)
      if (rec.fixed) continue
      const t = rec.rb.translation()
      const q = rec.rb.rotation()
      const lv = rec.rb.linvel()
      const av = rec.rb.angvel()
      w.f64(t.x); w.f64(t.y); w.f64(t.z)
      w.f64(q.x); w.f64(q.y); w.f64(q.z); w.f64(q.w)
      w.f64(lv.x); w.f64(lv.y); w.f64(lv.z)
      w.f64(av.x); w.f64(av.y); w.f64(av.z)
      w.u8(rec.rb.isSleeping() ? 1 : 0)
      // Phantom-ness decides which integrator owns the body next tick (ADR
      // 0047). `phantomVel` is NOT hashed — it is a cache of script state
      // that already is.
      w.u8(rec.phantom ? 1 : 0)
    }
    const entityIds = [...this.entities.keys()].sort((a, b) => a - b)
    for (const id of entityIds) {
      const ent = this.entities.get(id)!
      w.u32(id)
      w.u32(ent.rngState)
      w.i32(ent.possessedBy ?? -1)
      const seatNames = Object.keys(ent.occupants).sort()
      w.u8(seatNames.length)
      for (const s of seatNames) {
        w.utf8(s)
        w.i32(ent.occupants[s])
      }
      const slotNames = Object.keys(ent.gear).sort()
      w.u8(slotNames.length)
      for (const s of slotNames) {
        w.utf8(s)
        w.i32(ent.gear[s])
      }
      w.i32(ent.owner)
      w.utf8(JSON.stringify(ent.state))
    }
    w.u32(this.scriptNextId)
    return hashBytes(w.finish())
  }

  /** Every non-fixed part of this entity is asleep (a missing body counts
   *  as asleep — despawn edges). The rest release's definition of "at
   *  rest". */
  private allPartsSleeping(ent: EntityInst): boolean {
    for (const bodyId of ent.partIds.values()) {
      const rec = this.bodies.get(bodyId)
      // A phantom part answers from JS: its fixed rb would report awake
      // forever anyway, and a phantom entity must never rest-release — its
      // motion is script state, not solver state (ADR 0047).
      if (rec?.phantom) return false
      if (rec && !rec.fixed && !rec.rb.isSleeping()) return false
    }
    return true
  }

  /** If ent's OWNER occupies a seat somewhere, that mount's world transform.
   *  `posture` is the seat's render tag (default 'chair') — the pin below
   *  ignores it; the rig picks a sitting pose from it. Public face of
   *  ownerSeatRecOf, WITHOUT the mount's BodyRec — `ctx.ownerSeat` rides
   *  this, and the sandbox never hands scripts raw body records. */
  ownerSeatOf(ent: EntityInst): { pos: V3; rot: Q4; vel: V3; hideRider: boolean; posture: SeatPosture; eject: number | null } | null {
    const s = this.ownerSeatRecOf(ent)
    if (!s) return null
    const { rec: _rec, ...pub } = s
    return pub
  }

  /**
   * WHO IS SITTING WHERE, by client (ADR 0010) — rebuilt once per tick (step, right
   * after the ops that could change it) and read O(1) by `ownerSeatRecOf`.
   *
   * That lookup used to SCAN every entity, and every entity carrying a
   * standing doll asks it every tick (`driveDoll`), so the cost was
   * quadratic in the population: measured at 200 zombies it was 200 scans of
   * a 201-entity map per tick — **0.40 ms, 10 % of the whole sim tick**, and
   * it grew as the square. It was also the one cost the doll LOD could not
   * touch: a hibernating doll still has to ask whether it is seated, because
   * that is part of deciding whether it may hibernate at all.
   *
   * Seats are keyed by CLIENT (an occupant is a client id), and clients are
   * few — one solo, a handful online — so the index is tiny however large the
   * world gets. Rebuilt wholesale rather than maintained incrementally: seat
   * state changes through ops, snapshot restores and despawns, and a
   * once-per-tick rebuild is correct through all of them by construction
   * (restore paths must mirror init paths — the package rule this would
   * otherwise be the exception to).
   */
  private seatIndex = new Map<number, { ent: EntityInst; seatName: string }>()

  /**
   * Lazy per-def id index behind ctx.entityIds — the seatIndex lesson again:
   * every thinking zombie was scanning the whole entity map to find the one
   * pawn (~75 full scans/tick at horde 200). A def's id list only changes
   * when an entity spawns or despawns, so the cache keys on a revision
   * counter bumped at the three `entities` mutation sites (spawn, despawn,
   * import) — NOT on the tick, because ops of step N+1 share step N's
   * post-increment tick value and a tick-keyed cache would serve them stale.
   * Iteration order (= insertion order) is what the raw scan produced, so
   * replicas agree; callers get a copy because the raw scan handed out a
   * fresh array and someone may be sorting it.
   */
  private defIndex = new Map<string, number[]>()
  private defIndexRev = -1
  private entitiesRev = 0

  /** The flow field (ADR 0013): built only if something sets goals — a world
   *  with no horde pays nothing. Rasterized lazily from fixed colliders on
   *  the same revision the def index keys on. */
  private flowField: FlowField | undefined
  private flowRasterRev = -1
  /**
   * Bumped when a FIXED, non-sensor collider came or went — the only thing the
   * raster reads (a liquid volume counts: the raster reads its depth, and
   * `waterAt`'s index keys on the same revision). It used to key on `entitiesRev`, which every spawn and
   * despawn bumps, and `raster()` ends by throwing away the in-progress BFS:
   * so under the Director every arriving zombie and every retiring corpse
   * re-rastered the whole world and restarted a build that needs ~10 ticks
   * to finish. A wave with retire-behind churn could keep the field from
   * ever completing, which is a navigation problem before it is a cost.
   */
  private obstacleRev = 0
  private noteObstacles(ent: EntityInst): void {
    for (const bodyId of ent.partIds.values()) {
      const rec = this.bodies.get(bodyId)
      if (rec && rec.fixed && (!rec.sensor || rec.liquid)) {
        this.obstacleRev++
        return
      }
    }
  }

  /** The heightfield body, found once per obstacle revision — see `groundAt`. */
  private groundRec: BodyRec | null = null
  private groundRev = -1

  /**
   * The static ground's height under a world (x, z): the heightfield's own
   * triangle (ADR 0094), or 0 on a world with none — the flat slab's top,
   * which every spawn height in the game was written against. Exact and
   * allocation-free, so a spawner may ask per candidate spot; a script that
   * needs what is BUILT on the ground (a deck, a floor) still raycasts.
   */
  groundAt(x: number, z: number): number {
    if (this.groundRev !== this.obstacleRev) {
      this.groundRev = this.obstacleRev
      this.groundRec = null
      for (const rec of this.bodies.values()) {
        if (rec.geom.kind === 'heightfield' && rec.fixed) {
          this.groundRec = rec
          break
        }
      }
    }
    const rec = this.groundRec
    if (!rec || rec.geom.kind !== 'heightfield') return 0
    return rec.currPos[1] + heightfieldAt(rec.geom, x - rec.currPos[0], z - rec.currPos[2])
  }

  /** The liquid volumes, found once per obstacle revision — see `waterAt`. */
  private liquidRecs: BodyRec[] = []
  private liquidRev = -1

  /**
   * THE WATER'S SURFACE over a world (x, z) (ADR 0105): the top of the
   * highest fixed liquid volume whose footprint holds the point, or
   * `-Infinity` on dry ground. A box's footprint is its rectangle, a
   * cylinder's its disc — both axis-aligned, both a compare or two per
   * volume, and a world has a handful of volumes, so a spawner may ask per
   * candidate and the buoyancy pass per body.
   */
  waterAt(x: number, z: number): number {
    if (this.liquidRev !== this.obstacleRev) {
      this.liquidRev = this.obstacleRev
      this.liquidRecs.length = 0
      for (const rec of this.bodies.values()) if (rec.liquid && rec.fixed) this.liquidRecs.push(rec)
    }
    let top = -Infinity
    for (const rec of this.liquidRecs) {
      const g = rec.geom
      const dx = x - rec.currPos[0]
      const dz = z - rec.currPos[2]
      let t: number
      if (g.kind === 'box') {
        if (Math.abs(dx) > g.he[0] || Math.abs(dz) > g.he[2]) continue
        t = rec.currPos[1] + g.he[1]
      } else if (g.kind === 'cylinder') {
        if (dx * dx + dz * dz > g.r * g.r) continue
        t = rec.currPos[1] + g.hh
      } else continue
      if (t > top) top = t
    }
    return top
  }

  /**
   * BUOYANCY AND DRAG (ADR 0105), before the step so the solver integrates
   * them with everything else. Every awake dynamic body whose bound sphere
   * dips below a liquid's top gets an upward impulse of `BUOYANCY` times its
   * weight at full submersion — capped there ON PURPOSE: a volume estimate
   * would float a truck like a cork and sink a doll part like a stone, and
   * the look wanted is that everything floats, gently. Drag is proportional
   * to velocity and to how much is under, so a splash lands soft and a
   * corpse drifts to a stop and bobs. Bodies that integrate their own gravity
   * (`selfGravity`) are skipped — the pawn and the walkers wade and swim by
   * their own rules, in metres they choose.
   *
   * Deterministic by construction: reads only Rapier state and the volumes,
   * writes only impulses, runs on every replica.
   */
  private floatBodies(): void {
    if (this.liquidRev !== this.obstacleRev) this.waterAt(0, 0)
    if (this.liquidRecs.length === 0) return
    const g = -this.world.gravity.y
    for (const rec of this.bodies.values()) {
      if (!rec.dynamic || rec.asleep || rec.phantom || rec.sensor || rec.ghosted || rec.selfGravity) continue
      const rb = rec.rb
      if (rb.isSleeping()) continue
      const t = rb.translation()
      const top = this.waterAt(t.x, t.z)
      if (top === -Infinity) continue
      const r = geomBoundRadius(rec.geom)
      const sub = (top - (t.y - r)) / (2 * r)
      if (sub <= 0) continue
      const f = sub > 1 ? 1 : sub
      const m = rb.mass()
      const v = rb.linvel()
      const k = LIQUID_DRAG * f * DT
      rb.applyImpulse({ x: -v.x * m * k, y: m * g * LIQUID_BUOYANCY * f * DT - v.y * m * k, z: -v.z * m * k }, true)
      const w = rb.angvel()
      const ka = 1 - LIQUID_SPIN_DRAG * f * DT
      rb.setAngvel({ x: w.x * ka, y: w.y * ka, z: w.z * ka }, false)
    }
  }

  private flow(): FlowField {
    if (!this.flowField) this.flowField = new FlowField()
    if (this.flowRasterRev !== this.obstacleRev) {
      this.flowRasterRev = this.obstacleRev
      const obstacles: FlowObstacle[] = []
      for (const rec of this.bodies.values()) {
        if (!rec.fixed || (rec.sensor && !rec.liquid)) continue
        obstacles.push({ pos: [...rec.currPos], rot: [...rec.currRot], geom: rec.geom, liquid: rec.liquid })
      }
      this.flowField.raster(obstacles, this.entitiesRev)
    }
    return this.flowField
  }

  // --- The peer index (ctx.peers): one spatial hash per tick over the root
  // bodies of `repelPeers` entities, so a crowd's separation queries stop
  // being N physics broadphase round trips. Flat typed arrays, rebuilt in
  // place, zero per-tick allocation (docs/performance.md). Lazily: a world
  // whose scripts never ask pays nothing.
  /** Bumped once per `step`, so the index rebuilds at most once a tick. */
  private stepEpoch = 0
  private peerEpoch = -1
  private peerCount = 0
  private peerCap = 0
  private peerId = new Int32Array(0)
  private peerPos = new Float64Array(0) // x,y,z per peer
  private peerExt = new Float64Array(0) // horiz,vert half-extent per peer
  private peerMaxHoriz = 0
  private peerItems = new Int32Array(0) // peer indices, bucket-major
  private peerStart = new Int32Array(0) // bucket → first index in peerItems
  private peerCursor = new Int32Array(0) // scatter cursor, reused
  private peerStamp = new Int32Array(0) // last query that emitted this peer
  private peerQuery = 0
  private peerMask = 0
  private peerPool: PeerBody[] = []
  private peerOut: PeerBody[] = []

  // --- The heavy index: bodies at or above HEAVY_MASS, rebuilt lazily per
  // tick. A list, not a grid — in any world there are a handful of them, and
  // a linear scan of ten beats a spatial structure over ten.
  private heavyEpoch = -1
  private heavyIds: number[] = []

  entityIdsByDef(def?: string): readonly number[] {
    if (this.defIndexRev !== this.entitiesRev) {
      this.defIndex.clear()
      this.defIndexRev = this.entitiesRev
    }
    const key = def ?? ''
    let ids = this.defIndex.get(key)
    if (ids === undefined) {
      ids = []
      for (const [id, e] of this.entities) {
        if (def === undefined || e.defName === def) ids.push(id)
      }
      this.defIndex.set(key, ids)
    }
    // The cached array itself, readonly — not a copy. Every zombie's pawn
    // scan calls this per think, and a horde of slices was measurable GC
    // churn. Safe because the cache is REPLACED on entity-set change (the
    // rev check above), never mutated in place: a held reference is a stable
    // stale snapshot, exactly what the old slice gave you.
    return ids
  }

  private rebuildSeatIndex(): void {
    this.seatIndex.clear()
    for (const ent of this.entities.values()) {
      // Almost every entity has no occupants; this is the whole cost.
      for (const seatName in ent.occupants) {
        this.seatIndex.set(ent.occupants[seatName], { ent, seatName })
      }
    }
  }

  private ownerSeatRecOf(
    ent: EntityInst,
  ): { pos: V3; rot: Q4; vel: V3; hideRider: boolean; posture: SeatPosture; eject: number | null; rec: BodyRec } | null {
    const at = this.seatIndex.get(ent.owner)
    if (at === undefined || at.ent.id === ent.id) return null
    const other = at.ent
    const seat = other.def.seats?.[at.seatName]
    if (!seat) return null
    const rec = this.bodies.get(other.partIds.get(seat.part) ?? -1)
    if (!rec) return null
    const t = rec.rb.translation()
    const q = rec.rb.rotation()
    const lv = rec.rb.linvel()
    const rot: Q4 = [q.x, q.y, q.z, q.w]
    // Size-adaptive seat: shift the mount along the seat's up-axis so a
    // rider sits on its BOTTOM, not its centre. The rider declares
    // its own capsule half (def.riderHalf, resolved at spawn — a pawn's is
    // its STANDING half, robust to a crouch-folded capsule); the seat was
    // tuned for SeatDef.riderHalf, so the shift is their difference. Either
    // side absent → no shift (equal halves net to 0 the same way). The
    // engine holds no body model here.
    let mount = seat.mount
    if (seat.riderHalf !== undefined && ent.riderHalf !== undefined) {
      mount = [mount[0], mount[1] + (ent.riderHalf - seat.riderHalf), mount[2]]
    }
    return {
      pos: vAdd([t.x, t.y, t.z], qRotate(rot, mount)),
      rot,
      vel: [lv.x, lv.y, lv.z],
      hideRider: seat.hideRider === true,
      posture: seat.posture ?? 'chair',
      eject: seat.ejectImpulse ?? null,
      rec,
    }
  }

  // -------------------------------------------------------------------------
  // Authority (Fiedler takes, server-arbitrated)
  // -------------------------------------------------------------------------

  /**
   * Replace an entity's script state (+ optionally rng) IN PLACE. The ctx
   * captured `ent.state` by reference at build time (buildCtx), so
   * assigning a fresh object would orphan the script's view — it would
   * keep mutating a ghost while hashes/snapshots read the new object
   * (found by the dog leaver-handoff test). Every remote-sourced
   * state install (rest op, hub entState) must come through here.
   */
  setEntityState(entityId: number, state: Record<string, unknown>, rng?: number): void {
    const ent = this.entities.get(entityId)
    if (!ent) return
    for (const k of Object.keys(ent.state)) delete ent.state[k]
    Object.assign(ent.state, structuredClone(state))
    if (rng !== undefined) ent.rngState = rng
  }

  effectiveHolder(ent: EntityInst): number | null {
    // The authoritative replica holds everything — see SimConfig.authoritative.
    if (this.cfg.authoritative) return this.cfg.localClient ?? 0
    if (ent.optimisticMine) return this.cfg.localClient ?? null
    if (ent.possessedBy !== null) return ent.possessedBy
    return ent.authHolder
  }

  /** Optimistic local take: act as holder now, ask the server to confirm. */
  takeAuthority(entityId: number): void {
    const me = this.cfg.localClient
    if (!me) return
    const ent = this.entities.get(entityId)
    if (!ent) return
    const holder = this.effectiveHolder(ent)
    if (holder === me) return
    // Never steal a possessed entity — the possessor's grip is absolute.
    if (ent.possessedBy !== null && ent.possessedBy !== me) return
    ent.optimisticMine = true
    ent.restTicks = 0
    ent.restPending = false
    this.cfg.onLocalTake?.(entityId)
  }

  /**
   * Island-poll gating (ADR 0045). The island take asks one question — "is a
   * body I hold touching a NEUTRAL body?" — and it used to ask Rapier for the
   * contact pairs of EVERY held awake body, every tick, to answer it. In a
   * crush that is one wasm query per zombie per tick finding nothing, because
   * the pile claimed itself within its first seconds and props at rest are
   * asleep on the far side of the plaza: measured, 26 % of the crush-400 tick
   * spent proving no take exists.
   *
   * The answer is knowable for almost nothing from the JS side: a take needs a
   * neutral body WITHIN CONTACT REACH, so an occupancy grid of neutral parts
   * (a Set of cell keys — no identities, no arrays) lets each held body skip
   * the wasm query unless its neighbourhood is actually occupied. Conservative
   * by construction: occupancy includes SLEEPING neutral bodies (a held body
   * pushing a resting crate still polls and still takes, same tick as before),
   * false cell-positives merely poll, and the sweep radius widens with the
   * largest neutral part on the field so a big blueprint slab cannot hide
   * outside a fixed window.
   *
   * TWO MODES, because the grid itself has a cost where it buys nothing. At
   * rest the held set is a handful (the pawn, a possessed truck) while the
   * neutral set is the whole far field — building the grid there is thousands
   * of inserts to gate two queries. So below ISLAND_DIRECT_MAX held parts the
   * pass polls exactly as it always did, and above it (a crush — the case
   * that hurts) it pays the small grid to skip the large poll. Both modes take
   * the same set of entities; the threshold only decides who does the walking.
   */
  private readonly islandCells = new Set<number>()

  /** Reused census scratch — `authorityPass` runs every tick and a fresh
   *  array per tick is exactly the allocation habit the hot loops ban. */
  private readonly islandHeld: EntityInst[] = []
  private readonly islandNeutral: EntityInst[] = []


  /** Per-tick holder-side duties: island takes spread, rested islands release. */
  private authorityPass(me: number): void {
    // Census: who is mine, who is neutral, how many pollable parts do I hold.
    const held = this.islandHeld
    const neutral = this.islandNeutral
    held.length = 0
    neutral.length = 0
    let heldParts = 0
    let neutralParts = 0
    for (const ent of this.entities.values()) {
      const holder = this.effectiveHolder(ent)
      if (holder === me) {
        held.push(ent)
        heldParts += ent.partIds.size
      } else if (holder === null) {
        neutral.push(ent)
        neutralParts += ent.partIds.size
      }
    }

    // Grid mode: hash every non-fixed neutral part into coarse cells. Cell
    // identity only — the poll that follows is what identifies WHO is there.
    //
    // BOTH sides of the trade gate it, because each mode's cost scales with a
    // different population: the direct poll costs a wasm contact query per
    // held AWAKE body (~11 µs each, measured), the grid costs a JS insert per
    // NEUTRAL part (~0.1 µs). A crush is thousands held / nothing neutral —
    // grid wins outright. Rest is a pawn held / the whole far field neutral —
    // the grid there is eleven thousand inserts to gate two queries, measured
    // as +41 % on rest-800 when the first version gated on held size alone.
    // `neutralParts < heldParts` is deliberately coarse: with a ~100× per-item
    // cost gap either mode is safely cheap anywhere near the boundary, and a
    // half-claimed pile that starts direct flips to grid as the claims spread.
    const useGrid = heldParts > ISLAND_DIRECT_MAX && neutralParts < heldParts
    let neutralMaxHoriz = 0
    if (useGrid) {
      this.islandCells.clear()
      for (const ent of neutral) {
        for (const bodyId of ent.partIds.values()) {
          const rec = this.bodies.get(bodyId)
          if (!rec || rec.fixed) continue
          const e = geomHalfExtents(rec.geom)
          const horiz = e[0] > e[2] ? e[0] : e[2]
          if (horiz > neutralMaxHoriz) neutralMaxHoriz = horiz
          const cx = Math.floor(rec.currPos[0] / ISLAND_CELL)
          const cz = Math.floor(rec.currPos[2] / ISLAND_CELL)
          this.islandCells.add(((cx + 0x8000) << 16) | ((cz + 0x8000) & 0xffff))
        }
      }
    }

    // Nothing neutral on the whole field: the island section is a no-op for
    // every held entity, so don't even walk their parts — the walk itself is
    // a wasm `isSleeping` per part, and a crush holds six thousand parts.
    const gridEmpty = useGrid && this.islandCells.size === 0

    for (const ent of held) {
      // Island propagation: touching a neutral dynamic entity takes it.
      // Skipped entirely in grid mode when the neighbourhood holds nothing
      // takeable — the common tick of every crush. Order matters in the body
      // loop: the occupancy sweep is pure JS and the sleep check is a wasm
      // crossing, so the sweep goes first and the getter only runs for the
      // rare body that actually stands near something takeable.
      if (!gridEmpty) for (const bodyId of ent.partIds.values()) {
        const rec = this.bodies.get(bodyId)
        // Phantom parts carry no colliders — no contact pairs to poll, and
        // skipping here is what spares the direct mode a wasm isSleeping per
        // phantom part per tick (ADR 0047).
        if (!rec || rec.fixed || rec.phantom) continue
        if (useGrid) {
          const e = geomHalfExtents(rec.geom)
          const reach = (e[0] > e[2] ? e[0] : e[2]) + neutralMaxHoriz + ISLAND_SLOP
          const sweep = Math.ceil(reach / ISLAND_CELL)
          const cx = Math.floor(rec.currPos[0] / ISLAND_CELL)
          const cz = Math.floor(rec.currPos[2] / ISLAND_CELL)
          let occupied = false
          for (let gx = cx - sweep; gx <= cx + sweep && !occupied; gx++) {
            for (let gz = cz - sweep; gz <= cz + sweep; gz++) {
              if (this.islandCells.has(((gx + 0x8000) << 16) | ((gz + 0x8000) & 0xffff))) {
                occupied = true
                break
              }
            }
          }
          if (!occupied) continue
        }
        if (rec.rb.isSleeping()) continue
        for (let i = 0, n = rec.rb.numColliders(); i < n; i++) {
          this.world.contactPairsWith(rec.rb.collider(i), (other) => {
            const otherBodyId = this.colliderToBody.get(other.handle)
            if (otherBodyId === undefined) return
            const otherEnt = this.entities.get(entityIdOf(otherBodyId))
            if (!otherEnt || otherEnt.id === ent.id) return
            const otherRec = this.bodies.get(otherBodyId)
            if (!otherRec || otherRec.fixed) return
            if (this.effectiveHolder(otherEnt) === null) this.takeAuthority(otherEnt.id)
          })
        }
      }

      // Joints are island edges too: a welded/hinged neighbor comes along.
      for (const wj of this.worldJoints.values()) {
        const other = wj.a === ent.id ? wj.b : wj.b === ent.id ? wj.a : null
        if (other === null) continue
        const otherEnt = this.entities.get(other)
        if (otherEnt && this.effectiveHolder(otherEnt) === null) this.takeAuthority(other)
      }

      // Rest release: whole entity asleep long enough → exact state + neutral.
      // Worn items never release — their body derives from the wearer's
      // streamed pose, so neutral (cross-checked) state would false-desync.
      if (ent.possessedBy !== null || ent.restPending || this.wornBy.has(ent.id)) continue
      if (!this.allPartsSleeping(ent)) {
        ent.restTicks = 0
        continue
      }
      if (++ent.restTicks >= REST_RELEASE_TICKS) {
        ent.restPending = true
        const parts: Array<{ pos: V3; rot: Q4 }> = []
        for (const bodyId of ent.partIds.values()) {
          const rec = this.bodies.get(bodyId)!
          const t = rec.rb.translation()
          const q = rec.rb.rotation()
          parts.push({ pos: [t.x, t.y, t.z], rot: [q.x, q.y, q.z, q.w] })
        }
        this.cfg.onLocalRest?.(ent.id, parts, structuredClone(ent.state), ent.rngState)
      }
    }
  }

  /**
   * Apply a remote holder's snapshot for one entity. Physics gets the exact
   * remote state; the visual delta is banked into error offsets so the
   * renderer can bleed it off smoothly.
   */
  applyEntityState(
    entityId: number,
    sender: number,
    parts: Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }>,
    animFlags = 0,
    aimPitch = 0,
    animState = 0,
    animAction = 0,
    animActionSeq = 0,
    // Defaults to fully-toned: a caller that does not carry tone yields a
    // remote whose rig owns its pose completely, which is the pre-tone
    // behaviour and the safe way to degrade.
    animTone = UNIT_LANES_FULL,
    /** Index of the part `parts[0]` is (v12 `first`): the ones in front are
     *  fixed, so they are re-stated from this replica's own copy and the rest
     *  of this method keeps its positional contract untouched. */
    first = 0,
  ): void {
    const ent = this.entities.get(entityId)
    if (!ent) return
    if (first > 0) {
      const lead: typeof parts = []
      for (const bodyId of ent.partIds.values()) {
        if (lead.length >= first) break
        const rec = this.bodies.get(bodyId)!
        lead.push({ pos: [...rec.currPos], rot: [...rec.currRot], linvel: [0, 0, 0], angvel: [0, 0, 0] })
      }
      parts = lead.concat(parts)
    }
    // A worn item is fully derived (the gear pin pass) — drop any stream for
    // it, exactly like a seated rider's (a stale stream fights the pin).
    if (this.wornBy.has(entityId)) return
    const me = this.cfg.localClient ?? 0
    const holder = this.effectiveHolder(ent)
    // The server (sender 0) is the only snapshot source. Everything applies
    // EXCEPT what this replica itself predicts: its own pawn (the predictor
    // corrects that separately) and its optimistic interaction holds.
    if (holder === me) return
    ent.animState = animState
    ent.animFlags = animFlags
    ent.animAction = animAction
    ent.animActionSeq = animActionSeq
    ent.animTone = animTone
    ent.aimPitchWire = aimPitch // remote eases ent.aimPitch toward this each tick (deriveRemoteState)
    // Seated riders are derived, not streamed — the sender's view of the
    // vehicle lags ours; the mount-snap pass in step() owns their placement.
    if (ent.def.ridesOwnerSeat && this.ownerSeatOf(ent) !== null) return
    // Same for a wielded item on a derive-pinning replica: the pin
    // pass owns its placement AND its inherited error bank; letting its own
    // stream land first would bank a stream-derived error that renders for
    // a frame before the next pin overwrites it — a one-frame gun flicker.
    // Drop EXACTLY what the pin pass pins — the shared `wieldPairs` rule.
    // (v4: the server is the only sender, so the predicate keys on WHOSE
    // pawn wields it — pinned here whenever that pawn's script runs
    // elsewhere — instead of on the packet's sender.)
    if (ent.def.wieldable && ent.def.onDerivePlacement) {
      for (const pair of this.wieldPairs().values()) {
        if (pair.weapon === ent && this.effectiveHolder(pair.pawn) !== me) return
      }
    }
    if (ent.def.streamPuppet) {
      const track = this.puppetTrack.get(entityId)
      if (track) {
        // HONOUR THE POSITIONAL CONTRACT. A short list means "the tail is
        // exactly as you last saw it" (the settled-tail trim, and ADR 0032's
        // pose tail). applyEntityState gets that for free by leaving unsent
        // parts alone — but the puppet is the SOLE writer here, so an
        // unwritten part is not held, it is ABANDONED: a replica's doll is
        // ghosted and joined to nothing (the pelvis is leashed only by
        // driveDoll, which runs on the holder), so those bodies free-fall.
        //
        // Carrying the tail forward makes prev[i] === curr[i] for it, which
        // pins the part exactly and gives the playback slope a velocity of
        // zero. Without this a single trim flip cost TWO segments of falling
        // limbs — one where curr was short, one where prev was — and the
        // chest blend then dragged the arm and the wielded gun after it.
        const rawLen = parts.length
        const prevRaw = track.rawLen ?? track.curr.length
        const sample = carryTail(parts, track.curr)
        if (track.currTick === this.tick) {
          // A same-tick burst (catch-up drain applying two packets at once)
          // must EXTEND the playing segment, not shift it: shifting collapsed
          // the span to ~1 tick and raced the interpolation through a whole
          // sample interval in one step — the residual limb jump the
          // continuity test caught. Extending plays the doubled content over
          // one normal span: 2× speed, still continuous.
          track.curr = sample
          track.rawLen = Math.max(prevRaw, rawLen)
        } else {
          track.prevTick = track.currTick
          track.prev = track.curr
          track.currTick = this.tick
          track.curr = sample
          track.rawLen = rawLen
        }
        // THE WAKE SNAP. A tail that GREW since the last sample has no valid
        // past: it just re-entered the stream — a hibernating doll's wake
        // (ADR 0009 snap-re-lays 13 parked parts to wherever the capsule
        // walked, possibly metres) or a pose-trim release (ADR 0032, the
        // flinch edge). Its `prev` is the carried stale pose, so interpolating
        // would sweep the limbs across the whole gap over one span — arms
        // flailing through the air exactly as the tone dip makes them
        // VISIBLE, since re-entry and the dip ride the same packet. The root
        // teleport classifier cannot catch it (part 0 never jumped). Re-entry
        // snaps: prev := curr for the grown range, zero sweep, zero playback
        // velocity, and the first drawn frame of a wake is hub truth.
        if (rawLen > prevRaw) {
          for (let i = prevRaw; i < track.curr.length; i++) track.prev[i] = track.curr[i]
        }
      } else {
        this.puppetTrack.set(entityId, {
          prevTick: this.tick, prev: parts, currTick: this.tick, curr: parts, rawLen: parts.length,
        })
      }
      // The puppet is the SOLE writer for a streamed puppet's parts: it
      // places them along the interpolated stream every tick
      // (deriveRemoteState). Teleporting them here too re-introduced the
      // per-packet sawtooth the puppet exists to remove — and banked it as
      // render error 20×/s (the live "one player keeps twitching" logs were
      // exactly these banks, worst on a sprinting pawn's feet).
      return
    }
    let idx = 0
    for (const bodyId of ent.partIds.values()) {
      const p = parts[idx++]
      const rec = this.bodies.get(bodyId)
      if (!rec || !p || rec.fixed) continue
      const old = rec.rb.translation()
      const oldRot = rec.rb.rotation()
      rec.errPos[0] += old.x - p.pos[0]
      rec.errPos[1] += old.y - p.pos[1]
      rec.errPos[2] += old.z - p.pos[2]
      rec.errRot = qNorm(qMul([oldRot.x, oldRot.y, oldRot.z, oldRot.w], qConj(p.rot)))
      rec.rb.setTranslation({ x: p.pos[0], y: p.pos[1], z: p.pos[2] }, true)
      rec.rb.setRotation({ x: p.rot[0], y: p.rot[1], z: p.rot[2], w: p.rot[3] }, true)
      rec.rb.setLinvel({ x: p.linvel[0], y: p.linvel[1], z: p.linvel[2] }, true)
      rec.rb.setAngvel({ x: p.angvel[0], y: p.angvel[1], z: p.angvel[2] }, true)
    }
  }

  /**
   * Prediction correction for the locally-possessed pawn: shift every part
   * by the server↔prediction delta measured at a PAST tick, preserving the
   * motion predicted since — and bank the visual error so the render eases
   * toward the corrected pose instead of popping. Velocities are optional:
   * the predictor passes the server's only when the velocity itself
   * diverged hard (a server-side knock the prediction never saw).
   */
  applyPredictedCorrection(
    entityId: number,
    deltas: Array<{ dp: V3; dr: Q4 }>,
    vels?: Array<{ linvel: V3; angvel: V3 } | null>,
  ): void {
    const ent = this.entities.get(entityId)
    if (!ent) return
    // Stamp for ctx.wasCorrected: the entity's script (which runs first in
    // the NEXT step, before tick++) disarms its Δv impact detector for the
    // one tick this shift lands on. Replica-local by construction — the
    // authoritative replica never takes corrections.
    ent.correctedAtTick = this.tick
    let idx = 0
    for (const bodyId of ent.partIds.values()) {
      const d = deltas[idx]
      const v = vels?.[idx]
      idx++
      const rec = this.bodies.get(bodyId)
      if (!rec || !d || rec.fixed) continue
      const t = rec.rb.translation()
      const q = rec.rb.rotation()
      const cur: Q4 = [q.x, q.y, q.z, q.w]
      const pos: V3 = [t.x + d.dp[0], t.y + d.dp[1], t.z + d.dp[2]]
      const rot = qNorm(qMul(d.dr, cur))
      rec.errPos[0] -= d.dp[0]
      rec.errPos[1] -= d.dp[1]
      rec.errPos[2] -= d.dp[2]
      rec.errRot = qNorm(qMul(cur, qConj(rot)))
      rec.rb.setTranslation({ x: pos[0], y: pos[1], z: pos[2] }, true)
      rec.rb.setRotation({ x: rot[0], y: rot[1], z: rot[2], w: rot[3] }, true)
      if (v) {
        rec.rb.setLinvel({ x: v.linvel[0], y: v.linvel[1], z: v.linvel[2] }, true)
        rec.rb.setAngvel({ x: v.angvel[0], y: v.angvel[1], z: v.angvel[2] }, true)
      }
    }
  }

  /** Held entities with awake bodies — what this replica must stream. On
   *  the authoritative replica that is the whole awake world (the snapshot
   *  lane). Returns the wire shape directly (net/state.ts EntityStateMsg). */
  collectOwnedStates(): EntityStateMsg[] {
    const me = this.cfg.localClient ?? 0
    if (!me && !this.cfg.authoritative) return []
    const out: EntityStateMsg[] = []
    for (const ent of this.entities.values()) {
      if (this.effectiveHolder(ent) !== me) continue
      // Never stream what a replica derives: worn items are pinned by the
      // gear pass on every replica — sending their state is pure waste.
      if (this.wornBy.has(ent.id)) continue
      const msg = this.entityStateMsg(ent, false)
      if (msg) out.push(msg)
    }
    return out
  }

  /**
   * ONE entity's wire state with EVERY part, trimmed by nothing and gated on
   * nothing — the interest-management corrective (ADR 0028 clause 6): the
   * settled-tail trim below assumes the receiver saw the pose a part settled
   * at, which per-client filtering makes false, so the hub sends this once
   * when an entity (re)enters a client's interest — awake or not. Null only
   * for a missing or bodyless entity.
   */
  collectEntityStateFull(entityId: number): EntityStateMsg | null {
    const ent = this.entities.get(entityId)
    if (!ent || ent.partIds.size === 0) return null
    return this.entityStateMsg(ent, true)
  }

  /** ONE entity's wire state with the normal settled-tail trim — the
   *  contact-lane sibling of {@link collectEntityStateFull} (ADR 0031: the
   *  hub streams pawns/possessed at tick rate, and collecting the whole
   *  awake world per tick just to keep two pawns fresh would triple the
   *  wasm reads). Null when fully asleep, exactly like the full collect's
   *  awake gate. Safe only for entities the receiver ALWAYS streams (the
   *  trim assumes the receiver saw every settle — pawns are never
   *  interest-filtered, which is what makes them eligible). */
  collectEntityState(entityId: number): EntityStateMsg | null {
    const ent = this.entities.get(entityId)
    if (!ent || ent.partIds.size === 0) return null
    return this.entityStateMsg(ent, false)
  }

  private entityStateMsg(ent: EntityInst, full: boolean): EntityStateMsg | null {
    let anyAwake = false
    const recs: BodyRec[] = []
    for (const bodyId of ent.partIds.values()) {
      const rec = this.bodies.get(bodyId)!
      // A phantom's rb reports awake forever, so its gate is the still
      // counter: inside the hold it may have moved since the last packet;
      // past it the settled-tail rule already covers it (ADR 0047).
      if (rec.phantom ? rec.still < STREAM_STILL_HOLD : !rec.fixed && !rec.rb.isSleeping()) anyAwake = true
      recs.push(rec)
    }
    if (!full && !anyAwake) return null
    // TRAILING SETTLED PARTS ARE DROPPED. The receiver applies parts
    // POSITIONALLY and leaves any it wasn't sent alone (applyEntityState),
    // so a shorter list means "these are exactly as you last saw them" —
    // no protocol change, no per-part mask.
    //
    // A part qualifies once its transform has been bit-identical for
    // STREAM_STILL_HOLD ticks, which is several snapshots: the replica has
    // certainly already received the pose it settled at. Sleeping alone is
    // not enough — a body that slept a tick ago may have moved since its
    // last packet, and would then be stale on the replica forever. (Under
    // per-client interest that certainty needs the `full` corrective above —
    // see ADR 0028.)
    //
    // The motivating case is a hibernating standing doll (ADR 0009): 13 of
    // an NPC's 14 parts are parked asleep while its capsule walks on, and
    // its tone word is all-1, so replicas draw it from the rig and never
    // read those bodies at all. Measured at 200 zombies: 741 B/entity and
    // 2.83 MiB/s per client, almost all of it doll parts nobody looks at.
    // Nothing here knows what a doll is — the rule is "settled tails are
    // already known", which is true of any entity.
    let keep = recs.length
    if (!full) while (keep > 1 && recs[keep - 1].still >= STREAM_STILL_HOLD) keep--
    // THE DECLARED POSE TAIL (ADR 0032). The trim above waits for a part to
    // hold still, which a doll driven by live muscles never does — so a pawn
    // ships 13 limb poses (676 of its 742 B) that, at full tone, the replica
    // provably does not read: the renderer's blend against them never runs,
    // and the parts are ghosted, so nothing can touch or shoot them either.
    //
    // Same positional contract as above — a shorter list means "unchanged" —
    // so the replica holds its last streamed pose while the rig draws over
    // it, and the first non-full-tone tick sends the whole assembly again.
    // That edge is the risk in this change: the tick tone dips must carry
    // truth, or a flinch pops. It is why the conditions are read fresh here
    // per tick rather than latched.
    if (!full && this.cfg.trimPose && ent.def.poseTail !== undefined) {
      const readable = ent.animTone !== UNIT_LANES_FULL
        || ent.animState === AnimState.RAGDOLL
        || (ent.animFlags & AnimFlags.STAGGER) !== 0
      // Count once per tick: this runs again for the contact lane and for
      // each client's interest corrective, and a per-call counter would
      // reach the dwell in one tick with two clients watching.
      const seen = this.poseTrimHold.get(ent.id)
      let held = seen?.held ?? 0
      if (seen?.tick !== this.tick) {
        held = readable ? 0 : held + 1
        this.poseTrimHold.set(ent.id, { tick: this.tick, held })
      }
      if (held >= POSE_TRIM_HOLD) keep = Math.min(keep, Math.max(1, ent.def.poseTail))
    }
    // FIXED PARTS ARE NEVER NEWS (v12). A fixed body cannot move, so the
    // receiver's copy is already the truth — the reason a wholly-fixed entity
    // returns null above. But the trims only ever cut the TAIL, and a fixed
    // body's `still` never counts (the step loop skips it), so one moving part
    // late in the list dragged every fixed part in front of it onto the wire:
    // the warehouse's two ceiling fans (parts 133–146) shipped its 133 walls,
    // floors and shelves at 20 Hz to every client — ~180 kB/s of an empty
    // match's 210. Fixed parts now count as settled at the tail, and a leading
    // run of them is skipped, with `first` saying where the list starts.
    // `full` (the interest corrective) still sends everything.
    if (!full) while (keep > 1 && recs[keep - 1].fixed) keep--
    let first = 0
    if (!full) while (first < keep - 1 && recs[first].fixed) first++
    const parts: Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }> = []
    for (let i = first; i < keep; i++) {
      const rec = recs[i]
      const t = rec.rb.translation()
      const q = rec.rb.rotation()
      // Replicas keep dynamic bodies (phase 3a) and integrate the streamed
      // velocity between snapshots — a phantom's rb would stream zeros and
      // stutter them at snapshot rate (ADR 0047).
      const lv = rec.phantom
        ? { x: rec.phantomVel[0], y: rec.phantomVel[1], z: rec.phantomVel[2] }
        : rec.rb.linvel()
      const av = rec.phantom ? { x: 0, y: 0, z: 0 } : rec.rb.angvel()
      parts.push({
        pos: [t.x, t.y, t.z],
        rot: [q.x, q.y, q.z, q.w],
        linvel: [lv.x, lv.y, lv.z],
        angvel: [av.x, av.y, av.z],
      })
    }
    return {
      entityId: ent.id,
      state: ent.animState,
      flags: ent.animFlags,
      action: ent.animAction,
      actionSeq: ent.animActionSeq,
      aimPitch: ent.aimPitch,
      tone: ent.animTone,
      ...(first > 0 ? { first } : {}),
      parts,
    }
  }

  // -------------------------------------------------------------------------
  // Ops
  // -------------------------------------------------------------------------

  private applyOp(op: Op): void {
    switch (op.t) {
      case 'spawn':
        this.spawnEntity(op)
        break
      case 'despawn':
        this.despawnEntity(op.id)
        break
      case 'possess': {
        const ent = this.entities.get(op.id)
        if (!ent) break
        const sd = ent.def.seats?.[op.seat]
        if (op.client !== null) {
          if (sd) ent.occupants[op.seat] = op.client
          // A drives seat — or possession without any SeatDef (pawn control,
          // seat 'pilot') — routes input and takes the unbreakable authority
          // grip. Passenger seats only record occupancy.
          if (!sd || sd.drives === true) {
            ent.possessedBy = op.client
            ent.possessedSeat = op.seat
            ent.authHolder = op.client
            ent.authSeq++
            ent.optimisticMine = op.client === (this.cfg.localClient ?? 0)
          }
          ent.def.onPossess?.(ent.ctx, op.client, op.seat)
        } else if (op.seat === '') {
          // Vacate everything (pawn unpossess, disconnect sweep).
          ent.occupants = {}
          ent.possessedBy = null
          ent.possessedSeat = ''
        } else {
          // Exit placement (SeatDef.exit): before the seat empties, plant the
          // vacating rider at the seat's authored exit point — un-ghosting a
          // rider AT the mount left it buried in the vehicle (the truck-cab
          // stuck-exit bug). Runs inside op application, so every replica
          // computes the same placement from the same state (the respawn-
          // teleport precedent, schizo ADR 0014 era). The rider is still ghosted
          // here (the ghost-off op follows in the unseat sequence), so the
          // teleport itself never pops colliders through geometry.
          const vacated = ent.occupants[op.seat]
          const exitSeat = ent.def.seats?.[op.seat]
          if (vacated !== undefined && exitSeat?.exit) {
            const seatRec = this.bodies.get(ent.partIds.get(exitSeat.part) ?? -1)
            let rider: EntityInst | null = null
            for (const e of this.entities.values()) {
              if (e.def.ridesOwnerSeat && e.owner === vacated) { rider = e; break }
            }
            if (seatRec && rider) {
              const t = seatRec.rb.translation()
              const q = seatRec.rb.rotation()
              const lv = seatRec.rb.linvel()
              const p = vAdd([t.x, t.y, t.z], qRotate([q.x, q.y, q.z, q.w], exitSeat.exit))
              const root = this.bodies.get(rider.partIds.values().next().value ?? -1)
              const r0 = root?.rb.translation()
              // Delta-shift every rider part (a rider is one capsule today,
              // but the mechanism shouldn't assume it), inherit the seat
              // part's velocity (matches the ride pin), and snap the render
              // interpolation window so there's no cross-cab swoosh.
              if (r0) {
                const d: V3 = [p[0] - r0.x, p[1] - r0.y, p[2] - r0.z]
                for (const bodyId of rider.partIds.values()) {
                  const rec = this.bodies.get(bodyId)
                  if (!rec) continue
                  const bt = rec.rb.translation()
                  const np: V3 = [bt.x + d[0], bt.y + d[1], bt.z + d[2]]
                  rec.rb.setTranslation({ x: np[0], y: np[1], z: np[2] }, true)
                  rec.rb.setLinvel({ x: lv.x, y: lv.y, z: lv.z }, true)
                  rec.rb.setAngvel({ x: 0, y: 0, z: 0 }, true)
                  rec.prevPos = [...np]
                  rec.currPos = [...np]
                }
              }
            }
          }
          delete ent.occupants[op.seat]
          if (ent.possessedSeat === op.seat) {
            ent.possessedBy = null
            ent.possessedSeat = ''
          }
        }
        break
      }
      case 'claim': {
        const ent = this.entities.get(op.id)
        if (!ent) break
        const meNow = this.cfg.localClient ?? 0
        if (op.seq <= ent.authSeq) {
          // A losing/late claim. If it was OURS, our optimistic take lost the
          // race — clear it or we'd stream forever and reject the real
          // holder's stream (permanent divergence).
          if (op.holder === meNow && ent.optimisticMine && ent.authHolder !== meNow) {
            ent.optimisticMine = false
          }
          break
        }
        ent.authSeq = op.seq
        ent.authHolder = op.holder
        const me = meNow
        if (ent.optimisticMine && op.holder !== me) {
          // Our optimistic take lost the race — the holder's stream will
          // correct us through the usual error-smoothing path.
          ent.optimisticMine = false
        }
        ent.restTicks = 0
        ent.restPending = false
        break
      }
      case 'joint': {
        const entA = this.entities.get(op.a.ent)
        const entB = this.entities.get(op.b.ent)
        const recA = entA ? this.bodies.get(entA.partIds.get(op.a.part) ?? -1) : undefined
        const recB = entB ? this.bodies.get(entB.partIds.get(op.b.part) ?? -1) : undefined
        if (!recA || !recB || this.worldJoints.has(op.jointId)) break
        // Mate on connect (see the op): rigidly LEVEL entity B about its anchor
        // (keep yaw — kill pitch/roll) and carry it so anchorB lands exactly on
        // anchorA's world point, then create the joint at zero error — visibly
        // seated AND nothing to snap. Leveling matters as much as the carry: a
        // trailer rests nose-down on its tongue, and translating that tilt up
        // to the hitch lifts its wheels ~20 cm off the ground — the whole rear
        // then free-falls back, a bounce. Levelled, its wheels land back at
        // authored ground height by construction and the settle is millimetres.
        // Whole-assembly rigid transform, so B's internal joints stay
        // satisfied. Guarded: never teleport a possessed ride or a B already
        // jointed to a third body (the carry would violate THAT joint instead).
        if (op.mate && entB!.possessedBy === null) {
          const bJointed = [...this.worldJoints.values()].some((wj) => wj.a === op.b.ent || wj.b === op.b.ent)
          if (!bJointed) {
            const ta = recA.rb.translation(), qa = recA.rb.rotation()
            const tb = recB.rb.translation(), qb = recB.rb.rotation()
            const qbQ: Q4 = [qb.x, qb.y, qb.z, qb.w]
            const hw = vAdd([ta.x, ta.y, ta.z], qRotate([qa.x, qa.y, qa.z, qa.w], op.anchorA))
            const bw = vAdd([tb.x, tb.y, tb.z], qRotate(qbQ, op.anchorB))
            // B's yaw-only heading — half-angle sqrt construction, no atan2
            // (this is the determinism domain). Degenerate nose (pointing
            // straight up/down) keeps identity.
            let yawQ: Q4 = [0, 0, 0, 1]
            const nose = qRotate(qbQ, [0, 0, -1])
            const hl = Math.sqrt(nose[0] * nose[0] + nose[2] * nose[2])
            if (hl > 1e-4) {
              const cosT = -nose[2] / hl
              const sinSign = Math.sign(-nose[0]) || 1
              yawQ = [0, sinSign * Math.sqrt(Math.max(0, (1 - cosT) / 2)), 0, Math.sqrt(Math.max(0, (1 + cosT) / 2))]
            }
            const dq = qNorm(qMul(yawQ, qConj(qbQ)))
            for (const pid of entB!.partIds.values()) {
              const rec = this.bodies.get(pid)
              if (!rec || rec.fixed) continue
              const p = rec.rb.translation()
              const q = rec.rb.rotation()
              // Rotate about the ball point (its own fixed point), then land
              // the ball on the hitch: pos' = hitch + dq·(pos − ball).
              const np = vAdd(hw, qRotate(dq, vSub([p.x, p.y, p.z], bw)))
              const nq = qMul(dq, [q.x, q.y, q.z, q.w])
              rec.rb.setTranslation({ x: np[0], y: np[1], z: np[2] }, true)
              rec.rb.setRotation({ x: nq[0], y: nq[1], z: nq[2], w: nq[3] }, true)
              rec.rb.setLinvel({ x: 0, y: 0, z: 0 }, true)
              rec.rb.setAngvel({ x: 0, y: 0, z: 0 }, true)
            }
          }
        }
        const R = this.R
        const aA = { x: op.anchorA[0], y: op.anchorA[1], z: op.anchorA[2] }
        const aB = { x: op.anchorB[0], y: op.anchorB[1], z: op.anchorB[2] }
        let data: RAPIER.JointData
        let localAxis: V3 | undefined
        if (op.kind === 'fixed') {
          const qa = recA.rb.rotation()
          const qb = recB.rb.rotation()
          const rel = qNorm(qMul(qConj([qa.x, qa.y, qa.z, qa.w]), [qb.x, qb.y, qb.z, qb.w]))
          data = R.JointData.fixed(aA, { x: rel[0], y: rel[1], z: rel[2], w: rel[3] }, aB, { x: 0, y: 0, z: 0, w: 1 })
        } else if (op.kind === 'spherical') {
          // Ball joint (the tow hitch): position-only, so unlike fixed/revolute
          // it constrains NO orientation — two arbitrarily-tilted bodies couple
          // without any born-in error for the solver to correct violently.
          data = R.JointData.spherical(aA, aB)
        } else {
          // Rapier's revolute uses ONE axis in both local frames; with
          // grid-snapped building both bodies are usually axis-aligned, so
          // A-local is a good shared frame. Misaligned bodies snap slightly.
          const ax = op.axis ?? [0, 1, 0]
          const qa = recA.rb.rotation()
          localAxis = qRotate(qConj([qa.x, qa.y, qa.z, qa.w]), ax)
          data = R.JointData.revolute(aA, aB, { x: localAxis[0], y: localAxis[1], z: localAxis[2] })
        }
        const joint = this.world.createImpulseJoint(data, recA.rb, recB.rb, true)
        // Welded/hinged parts touch by construction — contacts would fight
        // the joint forever.
        joint.setContactsEnabled(false)
        this.worldJoints.set(op.jointId, {
          joint,
          a: op.a.ent,
          b: op.b.ent,
          // Kept so save-as-prefab can turn this into a def joint later.
          op: { kind: op.kind, aPart: op.a.part, bPart: op.b.part, anchorA: op.anchorA, anchorB: op.anchorB, axis: localAxis },
        })
        break
      }
      case 'unjoint': {
        const wj = this.worldJoints.get(op.jointId)
        if (!wj) break
        this.world.removeImpulseJoint(wj.joint, true)
        this.worldJoints.delete(op.jointId)
        break
      }
      case 'detach': {
        // Break a part off: drop its intra-entity joint so it becomes a loose
        // body of the same entity. Apply-time guard (idempotent) — a
        // same-window double request just no-ops on the second, identically
        // on every replica. The part's body + partIds entry stay (structural),
        // so it keeps streaming; it's simply no longer held on. schizo ADR 0014.
        const ent = this.entities.get(op.id)
        const j = ent?.joints.get(op.joint)
        if (!ent || !j) break
        const b1 = j.body1()
        const b2 = j.body2()
        this.world.removeImpulseJoint(j, true)
        ent.joints.delete(op.joint)
        b1.wakeUp() // a settled/asleep panel must wake to fall away
        b2.wakeUp()
        break
      }
      case 'hit': {
        // Dispatch mirrors the onTick predicate exactly: the target's
        // authority runs the handler; a NEUTRAL target runs it on every
        // replica — the op lands at one tick boundary everywhere, so a
        // deterministic handler (impulse, state math) stays converged.
        // Apply-time guard: a target that despawned between the shooter's
        // request and this tick just no-ops, identically everywhere.
        const ent = this.entities.get(op.target)
        if (!ent || !ent.def.onHit) break
        const holder = this.effectiveHolder(ent)
        if (holder !== null && holder !== (this.cfg.localClient ?? 0)) break
        const { t: _t, target: _target, ...ev } = op
        try {
          ent.def.onHit(ent.ctx, ev)
        } catch (err) {
          console.error(`script error in ${ent.defName}#${ent.id} onHit:`, err)
        }
        break
      }
      case 'defineDef': {
        this.cfg.registry.registerRuntime(op.name, op.data)
        this.cfg.onDefAdded?.(op.name)
        break
      }
      case 'freeze': {
        const ent = this.entities.get(op.id)
        if (!ent) break
        for (const bodyId of ent.partIds.values()) {
          const rec = this.bodies.get(bodyId)
          if (!rec) continue
          rec.rb.setBodyType(op.on ? this.R.RigidBodyType.Fixed : this.R.RigidBodyType.Dynamic, true)
          rec.fixed = op.on
          rec.dynamic = !op.on
        }
        this.obstacleRev++ // a frozen thing is a wall; a thawed one is not
        break
      }
      case 'ghost': {
        const ent = this.entities.get(op.id)
        if (!ent) break
        this.setEntitySensor(ent, op.on)
        break
      }
      case 'gear': {
        const ent = this.entities.get(op.id)
        if (!ent) break
        if (op.item !== null) {
          const item = this.entities.get(op.item)
          // APPLY-time guards, not just request-time: ops execute ticks after
          // the hub validated them, so two same-window requests (two clients
          // E-ing one hat) can both pass validGear. Slot taken or item already
          // worn ANYWHERE → this op no-ops identically on every replica.
          if (!item || ent.gear[op.slot] !== undefined || this.wornBy.has(op.item)) break
          ent.gear[op.slot] = op.item
          this.wornBy.set(op.item, { wearer: op.id, slot: op.slot })
          // Worn = held by the wearer's owner: keeps the item out of the
          // neutral cross-check (its body derives from the wearer's STREAMED
          // pose, which legitimately differs per replica) and marks it taken.
          // The authSeq bump is the same defense possession uses — an
          // in-flight claim ordered before this wear must not steal it.
          item.authHolder = ent.owner
          item.authSeq++
          item.optimisticMine = ent.owner === (this.cfg.localClient ?? 0)
          // Sensor state is part of the op (not a paired ghost op): a racing
          // gear op that no-ops must not leave a permanently ghosted item.
          this.setEntitySensor(item, true)
        } else {
          const prev = ent.gear[op.slot]
          delete ent.gear[op.slot]
          if (prev !== undefined) {
            // Scoped delete: only drop the reverse mapping (and the sensor)
            // if it points at THIS wearer+slot — never at another wearer's.
            const worn = this.wornBy.get(prev)
            if (worn && worn.wearer === op.id && worn.slot === op.slot) {
              this.wornBy.delete(prev)
              const item = this.entities.get(prev)
              if (item) this.setEntitySensor(item, false)
            }
          }
          // The item stays held by the wearer's owner at the drop spot; the
          // normal rest flow releases it to neutral once it settles.
        }
        break
      }
      case 'rest': {
        const ent = this.entities.get(op.id)
        if (!ent || op.seq < ent.authSeq) break
        ent.authSeq = op.seq
        ent.authHolder = null
        ent.optimisticMine = false
        ent.restTicks = 0
        ent.restPending = false
        // The holder's script state + rng ride the release: every
        // replica resumes the now-neutral script from ONE truth instead of
        // its claim-tick copy. Applied at an op boundary → deterministic.
        // IN PLACE via setEntityState — the ctx aliases ent.state.
        if (op.state !== undefined) this.setEntityState(op.id, op.state, op.rng)
        else if (op.rng !== undefined) ent.rngState = op.rng
        let idx = 0
        for (const bodyId of ent.partIds.values()) {
          const p = op.parts[idx++]
          const rec = this.bodies.get(bodyId)
          if (!rec || !p || rec.fixed) continue
          rec.rb.setTranslation({ x: p.pos[0], y: p.pos[1], z: p.pos[2] }, false)
          rec.rb.setRotation({ x: p.rot[0], y: p.rot[1], z: p.rot[2], w: p.rot[3] }, false)
          rec.rb.setLinvel({ x: 0, y: 0, z: 0 }, false)
          rec.rb.setAngvel({ x: 0, y: 0, z: 0 }, false)
          if (op.awake) {
            rec.rb.wakeUp()
            rec.asleep = false
          } else {
            rec.rb.sleep()
            rec.asleep = true
            // The op just MOVED the part (wake:false above) — the still pass
            // must take one read to land the op pose in prev/curr before the
            // sleep hint may skip those reads, or the render holds the
            // pre-release pose until something wakes the body.
            rec.still = 0
          }
        }
        break
      }
      default:
        // Exhaustiveness: a new Op variant with no case above is a COMPILE
        // error, not a silent no-op — a dropped structural op desyncs replicas.
        op satisfies never
    }
  }

  private spawnEntity(op: Extract<Op, { t: 'spawn' }>): void {
    if (this.entities.has(op.id)) {
      console.error(`spawn: entity ${op.id} already exists`)
      return
    }
    const def = this.cfg.registry.get(op.def)
    const params = op.params ?? {}
    const parts = resolveFactory(def.parts, params)
    const joints = def.joints ? resolveFactory(def.joints, params) : {}
    const state = def.state ? structuredClone(resolveFactory(def.state, params)) : {}
    const ent = new EntityInst(op.id, op.def, def, params, state, op.owner)
    ent.rngState = ((this.cfg.seed ?? 1) ^ Math.imul(op.id, 0x9e3779b1)) >>> 0

    const rot = qNorm(op.rot)
    let idx = 0
    for (const [name, part] of Object.entries(parts)) {
      const bodyId = bodyIdOf(op.id, idx++)
      this.createPartBody(ent, bodyId, name, part, op.pos, rot, params)
      ent.partIds.set(name, bodyId)
      if (op.vel && !part.fixed) {
        this.bodies.get(bodyId)!.rb.setLinvel({ x: op.vel[0], y: op.vel[1], z: op.vel[2] }, true)
      }
    }
    for (const [name, joint] of Object.entries(joints)) {
      const j = this.createJoint(ent, joint)
      if (j) ent.joints.set(name, j)
    }
    ent.ctx = this.buildCtx(ent)
    this.entities.set(op.id, ent)
    this.entitiesRev++
    this.noteObstacles(ent)
  }

  /** Toggle an entity's colliders to sensors (ghost op, gear wear/clear). */
  private setEntitySensor(ent: EntityInst, on: boolean): void {
    for (const bodyId of ent.partIds.values()) {
      const rec = this.bodies.get(bodyId)
      if (!rec) continue
      for (let i = 0, n = rec.rb.numColliders(); i < n; i++) {
        rec.rb.collider(i).setSensor(on)
      }
      rec.sensor = on
      if (rec.fixed) this.obstacleRev++ // a ghosted wall stops blocking the raster
    }
  }

  private despawnEntity(id: number): void {
    const ent = this.entities.get(id)
    if (!ent) return
    this.noteObstacles(ent) // before its bodies go
    // Per-entity net bookkeeping dies with the entity — ids are never
    // reused, so a surviving entry is a leak that grows for the life of a
    // long-running hub (poseTrimHold) or session (puppetTrack).
    this.puppetTrack.delete(id)
    this.poseTrimHold.delete(id)
    // Gear bookkeeping, both directions. A despawning WEARER sheds its worn
    // items (un-sensor them so they drop solid); a despawning worn ITEM is
    // cleared from its wearer's slot.
    for (const slot in ent.gear) {
      const itemId = ent.gear[slot]
      this.wornBy.delete(itemId)
      const item = this.entities.get(itemId)
      if (!item) continue
      this.setEntitySensor(item, false)
    }
    const worn = this.wornBy.get(id)
    if (worn) {
      const wearer = this.entities.get(worn.wearer)
      if (wearer) delete wearer.gear[worn.slot]
      this.wornBy.delete(id)
    }
    for (const [jointId, wj] of this.worldJoints) {
      if (wj.a === id || wj.b === id) {
        this.world.removeImpulseJoint(wj.joint, true)
        this.worldJoints.delete(jointId)
      }
    }
    for (const j of ent.joints.values()) this.world.removeImpulseJoint(j, true)
    for (const bodyId of ent.partIds.values()) {
      const rec = this.bodies.get(bodyId)
      if (!rec) continue
      for (let i = 0, n = rec.rb.numColliders(); i < n; i++) {
        this.colliderToBody.delete(rec.rb.collider(i).handle)
      }
      this.recByHandle.delete(rec.rb.handle)
      this.world.removeRigidBody(rec.rb)
      this.bodies.delete(bodyId)
      this.phantomParts.delete(bodyId)
      this.onBodyRemoved?.(rec)
    }
    this.entities.delete(id)
    this.entitiesRev++
  }

  // -------------------------------------------------------------------------
  // Body / joint construction
  // -------------------------------------------------------------------------

  private createPartBody(
    ent: EntityInst,
    bodyId: number,
    name: string,
    part: PartDef,
    entPos: V3,
    entRot: Q4,
    params: SpawnParams,
  ): void {
    const R = this.R
    const pos = vAdd(entPos, qRotate(entRot, part.pos ?? [0, 0, 0]))
    const rot = qNorm(qMul(entRot, part.rot ?? qIdent()))

    let desc = part.fixed ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.dynamic()
    desc = desc
      .setTranslation(pos[0], pos[1], pos[2])
      .setRotation({ x: rot[0], y: rot[1], z: rot[2], w: rot[3] })
    if (part.gravityScale !== undefined) desc = desc.setGravityScale(part.gravityScale)
    if (part.linearDamping !== undefined) desc = desc.setLinearDamping(part.linearDamping)
    if (part.angularDamping !== undefined) desc = desc.setAngularDamping(part.angularDamping)
    if (part.extraMass !== undefined) desc = desc.setAdditionalMass(part.extraMass)
    if (part.lockRotations) desc = desc.lockRotations()
    if (part.lockTranslations) desc = desc.lockTranslations()
    if (part.ccd) desc = desc.setCcdEnabled(true)
    const rb = this.world.createRigidBody(desc)

    const geomRot = part.geomRot ?? qIdent()
    const collider = this.world.createCollider(this.partColliderDesc(part), rb)
    this.colliderToBody.set(collider.handle, bodyId)
    // selfCollide:false — the hook bit routes this collider's candidate pairs
    // through physicsHooks, which drops the same-entity ones. Non-fixed parts
    // only: two fixed bodies never pair, so a fixed part's own pairs always
    // involve a non-fixed one that carries the bit — and a flagged WALL made
    // every zombie, pawn and prop touching it cross into JS to hear "default"
    // (the warehouse is selfCollide:false for its door stack; ADR 0086).
    if (ent.def.selfCollide === false && !(part.fixed ?? false)) {
      collider.setActiveHooks(this.R.ActiveHooks.FILTER_CONTACT_PAIRS)
    }

    const rec: BodyRec = {
      id: bodyId,
      entityId: ent.id,
      defName: ent.defName,
      part: name,
      geom: part.geometry,
      geomRot,
      color: this.resolveColor(ent.def, part, params),
      fixed: part.fixed ?? false,
      dynamic: !(part.fixed ?? false),
      asleep: false,
      phantom: false,
      phantomVel: [0, 0, 0],
      mass: rb.mass(),
      // Not trustworthy yet, and nothing may touch physics to make it so:
      // Rapier folds `setAdditionalMass` (PartDef.extraMass — most of a
      // vehicle panel's weight) in at the next step, so `mass()` here is the
      // collider's own (measured on the truck: a 225 kg bed floor reads 9 kg,
      // a 690 kg chassis 529). Forcing a recompute at creation DOES fix the
      // number and moves a golden — it changes when the properties land, and
      // the first tick integrates differently. So the cache is refreshed on
      // the first tick after this one instead; see `massFresh`.
      massFresh: false,
      bornEpoch: this.stepEpoch,
      wokeTick: -1,
      // A liquid IS a sensor (bodies enter it) — the part need not say both.
      sensor: (part.sensor ?? false) || (part.liquid ?? false),
      ghosted: ((part.collidesWith ?? 0xffff) & 0xffff) === 0,
      surface: part.surface,
      liquid: part.liquid ?? false,
      selfGravity: part.gravityScale === 0,
      localPos: [...(part.pos ?? [0, 0, 0])],
      localRot: [...(part.rot ?? qIdent())],
      rb,
      prevPos: [...pos],
      prevRot: [...rot],
      currPos: [...pos],
      currRot: [...rot],
      errPos: [0, 0, 0],
      errRot: qIdent(),
      still: 0,
      stillWritten: false,
    }
    this.bodies.set(bodyId, rec)
    this.recByHandle.set(rb.handle, rec)
    this.onBodyAdded?.(rec)
  }

  /** The def's whole collider recipe — geometry, material, orientation,
   *  sensor bit, spawn-time groups. Extracted from spawn so a phantom
   *  promote (ADR 0047) rebuilds the SAME collider rather than a second
   *  derivation that could drift; runtime group/friction state is the
   *  regimes' to re-assert, per the `BodyRec.groupBits` doctrine. */
  private partColliderDesc(part: PartDef): RAPIER.ColliderDesc {
    const R = this.R
    let col = this.colliderDescFor(part.geometry)
      .setDensity(part.density ?? 1)
      .setFriction(part.friction ?? 0.6)
      .setRestitution(part.restitution ?? 0.1)
    if (part.frictionCombine !== undefined) {
      col = col.setFrictionCombineRule(
        part.frictionCombine === 'min' ? R.CoefficientCombineRule.Min
        : part.frictionCombine === 'multiply' ? R.CoefficientCombineRule.Multiply
        : part.frictionCombine === 'max' ? R.CoefficientCombineRule.Max
        : R.CoefficientCombineRule.Average,
      )
    }
    if (part.geomRot) {
      const gr = part.geomRot
      col = col.setRotation({ x: gr[0], y: gr[1], z: gr[2], w: gr[3] })
    }
    if (part.sensor || part.liquid) col = col.setSensor(true)
    // Collision groups (schizo ADR 0026): def gives the spawn-time baseline; a
    // one-sided spec defaults the other side to "everything".
    if (part.group !== undefined || part.collidesWith !== undefined) {
      col = col.setCollisionGroups(packGroups(part.group ?? 0xffff, part.collidesWith ?? 0xffff))
    }
    return col
  }

  /** Bodies currently phantom (ADR 0047) whose colliders would have been
   *  tangible — the candidate set the opt-in ray sweep walks. Ghosted and
   *  sensor tangibility is re-checked per ray off the rec, so membership is
   *  simply "phantom and non-fixed". */
  private readonly phantomParts = new Set<number>()
  /** Rapier handle → record, for the two places Rapier hands back a body we
   *  must map to ours: the post-step active-set read and a joint's ends.
   *  Maintained beside `bodies` (create / import / despawn / clear). */
  private readonly recByHandle = new Map<number, BodyRec>()

  /** Per-joint constants the motor path was re-deriving with wasm calls on
   *  every write: whether the joint is spherical, and its two body records.
   *  Keyed by the joint OBJECT like the latch below — importState builds
   *  fresh joints, so nothing here can outlive what it describes. */
  private readonly jointInfos = new WeakMap<object, { sph: boolean; r1: BodyRec | undefined; r2: BodyRec | undefined }>()

  jointInfo(j: RAPIER.ImpulseJoint): { sph: boolean; r1: BodyRec | undefined; r2: BodyRec | undefined } {
    let i = this.jointInfos.get(j)
    if (!i) {
      i = {
        sph: isSpherical(rawJoints(this.world.impulseJoints), j.handle),
        r1: this.recByHandle.get(j.body1().handle),
        r2: this.recByHandle.get(j.body2().handle),
      }
      this.jointInfos.set(j, i)
    }
    return i
  }

  /** Last values written through each joint's MotorCap — the identical-write
   *  latch (see the cap for the doctrine and the measured parked-truck cost).
   *  WeakMap by joint object: importState's fresh joints carry no latch, and
   *  a despawned joint's entry is GC's problem, never iterated. */
  private readonly motorLatches = new WeakMap<object, {
    vt?: number; vf?: number
    pt?: number; ps?: number; pd?: number
    rx?: number; ry?: number; rz?: number; rs?: number; rd?: number
  }>()

  motorLatch(j: object): {
    vt?: number; vf?: number
    pt?: number; ps?: number; pd?: number
    rx?: number; ry?: number; rz?: number; rs?: number; rd?: number
  } {
    let l = this.motorLatches.get(j)
    if (!l) {
      l = {}
      this.motorLatches.set(j, l)
    }
    return l
  }

  /**
   * Flip every part of an entity between physical and PHANTOM (ADR 0047).
   * Demote strips colliders and fixes the bodies; promote rebuilds the def's
   * colliders and wakes a body only if it carries logical velocity — a
   * loitering phantom returns asleep and the next setVelocity wakes it,
   * which is also what lets a hibernated doll part round-trip without a
   * spurious wake. Holder-side scripts only (exposed as `ctx.setPhantom`);
   * idempotent per part.
   */
  setEntityPhantom(entityId: number, on: boolean): void {
    const ent = this.entities.get(entityId)
    if (!ent) return
    const R = this.R
    const parts = on ? null : resolveFactory(ent.def.parts, ent.params)
    for (const [name, bodyId] of ent.partIds.entries()) {
      const rec = this.bodies.get(bodyId)
      if (!rec || rec.fixed || rec.phantom === on) continue
      if (on) {
        for (let i = rec.rb.numColliders() - 1; i >= 0; i--) {
          const col = rec.rb.collider(i)
          this.colliderToBody.delete(col.handle)
          this.world.removeCollider(col, false)
        }
        rec.rb.setBodyType(R.RigidBodyType.Fixed, false)
        rec.phantom = true
        rec.phantomVel[0] = 0; rec.phantomVel[1] = 0; rec.phantomVel[2] = 0
        // The still pass trusts this hint without a wasm verify while
        // phantom; the movers (setPosition/setVelocity) clear it by hand.
        rec.asleep = true
        rec.dynamic = false
        this.phantomParts.add(bodyId)
      } else {
        const pv = rec.phantomVel
        const moving = pv[0] !== 0 || pv[1] !== 0 || pv[2] !== 0
        rec.rb.setBodyType(R.RigidBodyType.Dynamic, moving)
        const part = parts?.[name]
        if (part) {
          const col = this.world.createCollider(this.partColliderDesc(part), rec.rb)
          this.colliderToBody.set(col.handle, bodyId)
          if (ent.def.selfCollide === false) col.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
          // Runtime lock flags do not survive the type flip — re-assert the
          // def's, and let the regimes' per-tick re-assertion own the rest.
          if (part.lockRotations) rec.rb.lockRotations(true, false)
          if (part.lockTranslations) rec.rb.lockTranslations(true, false)
          if (part.ccd) rec.rb.enableCcd(true)
        }
        if (moving) rec.rb.setLinvel({ x: pv[0], y: pv[1], z: pv[2] }, true)
        rec.phantom = false
        rec.phantomVel[0] = 0; rec.phantomVel[1] = 0; rec.phantomVel[2] = 0
        rec.dynamic = true
        rec.asleep = !moving
        // Fresh collider, stale caches: the write-latches and mass mirror
        // the importState doctrine — clear, and the next derive/read is real.
        rec.groupBits = undefined
        rec.frictionSet = undefined
        rec.lockBits = undefined
        rec.massFresh = false
        rec.bornEpoch = this.stepEpoch
        this.phantomParts.delete(bodyId)
      }
    }
  }

  private colliderDescFor(g: PrimGeom): RAPIER.ColliderDesc {
    const R = this.R
    switch (g.kind) {
      case 'box': return R.ColliderDesc.cuboid(g.he[0], g.he[1], g.he[2])
      case 'sphere': return R.ColliderDesc.ball(g.r)
      case 'cylinder':
        // roundCylinder INFLATES by the border radius — deflate the core so
        // the physical shape matches the hh/r the renderer draws.
        return g.br
          ? R.ColliderDesc.roundCylinder(g.hh - g.br, g.r - g.br, g.br)
          : R.ColliderDesc.cylinder(g.hh, g.r)
      case 'capsule': return R.ColliderDesc.capsule(g.hh, g.r)
      case 'cone': return R.ColliderDesc.cone(g.hh, g.r)
      case 'profile': {
        // A drawn outline collides as its bounding box: the shape is for the
        // eye, and every weapon in the kit already rides one plain box.
        const he = geomHalfExtents(g)
        return R.ColliderDesc.cuboid(he[0], he[1], he[2])
      }
      case 'convex': {
        // Rapier refuses a degenerate cloud (coplanar, or under four points)
        // with null; the bound box is then the honest stand-in (ADR 0120).
        return R.ColliderDesc.convexHull(g.points) ?? R.ColliderDesc.cuboid(g.he[0], g.he[1], g.he[2])
      }
      case 'heightfield': {
        // A trimesh, because the pinned build's heightfield shape panics —
        // `heightfieldMesh` carries the finding. FIX_INTERNAL_EDGES: without
        // it a body sliding across the mesh catches on the shared edges of
        // adjacent triangles (parry's known ghost-contact case), which on a
        // ground would read as the truck stuttering over an invisible kerb.
        const { vertices, indices } = heightfieldMesh(g)
        return R.ColliderDesc.trimesh(vertices, indices, R.TriMeshFlags.FIX_INTERNAL_EDGES)
      }
    }
  }

  private resolveColor(def: EntityDef, part: PartDef, params: SpawnParams): number {
    const c = part.color
    if (typeof c === 'number') return c
    if (c && typeof c === 'object') {
      const colors = params.colors as number[] | undefined
      return colors?.[c.slot] ?? def.colorSlots?.[c.slot] ?? DEFAULT_PALETTE[c.slot % DEFAULT_PALETTE.length]
    }
    return DEFAULT_PALETTE[0]
  }

  private createJoint(ent: EntityInst, def: JointDef): RAPIER.ImpulseJoint | null {
    const R = this.R
    const recA = this.bodies.get(ent.partIds.get(def.a) ?? -1)
    const recB = this.bodies.get(ent.partIds.get(def.b) ?? -1)
    if (!recA || !recB) {
      console.error(`joint references unknown parts: ${def.a} / ${def.b}`)
      return null
    }
    const aA = { x: def.anchorA[0], y: def.anchorA[1], z: def.anchorA[2] }
    const aB = { x: def.anchorB[0], y: def.anchorB[1], z: def.anchorB[2] }
    let data: RAPIER.JointData
    switch (def.kind) {
      case 'fixed': {
        // Lock the CURRENT relative orientation: R_a * frame1 == R_b * frame2.
        const rel = qNorm(qMul(qConj(recA.currRot), recB.currRot))
        data = R.JointData.fixed(aA, { x: rel[0], y: rel[1], z: rel[2], w: rel[3] }, aB, { x: 0, y: 0, z: 0, w: 1 })
        break
      }
      case 'revolute': {
        const ax = axisV3(def.axis)
        data = R.JointData.revolute(aA, aB, { x: ax[0], y: ax[1], z: ax[2] })
        // NOTE: no limits here on purpose. This build's revolute JointData
        // DROPS limitsEnabled (probed: no axis is enabled after create), so
        // the assignment that used to sit here was dead — the live-joint
        // re-apply below is what actually holds a revolute's limits. The
        // prismatic case keeps its version because there it does work.
        break
      }
      case 'prismatic': {
        const ax = axisV3(def.axis)
        data = R.JointData.prismatic(aA, aB, { x: ax[0], y: ax[1], z: ax[2] })
        if (def.limits) {
          ;(data as unknown as { limitsEnabled: boolean; limits: [number, number] }).limitsEnabled = true
          ;(data as unknown as { limitsEnabled: boolean; limits: [number, number] }).limits = def.limits
        }
        break
      }
      case 'spherical':
        data = R.JointData.spherical(aA, aB)
        break
    }
    const joint = this.world.createImpulseJoint(data, recA.rb, recB.rb, true)
    // Spherical per-axis limits (the anatomical cone, schizo ADR 0026) go through
    // the raw layer — the typed wrapper has no spherical-limit surface at
    // all, like the revolute case below but with an axis parameter.
    if (def.kind === 'spherical') {
      const raw = rawJoints(this.world.impulseJoints)
      // Pin the motor model rather than inheriting it (see RAW_MOTOR_ACCEL).
      raw.jointConfigureMotorModel(joint.handle, RAW_ANG_X, RAW_MOTOR_ACCEL)
      raw.jointConfigureMotorModel(joint.handle, RAW_ANG_X + 1, RAW_MOTOR_ACCEL)
      raw.jointConfigureMotorModel(joint.handle, RAW_ANG_X + 2, RAW_MOTOR_ACCEL)
      const lim = def.limits
      if (lim?.x) raw.jointSetLimits(joint.handle, RAW_ANG_X, lim.x[0], lim.x[1])
      if (lim?.y) raw.jointSetLimits(joint.handle, RAW_ANG_X + 1, lim.y[0], lim.y[1])
      if (lim?.z) raw.jointSetLimits(joint.handle, RAW_ANG_X + 2, lim.z[0], lim.z[1])
    }
    // Contact impulses fighting a joint on overlapping parts is the classic
    // "wheel pops out of the wheel well" instability — off unless asked for.
    joint.setContactsEnabled(def.contacts ?? false)
    // The compat build's JointData.revolute IGNORES the limitsEnabled/limits
    // fields — its intoRaw wires them only for prismatic (verified in
    // rapier.mjs). Revolute limits must go onto the LIVE joint, or a hinged
    // panel swings clean through its stops. Prismatic keeps the data path
    // (proven working by the suspension travel stops).
    if (def.kind === 'revolute' && def.limits) {
      ;(joint as RAPIER.RevoluteImpulseJoint).setLimits(def.limits[0], def.limits[1])
    }
    return joint
  }

  // -------------------------------------------------------------------------
  // Capabilities (the ctx a script sees)
  // -------------------------------------------------------------------------

  private capFor(bodyId: number, via?: EntityInst): BodyCap {
    // Memoized per (body, via) on the rec — `via` decides authority-taking
    // (maybeTake below), everything else reads live state through `ref()`,
    // so one cap serves every call for the pair. See BodyRec.caps for the
    // measurement and the structural safety argument (the groupBits rule).
    const rec0 = this.bodies.get(bodyId)
    if (rec0) {
      const hit = via ? rec0.caps?.get(via) : rec0.capNeutral
      if (hit) return hit
    }
    const world = this
    const ref = (): BodyRec | undefined => world.bodies.get(bodyId)
    const ent = this.entities.get(entityIdOf(bodyId))
    const partName = rec0?.part ?? ''
    // Physical interaction from an entity I hold takes authority over the
    // target (Fiedler rule 1). Neutral scripts run everywhere, so their
    // interactions must NOT take — every replica already agrees on them.
    const maybeTake = (): void => {
      const me = world.cfg.localClient
      if (!me || !via || via.id === entityIdOf(bodyId)) return
      if (world.effectiveHolder(via) === me) world.takeAuthority(entityIdOf(bodyId))
    }
    const cap: BodyCap = {
      ref: { entityId: entityIdOf(bodyId), part: partName },
      position: () => {
        const r = ref()
        if (!r) return [0, 0, 0]
        // One wasm crossing, not three: translation() allocates a wasm-side
        // Vector per call, and this cap is the hottest read in a horde tick
        // (leashDoll alone reads 13 parts per awake doll per tick).
        const t = r.rb.translation()
        return [t.x, t.y, t.z]
      },
      rotation: () => {
        const r = ref()
        if (!r) return qIdent()
        const q = r.rb.rotation()
        return [q.x, q.y, q.z, q.w]
      },
      velocity: () => {
        const r = ref()
        if (!r) return [0, 0, 0]
        // A phantom's rb reads zero forever — the logical velocity lives in
        // the JS mirror the script's setVelocity filled (ADR 0047).
        if (r.phantom) return [r.phantomVel[0], r.phantomVel[1], r.phantomVel[2]]
        const v = r.rb.linvel()
        return [v.x, v.y, v.z]
      },
      angvel: () => {
        const r = ref()
        if (!r) return [0, 0, 0]
        const v = r.rb.angvel()
        return [v.x, v.y, v.z]
      },
      mass: () => ref()?.rb.mass() ?? 0,
      isDynamic: () => ref()?.rb.isDynamic() ?? false,
      partCount: () => ent?.partIds.size ?? 1,
      jointed: () => {
        const id = entityIdOf(bodyId)
        for (const wj of world.worldJoints.values()) {
          if (wj.a === id || wj.b === id) return true
        }
        return false
      },
      wieldable: () => ent?.def.wieldable ?? null,
      attach: () => ent?.def.attach ?? null,
      hittable: () => ent?.def.onHit !== undefined,
      interactable: () => ent?.def.onInteract !== undefined || ent?.def.seats !== undefined,
      repelsPeers: () => ent?.def.repelPeers === true,
      // Client-relative — safe only from a possessed script (runs on one
      // client), mirroring maybeTake's `effectiveHolder(via) === me` test.
      heldByOther: () => {
        const me = world.cfg.localClient
        if (!me) return false
        const h = ent ? world.effectiveHolder(ent) : null
        return h !== null && h !== me
      },
      boundRadius: () => {
        const r = ref()
        return r ? geomBoundRadius(r.geom) : 0.3
      },
      pointToWorld(local: V3): V3 {
        const r = ref()
        if (!r) return local
        const t = r.rb.translation()
        const q = r.rb.rotation()
        return vAdd([t.x, t.y, t.z], qRotate([q.x, q.y, q.z, q.w], local))
      },
      pointToLocal(point: V3): V3 {
        const r = ref()
        if (!r) return point
        const t = r.rb.translation()
        const q = r.rb.rotation()
        return qRotate(qConj([q.x, q.y, q.z, q.w]), vSub(point, [t.x, t.y, t.z]))
      },
      velocityAt(point: V3): V3 {
        const r = ref()
        if (!r) return [0, 0, 0]
        const lv = r.rb.linvel()
        const av = r.rb.angvel()
        const t = r.rb.translation()
        return vAdd([lv.x, lv.y, lv.z], vCross([av.x, av.y, av.z], vSub(point, [t.x, t.y, t.z])))
      },
      applyImpulse: (imp: V3) => {
        maybeTake()
        ref()?.rb.applyImpulse({ x: imp[0], y: imp[1], z: imp[2] }, true)
      },
      applyTorqueImpulse: (t: V3) => {
        ref()?.rb.applyTorqueImpulse({ x: t[0], y: t[1], z: t[2] }, true)
      },
      applyImpulseAt: (imp: V3, p: V3) => {
        maybeTake()
        ref()?.rb.applyImpulseAtPoint({ x: imp[0], y: imp[1], z: imp[2] }, { x: p[0], y: p[1], z: p[2] }, true)
      },
      setVelocity: (v: V3) => {
        maybeTake()
        const r = ref()
        if (!r) return
        if (r.phantom) {
          // Store, don't push: the owning script integrates position itself
          // (ADR 0047). The wire streams this so replicas move smoothly.
          r.phantomVel[0] = v[0]; r.phantomVel[1] = v[1]; r.phantomVel[2] = v[2]
          return
        }
        r.rb.setLinvel({ x: v[0], y: v[1], z: v[2] }, true)
      },
      setAngvel: (v: V3) => {
        maybeTake()
        ref()?.rb.setAngvel({ x: v[0], y: v[1], z: v[2] }, true)
      },
      setPosition: (p: V3) => {
        maybeTake()
        const r = ref()
        if (!r) return
        r.rb.setTranslation({ x: p[0], y: p[1], z: p[2] }, true)
        // "Every mover wakes what it moves" — a fixed body cannot be woken,
        // so a phantom's hint is cleared by hand (see BodyRec.asleep).
        if (r.phantom) r.asleep = false
      },
      setRotation: (q: Q4) => {
        maybeTake()
        const r = ref()
        if (!r) return
        r.rb.setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }, true)
        if (r.phantom) r.asleep = false
      },
      setCapsuleHeight: (total: number) => {
        maybeTake()
        const r = ref()
        if (r) world.setCapsuleShape(r, total)
      },
      setFriction: (f: number) => {
        maybeTake()
        const r = ref()
        if (!r) return
        if (r.frictionSet === f) return // already there — see BodyRec.frictionSet
        for (let i = 0; i < r.rb.numColliders(); i++) r.rb.collider(i).setFriction(f)
        r.frictionSet = f
      },
      setCollisionGroups: (group: number, collidesWith: number) => {
        const r = ref()
        if (!r) return
        const bits = packGroups(group, collidesWith)
        // The hot one: a ragdolling doll re-asserts this on all thirteen parts
        // every tick, and a horde being driven through is dozens of them at
        // once. Skipping the no-op keeps the every-tick derive honest and free.
        if (r.groupBits === bits) return
        for (let i = 0; i < r.rb.numColliders(); i++) r.rb.collider(i).setCollisionGroups(bits)
        r.groupBits = bits
        r.ghosted = (collidesWith & 0xffff) === 0
      },
      setLockedMotion: (rotations: boolean, translations: boolean) => {
        const r = ref()
        if (!r) return
        const bits = (rotations ? 1 : 0) | (translations ? 2 : 0)
        if (r.lockBits === bits) return // already there — see BodyRec.lockBits
        // No wake: regime derivations run every tick, and waking here would
        // keep a settled doll's island permanently hot.
        r.rb.lockRotations(rotations, false)
        r.rb.lockTranslations(translations, false)
        r.lockBits = bits
      },
      dampAngular(f: number): void {
        maybeTake()
        const r = ref()
        if (!r) return
        const av = r.rb.angvel()
        r.rb.setAngvel({ x: av.x * f, y: av.y * f, z: av.z * f }, true)
      },
      wake: () => {
        maybeTake()
        const r = ref()
        if (!r) return
        r.rb.wakeUp()
        r.asleep = false
        r.wokeTick = world.tick
      },
      // No maybeTake: sleeping a body is a cost decision, not an interaction —
      // it must never steal authority over the target.
      sleep: () => {
        const r = ref()
        if (!r) return
        r.rb.sleep()
        r.asleep = true
        r.wokeTick = -1
      },
    }
    // Cache only a fully-resolved cap: in the onBodyAdded window (body exists,
    // entity not yet landed — see BodyRec.defName) `ent` is undefined and the
    // cap must stay a throwaway or it would answer wieldable/partCount wrong
    // forever.
    if (rec0 && ent) {
      if (via) (rec0.caps ??= new WeakMap()).set(via, cap)
      else rec0.capNeutral = cap
    }
    return cap
  }

  private buildCtx(ent: EntityInst): Ctx {
    const world = this
    const partCaps = new Map<string, BodyCap>()
    const motorCaps = new Map<string, MotorCap>()
    return {
      id: ent.id,
      get tick() {
        return world.tick
      },
      worldKey: this.worldKey,
      state: ent.state,
      params: ent.params,
      part(name: string): BodyCap {
        let cap = partCaps.get(name)
        if (!cap) {
          const bodyId = ent.partIds.get(name)
          if (bodyId === undefined) throw new Error(`${ent.defName}: unknown part '${name}'`)
          cap = world.capFor(bodyId, ent)
          partCaps.set(name, cap)
        }
        return cap
      },
      body(ref: ExternalBodyRef): BodyCap | null {
        const other = world.entities.get(ref.entityId)
        const bodyId = other?.partIds.get(ref.part)
        return bodyId !== undefined ? world.capFor(bodyId, ent) : null
      },
      motor(jointName: string): MotorCap {
        // Memoized per joint name like `part()`: the joint itself is looked up
        // live on every call below, so a joint rebuilt by importState is seen.
        const memo = motorCaps.get(jointName)
        if (memo) return memo
        // Motor commands wake the joint's bodies — Rapier configures motors
        // on sleeping islands without waking them, which reads as "the car
        // won't start".
        //
        // …but only commands that CHANGE something. A vehicle script
        // re-asserts its suspension preload and steer center every tick
        // (regime doctrine — see BodyRec.groupBits), and waking on every
        // re-assert is why a parked, unmanned truck could never sleep:
        // measured 1.05 ms/tick of Rapier step for an empty field's parked
        // truck, ~30 % of a horde-300 tick. The latch below skips the wasm
        // configure AND the wake when the values are exactly the ones
        // already on the joint, which is the rule the trailer's axle comment
        // was already promising ("constant motor targets never wake a
        // sleeping body"). Any change writes and wakes exactly as before, so
        // the first throttle press still starts the car. Keyed by the JOINT
        // OBJECT: importState builds fresh joints, so a restored world
        // carries no latch and the first write lands for real — the same
        // structural safety as every other cache in this file.
        //
        // Known, accepted edge: a body that fell asleep physically jammed
        // UNDER an unchanged nonzero motor target stays asleep until the
        // target moves. For a driven vehicle that requires holding an input
        // perfectly constant through the jam — any change wakes it.
        // Once per body per tick (BodyRec.wokeTick): a doll's 12 joints share
        // 13 bodies, so the second wake on a body is a no-op crossing.
        const wakeRec = (r: BodyRec | undefined): void => {
          if (!r || r.wokeTick === world.tick) return
          r.rb.wakeUp()
          r.wokeTick = world.tick
        }
        const wake = (j: RAPIER.ImpulseJoint): void => {
          const info = world.jointInfo(j)
          wakeRec(info.r1)
          wakeRec(info.r2)
        }
        const cap: MotorCap = {
          velocity(target: number, factor = 1): void {
            const j = ent.joints.get(jointName)
            if (!j) return
            // Rapier reads a velocity-motor factor of 0 as UNLIMITED force —
            // `velocity(0, 0)` is an infinite-strength brake, not "motor off"
            // (measured: it hard-locked a towed trailer's wheels; and once an
            // axis motor is touched there is NO un-configure in this build —
            // configureMotor(0,0,0,0) stays locked). Honor the intuitive
            // contract instead: factor <= 0 means "exert nothing" via an
            // epsilon max force (measured to free a previously locked wheel).
            const f = factor > 0 ? factor : 1e-9
            const l = world.motorLatch(j)
            if (l.vt === target && l.vf === f) return
            l.vt = target
            l.vf = f
            ;(j as unknown as { configureMotorVelocity?: (t: number, f: number) => void })
              .configureMotorVelocity?.(target, f)
            if (target !== 0) wake(j)
          },
          targetAngle(target: number, stiffness = 1000, damping = 100): void {
            const j = ent.joints.get(jointName)
            if (!j) return
            const l = world.motorLatch(j)
            if (l.pt === target && l.ps === stiffness && l.pd === damping) return
            l.pt = target
            l.ps = stiffness
            l.pd = damping
            ;(j as unknown as { configureMotorPosition?: (t: number, s: number, d: number) => void })
              .configureMotorPosition?.(target, stiffness, damping)
            if (target !== 0) wake(j)
          },
          trackRotation(target: Q4, stiffness = 1000, damping = 100): void {
            const j = ent.joints.get(jointName)
            if (!j) return
            // The muscle primitive (schizo ADR 0026): decompose the desired relative
            // rotation to the joint's angular axes (trig-free rotation
            // vector) and drive the solver's implicit per-axis motors — the
            // typed wrapper exposes no spherical motors, so this reaches the
            // raw layer. Spherical joints only; anything else no-ops (its
            // single-axis motor is `targetAngle`).
            if (!world.jointInfo(j).sph) return
            const raw = rawJoints(world.world.impulseJoints)
            const rv = qToRotVec(qNorm(target))
            // Stiffness 0 must RELAX, not brake: a zeroed position motor is
            // still a motor, and this build cannot un-configure one — the
            // epsilon keeps it effectively free (same gotcha as `velocity`).
            // The DAMPING has to go with it. Zeroing stiffness alone leaves a
            // pure damper, which is a hard velocity brake, not a limp joint:
            // at the default damping of 100 an arm spun to 4 rad/s stopped
            // dead inside a second. `muscle.ts` never tripped over this only
            // because its damping is 2·√(k·tone), which reaches 0 with tone.
            const relax = stiffness <= 0
            const s = relax ? 1e-9 : stiffness
            const d = relax ? 0 : damping
            const l = world.motorLatch(j)
            if (l.rx === rv[0] && l.ry === rv[1] && l.rz === rv[2] && l.rs === s && l.rd === d) return
            l.rx = rv[0]; l.ry = rv[1]; l.rz = rv[2]; l.rs = s; l.rd = d
            raw.jointConfigureMotorPosition(j.handle, RAW_ANG_X, rv[0], s, d)
            raw.jointConfigureMotorPosition(j.handle, RAW_ANG_X + 1, rv[1], s, d)
            raw.jointConfigureMotorPosition(j.handle, RAW_ANG_X + 2, rv[2], s, d)
            if (!relax) wake(j)
          },
        }
        motorCaps.set(jointName, cap)
        return cap
      },
      input(): InputFrame {
        if (ent.possessedBy === null) return world.neutral
        return world.inputs.get(ent.possessedBy) ?? world.neutral
      },
      possessor: () => ent.possessedBy,
      raycast(
        origin: V3,
        dir: V3,
        maxDist: number,
        opts?: { includeSelf?: boolean; excludeSensors?: boolean; exclude?: number; phantoms?: boolean; liquids?: boolean },
      ): RaycastHit | null {
        return world.raycast(origin, dir, maxDist, opts?.includeSelf ? undefined : ent.id, ent, {
          excludeSensors: opts?.excludeSensors,
          exclude: opts?.exclude,
          phantoms: opts?.phantoms,
          liquids: opts?.liquids,
        })
      },
      nearby(center: V3, radius: number, opts?: { minMass?: number }): NearbyBody[] {
        return world.nearby(center, radius, ent.id, ent, opts)
      },
      setPhantom(on: boolean): void {
        world.setEntityPhantom(ent.id, on)
      },
      peers(center: V3, radius: number): readonly PeerBody[] {
        return world.peers(center, radius, ent.id)
      },
      setFlowGoals(goals: V3[]): void {
        world.flow().setGoals(goals)
      },
      flowAt(pos: V3): [number, number] | null {
        return world.flowField ? world.flow().dirAt(pos[0], pos[2]) : null
      },
      flowReaches(pos: V3): boolean {
        return world.flowField ? world.flow().reachable(pos[0], pos[2]) : false
      },
      groundAt(x: number, z: number): number {
        return world.groundAt(x, z)
      },
      waterAt(x: number, z: number): number {
        return world.waterAt(x, z)
      },
      wasCorrected(): boolean {
        return ent.correctedAtTick === world.tick
      },
      interact(target: ExternalBodyRef): void {
        const other = world.entities.get(target.entityId)
        if (!other || !other.def.onInteract) return
        // Take-on-interact (def opt-in): same guard as maybeTake — only a
        // script this client HOLDS may take, so a neutral script's interact
        // never claims. The handler below then runs on the new holder, the
        // single writer whose script state and poses stream from here on.
        const me = world.cfg.localClient
        if (other.def.takeOnInteract && me && world.effectiveHolder(ent) === me) {
          world.takeAuthority(other.id)
        }
        try {
          other.def.onInteract(other.ctx, { entityId: ent.id, part: '' })
        } catch (err) {
          console.error(`script error in ${other.defName}#${other.id} onInteract:`, err)
        }
      },
      useWielded(item: ExternalBodyRef, w: WielderCtx): void {
        const it = world.entities.get(item.entityId)
        if (!it || !it.def.onUse) return
        // Wielding = holding: take authority so the item (pinned by its onUse
        // below) STREAMS to remote viewers. Without this the weapon stays
        // neutral, each replica simulates it loose, and it never rides the
        // wielder's hand on anyone else's screen. (No-op once already held.)
        world.takeAuthority(it.id)
        try {
          it.def.onUse(it.ctx, w)
        } catch (err) {
          console.error(`script error in ${it.defName}#${it.id} onUse:`, err)
        }
      },
      requestSeat(seat: string): void {
        world.cfg.onLocalSeatRequest?.(ent.id, seat)
      },
      requestGear(slot: string, item: ExternalBodyRef | null): void {
        world.cfg.onLocalGearRequest?.(ent.id, slot, item?.entityId ?? null)
      },
      gear: () => ent.gear as Readonly<Record<string, number>>,
      unseat(): void {
        world.cfg.onLocalUnseat?.()
      },
      ragdoll(opts?: { vel?: V3; deadTicks?: number; wound?: number }): void {
        world.cfg.onLocalRagdoll?.(opts)
      },
      requestHit(target: ExternalBodyRef, hit): void {
        world.cfg.onLocalHitRequest?.({
          target: target.entityId,
          part: target.part,
          point: hit.point,
          dir: hit.dir,
          amount: hit.amount,
          impulse: hit.impulse ?? 0,
          kind: hit.kind ?? 'hit',
          source: hit.source ?? ent.id,
        })
      },
      requestDetach(joint: string): void {
        world.cfg.onLocalDetach?.(ent.id, joint)
      },
      hasJoint: (name: string): boolean => ent.joints.has(name),
      ownerSeat: () => world.ownerSeatOf(ent),
      seatOccupant: (seat: string): number | null => ent.occupants[seat] ?? null,
      spawn(defName: string, at: { pos: V3; rot?: Q4; params?: SpawnParams }): void {
        // Op-confirmed hold check (never optimisticMine — that flag is
        // replica-local and would fork the decision itself): a held
        // script's pendingScriptOps apply on THIS replica only, so the
        // spawn either routes through the sequencer (hub-driven — the hub
        // wires onHeldScriptSpawn) or is refused loudly (finding F2).
        if (ent.authHolder !== null || ent.possessedBy !== null) {
          if (world.cfg.onHeldScriptSpawn) {
            world.cfg.onHeldScriptSpawn(defName, { pos: at.pos, rot: at.rot ?? qIdent(), params: at.params }, ent.owner)
          } else {
            console.error(
              `script spawn REFUSED: ${ent.defName}#${ent.id} is held — a held script's local spawn ` +
                `exists on no other replica. Route through the hub (hubDriven) or spawn while neutral.`,
            )
          }
          return
        }
        world.pendingScriptOps.push({
          t: 'spawn',
          id: world.scriptNextId++,
          def: defName,
          pos: at.pos,
          rot: at.rot ?? qIdent(),
          params: at.params,
          owner: ent.owner,
        })
      },
      despawn(): void {
        if (ent.authHolder !== null || ent.possessedBy !== null) {
          if (world.cfg.onHeldScriptDespawn) world.cfg.onHeldScriptDespawn(ent.id)
          else
            console.error(
              `script despawn REFUSED: ${ent.defName}#${ent.id} is held — route through the hub (hubDriven).`,
            )
          return
        }
        world.pendingScriptOps.push({ t: 'despawn', id: ent.id })
      },
      entityIds(def?: string): readonly number[] {
        return world.entityIdsByDef(def)
      },
      setAnim(state: number, flags: number, aimPitch = 0): void {
        ent.animState = state
        ent.animFlags = flags
        ent.aimPitch = aimPitch
      },
      setTone(packed: number): void {
        // Opaque lanes — see EntityInst.animTone. The engine relays; the
        // script owns what a lane means and the rig owns what to do with it.
        ent.animTone = packed >>> 0
      },
      triggerAnim(action: number): void {
        // Bump the sequence so the rig sees an edge even for the same action
        // twice in a row; wraps in a byte to match the wire field.
        ent.animAction = action
        ent.animActionSeq = (ent.animActionSeq + 1) & 0xff
      },
      rng: () => {
        const r = rngNext(ent.rngState)
        ent.rngState = r.state
        return r.value
      },
    }
  }

  // -------------------------------------------------------------------------
  // Save-as-prefab
  // -------------------------------------------------------------------------

  /**
   * Serialize the weld/hinge island containing rootId into a JSON-safe
   * runtime definition. Pure structure only (v1): members must have no
   * handlers, no seats, and no fixed parts. Member def joints are inlined;
   * runtime weld/hinge joints become def joints. Colors are baked as the
   * player sees them. Capture-time math may use plain Math — the result
   * travels as op DATA; only op application is in the determinism domain.
   */
  buildPrefab(rootId: number): { data: PrefabData } | { error: string } {
    const root = this.entities.get(rootId)
    if (!root) return { error: 'no such entity' }

    // BFS the runtime-joint island.
    const seen = new Set<number>([rootId])
    const members: EntityInst[] = []
    const queue = [rootId]
    while (queue.length > 0) {
      const id = queue.shift()!
      const ent = this.entities.get(id)
      if (!ent) continue
      members.push(ent)
      for (const wj of this.worldJoints.values()) {
        const other = wj.a === id ? wj.b : wj.b === id ? wj.a : null
        if (other !== null && !seen.has(other)) {
          seen.add(other)
          queue.push(other)
        }
      }
    }

    for (const m of members) {
      if (m.def.onTick || m.def.onInteract || m.def.onPossess || m.def.seats) {
        return { error: `${m.defName} is scripted — prefabs are pure structure` }
      }
      const parts = resolveFactory(m.def.parts, m.params)
      for (const p of Object.values(parts)) {
        if (p.fixed) return { error: `${m.defName} has fixed parts` }
      }
    }

    // Origin: root's first part position + yaw-only rotation, so a leaning
    // build spawns leaning and the place tool's R-key yaw applies naturally.
    const rootRec = this.bodies.get(root.partIds.values().next().value ?? -1)
    if (!rootRec) return { error: 'root has no body' }
    const rt = rootRec.rb.translation()
    const rq = rootRec.rb.rotation()
    const fwd = qRotate([rq.x, rq.y, rq.z, rq.w], [0, 0, -1])
    // Prefab capture runs once on the authoring client and bakes the yaw into
    // the replicated def, so it is never re-derived per replica.
    const yaw = Math.atan2(-fwd[0], -fwd[2]) // det-ok: baked into the replicated def, not re-derived
    const invOrigin = qConj(qAxisAngle([0, 1, 0], yaw))
    const origin: V3 = [rt.x, rt.y, rt.z]

    const parts: Record<string, PartDef> = {}
    const joints: Record<string, JointDef> = {}
    const partName = new Map<string, string>() // "entityId:part" → prefab part name
    members.forEach((m, i) => {
      const defParts = resolveFactory(m.def.parts, m.params)
      for (const [name, bodyId] of m.partIds) {
        const rec = this.bodies.get(bodyId)!
        const t = rec.rb.translation()
        const q = rec.rb.rotation()
        const nn = `e${i}_${name}`
        partName.set(`${m.id}:${name}`, nn)
        parts[nn] = {
          ...defParts[name],
          pos: qRotate(invOrigin, vSub([t.x, t.y, t.z], origin)),
          rot: qNorm(qMul(invOrigin, [q.x, q.y, q.z, q.w])),
          color: rec.color, // baked — the prefab looks like what was built
        }
      }
      // Inline the member's own def joints (e.g. a seesaw's hinge). Their
      // anchors/axes are part-local and stay valid at any arrangement.
      const defJoints = m.def.joints ? resolveFactory(m.def.joints, m.params) : {}
      for (const [jn, jd] of Object.entries(defJoints)) {
        joints[`e${i}_${jn}`] = {
          ...jd,
          a: partName.get(`${m.id}:${jd.a}`)!,
          b: partName.get(`${m.id}:${jd.b}`)!,
        }
      }
    })
    if (Object.keys(parts).length > 64) return { error: 'too many parts (max 64)' }

    // Runtime weld/hinge joints inside the island → def joints.
    let wi = 0
    for (const wj of this.worldJoints.values()) {
      if (!seen.has(wj.a) || !seen.has(wj.b)) continue
      if (!wj.op) return { error: 'a joint here predates prefabs — re-weld it' }
      const a = partName.get(`${wj.a}:${wj.op.aPart}`)
      const b = partName.get(`${wj.b}:${wj.op.bPart}`)
      if (!a || !b) return { error: 'joint references a missing part' }
      joints[`w${wi++}`] =
        wj.op.kind === 'revolute'
          ? { kind: 'revolute', a, b, anchorA: wj.op.anchorA, anchorB: wj.op.anchorB, axis: wj.op.axis ?? [0, 1, 0] }
          : { kind: wj.op.kind, a, b, anchorA: wj.op.anchorA, anchorB: wj.op.anchorB }
    }

    return { data: { parts, ...(Object.keys(joints).length > 0 ? { joints } : {}) } }
  }

  // -------------------------------------------------------------------------
  // Export / import — the late-join baseline. Rapier's snapshot preserves
  // body/joint handles bit-exactly; the entity layer re-links to them, so an
  // imported world continues bit-identically to the world it was taken from.
  // -------------------------------------------------------------------------

  exportState(): WorldState {
    return {
      tick: this.tick,
      seed: this.cfg.seed ?? 1,
      scriptNextId: this.scriptNextId,
      pendingScriptOps: this.pendingScriptOps,
      rapier: bytesToBase64(this.world.takeSnapshot()),
      worldJoints: [...this.worldJoints.entries()].map(([jointId, wj]) => ({
        jointId,
        a: wj.a,
        b: wj.b,
        handle: wj.joint.handle,
        op: wj.op,
      })),
      defs: this.cfg.registry.runtimeDefs(),
      entities: [...this.entities.values()].map((ent) => ({
        id: ent.id,
        def: ent.defName,
        params: ent.params,
        owner: ent.owner,
        possessedBy: ent.possessedBy,
        possessedSeat: ent.possessedSeat,
        occupants: { ...ent.occupants },
        gear: { ...ent.gear },
        authHolder: ent.authHolder,
        authSeq: ent.authSeq,
        state: ent.state,
        rngState: ent.rngState,
        bodyHandles: [...ent.partIds.entries()].map(([part, bodyId]) => ({
          part,
          handle: this.bodies.get(bodyId)!.rb.handle,
        })),
        jointHandles: [...ent.joints.entries()].map(([name, j]) => {
          const latch = this.motorLatches.get(j)
          return latch && Object.keys(latch).length > 0
            ? { name, handle: j.handle, latch: { ...latch } as Record<string, number> }
            : { name, handle: j.handle }
        }),
      })),
    }
  }

  /**
   * THE WIRE'S STATE: everything `exportState` carries EXCEPT the physics
   * engine's memory (protocol v12). `importState` rebuilds each entity by
   * spawning it — the path every op-replayed join has always taken — and
   * then lays each moving part at its exact live pose and velocity.
   *
   * Why: the Rapier snapshot of the shipped map is ~28 MB — the terrain's
   * 131k-triangle mesh ~18.5 MB, the 914 rock hulls ~8.7 MB — and a match
   * paid it on every late join, resync and resume (38 MB of JSON, 1.2 s of
   * CPU, 200+ MB of heap). On a Durable Object (128 MB) that killed the
   * match for everyone the moment a second player joined. All of that is
   * STATIC content the client can build itself from the same defs; a fixed
   * part at its spawn placement costs a `null` here.
   *
   * The full snapshot stays the format for saves and replays, where bit-exact
   * physics is the point. A replica re-spawned from this state differs from
   * the hub's only in solver internals (warm starts, contact caches); the
   * snapshot stream corrects the bodies anybody can see, as it already does.
   */
  exportStateLite(): WorldState {
    if (this.emptySnapshot === null) {
      const g = this.world.gravity
      const blank = new this.R.World({ x: g.x, y: g.y, z: g.z })
      this.emptySnapshot = bytesToBase64(blank.takeSnapshot())
      blank.free()
    }
    const lite = (ent: EntityInst): LiteEntity => {
      const parts = resolveFactory(ent.def.parts, ent.params)
      const recs = [...ent.partIds.values()].map((id) => this.bodies.get(id)!)
      // The spawn pose, from part 0: rootRot = q0·localRot⁻¹, and
      // rootPos = p0 − rootRot·localPos. Exact enough that a fixed part
      // re-placed from it lands within float dust of where it was.
      const r0 = recs[0]
      const lq = r0.localRot
      const rootRot = qNorm(qMul(r0.currRot, [-lq[0], -lq[1], -lq[2], lq[3]]))
      const rootPos = vSub(r0.currPos, qRotate(rootRot, r0.localPos))
      const defs = Object.values(parts)
      return {
        root: [rootPos, rootRot],
        parts: recs.map((rec, i) => {
          const part = defs[i]
          const pristine =
            part !== undefined &&
            (part.fixed ?? false) &&
            rec.fixed &&
            !rec.phantom &&
            rec.sensor === ((part.sensor ?? false) || (part.liquid ?? false)) &&
            rec.ghosted === (((part.collidesWith ?? 0xffff) & 0xffff) === 0)
          if (pristine) return null
          const t = rec.rb.translation()
          const q = rec.rb.rotation()
          const lv = rec.phantom ? { x: rec.phantomVel[0], y: rec.phantomVel[1], z: rec.phantomVel[2] } : rec.rb.linvel()
          const av = rec.phantom ? { x: 0, y: 0, z: 0 } : rec.rb.angvel()
          return {
            p: [t.x, t.y, t.z],
            q: [q.x, q.y, q.z, q.w],
            v: [lv.x, lv.y, lv.z],
            w: [av.x, av.y, av.z],
            fx: rec.fixed,
            ph: rec.phantom,
            sn: rec.sensor,
            g: rec.rb.numColliders() > 0 ? rec.rb.collider(0).collisionGroups() : 0xffffffff,
            sl: rec.rb.isSleeping(),
          }
        }),
      }
    }
    return {
      tick: this.tick,
      seed: this.cfg.seed ?? 1,
      scriptNextId: this.scriptNextId,
      pendingScriptOps: this.pendingScriptOps,
      rapier: this.emptySnapshot,
      worldJoints: [...this.worldJoints.entries()].map(([jointId, wj]) => ({
        jointId,
        a: wj.a,
        b: wj.b,
        handle: -1,
        op: wj.op,
      })),
      defs: this.cfg.registry.runtimeDefs(),
      entities: [...this.entities.values()].map((ent) => ({
        id: ent.id,
        def: ent.defName,
        params: ent.params,
        owner: ent.owner,
        possessedBy: ent.possessedBy,
        possessedSeat: ent.possessedSeat,
        occupants: { ...ent.occupants },
        gear: { ...ent.gear },
        authHolder: ent.authHolder,
        authSeq: ent.authSeq,
        state: ent.state,
        rngState: ent.rngState,
        bodyHandles: [],
        jointHandles: [],
        lite: lite(ent),
      })),
    }
  }

  /** An empty Rapier world's snapshot — a lite state's `rapier`. Cached:
   *  it only depends on gravity. */
  private emptySnapshot: string | null = null

  /**
   * Rebuild one entity of a lite state: spawn every part at the recorded
   * root (so a fixed part lands where spawning always puts it), lay each
   * recorded part at its live pose, velocity and runtime flags, then make
   * the def's joints between the placed bodies — the spawn path's order.
   */
  private importLiteEntity(ent: EntityInst, lite: LiteEntity, parts: Record<string, PartDef>, params: SpawnParams): void {
    const R = this.R
    const [rootPos, rootRot] = lite.root
    let idx = 0
    for (const [name, part] of Object.entries(parts)) {
      const bodyId = bodyIdOf(ent.id, idx)
      this.createPartBody(ent, bodyId, name, part, rootPos, rootRot, params)
      ent.partIds.set(name, bodyId)
      const lp = lite.parts[idx++]
      if (!lp) continue
      const body = this.bodies.get(bodyId)!
      const rb = body.rb
      if (lp.fx !== body.fixed || lp.ph) rb.setBodyType(lp.fx || lp.ph ? R.RigidBodyType.Fixed : R.RigidBodyType.Dynamic, false)
      rb.setTranslation({ x: lp.p[0], y: lp.p[1], z: lp.p[2] }, false)
      rb.setRotation({ x: lp.q[0], y: lp.q[1], z: lp.q[2], w: lp.q[3] }, false)
      body.fixed = lp.fx
      body.dynamic = !lp.fx && !lp.ph
      body.phantom = lp.ph
      if (lp.ph) {
        body.phantomVel = [...lp.v]
        this.phantomParts.add(bodyId)
      } else if (body.dynamic) {
        rb.setLinvel({ x: lp.v[0], y: lp.v[1], z: lp.v[2] }, false)
        rb.setAngvel({ x: lp.w[0], y: lp.w[1], z: lp.w[2] }, false)
      }
      for (let i = 0, n = rb.numColliders(); i < n; i++) {
        rb.collider(i).setSensor(lp.sn)
        rb.collider(i).setCollisionGroups(lp.g)
      }
      body.sensor = lp.sn
      body.ghosted = (lp.g & 0xffff) === 0
      if (body.dynamic) {
        if (lp.sl) rb.sleep()
        else rb.wakeUp()
        body.asleep = lp.sl
      }
      body.prevPos = [...lp.p]
      body.currPos = [...lp.p]
      body.prevRot = [...lp.q]
      body.currRot = [...lp.q]
    }
    const joints = ent.def.joints ? resolveFactory(ent.def.joints, params) : {}
    for (const [name, joint] of Object.entries(joints)) {
      const j = this.createJoint(ent, joint)
      if (j) ent.joints.set(name, j)
    }
  }

  /**
   * Resync teardown: drop every current entity/body so a snapshot can build
   * clean. Bodies announce their removal FIRST — the client render pools free
   * each instance by id, and the re-import re-adds them (same id scheme, so a
   * pool round-trips cleanly). The rapier world itself is freed wholesale by
   * the import right after — no per-body rapier cleanup here.
   */
  private clearForImport(): void {
    for (const rec of this.bodies.values()) this.onBodyRemoved?.(rec)
    this.entities.clear()
    this.entitiesRev++
    this.obstacleRev++
    this.bodies.clear()
    this.recByHandle.clear()
    this.colliderToBody.clear()
    this.phantomParts.clear()
    this.worldJoints.clear()
    this.wornBy.clear()
    // Stale stream samples must not survive a re-import: the puppet would
    // place re-created parts at PRE-resync poses until the next packet.
    this.puppetTrack.clear()
    this.poseTrimHold.clear()
  }

  /**
   * Import a full authoritative snapshot (fires onBodyAdded per body). On a
   * LIVE world this is a RESYNC: everything current tears down first — each
   * body announces its removal so render pools/instances stay coherent —
   * then the snapshot builds up exactly like a fresh import. This is the
   * mid-session recovery lane for a client hopelessly behind the clock (sim
   * debt, a long tab-hide) or hash-desynced: one import heals ALL
   * accumulated divergence instead of grinding through a tick backlog.
   *
   * `preserveLocalHeldState` (schizo ADR 0012 — set on the client resync
   * path): keep OUR script state + rng for entities we possess or hold
   * CONFIRMED. The snapshot's copies of those froze when we claimed (the
   * hub never runs a held script), so a plain import wipes the holder's
   * own progress — your equipped weapon, a commanded NPC's mode. Never
   * applied to `optimisticMine` (an unconfirmed take may be neutral in
   * the snapshot — resurrecting our copy onto a neutral entity would fork
   * every replica's script input), and only where the SNAPSHOT agrees we
   * are possessor/holder. Physics still snaps to the hub's truth; the
   * holder's script state is authoritative anyway — nothing else reads it.
   */
  importState(s: WorldState, opts?: { preserveLocalHeldState?: boolean }): void {
    const me = this.cfg.localClient
    const preserved = new Map<number, { state: Record<string, unknown>; rng: number }>()
    if (opts?.preserveLocalHeldState && me) {
      for (const [id, ent] of this.entities) {
        if (ent.possessedBy === me || ent.authHolder === me) {
          preserved.set(id, { state: structuredClone(ent.state), rng: ent.rngState })
        }
      }
    }
    if (this.entities.size > 0 || this.tick !== 0) this.clearForImport()
    const R = this.R
    // The replaced world is a live wasm allocation — replacing the ref
    // without freeing leaks it per import.
    this.world.free()
    this.world = R.World.restoreSnapshot(base64ToBytes(s.rapier))
    this.world.timestep = DT
    // Like timestep: never let a snapshot restore resurrect Rapier defaults.
    this.world.numSolverIterations = this.cfg.solverIterations ?? DEFAULT_SOLVER_ITERATIONS
    // Fresh joints arrive with default motors — the remote-hold cache would
    // otherwise claim holds that no longer exist (BodyRec.groupBits' exact
    // structural argument, applied to joints).
    this.remoteHoldApplied.clear()
    this.unstreamedParked.clear()
    this.tick = s.tick
    this.cfg.seed = s.seed
    this.scriptNextId = s.scriptNextId
    this.pendingScriptOps = structuredClone(s.pendingScriptOps)

    // Runtime defs must exist before any entity that references them.
    for (const [name, data] of Object.entries(s.defs ?? {})) {
      this.cfg.registry.registerRuntime(name, data)
      this.cfg.onDefAdded?.(name)
    }

    const rbByHandle = new Map<number, RAPIER.RigidBody>()
    this.world.bodies.forEach((rb: RAPIER.RigidBody) => rbByHandle.set(rb.handle, rb))
    const jointByHandle = new Map<number, RAPIER.ImpulseJoint>()
    this.world.impulseJoints.forEach((j: RAPIER.ImpulseJoint) => jointByHandle.set(j.handle, j))
    for (const wj of s.worldJoints ?? []) {
      const joint = jointByHandle.get(wj.handle)
      if (joint) this.worldJoints.set(wj.jointId, { joint, a: wj.a, b: wj.b, op: wj.op })
    }

    for (const rec of s.entities) {
      const def = this.cfg.registry.get(rec.def)
      const params = rec.params ?? {}
      const parts = resolveFactory(def.parts, params)
      const ent = new EntityInst(rec.id, rec.def, def, params, structuredClone(rec.state), rec.owner)
      ent.possessedBy = rec.possessedBy
      ent.possessedSeat = rec.possessedSeat
      ent.occupants = { ...(rec.occupants ?? {}) }
      ent.gear = { ...(rec.gear ?? {}) }
      for (const [slot, itemId] of Object.entries(ent.gear)) {
        this.wornBy.set(itemId, { wearer: ent.id, slot })
      }
      ent.authHolder = rec.authHolder
      ent.authSeq = rec.authSeq
      ent.rngState = rec.rngState
      // The resync carve-out (doc above): only where the snapshot AGREES
      // we are the possessor/holder — a hold the hub since reassigned or
      // released takes the snapshot's truth like everything else.
      const kept = preserved.get(rec.id)
      if (kept && (rec.possessedBy === me || rec.authHolder === me)) {
        ent.state = kept.state
        ent.rngState = kept.rng
      }
      if (rec.lite) {
        this.importLiteEntity(ent, rec.lite, parts, params)
        ent.ctx = this.buildCtx(ent)
        this.entities.set(rec.id, ent)
        this.entitiesRev++
        this.noteObstacles(ent)
        continue
      }
      const handleOf = new Map(rec.bodyHandles.map((b) => [b.part, b.handle]))
      let idx = 0
      for (const [name, part] of Object.entries(parts)) {
        const bodyId = bodyIdOf(rec.id, idx++)
        const handle = handleOf.get(name)
        const rb = handle !== undefined ? rbByHandle.get(handle) : undefined
        if (!rb) throw new Error(`importState: missing body for ${rec.def}#${rec.id}.${name}`)
        const t = rb.translation()
        const q = rb.rotation()
        const bodyRec: BodyRec = {
          id: bodyId,
          entityId: rec.id,
          defName: rec.def,
          part: name,
          geom: part.geometry,
          geomRot: part.geomRot ?? qIdent(),
          color: this.resolveColor(def, part, params),
          fixed: part.fixed ?? false,
          // Same live-body rule as `sensor`/`ghosted` below: type and sleep
          // state ride the Rapier snapshot (a restored hibernating horde
          // arrives with its parts already asleep — hint them for free).
          dynamic: rb.isDynamic(),
          asleep: rb.isSleeping(),
          // A fixed Rapier type under a non-fixed PartDef survives only one
          // way: the body was a phantom when the snapshot was taken (ADR
          // 0047). `phantomVel` starts zeroed — the owning brain re-asserts
          // it on its next think, and until then the wire streams rest.
          phantom: rb.isFixed() && !(part.fixed ?? false),
          phantomVel: [0, 0, 0],
          // A restored body's mass properties ride inside the Rapier snapshot,
          // so this one is true as read.
          mass: rb.mass(),
          massFresh: true,
          bornEpoch: this.stepEpoch,
          wokeTick: -1,
          // The LIVE collider, not the def: runtime sensor toggles (ghost op —
          // seated pawns, worn gear) survive inside the Rapier snapshot, and
          // re-reading the def here would desync our flag from the physics.
          sensor: rb.numColliders() > 0 ? rb.collider(0).isSensor() : (part.sensor ?? false),
          // Same live-collider rule as `sensor`: group state rides the Rapier
          // snapshot, so a runtime-ghosted body restores ray-invisible too.
          ghosted: rb.numColliders() > 0
            ? (rb.collider(0).collisionGroups() & 0xffff) === 0
            : ((part.collidesWith ?? 0xffff) & 0xffff) === 0,
          surface: part.surface,
          liquid: part.liquid ?? false,
          selfGravity: part.gravityScale === 0,
          localPos: [...(part.pos ?? [0, 0, 0])],
          localRot: [...(part.rot ?? qIdent())],
          rb,
          prevPos: [t.x, t.y, t.z],
          prevRot: [q.x, q.y, q.z, q.w],
          currPos: [t.x, t.y, t.z],
          currRot: [q.x, q.y, q.z, q.w],
          errPos: [0, 0, 0],
          errRot: qIdent(),
          still: 0,
          stillWritten: false,
        }
        for (let i = 0, n = rb.numColliders(); i < n; i++) {
          this.colliderToBody.set(rb.collider(i).handle, bodyId)
          // Restore mirrors init: the hook bit is pure def state (never toggled
          // at runtime, unlike the sensor flag above), so re-applying it here
          // also upgrades snapshots taken before the def gained the flag.
          if (def.selfCollide === false && !(part.fixed ?? false)) {
            rb.collider(i).setActiveHooks(this.R.ActiveHooks.FILTER_CONTACT_PAIRS)
          }
        }
        this.bodies.set(bodyId, bodyRec)
        this.recByHandle.set(rb.handle, bodyRec)
        if (bodyRec.phantom) this.phantomParts.add(bodyId)
        ent.partIds.set(name, bodyId)
        this.onBodyAdded?.(bodyRec)
      }
      for (const jh of rec.jointHandles) {
        const j = jointByHandle.get(jh.handle)
        if (!j) continue
        ent.joints.set(jh.name, j)
        // Restore the identical-write latch WITH the joint: the motor config
        // it mirrors rode the Rapier snapshot (see the save-shape comment).
        if (jh.latch) this.motorLatches.set(j, structuredClone(jh.latch))
      }
      ent.ctx = this.buildCtx(ent)
      this.entities.set(rec.id, ent)
      this.entitiesRev++
    }

    // Purge orphaned physics bodies: parts that existed in the SAVED defs
    // but not the current ones (e.g. a deleted pawn part) restore into the
    // Rapier world with no owning entity — nothing would ever remove them,
    // and they'd accrete across def-changing upgrades and re-serialize into
    // every baseline and autosave.
    const claimed = new Set<number>()
    for (const rec of this.bodies.values()) claimed.add(rec.rb.handle)
    const orphans: RAPIER.RigidBody[] = []
    this.world.bodies.forEach((rb: RAPIER.RigidBody) => {
      if (!claimed.has(rb.handle)) orphans.push(rb)
    })
    for (const rb of orphans) this.world.removeRigidBody(rb)
    // A LITE state's runtime joints (a tow hitch) have no snapshot handle to
    // re-find: re-make them from their creation data, between the bodies just
    // laid at their live poses — so `fixed` keeps the live relative rotation,
    // and a hinge's A-local axis goes back to the world axis the op takes.
    if (s.entities.some((e) => e.lite)) {
      for (const wj of s.worldJoints ?? []) {
        if (!wj.op || this.worldJoints.has(wj.jointId)) continue
        const a = this.entities.get(wj.a)
        const rbA = a ? this.bodies.get(a.partIds.get(wj.op.aPart) ?? -1)?.rb : undefined
        const qa = rbA?.rotation()
        const axis = wj.op.axis && qa ? qRotate([qa.x, qa.y, qa.z, qa.w], wj.op.axis) : undefined
        this.applyOp({
          t: 'joint',
          jointId: wj.jointId,
          kind: wj.op.kind,
          a: { ent: wj.a, part: wj.op.aPart },
          b: { ent: wj.b, part: wj.op.bPart },
          anchorA: wj.op.anchorA,
          anchorB: wj.op.anchorB,
          ...(axis ? { axis } : {}),
        })
      }
    }
    // The seat index is derived state, so it must be rebuilt here for the
    // same reason solver iterations are re-applied: a restore path has to
    // mirror the init path, and a render can land between the restore and
    // the next step (which would otherwise read a stale rider as unseated).
    this.rebuildSeatIndex()
  }

  /** Validate a gear request against defs + current gear — the ONE rule set
   *  the hub and the offline mirror both apply (slot exists, item attachable,
   *  tags fit, slot free, item not already worn). */
  validGear(id: number, slot: string, item: number | null): boolean {
    const ent = this.entities.get(id)
    const sd = ent?.def.slots?.[slot]
    if (!ent || !sd) return false
    if (item === null) return ent.gear[slot] !== undefined
    const it = this.entities.get(item)
    const att = it?.def.attach
    if (!it || !att) return false
    if (ent.gear[slot] !== undefined) return false // slot taken
    if (this.wornBy.has(item)) return false // already worn somewhere
    return att.fits.some((f) => sd.accepts.includes(f))
  }

  raycast(
    origin: V3,
    dir: V3,
    maxDist: number,
    excludeEntityId?: number,
    via?: EntityInst,
    opts?: { excludeSensors?: boolean; exclude?: number; phantoms?: boolean; liquids?: boolean },
  ): RaycastHit | null {
    const R = this.R
    const d = vScale(dir, 1) // defensive copy
    const ray = new R.Ray({ x: origin[0], y: origin[1], z: origin[2] }, { x: d[0], y: d[1], z: d[2] })
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDist,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider: RAPIER.Collider) => {
        const bid = this.colliderToBody.get(collider.handle)
        if (bid === undefined) return false
        if (excludeEntityId !== undefined && entityIdOf(bid) === excludeEntityId) return false
        if (opts?.exclude !== undefined && entityIdOf(bid) === opts.exclude) return false
        const rec = this.bodies.get(bid)
        // Group-ghosted bodies (empty collision filter) are not part of the
        // tangible world — rays skip them unconditionally (see BodyRec.ghosted).
        if (rec?.ghosted) return false
        // A liquid is a sensor a shot WANTS (the splash is at the surface)
        // and a probe never does (nobody stands on water) — `liquids` says.
        if (opts?.excludeSensors && rec?.sensor && !(opts.liquids && rec.liquid)) return false
        return true
      },
    )
    // The opt-in phantom sweep (ADR 0047): phantoms have no colliders, so
    // Rapier cannot see them — a JS test against each candidate's primitive
    // decides whether one stands closer than whatever the wasm ray found.
    // Weapons opt in; probes stay out (a phantom is 30 m+ from every pawn,
    // so it cannot be a floor, a wall, or a sight blocker).
    let hitDist = Infinity
    if (hit) {
      hitDist = (hit as unknown as { timeOfImpact?: number; toi?: number }).timeOfImpact
        ?? (hit as unknown as { toi?: number }).toi
        ?? 0
    }
    if (opts?.phantoms && this.phantomParts.size > 0) {
      let pBest = Infinity
      let pBid = -1
      for (const bid of this.phantomParts) {
        if (excludeEntityId !== undefined && entityIdOf(bid) === excludeEntityId) continue
        if (opts.exclude !== undefined && entityIdOf(bid) === opts.exclude) continue
        const rec = this.bodies.get(bid)
        if (!rec || rec.ghosted) continue
        if (opts.excludeSensors && rec.sensor) continue
        const g = rec.geom
        let t: number
        if (g.kind === 'capsule') {
          // The part's capsule axis is local +Y through geomRot and the
          // body rotation; currPos/currRot are exact for a phantom — the
          // still pass mirrored the very transform the script last wrote.
          const ax = qRotate(qMul(rec.currRot, rec.geomRot), [0, 1, 0])
          t = rayCapsuleT(origin, d, maxDist, rec.currPos, ax, g.hh, g.r)
        } else {
          t = raySphereT(origin, d, maxDist, rec.currPos, geomBoundRadius(g))
        }
        // Ordered (distance, bodyId) so two replicas never disagree on a tie.
        if (t >= 0 && (t < pBest || (t === pBest && bid < pBid))) {
          pBest = t
          pBid = bid
        }
      }
      if (pBid >= 0 && pBest < hitDist) {
        const rec = this.bodies.get(pBid)!
        const point = vAdd(origin, vScale(d, pBest))
        // Surface normal off the core segment — exact for the capsule side
        // and caps alike; radial for the sphere fallback.
        let nx = 0, ny = 1, nz = 0
        const g = rec.geom
        const cx = rec.currPos[0], cy = rec.currPos[1], cz = rec.currPos[2]
        let px = point[0] - cx, py = point[1] - cy, pz = point[2] - cz
        if (g.kind === 'capsule') {
          const ax = qRotate(qMul(rec.currRot, rec.geomRot), [0, 1, 0])
          const along = px * ax[0] + py * ax[1] + pz * ax[2]
          const cl = along < -g.hh ? -g.hh : along > g.hh ? g.hh : along
          px -= cl * ax[0]; py -= cl * ax[1]; pz -= cl * ax[2]
        }
        const nl = Math.sqrt(px * px + py * py + pz * pz)
        if (nl > 1e-9) { nx = px / nl; ny = py / nl; nz = pz / nl }
        return {
          ref: { entityId: entityIdOf(pBid), part: rec.part },
          body: this.capFor(pBid, via),
          point,
          normal: [nx, ny, nz],
          distance: pBest,
          surface: rec.surface,
        }
      }
    }
    if (!hit) return null
    const dist = hitDist
    const bid = this.colliderToBody.get(hit.collider.handle)
    if (bid === undefined) return null
    return {
      // rec.part is the same name partIds keys — carried since creation, so
      // naming a hit no longer spreads the entity's part table per ray.
      ref: { entityId: entityIdOf(bid), part: this.bodies.get(bid)?.part ?? '' },
      body: this.capFor(bid, via),
      point: vAdd(origin, vScale(d, dist)),
      normal: [hit.normal.x, hit.normal.y, hit.normal.z],
      distance: dist,
      surface: this.bodies.get(bid)?.surface,
    }
  }

  /**
   * The proximity sense (ADR 0008): bodies whose colliders intersect the
   * sphere. Same tangibility rules as `raycast` (ghosted and sensor bodies
   * are not part of the tangible world), deduplicated per BODY, and sorted by
   * body id — Rapier's intersection callback order is an implementation
   * detail, and two replicas iterating threats in different orders would
   * diverge the moment a script breaks a tie by "first seen".
   */
  nearby(
    center: V3,
    radius: number,
    excludeEntityId?: number,
    via?: EntityInst,
    opts?: { minMass?: number },
  ): NearbyBody[] {
    // A mass-filtered query is answered from the heavy index instead of the
    // broadphase, and that is not a micro-optimisation — it is the difference
    // between O(bodies near me) and O(heavy things in the world).
    //
    // The anticipation brace (ADR 0008) is the caller that proved it: it asks
    // "is a vehicle bearing down on me" every tick, and in a crush that query
    // walked back **239 capsules** to find zero vehicles — 31 % of a
    // 240-zombie tick spent handing a doll the whole crowd so it could reject
    // all of it by mass. The predicate cannot help: the cost IS the broadphase
    // walk and its callback per candidate, so the only fix is not to ask.
    const minMass = opts?.minMass
    if (minMass !== undefined && minMass >= HEAVY_MASS) {
      return this.heavyNearby(center, radius, minMass, excludeEntityId, via)
    }
    const R = this.R
    const found = new Set<number>()
    this.world.intersectionsWithShape(
      { x: center[0], y: center[1], z: center[2] },
      { x: 0, y: 0, z: 0, w: 1 },
      new R.Ball(radius),
      (collider: RAPIER.Collider) => {
        const bid = this.colliderToBody.get(collider.handle)
        if (bid === undefined) return true
        if (excludeEntityId !== undefined && entityIdOf(bid) === excludeEntityId) return true
        const rec = this.bodies.get(bid)
        if (rec?.ghosted || rec?.sensor) return true
        found.add(bid)
        return true // keep scanning — we want the whole set
      },
      undefined,
      // Skip colliders that collide with NOTHING, in the broadphase, before
      // they ever cross back into JS. Rapier's group test for a query is
      // (queryFilter & colliderMembership) && (colliderFilter & queryMembership),
      // so a query that is a member of everything and collides with everything
      // drops exactly the `collidesWith: 0` set — which is every part of an
      // upright standing doll (muscle.ts: ghosted, and ray-invisible for the
      // same reason). Those parts are not physically present, so no proximity
      // sense should ever have been reporting them; the JS `ghosted` test
      // below was already trying to say so, one WASM round trip too late.
      //
      // This is the difference between a proximity query being O(bodies) and
      // O(bodies × 14). Measured, 60 zombies packed into a 3.5 m crush: 481.5
      // candidate colliders per query and 58,300 callbacks per tick, down to
      // 38.1 per query — 92.5 → 74.7 ms/tick, and the deeper the crowd the
      // more it matters. See ADR 0012.
      QUERY_ALL_INTERACTING,
    )
    return [...found]
      .sort((a, b) => a - b)
      .filter((bid) => {
        if (minMass === undefined) return true
        const rec = this.bodies.get(bid)
        return rec !== undefined && this.massOf(rec) >= minMass
      })
      .map((bid) => ({
        ref: { entityId: entityIdOf(bid), part: this.bodies.get(bid)?.part ?? '' },
        body: this.capFor(bid, via),
      }))
  }

  /**
   * This body's mass, refreshing the cache if it has never been read on a tick
   * later than the body's first. Both `minMass` paths go through here, so
   * neither can answer from a half-built number (see `BodyRec.massFresh`).
   */
  private massOf(rec: BodyRec): number {
    if (!rec.massFresh) {
      rec.mass = rec.rb.mass()
      if (this.stepEpoch > rec.bornEpoch) rec.massFresh = true
    }
    return rec.mass
  }

  /**
   * Bodies at or above `minMass` whose collider box reaches the query sphere,
   * sorted by body id — same contract as `nearby`, from the heavy index.
   *
   * Rebuilt at most once a tick, and only when something asks: a JS pass over
   * the body map rejecting on a cached float, which at horde scale is a few
   * thousand compares against the thousands of wasm calls it replaces.
   */
  private heavyNearby(
    center: V3,
    radius: number,
    minMass: number,
    excludeEntityId?: number,
    via?: EntityInst,
  ): NearbyBody[] {
    if (this.heavyEpoch !== this.stepEpoch) {
      this.heavyEpoch = this.stepEpoch
      this.heavyIds.length = 0
      for (const rec of this.bodies.values()) {
        // Same tangibility rules as the broadphase path: `nearby` has never
        // reported a ghosted or sensor body. FIXED bodies are deliberately
        // kept — the broadphase path returns them too (the ground is heavy),
        // and `minMass` answers about mass alone. A caller that also wants
        // momentum tests `isDynamic` itself, as the brace does.
        // Mass alone — no dynamic test. `minMass` means exactly "mass at or
        // above this" on BOTH paths, or the two would answer differently and
        // the filter would be a lie. Callers that also want momentum say so
        // themselves (the brace tests `isDynamic`).
        if (rec.ghosted || rec.sensor || this.massOf(rec) < HEAVY_MASS) continue
        this.heavyIds.push(rec.id)
      }
      this.heavyIds.sort((a, b) => a - b)
    }
    const out: NearbyBody[] = []
    for (const bid of this.heavyIds) {
      const rec = this.bodies.get(bid)
      if (!rec || this.massOf(rec) < minMass) continue
      if (excludeEntityId !== undefined && entityIdOf(bid) === excludeEntityId) continue
      // CONSERVATIVE by construction: the bounding sphere, which is
      // rotation-invariant, so this can admit a body whose exact shape sits
      // just outside the query and can never miss one that is inside. That
      // direction is the whole point — the peer index's tighter per-axis test
      // is safe only because a peer capsule is locked upright, while a heavy
      // body is a vehicle panel at whatever angle it crashed at, and a brace
      // that MISSED the truck bearing down on it would be a real bug where a
      // slightly early one is not. Callers work from true positions anyway
      // (the brace computes distance and time-to-contact for itself).
      const reach = radius + geomBoundRadius(rec.geom)
      const dx = rec.currPos[0] - center[0]
      const dy = rec.currPos[1] - center[1]
      const dz = rec.currPos[2] - center[2]
      if (dx * dx + dy * dy + dz * dz > reach * reach) continue
      out.push({ ref: { entityId: entityIdOf(bid), part: rec.part }, body: this.capFor(bid, via) })
    }
    return out
  }

  /** Size the peer arrays for `need` entries. Contents are rebuilt from
   *  scratch every tick, so growing never has to preserve them. */
  private growPeers(need: number): void {
    let cap = this.peerCap === 0 ? 64 : this.peerCap
    while (cap < need) cap <<= 1
    this.peerCap = cap
    this.peerId = new Int32Array(cap)
    this.peerPos = new Float64Array(cap * 3)
    this.peerExt = new Float64Array(cap * 2)
    this.peerItems = new Int32Array(cap)
    this.peerStamp = new Int32Array(cap)
  }

  /**
   * Rebuild the peer index for this tick: collect, bucket, counting-sort.
   *
   * Positions come from `BodyRec.currPos`, not a wasm read — the still pass
   * mirrors every body's transform there at the end of each step, so during
   * the next script loop it holds exactly what `translation()` would return,
   * and building the whole index costs no boundary crossings at all. The one
   * exception, and it is deliberate: a body an OP moved earlier this same tick
   * (a respawn, a rest release, a resync) reads one tick stale here — the same
   * on every replica, and a crowd force is the last consumer that would care.
   */
  private buildPeerIndex(): void {
    this.peerEpoch = this.stepEpoch
    let n = 0
    for (const ent of this.entities.values()) if (ent.def.repelPeers === true) n++
    if (n > this.peerCap) this.growPeers(n)

    let count = 0
    let maxH = 0
    for (const ent of this.entities.values()) {
      if (ent.def.repelPeers !== true) continue
      // The ROOT body (part index 0) is the crowd's body — the walking
      // capsule. The parts hanging off it are a doll, and a doll has never
      // been what a separation force pushes.
      const rec = this.bodies.get(bodyIdOf(ent.id, 0))
      // Same tangibility rules as `nearby`, and for the same reason: a ghosted
      // or sensor body is not physically present (a seated pawn parked inside
      // a cab, a ragdolling capsule following its pelvis), and a fixed one
      // cannot be pushed anyway.
      if (!rec || rec.fixed || rec.ghosted || rec.sensor) continue
      const e = geomHalfExtents(rec.geom) // [x, y, z] half extents
      this.peerId[count] = ent.id
      this.peerPos[count * 3] = rec.currPos[0]
      this.peerPos[count * 3 + 1] = rec.currPos[1]
      this.peerPos[count * 3 + 2] = rec.currPos[2]
      const horiz = Math.max(e[0], e[2])
      this.peerExt[count * 2] = horiz
      this.peerExt[count * 2 + 1] = e[1]
      if (horiz > maxH) maxH = horiz
      count++
    }
    this.peerCount = count
    this.peerMaxHoriz = maxH

    let nb = 64
    while (nb < count * 2) nb <<= 1
    if (nb !== this.peerMask + 1) {
      this.peerMask = nb - 1
      this.peerStart = new Int32Array(nb + 1)
      this.peerCursor = new Int32Array(nb + 1)
    } else this.peerStart.fill(0)

    // Counting sort into buckets: one pass to count, a prefix sum, one to
    // scatter. `peerItems` ends up bucket-major, so a query walks a
    // contiguous run per bucket.
    for (let i = 0; i < count; i++) {
      const b = peerHash(
        Math.floor(this.peerPos[i * 3]! / PEER_CELL),
        Math.floor(this.peerPos[i * 3 + 2]! / PEER_CELL),
        this.peerMask,
      )
      this.peerStart[b + 1]!++
    }
    for (let b = 1; b <= this.peerMask + 1; b++) this.peerStart[b]! += this.peerStart[b - 1]!
    this.peerCursor.set(this.peerStart)
    for (let i = 0; i < count; i++) {
      const b = peerHash(
        Math.floor(this.peerPos[i * 3]! / PEER_CELL),
        Math.floor(this.peerPos[i * 3 + 2]! / PEER_CELL),
        this.peerMask,
      )
      this.peerItems[this.peerCursor[b]!++] = i
    }
  }

  /**
   * The crowd sense (`ctx.peers`) — peers near a point, sorted by entity id.
   *
   * The range test is per-axis against each peer's own half-extents rather
   * than one bounding sphere: a body is ~2.7× taller than it is wide, and a
   * sphere test would let a crowd force reach a pawn standing on the rafters
   * a metre overhead. It is the collider's box, so slightly more generous than
   * the exact capsule-vs-sphere `nearby` runs — every extra it admits is
   * outside the caller's own falloff radius horizontally, where a separation
   * force is already zero.
   */
  peers(center: V3, radius: number, excludeEntityId?: number): readonly PeerBody[] {
    if (this.peerEpoch !== this.stepEpoch) this.buildPeerIndex()
    const out = this.peerOut
    let k = 0
    const n = this.peerCount
    if (n > 0 && radius > 0) {
      // The stamp lives in an Int32Array, so it has to be reset before it
      // wraps: past 2^31 queries a stored stamp goes negative, the compare
      // below can never match, the dedupe silently stops and a peer reachable
      // from two sweep cells is emitted twice — the separation force doubles.
      // It is ~25 h of continuous sim at horde scale, which a hub reaches, and
      // it is replica-LOCAL and unserialized, so two replicas would cross it
      // at different moments and drift apart.
      if (this.peerQuery >= 0x7ffffffe) {
        this.peerQuery = 0
        this.peerStamp.fill(0)
      }
      const stamp = ++this.peerQuery
      // Expand the cell sweep by the widest peer: a body whose CENTRE sits in
      // the next cell can still reach into this radius.
      const reach = radius + this.peerMaxHoriz
      const cx0 = Math.floor((center[0] - reach) / PEER_CELL)
      const cx1 = Math.floor((center[0] + reach) / PEER_CELL)
      const cz0 = Math.floor((center[2] - reach) / PEER_CELL)
      const cz1 = Math.floor((center[2] + reach) / PEER_CELL)
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const b = peerHash(cx, cz, this.peerMask)
          const end = this.peerStart[b + 1]!
          for (let s = this.peerStart[b]!; s < end; s++) {
            const i = this.peerItems[s]!
            // Two cells of ours can hash to one bucket, and a bucket holds
            // foreign cells besides — the stamp makes a peer emit once, the
            // distance test below rejects the strangers.
            if (this.peerStamp[i] === stamp) continue
            this.peerStamp[i] = stamp
            const id = this.peerId[i]!
            if (id === excludeEntityId) continue
            const px = this.peerPos[i * 3]!
            const py = this.peerPos[i * 3 + 1]!
            const pz = this.peerPos[i * 3 + 2]!
            if (Math.abs(py - center[1]) > radius + this.peerExt[i * 2 + 1]!) continue
            const dx = px - center[0]
            const dz = pz - center[2]
            const rh = radius + this.peerExt[i * 2]!
            if (dx * dx + dz * dz > rh * rh) continue
            const slot = (this.peerPool[k] ??= { entityId: 0, x: 0, y: 0, z: 0 })
            slot.entityId = id
            slot.x = px
            slot.y = py
            slot.z = pz
            out[k++] = slot
          }
        }
      }
    }
    out.length = k
    // Sorted by ENTITY id, which for root bodies (part index 0) is the same
    // order `nearby` produces by body id — `bodyIdOf` shifts the entity id up
    // and ORs the part index in. Replicas must sum a crowd force in one order
    // or they drift apart a float at a time. Insertion sort: k is a handful,
    // and it does not allocate the way `Array.sort` with a closure does.
    for (let i = 1; i < k; i++) {
      const v = out[i]!
      let j = i - 1
      while (j >= 0 && out[j]!.entityId > v.entityId) {
        out[j + 1] = out[j]!
        j--
      }
      out[j + 1] = v
    }
    return out
  }
}
