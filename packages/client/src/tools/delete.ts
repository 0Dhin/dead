import type { SimWorld, V3 } from '@schizo/engine'
import type { Tool, ToolActions } from './tool'

/**
 * Delete tool: LMB despawns the aimed-at entity. `protectedDefs` (the
 * pawn def, the ground) are refused locally — the hub enforces its own
 * server-side list regardless, this just keeps the tool honest.
 */
export const deleteTool = (protectedDefs: readonly string[]): Tool => ({
  id: 'delete',
  label: 'delete',
  status: () => 'LMB: delete',
  onClick(world: SimWorld, origin: V3, dir: V3, playerId: number, actions: ToolActions): void {
    const hit = world.raycast(origin, dir, 40, playerId)
    if (!hit) return
    const ent = world.entities.get(hit.ref.entityId)
    if (!ent || protectedDefs.includes(ent.defName)) return
    actions.despawn(ent.id)
  },
})
