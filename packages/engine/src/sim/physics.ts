/**
 * Rapier loader. The deterministic build guarantees bit-identical results
 * across machines/browsers for the same op order — the whole netcode model
 * leans on this, so nothing else may import the rapier package directly.
 */
export type RapierModule = typeof import('@dimforge/rapier3d-deterministic-compat')

let mod: RapierModule | null = null
/** Single-flight: concurrent first calls (a hub and a mirror booting in one
 *  process, multi-world tests) must share ONE init — both for the wasm and
 *  so the console filter below cannot nest (two overlapping swaps could
 *  restore the wrapper instead of the original, leaving it installed). */
let pending: Promise<RapierModule> | null = null

export async function initPhysics(): Promise<RapierModule> {
  if (mod) return mod
  if (pending) return pending
  // A FAILED flight clears the slot — caching a rejection would poison every
  // later init in the process, silently defeating match-do's boot-retry
  // design (it clears its own latch on failure for exactly this reason,
  // then re-enters here one layer down).
  pending = initOnce().catch((err: unknown) => {
    pending = null
    throw err
  })
  return pending
}

async function initOnce(): Promise<RapierModule> {
  const imported = (await import('@dimforge/rapier3d-deterministic-compat')) as unknown as
    RapierModule & { default?: RapierModule & { init?: () => Promise<unknown> }; init?: () => Promise<unknown> }
  const m = (imported.default ?? imported) as RapierModule & { init?: () => Promise<unknown> }
  if (typeof m.init === 'function') {
    // The pinned build's own init() (typed to take NO arguments) calls the
    // wasm-bindgen loader the pre-0.13 positional way, so every boot printed
    // "using deprecated parameters for the initialization function" — from
    // inside the package, not from this call. The package is exact-pinned on
    // purpose (D5/D6: the deterministic build IS the netcode contract), so
    // the warning is upstream noise we cannot fix without an upgrade that
    // would be a determinism decision. Suppress exactly that line, exactly
    // for the init call.
    const warn = console.warn
    console.warn = (...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].includes('deprecated parameters')) return
      warn.apply(console, args)
    }
    try {
      await m.init()
    } finally {
      console.warn = warn
    }
  }
  mod = m
  return mod
}
