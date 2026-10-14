import { describe, expect, it } from 'vitest'
import { ActionMap, Bindings, PAD, classOf, type ActionSpec, type Binding, type GamepadReader } from '@schizo/client'
import { DEAD_SCHEME } from '../../content/ui/bindings.view'
import { FRAMINGS, MenuCameraRig } from '../../content/ui/menu/character.view'
import { buildSettings, type Control } from '../../content/ui/settings/schema.view'
import type { SettingSpec } from '@schizo/client'

/**
 * Can a player who owns only a controller actually play this game?
 *
 * That question does not decompose into "is there gamepad code" — there is,
 * and it is good. It decomposes into a chain of small properties, every one of
 * which is invisible to somebody testing with a keyboard in reach: a verb bound
 * on no pad input, a menu you can open but not leave, a settings control whose
 * only operation is a click. Each is silent, and each strands a pad player
 * exactly as completely as no gamepad code at all would.
 *
 * These are asserted against DEAD's scheme rather than the kit's, because the
 * kit's is already pinned in `packages/client/test/actions.test.ts` and this
 * game is free to add a verb the kit never had. The moment it does, that verb
 * has to answer these same questions.
 *
 * **Not covered here, and deliberately:** the painted shell. `Panel` calls
 * `document.createElement('canvas')` and this suite runs in node, so driving
 * the real menu would mean bolting jsdom and a canvas shim onto a suite that
 * is fast because it has neither. What that leaves to the live pass is written
 * down in STATUS's "Owed to eyes" — navigation FEEL on a stick, and whether
 * the prompts read correctly on real hardware.
 */

const ACTIONS = DEAD_SCHEME.actions
const BINDINGS = new Bindings(DEAD_SCHEME.defaults)

const padBindings = (id: string): readonly Binding[] => BINDINGS.for(id).filter((b) => classOf(b) === 'pad')
const spec = (id: string): ActionSpec => {
  const s = ACTIONS.find((a) => a.id === id)
  if (!s) throw new Error(`no such action: ${id}`)
  return s
}

/** The verbs the menu is DRIVEN by. If one of these is unreachable on a pad,
 *  the menu is a room with no door on that side. */
const MENU_VERBS = ['menu', 'back', 'confirm', 'navUp', 'navDown', 'navLeft', 'navRight', 'tabPrev', 'tabNext']

describe('a controller can reach every verb', () => {
  it('binds every action in the scheme to something', () => {
    for (const s of ACTIONS) {
      expect(BINDINGS.for(s.id).length, `${s.id} has no binding at all`).toBeGreaterThan(0)
    }
  })

  it('puts every non-dev sim verb on the pad', () => {
    // A verb bound only to a key is a verb a pad player cannot perform, and it
    // fails silently — the game simply never does that thing for them. `fixed`
    // marks the dev-only verbs, which are deliberately keyboard-only.
    for (const s of ACTIONS) {
      if (s.fixed || s.bit === undefined) continue
      expect(padBindings(s.id).length, `${s.id} is unreachable on a pad`).toBeGreaterThan(0)
    }
  })

  it('puts every menu verb on the pad', () => {
    for (const id of MENU_VERBS) {
      expect(padBindings(id).length, `${id} is unreachable on a pad`).toBeGreaterThan(0)
    }
  })

  it('leaves no CAMERA verb that only the mouse can perform', () => {
    // The same hole as reach, one layer out and found the same way. The wheel
    // has three jobs in `input.onWheel` — claim a tool, push a held object,
    // zoom the camera — and the pad had been given exactly one of them. Camera
    // distance carries no bit and touches no `InputFrame` field at all (it is
    // pure client state), so every assertion in this file walked straight past
    // it while a pad player's camera sat wherever it started, forever.
    expect(padBindings('cameraFraming').length, 'camera distance is unreachable on a pad').toBeGreaterThan(0)
  })

  it('keeps the framing button off the aiming stick', () => {
    // Not a nitpick: R3 is a click on the stick that aims, so binding a
    // mid-fight verb there costs a little accuracy every press, in a game
    // whose whole weapon story is that the crosshair is the truth (ADR 0014).
    // The choice is cheap to make and invisible to lose, which is exactly the
    // kind that gets undone by a later tidy-up.
    for (const b of padBindings('cameraFraming')) {
      expect(b.code, 'framing must not sit on R3/L3').not.toBe(PAD.R3)
      expect(b.code, 'framing must not sit on R3/L3').not.toBe(PAD.L3)
    }
  })

  it('leaves no sim-facing verb that only the mouse or keyboard can perform', () => {
    // The wider net, and it is the one that caught something: the sim-verb
    // check above only covers actions carrying a `Buttons` bit, and `reach` —
    // push/pull a held object — is NOT a bit. It is its own `InputFrame` field,
    // so it slipped past every "is this pad-reachable" assertion we had while
    // being just as much a thing the player does. A pad could grab a crate and
    // never move it.
    //
    // Anything that reaches `InputFrame` belongs here, whatever shape it takes.
    for (const id of ['reachIn', 'reachOut']) {
      expect(padBindings(id).length, `${id} is unreachable on a pad`).toBeGreaterThan(0)
    }
  })

  it('reuses LB/RB across contexts rather than spending two more buttons', () => {
    // Reach on LB/RB and tab-cycling on LB/RB is not a conflict, because
    // `tabPrev`/`tabNext` are live only in `menu` and reach only in play. This
    // is the context stack doing the job it exists for, and it is worth pinning
    // — the day someone gives `tabNext` a gameplay context, reach starts
    // firing every time the player cycles a tab, and nothing would say so.
    for (const id of ['reachIn', 'reachOut']) {
      for (const b of padBindings(id)) {
        expect(BINDINGS.conflicts(id, b, ACTIONS).map((c) => c.id), `${id} clashes`).toEqual([])
      }
    }
  })
})

describe('the menu opens and — the part that is easy to miss — closes', () => {
  it('makes every menu verb live in the menu context', () => {
    // `menu` is EXCLUSIVE: while it is pushed nothing below it is read. So an
    // action that drives the menu but forgot to list `menu` among its contexts
    // is dead exactly when it is needed, and perfectly alive in testing right
    // up until you open the screen it belongs to.
    const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
    map.contexts.push('menu')
    for (const id of MENU_VERBS) {
      expect(map.contexts.live(spec(id)), `${id} is not live in the menu`).toBe(true)
    }
  })

  it('gives a click exactly ONE path into the menu', () => {
    // The double-activation, as a rule rather than as a fix. dead's menu is
    // drawn in the scene (ADR 0017), so a click is routed by POSITION —
    // `input.onPointer` finds the control under the cursor and acts on it. Any
    // menu verb ALSO bound to a mouse button is a second, blind path that
    // fires on whatever happens to be focused, so one click does the thing
    // twice: a toggle goes off and straight back on inside two frames, which
    // is what the crosshair setting was doing.
    //
    // The kit's default is not wrong — with a DOM HUD a click IS the DOM's own
    // event on the DOM's own button. It is wrong HERE, which is exactly what
    // overriding a scheme in content is for.
    for (const id of MENU_VERBS) {
      const mouse = BINDINGS.for(id).filter((b) => b.device === 'mouse')
      expect(mouse, `${id} can be fired by a positionless click as well as by position`).toEqual([])
    }
  })

  it('closes on ESCAPE, which is the only key anyone tries first', () => {
    // The kit deliberately does not bind Esc — during play the browser takes
    // it to exit pointer lock and never delivers the key. `back` is live only
    // in `menu`, and opening the menu is what RELEASES the lock, so by the
    // time this binding can fire Escape is an ordinary key. The general rule
    // holds; this is the one context it does not cover.
    const esc = BINDINGS.for('back').filter((b) => b.device === 'key' && b.code === 'Escape')
    expect(esc.length, 'Escape does not close the menu').toBe(1)
    // …and it must not have leaked anywhere a sim verb could see it.
    for (const s of ACTIONS) {
      if (s.id === 'back') continue
      const clash = BINDINGS.for(s.id).some((b) => b.device === 'key' && b.code === 'Escape')
      expect(clash, `${s.id} also answers to Escape`).toBe(false)
    }
    expect(spec('back').contexts, 'back must stay menu-only').toEqual(['menu'])
  })

  it('leaves at least two ways out', () => {
    // `back` and `menu` both close it. Two, because `back` is rebindable and a
    // player who binds it somewhere unfortunate should not be sealed in.
    const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
    map.contexts.push('menu')
    for (const id of ['back', 'menu']) {
      expect(map.contexts.live(spec(id))).toBe(true)
      expect(padBindings(id).length, `${id} cannot be pressed on a pad`).toBeGreaterThan(0)
    }
  })

  it('mutes every sim verb while the menu is up, however it is bound', () => {
    // The pad version of "a click that confirms a settings row must not also
    // fire the weapon": A confirms, and A is also jump.
    const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
    expect(padBindings('confirm').some((b) => padBindings('jump').some((j) => j.code === b.code))).toBe(true)
    map.contexts.push('menu')
    map.update()
    expect(map.bits()).toBe(0)
  })

  it('never gives two live actions the same pad input in one context', () => {
    // Sharing across contexts is the whole point — A jumps in play and confirms
    // in the menu. Sharing WITHIN one is a double-fire the player cannot
    // diagnose, because both verbs happen and neither looks broken.
    for (const s of ACTIONS) {
      for (const b of padBindings(s.id)) {
        const clash = BINDINGS.conflicts(s.id, b, ACTIONS)
        expect(clash.map((c) => c.id), `${s.id} on pad:${b.code}`).toEqual([])
      }
    }
  })
})

describe('a pad can reach both ends of the camera', () => {
  /** The rig, driven the way the HUD drives it. `zoomTo` bottoms out in the
   *  stock rig's orbit, which needs no renderer to accept a distance. */
  const rig = (): MenuCameraRig => new MenuCameraRig()

  it('offers NO first-person framing, and a see-your-character one', () => {
    // First person was removed by order: a stray look double-tap on a phone
    // cycled into it and the player was stuck in their own head. One framing
    // must still be far enough back to hold a whole body.
    expect(Math.min(...FRAMINGS), 'a first-person framing is back').toBeGreaterThan(1)
    expect(Math.max(...FRAMINGS), 'nothing far enough to see the pawn').toBeGreaterThanOrEqual(6)
  })

  it('opens at the SHOULDER, on every device', () => {
    // This is a game about a body — the ragdoll, the get-up, the flinch, the
    // dismemberment and the whole standing-doll blend are things you can only
    // see from outside your own head. The orbit's own field starts at 0, and
    // opening there hid all of it behind a viewmodel until the player thought
    // to scroll. It was fixed for handhelds first (no wheel, no `Z`, no pad:
    // a state a phone could not leave at all) and is now the opening framing
    // everywhere. Observed through the ring rather than a private field:
    // opening at SHOULDER means the first press steps to WIDE.
    expect(rig().cycleFraming(), 'desktop did not open at the shoulder').toBe(FRAMINGS[1])

    // …and the handheld case it was first written for has not regressed.
    const saved = new Map<string, PropertyDescriptor | undefined>()
    const stub = (name: string, value: unknown): void => {
      saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    }
    stub('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' }))
    stub('window', { ontouchstart: null })
    stub('navigator', { maxTouchPoints: 5 })
    try {
      expect(rig().cycleFraming(), 'a handheld did not open at the shoulder').toBe(FRAMINGS[1])
    } finally {
      for (const [name, desc] of saved) {
        if (desc) Object.defineProperty(globalThis, name, desc)
        else delete (globalThis as Record<string, unknown>)[name]
      }
    }
  })

  it('reaches every framing by pressing one button, and wraps', () => {
    // The whole affordance: a pad has no wheel, so the ONLY way back to a
    // framing you left is to keep pressing. A ring that did not wrap would
    // strand a player at the far end with no way home.
    const r = rig()
    const seen = FRAMINGS.map(() => r.cycleFraming())
    expect(new Set(seen).size, 'a press repeated a framing').toBe(FRAMINGS.length)
    expect(new Set(seen)).toEqual(new Set(FRAMINGS))
    expect(r.cycleFraming(), 'the ring does not wrap').toBe(seen[0])
  })

  it('starts by stepping AWAY from first person', () => {
    // The orbit starts at 0. A ring that began by asking for 0 would make the
    // player's first press do nothing at all, which reads as an unbound
    // button — and there is no prompt on a pad to say otherwise.
    expect(rig().cycleFraming(), 'the first press must move the camera').not.toBe(0)
  })

  it('sends the next press to the play camera after the wheel has been used', () => {
    // Two devices, one orbit. The wheel moves the distance somewhere the ring
    // has no index for, so without this the next framing press steps to
    // whichever entry happened to be next — which, if that is where the wheel
    // already left you, looks exactly like a dead button.
    const r = rig()
    r.cycleFraming()
    r.cycleFraming() // deep in the ring
    r.zoom(1) // …then the wheel takes over
    expect(r.cycleFraming(), 'a post-wheel press must land on the play camera').toBe(FRAMINGS[0])
  })

  it('never lets the wheel zoom into first person', () => {
    const r = rig()
    for (let i = 0; i < 30; i++) r.zoom(-1)
    const t = r.debug()['target'] as number
    expect(t, 'the wheel reached first person').toBeGreaterThan(1)
  })

  it('does not move the play camera while the character portrait is up', () => {
    // `target` is the menu's portrait blend. The framing action is gated out of
    // the menu by its contexts, but the rig refuses anyway — the same belt the
    // wheel already wears, and for the same reason: whatever else is true, the
    // menu owns the camera while it is showing your character.
    const r = rig()
    // Read the orbit BEFORE the portrait goes up: the rig opens at SHOULDER
    // now, so "did not move" is a comparison, not a zero.
    const before = (r.debug() as { target: number }).target
    r.target = 1
    const d = r.cycleFraming()
    expect(d, 'the ring still advances').not.toBe(0)
    expect((r.debug() as { target: number }).target, 'but the orbit must not have moved').toBe(before)
  })
})

describe('every settings control is operable without a pointer', () => {
  const cats = buildSettings(fakeSpecs(), new ActionMap(ACTIONS, BINDINGS, stubRaw()))
  // Across sub-tab PAGES as well as groups (ADR 0022) — Controls is a page per
  // device now, and a walk that only knew about `groups` would silently stop
  // checking every control on the screen a pad player uses most.
  const controls: Control[] = cats.flatMap((c) =>
    (c.pages ? c.pages.flatMap((p) => [...p.groups]) : (c.groups ?? [])).flatMap((g) => [...g.controls]),
  )

  it('has controls to operate', () => {
    expect(controls.length).toBeGreaterThan(0)
  })

  it('adjusts every value control with left/right alone', () => {
    // Left/Right on a focused control adjusts it rather than moving away from
    // it — the console convention, and the only thing that makes a slider
    // usable with a stick, since there is no second axis to drag.
    //
    // This watches what `set` is CALLED with rather than reading the value
    // back, because node has no localStorage: the store's writers no-op by
    // design (`ui-settings.test.ts` pins that they survive it), so a read-back
    // would report every persisted control as immovable and tell us nothing
    // about the adjustment path. What is under test here is the path.
    for (const c of controls) {
      if (c.kind === 'rebind') continue
      let got: unknown = undefined
      const before = c.get()
      const spy = { ...c, set: (v: never) => (got = v) } as Control
      // Exactly what `MenuShell.adjust` does for one nudge right.
      if (spy.kind === 'toggle') spy.set(!spy.get())
      else if (spy.kind === 'choice') spy.set((spy.get() + 1) % spy.options.length)
      else if (spy.kind === 'slider') spy.set(Math.min(spy.max, spy.get() + spy.step))
      expect(got, `${c.id} produced no new value`).toBeDefined()
      expect(got, `${c.id} did not move`).not.toBe(before)
    }
  })

  it('never leaves a slider that one nudge cannot move', () => {
    // A step that rounds away against its own range is a control the player
    // pushes and watches do nothing. Both ends, because a slider at its max
    // must still answer to a nudge LEFT.
    for (const c of controls) {
      if (c.kind !== 'slider') continue
      expect(c.step, `${c.id} has a zero step`).toBeGreaterThan(0)
      expect(c.max - c.min, `${c.id} has no range`).toBeGreaterThanOrEqual(c.step)
      expect(c.format(c.min)).not.toBe(c.format(c.min + c.step))
    }
  })

  it('leaves no control kind that only a mouse can work', () => {
    // The four kinds map onto the four things a pad can do to a focused row:
    // toggle it, step it, slide it, or capture into it. A fifth kind would
    // need a fifth answer, and the honest place to notice that is here.
    const kinds = new Set(controls.map((c) => c.kind))
    for (const k of kinds) expect(['toggle', 'choice', 'slider', 'rebind']).toContain(k)
  })
})

// --- helpers -------------------------------------------------------------

/** A pad that reads as present but untouched — enough to build an ActionMap
 *  when the test is about the TABLE rather than about device state. */
function stubRaw() {
  const pad = { button: () => false, axisRaw: () => 0 } as unknown as GamepadReader
  return { key: () => false, mouse: () => false, wheel: () => 0, pad }
}

function fakeSpecs(): SettingSpec[] {
  return [
    { key: 'gfx', label: 'Graphics', options: ['off', 'low', 'medium', 'high'], initial: 2, onSelect: () => {} },
  ]
}

/**
 * ADR 0021 — the same question, asked of the two halves that had no table at
 * all: driving, and items.
 *
 * Both were reachable only through verbs that belonged to something else. The
 * handbrake was the pawn's JUMP bit, so the rebinding screen offered "Jump /
 * ascend" and moving one moved the other. Flip-upright rode `flyToggle`, which
 * is `fixed` and keyboard-only, so a pad player who rolled the truck was
 * finished. Unhitch was a raw `keydown` gated on pointer lock, which a pad
 * player never has — hitch a trailer with a controller and you owned it.
 */

/** Everything a mode needs before a player can be dropped into it. */
const MODES: Array<{ name: string; context: string; verbs: string[] }> = [
  {
    name: 'driving',
    context: 'vehicle',
    verbs: ['throttle', 'brake', 'steerLeft', 'steerRight', 'handbrake', 'exitVehicle'],
  },
  {
    name: 'on foot',
    context: 'gameplay',
    verbs: ['moveForward', 'moveBack', 'moveLeft', 'moveRight', 'jump', 'interact'],
  },
]

describe('every MODE is complete on both devices', () => {
  it('leaves no mode a player can enter and not operate', () => {
    // The generalised version of every bug in this file's history: a verb
    // exists, is correct, and is reachable on nothing the player is holding.
    // Asked per mode rather than per action, because "can I drive" is not
    // answerable by looking at one row.
    for (const { name, context, verbs } of MODES) {
      const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
      if (context !== 'gameplay') map.contexts.push(context)
      for (const id of verbs) {
        const s = spec(id)
        expect(map.contexts.live(s), `${id} is not live while ${name}`).toBe(true)
        expect(BINDINGS.for(id).some((b) => classOf(b) === 'kbm'), `${id} is unreachable on a keyboard`).toBeTruthy()
        expect(BINDINGS.for(id).some((b) => classOf(b) === 'pad'), `${id} is unreachable on a pad`).toBeTruthy()
      }
    }
  })

  it('lets a driver get out, right the truck, and drop a trailer — on a pad', () => {
    // The three that stranded somebody. `exitVehicle` because a mode you
    // cannot leave is a trap; the other two because each was silently bound to
    // nothing a controller has.
    for (const id of ['exitVehicle', 'flipUpright', 'unhitch']) {
      expect(padBindings(id).length, `${id} is unreachable on a pad`).toBeGreaterThan(0)
      expect(spec(id).fixed, `${id} is hidden from the rebinding screen`).not.toBe(true)
    }
  })

  it('gives the item verbs a home on both devices', () => {
    // Desktop gets the digit row, which is where every game has put "give me
    // that one" for thirty years. A pad has no digits and one spare button, so
    // it cycles — different affordance, same reachability.
    for (const id of ['slot1', 'slot2', 'slot3']) {
      expect(BINDINGS.for(id).some((b) => b.device === 'key' && String(b.code).startsWith('Digit')), `${id} is not on a digit`).toBe(true)
    }
    expect(padBindings('slotNext').length, 'a pad cannot change item').toBeGreaterThan(0)
    expect(padBindings('dropItem').length, 'a pad cannot put anything down').toBeGreaterThan(0)
  })

  it('never lets one input mean two things AT ONCE, in any mode', () => {
    // The whole scheme rests on this. Sharing ACROSS modes is the point — RT
    // fires on foot and accelerates in a car — and sharing WITHIN one is a
    // double-fire the player cannot diagnose, because both verbs happen and
    // neither looks broken.
    for (const s of ACTIONS) {
      for (const b of BINDINGS.for(s.id)) {
        const clash = BINDINGS.conflicts(s.id, b, ACTIONS)
        expect(clash.map((c) => c.id), `${s.id} on ${b.device}:${b.code}`).toEqual([])
      }
    }
  })

  it('keeps the digit row for the player, unconditionally', () => {
    // THE HISTORY, because the current answer looks too obvious to test. The
    // tool switcher held Digit1-3 outside the binding table entirely — a
    // creative-mode affordance occupying the three most valuable keys on a
    // desktop keyboard during play. ADR 0021 moved it behind a `build` context
    // so the digits went to whichever mode was up; ADR 0076 removed the build
    // tools, so there is no other mode to lose them to.
    //
    // What this now guards is that the retirement was COMPLETE. A leftover
    // `build` in any action's contexts would be dead weight that reads as a
    // live mode to the next person, and — because `build` is no longer
    // EXCLUSIVE — one that silently stopped shadowing anything.
    const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
    for (const id of ['slot1', 'slot2', 'slot3', 'moveForward', 'jump', 'fire']) {
      expect(map.contexts.live(spec(id)), `${id} is not live on foot`).toBe(true)
    }
    const stale = ACTIONS.filter((a) => (a.contexts as readonly string[]).includes('build')).map((a) => a.id)
    expect(stale, 'the build context outlived the build mode').toEqual([])
  })
})
