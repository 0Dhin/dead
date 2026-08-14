import { resolveFactory, type EntityDef } from '@schizo/engine'

/**
 * Content stamp: a stable hash of every registered def's SIM STRUCTURE —
 * what the physics snapshot bakes in (parts/geometry/joints/seats), not
 * scripts or view data. Two registries with the same stamp produce
 * compatible saves; a differing stamp means the save must be reset.
 *
 * Part/joint factories are resolved with empty params (the bootstrap-shape
 * baseline). Structural param-driven variation is already IN the save via
 * spawn params, so it doesn't belong in the stamp.
 */
export function contentStamp(defs: Record<string, EntityDef>): string {
  const canon: Record<string, unknown> = {}
  for (const name of Object.keys(defs).sort()) {
    const d = defs[name]
    canon[name] = {
      parts: resolveFactory(d.parts, {}),
      joints: d.joints ? resolveFactory(d.joints, {}) : null,
      seats: d.seats ?? null,
      selfCollide: d.selfCollide ?? true,
      foldCollider: d.foldCollider ?? null,
    }
  }
  // FNV-1a over the canonical JSON — no wasm init, stable across runs.
  const s = JSON.stringify(canon)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
