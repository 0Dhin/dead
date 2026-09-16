import type { View } from '@schizo/client'
import { Mesh, type Object3D } from 'three'

export type SchoolIsolation = 'baseline' | 'fog' | 'shadows' | 'foliage'

/** Temporary render-only diagnostics. Keep simulation, lighting intensities,
 * post-processing and resolution unchanged. Snapshot once, restore exactly. */
export function makeSchoolIsolation(view: Pick<View, 'scene' | 'renderer'>) {
  const fog = view.scene.fog, fogNode = view.scene.fogNode
  const shadows = view.renderer.shadowMap.enabled
  const foliage: { mesh: Mesh; visible: boolean }[] = []
  view.scene.traverse(o => {
    if (!(o instanceof Mesh)) return
    let identified = o.userData.schoolCategory === 'foliage'
    // GLTFLoader strips punctuation from imported node names.
    for (let p: Object3D | null = o; !identified && p; p = p.parent) identified = /foliage/i.test(p.name)
    if (identified) foliage.push({ mesh: o, visible: o.visible })
  })
  return {
    foliageMeshes: foliage.length,
    apply(mode: SchoolIsolation) {
      // Clearing both is required: null fogNode otherwise falls back to Fog.
      view.scene.fogNode = mode === 'fog' ? null : fogNode
      view.scene.fog = mode === 'fog' ? null : fog
      view.renderer.shadowMap.enabled = mode === 'shadows' ? false : shadows
      for (const item of foliage) item.mesh.visible = mode === 'foliage' ? false : item.visible
    },
  }
}
