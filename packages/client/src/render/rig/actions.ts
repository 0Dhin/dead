import { AnimAction, smoothstep } from '@schizo/engine'
import type { Euler3 } from './tuning'
import { WAVE_CLIP, type ActionClip, type ClipKey } from './clips'

// --- Triggered one-shot actions (emotes now; melee/reload/hit-react later).
// Each is a pose writer layered OVER the active locomotion pose: given
// normalized progress p (0..1) and an eased blend weight w, it overrides the
// bones it owns while the legs keep striding. Fire-and-forget — the rig owns
// the clock; only the action id + a trigger sequence ever stream. Adding an
// emote is adding an entry here (+ an AnimAction value + a triggerAnim call).
export interface ActionDef {
  /** Play length in seconds. */
  duration: number
  apply(t: Record<string, Partial<Euler3>>, p: number, w: number): void
}

/** One key channel, smoothstepped between brackets, clamped outside. */
const sampleKeys = (keys: ClipKey[], p: number, c: 'x' | 'y' | 'z'): number | undefined => {
  if (keys.length === 0) return undefined
  if (p <= keys[0].p) return keys[0][c]
  const last = keys[keys.length - 1]
  if (p >= last.p) return last[c]
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    if (p <= b.p) {
      if (a[c] === undefined && b[c] === undefined) return undefined
      const s = b.p > a.p ? smoothstep((p - a.p) / (b.p - a.p)) : 1
      return (a[c] ?? 0) * (1 - s) + (b[c] ?? 0) * s // an absent end fades to 0
    }
  }
  return last[c]
}

/** The data-clip evaluator: an ActionDef whose pose comes from keyframes
 *  (rig/clips.ts). */
export function clipAction(clip: ActionClip): ActionDef {
  return {
    duration: clip.duration,
    apply(t, p, w) {
      for (const bone in clip.tracks) {
        const keys = clip.tracks[bone]
        const e = t[bone] ?? (t[bone] = {})
        for (const c of ['x', 'y', 'z'] as const) {
          const v = sampleKeys(keys, p, c)
          if (v !== undefined) e[c] = (e[c] ?? 0) * (1 - w) + v * w
        }
      }
    },
  }
}

export const ACTIONS: Record<number, ActionDef> = {
  // The wave rides the data path — keyframes in rig/clips.ts. An algorithmic
  // action would be a hand-written ActionDef entry here (its apply() writes
  // targets directly).
  [AnimAction.WAVE]: clipAction(WAVE_CLIP),
}
