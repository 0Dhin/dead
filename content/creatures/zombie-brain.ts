/**
 * Shared zombie entity factory.
 *
 * Each variant (normal, tiny, tank, super) calls this with its own tuning
 * and colors. The brain is identical — only the surface constants differ.
 */

import {
  AnimFlags,
  DT,
  AnimState,
  capsule,
  dCos,
  dSin,
  defineEntity,
  deriveBodyDims,
  flinchAction,
  morphOf,
  qConj,
  qNlerp,
  qRotate,
  slot,
  vScale,
  type Ctx,
  type V3,
  type EntityDef,
  type HitEvent,
  type Q4,
} from '@schizo/engine'
import {
  DEFAULT_PAWN_TUNING,
  DOLL_GROUP,
  SEVER_PARTS,
  DOLL_STAGGER_FILTER,
  ELBOW_K,
  PAWN_FILTER,
  PAWN_GROUP,
  SHOULDER_K,
  armFwd,
  armSlot,
  bend,
  crowdSep,
  flushArms,
  dollCrash,
  dollImpact,
  dollJoints,
  dollParts,
  dollStagger,
  driveDoll,
  state,
  track,
  yawFacingWall,
  hitStagger,
  partJoint,
  selectStruckPart,
  type PawnTuning,
  type PlayerState,
} from '@schizo/body'
import { CLIPS } from '../clips/sample'
import { emptyPose, retargetToDoll } from '../clips/retarget'
import { reportDeath, spawnWave, waveHeadshotLethal, waveHealth } from './waves'
import { BUFF_DAMAGE, BUFF_KILL, peekBuff, timeScaleOf, tryDrop } from './powerups'
import {
  CORPSE_FROZEN_STRIDE,
  CORPSE_LINGER,
  CORPSE_SOLID,
  CORPSE_THAW_HOLD,
  DOLL_PART_NAMES,
  LIMB_LINGER,
  atRest,
  evict,
  evicting,
  freezingEarly,
  reportCorpse,
  retire,
  retireTotal,
} from './corpse'
import {
  HORDE_LOD,
  STILL_SQ,
  askHibernate,
  askQuietTumble,
  bandRadiusOf,
  claimAttack,
  claimPhantomFlip,
  estimateRanks,
  holdAttack,
  lodSkipsThink,
  markOf,
} from './kit'

// --- Shared constants (identical across variants) ---
// Prim height: the skull rides near the top of the capsule when procgen owns
// the pose. (A clip-era foot-planted hunch dropped it to 0.08; reverted.)
//
// EXPORTED for `site/test/dismember.test.ts`, which has to aim at an arm and
// therefore has to know where the arm band IS. It used to hardcode a height,
// which was silently a HEAD shot the moment this moved — four tests failed
// claiming dismemberment was broken when the aim had simply gone stale. A test
// that derives its aim from these cannot rot that way again.
export const HEAD_LY = 0.55 // hit height / capsuleHalf above which it is the head
export const LEG_LY = -0.2 // …and below which it is a leg
export const ARM_LATERAL = 0.6
/** Share of walking speed gone when the water reaches `WADE_FULL` — the
 *  flow raster's own wade gate (`FLOW_MAX_WADE`), restated here because the
 *  engine's index does not export it and a brain imports nothing but the
 *  index. */
const WADE_SLOW = 0.7
const WADE_FULL = 1.2

const LIMP_SLOW = 0.55
const SLACK_LEG = 0.25
/** Muscle tone a ruined ARM is capped at while it stays attached
 *  (LIMB_DETACH off). Far under SLACK_ARMS, so a dead arm hangs and swings off
 *  the gait instead of reaching with the live one — and not 0, for the reason
 *  SLACK_LEG is not 0: a limb with no tone at all rests against its cone stop
 *  rather than hanging from it. An arm carries no weight, so it sits far lower
 *  than a leg can. */
const DEAD_ARM_TONE = 0.08
/** …and a ruined NECK, which lolls. A little higher — the head is heavy and
 *  the neck cone is short. */
const DEAD_HEAD_TONE = 0.1
const WALL_PROBE = 1.0 // m chest-height probe — a wall in the face ends the leg early
const SENSE_RANGE = 12 // m — gaze + lurch. Past this they still SMELL you (AGGRO_RANGE); they just don't spend the ray.
const AGGRO_RANGE = 20 // m — sleepDist. Fog-band walk-in. Past this the plaza rests.
// --- PHANTOM (ADR 0047) — a far walker leaves the broadphase entirely.
// The chain must stay strictly ordered: PHANTOM_ON > PHANTOM_OFF >
// PHANTOM_URGENT > HORDE_LOD.sleepDist, so a body is always physical again
// well before its doll could be asked to wake.
const PHANTOM_ON = 34 // m — demote past this. 8 m of hysteresis over OFF, because a flip is a broadphase transition (the setEnabled lesson)
const PHANTOM_OFF = 26 // m — promote inside this. 6 m over sleepDist(20): the doll LOD never meets a phantom
const PHANTOM_URGENT = 22 // m — a pawn this close promotes PAST the flip budget; a refused promote here is a body a bullet passes through
const PHANTOM_FLIPS = 12 // flips/tick across the horde — a truck at 30 m/s crossing the OFF ring still promotes a dense field with metres to spare
const PHANTOM_GROUND_THINKS = 25 // thinks (~1.2 s at stride 3) between MANDATORY floor rechecks: no physics can catch a phantom whose cached floor despawned, so a clock must
const PHANTOM_GROUND_EASE = 0.25 // per-tick pull onto the held floor height — a landing settles in ~4 ticks; exact on flat ground once converged
const PHANTOM_HEAVY_R = 15 // m — an UNMANNED heavy mover promotes what it bears near: a driven truck carries its pawn (the distance ring covers it), a runaway carries nothing. 30 m/s + a think of latency still rebuilds the collider metres ahead
const PHANTOM_HEAVY_MASS = 300 // kg — the doll brace's own THREAT_MASS: what can flatten a body is what must not pass through one
const PHANTOM_HEAVY_V2 = 9 // (m/s)² — 3 m/s. A PARKED truck beside a resting field must never promote it; only a mover does
const REACH = 1.1 // m — press to crowd-force range and loom; never orbit the target
const TURN_BLEND = 0.11 // per-tick heading — they used to turn like barges; you could stroll a circle around a pack
const WANDER_MIN = 180 // ticks — a wander leg lasts 3 s…
const WANDER_JITTER = 300 // …to 8 s, so a pack drifts apart instead of marching
const REST_MIN = 480 // ticks — 8 s… the plaza rest. Do not shorten.
const REST_JITTER = 720 // …to 20 s
const SIGHT_HOPS = 4
const SIGHT_SKIN = 0.05 // m nudge past a hit, so the next ray can't re-hit it
const SIGHT_PERIOD = 4
/**
 * THE RAY BUDGET (2026-08-24). After ADR 0045 removed the island poll, a
 * crush tick was ~56 % Rapier step and ~33 % zombie brains — and the brains'
 * cost is mostly rays: the per-think ground probe (~200/tick at crush-400),
 * the gaze hops, and the wander wall probe. Each species below gets a cache
 * with an invalidation rule that is CORRECT BY CONSTRUCTION for what the ray
 * actually answers, never a blind cooldown — a blind cooldown is how a
 * zombie walks through a wall for a quarter second.
 */
/** Deep-pile gaze stretch: a zombie whose last sight check counted this many
 *  bodies between it and the target re-checks at SIGHT_PERIOD × the
 *  multiplier. Three ranks deep it is invisible from the outside whatever it
 *  does, and in a crush the deep interior is most of the pile — the front
 *  ranks (0–2) keep the fast cadence, and the ATTACK_RANGE bypass is
 *  untouched, so nothing about a zombie you can actually see slows down. */
const GAZE_DEEP_RANKS = 3
const GAZE_DEEP_MULT = 3
/**
 * Ground-probe cache. The ray feeds exactly one boolean — grounded, i.e.
 * "apply fall gravity or not" — and the capsule's placement belongs to
 * physics either way. A cached GROUNDED answer stands while all three hold:
 *
 *  · the body has not moved vertically since the probe (`GROUND_DRIFT`) —
 *    walking off a ledge or up a ramp invalidates by the geometry itself;
 *  · it is not obviously falling (`vy > GROUND_FALL_VY`) — the fastest
 *    tell, ~0.1 s into any drop;
 *  · the safety recheck has not elapsed (`GROUND_RECHECK` thinks).
 *
 * A cached NOT-grounded answer is never trusted: falling is transient, rare,
 * and the landing wants tick-accurate detection.
 */
const GROUND_RECHECK = 15 // thinks — ~0.5 s at full rate; a net, not the mechanism
const GROUND_DRIFT = 0.25 // m of vertical travel since the probe that invalidates it
const GROUND_FALL_VY = -1 // m/s — obviously airborne, always probe
/**
 * Wander wall-probe cache, and this one is geometric rather than temporal:
 * the probe asks "is a STATIC wall within WALL_PROBE ahead", walls do not
 * move, so a CLEAR answer remains provably clear until the body has either
 * travelled half the probe's length or turned enough to be asking about a
 * different corridor. A blocked answer is never cached — blocked immediately
 * picks a new leg, which turns the heading, which invalidates anyway.
 */
const WALL_RECHECK_M2 = 0.25 // (0.5 m)² of travel — half the 1.0 m probe
const WALL_TURN_DOT = 0.94 // cos ~20° — the heading has become a different question
const ATTACK_RANGE = 1.3 // m — start winding up just past reach, so the lunge closes it
const SWIPE_LIFT = 2.0
const SWIPE_WINDUP = 18 // ticks — 0.3 s telegraph; still readable, less of a free hit
const SWIPE_COOLDOWN = 100 // ticks — 1.67 s between swipes
const SLOT_SWING = 1.05
const SLOT_FADE = 8
const SURGE_PERIOD = 240 // ticks — a personal surge window every 4 s
const SURGE_TICKS = 48 // …of which 0.8 s is the burst
/** The golden fraction. Exported because the Director strides morphs by it
 *  too, and a magic literal in two files is a literal that can be retyped
 *  wrong in one of them. */
export const GOLDEN_FRAC = 0.618033988749895

/**
 * THE ZOMBIE'S OWN ACTION NAMESPACE.
 *
 * The one-shot id space is per-def — "the deagle's own action namespace
 * (per-def, like anim flags)" — which is why two guns can both call their shot
 * `1`. A RIGGED creature is the exception: the drawn rig also consults a shared
 * table of stock actions, so a low id there collides with one of those. The
 * zombie used to fire `1` for its swipe, and `AnimAction.WAVE` is `1` — a
 * landed swipe reached `ACTIONS[1]` and drew the friendly WAVE emote over the
 * strike. `AnimAction`'s own comment reserves "32 up" for exactly this, and the
 * pawn already sits there (`ACTION_EQUIP = 32`).
 */
export const ZOMBIE_ACTION = {
  /** Swipe landed — the audio one-shot, and the edge the hit rides out on. */
  SWIPE: 32,
  /** The 0-crossing: the same edge that reports the kill to the wave ledger. */
  DEATH: 33,
  /** First sight of a target — see the yell in `kit.view.ts`. */
  YELL: 34,
} as const
const frac = (n: number): number => n - Math.floor(n)
const SLACK_HEAD = 0.8
const ARMS_OUT = true
const REACH_PITCH = 1.05 // rad shoulder target fwd of hang; slack tone sags it to ~2/3
const REACH_SPLIT = 0.15 // rad the R arm hangs under the L — broken symmetry reads dead, not drilled
const REACH_SPLAY = 0.16 // rad outward, past the gait's 0.06 — hands wider than the hips
const REACH_SWAY = 0.12 // rad of alternating bob riding the doll's own gait phase
const REACH_ELBOW = 0.35 // slack forearm droop — straighter than the gait's swing fold
const WINDUP_PITCH = 1.5 // the gather: arms rear high…
const WINDUP_SPLAY = 0.45 // …and wide over the windup's stiffening tone
const WINDUP_ELBOW = 0.9 // cocked, so the strike's release swings the forearms down

// --- THE SWIPE, ACTED OUT (docs/animation-scale.md §5 phase 3, the acting tier)
//
// The strike's arms come from the BAKED CLIP rather than from authored
// constants — `zombieScratch`, retargeted onto the doll and written to the
// motors, so physics acts it out and the world can cut it short. That is the
// whole reason a clip is a key table here instead of a GLB: a mixer owns the
// drawn pose outright and cannot be shoved.
//
// ARMS ONLY, and both halves of that are measured rather than assumed:
//
//  · The LEGS keep the sim's lunge. Locomotion is the sim's and a clip that
//    seized the legs would fight `LUNGE_SPEED` for the body's position — the
//    tier table (§3) says a clip composes OVER locomotion, not instead of it.
//  · The SPINE is left to the drive pose because the clip does not fit it.
//    Watched in `/studio/clip/`: the scratch's lunge commands `spine`, `neck`
//    and `hipR` past their cones, so driving them would command an angle the
//    solver clamps and read as a stiffer motion than the authored one, at the
//    cost of overriding a spine the gait is using.
const SWIPE_CLIP = CLIPS.zombieScratch!
/** The clip's own length decides this — not a tuned number. */
const SWIPE_CLIP_TICKS = Math.max(1, Math.round(SWIPE_CLIP.duration / DT))
/** Ticks to ease the clip in at the strike and out at the end, so the arms
 *  lift out of the reach pose rather than snapping to the first key. */
const SWIPE_BLEND = 5
// WHAT IS DELIBERATELY NOT HERE: a deviation cut.
//
// The obvious way to make "shoved out of it" physical is to compare the arm's
// actual angle against the commanded one and cut the swing when they diverge —
// the shape the get-up uses (`|v − commanded|`, getup.md §16). It was built,
// MEASURED, and removed, because the signal is not there:
//
//   free, unobstructed swing, 857 samples — median 1.52 rad, peak 2.60
//
// The muscles are springs with finite gain and the scratch is fast, so an arm
// that nothing is touching already trails its target by ~87° on average. Any
// threshold below that cuts every swipe (measured: at 0.9 rad the swing died
// after six ticks); any threshold above it is past what a shove would add. The
// noise floor IS the whole range.
//
// The state exits below are the honest version, and they are not a weaker
// substitute: a hit heavy enough to interrupt a swing goes through
// `dollStagger` or `dollCrash`, which set exactly those flags. Physics still
// decides — it just reports through the doll rather than through an angle.

/** The retargeted pose for this tick. Module scratch: written and consumed
 *  inside one entity's tick, and the sim is single-threaded. */
const swipePose = emptyPose()
/** The drive pose's parked arm writes (ADR 0086): the reach overlay below
 *  takes them or the brain flushes them, on every path out of the tick. One
 *  scratch for all zombies — a tick's brains run one after another. */
const arms = armSlot()
const REACH_BLEND = 0.05 // per-tick weight ease — no pop at the stagger/clutch/brace seams
const WAKE_EASE = 26
/**
 * Ticks the arm/head slack takes to come BACK after a windup releases.
 *
 * A windup lifts the slack caps outright (the gather needs a firm arm), so the
 * tick the strike releases they used to reapply as a hard `min` — arm tone
 * 1.0 → 0.55 on one frame, which the rig then took whole. MEASURED: the drawn
 * hand jumped 580 mm while its own physics forearm moved 27 mm, on every
 * swipe, of every zombie. That is the "jerky flailing" report, and it opened
 * the elbow 1 mm → 140 mm on the same frame (ADR 0061).
 *
 * The muscles relaxing is a MOTION, not an event, and the sim is the layer
 * that knows which it is — the rig cannot tell this from a hit. 20 ticks
 * (~0.33 s): long enough that the step falls under the arm's own travel per
 * frame, short enough that the strike still reads as a release rather than a
 * slump. Worst single-frame drawn hand step across a swipe: 580 mm → 94 mm,
 * which is the swing's own speed. `site/test/doll-blend.test.ts` holds it
 * under 150.
 */
const RELAX_EASE = 20
const DROOP_PITCH = -0.35 // rad — hanging head while nothing is worth eating
const HUNT_PITCH = 0.1 // rad — it sees you; the head comes up
const PITCH_BLEND = 0.04 // per-tick ease between the two
const T22 = 0.41421356237309503

const inSwipeHeight = (targetY: number, selfY: number): boolean =>
  Math.abs(targetY - selfY) <= SWIPE_LIFT

const octantOf = (fwd: number, right: number): number => {
  const af = Math.abs(fwd)
  const ar = Math.abs(right)
  if (ar <= af * T22) return fwd >= 0 ? 0 : 4
  if (af <= ar * T22) return right >= 0 ? 2 : 6
  if (fwd >= 0) return right >= 0 ? 1 : 7
  return right >= 0 ? 3 : 5
}

/** Per-variant tuning that differs from the baseline. */
interface ZombieVariantConfig {
  /** The registry name this def is registered under (site/manifest.sim.ts).
   *  A def cannot ask the engine what it was registered as, and the wave
   *  ledger is scored per variant, so the factory has to be told. It must
   *  match the `WAVE_VARIANTS` entry or the deaths score as nothing. */
  defName: string
  colorSlots: number[]
  SHAMBLE_SPEED: number
  LURCH_SPEED: number
  SEARCH_SPEED: number
  SWIPE_DAMAGE: number
  SWIPE_IMPULSE: number
  SWIPE_RANGE: number
  LUNGE_SPEED: number
  LIMB_HP: number
  SLACK_ARMS: number
  RESPAWN_TICKS: number
  HEADSHOT_LETHAL: boolean
  /** Last wave a headshot still dumps the bar. Omit = forever (tiny). */
  LETHAL_UNTIL?: number
  /** Head-zone multiplier when the shot is not lethal. Default 1.8. */
  HEADSHOT_MULT?: number
  HORDE_ATTACK: number
  /**
   * Does a ruined limb come OFF, or just stop working? Default TRUE — it
   * comes off (user call, 2026-10-14: shot-off heads/arms/legs, and a zombie
   * that loses a leg hops on the one it has left, are the game). Prims are
   * the default body for the same reason; the VRM caveat below only applies
   * to a player who picks Avatars, who gets the old slack-limb look instead.
   *
   * ADR 0015's dismemberment cuts the joint and the part becomes debris, which
   * on a PRIM body is exactly right: the severed lane's tone pins at 0 and the
   * rig draws the bone where the part actually is.
   *
   * A VRM skin cannot do that. `ViewDef.avatar` retargets ROTATION only
   * (client `avatar.ts`) onto a humanoid bone welded to its parent, so a
   * detached arm cannot travel — it stays on the shoulder copying the rotation
   * of a chunk of debris tumbling on the road, and since the prim body is
   * hidden under an avatar (client `rig.ts`, `replaced` is absolute) the chunk
   * draws nothing. The arm sticks straight out, aimed at something invisible.
   * EVERY variant in this kit wears a .vrm, hence the default.
   *
   * Off, the limb goes SLACK instead: the joint stays, tone drops, and because
   * tone is the muscle GAIN as well as the render blend (ADR 0006) it dangles
   * on physics inside its own anatomical cone. Nothing new crosses the wire —
   * the tone word already reaches every replica.
   *
   * Turn it on for a def with no avatar, or once a skin can collapse the bone
   * and draw the piece. A single spawn can override either way with
   * `{ detach: true | false }`.
   */
  LIMB_DETACH?: boolean
  /** Body HP. Rifle is 18, deagle 50; headshots still dump the bar when lethal. */
  MAX_HEALTH: number
}

interface ZombieState extends PlayerState {
  detach: number // 1 = ruined limbs come off (ADR 0015), 0 = they go slack
  hx: number
  hz: number
  wx: number
  wz: number
  think: number
  lsx: number
  lsz: number
  seen: number
  trail: number
  windup: number
  swipeCd: number
  /** Ticks left of the acted-out swipe clip, 0 when none is playing. */
  swipe: number
  pitch: number
  reach: number
  farGrounded: number
  /** Ground-probe cache: the y the last probe was taken at, and thinks until
   *  the safety recheck forces a fresh one. */
  gy: number
  gcd: number
  /** Wall-probe cache: where and which way the last CLEAR answer was taken
   *  (`wcl` 1 = that answer was clear; anything else never caches). */
  wpx: number
  wpz: number
  whx: number
  whz: number
  wcl: number
  wasHib: number
  wake: number
  /** PHANTOM (ADR 0047): 1 while this body is fixed + colliderless and the
   *  brain integrates its motion by hand. `psh` is the stand height captured
   *  at demote (body centre above the floor hit), `pgy` the current held
   *  ground-level body y, `pgc` the mandatory-floor-recheck countdown in
   *  thinks — see PHANTOM_GROUND_THINKS. */
  phantom: number
  psh: number
  pgy: number
  pgc: number
  band: number
  rest: number
  gazeCd: number
  gaze: number
  ranks: number
  limb: Record<string, number>
  /** Ticks this corpse has spent AT REST. 0 while alive or still tumbling;
   *  past CORPSE_LINGER it is dissolving, past `retireTotal` it is gone. Read
   *  by `kit.view.ts` — a contract with the view, not a private field. */
  gone: number
  /** The same counter per severed JOINT, keyed as `limb` is. */
  limbGone: Record<string, number>
  /** 1 once this corpse has FROZEN — gone phantom, the doll driver switched
   *  off (corpse.ts tier 3). Cleared by `onHit`, so a shot corpse comes back
   *  into the solver, tumbles, re-settles and freezes again. */
  frozen: number
  /** Horizontal distance² to the nearest pawn, refreshed on a stride while
   *  frozen. The eviction pick reads it; a frozen corpse cannot afford to
   *  scan the pawns every tick, and it is not going anywhere in four. */
  pd2: number
  /** Edge latch + ramp for the WINDUP's release, the `wasHib`/`wake` pair's
   *  twin: the slack caps lift for a gather and must come back as a motion
   *  (`RELAX_EASE`), not as a step. */
  wasWind: number
  relax: number
  /** Ticks left of the hold that keeps a thawed corpse physical
   *  (`CORPSE_THAW_HOLD`). Re-armed for as long as a heavy mover is still
   *  near, so an approach is one flip rather than one every stride. */
  thaw: number
  /** Round this body spawned on — drop rate and the one-tap window. */
  wave: number
}

/**
 * Is a heavy mover bearing down on this point? ADR 0047's runaway rule, lifted
 * out of the think because a CORPSE needs the same answer from two places —
 * the frozen fast path, to come back into the solver before the wheel arrives,
 * and the settled-but-dynamic path, to hold off freezing while it is still
 * coming. Heavy-index query: JS, no wasm.
 */
/**
 * Horizontal distance² from `p` to the nearest pawn — Infinity when there is no
 * pawn at all, which is NOT the same as "far away": the retirement band has to
 * tell them apart or an empty world retires the whole horde.
 *
 * Squared, and compared squared, because the only caller that wants metres is
 * `askQuietTumble` and it wants one number rather than one per pawn — the
 * version this replaced took a `Math.sqrt` inside the loop.
 */
function nearestPawnD2(ctx: Ctx, p: V3): number {
  let best = Infinity
  for (const id of ctx.entityIds('pawn')) {
    const cap = ctx.body({ entityId: id, part: 'body' })
    if (!cap) continue
    const mp = cap.position()
    const dx = mp[0] - p[0]
    const dz = mp[2] - p[2]
    const d2 = dx * dx + dz * dz
    if (d2 < best) best = d2
  }
  return best
}

function heavyNear(ctx: Ctx, p: V3): boolean {
  for (const nb of ctx.nearby(p, PHANTOM_HEAVY_R, { minMass: PHANTOM_HEAVY_MASS })) {
    const hv = nb.body.velocity()
    if (hv[0] * hv[0] + hv[2] * hv[2] > PHANTOM_HEAVY_V2) return true
  }
  return false
}

/** Build one zombie entity def from a variant config. */
export function makeZombie(cfg: ZombieVariantConfig): EntityDef {
  /** How ruined a limb is, 0..1, by the joint that would cut it. Severed is 1
   *  by definition; short of that it is the fraction of `LIMB_HP` that limb
   *  has absorbed, so the damage arrives gradually and the limb failing is the
   *  end of a slope rather than a surprise. Read by the drag, by the slack,
   *  and by the dead-limb caps — one ledger, three consequences. */
  const limbHurt = (st: ZombieState, j: string): number => {
    if (st.doll.severed.includes(j)) return 1
    const taken = st.limb[j] ?? 0
    return taken >= cfg.LIMB_HP ? 1 : taken / cfg.LIMB_HP
  }
  return defineEntity({
    streamPuppet: { ragdollGroup: DOLL_GROUP, ragdollFilter: DOLL_STAGGER_FILTER },
    repelPeers: true,
    hubDriven: true,
    colorSlots: cfg.colorSlots,
    parts: (params) => {
      const morph = morphOf(params)
      const d = deriveBodyDims(morph)
      return {
        body: {
          geometry: capsule(d.capsuleHeight, d.capsuleRadius),
          color: slot(0),
          gravityScale: 0,
          friction: 0,
          frictionCombine: 'min',
          restitution: 0,
          extraMass: d.mass,
          lockRotations: true,
          linearDamping: 0.5,
          group: PAWN_GROUP,
          collidesWith: PAWN_FILTER,
        },
        ...dollParts({ ghosted: true, lockedRoot: true, morph }),
      }
    },
    joints: (params) => dollJoints(morphOf(params)),
    remoteHoldJoints: Object.keys(dollJoints()),
    state: (params) => {
      const mark = markOf(params)
      const wave = spawnWave(params)
      const tuning: PawnTuning = {
        ...DEFAULT_PAWN_TUNING,
        HEADSHOT_LETHAL: waveHeadshotLethal(cfg.HEADSHOT_LETHAL, cfg.LETHAL_UNTIL, wave),
        HEADSHOT_MULT: cfg.HEADSHOT_MULT ?? DEFAULT_PAWN_TUNING.HEADSHOT_MULT,
        RESPAWN_TICKS: cfg.RESPAWN_TICKS,
        MAX_HEALTH: waveHealth(cfg.MAX_HEALTH, wave),
      }
      return {
        ...state(tuning, params),
        /** Per-spawn override of the variant's `LIMB_DETACH`, so ADR 0015's
         *  machinery stays exercisable (and one day fieldable) on a def whose
         *  default is slack. Resolved once, at spawn: params belong to the
         *  spawn op and the limb ledger outlives it. */
        detach: (params.detach === undefined ? cfg.LIMB_DETACH !== false : params.detach === true) ? 1 : 0,
        hx: 0, hz: 1, wx: 0, wz: 1, think: 0,
        band: bandRadiusOf(params),
        rest: 0,
        lsx: mark !== null ? mark[0] : 0,
        lsz: mark !== null ? mark[1] : 0,
        seen: mark !== null ? 1 : 0,
        trail: mark !== null ? 1 : 0,
        windup: 0, swipeCd: 0, swipe: 0,
        pitch: DROOP_PITCH, reach: 0,
        farGrounded: 0, gy: 0, gcd: 0, wpx: 0, wpz: 0, whx: 0, whz: 0, wcl: 0, wasHib: 0, wake: 0,
        phantom: 0, psh: 0, pgy: 0, pgc: 0,
        gazeCd: -1, gaze: 0, ranks: 0,
        limb: {} as Record<string, number>,
        gone: 0,
        limbGone: {} as Record<string, number>,
        frozen: 0,
        pd2: 0,
        thaw: 0,
        wasWind: 0,
        relax: 0,
        wave,
      }
    },
    onHit(ctx: Ctx, hit: HitEvent) {
      const st = ctx.state as unknown as ZombieState
      // The one promote that cannot wait a think (ADR 0047): the impulse
      // below and any dollCrash need a dynamic body. Budget bypassed — a
      // landed hit already paid for its consequences.
      // …and a FROZEN corpse (corpse.ts tier 3) is a phantom too, so the same
      // promote thaws it. Clearing the latch is what hands it back to the
      // ordinary doll driver: the impulse below lands on a real ragdoll, it
      // tumbles, and it freezes again when it next comes to rest. A corpse
      // that could not be shot would be a corpse you stop shooting at.
      st.frozen = 0
      st.thaw = CORPSE_THAW_HOLD
      if (st.phantom === 1) {
        ctx.setPhantom(false)
        st.phantom = 0
      }
      const body = ctx.part('body')
      const bp = body.position()
      const from = qRotate(qConj(body.rotation()), [-hit.dir[0], -hit.dir[1], -hit.dir[2]])
      const oct = octantOf(-from[2], from[0])
      // Struck part by geometry (ADR 0069), zone from it; a graze that
      // crossed no part demotes a head-band read to chest — the pawn's rule.
      const struck = selectStruckPart(ctx, hit, st.morph)
      const ly = (hit.point[1] - bp[1]) / st.dims.capsuleHalf
      const bandZone = ly > HEAD_LY ? 0 : ly < LEG_LY ? 2 : 1
      const zone = struck ? struck.zone : bandZone === 0 ? 1 : bandZone
      const buff = peekBuff(ctx)
      const instakill = buff?.kind === BUFF_KILL
      let amount =
        (zone === 0 && st.t.HEADSHOT_LETHAL) || instakill
          ? st.health
          : Math.round(hit.amount * (zone === 0 ? st.t.HEADSHOT_MULT : zone === 2 ? st.t.LEGSHOT_MULT : 1))
      if (!instakill && buff?.kind === BUFF_DAMAGE) amount *= 2
      const wasAlive = st.health > 0
      st.health = Math.max(0, st.health - amount)
      // A DOWN body's bullet-class hit is a localized jolt on the struck
      // part (dollImpact's DOWN_KICK); shove-class impulses (stagger shelf
      // and up) still bowl the corpse — the pawn's rule, pinned by the
      // corpse suite.
      if (hit.impulse > 0 && (st.doll.mode === 0 || hit.impulse >= st.t.STAGGER_IMPULSE)) {
        body.applyImpulseAt(vScale(hit.dir, hit.impulse), hit.point)
      }
      if (wasAlive && st.health === 0) {
        ctx.triggerAnim(ZOMBIE_ACTION.DEATH)
        dollCrash(ctx, st, { deadTicks: cfg.RESPAWN_TICKS, wound: zone })
        // "I just died", for the wave ledger (waves.ts). THE 0-CROSSING is the
        // only correct edge: it fires once per life, on the tick the kill
        // actually happened, and it is a fact this script owns rather than one
        // the Director has to guess from a census. Unconditional — `reportDeath`
        // ignores a def the wave table does not list, so a creature never has
        // to know whether the game it is in has waves.
        reportDeath(ctx, cfg.defName)
        tryDrop(ctx, bp, cfg.defName, st.wave)
      }
      // The limb ledger keys on the TRUE joint when the narrow phase found
      // the part; the old capsule-surface inference only covers a graze.
      const lp = qRotate(qConj(body.rotation()), [hit.point[0] - bp[0], hit.point[1] - bp[1], hit.point[2] - bp[2]])
      const joint = struck
        ? partJoint(struck.part)
        : (ly > HEAD_LY ? 'neck' : ly < LEG_LY ? (lp[0] < 0 ? 'hipL' : 'hipR') : Math.abs(lp[0] / st.dims.capsuleRadius) > ARM_LATERAL ? (lp[0] < 0 ? 'shoulderL' : 'shoulderR') : '')
      if (joint !== '') {
        const taken = (st.limb[joint] ?? 0) + amount
        st.limb[joint] = taken
        const off = taken >= cfg.LIMB_HP || (joint === 'neck' && wasAlive && st.health === 0 && st.t.HEADSHOT_LETHAL)
        // The ledger above is kept either way — `limbHurt` reads it, so a limb
        // that no longer comes off still goes slack on the same slope. Only
        // the CUT is optional (LIMB_DETACH).
        if (off && st.detach === 1 && !st.doll.severed.includes(joint)) st.doll.sever.push(joint)
      }
      ctx.triggerAnim(flinchAction(zone, oct))
      dollImpact(ctx, st.doll, zone, oct, hit, st.t, struck?.part)
      // Both stagger shelves — shove-class impulse, or suppression from
      // stacked rounds — are the pawn's rule, shared (R3 + ADR 0069).
      hitStagger(st, hit)
      const hl2 = Math.sqrt(hit.dir[0] * hit.dir[0] + hit.dir[2] * hit.dir[2])
      if (hl2 > 0.3) {
        const p = body.position()
        st.lsx = p[0] - (hit.dir[0] / hl2) * SENSE_RANGE
        st.lsz = p[2] - (hit.dir[2] / hl2) * SENSE_RANGE
        st.seen = 1
        st.trail = 1
      }
    },
    onTick(ctx: Ctx) {
      const st = ctx.state as unknown as ZombieState
      const t = st.t
      // --- A FROZEN CORPSE (ADR 0060, corpse.ts tier 3) — the cheap tick, and
      // the whole point of the tier. No doll driver, no leash, no rest gate:
      // the body is a phantom, so its parts cannot move and there is nothing
      // to derive. 1.3–3.7 µs against the 210–292 a settled corpse cost while
      // the doll still owned it, which is what makes 150 of them affordable.
      if (st.frozen === 1) {
        // The DEAD level, every tick, for ADR 0040's reason exactly — a late
        // joiner or an interest re-entrant must find a corpse already reading
        // as one.
        ctx.setAnim(AnimState.RAGDOLL, AnimFlags.DEAD, 0)
        st.gone++
        const lying = st.gone < CORPSE_LINGER
        reportCorpse(ctx, { lying, d2: st.pd2, solidT: -1 })
        if (lying && evicting(ctx)) evict(st)
        if (st.gone > retireTotal(CORPSE_LINGER)) {
          ctx.despawn()
          return
        }
        // The pawn distance and the heavy-mover thaw, on a stride. A frozen
        // body is not going anywhere, and a truck at its own top speed crosses
        // less than a metre in four ticks against a 15 m promote ring — so the
        // stride is free and the two scans are the only wasm this path does.
        if ((ctx.tick + ctx.id) % CORPSE_FROZEN_STRIDE === 0) {
          const cp = ctx.part('body').position()
          const nd2 = nearestPawnD2(ctx, cp)
          st.pd2 = nd2 === Infinity ? 0 : nd2
          if (nd2 !== Infinity && nd2 > st.band * st.band) {
            ctx.despawn()
            return
          }
          // A HEAVY MOVER THAWS IT — ADR 0047's own rule, which the living
          // reach at the bottom of the think and a corpse never used to reach
          // at all. Without it a runaway truck drives through a field of
          // bodies the broadphase cannot show it, which is exactly the case
          // that ADR carved the promote out for. The hold is what keeps this
          // from being a flip every stride for the whole approach.
          if (heavyNear(ctx, cp)) {
            ctx.setPhantom(false)
            st.phantom = 0
            st.frozen = 0
            st.thaw = CORPSE_THAW_HOLD
          }
        }
        return
      }
      if (st.windup > 0) holdAttack(ctx)

      if (st.doll.hibernating) st.wasHib = 1
      else if (st.wasHib === 1) {
        st.wasHib = 0
        st.wake = WAKE_EASE
      }
      if (st.wake > 0) st.wake--
      // …and the same shape for the WINDUP's release, which is the other way
      // the slack caps below come back on. Edge-detected rather than set at
      // the strike, because a windup also ends by being interrupted (a
      // stagger, a knockdown) and those releases pop exactly as hard.
      if (st.windup > 0) st.wasWind = 1
      else if (st.wasWind === 1) {
        st.wasWind = 0
        st.relax = RELAX_EASE
      }
      if (st.relax > 0) st.relax--

      if (st.doll.mode === 0 && st.windup === 0 && !st.doll.hibernate) {
        // Both ramps mean the same thing — how fully this body's own slack has
        // come back — so the deeper one wins rather than them multiplying.
        const wakeW = st.wake > 0 ? 1 - st.wake / WAKE_EASE : 1
        const relaxW = st.relax > 0 ? 1 - st.relax / RELAX_EASE : 1
        const w = wakeW < relaxW ? wakeW : relaxW
        const capArms = 1 - (1 - cfg.SLACK_ARMS) * w
        const capHead = 1 - (1 - SLACK_HEAD) * w
        const tn = st.doll.tone
        tn.armL = Math.min(tn.armL, capArms)
        tn.armR = Math.min(tn.armR, capArms)
        tn.head = Math.min(tn.head, capHead)
        const legHurtF = (side: 'L' | 'R'): number => limbHurt(st, side === 'L' ? 'hipL' : 'hipR')
        const hurtL = legHurtF('L')
        const hurtR = legHurtF('R')
        if (hurtL > 0) tn.legL = Math.min(tn.legL, 1 - (1 - SLACK_LEG) * hurtL * w)
        if (hurtR > 0) tn.legR = Math.min(tn.legR, 1 - (1 - SLACK_LEG) * hurtR * w)
      }
      // A RUINED ARM IS DEAD WEIGHT — the same slope the legs ride, ending far
      // lower, and the whole of what LIMB_DETACH-off buys: the limb hangs off
      // a joint that is still there instead of aiming at debris that is not.
      //
      // Deliberately OUTSIDE the windup gate above, which is the one thing the
      // leg version does not need: a windup lifts the arm cap so the swipe can
      // gather, and an arm shot to pieces must not gather with it. Still under
      // `!hibernate`, for the reason the legs are — driveDoll only grants the
      // doll LOD at tone 1, so every cap stands aside for the ramp or a maimed
      // body could never sleep its doll (ADR 0009).
      if (st.doll.mode === 0 && !st.doll.hibernate && st.detach === 0) {
        const w = st.wake > 0 ? 1 - st.wake / WAKE_EASE : 1
        const tn = st.doll.tone
        const armL = limbHurt(st, 'shoulderL')
        const armR = limbHurt(st, 'shoulderR')
        const neck = limbHurt(st, 'neck')
        if (armL > 0) tn.armL = Math.min(tn.armL, 1 - (1 - DEAD_ARM_TONE) * armL * w)
        if (armR > 0) tn.armR = Math.min(tn.armR, 1 - (1 - DEAD_ARM_TONE) * armR * w)
        if (neck > 0) tn.head = Math.min(tn.head, 1 - (1 - DEAD_HEAD_TONE) * neck * w)
      }
      arms.pending = false
      driveDoll(ctx, st, 0, arms)

      // Whatever has come OFF this body runs its own clock, whether the body is
      // still walking or lying next to it. AFTER `driveDoll`, and that ordering
      // is the contract rather than a preference: `deriveSevered` hands a debris
      // part its collisions back on every tick it runs, so a one-shot write here
      // would be overwritten before the step.
      for (const joint of st.doll.severed) {
        const parts = SEVER_PARTS[joint]
        if (parts === undefined) continue
        const t = st.limbGone[joint] ?? 0
        if (t > retireTotal(LIMB_LINGER)) {
          // Invisible now, so the only thing left to spend on it is the solver,
          // and that goes too: collisions off, then asleep, which costs nothing.
          for (const name of parts) {
            const cap = ctx.part(name)
            cap.setCollisionGroups(DOLL_GROUP, 0)
            cap.sleep()
          }
          continue
        }
        st.limbGone[joint] = retire(ctx, parts, t, LIMB_LINGER)
      }
      if (st.doll.mode === 1) {
        // DEAD rides the anim lanes (ADR 0040): script state never reaches a
        // replica, so `health` is frozen at spawn value on every client and
        // RAGDOLL alone cannot tell this corpse from a knockdown about to
        // get up. The flag is the ONLY way the view's dissolve can run in a
        // match — kit.view.ts keys its replica-side clock on it.
        ctx.setAnim(AnimState.RAGDOLL, st.health === 0 ? AnimFlags.DEAD : 0, 0)
        st.prevVel = null
        st.windup = 0
        // …and the acted-out swipe, for the same reason the windup goes: this
        // branch RETURNS before the swipe clock below ever runs, so a clip
        // left alone here is not cut but FROZEN — and a zombie knocked down
        // mid-swing would stand back up and finish the swing it was
        // interrupted out of, which is precisely the mixer behaviour the
        // acting tier exists to avoid (docs/animation-scale.md §5 phase 3).
        st.swipe = 0
        const dp = ctx.part('body').position()
        const nd2 = nearestPawnD2(ctx, dp)
        askQuietTumble(ctx, st, HORDE_LOD, { nearestPawn: Math.sqrt(nd2) })
        // Retire outright if the player walked clean away: a corpse serving out
        // its linger a hundred metres behind you is a body the director could
        // be spending in front of you. Guarded on a pawn EXISTING — the scan
        // returns Infinity in an empty world, which would retire the horde.
        if (nd2 !== Infinity && nd2 > st.band * st.band) {
          ctx.despawn()
          return
        }
        // THE CORPSE ITSELF, once it is one rather than a knockdown —
        // `health === 0` is the difference, since a body flattened by a truck
        // is in this same block and is going to get up. Rest-gated (corpse.ts):
        // a body still rolling holds at 0 and its linger starts when it
        // lands. What this replaced was a flat count off `doll.ragTicks`, which
        // increments from the crash whatever the body is doing — so a variant
        // killed mid-tumble deleted itself in front of you while the normal
        // zombie beside it lay down and dissolved.
        if (st.health === 0) {
          st.gone = retire(ctx, DOLL_PART_NAMES, st.gone, CORPSE_LINGER)
          if (st.gone > retireTotal(CORPSE_LINGER)) {
            ctx.despawn()
            return
          }
          st.pd2 = nd2 === Infinity ? 0 : nd2
          const lying = st.gone < CORPSE_LINGER
          // `gone > 0` is what SETTLED means here, so a body still tumbling
          // reports −1 for both picks: it holds no solid slot it is not using,
          // and the eviction pick can never choose it — dissolving something
          // mid-tumble is the artifact the rest gate above exists to prevent.
          reportCorpse(ctx, {
            lying,
            d2: st.gone > 0 ? st.pd2 : -1,
            solidT: st.gone > 0 ? st.gone : -1,
          })
          if (lying && evicting(ctx)) evict(st)
          if (st.thaw > 0) st.thaw--
          // FREEZE (tier 3) once it has had its stacking window — or early, if
          // the field is over the solid ceiling and this is the oldest body
          // holding a slot.
          //
          // The window's own freeze is decided ON THE STRIDE, so the heavy scan
          // below and the freeze that reads its verdict are always the same
          // tick: a freeze delayed three ticks is invisible, and one that lands
          // in the gap after a stale scan is a body a truck reaches before the
          // next scan runs. The CEILING's pick bypasses the stride the way ADR
          // 0047's urgent promote bypasses the flip budget — it is already at
          // most one body a tick, and a drain that fires on a quarter of them
          // takes four times as long to hand the arriving bodies their slots.
          //
          // A body with parts off it is exempt either way: `deriveSevered`
          // hands debris its collisions back every tick from inside the doll
          // driver, and this path switches that driver off.
          const due =
            freezingEarly(ctx) ||
            (st.gone > CORPSE_SOLID && (ctx.tick + ctx.id) % CORPSE_FROZEN_STRIDE === 0)
          if (due && st.doll.severed.length === 0 && atRest(ctx, DOLL_PART_NAMES)) {
            // The hold, re-armed for as long as a mover is still coming. Only
            // a body that is otherwise ready to freeze ever pays for the scan.
            if (heavyNear(ctx, dp)) st.thaw = CORPSE_THAW_HOLD
            if (st.thaw === 0) {
              for (const name of DOLL_PART_NAMES) {
                const cap = ctx.part(name)
                cap.setVelocity([0, 0, 0])
                cap.setAngvel([0, 0, 0])
              }
              ctx.part('body').setVelocity([0, 0, 0])
              // The demote is what actually ends the cost: fixed-type and
              // colliderless, so the 13-part island stops ringing (it never
              // sleeps on its own — corpse.ts has the measurement) and leaves
              // the solver entirely. The pose is whatever it settled into.
              ctx.setPhantom(true)
              st.phantom = 1
              st.frozen = 1
            }
          }
        }
        return
      }
      const body = ctx.part('body')
      // --- PHANTOM integration (ADR 0047), EVERY tick, before the position
      // read so the think sees where the body now is. The physics never
      // moves a phantom; this line is its whole locomotion. Grounded it
      // eases onto the held floor height (exact on flat ground — the ease
      // reaches a fixed point and the still counter takes over); airborne it
      // integrates the same gravity droop the strided path banks into the
      // velocity mirror. A resting phantom's velocity is zero and this
      // whole block is skipped — zero boundary crossings.
      if (st.phantom === 1) {
        const pv = body.velocity()
        if (pv[0] !== 0 || pv[1] !== 0 || pv[2] !== 0) {
          const pp = body.position()
          const ny = st.farGrounded === 1
            ? pp[1] + (st.pgy - pp[1]) * PHANTOM_GROUND_EASE
            : pp[1] + pv[1] * DT
          body.setPosition([pp[0] + pv[0] * DT, ny, pp[2] + pv[2] * DT])
        }
      }
      // `st.seen` is written from three places; the YELL wants the EDGE, so it
      // is detected once here rather than instrumented at each of them — the
      // shape that cannot go stale when a fourth site is added.
      const wasSeen = st.seen

      // --- THE ACTED-OUT SWIPE'S CLOCK, and it runs BEFORE the think-LOD.
      //
      // A clock measures wall ticks, not think ticks. Below this line a horde
      // zombie thinks every 2nd or 4th tick, so a clip advanced down there
      // stretches to two or four times its authored length — MEASURED in the
      // studio: a 108-tick swing took 192 and was still going.
      //
      // This is the same bug the avatar LOD already carries a fix for one
      // layer up (docs/animation-scale.md phase 1: a strided avatar "handed
      // one frame of dt for four frames of travel swings at quarter speed
      // under a body moving at full speed"). Same shape, same cause — time
      // must not be sampled on the LOD's beat.
      //
      // It is also outside the ARMS_OUT block further down, and for a second
      // reason: the clip has to be able to END while something else is driving
      // the arms, or a zombie knocked down mid-swing would stand back up and
      // finish the swing it was interrupted out of.
      if (st.swipe > 0) {
        const d = st.doll
        // EXIT ON A PHYSICAL CONDITION, not a tick count. Each of these is the
        // body having something more urgent to do than finish a swing, and a
        // clip that played through them would be the mixer behaviour this
        // design exists to avoid — a mixer owns the drawn pose for the clip's
        // duration and has to have a ragdoll exception carved out of it.
        if (d.mode === 1 || d.stagger > 0 || d.clutch > 0 || st.staggerTicks > 0) st.swipe = 0
        else st.swipe--
      }

      if (lodSkipsThink(ctx, st, HORDE_LOD)) {
        flushArms(ctx, arms)
        if (st.farGrounded === 0) {
          const v = body.velocity()
          body.setVelocity([v[0], v[1] - t.GRAVITY * t.FALL_GRAVITY_MULT * DT, v[2]])
        }
        return
      }
      // Read BELOW the stride gate: a skipping body used neither (the airborne
      // branch above reads its own), and at rest-800 the two crossings per
      // living zombie per tick were ~1,000 wasm calls for bodies about to return.
      const p = body.position()
      const v = body.velocity()

      if (st.ragdollCooldown > 0) st.ragdollCooldown--
      if (st.staggerTicks > 0) st.staggerTicks--
      if (st.swipeCd > 0) st.swipeCd--
      if (st.prevVel) {
        const dx = v[0] - st.prevVel[0]
        const dy = v[1] - st.prevVel[1]
        const dz = v[2] - st.prevVel[2]
        if (dx * dx + dy * dy + dz * dz > t.RAGDOLL_DV * t.RAGDOLL_DV && st.ragdollCooldown === 0) {
          flushArms(ctx, arms) // before the crash, where the pose's writes used to land
          dollCrash(ctx, st, { jolt: [dx, dy, dz] })
          return
        }
        const dvh2 = dx * dx + dz * dz
        if (dvh2 > t.STAGGER_DV * t.STAGGER_DV && st.doll.stagger === 0 && st.ragdollCooldown === 0) {
          const dvh = Math.sqrt(dvh2)
          dollStagger(st.doll, Math.round(t.STAGGER_BODY_TICKS * Math.min(2, dvh / t.STAGGER_DV)), [dx / dvh, 0, dz / dvh])
          st.staggerTicks = Math.max(st.staggerTicks, st.doll.stagger)
        }
      }

      let targetId = 0
      let tpx = 0, tpy = 0, tpz = 0
      let tx = 0, tz = 0
      let best = Infinity
      for (const id of ctx.entityIds('pawn')) {
        const cap = ctx.body({ entityId: id, part: 'body' })
        if (!cap) continue
        const mp = cap.position()
        const ddx = mp[0] - p[0], ddz = mp[2] - p[2]
        const d = Math.sqrt(ddx * ddx + ddz * ddz)
        if (d < best) {
          best = d; targetId = id; tpx = mp[0]; tpy = mp[1]; tpz = mp[2]
          tx = d > 1e-6 ? ddx / d : 0; tz = d > 1e-6 ? ddz / d : 0
        }
      }

      let sighted = false
      let ranksAhead = 0
      if (targetId !== 0 && best <= SENSE_RANGE) {
        if (st.gazeCd < 0) st.gazeCd = ctx.id % SIGHT_PERIOD
        let fresh = true
        if (st.gazeCd > 0 && best > ATTACK_RANGE) {
          st.gazeCd--
          sighted = st.gaze === 1
          ranksAhead = st.ranks
          fresh = false
        } else {
          const rayLen = best - 0.45
          if (rayLen <= 0) sighted = true
          else {
            sighted = true
            let along = 0
            for (let hop = 0; hop < SIGHT_HOPS && along < rayLen; hop++) {
              const between = ctx.raycast(
                [p[0] + tx * along, p[1], p[2] + tz * along],
                [tx, 0, tz], rayLen - along, { excludeSensors: true })
              if (between === null) break
              if (!between.body.isDynamic()) { sighted = false; break }
              ranksAhead++
              along += between.distance + SIGHT_SKIN
            }
          }
          st.gaze = sighted ? 1 : 0
          st.ranks = ranksAhead
          // Deep in the pile the answer is stable and the body is invisible
          // from the outside — stretch the recheck (GAZE_DEEP_RANKS). The
          // front ranks keep the fast cadence, and the ATTACK_RANGE bypass
          // above never comes through here at all.
          st.gazeCd = ranksAhead >= GAZE_DEEP_RANKS ? SIGHT_PERIOD * GAZE_DEEP_MULT : SIGHT_PERIOD
        }
        if (sighted && fresh) {
          st.lsx = tpx; st.lsz = tpz
          if (st.seen === 0) {
            // FIRST SIGHT — the beat that had no body language. The speed
            // changes and a sound plays, but nothing about the body said "that
            // one has noticed me", which is a readability moment in a game
            // whose whole tension is which of them has seen you.
            //
            // On the ANIM LANE rather than a script clock, because this is a
            // DRAWN pose: script state never reaches a replica, so a clock here
            // would yell on the hub and nowhere else. The swipe gets away with
            // a clock only because it drives muscles and physics replicates.
            ctx.triggerAnim(ZOMBIE_ACTION.YELL)
          }
          st.seen = 1; st.trail = 1
        }
      } else if (targetId !== 0 && best <= HORDE_LOD.sleepDist) {
        st.gaze = 0
        if (st.gazeCd < 0) st.gazeCd = ctx.id % SIGHT_PERIOD
        if (st.gazeCd > 0) { st.gazeCd--; ranksAhead = st.ranks }
        else { ranksAhead = estimateRanks(ctx, p, tx, tz); st.ranks = ranksAhead; st.gazeCd = SIGHT_PERIOD }
      } else {
        st.gaze = 0; st.ranks = 0; st.gazeCd = -1
      }

      if (targetId !== 0 && best > st.band) {
        const tdx = st.lsx - p[0], tdz = st.lsz - p[2]
        const far2 = st.band * st.band
        const trailFar = st.seen === 0 || tdx * tdx + tdz * tdz > far2
        if (trailFar) { flushArms(ctx, arms); ctx.despawn(); return }
      }

      askHibernate(st, HORDE_LOD, {
        nearestPawn: targetId === 0 ? Infinity : best,
        busy: st.windup !== 0, trail: st.trail === 1, ranksAhead,
      })

      let dirx: number, dirz: number, speed: number
      const mood = frac(ctx.id * GOLDEN_FRAC)
      const haste = 0.72 + mood * 0.58
      const rusher = mood > 0.78
      const closing = targetId !== 0 && best <= AGGRO_RANGE && st.seen === 0
      if (sighted) {
        const slot = frac(ctx.id * GOLDEN_FRAC) * 2 - 1
        const swing = SLOT_SWING * slot * Math.min(1, Math.max(0, (best - REACH) / SLOT_FADE))
        const ax = tx - tz * swing, az = tz + tx * swing
        const an = Math.sqrt(ax * ax + az * az) || 1
        dirx = ax / an; dirz = az / an
        speed = best > REACH ? cfg.LURCH_SPEED : 0
        if (best <= ATTACK_RANGE && inSwipeHeight(tpy, p[1]) && st.swipeCd === 0 && st.windup === 0 && st.staggerTicks === 0 && claimAttack(ctx, cfg.HORDE_ATTACK)) {
          const ts = timeScaleOf(ctx)
          st.windup = Math.max(1, Math.round(SWIPE_WINDUP / ts))
          st.swipeCd = Math.max(1, Math.round(SWIPE_COOLDOWN / ts))
        }
      } else if (closing) {
        // Smell range: no gaze, still coming. A wave used to mill at 50 m
        // because SENSE_RANGE was the only hunt gate.
        st.lsx = tpx; st.lsz = tpz; st.seen = 1; st.trail = 1
        const slot = mood * 2 - 1
        const swing = SLOT_SWING * slot * 0.55
        const ax = tx - tz * swing, az = tz + tx * swing
        const an = Math.sqrt(ax * ax + az * az) || 1
        dirx = ax / an; dirz = az / an
        speed = rusher ? cfg.LURCH_SPEED : cfg.SEARCH_SPEED
      } else if (st.seen === 1) {
        const sx = st.lsx - p[0], sz = st.lsz - p[2]
        const sd = Math.sqrt(sx * sx + sz * sz)
        if (sd < 0.8) {
          st.seen = 0; st.trail = 0; st.think = 0
          dirx = st.wx; dirz = st.wz; speed = cfg.SHAMBLE_SPEED
        } else {
          const flow = sd > SENSE_RANGE ? ctx.flowAt(p) : null
          if (flow !== null) { dirx = flow[0]; dirz = flow[1] }
          else { dirx = sx / sd; dirz = sz / sd }
          speed = cfg.SEARCH_SPEED
        }
      } else {
        const tickStep = st.doll.hibernating ? HORDE_LOD.stride : 1
        if (!st.doll.hibernating) st.rest = 0
        if (st.rest > 0) {
          st.rest = Math.max(0, st.rest - tickStep)
          dirx = st.hx; dirz = st.hz; speed = 0
        } else {
          st.think -= tickStep
          // A cached CLEAR stands until the geometry says the question
          // changed: half the probe length travelled, or the heading turned
          // out of the corridor it was asked about (see WALL_RECHECK_M2).
          const wdx = p[0] - st.wpx
          const wdz = p[2] - st.wpz
          let blocked: boolean
          if (
            st.wcl === 1 && wdx * wdx + wdz * wdz < WALL_RECHECK_M2 &&
            st.hx * st.whx + st.hz * st.whz >= WALL_TURN_DOT
          ) blocked = false
          else {
            const ahead = ctx.raycast(p, [st.hx, 0, st.hz], WALL_PROBE, { excludeSensors: true })
            blocked = ahead !== null && !ahead.body.isDynamic() && Math.abs(ahead.normal[1]) < 0.5
            st.wpx = p[0]; st.wpz = p[2]; st.whx = st.hx; st.whz = st.hz
            st.wcl = blocked ? 0 : 1
          }
          if (st.think <= 0 || blocked) {
            if (st.doll.hibernating) {
              st.rest = REST_MIN + Math.floor(ctx.rng() * REST_JITTER)
              body.setVelocity([0, 0, 0])
            }
            const a = ctx.rng() * (Math.PI * 2)
            st.wx = dSin(a); st.wz = dCos(a)
            st.think = WANDER_MIN + Math.floor(ctx.rng() * WANDER_JITTER)
          }
          dirx = st.wx; dirz = st.wz; speed = cfg.SHAMBLE_SPEED
        }
      }
      if (st.staggerTicks > 0) speed *= t.STAGGER_SPEED_MULT
      speed *= haste
      if ((closing || best <= AGGRO_RANGE) && (ctx.tick + ctx.id * 17) % SURGE_PERIOD < SURGE_TICKS) speed *= 1.45
      if (st.windup > 0) {
        st.windup--
        dirx = tx !== 0 || tz !== 0 ? tx : st.hx
        dirz = tx !== 0 || tz !== 0 ? tz : st.hz
        speed = cfg.LUNGE_SPEED
        // The clip starts when the gather RELEASES, whether or not the swipe
        // connects. A whiffed strike is still a strike — gating the motion on
        // the hit would make a zombie that misses simply stop moving, which
        // reads as a bug rather than as a miss.
        if (st.windup === 0) st.swipe = SWIPE_CLIP_TICKS
        if (st.windup === 0 && targetId !== 0 && best <= cfg.SWIPE_RANGE && inSwipeHeight(tpy, p[1])) {
          ctx.triggerAnim(ZOMBIE_ACTION.SWIPE)
          ctx.requestHit(
            { entityId: targetId, part: 'body' },
            { point: [tpx, p[1] + 0.2, tpz], dir: [tx, 0, tz], amount: cfg.SWIPE_DAMAGE, impulse: cfg.SWIPE_IMPULSE, kind: 'swipe' })
        }
      }
      speed *= timeScaleOf(ctx)

      st.hx += (dirx - st.hx) * TURN_BLEND
      st.hz += (dirz - st.hz) * TURN_BLEND
      const hl = Math.sqrt(st.hx * st.hx + st.hz * st.hz)
      if (hl > 1e-4) { st.hx /= hl; st.hz /= hl }
      else { st.hx = dirx; st.hz = dirz }

      const stillNow = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] < STILL_SQ
      const restingStill = st.rest > 0 && stillNow
      let grounded: boolean
      if (restingStill) grounded = st.farGrounded === 1
      else if (
        // The cached GROUNDED answer, while its three conditions hold (see
        // GROUND_RECHECK). Cached NOT-grounded is never trusted — a faller
        // probes every think, because the landing wants tick accuracy.
        st.farGrounded === 1 && v[1] > GROUND_FALL_VY &&
        (p[1] - st.gy < GROUND_DRIFT && st.gy - p[1] < GROUND_DRIFT) && st.gcd > 0
      ) {
        st.gcd--
        grounded = true
      } else {
        const ground = ctx.raycast(p, [0, -1, 0], t.GROUND_RAY, { excludeSensors: true })
        grounded = ground !== null && ground.distance <= t.GROUNDED_DIST
        st.gy = p[1]
        st.gcd = GROUND_RECHECK
        // The phantom's floor follows the probe: slopes track at probe
        // cadence, a landing snaps to stand height (ADR 0047).
        if (st.phantom === 1 && grounded && ground !== null) st.pgy = ground.point[1] + st.psh
      }
      st.farGrounded = grounded ? 1 : 0
      let vy = v[1]
      if (!grounded) vy -= t.GRAVITY * t.FALL_GRAVITY_MULT * DT
      else if (st.phantom === 1) vy = 0 // no contact will absorb it — the floor hold does (see the integration block)
      else if (vy < -2) vy = -2

      const legHurtF = (side: 'L' | 'R'): number => limbHurt(st, side === 'L' ? 'hipL' : 'hipR')
      speed *= 1 - LIMP_SLOW * Math.max(legHurtF('L'), legHurtF('R'))
      // WADING (ADR 0105): water over the feet slows a walker toward a
      // trudge — a crawl by the depth the raster stops routing through, and
      // past that the field has already sent the body around. A walker never
      // swims: it keeps the bottom, head under if it must, which is a thing
      // worth seeing once.
      const wade = ctx.waterAt(p[0], p[2]) - (p[1] - st.dims.capsuleHalf)
      if (wade > 0) speed *= 1 - WADE_SLOW * Math.min(1, wade / WADE_FULL)
      const resting = restingStill && speed === 0 && grounded
      if (!resting) {
        const [sx, sz] = crowdSep(ctx, p, t.CROWD_RADIUS, t.CROWD_PUSH)
        const blend = grounded ? t.GROUND_BLEND : t.AIR_BLEND
        body.setVelocity([
          v[0] + (st.hx * speed - v[0]) * blend + sx, vy,
          v[2] + (st.hz * speed - v[2]) * blend + sz,
        ])
        body.setRotation(yawFacingWall([-st.hx, 0, -st.hz]))
      } else if (st.phantom === 1 && (v[0] !== 0 || v[1] !== 0 || v[2] !== 0)) {
        // A dynamic rester is stopped by FRICTION; the mirror has none, so
        // whatever residue slipped under the still threshold would walk the
        // body forever. Zero it by hand — once, then this writes nothing.
        body.setVelocity([0, 0, 0])
      }

      // --- PHANTOM transitions (ADR 0047). AFTER the velocity write, so a
      // promote's wake-iff-moving rule hands this very tick's walk speed
      // back to the solver, and a demote's re-assert below hands it to the
      // mirror — both directions are seamless by construction.
      if (st.phantom === 1) {
        // The mandatory floor recheck: force the cache to re-probe on a
        // bounded clock, because gravity cannot fire the fall tell for a
        // body it no longer touches.
        st.pgc--
        if (st.pgc <= 0) {
          st.gcd = 0
          st.pgc = PHANTOM_GROUND_THINKS
        }
        if (
          targetId !== 0 && best <= PHANTOM_OFF &&
          (best <= PHANTOM_URGENT || claimPhantomFlip(ctx, PHANTOM_FLIPS))
        ) {
          ctx.setPhantom(false)
          st.phantom = 0
        } else {
          // A heavy MOVER promotes past the budget — the pawn-distance ring
          // covers every driven vehicle (the driver rides in it), so this is
          // the runaway: an unmanned truck must not plow through bodies the
          // broadphase cannot show it. Heavy-index query — JS, no wasm.
          for (const nb of ctx.nearby(p, PHANTOM_HEAVY_R, { minMass: PHANTOM_HEAVY_MASS })) {
            const hv = nb.body.velocity()
            if (hv[0] * hv[0] + hv[2] * hv[2] > PHANTOM_HEAVY_V2) {
              ctx.setPhantom(false)
              st.phantom = 0
              break
            }
          }
        }
      } else if (
        st.doll.hibernating && st.doll.mode === 0 && grounded &&
        (targetId === 0 || best > PHANTOM_ON) &&
        st.doll.severed.length === 0 && st.health > 0 &&
        claimPhantomFlip(ctx, PHANTOM_FLIPS)
      ) {
        // Demote wants its own fresh floor hit — the stand height it
        // captures is what every later probe re-anchors to.
        const g = ctx.raycast(p, [0, -1, 0], t.GROUND_RAY, { excludeSensors: true })
        if (g !== null && g.distance <= t.GROUNDED_DIST) {
          st.psh = p[1] - g.point[1]
          st.pgy = p[1]
          st.pgc = PHANTOM_GROUND_THINKS
          ctx.setPhantom(true)
          st.phantom = 1
          // Walk on without a hitch: the solver's velocity died with the
          // body type; re-assert it into the mirror.
          body.setVelocity([v[0], 0, v[2]])
        }
      }

      if (ARMS_OUT && !st.doll.hibernate) {
        const d = st.doll
        // `st.swipe` joins the list for exactly the reason `st.windup` is on
        // it: a body mid-action is DOING something, even standing still. Left
        // off, a zombie that gathers and swings without moving its feet passes
        // the gate for the gather and fails it for the swing — the clip runs
        // its clock while the arms hang at its sides, which looks like the
        // retarget failing and is really the reach gate saying "idle".
        const active = d.stagger === 0 && d.clutch === 0 && d.braceT <= 0.03 &&
          (d.settle > 0 || st.windup > 0 || st.swipe > 0 ||
            v[0] * v[0] + v[1] * v[1] + v[2] * v[2] >= STILL_SQ)
        st.reach += ((active ? 1 : 0) - st.reach) * REACH_BLEND
        if (active && st.reach > 0.02) {
          const w = st.reach; const k = t.DOLL_MUSCLE_SCALE
          // The authored arm pair for this tick…
          let shL: Q4; let shR: Q4; let elL: number; let elR: number
          if (st.windup > 0) {
            shL = armFwd(WINDUP_PITCH, -WINDUP_SPLAY)
            shR = armFwd(WINDUP_PITCH, WINDUP_SPLAY)
            elL = WINDUP_ELBOW
            elR = WINDUP_ELBOW
          } else {
            const sway = REACH_SWAY * dSin(d.phase)
            shL = armFwd((REACH_PITCH + sway) * w, -REACH_SPLAY * w)
            shR = armFwd((REACH_PITCH - REACH_SPLIT - sway) * w, REACH_SPLAY * w)
            elL = REACH_ELBOW * w
            elR = REACH_ELBOW * w
          }
          // …and the BAKED CLIP over the top of it while a swipe acts out.
          // Blended rather than switched, both ends: the arms lift out of the
          // reach pose into the swing and settle back, so a strike does not
          // snap to the clip's first key and drop off its last.
          if (st.swipe > 0) {
            const elapsed = SWIPE_CLIP_TICKS - st.swipe
            retargetToDoll(SWIPE_CLIP, elapsed / SWIPE_CLIP_TICKS, swipePose)
            const cw = Math.min(1, elapsed / SWIPE_BLEND) * Math.min(1, st.swipe / SWIPE_BLEND)
            shL = qNlerp(shL, swipePose.shoulderL, cw)
            shR = qNlerp(shR, swipePose.shoulderR, cw)
            elL = elL * (1 - cw) + swipePose.elbowL * cw
            elR = elR * (1 - cw) + swipePose.elbowR * cw
          }
          // The reach owns all four this tick — the pose's parked writes were
          // the dead ones, and this is where they stop being issued.
          arms.pending = false
          track(ctx, 'shoulderL', shL, SHOULDER_K * k, d.tone.armL)
          track(ctx, 'shoulderR', shR, SHOULDER_K * k, d.tone.armR)
          bend(ctx, 'elbowL', elL, ELBOW_K * k, d.tone.armL)
          bend(ctx, 'elbowR', elR, ELBOW_K * k, d.tone.armR)
        }
      }
      flushArms(ctx, arms)
      st.pitch += ((sighted || st.seen === 1 ? HUNT_PITCH : DROOP_PITCH) - st.pitch) * PITCH_BLEND
      // FIRST SIGHT — the beat that had no body language. The speed changes and
      // a sound plays, but nothing about the body said "that one has noticed
      // me", which is a readability moment in a game whose whole tension is
      // which of them has seen you.
      //
      // On the replicated ANIM LANE rather than a script clock, because this is
      // a DRAWN pose and script state never reaches a replica — a clock here
      // would yell on the hub and nowhere else. The swipe gets away with a
      // script clock only because it drives MUSCLES, and physics replicates.
      if (wasSeen === 0 && st.seen === 1) ctx.triggerAnim(ZOMBIE_ACTION.YELL)
      ctx.setAnim(AnimState.NORMAL, st.doll.stagger > 0 ? AnimFlags.STAGGER : 0, st.pitch)
      st.prevVel = body.velocity()
    },
  })
}
