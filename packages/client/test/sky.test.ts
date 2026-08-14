// The sky resolver's contract (schizo ADR 0017): defaults fill, explicit values
// win, and the DERIVED COUPLINGS hold — fog color = horizon, hemisphere
// fill from the palette, one normalized sun direction. Plus a build smoke
// test: makeSky's uniforms are the live handles its resolved data seeded
// (node construction is pure JS; no GPU until a renderer compiles it).
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeSky, resolveSky } from '../src/render/sky'

describe('resolveSky', () => {
  it('fills the stock palette and derives the couplings', () => {
    const r = resolveSky()
    expect(r.fogColor.getHex()).toBe(r.horizon.getHex())
    expect(r.hemiGround.getHex()).toBe(r.ground.getHex())
    expect(r.hemiSky.getHex()).toBe(r.horizon.clone().lerp(r.zenith, 0.25).getHex())
    expect(r.sunDir.length()).toBeCloseTo(1)
  })

  it('keeps fog glued to an overridden horizon', () => {
    const r = resolveSky({ horizon: 0xffc890 })
    expect(r.fogColor.getHex()).toBe(0xffc890)
    expect(r.hemiSky.getHex()).toBe(
      new THREE.Color(0xffc890).lerp(r.zenith, 0.25).getHex(),
    )
  })

  it('normalizes sunDir without mutating the palette vector', () => {
    const dir = new THREE.Vector3(70, 55, 30)
    const r = resolveSky({ sunDir: dir })
    expect(r.sunDir.length()).toBeCloseTo(1)
    expect(dir.x).toBe(70) // caller's vector untouched
  })

  it('lets explicit values win over defaults', () => {
    const r = resolveSky({ cloudCover: 0.9, windSpeed: 3, sunSize: 4, fogFar: 900 })
    expect(r.cloudCover).toBe(0.9)
    expect(r.windSpeed).toBe(3)
    expect(r.sunSize).toBe(4)
    expect(r.fogFar).toBe(900)
  })
})

describe('makeSky', () => {
  it('builds a node with live uniforms seeded from the resolved palette', () => {
    const sky = makeSky({ cloudCover: 0.7, horizon: 0xddeeff })
    expect(sky.node).toBeTruthy()
    expect(sky.uniforms.cloudCover.value).toBe(0.7)
    expect(sky.uniforms.horizon.value.getHex()).toBe(0xddeeff)
    expect(sky.uniforms.sunDir.value.length()).toBeCloseTo(1)
    // The uniforms are clones — mutating them must not touch resolved
    // (resolved is the record of what was asked for).
    sky.uniforms.horizon.value.setHex(0x000000)
    expect(sky.resolved.horizon.getHex()).toBe(0xddeeff)
  })
})
