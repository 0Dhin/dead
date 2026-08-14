import type { Registry } from '@schizo/engine'
import { defs } from '../manifest.sim'

/** Register this world's LIVE content — the relocated fy content tests
 *  (vehicles/trailer/breakable/mass-budget) pin feel numbers of the content
 *  they now live beside, not a frozen copy. */
export function registerAll(registry: Registry): void {
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
}
