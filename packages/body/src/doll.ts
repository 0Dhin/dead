import { DT, dSin, qConj, qNlerp, qRotate, vAdd, vScale, type BodyMorph, type Ctx, type HitEvent, type Q4, type V3 } from '@schizo/engine'
import { ARM_PARTS } from './struck'
import { ANKLE_Y, DOLL_GROUP, DOLL_STAGGER_FILTER, ELBOW_Y, KNEE_Y, PAWN_FILTER, PAWN_GROUP, ANKLE_K, ELBOW_K, HIP_K, KNEE_K, NECK_K, REST, SEVER_LANE, SEVER_PARTS, SHOULDER_K, SPINE_K, TONES_LIMP, TORSO_HALF_W, applyPose, armFwd, bend, dollParts, packTones, spineRot, track, type ArmSlot, type Tones } from './muscle'
import { DRIVE_STRIDE, drivePose } from './drive'
import { behaviorState, ragdollBehavior, type BehaviorState } from './behaviors'
import type { PawnTuning } from './tuning'
import type { PlayerState } from './state'

/**
 * The standing doll (schizo ADR 0026, phase R2) — the reactive body every upright
 * pawn carries. Thirteen ghosted parts (muscle.ts anatomy, collision-group
 * ghosted: no contacts, no ray hits) ride the pawn entity; each tick the
 * pelvis is pinned to the carrier capsule and the muscles chase the sim
 * drive pose (drive.ts), so the doll invisibly shadows what the body is
 * doing. Hits (damage.ts → dollImpact) put the shot's impulse on the struck
 * part and knock that region's TONE down; physics acts the flinch out, tone
 * recovers, and the render rig blends drawn bones toward the doll by
 * 1 − tone (the cohesion contract, ragdoll.md §4.2). The capsule never feels
 * any of it: the coupling is strictly one-way — the doll reads the carrier,
 * pins and impulses never flow back — which is what keeps the golden digests
 * byte-identical at tone 1.
 *
 * Since schizo ADR 0027 the doll is ALSO the crash ragdoll: mode 1 flips the roles
 * (pelvis free, everything collides, the capsule ghosts and follows), the
 * R1 behavior stack acts the crash out on this same skeleton, and the
 * get-up hands the body back — one identity, zero ops, all pawns.
 *
 * SIM DOMAIN (det-guard scans this file).
 */

/**
 * Doll pelvis centre in the capsule frame, and the whole part layout, FOR THIS
 * BODY (ADR 0007). Both were module constants at the canonical size, which a
 * morph quietly breaks: a tall pawn would pin its pelvis to a short body's hip
 * height every tick, and a teleport or crash would re-lay it at canonical
 * proportions and let the joints haul it back.
 *
 * Cached per morph rather than per tick — `dollParts` builds thirteen objects
 * and this is called on the hot path. Keyed on the morph OBJECT, which is
 * stable per entity (and literally shared for every identity body, so the
 * common case is one entry), and weak so it retires with the entity.
 * A pure function of its key, so the cache cannot affect determinism.
 */
const layoutCache = new WeakMap<BodyMorph, { layout: [string, V3][]; pelvis: V3; leash: number }>()
function bodyLayout(morph: BodyMorph): { layout: [string, V3][]; pelvis: V3; leash: number } {
  let hit = layoutCache.get(morph)
  if (hit === undefined) {
    const layout = Object.entries(dollParts({ morph })).map(
      ([n, p]) => [n, p.pos ?? [0, 0, 0]] as [string, V3],
    )
    const pelvis = layout.find(([n]) => n === 'pelvis')?.[1] ?? [0, 0, 0]
    // The furthest any part sits from the pelvis at REST — a foot, on every
    // body — is what the leash scales off, so it follows a morph for free
    // (ADR 0007: a metre belongs to a BODY).
    let reach = 0
    for (const [, p] of layout) {
      const dx = p[0] - pelvis[0]
      const dy = p[1] - pelvis[1]
      const dz = p[2] - pelvis[2]
      reach = Math.max(reach, Math.sqrt(dx * dx + dy * dy + dz * dz))
    }
    hit = { layout, pelvis, leash: reach * LEASH_SLACK }
    layoutCache.set(morph, hit)
  }
  return hit
}

/**
 * How much further than its REST reach a doll part may get from the pelvis
 * before the leash hauls it back.
 *
 * A doll is thirteen bodies held together by twelve joints, and a hard enough
 * impulse blows them apart: the solver cannot resolve that much energy in its
 * iteration budget, the joints separate, and nothing in the ragdoll ever pulls
 * them back. Measured on the plaza, worst reach as a MULTIPLE of rest:
 *
 * | disturbance | worst |
 * |---|---|
 * | undisturbed | 1.85× |
 * | shoved at 6 m/s | 1.85× |
 * | hit at 14 m/s (the truck's top speed) | **14.96×** |
 *
 * That is not a gradient, it is a cliff, and 2.0 sits in the gap: sprawling
 * ragdolls and full-stretch staggers never approach it, and a limb 12 m from
 * its own pelvis is caught on the tick it happens. This is what players saw
 * as "floating zombie limbs, looks like an arm piece" — the drawn bone blends
 * toward the doll (ADR 0006), so a separated forearm is a forearm hanging in
 * mid-air a truck-length from the body it belongs to.
 *
 * NOT a substitute for the joints; a backstop under them. If this fires in
 * ordinary play the joints are the thing to fix, so it counts (`leashHits`).
 */
const LEASH_SLACK = 2.0


/** Doll parts hauled back onto the leash since boot — a DIAGNOSTIC, not a
 *  game number. Nonzero in ordinary play means the joints are separating
 *  where they should hold, and this file is treating a symptom. */
export let leashHits = 0

/**
 * Haul any part that has separated from the pelvis back onto the leash, and
 * kill the outward velocity that took it there so it does not simply fly out
 * again next tick. Pure position/velocity arithmetic — deterministic, and it
 * runs before anything else in `driveDoll` reads a part position.
 *
 * MEASURED, a horde driven through at the truck's top speed (14 m/s), worst
 * DRAWN bone distance from its own body and the frames showing one:
 *
 * | | worst bone | frames with a floating limb |
 * |---|---|---|
 * | before | 10.1 m | 255 / 1500 |
 * | after | 2.5 m | **0 / 800** |
 *
 * A residual remains above the truck's top speed — at 22 m/s (boost) a bone
 * still reaches ~3 m, because a part can cross the leash WITHIN a tick and is
 * only hauled back on the next one. A velocity clamp was tried for that and
 * REVERTED: at 30 m/s it never fired (measured max in legitimate motion:
 * 9.1 m/s under a truck-grade shove) yet still moved corpse-pose's settled
 * arms, and shipping a clamp whose effect could not be explained was worse
 * than shipping the residual.
 */
function leashDoll(ctx: Ctx, layout: [string, V3][], leash: number): void {
  const pelvis = ctx.part('pelvis').position()
  const max2 = leash * leash
  for (const [name] of layout) {
    if (name === 'pelvis') continue
    const part = ctx.part(name)
    const p = part.position()
    const dx = p[0] - pelvis[0]
    const dy = p[1] - pelvis[1]
    const dz = p[2] - pelvis[2]
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 <= max2) continue
    leashHits++
    const d = Math.sqrt(d2)
    const k = leash / d
    part.setPosition([pelvis[0] + dx * k, pelvis[1] + dy * k, pelvis[2] + dz * k])
    // Strip only the OUTWARD component: a part hauled back should keep
    // whatever tangential motion it had, or the tumble stops dead.
    const v = part.velocity()
    const out = (v[0] * dx + v[1] * dy + v[2] * dz) / d
    if (out > 0) {
      part.setVelocity([v[0] - (out * dx) / d, v[1] - (out * dy) / d, v[2] - (out * dz) / d])
    }
  }
}
/** Pelvis-to-carrier gap that reads as a TELEPORT (respawn, seat exit pop):
 *  the whole doll snaps to the rest layout instead of the joints dragging it
 *  across the map. Sprint moves ~0.18 m/tick; nothing legitimate crosses this. */
const SNAP_DIST = 1.5
/** Pelvis-to-carrier gap at which a CRASH re-lays the doll first. Much tighter
 *  than SNAP_DIST: a tumble that starts from the wrong pose is wrong for its
 *  whole duration, so it is worth snapping a gap the tracking path would have
 *  been happy to let the muscles close. Above one hand's width, re-lay. */
const STALE_DIST = 0.12
/** Ticks a NEUTRAL (parked) pawn keeps writing rest muscles before the doll
 *  goes silent so its island can sleep — long enough to settle out whatever
 *  pose the departing owner left, cheap enough to not matter. Runs on every
 *  replica identically (tick-counted), like any neutral script. */
const SETTLE_TICKS = 90
/** Below this speed a parked body counts as STILL and its doll may go
 *  dormant (the sleep-to-zero-cost path). Above it the pelvis pin keeps
 *  running: a moving island can't sleep anyway, and an unpinned doll under a
 *  walking capsule (a scripted NPC — the zombie) departs on its last pinned
 *  velocity. Comfortably above solver jitter, well under any real gait. */
export const STILL_SPEED = 0.1
// Tone recovery rate, the hit-kick scale, muscle gain scale, and the wobble
// slope are the WORLD's register dials since R4 — they live on PawnTuning
// (DOLL_KICK / DOLL_RECOVER_TICKS / DOLL_MUSCLE_SCALE / DOLL_WOBBLE), with
// grounded defaults and the why-comments beside them.

export interface DollState {
  /** Gait phase (rad), advanced by travel — wrapped to stay precise forever. */
  phase: number
  /** Per-region muscle tone 0..1 — the IMPACTED dial (dips on hits,
   *  recovers toward 1; 1 means the drawn pose is 100 % rig). */
  tone: Tones
  /** Neutral settle countdown (see SETTLE_TICKS). */
  settle: number
  /** STAGGER window (schizo ADR 0026 R3): ticks left / the window it started as.
   *  While > 0: tones are CAPPED (rising back across the window), the
   *  upper body collides with the world, the drive pose biases toward the
   *  balance-arms stagger shape, and the pawn sets the STAGGER anim flag
   *  so every replica's rig reveals the stumble. */
  stagger: number
  staggerMax: number
  /** The stumble's direction (unit, horizontal, world frame) — where the
   *  jolt is pushing the body, which is where support would be (R4:
   *  grabForSupport probes along it). Null when unknown. */
  jolt: V3 | null
  /**
   * WOUND CLUTCH (combat-feel plan): a solid hit latches which part was
   * struck and a hand reaches for it while the window runs — the single
   * strongest "it is alive" read the Euphoria lineage has (GTA peds hold
   * where they are hurt while balancing). Plain data (part name + which hand
   * + ticks) because script state rides the wire; the pose is derived per
   * tick from these, never stored.
   */
  clutch: number
  clutchMax: number
  clutchPart: string
  /** True = the RIGHT hand does the clutching (resolved once, at the hit —
   *  cross-body for arm wounds, near-side for everything else). */
  clutchRight: boolean
  /**
   * ANTICIPATION (ADR 0008, combat-feel): eased brace weight 0..1 and the
   * latched world direction TOWARD the threat. Raised while `ctx.nearby`
   * finds a heavy dynamic body closing fast enough to arrive inside the
   * lookahead; eased so arms rise and lower rather than switching.
   */
  braceT: number
  braceDir: V3 | null
  /** 0 = tracking the carrier · 1 = RAGDOLL (schizo ADR 0027): the doll OWNS the
   *  body — pelvis free, all parts colliding, the capsule a ghosted anchor
   *  riding the pelvis, the R1 behavior stack acting the crash out. */
  mode: number
  /** The behavior stack's state while ragdolling (catch-fall → tumble →
   *  settle → staged get-up, or the corpse drain). */
  bh: BehaviorState
  /** Ticks in ragdoll mode (failsafe + the corpse timer's clock). */
  ragTicks: number
  /** > 0 marks a DEATH ragdoll: no get-up; respawn after this many ticks. */
  deadTicks: number
  /** SUPPRESSION (ADR 0069): stacked-hit accumulator + the tick of the last
   *  hit. Decays linearly with the gap (event-time math — no per-tick cost),
   *  deepens the dips, and past a shelf earns the stumble a single round's
   *  impulse never buys. */
  hitAccum: number
  hitTick: number
  /** ragTicks at the last deliberate-rest tick — the failsafe measures from
   *  here, so lying down by choice never triggers a "rescue". */
  restBase: number
  /** The killing zone the corpse clutches (damage.ts vocabulary, -1 none). */
  wound: number
  /**
   * HIBERNATE (ADR 0009) — the doll LOD's two halves. `hibernate` is the
   * REQUEST, written by content that knows nobody is watching (the zombie:
   * no pawn within its radius); `hibernating` is the GRANT, owned by
   * driveDoll, which honors the request only while nothing doll-worthy is
   * happening (mode 0, no stagger/clutch/brace, tone fully recovered).
   * While granted the doll parts SLEEP in place — zero solver and zero
   * motor-write cost, measured 94 % of a walking NPC — and the published
   * tone word is all-1, so the rig owns the drawn pose outright and the
   * parked parts never show. Any disturbance (a hit's tone dip, a stagger,
   * a crash) breaks the guard and the normal path's SNAP machinery re-lays
   * the doll at the capsule.
   */
  hibernate: boolean
  hibernating: boolean
  /**
   * QUIET TUMBLE (the corpse LOD) — content's request that this ragdoll skip
   * its BEHAVIOUR stack because nobody can see it. The physics still tumbles;
   * what stops is the brace/settle/get-up reasoning and the twelve muscle
   * targets it writes each tick, which is nearly all of what a ragdoll costs.
   *
   * A quiet body will not get UP. That is the whole bargain and it is why the
   * request belongs to content: only the game knows whether this body is a
   * corpse on a respawn timer, a far-field tumble nobody is looking at, or the
   * one in front of the player that has to stand back up. Clear the request
   * and the behaviours resume from wherever the body actually is.
   */
  quiet: boolean
  /**
   * A REQUEST, per tick: let this body's LEGS collide with the world.
   *
   * Consumed by `driveDoll` — ask again next tick or it lapses. A standing
   * doll is ghosted entirely (the capsule does the colliding), which is right
   * until the legs are the only thing moving and the capsule is pinned in the
   * air: a hang. See `HANG_COLLIDERS`.
   */
  legsSolid: boolean
  /**
   * DISMEMBERMENT ([ADR 0015](../../../docs/decisions/0015-a-limb-is-a-row-in-a-table.md))
   * — content asks, the doll grants, the same shape as `hibernate` and
   * `quiet` and for the same reason: only the game knows whether this
   * creature loses limbs.
   *
   * `sever` is the REQUEST — joint names from `SEVER_PARTS`, pushed by
   * whatever decided a limb is destroyed. `severed` is the GRANT, owned by
   * driveDoll, which moves them across, issues one `ctx.requestDetach` each,
   * and from then on treats those parts as DEBRIS rather than anatomy: out of
   * the doll's layout (never re-laid, parked or woken with it), collided
   * against the world instead of ghosted so they land, and their tone lane
   * pinned at 0 so the rig draws the bones where the parts actually are.
   *
   * Both ride the wire as plain string arrays, and `severed` is the one that
   * matters there: it is the fact a late-joining replica needs in order to
   * agree about which bones are gone.
   */
  sever: string[]
  severed: string[]
  /**
   * Ticks the RAGDOLL keeps its root solver-immovable after a crash that had
   * to TELEPORT the doll onto its carrier ([ADR 0118](../../../docs/decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)).
   *
   * Set only by `dollCrash`, and only when `relayIfStale` actually re-laid the
   * body — so an ordinary crash (the doll already on its capsule) is
   * bit-identical to before. See `ragdollTick` for what it costs and
   * `ROOT_HOLD_TICKS` for why it is one tick.
   */
  rootHold: number
}

export const dollState = (): DollState => ({
  phase: 0,
  tone: { head: 1, spine: 1, armL: 1, armR: 1, legL: 1, legR: 1 },
  settle: SETTLE_TICKS,
  stagger: 0,
  staggerMax: 0,
  jolt: null,
  clutch: 0,
  clutchMax: 0,
  clutchPart: '',
  clutchRight: true,
  braceT: 0,
  braceDir: null,
  mode: 0,
  bh: behaviorState(),
  ragTicks: 0,
  restBase: 0,
  deadTicks: 0,
  hitAccum: 0,
  hitTick: -9999,
  wound: -1,
  hibernate: false,
  hibernating: false,
  quiet: false,
  legsSolid: false,
  sever: [],
  severed: [],
  rootHold: 0,
})

/** Tone caps at the START of a stagger window (they ease back to 1 across
 *  it): the ragdoll.md §4.3 band. Legs stay firmer — the capsule does the
 *  footwork; soft legs just fold visibly under an upright carrier. */
const STAGGER_TONE = 0.4
const STAGGER_TONE_LEGS = 0.65
/** How much of the wobble dial a full-strength stumble gives back — see the
 *  applyPose call. A hit should overshoot; a stumble should not ring. */
const STAGGER_DAMP = 0.75
/** Move-stick magnitude that counts as "I have caught myself" and drains the
 *  stagger window faster. Above stick noise, below a deliberate step. */
const RECOVER_INPUT = 0.3

/** The parts the STAGGER regime flips to collide with the world. Upper body
 *  only — legs never (footwork is the capsule's), the locked pelvis never
 *  (solver-immovable; it would bulldoze). */
const STAGGER_COLLIDERS = new Set(['torso', 'head', 'armL', 'armR'])

/**
 * …and the parts a HANGING body flips to collide with, which is the exact
 * complement: legs only.
 *
 * The rule above says "legs never — footwork is the capsule's", and that is
 * right for a body standing on them. A hanging body's legs do no footwork at
 * all: the capsule is pinned in the air and they are pure dangle. Ghosted,
 * nothing could ever stop them — which is fine over a drop and wrong the
 * moment there is a wall under the lip, a sill, or an inside corner. The swing
 * is only convincing if the world can interrupt it.
 *
 * `PAWN_FILTER`, not `DOLL_STAGGER_FILTER`: the WORLD may stop these legs,
 * other bodies may not. A player hanging over a crowd should not have their
 * dangle shoved around by the horde underneath them, and a zombie should not
 * be able to climb a wall by walking into someone's boot.
 */
const HANG_COLLIDERS = new Set(['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'])

/**
 * Lay the WHOLE doll out at the carrier's rest pose. Used for a teleport-sized
 * gap (respawn, seat-exit pop) — the joints must not drag the body across the
 * map — and by `dollCrash` when a silent parked doll has drifted from its
 * capsule (see there).
 */
function layoutDoll(ctx: Ctx, pos: V3, rot: Q4, vel: V3, layout: [string, V3][]): void {
  for (const [name, local] of layout) {
    const part = ctx.part(name)
    part.setPosition(vAdd(pos, qRotate(rot, local)))
    part.setRotation(rot)
    part.setVelocity(vel)
    part.setAngvel([0, 0, 0])
  }
}

/**
 * Derive the UPRIGHT physics regime — every tick, from replicated state.
 *
 * This is the `setCollisionGroups`/`setLockedMotion` contract (entity/ctx.ts):
 * runtime collider and lock state must be re-derived, never remembered. It
 * used to be written only on the ragdoll EXIT edge (`exitRag`), which made it
 * the one regime nobody re-asserted — and unlike the doc's claim, group,
 * sensor and lock flags DO ride the Rapier snapshot (world.ts importState
 * reads them off the live collider and depends on it). So a client resyncing
 * while the hub had this pawn mid-tumble imported ragdoll-configured physics,
 * and if its own `st.doll` had already recovered, `exitRag` never ran again:
 * the capsule stayed ghosted and fell through the floor, the pelvis stayed
 * unlocked. Deriving here closes it for good, and costs only active pawns —
 * a parked silent doll returns before this and keeps sleeping.
 */
function deriveUpright(
  ctx: Ctx, staggering: boolean, legsSolid: boolean, layout: [string, V3][], seated = false,
): void {
  ctx.part('pelvis').setLockedMotion(true, true)
  for (const [name] of layout) {
    // The pelvis is solver-immovable; colliding it would bulldoze the world.
    const f =
      name === 'pelvis' ? 0
        : staggering && STAGGER_COLLIDERS.has(name) ? DOLL_STAGGER_FILTER
          : legsSolid && HANG_COLLIDERS.has(name) ? PAWN_FILTER
            : 0
    ctx.part(name).setCollisionGroups(DOLL_GROUP, f)
  }
  // A SEATED capsule is a pinned ANCHOR, not a body in the world, and it must
  // be ghosted outright — membership kept so it is still found, filter zeroed
  // so nothing touches it. The boarding flow already ghosts the whole entity to
  // a sensor for exactly this reason ("so a solid pawn can't fight the cabin");
  // this line used to put the capsule straight back on PAWN_FILTER every tick,
  // one call later, and that undid it.
  //
  // What that cost, measured on the wheelchair: a rider's capsule is 1.75 m
  // tall pinned at a hip 0.56 m off the ground, so a THIRD of it is inside the
  // floor. The solver ejected it a fraction of that penetration every tick —
  // the rider floated 10 cm above the seat, and whenever the ejection varied
  // the whole body POPPED (measured: a 7 cm drop and recovery inside a single
  // tick, while the chair itself moved 0.2 mm). Ghosted, the rider sits exactly
  // on the pin, every tick, to four decimal places.
  //
  // It never showed on the truck because a cab seat is 0.98 m up: the capsule
  // clears the floor there and the ejection is zero, which is also why the
  // wheelchair's seat mount had to be measured 10 cm off its geometry to
  // compensate (ADR 0095) — that whole correction was this bug.
  //
  // Zombies still reach a seated rider: they pick their target by proximity,
  // not by a group-filtered ray. Checked end to end (`seat-crash.test.ts`).
  ctx.part('body').setCollisionGroups(PAWN_GROUP, seated ? 0 : PAWN_FILTER)
  setSoleGrip(ctx, SOLE_GRIP)
}

/**
 * The severed parts of a doll, as a set — built only for a body that has lost
 * something. Intact bodies (every body, nearly always) take the `EMPTY` branch
 * and allocate nothing, which is the same short-circuit the identity morph
 * uses and for the same reason: this runs per character per tick.
 */
const NO_PARTS: ReadonlySet<string> = new Set()
function severedParts(ctx: Ctx, d: DollState): ReadonlySet<string> {
  if (d.severed.length === 0) return NO_PARTS
  const s = new Set<string>()
  // GONE, not "asked to go". A detach is an op: it lands a tick later in solo
  // and a round trip later online, and until it does the joint is still
  // holding. Treating the limb as debris in that window is what launched a
  // severed arm at 400 m/s — the doll stopped re-laying a part that the solver
  // was still constraining, and a re-lay of the rest of the body (a SNAP, a
  // spawn transient) then yanked the joint apart. `ctx.hasJoint` is the read
  // that makes the transition exact instead of assumed.
  for (const j of d.severed) {
    if (ctx.hasJoint(j)) continue
    for (const p of SEVER_PARTS[j] ?? []) s.add(p)
  }
  return s
}

/**
 * Grant any pending sever request: cut the joint for real (one op, hub-
 * validated — the same road a crash panel takes, schizo ADR 0014) and move it
 * onto the granted list, which is what every other rule reads.
 *
 * Idempotent by construction — a joint already on `severed` is skipped — so a
 * damage model that keeps asking (and it will: `onHit` fires per pellet) cannot
 * spam the op stream. Unknown joint names are dropped rather than trusted: the
 * detach op takes a string, and a typo would otherwise be a silent no-op that
 * looks like a physics bug.
 */
function grantSever(ctx: Ctx, d: DollState): void {
  if (d.sever.length === 0) return
  for (const joint of d.sever) {
    if (SEVER_PARTS[joint] === undefined) continue
    if (d.severed.includes(joint)) continue
    d.severed.push(joint)
    ctx.requestDetach(joint)
  }
  d.sever.length = 0
}

/**
 * The debris regime, derived every tick like every other collider state
 * (`deriveUpright` has the full argument for why remembering is not allowed).
 *
 * A doll's parts are GHOSTED — `collidesWith: 0`, no contacts, no ray hits —
 * because a standing doll is a pose, not an object. The moment a limb is cut
 * that stops being true: it is an object now, and a ghosted object falls
 * through the floor forever. `DOLL_STAGGER_FILTER` is exactly the right mask
 * and it already exists: everything except pawns, so an arm lands on the road
 * and can be driven over, but never shoves the player who shot it off.
 */
function deriveSevered(ctx: Ctx, severed: ReadonlySet<string>): void {
  for (const name of severed) ctx.part(name).setCollisionGroups(DOLL_GROUP, DOLL_STAGGER_FILTER)
}

/**
 * Pin every severed lane's tone at 0 — permanently, and after recovery has had
 * its say, because recovery pulls every lane toward 1 and a limb that is gone
 * must never be drawn back on.
 *
 * The rig blends a tracked bone toward its doll part by `1 − tone` (ADR 0006),
 * so 0 is "the physics is the truth here", and the arm on the ground is drawn
 * on the ground. This one line is the entire render half of dismemberment.
 */
function pinSevered(ctx: Ctx, d: DollState): void {
  for (const j of d.severed) {
    if (!ctx.hasJoint(j)) d.tone[SEVER_LANE[j]!] = 0
  }
}

/**
 * Is every lane where the doll wants it — recovered to 1, or pinned at 0
 * because the limb is gone?
 *
 * The hibernate guard reads "tone fully recovered" as "nothing doll-worthy is
 * happening". Without this, one lost arm would hold a body's doll awake
 * FOREVER: the whole ADR 0009 saving, thrown away by a flesh wound, on exactly
 * the bodies a player has been shooting at.
 */
function toneSettled(ctx: Ctx, d: DollState): boolean {
  const t = d.tone
  if (d.severed.length === 0) {
    return t.head === 1 && t.spine === 1 && t.armL === 1 && t.armR === 1 && t.legL === 1 && t.legR === 1
  }
  const cut = new Set<keyof Tones>()
  for (const j of d.severed) {
    if (!ctx.hasJoint(j)) cut.add(SEVER_LANE[j]!)
  }
  for (const lane of ['head', 'spine', 'armL', 'armR', 'legL', 'legR'] as const) {
    if (t[lane] !== (cut.has(lane) ? 0 : 1)) return false
  }
  return true
}

/** Sole friction, derived like the groups and for the same reason: it is a
 *  runtime collider mutation, so it must be written every tick rather than
 *  remembered (entity/ctx.ts). The get-up drops it while it is PLACING a
 *  foot; without a derive the foot would stay slippery afterwards. */
export const SOLE_GRIP = 1.1
export function setSoleGrip(ctx: Ctx, f: number): void {
  ctx.part('footL').setFriction(f)
  ctx.part('footR').setFriction(f)
}

// --- grabForSupport (schizo ADR 0026 R4) — Euphoria's pedestrian magic, sized to
// us: while staggering, a STATIC surface within arm's reach along the jolt
// is grabbed for. The near arm firms up and reaches (canned targets — the
// shoulder cones keep them anatomical), and the window drains 2× while
// supported: a hand on the wall beats flailing. No grasp joint — the render
// rig's wall-touch/brace passes plant the palm on the same face it finds,
// which sells the contact; a real grasp constraint is the future upgrade.
// Chest-height probe, walls only (|ny| < 0.5).
const GRAB_REACH = 0.95
const GRAB_TONE = 0.95
/** Reach shapes: both hands forward for a face ahead (the brace), one arm
 *  out near-horizontal for a face beside. Behind → nothing (shoulders
 *  can't; the catch-fall covers backward tumbles at the next shelf). */
const GRAB_FRONT_L = armFwd(1.5, -0.25)
const GRAB_FRONT_R = armFwd(1.5, 0.25)
const GRAB_SIDE_L = armFwd(0.25, -1.3)
const GRAB_SIDE_R = armFwd(0.25, 1.3)

// --- The WOUND CLUTCH (combat-feel plan): after a solid hit a hand presses
// where it hurts while the body keeps balancing — the Euphoria lineage's
// single strongest "alive" read. Reach numbers are shoulder-pitch + elbow-fold
// pairs in the death clutch's proven vocabulary (behaviors.ts tuned them so
// the hand ACTUALLY ARRIVES; a single-segment reach stopped short), one row
// per wound region. The clutch drives the MOTORS firmly but never touches the
// published tone — the struck region's dip is what makes the physical arm the
// drawn arm, so raising tone here would hide the very reach it performs.
const CLUTCH_TICKS = 66 // ~1.1 s of pressing — outlives most stagger windows slightly
const CLUTCH_RAMP = 10 // ticks to ease in: the flinch fires first, THEN the hand goes
const CLUTCH_FADE = 18 // release tail (ticks), so the arm lowers instead of springing
const CLUTCH_TONE = 0.85 // motor gain-tone for the clutching arm — firm, not rigid
// --- LEG BUCKLE (combat-feel 2/5): a leg wound FAILS for a beat. The struck
// knee folds and re-extends across the clutch's opening ticks — the classic
// shot-in-the-leg give. The pelvis cannot dip (it is pinned to the carrier),
// so the read is the LEG folding under an upright body: knee in, thigh
// forward, toes down — then the muscles find it again.
const BUCKLE_TICKS = 26 // one fold-and-recover beat (~0.43 s)
const BUCKLE_KNEE = -1.5 // rad of extra knee fold at the envelope's peak
const BUCKLE_HIP = 0.4 // thigh gives forward as the knee goes
const BUCKLE_TONE = 0.6 // firm enough to fold a slack leg, not to kick

// --- ANTICIPATION (ADR 0008): brace BEFORE the car arrives — the Euphoria
// signature the post-contact band could not fake. A threat is a heavy dynamic
// body closing fast enough to arrive within the lookahead; the arms fly
// toward it, the spine shies away, the head looks AT it (awareness is half
// the read). Visibility uses the stagger's own trick: the brace CAPS the
// replicated tone while it runs, so the doll's raised arms show through the
// blend — at braceT 0 every cap is exactly 1 and the goldens never move.
const THREAT_RADIUS = 4.5 // m — ~0.6 s of a city-speed vehicle
/** Same semantic line as the render's BRACE_VEHICLE_MASS: above every
 *  carryable prop, below every vehicle. */
const THREAT_MASS = 300
const THREAT_CLOSING = 4 // m/s of closing speed that reads as danger, not traffic
const THREAT_TTC = 0.55 // s to projected contact that starts the brace
const THREAT_CONTACT = 0.9 // m knocked off the centre-to-centre distance (bumper ≠ centre)
const BRACE_IN = 0.35 // per-tick ease toward 1 — the startle is fast
const BRACE_OUT = 0.12 // …and the stand-down is slower
const BRACE_ARM_TONE = 0.9 // motor gain for the bracing arms — tense, not rigid
const BRACE_REVEAL_ARMS = 0.55 // tone cap depth at full brace (arms 45% doll-drawn)
const BRACE_REVEAL_CORE = 0.3 // …spine/head reveal, shallower
/** Parked pawns scan at 1/8 rate (staggered by entity id) so a plaza of
 *  sleepers stays near-free — but they DO scan: a truck bearing down on a
 *  parked NPC is exactly the case anticipation exists for. A live threat
 *  restarts the settle window, which is the body startling awake. */
const THREAT_PARKED_STRIDE = 8

const TWO_PI = 6.283185307179586

/**
 * Drive the standing doll for one tick. Called FIRST in the pawn's onTick —
 * before the movement code writes this tick's velocity — so the pin follows
 * the capsule one tick behind; muscles smooth it, and at tone 1 nobody can
 * see the doll anyway. In RAGDOLL mode (schizo ADR 0027) the roles flip: the doll
 * owns the body and the capsule follows IT.
 *
 * `arms`: a caller that will write the arms itself after this returns (the
 * zombie's reach) hands in an `ArmSlot`; the upright pose parks its four arm
 * writes there instead of issuing them, and the caller takes or flushes them.
 */
export function driveDoll(ctx: Ctx, st: PlayerState, crouch: number, arms?: ArmSlot): void {
  const d = st.doll
  const t = st.t
  const { layout: whole, pelvis: PELVIS_OFFSET, leash } = bodyLayout(st.morph)
  // DISMEMBERMENT (ADR 0015). Grant first, so a limb cut this tick is already
  // debris to everything below — then take the layout WITHOUT it.
  //
  // Filtering here is what makes the rest of the file need no changes at all:
  // `layout` is what the leash walks, what a re-lay writes, what hibernation
  // parks and wakes, and what `deriveUpright` ghosts. A part that is no longer
  // on it is, by construction, no longer treated as part of the body — so a
  // severed arm is not hauled back onto the leash, not snapped to the shoulder
  // on a re-lay, and not teleported home when the doll hibernates.
  //
  // The intact case (nearly every body, nearly always) shares the memoized
  // layout and allocates nothing — the identity-morph short-circuit again.
  grantSever(ctx, d)
  // Pinned HERE as well as after recovery, and both are load-bearing: several
  // paths below return before the recovery block ever runs (a hibernating doll,
  // a dormant parked one), and a limb cut on one of those ticks would keep
  // whatever tone the hit left it at — drawn permanently half-way between the
  // shoulder it left and the road it is lying on.
  pinSevered(ctx, d)
  const severed = severedParts(ctx, d)
  const layout = severed.size === 0 ? whole : whole.filter(([n]) => !severed.has(n))
  if (severed.size > 0) deriveSevered(ctx, severed)
  // Keep the body in ONE PIECE before anything reads a part position — every
  // regime, because the worst separations measured were mode 0 (upright), not
  // the tumble, and because a doll that blows apart and then goes DORMANT
  // stays blown apart: the dormancy early-return below is past this point, so
  // a leash placed after it can never reach the bodies that need it most.
  //
  // Hibernating dolls are the one exemption, and they are most of a horde:
  // their parts are asleep in place TOGETHER, so no part can separate from
  // the pelvis while the grant holds, and touching thirteen parts per horde
  // member per tick is exactly the cost ADR 0009 exists to avoid. A doll that
  // hibernates while already separated is repaired on wake by the SNAP_DIST
  // re-lay (measured: 1.0 m one tick after waking).
  if (!d.hibernating) leashDoll(ctx, layout, leash)
  if (d.mode === 1) {
    // Physics owns the body outright — every lane limp, so the rig's blend
    // weight is 1 everywhere without the renderer needing to special-case a
    // tumble. (The behaviors drive their own muscle tones directly and never
    // touch `d.tone`, so publishing that here would be publishing a stale
    // number; this says the true thing instead.)
    ctx.setTone(TONES_LIMP)
    ragdollTick(ctx, st, layout)
    return
  }

  // --- HIBERNATE (ADR 0009, the doll LOD): honor a content request to idle
  // the doll while nobody is watching. Guarded on everything doll-worthy —
  // a stagger plays out, a clutch presses, a brace stands down, and a hit's
  // tone dip both BLOCKS entry (the flinch finishes first) and BREAKS an
  // ongoing grant (the condition re-evaluates every tick, so a shot zombie's
  // doll wakes by itself). Entry parks the parts asleep IN PLACE and
  // publishes the all-1 tone word (the rig owns the drawn pose; the parked
  // parts are invisible and ghosted). The capsule walks on without it; exit
  // falls through to the normal path, whose SNAP_DIST pin re-lays the doll
  // at wherever the body is now.
  const tn = d.tone
  if (
    d.hibernate &&
    d.stagger === 0 &&
    d.clutch === 0 &&
    d.braceT === 0 &&
    toneSettled(ctx, d) &&
    ctx.possessor() === null &&
    ctx.ownerSeat() === null
  ) {
    if (!d.hibernating) {
      d.hibernating = true
      ctx.setTone(packTones(tn))
      // Velocities zeroed so a later wake resumes from rest instead of a
      // stale pin velocity — the exact failure dormancy-requires-stillness
      // exists to prevent, closed here at the source.
      //
      // Sleep is deliberately as far as this goes. The setEnabled probe
      // (PLAN §4) was spiked here and KILLED on its own measurements
      // (2026-08-16, same sitting, both forms): disabling hibernated parts
      // bought rest-800 −33 % but cost crush-400 +33 % (the broadphase
      // remove/re-insert transition, paid on every hibernate churn), and
      // the delayed variant meant to dodge the churn measured WORSE
      // everywhere — crush-400 +41 % and the rest win gone. Whatever
      // enable/disable does inside this Rapier build, it is not the cheap
      // lever the ceiling estimate assumed; a keepable version starts with
      // understanding that, not with a flag.
      for (const [name] of layout) {
        const part = ctx.part(name)
        part.setVelocity([0, 0, 0])
        part.setAngvel([0, 0, 0])
        part.sleep()
      }
    }
    return
  }
  if (d.hibernating) {
    // The request lapsed (a pawn came near, a hit dipped tone, a stagger
    // landed): wake every part explicitly — an island does not wake through
    // its joints — and take the startled sleeper's settle window.
    d.hibernating = false
    d.settle = SETTLE_TICKS
    for (const [name] of layout) ctx.part(name).wake()
  }
  // Parked (neutral) pawns settle for a beat, then go silent: motor writes
  // wake the island every tick, and a parked pawn must sleep to zero-cost.
  // NEVER silent mid-stagger though — a long window (jolt-scaled, up to 2×)
  // can outlive the settle beat, and going quiet would freeze the stumble
  // half-played with the upper body still colliding (measured: a parked
  // pawn's crash-grade shove stuck at stagger 60 forever).
  const seat = ctx.ownerSeat()
  const body = ctx.part('body')
  const pos = body.position()
  const velForThreat = body.velocity()

  // --- ANTICIPATION scan (ADR 0008). Runs BEFORE the parked early-return so
  // a sleeping plaza NPC still startles when a truck bears down — at 1/8 rate
  // (staggered by id) once parked, every tick while awake. A live threat
  // restarts the settle window: the startle IS waking up.
  // Dormancy requires STILLNESS: the early-return below exists so a parked
  // pawn can sleep to zero-cost, and a sleeping body is by definition not
  // moving. An unpossessed body whose script WALKS the capsule (the zombie —
  // the first parked-but-moving humanoid) must keep its pelvis pin, or the
  // doll sails off with its last pinned velocity while the capsule turns
  // (measured: 300 m adrift in minutes, arms drawn mid-air by the tone
  // blend). Stationary parked pawns take exactly the old path, so the
  // goldens hold byte-for-byte.
  const still =
    velForThreat[0] * velForThreat[0] + velForThreat[1] * velForThreat[1] + velForThreat[2] * velForThreat[2] <
    STILL_SPEED * STILL_SPEED
  const parked = ctx.possessor() === null && seat === null
  const dormant = parked && d.settle <= 0 && d.stagger <= 0 && still
  let threat: V3 | null = null
  if (seat === null && d.stagger <= 0 && (!dormant || (ctx.tick + ctx.id) % THREAT_PARKED_STRIDE === 0)) {
    let soonest = THREAT_TTC
    // `minMass` is pushed into the query, not applied after it: unfiltered,
    // this scan walked back every capsule in a crush — 239 of them, at 240
    // packed — so a doll could reject all of them by mass and find the vehicle
    // that was never there. The engine keeps the handful of heavy bodies
    // indexed; asking for them by mass skips the broadphase altogether.
    for (const nb of ctx.nearby(pos, THREAT_RADIUS, { minMass: THREAT_MASS })) {
      const b = nb.body
      if (!b.isDynamic() || b.mass() < THREAT_MASS) continue
      const bp = b.position()
      const bv = b.velocity()
      const sx = pos[0] - bp[0]
      const sy = pos[1] - bp[1]
      const sz = pos[2] - bp[2]
      const dist = Math.sqrt(sx * sx + sy * sy + sz * sz)
      if (dist < 1e-3) continue
      // Closing speed along the separation axis, them-relative-to-me.
      const closing =
        ((bv[0] - velForThreat[0]) * sx + (bv[1] - velForThreat[1]) * sy + (bv[2] - velForThreat[2]) * sz) / dist
      if (closing < THREAT_CLOSING) continue
      const ttc = Math.max(0, dist - THREAT_CONTACT) / closing
      if (ttc < soonest) {
        soonest = ttc
        threat = [-sx / dist, -sy / dist, -sz / dist] // from me TOWARD it
      }
    }
    if (threat !== null) {
      d.braceDir = threat
      if (parked) d.settle = SETTLE_TICKS // startle a sleeper awake
    }
  }
  d.braceT += ((threat !== null ? 1 : 0) - d.braceT) * (threat !== null ? BRACE_IN : BRACE_OUT)
  if (d.braceT < 0.02 && threat === null) {
    d.braceT = 0
    d.braceDir = null
  }

  if (parked) {
    if (d.settle <= 0 && d.stagger <= 0 && still) return
    if (d.settle > 0) d.settle--
  } else d.settle = SETTLE_TICKS

  const rot = body.rotation() // yaw-only: lockRotations + the script's facing
  const vel = body.velocity()
  const pelvis = ctx.part('pelvis')

  // --- The pin: pelvis rides the carrier (position + yaw + velocity), the
  // one-way coupling. A teleport-sized gap snaps the WHOLE doll to the rest
  // layout instead of letting the joints drag it across the world.
  const tgt = vAdd(pos, qRotate(rot, PELVIS_OFFSET))
  const pp = pelvis.position()
  const gx = pp[0] - tgt[0]
  const gy = pp[1] - tgt[1]
  const gz = pp[2] - tgt[2]
  if (gx * gx + gy * gy + gz * gz > SNAP_DIST * SNAP_DIST) {
    layoutDoll(ctx, pos, rot, vel, layout)
  } else {
    pelvis.setPosition(tgt)
    pelvis.setRotation(rot)
    pelvis.setVelocity(vel)
    pelvis.setAngvel([0, 0, 0])
  }

  // --- Tone recovers toward 1 (exactly 1 — the blend must die completely).
  const tone = d.tone
  const recover = 1 / t.DOLL_RECOVER_TICKS
  tone.head = Math.min(1, tone.head + recover)
  tone.spine = Math.min(1, tone.spine + recover)
  tone.armL = Math.min(1, tone.armL + recover)
  tone.armR = Math.min(1, tone.armR + recover)
  tone.legL = Math.min(1, tone.legL + recover)
  tone.legR = Math.min(1, tone.legR + recover)
  // …except where there is nothing left to recover. Recovery pulls every lane
  // toward 1 and 1 means "the rig owns this bone", so without the pin a severed
  // arm would be drawn back onto the shoulder about half a second after it came
  // off, while the physical one lay on the road (ADR 0015).
  pinSevered(ctx, d)
  if (d.clutch > 0) d.clutch--

  // --- Seated: the capsule parks at the mount; legs must not pump with the
  // vehicle's speed. Rest targets, full muscle authority. Boarding ends any
  // stumble (the seat owns the body — resetForSeat's convention).
  if (seat !== null) {
    d.stagger = 0
    d.staggerMax = 0
    deriveUpright(ctx, false, false, layout, true)
    applyPose(ctx, REST, tone, { wobble: t.DOLL_WOBBLE, gainScale: t.DOLL_MUSCLE_SCALE })
    ctx.setTone(packTones(tone))
    return
  }

  // --- STAGGER window (R3): tones CAPPED, easing back to 1 across the
  // window, and the upper body collides with the world for its duration —
  // a stumbling torso can shove props and scrape walls (gameplay-true).
  let staggerFrac = 0
  // The stumble's direction in the BODY frame, for the drive pose's catch.
  let stagX = 0
  let stagZ = 0
  let support: 0 | 1 | 2 | 3 = 0 // 0 none · 1 face ahead (both arms) · 2 reach L · 3 reach R
  if (d.stagger > 0) {
    d.stagger--
    staggerFrac = d.staggerMax > 0 ? d.stagger / d.staggerMax : 0
    const cap = 1 - (1 - STAGGER_TONE) * staggerFrac
    const capLegs = 1 - (1 - STAGGER_TONE_LEGS) * staggerFrac
    tone.head = Math.min(tone.head, cap)
    tone.spine = Math.min(tone.spine, cap)
    tone.armL = Math.min(tone.armL, cap)
    tone.armR = Math.min(tone.armR, cap)
    tone.legL = Math.min(tone.legL, capLegs)
    tone.legR = Math.min(tone.legR, capLegs)
    if (d.jolt !== null) {
      // Which way we are going, in the body frame (nose −z, right +x). The
      // drive pose aims the catch with this; without it every stumble played
      // the same symmetric arms-forward shape whatever had hit us.
      const lj = qRotate(qConj(rot), d.jolt)
      stagX = lj[0]
      stagZ = lj[2]
      // grabForSupport (R4): probe along the jolt for something to hold.
      const reach = ctx.raycast([pos[0], pos[1] + 0.3, pos[2]], d.jolt, GRAB_REACH, { excludeSensors: true })
      if (reach !== null && !reach.body.isDynamic() && Math.abs(reach.normal[1]) < 0.5) {
        if (lj[2] < -0.42) support = 1
        else if (lj[2] < 0.55) support = lj[0] < 0 ? 2 : 3
        if (support !== 0) {
          // The grabbing arm(s) firm up over the caps, and the window
          // drains double — supported bodies recover, flailing ones ride
          // it out.
          if (support !== 3) tone.armL = Math.max(tone.armL, GRAB_TONE)
          if (support !== 2) tone.armR = Math.max(tone.armR, GRAB_TONE)
          if (d.stagger > 0) d.stagger--
        }
      }
    }
    // A player who is walking is a player who has CAUGHT themselves. Without
    // this the stumble plays its full window over a body the player is
    // already steering normally — full control on the ground, a stumble on
    // the torso, the two visibly unrelated. That disconnect is most of what
    // makes a stagger read as "my ragdoll is doing something else".
    //
    // Half a tick per tick (drop one on every other), so deliberate input
    // shortens the window by a third rather than erasing it: a shove still
    // lands, it just does not outlive the player's recovery. Same lever
    // grabForSupport uses, at half the strength — a hand on a wall beats
    // walking it off.
    if (d.stagger > 0 && d.stagger % 2 === 0 && ctx.possessor() !== null) {
      const mv = ctx.input().move
      if (mv[0] * mv[0] + mv[2] * mv[2] > RECOVER_INPUT * RECOVER_INPUT) d.stagger--
    }
  } else {
    if (d.staggerMax !== 0) d.staggerMax = 0
    if (d.jolt !== null) d.jolt = null
  }
  // `legsSolid` is a per-tick REQUEST and is consumed here: whoever wants it
  // asks again next tick or it lapses, so a move cannot leave a body's legs
  // solid behind it (the `hibernate` / `quiet` shape, self-limiting).
  const legsSolid = d.legsSolid
  d.legsSolid = false
  deriveUpright(ctx, d.stagger > 0, legsSolid, layout)

  // --- Locomotion read (the same derivations the pawn itself makes).
  const speed = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2])
  const local = qRotate(qConj(rot), vel) // body frame: nose −z, right +x
  const fwdFrac = speed > 0.01 ? -local[2] / speed : 1
  const latFrac = speed > 0.01 ? local[0] / speed : 0
  // Stride scales with LEG length (ADR 0007): a long-legged body covers more
  // ground per cycle, so its legs do not cycle frantically to keep up — and a
  // short one takes proportionally shorter steps instead of moon-walking. The
  // rig's drawn gait uses the same law on its own stride constant.
  d.phase += (speed * DT * TWO_PI) / (DRIVE_STRIDE * st.dims.legFactor)
  if (d.phase > TWO_PI) d.phase -= TWO_PI
  const ground = ctx.raycast(pos, [0, -1, 0], t.GROUND_RAY, { excludeSensors: true })
  const grounded = ground !== null && ground.distance <= t.GROUNDED_DIST

  // The register dials (R4): wobble lets a struck region swing through and
  // overshoot; gainScale is the world's grounded↔floppy knob.
  //
  // A STUMBLE is damped harder than a hit. Wobble buys overshoot, which is
  // exactly right for a 0.38 s flinch — it IS the impact read — and wrong
  // across a 1.25–2.5 s stagger window, where the same underdamping is a
  // body that rings for two seconds. Measured: it was ~a quarter of the
  // unnatural wiggle during a stumble.
  // Anticipation reveal: cap the replicated tone while bracing so the doll's
  // raised arms show through the blend (the stagger's own mechanism). At
  // braceT 0 every cap is exactly 1 — min(tone, 1) is the identity, so the
  // goldens never move.
  if (d.braceT > 0) {
    const capA = 1 - BRACE_REVEAL_ARMS * d.braceT
    const capC = 1 - BRACE_REVEAL_CORE * d.braceT
    tone.armL = Math.min(tone.armL, capA)
    tone.armR = Math.min(tone.armR, capA)
    tone.spine = Math.min(tone.spine, capC)
    tone.head = Math.min(tone.head, capC)
  }
  const pose = drivePose({
    grounded, crouch, speed, phase: d.phase, fwdFrac, latFrac, vy: vel[1],
    stagger: staggerFrac, staggerX: stagX, staggerZ: stagZ,
  })
  // The three arm overlays below are the predicates the caller's reach gate
  // excludes (no clutch, no brace, no stagger), so the pose's arm writes may
  // be parked for it only when none of them fires — decided once, here.
  const clutchFires = d.clutch > 0 && d.clutchPart !== '' && grounded
  const braceFires = d.braceT > 0.03 && d.braceDir !== null && grounded
  const grabFires = support !== 0
  applyPose(ctx, pose, tone, {
    wobble: t.DOLL_WOBBLE * (1 - STAGGER_DAMP * staggerFrac),
    gainScale: t.DOLL_MUSCLE_SCALE,
    arms: arms !== undefined && !clutchFires && !braceFires && !grabFires ? arms : undefined,
  })
  // --- Wound clutch overlay: one hand to the hurt, blended over the drive
  // pose's own target so it lifts out of the gait/stagger arm rather than
  // snapping. BEFORE grabForSupport's writes — a hand that could catch a
  // wall beats a hand pressing a wound (last write wins on a motor).
  if (clutchFires) {
    const w =
      Math.min(1, (d.clutchMax - d.clutch) / CLUTCH_RAMP) * Math.min(1, d.clutch / CLUTCH_FADE)
    if (w > 0.02) {
      const p = d.clutchPart
      const armWound = p === 'armL' || p === 'armR' || p === 'foreArmL' || p === 'foreArmR'
      // The wielding hand never clutches — its drawn arm is the gun arm
      // (the rig's dollArmsBusy gate) and a reach there would be invisible.
      const side = st.weapon !== null ? 'L' : d.clutchRight ? 'R' : 'L'
      // An arm wound is clutched like a shoulder wound: the opposite hand
      // presses its own upper chest, angled toward the hurt side. A true
      // cross-body grab is anatomically OUT OF REACH here — the shoulder
      // cones cap adduction at 0.35 rad (measured: the reach clamped at the
      // midline and read as flailing) — and half-crossing looked wrong where
      // a chest-press-toward-it reads fine.
      // NOT the death clutch's numbers, though it donated the vocabulary:
      // those were tuned for a body LYING DOWN, where gravity drops the folded
      // hand onto the chest. Standing, the same pitch reaches into space
      // (measured: hand 0.54 m in FRONT of the sternum) — upright wants a
      // LOW shoulder and a DEEP fold, so the hand curls back onto the body.
      // A leg wound barely moves the shoulder at all: the hands already hang
      // at the thighs, and lifting first (measured) carried the hand 0.4 m
      // AWAY from the wound before returning.
      const hi = p === 'head' ? 1.35 : p === 'torso' || armWound ? 0.35 : 0.2
      const fold = p === 'head' ? 2.2 : p === 'torso' || armWound ? 2.35 : 0.55
      // Splay rolls the whole fold-plane: at these low pitches the elbow fold
      // sweeps the hand up whatever plane the splay set, so INWARD roll is
      // what lands the hand on the midline (measured: at 0.12 the hand rode
      // up the front pinned at shoulder width, x never leaving 0.26). The
      // head press is the exception — a temple hold sits naturally OUTSIDE
      // the shoulder line. L inward is +, R inward is −.
      // The shoulder cone allows 0.35 rad of adduction — ask for exactly it.
      const splayIn = p === 'head' ? -0.3 : p === 'torso' || armWound ? 0.35 : 0.1
      const splay = splayIn * (side === 'L' ? 1 : -1)
      const k = t.DOLL_MUSCLE_SCALE
      track(ctx, `shoulder${side}`, qNlerp(pose[`shoulder${side}`], armFwd(hi, splay), w), SHOULDER_K * k, CLUTCH_TONE)
      bend(ctx, `elbow${side}`, pose[`elbow${side}`] * (1 - w) + fold * w, ELBOW_K * k, CLUTCH_TONE)
      // The head finds the wound — the glance is half of the read.
      const glance = spineRot(p === 'head' ? -0.25 : 0.35, (side === 'L' ? 1 : -1) * 0.3)
      track(ctx, 'neck', qNlerp(pose.neck, glance, w * 0.7), NECK_K * k, Math.max(tone.head, 0.6))
      // Leg wound: the struck leg BUCKLES — one fold-and-recover beat over
      // the clutch's opening ticks, on the WOUND's side (the clutch hand is
      // its own decision). sin envelope: give, bottom out, find it again.
      const legSide = p === 'thighL' || p === 'shinL' || p === 'footL' ? 'L'
        : p === 'thighR' || p === 'shinR' || p === 'footR' ? 'R' : null
      const elapsed = d.clutchMax - d.clutch
      if (legSide !== null && elapsed < BUCKLE_TICKS) {
        const b = dSin((3.141592653589793 * elapsed) / BUCKLE_TICKS)
        bend(ctx, `knee${legSide}`, pose[`knee${legSide}`] + BUCKLE_KNEE * b, KNEE_K * k, BUCKLE_TONE)
        track(
          ctx, `hip${legSide}`,
          qNlerp(pose[`hip${legSide}`], armFwd(BUCKLE_HIP, legSide === 'L' ? -0.08 : 0.08), b),
          HIP_K * k, BUCKLE_TONE,
        )
        bend(ctx, `ankle${legSide}`, -0.35 * b, ANKLE_K * k, BUCKLE_TONE)
      }
    }
  }
  // --- Anticipation overlay: arms fly toward the incoming threat, palms out;
  // the spine shies back off it and the head looks AT it — awareness is half
  // the read. Blended out of the drive pose by braceT, written before
  // grabForSupport (a hand that can catch a wall still wins its shoulder).
  if (braceFires) {
    const lj = qRotate(qConj(rot), d.braceDir!) // threat dir, body frame (nose −z)
    const w = d.braceT
    const k = t.DOLL_MUSCLE_SCALE
    const ahead = lj[2] < -0.35
    const fromL = !ahead && lj[0] < 0
    // Both palms out for a frontal threat; one arm flung wide toward a
    // lateral one, the far arm half-raised. Behind → no arms (shoulders
    // cannot), the hunch and the glance still play.
    const nearL = ahead ? armFwd(1.45, -0.35) : fromL ? armFwd(0.85, -1.2) : armFwd(0.7, -0.2)
    const nearR = ahead ? armFwd(1.45, 0.35) : !fromL ? armFwd(0.85, 1.2) : armFwd(0.7, 0.2)
    if (lj[2] < 0.35) {
      track(ctx, 'shoulderL', qNlerp(pose.shoulderL, nearL, w), SHOULDER_K * k, BRACE_ARM_TONE)
      track(ctx, 'shoulderR', qNlerp(pose.shoulderR, nearR, w), SHOULDER_K * k, BRACE_ARM_TONE)
      bend(ctx, 'elbowL', pose.elbowL * (1 - w) + 0.6 * w, ELBOW_K * k, BRACE_ARM_TONE)
      bend(ctx, 'elbowR', pose.elbowR * (1 - w) + 0.6 * w, ELBOW_K * k, BRACE_ARM_TONE)
    }
    // Shy back off the threat: pitch away a touch, tilt off its side.
    const away = spineRot(ahead ? 0.22 : 0.1, 0, lj[0] * 0.25)
    track(ctx, 'spine', qNlerp(pose.spine, away, w * 0.8), SPINE_K * k, Math.max(tone.spine, 0.7))
    // …and LOOK at it (yaw toward its side, slight down-tilt at a car).
    const look = spineRot(0.1, -lj[0] * 0.6, 0)
    track(ctx, 'neck', qNlerp(pose.neck, look, w * 0.9), NECK_K * k, Math.max(tone.head, 0.7))
  }
  // grabForSupport's reach OVERRIDES the drive pose on the grabbing
  // shoulder(s) — last write wins on a motor, so this is a clean layer.
  if (grabFires) {
    const k = SHOULDER_K * t.DOLL_MUSCLE_SCALE
    if (support === 1) {
      track(ctx, 'shoulderL', GRAB_FRONT_L, k, GRAB_TONE)
      track(ctx, 'shoulderR', GRAB_FRONT_R, k, GRAB_TONE)
    } else if (support === 2) track(ctx, 'shoulderL', GRAB_SIDE_L, k, GRAB_TONE)
    else track(ctx, 'shoulderR', GRAB_SIDE_R, k, GRAB_TONE)
  }
  // Publish LAST: the stagger caps and grabForSupport both edit `tone` above,
  // so anywhere earlier would replicate a number this tick already changed.
  // This is the whole render blend — drawn bone = slerp(rig, doll, 1 − tone).
  ctx.setTone(packTones(tone))
}

// Tone floors a hit knocks a region down TO (min-composed, so overlapping
// hits deepen). The struck zone goes soft; its neighbors sag a share —
// per-region profiles, never a global drop (ragdoll.md §6).
// The spine runs the stiffest muscle (7000), and damping scales with
// √(k·tone) — a chest hit must drop it HARD or the jerk gets eaten
// (measured: spine at 0.25 caps the torso at ~3.5° even with the ×4 kick).
const DIP_HEAD = { head: 0.06, spine: 0.35, arm: 0.7 }
const DIP_CHEST = { spine: 0.08, head: 0.4, armNear: 0.35, armFar: 0.6, leg: 0.8 }
const DIP_LEGS = { legNear: 0.15, legFar: 0.5, spine: 0.35 }
/** A hit that found an ARM. The struck arm goes nearly limp — deeper than any
 *  other region's near-dip — because this is the one case where the impulse
 *  lands on a light, unloaded segment: at a firmer tone the muscle simply eats
 *  the shot and the limb barely moves. The body itself stays composed; being
 *  shot in the arm should whip the arm, not fold the person. */
const DIP_ARM = { near: 0.1, far: 0.8, spine: 0.55, head: 0.7 }
/** Ceiling (m/s) on the velocity a single flinch may give the struck part.
 *  Chosen so it bites ONLY on segments lighter than ~7 kg — the forearm,
 *  upper arm, foot, shin — which are exactly the parts that became impulse
 *  targets with the 13-part anatomy. The thigh (8 kg), torso (25 kg) and
 *  pelvis never reach it, so every reaction that was tuned before this
 *  existed is bit-for-bit unchanged; the head (5.5 kg) is nominally capped
 *  but its neck cone was already the binding constraint (measured: 0.571 rad
 *  of snap here against 0.514 uncapped).
 *
 *  Swept headless: a pistol round on a forearm travels 97 cm uncapped, 44 cm
 *  here, 28 cm at 4.5. 44 cm reads as a hard whip without looking comic —
 *  but nobody has WATCHED it, so this is a first guess for the feel pass,
 *  not a settled number. */
const FLINCH_MAX_DV = 8
/** The impulse the dip tables were AUTHORED at (the deagle's 10 N·s) — at it,
 *  every dip is exactly its table value; see dollImpact's idScale. Exported so
 *  `shot-feedback.test.ts` can hold every shipped gun to a readable share of
 *  it rather than copying the number (ADR 0073). */
export const DIP_REF_IMPULSE = 10
// --- SUPPRESSION (ADR 0069): hits stacked inside a short window read as one
// escalating event, not N identical flinches. A stack fades in ~0.67 s; each
// live stack deepens the dips by GAIN; past the shelf the body stumbles —
// impulse honesty holds per ROUND (bullets flinch), but sustained fire is
// cumulative momentum and earns the middle shelf.
const ACCUM_DECAY = 1 / 40
const ACCUM_MAX = 3
const ACCUM_GAIN = 0.25
const ACCUM_STAGGER = 2.2
// A DOWN body's hit is localized, not re-tumbled: the capsule shove is gated
// off by the callers (the doll owns the body), and the struck part's kick is
// amplified instead — tone is already drained, so the slack limb takes the
// whole read. Measured on the struck-part probe: at 1.5 the joints ate the
// impulse down to ~1.05 m/s of post-solver limb speed (a sub-visible twitch);
// 2 lands ~1.4, a jolt you can see on a corpse.
const DOWN_KICK = 2

/**
 * Enter (or extend) the STAGGER window — the escalation's middle shelf
 * (IMPACTED → STAGGER → RAGDOLL, schizo ADR 0026 R3). Callers: the pawn's Δv
 * detector (a shove-class horizontal jolt — the pin itself carries the
 * jolt into the doll, so the limbs whiplash without any injected impulse)
 * and damage.ts (a hit whose impulse clears STAGGER_IMPULSE).
 */
export function dollStagger(d: DollState, ticks: number, jolt?: V3 | null): void {
  if (d.mode === 1) return // the tumble owns the body; a stagger is beneath it
  d.settle = SETTLE_TICKS
  d.stagger = Math.max(d.stagger, ticks)
  d.staggerMax = Math.max(d.staggerMax, d.stagger)
  if (jolt) d.jolt = jolt
}

// ---------------------------------------------------------------------------
// RAGDOLL mode (schizo ADR 0027) — the escalation's top shelf, ON THE PAWN. No
// entity swap, no ops: the doll that has been invisibly tracking the carrier
// simply takes over. Momentum continuity is free (the parts already move at
// capsule speed through the pin); identity continuity is the render blend at
// full weight (your character tumbles — VRM, outfit and all — not a double).
// Works for possessed AND parked pawns: everything here is reads + local
// physics, deterministic on every replica.
// ---------------------------------------------------------------------------

/** Capsule→pelvis follow rate while ragdolling — the capsule is the camera
 *  focus and the stream anchor, and raw tumble positions would shake both. */
const RAG_CAM_FOLLOW = 0.25
/** Move-stick magnitude that counts as "I am already going somewhere" at the
 *  moment the body stands, and the speed it leaves with — a step's worth, not
 *  a sprint; the stagger beat and the pawn's own acceleration take it from
 *  there. */
const RISE_MOVE_MIN = 0.3
const RISE_EXIT_SPEED = 2.1
/** A body wedged somewhere unresolvable still comes back (ticks). */
const RAG_FAILSAFE = 600
/**
 * Ticks a crash that RE-LAID its doll keeps the root solver-immovable
 * ([ADR 0118](../../../docs/decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)).
 *
 * ONE, because one is what the measurement says: a doll teleported onto its
 * carrier in the same tick its root goes dynamic came out of the first solver
 * step with ~80 rad/s on EVERY part — the limbs at 12-25 m/s and the whole
 * corpse launching to 82 m/s (worst seen: 351 m/s and 2.87 m off the ground).
 * The same teleport with the root still locked lands at 6.8-9.2 m/s, and
 * holding for 2 or 5 ticks measured identically to holding for 1 — the whole
 * event is the single step that follows the write.
 *
 * Neither half alone does it, which is why this is a hold and not a clamp:
 * the same teleport in the UPRIGHT regime (root locked, as it always is
 * there) settles at 2.2 m/s, and the same crash with no teleport at 7.0 m/s.
 * It takes a rigid displacement of thirteen jointed bodies AND a root that
 * became free on the same tick to pump the solver.
 */
const ROOT_HOLD_TICKS = 1
/** Fraction of a crash jolt's horizontal speed ADDED to the legs (and mass-
 *  balanced OUT of the torso+head) at entry — the bumper-strikes-low read.
 *  0 restores the uniform pre-sweep entry exactly. */
const LEG_SWEEP = 0.6
/** Vertical fraction of the jolt the swept legs get — the scoop that breaks
 *  the soles' friction so the pivot can happen at all. */
const LEG_SCOOP = 0.25

/**
 * Enter RAGDOLL: the crash detector's top shelf, and death (deadTicks > 0 —
 * no get-up, a corpse drain, then the respawn). A death landing mid-tumble
 * upgrades the crash in place.
 */
export function dollCrash(ctx: Ctx, st: PlayerState, opts?: { deadTicks?: number; wound?: number; jolt?: V3 }): void {
  const d = st.doll
  const { layout } = bodyLayout(st.morph)
  if (d.mode === 1) {
    if (opts?.deadTicks !== undefined && d.deadTicks === 0) {
      d.deadTicks = opts.deadTicks
      d.wound = opts.wound ?? -1
      d.ragTicks = 0
    }
    return
  }
  d.mode = 1
  d.bh = behaviorState()
  d.ragTicks = 0
  d.restBase = 0
  d.deadTicks = opts?.deadTicks ?? 0
  d.wound = opts?.wound ?? -1
  d.stagger = 0
  d.staggerMax = 0
  d.jolt = null
  d.settle = SETTLE_TICKS
  // A hibernating doll crashes like any other — but it must WAKE first:
  // relayIfStale only touches parts when the pelvis has drifted, and a
  // crash caught within STALE_DIST of a freshly-parked doll would otherwise
  // enter the tumble on sleeping bodies (a corpse frozen standing). The
  // grant must also not read as still-held through the tumble (driveDoll's
  // mode-1 branch never reaches the exit edge).
  if (d.hibernating) {
    d.hibernating = false
    for (const [name] of layout) ctx.part(name).wake()
  }
  // --- Position first: a parked pawn's doll goes muscle- AND pin-silent
  // after its settle window while the capsule keeps moving (script gravity,
  // contact pushes), so a long-parked NPC nudged off a ledge would enter
  // RAGDOLL at the doll's STALE pose — tumbling in mid-air where it used to
  // stand, or (under the teleport threshold) yanking its limbs when the pin
  // resumed. Re-lay the doll on the carrier whenever it has drifted, which
  // also gives every part the carrier's velocity.
  d.clutch = 0 // the tumble owns the arms now; behaviors clutch on their own terms
  const body = ctx.part('body')
  const bvel = body.velocity()
  const relaid = relayIfStale(ctx, st)
  // A re-lay is a TELEPORT of thirteen jointed bodies, and this tick is also
  // the tick the root goes dynamic. Hold the root for one step so the solver
  // resolves the write against an immovable pelvis — the crash that never
  // needed a re-lay keeps a free root from its first tick, as before.
  d.rootHold = relaid ? ROOT_HOLD_TICKS : 0
  // --- Then momentum: carry the capsule's velocity lead into the doll.
  //
  // Whether there IS a lead depends on which caller got here, and the two
  // disagree — hence the measure-don't-assume form:
  //   · the Δv detector (pawn.ts) runs AFTER driveDoll pinned the pelvis to
  //     this same velocity, so the delta is identically zero and this loop
  //     is a no-op. The pin already carried the jolt; that is what the call
  //     site's comment means.
  //   · death (damage.ts) applies the killing impulse to the capsule in this
  //     tick, AFTER the pin — so here the delta is the shot, and without
  //     this the corpse would drop straight down out of a body that was
  //     just knocked sideways.
  // Adding the delta (rather than assigning) preserves whatever relative
  // limb motion the tumble starts from.
  if (!relaid) {
    const pv = ctx.part('pelvis').velocity()
    const dvx = bvel[0] - pv[0]
    const dvy = bvel[1] - pv[1]
    const dvz = bvel[2] - pv[2]
    if (dvx !== 0 || dvy !== 0 || dvz !== 0) {
      for (const [name] of layout) {
        const part = ctx.part(name)
        const v = part.velocity()
        part.setVelocity([v[0] + dvx, v[1] + dvy, v[2] + dvz])
      }
    }
  }
  // --- The LEG SWEEP (combat-feel 3/5): a Δv-class crash is a vehicle or a
  // blast — something that hit the BODY low and hard. The pin carried the
  // jolt into the doll uniformly, which reads as a mannequin being bulldozed:
  // every part translating together, no rotation. A real bumper strikes the
  // legs: they leave first, the torso lags, and the body PIVOTS — which is
  // "over the bonnet", and it is pure momentum shaping, not animation.
  // Redistribute (never add) momentum: the legs take extra jolt, the upper
  // body gives some back, scaled so the doll's total momentum along the jolt
  // is unchanged (leg mass ≈ 23.3 kg, torso+head ≈ 30.3 → counter = 0.77·sweep).
  // Horizontal only — the vertical component stays everyone's equally.
  const oj = opts?.jolt
  if (oj !== undefined) {
    const jh = Math.sqrt(oj[0] * oj[0] + oj[2] * oj[2])
    if (jh > 1e-3) {
      const sweep = LEG_SWEEP * jh
      // Mass-balanced: thighs+shins ≈ 17.6 kg give against torso+head ≈ 30.3.
      const counter = sweep * (17.6 / 30.3)
      for (const [name] of layout) {
        // Thighs and shins only — the FEET stay out of it: they are in ground
        // contact at grip 1.1, and sweeping them just feeds the friction
        // (measured: with feet included the pivot barely moved).
        const lower = name === 'thighL' || name === 'thighR' || name === 'shinL' || name === 'shinR'
        const upper = name === 'torso' || name === 'head'
        if (!lower && !upper) continue
        const g = lower ? sweep : -counter
        const part = ctx.part(name)
        const v = part.velocity()
        // The bumper SCOOPS: swept legs also get a vertical kick, which is
        // what breaks the soles' friction grip and lets the pivot happen.
        part.setVelocity([v[0] + (oj[0] / jh) * g, v[1] + (lower ? LEG_SCOOP * jh : 0), v[2] + (oj[2] / jh) * g])
      }
    }
  }
  // The crash knocks the hands empty and locks the draw (the old swap's
  // bookkeeping, kept: a crash must never auto-draw mid-tumble), and arms
  // the detector cooldown so the tumble's own jolts can't re-trigger.
  st.held = null
  st.weapon = null
  st.stowing = null
  st.pendingWear = null
  st.drawLockUntil = ctx.tick + st.t.RAGDOLL_COOLDOWN_TICKS
  st.ragdollCooldown = st.t.RAGDOLL_COOLDOWN_TICKS
  st.prevVel = null
  // --- AND IT LETS GO OF THE SEAT.
  //
  // A tumbling body cannot also be riding a mount, and until this line it
  // tried to be both: `driveDoll`'s mode-1 branch and `pawn.ts`'s both return
  // long before the seat pin runs, so a rider that ragdolled simply stopped
  // being pinned — while the vehicle drove on and the seat stayed marked
  // occupied. Measured on both vehicles: a player killed at speed left their
  // corpse 11.7 m behind the truck and 6.5 m behind the wheelchair, still
  // holding the seat nobody else could take, and then RESPAWNED back into it.
  //
  // The wheelchair is what surfaced it — a truck driver sits behind a door and
  // is hard for a zombie to reach at all — but the bug was never the
  // wheelchair's, which is why the fix is here, on the one edge where a body
  // becomes a ragdoll, rather than in a vehicle script.
  //
  // Fired ONCE, on this edge, because that is what an edge is for: the
  // per-tick spelling would re-request across the whole round trip a hub
  // takes to answer. A `hideRider` seat is exempt and must be — that seat is
  // a mount the body IS (the pre-0027 ragdoll swap), not a chair it sits in,
  // and unseating from it is the mount's own business.
  const riding = ctx.ownerSeat()
  if (riding !== null && !riding.hideRider) ctx.unseat()
}

/** One RAGDOLL tick: derive the regime, follow the pelvis, run the behavior
 *  stack, resolve the exit (get-up / failsafe / the corpse timer). */
function ragdollTick(ctx: Ctx, st: PlayerState, layout: [string, V3][]): void {
  const d = st.doll
  d.ragTicks++
  // Regime derivation, every tick (the runtime-mutator discipline — see
  // deriveUpright for its mirror and for why remembering is not an option):
  // pelvis FREE, every part colliding with the world, the capsule ghosted.
  const pelvis = ctx.part('pelvis')
  // Normally FREE — the tumbling root is what a ragdoll is. The one exception
  // is the step right after a crash re-laid the doll (ROOT_HOLD_TICKS).
  const rootHeld = d.rootHold > 0
  if (rootHeld) d.rootHold--
  pelvis.setLockedMotion(rootHeld, rootHeld)
  for (const [name] of layout) ctx.part(name).setCollisionGroups(DOLL_GROUP, DOLL_STAGGER_FILTER)
  const body = ctx.part('body')
  body.setCollisionGroups(PAWN_GROUP, 0)
  setSoleGrip(ctx, SOLE_GRIP) // the get-up overrides this while placing a foot

  // The capsule follows the pelvis, smoothed — camera and net anchor.
  const bp = body.position()
  const pp = pelvis.position()
  body.setPosition([
    bp[0] + (pp[0] - bp[0]) * RAG_CAM_FOLLOW,
    bp[1] + (pp[1] - bp[1]) * RAG_CAM_FOLLOW,
    bp[2] + (pp[2] - bp[2]) * RAG_CAM_FOLLOW,
  ])
  body.setVelocity([0, 0, 0])

  // The R1 behavior stack acts the crash out on THIS skeleton — same
  // joints, same muscles: brace → tumble → settle → staged get-up, or the
  // corpse drain + wound clutch when deadTicks marks a death.
  // SHOT WHILE DOWN (combat-feel 4/5): a hit on a downed body latched the
  // clutch (dollImpact runs in every mode); resolve it to the behaviors'
  // zone vocabulary and let the SETTLED body press its new wound. The mod
  // scene calls this "on-ground injuries" and singles it out — a body that
  // reacts to being shot while down is the difference between down and dead.
  if (d.clutch > 0) d.clutch--
  const hurtZone = d.clutch <= 0 || d.clutchPart === '' ? -1
    : d.clutchPart === 'head' ? 0
    : d.clutchPart.startsWith('thigh') || d.clutchPart.startsWith('shin') || d.clutchPart.startsWith('foot') ? 2
    : 1
  // The QUIET tumble (DollState.quiet): physics still runs, the behaviour
  // stack does not. This is the ragdoll's whole cost — measured at 200
  // zombies, a tumbling body runs ~0.12 ms/tick against a hibernating one's
  // ~0.02, and mode 1 blocks the hibernate grant outright, so driving through
  // a horde switches ADR 0012's crush LOD off for exactly the bodies the truck
  // just made. `done` stays false: a quiet body never decides it has finished
  // getting up, because it never started.
  const done = d.quiet
    ? false
    : ragdollBehavior(ctx, d.bh, d.deadTicks, d.wound, st.t.DOLL_MUSCLE_SCALE, st.dims.heightFactor, {
        zone: hurtZone,
        hold: d.clutchMax > 0 ? d.clutch / d.clutchMax : 0,
      })

  if (d.deadTicks > 0) {
    if (d.ragTicks >= d.deadTicks) dollRespawn(ctx, st)
    return
  }
  // The failsafe rescues WEDGED bodies, not players lying down on purpose —
  // a deliberate rest (SETTLED, beat served, possessor quiet) doesn't count
  // against it. The clock is since-last-rest, not since-crash.
  if (d.bh.resting) d.restBase = d.ragTicks
  if (done || d.ragTicks - d.restBase > RAG_FAILSAFE) dollRecover(ctx, st)
}

/**
 * Stand back up: the capsule re-solidifies where the body ended (feet on
 * whatever floor is under the pelvis) and the doll returns to tracking —
 * the muscles pull it from the get-up crouch into the stance, so the
 * handback is a motion, not a cut. E skips the lie-down through here too.
 */
export function dollRecover(ctx: Ctx, st: PlayerState): void {
  const d = st.doll
  if (d.mode !== 1) return
  const body = ctx.part('body')
  // Stand the capsule on the FEET, not under the pelvis. The get-up now
  // finishes with the body genuinely upright over its own feet, so the feet
  // are where the pawn should be — taking the pelvis instead put the capsule
  // wherever the hips happened to have ended up, which mattered a great deal
  // back when the body was still horizontal at hand-back.
  const fl = ctx.part('footL').position()
  const fr = ctx.part('footR').position()
  const fx = (fl[0] + fr[0]) * 0.5
  const fz = (fl[2] + fr[2]) * 0.5
  const pp = ctx.part('pelvis').position()
  const floor = ctx.raycast([fx, pp[1], fz], [0, -1, 0], 2.5, { excludeSensors: true })
  const y = floor !== null ? pp[1] - floor.distance + st.t.CAPSULE_HALF + 0.02 : pp[1] + 0.2
  body.setPosition([fx, y, fz])
  // Hand back INTO motion, not into a stand-still. A get-up that ends in an
  // idle costs the player a beat of dead time before they can move, and the
  // shipped convention is the opposite: GTA V's get-ups terminate straight
  // into `walk_starts` / `run_starts` rather than a stand. If the player is
  // already holding a direction, leave with a step's worth of speed in it.
  const mv = ctx.possessor() !== null ? ctx.input().move : [0, 0, 0]
  const mag2 = mv[0] * mv[0] + mv[2] * mv[2]
  if (mag2 > RISE_MOVE_MIN * RISE_MOVE_MIN) {
    const inv = RISE_EXIT_SPEED / Math.sqrt(mag2)
    // The move stick is in the pawn's yaw frame, like every other input read.
    const w = qRotate(body.rotation(), [mv[0] * inv, 0, mv[2] * inv])
    body.setVelocity([w[0], 0, w[2]])
  } else {
    body.setVelocity([0, 0, 0])
  }
  exitRag(ctx, st, 0.55)
  // A beat of stagger after standing — the knees find themselves.
  st.staggerTicks = Math.max(st.staggerTicks, 15)
}

/** The corpse timer fired: back to full health at the recorded spawn (or
 *  standing in place for a pawn that never possessed one). */
function dollRespawn(ctx: Ctx, st: PlayerState): void {
  const body = ctx.part('body')
  if (st.spawnPos !== null) {
    body.setPosition(st.spawnPos)
  } else {
    const pp = ctx.part('pelvis').position()
    const floor = ctx.raycast(pp, [0, -1, 0], 2.5, { excludeSensors: true })
    body.setPosition([pp[0], floor !== null ? pp[1] - floor.distance + st.t.CAPSULE_HALF + 0.02 : pp[1] + 0.2, pp[2]])
  }
  body.setVelocity([0, 0, 0])
  st.health = st.t.MAX_HEALTH
  st.staggerTicks = 0
  st.lastHit = null
  st.ragdollCooldown = 60 // spawn grace, as at first spawn
  exitRag(ctx, st, 1)
  // The next track tick's teleport-snap lays the doll out at the new spot
  // (spawn is > SNAP_DIST away); an in-place respawn just stands up.
}

/**
 * Re-lay the doll on its carrier if it has drifted off it, and say whether it
 * did. THE guard every REGIME CHANGE needs, in one place because both of them
 * need exactly it.
 *
 * The standing regime carries the doll by teleporting a SOLVER-IMMOVABLE root
 * (`deriveUpright` locks the pelvis) to the carrier every tick. That is fine
 * while the gap is a tick of walking, and violent when it is not: the joint
 * chain has to reconcile a rigid displacement against an infinite-mass root
 * inside one step, and the far end of the longest chain absorbs it. Measured
 * on a get-up that ended 0.375 m off its capsule: the LEFT ELBOW — a rigid
 * 0.332 m constraint — separated to 4.223 m for a single tick before snapping
 * back, which is the arm seen flailing and then returning to its spot.
 *
 * `dollCrash` has guarded its own entry from the start (its comment even names
 * the failure: "yanking its limbs when the pin resumed"). The EXIT never did —
 * a regime change is a regime change whichever way it runs, and a doll that
 * enters one from the wrong pose is wrong for as long as it takes the solver
 * to notice.
 */
function relayIfStale(ctx: Ctx, st: PlayerState): boolean {
  const { layout, pelvis: PELVIS_OFFSET } = bodyLayout(st.morph)
  const body = ctx.part('body')
  const bp = body.position()
  const brot = body.rotation()
  const tgt = vAdd(bp, qRotate(brot, PELVIS_OFFSET))
  const pp = ctx.part('pelvis').position()
  const sx = pp[0] - tgt[0]
  const sy = pp[1] - tgt[1]
  const sz = pp[2] - tgt[2]
  if (sx * sx + sy * sy + sz * sz <= STALE_DIST * STALE_DIST) return false
  layoutDoll(ctx, bp, brot, body.velocity(), layout)
  return true
}

/** Shared exit: relock the root, re-ghost the doll, restore the capsule's
 *  groups, and hand the tones a recovery starting point (the render blend
 *  eases out as they climb back to 1). */
function exitRag(ctx: Ctx, st: PlayerState, toneAfter: number): void {
  const d = st.doll
  d.mode = 0
  d.bh = behaviorState()
  d.clutch = 0
  d.ragTicks = 0
  d.deadTicks = 0
  d.wound = -1
  d.rootHold = 0
  const tone = d.tone
  tone.head = tone.spine = tone.armL = tone.armR = tone.legL = tone.legR = Math.min(toneAfter, 1)
  // Lay the doll back onto its carrier BEFORE the upright regime relocks the
  // root, or the next tick's pin drags a now-immovable pelvis across the gap
  // and ejects a limb doing it (see relayIfStale). A rise routinely ends a
  // couple of hand-widths off the capsule, which is exactly the band that is
  // too small for the tracking path's own SNAP_DIST to catch and far too big
  // for one solver step to absorb.
  relayIfStale(ctx, st)
  // Restore the upright regime IMMEDIATELY rather than waiting for the next
  // tick's derive: physics steps once more after this returns, and a capsule
  // still ghosted for that step falls through the floor. Same function, so
  // there is exactly one definition of what "upright" means physically.
  deriveUpright(ctx, false, false, bodyLayout(st.morph).layout)
  st.prevVel = null
  d.settle = SETTLE_TICKS
}

/**
 * Which doll part a hit found.
 *
 * The wire carries three zones — head / chest / legs — because that is what
 * scales DAMAGE, and the capsule is a single collider so the ray itself only
 * ever says "the pawn". But the hit POINT knows more than the zone does, and
 * throwing that away is what made shot arms sit still: every chest-zone hit
 * drove the TORSO, so an arm got a tone dip and nothing to push it (measured
 * 5.9 cm of travel, all of it the whole body being shoved). The leg zone had
 * the same coarseness from hip to sole.
 *
 * Lateral offset separates arm from chest — the torso is 0.36 wide and the
 * arms hang at ±0.26 — and height picks the segment within a limb.
 *
 * Pure and exported so the routing is testable WITHOUT stepping physics:
 * joints redistribute an impulse across a whole limb inside one tick, which
 * makes "who is moving afterwards" a useless witness for "who was hit".
 */
export function impactPart(zone: number, lp: V3): string {
  const side = lp[0] >= 0 ? 'R' : 'L'
  if (zone === 0) return 'head'
  if (zone === 2) {
    return lp[1] > KNEE_Y ? `thigh${side}` : lp[1] > ANKLE_Y ? `shin${side}` : `foot${side}`
  }
  if (Math.abs(lp[0]) > TORSO_HALF_W) return lp[1] > ELBOW_Y ? `arm${side}` : `foreArm${side}`
  return 'torso'
}

/**
 * A sequenced hit lands (damage.ts): put the shot's impulse on the struck
 * doll part and dip the struck region's tone. Zone is damage.ts's vocabulary
 * (0 head / 1 chest / 2 legs); `oct` the body-local from-octant (0 = dead
 * ahead, clockwise). Physics does the acting from here — direction, depth,
 * and recovery all fall out of the impulse + tone + muscles.
 */
export function dollImpact(ctx: Ctx, d: DollState, zone: number, oct: number, hit: HitEvent, t: PawnTuning, struckPart?: string): void {
  // A PARKED pawn's doll has gone silent (the settle gate) — restart the
  // window so the muscles run the reaction and the tone recovery, then
  // sleep again. Neutral scripts run identically on every replica.
  d.settle = SETTLE_TICKS
  const tone = d.tone
  // Suppression stacks (constants above). Event-time decay: a fresh hit
  // after a quiet spell computes to exactly 1, so a lone shot's dips are
  // byte-identical to the day the tables were tuned.
  d.hitAccum = Math.min(ACCUM_MAX, Math.max(0, d.hitAccum - (ctx.tick - d.hitTick) * ACCUM_DECAY) + 1)
  d.hitTick = ctx.tick
  const suppress = 1 + (d.hitAccum - 1) * ACCUM_GAIN
  // WEAPON REACTION IDENTITY (combat-feel 4/5): the dip tables were authored
  // watching the deagle (impulse 10), so 10 is the reference and the deagle
  // is bit-identical to the day they were tuned. Everything else scales its
  // dip DEPTH by its own impulse — the number every FireSpec already carries:
  // the rifle's light fast rounds (7) pepper at s 0.7 where the .50AE slams
  // at 1, and a future shotgun (25+) hits the 1.4 cap instead of zeroing
  // every muscle. Floor 0.5: even a BB visibly flinches.
  const idScale = Math.min(1.4, Math.max(0.5, hit.impulse / DIP_REF_IMPULSE)) * suppress
  const dip = (k: keyof Tones, v: number): void => {
    tone[k] = Math.min(tone[k], Math.max(0.02, 1 - (1 - v) * idScale))
  }
  // Which SIDE was struck: the hit point's body-local x (right = +).
  const body = ctx.part('body')
  const lp = qRotate(qConj(body.rotation()), [
    hit.point[0] - body.position()[0],
    hit.point[1] - body.position()[1],
    hit.point[2] - body.position()[2],
  ])
  const right = lp[0] >= 0
  // The struck part: the caller's narrow-phase answer (ADR 0069 — the part
  // the bullet actually crossed) when it has one, the capsule-surface
  // inference otherwise. Dip families branch on the PART, so a raised
  // forearm taking a chest-height round reacts as an arm.
  const part = struckPart ?? impactPart(zone, lp)
  const armHit = ARM_PARTS.has(part)
  // Side-ness: an arm/leg part names its own side; everything else takes the
  // hit point's (which is what the inference used too).
  const partRight = armHit || part.startsWith('thigh') || part.startsWith('shin') || part.startsWith('foot')
    ? part.endsWith('R')
    : right
  if (part === 'head') {
    dip('head', DIP_HEAD.head)
    dip('spine', DIP_HEAD.spine)
    dip('armL', DIP_HEAD.arm)
    dip('armR', DIP_HEAD.arm)
  } else if (part === 'torso') {
    dip('spine', DIP_CHEST.spine)
    dip('head', DIP_CHEST.head)
    // A side hit softens the near arm harder (octants 1–3 = from the right).
    const fromRight = oct >= 1 && oct <= 3
    const fromLeft = oct >= 5 && oct <= 7
    dip('armR', fromRight ? DIP_CHEST.armNear : fromLeft ? DIP_CHEST.armFar : DIP_CHEST.armNear)
    dip('armL', fromLeft ? DIP_CHEST.armNear : fromRight ? DIP_CHEST.armFar : DIP_CHEST.armNear)
    dip('legL', DIP_CHEST.leg)
    dip('legR', DIP_CHEST.leg)
  } else if (armHit) {
    // An ARM. The struck arm goes slack so the impulse can throw it; the
    // body itself stays composed.
    dip(partRight ? 'armR' : 'armL', DIP_ARM.near)
    dip(partRight ? 'armL' : 'armR', DIP_ARM.far)
    dip('spine', DIP_ARM.spine)
    dip('head', DIP_ARM.head)
  } else {
    // A leg. The tone dip is per-LEG whichever segment was hit — a leg is one
    // tone region from hip to sole.
    dip(partRight ? 'legR' : 'legL', DIP_LEGS.legNear)
    dip(partRight ? 'legL' : 'legR', DIP_LEGS.legFar)
    dip('spine', DIP_LEGS.spine)
  }
  // Latch the wound clutch: which part, and which HAND goes to it — the
  // near-side hand, except an arm wound, which the OPPOSITE hand crosses to
  // (the struck arm just went to tone 0.1; it cannot clutch anything).
  d.clutchPart = part
  d.clutch = CLUTCH_TICKS
  d.clutchMax = CLUTCH_TICKS
  d.clutchRight = armHit ? !partRight : right
  if (hit.impulse > 0) {
    const target = ctx.part(part)
    // Cap the flinch by the STRUCK PART'S OWN MASS, not by the impulse alone.
    // DOLL_KICK is a dramatic multiplier that was tuned when every hit landed
    // on the torso (25 kg) or a thigh (8 kg). Route the same impulse onto a
    // 1.5 kg forearm and it becomes 37 m/s: measured, the hand travelled 97 cm
    // off one pistol round. A bullet really does whip a forearm harder than a
    // chest, so the fix is a ceiling on how fast a flinch may throw a limb,
    // not a smaller kick — heavy segments never reach the cap and keep their
    // tuning exactly.
    // ALREADY down only (ragTicks > 0), never the killing tick itself — the
    // crash entry runs first, so mode alone cannot tell them apart, and a
    // 1.5× kick on a fresh low-tone corpse is the launch pathology ADR 0033
    // measured. The mortal beat is the drain + wound press, not extra energy.
    const downMul = d.mode !== 0 && d.ragTicks > 0 ? DOWN_KICK : 1
    const kick = Math.min(hit.impulse * t.DOLL_KICK * downMul, target.mass() * FLINCH_MAX_DV * downMul)
    target.applyImpulseAt(vScale(hit.dir, kick), hit.point)
  }
}

/** Has suppression crossed its shelf while the body still stands? The caller
 *  applies the stumble (dollStagger + its own carrier slow) so the movement
 *  and the doll stumble together, exactly like the impulse shelf. */
export const suppressedStumble = (d: DollState): boolean =>
  d.hitAccum >= ACCUM_STAGGER && d.stagger <= 0 && d.mode === 0

/**
 * Escalation's middle shelf, both ways in (R3 + ADR 0069): a shove-class
 * impulse staggers on top of its flinch — both stock guns sit under the bar
 * (impulse honesty: bullets flinch; melee/charges stumble) — and stacked
 * bullet-class hits earn the SAME stumble through suppression, because
 * sustained fire is cumulative momentum. The window scales with the impulse
 * (capped ×2); the horizontal push direction feeds grabForSupport's probe
 * (R4), and `staggerTicks` slows the carrier so the body and the movement
 * stumble together. Shared by the pawn and every creature that mirrors its
 * onHit (the zombie).
 */
export const hitStagger = (st: PlayerState, hit: HitEvent): void => {
  const t = st.t
  const w =
    hit.impulse >= t.STAGGER_IMPULSE && st.doll.mode === 0
      ? Math.round(t.STAGGER_BODY_TICKS * Math.min(2, hit.impulse / t.STAGGER_IMPULSE))
      : suppressedStumble(st.doll)
        ? t.STAGGER_BODY_TICKS
        : 0
  if (w === 0) return
  const hl = Math.sqrt(hit.dir[0] * hit.dir[0] + hit.dir[2] * hit.dir[2])
  dollStagger(st.doll, w, hl > 0.3 ? [hit.dir[0] / hl, 0, hit.dir[2] / hl] : null)
  st.staggerTicks = Math.max(st.staggerTicks, w)
}

