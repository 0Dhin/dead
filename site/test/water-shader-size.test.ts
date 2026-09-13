import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { Fn, float, storage, uniform, uniformArray, vec2 } from 'three/tsl'
import { WebGPURenderer, StorageBufferAttribute } from 'three/webgpu'
import WGSLNodeBuilder from 'three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js'
import { waterLevel, liliesAt, MAX_POOLS, type WaterUniforms } from '../../content/world/terrain.view'

// The internal builder imports source modules; its TSL stack must be the same
// instance as the nodes under test, rather than the separate bundled stack.
vi.mock('three/tsl', () => import('three/src/Three.TSL.js'))
vi.mock('three/webgpu', () => import('three/src/Three.WebGPU.js'))

// @types/three does not describe this internal builder's compute overload or
// inherited build output. Keep that compatibility cast at this test boundary.
const Compiler = WGSLNodeBuilder as unknown as new (node: unknown, renderer: WebGPURenderer) => {
  build(): void
  computeShader: string
}

// Compile the actual TSL to WGSL without acquiring a GPU. This checks emitted
// code growth; browser/driver timing and vertex-stage appearance need live QA.
const compile = (sample: typeof waterLevel): string => {
  const water: WaterUniforms = {
    pools: uniformArray(Array.from({ length: MAX_POOLS }, () => new THREE.Vector4())),
    levels: uniformArray(Array(MAX_POOLS).fill(0), 'float'),
    round: uniformArray(Array(MAX_POOLS).fill(0), 'float'),
    lilies: uniformArray(Array(MAX_POOLS).fill(0), 'float'),
    count: uniform(MAX_POOLS, 'int'),
  }
  const output = storage(new StorageBufferAttribute(1, 1), 'float', 1);
  const node = Fn(() => { output.element(0).assign(sample(water, vec2(uniform(1), float(2)))) })().compute(1)
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  renderer.hasFeature = () => false
  const builder = new Compiler(node, renderer)
  builder.build()
  return builder.computeShader!
}

describe('pool shader reductions', () => {
  it.each([['water height', waterLevel], ['lily coverage', liliesAt]] as const)(
    '%s emits a bounded eight-pool shader', (_name, sample) => {
      const code = compile(sample)
      // The broken branch reduction emits hundreds of copies and >100 KB.
      expect(code.length).toBeLessThan(20_000)
      expect((code.match(/\bif \(/g) ?? []).length).toBeLessThan(40)
    },
  )
})
