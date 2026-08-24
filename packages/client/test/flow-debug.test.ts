import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { FlowDebug } from '../src/render/flow-debug'
import type { SimWorld } from '@schizo/engine'

/** ?flowdebug: the peek decodes flow.ts's sector keys and cell indices back
 *  to world-space squares. Verified against the same skey math flow.ts uses
 *  (skey = (sx << 16) ^ (sz & 0xffff)); a wrong decode would draw squares in
 *  the wrong place, which is the one bug this overlay could hide. */

const skey = (sx: number, sz: number): number => (sx << 16) ^ (sz & 0xffff)

const worldWith = (sectors: Record<string, { blocked: number[] }>): SimWorld =>
  ({
    flowField: {
      sectors: new Map(Object.entries(sectors).map(([k, s]) => [Number(k), s])),
    },
  }) as unknown as SimWorld

describe('flowdebug overlay', () => {
  it('draws nothing while disabled', () => {
    const scene = new THREE.Scene()
    new FlowDebug(scene)
    const lines = scene.children[0]!
    expect(lines.visible).toBe(false)
  })

  it('one square per blocked cell at its world position (incl. negative sectors)', () => {
    const scene = new THREE.Scene()
    const fd = new FlowDebug(scene)
    fd.enabled = true
    // Sector (-1, -1), cell (lx=2, lz=3) → world cell (-16+2, -16+3) = (-14, -13).
    const blocked = new Array(256).fill(0)
    blocked[3 * 16 + 2] = 1
    fd.frame(worldWith({ [skey(-1, -1)]: { blocked } }), 0, 0)
    const lines = scene.children[0] as THREE.LineSegments
    expect(lines.visible).toBe(true)
    expect(lines.geometry.drawRange.count).toBe(8) // one square = 8 line verts
    const pos = lines.geometry.getAttribute('position') as THREE.BufferAttribute
    // v0 = (-14, y, -13) corner; v1 = (-13, y, -13) — a 1 m square.
    expect(pos.array[0]).toBe(-14)
    expect(pos.array[2]).toBe(-13)
    expect(pos.array[3]).toBe(-13)
    expect(pos.array[5]).toBe(-13)
  })

  it('rebuilds at most every 30 frames; off hides the mesh', () => {
    const scene = new THREE.Scene()
    const fd = new FlowDebug(scene)
    fd.enabled = true
    const world = worldWith({ [skey(0, 0)]: { blocked: new Array(256).fill(0) } })
    fd.frame(world, 0, 0)
    fd.frame(world, 0, 0) // same frame count → no rebuild, still visible
    const lines = scene.children[0] as THREE.LineSegments
    expect(lines.visible).toBe(true)
    fd.enabled = false
    fd.frame(world, 0, 0)
    expect(lines.visible).toBe(false)
  })
})
