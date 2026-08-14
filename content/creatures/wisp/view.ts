import type { ViewDef } from '@schizo/client/def'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { color, float, normalView, positionViewDirection } from 'three/tsl'

/**
 * The wisp's glow — the playground's proof entity again, this time for the
 * TSL world-material seam (schizo ADR 0016; the sim half was schizo ADR 0013's proof).
 * An unlit node material: pale cyan core, rim pushed HDR-bright so the
 * framework's bloom threshold (view.ts, >1.15) catches ONLY the silhouette
 * — the wisp reads as a soft mote of light, not a neon ball. Unlit is the
 * point: a light-being shouldn't take the sun's banding.
 */
export default {
  material: () => {
    const mat = new MeshBasicNodeMaterial()
    const fresnel = normalView.dot(positionViewDirection).saturate().oneMinus().pow(2)
    mat.colorNode = color(0x9fe8e2).mul(float(0.9).add(fresnel.mul(1.8)))
    return mat
  },
} satisfies ViewDef
