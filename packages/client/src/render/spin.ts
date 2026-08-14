import { qRel, type SimWorld } from '@schizo/engine'
import { qTwistY } from './quat'
import type { Views } from '../def'
import type { PrimPools } from './pools'

/**
 * Derived spinners (ViewDef.spin): pose a cosmetic part — the cab steering
 * wheel — by an extra rotation about its own local axis, ratio × the entity's
 * LIVE steering angle. The angle is measured from the replicated steer-hub
 * rotation against the part's own body rotation, so remote trucks' wheels
 * turn too and nothing new rides the wire (the rig/lamps pattern). Render
 * side: plain Math is fine here, this is not the determinism domain.
 */
export class SpinSync {
  frame(world: SimWorld): void {
    for (const ent of world.entities.values()) {
      const spins = this.views[ent.defName]?.spin
      if (!spins) continue
      for (const s of spins) {
        const partId = ent.partIds.get(s.part)
        const hubId = ent.partIds.get(s.hub)
        const part = partId !== undefined ? world.bodies.get(partId) : undefined
        const hub = hubId !== undefined ? world.bodies.get(hubId) : undefined
        if (!part || !hub) continue
        // Steering yaw of the hub in the part's frame — qRel + Y-twist
        // (engine math, shared with wheels.ts). Both quats replicate.
        const yaw = qTwistY(qRel(part.currRot, hub.currRot))
        const half = (yaw * s.ratio) / 2
        const sin = Math.sin(half)
        this.pools.overrideRot(part.id, [s.axis[0] * sin, s.axis[1] * sin, s.axis[2] * sin, Math.cos(half)])
      }
    }
  }

  constructor(
    private pools: PrimPools,
    private views: Views,
  ) {}
}
