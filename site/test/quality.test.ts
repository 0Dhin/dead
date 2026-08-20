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
  hasPostChain,
  isQualityName,
  resolveQuality,
  type Aberration,
  type Quality,
} from '../../content/world/quality.view'

/** Every key a tier may carry, and what it costs more of as you go UP.
 *  Adding a field to `Quality` without adding it here fails the key-set test
 *  — deliberately, because that is the moment to ask whether the new knob is
 *  render-only. */
const NUMERIC: (keyof Quality)[] = ['pixelRatio', 'renderScale', 'msaa', 'shadowMap', 'dust']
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
