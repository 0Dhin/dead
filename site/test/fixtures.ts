import type { Registry, SimWorld, V3 } from '@schizo/engine'
import { defs } from '../manifest.sim'

/** Register this world's LIVE content — the relocated fy content tests
 *  (vehicles/trailer/breakable/mass-budget) pin feel numbers of the content
 *  they now live beside, not a frozen copy. */
export function registerAll(registry: Registry): void {
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
}

/** World position of one of an entity's parts — the part-true aim ADR 0069's
 *  re-baselined suites shoot at (selection is geometric; the harness says
 *  which flesh it means). */
export const partPos = (world: SimWorld, id: number, part: string): V3 =>
  world.entities.get(id)!.ctx.part(part).position()
