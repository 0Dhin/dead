import type { Q4 } from '@schizo/engine'
import { CLIP_TABLE } from './clip-table'

/**
 * SAMPLING A BAKED CLIP — the one reader every consumer shares
 * (docs/animation-scale.md §2).
 *
 * A clip in this engine is a key table, not a GLB, and the reason is that a
 * table can be read by three very different things: the doll's motor targets
 * (sim — physics acts the pose out and the world can interrupt it), the rig's
 * `ActionClip` blend (render — drawn crisply over the live locomotion), and a
 * GPU tier (a bone atlas or a vertex texture). A GLB can only ever feed a
 * `THREE.AnimationMixer`, which owns the drawn pose outright.
 *
 * THIS FILE IS SIM DOMAIN (det-guard scans it), which is the whole point —
 * a pose that drives muscles has to be computed identically on the hub and on
 * every replica. Two consequences shape everything below:
 *
 *  · **NLERP, never slerp.** `acos` is banned (D1). At the bake's key density
 *    the two are visually indistinguishable, and the bake resampled onto a
 *    uniform grid specifically so this would be true — dense, evenly spaced
 *    keys are what make a straight lerp safe.
 *  · **No allocation.** This runs per animated joint per body per tick at
 *    horde scale, so every entry point writes into a caller-owned array. The
 *    horde work has already paid for this lesson once: `setVirtual`'s array
 *    form "cost two throwaway arrays per bone, thousands of allocations a
 *    frame at horde scale".
 *
 * The uniform grid also means sampling is an INDEX and one blend — no binary
 * search, no per-track key cursor to carry between ticks, and the same
 * arithmetic a shader would do. That is not a micro-optimisation; it is what
 * lets the far tier eventually read the same data on the GPU.
 */

export interface Clip {
  /** Seconds of the source animation. The sampler works in normalised time;
   *  this is here so a caller can decide a rate in real seconds. */
  readonly duration: number
  /** Samples per track. Every track has exactly this many — that is what the
   *  bake's resample guarantees, and what makes one index serve all bones. */
  readonly frames: number
  /** Bone name → `frames * 4` quaternion components, xyzw, flat. Bone names
   *  are the source skeleton's (`hips`, `upper_arm.L`, …); mapping them onto a
   *  doll joint or a rig bone is the consumer's job, not the table's. */
  readonly tracks: Readonly<Record<string, readonly number[]>>
}

export const CLIPS: Readonly<Record<string, Clip>> = CLIP_TABLE

export type ClipName = keyof typeof CLIP_TABLE

/** Every bone this clip animates. Stable order (the bake writes them sorted by
 *  the source's channel order), so a consumer may cache an index against it. */
export const clipBones = (clip: Clip): string[] => Object.keys(clip.tracks)

/**
 * This bone's rotation at normalised time `p`, written into `out`.
 *
 * `p` is CLAMPED to 0..1 rather than wrapped: a one-shot that overruns should
 * hold its last pose, not snap back to its first. A looping caller passes the
 * fractional part itself, which is the only place that knows whether looping is
 * meaningful — `ZombieWalk` loops, `ZombieScratch` must not.
 *
 * Returns false and leaves `out` untouched when the clip does not animate this
 * bone, which is the common case for most bones in most clips: the caller keeps
 * whatever it already had, so an unanimated joint holds its drive pose instead
 * of being slammed to identity.
 */
export function clipBone(clip: Clip, bone: string, p: number, out: Q4): boolean {
  const track = clip.tracks[bone]
  if (track === undefined) return false
  const last = clip.frames - 1
  const t = p < 0 ? 0 : p > 1 ? 1 : p
  const x = t * last
  // `| 0` truncates toward zero, which is floor for a non-negative x — and x
  // cannot be negative here because t is clamped above.
  const i = x < last ? x | 0 : last - 1 < 0 ? 0 : last - 1
  const f = x - i
  const a = i * 4
  const b = (i + 1 <= last ? i + 1 : last) * 4
  nlerpInto(track, a, track, b, f, out)
  return true
}

/**
 * Shortest-arc normalised lerp between two quaternions in flat arrays.
 *
 * The sign flip is not optional. Two quaternions a rotation apart of more than
 * 180° blend the LONG way round without it, which on a limb reads as the joint
 * whipping through the body and back — the classic symptom, and the one that
 * looks like a physics bug rather than an interpolation one.
 */
export function nlerpInto(
  a: readonly number[],
  ai: number,
  b: readonly number[],
  bi: number,
  t: number,
  out: Q4,
): void {
  const ax = a[ai] ?? 0, ay = a[ai + 1] ?? 0, az = a[ai + 2] ?? 0, aw = a[ai + 3] ?? 1
  let bx = b[bi] ?? 0, by = b[bi + 1] ?? 0, bz = b[bi + 2] ?? 0, bw = b[bi + 3] ?? 1
  if (ax * bx + ay * by + az * bz + aw * bw < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw
  }
  const x = ax + (bx - ax) * t
  const y = ay + (by - ay) * t
  const z = az + (bz - az) * t
  const w = aw + (bw - aw) * t
  // Only `sqrt` — the determinism domain allows it (det-guard.ts bans the
  // trig and transcendental family, not the exact ones).
  const len = Math.sqrt(x * x + y * y + z * z + w * w)
  if (len === 0) {
    out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1
    return
  }
  out[0] = x / len; out[1] = y / len; out[2] = z / len; out[3] = w / len
}
