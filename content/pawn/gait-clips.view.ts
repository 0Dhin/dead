import { AnimState } from '@schizo/engine'
import type { PoseClipCtx } from '@schizo/client/def'
import { FLY_ARMED, FLY_PITCH_MAX, FLY_PITCH_SPEED, FLY_PITCH_STILL } from '@schizo/client/moves'
import { applyClipToRig, applyGaitClip, band, blendWeights, type Angles, type ClipToRigOpts } from '../clips/rig.view'
import { CLIPS } from '../clips/sample'

/**
 * THE PAWN'S STANCES — its walk, its run, its crouch and its hover, authored.
 *
 * Split from `pose-clips.view.ts` because that file is the pawn's REACTION
 * policy (a jump and a landing, each riding a physical envelope) and this is
 * its LOCOMOTION policy (a pose per stance, riding the gait phase or a clock).
 * Same folder, so this is not a shared module — it is the same thing's second
 * half, and `pose-clips.view.ts` composes both into the one `PoseClipSource`
 * the rig reads.
 *
 * ── WHY THIS DECLARES NO STRIDE, WHERE THE ZOMBIE'S GAIT DOES ─────────────
 *
 * `PoseClipSource.stride` hands the rig content's own metres-per-cycle, and the
 * zombie uses it because its clips ARE its locomotion. The pawn's are not, for
 * two measured reasons.
 *
 * The first is that its legs are not on offer. For any body inside the LOD near
 * band the foot-plant IK writes `thigh`/`shin`/`foot` outright
 * (`blendAngle(..., ikBlend, ...)` at weight 1), so a locomotion clip's legs are
 * overwritten before they draw. What a clip actually contributes to a near pawn
 * is the TORSO, ARMS and HEAD — and the far tier, where the IK lets go, gets the
 * legs as a bonus. Declaring a stride would therefore not buy authored legs; it
 * would only move the IK's own footfalls.
 *
 * The second is that moving them is a feel change nobody asked for. The rig's
 * stride is tuned and golden-pinned (`STRIDE_WALK` 1.5 m, `STRIDE_RUN` 3.2);
 * handing it `walkLoop`'s own 1.31 m at a 7 m/s run would take the cadence from
 * 4.4 steps/s to 6.0 — a 36% faster gait, smuggled in behind an animation
 * change. So the pawn keeps its stride, and the clips are sampled on the phase
 * that stride produces, shifted onto the rig's footfall schedule by
 * `applyGaitClip`.
 *
 * ── WHY THE AUTHORITY FADES WITH SPEED ────────────────────────────────────
 *
 * Because this bank is authored for a human and the pawn is a video-game
 * character. Playback rate is `(speed / stride) × duration`, and against the
 * rig's own stride the pawn runs every clip fast:
 *
 *   speed   cadence     walkLoop (1.33 s)   sprintLoop (0.71 s)
 *   1.0     0.67/s      0.89× — native      0.47×
 *   2.5     1.67/s      2.22×               1.18×
 *   7.0     2.19/s      2.91×               1.55×
 *   11.0    2.75/s      3.66×               1.95×
 *
 * A clip played near its authored rate reads as itself. Played at 3× it reads
 * as a sped-up walk, which is the failure the zombie's own file already
 * records by name. So the two clips are banded where each is honest —
 * `walkLoop` owns the slow analog walk it was authored for, `sprintLoop` takes
 * everything above it — and the authored share eases off as even that one runs
 * out of native range, handing back to a procedural gait whose amplitudes scale
 * with speed by construction (`swing`, `SPRINT_ARM`, `SPRINT_LEAN`).
 *
 * `runAnime`, the only clip in the bank fast enough to cover a sprint, was
 * rejected on the measurement the zombie file already rejected it on: its feet
 * strike 0.33 of a cycle apart, not half, so there is no honest footfall for
 * the IK to plant on. It is back (ADR 0107) — for everything ABOVE the hips,
 * where that objection has no purchase. See THE SPRINT below.
 */

// ── THE WALK ───────────────────────────────────────────────────────────────
// `walkLoop`, measured off the baked table: 1.31 m per cycle, feet exactly 0.50
// of a cycle apart, left strike at p=0.25 — which IS `RIG_STRIKE_P`, so this
// one needs no phase shift at all. Native 0.98 m/s.
const WALK = { clip: CLIPS.walkLoop!, strikeP: 0.25 }
// ── THE RUN ────────────────────────────────────────────────────────────────
// `sprintLoop`, already in the table for the zombies' chase. 2.07 m per cycle,
// strikes 0.49 apart, left at p=0.27. Native 2.92 m/s — the closest thing the
// bank has to a pawn pace.
const RUN = { clip: CLIPS.sprintLoop!, strikeP: 0.27 }
// ── THE SPRINT (ADR 0107) ──────────────────────────────────────────────────
/**
 * `runAnime`, UPPER BODY ONLY — the stylised sprint the run clip could never
 * be. Measured against `sprintLoop` in rig space: 60° of arm swing against
 * 14°, 95° of sweep against 19°, the elbows working 50–128° against a lock at
 * 78–93°, a level head against one 18° up, and 19° of spine against 11°.
 * `sprintLoop`'s arms barely move, which is why a full sprint read stiff at the
 * top even with the procedural drive under it.
 *
 * Its FEET are lopsided (lowest at p 0.33 and 0.67) and stay rejected: `legW`
 * is 0. The near pawn's legs are the IK's regardless (see the header), and at
 * a sprint the run clip's legs are on their way out anyway.
 *
 * Locked on the THIGH rather than the heel — its left thigh peaks forward at
 * p 0.83 and its right at 0.33, exactly half a cycle apart — because the
 * thighs are what the arms counter, and the arms are what this layer is for.
 * The rig's own left thigh peaks at phase π/2, which is `RIG_STRIKE_P`.
 */
const SPRINT = { clip: CLIPS.runAnime!, strikeP: 0.83 }
/** Where the anime run takes the upper body from the run clip, in m/s: in
 *  where `FADE_IN` starts handing the run back, owning its share by a full
 *  sprint. The two cross, so the authored share never dips on the way. */
const SPRINT_IN = 7.5
const SPRINT_FULL = 10.5
/** Its authority. Higher than `GAIT_MAX`: this clip IS the look of the sprint,
 *  and the procedural drive underneath (the momentum lean, the bank, the arm
 *  punch) reads through the remaining third. */
const SPRINT_MAX = 0.7

/**
 * Where the walk hands over to the run, in m/s.
 *
 * In SPEED rather than `runFrac`, which is the opposite of the zombie's choice
 * and for the same underlying reason: band on the axis the decision is really
 * about. The zombie bands per-variant pace, so it wants each creature's own
 * anchors. This band is about matching a clip's AUTHORED speed, which is a fact
 * in m/s and identical for every body wearing the clip. `runFrac` could not
 * express it anyway — it is pinned at 0 for everything below `WALK_REF`, and
 * the whole walk band lives down there.
 */
const RUN_IN = 1.5
const RUN_FULL = 3

/**
 * Where a body stops standing and starts travelling.
 *
 * A BAND rather than a line. The rig's own idle threshold is 0.25 m/s, and
 * hanging both stances off it as a hard `>` meant the standing posture switched
 * off and the walk switched on inside one frame at a walking pace — two
 * different poses swapped, with only the driver's per-bone ease between them.
 * Crossfading over the first metre of travel costs nothing and means a body
 * easing into a walk eases out of its stance at the same time.
 */
const MOVE_SPEED = 0.25
const MOVE_FULL = 1.2

/**
 * How much of the moving pose the clips take at their best, and where that
 * gives out.
 *
 * `GAIT_MAX` is short of 1 on purpose and for the usual reason: the procedural
 * gait underneath is not a placeholder. It carries the momentum lean, the turn
 * bank, the arm counter-swing, the sprint punch and the per-body `signature`
 * limp, none of which a symmetric clip has. The clip is here for the SHAPE of
 * a stride — what a real shoulder does while a real hip swings — over the top
 * of all that.
 *
 * `FADE` is where the sprint takes the last of it back: by `SPRINT_REF` the run
 * clip is at 1.95× and its authored arm swing is visibly small for the pace,
 * which is exactly where the procedural amplitudes are at their best.
 */
const GAIT_MAX = 0.55
const FADE_IN = 8 // m/s where the authored share starts to give way…
const FADE_OUT = 11 // …and where the procedural gait has it back outright

/**
 * …and it stands down entirely for a WEAPON.
 *
 * A held weapon is seated in the CHEST frame (ADR 0024), so an authored torso
 * rotation does not merely move a torso — it swings the gun. Measured against
 * the live rifle and pistol suites, a stride's worth of chest carried the eye
 * 0.086 m off the sights (budget 0.08) and pushed the two-handed grip 0.191 m
 * apart (budget 0.18). The aimed stance is deliberate, tested, and the
 * weapon's; a walk cycle does not get to argue with it.
 *
 * Note this leaves the ARMS untouched either way — the wield passes run after
 * this seam and re-claim them. It is the torso that has no second owner. Both
 * the gait and the crouch stance pose it, so both stand down together.
 */

// ── THE CROUCH ─────────────────────────────────────────────────────────────
/**
 * `crouchIdleLoop` as a STANCE, not a stride — the same footing as the zombie's
 * idle. It is applied whether the body is prowling or still, because a crouch's
 * character is in the hunch and the gathered arms, not in its footfalls.
 *
 * `crouchFwdLoop` is deliberately absent. It is a 2 s creep authored at
 * 0.69 m/s and the pawn crouches at 3, so phase-locked it would play 3.55× over
 * — the sped-up-walk failure again, and worse than anything above.
 *
 * Sampled on the wall clock, since a stance has no ground going past. Slower
 * than authored: a body holding a crouch should read as held, not as fidgeting.
 */
const CROUCH = CLIPS.crouchIdleLoop!
const CROUCH_RATE = 0.5
/** How much of the crouch stance the clip takes when still — and how little of
 *  it survives at a full prowl, where the procedural crouch-walk's legs and the
 *  gait clip above both want the body. */
const CROUCH_STILL = 0.6
const CROUCH_MOVING = 0.25

// ── THE STANDING IDLE ──────────────────────────────────────────────────────
/**
 * TWO postures, because one authored idle is a different statue rather than a
 * better one.
 *
 * Measured on the bank's idles: they MOVE about as much as the procedural idle
 * already does — 6–13° of excursion against its own 6.9° pelvis sway and 14.8°
 * head wander — so what a clip buys a standing body is not motion, it is a
 * POSTURE. And a posture held for as long as a player stands somewhere is the
 * thing that reads as a mannequin, however good the posture is.
 *
 * So the idle changes its mind. `idleLoop` is arms-down and loose;
 * `idleFoldArmsLoop` folds them (elbow 93° against 30°, upper arm 86° out
 * against 15°) — two silhouettes far enough apart to notice from across a room,
 * crossfading on a slow clock. The procedural breathing, the held weight shift
 * and the three idle breaks all keep running underneath.
 */
const IDLES = [CLIPS.idleLoop!, CLIPS.idleFoldArmsLoop!]
/** Seconds on one posture before drifting to the next, and the crossfade. Long
 *  enough that it is a change of mind rather than a fidget; short enough that a
 *  player who stands still for a minute sees it happen. */
const IDLE_HOLD = 19
const IDLE_CROSS = 2.5
/** Seconds of clip per real second. Slower than authored — a body doing
 *  nothing should read as barely animate, the same call the zombie's idle
 *  makes. */
const IDLE_RATE = 0.7
/** How much of the posture the clip takes. Short of 1 so the generated idle
 *  underneath still reads: it carries the breathing, the weight shift and the
 *  idle breaks, none of which a 2.5 s loop has. */
const IDLE_AUTHORITY = 0.6

// ── THE HOVER, AND THE FLIGHT (ADR 0106) ───────────────────────────────────
/**
 * Two stances, crossfaded on speed. `levitateIdle` is a body hanging still —
 * knees drawn up, feet pointed, arms loose — and it is right for exactly that.
 * `flyingForward` is a body being CARRIED: a flat spine, the head up, the legs
 * long and trailing, arms at the sides. Both are authored on a prone root, and
 * the table keeps the root apart (`Clip.root`, ADR 0004): the lean is the
 * RIG'S — its fly move leans the whole skeleton into the travel on the same
 * speeds this file bands on (`FLY_PITCH_*`, imported so the pose and the lean
 * agree) — and these carry everything above it.
 *
 * ── THE CLIP IS BANDED ON THE FORWARD TRAVEL, NOT ON SPEED (ADR 0111) ──
 *
 * `flyingForward` is the name and the whole of the pose: a body laid out along
 * a direction it is going. The pawn flies where it LOOKS, so travel and facing
 * are independent, and a jetpack going sideways or backwards wearing that clip
 * is a body laid out along a direction it is not going — legs trailing off the
 * front, arms swept the wrong way. So it fades on the FORWARD share of the
 * travel, and a drift or a backward burn hangs in the upright hover stance
 * instead, with the rig banking it into the drift and the trail below swinging
 * the other way. There is no sideways flight clip in the bank; this is what
 * the bank has — one authored pose, and a lean that knows which way you are
 * actually going.
 *
 * ── AND ITS HEAD IS NOT READ ──
 *
 * The clip's head is authored 19° UP because the clip's body is PRONE: on a
 * body pitched 91° that is a level gaze. Ours is pitched 31°, so the same 19°
 * is 19° of craning — and on top of the counter below (which exists to hold
 * the gaze level) and a climb term it put the head 50° back. Reported as "our
 * head gets tilted back and it looks weird". The counter is the only owner.
 *
 * ── THE ARMS ARE NOT THE CLIP'S, AND THAT IS MEASURED ──
 *
 * `flyingForwardSuper` — the same body with its arms overhead — was the climb
 * for one day and is rejected. Retargeted, its shoulders land at z = ±175°:
 * an arm pointing straight up is the YXZ euler singularity, and the value is
 * only nominally 175 rather than −185. Blended against the cruise stance's
 * ±32° it does not interpolate, it SWEEPS — measured, the shoulder crossed
 * −32 → +121 → +175 as the climb rate rose from 3 to 9 m/s, and what a player
 * saw was the arms rotating through the body and ending up pointing forward.
 * That is the report ("our arms rotate weird and point straight forward"), and
 * it is ADR 0090's lesson about blending a hand around a shoulder, one joint
 * up: an authored pose near a pole cannot be lerped in eulers.
 *
 * So the sweep is AUTHORED here instead, as an offset that grows with speed:
 * a body driven forward by something on its back trails its arms, and there is
 * no pole anywhere near that. A vertical climb has no forward speed, so the
 * offset is nil and the arms simply hang in the hover stance — which is what a
 * body being hauled straight up does anyway, and it costs no second clip.
 *
 * ── WHAT A GUN CHANGES, AND WHAT IT DOES NOT ──
 *
 * It used to switch all of this off. The stance, the tip and the inertia layer
 * all stood down at `wield`, on the argument that a held weapon is seated in
 * the chest and an authored torso swings it — and the pawn holds a weapon most
 * of the time, so the flier you actually saw was the framework's own stance,
 * which leans BACK 29° with its head down. A jetpack read as being dragged.
 *
 * Now only the ARMS stand down (`armW` = `free`): the wield IK owns them and
 * reaches them to the gun from wherever the chest is. The spine, the legs and
 * the head are the flight's whether or not there is a gun in hand — the
 * flight clips' spine is flat (−1°), so the chest the gun rides is barely
 * moved by the clip itself, and the pitch is the rig's root, which the wield
 * already solves against.
 */
const HOVER = CLIPS.levitateIdle!
const HOVER_RATE = 0.6
const HOVER_AUTHORITY = 0.8
const FLIGHT = CLIPS.flyingForward!
/** Clip seconds per real second. The flight loop is half a second of the
 *  slightest drift; slower still, so it reads as held, not fidgeting. */
const FLIGHT_RATE = 0.5
const FLIGHT_AUTHORITY = 0.85
/** The rig's own bands — one definition (`rig/states/fly.ts`). */
const FLY_STILL = FLY_PITCH_STILL
const FLY_REF = FLY_PITCH_SPEED
/** THE ARM SWEEP. How far the arms trail back at full cruise (rad, back is
 *  NEGATIVE on a hanging bone), how far they spread off the chest, and the
 *  elbow that comes with it. Sized against the stance's own −13°: the sweep
 *  takes the upper arm to ~42° behind the torso, which with the rig's own
 *  31° of root pitch is an arm lying back along the line of travel. */
const FLY_ARM_BACK = 0.5
const FLY_ARM_OUT = 0.2
const FLY_ARM_ELBOW = 0.25
/** …and the arms trail sideways with the legs on a drift. Both go the same
 *  way, so it is a trail and not a splay: −z carries either arm to the body's
 *  LEFT. */
const FLY_ARM_TRAIL_LAT = 0.3
/** What the torso adds ON TOP of the root lean: a residual curl into the
 *  travel (rad, forward NEGATIVE on upright bones), and a roll into a drift.
 *  Small — the lean is the root's, and a curl over a pitch reads as a diver. */
const FLY_TIP = 0.2
const FLY_TIP_LAT = 0.12
/** …and the head counters the ROOT lean by this fraction, so the eyes stay on
 *  where you are going rather than on the ground under it. High, because it is
 *  the ONLY owner of the head now: the clip's own 19° of crane is not read. */
const FLY_HEAD_COUNTER = 0.85
/** Legs trail OPPOSITE the travel — hanging bones take backward NEGATIVE, and
 *  −z sweeps a thigh to its LEFT (the vault's precedent, which the wall run
 *  reads too). Over the flight clip's own long legs. */
const FLY_LEG_TRAIL = 0.3
const FLY_LEG_TRAIL_LAT = 0.22
/** Nose up on a climb, down on a dive, full by this rate (m/s). Separate from
 *  the speed tip because they are different facts: one is how fast, the other
 *  is which way.
 *
 *  SMALL, and it was not: thrust is a HELD jump, so a flier is climbing for
 *  most of any flight and this term saturated for most of it — 17° of neck
 *  extension that cancels nothing, on top of a counter that is already holding
 *  the gaze level and a clip crane that is no longer read. A glance along the
 *  climb is what was wanted; the reference is above the pack's own cap
 *  (`THRUST_MAX_UP` 11) so even a full-power ascent is a glance. */
const FLY_CLIMB = 0.15
const FLY_CLIMB_REF = 9

// ── THE IGNITION AND THE CUT (ADR 0106) ────────────────────────────────────
/**
 * Two beats at the edges of a flight, on the rig's state clock. The pack
 * lighting is a YANK — the sim kicks 2.2 m/s in on the frame — and a body
 * yanked up by its back arches, throws its arms out and lets its legs swing
 * back under it before the stance settles. The pack cutting is the missing
 * first beat of the descent: the body SAGS as the engine dies — shoulders
 * drop, the head drops, the knees fold forward — for a quarter second before
 * the dive posture takes it. Both are sine envelopes, added: something that
 * happens TO the pose, not a pose of its own.
 */
const IGNITE_S = 0.28
const IGNITE_ARCH = 0.12
const IGNITE_ARM_OUT = 0.4
const IGNITE_LEG_BACK = 0.35
const CUT_S = 0.3
const CUT_SLUMP = 0.18
const CUT_HEAD = 0.25
const CUT_KNEE = 0.22
const CUT_ARM_FLOAT = 0.3

// ── AND WHAT THE MACHINE IS DOING TO YOU (ADR 0081) ────────────────────────
/**
 * Everything above is driven by VELOCITY, and velocity is the wrong question
 * for a jetpack.
 *
 * At cruise every driver above is constant — same speed, same vy — so the pose
 * is frozen exactly while the pack is working hardest. What a viewer reads as
 * weight is not how fast a body is going, it is what is being DONE to it: the
 * yank when thrust lights, the float when it cuts, the shove of a hard turn.
 * That is acceleration, and `PoseClipCtx` now carries the rig's own eased,
 * clamped felt version of both axes.
 *
 * THE RULE IS INERTIA: a limb LAGS the body it hangs off. Lifted hard, the
 * arms and legs trail further below and behind; on a cut they float up ahead
 * of it. That is the whole trick, and it is why these signs are opposite to
 * the lean above — a lean is where you are going, a lag is where your limbs
 * have not got to yet.
 *
 * Small numbers on purpose. This is the layer that reads as physical, and it
 * reads best when you cannot see it doing anything — a pose that visibly
 * pumps on every throttle blip is worse than a stiff one.
 */
/** m/s² at which the lift response is full. GRAVITY is 13 and a thruster nets
 *  ~9 over it, so a takeoff saturates this and a mid-flight correction does
 *  not — which is the split we want. */
const ACC_REF = 10
/** Limb lag under lift (rad at `ACC_REF`). Legs carry more than arms: they are
 *  heavier and hang from a joint with less to hold them. */
const ACC_LEG = 0.3
const ACC_ARM = 0.18
/** The torso's own share — a body being lifted from a pack on its BACK pitches
 *  a little face-down, because that is where the push is. */
const ACC_CHEST = 0.12
/** Horizontal surge tips the body further than its steady lean does. Half the
 *  vertical figures: a jetpack's horizontal authority is a third of its lift
 *  (`THRUST_STEER` against `THRUST_UP`), so the felt shove is smaller too. */
const ACC_SURGE = 0.14

/** A clock-driven stance, looped. Stances have no stride to lock to, so they
 *  ride wall time — and unlike the zombie's idle this needs no per-body offset:
 *  a pawn is one body, not a crowd that would breathe in lockstep. */
function applyStance(t: Angles, clip: typeof CROUCH, clock: number, rate: number, w: number, opts?: ClipToRigOpts): void {
  const turns = (clock * rate) / clip.duration
  applyClipToRig(t, clip, turns - Math.floor(turns), w, opts)
}

/** An offset added to a bone's target — a beat that happens TO the pose. */
const tip = (t: Angles, bone: string, x: number, y = 0, z = 0): void => {
  if (x === 0 && y === 0 && z === 0) return // an untouched bone stays untouched — its owner may be counting on that
  const e = t[bone] ?? (t[bone] = {})
  if (x !== 0) e.x = (e.x ?? 0) + x
  if (y !== 0) e.y = (e.y ?? 0) + y
  if (z !== 0) e.z = (e.z ?? 0) + z
}

/** A 0→1→0 sine beat over `dur` seconds from a clock, 0 outside it. */
export const beat = (clock: number, dur: number): number =>
  clock < 0 || clock >= dur ? 0 : Math.sin((clock / dur) * Math.PI)

const flyWant: number[] = [0, 0]
const flyLerps: number[] = [0, 0]

/** The hover stance, the flight, and what a flight in motion does about the motion. */
export function applyHoverClip(t: Angles, c: PoseClipCtx): void {
  const free = 1 - c.wield
  // HOW COMMITTED the flight is, and WHICH WAY it is going — the second is the
  // whole of ADR 0111. `fwd` and `lat` are signed shares of the same band, so
  // a backward burn is a NEGATIVE forward share rather than a small one.
  const moving = band(c.speed, FLY_STILL, FLY_REF)
  const fwd = moving * c.fwdFrac
  const lat = moving * c.latFrac
  // …and the CLIP's own band is the forward share alone: it is a body laid out
  // along the way it is going, and it describes no other way.
  const laid = band(c.speed * Math.max(0, c.fwdFrac), FLY_STILL, FLY_REF)
  // The two stances, crossfaded rather than nested — `blendWeights` turns the
  // weights meant into the lerp weights that produce them.
  flyWant[0] = HOVER_AUTHORITY * (1 - laid)
  flyWant[1] = FLIGHT_AUTHORITY * laid
  blendWeights(flyWant, flyLerps)
  applyStance(t, HOVER, c.idleT, HOVER_RATE, flyLerps[0]!, { armW: free })
  // The flight stance's own arms are kept — measured, they are a plain hang
  // with a wide spread (shoulder x 4°, z ∓37°) and nowhere near a pole; it
  // was only its OVERHEAD sibling that could not be blended. Dropping them
  // instead left the shoulder on the rest pose at cruise, which un-spread the
  // arms and made the sweep non-monotone as the hover's own hang faded out.
  // Its HEAD is not read: see the header.
  applyStance(t, FLIGHT, c.idleT, FLIGHT_RATE, flyLerps[1]!, { armW: free, headW: 0 })
  // Climb/dive is signed, so it is a clamp rather than a band.
  const climb = Math.max(-1, Math.min(1, c.vy / FLY_CLIMB_REF))
  // The residual curl into the travel, the head countering the root lean the
  // rig is applying on the same band, and the limbs trailing OPPOSITE the
  // travel. Added, not blended: leans a body takes ON TOP of the pose it is
  // holding. The rig's own smoothstep and its armed stand-down are reproduced
  // exactly, because the head has to cancel the lean that is actually drawn.
  const sm = moving * moving * (3 - 2 * moving)
  const rootPitch = FLY_PITCH_MAX * sm * c.fwdFrac * (1 - FLY_ARMED * c.wield)
  tip(t, 'belly', -FLY_TIP * 0.4 * fwd, 0, FLY_TIP_LAT * 0.4 * lat)
  tip(t, 'chest', -FLY_TIP * 0.6 * fwd, 0, FLY_TIP_LAT * 0.6 * lat)
  tip(t, 'head', FLY_HEAD_COUNTER * rootPitch + FLY_CLIMB * climb)
  for (const side of ['L', 'R'] as const) {
    tip(t, `thigh${side}`, -FLY_LEG_TRAIL * fwd, 0, -FLY_LEG_TRAIL_LAT * lat)
    // …and the arms trail with them, back and a little out, elbows easing
    // open. Gated by the gun like every arm: the wield IK owns them.
    tip(
      t, `arm${side}`, -FLY_ARM_BACK * fwd * free, 0,
      ((side === 'L' ? -1 : 1) * FLY_ARM_OUT * moving - FLY_ARM_TRAIL_LAT * lat) * free,
    )
    tip(t, `foreArm${side}`, FLY_ARM_ELBOW * moving * free)
  }
  // …and the inertia layer on top. The arms are `free`-scaled like every arm;
  // the chest and legs are the flight's whether or not there is a gun.
  const lift = Math.max(-1, Math.min(1, c.accelY / ACC_REF))
  const surge = Math.max(-1, Math.min(1, c.accel / ACC_REF))
  tip(t, 'chest', -ACC_CHEST * lift - ACC_SURGE * surge)
  for (const side of ['L', 'R'] as const) {
    // POSITIVE under lift: hanging bones take backward negative (see
    // FLY_LEG_TRAIL), so the limbs lagging BEHIND a body being pulled up is
    // the other direction — they swing back under it, and float forward when
    // the thrust cuts and `lift` goes negative.
    tip(t, `thigh${side}`, -ACC_LEG * lift)
    tip(t, `arm${side}`, -ACC_ARM * lift * free)
  }
  // THE IGNITION: the yank, on the state clock.
  const ig = beat(c.stateT, IGNITE_S)
  if (ig > 0.001) {
    tip(t, 'belly', IGNITE_ARCH * 0.4 * ig)
    tip(t, 'chest', IGNITE_ARCH * 0.6 * ig)
    tip(t, 'head', IGNITE_ARCH * ig)
    for (const side of ['L', 'R'] as const) {
      tip(t, `thigh${side}`, -IGNITE_LEG_BACK * ig)
      tip(t, `arm${side}`, -0.2 * ig * free, 0, (side === 'L' ? -1 : 1) * IGNITE_ARM_OUT * ig * free)
    }
  }
}

/** THE CUT: the sag as the engine dies, over the fall's first beat. Called by
 *  the air painter on a declared fall whose previous state was flight. */
export function applyCutBeat(t: Angles, c: PoseClipCtx): void {
  if (c.prevState !== AnimState.FLY) return
  const e = beat(c.stateT, CUT_S)
  if (e <= 0.001) return
  const free = 1 - c.wield
  tip(t, 'belly', -CUT_SLUMP * 0.4 * e)
  tip(t, 'chest', -CUT_SLUMP * 0.6 * e)
  tip(t, 'head', -CUT_HEAD * e)
  for (const side of ['L', 'R'] as const) {
    tip(t, `thigh${side}`, CUT_KNEE * e)
    tip(t, `shin${side}`, -CUT_KNEE * 0.8 * e)
    tip(t, `arm${side}`, CUT_ARM_FLOAT * e * free)
    tip(t, `foreArm${side}`, CUT_ARM_FLOAT * e * free)
  }
}

/** The moving pose and the crouch stance, over the procedural gait. */
/**
 * The standing posture, and the drift between postures.
 *
 * On the wall clock, like every stance: a standing body has no ground going
 * past to lock to. The crossfade is two sequential blends, and unlike the jump's
 * apex the weights are NOT compensated — here the sag is welcome, because
 * halfway between two postures is exactly where the generated idle underneath
 * should read most.
 */
function applyIdlePosture(t: Angles, c: PoseClipCtx, w: number, armW = 1): void {
  const period = IDLE_HOLD + IDLE_CROSS
  const cycles = c.idleT / period
  const turn = (cycles - Math.floor(cycles)) * period
  const from = Math.floor(cycles) % IDLES.length
  const to = (from + 1) % IDLES.length
  const cross = band(turn, IDLE_HOLD, IDLE_HOLD + IDLE_CROSS)
  const play = (clip: (typeof IDLES)[number], weight: number): void => {
    if (weight <= 0.001) return
    const turns = (c.idleT * IDLE_RATE) / clip.duration
    // …but not the GAZE: see `headW`. The generated wander is most of what
    // makes a standing body read as looking at things, and these postures have
    // a head tilt rather than head motion to put in its place.
    applyClipToRig(t, clip, turns - Math.floor(turns), weight, { headW: 0, armW })
  }
  play(IDLES[from]!, w * (1 - cross))
  play(IDLES[to]!, w * cross)
}

const gaitWant: number[] = [0, 0, 0]
const gaitLerps: number[] = [0, 0, 0]

export function applyGroundClips(t: Angles, c: PoseClipCtx, landing = 0): void {
  // Everything below poses the TORSO, and a held weapon UP is seated in it, so
  // everything below yields to one together (see the note above) — but only
  // as far as the weapon is up (ADR 0113). At the CARRY the weapon is pinned
  // in the yaw frame and does not move when the chest does; the arm reaches
  // wherever the chest went. So an armed walk keeps its authored stride and
  // an armed idle its posture, and both fade as the aim, the seat or the
  // point-shoot takes the chest. The ARMS never come from a clip while a
  // weapon is held at all: the wield IK owns one or both, and an idle
  // posture's folded free arm beside a drawn gun is a body forgetting it.
  // …and they are OFF well before the weapon is fully up. The aim eases in
  // over half a second and the seat's sight line is measured from the first
  // frame the stance counts as aimed: a torso still 19 % the posture's at
  // that frame put the eye 3 mm past the rifle's sight budget. Gone by 0.7.
  const up = band(Math.max(c.aim, c.mount, c.point), 0.05, 0.7)
  const free = 1 - c.wield * up
  const armsFree = 1 - c.wield
  if (free <= 0.01) return
  // …and a crouched body is not doing the standing walk's torso. The stance
  // below takes it over as the fold deepens, so the two never end up lerping
  // one chest twice — which compounds rather than blends, and is how you get
  // two authored poses arguing over the same bone.
  const upright = 1 - c.crouch
  // How much of the body is travelling rather than standing — the axis the
  // stance and the gait hand over on, so neither can be on while the other is
  // fully on.
  const travelling = band(c.speed, MOVE_SPEED, MOVE_FULL)
  if (travelling > 0.001 && upright > 0.01) {
    // Three clips, crossfaded — they write the same euler targets, so a body
    // picking up speed eases out of its walk rather than snapping. Through
    // `blendWeights`, so the weights MEANT are the weights drawn: two calls at
    // `1−w` and `w` nest, and left the generated pose reading at 25% halfway.
    const rb = band(c.speed, RUN_IN, RUN_FULL)
    const w = free * upright * travelling * GAIT_MAX * (1 - band(c.speed, FADE_IN, FADE_OUT))
    gaitWant[0] = w * (1 - rb)
    gaitWant[1] = w * rb
    gaitWant[2] = free * upright * travelling * SPRINT_MAX * band(c.speed, SPRINT_IN, SPRINT_FULL)
    blendWeights(gaitWant, gaitLerps)
    applyGaitClip(t, WALK.clip, WALK.strikeP, c.phase, gaitLerps[0]!, { armW: armsFree })
    applyGaitClip(t, RUN.clip, RUN.strikeP, c.phase, gaitLerps[1]!, { armW: armsFree })
    applyGaitClip(t, SPRINT.clip, SPRINT.strikeP, c.phase, gaitLerps[2]!, { legW: 0, armW: armsFree })
  }
  // Standing still, upright: the postures. A crouched body has its own stance
  // below and a moving one has the gait above, so this is the one that is left.
  if (travelling < 0.999 && c.crouch <= 0.01) {
    // …and it gives way to a LANDING, which is a reaction that wants the
    // procedural absorb underneath it rather than a posture.
    applyIdlePosture(t, c, free * (1 - travelling) * IDLE_AUTHORITY * (1 - landing), armsFree)
  }
  if (c.crouch > 0.01) {
    const moving = band(c.speed, MOVE_SPEED, RUN_FULL)
    applyStance(t, CROUCH, c.idleT, CROUCH_RATE, free * c.crouch * (CROUCH_STILL + (CROUCH_MOVING - CROUCH_STILL) * moving), { armW: armsFree })
  }
}
