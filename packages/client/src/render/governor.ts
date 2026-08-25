/**
 * THE LOAD GOVERNOR — render-only degradation under sustained overload.
 *
 * The press capture that motivated it (2026-08-25, staged 80-zombie ring):
 * 29 fps with the sim tick at ~12.9 ms and the rig at 11.7 — every distance
 * LOD this renderer has attenuates with range, and a press deletes range.
 * The governor is the CPU sibling of console dynamic resolution: when the
 * frame is provably over budget for long enough, it trades visual fidelity
 * the player is not studying mid-fight (pose sample rate, skinned-avatar
 * count) for frame rate, and gives it back when the load passes.
 *
 * STRICTLY RENDER-SIDE, by rule: the sim is deterministic across clients and
 * a wall-clock-driven knob must never reach it (D-rules). The consumers are
 * the rig's stride (`RigRenderer.loadShed`) and the hero-avatar budget
 * (`AvatarSync.setLoadShed`); player-possessed bodies are exempt inside the
 * rig, so the player's own pose never degrades.
 *
 * The decision is a pure function over counters — testable headlessly, and
 * deliberately slow-twitch: leveling UP takes ~a third of a second of
 * sustained overload (a single hitch never degrades anything), leveling
 * DOWN takes seconds of clear headroom (no oscillation at a boundary; the
 * same hysteresis shape as every other flip in this codebase).
 */

/** Two levels: 1 halves pose rates and the avatar budget, 2 halves again.
 *  Past that the degradation is the problem — the sim needs Phase 2. */
export const GOV_MAX_LEVEL = 2
/** Consecutive overloaded frames before a level engages (~0.3 s at 60). */
export const GOV_UP_FRAMES = 20
/** Consecutive relaxed frames before a level releases (~4 s at 60) —
 *  recovery is cheap to delay and expensive to flap. */
export const GOV_DOWN_FRAMES = 240
/** Smoothed render-thread CPU (sim+rig+avatars ms) above this = overloaded:
 *  a 60 Hz frame cannot close over ~15 ms of it. */
export const GOV_HI_MS = 15
/** …and below this (with the sim stepping ≤1×) = relaxed. The gap between
 *  the two thresholds is the hysteresis band. */
export const GOV_LO_MS = 10

export interface GovernorState {
  level: number
  hot: number
  cool: number
}

export const mkGovernor = (): GovernorState => ({ level: 0, hot: 0, cool: 0 })

/**
 * One frame's decision. `overloaded` and `relaxed` are the caller's two
 * signals (they must not both be true); anything between them holds the
 * current level. Returns the level for THIS frame.
 */
export function governorStep(g: GovernorState, overloaded: boolean, relaxed: boolean): number {
  if (overloaded) {
    g.cool = 0
    if (++g.hot >= GOV_UP_FRAMES) {
      g.hot = 0
      if (g.level < GOV_MAX_LEVEL) g.level++
    }
  } else {
    // A calm frame bleeds the hot counter rather than clearing it: a load
    // that flickers across the threshold still accumulates toward a shed.
    if (g.hot > 0) g.hot--
    if (relaxed && g.level > 0) {
      if (++g.cool >= GOV_DOWN_FRAMES) {
        g.cool = 0
        g.level--
      }
    } else {
      g.cool = 0
    }
  }
  return g.level
}
