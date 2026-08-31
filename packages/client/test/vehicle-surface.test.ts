import { describe, expect, it } from 'vitest'
import type { ParticleEmitter } from '../src/def'
import { dustPolicy } from '../src/render/emitters'
import { skidTint } from '../src/render/skids'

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
