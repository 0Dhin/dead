import wasmModule from '@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm'
import * as bg from '@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js'
export * from '@dimforge/rapier3d-deterministic/rapier.js'

/**
 * RAPIER FOR WORKERD. Aliased over `@dimforge/rapier3d-deterministic-compat`
 * in wrangler.jsonc, so `engine/src/sim/physics.ts` — which must stay the only
 * importer of rapier — needs no change: it already calls `init({})` if the
 * module has one, and this module has one.
 *
 * WHY THIS EXISTS. Neither stock build boots in workerd (docs/platform.md, the
 * 2026-08-07 spike, ADR 0029):
 *
 *  1. The COMPAT build compiles inline base64 wasm at runtime, which the
 *     embedder forbids outright ("Wasm code generation disallowed by
 *     embedder") — and its `init()` ignores `module_or_path` in favour of
 *     those embedded bytes, so you cannot hand it a module instead.
 *  2. The BUNDLER build ESM-imports its `.wasm`, which workerd resolves to a
 *     bare `WebAssembly.Module` rather than an instantiated namespace. Its
 *     `__wbg_set_wasm(namespace)` then wires up garbage and the first call
 *     dies with `wasm.rawintegrationparameters_new is not a function`.
 *
 * So: take the bundler build's module, instantiate it by hand against its own
 * glue, and hand the exports back to the glue ourselves. Both packages are
 * pinned to the SAME version in package.json (0.19.3 / 0.19.3), which is what
 * makes the wasm byte-identical to the glue that expects it — if those ever
 * drift, this file breaks in a way that looks like a physics bug.
 *
 * Determinism is unaffected: it is the same deterministic wasm the node hub
 * and every browser run, which is what the spike proved by matching
 * `world.hash()` bit-for-bit across workerd and node after 600 ticks.
 */
export async function init(_opts?: object): Promise<void> {
  // The import specifier has to be the one wasm-bindgen baked into the module
  // at build time — it is a lookup key, not a path resolved from here.
  const instance = new WebAssembly.Instance(wasmModule, {
    './rapier_wasm3d_bg.js': bg as unknown as WebAssembly.ModuleImports,
  })
  bg.__wbg_set_wasm(instance.exports)
}
