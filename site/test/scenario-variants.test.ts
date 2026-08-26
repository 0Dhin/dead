import { describe, expect, it } from 'vitest'
import { SCENARIOS } from '@schizo/stage'
import { WAVE_VARIANTS } from '../../content/creatures/waves'

/**
 * The `zombie variants` scenario stages each creature at the height the game
 * spawns it at — and states those heights as literals, because a package
 * cannot import content (P2, and the dependency runs the other way).
 *
 * So the copy is pinned here instead, at the one level that can see both. A
 * height changed in `waves.ts` and not in the scenario means the studio is
 * showing a body the game does not spawn, which is the exact failure the
 * scenario exists to prevent — a variant judged at the wrong size.
 */
describe('zombie variants scenario', () => {
  const scenario = SCENARIOS.find((s) => s.name === 'zombie variants')

  it('stages every wave variant', () => {
    expect(scenario, 'the scenario itself').toBeDefined()
    const staged = new Set((scenario!.props ?? []).map((p) => p.def))
    for (const v of WAVE_VARIANTS) expect(staged, `${v.defName} is not staged`).toContain(v.defName)
  })

  it('stages each at the height the waves spawn it at', () => {
    for (const p of scenario!.props ?? []) {
      const shipped = WAVE_VARIANTS.find((v) => v.defName === p.def)?.height ?? 1
      // `height` omitted means 1, which is what an absent morph resolves to.
      expect(p.height ?? 1, `${p.def} height`).toBe(shipped)
    }
  })

  it('sits out golden-parity, like every other Creatures scenario', () => {
    // Not decoration: `golden-parity` sweeps SCENARIOS by FILTER, so a new
    // scenario without this flag joins the goldens and re-baselines them.
    expect(scenario!.studioOnly).toBe(true)
  })
})
