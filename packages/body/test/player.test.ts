import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'

/**
 * WoW-style pawn movement: walks on the ground with gravity + jump, sprints,
 * and flies only when fly mode is toggled on (off by default).
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1, { colors: [0xff0000] })
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  const bodyOf = () => {
    const ent = world.entities.get(pawn)!
    const t = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
    return { x: t.x, y: t.y, z: t.z }
  }
  const run = (ticks: number, frame = neutralInput()): void => {
    for (let t = 0; t < ticks; t++) {
      world.setInput(1, frame)
      world.step()
    }
  }
  return { world, pawn, bodyOf, run }
}

describe('player ground movement', () => {
  it('falls to the ground, walks at run speed, sprints, backpedals slower', async () => {
    const { bodyOf, run } = await setup()
    run(120) // fall + settle
    const standing = bodyOf()
    expect(standing.y).toBeGreaterThan(0.75)
    expect(standing.y).toBeLessThan(1.0) // 1.75m capsule center resting on floor

    const walk = neutralInput()
    walk.move = [0, 0, -1]
    run(180, walk) // 3s forward
    const walked = bodyOf()
    const dist = Math.hypot(walked.x - standing.x, walked.z - standing.z)
    expect(dist).toBeGreaterThan(16) // ≈ 7 m/s once ramped
    expect(dist).toBeLessThan(24)
    expect(Math.abs(walked.y - standing.y)).toBeLessThan(0.2) // stays on the floor

    const sprint = { ...walk, buttons: Buttons.BOOST }
    const before = bodyOf()
    run(180, sprint)
    const sprinted = bodyOf()
    expect(Math.hypot(sprinted.x - before.x, sprinted.z - before.z)).toBeGreaterThan(27)

    const back = neutralInput()
    back.move = [0, 0, 1]
    const b0 = bodyOf()
    run(180, back)
    const b1 = bodyOf()
    const backDist = Math.hypot(b1.x - b0.x, b1.z - b0.z)
    expect(backDist).toBeGreaterThan(8)
    expect(backDist).toBeLessThan(16) // slower than forward
  }, 60_000)

  it('jumps from the ground (and only from the ground)', async () => {
    const { bodyOf, run, world } = await setup()
    run(120)
    const standing = bodyOf()

    const jump = neutralInput()
    jump.buttons = Buttons.JUMP
    world.setInput(1, jump)
    world.step()
    let peak = standing.y
    run(90) // ride the arc
    for (let t = 0; t < 90; t++) {
      world.setInput(1, neutralInput())
      world.step()
      peak = Math.max(peak, bodyOf().y)
    }
    // peak was tracked after the arc — re-run properly below
    expect(bodyOf().y).toBeLessThan(standing.y + 0.2) // landed again

    // Track the arc precisely on a second jump — HOLD Space through the
    // ascent (variable-height jump: releasing early cuts the arc short).
    world.setInput(1, jump)
    world.step()
    peak = standing.y
    for (let t = 0; t < 30; t++) {
      world.setInput(1, jump)
      world.step()
      peak = Math.max(peak, bodyOf().y)
    }
    for (let t = 0; t < 60; t++) {
      world.setInput(1, neutralInput())
      world.step()
      peak = Math.max(peak, bodyOf().y)
    }
    expect(peak - standing.y).toBeGreaterThan(0.8) // real jump height
    expect(peak - standing.y).toBeLessThan(1.8)

    // A tapped jump must be visibly SHORTER than a held one.
    world.setInput(1, jump)
    world.step()
    let tapPeak = standing.y
    for (let t = 0; t < 90; t++) {
      world.setInput(1, neutralInput())
      world.step()
      tapPeak = Math.max(tapPeak, bodyOf().y)
    }
    expect(tapPeak - standing.y).toBeLessThan(peak - standing.y - 0.15)

    // Holding jump mid-air must not double-jump.
    world.setInput(1, jump)
    world.step()
    run(10, jump)
    const mid = bodyOf().y
    run(10, { ...jump })
    // still on one arc: height at t=20 ticks < peak of a fresh jump from mid
    expect(bodyOf().y - standing.y).toBeLessThan(1.8)
    expect(mid).toBeGreaterThan(standing.y)
  }, 60_000)

  it('carries a nearby crate at the chest anchor and throws it', async () => {
    const { bodyOf, run, world } = await setup()
    const seq2 = new LocalSequencer(50)
    seq2.spawn('crate', [0, 0.4, -1.6], qIdent(), 0, { size: 0.7 })
    world.step(seq2.drain())
    run(120) // settle both

    // Aim down-forward at the crate and hold GRAB.
    const crateEnt = [...world.entities.values()].find((e) => e.defName === 'crate')!
    const crateBody = () => {
      const t = world.bodies.get(crateEnt.partIds.get('body')!)!.rb.translation()
      return { x: t.x, y: t.y, z: t.z }
    }
    const grab = neutralInput()
    grab.buttons = Buttons.GRAB
    grab.pitch = -0.68
    run(90, grab)

    // Carried: the crate rides the chest anchor [0, 0.05, -0.6] (yaw frame).
    const body = bodyOf()
    const c = crateBody()
    expect(Math.hypot(c.x - body.x, c.y - (body.y + 0.05), c.z - (body.z - 0.6))).toBeLessThan(0.4)

    // Walk forward — it comes along.
    const carryWalk = { ...grab, move: [0, 0, -1] as [number, number, number] }
    run(120, carryWalk)
    const c2 = crateBody()
    const b2 = bodyOf()
    expect(Math.hypot(c2.x - b2.x, c2.z - (b2.z - 0.6))).toBeLessThan(0.6)
    expect(b2.z).toBeLessThan(body.z - 5) // we actually moved

    // Throw: it leaves the hands with real forward speed.
    const throwFrame = { ...grab, buttons: Buttons.GRAB | Buttons.THROW }
    world.setInput(1, throwFrame)
    world.step()
    const v = world.bodies.get(crateEnt.partIds.get('body')!)!.rb.linvel()
    expect(v.z).toBeLessThan(-6)
  }, 60_000)

  it('flies only after toggling fly mode, and lands after toggling off', async () => {
    const { bodyOf, run, world } = await setup()
    run(120)
    const standing = bodyOf()

    // Space without fly mode: jump arc, returns to ground.
    const up = neutralInput()
    up.move = [0, 1, 0]
    run(120, up)
    expect(Math.abs(bodyOf().y - standing.y)).toBeLessThan(1.8)

    // Toggle fly (edge), then ascend.
    const toggle = neutralInput()
    toggle.buttons = Buttons.FLY_TOGGLE
    world.setInput(1, toggle)
    world.step()
    run(120, up)
    expect(bodyOf().y).toBeGreaterThan(standing.y + 5)

    // Toggle off: gravity resumes, pawn falls back to the floor.
    world.setInput(1, toggle)
    world.step()
    run(300)
    expect(bodyOf().y).toBeLessThan(1.0)
  }, 60_000)
})
