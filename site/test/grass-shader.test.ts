import { expect, it } from 'vitest'
import * as THREE from 'three'
import * as WebGPU from 'three/webgpu'
import { WebGPURenderer, type ComputeNode } from 'three/webgpu'
import type { View } from '@schizo/client'
import { makeTerrainView } from '../../content/world/terrain.view'
import { makePressField } from '../../content/world/press.view'
import { makeCull } from '../../content/world/lattice.view'
import { makeGrass, RINGS } from '../../content/world/grass.view'
import { QUALITY, GRASS_DEFAULT_INDEX } from '../../content/world/quality.view'

type CompilerType = new (node: unknown, renderer: WebGPURenderer) => {
  build(): void
  computeShader: string
}
const Compiler = (WebGPU as unknown as { WGSLNodeBuilder: CompilerType }).WGSLNodeBuilder

it('assigns shared plant-placement values and bounds shader branches across every High ring', () => {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  renderer.hasFeature = () => false
  renderer.hasCompatibility = () => false
  ;(renderer.backend as unknown as { renderer: WebGPURenderer }).renderer = renderer
  const nodes: ComputeNode[] = []
  const view = {
    renderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
    compute: (n: ComputeNode | ComputeNode[]) => { nodes.push(...Array.isArray(n) ? n : [n]) },
  } as unknown as View
  const terrain = makeTerrainView(view)
  const press = makePressField(view)
  const grass = makeGrass(view, terrain, press, makeCull())
  grass.setTier(QUALITY.high, GRASS_DEFAULT_INDEX)
  grass.update(1 / 60)
  const scatter = nodes.filter(node => typeof node.count === 'number' && node.count > 1)
  expect(scatter).toHaveLength(RINGS.length)
  const metrics = scatter.map(node => {
    const builder = new Compiler(node, renderer)
    builder.build()
    // ConditionalNode.uniformFlow in r185 can return an unwritten cached
    // property on its second use. WGSL accepts that zero value, but hashing
    // a zero clump centre makes the entire grass visibility mask zero.
    const main = builder.computeShader.slice(builder.computeShader.indexOf('fn main('))
    const vectors = [...builder.computeShader.matchAll(/var<private> (nodeVar\d+) : vec2<f32>;/g)]
    const unwritten = vectors.map(match => match[1]!).filter(name =>
      new RegExp(`\\b${name}\\b`).test(main) && !new RegExp(`\\b${name}\\s*=`).test(main),
    )
    expect(unwritten, `${node.name}: every referenced vector must be assigned`).toEqual([])
    return { bytes: builder.computeShader.length, branches: (builder.computeShader.match(/\bif \(/g) ?? []).length }
  })
  // The old nearest-clump chain emitted 39–55 branches. Minimum reduction
  // removes the distance branches; the centre retains normal cached selection.
  expect(metrics.every(row => row.bytes < 35_000)).toBe(true)
  expect(metrics.every(row => row.branches <= 46)).toBe(true)
  expect(metrics.filter(row => row.branches <= 30)).toHaveLength(RINGS.length - 2)
})
