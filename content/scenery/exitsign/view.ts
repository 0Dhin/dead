import type { ViewDef } from '@schizo/client/def'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { color, float, normalView, positionViewDirection } from 'three/tsl'

/**
 * Unlit green plate, and the TSL world-material seam's only user left in the
 * tree (schizo ADR 0016 — the wisp was its proof entity until the 2026-09-01
 * level cleanup removed it): HDR past the bloom threshold (view.ts, >1.15) so
 * the plate glows and the frame stays stock cel. Face-lit, not a neon ball — the fresnel is a hair of
 * extra edge, not the whole look.
 */
const plateGlow = () => {
  const mat = new MeshBasicNodeMaterial()
  const fresnel = normalView.dot(positionViewDirection).saturate().oneMinus().pow(2)
  mat.colorNode = color(0x3dff7a).mul(float(1.4).add(fresnel.mul(0.5)))
  return mat
}

export default {
  partMaterial: { plate: plateGlow },
} satisfies ViewDef
