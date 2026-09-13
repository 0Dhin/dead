import { box, defineEntity, type PartDef } from '@schizo/engine'
import { COLLISION_BOXES } from './collision-data'

// Fixed snapshot: doors are open; colliders and model use the same origin.
// See docs/decisions/school-preview.md for the integration boundary.
export default defineEntity({ parts: {
  anchor: { geometry: box(0.01, 0.01, 0.01), pos: [0, 0, 0], fixed: true, sensor: true },
} })

// bodyIdOf reserves eight bits per part. Keep each collision entity below 256
// parts so its body IDs cannot alias another entity (including the avatar).
export const collisionEntity = defineEntity({ parts: params => {
  const start = Number(params.chunk ?? 0) * 240
  const parts: Record<string, PartDef> = {}
  for (const [i, [x0, y0, z0, x1, y1, z1]] of COLLISION_BOXES.slice(start, start + 240).entries()) {
    parts['map' + i] = {
      geometry: box(x1 - x0, y1 - y0, z1 - z0),
      pos: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
      fixed: true, friction: 0.8, surface: 'concrete',
    }
  }
  return parts
} })
