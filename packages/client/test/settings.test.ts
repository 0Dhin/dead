// The settings store behind `SettingSpec` (ADR 0016). Three lines of code and
// its own suite, because the obvious spelling of the read is wrong in a way
// that LOOKS right: `Number(null)` is 0, not NaN, so an absent setting passed
// an `isInteger` guard and resolved to the first option. Both readers — the
// sidebar and the world's own boot path — had it, so they agreed with each
// other and a fresh profile silently booted the cheapest graphics preset.
import { afterEach, describe, expect, it } from 'vitest'
import { readSetting, readSettingIndex, writeSetting } from '../src/ui/hud'

/** A localStorage stand-in — node has none, which is also a case under test. */
function stubStorage(seed: Record<string, string> = {}): void {
  const map = new Map(Object.entries(seed))
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage
})

describe('readSettingIndex', () => {
  it('falls back when NOTHING is stored — the regression', () => {
    stubStorage()
    // The bug: 0 is a valid index, so "absent" became "the first option".
    expect(readSettingIndex('gfx', 4, 2)).toBe(2)
  })

  it('falls back when storage is unavailable entirely', () => {
    // No localStorage at all (node, a sandboxed iframe, a locked-down
    // profile). A lost preference must not take the world down with it.
    expect(readSettingIndex('gfx', 4, 2)).toBe(2)
  })

  it('returns a remembered pick, including the first option', () => {
    stubStorage({ 'schizo.setting.gfx': '0' })
    // …and 0 still has to work when it was genuinely CHOSEN, which is why
    // the fix is a null check and not a truthiness one.
    expect(readSettingIndex('gfx', 4, 2)).toBe(0)
    stubStorage({ 'schizo.setting.gfx': '3' })
    expect(readSettingIndex('gfx', 4, 2)).toBe(3)
  })

  it('refuses junk, empties and out-of-range indices', () => {
    for (const raw of ['', '  ', 'high', '1.5', '-1', '4', 'NaN']) {
      stubStorage({ 'schizo.setting.gfx': raw })
      expect(readSettingIndex('gfx', 4, 2), raw).toBe(2)
    }
  })
})

describe('readSetting / writeSetting', () => {
  it('round-trips under the schizo prefix', () => {
    stubStorage()
    writeSetting('gfx', '3')
    expect(readSetting('gfx')).toBe('3')
    expect((globalThis as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem('schizo.setting.gfx')).toBe('3')
  })

  it('survives storage that throws', () => {
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(() => writeSetting('gfx', '1')).not.toThrow()
    expect(readSetting('gfx')).toBeNull()
  })
})
