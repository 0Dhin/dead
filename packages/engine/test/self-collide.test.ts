import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, box, defineEntity, fixedJoint, qIdent } from '../src/index'

/**
 * EntityDef.selfCollide === false (schizo ADR 0013): contacts between two parts of
 * the SAME entity instance are dropped in the narrow phase. Everything else —
 * parts vs the world, vs other entities, vs other INSTANCES of the same def —
 * still collides. The rig mirrors the truck's failure mode in miniature: two
 * solid panels welded to a spine so they overlap EACH OTHER but are not
 * jointed to each other (joints only disable contacts across their own edge),
 * so their contact fights the welds exactly like tyre↔hull did.
 */

// Panels 0.4 wide with centers 0.1 apart → 0.3 authored overlap (¾ of a
// panel — deep enough that the depenetration shove is unmistakable next to
// ordinary weld flex; the shallower 0.2 overlap stopped fighting visibly
// when the solver default went to 16 iterations for the real-mass budget,
// which would have made the flagged assertion vacuous). Bottoms rest on the
// floor at settle, spine rides on top.
const SEP = 0.1
const P = (x: number) => ({ geometry: box(0.4, 0.4, 0.4), pos: [x, 0.21, 0] as [number, number, number], density: 30 })
const rig = {
  parts: {
    spine: { geometry: box(0.8, 0.1, 0.4), pos: [0, 0.47, 0] as [number, number, number], density: 2 },
    panelL: P(-SEP / 2),
    panelR: P(SEP / 2),
  },
  joints: {
    weldL: fixedJoint('spine', 'panelL', [-SEP / 2, -0.26, 0], [0, 0, 0]),
    weldR: fixedJoint('spine', 'panelR', [SEP / 2, -0.26, 0], [0, 0, 0]),
  },
}

const makeRegistry = (): Registry => {
  const registry = new Registry()
  registry.register('floor', defineEntity({
    parts: { body: { geometry: box(20, 0.2, 20), pos: [0, -0.1, 0], fixed: true } },
  }))
  registry.register('fused', defineEntity({ ...rig, selfCollide: false }))
  registry.register('fighting', defineEntity({ ...rig }))
  registry.register('lump', defineEntity({
    parts: { body: { geometry: box(0.3, 0.3, 0.3), density: 1 } },
  }))
  return registry
}

const spawnRig = async (def: string) => {
  const world = await SimWorld.create({ registry: makeRegistry(), seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('floor', [0, 0, 0], qIdent(), 0)
  const id = seq.spawn(def, [0, 0.05, 0], qIdent(), 0)
  world.step(seq.drain())
  return { world, seq, id }
}

const partX = (world: SimWorld, id: number, part: string): number =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!.rb.translation().x
const partY = (world: SimWorld, id: number, part: string): number =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!.rb.translation().y
const separation = (world: SimWorld, id: number): number =>
  partX(world, id, 'panelR') - partX(world, id, 'panelL')

describe('EntityDef.selfCollide === false', () => {
  it('welded overlapping siblings hold their authored overlap at rest', async () => {
    const { world, id } = await spawnRig('fused')
    // Land + settle first: the spawn-drop impact flexes the (impulse-joint)
    // welds ~2 cm transiently, which is not what this test is about.
    for (let t = 0; t < 120; t++) world.step()
    let maxDrift = 0
    for (let t = 0; t < 360; t++) {
      world.step()
      maxDrift = Math.max(maxDrift, Math.abs(separation(world, id) - SEP))
    }
    // The welds own the layout: no contact ever shoves the panels apart.
    expect(maxDrift).toBeLessThan(0.01)
    // And the assembly still collides with the WORLD: it rests on the floor
    // instead of tunneling (spine top ≈ authored height above panel bottoms).
    expect(partY(world, id, 'spine')).toBeGreaterThan(0.3)
  })

  it('control: the same rig WITHOUT the flag visibly fights its own welds', async () => {
    const { world, id } = await spawnRig('fighting')
    for (let t = 0; t < 120; t++) world.step() // same settle as above
    let maxDrift = 0
    for (let t = 0; t < 360; t++) {
      world.step()
      maxDrift = Math.max(maxDrift, Math.abs(separation(world, id) - SEP))
    }
    // Proves the test rig actually produces the pathology the filter removes —
    // if this ever goes green-quiet, the main assertion above is vacuous.
    expect(maxDrift).toBeGreaterThan(0.02)
  })

  it('other entities still collide: a crate rests on the flagged assembly', async () => {
    const { world, seq, id } = await spawnRig('fused')
    const crate = seq.spawn('lump', [0, 1.5, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 300; t++) world.step()
    // Lands on the spine (top ≈ 0.52) → crate center ≈ 0.67, not inside it.
    expect(partY(world, crate, 'body')).toBeGreaterThan(partY(world, id, 'spine') + 0.1)
  })

  it('two flagged INSTANCES still collide with each other', async () => {
    const { world, seq, id } = await spawnRig('fused')
    const other = seq.spawn('fused', [0.05, 1.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 300; t++) world.step()
    // The dropped rig stacks on the seated one — same def, different entity.
    expect(partY(world, other, 'panelL')).toBeGreaterThan(partY(world, id, 'spine'))
  })

  it('the filter survives snapshot export/import', async () => {
    const { world, id } = await spawnRig('fused')
    for (let t = 0; t < 120; t++) world.step()
    const b = await SimWorld.create({ registry: makeRegistry(), localClient: 1 })
    b.importState(world.exportState())
    let maxDrift = 0
    for (let t = 0; t < 360; t++) {
      b.step()
      maxDrift = Math.max(maxDrift, Math.abs(separation(b, id) - SEP))
    }
    expect(maxDrift).toBeLessThan(0.02)
  })
})
