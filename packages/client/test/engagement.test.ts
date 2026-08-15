import { describe, expect, it } from 'vitest'
import { Engagement } from '../src/input/engagement'

/**
 * The gate that decides whether a player's input reaches the sim.
 *
 * Worth its own suite because every failure here is SILENT and reads as
 * something else entirely: the pawn does not move, the camera works fine, and
 * the natural conclusion is that the movement code is broken. That is exactly
 * what pointer-lock-only gating did to controllers — the gamepad layer was
 * complete and correct, and the game was unplayable on one.
 */
describe('a keyboard player is unaffected', () => {
  it('follows pointer lock exactly, as it always did', () => {
    const e = new Engagement()
    expect(e.engaged).toBe(false)
    e.setLocked(true)
    expect(e.engaged).toBe(true)
    expect(e.locked).toBe(true)
    expect(e.byPad).toBe(false)
    e.setLocked(false)
    expect(e.engaged).toBe(false)
  })
})

describe('a controller player can play without ever clicking', () => {
  it('engages on the first real pad input', () => {
    // The whole point. There is no way to request pointer lock from a pad, so
    // if this were false a controller-only player would look around freely
    // while the pawn stood still.
    const e = new Engagement()
    e.notePad()
    expect(e.engaged).toBe(true)
    expect(e.locked, 'engaging a pad must not fake a pointer lock').toBe(false)
    expect(e.byPad).toBe(true)
  })

  it('stays engaged across everything that is not a device change', () => {
    // A latch, not a live read of the active device. `DeviceTracker` flips to
    // `kbm` on ANY keydown, so a live read would freeze the pawn under a pad
    // player who bumped a key — and freeze it until they touched the stick
    // again, which is a bug report nobody can reproduce.
    const e = new Engagement()
    e.notePad()
    e.setLocked(false) // pointerlockchange fires on release too
    expect(e.engaged, 'a redundant unlock dropped the pad').toBe(true)
  })
})

describe('changing device, which is the thing this has to get right', () => {
  it('hands control to the mouse when the lock is taken', () => {
    // Without this the pad stays latched forever, and releasing the lock later
    // leaves the game accepting input with no cursor and no capture: clicks go
    // to the page while the pawn still walks.
    const e = new Engagement()
    e.notePad()
    e.setLocked(true)
    expect(e.byPad).toBe(false)
    e.setLocked(false)
    expect(e.engaged, 'the pad latch survived a click-to-lock').toBe(false)
  })

  it('hands control back to the pad on the next touch', () => {
    const e = new Engagement()
    e.setLocked(true)
    e.setLocked(false)
    e.notePad()
    expect(e.engaged).toBe(true)
    expect(e.byPad).toBe(true)
  })
})

describe('losing focus', () => {
  it('drops a pad-held engagement', () => {
    // Pointer lock used to cover this by accident — the browser releases it on
    // blur, and the gate hung off it. A pad engagement has no such reflex, so
    // an unfocused-but-visible window (which keeps animating) would leave the
    // pawn walking on a held stick, or driven by whatever the player typed
    // somewhere else.
    const e = new Engagement()
    e.notePad()
    e.dropFocus()
    expect(e.engaged).toBe(false)
  })

  it('leaves a locked session to the browser, which releases lock itself', () => {
    // `dropFocus` deliberately does not clear the lock flag: the authority on
    // pointer lock is `pointerlockchange`, and having two writers for one piece
    // of browser state is how they disagree.
    const e = new Engagement()
    e.setLocked(true)
    e.dropFocus()
    expect(e.locked).toBe(true)
  })
})
