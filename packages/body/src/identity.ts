import { colorForClient, type SpawnParams } from '@schizo/engine'

/**
 * Default humanoid identity: a stable per-client look (colors only), riding the
 * existing spawn params so replication is free. This is default HUMANOID
 * appearance policy, not wire protocol — worlds wire it into the hub
 * (`HubConfig.identity`) and client (`PawnOptions.identity`). Imported from
 * `@schizo/body/identity` (engine-only), so an env-neutral world config can
 * supply it without pulling in the client/three barrel.
 */
const PANTS_COLORS = [0x3a4046, 0x4a3b2f, 0x2f4038, 0x3b3050, 0x50392f]
const SKIN_COLORS = [0xd8b08a, 0xb98a62, 0x8a5f42]

/** colors: [shirt, pants, skin, accent] — rig slots 0..3. Shirt + accent read
 *  the engine's peer palette (accent offset +4 into it); pants/skin are the
 *  humanoid extras. */
export function humanoidIdentity(client: number): SpawnParams {
  return {
    colors: [
      colorForClient(client),
      PANTS_COLORS[client % PANTS_COLORS.length],
      SKIN_COLORS[client % SKIN_COLORS.length],
      colorForClient(client + 4),
    ],
  }
}
