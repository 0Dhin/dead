import { describe, expect, it } from 'vitest'
import { Rumble, screenVibrate, type Actuator } from '../src/input/rumble'

/**
 * Haptics, which are output-only and therefore easy to get wrong quietly —
 * nothing on screen changes when rumble misbehaves, and the only witness is a
 * player who says it "feels off".
 */
function spy() {
  const calls: Array<Record<string, number>> = []
  let resets = 0
  let present = true
  const actuator: Actuator = {
    playEffect: (_t, p) => {
      calls.push(p)
      return Promise.resolve()
    },
    reset: () => {
      resets++
    },
  }
  const r = new Rumble(() => (present ? actuator : null))
  return {
    r,
    calls,
    get resets() {
      return resets
    },
    unplug: () => (present = false),
  }
}

describe('a light effect cannot cut a heavy one short', () => {
  it('drops a shot that lands during a hit', () => {
    // `playEffect` REPLACES rather than mixes, so without this gate firing
    // during a heavy hit erases it — and the heavier the moment, the more
    // likely something else is happening during it, which is backwards.
    const s = spy()
    s.r.hit(1.6, 1000)
    expect(s.calls.length).toBe(1)
    s.r.shot(1050)
    expect(s.calls.length, 'a shot overwrote a hit still playing').toBe(1)
  })

  it('lets the heavy one through when a light one is playing', () => {
    const s = spy()
    s.r.shot(1000)
    s.r.hit(1.6, 1010)
    expect(s.calls.length).toBe(2)
  })

  it('retriggers an equal effect, so a fast string still ticks', () => {
    // Equal strength passes deliberately: a semi-auto emptying a magazine
    // should feel like shots, not like one shot and then silence.
    const s = spy()
    s.r.shot(1000)
    s.r.shot(1030)
    expect(s.calls.length).toBe(2)
  })

  it('lets anything through once the previous effect has ended', () => {
    const s = spy()
    s.r.hit(1.6, 1000)
    s.r.shot(1000 + 181) // HIT is 180 ms
    expect(s.calls.length).toBe(2)
  })
})

describe('the settings actually gate it', () => {
  it('plays nothing when disabled', () => {
    const s = spy()
    s.r.tuning.enabled = false
    s.r.shot(1000)
    s.r.hit(1.6, 2000)
    expect(s.calls.length).toBe(0)
  })

  it('treats zero intensity as off rather than as a silent effect', () => {
    // A player who drags the slider to zero has said what the toggle says, and
    // an effect at magnitude 0 still occupies the actuator's one slot.
    const s = spy()
    s.r.tuning.intensity = 0
    s.r.shot(1000)
    expect(s.calls.length).toBe(0)
  })

  it('scales both motors by intensity, and never past full', () => {
    const s = spy()
    s.r.tuning.intensity = 0.5
    s.r.shot(1000)
    expect(s.calls[0].weakMagnitude).toBeCloseTo(0.275, 4)
    s.r.tuning.intensity = 1.5
    s.r.hit(1.6, 5000)
    // 0.75 × 1.6 × 1.5 is well over 1; the API rejects out-of-range values.
    expect(s.calls[1].strongMagnitude).toBe(1)
    expect(s.calls[1].weakMagnitude).toBeLessThanOrEqual(1)
  })

  it('scales a hit by the same punch the view-kick uses', () => {
    const s = spy()
    s.r.hit(0.5, 1000)
    const light = s.calls[0].strongMagnitude
    s.r.hit(1.6, 2000)
    expect(s.calls[1].strongMagnitude).toBeGreaterThan(light)
  })
})

describe('it stays quiet when it should', () => {
  it('does nothing when the pad is not the active device', () => {
    // The supplier returns null unless a pad is in hand — which is what keeps a
    // controller on the desk from buzzing beside a keyboard player.
    const s = spy()
    s.unplug()
    s.r.shot(1000)
    expect(s.calls.length).toBe(0)
  })

  it('survives an actuator that rejects', async () => {
    // Chromium rejects when the actuator is busy or the effect type is
    // unsupported, and an unhandled rejection would log on every shot.
    const r = new Rumble(() => ({ playEffect: () => Promise.reject(new Error('busy')) }))
    expect(() => r.shot(1000)).not.toThrow()
    await new Promise((res) => setTimeout(res, 0))
  })

  it('survives an actuator that throws synchronously', () => {
    const r = new Rumble(() => ({
      playEffect: () => {
        throw new Error('driver')
      },
    }))
    expect(() => r.shot(1000)).not.toThrow()
  })

  it('stops, and forgets the schedule, on reset', () => {
    // Focus loss calls this. A pad left buzzing after the window goes away has
    // nothing running to end the effect.
    const s = spy()
    s.r.hit(1.6, 1000)
    s.r.reset()
    expect(s.resets).toBe(1)
    // And the gate must be cleared with it, or the next light effect is
    // suppressed by an effect that is no longer playing.
    s.r.shot(1010)
    expect(s.calls.length).toBe(2)
  })
})

describe('a phone rumbles through navigator.vibrate', () => {
  it('is silent when the browser has no motor', () => {
    expect(screenVibrate()).toBeNull()
  })
})
