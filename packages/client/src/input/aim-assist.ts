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
 * rad — the half-angle inside which a target is assisted at all (~7°).
 *
 * Narrow on purpose, and narrower than a normal shooter would use, because of
 * what this game puts on screen: a wide cone in a crowd of forty overlapping
 * bodies means the assist is always locked onto SOMETHING, and an assist that
 * never lets go is indistinguishable from a broken camera. 7° is about a
 * body's width at 12 m — inside the fog's readable range, roughly the distance
 * a fight actually happens at.
 */
export const ASSIST_CONE = 0.122

/**
 * The look rate at dead centre of a target, as a fraction of normal.
 *
 * 0.55 rather than something dramatic: friction strong enough to notice as
 * friction is felt as input lag, which is the most common way this feature is
 * shipped badly. It should feel like the reticle is reluctant to leave, not
 * like the stick stopped working.
 */
export const SLOW_MIN = 0.55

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
export const PULL_GAIN = 6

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
export const STICKY = 0.75

/** Hip-fire gets a reduced share — this game HAS a real hip-fire (point-shoot
 *  raises the gun and aligns it to the look), so it is not a mode to ignore,
 *  but the player who has pulled the trigger finger to ADS has asked for
 *  precision and should get more of it. */
export const HIP_SHARE = 0.6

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
}

/**
 * 0 at the edge of the cone, 1 dead on target — the weight both techniques
 * ride. Smoothstepped so the assist fades IN rather than switching on, which
 * is the difference between "the reticle is heavier here" and a step change in
 * sensitivity that reads as a dropped frame.
 */
export const assistFalloff = (error: number, cone: number = ASSIST_CONE): number =>
  cone <= 0 ? 0 : 1 - smoothstep(clamp(error / cone, 0, 1))

/** The look-rate multiplier. 1 when there is nothing to help with. */
export const assistSlowdown = (falloff: number, strength: number): number =>
  1 - (1 - SLOW_MIN) * falloff * clamp(strength, 0, 1)

/**
 * Radians to rotate toward the target this frame.
 *
 * `stick` is the right stick's magnitude (0..1) and gates everything: at rest
 * this returns 0, always, whatever the falloff says. That is the property the
 * feature lives or dies on and it has its own test.
 */
export const assistPull = (
  error: number,
  falloff: number,
  strength: number,
  stick: number,
  dt: number,
): number => {
  const k = PULL_GAIN * falloff * clamp(strength, 0, 1) * clamp(stick, 0, 1) * Math.max(0, dt)
  // Never past the target: the step is a FRACTION of the remaining error, and
  // clamping the fraction at 1 makes overshoot unrepresentable rather than
  // merely unlikely at the dt we happen to run at.
  return error * Math.min(1, k)
}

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
    return this.locked === null ? null : { ...this.locked, share: this.share }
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
    let bestError = Infinity
    for (const c of opts.candidates) {
      const error = aimError(opts.origin, opts.dir, c.point)
      if (error >= ASSIST_CONE) continue
      // The held target competes at a discount, so a crowd cannot pass the
      // lock around every frame. Note this compares SCORES and keeps the true
      // error — the discount decides who wins, never how hard we pull.
      const score = c.id === heldId ? error * STICKY : error
      if (score < bestScore) {
        bestScore = score
        bestError = error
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
    }
  }

  /** Look-rate multiplier for this frame. 1 when there is no target. */
  slowdown(): number {
    if (this.locked === null) return 1
    return assistSlowdown(assistFalloff(this.locked.error), this.tuning.strength * this.share)
  }

  /**
   * Rotate `yaw`/`pitch` toward the locked target, returning the deltas to
   * apply. `stick` is the look stick's magnitude — at rest this returns zeros.
   */
  pull(stick: number, dt: number, yaw: number, pitch: number): [number, number] {
    const l = this.locked
    if (l === null || stick <= 0) return [0, 0]
    const f = assistFalloff(l.error)
    // Yaw is periodic: the shortest way round, or a target across the -pi seam
    // is chased the long way and the reticle spins.
    const dYaw = l.yaw - yaw
    const wrapped = dYaw - Math.round(dYaw / (Math.PI * 2)) * Math.PI * 2
    const dPitch = l.pitch - pitch
    const k = Math.min(1, PULL_GAIN * f * clamp(this.tuning.strength * this.share, 0, 1) * clamp(stick, 0, 1) * Math.max(0, dt))
    return [wrapped * k, dPitch * k]
  }
}
