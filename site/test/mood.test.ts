// The mood table and the clock that reads it — pure data and pure arithmetic,
// so all of it runs in node with no GPU anywhere near it. That is the whole
// reason `mood.view.ts` has no `three` in it.
//
// What this CANNOT cover is whether any mood looks good. Headless GPU is
// SwiftShader and lies (C3); six palettes are judged on real hardware or not
// at all. What it CAN cover is that they are self-consistent, that the shipped
// night survived being turned into data, and that the clock never hands the
// world a frame nobody authored.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TICK_RATE } from '@schizo/engine'
import {
  DAY_SECONDS,
  DAY_START_PHASE,
  FOG_NEAR_FRAC,
  MIN_ELEVATION,
  MOODS,
  MOOD_IDS,
  MOOD_LABELS,
  SHIPPED_NIGHT,
  TOD_LABELS,
  TOD_PHASES,
  blankLook,
  blend,
  copyLook,
  dirOf,
  fogFarFor,
  isMoodId,
  lookInto,
  look,
  mixAngle,
  mixHex,
  phaseAt,
  smooth,
  variant,
  type Look,
  type MoodId,
  WAVE_BLOOD_FROM,
  WAVE_MILESTONE,
  waveMood,
  waveSky,
} from '../../content/world/mood.view'
import { POST_REST, REACT_TUNING } from '../../content/world/post.view'
import { VOL_REST } from '../../content/world/volumetric.view'
import { FROX_REST } from '../../content/world/froxel.view'
import { DUST_MOOD_MAX, MOTE_DIM, MOTE_LIT, dustAlloc, dustCount } from '../../content/world/dust.view'
import { QUALITY, QUALITY_NAMES } from '../../content/world/quality.view'

const MAX_TIER_DUST = Math.max(...QUALITY_NAMES.map((n) => QUALITY[n].dust))

const at = (id: MoodId, p: number): Look => lookInto(blankLook(), MOODS[id], p)

/** Every mood swept densely enough to land inside every segment — the set that
 *  any "no frame is ever nonsense" claim has to hold over, not just the stops. */
function everyFrame(): Look[] {
  const out: Look[] = []
  for (const id of MOOD_IDS) for (let i = 0; i < 240; i++) out.push(at(id, i / 240))
  return out
}

describe('the shipped night survived becoming data', () => {
  /**
   * THE LOAD-BEARING TEST IN THIS FILE.
   *
   * `NIGHT` is the look this game shipped with, moved field by field out of
   * three modules' constants. Those constants did not move — they are still
   * each module's resting default — so the two CAN drift, and the drift would
   * be invisible: the game would simply look a little unlike the game. This is
   * the only thing standing between a retune over there and a night over here
   * that nobody chose.
   */
  it('matches the resting values of every module it came from', () => {
    expect(SHIPPED_NIGHT.mistDensity).toBe(POST_REST.mistDensity)
    expect(SHIPPED_NIGHT.mistHeight).toBe(POST_REST.mistHeight)
    expect(SHIPPED_NIGHT.saturation).toBe(POST_REST.saturation)
    expect(SHIPPED_NIGHT.vignette).toBe(POST_REST.vignette)
    expect(SHIPPED_NIGHT.dustDim).toBe(MOTE_DIM)
    expect(SHIPPED_NIGHT.dustLit).toBe(MOTE_LIT)
  })

  it('is the frame a fresh world boots at', () => {
    // `DAY_START_PHASE` exists to put the night stop under frame one. Reorder
    // the table without moving it and a new world opens on an hour this game
    // has never looked like — which is a thing nobody would think to check.
    expect(at('deadlight', phaseAt(0))).toEqual(SHIPPED_NIGHT)
  })

  it('still points the moon where the warehouse throws its shadow', () => {
    // The old palette's `sunDir` was (-50, 70, -35): high, behind, to the
    // left. Elevation and azimuth are that vector in the two numbers a table
    // can blend, and this is the check that the conversion was faithful.
    const d = { x: 0, y: 0, z: 0 }
    dirOf(SHIPPED_NIGHT, d)
    const n = Math.hypot(-50, 70, -35)
    expect(d.x).toBeCloseTo(-50 / n, 3)
    expect(d.y).toBeCloseTo(70 / n, 3)
    expect(d.z).toBeCloseTo(-35 / n, 3)
  })
})

describe('the clock', () => {
  it('starts at the night and comes back round to it', () => {
    expect(phaseAt(0)).toBe(DAY_START_PHASE)
    expect(phaseAt(DAY_SECONDS * TICK_RATE)).toBeCloseTo(DAY_START_PHASE, 6)
  })

  it('travels a quarter turn in a quarter of a day', () => {
    const quarter = (DAY_SECONDS * TICK_RATE) / 4
    expect(phaseAt(quarter)).toBeCloseTo(phaseAt(0) + 0.25, 6)
  })

  it('wraps rather than running off the end', () => {
    for (const t of [0, 1, 999, DAY_SECONDS * TICK_RATE * 37, 1e9]) {
      const p = phaseAt(t)
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThan(1)
    }
  })

  it('freezes a still mood rather than dividing by its zero period', () => {
    expect(phaseAt(1e6, 0)).toBe(DAY_START_PHASE)
    // …and a still mood never consults the clock at all: every phase is the
    // same look, which is what lets `bloodmoon` be a mood and not a branch.
    expect(at('bloodmoon', 0)).toEqual(at('bloodmoon', 0.73))
  })

  it("keeps the Time row's labels and phases indexed by one number", () => {
    expect(TOD_PHASES.length).toBe(TOD_LABELS.length)
    for (const p of TOD_PHASES.slice(1)) {
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThan(1)
    }
    // Index 0 is `Cycle` — the ABSENCE of a pin, never read as a phase. It is
    // negative so a caller that forgets the special case fails visibly instead
    // of quietly pinning midnight.
    expect(TOD_PHASES[0]).toBeLessThan(0)
  })
})

describe('the table', () => {
  it('only ever GROWS, because a stored setting is an index into it', () => {
    // The settings row writes `MOOD_IDS.indexOf(id)` and reads it back with
    // `readSettingIndex` — so inserting a mood in the middle re-points every
    // saved choice in the world by one, silently. Adding `downpour` beside
    // `ashfall` where it belongs by subject turned a stored `bloodmoon` into a
    // rainstorm; it sits last instead. This pins the prefix, which is the only
    // part a saved index can be pointing at.
    expect(MOOD_IDS.slice(0, 6)).toEqual(['deadlight', 'goldenhour', 'bloodmoon', 'ashfall', 'neon', 'blackout'])
  })

  it('offers a label and a mood for every id, in one order', () => {
    expect(MOOD_LABELS.length).toBe(MOOD_IDS.length)
    MOOD_IDS.forEach((id, i) => {
      expect(MOODS[id].id).toBe(id)
      expect(MOODS[id].label).toBe(MOOD_LABELS[i])
      expect(isMoodId(id)).toBe(true)
    })
    expect(isMoodId('sunny')).toBe(false)
  })

  it("sorts every mood's stops, and closes the loop without a stop at 1", () => {
    for (const id of MOOD_IDS) {
      const stops = MOODS[id].stops
      expect(stops.length).toBeGreaterThan(0)
      expect(stops[0]!.at).toBe(0)
      for (let i = 1; i < stops.length; i++) {
        // Strictly ascending: an equal pair is a zero-width segment, which is
        // a divide the blend would have to guess its way out of.
        expect(stops[i]!.at).toBeGreaterThan(stops[i - 1]!.at)
        expect(stops[i]!.at).toBeLessThan(1)
      }
    }
  })

  it('lands exactly on each authored stop', () => {
    // The stops are where a mood was JUDGED. If the blend does not reproduce
    // them exactly, nobody is ever looking at the thing they tuned.
    for (const id of MOOD_IDS) {
      for (const s of MOODS[id].stops) expect(at(id, s.at)).toEqual(s.look)
    }
  })

  it("holds the key light above the shadow box's horizon, everywhere", () => {
    // Below `MIN_ELEVATION` the ±45 m shadow camera cannot hold the shadows a
    // raking light throws, and they clip at the plaza's edge. `blend` lifts
    // rather than clips, so this holds between stops as well as on them.
    for (const l of everyFrame()) expect(l.elevation).toBeGreaterThanOrEqual(MIN_ELEVATION)
  })

  it('never rests darker than the vignette is allowed to go', () => {
    // A mood resting above `VIG_MAX` would have its own authored frame
    // silently darkened by the reaction's clamp — a palette bug wearing a
    // physics hat. `blackout` is the one that gets close on purpose.
    for (const l of everyFrame()) expect(l.vignette).toBeLessThan(REACT_TUNING.vigMax)
  })

  it('keeps every frame inside the ranges the shaders assume', () => {
    for (const l of everyFrame()) {
      for (const w of [l.sunDisc, l.moonDisc, l.moonHuge, l.stars, l.cloudCover]) {
        expect(w).toBeGreaterThanOrEqual(0)
        expect(w).toBeLessThanOrEqual(1)
      }
      // Positive, or the fog inverts and the mote field goes black.
      expect(l.mistDensity).toBeGreaterThan(0)
      expect(l.mistHeight).toBeGreaterThan(0)
      expect(l.mistAerial).toBeGreaterThan(0)
      expect(l.keyI).toBeGreaterThan(0)
      expect(l.fillI).toBeGreaterThan(0)
      expect(l.saturation).toBeGreaterThan(0)
      for (const c of [l.zenith, l.sky, l.horizon, l.ground, l.cloudTint, l.light, l.dustDim, l.dustLit]) {
        expect(Number.isInteger(c)).toBe(true)
        expect(c).toBeGreaterThanOrEqual(0)
        expect(c).toBeLessThanOrEqual(0xffffff)
      }
    }
  })

  it('never asks for more dust than the buffers were allocated for', () => {
    /**
     * THE ONE ASSERTION IN THIS FILE THAT EXISTS BECAUSE OF A BLACK SCREEN.
     *
     * `dustDensity` multiplies the tier's mote count, `instanceCount` is a
     * promise about buffers sized once at construction, and WebGPU answers an
     * over-long instanced draw by rejecting the whole command buffer — so the
     * entire frame vanishes, at a healthy frame rate, with nothing in the
     * picture pointing at dust. Three green gates did not see it, because none
     * of them draws.
     *
     * `dustAlloc` is now sized for `DUST_MOOD_MAX`, and `resize` clamps as a
     * backstop. This is the part that makes authoring past the ceiling a red
     * test rather than a mystery, and it walks BETWEEN stops as well as on
     * them because a blend can peak above both of its ends.
     */
    for (const l of everyFrame()) {
      expect(l.dustDensity).toBeGreaterThan(0)
      expect(l.dustDensity).toBeLessThanOrEqual(DUST_MOOD_MAX)
    }
    // …and the allocation genuinely covers the product, not just the tier.
    expect(dustAlloc()).toBeGreaterThanOrEqual(dustCount(MAX_TIER_DUST * DUST_MOOD_MAX))
  })

  it('lands the shipped night on the fog band it always had', () => {
    // The OFF preset is the only tier that draws a linear band, and it used to
    // be a constant 25 → 150 m that no mood could move — so OFF was the one
    // preset whose AIR was not the mood's. `fogFarFor` derives it from the same
    // aerial haze every other tier uses, and `FOG_FAR_K` is chosen so the night
    // we shipped lands exactly where it did. If that 150 ever moves, the OFF
    // preset quietly stopped matching the rest of the ladder.
    expect(fogFarFor(SHIPPED_NIGHT)).toBeCloseTo(150, 6)
    expect(fogFarFor(SHIPPED_NIGHT) * FOG_NEAR_FRAC).toBeCloseTo(25, 6)
  })

  it('opens the band in clear air and closes it in thick', () => {
    // The point of deriving it: the band has to agree with the mist every other
    // tier is drawing, or OFF shows a different world rather than a cheaper one.
    const noon = fogFarFor(at('deadlight', 0.5))
    const night = fogFarFor(at('deadlight', 0.12))
    const pitch = fogFarFor(at('blackout', 0))
    expect(noon).toBeGreaterThan(night * 3)
    expect(pitch).toBeLessThan(night)
    // …and never so far that the band stops doing anything at all.
    for (const l of everyFrame()) {
      expect(fogFarFor(l)).toBeGreaterThan(50)
      expect(fogFarFor(l)).toBeLessThan(1200)
    }
  })

  it('always has a body in the sky', () => {
    // Some disc is always carrying the luminary's colour. A frame where all
    // three weights fall to zero is a sky with a directional light coming out
    // of nowhere, which reads as a bug rather than as an overcast.
    for (const l of everyFrame()) expect(l.sunDisc + l.moonDisc + l.moonHuge).toBeGreaterThan(0.1)
  })
})

describe('the day, as a day', () => {
  const day = MOODS.deadlight

  it('turns, and so does anything derived from it', () => {
    expect(day.period).toBeGreaterThan(0)
    expect(day.stops.length).toBeGreaterThan(1)
    // `ashfall` is `deadlight` put through `ashen`, so it inherits the clock.
    // The rest are stills. A mood is one or the other and never half.
    for (const id of MOOD_IDS) {
      const m = MOODS[id]
      if (m.period > 0) expect(m.stops.length).toBeGreaterThan(1)
      else expect(m.stops.length).toBe(1)
    }
    expect(MOODS.ashfall.period).toBe(day.period)
    expect(MOODS.ashfall.stops.length).toBe(day.stops.length)
  })

  it('gives every mood a fade, because none of them may be cut to', () => {
    for (const id of MOOD_IDS) {
      expect(MOODS[id].fade).toBeGreaterThan(0)
      // Long enough to read as the world changing rather than as a glitch.
      expect(MOODS[id].fade).toBeGreaterThanOrEqual(1)
    }
    // The one that lands hardest, and the one that settles slowest.
    expect(MOODS.bloodmoon.fade).toBeLessThan(MOODS.ashfall.fade)
  })

  it('is brightest at noon and dimmest in the dead hours', () => {
    const noon = at('deadlight', 0.5)
    const dead = at('deadlight', 0.22)
    const night = at('deadlight', 0.12)
    expect(noon.keyI).toBeGreaterThan(night.keyI * 3)
    expect(dead.keyI).toBeLessThan(night.keyI)
    expect(dead.fillI).toBeLessThan(night.fillI)
  })

  it('puts the stars out by day and back by night', () => {
    expect(at('deadlight', 0.5).stars).toBe(0)
    expect(at('deadlight', 0.35).stars).toBe(0)
    expect(at('deadlight', 0).stars).toBe(1)
    expect(at('deadlight', 0.22).stars).toBe(1)
  })

  it('changes bodies once each way, and never shows two full discs', () => {
    // Sun and moon share a direction, so a frame weighting both fully would
    // draw one disc with a halo twice as wide as either — the handover has to
    // be a crossfade, and this is what says it stayed one.
    for (let i = 0; i < 240; i++) {
      const l = at('deadlight', i / 240)
      expect(Math.min(l.sunDisc, l.moonDisc)).toBeLessThan(0.65)
    }
  })

  it('sweeps the luminary one way round, never doubling back', () => {
    // A monotone azimuth is what makes shadows travel across the plaza instead
    // of shuffling. `mixAngle` takes the short arc, so a table that wraps the
    // wrong way would show up here as a step in the wrong direction.
    let prev = at('deadlight', 0).azimuth
    let travelled = 0
    for (let i = 1; i <= 720; i++) {
      const a = at('deadlight', i / 720).azimuth
      const step = ((a - prev + 540) % 360) - 180
      expect(step).toBeGreaterThanOrEqual(0)
      travelled += step
      prev = a
    }
    // One turn of the clock is one turn of the sky.
    expect(travelled).toBeCloseTo(360, 0)
  })

  it('thickens the air as the light fails', () => {
    // Mist is a night and dawn thing; a noon as foggy as midnight would undo
    // the one legibility the day buys.
    expect(at('deadlight', 0.5).mistDensity).toBeLessThan(at('deadlight', 0).mistDensity)
    expect(at('deadlight', 0.28).mistDensity).toBeGreaterThan(at('deadlight', 0.5).mistDensity)
    // …and the shafts follow it, since a raymarch through thin air is a cost
    // with nothing to show.
    expect(at('deadlight', 0.5).shafts).toBeLessThan(at('deadlight', 0.28).shafts)
  })
})

describe('every field reaches the world', () => {
  /**
   * THE INVERSE OF EVERY OTHER TEST IN THIS FILE, and the one a data-driven
   * look is most prone to.
   *
   * A field added to `Look` and forgotten in `applyLook` does not fail
   * anything. The table still resolves, the blend still blends, the tests still
   * pass — the number simply never reaches a uniform, and the only symptom is
   * that a mood does not look like the person who wrote it expected. It is the
   * same failure `ui-settings.test.ts` guards for a settings key with no
   * consumer, and it is caught the same way: by reading the source, because
   * `environment.view.ts` pulls in three and cannot be imported here.
   *
   * `elevation` and `azimuth` are exempt and named rather than skipped
   * silently — they are consumed as a pair by `dirOf(l, sunPos)`, so they are
   * genuinely applied without either name appearing.
   */
  const VIA_DIROF = ['elevation', 'azimuth']

  it('applies every Look field, or names why not', () => {
    const src = readFileSync(new URL('../../content/world/environment.view.ts', import.meta.url), 'utf8')
    expect(src).toContain('dirOf(l, sunPos)')
    for (const k of Object.keys(blankLook())) {
      if (VIA_DIROF.includes(k)) continue
      expect(src.includes(`l.${k}`), `Look.${k} is never read by applyLook — it is a field nothing applies`).toBe(true)
    }
  })

  it('blends every Look field, or the fade would step it', () => {
    // Same failure one layer down: a field `blend` forgets is a field that
    // JUMPS at every stop boundary and every mood change instead of easing,
    // while every other field around it eases — which reads as a glitch in the
    // one frame it happens and is invisible in a screenshot.
    const src = readFileSync(new URL('../../content/world/mood.view.ts', import.meta.url), 'utf8')
    const body = src.slice(src.indexOf('export function blend('))
    for (const k of Object.keys(blankLook())) {
      expect(body.includes(`out.${k}`), `Look.${k} is never written by blend — it will step, not ease`).toBe(true)
    }
  })
})

describe('weather does not care what time it is', () => {
  /** Every stop `ashfall` reaches, since it is a variant over the whole day. */
  const ashStops = () => MOODS.ashfall.stops.map((st) => st.look)

  it('keeps an ashstorm as thick at noon as at midnight', () => {
    // The failure this replaced: `ashen` never touched `mistDensity` and
    // multiplied `mistAerial` by 1.3, so it inherited the hour's own air. At
    // noon that meant 0.0055 / 0.0024 × 1.3 — you could see 361 m through an
    // ashstorm, against 150 m on a clear night. The clearest weather in the
    // game was the one named after falling ash.
    const far = ashStops().map(fogFarFor)
    for (const d of far) expect(d).toBeLessThan(200)
    // …and it is the same air at every hour, which is the actual claim.
    expect(Math.max(...far) - Math.min(...far)).toBeLessThan(1)
  })

  it('never lets an ashstorm see further than an ordinary night', () => {
    const night = fogFarFor(SHIPPED_NIGHT)
    for (const l of ashStops()) expect(fogFarFor(l)).toBeLessThanOrEqual(night)
  })

  it('gives the overcast dome a gradient, because a flat one reads as a lid', () => {
    // `sky.view.ts`'s own header: "a featureless gradient overhead reads as a
    // ceiling, not a sky". The first ash dragged zenith, sky and horizon all
    // toward one ASH and measured 0.99× from top to bottom — it had rebuilt
    // exactly the failure that file exists to fix. An overcast INVERTS the
    // clear sky's ramp: brightest at the horizon, darkest overhead.
    const lum = (c: number): number =>
      (0.299 * ((c >> 16) & 0xff) + 0.587 * ((c >> 8) & 0xff) + 0.114 * (c & 0xff)) / 255
    for (const l of ashStops()) {
      expect(lum(l.horizon) / Math.max(lum(l.zenith), 1e-4), 'horizon over zenith').toBeGreaterThan(1.5)
    }
  })

  it('actually makes the ash fall', () => {
    // The mood is named for it and nothing in the world moved downward until
    // ADR 0100 — `ashen`'s own comment claimed the doubled dust was "what is
    // falling" while the mote field drifted sideways with an upward bias.
    for (const l of ashStops()) expect(l.fall).toBeGreaterThan(0)
    // …and the CYCLE never does; the only other weather is the rain.
    expect(MOODS.deadlight.stops.every((st) => st.look.fall === 0)).toBe(true)
  })

  it('falls DRY, which is why the pools stopped ringing (ADR 0127)', () => {
    // The bug, as arithmetic. `rainRings` fired on `Look.fall`, and the only
    // mood that had ever fallen was ash — so an ashstorm stippled every lake
    // with expanding circles and the one look that should have rung them did
    // not exist. `wet` is the field that says what is falling.
    for (const l of ashStops()) expect(l.wet, 'ash is not water').toBe(0)
    const rain = MOODS.downpour.stops[0]!.look
    expect(rain.fall, 'a downpour falls').toBeGreaterThan(0)
    expect(rain.wet, '…and is the thing that is wet').toBeGreaterThan(0.5)
    // Exactly one wet look in the file, so "it is raining" is unambiguous.
    const wetLooks = MOOD_IDS.flatMap((id) => MOODS[id].stops).filter((st) => st.look.wet > 0)
    expect(wetLooks.length).toBe(1)
  })

  it('draws rain thin and ash fat, which is what `fallSize` split', () => {
    // `Look.fall`'s own comment named this as the moment to split speed from
    // size: on ash's coupling a 3.2 m/s fall draws every drop at seven times
    // a dust mote, and a downpour reads as a blizzard. The mote's drawn size
    // is `1 + fall · fallSize · FALL_GROW`, so this is the comparison.
    const grown = (l: { fall: number; fallSize: number }): number => 1 + l.fall * l.fallSize
    const rain = MOODS.downpour.stops[0]!.look
    for (const l of ashStops()) {
      expect(grown(rain), 'a raindrop is drawn smaller than a flake of ash').toBeLessThan(grown(l))
    }
    // …and a look with no weather is never scaled at all.
    for (const st of MOODS.deadlight.stops) expect(grown(st.look)).toBe(1)
  })
})

describe('a mood may disagree with the water', () => {
  it('leaves the palette alone wherever a look has no opinion', () => {
    // `waterMix: 0` has to mean "the biome's own water, exactly", the same
    // contract `fogMix` and `fillMix` keep — or every look that never
    // mentions a pool quietly recolours one.
    expect(blankLook().waterMix).toBe(0)
    for (const st of MOODS.deadlight.stops) {
      expect(st.look.waterMix, 'an hour of the day is not an opinion about water').toBe(0)
    }
  })

  it('gives the looks that are NOT a time of day one, and states it', () => {
    // The three the derivation cannot reach (ADR 0127): a red key over a dark
    // olive body still lands olive, and `neon` wants a lake near black so its
    // magenta reads as light lying on the surface rather than as pink water.
    const lum = (c: number): number => 0.2126 * ((c >> 16) & 0xff) + 0.7152 * ((c >> 8) & 0xff) + 0.0722 * (c & 0xff)
    for (const id of ['bloodmoon', 'neon', 'ashfall', 'downpour'] as const) {
      for (const st of MOODS[id].stops) {
        expect(st.look.waterMix, `${id} states what its water is`).toBeGreaterThan(0.2)
        // Never a BRIGHTER water than the sky it sits under: a pool lit past
        // its own dome is the "milk plate" this whole pass exists to end.
        expect(lum(st.look.waterTint), `${id}: the water is not brighter than the sky`).toBeLessThanOrEqual(lum(st.look.sky) + 1)
      }
    }
  })
})

describe('the air may disagree with the sky', () => {
  it('leaves the coupling alone wherever a look has no opinion', () => {
    // `fogMix: 0` has to mean "the horizon, exactly" or every look that never
    // mentions the air quietly changes colour.
    expect(blankLook().fogMix).toBe(0)
  })

  it('gives the warm hours a cool shade and a cool haze', () => {
    // The image golden hour is famous for, and the one the mood was not
    // getting: the derived fill comes off a gold horizon, so the light was
    // warm and the shadows were warm and the picture was one temperature.
    const blue = (c: number): number => (c & 0xff) - ((c >> 16) & 0xff)
    for (const id of ['goldenhour'] as const) {
      const l = MOODS[id].stops[0]!.look
      expect(l.fillMix, `${id} states a shade colour`).toBeGreaterThan(0.2)
      expect(blue(l.fillTint), `${id}'s shade is cooler than its key`).toBeGreaterThan(blue(l.light))
      expect(l.fogMix, `${id} states an air colour`).toBeGreaterThan(0.2)
      expect(blue(l.fogTint), `${id}'s air is cooler than its horizon`).toBeGreaterThan(blue(l.horizon))
    }
  })

  it('never makes the air brighter than the band it takes its colour from', () => {
    // ADR 0123: the ground mist is the horizon leaned toward `fogTint`, and
    // it is lit by the dome, not by the band at its rim — so a tint brighter
    // than the horizon paints the valley as a self-lit plate under the sky.
    // Dawn's was 1.2× its horizon and nightfall's 1.09× when this arrived;
    // both read as a lid from the rim.
    const lum = (c: number): number => 0.2126 * ((c >> 16) & 0xff) + 0.7152 * ((c >> 8) & 0xff) + 0.0722 * (c & 0xff)
    for (const id of MOOD_IDS) {
      for (const st of MOODS[id].stops) {
        const l = st.look
        if (l.fogMix <= 0) continue
        expect(lum(l.fogTint), `${id} @ ${st.at}: fogTint brighter than horizon`).toBeLessThanOrEqual(lum(l.horizon))
      }
    }
  })
})

describe('the base, and what inherits from it', () => {
  it('is the shipped night, in every module that also holds a copy', () => {
    // The same load-bearing argument as `SHIPPED_NIGHT` above, extended to the
    // fields that arrived with the second pass. `BASE` is what a look inherits
    // when it says nothing, so a drift here is a drift in FIVE moods at once.
    const b = blankLook()
    expect(b.mistBanks).toBe(POST_REST.mistBanks)
    expect(b.mistGlow).toBe(POST_REST.mistGlow)
    expect(b.localContrast).toBe(POST_REST.localContrast)
    expect([...b.gradeSlope]).toEqual([...POST_REST.gradeSlope])
    expect([...b.gradeOffset]).toEqual([...POST_REST.gradeOffset])
    expect([...b.gradePower]).toEqual([...POST_REST.gradePower])
    expect(b.shaftDensity).toBe(VOL_REST.density)
    expect(b.shafts).toBe(VOL_REST.intensity)
    expect(b.fogAnisotropy).toBe(FROX_REST.anisotropy)
    // …and the froxel volume's remaining boot values, for the same reason the
    // volumetric's are pinned: they are the shipped night's own numbers, and a
    // second copy that drifts boots the fog as a night nobody authored.
    expect(b.shaftDensity).toBe(FROX_REST.density)
    expect(b.shafts).toBe(FROX_REST.intensity)
    expect(b.mistBanks).toBe(FROX_REST.banks)
    expect(b.mistDensity).toBe(FROX_REST.mistDensity)
    expect(b.mistHeight).toBe(FROX_REST.mistHeight)
    expect(b.mistAerial).toBe(FROX_REST.mistAerial)
    expect(b.horizon).toBe(FROX_REST.horizon)
  })

  it('resolves a partial to a complete look at author time', () => {
    // The whole reason `look()` is safe: nothing downstream ever sees a
    // partial, so the interpolation stays a lerp with no cases in it.
    const l = look({ keyI: 9 })
    expect(l.keyI).toBe(9)
    expect(l.zenith).toBe(blankLook().zenith)
    for (const [k, v] of Object.entries(blankLook())) {
      expect(l[k as keyof Look], `look() left ${k} undefined`).toBeDefined()
      if (k !== 'keyI') expect(l[k as keyof Look]).toEqual(v)
    }
  })

  it("copies the grade tuples rather than sharing BASE's arrays", () => {
    // Shared arrays would mean one stray write retuning every mood that never
    // mentioned the grade — which is five of six.
    const a = look()
    const b = look()
    expect(a.gradeSlope).not.toBe(b.gradeSlope)
    ;(a.gradeSlope as unknown as number[])[0] = 99
    expect(b.gradeSlope[0]).not.toBe(99)
    expect(blankLook().gradeSlope[0]).not.toBe(99)
  })

  it('leaves grain to the tier and takes only a multiplier', () => {
    // A mood may make a grainy tier grainier and may never give grain to a
    // tier that turned it off. `environment.view.ts` multiplies; this pins that
    // the field is shaped for it — and that nobody quietly added an absolute.
    for (const l of everyFrame()) expect(l.grainScale).toBeGreaterThan(0)
    expect(blankLook().grainScale).toBe(1)
    expect('aberration' in blankLook()).toBe(false)
  })
})

describe('derivation', () => {
  it('keeps the clock and the stop positions of what it derives from', () => {
    const src = MOODS.deadlight
    const out = variant(src, { id: 'x', label: 'X' }, () => ({}))
    expect(out.period).toBe(src.period)
    expect(out.stops.map((st) => st.at)).toEqual(src.stops.map((st) => st.at))
  })

  it('applies the patch per stop, and resolves to complete looks', () => {
    const out = variant(MOODS.deadlight, { id: 'x', label: 'X' }, (l) => ({ keyI: l.keyI * 2 }))
    out.stops.forEach((st, i) => {
      expect(st.look.keyI).toBeCloseTo(MOODS.deadlight.stops[i]!.look.keyI * 2, 6)
      // Everything it did NOT name came through untouched.
      expect(st.look.zenith).toBe(MOODS.deadlight.stops[i]!.look.zenith)
    })
  })

  it('produces an ordinary mood — nothing downstream can tell', () => {
    // The property that makes derivation free: `ashfall` is read by exactly the
    // same code path as a hand-authored table.
    const ash = MOODS.ashfall
    expect(at('ashfall', 0.28)).toEqual(ash.stops[3]!.look)
    for (const l of everyFrame()) expect(Number.isFinite(l.keyI)).toBe(true)
  })

  it('makes ashfall a DIFFERENT day, not a tinted one', () => {
    // If a variant only shifted colour it would not be worth the machinery.
    // Ash takes the direction out of the light and puts matter in the air, and
    // it does it at every hour rather than at one.
    for (const at_ of [0, 0.28, 0.5, 0.75]) {
      const ash = at('ashfall', at_)
      const day = at('deadlight', at_)
      expect(ash.keyI).toBeLessThan(day.keyI)
      expect(ash.saturation).toBeLessThanOrEqual(day.saturation)
      expect(ash.dustDensity).toBeGreaterThan(day.dustDensity)
      expect(ash.cloudCover).toBeGreaterThanOrEqual(0.9)
      expect(ash.mistGlow).toBeLessThan(day.mistGlow)
    }
    // …and it is still a DAY: noon is still brighter than midnight.
    expect(at('ashfall', 0.5).keyI).toBeGreaterThan(at('ashfall', 0).keyI)
  })
})

describe('blending', () => {
  it('mixes colours channel-wise in sRGB, with the ends exact', () => {
    expect(mixHex(0x000000, 0xffffff, 0)).toBe(0x000000)
    expect(mixHex(0x000000, 0xffffff, 1)).toBe(0xffffff)
    expect(mixHex(0x000000, 0xffffff, 0.5)).toBe(0x808080)
    // Channels do not bleed into each other — the shift-and-mask is the sort
    // of code where an off-by-one is invisible until a palette goes green.
    expect(mixHex(0xff0000, 0x0000ff, 0.5)).toBe(0x800080)
  })

  it('takes the short arc round the compass', () => {
    expect(mixAngle(10, 50, 0.5)).toBeCloseTo(30, 6)
    // 170 → -170 is +20 across the wrap, not -340 the long way round.
    expect(mixAngle(170, -170, 0.5)).toBeCloseTo(180, 6)
    expect(mixAngle(-170, 170, 0.5)).toBeCloseTo(-180, 6)
  })

  it('keeps `blend` the linear primitive it looks like', () => {
    // The easing is `lookInto`'s, not this function's. Worth pinning, because
    // a smoothstep hidden inside the field-by-field lerp would make every
    // caller's `t` mean something other than what it says.
    // Explicit endpoints: `blankLook()` is a copy of the shipped night now, not
    // a bag of zeros, so a test about 0→1 has to say so.
    const a = { ...blankLook(), keyI: 0 }
    const b = { ...blankLook(), keyI: 1 }
    const out = blankLook()
    expect(blend(out, a, b, 0).keyI).toBe(0)
    expect(blend(out, a, b, 1).keyI).toBe(1)
    expect(blend(out, a, b, 0.25).keyI).toBeCloseTo(0.25, 6)
  })

  it('eases between stops, so a stop is a moment and not a corner', () => {
    // Ten percent into the midnight → night segment. Smoothstep is still
    // nearly flat there, so the value must sit well short of the linear
    // answer; halfway it must land exactly on it.
    const [a, b] = [MOODS.deadlight.stops[0]!, MOODS.deadlight.stops[1]!]
    const span = b.at - a.at
    const linear = (t: number): number => a.look.keyI + (b.look.keyI - a.look.keyI) * t
    expect(at('deadlight', a.at + span * 0.1).keyI).toBeLessThan(linear(0.1))
    expect(at('deadlight', a.at + span * 0.5).keyI).toBeCloseTo(linear(0.5), 6)
    expect(at('deadlight', a.at + span * 0.9).keyI).toBeGreaterThan(linear(0.9))
  })

  it("writes into the caller's look — the frame path allocates nothing", () => {
    const out = blankLook()
    expect(lookInto(out, MOODS.deadlight, 0.4)).toBe(out)
    // …including the grade tuples, which are the only fields that COULD have
    // been replaced with fresh arrays instead of written through.
    const slope = out.gradeSlope
    lookInto(out, MOODS.bloodmoon, 0)
    expect(out.gradeSlope).toBe(slope)
  })

  it('snapshots a look without allocating, for the cross-mood fade', () => {
    const src = at('bloodmoon', 0)
    const out = blankLook()
    const slope = out.gradeSlope
    expect(copyLook(out, src)).toEqual(src)
    expect(out.gradeSlope).toBe(slope)
  })

  it('clamps the fade curve at both ends', () => {
    // The mood fade drives `smooth` with a `t` that can be pushed past 1 by a
    // long frame; overshooting there would take the picture past the mood it
    // is arriving at and back.
    expect(smooth(-1)).toBe(0)
    expect(smooth(0)).toBe(0)
    expect(smooth(1)).toBe(1)
    expect(smooth(2)).toBe(1)
    expect(smooth(0.5)).toBeCloseTo(0.5, 6)
  })
})

/**
 * THE WAVES PICK THE MOOD (ADR 0072). A pure function of the wave number, so
 * it is answerable here rather than only by playing to wave ten.
 */
describe('waveMood', () => {
  it('leaves the ordinary waves alone — the trough is what makes the peak', () => {
    for (const w of [1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14]) {
      expect(waveMood(w), `wave ${w}`).toBeNull()
    }
  })

  it('turns the air on the wave the heavy bodies arrive, and the sky on the supers', () => {
    // Both numbers are quotas in content/creatures/waves.ts, not taste:
    // wave 5 is the first tank + tiny, wave 10 the first super.
    expect(waveMood(WAVE_MILESTONE)).toBe('ashfall')
    expect(waveMood(WAVE_BLOOD_FROM)).toBe('bloodmoon')
  })

  it('keeps escalating past the point the quota table cannot', () => {
    // ADR 0036: "every wave past 17 is the same fight". The sky is the only
    // escalation left, which is why the blood moon recurs.
    for (const w of [15, 20, 25, 100]) expect(waveMood(w)).toBe('bloodmoon')
  })

  it('never names a mood that is not in the table', () => {
    for (let w = 0; w <= 60; w++) {
      const id = waveMood(w)
      if (id !== null) expect(MOOD_IDS).toContain(id)
    }
  })

  it('is total over the number line, so no caller has to pre-check', () => {
    // A sandbox has no Director and a match may hand over a frozen one, so
    // `directorNum` reports 0 — which has to mean "no wave mood", not a throw.
    for (const w of [0, -1, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(waveMood(w), String(w)).toBeNull()
    }
    expect(waveMood(10.5), 'floors rather than misses').toBe('bloodmoon')
  })

  it('only ever asks for moods that stay READABLE to fight in', () => {
    /**
     * The bar is `blackout`, the deliberate floor of the table, which is why
     * it is the one mood a wave never asks for. The measure is key PLUS
     * fill rather than key alone: `ashfall` is a derived CYCLE, so its
     * darkest frame is an ashen midnight, and it survives that hour on flat
     * ambient light exactly the way an overcast day does. Checking only the
     * first stop would have graded a nine-stop mood on its midnight.
     */
    const lit = (id: MoodId): number =>
      Math.min(...MOODS[id].stops.map((s) => s.look.keyI + s.look.fillI))
    const floor = lit('blackout')
    const asked = new Set<MoodId>()
    for (let w = 1; w <= 60; w++) {
      const id = waveMood(w)
      if (id !== null) asked.add(id)
    }
    expect(asked.size, 'the waves ask for something').toBeGreaterThan(0)
    expect(asked.has('blackout'), "the floor is never a wave's doing").toBe(false)
    for (const id of asked) {
      expect(lit(id), `${id} at its darkest`).toBeGreaterThan(floor)
    }
  })
})

/**
 * The edge and the precedence rule — the two decisions most likely to regress
 * and the two a scene cannot test, which is why `waveSky` is pure.
 */
describe('waveSky', () => {
  const CYCLE = false // "the player is on Cycle", i.e. not pinned

  it('paints on the breather OPENING, which is where the wave is named', () => {
    // The Director bumps `wave` at the clear and then holds the pause, so the
    // rising edge is the frame the incoming wave becomes known.
    expect(waveSky(0, 240, 10, CYCLE)).toBe('bloodmoon')
  })

  it('says nothing on the breather closing, or mid-pause, or mid-fight', () => {
    expect(waveSky(240, 0, 10, CYCLE), 'breather ends').toBeUndefined()
    expect(waveSky(240, 239, 10, CYCLE), 'pause ticking down').toBeUndefined()
    expect(waveSky(0, 0, 10, CYCLE), 'fighting').toBeUndefined()
  })

  it('SEEDS on first sight instead of painting — the match bug', () => {
    // A match hands a client the Director frozen at whatever was true when
    // they joined (ADR 0036). Arriving mid-breather on a milestone wave, a
    // cold `prev` of 0 would read as an edge and lock that sky for the
    // session, because it can never fire again.
    expect(waveSky(null, 240, 10, CYCLE)).toBeUndefined()
    expect(waveSky(null, 0, 10, CYCLE)).toBeUndefined()
  })

  it('gives the sky back on an ordinary wave', () => {
    expect(waveSky(0, 240, 11, CYCLE)).toBeNull()
  })

  it('a pinned mood opts out — and the answer is give it back, not leave it', () => {
    // `null` rather than `undefined` matters: a player who pins a mood DURING
    // a wave sky must get their own world at the next edge, not keep the
    // Director's.
    expect(waveSky(0, 240, 10, true)).toBeNull()
    expect(waveSky(0, 240, 5, true)).toBeNull()
  })

  it('walks a whole run without ever painting off an edge', () => {
    // Ten waves of 4 s breather and a fight, one tick at a time.
    let prev: number | null = null
    const painted: Array<{ wave: number; mood: string | null }> = []
    for (let wave = 1; wave <= 20; wave++) {
      for (const pause of [240, 120, 1, 0, 0, 0]) {
        const want = waveSky(prev, pause, wave, CYCLE)
        prev = pause
        if (want !== undefined) painted.push({ wave, mood: want })
      }
    }
    // One decision per wave, on the breather, never twice for one wave — and
    // NINETEEN, not twenty: the very first observation seeds the edge instead
    // of painting off it, so wave 1 passes silently. That is the match guard
    // doing its job on the solo path too.
    expect(painted.length).toBe(19)
    expect(painted.filter((p) => p.mood === 'bloodmoon').map((p) => p.wave)).toEqual([10, 15, 20])
    expect(painted.filter((p) => p.mood === 'ashfall').map((p) => p.wave)).toEqual([5])
  })
})
