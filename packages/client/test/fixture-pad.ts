/**
 * A gamepad you can drive from a test (ADR 0018).
 *
 * The pad path has never been touched by real hardware, and the shape of that
 * risk is specific: everything a keyboard exercises is a BOOLEAN at 1.0, so a
 * suite built on keys proves nothing about the half-pushed stick, the trigger
 * that reports 0.38, or the button that is still held from the press that got
 * you here. Those are exactly the cases the pad introduces.
 *
 * So this fake is analog on purpose. It stands in for `GamepadReader` — the
 * seam `RawInput.pad` already defines — rather than for `navigator.getGamepads`,
 * because the reader's own shaping (radial deadzone, response curve) is
 * arithmetic worth testing directly and separately from what a binding does
 * with the result.
 */

import { GamepadReader, type PadTuning } from '../src/input/gamepad'

/** `Gamepad.buttons` indices under the standard mapping — the same table
 *  `stock.ts` binds against, named once so a test never spells `13`. */
export const PAD = {
  A: 0, B: 1, X: 2, Y: 3,
  LB: 4, RB: 5, LT: 6, RT: 7,
  VIEW: 8, MENU: 9, L3: 10, R3: 11,
  DUP: 12, DDOWN: 13, DLEFT: 14, DRIGHT: 15,
} as const

export interface FakePad extends GamepadReader {
  /** Press a button hard (value 1). */
  press(index: number): void
  release(index: number): void
  releaseAll(): void
  /** Set a trigger's ANALOG value, 0..1 — the case `press` cannot express. */
  trigger(index: number, value: number): void
  /** Deflect a stick. `which` 0 is left, 1 right. Values are raw, pre-deadzone. */
  stickTo(which: 0 | 1, x: number, y: number): void
  /** Unplug it: `connected` goes false and every read goes cold. */
  disconnect(): void
  reconnect(): void
}

/**
 * A pad that is present but untouched.
 *
 * It subclasses the real reader rather than duck-typing an object, so the
 * deadzone and curve under test are the SHIPPING ones — a hand-written stub
 * would quietly become a second implementation of the shaping, and agree with
 * itself forever.
 */
export function fakePad(tuning?: Partial<PadTuning>): FakePad {
  const values = new Map<number, number>()
  const axes = [0, 0, 0, 0]
  let live = true

  const pad = new GamepadReader() as FakePad
  Object.assign(pad.tuning, tuning)

  // `poll()` normally refreshes from the browser. Here the test IS the browser,
  // so polling only recomputes `touched` from what the test has set.
  pad.poll = (): void => {
    pad.touched = live && (anyButton() || anyAxis())
  }
  Object.defineProperty(pad, 'connected', { get: () => live })
  pad.button = (i: number): boolean => live && (values.get(i) ?? 0) > 0.4
  pad.axisRaw = (i: number): number => (live ? (axes[i] ?? 0) : 0)

  const anyButton = (): boolean => {
    for (const v of values.values()) if (v > 0.4) return true
    return false
  }
  // 0.12 is `DEFAULT_DEADZONE` — the raw "is a human holding this" threshold,
  // deliberately not the tuned one, matching the reader.
  const anyAxis = (): boolean => axes.some((a) => Math.abs(a) > 0.12)

  pad.press = (i) => values.set(i, 1)
  pad.release = (i) => values.delete(i)
  pad.releaseAll = () => values.clear()
  pad.trigger = (i, v) => values.set(i, v)
  pad.stickTo = (which, x, y) => {
    const a = which === 0 ? 0 : 2
    axes[a] = x
    axes[a + 1] = y
  }
  pad.disconnect = () => {
    live = false
    pad.touched = false
  }
  pad.reconnect = () => {
    live = true
  }
  return pad
}
