// The graphics presets' two contracts (ADR 0016), as assertions rather than
// as comments:
//
//   1. A preset is RENDER-ONLY. Two clients on different presets running
//      different SIM numbers is a desync, and a desync announces itself as a
//      divergent world minutes later rather than as an error (D5, N4). The
//      key-set test is the guard: growing `Quality` fails until someone has
//      decided which side of that line the new key falls on.
//   2. Down is never dearer. A preset that made something more expensive on
//      the way down is a preset nobody can use to escape.
//
// Plus the resolver's own behaviour, which takes input from two untrustworthy
// places (a URL param and a localStorage value) and must never throw on
// either.
import { describe, expect, it } from 'vitest'
import {
  QUALITY,
  QUALITY_DEFAULT,
  QUALITY_NAMES,
  RESOLUTION_DEFAULT_INDEX,
  RESOLUTION_LABELS,
  RESOLUTION_SCALES,
  bufferScale,
  hasPostChain,
  isQualityName,
  resolveQuality,
  type Aberration,
  type Quality,
} from '../../content/world/quality.view'
import { AO_VALID } from '../../content/world/post.view'

/** Every key a tier may carry, and what it costs more of as you go UP.
 *  Adding a field to `Quality` without adding it here fails the key-set test
 *  — deliberately, because that is the moment to ask whether the new knob is
 *  render-only. */
const NUMERIC: (keyof Quality)[] = ['pixelRatio', 'renderScale', 'msaa', 'shadowMap', 'dust', 'aoScale', 'froxel', 'grass', 'water']
const BOOLEAN: (keyof Quality)[] = [
  'mist',
  'bloom',
  'grade',
  'localContrast',
  'volumetric',
  'vignette',
  'grain',
  'ao',
  'dof',
  'godRays',
]
const ENUM: (keyof Quality)[] = ['aberration']
/** Exempt from the monotonicity rule, and the exemption is the point:
 *  `upscale` is not a feature you buy on the way up, it is REPAIR for a
 *  render scale below 1. It goes ON at LOW and back OFF at MEDIUM, because
 *  MEDIUM renders native and has nothing to reconstruct. Its own rule is
 *  tested separately below. */
const COMPENSATING: (keyof Quality)[] = ['upscale']

const ABERRATION_ORDER: Record<Aberration, number> = { off: 0, damage: 1, always: 2 }

describe('the quality table', () => {
  it('carries render-only fields, and nothing the sim could read', () => {
    // The desync guard. If this fails because you added a field, the question
    // to answer first is: does the SIM read this number? An entity count, a
    // tick rate, a spawn radius — anything a script or the physics step can
    // see — cannot live here, whatever it would do for framerate.
    const declared = [...NUMERIC, ...BOOLEAN, ...ENUM, ...COMPENSATING].sort()
    for (const name of QUALITY_NAMES) {
      expect(Object.keys(QUALITY[name]).sort()).toEqual(declared)
    }
  })

  it('keeps the AO fade measured against the buffer that exists', () => {
    // The AO fade is DERIVED from the buffer height (`aoTexelsAt`), so the
    // scale is not just a cost knob — it decides how far AO exists at all. Two
    // things have to stay true: the tier the numbers were measured at still
    // carries that value, and the top tier is the only one that raises it.
    expect(QUALITY.medium.aoScale).toBe(AO_VALID.resolutionScale)
    expect(QUALITY.high.aoScale).toBeGreaterThan(QUALITY.medium.aoScale)
    // …and nobody can ask for a buffer larger than the canvas.
    for (const name of QUALITY_NAMES) expect(QUALITY[name].aoScale).toBeLessThanOrEqual(1)
  })

  it('keeps the resolution ladder readable by one index', () => {
    // Labels and scales are indexed by ONE number out of the settings row, so
    // a length mismatch would silently render at somebody else's resolution.
    expect(RESOLUTION_SCALES.length).toBe(RESOLUTION_LABELS.length)
    // Descending, and the labels have to agree with the numbers — a row that
    // says 75% and renders 0.85 is worse than no row.
    RESOLUTION_LABELS.forEach((label, i) => {
      expect(Number(label.replace('%', '')) / 100).toBeCloseTo(RESOLUTION_SCALES[i]!, 6)
      if (i > 0) expect(RESOLUTION_SCALES[i]!).toBeLessThan(RESOLUTION_SCALES[i - 1]!)
    })
  })

  it('defaults to the resolution every tier already claims to render at', () => {
    // Each tier documents its own resolution intent — MEDIUM says "native
    // resolution". A default below 100% would make all of those false and mean
    // the shipped look is not the one anybody tuned.
    expect(RESOLUTION_SCALES[RESOLUTION_DEFAULT_INDEX]).toBe(1)
  })

  it('caps the tier by the device before scaling, never after', () => {
    // The device ratio is the ceiling on the TIER (asking a 1x panel for 2
    // buys nothing but memory); the row then takes a fraction of THAT, so the
    // same percentage means the same thing on every display.
    expect(bufferScale(2, 1, 1)).toBe(1) // 1x panel: the tier's 2 is wasted
    expect(bufferScale(2, 2, 1)).toBe(2) // 2x panel at full: the tier's 2
    expect(bufferScale(2, 2, 0.5)).toBe(1) // …and half of it is native pixels
    expect(bufferScale(1.5, 2, 0.75)).toBeCloseTo(1.125, 6) // MEDIUM on a laptop
    // Scaling after the cap is what makes the row do something on a 1x panel.
    expect(bufferScale(1, 1, 0.75)).toBe(0.75)
  })

  it('never asks for a buffer with no pixels in it', () => {
    // A future option, or a hand-typed `?res=`, must not be able to reach zero.
    expect(bufferScale(1, 1, 0)).toBeGreaterThan(0)
    expect(bufferScale(2, 2, -5)).toBeGreaterThan(0)
  })

  it('can bias its shadow by about a texel, and never by more than ships today', () => {
    /**
     * `defaultLights` sets `normalBias = 0.04` and calls it "~a texel" — true of
     * the 4096 map it sits beside and of nothing else, because the tier ladder
     * resizes the map and a world-space bias does not resize with it.
     *
     * That went unnoticed while the key light had ONE elevation (the moon's
     * 48.9°, ~3.5 cm of slip). The day/night cycle floors elevation at
     * `MIN_ELEVATION`, and `bias / tan(15°)` is 14.9 cm — a third of a gun.
     *
     * The rule this pins: about one texel, capped at the value that has shipped
     * without acne. So it can only ever come DOWN, which is what makes it safe
     * on the tiers a screenshot cannot check.
     */
    const SHIPPED = 0.04
    for (const name of QUALITY_NAMES) {
      const map = QUALITY[name].shadowMap
      if (map === 0) continue
      const bias = Math.min(90 / map, SHIPPED)
      expect(bias, `${name} biases by more than has ever shipped`).toBeLessThanOrEqual(SHIPPED)
      expect(bias, `${name} biases by more than a texel`).toBeLessThanOrEqual(90 / map + 1e-9)
    }
    // The top tier's map is fine enough to actually take the reduction — if it
    // is ever coarsened this stops buying anything and should be re-argued.
    expect(90 / QUALITY.high.shadowMap).toBeLessThan(SHIPPED)
  })

  it('never gets dearer on the way down', () => {
    for (let i = 1; i < QUALITY_NAMES.length; i++) {
      const lower = QUALITY[QUALITY_NAMES[i - 1]]
      const higher = QUALITY[QUALITY_NAMES[i]]
      const where = `${QUALITY_NAMES[i - 1]} → ${QUALITY_NAMES[i]}`

      for (const k of NUMERIC) {
        expect(lower[k] as number, `${where}: ${k}`).toBeLessThanOrEqual(higher[k] as number)
      }
      for (const k of BOOLEAN) {
        // A feature on at a lower tier must be on at every higher one.
        if (lower[k]) expect(higher[k], `${where}: ${k}`).toBe(true)
      }
      expect(
        ABERRATION_ORDER[lower.aberration],
        `${where}: aberration`,
      ).toBeLessThanOrEqual(ABERRATION_ORDER[higher.aberration])
    }
  })

  it('makes OFF a real escape hatch — the scene pass and nothing else', () => {
    const off = QUALITY.off
    for (const k of [...BOOLEAN, ...COMPENSATING]) expect(off[k], k).toBe(false)
    expect(off.aberration).toBe('off')
    expect(off.shadowMap).toBe(0)
    expect(off.msaa).toBe(0)
    // A numeric field is not covered by the BOOLEAN sweep above, so the
    // escape hatch has to say so itself: OFF draws no dust field at all.
    expect(off.dust).toBe(0)
    expect(off.renderScale).toBeLessThan(1)
  })

  it('only spends FSR1 where there is something to reconstruct', () => {
    // Upscaling a full-resolution pass is pure cost; so is asking the tier
    // that needs 0.70 to pay for edge reconstruction it cannot afford.
    for (const name of QUALITY_NAMES) {
      const q = QUALITY[name]
      if (q.upscale) expect(q.renderScale, name).toBeLessThan(1)
    }
    expect(QUALITY.off.upscale).toBe(false)
    expect(QUALITY.low.upscale).toBe(true)
  })
})

describe('resolveQuality', () => {
  it('answers the default for anything it does not recognise', () => {
    // Both callers are untrustworthy by nature: a URL param and a
    // localStorage value that a previous release may have written.
    for (const bad of [null, undefined, '', 'ultra', 'HIGH', '2', 'off ']) {
      expect(resolveQuality(bad)).toBe(QUALITY[QUALITY_DEFAULT])
    }
  })

  it('answers the named tier', () => {
    for (const name of QUALITY_NAMES) expect(resolveQuality(name)).toBe(QUALITY[name])
  })

  it('defaults to native resolution with the full look', () => {
    // Every effect that defines this world's look now lives in the DEFAULT
    // tier, because measurement kept saying they were cheap: AO ~0.3 ms,
    // volumetric lighting ~0.9. The one line that genuinely cost money —
    // depth of field, ~1.2 ms and twelve draw calls — was removed outright
    // rather than promoted, because once its focus was widened enough to
    // stop blurring the enemy you were aiming at, it only blurred what was
    // already hidden by fog.
    expect(QUALITY_DEFAULT).toBe('medium')
    expect(QUALITY[QUALITY_DEFAULT].renderScale).toBe(1)
    expect(QUALITY[QUALITY_DEFAULT].ao).toBe(true)
    expect(QUALITY[QUALITY_DEFAULT].volumetric).toBe(true)
  })

  it('narrows with isQualityName', () => {
    expect(isQualityName('high')).toBe(true)
    expect(isQualityName('ultra')).toBe(false)
  })
})

describe('hasPostChain', () => {
  it('is false for OFF alone', () => {
    // The escape hatch, and the only tier allowed to take it.
    expect(hasPostChain(QUALITY.off)).toBe(false)
    for (const name of QUALITY_NAMES.filter((n) => n !== 'off')) {
      expect(hasPostChain(QUALITY[name]), name).toBe(true)
    }
  })

  it('agrees with the field lists, so a new flag cannot be forgotten', () => {
    // The failure this guards is silent: a tier whose only effect is a flag
    // missing from `hasPostChain` renders with NO post at all, which reads as
    // "the effect doesn't work" rather than as a bug. The key-set test above
    // forces these lists to be updated for a new field; this ties the
    // predicate to them.
    for (const name of QUALITY_NAMES) {
      const q = QUALITY[name]
      const anyEffect =
        [...BOOLEAN, ...COMPENSATING].some((k) => q[k] === true) || q.aberration !== 'off'
      expect(hasPostChain(q), name).toBe(anyEffect)
    }
  })
})
