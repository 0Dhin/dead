/**
 * `@schizo/client/materials` — reusable prim MATERIALS a world composes onto
 * its parts via `ViewDef.material` / `ViewDef.partMaterial` (the schizo ADR-0016 seam).
 * A curated entry (like `/anim`) so a view imports just the material factory it
 * wants, not the whole app barrel — keeping the view light and DOM-free at
 * import time (the factories build their materials lazily, at bind time).
 */
export { tireMaterial, rimMaterial, type TireLook, type RimLook } from './render/tire'
