/**
 * A gamepad you can drive from a test (ADR 0018).
 *
 * The pad path has never been touched by real hardware, and the shape of that
 * risk is specific: everything a keyboard exercises is a BOOLEAN at 1.0, so a
 * suite built on keys proves nothing about the half-pushed stick, the trigger
 * that reports 0.38, or the stick that does not rest at centre. Those are
 * exactly the cases the pad introduces.
 *
 * It drives the REAL `GamepadReader` by feeding it a synthetic snapshot
 * through the `snapshot()` seam, rather than overriding `poll()`. That
 * distinction matters more than it looks: the first version of this file
 * replaced `poll` and quietly reimplemented the touched test without centring,
 * which made a calibration assertion pass vacuously — the fake had become a
 * second implementation and was agreeing with itself. Everything under test
 * here is now the shipping code.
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

const BUTTON_COUNT = 17

export interface FakePad extends GamepadReader {
  /** Press a button hard (value 1). */
  press(index: number): void
  release(index: number): void
  releaseAll(): void
  /** Set a trigger's ANALOG value, 0..1 — the case `press` cannot express. */
  trigger(index: number, value: number): void
  /** Deflect a stick. `which` 0 is left, 1 right. RAW, i.e. before any
   *  centring — this is what the hardware would report. */
  stickTo(which: 0 | 1, x: number, y: number): void
  /** Unplug it: `connected` goes false and every read goes cold. */
  disconnect(): void
  reconnect(): void
}

class FakeReader extends GamepadReader {
  readonly values = new Map<number, number>()
  readonly rawAxes = [0, 0, 0, 0]
  live = true
  /** Non-standard mapping, to exercise the filter that rejects wheels and
   *  flight sticks. */
  standard = true

  protected override snapshot(): readonly (Gamepad | null)[] {
    if (!this.live) return [null]
    return [
      {
        id: 'Fake Pad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)',
        index: 0,
        connected: true,
        mapping: this.standard ? 'standard' : '',
        timestamp: 0,
        axes: [...this.rawAxes],
        buttons: Array.from({ length: BUTTON_COUNT }, (_, i) => {
          const v = this.values.get(i) ?? 0
          return { value: v, pressed: v > 0.5, touched: v > 0 }
        }),
        vibrationActuator: null,
      } as unknown as Gamepad,
    ]
  }
}

/**
 * A pad that is present but untouched.
 *
 * Call `poll()` before asserting on `touched`, `connected` or anything that
 * depends on a connect edge — that is what the app does, and it is where
 * auto-centring happens.
 */
export function fakePad(tuning?: Partial<PadTuning>): FakePad {
  const r = new FakeReader()
  Object.assign(r.tuning, tuning)
  const pad = r as unknown as FakePad
  // Every mutator re-polls, because the reader answers from the SNAPSHOT it
  // took — exactly as it does in the app, where `pump()` polls once a frame
  // before anything reads an action. A fixture that let `press()` be visible
  // without a poll would be testing a reader that does not exist.
  pad.press = (i) => {
    r.values.set(i, 1)
    r.poll()
  }
  pad.release = (i) => {
    r.values.delete(i)
    r.poll()
  }
  pad.releaseAll = () => {
    r.values.clear()
    r.poll()
  }
  pad.trigger = (i, v) => {
    r.values.set(i, v)
    r.poll()
  }
  pad.stickTo = (which, x, y) => {
    const a = which === 0 ? 0 : 2
    r.rawAxes[a] = x
    r.rawAxes[a + 1] = y
    r.poll()
  }
  pad.disconnect = () => {
    r.live = false
    r.poll()
  }
  pad.reconnect = () => {
    r.live = true
    r.poll()
  }
  // One poll so the reader has seen it — the app polls before reading, and a
  // fixture that skipped it would make `connected` false on a pad the test
  // just created.
  r.poll()
  return pad
}
