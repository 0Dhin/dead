import { expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { float } from 'three/tsl'
import { WebGPURenderer, type ComputeNode } from 'three/webgpu'
import * as WebGPU from 'three/webgpu'
import type { View } from '@schizo/client'
import { makeFroxels } from '../../content/world/froxel.view'

vi.mock('@schizo/client', () => import('../../packages/client/src/render/prepare-compute'))

type CompilerType = new (node: unknown, renderer: WebGPURenderer) => {
  build(): void
  computeShader: string
}
// Use the bundled builder so its TSL stack matches the game; @types omits it.
const Compiler = (WebGPU as unknown as { WGSLNodeBuilder: CompilerType }).WGSLNodeBuilder

it('emits valid integer-LOD shadow depth loads before and after a quality rebuild', () => {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  renderer.hasFeature = () => false
  renderer.hasCompatibility = () => false
  renderer.resolveTimestampsAsync = async () => undefined
  // The builder needs target sample metadata, but no adapter or GPU device.
  ;(renderer.backend as unknown as { renderer: WebGPURenderer }).renderer = renderer
  const nodes: ComputeNode[] = []
  const view = {
    renderer,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    compute: (node: ComputeNode | ComputeNode[]) => { nodes.push(...Array.isArray(node) ? node : [node]) },
  } as unknown as View
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  const frox = makeFroxels(view, sun)
  try {
    for (const size of [0, 2048, 4096]) {
      if (size) {
        sun.shadow.map?.dispose()
        sun.shadow.map = new THREE.RenderTarget(size, size)
        sun.shadow.map.depthTexture = new THREE.DepthTexture(size, size)
        sun.shadow.map.depthTexture.compareFunction = THREE.LessEqualCompare
      }
      frox.buildNode(view, float(-10), 1, true)
      nodes.length = 0
      frox.update(view, 1 / 60)
      const builder = new Compiler(nodes[0], renderer)
      builder.build()
      expect(builder.computeShader).toContain('texture_depth_2d')
      expect(builder.computeShader).toMatch(/textureLoad\([^\n]+u32\( 0u \)/)
      expect(builder.computeShader).not.toContain('textureSampleLevel(')
    }
  } finally {
    frox.dispose()
    sun.shadow.map?.dispose()
  }
})
