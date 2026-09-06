/**
 * THE RESOLUTION GOVERNOR (ADR 0117) — the properties, not the arithmetic.
 *
 * What is worth pinning here is everything that would make it feel WRONG
 * rather than everything that would make it compute wrong: that a hitch never
 * moves the picture, that it does not oscillate at a boundary, that a capped
 * or unfocused loop cannot fool it, and above all that it can never sharpen
 * past what the tier and the player asked for.
 */
import { describe, expect, it } from 'vitest'
import {
  GOV_UP_FRAMES,
  governorStep,
  mkGovernor,
  RES_DOWN_FRAMES,
  RES_HOLD_MS,
  RES_LADDER,
  RES_SETTLE_FRAMES,
  RES_UP_FRAMES,
  mkResolutionGovernor,
  resolutionGovernorSettle,
  resolutionGovernorStep,
  type ResolutionGovernorState,
  type ResolutionSignals,
} from '../src/render/governor'

const BUDGET = 16.6

const sig = (over: Partial<ResolutionSignals> = {}): ResolutionSignals => ({
  gpuMs: 4,
  frameMs: 16,
  cpuMs: 5,
  budgetMs: BUDGET,
  capped: false,
  focused: true,
  now: 0,
  ...over,
})

/** Run `n` frames, advancing the clock a frame at a time so the hold between
 *  steps is real rather than skipped. Returns the last scale. */
const run = (g: ResolutionGovernorState, n: number, over: Partial<ResolutionSignals>, from = 0): number => {
  let out = 1
  for (let i = 0; i < n; i++) out = resolutionGovernorStep(g, sig({ ...over, now: from + i * BUDGET }))
  return out
}

/** Past the settling window, so a test can measure the thing it is about. */
const settled = (): ResolutionGovernorState => {
  const g = mkResolutionGovernor()
  run(g, RES_SETTLE_FRAMES, { gpuMs: 4 })
  return g
}

describe('the resolution governor', () => {
  it('does nothing at all on a machine that is inside its budget', () => {
    const g = settled()
    expect(run(g, 600, { gpuMs: 4 })).toBe(1)
    expect(g.step).toBe(0)
  })

  it('holds still through a hitch', () => {
    // THE PROPERTY THAT MATTERS MOST. A resolution change is visible where
    // the CPU governor's shed is not, so a single bad frame — a GC pause, a
    // pipeline compile, a wave spawning — must never move the picture.
    const g = settled()
    for (let i = 0; i < RES_UP_FRAMES - 1; i++) resolutionGovernorStep(g, sig({ gpuMs: 40, now: i * BUDGET }))
    expect(RES_LADDER[g.step]).toBe(1)
    // …and a calm frame bleeds the accumulated heat back off.
    run(g, 40, { gpuMs: 4 }, 1e4)
    expect(g.hot).toBe(0)
  })

  it('steps down under sustained overload, one rung at a time', () => {
    const g = settled()
    const first = run(g, RES_UP_FRAMES + 2, { gpuMs: 40 }, 1e4)
    expect(first).toBe(RES_LADDER[1])
    // The hold is what stops a badly-over-budget machine falling to the
    // bottom rung in half a second.
    const immediately = run(g, RES_UP_FRAMES + 2, { gpuMs: 40 }, 1e4 + 100)
    expect(immediately).toBe(RES_LADDER[1])
    const later = run(g, RES_UP_FRAMES + 2, { gpuMs: 40 }, 1e4 + RES_HOLD_MS + 100)
    expect(later).toBe(RES_LADDER[2])
  })

  it('never sharpens past what the tier and the player asked for', () => {
    // It only ever REPAIRS — which is what keeps it from being a second,
    // competing owner of the drawing buffer.
    const g = settled()
    for (let i = 0; i < 5000; i++) {
      const s = resolutionGovernorStep(g, sig({ gpuMs: 0.5, now: i * BUDGET }))
      expect(s).toBeLessThanOrEqual(1)
      expect(s).toBeGreaterThanOrEqual(RES_LADDER[RES_LADDER.length - 1]!)
    }
    expect(g.step).toBe(0)
  })

  it('gives the pixels back when the load passes, slowly', () => {
    const g = settled()
    run(g, RES_UP_FRAMES + 2, { gpuMs: 40 }, 1e4)
    expect(g.step).toBe(1)
    // Not on the first comfortable frame, and not on the hundredth.
    run(g, RES_DOWN_FRAMES - 10, { gpuMs: 3 }, 2e4)
    expect(g.step).toBe(1)
    run(g, 30, { gpuMs: 3 }, 3e4)
    expect(g.step).toBe(0)
  })

  it('does not oscillate at the boundary', () => {
    // A load parked exactly between the two thresholds must settle, not flap.
    const g = settled()
    const between = BUDGET * 0.85
    const seen = new Set<number>()
    for (let i = 0; i < 2000; i++) seen.add(resolutionGovernorStep(g, sig({ gpuMs: between, now: i * BUDGET })))
    expect(seen.size).toBe(1)
  })

  it('leaves a capped loop that is MEETING its cap alone', () => {
    // A frame-rate cap makes the loop refuse callbacks it could have drawn
    // (ADR 0043), so its interval is a statement about the cap rather than
    // about headroom. A loop pacing itself to ~its budget is doing exactly
    // what it was told and must not be read as either overloaded or as
    // having room to spare.
    const g = settled()
    // A 30 cap: 33.3 ms budget, frames arriving at 33 ms. Perfect.
    expect(run(g, 600, { gpuMs: null, frameMs: 33, budgetMs: 33.3, capped: true, cpuMs: 2 }, 1e4)).toBe(1)
  })

  it('still notices a capped loop that cannot MEET its cap', () => {
    // The other half, and the one the first version of this test got wrong by
    // treating "capped" as "unreadable". A 60 cap with frames landing at
    // 33 ms is not idling — it is running at half the rate it was told to,
    // and that is in trouble by any reading.
    const g = settled()
    expect(run(g, RES_UP_FRAMES + 2, { gpuMs: null, frameMs: 33, capped: true, cpuMs: 2 }, 1e4)).toBe(RES_LADDER[1])
    // …and it recovers once it is meeting the cap again, which the 70%
    // `relaxed` threshold could never see: a capped loop idles to ~100% of
    // its budget by construction, so without a separate "meeting it" signal a
    // capped device froze at whatever rung it reached, for the session.
    // Generous on frames: the smoothed cost has to walk down from 33 ms
    // before a single frame counts as relaxed at all, which is ~37 of them,
    // and only then do the 240 comfortable frames start accumulating. That
    // lag is the hysteresis doing its job, not slack in the test.
    run(g, RES_DOWN_FRAMES + 120, { gpuMs: null, frameMs: 16.6, capped: true, cpuMs: 2 }, 3e4)
    expect(g.step).toBe(0)
  })

  it('reads a real GPU time straight through a cap', () => {
    // It measures the frame rather than the gap between frames, so the cap
    // cannot disguise it.
    const h = settled()
    expect(run(h, RES_UP_FRAMES + 2, { gpuMs: 40, capped: true }, 1e4)).toBe(RES_LADDER[1])
  })

  it('does not chase a high-refresh panel the player never asked for', () => {
    // THE BUG THIS CAUGHT. The budget was the panel's own refresh period, so
    // on a 144 Hz display it was 5.94 ms — and a scene at a perfectly healthy
    // 90 fps read as permanently over budget, walked the whole ladder down,
    // and could never recover (recovery needed 4.16 ms). The caller now
    // targets 60 when the player has not picked a rate; this pins the
    // governor's side of that, which is that an 11 ms frame against a 60
    // target is comfortable rather than catastrophic.
    const g = settled()
    expect(run(g, 900, { gpuMs: null, frameMs: 11.1, cpuMs: 3, budgetMs: 15.6 }, 1e4)).toBe(1)
    expect(g.step).toBe(0)
  })

  it('treats a zero reading as a reading, not as "nothing yet"', () => {
    // `costMs === 0` meant both, so a genuine 0 left `relaxed` unconditionally
    // true and the governor would climb out of a rung it had earned.
    const g = mkResolutionGovernor()
    expect(g.seeded).toBe(false)
    run(g, RES_SETTLE_FRAMES + 2, { gpuMs: 0.0 })
    expect(g.seeded).toBe(true)
  })

  it('ignores an unfocused window, and does not forget where it was', () => {
    // Every number is noise while the window is unfocused — but a player who
    // alt-tabs away from a struggling frame should not return to a fresh
    // collapse, so the rung is held rather than reset.
    const g = settled()
    run(g, RES_UP_FRAMES + 2, { gpuMs: 40 }, 1e4)
    const held = RES_LADDER[g.step]
    expect(run(g, 1000, { gpuMs: 99, focused: false }, 2e4)).toBe(held)
    expect(g.step).toBe(1)
  })

  it('blames the GPU only when the CPU is provably clear', () => {
    // The phone path: no `timestamp-query`, so a missed frame is attributed
    // by elimination. If the CPU is anywhere near budget the lateness has an
    // explanation that shedding pixels will not fix, and the right move is to
    // do nothing and leave it to the CPU governor.
    const busy = settled()
    expect(run(busy, 600, { gpuMs: null, frameMs: 33, cpuMs: 14 }, 1e4)).toBe(1)
    const clear = settled()
    expect(run(clear, RES_UP_FRAMES + 2, { gpuMs: null, frameMs: 33, cpuMs: 3 }, 1e4)).toBe(RES_LADDER[1])
  })

  it('holds through the settling window after a boot or a preset change', () => {
    // Pipelines compile on the first frames after a tier switch and those
    // frames are not evidence about anything.
    const g = mkResolutionGovernor()
    expect(run(g, RES_SETTLE_FRAMES - 1, { gpuMs: 99 })).toBe(1)
    const h = settled()
    run(h, RES_UP_FRAMES + 2, { gpuMs: 40 }, 1e4)
    resolutionGovernorSettle(h)
    expect(h.hot).toBe(0)
    expect(run(h, RES_SETTLE_FRAMES - 1, { gpuMs: 99 }, 2e4)).toBe(RES_LADDER[1])
  })

  it('walks the whole ladder and stops at the bottom', () => {
    const g = settled()
    let t = 1e4
    for (let i = 0; i < RES_LADDER.length + 4; i++) {
      run(g, RES_UP_FRAMES + 2, { gpuMs: 200 }, t)
      t += RES_HOLD_MS + 100
    }
    expect(g.step).toBe(RES_LADDER.length - 1)
    expect(RES_LADDER[g.step]).toBe(0.5)
  })
})

describe('the CPU governor releases through hitches', () => {
  it('does not ratchet down for a session on a jittery main thread', () => {
    // THE BUG THIS PINS: measured at shed level 2 on a machine at 36% of its
    // CPU budget. Release needed 240 CONSECUTIVE relaxed frames and a single
    // catch-up frame (any 33 ms hitch — a GC pause, a pipeline compile) reset
    // the count, so on a busy thread the governor went down at boot and never
    // came back. A hitch now costs half a second of progress, not all of it.
    const g = mkGovernor()
    // A burst of catch-up frames at boot: level 2.
    for (let i = 0; i < 2 * GOV_UP_FRAMES + 2; i++) governorStep(g, true, false)
    expect(g.level).toBe(2)
    // Then a session with one 33 ms hitch every 3 seconds — well inside
    // budget the rest of the time. It must recover to level 0.
    for (let i = 0; i < 60 * 30; i++) {
      const hitch = i % 180 === 0
      governorStep(g, hitch, !hitch)
    }
    expect(g.level).toBe(0)
  })

  it('still holds a level under sustained overload', () => {
    const g = mkGovernor()
    for (let i = 0; i < GOV_UP_FRAMES + 1; i++) governorStep(g, true, false)
    expect(g.level).toBe(1)
    // Overloaded two frames in three: no release.
    for (let i = 0; i < 2000; i++) governorStep(g, i % 3 !== 0, i % 3 === 0)
    expect(g.level).toBeGreaterThanOrEqual(1)
  })
})
