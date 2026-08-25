import { describe, expect, it } from 'vitest'
import { formatGold } from '../account/gold'
import { buildRpcPool } from '../account/rpc'

describe('formatGold (Axe ladder)', () => {
  it('never prints raw milligrams', () => {
    expect(formatGold(10)).toBe('0.01 g')
    expect(formatGold(0)).toBe('0 g')
  })

  it('steps g → kg → t', () => {
    expect(formatGold(1500)).toBe('1.5 g')
    expect(formatGold(2_500_000)).toBe('2.5 kg')
    expect(formatGold(1_200_000_000)).toBe('1.2 t')
  })
})

describe('hybrid RPC pool', () => {
  it('puts Helius first when a key is present, then the public nodes', () => {
    const pool = buildRpcPool({ HELIUS_KEY: 'test-key' })
    expect(pool[0]).toContain('mainnet.helius-rpc.com')
    expect(pool[0]).toContain('test-key')
    expect(pool).toContain('https://api.mainnet-beta.solana.com')
    expect(new Set(pool).size).toBe(pool.length)
  })

  it('still has a public pool with no key', () => {
    const pool = buildRpcPool({})
    expect(pool.some((u) => u.includes('helius'))).toBe(false)
    expect(pool.length).toBeGreaterThan(3)
  })
})
