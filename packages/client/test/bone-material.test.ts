import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { PrimPools } from '../src/render/pools'
import { box, qIdent, type BodyRec } from '@schizo/engine'

/**
 * A RIG BONE MAY CARRY THE DEF'S MATERIAL (ADR 0124).
 *
 * It could not, and the gap was invisible from content: `acquireVirtual` took
 * a geom and a colour, so a static skin's bones were ALWAYS the stock cel
 * material however loudly the view declared one. `ViewDef.material` reached
 * parts and nothing else. For most weapons that is a footnote — the collider
 * is the part and the silhouette is a handful of bones nobody lights
 * specially. For the particle axe, whose entire body is 208 bones and whose
 * whole point is that it glows, it was the feature not working.
 *
 * Three promises, and the third is the one that pays for the change being
 * this small:
 *
 *  · a custom bone lands in a DIFFERENT pool from a stock one — otherwise the
 *    material is simply not applied;
 *  · the factory runs ONCE per key however many bones ask, which is what keeps
 *    a 208-dot cloud from compiling 208 materials;
 *  · a bone and a PART sharing one key share ONE pool — the axe's dots and its
 *    hidden collider are one draw call, not two, and that is only true because
 *    the key `rig.ts` builds is deliberately the same string `createApp`
 *    builds for parts.
 */
describe('a rig bone may carry the def’s material', () => {
  const g = box(0.01, 0.01, 0.01)

  it('puts a custom bone in its own pool, and leaves stock bones alone', () => {
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    const mat = new THREE.MeshBasicMaterial()
    pools.acquireVirtual(g, 0xffffff)
    expect(pools.drawCalls(), 'a stock bone did not open a pool').toBe(1)
    pools.acquireVirtual(g, 0xffffff, { key: 'particle-axe', make: () => mat })
    // TWO pools for one geom — which is the whole assertion: a custom bone
    // that landed in the stock pool would be a bone with the stock material,
    // and the count is the only headless way to see that it did not.
    expect(pools.drawCalls(), 'the custom bone joined the stock pool').toBe(2)
    const mats = scene.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh).map((c) => (c as THREE.InstancedMesh).material)
    expect(mats, 'the factory’s material never reached a pool').toContain(mat)
  })

  it('shares ONE pool between a def’s bones and its parts', () => {
    // Only true because `rig.ts` keys bones by the bare def name, exactly as
    // `createApp` keys that def's parts. Two keys would be two pools, two
    // compiles and two draw calls for one weapon — and nothing would look
    // wrong, which is why this is pinned rather than remembered.
    const pools = new PrimPools(new THREE.Scene())
    const custom = { key: 'particle-axe', make: () => new THREE.MeshBasicMaterial() }
    const rec = {
      id: 1, entityId: 1, defName: 'particle-axe', part: 'body',
      geom: g, geomRot: qIdent(), color: 0xffffff,
      fixed: false, dynamic: true, asleep: false, phantom: false, phantomVel: [0, 0, 0],
      mass: 1, massFresh: true, bornEpoch: 0, wokeTick: -1,
      sensor: false, ghosted: false, liquid: false, selfGravity: false,
      localPos: [0, 0, 0], localRot: qIdent(),
      rb: null as never,
      prevPos: [0, 0, 0], prevRot: qIdent(), currPos: [0, 0, 0], currRot: qIdent(),
      errPos: [0, 0, 0], errRot: qIdent(), still: 0, stillWritten: false,
    } as unknown as BodyRec
    pools.add(rec, custom)
    pools.acquireVirtual(g, 0xffffff, custom)
    expect(pools.drawCalls(), 'the weapon costs two draw calls, not one').toBe(1)
  })

  it('builds the material once, however many bones ask for it', () => {
    const pools = new PrimPools(new THREE.Scene())
    let made = 0
    const custom = {
      key: 'particle-axe',
      make: () => {
        made++
        return new THREE.MeshBasicMaterial()
      },
    }
    for (let i = 0; i < 208; i++) pools.acquireVirtual(g, 0xffffff, custom)
    expect(made, 'the cloud compiled a material per dot').toBe(1)
  })
})
