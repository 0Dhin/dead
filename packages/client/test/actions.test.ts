import { describe, expect, it, beforeEach } from 'vitest'
import { Buttons } from '@schizo/engine'
import { ActionMap, type RawInput } from '../src/input/map'
import { Bindings, classOf } from '../src/input/bindings'
import { STOCK_ACTIONS, STOCK_BINDINGS } from '../src/input/stock'
import { PAD, fakePad } from './fixture-pad'

function harness() {
  const keys = new Set<string>()
  let mouse = 0
  const pad = fakePad()
  const raw: RawInput = {
    key: (c) => keys.has(c),
    mouse: (b) => (mouse & (1 << b)) !== 0,
    pad,
  }
  // localStorage is absent in node; `Bindings` is built to survive that, and
  // this test is also the proof that it does.
  const map = new ActionMap(STOCK_ACTIONS, new Bindings(STOCK_BINDINGS), raw)
  return {
    map,
    pad,
    keys,
    setMouse: (m: number) => (mouse = m),
    // Mirrors `InputController.pump()`: poll the pad, THEN latch the edges.
    // Order matters and is the app's. `dtMs` is only read by `longPress`.
    step: (dtMs = 16.7) => {
      pad.poll()
      map.update(dtMs)
    },
  }
}

describe('the stock scheme is complete and unambiguous', () => {
  it('binds every action', () => {
    const b = new Bindings(STOCK_BINDINGS)
    for (const s of STOCK_ACTIONS) {
      expect(b.for(s.id).length, `${s.id} has no binding`).toBeGreaterThan(0)
    }
  })

  it('reaches every non-dev sim verb from a gamepad', () => {
    // A verb bound only to a key is a verb a pad player cannot perform. `fixed`
    // marks the dev-only ones, which are deliberately keyboard-only.
    const b = new Bindings(STOCK_BINDINGS)
    for (const s of STOCK_ACTIONS) {
      if (s.fixed || s.bit === undefined) continue
      const onPad = b.for(s.id).some((x) => classOf(x) === 'pad')
      expect(onPad, `${s.id} is unreachable on a pad`).toBe(true)
    }
  })

  it('never double-binds one input inside a single context', () => {
    const b = new Bindings(STOCK_BINDINGS)
    for (const s of STOCK_ACTIONS) {
      for (const binding of b.for(s.id)) {
        const clash = b.conflicts(s.id, binding, STOCK_ACTIONS)
        expect(clash.map((c) => c.id), `${s.id} on ${binding.device}:${binding.code}`).toEqual([])
      }
    }
  })

  it('lets a menu verb reuse a gameplay input, because contexts cannot overlap', () => {
    // Q holsters while playing and cycles tabs in the menu. That is the whole
    // reason contexts exist, so it must NOT be reported as a conflict.
    const b = new Bindings(STOCK_BINDINGS)
    expect(b.conflicts('tabPrev', { device: 'key', code: 'KeyQ' }, STOCK_ACTIONS)).toEqual([])
  })
})

describe('bits match what the hardcoded sample() produced', () => {
  let h: ReturnType<typeof harness>
  beforeEach(() => {
    h = harness()
  })

  it('maps each key to the bit it always mapped to', () => {
    const cases: Array<[string, number]> = [
      ['KeyF', Buttons.LIGHT],
      ['KeyG', Buttons.THROW],
      ['ShiftLeft', Buttons.BOOST],
      ['KeyE', Buttons.INTERACT],
      ['Space', Buttons.JUMP],
      // `KeyX` → FLY_TOGGLE was here, and it is gone because the KIT no longer
      // binds flight (ADR 0076): the toggle was a dev affordance shipped as a
      // player verb in every game built on this. The BIT is untouched and so is
      // the pawn's fly — a world that wants flight declares the verb, which is
      // what `content/ui/bindings.view.ts` does for the jetpack.
      ['ControlLeft', Buttons.CROUCH],
      ['KeyC', Buttons.CROUCH],
      ['KeyV', Buttons.EMOTE],
      ['KeyQ', Buttons.HOLSTER],
    ]
    for (const [code, bit] of cases) {
      h.keys.clear()
      h.keys.add(code)
      h.step()
      expect(h.map.bits(), code).toBe(bit)
    }
  })

  it('maps the mouse buttons the way it always did', () => {
    h.setMouse(1) // left
    h.step()
    expect(h.map.bits()).toBe(Buttons.GRAB)
    h.setMouse(4) // right is bit 2 — 1 << 2
    h.step()
    expect(h.map.bits()).toBe(Buttons.AIM)
  })

  it('ors held verbs together', () => {
    h.keys.add('ShiftLeft')
    h.keys.add('KeyF')
    h.setMouse(1)
    h.step()
    expect(h.map.bits()).toBe(Buttons.BOOST | Buttons.LIGHT | Buttons.GRAB)
  })
})

describe('the two domains do not mix', () => {
  it('gives UI actions no path into the sim', () => {
    const h = harness()
    // Tab opens the menu. If a UI action could reach `bits()`, this would be
    // non-zero — and opening the menu would do something to the pawn.
    h.keys.add('Tab')
    h.step()
    expect(h.map.bits()).toBe(0)
    expect(h.map.held('menu')).toBe(true)
  })

  it('mutes every sim verb while a modal context is up', () => {
    const h = harness()
    h.keys.add('Space')
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
    // Pushing `menu` shadows `gameplay` entirely, so a key still physically
    // held stops reaching the sim — the click that confirms a settings row
    // cannot also fire the weapon.
    h.map.contexts.push('menu')
    h.step()
    expect(h.map.bits()).toBe(0)
    h.map.contexts.pop('menu')
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
  })

  it('never pops the base context', () => {
    const h = harness()
    h.map.contexts.pop('gameplay')
    expect(h.map.contexts.active).toContain('gameplay')
  })
})

describe('edges', () => {
  it('fires `pressed` once per press, however long it is held', () => {
    const h = harness()
    h.keys.add('Tab')
    h.step()
    expect(h.map.pressed('menu')).toBe(true)
    h.step()
    expect(h.map.pressed('menu')).toBe(false)
    expect(h.map.held('menu')).toBe(true)
    h.keys.delete('Tab')
    h.step()
    expect(h.map.released('menu')).toBe(true)
  })

  it('reads the pad through the same actions as the keyboard', () => {
    const h = harness()
    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
  })
})

describe('the pad is analog, and the boolean layer has to cope', () => {
  it('reads a trigger as a button only past the threshold', () => {
    // A trigger is an axis wearing a button's clothes. Some drivers only set
    // `pressed` at the very end of the travel, so the reader thresholds
    // `value` instead — which means a half-pull is genuinely not a press.
    const h = harness()
    h.pad.trigger(PAD.RT, 0.3)
    h.step()
    expect(h.map.bits(), 'a light pull fired').toBe(0)
    h.pad.trigger(PAD.RT, 0.6)
    h.step()
    expect(h.map.bits()).toBe(Buttons.GRAB)
  })

  it('deadzones the stick radially, so it has no corners', () => {
    // Per-axis would carve a SQUARE hole out of a round stick: a diagonal push
    // registers while a cardinal one of the same magnitude does not. Both of
    // these have magnitude 0.1, comfortably inside the 0.12 deadzone, so both
    // must read as nothing.
    const pad = fakePad()
    pad.stickTo(0, 0.1, 0)
    expect(pad.stick(0)).toEqual([0, 0])
    pad.stickTo(0, 0.0707, 0.0707)
    expect(pad.stick(0)).toEqual([0, 0])
  })

  it('rescales past the deadzone rather than jumping to it', () => {
    // Without the rescale the output leaps from 0 to `deadzone` the instant the
    // stick crosses — a visible lurch at the start of every movement, which is
    // the exact thing the deadzone was added to remove.
    const pad = fakePad({ curve: 1 })
    pad.stickTo(0, 0.1201, 0)
    const [x] = pad.stick(0)
    expect(x).toBeGreaterThan(0)
    expect(x, 'output jumped to the deadzone value').toBeLessThan(0.01)
  })

  it('reaches full deflection at full push', () => {
    const pad = fakePad()
    pad.stickTo(0, 0, -1)
    const [x, y] = pad.stick(0)
    expect(x).toBeCloseTo(0, 6)
    expect(y).toBeCloseTo(-1, 6)
  })

  it('centres a drifting stick, which a deadzone cannot do', () => {
    // A radial deadzone is a circle about (0,0) and therefore assumes the stick
    // RESTS at (0,0). A worn one does not, and the failure is total rather than
    // gradual: no deadzone value helps, because the deadzone is centred on the
    // wrong point. The real pad this was written against rested at (-0.93,
    // -0.38) — full deflection, permanently.
    const pad = fakePad()
    pad.stickTo(0, 0.18, -0.1)
    expect(Math.hypot(...pad.stick(0)), 'a drifting stick reads as a push').toBeGreaterThan(0)
    pad.calibrate()
    expect(pad.stick(0)).toEqual([0, 0])
    // …and it must still reach full travel away from the offset.
    pad.stickTo(0, -1, -0.1)
    expect(Math.hypot(...pad.stick(0))).toBeCloseTo(1, 3)
  })

  it('does not report a drifting stick as a human holding it', () => {
    // The nastier half, and not cosmetic: `touched` drives the active-device
    // switch AND the engagement latch. An off-centre stick says "a human is
    // holding this" on every frame forever, so the pad steals the prompts from
    // a keyboard player and holds engagement open against them, untouched.
    const pad = fakePad()
    pad.stickTo(0, 0.2, 0)
    pad.poll()
    expect(pad.touched).toBe(true)
    pad.calibrate()
    pad.poll()
    expect(pad.touched, 'a centred rest still reads as input').toBe(false)
  })

  it('auto-centres a mild drift when the pad connects', () => {
    // Set while unplugged and then reconnected, because auto-centring happens
    // on the CONNECT edge — that is the one moment the reading can be trusted
    // to be a resting position rather than a push.
    const pad = fakePad()
    pad.disconnect()
    pad.stickTo(0, 0.08, -0.05)
    pad.reconnect()
    expect(pad.centreOffset, 'a plausible rest was not adopted').toBeGreaterThan(0)
    expect(pad.stick(0)).toEqual([0, 0])
  })

  it('forgets the last pad’s centre when a new one arrives', () => {
    const pad = fakePad()
    pad.disconnect()
    pad.stickTo(0, 0.08, -0.05)
    pad.reconnect()
    expect(pad.centreOffset).toBeGreaterThan(0)
    pad.disconnect()
    pad.stickTo(0, 0, 0)
    pad.reconnect()
    expect(pad.centreOffset, 'an offset rode along from a different pad').toBe(0)
  })

  it('refuses to auto-centre an implausible rest, and can be told to anyway', () => {
    // Adopting a held or broken stick as centre makes the pad unusable in the
    // opposite direction, and looks exactly like the bug it was meant to fix.
    // So the automatic path has a limit and the deliberate one does not — the
    // stick too far gone to auto-centre is the one that most needs rescuing.
    // (-0.93, -0.38) is what the real GameSir pad this was written against
    // actually reported at rest.
    const pad = fakePad()
    pad.disconnect()
    pad.stickTo(0, -0.93, -0.38)
    pad.reconnect()
    expect(pad.centreOffset, 'auto-centre swallowed an implausible rest').toBe(0)
    pad.calibrate()
    expect(pad.centreOffset).toBeGreaterThan(0.9)
    expect(pad.stick(0)).toEqual([0, 0])
    pad.clearCalibration()
    expect(pad.centreOffset).toBe(0)
  })

  it('goes cold when the pad is unplugged mid-hold', () => {
    // The failure this guards is a pad yanked out while a verb is held. The
    // reader must report nothing rather than the last thing it saw — a stuck
    // bit here is a pawn that sprints into the horde by itself.
    const h = harness()
    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
    h.pad.disconnect()
    h.step()
    expect(h.map.bits()).toBe(0)
  })

  it('reports `touched` only for real input, not for merely being plugged in', () => {
    // The active-device switch hangs off this: a pad sitting on the desk must
    // not steal the prompts from the keyboard someone is typing on. That is the
    // common case, not the exotic one.
    const pad = fakePad()
    pad.poll()
    expect(pad.touched).toBe(false)
    pad.stickTo(0, 0.05, 0) // noise, below the raw threshold
    pad.poll()
    expect(pad.touched, 'stick noise counted as input').toBe(false)
    pad.stickTo(0, 0.6, 0)
    pad.poll()
    expect(pad.touched).toBe(true)
  })
})

describe('rebinding', () => {
  it('takes effect immediately and can be reset', () => {
    const h = harness()
    h.map.bindings.set('lights', [{ device: 'key', code: 'KeyL' }])
    h.keys.add('KeyL')
    h.step()
    expect(h.map.bits()).toBe(Buttons.LIGHT)
    h.keys.clear()
    h.keys.add('KeyF')
    h.step()
    expect(h.map.bits()).toBe(0)

    h.map.bindings.reset('lights')
    h.step()
    expect(h.map.bits()).toBe(Buttons.LIGHT)
    expect(h.map.bindings.isDefault('lights')).toBe(true)
  })

  it('replaces only the device you rebound, and keeps the other', () => {
    // The bug this pins: `set(action, [captured])` replaced the whole list, so
    // rebinding Jump on the keyboard silently deleted its `A` button. It was
    // invisible because a rebind row shows the glyph for the device you are
    // holding — which is the device you just rebound, so it looked right.
    const h = harness()
    expect(h.map.glyph('jump', 'kbm')).toBe('Space')
    expect(h.map.glyph('jump', 'pad')).toBe('A')

    h.map.bindings.rebind('jump', { device: 'key', code: 'KeyJ' })
    expect(h.map.glyph('jump', 'kbm')).toBe('J')
    expect(h.map.glyph('jump', 'pad'), 'the pad binding was destroyed').toBe('A')

    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits(), 'A stopped jumping').toBe(Buttons.JUMP)
  })

  it('replaces the pad binding without touching the keyboard', () => {
    // R3 carries `dropItem`, which is a LONG press — so a single step cannot
    // fire it and the assertion below still isolates jump. (There is no
    // genuinely free pad button left during play; ADR 0021 spent the last of
    // them. If `dropItem` ever became a tap this test would fail, which is the
    // right thing for it to do: that really would be a double-bind.)
    const h = harness()
    h.map.bindings.rebind('jump', { device: 'pad', code: PAD.R3 })
    expect(h.map.glyph('jump', 'kbm')).toBe('Space')
    expect(h.map.glyph('jump', 'pad')).toBe('R3')
    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits(), 'A still jumps after being rebound away').toBe(0)
    h.pad.releaseAll()
    h.pad.press(PAD.R3)
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
  })

  it('lets a player bind onto an occupied button, and can say who else is there', () => {
    // Binding jump onto Y — holster's button — genuinely fires both, and that
    // is allowed: refusing the bind leaves the player staring at a row that
    // ignored them. What the screen owes them is a warning, which is what
    // `conflicts` is for, and it must name the OTHER verb rather than the one
    // they just set.
    const h = harness()
    const clash = h.map.bindings.conflicts('jump', { device: 'pad', code: PAD.Y }, STOCK_ACTIONS)
    expect(clash.map((c) => c.id)).toEqual(['holster'])

    h.map.bindings.rebind('jump', { device: 'pad', code: PAD.Y })
    h.pad.press(PAD.Y)
    h.step()
    expect(h.map.bits(), 'the double-bind the warning is about').toBe(Buttons.JUMP | Buttons.HOLSTER)
  })

  it('counts a mouse button as the keyboard half, not a third device', () => {
    // `fire` ships as LMB + RT. Rebinding it to a key must replace the mouse
    // button, or the player ends up with two bindings they only asked for one
    // of — and the row can only show them one.
    const h = harness()
    h.map.bindings.rebind('fire', { device: 'key', code: 'KeyF' })
    expect(h.map.bindingsFor('fire', 'kbm').map((b) => b.code)).toEqual(['KeyF'])
    expect(h.map.bindingsFor('fire', 'pad').length).toBe(1)
  })

  it('shows the right glyph for the active device', () => {
    const h = harness()
    expect(h.map.glyph('lights', 'kbm')).toBe('F')
    expect(h.map.glyph('lights', 'pad')).toBe('D-Left')
    expect(h.map.glyph('interact', 'kbm')).toBe('E')
    // A HOLD IS PART OF THE INPUT. Interact is a tap on the keyboard and the
    // long half of X on the pad, so the two devices genuinely print different
    // things — and the pad's has to say so, because `reload` sits on the tap
    // of that same button.
    expect(h.map.glyph('interact', 'pad')).toBe('X hold')
    expect(h.map.glyph('reload', 'pad')).toBe('X')
    expect(h.map.glyph('reload', 'kbm')).toBe('R')
    expect(h.map.glyph('sprint', 'kbm')).toBe('L Shift')
    expect(h.map.glyph('fire', 'kbm')).toBe('LMB')
  })
})

/**
 * ADR 0021 — a mode owns its inputs, and an action declares how it reaches the
 * frame.
 *
 * These are the properties that make a second play mode possible at all. Every
 * one of them was a bug or an impossibility before: movement could not be
 * redefined, a trigger could only be a switch, and pushing a context fired
 * whatever happened to be held.
 */
describe('an action declares how it reaches the frame', () => {
  it('builds `move` from whichever axis actions are live', () => {
    const h = harness()
    h.keys.add('KeyW')
    h.step()
    expect(h.map.axes()).toEqual([0, 0, -1])
    h.keys.add('KeyD')
    h.step()
    expect(h.map.axes()).toEqual([1, 0, -1])
    // Opposed keys cancel, which is what a player expects from holding both.
    h.keys.add('KeyA')
    h.step()
    expect(h.map.axes()[0]).toBe(0)
  })

  it('reads the stick through the SAME axis actions as the keys', () => {
    // The left stick used to be added to `move` by hand after the table was
    // read, which is precisely why a vehicle could not take the stick for
    // steering and leave the throttle elsewhere: there was no table entry to
    // not-bind. Radially deadzoned, so this also proves the stick binding did
    // not sneak in a raw per-axis read.
    const h = harness()
    h.pad.stickTo(0, 0, -0.8)
    h.step()
    const [x, , z] = h.map.axes()
    expect(x).toBe(0)
    expect(z, 'the stick did not reach move[2]').toBeLessThan(-0.4)
    expect(z, 'a full-scale push from a partial deflection').toBeGreaterThan(-1)
  })

  it('gives a TRIGGER its travel for an axis, and a threshold for a verb', () => {
    // The whole point of analog driving, stated as the difference it makes: a
    // half-pulled trigger is 0.35 of a throttle and is not a trigger pull.
    // Fire at 35 % means nothing; accelerating at 35 % is the entire feature.
    const h = harness()
    h.map.contexts.push('vehicle')
    h.pad.trigger(PAD.RT, 0.35)
    h.step()
    expect(h.map.axes()[2], 'throttle was quantised to a switch').toBeCloseTo(-0.31, 2)

    h.map.contexts.pop('vehicle')
    h.step()
    expect(h.map.bits(), 'a light pull fired the weapon').toBe(0)
  })

  it('writes a scalar for the verbs a bit cannot carry', () => {
    const h = harness()
    h.keys.add('Digit2')
    h.step()
    expect(h.map.scalar('slot')).toBe(2)
    expect(h.map.bits(), 'a slot select leaked into the sim verbs').toBe(0)
    h.keys.clear()
    h.pad.press(PAD.DDOWN)
    h.step()
    expect(h.map.scalar('slot'), 'the pad cannot ask for the next item').toBe(-1)
  })
})

describe('a mode owns its inputs', () => {
  it('lets ONE input mean two things, because driving mutes the pawn', () => {
    // RT is the trigger on foot and the accelerator in a car. That is only
    // expressible because `vehicle` is EXCLUSIVE: a mode that merely ADDED
    // verbs would have both live at once, `conflicts()` would be right to
    // report it, and pulling RT would fire the gun you are not holding.
    const h = harness()
    h.pad.trigger(PAD.RT, 1)
    h.step()
    expect(h.map.bits()).toBe(Buttons.GRAB)
    expect(h.map.axes()[2], 'RT moved the pawn').toBe(0)

    h.map.contexts.push('vehicle')
    h.step()
    expect(h.map.bits(), 'the gun fired from the driver seat').toBe(0)
    expect(h.map.axes()[2], 'RT is not the throttle').toBeCloseTo(-1, 3)
  })

  it('reads the TOPMOST exclusive context, not the bottom-most', () => {
    // `live()` used to answer with `stack.find(…)`, which is the first match
    // from the BOTTOM. Indistinguishable while `menu` was the only exclusive
    // context and wrong the moment a second existed: opening the menu while
    // driving resolved against `vehicle`, so the menu could not be operated
    // and the throttle stayed live underneath it.
    const h = harness()
    h.map.contexts.push('vehicle')
    h.map.contexts.push('menu')
    h.keys.add('KeyW')
    h.step()
    expect(h.map.axes()[2], 'the throttle survived the menu').toBe(0)
    h.keys.clear()
    h.keys.add('Enter')
    h.step()
    expect(h.map.held('confirm'), 'the menu is unusable while driving').toBe(true)
  })

  it('does not manufacture a press out of a key that never moved', () => {
    // Boarding a vehicle with E still held: `exitVehicle` becomes live on the
    // first driving frame and reads as down-and-not-previously-down, which is
    // the definition of an edge. You would board and step straight back out.
    // Nothing was pressed — the stack moved underneath a finger.
    const h = harness()
    h.keys.add('KeyE')
    h.step()
    expect(h.map.pressed('interact')).toBe(true)
    h.step()
    h.map.contexts.push('vehicle')
    h.step()
    expect(h.map.held('exitVehicle'), 'the key is still down, so it is held').toBe(true)
    expect(h.map.pressed('exitVehicle'), 'a context switch fired a verb').toBe(false)
    // …and a genuine release-and-press afterwards still works, or the fix
    // would have replaced one silent failure with another.
    h.keys.delete('KeyE')
    h.step()
    h.keys.add('KeyE')
    h.step()
    expect(h.map.pressed('exitVehicle')).toBe(true)
  })

  it('suppresses the edge on the way OUT of a mode too', () => {
    const h = harness()
    h.map.contexts.push('vehicle')
    h.keys.add('KeyE')
    h.step()
    h.step()
    h.map.contexts.pop('vehicle')
    h.step()
    expect(h.map.pressed('interact'), 'stepping out re-fired interact').toBe(false)
  })
})

describe('one button, two verbs — the escalating pair', () => {
  /**
   * X reloads on a tap and interacts on a HOLD, and the pair is what lets a
   * pad with sixteen bound inputs carry a seventeenth verb. ADR 0021 designed
   * the idiom and nothing had used it, so nothing supported it either: it was
   * reported as a collision and drawn as two rows with the same glyph.
   */
  it('is not a conflict, because only one half is the hold', () => {
    const b = new Bindings(STOCK_BINDINGS)
    expect(b.conflicts('reload', { device: 'pad', code: PAD.X }, STOCK_ACTIONS).map((s) => s.id)).toEqual([])
    expect(b.conflicts('interact', { device: 'pad', code: PAD.X }, STOCK_ACTIONS).map((s) => s.id)).toEqual([])
  })

  it('still reports two TAPS on one input, which is a real collision', () => {
    // The exemption is about the escalating pair, not about sharing a button.
    // `holster` is a tap like `reload`, so putting it on X must still shout.
    const b = new Bindings(STOCK_BINDINGS)
    b.rebind('holster', { device: 'pad', code: PAD.X })
    expect(b.conflicts('holster', { device: 'pad', code: PAD.X }, STOCK_ACTIONS).map((s) => s.id)).toContain('reload')
  })

  it('reports an UNDECLARED tap/hold overlap, which is how one got through', () => {
    // The first version exempted any tap/hold overlap it found, and that made
    // it blind: `dropItem` (a hold) was moved onto `B`, which `buildMode` (a
    // tap) already owned, and nothing said a word. A pair is a decision, so
    // both halves have to name each other before the exemption applies.
    //
    // The original case cannot be spelled any more — `buildMode` and its `B`
    // went with the build tools (ADR 0076) — so it is restaged on the collision
    // that is now most likely to happen by accident: the digit row. `slot1` is
    // a tap, `dropItem` is a longPress, they share `gameplay`, and they are not
    // a declared pair. Same shape, same trap, a key somebody might really reach
    // for.
    const b = new Bindings(STOCK_BINDINGS)
    b.rebind('dropItem', { device: 'key', code: 'Digit1' })
    expect(
      b.conflicts('dropItem', { device: 'key', code: 'Digit1' }, STOCK_ACTIONS).map((s) => s.id),
      'an accidental overlap was waved through as a pair',
    ).toContain('slot1')
  })

  it('gives the tap to a tap and the hold to a hold, on the same button', () => {
    const h = harness()
    h.pad.press(PAD.X)
    h.step(100)
    expect(h.map.bits() & Buttons.RELOAD, 'the tap did not reload').toBe(Buttons.RELOAD)
    expect(h.map.bits() & Buttons.INTERACT, 'a tap interacted').toBe(0)
    h.step(300) // past LONG_PRESS_MS 320
    expect(h.map.bits() & Buttons.INTERACT, 'the hold never interacted').toBe(Buttons.INTERACT)
  })

  it('does not make the KEYBOARD pay the pad’s hold', () => {
    // The mode is per-device for exactly this reason: a keyboard has the spare
    // key, so `E` stays a press. ADR 0021 refused to put 320 ms in front of a
    // verb a player uses constantly, and this is that refusal held.
    const h = harness()
    h.keys.add('KeyE')
    h.step(16)
    expect(h.map.bits() & Buttons.INTERACT, 'E became a hold').toBe(Buttons.INTERACT)
  })

  it('reaches every non-dev sim verb from a gamepad, reload included', () => {
    const b = new Bindings(STOCK_BINDINGS)
    const onPad = b.for('reload').some((x) => classOf(x) === 'pad')
    expect(onPad, 'a pad player cannot reload').toBe(true)
  })
})

describe('a long press guards what a tap should not do', () => {
  it('fires only after the threshold, and only once', () => {
    // Dropping is the one item verb you cannot take back in a hurry, so it
    // costs a deliberate beat — the same shape as the settings screen's
    // destructive rows, which arm before they fire.
    const h = harness()
    h.keys.add('KeyR')
    h.step(100)
    // R is the tap of RELOAD and the hold of DROP — the same pair the pad runs
    // on X. What must not happen is the drop arriving on the tap.
    expect(h.map.bits() & Buttons.DROP, 'a tap dropped the weapon').toBe(0)
    h.step(100)
    expect(h.map.bits() & Buttons.DROP).toBe(0)
    h.step(200) // past LONG_PRESS_MS 320
    expect(h.map.pressed('dropItem')).toBe(true)
    h.step(100)
    expect(h.map.pressed('dropItem'), 'it fired twice for one hold').toBe(false)
    expect(h.map.held('dropItem'), 'the level must persist for the wire').toBe(true)
  })

  it('forgets the clock on release, so two short taps never add up', () => {
    const h = harness()
    for (let i = 0; i < 3; i++) {
      h.keys.add('KeyR')
      h.step(200)
      h.keys.delete('KeyR')
      h.step(16)
    }
    expect(h.map.bits() & Buttons.DROP, 'three taps became a hold').toBe(0)
  })
})

describe('restoring one device leaves the other alone', () => {
  it('puts a rebound key back without touching the pad, and the reverse', () => {
    // The settings screen shows a page per device (ADR 0022), so its restore
    // has to be per device too — one global "restore controls" on both pages
    // would be two rows doing the same thing, which is the ambiguity the split
    // exists to remove.
    const h = harness()
    h.map.bindings.rebind('jump', { device: 'key', code: 'KeyJ' })
    h.map.bindings.rebind('jump', { device: 'pad', code: PAD.R3 })
    expect(h.map.glyph('jump', 'kbm')).toBe('J')
    expect(h.map.glyph('jump', 'pad')).toBe('R3')

    h.map.bindings.resetDevice('kbm')
    expect(h.map.glyph('jump', 'kbm'), 'the key did not go back').toBe('Space')
    expect(h.map.glyph('jump', 'pad'), 'restoring the keyboard ate the pad').toBe('R3')

    h.map.bindings.resetDevice('pad')
    expect(h.map.glyph('jump', 'pad')).toBe('A')
    expect(h.map.glyph('jump', 'kbm')).toBe('Space')
  })

  it('drops the override entirely once nothing is left of it', () => {
    // Otherwise a player who rebinds and restores keeps a stored blob that
    // merely happens to equal the default — and `isDefault` starts lying,
    // which is what a "reset" row reads its state from.
    const h = harness()
    h.map.bindings.rebind('lights', { device: 'key', code: 'KeyL' })
    expect(h.map.bindings.isDefault('lights')).toBe(false)
    h.map.bindings.resetDevice('kbm')
    expect(h.map.bindings.isDefault('lights'), 'a restored binding still reads as customised').toBe(true)
  })

  it('leaves a STICK binding alone, because nothing on that device could restore it', () => {
    // Movement's stick binding is not something a capture can produce, so it
    // is not something a device restore should have to reproduce either — the
    // same rule `rebind()` follows one level down.
    const h = harness()
    h.map.bindings.rebind('moveForward', { device: 'pad', code: PAD.DUP })
    h.map.bindings.resetDevice('pad')
    expect(h.map.glyph('moveForward', 'pad'), 'the stick did not come back').toBe('L Stick ↑')
  })
})
