// WHAT A TIER BUYS THE GROUND (the device-tiers plan, WP3).
//
// The terrain is 131,072 triangles in ONE mesh, and `castShadow` costs a whole
// second submission of it every frame. What that buys is the long soft shadow
// a slope throws across a valley — which at a 1024 map over the ±45 m box is
// ~8.8 cm per texel, an edge the map cannot describe. So the ground stops
// casting on the tiers whose shadow map is that coarse, and keeps RECEIVING,
// which is where nearly all of the read is.
//
// Two things make this worth a test rather than a comment. It is a TIER-TIME
// flip and must stay one — toggling `castShadow` recompiles every pipeline
// (ADR 0011) — and it has to survive a REBIND: the mesh is built on the first
// frame a heightfield body exists and rebuilt whenever that body is replaced
// (a studio commit is a despawn and a respawn), so a tier that said "do not
// cast" must not be quietly forgotten by the next bind.
//
// What this cannot cover: whether the picture misses the ground's shadow at
// LOW. That is a real-screen question (RULES C2/C3).
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { pass } from 'three/tsl'
import { LocalSequencer, Registry, SimWorld, qIdent, type SpawnParams } from '@schizo/engine'
import type { View } from '@schizo/client'
import { TERRAIN } from '../../content/world/terrain'
import { TERRAIN_SHADOW_MAP_MIN, makeTerrainView } from '../../content/world/terrain.view'
import { QUALITY, QUALITY_NAMES } from '../../content/world/quality.view'
import { defs } from '../manifest.sim'

const stubView = (): View => {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
  return {
    scene,
    camera,
    scenePass: pass(scene, camera),
    post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
    renderer: {
      getDrawingBufferSize: (t: THREE.Vector2) => t.set(1920, 1080),
      compute: () => {},
    },
    render: () => {},
  } as unknown as View
}

/** The ground, bound off a real spawned heightfield — the terrain view builds
 *  its mesh from the world rather than from the recipe, so there is no shorter
 *  way to get one. ONCE for the file: a second `makeTerrainView` in the same
 *  module builds against a spent TSL stack and throws. */
const buildRig = async () => {
  const view = stubView()
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('terrain', [0, 0, 0], qIdent(), 0, TERRAIN as unknown as SpawnParams)
  world.step(seq.drain())
  const terrain = makeTerrainView(view)
  terrain.update(world)
  const ground = (): THREE.Mesh => view.scene.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh
  return { view, world, terrain, ground }
}
let rig: ReturnType<typeof buildRig> | null = null
const theRig = () => (rig ??= buildRig())

describe('the ground and the shadow pass', () => {
  it('casts until a tier says otherwise', async () => {
    // `setTier` is called by the environment on the boot tier, but the handle
    // has to be safe for a caller that never does — the ground that shipped
    // cast at every tier, and that is what "never called" means.
    const { ground } = await theRig()
    expect(ground().castShadow).toBe(true)
  })

  it('stops casting exactly where the shadow map stops describing an edge', async () => {
    const { terrain, ground } = await theRig()
    for (const name of QUALITY_NAMES) {
      terrain.setTier(QUALITY[name])
      expect(ground().castShadow, `${name} (shadowMap ${QUALITY[name].shadowMap})`).toBe(
        QUALITY[name].shadowMap > TERRAIN_SHADOW_MAP_MIN,
      )
    }
  })

  it('is a decision the tiers actually split on', async () => {
    // If every tier answered the same way this would be a constant wearing a
    // function's clothes. The top of the ladder casts, the bottom does not.
    const casts = QUALITY_NAMES.filter((n) => QUALITY[n].shadowMap > TERRAIN_SHADOW_MAP_MIN)
    expect(casts.length).toBeGreaterThan(0)
    expect(casts.length).toBeLessThan(QUALITY_NAMES.length)
    expect(QUALITY.high.shadowMap > TERRAIN_SHADOW_MAP_MIN, 'HIGH still casts').toBe(true)
    expect(QUALITY.low.shadowMap > TERRAIN_SHADOW_MAP_MIN, 'LOW does not').toBe(false)
  })

  it('carries the tier’s answer across a rebind', async () => {
    const { terrain, world, view, ground } = await theRig()
    terrain.setTier(QUALITY.low)
    expect(ground().castShadow).toBe(false)
    // A studio commit is a despawn and a respawn: the mesh is thrown away and
    // built again. The tier is not re-applied by anything in between.
    const seq = new LocalSequencer(2)
    seq.submit({ t: 'despawn', id: 1 })
    world.step(seq.drain())
    terrain.update(world)
    expect(view.scene.children.some((c) => (c as THREE.Mesh).isMesh), 'the ground is gone').toBe(false)
    const again = new LocalSequencer(2)
    again.spawn('terrain', [0, 0, 0], qIdent(), 0, TERRAIN as unknown as SpawnParams)
    world.step(again.drain())
    terrain.update(world)
    expect(ground().castShadow, 'still not casting after a rebind').toBe(false)
    terrain.setTier(QUALITY.high)
    expect(ground().castShadow).toBe(true)
  })
})
