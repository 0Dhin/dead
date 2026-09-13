import type { BodyCap, Ctx, V3 } from '@schizo/engine'
import { SCOOTER_HALF } from './scooter-fit'

/** A short step beside the deck, measured in the scooter's own orientation. */
export function scooterMountPosition(position: V3, chassis: BodyCap): V3 | null {
  const p = chassis.pointToLocal(position)
  if (Math.abs(p[0]) < .4 || Math.abs(p[0]) > .85 || p[2] < -.3 || p[2] > .4) return null
  if (Math.abs(p[1] - (.875 - SCOOTER_HALF)) > .2) return null
  return p
}

/** Proximity gets first refusal over aimed interactions only beside a scooter. */
export function interactWithNearbyScooter(ctx: Ctx): boolean {
  const p = ctx.part('body').position()
  let nearest: BodyCap | null = null, distance = Infinity
  for (const id of ctx.entityIds('electric-scooter')) {
    const chassis = ctx.body({ entityId: id, part: 'chassis' })
    if (!chassis || chassis.heldByOther()) continue
    const local = scooterMountPosition(p, chassis)
    if (!local) continue
    const squared = local[0] ** 2 + local[2] ** 2
    if (squared >= distance) continue
    // Do not reach through a wall. The scooter itself is an expected hit.
    const end = chassis.pointToWorld([0, local[1], local[2]])
    const d = end.map((v, i) => v - p[i]!) as V3
    const length = Math.sqrt(d[0] ** 2 + d[1] ** 2 + d[2] ** 2)
    const hit = ctx.raycast(p, d.map(v => v / length) as V3, length, { excludeSensors: true })
    if (hit && hit.ref.entityId !== id) continue
    nearest = chassis; distance = squared
  }
  if (!nearest) return false
  ctx.interact(nearest.ref)
  return true
}
