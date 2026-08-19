import { box, defineEntity, type PartDef, type PrimGeom, type V3 } from '@schizo/engine'

/**
 * EXIT SIGN — a dark housing and a green plate. The glow is view-side
 * (unlit HDR, the wisp rule); this file is just two fixed sensors so a
 * sign never snags a pawn or a truck. Spawn against a wall, yaw to face.
 *
 * All parts fixed. No joints, no onTick.
 */

const FRAME = 0x1a1e1b
const PLATE = 0x3dff7a

const p = (geometry: PrimGeom, pos: V3, color: number): PartDef => ({
  geometry,
  pos,
  fixed: true,
  sensor: true,
  friction: 0.8,
  color,
})

const parts: Record<string, PartDef> = {
  frame: p(box(0.82, 0.32, 0.04), [0, 0, 0], FRAME),
  plate: p(box(0.66, 0.2, 0.03), [0, 0, 0.025], PLATE),
}

export default defineEntity({ parts })
