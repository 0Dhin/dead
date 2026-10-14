import * as THREE from 'three'
import { NodeMaterial, QuadMesh, RenderTarget, StorageTexture } from 'three/webgpu'
import type { ComputeNode, Node, WebGPURenderer } from 'three/webgpu'
import { Fn, If, instanceIndex, int, ivec2, screenCoordinate, texture, textureStore } from 'three/tsl'
import type { View } from '@schizo/client'

/**
 * A square RGBA16F grid stepped on the GPU by reading last step's grid —
 * the shape the press field and the wave field both are (ADR 0094, 0105).
 *
 * TWO BACKENDS, ONE TEXEL FUNCTION (ADR 0128). On WebGPU a step is a compute
 * that `textureStore`s every texel, as it always was. WebGL2 has no storage
 * textures, so there a step is a full-screen quad drawn into a render target
 * the size of the grid, one fragment per texel. `texel` is the same function
 * either way: it is handed the previous grid and the texel's integer `(x, y)`
 * and returns what goes there.
 *
 * The two agree about which row is which because three normalises WebGL to
 * WebGPU's convention on BOTH ends: `screenCoordinate` is y-flipped on WebGL,
 * and a render-target texture's `.sample` / `.load` is flipped back. So a
 * reader's uv means the same texel on either backend.
 *
 * Built twice, once each way, for the reason `press.view.ts` gave first: a
 * compute captures the storage texture it writes at build time, and swapping
 * textures underneath one left it reading what it was writing.
 */
export type TexelFn = (prev: ReturnType<typeof texture>, x: Node<'int'>, y: Node<'int'>) => Node<'vec4'>

export interface PingPong {
  /** The latest grid, for materials. Its `.value` swaps every step. */
  readonly node: ReturnType<typeof texture>
  /** One step: read the latest grid, write the other, point `node` at it. */
  step(renderer: WebGPURenderer): void
}

export function makePingPong(view: View, n: number, texel: TexelFn): PingPong {
  return view.webgl ? makeGl(n, texel) : makeCompute(n, texel)
}

function makeCompute(n: number, texel: TexelFn): PingPong {
  const texA = storageTex(n)
  const texB = storageTex(n)
  const node = texture(texA)
  const build = (prev: ReturnType<typeof texture>, write: StorageTexture) =>
    Fn(() => {
      const idx = int(instanceIndex)
      const x = idx.mod(n)
      const y = idx.div(n)
      If(idx.lessThan(n * n), () => {
        textureStore(write, ivec2(x, y), texel(prev, x, y)).toStack()
      })
    })().compute(n * n) as unknown as ComputeNode
  const toB = build(texture(texA), texB)
  const toA = build(texture(texB), texA)
  let latest: 'A' | 'B' = 'A'
  return {
    node,
    step(renderer) {
      if (latest === 'A') {
        renderer.compute(toB)
        latest = 'B'
        node.value = texB
      } else {
        renderer.compute(toA)
        latest = 'A'
        node.value = texA
      }
    },
  }
}

function makeGl(n: number, texel: TexelFn): PingPong {
  const rtA = target(n)
  const rtB = target(n)
  const node = texture(rtA.texture)
  const build = (prev: ReturnType<typeof texture>): QuadMesh => {
    const mat = new NodeMaterial()
    mat.fragmentNode = Fn(() => texel(prev, int(screenCoordinate.x), int(screenCoordinate.y)))()
    mat.depthTest = false
    mat.depthWrite = false
    return new QuadMesh(mat)
  }
  const toB = build(texture(rtA.texture))
  const toA = build(texture(rtB.texture))
  let latest: 'A' | 'B' = 'A'
  return {
    node,
    step(renderer) {
      const was = renderer.getRenderTarget()
      if (latest === 'A') {
        renderer.setRenderTarget(rtB)
        toB.render(renderer)
        latest = 'B'
        node.value = rtB.texture
      } else {
        renderer.setRenderTarget(rtA)
        toA.render(renderer)
        latest = 'A'
        node.value = rtA.texture
      }
      renderer.setRenderTarget(was)
    },
  }
}

function storageTex(n: number): StorageTexture {
  const t = new StorageTexture(n, n)
  t.type = THREE.HalfFloatType
  t.format = THREE.RGBAFormat
  t.generateMipmaps = false
  // A Texture's default is to flip on upload; a storage texture is written by
  // coordinate and read by uv, and those must agree.
  t.flipY = false
  t.minFilter = THREE.LinearFilter
  t.magFilter = THREE.LinearFilter
  t.wrapS = THREE.ClampToEdgeWrapping
  t.wrapT = THREE.ClampToEdgeWrapping
  return t
}

function target(n: number): RenderTarget {
  return new RenderTarget(n, n, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    generateMipmaps: false,
    depthBuffer: false,
  })
}
