import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { BUFF_DAMAGE, BUFF_KILL } from '../../content/creatures/powerups'
import { buffLabel } from '../../content/ui/hud/wave.view'

/**
 * Variant TTK + the three drops. The old contract dumped the bar on every
 * headshot, so tanks and late normals were identical at the dome.
 */
const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

const posOf = (world: SimWorld, id: number): [number, number, number] => {
  const ent = world.entities.get(id)!
  const t = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
  return [t.x, t.y, t.z]
}

const headshot = (world: SimWorld, z: number, amount: number): void => {
  const p = posOf(world, z)
  world.step([
    {
      seq: 1,
      op: {
        t: 'hit', target: z, part: 'body',
        point: [p[0], p[1] + 0.6, p[2]], dir: [0, 0, -1],
        amount, impulse: 0, kind: 'bullet', source: 0,
      },
    },
  ])
}

const bodyShot = (world: SimWorld, z: number, amount: number): void => {
  const p = posOf(world, z)
  world.step([
    {
      seq: 1,
      op: {
        t: 'hit', target: z, part: 'body',
        point: [p[0], p[1], p[2]], dir: [0, 0, -1],
        amount, impulse: 0, kind: 'bullet', source: 0,
      },
    },
  ])
}

describe('variant combat', () => {
  it('a tank survives a deagle to the dome', async () => {
    const { world, seq } = await setup()
    const z = seq.spawn('zombie-tank', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()
    headshot(world, z, 50)
    const st = world.entities.get(z)!.state as { health: number }
    expect(st.health, 'one headshot is not a tank').toBeGreaterThan(0)
    expect(st.health, 'but it still hurt').toBeLessThan(180)
  })

  it('a late normal no longer dumps on a rifle head', async () => {
    const { world, seq } = await setup()
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0, { wave: 12 })
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()
    headshot(world, z, 18)
    const st = world.entities.get(z)!.state as { health: number }
    expect(st.health, 'wave 12 is past the one-tap window').toBeGreaterThan(0)
  })

  it('insta-kill dumps a tank on a body tap', async () => {
    const { world, seq } = await setup()
    seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    const z = seq.spawn('zombie-tank', [4, 0.9, 0], qIdent(), 0)
    seq.spawn('powerup', [0, 0.9, 0], qIdent(), 0, { kind: BUFF_KILL })
    world.step(seq.drain())
    for (let t = 0; t < 8; t++) world.step()
    expect([...world.entities.values()].some((e) => e.defName === 'powerup'), 'walked over it').toBe(false)
    bodyShot(world, z, 1)
    expect((world.entities.get(z)!.state as { health: number }).health).toBe(0)
  })

  it('double damage doubles a body shot', async () => {
    const { world, seq } = await setup()
    seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    const z = seq.spawn('zombie-tank', [4, 0.9, 0], qIdent(), 0)
    seq.spawn('powerup', [0, 0.9, 0], qIdent(), 0, { kind: BUFF_DAMAGE })
    world.step(seq.drain())
    for (let t = 0; t < 8; t++) world.step()
    bodyShot(world, z, 18)
    const st = world.entities.get(z)!.state as { health: number }
    expect(st.health, '18 × 2 off 180').toBe(144)
  })

  it('closes from 20 m — smell range, not only the 12 m gaze', async () => {
    const { world, seq } = await setup()
    seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    const z = seq.spawn('zombie', [20, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    const x0 = posOf(world, z)[0]
    for (let t = 0; t < 240; t++) world.step()
    expect(posOf(world, z)[0], 'walked in from outside SENSE_RANGE').toBeLessThan(x0 - 2)
  }, 30_000)
})

describe('buff notice', () => {
  it('names the drop and the seconds left', () => {
    expect(buffLabel({ wave: 3, kills: 0, target: 16, pauseCd: 0, points: 0, buff: 1, buffLeft: 1199 })).toBe('insta-kill  20s')
    expect(buffLabel({ wave: 3, kills: 0, target: 16, pauseCd: 0, points: 0 })).toBe('')
  })
})
