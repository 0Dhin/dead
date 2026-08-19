import {
  AnimFlags,
  AnimState,
  DT,
  capsule,
  dCos,
  dSin,
  defineEntity,
  deriveBodyDims,
  flinchAction,
  morphOf,
  qConj,
  qRotate,
  slot,
  vScale,
  type Ctx,
  type HitEvent,
} from '@schizo/engine'
import {
  DEFAULT_PAWN_TUNING,
  DOLL_GROUP,
  DOLL_STAGGER_FILTER,
  ELBOW_K,
  PAWN_FILTER,
  PAWN_GROUP,
  SEVER_PARTS,
  SHOULDER_K,
  armFwd,
  bend,
  crowdSep,
  dollCrash,
  dollImpact,
  dollJoints,
  dollParts,
  dollStagger,
  driveDoll,
  state,
  track,
  yawFacingWall,
  type PawnTuning,
  type PlayerState,
} from '@schizo/body'
import { reportDeath } from '../waves'
import {
  HORDE_LOD,
  HORDE_POP,
  STILL_SQ,
  hordeBand,
  askHibernate,
  askQuietTumble,
  bandOf,
  claimAttack,
  estimateRanks,
  holdAttack,
  lodSkipsThink,
  markOf,
  despawnOnDeathOf,
} from '../kit'

/**
 * The zombie — a hub-driven humanoid (schizo ADR 0013, the wisp's lane: it
 * reads player positions, so a neutral script would fork on jitter-buffered
 * pawn reads; the hub claims holder 0 at spawn and streams the body).
 *
 * The BODY is the stock pawn's, composed from @schizo/body: the same capsule,
 * the same standing doll, the same crash/stagger escalation — so trucks bowl
 * it over, bullets flinch it, and a kill drops a real corpse. Only the BRAIN
 * differs: no input, no abilities — sight-checked stalking (it hunts what it
 * can SEE, walks to where it LAST saw you, wanders otherwise) and a wound-up
 * swipe at reach whose impulse crosses the pawn's stagger shelf. Death is a
 * dirt nap, not an ending: the corpse timer stands an unpossessed body back
 * up in place (doll.ts dollRespawn), which for a zombie is not a workaround
 * but the whole bit.
 */

const ZOMBIE_TUNING: PawnTuning = {
  ...DEFAULT_PAWN_TUNING,
  // Same precision contract as this world's pawn: a brain shot ends it.
  HEADSHOT_LETHAL: true,
  // **A zombie killed here STAYS killed.** This was 600 — a 10 s dirt nap and
  // a rise, which made a cleared plaza refill itself and was the horde's
  // stated design (docs/horde.md). It is now past any life a corpse can have,
  // because the corpse is retired by CORPSE_* below long before this could
  // fire. The number is not dead code: `deadTicks > 0` is what tells the doll
  // this is a CORPSE rather than a knockdown (doll.ts — a knockdown recovers
  // and gets up, a corpse never tries), so it has to be a real tick count.
  RESPAWN_TICKS: 216000,
}

// --- Dismemberment (ADR 0015). The hit-zone bands, shared with the damage
// multipliers above them so a "headshot" and a "head coming off" can never
// disagree about where the head starts.
const HEAD_LY = 0.55 // hit height / capsuleHalf above which it is the head
const LEG_LY = -0.2 // …and below which it is a leg
/**
 * |x| / capsuleRadius beyond which a torso-height hit is an ARM.
 *
 * Approximate on purpose, and worth saying why rather than pretending
 * otherwise: an upright doll's parts are ghosted (no contacts, no ray hits —
 * that is most of what makes a horde affordable), so a bullet strikes the
 * CAPSULE and `hit.part` is always 'body'. The limb has to come from geometry.
 * Arms sit at |x| 0.26 against a 0.32 m radius, so 0.6 takes the outer third
 * of the silhouette; a side-on shot therefore favours the arm, which is
 * anatomically true anyway — from the side the arm is in front of the chest.
 * Anything that misses lands on the torso, so nothing is ever lost.
 */
const ARM_LATERAL = 0.6

// --- What happens to the dead, and to the parts that come off them -------
//
// The horde's cost is bodies, and until now nothing here ever stopped being
// one: a corpse rose after 10 s and a severed limb lay on the floor for as
// long as the body it came off survived. Both are now on a clock, and the
// clock is the same three beats — LAND, LIE, GO — because they are the same
// problem seen twice.
//
// GOING is a DISSOLVE — `view.ts`'s fade driver reads the same counters this
// file advances and dithers the drawn bones out (render/cel.ts has the
// argument for why it is a dither rather than real transparency). The sim
// half is only ever the CLOCK: nothing here moves a body to hide it, so a
// corpse lies exactly where it fell for as long as it is visible.

/** m/s below which a thing counts as having LANDED. Generous: a corpse on a
 *  slope creeps, and waiting for a true zero means waiting forever. */
const REST_SPEED = 0.4
/** Ticks a corpse lies where it fell before it goes. 5 s — long enough to
 *  read what you did to it, short enough that a firefight does not leave a
 *  field of them. */
export const CORPSE_LINGER = 300
/** …and for a limb, which is smaller, more numerous, and less interesting to
 *  look at once it has stopped moving. */
export const LIMB_LINGER = 180
/** Ticks the dissolve itself takes. Slow enough not to read as a pop, quick
 *  enough that the body is gone before you have looked back at it. Exported
 *  because `view.ts` divides by it to get the 0..1 the renderer wants, and
 *  two copies of a fade length is a fade that ends twice. */
export const FADE_TICKS = 96
/**
 * Damage one limb absorbs before it comes off.
 *
 * 45 against the deagle's 50 and the rifle's 18: **one** hand-cannon round
 * takes an arm, **three** rifle rounds do. Sized below the 100 hp body
 * deliberately, because a limb you can never remove before the thing dies is a
 * feature nobody sees.
 *
 * And the reason it matters that this SURVIVES the dirt nap: a killed zombie
 * gets back up (`RESPAWN_TICKS`), so damage to the body is temporary by
 * design. Damage to its limbs is not. You cannot kill them for good — you can
 * take them apart, and that is the only progress a horde offers.
 */
const LIMB_HP = 45

/** Speed a body loses when both legs are ruined. 0.55 leaves a crippled
 *  zombie at 45 % — still coming, and now something you can walk away from,
 *  which is the point of shooting a leg instead of a chest. */
const LIMP_SLOW = 0.55
/** Muscle tone a ruined leg is capped at. Low enough that the leg is mostly
 *  physics (the rig blends by 1 − tone) and reads as trailing; not 0, because
 *  a leg with no tone at all folds under the body instead of dragging behind
 *  it — 0 is what a SEVERED leg gets, and that one is not attached. */
const SLACK_LEG = 0.25

/**
 * Does a ruined limb come OFF, or just stop working?
 *
 * ADR 0015's dismemberment cuts the joint and the part becomes debris, and on
 * a PRIM body that is exactly right: the severed lane's tone pins at 0, the
 * rig draws the bone where the part actually is, and the arm lands on the
 * road.
 *
 * A VRM skin cannot do that, and the failure is loud. `ViewDef.avatar`
 * retargets ROTATION only (client `avatar.ts`) onto a humanoid bone welded to
 * its parent, so a detached arm cannot travel — it stays on the shoulder and
 * copies the rotation of a chunk of debris tumbling on the road. The prim body
 * is hidden under an avatar (client `rig.ts`, `replaced` is absolute), so the
 * chunk itself draws nothing: the arm sticks straight out, aimed at something
 * invisible.
 *
 * OFF, a ruined limb goes SLACK instead. The joint stays, the tone drops, and
 * because tone is the muscle GAIN as well as the render blend (ADR 0006) the
 * limb genuinely dangles on physics — with its anatomical cone still bounding
 * it, so the flail stays a person's. It costs nothing on the wire (the tone
 * word already goes to every replica) and it reads the same on a prim body as
 * on a skin, which is the property the two-brains split keeps losing.
 *
 * This is a CONTENT choice, not a law, and it is the DEFAULT rather than the
 * rule: a spawn may ask for the cut with `{ detach: true }`, which is how ADR
 * 0015's own tests still exercise the machinery they pin, and how a wave could
 * one day field bodies that come apart. Flip the default back for a def with
 * no avatar, or once a skin can collapse the bone and draw the piece.
 */
const LIMB_DETACH = false

/** Per-spawn override of `LIMB_DETACH`. Stored as 0/1 in state rather than
 *  read from params at the hit, because params are the spawn op's and the
 *  ledger outlives it. */
const detachOf = (params: Record<string, unknown>): number =>
  (params.detach === undefined ? LIMB_DETACH : params.detach === true) ? 1 : 0

/** Muscle tone a ruined ARM is capped at while it stays attached
 *  (LIMB_DETACH off). Far under SLACK_ARMS, so a dead arm hangs and swings
 *  off the gait instead of reaching with the live one — and not 0, for the
 *  same reason SLACK_LEG is not: a limb with no tone at all rests against its
 *  cone stop rather than hanging from it. An arm carries no weight, so it can
 *  sit much lower than a leg. */
const DEAD_ARM_TONE = 0.08
/** …and a ruined NECK, which lolls. Same argument, a little higher: the head
 *  is heavy and the neck cone is short. */
const DEAD_HEAD_TONE = 0.1

/** How ruined a limb is, 0..1, by the joint that would cut it. Severed is 1
 *  by definition; short of that it is the fraction of `LIMB_HP` that limb has
 *  absorbed, so the damage arrives gradually and the limb failing is the end
 *  of a slope rather than a surprise. */
const limbHurt = (st: ZombieState, j: string): number => {
  if (st.doll.severed.includes(j)) return 1
  const taken = st.limb[j] ?? 0
  return taken >= LIMB_HP ? 1 : taken / LIMB_HP
}

/** The legs' own reading of it — the drag `LIMP_SLOW` and `SLACK_LEG` ride. */
const legHurt = (st: ZombieState, side: 'L' | 'R'): number =>
  limbHurt(st, side === 'L' ? 'hipL' : 'hipR')

/** Which limb a hit landed on, as the JOINT that would cut it — '' for the
 *  torso. Whole limbs only (`shoulder`/`hip`, never `elbow`/`knee`): at prim
 *  scale nobody can aim for an elbow, and an arm off at the shoulder reads
 *  from thirty metres where a forearm does not. The finer cuts stay in
 *  `SEVER_PARTS` for whatever wants them. */
const limbAt = (lx: number, ly: number): string =>
  ly > HEAD_LY
    ? 'neck'
    : ly < LEG_LY
      ? lx < 0 ? 'hipL' : 'hipR'
      : Math.abs(lx) > ARM_LATERAL
        ? lx < 0 ? 'shoulderL' : 'shoulderR'
        : ''

const SHAMBLE_SPEED = 0.9 // m/s aimless drift — a shuffle next to RUN_SPEED 7
const LURCH_SPEED = 2.6 // m/s with a mark: menacing, but a walking pawn outpaces it
const SEARCH_SPEED = 1.4 // m/s toward a last-seen spot — urgent, not locked-on
const SENSE_RANGE = 12 // m — inside the plaza it notices you; across the map it doesn't
const REACH = 1.1 // m — press to crowd-force range and loom; never orbit the target
const TURN_BLEND = 0.06 // per-tick heading ease — it turns like a barge, so you can circle it
const WANDER_MIN = 180 // ticks — a wander leg lasts 3 s…
const WANDER_JITTER = 300 // …to 8 s, so a pack drifts apart instead of marching
/**
 * THE LOITER (docs/horde.md phase 3): between wander legs a zombie RESTS —
 * stands where it is and stops writing to its body entirely.
 *
 * This is the far-field lever, and it is deliberately a BEHAVIOUR rather
 * than an LOD: the measured facts are that a moving capsule can never sleep,
 * that Rapier re-wakes anything a script translates (so sleep-and-carry is
 * impossible — see docs/horde.md), and that a body nobody writes to falls
 * asleep by itself and costs ~nothing. So the cheap state has to be one the
 * CREATURE can plausibly be in, and "standing around" is the most
 * zombie-authentic state there is — L4D's wanderers stagger, cough, lean on
 * walls and stand; ours sway on the idle rig. A resting body stays solid and
 * physically present: a truck still bowls it, a bullet still lands, and the
 * Δv detector still fires, which is everything the ghost-freeze design got
 * wrong.
 *
 * 8–20 s of rest against 3–8 s legs ≈ a quarter of wanderers walking at any
 * moment, so a field reads as a slow churn rather than statues OR a march.
 * Measured at rest-800: 13.3 → 7.1 ms/tick.
 */
const REST_MIN = 480 // ticks — 8 s…
const REST_JITTER = 720 // …to 20 s
const WALL_PROBE = 1.0 // m chest-height probe — a wall in the face ends the leg early
/** Dynamic bodies the gaze may step past before it gives up (see the sight
 *  block). Four covers a truck plus a rank of bodies in front of it; the
 *  budget exists so a freak column of props can't spin rays forever, and
 *  running it out reads as "still visible" — dynamic things are not cover. */
const SIGHT_HOPS = 4
const SIGHT_SKIN = 0.05 // m nudge past a hit, so the next ray can't re-hit it
/** Thinks between full gazes; the answer is held in between (and always
 *  re-cast inside ATTACK_RANGE, so nothing swings on a memory). 4 against the
 *  far brain's stride of 3 means a hibernating shambler looks up every 12
 *  ticks — 200 ms, under half a swipe's windup, and it still walks toward the
 *  last place it saw you the whole time. Measured at 240 packed: rays fell
 *  from 39 % of the tick to 12 %. Raise it and a crowd notices you later;
 *  lower it and you pay four rays per body per think again. */
const SIGHT_PERIOD = 4

// --- The swipe: the melee verb (STATUS's "shove or melee" item — content,
// as promised). Wound up so it telegraphs, ranged so backpedaling beats it.
const SWIPE_DAMAGE = 15 // ~7 hits to down a full pawn — a mob is the threat, not one
const SWIPE_IMPULSE = 48 // N·s — over STAGGER_IMPULSE 40: the escalation shelf's first customer
const SWIPE_RANGE = 1.6 // m — an arm past the loom distance; the windup can still miss
/**
 * Vertical half-window on a strike, capsule CENTRE to capsule centre (m).
 *
 * Every other range in this brain is deliberately HORIZONTAL — a zombie
 * navigates a ground plane, and the mark's distance is `√(dx² + dz²)` so that
 * a target on a ramp or a kerb is chased at its map position rather than its
 * altitude. That is right for walking toward someone and flatly wrong for
 * hitting them: with no vertical term at all, a player hovering in fly mode
 * 50 m up reads as distance ZERO to the whole crowd underneath, and gets
 * mauled in mid-air by zombies standing on the ground.
 *
 * They still gather beneath you, which is the good half of the behaviour and
 * is kept. They just cannot reach that high.
 *
 * 2.0 is sized off what a strike should plausibly cover — the pawn capsule is
 * 1.75 m tall, so centre-to-centre 2.0 lets a zombie hit someone standing on
 * a crate or a kerb, and on the low ledges the plaza is full of, while
 * leaving anything a body-length overhead alone. It is NOT a sight limit: the
 * horde still tracks you from the warehouse rafters, it just waits below.
 */
const SWIPE_LIFT = 2.0
const inSwipeHeight = (targetY: number, selfY: number): boolean =>
  Math.abs(targetY - selfY) <= SWIPE_LIFT
const ATTACK_RANGE = 1.3 // m — start winding up just past reach, so the lunge closes it
const SWIPE_WINDUP = 24 // ticks — 0.4 s of readable telegraphy before it lands
const SWIPE_COOLDOWN = 150 // ticks — 2.5 s between swipes; two zombies out-damage one
const LUNGE_SPEED = 3.6 // m/s during the windup — the pounce that closes the last step
/** How many of the horde may be winding up at once (kit.ts `claimAttack`).
 *  A crush measured EIGHT simultaneous windups, which reads as a wall rather
 *  than eight warnings — every strike telegraphs for 0.4 s and they all
 *  telegraphed together. Two keeps the tell readable. It does not make the
 *  horde weaker: a token is held for the 24-tick windup against a 150-tick
 *  personal cooldown, so the crowd's own rate never approached the ceiling
 *  and total damage is unchanged — the hits just stop arriving in a clump. */
const HORDE_ATTACK = 2

// --- Encirclement: a slot around the mark instead of a queue behind it.
/** Tangent added per unit of approach heading at full swing. 0.85 turns the
 *  walk ~40° off the direct line — enough that a crowd visibly flows around
 *  you, short of the orbit that never closes. */
const SLOT_SWING = 0.85
/** m over which the swing eases out as it closes, so the ring tightens into
 *  a grab instead of circling. Measured off LURCH_SPEED: ~2 s of closing. */
const SLOT_FADE = 6
/** The golden-ratio fraction — the irrational stride world.ts spreads its
 *  horde morphs with, reused so consecutive entity ids never share a slot. */
const GOLDEN_FRAC = 0.618033988749895
const frac = (n: number): number => n - Math.floor(n)

// --- The slack body: muscle tone is both the physical gain AND the render
// blend toward the doll (ADR 0006), so capping it makes the arms genuinely
// dangle and swing with the gait. Windup stiffens (the cap lifts) — the
// arms visibly gather before the swipe lands. Legs stay 1: the capsule does
// the footwork, and slack legs would read as a stumble, not a shamble.
const SLACK_ARMS = 0.55
const SLACK_HEAD = 0.8

// --- The reach (landed 2026-08-12, verdict in: it stays). The classic
// zombie carriage: shoulder/elbow motors re-targeted AFTER driveDoll, which
// is the wound-clutch's own seam (doll.ts — last write on a motor wins), so
// this needs nothing from the framework. The slack tone still does the
// tracking, so the reach SAGS and sways with the shamble instead of locking
// into a mannequin hold — the drawn arm is the tone blend's share of the
// physical one (ADR 0006). ARMS_OUT stays as the kill switch: flip it and
// the arms go back to the pure gait-swing dangle.
const ARMS_OUT = true
const REACH_PITCH = 1.05 // rad shoulder target fwd of hang; slack tone sags it to ~2/3
const REACH_SPLIT = 0.15 // rad the R arm hangs under the L — broken symmetry reads dead, not drilled
const REACH_SPLAY = 0.16 // rad outward, past the gait's 0.06 — hands wider than the hips
const REACH_SWAY = 0.12 // rad of alternating bob riding the doll's own gait phase
const REACH_ELBOW = 0.35 // slack forearm droop — straighter than the gait's swing fold
const WINDUP_PITCH = 1.5 // the gather: arms rear high…
const WINDUP_SPLAY = 0.45 // …and wide over the windup's stiffening tone
const WINDUP_ELBOW = 0.9 // cocked, so the strike's release swings the forearms down
const REACH_BLEND = 0.05 // per-tick weight ease — no pop at the stagger/clutch/brace seams
/** Ticks the slack tone caps take to come back after a doll WAKES from
 *  hibernation (see the wake edge in onTick). Long enough for the muscles to
 *  pull the just-woken arms into the shamble before the blend makes them
 *  visible — ~0.4 s, which is under the time it takes a zombie to matter. */
const WAKE_EASE = 26
// --- The horde LOD (ADR 0009) is the creatures kit's now (`../kit`): the
// doll is ~94 % of a walking zombie's sim cost, so far from every pawn it
// HIBERNATES and the brain thinks on a stride. HORDE_LOD's 20/16 m radii sit
// past SENSE_RANGE 12, so the doll is always awake — arms out — before a
// zombie can ever see you, and the 4 m of hysteresis stops a pawn pacing the
// ring from strobing it. STILL_SQ comes from the doll's own stillness gate
// rather than being retyped here.
// Head pitch on the anim lane: drooped on the wander, lifted on a mark. The
// SIGN is a live-hardware check (the rig's aim overlay convention) — if the
// wandering head points skyward, flip these two.
const DROOP_PITCH = -0.35 // rad — hanging head while nothing is worth eating
const HUNT_PITCH = 0.1 // rad — it sees you; the head comes up
const PITCH_BLEND = 0.04 // per-tick ease between the two

type ZombieState = PlayerState & {
  detach: number // 1 = ruined limbs come off (ADR 0015), 0 = they go slack
  hx: number // eased travel heading (unit horizontal) — also the facing
  hz: number
  wx: number // current wander leg's direction, held between re-rolls
  wz: number
  think: number // ticks left on this wander leg
  lsx: number // last spot the mark was SEEN at — the search waypoint
  lsz: number
  // ONE MEANING PER FLAG. `seen` and `trail` are written together everywhere
  // today, and that is the point: they used to be one flag carrying both a
  // navigation fact and an LOD promise, and three horde-scale regressions in a
  // row came from one side changing what the other was still relying on
  // (docs/horde.md, the `st.seen`-mark post-mortems). Split, either side may
  // now diverge without re-auditing the other.
  seen: number // 1 while a last-seen spot is worth WALKING to — navigation only
  trail: number // 1 while that walk also promises a live doll worth WATCHING —
  // read by nothing but `askHibernate`'s trail veto
  windup: number // ticks until the wound-up swipe lands (0 = not attacking)
  swipeCd: number // ticks until the next swipe may start
  pitch: number // eased head pitch riding the anim lane
  reach: number // eased 0..1 weight of the arms-out overlay
  farGrounded: number // grounded at the last full think (1/0) — the far stride's gravity gate
  wasHib: number // 1 while the doll was hibernating last tick — the wake edge
  wake: number // ticks left of the wake ramp that eases the slack caps back in
  band: number // m from the team past which this body retires (see hordeBand)
  rest: number // ticks left of the current loiter (0 = walking a wander leg)
  gazeCd: number // thinks until the next full gaze (-1 = never gazed: stagger me)
  gaze: number // last gaze's answer: 1 = the mark was visible
  ranks: number // …and how many bodies it stood behind (the crowd LOD's depth)
  limb: Record<string, number> // damage per severable joint (ADR 0015)
  /** Wave bookkeeping, and vestigial in THIS def since the merge: the corpse
   *  clock below retires every body, so there is no rise-again left to opt out
   *  of. Still set from params because the kit and the variants read it. */
  despawnOnDeath: boolean
  /** Ticks this corpse has spent at rest. 0 while alive OR while still
   *  tumbling; past CORPSE_LINGER it is sinking, and past + SINK_TICKS it is
   *  gone. One counter for the whole lifecycle, so there is one thing to
   *  read when asking how far along a body is. */
  gone: number
  /** The same counter per severed JOINT, keyed as `limb` is. A limb that is
   *  still rolling does not advance, which is what makes the linger start
   *  when it LANDS rather than when it came off. */
  limbGone: Record<string, number>
}

/** tan(22.5°): 8-way bucketing without atan2 (D1) — same slopes damage.ts
 *  uses; the octant feeds the flinch action id only. */
const T22 = 0.41421356237309503
const octantOf = (fwd: number, right: number): number => {
  const af = Math.abs(fwd)
  const ar = Math.abs(right)
  if (ar <= af * T22) return fwd >= 0 ? 0 : 4
  if (af <= ar * T22) return right >= 0 ? 2 : 6
  if (fwd >= 0) return right >= 0 ? 1 : 7
  return right >= 0 ? 3 : 5
}

/**
 * LAND, LIE, GO — one beat of a thing's retirement, for one set of parts.
 *
 * Returns the advanced counter. The caller owns where it is stored, which is
 * the only difference between a corpse (one counter on the state) and a
 * severed limb (one per joint) — the arithmetic is identical, so it is
 * written once.
 *
 * The counter only advances while the parts are SLOW, which is what makes
 * "after it lands" the trigger rather than "after it was killed": a body
 * still rolling down a bank, or one a truck is shunting, holds at 0 and its
 * five seconds start when it comes to rest.
 *
 * The sim half is ONLY the clock. Nothing here moves or hides a body — the
 * dissolve is `view.ts`'s, off these same counters — so a corpse lies exactly
 * where it fell for as long as it is visible, and what this returns is the one
 * number both halves read.
 */
function retire(ctx: Ctx, parts: readonly string[], t: number, linger: number): number {
  // Past the fade there is nothing left to time; the caller decides what
  // becoming invisible means for its kind of thing.
  if (t > linger + FADE_TICKS) return t
  let fastest = 0
  for (const name of parts) {
    const v = ctx.part(name).velocity()
    const sp = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
    if (sp > fastest) fastest = sp
  }
  // Still moving: it has not landed, so nothing is counting yet.
  if (t === 0 && fastest > REST_SPEED * REST_SPEED) return 0
  return t + 1
}

/** Every doll part, once, at module scope — the corpse sinks all of them and
 *  the list is the framework's rather than a copy of it here. */
const DOLL_PART_NAMES: readonly string[] = Object.keys(dollParts())

export default defineEntity({
  // Non-holder replicas puppet the whole doll from the hub's stream, exactly
  // as they do a remote player's pawn — same groups, so a corpse is solid.
  streamPuppet: { ragdollGroup: DOLL_GROUP, ragdollFilter: DOLL_STAGGER_FILTER },
  // Capsule-vs-capsule contact is excluded (PAWN_FILTER); the script force
  // below keeps bodies apart, and pawns' own crowdSep reads this flag too —
  // a zombie pressing in shoves you back without solver contact.
  repelPeers: true,
  hubDriven: true,
  colorSlots: [
    0x7c8a5a, // slot 0 — head/torso/upper arms: putrid moss green, the read
    0x3f3a33, // slot 1 — pelvis/thighs: grave-dirt remains of trousers
    0x93a56f, // slot 2 — forearms/hands: paler, longer-dead flesh
    0x5a6247, // slot 3 — accent
  ],
  parts: (params) => {
    // Same body model as the pawn (ADR 0007): capsule, mass and doll all
    // derive from the one replicated morph — world.ts spawns a lanky one and
    // a squat one, and they are genuinely different bodies, not re-skins.
    const morph = morphOf(params)
    const d = deriveBodyDims(morph)
    return {
      body: {
        geometry: capsule(d.capsuleHeight, d.capsuleRadius),
        color: slot(0),
        gravityScale: 0, // gravity is script-integrated, as for the pawn
        friction: 0, // velocity-driven movement — surface friction only fights it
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
  // Hold the doll's joints wherever this script doesn't run (hub-driven: that
  // is every client) — same reasoning as the pawn's remote hold.
  remoteHoldJoints: Object.keys(dollJoints()),
  state: (params) => {
    // The placement contract (`HordeSpawnParams`): a spawn mark, if whoever
    // placed this body knew where the trouble was (the director sets it —
    // see its comment). It seeds the last-seen spot, so a fresh body walks
    // toward the team instead of wandering off, and acquires them properly
    // once they are inside SENSE_RANGE. Absent for a bootstrap-placed body,
    // which should just be standing around.
    const mark = markOf(params)
    const band = bandOf(params)
    const despawnOnDeath = despawnOnDeathOf(params)
    return {
      ...state(ZOMBIE_TUNING, params),
      /** 1 = ruined limbs come OFF (ADR 0015); 0 = they go slack. See
       *  `LIMB_DETACH` for why the default is 0. */
      detach: detachOf(params),
      hx: 0,
      hz: 1,
      wx: 0,
      wz: 1,
      think: 0,
      /** How far this body may get from the team before it retires — set by
       *  whoever placed it, since only they know how big the population is
       *  (see `hordeBand`). Falls back to the policy default. */
      band: band !== null ? hordeBand(band) : HORDE_POP.despawnDist,
      rest: 0,
      lsx: mark !== null ? mark[0] : 0,
      lsz: mark !== null ? mark[1] : 0,
      seen: mark !== null ? 1 : 0,
      trail: mark !== null ? 1 : 0,
      windup: 0,
      swipeCd: 0,
      pitch: DROOP_PITCH,
      reach: 0,
      farGrounded: 0,
      wasHib: 0,
      wake: 0,
      gazeCd: -1,
      gaze: 0,
      ranks: 0,
      /** Damage each severable limb has taken, keyed by the JOINT that cuts it
       *  (ADR 0015). Nothing resets it: there is no rise-again to reset it
       *  ACROSS any more, and a limb's damage is permanent within one life. */
      limb: {} as Record<string, number>,
      despawnOnDeath,
      gone: 0,
      limbGone: {} as Record<string, number>,
    }
  },

  onHit(ctx: Ctx, hit: HitEvent) {
    // The pawn's combat ledger (damage.ts), minus what a zombie has no use
    // for: no camera-kick lastHit, no sprint to break. Zones scale damage,
    // the impulse shoves, the flinch + doll impact act the hit out, and the
    // 0-crossing drops the corpse with the rise-again timer.
    const st = ctx.state as unknown as ZombieState
    const body = ctx.part('body')
    const bp = body.position()
    const from = qRotate(qConj(body.rotation()), [-hit.dir[0], -hit.dir[1], -hit.dir[2]])
    const oct = octantOf(-from[2], from[0])
    const ly = (hit.point[1] - bp[1]) / st.dims.capsuleHalf
    const zone = ly > HEAD_LY ? 0 : ly < LEG_LY ? 2 : 1
    const amount =
      zone === 0 && st.t.HEADSHOT_LETHAL
        ? st.health
        : Math.round(hit.amount * (zone === 0 ? st.t.HEADSHOT_MULT : zone === 2 ? st.t.LEGSHOT_MULT : 1))
    const wasAlive = st.health > 0
    st.health = Math.max(0, st.health - amount)
    if (hit.impulse > 0) body.applyImpulseAt(vScale(hit.dir, hit.impulse), hit.point)
    if (wasAlive && st.health === 0) {
      ctx.triggerAnim(2)
      dollCrash(ctx, st, { deadTicks: st.t.RESPAWN_TICKS, wound: zone })
      // "I just died", for the wave ledger (waves.ts). THE 0-CROSSING is the
      // only correct edge: it fires once per life, on the tick the kill
      // actually happened, and it is a fact this script owns rather than one
      // the Director has to guess from a census. Unconditional — `reportDeath`
      // ignores a def the wave table does not list, so a creature never has
      // to know whether the game it is in has waves.
      reportDeath(ctx, 'zombie')
    }
    // --- DISMEMBERMENT (ADR 0015). Where on the body, and has that limb had
    // enough? The lateral term needs the hit point in the BODY frame; the
    // vertical one is already `ly`.
    const lp = qRotate(qConj(body.rotation()), [hit.point[0] - bp[0], hit.point[1] - bp[1], hit.point[2] - bp[2]])
    const joint = limbAt(lp[0] / st.dims.capsuleRadius, ly)
    if (joint !== '') {
      const taken = (st.limb[joint] ?? 0) + amount
      st.limb[joint] = taken
      // A LETHAL headshot always takes the head, whatever the ledger says: the
      // damage it deals is only the health that was left, so a zombie already
      // down to 8 hp would otherwise keep its head on the shot that removes
      // it. Decapitation is the one everybody is going to try on purpose.
      const off = taken >= LIMB_HP || (joint === 'neck' && wasAlive && st.health === 0 && st.t.HEADSHOT_LETHAL)
      // The ledger above is kept either way — `limbHurt` reads it, so a limb
      // that no longer comes off still goes slack on exactly the same slope.
      // Only the CUT is optional (LIMB_DETACH).
      if (off && st.detach === 1 && !st.doll.severed.includes(joint)) st.doll.sever.push(joint)
    }
    ctx.triggerAnim(flinchAction(zone, oct))
    dollImpact(ctx, st.doll, zone, oct, hit, st.t)
    if (hit.impulse >= st.t.STAGGER_IMPULSE && st.doll.mode === 0) {
      const w = Math.round(st.t.STAGGER_BODY_TICKS * Math.min(2, hit.impulse / st.t.STAGGER_IMPULSE))
      const hl = Math.sqrt(hit.dir[0] * hit.dir[0] + hit.dir[2] * hit.dir[2])
      dollStagger(st.doll, w, hl > 0.3 ? [hit.dir[0] / hl, 0, hit.dir[2] / hl] : null)
      st.staggerTicks = Math.max(st.staggerTicks, w)
    }
    // Getting shot turns it up the incoming round's path: the shot's origin
    // becomes a "last seen" mark, so plinking one from the warehouse roof
    // starts it searching your way.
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
    // Hold this tick's attack token FIRST, before any of the paths below can
    // return early. A knockdown cancels a swipe and bails; a crash bails; a
    // strided think bails. Every one of those leaves a swing that IS in the
    // air uncounted, the budget reads low next tick, and it lets an extra
    // attacker in — which is exactly how a cap of 2 was measured at 3.
    if (st.windup > 0) holdAttack(ctx)
    // The WAKE EDGE. A hibernating doll is parked asleep with its tone word
    // at 1, so the rig draws it entirely and the parked body is invisible.
    // The tick it wakes, its bodies are still at the rest layout the SNAP pin
    // just re-laid, and the muscles need a few ticks to haul them into the
    // shamble. Slamming the slack caps back on that same tick makes the doll
    // 45 % VISIBLE (blend = 1 − tone) while it is still mid-haul — which is
    // exactly the arm twitch a waking zombie showed. So the caps ease in over
    // WAKE_EASE ticks: tone holds at 1 while the doll gets into position, and
    // the blend fades up on a pose that is already right.
    if (st.doll.hibernating) st.wasHib = 1
    else if (st.wasHib === 1) {
      st.wasHib = 0
      st.wake = WAKE_EASE
    }
    if (st.wake > 0) st.wake--

    // The slack body: cap arm/head tone BEFORE driveDoll (its recovery pulls
    // toward 1 each tick — the cap is the new ceiling; hit dips still go
    // lower). A windup lifts the cap, so the arms stiffen for the swipe.
    // A pending HIBERNATE request also lifts it: driveDoll only grants the
    // doll LOD at tone 1 (a mid-flinch doll must finish flinching), so the
    // caps must stand aside for the ~half-second ramp.
    if (st.doll.mode === 0 && st.windup === 0 && !st.doll.hibernate) {
      // 0 at the moment of waking → 1 once the ramp has run.
      const w = st.wake > 0 ? 1 - st.wake / WAKE_EASE : 1
      const capArms = 1 - (1 - SLACK_ARMS) * w
      const capHead = 1 - (1 - SLACK_HEAD) * w
      const tn = st.doll.tone
      tn.armL = Math.min(tn.armL, capArms)
      tn.armR = Math.min(tn.armR, capArms)
      tn.head = Math.min(tn.head, capHead)
      // A HURT LEG GOES SLACK, which is the drag itself rather than a picture
      // of one: the rig blends a tracked bone toward its doll part by 1 − tone,
      // so a leg at SLACK_LEG is mostly physics — it sags, trails and catches
      // up, driven by the same motors at a fraction of their gain. Nothing new
      // crosses the wire either; the tone word already goes to every replica.
      // Under the same `!hibernate` gate as the arms: the cap must stand aside
      // for the LOD's ramp or a limping body could never sleep its doll.
      const hurtL = legHurt(st, 'L')
      const hurtR = legHurt(st, 'R')
      if (hurtL > 0) tn.legL = Math.min(tn.legL, 1 - (1 - SLACK_LEG) * hurtL * w)
      if (hurtR > 0) tn.legR = Math.min(tn.legR, 1 - (1 - SLACK_LEG) * hurtR * w)
    }
    // A RUINED ARM IS DEAD WEIGHT — the same slope the legs ride, ending far
    // lower, and the whole of what LIMB_DETACH-off buys: the limb hangs off a
    // joint that is still there instead of aiming at debris that is not.
    //
    // Deliberately OUTSIDE the windup gate above, which is the one thing the
    // leg version does not need: a windup lifts the arm cap so the swipe can
    // gather, and an arm that has been shot to pieces must not gather with it.
    // Still under `!hibernate`, for the reason the legs are — driveDoll only
    // grants the doll LOD at tone 1, so every cap has to stand aside for the
    // ramp or a maimed body could never sleep its doll (ADR 0009).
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
    // The standing doll shadows the capsule every tick, first — same contract
    // as pawn.ts, so the ragdoll return below is covered.
    //
    // The wave's own "leave after the fall has played" despawn used to sit
    // here, on a flat tick count off `ragTicks`. The corpse clock below
    // replaces it and is strictly more: it only counts while the body is at
    // REST, so one still rolling down a bank holds at 0; it dissolves rather
    // than popping; and it retires severed limbs on their own clock. Two
    // despawn paths on one body would have raced.
    driveDoll(ctx, st, 0)

    // Whatever has come OFF this body is on its own clock, whether the body
    // is still walking around or lying next to it. After `driveDoll`, so the
    // group writes in `retire` are the ones the step sees.
    for (const joint of st.doll.severed) {
      const parts = SEVER_PARTS[joint]
      if (parts === undefined) continue
      const t = st.limbGone[joint] ?? 0
      // FADED OUT. It is invisible now, so the only thing left to spend on it
      // is the solver, and that goes too: collisions off (nothing can be
      // shoved by a limb nobody can see) and asleep, which costs nothing at
      // all (ctx.ts). Both are re-asserted every tick, and that is deliberate
      // rather than defensive — `deriveSevered` hands a debris part its
      // collisions back on every tick it runs, so a one-shot write would be
      // overwritten before the step. This runs AFTER `driveDoll` for exactly
      // that reason; it is the documented contract for these mutators
      // ("re-derive it every tick from replicated state"), not a fight with it.
      if (t > LIMB_LINGER + FADE_TICKS) {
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
      // Down (crash or corpse): physics owns the body; the rig draws the doll.
      ctx.setAnim(AnimState.RAGDOLL, 0, 0)
      st.prevVel = null
      st.windup = 0 // a knockdown cancels the swipe — no hit from the floor
      // …and decide whether this tumble is worth REASONING about (kit.ts).
      // Distance only: the crowd-depth question is about standing bodies
      // blocking a sightline, and this one is already on the floor. Cheap
      // enough to run for every downed body — one pawn read against the
      // twelve-joint behaviour stack it may switch off.
      const dp = ctx.part('body').position()
      let nearest = Infinity
      for (const id of ctx.entityIds('pawn')) {
        const cap = ctx.body({ entityId: id, part: 'body' })
        if (!cap) continue
        const mp = cap.position()
        const ddx = mp[0] - dp[0]
        const ddz = mp[2] - dp[2]
        const dd = Math.sqrt(ddx * ddx + ddz * ddz)
        if (dd < nearest) nearest = dd
      }
      askQuietTumble(ctx, st, HORDE_LOD, { nearestPawn: nearest })
      // …and retire outright if the player has walked clean away from it: a
      // corpse serving out a 10 s dirt nap a hundred metres behind you is a
      // body the director could be spending in front of you instead. Guarded
      // on a pawn EXISTING (nearest stays Infinity in an empty world, which
      // would otherwise retire the entire horde).
      if (nearest !== Infinity && nearest > st.band) {
        ctx.despawn()
        return
      }
      // THE CORPSE ITSELF, once it is a corpse rather than a knockdown —
      // `health === 0` is the difference, since a body knocked flat by a truck
      // is in this same block and is going to get up.
      if (st.health === 0) {
        st.gone = retire(ctx, DOLL_PART_NAMES, st.gone, CORPSE_LINGER)
        // Faded out and out of the world. A whole entity CAN retire itself, so
        // a corpse does not need the limb's sleep-and-hold: it stops costing
        // anything at all, which is the actual saving here.
        if (st.gone > CORPSE_LINGER + FADE_TICKS) ctx.despawn()
      }
      return
    }
    const body = ctx.part('body')
    const p = body.position()
    const v = body.velocity()

    // FAR STRIDE (the brain LOD, ADR 0009): while the doll hibernates, the
    // full think below — raycasts, the crowd query, the velocity/facing
    // writes — runs on the kit's stride (staggered by id); between
    // thinks the capsule holds course on its own momentum, and only an
    // airborne body integrates gravity so a spawn drop still falls true.
    if (lodSkipsThink(ctx, st, HORDE_LOD)) {
      if (st.farGrounded === 0) {
        body.setVelocity([v[0], v[1] - t.GRAVITY * t.FALL_GRAVITY_MULT * DT, v[2]])
      }
      return
    }

    if (st.ragdollCooldown > 0) st.ragdollCooldown--
    if (st.staggerTicks > 0) st.staggerTicks--
    if (st.swipeCd > 0) st.swipeCd--
    // Δv escalation, parked-pawn parity (schizo ADR 0026 R4): a truck hit
    // ragdolls it, a shove staggers it. No static-wall carve-out needed —
    // its own top speed (LUNGE 3.6) sits under STAGGER_DV, so only an
    // external hit can cross either bar.
    if (st.prevVel) {
      const dx = v[0] - st.prevVel[0]
      const dy = v[1] - st.prevVel[1]
      const dz = v[2] - st.prevVel[2]
      if (dx * dx + dy * dy + dz * dz > t.RAGDOLL_DV * t.RAGDOLL_DV && st.ragdollCooldown === 0) {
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

    // The mark: nearest pawn by horizontal distance. Replica-local pawn reads
    // are sound here for the wisp's reason exactly — only the hub runs this.
    let targetId = 0
    let tpx = 0
    let tpy = 0
    let tpz = 0
    let tx = 0
    let tz = 0
    let best = Infinity
    for (const id of ctx.entityIds('pawn')) {
      const cap = ctx.body({ entityId: id, part: 'body' })
      if (!cap) continue
      const mp = cap.position()
      const ddx = mp[0] - p[0]
      const ddz = mp[2] - p[2]
      const d = Math.sqrt(ddx * ddx + ddz * ddz)
      if (d < best) {
        best = d
        targetId = id
        tpx = mp[0]
        tpy = mp[1]
        tpz = mp[2]
        tx = d > 1e-6 ? ddx / d : 0
        tz = d > 1e-6 ? ddz / d : 0
      }
    }

    // Line of sight: it hunts what it can SEE, and only the WORLD conceals.
    // A chest-height ray toward the mark, stopped short of the mark's own
    // capsule: a STATIC hit (warehouse wall, plinth, a shipping container)
    // breaks the gaze and demotes the chase to a walk toward the LAST SEEN
    // spot. A DYNAMIC hit does not — the ray steps past it and keeps
    // looking. Two things were broken while a truck counted as cover:
    // sitting in a vehicle made you INVISIBLE to the whole map (the hull
    // ate the ray, and a pawn in a seat has its capsule parked inside that
    // hull, so it could never be seen at all), and in a crowd the front
    // rank blinded the ranks behind it — at 200 zombies most of the horde
    // was staring at each other's backs. Cover is a building you break
    // sight behind, not an object you stand near.
    let sighted = false
    // How many DYNAMIC bodies the gaze stepped past to get here — which is to
    // say how deep in the crowd this one is standing. Free: the hop loop was
    // already walking them, it just never counted. The crowd half of the doll
    // LOD reads it below (ADR 0012).
    let ranksAhead = 0
    if (targetId !== 0 && best <= SENSE_RANGE) {
      // THE GAZE IS ON A CADENCE (docs/horde.md phase 1). A crowded gaze
      // spends its whole hop budget — every hop lands on a body and steps
      // past it — so in a crush this was the single most expensive thing the
      // brain did: measured at 240 packed, sight rays and their friends were
      // 39 % of the tick. Nothing they measure moves fast: a wall does not
      // appear between you and a shambler in 60 ms, and the crowd depth that
      // feeds the doll LOD already carries hysteresis for exactly that reason.
      //
      // So a full gaze runs every SIGHT_PERIOD thinks and the answer is held
      // between them — EXCEPT within arm's reach, where a stale answer would
      // be a swipe thrown at somebody who stepped behind a pillar. The ones
      // close enough to hit you are always honest; the ones behind them are
      // the ones being amortized, and they are most of a horde.
      if (st.gazeCd < 0) st.gazeCd = ctx.id % SIGHT_PERIOD // stagger, then hold phase
      let fresh = true
      if (st.gazeCd > 0 && best > ATTACK_RANGE) {
        st.gazeCd--
        sighted = st.gaze === 1
        ranksAhead = st.ranks
        fresh = false
      } else {
        const rayLen = best - 0.45 // stop at the mark's capsule skin
        if (rayLen <= 0) sighted = true
        else {
          sighted = true
          let along = 0
          for (let hop = 0; hop < SIGHT_HOPS && along < rayLen; hop++) {
            const between = ctx.raycast(
              [p[0] + tx * along, p[1], p[2] + tz * along],
              [tx, 0, tz],
              rayLen - along,
              { excludeSensors: true },
            )
            if (between === null) break
            if (!between.body.isDynamic()) {
              sighted = false
              break
            }
            ranksAhead++
            along += between.distance + SIGHT_SKIN // step past it and keep looking
          }
        }
        st.gaze = sighted ? 1 : 0
        st.ranks = ranksAhead
        st.gazeCd = SIGHT_PERIOD
      }
      // Only a FRESH answer may move the mark. Refreshing it from a HELD one
      // would keep writing the mark's CURRENT position for the rest of the
      // cadence window after they stepped behind a wall — cover that leaks
      // 200 ms of tracking is not cover, and "only static geometry conceals"
      // is a rule this brain is built on. A held `sighted` still drives the
      // approach; it just cannot re-aim it.
      if (sighted && fresh) {
        st.lsx = tpx
        st.lsz = tpz
        st.seen = 1
        st.trail = 1
      }
    } else if (targetId !== 0 && best <= HORDE_LOD.sleepDist) {
      // THE ARRIVAL BAND: inside `sleepDist`, outside SENSE_RANGE — the gaze
      // ray does not run here, so `ranksAhead` used to read 0 whatever stood
      // in front and the crowd rule was structurally OFF for the whole
      // walk-in (the 12–20 m blind spot, PLAN §4). Estimate depth from the
      // crowd index instead (`estimateRanks` — no ray, no wasm), on the
      // gaze's own cadence and id stagger so a wave never estimates in
      // unison. Sight stays 0: only the ray may answer SIGHT, because only
      // the ray knows about walls.
      st.gaze = 0
      if (st.gazeCd < 0) st.gazeCd = ctx.id % SIGHT_PERIOD // stagger, as the gaze does
      if (st.gazeCd > 0) {
        st.gazeCd--
        ranksAhead = st.ranks
      } else {
        ranksAhead = estimateRanks(ctx, p, tx, tz)
        st.ranks = ranksAhead
        st.gazeCd = SIGHT_PERIOD
      }
    } else {
      // Nobody anywhere near: drop the cache so someone walking back INTO
      // range is looked at properly rather than judged on a memory. Re-arm
      // the STAGGER (-1, not 0) while doing it — a director-spawned wave
      // crosses these boundaries together, and zeroing here would put every
      // member's first gaze on the same think, which is precisely the
      // per-tick ray spike the id stagger exists to prevent. The Director
      // creates that regime by construction, so this is not a hypothetical.
      st.gaze = 0
      st.ranks = 0
      st.gazeCd = -1
    }

    // RETIREMENT — the other half of the population flow (docs/horde.md
    // phase 2). A body this far from every pawn, with no trail left to walk,
    // is not a horde member any more; it is a body the director is paying for
    // where nobody can be surprised by it. It retires ITSELF, because
    // `ctx.despawn` despawns the caller and because "am I still worth
    // existing" is a question a creature can answer alone.
    //
    // The distance is deliberately far outside the shipped ring (58 m): this
    // is for a player who has WALKED AWAY, and a body vanishing at the edge of
    // vision would be worse than one appearing there. `targetId` guards an
    // empty world — with no pawn at all, `best` is Infinity and every zombie
    // alive would retire on the same tick.
    // The trail does not veto this forever, and getting that wrong is how the
    // first version never retired anybody: `seen` is set the moment a zombie
    // lays eyes on you (or is shot), and cleared only when it ARRIVES at the
    // mark — so a horde that watched you once walked toward a memory across
    // the whole map and never became eligible. A mark this far away is not a
    // trail worth walking; a mark still inside the band is, which keeps
    // "shot from across the plaza → comes to investigate" intact.
    if (targetId !== 0 && best > st.band) {
      // Squared compare, no `Math.hypot`: it is on the banned list (D1) for
      // the reason every libm transcendental is — its last bits are not
      // guaranteed to match across implementations, and two replicas that
      // disagree about a distance eventually disagree about a world.
      const tdx = st.lsx - p[0]
      const tdz = st.lsz - p[2]
      const far2 = st.band * st.band
      const trailFar = st.seen === 0 || tdx * tdx + tdz * tdz > far2
      if (trailFar) {
        ctx.despawn()
        return
      }
    }

    // The doll LOD request (ADR 0009, crowd half ADR 0012): too far to be
    // looked at, or too deep in the crowd to be seen — either sleeps the
    // doll, and a wound-up swipe vetoes both. driveDoll grants it next tick
    // if the doll itself is quiet; both rules carry hysteresis so neither a
    // pawn pacing the ring nor a shuffling rank can strobe it. A shot plants
    // `trail`, so a sniped zombie wakes its doll and walks over with its arms
    // out — that is the `trail` veto, and it deliberately does NOT hold off
    // the crowd rule.
    askHibernate(st, HORDE_LOD, {
      nearestPawn: targetId === 0 ? Infinity : best,
      busy: st.windup !== 0,
      trail: st.trail === 1,
      ranksAhead,
    })

    let dirx: number
    let dirz: number
    let speed: number
    if (sighted) {
      // Encirclement: come at the mark on a SLOT, not in single file. Walking
      // straight at a target is what makes a horde queue — everyone takes the
      // same line, so the crowd stacks into a wedge on one side and the ranks
      // behind shove the front rank's back. Swinging each approach tangentially
      // by its own fixed slot turns the same crowd into a ring closing in.
      //
      // The slot is the entity id through the golden-ratio fraction (the same
      // irrational-stride trick world.ts spreads morphs with): fixed for this
      // zombie's life, so it holds a consistent side instead of wobbling, and
      // neighbouring ids never share one.
      //
      // It EASES OUT over the last few metres so the ring actually closes:
      // full swing far out, straight at you inside REACH, or a horde would
      // orbit forever and never land a hand on anybody.
      const slot = frac(ctx.id * GOLDEN_FRAC) * 2 - 1 // −1..1, fixed per zombie
      const swing =
        SLOT_SWING * slot * Math.min(1, Math.max(0, (best - REACH) / SLOT_FADE))
      // Rotate the approach toward the tangent: perp of (tx,tz) is (−tz,tx).
      const ax = tx - tz * swing
      const az = tz + tx * swing
      const an = Math.sqrt(ax * ax + az * az) || 1
      dirx = ax / an
      dirz = az / an
      speed = best > REACH ? LURCH_SPEED : 0 // at reach: stop and loom
      // The swipe: just past reach, wound up, on cooldown, WITHIN ARM'S
      // HEIGHT — and holding one of the horde's attack tokens (kit.ts).
      // `claimAttack` is LAST so only a zombie that would otherwise have
      // swung spends one; the others keep pressing and take the next token.
      if (
        best <= ATTACK_RANGE &&
        inSwipeHeight(tpy, p[1]) &&
        st.swipeCd === 0 &&
        st.windup === 0 &&
        st.staggerTicks === 0 &&
        claimAttack(ctx, HORDE_ATTACK)
      ) {
        st.windup = SWIPE_WINDUP
        st.swipeCd = SWIPE_COOLDOWN
      }
    } else if (st.seen === 1) {
      // Search: walk to where it last saw the mark; arriving empty-handed
      // (or having no spot) hands the legs back to the wander.
      const sx = st.lsx - p[0]
      const sz = st.lsz - p[2]
      const sd = Math.sqrt(sx * sx + sz * sz)
      if (sd < 0.8) {
        st.seen = 0
        st.trail = 0
        st.think = 0 // re-roll a wander leg right where the trail went cold
        dirx = st.wx
        dirz = st.wz
        speed = SHAMBLE_SPEED
      } else {
        // Walking a FAR mark: prefer the flow field's route (ADR 0013) — it
        // goes AROUND the warehouse where the straight line scrubs along its
        // wall. Two boundaries, both deliberate:
        //  · the straight line stays as the fallback for the cases the field
        //    disclaims — not built yet, off-field, mark unreachable;
        //  · inside SENSE_RANGE of the mark the straight line is the POINT.
        //    The field flows toward the team's CURRENT position, and cover
        //    only works because a zombie that lost sight of you walks to
        //    where it SAW you, not to where you went. Far out the two
        //    directions agree and the field's routing wins; up close the
        //    mark's own semantics do.
        const flow = sd > SENSE_RANGE ? ctx.flowAt(p) : null
        if (flow !== null) {
          dirx = flow[0]
          dirz = flow[1]
        } else {
          dirx = sx / sd
          dirz = sz / sd
        }
        speed = SEARCH_SPEED
      }
    } else {
      // Wander: hold a leg until its clock runs out or a wall ends it early
      // (the warehouse interior would otherwise pin it to a corner for the
      // whole leg). Direction from the seeded rng via dSin/dCos (D1/D3).
      // A strided far brain burns its leg clock at the stride rate, so a
      // hibernating wanderer re-rolls on the same 3–8 s cadence as a near one.
      const tickStep = st.doll.hibernating ? HORDE_LOD.stride : 1
      // THE LOITER IS FOR THE UNWATCHED. Resting is gated on the doll being
      // HIBERNATED, and the first version that let everyone rest cost a
      // measurement to understand: a body resting inside the doll wake band
      // (< 20 m of a pawn) parks a fully-motored 13-part doll on the spot for
      // the whole 8-20 s rest. Walkers used to drain that ring — anything
      // that drifted within sight converged on the pawn and got depth-slept
      // in the crush — so the awake-doll population near a player was 6;
      // resting bodies accumulated there instead, and it was 59, at ~0.12 ms
      // each. Near a pawn a wanderer now behaves exactly as it always did.
      if (!st.doll.hibernating) st.rest = 0
      if (st.rest > 0) {
        // Resting. No wall probe (it is not going anywhere), and the walk
        // resumes when the clock runs out.
        st.rest = Math.max(0, st.rest - tickStep)
        dirx = st.hx
        dirz = st.hz
        speed = 0
      } else {
        st.think -= tickStep
        const ahead = ctx.raycast(p, [st.hx, 0, st.hz], WALL_PROBE, { excludeSensors: true })
        const blocked = ahead !== null && !ahead.body.isDynamic() && Math.abs(ahead.normal[1]) < 0.5
        if (st.think <= 0 || blocked) {
          // A leg ends into a REST when nobody could tell, into the next leg
          // when someone could. A wall cuts a leg short the same way, and
          // standing puzzled at the obstacle for a while is the right look.
          if (st.doll.hibernating) {
            st.rest = REST_MIN + Math.floor(ctx.rng() * REST_JITTER)
            // Brake HARD at rest entry — one exact-zero write, then silence.
            // Left to linear damping, a body coasts from walking speed down
            // through Rapier's sleep threshold over several seconds, awake
            // and integrating the whole way; measured, that latency ate most
            // of the rest window's savings. Zero velocity crosses the
            // threshold immediately, so the sleep timer starts NOW.
            body.setVelocity([0, 0, 0])
          }
          const a = ctx.rng() * (Math.PI * 2)
          st.wx = dSin(a) // …and the NEXT leg's direction is rolled now, so a
          st.wz = dCos(a) // shot mid-rest still has somewhere to stumble
          st.think = WANDER_MIN + Math.floor(ctx.rng() * WANDER_JITTER)
        }
        dirx = st.wx
        dirz = st.wz
        speed = SHAMBLE_SPEED
      }
    }
    if (st.staggerTicks > 0) speed *= t.STAGGER_SPEED_MULT

    // The wound-up swipe: the lunge owns the legs while it counts down, and
    // the strike lands only if the mark is STILL in arm's reach — a backstep
    // or a shove makes it claw air. The impulse crosses the pawn's stagger
    // shelf (dollStagger + grabForSupport on the victim), the damage rides
    // the same sequenced hit op as a bullet's.
    if (st.windup > 0) {
      st.windup--
      dirx = tx !== 0 || tz !== 0 ? tx : st.hx
      dirz = tx !== 0 || tz !== 0 ? tz : st.hz
      speed = LUNGE_SPEED
      if (st.windup === 0 && targetId !== 0 && best <= SWIPE_RANGE && inSwipeHeight(tpy, p[1])) {
        ctx.triggerAnim(1)
        ctx.requestHit(
          { entityId: targetId, part: 'body' },
          {
            point: [tpx, p[1] + 0.2, tpz], // chest zone on a level plaza
            dir: [tx, 0, tz],
            amount: SWIPE_DAMAGE,
            impulse: SWIPE_IMPULSE,
            kind: 'swipe',
          },
        )
      }
    }

    // Ease the heading toward the goal; renormalize so it stays a unit facing.
    // A dead-reverse can pass through zero length — snap through it.
    st.hx += (dirx - st.hx) * TURN_BLEND
    st.hz += (dirz - st.hz) * TURN_BLEND
    const hl = Math.sqrt(st.hx * st.hx + st.hz * st.hz)
    if (hl > 1e-4) {
      st.hx /= hl
      st.hz /= hl
    } else {
      st.hx = dirx
      st.hz = dirz
    }

    // Script-integrated gravity, as for every capsule body in this kit.
    // A RESTING, SETTLED body reuses its cached ground answer instead of
    // casting: it is asleep on the spot, and the floor under a body that is
    // not moving cannot change. Anything that moves it (a shove, a vehicle)
    // pushes v past STILL_SQ and the next think probes for real again. At
    // horde scale this is one wasm raycast per resting body per think that
    // simply stops happening.
    const stillNow = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] < STILL_SQ
    const restingStill = st.rest > 0 && stillNow
    const ground = restingStill ? null : ctx.raycast(p, [0, -1, 0], t.GROUND_RAY, { excludeSensors: true })
    const grounded = restingStill
      ? st.farGrounded === 1
      : ground !== null && ground.distance <= t.GROUNDED_DIST
    st.farGrounded = grounded ? 1 : 0 // the far stride's gravity gate, cached per think
    let vy = v[1]
    if (!grounded) vy -= t.GRAVITY * t.FALL_GRAVITY_MULT * DT
    else if (vy < -2) vy = -2 // contacts hold us; don't wind up fall speed

    // THE WHOLE POINT OF THE LOITER: a resting body that has come to rest
    // gets no writes at all — no velocity, no rotation, no crowd force — and
    // with nothing touching it, Rapier's island manager puts it to sleep on
    // its own terms a moment later. Every setVelocity wakes, so "write zero
    // velocity while resting" would cost exactly what walking costs. The
    // gate re-checks the LIVE velocity: anything that moves the body (a
    // shove, a vehicle, a knockback) drops it back onto the written path,
    // which brakes it toward the rest it was trying to have.
    // A RUINED LEG SLOWS IT DOWN (ADR 0015's other half). The ledger the
    // dismemberment reads as a threshold, mobility reads as a gradient: a leg
    // that has taken damage drags before it comes off, and a leg that has come
    // off never stops dragging. Nothing here is a new state — it is the same
    // shamble at a fraction of its speed, which is what makes a crippled
    // zombie something you can outwalk rather than something you must kill.
    speed *= 1 - LIMP_SLOW * Math.max(legHurt(st, 'L'), legHurt(st, 'R'))
    const resting = restingStill && speed === 0 && grounded
    if (!resting) {
      const [sx, sz] = crowdSep(ctx, p, t.CROWD_RADIUS, t.CROWD_PUSH)
      const blend = grounded ? t.GROUND_BLEND : t.AIR_BLEND
      body.setVelocity([
        v[0] + (st.hx * speed - v[0]) * blend + sx,
        vy,
        v[2] + (st.hz * speed - v[2]) * blend + sz,
      ])
      // Nose is -Z in the body frame; yawFacingWall faces along -n, trig-free.
      body.setRotation(yawFacingWall([-st.hx, 0, -st.hz]))
    }

    // --- The reach overlay (ARMS_OUT — the trial; tunables above). Written
    // last so it wins the shoulders/elbows over the gait swing, but it STANDS
    // DOWN for every richer read: a stagger keeps its directional catch, a
    // wound keeps its clutch, a braced body keeps its palms-out flinch — and
    // a settled, still doll (dormant in driveDoll) gets no writes at all, or
    // its island could never sleep. `v` is the same pre-write velocity
    // driveDoll judged stillness by this tick, so the two gates agree.
    // A hibernate request stands the reach down too: the doll is (or is
    // about to be) asleep and rig-drawn — targets written into it would be
    // wasted, and must never wake it.
    if (ARMS_OUT && !st.doll.hibernate) {
      const d = st.doll
      const active =
        d.stagger === 0 &&
        d.clutch === 0 &&
        d.braceT <= 0.03 &&
        (d.settle > 0 || st.windup > 0 || v[0] * v[0] + v[1] * v[1] + v[2] * v[2] >= STILL_SQ)
      st.reach += ((active ? 1 : 0) - st.reach) * REACH_BLEND
      if (active && st.reach > 0.02) {
        const w = st.reach
        const k = t.DOLL_MUSCLE_SCALE
        if (st.windup > 0) {
          // The gather: both arms rear high and wide over the stiffening
          // tone; the strike's release is just these targets dropping back
          // to the reach with the slack cap re-applied — the follow-through
          // falls out of the transition.
          track(ctx, 'shoulderL', armFwd(WINDUP_PITCH, -WINDUP_SPLAY), SHOULDER_K * k, d.tone.armL)
          track(ctx, 'shoulderR', armFwd(WINDUP_PITCH, WINDUP_SPLAY), SHOULDER_K * k, d.tone.armR)
          bend(ctx, 'elbowL', WINDUP_ELBOW, ELBOW_K * k, d.tone.armL)
          bend(ctx, 'elbowR', WINDUP_ELBOW, ELBOW_K * k, d.tone.armR)
        } else {
          // Arms out, loosely: asymmetric pitch (R under L), a slight outward
          // splay, and an alternating sway riding the doll's OWN gait phase —
          // so the reach bobs with the actual footfall and stills at the loom.
          const sway = REACH_SWAY * dSin(d.phase)
          track(ctx, 'shoulderL', armFwd((REACH_PITCH + sway) * w, -REACH_SPLAY * w), SHOULDER_K * k, d.tone.armL)
          track(ctx, 'shoulderR', armFwd((REACH_PITCH - REACH_SPLIT - sway) * w, REACH_SPLAY * w), SHOULDER_K * k, d.tone.armR)
          bend(ctx, 'elbowL', REACH_ELBOW * w, ELBOW_K * k, d.tone.armL)
          bend(ctx, 'elbowR', REACH_ELBOW * w, ELBOW_K * k, d.tone.armR)
        }
      }
    }
    // Head carriage rides the anim lane's aimPitch: drooped on the wander,
    // up when it has (or is hunting) a mark.
    st.pitch += ((sighted || st.seen === 1 ? HUNT_PITCH : DROOP_PITCH) - st.pitch) * PITCH_BLEND
    ctx.setAnim(AnimState.NORMAL, st.doll.stagger > 0 ? AnimFlags.STAGGER : 0, st.pitch)
    st.prevVel = body.velocity()
  },
})
