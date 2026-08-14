/**
 * Rapier loader. The deterministic build guarantees bit-identical results
 * across machines/browsers for the same op order — the whole netcode model
 * leans on this, so nothing else may import the rapier package directly.
 */
export type RapierModule = typeof import('@dimforge/rapier3d-deterministic-compat')

let mod: RapierModule | null = null

export async function initPhysics(): Promise<RapierModule> {
  if (mod) return mod
  const imported = (await import('@dimforge/rapier3d-deterministic-compat')) as unknown as
    RapierModule & { default?: RapierModule & { init?: () => Promise<unknown> }; init?: () => Promise<unknown> }
  const m = (imported.default ?? imported) as RapierModule & { init?: (o: object) => Promise<unknown> }
  if (typeof m.init === 'function') await m.init({})
  mod = m
  return mod
}
