/**
 * `@schizo/client/materials` — reusable prim MATERIALS a world composes onto
 * its parts via `ViewDef.material` / `ViewDef.partMaterial` (the schizo ADR-0016 seam).
 * A curated entry (like `/anim`) so a view imports just the material factory it
 * wants, not the whole app barrel — keeping the view light and DOM-free at
 * import time (the factories build their materials lazily, at bind time).
 */
export { tireMaterial, rimMaterial, type TireLook, type RimLook } from './render/tire'
// The stock cel material itself, for a world that draws a surface of its own
// (the terrain, ADR 0094) and wants it in the same three light bands as every
// prim — the seam `tire.ts` uses from inside the package, opened to content.
export { makeCelMaterial } from './render/cel'
