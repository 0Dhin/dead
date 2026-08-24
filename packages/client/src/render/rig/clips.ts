/**
 * Keyframed one-shot clips — the DATA form of an ActionDef (rig/actions.ts
 * holds the code form and the evaluator). Values are bone-local YXZ euler
 * targets blended OVER the live locomotion pose at the action's eased
 * weight; between keys the evaluator smoothsteps, outside the first/last
 * key it clamps. Hand-authored in git, diffed in review (docs/animation.md).
 *
 * ⚠ THE OLDER OF TWO CLIP FORMATS, and kept deliberately rather than by
 * omission. Triggered poses are authored as BAKED tables now
 * (`content/clips/rig.view.ts`'s `bakedAction`), which is one format for every
 * clip in the game. This euler form survives because the WAVE is golden-pinned:
 * converting it re-baselines `golden-scenarios` as a deliberate feel change,
 * which is a decision to take on its own rather than as a tidy-up. Do not add a
 * third format, and prefer `bakedAction` for anything new.
 */

export interface ClipKey {
  /** Normalized progress 0..1 through the action. */
  p: number
  x?: number
  y?: number
  z?: number
}

export interface ActionClip {
  /** Play length in seconds. */
  duration: number
  /** Per-bone keys, sorted by p. */
  tracks: Record<string, ClipKey[]>
}

/** The wave emote — the reference clip (arm raised up-front and splayed,
 *  forearm wagging ~3×, a glance at it). */
export const WAVE_CLIP: ActionClip = {
  duration: 1.4,
  tracks: {
    armR: [
      { p: 0, x: 2.5, z: 0.45 },
      { p: 1, x: 2.5, z: 0.45 },
    ],
    foreArmR: [
      { p: 0, x: 0.6 },
      { p: 0.0833, x: 0.6, z: 0.45 },
      { p: 0.25, x: 0.6, z: -0.45 },
      { p: 0.4167, x: 0.6, z: 0.45 },
      { p: 0.5833, x: 0.6, z: -0.45 },
      { p: 0.75, x: 0.6, z: 0.45 },
      { p: 0.9167, x: 0.6, z: -0.45 },
      { p: 1, x: 0.6 },
    ],
    head: [
      { p: 0, y: -0.15 },
      { p: 1, y: -0.15 },
    ],
  },
}
