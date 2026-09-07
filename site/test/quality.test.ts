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
import {
  GRASS_LABELS,
  autoDefaults,
  capForDevice,
} from '../../content/world/quality.view'
// Type-only — the quality table is deliberately three-free and this suite is
// what keeps it that way.
import type { DeviceClass, DeviceProfile, DeviceSignals } from '@schizo/client'

/** Every key a tier may carry, and what it costs more of as you go UP.
 *  Adding a field to `Quality` without adding it here fails the key-set test
 *  — deliberately, because that is the moment to ask whether the new knob is
 *  render-only. */
const NUMERIC: (keyof Quality)[] = ['pixelRatio', 'maxPixels', 'renderScale', 'msaa', 'shadowMap', 'dust', 'aoScale', 'froxel', 'grass', 'water']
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
  'waterReflect',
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

  it('caps the tier by the device AND by its pixel budget, then scales', () => {
    // Three ceilings, smallest wins, and the row's fraction is applied to the
    // winner — so the same percentage means the same thing on every display.
    // A tiny window makes the budget irrelevant and leaves the ratio caps.
    const tier = { pixelRatio: 2, maxPixels: 100 }
    expect(bufferScale(tier, 1, 1000, 1000, 1)).toBe(1) // 1x panel: the tier's 2 is wasted
    expect(bufferScale(tier, 2, 1000, 1000, 1)).toBe(2) // 2x panel at full: the tier's 2
    expect(bufferScale(tier, 2, 1000, 1000, 0.5)).toBe(1) // …and half of it is native pixels
    // Scaling after the cap is what makes the row do something on a 1x panel.
    expect(bufferScale({ pixelRatio: 1, maxPixels: 100 }, 1, 1000, 1000, 0.75)).toBe(0.75)
    // The governor's factor multiplies alongside the row, never instead of it.
    expect(bufferScale(tier, 2, 1000, 1000, 0.5, 0.5)).toBe(0.5)
  })

  it('spends the same number of fragments on every panel', () => {
    // THE POINT OF `maxPixels`. A budget that binds produces the same
    // megapixel count whatever the window's shape or the panel's density —
    // which is what makes a preset comparable between two machines at all.
    const tier = { pixelRatio: 4, maxPixels: 2 }
    for (const [w, h, dpr] of [
      [1920, 1080, 1],
      [2560, 1440, 1],
      [1440, 900, 2],
      [393, 852, 3],
    ] as const) {
      const scale = bufferScale(tier, dpr, w, h, 1)
      expect(((w * scale * h * scale) / 1e6).toFixed(3), `${w}x${h}@${dpr}`).toBe('2.000')
    }
  })

  it('leaves the two commonest desktop cases exactly where they were', () => {
    // The budgets were chosen so the ratio-cap era's behaviour is UNCHANGED
    // where it was already right, and only the cases it handled badly move.
    // 1080p and 1440p at MEDIUM both still render native.
    expect(bufferScale(QUALITY.medium, 1, 1920, 1080, 1)).toBe(1)
    expect(bufferScale(QUALITY.medium, 1, 2560, 1440, 1)).toBe(1)
    // 4K at HIGH still renders native — the tier this preset was written for.
    expect(bufferScale(QUALITY.high, 1, 3840, 2160, 1)).toBe(1)
  })

  it('stops a phone rendering a third of a megapixel at the tier it boots into', () => {
    // THE BUG THAT MOTIVATED THE BUDGET. LOW inherited `pixelRatio: 1` from
    // OFF, so an iPhone (393x852 CSS at DPR 3) drew a 393x852 buffer on a
    // three-megapixel panel. It now draws over a megapixel.
    const iphone = bufferScale(QUALITY.low, 3, 393, 852, 1)
    expect((393 * iphone * 852 * iphone) / 1e6).toBeGreaterThan(1)
    // …and the other half of that tier's budget argument: LOW is what
    // somebody reaches for when they are ALREADY LOSING, so a HiDPI laptop
    // must not be handed a large fill increase along with the meadow and the
    // grade this tier newly turns on. It was +85% at a 2.4 MP budget.
    const mba = bufferScale(QUALITY.low, 2, 1440, 900, 1)
    expect((1440 * mba * 900 * mba) / 1e6).toBeLessThan(1.9)
    // A 1080p desktop should be CHEAPER at LOW than it was, not dearer.
    const desktop = bufferScale(QUALITY.low, 1, 1920, 1080, 1)
    expect((1920 * desktop * 1080 * desktop) / 1e6).toBeLessThan(2.07)
    // …and the other end of the same bug: a 5K panel at 2x is no longer
    // allowed to ask HIGH for fifteen megapixels of depth of field.
    const imac = bufferScale(QUALITY.high, 2, 2560, 1440, 1)
    expect((2560 * imac * 1440 * imac) / 1e6).toBeLessThanOrEqual(QUALITY.high.maxPixels + 1e-6)
  })

  it('never asks for a buffer with no pixels in it', () => {
    // A future option, or a hand-typed `?res=`, must not be able to reach zero.
    const tier = { pixelRatio: 1, maxPixels: 2 }
    expect(bufferScale(tier, 1, 1920, 1080, 0)).toBeGreaterThan(0)
    expect(bufferScale({ pixelRatio: 2, maxPixels: 2 }, 2, 1920, 1080, -5)).toBeGreaterThan(0)
    // …including a window dragged to nothing, which is a real event.
    expect(Number.isFinite(bufferScale(tier, 2, 0, 0, 1))).toBe(true)
    // …and NaN, which the 0.25 floor does NOT catch on its own: `Math.max(
    // 0.25, NaN)` is NaN, and a NaN reaching `setPixelRatio` takes the canvas
    // with it. Every argument comes from a browser API or a stored string, so
    // none of them is trustworthy.
    for (const bad of [
      bufferScale(tier, NaN, 1920, 1080, 1),
      bufferScale(tier, 2, NaN, 1080, 1),
      bufferScale(tier, 2, 1920, NaN, 1),
      bufferScale(tier, 2, 1920, 1080, NaN),
      bufferScale(tier, 2, 1920, 1080, 1, NaN),
      bufferScale({ pixelRatio: NaN, maxPixels: NaN }, 2, 1920, 1080, 1),
    ]) {
      expect(Number.isFinite(bad)).toBe(true)
      expect(bad).toBeGreaterThan(0)
    }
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

// ── WHAT A MACHINE THAT HAS NEVER CHOSEN GETS (ADR 0116) ─────────────────

/** A profile literal, so these cases do not have to import the classifier —
 *  which would pull `three` into a suite whose whole point is that the
 *  quality table is headless. The classifier's own rules are tested in
 *  `packages/client/test/device.test.ts`; what is tested HERE is the table it
 *  feeds. */
const profile = (cls: DeviceClass, gpu: 0 | 1 | 2 | 3, over: Partial<DeviceSignals> = {}): DeviceProfile => ({
  class: cls,
  gpu,
  version: 1,
  forced: false,
  reasons: [],
  signals: {
    handheld: cls === 'phone' || cls === 'tablet',
    shortSideCss: cls === 'phone' ? 393 : 1080,
    dpr: 2,
    cores: 8,
    memoryGB: null,
    uaMobile: null,
    appleMobile: false,
    adapter: null,
    compat: false,
    features: { timestampQuery: true, float32Filterable: true, textureCompression: true },
    limits: { maxTextureDimension2D: null, maxStorageBufferBindingSize: null, maxColorAttachmentBytesPerSample: null },
    reducedMotion: false,
    ...over,
  },
})

const CLASSES: DeviceClass[] = ['phone', 'tablet', 'laptop', 'desktop']
const TIERS = [0, 1, 2, 3] as const

describe('autoDefaults', () => {
  it('answers for every class and tier, and for no profile at all', () => {
    // Total over its inputs, because the caller is a boot path: a headless
    // stub View has no `device` and must still get a sane world.
    for (const c of CLASSES) for (const g of TIERS) expect(isQualityName(autoDefaults(profile(c, g)).gfx)).toBe(true)
    expect(autoDefaults(null).gfx).toBe(QUALITY_DEFAULT)
    expect(autoDefaults(undefined).gfx).toBe(QUALITY_DEFAULT)
  })

  it('agrees with the shipped defaults when nothing is known', () => {
    // The rung under detection. A machine with no profile must get exactly
    // what shipped, or every headless test would be measuring a different
    // world than the one that boots.
    const a = autoDefaults(null)
    expect(a.gfx).toBe(QUALITY_DEFAULT)
    expect(a.resolution).toBe(RESOLUTION_DEFAULT_INDEX)
    expect(GRASS_LABELS[a.grass]).toBe('Full')
  })

  it('never boots a phone above the tier the look was tuned in', () => {
    // Not because a flagship cannot hold HIGH — some can — but because the
    // costs are asymmetric: a wrong guess UP is a stuttering first minute and
    // a wrong guess DOWN is one menu click, and the resolution governor
    // closes the gap from below within seconds either way.
    for (const g of TIERS) {
      const gfx = autoDefaults(profile('phone', g)).gfx
      expect(QUALITY_NAMES.indexOf(gfx), `phone/${g}`).toBeLessThanOrEqual(QUALITY_NAMES.indexOf('medium'))
    }
  })

  it('boots the escape hatch on a GPU that cannot be named', () => {
    // Tier 0 is software, or a compatibility-mode part nobody recognized.
    // Neither is a machine to spend a post stack on.
    for (const c of CLASSES) expect(autoDefaults(profile(c, 0)).gfx, c).toBe('off')
  })

  it('gives a discrete desktop the tier that was written for it', () => {
    expect(autoDefaults(profile('desktop', 3)).gfx).toBe('high')
    expect(autoDefaults(profile('desktop', 3)).resolution).toBe(RESOLUTION_DEFAULT_INDEX)
  })

  it('is monotone in the GPU tier within a class', () => {
    // A better GPU never gets a cheaper pick — the same rule the preset
    // ladder itself lives by, one level up.
    for (const c of CLASSES) {
      for (let g = 1; g < TIERS.length; g++) {
        const lo = autoDefaults(profile(c, TIERS[g - 1]!))
        const hi = autoDefaults(profile(c, TIERS[g]!))
        expect(QUALITY_NAMES.indexOf(hi.gfx), `${c} ${g}`).toBeGreaterThanOrEqual(QUALITY_NAMES.indexOf(lo.gfx))
        expect(hi.grass, `${c} ${g} grass`).toBeGreaterThanOrEqual(lo.grass)
        expect(hi.avatarBudget, `${c} ${g} avatars`).toBeGreaterThanOrEqual(lo.avatarBudget)
        expect(hi.crowdCap, `${c} ${g} crowd`).toBeGreaterThanOrEqual(lo.crowdCap)
      }
    }
  })

  it('keeps every index it hands out inside the row it indexes', () => {
    // These land in `readSettingIndex` as fallbacks, where an out-of-range
    // value would be silently swapped for the shipped default — a bug that
    // would look like detection simply not working.
    for (const c of CLASSES) {
      for (const g of TIERS) {
        const a = autoDefaults(profile(c, g))
        expect(RESOLUTION_LABELS[a.resolution], `${c}/${g}`).toBeDefined()
        expect(GRASS_LABELS[a.grass], `${c}/${g}`).toBeDefined()
        expect(a.horde).toBeGreaterThan(0)
      }
    }
  })
})

describe('capForDevice', () => {
  it('changes nothing on a machine with no limits to speak of', () => {
    for (const name of QUALITY_NAMES) {
      expect(capForDevice(QUALITY[name], profile('desktop', 3))).toEqual(QUALITY[name])
      expect(capForDevice(QUALITY[name], null)).toBe(QUALITY[name])
    }
  })

  it('drops what compatibility mode cannot allocate, and nothing else', () => {
    // Compat is not a slow mode, it is a SMALL one: an MSAA-4 half-float MRT
    // for the AO normals does not run slowly there, it fails to allocate.
    const capped = capForDevice(QUALITY.high, profile('phone', 1, { compat: true }))
    expect(capped.ao).toBe(false)
    expect(capped.msaa).toBe(0)
    expect(capped.froxel).toBe(0)
    expect(capped.dof).toBe(false)
    // The LOOK survives: the tier keeps its grade, its meadow and its water.
    expect(capped.grade).toBe(QUALITY.high.grade)
    expect(capped.grass).toBe(QUALITY.high.grass)
    expect(capped.water).toBe(QUALITY.high.water)
  })

  it('only ever caps down, so the ladder stays monotone under it', () => {
    // The property that lets this be applied blindly to whatever tier is in
    // force: a capped HIGH is still at least a capped MEDIUM, field for field.
    for (const p of [profile('phone', 1, { compat: true }), profile('phone', 2), profile('laptop', 1, { memoryGB: 4 })]) {
      for (const name of QUALITY_NAMES) {
        const c = capForDevice(QUALITY[name], p)
        for (const k of NUMERIC) expect(c[k], `${name}.${String(k)}`).toBeLessThanOrEqual(QUALITY[name][k] as number)
      }
      for (let i = 1; i < QUALITY_NAMES.length; i++) {
        const lo = capForDevice(QUALITY[QUALITY_NAMES[i - 1]!], p)
        const hi = capForDevice(QUALITY[QUALITY_NAMES[i]!], p)
        for (const k of NUMERIC) expect(hi[k] as number, `${QUALITY_NAMES[i]}.${String(k)}`).toBeGreaterThanOrEqual(lo[k] as number)
      }
    }
  })

  it('holds the shadow map and the froxel down on a phone', () => {
    // A 4096 shadow map is 64 MB of depth and the froxel pair another ~30,
    // neither affordable beside a drawing buffer and five skins.
    const capped = capForDevice(QUALITY.high, profile('phone', 2))
    expect(capped.shadowMap).toBeLessThanOrEqual(2048)
    expect(capped.froxel).toBe(0)
    // …and on a memory-poor laptop, which reports what a phone will not.
    expect(capForDevice(QUALITY.high, profile('laptop', 2, { memoryGB: 4 })).shadowMap).toBeLessThanOrEqual(2048)
  })
})
