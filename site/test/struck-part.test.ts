import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, type V3 } from '@schizo/engine'
import { registerAll } from './fixtures'

/**
 * ADR 0069's probe harness: the struck part is GEOMETRIC (the bullet segment
 * tested against the posed doll), the damage zone follows the part, stacked
 * hits suppress, and a downed body's hit is a localized jolt. Each behavior
 * lands with a measurement, not an adjective (the body package's rule).
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 21, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const target = seq.spawn('pawn', [0, 1, 0], qIdent(), 2)
  world.step(seq.drain())
  for (let t = 0; t < 90; t++) world.step() // settle on its feet
  return { world, target }
}

const partPos = (world: SimWorld, id: number, part: string): V3 =>
  world.entities.get(id)!.ctx.part(part).position()

let seqN = 900
const hit = (world: SimWorld, target: number, point: V3, dir: V3, amount: number, impulse: number): void => {
  world.step([
    { seq: seqN++, op: { t: 'hit', target, part: 'body', point, dir, amount, impulse, kind: 'bullet', source: 0 } },
  ])
}

interface DollView {
  clutchPart: string
  clutchRight: boolean
  stagger: number
  mode: number
  tone: Record<string, number>
}
const st = (world: SimWorld, id: number): { health: number; doll: DollView } =>
  world.entities.get(id)!.state as unknown as { health: number; doll: DollView }

describe('the struck part is geometric (ADR 0069)', () => {
  it('a forearm hit reacts as the ARM it crossed — clutch, slack, chest damage', async () => {
    const { world, target } = await setup()
    const fa = partPos(world, target, 'foreArmR')
    hit(world, target, fa, [0, 0, -1], 50, 10)
    const s = st(world, target)
    expect(s.health).toBe(50) // arm = chest lane, no leg discount, no head bonus
    expect(['foreArmR', 'armR']).toContain(s.doll.clutchPart)
    expect(s.doll.clutchRight).toBe(false) // the OPPOSITE hand crosses to a struck right arm
    expect(s.doll.tone.armR).toBeLessThan(s.doll.tone.armL) // the struck arm went slack
  })

  it('a headshot is geometric: the head part kills, the old band graze only wings', async () => {
    const a = await setup()
    const head = partPos(a.world, a.target, 'head')
    hit(a.world, a.target, head, [0, 0, -1], 50, 10)
    expect(st(a.world, a.target).health).toBe(0) // HEADSHOT_LETHAL, by actual geometry

    // Head HEIGHT but off the head's side — inside the fat capsule, crossing
    // no part: the band would have called this a headshot; geometry demotes
    // the graze to chest. The precision contract is the whole point.
    const b = await setup()
    hit(b.world, b.target, [head[0] + 0.28, head[1], head[2]], [0, 0, -1], 50, 10)
    expect(st(b.world, b.target).health).toBe(50)
  })

  it('stacked hits SUPPRESS: the third quick rifle round earns the stumble one never buys', async () => {
    const { world, target } = await setup()
    const chest = partPos(world, target, 'torso')
    hit(world, target, chest, [0, 0, -1], 5, 4) // rifle-class: impulse 4, far under the 40 shelf
    hit(world, target, chest, [0, 0, -1], 5, 4)
    expect(st(world, target).doll.stagger).toBe(0) // two hits: flinches only
    hit(world, target, chest, [0, 0, -1], 5, 4)
    expect(st(world, target).doll.stagger).toBeGreaterThan(0) // the shelf
  })

  it('a hit on a DOWN body is a localized jolt: the part flies, the corpse stays', async () => {
    const { world, target } = await setup()
    const chest = partPos(world, target, 'torso')
    hit(world, target, chest, [0, 0, -1], 100, 10) // dead in one
    expect(st(world, target).health).toBe(0)
    for (let t = 0; t < 120; t++) world.step() // let the corpse settle
    expect(st(world, target).doll.mode).toBe(1)

    const before = partPos(world, target, 'body')
    const fa = partPos(world, target, 'foreArmR')
    hit(world, target, fa, [0, 0, -1], 5, 10)
    const v = world.entities.get(target)!.ctx.part('foreArmR').velocity()
    const partSpeed = Math.hypot(v[0], v[1], v[2])
    expect(partSpeed).toBeGreaterThan(1.2) // the amplified DOWN_KICK threw the limb…
    for (let t = 0; t < 10; t++) world.step()
    const after = partPos(world, target, 'body')
    const bodyMoved = Math.hypot(after[0] - before[0], after[2] - before[2])
    expect(bodyMoved).toBeLessThan(0.2) // …and the bullet-class shove no longer bowls the corpse
  })
})
