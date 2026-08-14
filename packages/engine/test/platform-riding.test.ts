import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Buttons, LocalSequencer, Registry, SimWorld, box, defineEntity, neutralInput, qIdent } from '../src/index'

/**
 * Moving-platform riding (Wave 3): a pawn standing on a DYNAMIC body inherits
 * its velocity, so it rides a driven truck's bed / a lift instead of being
 * left behind. The pawn script composes the support's velocityAt(contact) into
 * its wish. Here a flat slab is driven along +X and the pawn must travel with
 * it; a still world (static ground) leaves every existing path untouched.
 */

const makeRegistry = (): Registry => {
  const registry = new Registry()
  registerAll(registry) // real player, ground
  // A big flat platform: dynamic (so isDynamic() is true) but gravity-free and
  // rotation-locked, driven purely by the test setting its velocity each tick.
  registry.register(
    'platform',
    defineEntity({
      parts: {
        body: {
          geometry: box(6, 0.4, 6),
          gravityScale: 0,
          lockRotations: true,
          density: 50,
          friction: 1,
        },
      },
    }),
  )
  return registry
}

const setup = async () => {
  const world = await SimWorld.create({ registry: makeRegistry(), seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const plat = seq.spawn('platform', [0, 1, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 2.2, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  for (let t = 0; t < 90; t++) {
    world.setInput(1, neutralInput())
    world.step()
  } // settle the pawn onto the platform (top ≈ 1.2)
  return { world, plat, pawn }
}

const bodyOf = (world: SimWorld, id: number, part: string) =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!.rb

describe('moving-platform riding', () => {
  it('a still pawn rides a slab driven along +X', async () => {
    const { world, plat, pawn } = await setup()
    const platBody = bodyOf(world, plat, 'body')
    const pawnBody = bodyOf(world, pawn, 'body')
    const x0 = pawnBody.translation().x
    const relX0 = pawnBody.translation().x - platBody.translation().x

    // Drive the slab +X at 3 m/s for 2 s; the pawn holds no input.
    for (let t = 0; t < 120; t++) {
      platBody.setLinvel({ x: 3, y: 0, z: 0 }, true)
      world.setInput(1, neutralInput())
      world.step()
    }
    const platBody2 = bodyOf(world, plat, 'body')
    const pawnBody2 = bodyOf(world, pawn, 'body')
    // The pawn travelled with the slab (world +X), not left behind at x0.
    expect(pawnBody2.translation().x - x0).toBeGreaterThan(4)
    // And it stayed put RELATIVE to the slab (didn't slide off the back).
    const relX = pawnBody2.translation().x - platBody2.translation().x
    expect(Math.abs(relX - relX0)).toBeLessThan(0.6)
    // Still standing ON it (didn't sink through or launch).
    expect(pawnBody2.translation().y).toBeGreaterThan(platBody2.translation().y)
  }, 60_000)

  it('a jump off a moving slab carries its momentum', async () => {
    const { world, plat, pawn } = await setup()
    const platBody = bodyOf(world, plat, 'body')
    // Get the slab moving, then jump.
    for (let t = 0; t < 40; t++) {
      platBody.setLinvel({ x: 4, y: 0, z: 0 }, true)
      world.setInput(1, neutralInput())
      world.step()
    }
    const jump = neutralInput()
    jump.buttons = Buttons.JUMP
    world.setInput(1, jump)
    world.step()
    // Airborne now; measure how far it carries over the next 0.4 s with NO
    // input and the slab stopped — pure inherited momentum.
    platBody.setLinvel({ x: 0, y: 0, z: 0 }, true)
    const xa = bodyOf(world, pawn, 'body').translation().x
    for (let t = 0; t < 24; t++) {
      world.setInput(1, neutralInput())
      world.step()
    }
    const xb = bodyOf(world, pawn, 'body').translation().x
    expect(xb - xa).toBeGreaterThan(0.8) // carried the slab's +X, not dropped straight down
  }, 60_000)
})
