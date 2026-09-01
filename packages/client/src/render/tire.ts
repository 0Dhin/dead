import * as THREE from 'three'
import type { MeshToonNodeMaterial } from 'three/webgpu'
import { abs, atan, length, mix, normalLocal, positionGeometry, sin, smoothstep, vec3 } from 'three/tsl'
import { makeCelMaterial } from './cel'

/**
 * Procedural tire + rim materials (the schizo ADR-0016 material seam, per-part via
 * `ViewDef.partMaterial`) — reusable render machinery a world composes onto its
 * wheel prims so a tyre reads as a real tyre instead of a plain dark cylinder.
 * Both sit in the same BotW cel art style (built on `makeCelMaterial`, not a
 * fresh lighting model) so wheels match the rest of a vehicle.
 *
 * Everything is derived from the prim's OBJECT-SPACE coords — the wheel cylinder
 * is the shared unit `CylinderGeometry(0.5,0.5,1,24)` (pools.ts), so local Y ∈
 * [-0.5,0.5] is the axle/WIDTH axis and the XZ radius (max 0.5) is the tread
 * circle; the axle-aligning geomRot rides the instance matrix, so these coords
 * are the clean, un-spun cylinder frame. No texture asset: the pattern is pure
 * TSL. `colorNode` REPLACES the per-instance colour, so the wheel part's own
 * colour is irrelevant once a tire/rim material binds (schizo ADR 0016's
 * world-material rule).
 */

/** Linear rgb of a hex as a TSL constant (matches skids.ts's colour convention
 *  — `THREE.Color(hex).rgb` is what a material.color would upload). */
const rgb = (hex: number) => {
  const c = new THREE.Color(hex)
  return vec3(c.r, c.g, c.b)
}

export interface TireLook {
  /** Running-surface rubber colour. */
  tread?: number
  /** Darker side-wall rubber colour. */
  sidewall?: number
  /** Circumferential tread ribs across the width. */
  ribs?: number
}

/** A matte rubber tyre: a two-tone tread↔sidewall split (the biggest tell), soft
 *  circumferential tread ribs, and a faint raised branding ring on the wall. */
export function tireMaterial(look: TireLook = {}): MeshToonNodeMaterial {
  const tread = look.tread ?? 0x17191c
  const sidewall = look.sidewall ?? 0x0c0d0f
  const ribs = look.ribs ?? 6
  const p = positionGeometry
  // Cap faces (|normal.y|→1) are the side-walls; the lateral surface is tread.
  const cap = smoothstep(0.55, 0.85, abs(normalLocal.y))
  // Tread: soft ribs banded across the width (y ∈ [-0.5,0.5]), low-contrast so
  // it reads as rubber tread, not stripes.
  const rib = sin(p.y.mul(Math.PI * ribs * 2))
    .mul(0.5)
    .add(0.5) // 0..1
  const treadCol = rgb(tread).mul(rib.mul(0.18).add(0.82)) // shade 0.82..1.0
  // Side-wall: darker rubber + a subtle lighter branding annulus.
  const rad = length(p.xz).mul(2) // 0..1 out to the tread edge
  const ring = smoothstep(0.6, 0.64, rad).mul(smoothstep(0.76, 0.8, rad).oneMinus())
  const sideCol = mix(rgb(sidewall), rgb(sidewall).mul(1.6), ring)
  const colorNode = mix(treadCol, sideCol, cap)
  return makeCelMaterial({ colorNode, rimStrength: 0.04 }) // matte — rubber shouldn't glint
}

export interface RimLook {
  /** Spoke / alloy-face colour. */
  metal?: number
  /** Bright rim lip + hub colour. */
  chrome?: number
  /** Dark colour showing between the spokes. */
  gap?: number
  /** Spoke count. */
  spokes?: number
}

/** An alloy wheel drawn on the rim disc's face: a bright chrome lip, N spokes
 *  over a dark gap, and a bright hub — all shader-drawn (zero extra bodies). */
export function rimMaterial(look: RimLook = {}): MeshToonNodeMaterial {
  const metal = look.metal ?? 0x9aa2a8
  const chrome = look.chrome ?? 0xd2d9df
  const gap = look.gap ?? 0x23272b
  const spokes = look.spokes ?? 5
  const p = positionGeometry
  const rad = length(p.xz).mul(2) // 0..1
  const ang = atan(p.z, p.x) // -π..π
  const innerHub = smoothstep(0.22, 0.28, rad).oneMinus() // bright hub
  const lip = smoothstep(0.82, 0.88, rad) // chrome rim lip
  const spokeBand = smoothstep(0.28, 0.32, rad).mul(smoothstep(0.78, 0.82, rad).oneMinus())
  const spokeMask = smoothstep(0.15, 0.5, sin(ang.mul(spokes))) // N narrow spokes
  const spoke = spokeBand.mul(spokeMask)
  const colorNode = mix(
    mix(mix(rgb(gap), rgb(metal), spoke), rgb(chrome), lip),
    rgb(chrome).mul(0.92),
    innerHub,
  )
  return makeCelMaterial({ colorNode, rimStrength: 0.1 })
}
