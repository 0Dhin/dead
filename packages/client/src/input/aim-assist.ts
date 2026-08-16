import { clamp, smoothstep, type V3 } from '@schizo/engine'

/**
 * AIM ASSIST (ADR 0019) — the thing that makes a stick competitive with a
 * mouse, and the one input feature where the wrong implementation is worse
 * than none.
 *
 * ── What this is NOT, and it is the whole design constraint ────────────────
 *
 * The console-standard technique is **bullet magnetism**: widen the hit test,
 * or bend the shot, so a round that left slightly off-target still lands. It
 * is invisible, it is effective, and **this game cannot have it**. ADR 0014's
 * contract is that ballistics are aim-true — *"the crosshair is truth; the
 * weapon is theatre"* — and a fat hit cone makes the crosshair lie: you hit
 * something you were not pointing at. It is also sim code, which would put it
 * in the determinism domain, move the CONTENT stamp, and have to be identical
 * on the hub. Three independent reasons, one answer: no.
 *
 * So everything here MOVES THE ACTUAL CROSSHAIR. What you see remains what you
 * hit; the assist only helps you point. Two techniques, both of which a player
 * could in principle have done by hand:
 *
 *  · **SLOWDOWN** (friction / sticky aim) — the look rate drops while the
 *    reticle is near a target, so sweeping across one does not blow past it.
 *    This is the larger half of what "console aim feels good" actually is, and
 *    it is the half nobody notices is happening.
 *  · **PULL** (rotational magnetism) — the aim rotates toward the target,
 *    PROPORTIONAL TO HOW MUCH THE PLAYER IS ALREADY MOVING THE STICK. The
 *    input gate is the entire trick: a pull that runs while the stick is at
 *    rest is a reticle that drifts on its own, and it reads as the game
 *    playing itself. Gated, it reads as the stick being accurate.
 *
 * **Deliberately absent: adhesion** (the reticle tracking a strafing target
 * while the player holds still). It is the third standard technique and it is
 * the one that genuinely aims for you — with the stick at rest the crosshair
 * would follow a body across the screen, which is a different game from the
 * one ADR 0014 describes. Slowdown plus input-gated pull is the honest pair.
 *
 * ── Why it cannot desync ──────────────────────────────────────────────────
 *
 * This shapes `yaw`/`pitch` on the local client BEFORE `InputController.sample`
 * builds the frame, so what crosses the wire is a look angle exactly as if the
 * player had moved the stick that far. The hub replays the frame it is sent.
 * It is the same argument ADR 0018 makes for rebinding: the sim sees the same
 * inputs whatever produced them, so this is outside the determinism domain and
 * cannot move the CONTENT stamp.
 *
 * ── PAD ONLY ──────────────────────────────────────────────────────────────
 *
 * A mouse has none of the problem this solves, and assist on a mouse fights
 * the player's own precision — it is felt as the cursor sticking. The caller
 * gates on the active device; this module has no opinion, but the tuning
 * defaults assume a stick.
 */

// --- Tunables. Every one of these is a FEEL number and none has been held in
//     a hand yet; the shapes are defensible, the values are first guesses.

/**
 * THE CONE IS AN ANGULAR SIZE, NOT AN ANGLE — the correction that made this
 * feature actually helpful.
 *
 * The first version used a flat ~7° half-angle, which sounds neutral and is
 * quietly backwards. A body's angular size falls off with distance, so a fixed
 * cone means the assist covers **eight body-widths at 25 m and barely one at
 * 4 m** — most generous exactly where you do not need it, and tightest in the
 * knife fight this game is mostly made of. It measured as "it could be a
 * little more helpful", which is what a too-tight cone feels like from the
 * inside: nothing is obviously broken, you just keep missing.
 *
 * So the cone is derived from how big the target actually LOOKS: `margin`
 * body-radii of angular slop, floored and capped. `radius` is the body's
 * bounding radius (`geomBoundRadius` — for a capsule, half-height plus
 * radius), which for a humanoid is about the silhouette you are trying to hit.
 *
 * | distance | cone | the body's own half-angle |
 * |---|---|---|
 * | 4 m | 16° (capped) | 17° |
 * | 10 m | 12.6° | 7° |
 * | 20 m | 6.3° | 3.5° |
 * | 30 m | 4.2° | 2.3° |
 *
 * THE NORMALIZATION IS ALSO THE CROWD FIX, and it came free. Candidates are
 * ranked by `error / cone` rather than by raw error, which means a body at 8°
 * off-axis 3 m away (0.5) beats one at 3° off-axis 25 m away (0.65) — the near
 * one wins despite being further from the crosshair in absolute terms. That is
 * the right answer twice over: it is the body you can actually see, and it is
 * the one your bullet reaches first.
 */
const CONE_MARGIN = 1.8
/** rad — never tighter than this (~2.6°), or a body at range is unassistable. */
export const CONE_MIN = 0.045
/** rad — never wider than this (~16°). At point-blank the raw term explodes
 *  (it goes as 1/distance), and a cone wider than the body it is tracking is
 *  a soft lock-on rather than an assist. */
export const CONE_MAX = 0.28

/** The cone this target gets, from how big it looks from here. */
export const coneFor = (dist: number, radius: number): number =>
  clamp((CONE_MARGIN * radius) / Math.max(dist, 1e-3), CONE_MIN, CONE_MAX)

/**
 * The look rate at dead centre of a target, as a fraction of normal.
 *
 * Friction strong enough to notice AS friction is felt as input lag, which is
 * the most common way this feature is shipped badly — it should read as the
 * reticle being reluctant to leave, not as the stick having stopped working.
 * 0.48 after the first pass measured as under-helpful; the ceiling before it
 * starts reading as lag is somewhere around a third, and this is deliberately
 * short of it.
 */
export const SLOW_MIN = 0.48

/**
 * Per-second gain of the PROPORTIONAL pull — the fraction of the remaining
 * angular error closed per second at full falloff, full stick, strength 1.
 *
 * Proportional rather than a fixed rate, and that choice does real work: the
 * pull vanishes as the error goes to zero, so it CANNOT overshoot and cannot
 * oscillate around the target. Combined with the falloff (which vanishes at
 * the cone edge) the pull peaks partway out and is zero at both ends — which
 * is exactly the curve magnetism wants, and it falls out of the shape rather
 * than being tuned into it.
 */
const PULL_GAIN = 6

/**
 * How much closer a rival must be before it steals the target (as a factor on
 * the held target's error).
 *
 * THE NUMBER THIS GAME NEEDS MOST. A horde puts dozens of overlapping bodies
 * inside the cone, several of them within a degree of each other, and their
 * order changes every frame as they shuffle. Without hysteresis the assist
 * picks a different zombie every frame and the pull tears the reticle between
 * them — which is worse than no assist, and it only appears in a crowd, which
 * is to say never in testing and always in play.
 */
const STICKY = 0.75

/** Hip-fire gets a reduced share, but only a little. This game HAS a real
 *  hip-fire (point-shoot raises the gun and aligns it to the look) and a horde
 *  is fought from the hip — a fight where you have time to pull LT is not the
 *  fight that needs help. 0.6 was too austere for how much of dead is played
 *  this way; the ADS bonus stays, it is just no longer most of the feature. */
export const HIP_SHARE = 0.8

export interface AssistTuning {
  enabled: boolean
  /** Player multiplier. 0 is off and is the same thing as disabled, exactly as
   *  `RumbleTuning.intensity` treats 0. */
  strength: number
}

/** A thing worth pointing at. `id` exists only for {@link STICKY} — the assist
 *  has to know whether this is the same target it had last frame. */
export interface AssistCandidate {
  id: number
  point: V3
  /** Bounding radius of the body, in metres (`geomBoundRadius`). Sizes this
   *  target's cone — see {@link coneFor}. */
  radius: number
}

/**
 * 0 at the edge of the cone, 1 dead on target — the weight both techniques
 * ride. Smoothstepped so the assist fades IN rather than switching on, which
 * is the difference between "the reticle is heavier here" and a step change in
 * sensitivity that reads as a dropped frame.
 */
export const assistFalloff = (error: number, cone: number): number =>
  cone <= 0 ? 0 : 1 - smoothstep(clamp(error / cone, 0, 1))

/** The look-rate multiplier. 1 when there is nothing to help with. */
export const assistSlowdown = (falloff: number, strength: number): number =>
  1 - (1 - SLOW_MIN) * falloff * clamp(strength, 0, 1)

/**
 * What FRACTION of the remaining angular error to close this frame — the ONE
 * definition of the pull.
 *
 * A fraction rather than a finished delta because the caller applies the same
 * step to a WRAPPED yaw and a raw pitch. There was briefly an `assistPull`
 * beside this that multiplied the two, and `AimAssist.pull` re-spelled the
 * expression inline rather than calling either: three spellings, two of them
 * reachable only from a test. This is the one that ships.
 *
 * `stick` is the look stick's magnitude and gates everything: at rest this is
 * 0, always, whatever the falloff says.
 *
 * Never past the target: the step is a fraction of what is left, and clamping
 * it at 1 makes overshoot unrepresentable rather than merely unlikely at the
 * dt we happen to be running at.
 */
export const pullFraction = (falloff: number, strength: number, stick: number, dt: number): number =>
  Math.min(1, PULL_GAIN * falloff * clamp(strength, 0, 1) * clamp(stick, 0, 1) * Math.max(0, dt))

/** Angular error (rad) between a look direction and the direction to a point. */
export const aimError = (origin: V3, dir: V3, point: V3): number => {
  const dx = point[0] - origin[0]
  const dy = point[1] - origin[1]
  const dz = point[2] - origin[2]
  const len = Math.hypot(dx, dy, dz)
  if (len < 1e-6) return Math.PI
  return Math.acos(clamp((dx * dir[0] + dy * dir[1] + dz * dir[2]) / len, -1, 1))
}

/** What `refresh` resolved, and what `pull`/`slowdown` then act on. */
interface Locked {
  id: number
  /** Look angles that put the crosshair on the target, from the camera. */
  yaw: number
  pitch: number
  error: number
  /** …and the cone it was judged against, which depends on how far away it is
   *  ({@link coneFor}). Carried rather than recomputed so the falloff cannot
   *  disagree with the test that admitted this target. */
  cone: number
}

export class AimAssist {
  readonly tuning: AssistTuning = { enabled: true, strength: 1 }
  private locked: Locked | null = null
  /** Scales the whole effect this frame — hip vs ADS, and 0 when the player
   *  has no weapon out. Set by `refresh`. */
  private share = 0

  /** What the assist is currently helping with, for the dev panel. A feature
   *  that silently does nothing is indistinguishable from one that is off, and
   *  this one has three independent ways to be silent (disabled, no weapon, no
   *  candidate in the cone). */
  debug(): { id: number; error: number; share: number } | null {
    const l = this.locked
    return l === null ? null : { id: l.id, error: l.error, share: this.share }
  }

  /**
   * Choose a target for the coming frames. Call once per frame AFTER the camera
   * is posed — the angles resolved here are consumed by the NEXT `pump`, which
   * makes them one frame stale by construction. That is fine and it is the same
   * staleness the rig's avatar seam documents: a frame of lag on a target
   * chosen by proximity to the crosshair cannot pick a different target.
   *
   * `los` is called AT MOST ONCE, for the winner only. Line of sight is a
   * raycast, and a raycast per candidate in a horde is exactly the per-body
   * wasm cost the sim spent two phases removing.
   */
  refresh(opts: {
    origin: V3
    dir: V3
    /** Camera yaw/pitch, so the resolved target can be expressed in the same
     *  terms the look accumulator uses. */
    candidates: Iterable<AssistCandidate>
    /** 0 disables (no weapon); 1 is full. */
    share: number
    /** Is the winner actually visible? Called once, for the winner. */
    los?: (c: AssistCandidate) => boolean
  }): void {
    this.share = opts.share
    if (!this.tuning.enabled || this.tuning.strength <= 0 || opts.share <= 0) {
      this.locked = null
      return
    }
    const heldId = this.locked?.id ?? -1
    let best: AssistCandidate | null = null
    let bestScore = Infinity
    let bestError = 0
    let bestCone = 0
    for (const c of opts.candidates) {
      const dx = c.point[0] - opts.origin[0]
      const dy = c.point[1] - opts.origin[1]
      const dz = c.point[2] - opts.origin[2]
      const dist = Math.hypot(dx, dy, dz)
      const cone = coneFor(dist, c.radius)
      const error = aimError(opts.origin, opts.dir, c.point)
      // NORMALIZED, not raw — see `CONE_MARGIN`. Ranking by `error / cone`
      // is what makes a near body beat a far one that happens to sit closer
      // to the crosshair, which is both what the player means and what the
      // bullet does.
      const norm = error / cone
      if (norm >= 1) continue
      // The held target competes at a discount, so a crowd cannot pass the
      // lock around every frame. This discounts the SCORE and keeps the true
      // error — the discount decides who wins, never how hard we pull.
      const score = c.id === heldId ? norm * STICKY : norm
      if (score < bestScore) {
        bestScore = score
        bestError = error
        bestCone = cone
        best = c
      }
    }
    if (best === null || (opts.los && !opts.los(best))) {
      this.locked = null
      return
    }
    const dx = best.point[0] - opts.origin[0]
    const dy = best.point[1] - opts.origin[1]
    const dz = best.point[2] - opts.origin[2]
    const len = Math.hypot(dx, dy, dz) || 1
    this.locked = {
      id: best.id,
      // Same convention as `AimSystem.correction`: -x/-z, and pitch from the
      // normalized rise. Two spellings of this would drift.
      yaw: Math.atan2(-dx, -dz),
      pitch: Math.asin(clamp(dy / len, -1, 1)),
      error: bestError,
      cone: bestCone,
    }
  }

  /** How strongly the assist is engaged right now — the one weight both
   *  techniques ride, so they can never disagree about whether there is a
   *  target or how close it is. */
  private weight(): number {
    return this.locked === null ? 0 : assistFalloff(this.locked.error, this.locked.cone)
  }

  /** Look-rate multiplier for this frame. 1 when there is no target. */
  slowdown(): number {
    return assistSlowdown(this.weight(), this.tuning.strength * this.share)
  }

  /**
   * Rotate `yaw`/`pitch` toward the locked target, returning the deltas to
   * apply. `stick` is the look stick's magnitude — at rest this returns zeros.
   */
  pull(stick: number, dt: number, yaw: number, pitch: number): [number, number] {
    const l = this.locked
    if (l === null || stick <= 0) return [0, 0]
    const k = pullFraction(this.weight(), this.tuning.strength * this.share, stick, dt)
    // Yaw is periodic: the shortest way round, or a target across the -pi seam
    // is chased the long way and the reticle spins.
    const dYaw = l.yaw - yaw
    const wrapped = dYaw - Math.round(dYaw / (Math.PI * 2)) * Math.PI * 2
    return [wrapped * k, (l.pitch - pitch) * k]
  }
}
