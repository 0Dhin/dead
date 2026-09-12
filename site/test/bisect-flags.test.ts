import { describe, expect, it, vi } from 'vitest'
import treeView, { TREES_PARAM, treesDrawn } from '../../content/scenery/tree/view'
import { REFLECT_PARAM, WATER_PARAM, reflectionDrawn, reflectionMode, waterDrawn } from '../../content/world/water.view'

/**
 * THE BISECT FLAGS ARE OVERRIDES, NOT SETTINGS.
 *
 * `?gfx`, `?res`, `?grass` and `?mood` all WRITE THROUGH to the stored profile
 * on purpose, so a sweep's override sticks across the reloads a sweep does.
 * These two must not, and the reason is the whole point of them: they exist to
 * answer one question in one session — "is the water what is costing the
 * frame?" — and a persisted answer is a trap. The tab that ran the experiment
 * would keep running it for every session after, with the pool invisible and
 * nobody remembering why.
 *
 * So this pins the two things a reader has to be able to trust: `off` is the
 * ONLY word that turns a thing off, and asking the question never writes
 * anything down.
 */
describe('the render bisect flags', () => {
  const cases: ReadonlyArray<readonly [string, (s?: string) => boolean, string]> = [
    ['trees', treesDrawn, TREES_PARAM],
    ['water', waterDrawn, WATER_PARAM],
    ['reflect', reflectionDrawn, REFLECT_PARAM],
  ]

  for (const [name, drawn, param] of cases) {
    describe(name, () => {
      it('draws by default, and on anything that is not the word `off`', () => {
        expect(drawn('')).toBe(true)
        expect(drawn('?hitch')).toBe(true)
        expect(drawn(`?${param}=on`)).toBe(true)
        // A typo must not silently remove the thing being measured — an A/B
        // that quietly ran A twice is worse than one that refuses.
        expect(drawn(`?${param}=0`)).toBe(true)
        expect(drawn(`?${param}=false`)).toBe(true)
        expect(drawn(`?${param}`)).toBe(true)
      })

      it('draws nothing for `off`, wherever it sits in the query', () => {
        expect(drawn(`?${param}=off`)).toBe(false)
        expect(drawn(`?hitch&${param}=off`)).toBe(false)
        expect(drawn(`?${param}=off&texlog`)).toBe(false)
      })

      it('is OFF-safe headless, where there is no `location` to read', () => {
        // The model blueprint runs with no browser at all (CLAUDE.md), and the
        // tree's `make` is on that path — reading `location.search` there threw
        // `ReferenceError` and every skin fell back to prims. Caught by the
        // gate, pinned here.
        const prior = Object.getOwnPropertyDescriptor(globalThis, 'location')
        delete (globalThis as { location?: unknown }).location
        try {
          expect(() => drawn()).not.toThrow()
          expect(drawn()).toBe(true)
        } finally {
          if (prior) Object.defineProperty(globalThis, 'location', prior)
        }
      })

      it('never writes the answer down', () => {
        const store = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
        const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
        Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
        try {
          drawn(`?${param}=off`)
          drawn('')
          expect(store.setItem).not.toHaveBeenCalled()
          expect(store.removeItem).not.toHaveBeenCalled()
        } finally {
          if (prior) Object.defineProperty(globalThis, 'localStorage', prior)
          else delete (globalThis as { localStorage?: unknown }).localStorage
        }
      })
    })
  }
})

/**
 * The predicates above are only half the claim. This is the other half: that
 * the flag actually REMOVES the thing. A bisect switch that still draws is
 * worse than no switch, because the frame time it reports is a lie.
 */
describe('?trees=off actually grows nothing', () => {
  const make = (search: string) => {
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { value: { search }, configurable: true })
    try {
      return treeView.model.make({ size: 1, kind: 0, tint: 0.5, seed: 3 })
    } finally {
      if (prior) Object.defineProperty(globalThis, 'location', prior)
      else delete (globalThis as { location?: unknown }).location
    }
  }

  it('grows a tree by default — bark, and something to hang on it', () => {
    const { scene } = make('')
    expect(scene.children.length).toBeGreaterThan(0)
  })

  it('returns an EMPTY scene for ?trees=off, so nothing folds into a batch', () => {
    const { scene } = make(`?${TREES_PARAM}=off`)
    expect(scene.children).toHaveLength(0)
  })

  it('is the same def either way — the tree still exists to collide with', () => {
    // `hideParts: 'all'` is what makes the MODEL stand in for the prims; the
    // flag must not touch it, or an off run would also change the colliders
    // and the A/B would be measuring two things.
    expect(treeView.model.hideParts).toBe('all')
    expect(treesDrawn(`?${TREES_PARAM}=off`)).toBe(false)
  })
})

/**
 * The three flags are INDEPENDENT, and that is the point of having three:
 * `?water=off` answers "is it the water at all", `?reflect=off` splits that
 * answer into the surface's fragment cost and the reflection's whole extra
 * pass. Reading one flag must never move another, or a two-flag run would be
 * measuring something nobody asked for.
 */
describe('the flags do not read each other', () => {
  it('?water=off leaves the reflection flag alone, and the reverse', () => {
    expect(waterDrawn(`?${REFLECT_PARAM}=off`)).toBe(true)
    expect(reflectionDrawn(`?${WATER_PARAM}=off`)).toBe(true)
    expect(treesDrawn(`?${WATER_PARAM}=off&${REFLECT_PARAM}=off`)).toBe(true)
  })

  it('stacks, so a run can turn off two things at once', () => {
    const both = `?${WATER_PARAM}=off&${TREES_PARAM}=off`
    expect(waterDrawn(both)).toBe(false)
    expect(treesDrawn(both)).toBe(false)
  })
})

/**
 * THE REFLECTION FLAG HAS TO WORK IN BOTH DIRECTIONS.
 *
 * `Quality.waterReflect` was retired at HIGH when the planar pass was bisected
 * to a frame stall, so `auto` now means "off" everywhere. That makes `on` the
 * load-bearing half: a feature nobody can switch back on is a feature nobody
 * will fix, and the shape of that stall is still open work (PLAN 2.10).
 */
describe('?reflect is tri-state', () => {
  it('says nothing by default, so the tier decides', () => {
    expect(reflectionMode('')).toBe('auto')
    expect(reflectionMode('?hitch')).toBe('auto')
  })

  it('forces off, and `reflectionDrawn` agrees', () => {
    expect(reflectionMode(`?${REFLECT_PARAM}=off`)).toBe('off')
    expect(reflectionDrawn(`?${REFLECT_PARAM}=off`)).toBe(false)
  })

  it('forces ON, which is the half that keeps the fix reachable', () => {
    expect(reflectionMode(`?${REFLECT_PARAM}=on`)).toBe('on')
    expect(reflectionDrawn(`?${REFLECT_PARAM}=on`)).toBe(true)
  })

  it('treats a typo as `auto` rather than as either answer', () => {
    // Neither direction: a misspelled force must defer to the tier, not
    // silently turn a stalling pass back on.
    expect(reflectionMode(`?${REFLECT_PARAM}=yes`)).toBe('auto')
    expect(reflectionMode(`?${REFLECT_PARAM}=1`)).toBe('auto')
    expect(reflectionMode(`?${REFLECT_PARAM}`)).toBe('auto')
  })
})
