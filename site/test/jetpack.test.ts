import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { AnimState } from '@schizo/engine'
import type { EmitterDriveState, ParticleEmitter } from '@schizo/client/def'
import { DEAD_SCHEME } from '../../content/ui/bindings.view'
import { views } from '../manifest.client'

/** A drive state with nothing happening — the fields a flame ignores. */
const DRIVE: EmitterDriveState = {
  worn: null,
  speed: 0,
  forwardSpeed: 0,
  forwardAccel: 0,
  possessed: false,
  animFlags: 0,
  animState: 0,
  wheelSlip: {},
  wheelHeat: {},
}
import { LAYOUT } from '../../content/world/layout'

/**
 * THE JETPACK — flight is something you WEAR (ADR 0076).
 *
 * The thing under test is not "does fly work"; it has always worked, and
 * `packages/client/test/fly-intent.test.ts` pins the pose it draws. What is new
 * is that it is GATED, and the gate is a composition across three files that
 * never mention each other:
 *
 *  · `packages/body` owns the mechanism and reads `PlayerState.canFly`,
 *  · `content/pawn/entity.ts` answers it from what the pawn is wearing,
 *  · `content/gear/jetpack/` is a box with an `attach` spec and no script.
 *
 * Each is inert alone. So the assertions here are deliberately about the
 * SEAM — take off with the pack, refuse without it, and fall out of the sky
 * when either the pack or the tank goes away — rather than about any one of
 * the three, which is where a unit test would have found nothing wrong on the
 * day this broke.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const seq = new LocalSequencer()
  const world: SimWorld = await SimWorld.create({
    registry,
    seed: 3,
    localClient: 1,
    // The offline gear mirror, verbatim from createApp — the gear op is what
    // actually moves an item onto a slot.
    onLocalGearRequest: (id, slot, item) => {
      if (!world.validGear(id, slot, item)) return
      seq.submit({ t: 'gear', id, slot, item })
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())

  const run = (ticks: number, frame = neutralInput()): void => {
    for (let t = 0; t < ticks; t++) {
      world.setInput(1, frame)
      world.step(seq.drain())
    }
  }
  const st = () => world.entities.get(pawn)!.state as Record<string, unknown>
  /** Press the toggle for ONE tick and release. The pawn edge-detects it, so a
   *  held bit would toggle once and then sit there — but a test that held it
   *  would still pass, and later stop passing for a reason nobody could see. */
  const tapFly = (): void => {
    run(1, { ...neutralInput(), buttons: Buttons.FLY_TOGGLE })
    run(1)
  }
  const y = (): number => {
    const e = world.entities.get(pawn)!
    return world.bodies.get(e.partIds.get('body')!)!.rb.translation().y
  }
  /** Wear a pack, the way E would. */
  const wear = (): number => {
    const pack = seq.spawn('jetpack', [0, 0.5, -2], qIdent(), 0)
    run(30)
    seq.submit({ t: 'gear', id: pawn, slot: 'back', item: pack })
    run(5)
    return pack
  }
  return { world, seq, pawn, run, st, tapFly, y, wear }
}

describe('flight is something you wear', () => {
  it('refuses to take off with nothing on your back', async () => {
    const { run, st, tapFly, y } = await setup()
    run(120) // land and settle
    const rest = y()

    expect(st().canFly, 'a bare pawn claims it can fly').toBe(false)
    tapFly()
    expect(st().flying, 'the toggle worked with no pack on').toBe(false)

    // …and it is not merely the FLAG that is off: hold ascend for a second and
    // the body is still on the floor. The flag test alone would pass against a
    // pawn that flew anyway.
    run(60, { ...neutralInput(), move: [0, 1, 0], buttons: Buttons.JUMP })
    run(90)
    expect(y(), 'a packless pawn left the ground').toBeLessThan(rest + 0.5)
  })

  it('takes off wearing one, and climbs', async () => {
    const { run, st, tapFly, y, wear } = await setup()
    run(120)
    const rest = y()
    wear()

    expect(st().canFly, 'the worn pack did not grant flight').toBe(true)
    tapFly()
    expect(st().flying, 'the toggle did nothing with a pack on').toBe(true)

    run(60, { ...neutralInput(), move: [0, 1, 0] })
    expect(y(), 'the pack granted the flag but not the lift').toBeGreaterThan(rest + 2)
  })

  it('drops you when the pack comes off in mid-air', async () => {
    const { pawn, seq, run, st, tapFly, y, wear } = await setup()
    run(120)
    wear()
    tapFly()
    run(45, { ...neutralInput(), move: [0, 1, 0] })
    const high = y()
    expect(high, 'never got airborne, so the drop proves nothing').toBeGreaterThan(3)

    // Take the pack off. THE POINT: the grant is re-read every tick, not
    // captured at takeoff — a permission checked once would leave the pawn
    // hovering on a pack that is no longer there.
    seq.submit({ t: 'gear', id: pawn, slot: 'back', item: null })
    run(5)
    expect(st().canFly).toBe(false)
    expect(st().flying, 'still flying with no pack').toBe(false)

    // It does NOT drop like a stone, and that is right rather than a
    // tolerance: the flight was a VELOCITY, so cutting it leaves the climb's
    // momentum and the pawn coasts to an apex before gravity wins. The first
    // draft of this test asserted a fall within 40 ticks and failed against
    // correct behaviour. What is actually being claimed is that nothing holds
    // the pawn up any more — so let it play out and land.
    run(240, { ...neutralInput(), move: [0, 1, 0] })
    expect(y(), 'the pawn kept its altitude after losing the pack').toBeLessThan(high - 1)
    expect(y(), 'it did not come all the way down').toBeLessThan(2)
  })

  it('burns the tank while flying and refills it on the ground', async () => {
    const { run, st, tapFly, wear } = await setup()
    run(120)
    wear()
    expect(st().flyFuel, 'a fresh pawn starts short of fuel').toBe(1)

    tapFly()
    run(120, { ...neutralInput(), move: [0, 1, 0] })
    const spent = st().flyFuel as number
    expect(spent, 'two seconds of flight cost nothing').toBeLessThan(1)

    // Boost costs more per tick than cruise — the tank prices the speed.
    const beforeBoost = st().flyFuel as number
    run(60, { ...neutralInput(), move: [0, 1, 0], buttons: Buttons.BOOST })
    const boostCost = beforeBoost - (st().flyFuel as number)
    expect(boostCost, 'boost burned no more than cruising').toBeGreaterThan((1 - spent) / 120 * 60)

    // Land and wait: the ground is the recharge.
    tapFly()
    run(400)
    expect(st().flyFuel, 'the tank did not refill on the ground').toBe(1)
  })

  it('cuts the flight when the tank runs dry, and will not restart it', async () => {
    const { run, st, tapFly, wear } = await setup()
    run(120)
    wear()
    tapFly()
    // Boost drains a full tank in ~240 ticks; give it room and stay up.
    run(400, { ...neutralInput(), move: [0, 1, 0], buttons: Buttons.BOOST })
    expect(st().flyFuel, 'the tank never emptied — retune the test, not the game').toBe(0)
    expect(st().flying, 'still flying on an empty tank').toBe(false)

    // A dry tank refuses the toggle too. Without this the player taps X and
    // gets one frame of thrust per press, which reads as a broken button
    // rather than as an empty one.
    tapFly()
    expect(st().flying, 'an empty tank accepted a takeoff').toBe(false)
  })
})

describe('you pick it up the way you pick anything up', () => {
  /**
   * THE PATH A PLAYER ACTUALLY TAKES, and it had never been tested — not for
   * the jetpack, for ANYTHING. dead shipped no wearable before this one, so
   * `attach` → the `back` slot → `E` was live engine machinery with no content
   * exercising it. Everything above this describe reaches the slot through a
   * hand-written gear op, which proves the grant and not the pick-up.
   */
  it('goes on your back on INTERACT, and grants flight from there', async () => {
    const { world, seq, pawn, run, st } = await setup()
    run(60)
    const pack = seq.spawn('jetpack', [0, 0.5, -1.2], qIdent(), 0)
    run(60) // let it settle on the ground in front of the pawn

    // Look down at it, the way you would, and press interact.
    const p = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!.rb.translation()
    const b = world.bodies.get(world.entities.get(pack)!.partIds.get('body')!)!.rb.translation()
    const pitch = Math.atan2(b.y - (p.y + 0.76), Math.abs(b.z - p.z)) // EYE_HEIGHT 0.76
    run(2, { ...neutralInput(), pitch, buttons: Buttons.INTERACT })
    run(20)

    expect(world.entities.get(pawn)!.gear.back, 'E did not put the pack on').toBe(pack)
    // …and wearing it is the whole grant. No second step, no "activate".
    expect(st().canFly, 'worn via E but flight not granted').toBe(true)
  })
})

describe('the pack is reachable and inert', () => {
  it('is placed in the world', () => {
    // A granted power nobody can find is a power that does not exist. This
    // pins that the map still stages one, not where it is — moving it is the
    // studio's business (ADR 0056).
    expect(LAYOUT.filter((p) => p.def === 'jetpack')).toHaveLength(1)
  })

  it('carries no script at all — the grant lives in the pawn', () => {
    // The design claim, asserted rather than described: the item is data. If
    // this fails somebody gave the pack behaviour, and the composition in
    // `content/pawn/entity.ts` is no longer the only place flight is decided.
    const def = defs.jetpack
    expect(def.onTick, 'the jetpack grew a tick').toBeUndefined()
    expect(def.onUse, 'the jetpack grew a use verb').toBeUndefined()
    expect(def.attach?.fits, 'the pack stopped fitting the back slot').toContain('pack')
  })
})

describe('the verb', () => {
  it('is declared, rebindable, and reachable on both devices', () => {
    const spec = DEAD_SCHEME.actions.find((a) => a.id === 'jetpack')
    expect(spec, 'dead lost the jetpack verb').toBeDefined()
    // NOT `fixed`. The dev toggle this replaces was, which is how it escaped
    // the pad-coverage rule for years — a dev affordance may be keyboard-only
    // and a player verb may not.
    expect(spec!.fixed ?? false, 'the jetpack verb is unrebindable').toBe(false)
    const binds = DEAD_SCHEME.defaults.jetpack ?? []
    expect(binds.some((b) => b.device === 'key'), 'no key').toBe(true)
    expect(binds.some((b) => b.device === 'pad'), 'unreachable on a pad').toBe(true)
  })

  it('is the kit BIT, not a new one', () => {
    // A mode costs no engine surface unless it needs a genuinely new payload
    // (ADR 0021). Flight already had a bit; the jetpack reuses it, exactly as
    // the vehicle's flip-upright does.
    const spec = DEAD_SCHEME.actions.find((a) => a.id === 'jetpack')
    expect(spec!.bit).toBe(Buttons.FLY_TOGGLE)
  })
})

describe('the thrusters (ADR 0077)', () => {
  /**
   * The flame is declared in the VIEW and driven by the WEARER's replicated
   * anim state, so what is testable headless is the declaration and its
   * predicate — the pixels are not, and are owed to eyes.
   */
  const view = views.jetpack as { emitters?: Record<string, ParticleEmitter> }

  it('burns from both nozzles, and only while the wearer flies', () => {
    const ems = Object.values(view.emitters ?? {})
    expect(ems, 'the pack lost its thrusters').toHaveLength(2)
    for (const em of ems) {
      // Idle pawn, worn pack: nothing. This is the assertion that would catch
      // a predicate rewritten to read the PACK's own (permanently idle) lanes
      // — which would burn never, or, inverted, burn always.
      expect(em.drive!({ ...DRIVE, worn: { animState: AnimState.NORMAL, animFlags: 0 } })).toBe(0)
      expect(em.drive!({ ...DRIVE, worn: { animState: AnimState.FLY, animFlags: 0 } })).toBe(1)
      // Dropped on the floor with nobody wearing it, a jetpack does not burn.
      expect(em.drive!({ ...DRIVE, worn: null }), 'a loose pack was on fire').toBe(0)
    }
  })

  it('throws DOWN in its own frame, and blooms', () => {
    for (const em of Object.values(view.emitters ?? {})) {
      // −Y in the PACK's frame, not the world's: a pack lying on a deck must
      // jet along its own axis, not through its own side.
      expect(em.jet![1], 'the plume is not pointing down the pack').toBeLessThan(0)
      expect(em.jet![0]).toBe(0)
      expect(em.jet![2]).toBe(0)
      // Additive + over the post chain's 1.15 threshold is what makes it read
      // as fire rather than as orange paper.
      expect(em.emissive, 'the flame does not bloom').toBe(true)
      expect(em.ramp!.length, 'a flame without a ramp is a puff').toBeGreaterThan(2)
    }
  })

  it('fires one plume per modelled nozzle, at the nozzles', () => {
    // The pack draws two nozzles (view.ts bones). Two emitters that both sat
    // at x 0 would read as one plume out of the pack's middle.
    const xs = Object.values(view.emitters ?? {}).map((e) => e.offset![0])
    expect(xs[0]).toBe(-xs[1])
    expect(Math.abs(xs[0]), 'the plumes are not spread to the nozzles').toBeGreaterThan(0.05)
    // Below the proxy box's centre — the nozzles hang under it.
    for (const em of Object.values(view.emitters ?? {})) expect(em.offset![1]).toBeLessThan(0)
  })
})

describe('the build mode is gone (ADR 0076)', () => {
  /**
   * A SOURCE SCAN, and it is the right tool for exactly the reason
   * `touch-wiring.test.ts` gives about its own: `createApp` cannot be built
   * headless (the WebGPU door), and what is being guarded is a LINE — one that
   * a merge can delete with every other test still green. That is the failure
   * this repo has already had once.
   */
  const createApp = readFileSync(new URL('../../packages/client/src/createApp.ts', import.meta.url), 'utf8')

  it('constructs no tools and routes no tool input', () => {
    for (const token of ['ToolController', 'PlaceTool', 'deleteTool', 'grabTool', 'toolActions']) {
      expect(createApp.includes(token), `${token} came back into createApp`).toBe(false)
    }
  })

  it('asks the SIM whether the beam is granted, rather than assuming', () => {
    // The bracket and the input mask must read one truth. A hardcoded `false`
    // here would work today and silently refuse to light up on the day an
    // item grants the beam.
    expect(createApp.includes('pawnMayGrab()'), 'the grant read was removed').toBe(true)
    expect(createApp.includes('grab: false'), 'the bracket gate was hardcoded again').toBe(false)
  })

  it('leaves no build context in the scheme', () => {
    const stale = DEAD_SCHEME.actions.filter((a) => (a.contexts as readonly string[]).includes('build'))
    expect(stale.map((a) => a.id), 'the build context outlived the build mode').toEqual([])
  })
})
