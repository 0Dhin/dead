import * as THREE from 'three'
import type { SimWorld } from '@schizo/engine'

/**
 * ?flowdebug — paint the FLOW FIELD's blocked cells (ADR 0013) as flat red
 * squares on the ground: the nav raster exactly as a walker sees it. Answers
 * "why do zombies pile / route there?" by eye — a kerb that wrongly blocks,
 * a doorway the 1 m cells sealed, a building footprint grown a cell wide.
 *
 * ponytail: reads SimWorld's PRIVATE `flowField` through a cast — a debug
 * read-only peek that keeps the engine untouched. If flow.ts internals move,
 * this draws nothing (loud, not silent). Upgrade path: a flowDebugCells()
 * accessor on SimWorld when this earns a real seam.
 */

// flow.ts's exported constants don't reach the client barrel; these mirror
// FLOW_CELL=1 / FLOW_SECTOR=16. If flow.ts changes them, the squares drift
// off the grid — visible, not silent.
const CELL = 1
const SECTOR = 16
/** m — paint blocked cells within this range of the camera. */
const RADIUS = 80
/** Cells the buffer is sized for (~a 40×40 m fully-blocked patch). Cap, not
 *  a goal — a pathological raster clips rather than grows the buffer. */
const MAX_CELLS = 4096
/** Rebuild cadence (frames). The field itself rebuilds every 30 ticks. */
const REBUILD_EVERY = 30

const MATERIAL = new THREE.LineBasicMaterial({ color: 0xff4444 })

/** The private shape we peek at (packages/engine/src/sim/flow.ts). */
interface Sector {
  blocked: Uint8Array
  height?: Float32Array
}
interface FlowFieldPeek {
  sectors: Map<number, Sector>
}

export class FlowDebug {
  enabled = false
  private lines: THREE.LineSegments
  private pos: THREE.BufferAttribute
  private frameNo = 0

  constructor(scene: THREE.Scene) {
    // 4 vertices per cell square, xyxy pairs — see rebuild().
    this.pos = new THREE.BufferAttribute(new Float32Array(MAX_CELLS * 4 * 3), 3)
    this.pos.setUsage(THREE.DynamicDrawUsage)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', this.pos)
    this.lines = new THREE.LineSegments(geo, MATERIAL)
    this.lines.frustumCulled = false
    this.lines.visible = false
    scene.add(this.lines)
  }

  /** Call every frame next to physDebug.frame; free while disabled. */
  frame(world: SimWorld, camX: number, camZ: number): void {
    if (!this.enabled) {
      this.lines.visible = false
      return
    }
    this.lines.visible = true
    if (this.frameNo++ % REBUILD_EVERY !== 0) return
    const ff = (world as unknown as { flowField?: FlowFieldPeek }).flowField
    if (!ff) return
    const a = this.pos.array as Float32Array
    let v = 0
    for (const [key, s] of ff.sectors) {
      // Decode skey = (sx << 16) ^ (sz & 0xffff) back to sector coords.
      const sx = key >> 16
      let sz = key & 0xffff
      if (sz >= 0x8000) sz -= 0x10000
      const centX = (sx * SECTOR + SECTOR / 2) * CELL
      const centZ = (sz * SECTOR + SECTOR / 2) * CELL
      if (Math.abs(centX - camX) > RADIUS + SECTOR || Math.abs(centZ - camZ) > RADIUS + SECTOR) continue
      for (let i = 0; i < SECTOR * SECTOR; i++) {
        if (!s.blocked[i] || v + 12 > a.length) continue
        const cx = sx * SECTOR + (i % SECTOR)
        const cz = sz * SECTOR + Math.floor(i / SECTOR)
        const x0 = cx * CELL
        const x1 = x0 + CELL
        const z0 = cz * CELL
        const z1 = z0 + CELL
        // Hugs the ground under the cell; the walker band starts 0.35 above it.
        // A sector without heights (a planar peek, a test fake) is at 0.
        const y = (s.height?.[i] ?? 0) + 0.06
        a[v++] = x0; a[v++] = y; a[v++] = z0
        a[v++] = x1; a[v++] = y; a[v++] = z0
        a[v++] = x1; a[v++] = y; a[v++] = z0
        a[v++] = x1; a[v++] = y; a[v++] = z1
        a[v++] = x1; a[v++] = y; a[v++] = z1
        a[v++] = x0; a[v++] = y; a[v++] = z1
        a[v++] = x0; a[v++] = y; a[v++] = z1
        a[v++] = x0; a[v++] = y; a[v++] = z0
      }
    }
    this.lines.geometry.setDrawRange(0, v / 3)
    this.pos.needsUpdate = true
  }
}
