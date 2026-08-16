// Vite asset imports used by view files (client manifest only — the sim
// manifest never imports views, so node stays asset-free).
declare module '*.glb?url' {
  const url: string
  export default url
}
declare module '*.wav?url' {
  const url: string
  export default url
}
declare module '*.mp3?url' {
  const url: string
  export default url
}
declare module '*.vrm?url' {
  const url: string
  export default url
}

// --- The workerd rapier shim's two untyped imports (site/rapier-workerd.ts).
// Wrangler compiles a `.wasm` import to an uninstantiated WebAssembly.Module —
// which is exactly the thing that breaks the stock bundler build and exactly
// the thing the shim wants. Vite never sees either of these: the browser
// reaches rapier through the compat package, unaliased.
declare module '*.wasm' {
  const compiled: WebAssembly.Module
  export default compiled
}
declare module '@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js' {
  /** wasm-bindgen's glue. `__wbg_set_wasm` is how the generated JS is told
   *  which instance's exports to call — normally its own `init` does this. */
  export function __wbg_set_wasm(exports: WebAssembly.Exports): void
}
