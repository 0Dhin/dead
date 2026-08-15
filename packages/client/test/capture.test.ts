import { describe, expect, it } from 'vitest'
import { CAPTURE_TIMEOUT, PadCapture } from '../src/input/capture'
import { PAD, fakePad } from './fixture-pad'

/**
 * Capturing a pad button so it can be bound.
 *
 * The keyboard half of a rebind is two `window` listeners and needs no help.
 * The pad half is polled, which means it has state between frames, and every
 * one of the failures below comes from that state being wrong in a way that
 * looks like the rebinding screen simply not working.
 */
describe('a capture does not eat the button that opened it', () => {
  it('ignores a button already held when it starts', () => {
    // `A` confirms the rebind row, so `A` is still down on the frame capture
    // begins. Without the arming gate the screen binds A to everything, every
    // time — which reads as "rebinding is broken", not as an edge-detect bug.
    const c = new PadCapture()
    const pad = fakePad()
    pad.press(PAD.A)
    expect(c.poll(pad, 0.016), 'captured the button that opened it').toBeNull()
    expect(c.poll(pad, 0.016)).toBeNull()
  })

  it('arms once the pad is at rest, then captures the next press', () => {
    const c = new PadCapture()
    const pad = fakePad()
    pad.press(PAD.A)
    c.poll(pad, 0.016)
    pad.releaseAll()
    expect(c.poll(pad, 0.016), 'a release is not a capture').toBeNull()
    pad.press(PAD.Y)
    expect(c.poll(pad, 0.016)).toEqual({ device: 'pad', code: PAD.Y })
  })

  it('captures a trigger, which is a button under the standard mapping', () => {
    const c = new PadCapture()
    const pad = fakePad()
    c.poll(pad, 0.016) // arm
    pad.trigger(PAD.RT, 0.9)
    expect(c.poll(pad, 0.016)).toEqual({ device: 'pad', code: PAD.RT })
  })

  it('does not capture a stick', () => {
    // Deliberate. The left stick already drives movement directly in
    // `sample()`, so a verb bound to it would fire whenever the player walks —
    // and the player would have bound it by nudging the stick while reading
    // the screen.
    const c = new PadCapture()
    const pad = fakePad()
    c.poll(pad, 0.016)
    pad.stickTo(0, 1, 0)
    expect(c.poll(pad, 0.016)).toBeNull()
  })
})

describe('the timeout, which is the pad’s only way out', () => {
  it('expires after CAPTURE_TIMEOUT and not before', () => {
    // Escape cancels a capture and a controller has no Escape. Reserving a pad
    // button for cancel would mean one button that can never be bound, on the
    // device with the fewest — so waiting is the trade, and the screen shows
    // the countdown so it reads as a deadline rather than as a hang.
    const c = new PadCapture()
    const pad = fakePad()
    c.poll(pad, CAPTURE_TIMEOUT - 0.1)
    expect(c.expired).toBe(false)
    expect(c.remaining()).toBeGreaterThan(0)
    c.poll(pad, 0.2)
    expect(c.expired).toBe(true)
    expect(c.remaining()).toBe(0)
  })

  it('starts over on reset, so the next row gets a full deadline', () => {
    const c = new PadCapture()
    const pad = fakePad()
    c.poll(pad, CAPTURE_TIMEOUT)
    expect(c.expired).toBe(true)
    c.reset()
    expect(c.expired).toBe(false)
    expect(c.remaining()).toBe(CAPTURE_TIMEOUT)
    // And it must re-arm too: a held button from the last capture is exactly
    // as much of a problem the second time.
    pad.press(PAD.B)
    expect(c.poll(pad, 0.016)).toBeNull()
  })
})
