import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { SimWorld, V3 } from '@schizo/engine'
import type { ParticleEmitter, SkidMark, Views } from '../src/def'
import { dustPolicy } from '../src/render/emitters'
import { SkidSync, skidTint } from '../src/render/skids'
import type { VehicleFxState } from '../src/render/vehicleFx'

/**
 * Option C's surface policy (schizo ADR 0021) — the pure decision that keys tire marks
 * and dust to what a wheel is driving on. The surface tag rides the per-wheel
 * down-probe (RaycastHit.surface); here we lock the ALLOW-LIST semantics both
 * effects share: a map present ⇒ only its surfaces get the effect (unlisted or
 * untagged ground gets nothing); a map absent ⇒ the effect applies everywhere.
 */

const emitter = (surfaceColors?: Record<string, number>): ParticleEmitter => ({
  wheels: ['wRL'],
  rate: 40,
  life: 1,
  color: 0xdad9d6,
  size: [0.1, 0.8],
  surfaceColors,
  drive: () => 1,
})

describe('dustPolicy (per-surface tire smoke/dust)', () => {
  it('emits everywhere with no surface map (back-compat)', () => {
    expect(dustPolicy(emitter(), 'tarmac')).toEqual({ emit: true })
    expect(dustPolicy(emitter(), undefined)).toEqual({ emit: true })
  })

  it('with a map, emits ONLY on listed surfaces, tinted per surface', () => {
    const em = emitter({ tarmac: 0xdad9d6, dirt: 0xb39a74 })
    expect(dustPolicy(em, 'tarmac')).toEqual({ emit: true, tint: 0xdad9d6 })
    expect(dustPolicy(em, 'dirt')).toEqual({ emit: true, tint: 0xb39a74 })
  })

  it('with a map, an unlisted or untagged surface emits nothing (water / off-map)', () => {
    const em = emitter({ tarmac: 0xdad9d6 })
    expect(dustPolicy(em, 'water')).toEqual({ emit: false })
    expect(dustPolicy(em, undefined)).toEqual({ emit: false }) // airborne / untagged ground
  })
})

describe('skidTint (per-surface mark colour)', () => {
  const RUBBER: [number, number, number] = [0.1, 0.09, 0.08]
  const TARMAC: [number, number, number] = [0.11, 0.1, 0.09]
  const SAND: [number, number, number] = [0.5, 0.44, 0.33]

  it('marks every grounded surface with the base tint when there is no allow-list', () => {
    expect(skidTint(null, RUBBER, 'tarmac')).toBe(RUBBER)
    expect(skidTint(null, RUBBER, undefined)).toBe(RUBBER)
  })

  it('with an allow-list, returns the per-surface tint for listed surfaces', () => {
    const tints = new Map([['tarmac', TARMAC], ['sand', SAND]])
    expect(skidTint(tints, RUBBER, 'tarmac')).toBe(TARMAC)
    expect(skidTint(tints, RUBBER, 'sand')).toBe(SAND)
  })

  it('with an allow-list, an unlisted or untagged surface lays no mark (null)', () => {
    const tints = new Map([['tarmac', TARMAC]])
    expect(skidTint(tints, RUBBER, 'grass')).toBeNull()
    expect(skidTint(tints, RUBBER, undefined)).toBeNull()
  })
})

/**
 * A mark's ring is drawn WHOLE — `count` is the cap, and a faded slot is never
 * compacted out — so "expired" has to mean a collapsed quad and not just an
 * alpha of zero. Left at full size, 255 stale marks under a drifting car go on
 * rasterizing and sampling the tread texture every frame for a result the
 * blend discards. Pinned here because it is invisible in every screenshot: the
 * marks look identical either way, which is the whole point of the fix.
 */
describe('a skid mark that has faded out', () => {
  const SKID: SkidMark = { wheels: ['w'], life: 4, cap: 8, slipThreshold: 5, heatGate: 0.1 }
  const views = { car: { skid: SKID } } as unknown as Views

  const world = {
    entities: new Map([[1, { id: 1, defName: 'car' }]]),
  } as unknown as SimWorld

  /** One wheel, hot and sliding, on the ground at `contact`. */
  const fxAt = (contact: V3 | null): VehicleFxState =>
    new Map([
      [
        1,
        {
          speed: 20,
          wheels: { w: { slip: 12, heat: 1, contact, normal: [0, 1, 0], grounded: contact !== null } },
        },
      ],
    ]) as unknown as VehicleFxState

  /** The scale of instance `i` — the length of the matrix's first column. */
  const scaleOf = (mesh: THREE.InstancedMesh, i: number): number => {
    const e = mesh.instanceMatrix.array as Float32Array
    return Math.hypot(e[i * 16], e[i * 16 + 1], e[i * 16 + 2])
  }

  const meshOf = (scene: THREE.Scene): THREE.InstancedMesh =>
    scene.children.find((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh

  it('collapses its quad rather than sitting there at alpha zero', () => {
    // The tread texture is a canvas (puff.skidTexture) — the same stub
    // `particle-alpha-test.test.ts` uses to build a sprite pool in node.
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
          putImageData: () => {},
        }),
      }),
    })
    const scene = new THREE.Scene()
    const skids = new SkidSync(scene, views, new THREE.PerspectiveCamera())
    // Two grounded frames a segment apart: the first only remembers where the
    // wheel was, the second lays the mark between the two points.
    skids.frame(world, 0.1, fxAt([0, 0, 0]))
    skids.frame(world, 0.1, fxAt([0.5, 0, 0]))
    const mesh = meshOf(scene)
    const alpha = mesh.geometry.getAttribute('aAlpha').array as Float32Array
    expect(scaleOf(mesh, 0), 'a fresh mark is drawn at its laid size').toBeGreaterThan(0)
    expect(alpha[0], 'and at a readable opacity').toBeGreaterThan(0)

    // Airborne now — nothing new is laid — and past the mark's life.
    skids.frame(world, SKID.life! + 1, fxAt(null))
    expect(alpha[0], 'faded out').toBe(0)
    expect(scaleOf(mesh, 0), 'and GONE from the vertex stage, not merely invisible').toBe(0)
    vi.unstubAllGlobals()
  })
})
