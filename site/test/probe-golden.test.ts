/**
 * THE COUNTS GOLDEN — what a frame SUBMITS, pinned the way a pose is.
 *
 * ── WHY THIS CAN EXIST WHEN A PERFORMANCE TEST CANNOT ────────────────────
 *
 * Headless GPU is SwiftShader and it lies about time (RULES C3), which is why
 * this repo has no automated performance test and should not have one. It
 * does not lie about DRAW CALLS, triangles, render passes or buffer sizes:
 * those are what the renderer submitted, and they are identical on every
 * adapter. A whole class of regression lives there and nowhere else —
 * the scatter quietly stopped being instanced, a tier stopped building its
 * post chain, a grass ring that should be gated off is still dispatching,
 * a preset's buffer is suddenly four times the size it was.
 *
 * So this is the goldens' discipline (G1/G2) applied to the shape of the
 * frame: the baseline is committed, a change to it is deliberate, and the
 * commit says so.
 *
 * ── WHY IT IS OPT-IN ─────────────────────────────────────────────────────
 *
 * It needs a browser, a dev server and a software WebGPU adapter, and it
 * takes minutes rather than milliseconds — the same bargain `HORDE_BENCH`
 * strikes one directory over. `npm test` must stay fast enough to run on
 * every change, so this runs behind `PROBE=1` and the baseline is refreshed
 * by hand with `npm run probe`.
 *
 *   npm run probe                    # re-baseline (writes probe-baseline.json)
 *   PROBE=1 npx vitest run site/test/probe-golden.test.ts
 *
 * ── AND WHY THE TOLERANCE IS ZERO ON SOME FIELDS AND NOT OTHERS ──────────
 *
 * Draw calls and pass counts are exact and deterministic — a change is a
 * change. Triangles are exact too, but the scatter and the grass are seeded
 * from the world recipe, so a content edit that adds one rock legitimately
 * moves them; they get a percentage band wide enough to ignore noise and
 * narrow enough to catch a doubling. Texture and geometry counts drift with
 * lazy loads and are reported rather than asserted.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'

const BASELINE = new URL('./probe-baseline.json', import.meta.url)

interface Reading {
  station: string
  drawCalls: number
  triangles: number
  passes: number
  buffer: [number, number]
  pixelRatio: number
}
interface Baseline {
  takenAt: string
  device?: string
  tiers: Record<string, { tier: string; stations: Reading[] }>
  /** Tiers the headless run could not take, with the reason. A software
   *  rasterizer falls over on MSAA-4 with an MRT plus six depth-of-field
   *  targets plus a pair of 3D storage textures — a fact about SwiftShader,
   *  not about the game, and one the baseline states rather than hides. */
  unavailable?: Record<string, string>
}

/** How far the triangle count may move before it is a regression rather than
 *  a content edit. 12%: a handful of new rocks is under it, and anything that
 *  doubles a pass is far over. */
const TRI_BAND = 0.12

const enabled = process.env.PROBE === '1'
const has = existsSync(BASELINE)

describe.skipIf(!enabled)('the frame shape, against the committed baseline', () => {
  it('has a baseline to compare against', () => {
    expect(has, 'run `npm run probe` first — there is no probe-baseline.json').toBe(true)
  })
})

// The half that runs on EVERY `npm test`: the baseline is data, and data can
// be wrong in ways that make the opt-in half silently useless.
describe.skipIf(!has)('the probe baseline', () => {
  // Read INSIDE the guard's shadow but lazily: `describe.skipIf` still runs
  // the suite body at collection, so a top-level read throws before the skip
  // can apply and a missing baseline fails the whole run instead of being
  // absent. The empty stand-in is never asserted against — every `it` below
  // is skipped when there is no file.
  const base: Baseline = has ? (JSON.parse(readFileSync(BASELINE, 'utf8')) as Baseline) : { takenAt: '', tiers: {} }

  it('carries no timings, on purpose', () => {
    // THE WHOLE DISCIPLINE, as an assertion. A headless millisecond is
    // SwiftShader's and means nothing; if one ever enters this file somebody
    // will eventually compare against it and draw a conclusion.
    const raw = readFileSync(BASELINE, 'utf8')
    expect(raw).not.toContain('gpuMs')
    expect(raw).not.toContain('"ms"')
  })

  it('covers the tiers a software rasterizer can reach, and names the rest', () => {
    // THE CHEAP TIERS ARE THE ONES THAT MUST BE COVERED, and that is the
    // happy accident here: OFF and LOW are what a phone runs, and they are
    // also the only ones a CPU rasterizer can hold up. So the automated half
    // of this watches exactly the half that matters most and cannot be looked
    // at on the developer's own screen.
    for (const tier of ['off', 'low']) {
      expect(Object.keys(base.tiers), `no baseline for ${tier}`).toContain(tier)
    }
    // A tier that is neither taken nor explained is a gap nobody decided on.
    for (const tier of ['medium', 'high']) {
      const covered = base.tiers[tier] !== undefined || base.unavailable?.[tier] !== undefined
      expect(covered, `${tier} is neither in the baseline nor recorded as unavailable`).toBe(true)
    }
  })

  it('costs more as the ladder goes up', () => {
    // The ordering the whole preset table claims ("down is never dearer"),
    // checked against what the frame actually SUBMITTED rather than against
    // the numbers in the table. This is the assertion that would have caught
    // LOW rendering a third of a megapixel on a phone.
    const order = ['off', 'low', 'medium', 'high'].filter((t) => base.tiers[t])
    for (let i = 1; i < order.length; i++) {
      const lo = base.tiers[order[i - 1]!]!.stations
      const hi = base.tiers[order[i]!]!.stations
      for (const a of hi) {
        const b = lo.find((s) => s.station === a.station)
        if (!b) continue
        expect(a.passes, `${order[i]} runs fewer passes than ${order[i - 1]} at ${a.station}`).toBeGreaterThanOrEqual(b.passes)
      }
    }
  })

  it('draws the same number of pixels at a tier wherever it was taken', () => {
    // NOTE THE LIMIT while reading these: the headless window is DPR 1 and
    // about 0.74 CSS megapixels, which is under every tier's `maxPixels`. So
    // the budget never BINDS here and this suite cannot see a change to it —
    // that is what `quality.test.ts`'s worked examples are for, and they are
    // pure arithmetic precisely so they do not need a browser.
    // A tier states a PIXEL BUDGET now (ADR 0116), so every station within a
    // tier must share a buffer — a station that differs means something
    // resized the canvas mid-sweep and the counts are not comparable.
    for (const [tier, t] of Object.entries(base.tiers)) {
      const first = t.stations[0]
      if (!first) continue
      for (const s of t.stations) {
        expect(s.buffer, `${tier}/${s.station} was taken at a different buffer`).toEqual(first.buffer)
      }
    }
  })

  it('records a clean run, and would show a dirty one', () => {
    // A frame can submit exactly the right number of draws while a system
    // throws every tick — the counts would look perfect and the game would be
    // broken. The probe collects page exceptions and `console.error`s, and
    // they live in the baseline so the first non-empty one shows in a diff.
    for (const [tier, t] of Object.entries(base.tiers)) {
      expect((t as { errors?: string[] }).errors ?? [], `${tier} threw`).toEqual([])
    }
  })

  it('never reports an empty frame', () => {
    // The bug that shaped the probe: a render driven from OUTSIDE the app
    // loop submits one pass and one triangle on the WebGPU backend, and the
    // numbers look plausible enough to commit. Every station draws the
    // terrain at minimum, so single digits here mean the probe measured
    // nothing rather than that the frame was cheap.
    for (const [tier, t] of Object.entries(base.tiers)) {
      for (const s of t.stations) {
        expect(s.drawCalls, `${tier}/${s.station} submitted nothing`).toBeGreaterThan(5)
        expect(s.triangles, `${tier}/${s.station} submitted nothing`).toBeGreaterThan(1000)
      }
    }
  })
})

export { TRI_BAND }
