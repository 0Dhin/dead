import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { AnimState, Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import type { EmitterDriveState, ParticleEmitter } from '@schizo/client/def'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { DEAD_SCHEME } from '../../content/ui/bindings.view'
import { LAYOUT } from '../../content/world/layout'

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
  /**
   * Hold the thruster. A granted flight is a HELD jump, not a toggle
   * (ADR 0077): the first ticks are an ordinary jump, thrust picks up once the
   * coyote window closes, and letting go drops you.
   *
   * `move: [0, 1, 0]` is the fly branch's own vertical wish — jump gets you
   * airborne, the wish is what climbs.
   */
  const thrust = (ticks: number, buttons = 0): void =>
    run(ticks, { ...neutralInput(), buttons: Buttons.JUMP | buttons, move: [0, 1, 0] })
  /** Let go — the whole of "stop flying". */
  const release = (ticks: number): void => run(ticks)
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
  return { world, seq, pawn, run, st, thrust, release, y, wear }
}

describe('flight is something you wear', () => {
  it('refuses to take off with nothing on your back', async () => {
    const { run, st, thrust, y } = await setup()
    run(120) // land and settle
    const rest = y()

    expect(st().canFly, 'a bare pawn claims it can fly').toBe(false)
    // Hold the thruster for a second. A packless pawn gets one ordinary jump
    // out of it and nothing else — the flag test alone would pass against a
    // pawn that flew anyway, so the height is the assertion that matters.
    thrust(60)
    expect(st().flying, 'a packless pawn engaged the thruster').toBe(false)
    run(90)
    expect(y(), 'a packless pawn left the ground').toBeLessThan(rest + 0.5)
  })

  it('takes off on a HELD jump, and climbs', async () => {
    const { run, st, thrust, y, wear } = await setup()
    run(120)
    const rest = y()
    wear()

    expect(st().canFly, 'the worn pack did not grant flight').toBe(true)
    thrust(60)
    expect(st().flying, 'holding jump with a pack on did not thrust').toBe(true)
    expect(y(), 'the pack granted the flag but not the lift').toBeGreaterThan(rest + 2)
  })

  it('stops the moment you let go — it is a hold, not a toggle', async () => {
    // The feel decision, asserted: thrust is a resource you are spending, and
    // a latch would let you take off and forget. A toggle would leave `flying`
    // true here and the pawn hovering on a button nobody is pressing.
    const { run, st, thrust, release, y, wear } = await setup()
    run(120)
    wear()
    thrust(60)
    expect(st().flying).toBe(true)
    const high = y()
    release(2)
    expect(st().flying, 'still flying after letting go').toBe(false)
    release(120)
    expect(y(), 'let go and kept the altitude').toBeLessThan(high - 1)
  })

  it('drops you when the pack comes off in mid-air', async () => {
    const { pawn, seq, run, st, thrust, y, wear } = await setup()
    run(120)
    wear()
    thrust(45)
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
    thrust(240) // still asking for thrust, and getting none
    expect(y(), 'the pawn kept its altitude after losing the pack').toBeLessThan(high - 1)
    expect(y(), 'it did not come all the way down').toBeLessThan(2)
  })

  it('burns the tank while thrusting and refills it on the ground', async () => {
    const { run, st, thrust, release, wear } = await setup()
    run(120)
    wear()
    expect(st().flyFuel, 'a fresh pawn starts short of fuel').toBe(1)

    thrust(120)
    const spent = st().flyFuel as number
    expect(spent, 'two seconds of flight cost nothing').toBeLessThan(1)

    // Boost costs more per tick than cruise — the tank prices the speed.
    const beforeBoost = st().flyFuel as number
    thrust(60, Buttons.BOOST)
    const boostCost = beforeBoost - (st().flyFuel as number)
    expect(boostCost, 'boost burned no more than cruising').toBeGreaterThan(((1 - spent) / 120) * 60)

    // Let go, land, and wait: the ground is the recharge.
    release(400)
    expect(st().flyFuel, 'the tank did not refill on the ground').toBe(1)
  })

  it('cuts the thrust when the tank runs dry, and refuses to restart it', async () => {
    const { run, st, thrust, wear } = await setup()
    run(120)
    wear()
    // Boost drains a full tank in ~240 ticks; give it room and stay on the
    // button the whole way, which is also the case that matters — you find out
    // it is empty while you are still asking for thrust.
    thrust(400, Buttons.BOOST)
    expect(st().flyFuel, 'the tank never emptied — retune the test, not the game').toBe(0)
    expect(st().flying, 'still flying on an empty tank').toBe(false)

    // Still holding, still nothing. A dry tank that answered every frame would
    // read as a stuttering button rather than an empty one.
    thrust(30)
    expect(st().flying, 'an empty tank answered the thruster').toBe(false)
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

describe('the thrusters (ADR 0077)', () => {
  /**
   * The flame is declared in the VIEW and driven by the WEARER's replicated
   * anim state, so what is testable headless is the declaration and its
   * predicate — the pixels are not, and are owed to eyes.
   */
  const view = views.jetpack as { emitters?: Record<string, ParticleEmitter> }
  const all = (): ParticleEmitter[] => Object.values(view.emitters ?? {})
  /** The fire half — the exhaust below is the same plume's other material. */
  const flames = (): ParticleEmitter[] => all().filter((e) => e.emissive === true)

  it('burns from both nozzles, and only while the wearer flies', () => {
    expect(flames(), 'the pack lost a thruster').toHaveLength(2)
    for (const em of all()) {
      // Idle pawn, worn pack: nothing. This is the assertion that would catch
      // a predicate rewritten to read the PACK's own (permanently idle) lanes
      // — which would burn never, or, inverted, burn always.
      expect(em.drive!({ ...DRIVE, worn: { animState: AnimState.NORMAL, animFlags: 0 } })).toBe(0)
      expect(em.drive!({ ...DRIVE, worn: { animState: AnimState.FLY, animFlags: 0 } })).toBe(1)
      // Dropped on the floor with nobody wearing it, a jetpack does not burn.
      expect(em.drive!({ ...DRIVE, worn: null }), 'a loose pack was on fire').toBe(0)
    }
  })

  it('throws DOWN in its own frame, blooms, and guts', () => {
    for (const em of flames()) {
      // −Y in the PACK's frame, not the world's: a pack lying on a deck must
      // jet along its own axis, not through its own side.
      expect(em.jet![1], 'the plume is not pointing down the pack').toBeLessThan(0)
      expect(em.jet![0]).toBe(0)
      expect(em.jet![2]).toBe(0)
      // Additive + over the post chain's 1.15 threshold is what makes it read
      // as fire rather than as orange paper.
      expect(em.emissive, 'the flame does not bloom').toBe(true)
      expect(em.ramp!.length, 'a flame without a ramp is a puff').toBeGreaterThan(2)
      // The two things that separate this from a particle demo.
      expect(em.texture, 'the flame is drawing the smoke sprite').toBe('flame')
      expect(em.flicker ?? 0, 'a steady flame reads as a decal').toBeGreaterThan(0)
    }
  })

  it('lights the world ONCE, not once per nozzle', () => {
    // Fire that does not light the ground is a decal of fire — but two point
    // lights 16 cm apart are one light at twice the cost.
    const lit = flames().filter((e) => e.light !== undefined)
    expect(lit, 'the flame casts no light at all').toHaveLength(1)
    expect(lit[0].light!.range).toBeGreaterThan(0)
    expect(lit[0].light!.intensity).toBeGreaterThan(0)
  })

  it('fires one plume per modelled nozzle, at the nozzles', () => {
    // The pack draws two nozzles (view.ts bones). Two emitters that both sat
    // at x 0 would read as one plume out of the pack's middle.
    const xs = flames().map((e) => e.offset![0])
    expect(xs[0]).toBe(-xs[1])
    expect(Math.abs(xs[0]), 'the plumes are not spread to the nozzles').toBeGreaterThan(0.05)
    // Below the proxy box's centre — the nozzles hang under it.
    for (const em of all()) expect(em.offset![1]).toBeLessThan(0)
  })

  it('trails smoke that is NOT additive', () => {
    // The exhaust has to be its own emitter: additive blending has no dark, so
    // a grey stop on the flame's ramp would brighten the scene where it should
    // dirty it. If this ever becomes emissive, the smoke has silently turned
    // into more fire.
    const smoke = all().filter((e) => e.emissive !== true)
    expect(smoke, 'the pack lost its exhaust').toHaveLength(1)
    expect(smoke[0].ramp, 'smoke does not want a fire ramp').toBeUndefined()
    expect(smoke[0].life, 'the smoke should outlive the flame').toBeGreaterThan(
      Math.max(...flames().map((f) => f.life)),
    )
    expect(smoke[0].soft, 'grey alpha needs the depth fade the flame does not').toBe(true)
  })
})

describe('the jetpack needs no key of its own', () => {
  it('is not an action — thrust is a HELD jump', () => {
    // It had one (`jetpack` on X, inherited from the dev fly toggle) and that
    // was a verb the player had to be told about, on a key nobody would guess,
    // costing the pad a pair it could not afford. `pawn.ts` engages a granted
    // flight off the jump bit, so the binding is one every player already has.
    expect(DEAD_SCHEME.actions.find((a) => a.id === 'jetpack'), 'the jetpack grew a key again').toBeUndefined()
    const jump = DEAD_SCHEME.actions.find((a) => a.id === 'jump')
    expect(jump, 'jump is the jetpack verb now and it is missing').toBeDefined()
    expect(jump!.bit).toBe(Buttons.JUMP)
    const binds = DEAD_SCHEME.defaults.jump ?? []
    expect(binds.some((b) => b.device === 'key'), 'no key').toBe(true)
    expect(binds.some((b) => b.device === 'pad'), 'unreachable on a pad').toBe(true)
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
