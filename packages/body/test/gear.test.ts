import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import {
  Buttons, LocalSequencer, Registry, SimWorld, box, defineEntity, neutralInput, qIdent,
  type Op, type OpEnvelope,
} from '@schizo/engine'

/**
 * Gear: named attachment slots (EntityDef.slots) + attachable items
 * (EntityDef.attach), bound by op-replicated `EntityInst.gear`. A worn item's
 * pose is DERIVED on every replica (the gear pin pass) — never streamed — so
 * these run two replicas in lockstep on the same op stream and require
 * bit-identical outcomes, including the world hash.
 */

// Self-contained defs: the mechanism under test is engine-generic, so the
// wearer is a plain fixed block with two differently-tagged slots.
const registerTestDefs = (registry: Registry): void => {
  registry.register('wearer', defineEntity({
    parts: { body: { geometry: box(0.5, 1.0, 0.5), fixed: true } },
    slots: {
      hip: { accepts: ['pistol'], anchor: [0.4, -0.2, 0.3] },
      back: { accepts: ['pack'], anchor: [0, 0.2, 0.4], anchorCrouched: [0, -0.1, 0.4] },
    },
  }))
  registry.register('pistol', defineEntity({
    parts: { body: { geometry: box(0.06, 0.17, 0.31), density: 1 } },
    attach: { fits: ['pistol'] },
  }))
  registry.register('rifle', defineEntity({
    parts: { body: { geometry: box(0.07, 0.12, 0.9), density: 1 } },
    attach: { fits: ['longgun'] }, // fits NOTHING on this wearer
  }))
}

const setup = async () => {
  const registry = new Registry()
  registerTestDefs(registry)
  const wA = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const wB = await SimWorld.create({ registry, seed: 5, localClient: 2 })
  let seq = 0
  let pending: OpEnvelope[] = []
  const submit = (op: Op): void => {
    pending.push({ seq: ++seq, op })
  }
  const stepBoth = (): void => {
    const env = pending
    pending = []
    wA.step(env)
    wB.step(env)
  }
  return { wA, wB, submit, stepBoth }
}

const WEARER = 1
const PISTOL = 2
const RIFLE = 3

const spawnAll = (submit: (op: Op) => void): void => {
  submit({ t: 'spawn', id: WEARER, def: 'wearer', pos: [0, 1, 0], rot: qIdent(), owner: 1 })
  submit({ t: 'spawn', id: PISTOL, def: 'pistol', pos: [3, 1, 0], rot: qIdent(), owner: 0 })
  submit({ t: 'spawn', id: RIFLE, def: 'rifle', pos: [-3, 1, 0], rot: qIdent(), owner: 0 })
}

const itemPos = (w: SimWorld, id: number): [number, number, number] => {
  const e = w.entities.get(id)!
  const t = w.bodies.get(e.partIds.values().next().value!)!.rb.translation()
  return [t.x, t.y, t.z]
}

describe('gear slots', () => {
  it('gear op wears the item: pinned at the slot anchor, sensor, hashed, identical on both replicas', async () => {
    const { wA, wB, submit, stepBoth } = await setup()
    spawnAll(submit)
    stepBoth()

    submit({ t: 'gear', id: WEARER, slot: 'hip', item: PISTOL })
    stepBoth()
    stepBoth()

    for (const w of [wA, wB]) {
      expect(w.entities.get(WEARER)!.gear.hip).toBe(PISTOL)
      // Pinned at wearer pos + anchor (wearer rot = identity).
      const p = itemPos(w, PISTOL)
      expect(p[0]).toBeCloseTo(0.4, 5)
      expect(p[1]).toBeCloseTo(0.8, 5)
      expect(p[2]).toBeCloseTo(0.3, 5)
      // Ghosted: sensor collider, no solid contacts against the wearer.
      const rec = w.bodies.get(w.entities.get(PISTOL)!.partIds.values().next().value!)!
      expect(rec.sensor).toBe(true)
    }
    expect(wA.hash()).toBe(wB.hash())
  })

  it('gear is part of the world hash', async () => {
    const { wA, wB, submit, stepBoth } = await setup()
    spawnAll(submit)
    stepBoth()
    const before = wA.hash()
    submit({ t: 'gear', id: WEARER, slot: 'hip', item: PISTOL })
    stepBoth()
    expect(wA.hash()).not.toBe(before)
    expect(wA.hash()).toBe(wB.hash())
  })

  it('validGear enforces fit tags, occupancy, and single-wear', async () => {
    const { wA, submit, stepBoth } = await setup()
    spawnAll(submit)
    stepBoth()

    expect(wA.validGear(WEARER, 'hip', PISTOL)).toBe(true)
    expect(wA.validGear(WEARER, 'hip', RIFLE)).toBe(false) // longgun ≠ pistol slot
    expect(wA.validGear(WEARER, 'back', PISTOL)).toBe(false) // pistol ≠ pack slot
    expect(wA.validGear(WEARER, 'nope', PISTOL)).toBe(false) // no such slot
    expect(wA.validGear(WEARER, 'hip', null)).toBe(false) // nothing to clear yet

    submit({ t: 'gear', id: WEARER, slot: 'hip', item: PISTOL })
    stepBoth()
    expect(wA.validGear(WEARER, 'hip', PISTOL)).toBe(false) // slot taken
    expect(wA.validGear(WEARER, 'hip', null)).toBe(true) // clear is now valid
  })

  it('clearing the slot drops the item solid again', async () => {
    const { wA, wB, submit, stepBoth } = await setup()
    spawnAll(submit)
    stepBoth()
    submit({ t: 'gear', id: WEARER, slot: 'hip', item: PISTOL })
    stepBoth()
    submit({ t: 'gear', id: WEARER, slot: 'hip', item: null })
    stepBoth()
    for (let i = 0; i < 30; i++) stepBoth() // fall free

    for (const w of [wA, wB]) {
      expect(w.entities.get(WEARER)!.gear.hip).toBeUndefined()
      const rec = w.bodies.get(w.entities.get(PISTOL)!.partIds.values().next().value!)!
      expect(rec.sensor).toBe(false)
      expect(itemPos(w, PISTOL)[1]).toBeLessThan(0.7) // fell off the anchor
    }
    expect(wA.hash()).toBe(wB.hash())
  })

  it('crouch flag switches to the crouched anchor', async () => {
    const { wA, submit, stepBoth } = await setup()
    submit({ t: 'spawn', id: WEARER, def: 'wearer', pos: [0, 1, 0], rot: qIdent(), owner: 1 })
    submit({ t: 'spawn', id: PISTOL, def: 'pistol', pos: [3, 1, 0], rot: qIdent(), owner: 0 })
    stepBoth()
    // Retag on the fly is not possible — wear the pistol on the BACK via a
    // direct op (ops are trusted; validGear is the hub's business, not applyOp's).
    submit({ t: 'gear', id: WEARER, slot: 'back', item: PISTOL })
    stepBoth()
    expect(itemPos(wA, PISTOL)[1]).toBeCloseTo(1.2, 5) // standing anchor y

    wA.entities.get(WEARER)!.animFlags = 1 << 0 // AnimFlags.CROUCH
    wA.step([])
    expect(itemPos(wA, PISTOL)[1]).toBeCloseTo(0.9, 5) // crouched anchor y
  })

  it('gear survives a snapshot round-trip (map, pin, sensor)', async () => {
    const { wA, submit, stepBoth } = await setup()
    spawnAll(submit)
    stepBoth()
    submit({ t: 'gear', id: WEARER, slot: 'hip', item: PISTOL })
    stepBoth()

    const state = wA.exportState()
    const registry = new Registry()
    registerTestDefs(registry)
    const wC = await SimWorld.create({ registry, seed: 5, localClient: 3 })
    wC.importState(state)

    expect(wC.entities.get(WEARER)!.gear.hip).toBe(PISTOL)
    const rec = wC.bodies.get(wC.entities.get(PISTOL)!.partIds.values().next().value!)!
    expect(rec.sensor).toBe(true) // read from the LIVE collider, not the def
    wC.step([])
    const p = itemPos(wC, PISTOL)
    expect(p[0]).toBeCloseTo(0.4, 5) // pin pass still derives the anchor
    expect(p[1]).toBeCloseTo(0.8, 5)
  })

  it('despawning the wearer sheds worn items solid; despawning the item clears the slot', async () => {
    const { wA, submit, stepBoth } = await setup()
    spawnAll(submit)
    stepBoth()
    submit({ t: 'gear', id: WEARER, slot: 'hip', item: PISTOL })
    stepBoth()

    // Item despawn → slot cleared.
    submit({ t: 'despawn', id: PISTOL })
    stepBoth()
    expect(wA.entities.get(WEARER)!.gear.hip).toBeUndefined()

    // Re-wear a fresh item, then despawn the wearer → the item drops solid.
    submit({ t: 'spawn', id: 9, def: 'pistol', pos: [3, 1, 0], rot: qIdent(), owner: 0 })
    stepBoth()
    submit({ t: 'gear', id: WEARER, slot: 'hip', item: 9 })
    stepBoth()
    submit({ t: 'despawn', id: WEARER })
    stepBoth()
    const rec = wA.bodies.get(wA.entities.get(9)!.partIds.values().next().value!)!
    expect(rec.sensor).toBe(false)
  })
})

/**
 * The pawn's gear FLOW (content + engine together): Q stows the wielded gun
 * into the first fitting open slot via the hub round-trip (mirrored offline
 * exactly like app.ts), Q draws it back, a rifle only fits the sling, and E
 * on a wearable puts it straight on.
 */
describe('pawn gear flow', () => {
  const setup = async () => {
    const registry = new Registry()
    registerAll(registry)
    const seq = new LocalSequencer()
    const world: SimWorld = await SimWorld.create({
      registry,
      seed: 3,
      localClient: 1,
      // The offline gear mirror, verbatim from app.ts: one-place validation,
      // gear + ghost op pairing.
      onLocalGearRequest: (id, slot, item) => {
        if (!world.validGear(id, slot, item)) return
        seq.submit({ t: 'gear', id, slot, item })
      },
    })
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1, { colors: [0xff0000] })
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    const run = (ticks: number, frame = neutralInput()): void => {
      for (let t = 0; t < ticks; t++) {
        world.setInput(1, frame)
        world.step(seq.drain())
      }
    }
    const st = () => world.entities.get(pawn)!.state as Record<string, unknown>
    const gearOf = () => world.entities.get(pawn)!.gear
    const pawnPos = () => {
      const e = world.entities.get(pawn)!
      const t = world.bodies.get(e.partIds.get('body')!)!.rb.translation()
      return [t.x, t.y, t.z] as [number, number, number]
    }
    return { world, seq, pawn, run, st, gearOf, pawnPos }
  }

  it('Q stows the pistol to hipR, Q draws it back; the rifle takes the sling', async () => {
    const { world, seq, run, st, gearOf, pawnPos } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    const RIFLE = seq.spawn('rifle', [-2, 0.5, 0], qIdent(), 0)
    run(120) // settle on the ground

    // Equip the pistol (the E effect, minus the aim raycast) and let it pin.
    st().weapon = { entityId: GUN, part: 'body' }
    run(20)

    // Q → stow: request + op round-trip + confirmation, a few ticks end to end.
    run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
    run(10)
    expect(gearOf().hipR).toBe(GUN)
    expect(st().weapon).toBeNull()
    // Pinned at the hip anchor (yaw identity): body + [0.26, -0.14, 0.32].
    const p = pawnPos()
    const gt = world.bodies.get(world.entities.get(GUN)!.partIds.get('body')!)!.rb.translation()
    expect(gt.x - p[0]).toBeCloseTo(0.26, 2)
    expect(gt.z - p[2]).toBeCloseTo(0.32, 2)

    // Q again → draw: slot clears, weapon back in hand.
    run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
    run(10)
    expect(gearOf().hipR).toBeUndefined()
    expect((st().weapon as { entityId: number }).entityId).toBe(GUN)

    // Stow it again, then wield the RIFLE and stow that too: only the sling fits.
    run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
    run(10)
    expect(gearOf().hipR).toBe(GUN)
    st().weapon = { entityId: RIFLE, part: 'body' }
    run(20)
    run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
    run(10)
    expect(gearOf().sling).toBe(RIFLE) // never a hip — 'longgun' doesn't fit there
    expect(gearOf().hipL).toBeUndefined()
    expect(st().weapon).toBeNull()
  })

  it('E on a hat wears it on the head slot', async () => {
    const { world, seq, run, gearOf, pawnPos } = await setup()
    run(120) // settle
    const p = pawnPos()
    // Drop the hat CENTERED on the eye ray (eye = body + 0.76, facing -z),
    // then press E before it has fallen out of the beam.
    const HAT = seq.spawn('hat', [p[0], p[1] + 0.76, p[2] - 1.4], qIdent(), 0)
    run(1)
    run(1, { ...neutralInput(), buttons: Buttons.INTERACT })
    run(10)
    expect(gearOf().head).toBe(HAT)
    const ht = world.bodies.get(world.entities.get(HAT)!.partIds.get('body')!)!.rb.translation()
    expect(ht.y - pawnPos()[1]).toBeCloseTo(0.93, 2) // riding the head anchor
  })
})

/**
 * Auto-stow: hands-busy traversal (the ledge catch) sends the wielded gun to
 * a fitting slot by itself — you grab the lip, the pistol drops into the
 * holster. Same offline-mirrored hub flow as the pawn gear specs above.
 */
describe('traversal auto-stow', () => {
  it('catching a ledge while wielding holsters the pistol', async () => {
    const registry = new Registry()
    registerAll(registry)
    // A catchable wall: static face whose top sits in the grab window
    // (1.6..2.15 above the feet).
    registry.register('testwall', defineEntity({
      parts: { body: { geometry: box(3, 1.9, 0.5), fixed: true } },
    }))
    const seq = new LocalSequencer()
    const world: SimWorld = await SimWorld.create({
      registry, seed: 3, localClient: 1,
      onLocalGearRequest: (id, slot, item) => {
        if (!world.validGear(id, slot, item)) return
        seq.submit({ t: 'gear', id, slot, item })
      },
    })
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const WALL = seq.spawn('testwall', [0, 0.95, -2], qIdent(), 0)
    const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1, { colors: [0xff0000] })
    const GUN = seq.spawn('deagle', [4, 0.5, 4], qIdent(), 0)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    const run = (ticks: number, frame = neutralInput()): void => {
      for (let t = 0; t < ticks; t++) {
        world.setInput(1, frame)
        world.step(seq.drain())
      }
    }
    const st = () => world.entities.get(pawn)!.state as Record<string, unknown>
    run(120) // settle on the ground, ~1m in front of the wall
    st().weapon = { entityId: GUN, part: 'body' } // wield (the E effect)
    run(20)

    // Sprint at the wall and jump — the auto-catch grabs the lip.
    const charge = { ...neutralInput(), move: [0, 0, -1] as [number, number, number], buttons: Buttons.JUMP }
    let caught = false
    for (let t = 0; t < 120 && !caught; t++) {
      world.setInput(1, charge)
      world.step(seq.drain())
      caught = st().hang !== null
    }
    expect(caught).toBe(true)
    run(15) // the stow round-trip completes while hanging
    expect(world.entities.get(pawn)!.gear.hipR).toBe(GUN) // holstered itself
    expect(st().weapon).toBeNull() // hands free on the lip
    void WALL // spawned for the catch geometry; nothing to assert on it
  })
})

/**
 * The double-wear race (regression): ops execute ticks after hub validation,
 * so two same-window requests for one item can BOTH be scheduled. Apply-time
 * guards must let exactly one win, identically on every replica — and the
 * loser's slot-clear must never corrupt the winner's mapping (that corruption
 * once let a worn item rest to neutral and false-desync the hash cross-check).
 */
describe('gear races', () => {
  it('one item, two same-window wearers: first op wins, second no-ops, clears stay scoped', async () => {
    const { wA, wB, submit, stepBoth } = await setup()
    submit({ t: 'spawn', id: 1, def: 'wearer', pos: [0, 1, 0], rot: qIdent(), owner: 1 })
    submit({ t: 'spawn', id: 2, def: 'wearer', pos: [3, 1, 0], rot: qIdent(), owner: 2 })
    submit({ t: 'spawn', id: 3, def: 'pistol', pos: [6, 1, 0], rot: qIdent(), owner: 0 })
    stepBoth()

    submit({ t: 'gear', id: 1, slot: 'hip', item: 3 })
    submit({ t: 'gear', id: 2, slot: 'hip', item: 3 }) // same window — must no-op
    stepBoth()
    expect(wA.entities.get(1)!.gear.hip).toBe(3)
    expect(wA.entities.get(2)!.gear.hip).toBeUndefined()

    // A stray clear from the losing wearer must not touch the winner's wear
    // (or its sensor state).
    submit({ t: 'gear', id: 2, slot: 'hip', item: null })
    stepBoth()
    expect(wA.entities.get(1)!.gear.hip).toBe(3)
    const recWorn = wA.bodies.get(wA.entities.get(3)!.partIds.values().next().value!)!
    expect(recWorn.sensor).toBe(true)

    // The winner's clear releases it: solid again, replicas identical.
    submit({ t: 'gear', id: 1, slot: 'hip', item: null })
    stepBoth()
    expect(recWorn.sensor).toBe(false)
    expect(wA.hash()).toBe(wB.hash())
  })
})
