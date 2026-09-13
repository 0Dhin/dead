import { expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { pass, uniform } from 'three/tsl'
import { RenderPipeline, WebGPURenderer, type ComputeNode } from 'three/webgpu'
import type { View } from '@schizo/client'
import { makePostPresets } from '../../content/world/post-presets.view'
import { makePostUniforms } from '../../content/world/post.view'
import { makeFroxels } from '../../content/world/froxel.view'
import { makeVolumetrics } from '../../content/world/volumetric.view'
import { makeGodRays } from '../../content/world/godrays.view'
import { QUALITY } from '../../content/world/quality.view'

function rig() {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  renderer.resolveTimestampsAsync = async () => undefined
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const computes: ComputeNode[] = []
  const view = {
    renderer, scene, camera, scenePass: pass(scene, camera), post: new RenderPipeline(renderer),
    compute: (node: ComputeNode | ComputeNode[]) => { computes.push(...Array.isArray(node) ? node : [node]) },
  } as unknown as View
  const sun = new THREE.DirectionalLight()
  const frox = makeFroxels(view, sun)
  const vol = makeVolumetrics(view)
  const rays = makeGodRays(sun)
  const uniforms = makePostUniforms()
  const color = uniform(new THREE.Color())
  const presets = makePostPresets(view, uniforms, {
    fogColor: color, deepColor: color, horizon: color,
    sunDir: uniform(new THREE.Vector3(0, 1, 0)), sunColor: color,
  }, vol, rays, frox)
  return { view, presets, computes, frox, uniforms, dispose: () => {
    presets.dispose(); frox.dispose(); vol.dispose(); rays.dispose()
  } }
}

it('reuses the complete Low/High graphs and compute nodes, keeping inactive fog stopped', () => {
  const r = rig()
  try {
    expect(r.presets.apply(QUALITY.low)).toBe(false)
    const lowPass = r.view.scenePass
    const lowPost = r.view.post
    const lowFog = r.view.scene.fogNode
    r.presets.apply(QUALITY.high)
    const highPost = r.view.post
    r.frox.update(r.view, 0.016)
    const highComputes = [...r.computes]
    expect(highComputes.length).toBe(2)
    r.computes.length = 0
    r.uniforms.vignette.value = 0.73
    expect(r.presets.apply(QUALITY.low)).toBe(true)
    expect(r.view.scenePass).toBe(lowPass)
    expect(r.view.post).toBe(lowPost)
    expect(r.view.scene.fogNode).toBe(lowFog)
    r.frox.update(r.view, 0.016)
    expect(r.computes).toHaveLength(0)
    expect(r.presets.apply(QUALITY.high)).toBe(true)
    expect(r.view.post).toBe(highPost)
    r.frox.update(r.view, 0.016)
    expect(r.computes).toEqual(highComputes)
    expect(r.uniforms.vignette.value).toBe(0.73)
  } finally { r.dispose() }
})

it('evicts the least recently used preset and releases retained targets', () => {
  const r = rig()
  try {
    r.presets.apply(QUALITY.high)
    const highPass = r.view.scenePass
    const highPost = r.view.post
    const freePass = vi.spyOn(highPass, 'dispose')
    const freePost = vi.spyOn(highPost, 'dispose')
    r.presets.apply(QUALITY.low)
    expect(freePass).not.toHaveBeenCalled()
    r.presets.apply(QUALITY.medium)
    expect(freePass).toHaveBeenCalledOnce()
    expect(freePost).toHaveBeenCalledOnce()
    expect(r.presets.apply(QUALITY.high)).toBe(false)
    expect(r.view.scenePass).not.toBe(highPass)
  } finally { r.dispose() }
})

it('restores the previous graph when a new effect cannot be built', () => {
  const r = rig()
  try {
    r.presets.apply(QUALITY.low)
    const oldPass = r.view.scenePass
    const oldPost = r.view.post
    vi.spyOn(r.frox, 'buildNode').mockImplementationOnce(() => { throw new Error('effect failed') })
    expect(() => r.presets.apply(QUALITY.high)).toThrow('effect failed')
    expect(r.view.scenePass).toBe(oldPass)
    expect(r.view.post).toBe(oldPost)
    expect(r.presets.apply(QUALITY.low)).toBe(true)
  } finally { r.dispose() }
})
