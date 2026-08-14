import { expect } from 'vitest'
import * as THREE from 'three'
import type { RigRenderer } from '../src/render/rig'

/**
 * Shared bone-sampling helpers for the golden tests (golden-pose,
 * golden-scenarios). Two views of the same skeleton, two different contracts:
 *
 * - `sampleBones` — 4-decimal rounded transforms. The HUMAN contract: a diff
 *   is readable, and re-baselining is a deliberate feel decision.
 * - `digestBones` — FNV-1a over the RAW float64 bits. The REFACTOR contract:
 *   rounding hides last-bit drift from reordered float ops, so "verbatim code
 *   move" is only provable at full precision. An intentional feel change or a
 *   Node/V8 upgrade (Math.sin is implementation-defined) re-baselines both,
 *   deliberately, with `vitest -u`.
 */

const ROUND = 1e4 // 4 decimals: ~0.1mm / ~0.0001rad — stable, still meaningful

const rnd = (x: number): number => Math.round(x * ROUND) / ROUND + 0 // +0 kills -0

// Decompose scratch — tests are single-threaded, reuse is safe.
const p = new THREE.Vector3()
const q = new THREE.Quaternion()
const s = new THREE.Vector3()

/** Every bone, decomposed and rounded — full-skeleton coverage, no hand-picked list. */
export const sampleBones = (rig: RigRenderer, pawnId: number): Record<string, number[]> => {
  const bones = rig.boneWorldOf(pawnId)
  expect(bones).not.toBeNull()
  const out: Record<string, number[]> = {}
  for (const name of [...bones!.keys()].sort()) {
    bones!.get(name)!.decompose(p, q, s)
    out[name] = [p.x, p.y, p.z, q.x, q.y, q.z, q.w].map(rnd)
  }
  return out
}

/** FNV-1a over every bone's raw pos+quat float64 bytes, same sorted order as
 *  `sampleBones`. -0 is normalized (like `rnd`) so a benign sign-of-zero flip
 *  can't churn the hash; any real drift changes many bytes at once. */
export const digestBones = (rig: RigRenderer, pawnId: number): string => {
  const bones = rig.boneWorldOf(pawnId)
  expect(bones).not.toBeNull()
  const view = new DataView(new ArrayBuffer(8))
  let h = 0x811c9dc5
  const mix = (x: number): void => {
    view.setFloat64(0, x + 0)
    for (let i = 0; i < 8; i++) {
      h ^= view.getUint8(i)
      h = Math.imul(h, 0x01000193)
    }
  }
  for (const name of [...bones!.keys()].sort()) {
    bones!.get(name)!.decompose(p, q, s)
    mix(p.x); mix(p.y); mix(p.z)
    mix(q.x); mix(q.y); mix(q.z); mix(q.w)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
