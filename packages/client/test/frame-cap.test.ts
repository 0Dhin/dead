// The frame-rate cap (ADR 0043). Pure arithmetic with no GPU in it, which is
// the point of the module: frame pacing is exactly the kind of thing that
// "looks fine" on the machine it was written on and is quietly wrong by 20% on
// the next one, and the only honest way to check it is to feed it a display's
// worth of synthetic vsyncs and count what came out.
//
// The regression this suite exists for is the NAIVE gate — `now - last <
// 1000/cap` — which undershoots on any panel whose refresh is not a multiple of
// the cap. `admits ~60 on a 144 Hz panel` fails at 48 without the tolerance,
// and `does not drift` fails without the by-the-interval advance.
import { afterEach, describe, expect, it } from 'vitest'
import {
  FPS_CAPS,
  FPS_CAP_DEFAULT_INDEX,
  FPS_CAP_LABELS,
  FPS_CAP_SETTING_KEY,
  FrameGate,
  frameCapHz,
} from '../src/frame-cap'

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

/**
 * Run `frames` synthetic vsyncs at `refreshHz` through a gate capped at
 * `capHz`, and report what a player would have seen.
 *
 * `admitted` counts drawn frames; `gaps` are the intervals between them, which
 * is where pacing (as opposed to average rate) shows up.
 */
function run(refreshHz: number, capHz: number, frames: number): { admitted: number[]; gaps: number[] } {
  const gate = new FrameGate()
  gate.setCap(capHz)
  const period = 1000 / refreshHz
  const admitted: number[] = []
  for (let i = 0; i < frames; i++) {
    const now = i * period
    if (gate.admit(now)) admitted.push(now)
  }
  const gaps = admitted.slice(1).map((t, i) => t - admitted[i]!)
  return { admitted, gaps }
}

/** Frames per second actually achieved over a run, measured between the first
 *  and last drawn frame rather than over the wall window — one admitted frame
 *  is zero elapsed time, not an infinite rate. */
function achieved(admitted: number[]): number {
  const span = admitted[admitted.length - 1]! - admitted[0]!
  return span > 0 ? ((admitted.length - 1) * 1000) / span : 0
}

describe('the ladder', () => {
  it('labels every cap, and only says Display for the one that means it', () => {
    // Index-for-index, because the stored value is an INDEX into both.
    expect(FPS_CAP_LABELS).toHaveLength(FPS_CAPS.length)
    for (let i = 0; i < FPS_CAPS.length; i++) {
      const hz = FPS_CAPS[i]!
      expect(FPS_CAP_LABELS[i], `option ${i}`).toBe(hz === 0 ? 'Display' : String(hz))
    }
    // Not "Unlimited": rAF is vsync-locked, so there is no above-refresh mode
    // to offer and a menu promising one would be lying about the platform.
    expect(FPS_CAP_LABELS).not.toContain('Unlimited')
  })

  it('rises, so the row reads as a ladder with the escape hatch last', () => {
    const capped = FPS_CAPS.filter((hz) => hz > 0)
    expect(capped).toEqual([...capped].sort((a, b) => a - b))
    expect(FPS_CAPS[FPS_CAPS.length - 1]).toBe(0)
  })

  it('defaults to 60', () => {
    expect(FPS_CAPS[FPS_CAP_DEFAULT_INDEX]).toBe(60)
  })
})

describe('frameCapHz', () => {
  it('is 60 on a profile that has never chosen', () => {
    // The `readSettingIndex` trap: an ABSENT setting reads as `Number(null)`
    // === 0, which is a valid index — so the hand-rolled version would boot
    // every fresh profile at the FIRST option (30 fps here) and the sidebar
    // would agree with it.
    stubStorage()
    expect(frameCapHz()).toBe(60)
  })

  it('is 60 where there is no storage at all', () => {
    // node, a sandboxed iframe, a locked-down profile. A lost preference must
    // not take the loop down with it.
    expect(frameCapHz()).toBe(60)
  })

  it('reads a remembered pick, including Display', () => {
    stubStorage({ [`schizo.setting.${FPS_CAP_SETTING_KEY}`]: String(FPS_CAPS.indexOf(0)) })
    expect(frameCapHz()).toBe(0)
    stubStorage({ [`schizo.setting.${FPS_CAP_SETTING_KEY}`]: String(FPS_CAPS.indexOf(144)) })
    expect(frameCapHz()).toBe(144)
  })

  it('falls back to 60 on junk rather than throwing at 240 Hz', () => {
    for (const raw of ['', 'sixty', '-1', '99', 'NaN']) {
      stubStorage({ [`schizo.setting.${FPS_CAP_SETTING_KEY}`]: raw })
      expect(frameCapHz(), raw).toBe(60)
    }
  })
})

describe('FrameGate', () => {
  it('admits every callback at Display', () => {
    const { admitted } = run(144, 0, 300)
    expect(admitted).toHaveLength(300)
  })

  it('admits ~60 on a 144 Hz panel — THE REGRESSION', () => {
    // The naive `now - last < 1000/cap` gate scores 48 here: 16.67 ms is first
    // crossed at the third vsync (20.83), so it draws every third frame and
    // the player who asked for 60 silently gets 48.
    const { admitted } = run(144, 60, 1440) // 10 s
    expect(achieved(admitted)).toBeGreaterThan(59)
    expect(achieved(admitted)).toBeLessThan(61)
  })

  it('admits ~60 on a 165 Hz panel, where no cadence divides evenly either', () => {
    const { admitted } = run(165, 60, 1650)
    expect(achieved(admitted)).toBeGreaterThan(59)
    expect(achieved(admitted)).toBeLessThan(61)
  })

  it('hits every cap on every panel to within a frame', () => {
    for (const refresh of [60, 75, 120, 144, 165, 240]) {
      for (const cap of FPS_CAPS) {
        if (cap === 0) continue
        const { admitted } = run(refresh, cap, refresh * 10)
        const want = Math.min(cap, refresh) // a cap above the panel IS the panel
        expect(achieved(admitted), `${refresh} Hz @ ${cap} cap`).toBeGreaterThan(want - 1)
        expect(achieved(admitted), `${refresh} Hz @ ${cap} cap`).toBeLessThan(want + 1)
      }
    }
  })

  it('does not drift over a long run', () => {
    // Ten minutes at 144 Hz. A gate that advances its deadline TO `now` rather
    // than BY the interval loses a fraction of a vsync every frame, and the
    // error is invisible in a one-second test and obvious in this one.
    const { admitted } = run(144, 60, 144 * 600)
    expect(admitted.length).toBeGreaterThanOrEqual(600 * 60 - 2)
    expect(admitted.length).toBeLessThanOrEqual(600 * 60 + 2)
  })

  it('never draws faster than the cap', () => {
    // The gap that matters is the SHORTEST one: a cap that occasionally lets
    // two frames through back-to-back is a cap that occasionally does nothing.
    // One vsync of slack, because a frame may legitimately land that early.
    const { gaps } = run(144, 60, 1440)
    const period = 1000 / 144
    for (const g of gaps) expect(g).toBeGreaterThan(1000 / 60 - period)
  })

  it('paces a cap that DOES divide the refresh perfectly', () => {
    // 72 on 144, if it were on the ladder, is the smooth case — and 60 on 120
    // is the one that is. Every gap identical: this is what the fractional
    // (½ / ⅓ display) options would buy on a panel where 60 does not divide.
    const { gaps } = run(120, 60, 1200)
    for (const g of gaps) expect(g).toBeCloseTo(1000 / 60, 6)
  })

  it('banks no credit across a stall — the tab-switch burst', () => {
    // A hidden tab stops rAF entirely; the first callback back can be seconds
    // late. A pure accumulator would then admit every callback until it had
    // caught up on all the frames it "owed" — a burst of back-to-back draws at
    // the exact moment the loop is already recovering a sim debt (see the
    // refocus glide in createApp).
    const gate = new FrameGate()
    gate.setCap(30)
    let t = 0
    for (let i = 0; i < 600; i++, t += 1000 / 144) gate.admit(t) // warm up
    t += 5000 // five seconds hidden
    expect(gate.admit(t)).toBe(true) // the frame back is drawn at once
    // The debt was 150 frames. A pure accumulator would pay it back over the
    // next 150 callbacks — one second of uncapped drawing at a 30 cap. The
    // cadence has to resume immediately instead, so the second after the stall
    // holds 30, not 150.
    let after = 0
    for (let i = 0; i < 144; i++) {
      t += 1000 / 144
      if (gate.admit(t)) after++
    }
    expect(after).toBeLessThanOrEqual(31)
  })

  it('applies a new cap on the next callback, in both directions', () => {
    // A stale deadline computed against the OLD interval would hold the loop
    // dark for up to a thirtieth of a second on a 30 → 144 pick, which reads
    // as a hitch on the very frame the player is watching for the change.
    const gate = new FrameGate()
    const period = 1000 / 144
    let t = 0
    gate.setCap(30)
    for (let i = 0; i < 300; i++, t += period) gate.admit(t)
    gate.setCap(144)
    let drawn = 0
    for (let i = 0; i < 144; i++, t += period) if (gate.admit(t)) drawn++
    expect(drawn).toBeGreaterThan(140)

    gate.setCap(30)
    drawn = 0
    for (let i = 0; i < 144; i++, t += period) if (gate.admit(t)) drawn++
    expect(drawn).toBeLessThanOrEqual(31)
  })

  it('reports the cap in force, for the panel that has to name it', () => {
    const gate = new FrameGate()
    expect(gate.cap).toBe(0)
    gate.setCap(60)
    expect(gate.cap).toBe(60)
    gate.setCap(0)
    expect(gate.cap).toBe(0)
  })

  it('measures the refresh from the raw callback cadence', () => {
    // Refused callbacks are the cleanest samples there are — they arrive on a
    // vsync and do nothing else — so the estimate does not need a warm-up at
    // Display and does not degrade at a low cap.
    const gate = new FrameGate()
    gate.setCap(30)
    for (let i = 0; i < 300; i++) gate.admit((i * 1000) / 144)
    expect(gate.refreshMs).toBeCloseTo(1000 / 144, 3)
  })

  it('is not fooled by a coalesced callback or a dropped frame', () => {
    // A ~0 ms delta (two callbacks coalesced) would collapse the tolerance to
    // nothing and turn the gate back into the naive version; a 400 ms one (a
    // GC pause) would inflate it until a cap admitted anything.
    const gate = new FrameGate()
    gate.setCap(60)
    let t = 0
    for (let i = 0; i < 200; i++, t += 1000 / 144) gate.admit(t)
    gate.admit(t + 0.01)
    gate.admit(t + 400)
    expect(gate.refreshMs).toBeCloseTo(1000 / 144, 3)
  })

  it('follows a display change rather than pinning to whichever booted first', () => {
    // A laptop moved from a 144 Hz external panel to its own 60 Hz one. The
    // estimate is a running minimum over a window, so it re-widens.
    const gate = new FrameGate()
    gate.setCap(30)
    let t = 0
    for (let i = 0; i < 300; i++, t += 1000 / 144) gate.admit(t)
    expect(gate.refreshMs).toBeCloseTo(1000 / 144, 3)
    for (let i = 0; i < 300; i++, t += 1000 / 60) gate.admit(t)
    expect(gate.refreshMs).toBeCloseTo(1000 / 60, 3)
  })
})
