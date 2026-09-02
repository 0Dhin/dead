import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { STAMPS, TERRAIN } from '../../content/world/terrain'
import { DIALS, dialLine, stampLine, terrainPlanFor, planIsEmpty } from '../studio/world/terrain-emit'
import { applyTerrain } from '../studio-write'

/**
 * THE TERRAIN'S WRITE-BACK (ADR 0094) — the emitter reproduces the authored
 * file byte for byte, so an unchanged recipe writes nothing, and a plan lands
 * on exactly the lines it names.
 */

const SRC = fileURLToPath(new URL('../../content/world/terrain.ts', import.meta.url))

describe('the terrain emitter', () => {
  it('writes every dial and stamp exactly as the file has it', () => {
    const lines = readFileSync(SRC, 'utf8').split('\n')
    for (const key of DIALS) {
      const line = lines.find((l) => l.startsWith(`  ${key}:`))
      expect(line, `the file has a ${key} line`).toBeDefined()
      expect(dialLine(key, TERRAIN)).toBe(line)
    }
    const stamps = lines.filter((l) => l.startsWith('  { kind:'))
    expect(stamps.length).toBe(STAMPS.length)
    for (const [i, s] of STAMPS.entries()) expect(stampLine(s)).toBe(stamps[i])
  })

  it('an unchanged recipe is an empty plan', () => {
    expect(planIsEmpty(terrainPlanFor(TERRAIN, STAMPS.map((_, i) => i)))).toBe(true)
  })

  it('a plan lands on the lines it names and nothing else', () => {
    const src = readFileSync(SRC, 'utf8')
    const edited = { ...TERRAIN, seed: 11, stamps: [...STAMPS, { kind: 'raise' as const, shape: 'disc' as const, x: 90, z: -40, r: 18, h: 6, skirt: 12 }] }
    const plan = terrainPlanFor(edited, [...STAMPS.map((_, i) => i), null])
    expect(Object.keys(plan.dials)).toEqual(['seed'])
    expect(plan.stamps.append.length).toBe(1)
    const out = applyTerrain(src, plan)
    const before = src.split('\n')
    const after = out.split('\n')
    expect(after.length).toBe(before.length + 1)
    expect(after.filter((l) => l.startsWith('  seed:'))).toEqual(['  seed: 11,'])
    expect(after.filter((l) => l.startsWith('  { kind:')).length).toBe(STAMPS.length + 1)
    // Every other line survives untouched, in order.
    const untouched = (ls: string[]) => ls.filter((l) => !l.startsWith('  seed:') && !l.startsWith('  { kind:'))
    expect(untouched(after)).toEqual(untouched(before))
  })

  it('refuses a stale stamp count', () => {
    const src = readFileSync(SRC, 'utf8')
    const plan = terrainPlanFor(TERRAIN, STAMPS.map((_, i) => i))
    plan.stamps.count = STAMPS.length + 3
    expect(() => applyTerrain(src, plan)).toThrow(/changed underneath/)
  })
})
