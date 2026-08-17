import { describe, expect, it } from 'vitest'
import { ActionMap, Bindings, PAD, type GamepadReader } from '@schizo/client'
import {
  Buttons,
  LocalSequencer,
  Registry,
  SimWorld,
  neutralInput,
  qIdent,
  seatEnterOps,
} from '@schizo/engine'
import { VehicleFlags } from '../../content/vehicles/kit'
import { DEAD_SCHEME } from '../../content/ui/bindings.view'
import { defs } from '../manifest.sim'

/**
 * DRIVING, as a MODE (ADR 0021) — the half of the control scheme that had no
 * table at all.
 *
 * A vehicle used to reinterpret the pawn's own verbs: throttle was the pawn's
 * wish vector, the handbrake was its JUMP bit, and flip-upright rode the
 * dev-only fly toggle. Everything that follows from that was silent — the
 * rebinding screen offered "Jump / ascend" as the only way to move the
 * handbrake, and a pad player who rolled the truck had no button that could
 * right it.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const seq = new LocalSequencer()
  const world: SimWorld = await SimWorld.create({
    registry,
    seed: 3,
    localClient: 1,
    onLocalGearRequest: (id, slot, item) => {
      if (!world.validGear(id, slot, item)) return
      seq.submit({ t: 'gear', id, slot, item })
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const truck = seq.spawn('truck', [0, 0.7, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [3, 1, 3], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  const run = (ticks: number, frame = neutralInput()): void => {
    for (let t = 0; t < ticks; t++) {
      world.setInput(1, frame)
      world.step(seq.drain())
    }
  }
  run(90) // settle onto the suspension
  return { world, seq, truck, pawn, run }
}

/** Board as the driver, through the SAME op builder the hub and both offline
 *  mirrors use (`flows.ts`) — so this exercises the real seat choreography
 *  rather than a test-only shortcut. */
const board = (seq: LocalSequencer, pawn: number, truck: number): void => {
  for (const op of seatEnterOps({ pawnId: pawn, targetId: truck, seat: 'driver', client: 1, drives: true })) {
    seq.submit(op)
  }
}

describe('boarding puts your hands away', () => {
  it('holsters a drawn weapon instead of releasing it into the road', async () => {
    // `resetForSeat` used to set `st.weapon = null` with no gear op. A wielded
    // weapon is not WORN — the pawn pins it to the hand every tick — so
    // nulling it simply stopped the pin and left a loose dynamic body in
    // mid-air at hand height. Getting into a truck dropped your rifle on the
    // tarmac, every time, and nothing said so.
    const { world, seq, truck, pawn, run } = await setup()
    // Well clear of the pawn's own spawn: a weapon within reach of empty hands
    // is taken automatically now (AUTO_PICKUP_RANGE), and these two want it on
    // the BELT, geared by the op below, not snatched off the floor first.
    const GUN = seq.spawn('deagle', [3, 0.5, 9], qIdent(), 0)
    run(60)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    // Draw it, so it is genuinely in the hand rather than on the belt.
    run(1, { ...neutralInput(), slot: 1 })
    run(12)
    const st = () => world.entities.get(pawn)!.state as Record<string, unknown>
    expect((st().weapon as { entityId: number } | null)?.entityId, 'setup: not holding it').toBe(GUN)

    board(seq, pawn, truck)
    run(30)

    expect(st().weapon, 'still wielding from the driver seat').toBeNull()
    expect(world.entities.get(pawn)!.gear.hipR, 'the gun was left in the road').toBe(GUN)
  })

  it('…and the flashlight goes out with it', async () => {
    // The user-visible half of "put your gun away". The beam was already gated
    // on being wielded, so a switch that survived the holster was invisible
    // until you climbed out and drew the gun again — and it came out lit, with
    // its lens glowing on your hip the whole drive. `WielderCtx.stow` tells the
    // item it is being put away and the deagle turns itself off (ADR 0023).
    const { pawn, world, seq, truck, run } = await setup()
    // Well clear of the pawn's own spawn: a weapon within reach of empty hands
    // is taken automatically now (AUTO_PICKUP_RANGE), and these two want it on
    // the BELT, geared by the op below, not snatched off the floor first.
    const GUN = seq.spawn('deagle', [3, 0.5, 9], qIdent(), 0)
    run(60)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    run(1, { ...neutralInput(), slot: 1 })
    run(12)
    // Switch the light on, then board.
    run(1, { ...neutralInput(), buttons: Buttons.LIGHT })
    run(6)
    const lit = () => (world.entities.get(GUN)!.state as { light: boolean }).light
    expect(lit(), 'setup: the light never came on').toBe(true)

    board(seq, pawn, truck)
    run(30)
    expect(lit(), 'the torch is still burning on a holstered gun').toBe(false)
    expect(world.entities.get(pawn)!.gear.hipR, 'and it should be on the belt').toBe(GUN)
  })
})

describe('the driving verbs are the vehicle’s own', () => {
  const BINDINGS = new Bindings(DEAD_SCHEME.defaults)
  const stubPad = { button: () => false, analog: () => 0, axisRaw: () => 0, stick: () => [0, 0] } as unknown as GamepadReader
  const mapIn = (context: string): ActionMap => {
    const m = new ActionMap(DEAD_SCHEME.actions, BINDINGS, { key: () => false, mouse: () => false, pad: stubPad })
    if (context !== 'gameplay') m.contexts.push(context)
    return m
  }

  it('gives the handbrake and the flip their own rebindable rows', async () => {
    // The rebinding screen used to offer "Jump / ascend" as the only way to
    // move the handbrake, and flip-upright was not offered at all — it rode
    // `flyToggle`, which is `fixed` and keyboard-only. Both are now verbs with
    // their own names, and BOTH still carry the pawn's bits, which is the
    // point: the engine holds `Buttons` opaquely, so what a bit means is the
    // mode's business and driving costs no new engine surface.
    const spec = (id: string) => DEAD_SCHEME.actions.find((a) => a.id === id)
    expect(spec('handbrake')?.bit, 'the handbrake stopped being the JUMP bit').toBe(Buttons.JUMP)
    expect(spec('flipUpright')?.bit).toBe(Buttons.FLY_TOGGLE)
    for (const id of ['handbrake', 'flipUpright', 'unhitch', 'horn']) {
      expect(spec(id)?.fixed, `${id} is hidden from the player`).not.toBe(true)
      expect(BINDINGS.for(id).some((b) => b.device === 'pad'), `${id} is unreachable on a pad`).toBe(true)
    }
  })

  it('mutes every on-foot verb while driving, which is what frees the buttons', async () => {
    // The load-bearing property. If `vehicle` merely ADDED verbs, RT could not
    // be both fire and throttle: `conflicts()` would report the overlap and be
    // right to, because pulling the trigger would fire the gun you are not
    // holding while accelerating.
    const drive = mapIn('vehicle')
    for (const id of ['fire', 'aim', 'jump', 'holster', 'slot1', 'dropItem', 'emote']) {
      const s = DEAD_SCHEME.actions.find((a) => a.id === id)!
      expect(drive.contexts.live(s), `${id} is still live from the driver seat`).toBe(false)
    }
    // …and the things that must survive any mode do.
    for (const id of ['menu', 'cameraFraming', 'devPanel']) {
      const s = DEAD_SCHEME.actions.find((a) => a.id === id)!
      expect(drive.contexts.live(s), `${id} died when the player got in a car`).toBe(true)
    }
  })

  it('shares RT and LT between shooting and driving without a conflict', async () => {
    // Stated as the property rather than as two table rows, because the value
    // is that the CHECKER agrees: two verbs may share an input exactly when no
    // context makes them live together.
    for (const [foot, drive] of [
      ['fire', 'throttle'],
      ['aim', 'brake'],
    ] as const) {
      const shared = BINDINGS.for(foot).filter((b) => b.device === 'pad')
      expect(shared.length, `${foot} has no pad binding to share`).toBeGreaterThan(0)
      for (const b of shared) {
        expect(BINDINGS.for(drive).some((d) => d.device === b.device && d.code === b.code), `${foot}/${drive} drifted apart`).toBe(true)
        expect(BINDINGS.conflicts(foot, b, DEAD_SCHEME.actions).map((c) => c.id), `${foot} clashes`).toEqual([])
      }
    }
    // The accelerator is on a TRIGGER, which is the only analog pedal a pad
    // has. A digital throttle is the loudest tell that a game was built for a
    // keyboard, and no tuning under it helps: the pedal is a switch.
    expect(BINDINGS.for('throttle').some((b) => b.device === 'pad' && b.code === PAD.RT)).toBe(true)
    expect(BINDINGS.for('brake').some((b) => b.device === 'pad' && b.code === PAD.LT)).toBe(true)
  })

  it('steers with the stick’s X only, so one stick is not doing two jobs', async () => {
    // The bug this whole mode exists to fix: `move` came from the left stick,
    // and the vehicle read `-move[2]` as throttle — so on a pad you
    // accelerated and steered with the same thumb, and could not do either
    // cleanly.
    const stickBinds = (id: string) => BINDINGS.for(id).filter((b) => b.device === 'stick')
    expect(stickBinds('steerLeft').map((b) => b.code)).toEqual([0])
    expect(stickBinds('steerRight').map((b) => b.code)).toEqual([0])
    for (const id of ['throttle', 'brake']) {
      expect(stickBinds(id), `${id} is still on a stick axis`).toEqual([])
    }
  })
})

describe('the horn', () => {
  it('sounds while held and reuses a bit the car has no other use for', async () => {
    // `Buttons.THROW` is "throw the thing in your hands" on foot and the horn
    // in a car, which is what the engine carrying bits OPAQUELY buys: a verb
    // that exists only while driving costs no new engine surface. The player
    // never sees the sharing — `throwItem` and `horn` are separate actions in
    // separate contexts, with separate names and separate rebind rows.
    const { world, seq, truck, pawn, run } = await setup()
    board(seq, pawn, truck)
    run(10)
    const flags = () => world.entities.get(truck)!.animFlags
    expect(flags() & VehicleFlags.HORN, 'the horn sounded on its own').toBe(0)
    run(4, { ...neutralInput(), buttons: Buttons.THROW })
    expect(flags() & VehicleFlags.HORN, 'the horn made no noise').not.toBe(0)
    run(4)
    expect(flags() & VehicleFlags.HORN, 'the horn stuck on after release').toBe(0)
  })
})
