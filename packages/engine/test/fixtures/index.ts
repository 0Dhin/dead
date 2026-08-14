import type { EntityDef, Registry } from '@schizo/engine'
import player from './player'
import { ragdoll } from './ragdoll'
import { ground, props } from './props'
import { contraptions } from './contraptions'
import { truck } from './vehicles/truck'

/**
 * FROZEN fy content, copied verbatim for the engine mechanism tests.
 * Deliberately NOT shared with @schizo/body or the example worlds — these
 * defs pin the exact worlds the determinism/authority/seat scenarios were
 * authored against. Do not "improve" or dedupe them against live content;
 * they only change when a test's scenario deliberately changes.
 */
export const entities: Record<string, EntityDef> = {
  player,
  ragdoll,
  ground,
  ...props,
  ...contraptions,
  truck,
}

export function registerAll(registry: Registry): void {
  for (const [name, def] of Object.entries(entities)) registry.register(name, def)
}

export { CAPSULE_HEIGHT, CROUCH_HEIGHT } from './player/tuning'
