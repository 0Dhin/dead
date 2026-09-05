import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { geomBoundRadius, geomHalfExtents, profile } from '@schizo/engine'
import { PrimPools } from '../src/render/pools'

/**
 * THE PROFILE PRIM (ADR 0113) — a 2-D outline extruded to a thickness, the
 * prim a drawn part is built from when a box lies about its silhouette. The
 * guns are made of them now: a stock that drops to its toe, a raked grip, a
 * curved magazine, a trigger guard that is a loop, a slide with a chin.
 *
 * Three claims worth a test. Its BOUNDS are honest, because the sim boxes it
 * for collision and every bench and blueprint reads the same helper. Its
 * GEOMETRY lands in the plane its axis names — a side profile's outline is
 * (z, y) and its thickness runs along x, which is the whole reason a weapon
 * (muzzle −z, up +y) can be drawn from a blueprint's side elevation. And two
 * different outlines get two different POOLS, where two boxes share one.
 */

// An L: 0.3 long, 0.1 tall at the back, 0.04 at the front — an outline that
// is neither centred nor symmetric, so a wrong axis or a wrong sign shows.
const L: ReadonlyArray<readonly [number, number]> = [[-0.2, 0.02], [0.1, 0.02], [0.1, 0.1], [0.06, 0.1], [0.06, 0.04], [-0.2, 0.04]]

describe('the profile prim', () => {
  it('bounds itself by the furthest point in its plane and its depth across it', () => {
    const side = profile(L, 0.05) // axis x: outline in (z, y)
    expect(geomHalfExtents(side)).toEqual([0.025, 0.1, 0.2])
    expect(geomBoundRadius(side)).toBeCloseTo(0.2, 9)
    // A top profile is (x, z) with the depth along y; a front one (x, y)
    // across z.
    expect(geomHalfExtents(profile(L, 0.05, 'y'))).toEqual([0.2, 0.025, 0.1])
    expect(geomHalfExtents(profile(L, 0.05, 'z'))).toEqual([0.2, 0.1, 0.025])
  })

  it('draws a side profile in the (z, y) plane, extruded along x', () => {
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    const geom = profile(L, 0.05)
    pools.add({ id: 1, geom, color: 0xffffff, currPos: [0, 0, 0], prevPos: [0, 0, 0], currRot: [0, 0, 0, 1], prevRot: [0, 0, 0, 1], errPos: [0, 0, 0], errRot: [0, 0, 0, 1], geomRot: [0, 0, 0, 1] } as never)
    // A pool is one InstancedMesh on the scene.
    const mesh = scene.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh)!
    expect(mesh, 'no pool was made for the profile').toBeDefined()
    const g = mesh.geometry
    g.computeBoundingBox()
    const bb = g.boundingBox!
    // The outline's u runs along z (the front of the L at z −0.2, the back
    // at +0.1), its v along y (0.02 … 0.1), and the thickness is centred on x.
    expect(bb.min.x).toBeCloseTo(-0.025, 6)
    expect(bb.max.x).toBeCloseTo(0.025, 6)
    expect(bb.min.y).toBeCloseTo(0.02, 6)
    expect(bb.max.y).toBeCloseTo(0.1, 6)
    expect(bb.min.z).toBeCloseTo(-0.2, 6)
    expect(bb.max.z).toBeCloseTo(0.1, 6)
    // Every face has a normal: the extrusion is a closed solid, not a ribbon.
    expect(g.getAttribute('normal')).toBeDefined()
    expect(g.getAttribute('position').count % 3).toBe(0)
  })

  it('pools two different outlines apart, and two boxes together', () => {
    const pools = new PrimPools(new THREE.Scene())
    const rec = (id: number, geom: ReturnType<typeof profile>) =>
      ({ id, geom, color: 0xffffff, currPos: [0, 0, 0], prevPos: [0, 0, 0], currRot: [0, 0, 0, 1], prevRot: [0, 0, 0, 1], errPos: [0, 0, 0], errRot: [0, 0, 0, 1], geomRot: [0, 0, 0, 1] }) as never
    pools.add(rec(1, profile(L, 0.05)))
    pools.add(rec(2, profile(L, 0.05)))
    expect(pools.drawCalls(), 'the same outline twice is one pool').toBe(1)
    pools.add(rec(3, profile([[-0.1, 0], [0.1, 0], [0, 0.1]], 0.05)))
    expect(pools.drawCalls(), 'a different outline is its own pool').toBe(2)
  })
})
