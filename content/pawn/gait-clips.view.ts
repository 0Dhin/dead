import { DEFAULT_PAWN_TUNING } from '@schizo/body'
import type { PoseClipCtx } from '@schizo/client/def'
import { applyClipToRig, applyGaitClip, band, type Angles } from '../clips/rig.view'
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
 * `runAnime`, the only clip in the bank fast enough to cover a sprint, is
 * rejected on the measurement the zombie file already rejected it on: its feet
 * strike 0.33 of a cycle apart, not half, so there is no honest footfall for
 * the IK to plant on.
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

// ── THE HOVER ──────────────────────────────────────────────────────────────
/**
 * `levitateIdle` over `HOVER_POSE`, which is a static table — a body hanging in
 * the air in one frozen shape. Any authored float beats it.
 *
 * This is the `Fly (dev)` toggle's pose, so it is the smallest of these in
 * value; it is here because it is also the smallest in cost. Clock-driven and
 * slow, like the crouch.
 */
const HOVER = CLIPS.levitateIdle!
const HOVER_RATE = 0.6
const HOVER_AUTHORITY = 0.8

/**
 * …and what a hover that is GOING somewhere does about it.
 *
 * The stance above is a body hanging still, and it is the right pose for
 * exactly that. Flown at speed it reads as a mannequin being dragged: the
 * clip has no idea the world is going past, and the rig's own hover branch
 * contributes only a turn bank.
 *
 * So the flight response is a DELTA over the stance rather than a second clip —
 * a body tips into the direction it is driving and its legs trail. Both drivers
 * are already in the ctx (`speed`, `vy`), and both are the honest ones: a lean
 * is about how hard you are going, and a nose is about whether you are climbing
 * or diving. Nothing here needs to know WHICH way is forward, because flight is
 * look-relative — the pawn flies where it faces (`pawn.ts`, `qRotate(look, …)`),
 * so travel is forward travel almost by construction.
 *
 * `FLY_REF` is the pawn's own `FLY_SPEED`, imported rather than retyped: one
 * definition for a number the sim and the drawing both use.
 */
const FLY_REF = DEFAULT_PAWN_TUNING.FLY_SPEED
/** Below this a hover is holding station, not flying anywhere. */
const FLY_STILL = 0.6
/** Torso pitch into the travel at full speed (rad). Upright bones take a
 *  forward lean NEGATIVE — the rig's own pitch-sign rule. Modest on purpose:
 *  the hover stance is the pose that was asked for, and this only has to say
 *  the body is committed to a direction. */
const FLY_TIP = 0.4
/** …the head giving some of it back, so the eyes stay on where you are going
 *  rather than on the floor. The same reflex the gait's `HEAD_STABLE` is. */
const FLY_HEAD = 0.45
/** Legs trail as the body drives forward — hanging bones take backward
 *  NEGATIVE. Sized against the stance's own −0.2/−0.32 thighs. */
const FLY_LEG_TRAIL = 0.45
/** …and the arms sweep back with them, a little less than the legs so the
 *  silhouette stays a body flying rather than a diver. */
const FLY_ARM_BACK = 0.22
/** Nose up on a climb, down on a dive, full by this rate (m/s). Separate from
 *  the speed tip because they are different facts: one is how fast, the other
 *  is which way. */
const FLY_CLIMB = 0.3
const FLY_CLIMB_REF = 6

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
function applyStance(t: Angles, clip: typeof CROUCH, clock: number, rate: number, w: number): void {
  const turns = (clock * rate) / clip.duration
  applyClipToRig(t, clip, turns - Math.floor(turns), w)
}

/** The hover stance, plus what a hover in motion does about the motion. */
export function applyHoverClip(t: Angles, c: PoseClipCtx): void {
  // The same stand-down the ground stances take, and for the identical reason:
  // both the stance and the flight tip below pose the CHEST, and a held weapon
  // is seated in it (ADR 0024). A flier with a gun keeps the framework's own
  // `HOVER_POSE` — which the mount has always coexisted with — and gives up the
  // authored layer on top of it rather than swinging the muzzle with a lean.
  const free = 1 - c.wield
  if (free <= 0.01) return
  applyStance(t, HOVER, c.idleT, HOVER_RATE, free * HOVER_AUTHORITY)
  const fly = free * band(c.speed, FLY_STILL, FLY_REF)
  // Climb/dive is signed, so it is a clamp rather than a band.
  const climb = free * Math.max(-1, Math.min(1, c.vy / FLY_CLIMB_REF))
  if (fly < 0.01 && climb > -0.01 && climb < 0.01) return
  // Added to the stance rather than blended with it: this is a lean the body
  // takes ON TOP of the pose it is holding, not a different pose.
  const tip = (bone: string, x: number): void => {
    const e = t[bone] ?? (t[bone] = {})
    e.x = (e.x ?? 0) + x
  }
  tip('belly', -FLY_TIP * 0.4 * fly)
  tip('chest', -FLY_TIP * 0.6 * fly)
  tip('head', FLY_TIP * FLY_HEAD * fly + FLY_CLIMB * climb)
  for (const side of ['L', 'R'] as const) {
    tip(`thigh${side}`, -FLY_LEG_TRAIL * fly)
    tip(`arm${side}`, -FLY_ARM_BACK * fly)
  }
  // …and the inertia layer on top. `free`-scaled like everything else here, so
  // a flier with a gun keeps the framework's mount rather than having its
  // muzzle pumped by a throttle blip.
  const lift = free * Math.max(-1, Math.min(1, c.accelY / ACC_REF))
  const surge = free * Math.max(-1, Math.min(1, c.accel / ACC_REF))
  if (lift > -0.01 && lift < 0.01 && surge > -0.01 && surge < 0.01) return
  tip('chest', -ACC_CHEST * lift - ACC_SURGE * surge)
  for (const side of ['L', 'R'] as const) {
    // POSITIVE under lift: hanging bones take backward negative (see
    // FLY_LEG_TRAIL), so the limbs lagging BEHIND a body being pulled up is
    // the other direction — they swing back under it, and float forward when
    // the thrust cuts and `lift` goes negative.
    tip(`thigh${side}`, -ACC_LEG * lift)
    tip(`arm${side}`, -ACC_ARM * lift)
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
function applyIdlePosture(t: Angles, c: PoseClipCtx, w: number): void {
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
    applyClipToRig(t, clip, turns - Math.floor(turns), weight, { headW: 0 })
  }
  play(IDLES[from]!, w * (1 - cross))
  play(IDLES[to]!, w * cross)
}

export function applyGroundClips(t: Angles, c: PoseClipCtx, landing = 0): void {
  // Everything below poses the TORSO, and a held weapon is seated in it, so
  // everything below yields to one together (see the note above).
  const free = 1 - c.wield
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
    // Both clips, crossfaded — they write the same euler targets, so a body
    // picking up speed eases out of its walk rather than snapping.
    const rb = band(c.speed, RUN_IN, RUN_FULL)
    const w = free * upright * travelling * GAIT_MAX * (1 - band(c.speed, FADE_IN, FADE_OUT))
    applyGaitClip(t, WALK.clip, WALK.strikeP, c.phase, w * (1 - rb))
    applyGaitClip(t, RUN.clip, RUN.strikeP, c.phase, w * rb)
  }
  // Standing still, upright: the postures. A crouched body has its own stance
  // below and a moving one has the gait above, so this is the one that is left.
  if (travelling < 0.999 && c.crouch <= 0.01) {
    // …and it gives way to a LANDING, which is a reaction that wants the
    // procedural absorb underneath it rather than a posture.
    applyIdlePosture(t, c, free * (1 - travelling) * IDLE_AUTHORITY * (1 - landing))
  }
  if (c.crouch > 0.01) {
    const moving = band(c.speed, MOVE_SPEED, RUN_FULL)
    applyStance(t, CROUCH, c.idleT, CROUCH_RATE, free * c.crouch * (CROUCH_STILL + (CROUCH_MOVING - CROUCH_STILL) * moving))
  }
}
