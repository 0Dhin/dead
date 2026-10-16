import { describe, expect, it } from 'vitest'
import type { SpawnSubmitter } from '@schizo/engine'
import { matchHubConfig } from '../hub-config'

/**
 * A MATCH HAS NO ZOMBIES (2026-10-16). The hub seeds sandbox at zero bodies:
 * the map, the kit on the platform, and nobody hostile — no zombie, and no
 * Director to send any later. Asserted on the real hub policy both entries
 * (node + Durable Object) build from, so neither can quietly grow a horde.
 */
describe('the match world', () => {
  it('seeds the ground and no population', () => {
    const defs: string[] = []
    const rec = { spawn: (def: string) => void defs.push(def) } as unknown as SpawnSubmitter
    matchHubConfig({}).bootstrap!(rec)
    expect(defs.length, 'the ground is still placed').toBeGreaterThan(0)
    expect(defs).not.toContain('zombie')
    expect(defs).not.toContain('director')
  })
})
