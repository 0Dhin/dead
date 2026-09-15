import { describe, expect, it, vi } from 'vitest'
import { box, Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent, qAxisAngle, seatEnterOps, unseatOps, type V3 } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { bootstrapSchool as bootstrap } from '../../content/world/school'
import { OPENINGS } from '../../content/scenery/school-map/opening-data'
import { readFileSync } from 'node:fs'
import { ScooterPhase, BOARD_TICKS, KICK_TICKS } from '../../content/vehicles/scooter-fit'

async function setup(spawn: V3 = [0, 0.895, 6]) {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  registry.register('mount-obstacle', { parts: { body: { geometry: box(.08, 1.5, 1), fixed: true } } })
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  bootstrap(seq, { horde: 0 })
  const pawn = seq.spawn('pawn', spawn, qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  world.reconfigure({
    onLocalSeatRequest: (id, seat) => {
      const sd = world.entities.get(id)?.def.seats?.[seat]
      if (sd) for (const op of seatEnterOps({ pawnId: pawn, targetId: id, seat, client: 1, drives: sd.drives === true })) seq.submit(op)
    },
    onLocalUnseat: () => {
      for (const ent of world.entities.values()) for (const [seatName, occupant] of Object.entries(ent.occupants)) {
        if (occupant !== 1) continue
        for (const op of unseatOps({ pawnId: pawn, targetId: ent.id, seatName, client: 1, drives: true, despawnOnExit: false })) seq.submit(op)
      }
    },
  })
  const run = (ticks: number, frame = neutralInput()) => {
    for (let i = 0; i < ticks; i++) { world.setInput(1, frame); world.step(seq.drain()) }
  }
  const pos = () => world.entities.get(pawn)!.ctx.part('body').position()
  return { world, seq, pawn, run, pos }
}

describe('School integration with original dead physics and weapons', () => {
  it('keeps scattered pickups hovering above classroom desks, courts and the roof', async () => {
    const { world, run } = await setup()
    try {
      run(180)
      const items = [...world.entities.values()].filter(e => ['axe', 'deagle', 'combat-pistol', 'rifle', 'jetpack'].includes(e.defName))
      expect(items).toHaveLength(7)
      const axes = items.filter(e => e.defName === 'axe')
      expect(axes).toHaveLength(3)
      for (const [i, axe] of axes.entries()) {
        const p = axe.ctx.part('body').position()
        expect(p[1]).toBeGreaterThan(i * 3.6 + 1.12)
        expect(p[1]).toBeLessThan(i * 3.6 + 1.20)
        expect(p[2]).toBeCloseTo(-4.78, 1)
        const rotation = axe.ctx.part('body').rotation()
        expect(Math.abs(rotation.reduce((sum, v) => sum + v * .5, 0))).toBeLessThan(.95)
      }
      for (const item of items.filter(e => e.defName !== 'axe')) {
        const p = item.ctx.part('body').position()
        const roof = item.defName === 'jetpack'
        expect(p[1]).toBeGreaterThan(roof ? 11.2 : .31)
        expect(p[1]).toBeLessThan(roof ? 11.5 : .45)
        expect(p[2]).toBeLessThan(roof ? -4 : -30)
      }
      run(1020)
      const axe = axes[0]!.ctx.part('body')
      expect(axe.position()[1]).toBeCloseTo(1.16, 2)
      // One full twenty-second revolution, still centred above the desk.
      expect(Math.abs(axe.rotation().reduce((sum, v) => sum + v * .5, 0))).toBeGreaterThan(.9999)
    } finally {
      world.dispose()
    }
  })
  it('releases the rooftop jetpack display when worn, without snapping back after dropping', async () => {
    const { world, run, seq, pawn } = await setup()
    try {
      run(10)
      const pack = [...world.entities.values()].find(e => e.defName === 'jetpack')!
      seq.submit({ t: 'gear', id: pawn, slot: 'back', item: pack.id })
      run(8)
      expect((pack.state.pickupDisplay as { released: boolean }).released).toBe(true)
      expect(pack.ctx.part('body').position()[1]).toBeLessThan(2)
      seq.submit({ t: 'gear', id: pawn, slot: 'back', item: null })
      run(60)
      expect(pack.ctx.part('body').position()[1]).toBeLessThan(2)
    } finally { world.dispose() }
  })
  it('exports every moving leaf as a named node and valid instance accessors', () => {
    const gltf = JSON.parse(readFileSync(new URL('../public/school/school.gltf', import.meta.url), 'utf8'))
    for (const buffer of gltf.buffers) {
      if (!buffer.uri) {
        expect(buffer.extensions?.EXT_meshopt_compression?.fallback).toBe(true)
        continue
      }
      const bytes = readFileSync(new URL('../public/school/' + buffer.uri, import.meta.url))
      expect(bytes.length).toBe(buffer.byteLength)
      expect(bytes.length).toBeLessThan(25 * 1024 * 1024)
    }
    for (const view of gltf.bufferViews) expect((view.byteOffset ?? 0) + view.byteLength).toBeLessThanOrEqual(gltf.buffers[view.buffer].byteLength)
    for (const view of gltf.bufferViews) {
      const compressed = view.extensions?.EXT_meshopt_compression
      if (!compressed) continue
      expect(compressed.byteOffset + compressed.byteLength).toBeLessThanOrEqual(gltf.buffers[compressed.buffer].byteLength)
      expect(compressed.count * compressed.byteStride).toBe(view.byteLength)
    }
    const names = new Set(gltf.nodes.map((n: { name?: string }) => n.name))
    for (const d of OPENINGS) expect(names.has(d.node), d.node).toBe(true)
    for (const node of gltf.nodes) {
      const attrs = node.extensions?.EXT_mesh_gpu_instancing?.attributes
      if (attrs) for (const index of Object.values(attrs)) expect(gltf.accessors[Number(index)]).toBeDefined()
    }
  })
  for (const kind of ['sliding door', 'hinged door', 'window']) it(`opens and closes a ${kind} through the interaction lane`, async () => {
    const { world, run, pawn } = await setup()
    run(5)
    const index = OPENINGS.findIndex(d => kind === 'window' ? d.kind === 'window' : d.kind === 'door' && d.motion === (kind === 'hinged door' ? 'hinge' : 'slide'))
    const leaf = [...world.entities.values()].find(e => e.defName === 'school-opening' && e.params.index === index)!
    const p = leaf.ctx.part('leaf'), start = p.position(), ctx = world.entities.get(pawn)!.ctx
    ctx.interact({ entityId: leaf.id, part: 'leaf' }); run(60)
    expect(leaf.state.amount).toBe(1)
    expect(Math.hypot(...p.position().map((v, i) => v - start[i]!))).toBeGreaterThan(.4)
    ctx.interact({ entityId: leaf.id, part: 'leaf' }); run(60)
    expect(leaf.state.amount).toBe(0)
    for (let i = 0; i < 3; i++) expect(p.position()[i]).toBeCloseTo(start[i]!, 3)
    world.dispose()
  })

  it('moves the door collider out of the opening and pauses closing for the player', async () => {
    const { world, run, pawn } = await setup()
    run(5)
    const index = OPENINGS.findIndex(d => d.id === 'Door_Entrance_left')
    const leaf = [...world.entities.values()].find(e => e.defName === 'school-opening' && e.params.index === index)!
    const ctx = world.entities.get(pawn)!.ctx, home = leaf.ctx.part('leaf').position()
    const ray = () => ctx.raycast([home[0], 1.3, 1], [0, 0, -1], 2, { excludeSensors: true })
    expect(ray()?.ref.entityId).toBe(leaf.id)
    ctx.interact({ entityId: leaf.id, part: 'leaf' }); run(60)
    expect(ray()?.ref.entityId).not.toBe(leaf.id)
    ctx.part('body').setPosition([home[0], .895, .05]); ctx.part('body').setVelocity([0, 0, 0])
    ctx.interact({ entityId: leaf.id, part: 'leaf' }); run(60)
    expect(Number(leaf.state.amount)).toBeGreaterThan(0)
    expect(leaf.state.blocked).toBe(true)
    ctx.part('body').setPosition([0, .895, 6]); run(60)
    expect(leaf.state.amount).toBe(0)
    world.dispose()
  })

  for (const side of [-1, 1]) it(`mounts from side ${side} with E while looking away, once per press`, async () => {
    const { world, run, pawn } = await setup([3.5 + side * .7, .895, 1.1])
    run(60)
    const scooter = [...world.entities.values()].find(e => e.defName === 'electric-scooter')!
    const interaction = vi.spyOn(world.entities.get(pawn)!.ctx, 'interact')
    // Look up and away: the normal aimed ray cannot hit the scooter.
    const frame = { ...neutralInput(), yaw: -side * Math.PI / 2, pitch: -1, buttons: Buttons.INTERACT }
    run(BOARD_TICKS + 10, frame)
    expect(scooter.ctx.seatOccupant('rider')).toBe(1)
    expect(scooter.state.side).toBe(side)
    expect(scooter.state.phase).toBe(ScooterPhase.RIDE)
    expect(interaction).toHaveBeenCalledExactlyOnceWith({ entityId: scooter.id, part: 'chassis' })
    run(2)
    run(1, frame); run(80)
    expect(scooter.ctx.seatOccupant('rider')).toBeNull()
    interaction.mockRestore()
    world.dispose()
  })

  it('uses the rotated scooter sides for proximity mounting', async () => {
    const { world, run, pawn } = await setup()
    run(60)
    const scooter = [...world.entities.values()].find(e => e.defName === 'electric-scooter')!
    const chassis = scooter.ctx.part('chassis')
    scooter.state.yaw = Math.PI / 2
    chassis.setRotation(qAxisAngle([0, 1, 0], Math.PI / 2))
    world.entities.get(pawn)!.ctx.part('body').setPosition(chassis.pointToWorld([-.7, .463, .075]))
    run(3, { ...neutralInput(), buttons: Buttons.INTERACT, pitch: -1 })
    expect(scooter.ctx.seatOccupant('rider')).toBe(1)
    expect(scooter.state.side).toBe(-1)
    world.dispose()
  })

  it('rejects front, rear, distant and different-height mounts through both interaction routes', async () => {
    const { world, run, pawn } = await setup()
    run(60)
    const scooter = [...world.entities.values()].find(e => e.defName === 'electric-scooter')!
    const ctx = world.entities.get(pawn)!.ctx, chassis = scooter.ctx.part('chassis')
    for (const offset of [[0, .463, -.8], [0, .463, .8], [.7, .463, .8], [1.2, .463, 0], [.7, 1.2, 0]] as V3[]) {
      ctx.part('body').setPosition(chassis.pointToWorld(offset))
      ctx.part('body').setVelocity([0, 0, 0])
      ctx.interact(chassis.ref); run(2, { ...neutralInput(), buttons: Buttons.INTERACT })
      expect(scooter.ctx.seatOccupant('rider'), JSON.stringify(offset)).toBeNull()
      expect(scooter.state.phase).toBe(ScooterPhase.PARKED)
      run(1)
    }
    world.dispose()
  })

  it('refuses a blocked approach instead of boarding from the opposite side', async () => {
    const { world, run, pawn, seq } = await setup([4.2, .895, 1.1])
    run(60)
    const scooter = [...world.entities.values()].find(e => e.defName === 'electric-scooter')!
    seq.spawn('mount-obstacle', [3.82, .75, 1.1], qIdent(), 0)
    run(1)
    world.entities.get(pawn)!.ctx.interact({ entityId: scooter.id, part: 'chassis' })
    run(3, { ...neutralInput(), buttons: Buttons.INTERACT })
    expect(scooter.ctx.seatOccupant('rider')).toBeNull()
    expect(scooter.state.phase).toBe(ScooterPhase.PARKED)
    world.dispose()
  })

  it('mounts the scooter, drives, brakes, steers and dismounts through the vehicle system', async () => {
    const { world, run, pawn } = await setup([4.2, .895, 1.1])
    run(60)
    const scooter = [...world.entities.values()].find(e => e.defName === 'electric-scooter')!
    const body = scooter.ctx.part('chassis'), start = body.position()
    world.entities.get(pawn)!.ctx.interact({ entityId: scooter.id, part: 'chassis' }); run(3)
    expect(scooter.ctx.seatOccupant('rider')).toBe(1)
    run(80)
    // Back away from the building so this test has clear travel space.
    run(120, { ...neutralInput(), move: [0, 0, 1] })
    expect(body.position()[2]).toBeGreaterThan(start[2] + 2)
    run(45, { ...neutralInput(), buttons: Buttons.JUMP })
    expect(Math.hypot(body.velocity()[0], body.velocity()[2])).toBeLessThan(.15)
    run(60, { ...neutralInput(), move: [1, 0, 1] })
    expect(Math.abs(body.rotation()[1])).toBeGreaterThan(.1)
    run(45, { ...neutralInput(), buttons: Buttons.JUMP })
    run(1, { ...neutralInput(), buttons: Buttons.INTERACT }); run(80)
    expect(scooter.ctx.seatOccupant('rider')).toBeNull()
    world.dispose()
  })

  it('boards over time, pushes off before motor drive and finishes the exit before releasing the seat', async () => {
    const { world, run, pawn, pos } = await setup([4.2, .895, 1.1])
    run(60)
    const scooter = [...world.entities.values()].find(e => e.defName === 'electric-scooter')!
    const start = pos()
    world.entities.get(pawn)!.ctx.interact({ entityId: scooter.id, part: 'chassis' }); run(2)
    expect(scooter.state.phase).toBe(ScooterPhase.BOARD)
    expect(Math.abs(pos()[0] - start[0])).toBeLessThan(.1)
    run(30)
    expect(pos()[0]).toBeLessThan(start[0])
    expect(scooter.state.phase).toBe(ScooterPhase.BOARD)
    run(BOARD_TICKS)
    expect(scooter.state.phase).toBe(ScooterPhase.RIDE)
    run(1, { ...neutralInput(), move: [0, 0, -1] })
    expect(scooter.state.phase).toBe(ScooterPhase.KICK)
    run(KICK_TICKS + 2, { ...neutralInput(), move: [0, 0, -1] })
    expect(scooter.state.ready).toBe(true)
    run(40, { ...neutralInput(), buttons: Buttons.JUMP })
    run(1, { ...neutralInput(), buttons: Buttons.INTERACT })
    expect(scooter.state.phase).toBe(ScooterPhase.EXIT)
    run(30)
    expect(scooter.ctx.seatOccupant('rider')).toBe(1)
    run(50)
    expect(scooter.ctx.seatOccupant('rider')).toBeNull()
    expect(pos()[1]).toBeGreaterThan(.7)
    expect(pos()[1]).toBeLessThan(1.1)
    world.dispose()
  })

  it('stops the scooter against the school frontage under sustained throttle', async () => {
    const { world, run, pawn } = await setup([4.2, .895, 1.1])
    run(60)
    const scooter = [...world.entities.values()].find(e => e.defName === 'electric-scooter')!
    world.entities.get(pawn)!.ctx.interact({ entityId: scooter.id, part: 'chassis' }); run(3)
    expect(scooter.ctx.seatOccupant('rider')).toBe(1)
    run(360, { ...neutralInput(), move: [0, 0, -1] })
    expect(scooter.ctx.part('chassis').position()[2]).toBeGreaterThan(.35)
    expect(Math.abs(scooter.ctx.part('chassis').velocity()[2])).toBeLessThan(.2)
    world.dispose()
  })

  it('keeps every physics body ID unique across the school and live entities', async () => {
    const { world } = await setup()
    const ids = [...world.entities.values()].flatMap(e => [...e.partIds.values()])
    expect(new Set(ids).size).toBe(ids.length)
    expect(world.bodies.size).toBe(ids.length)
    for (const entity of world.entities.values()) expect(entity.partIds.size).toBeLessThanOrEqual(256)
    world.dispose()
  })
  it('walks along the ground-floor corridor with the original controller', async () => {
    const { world, run, pos } = await setup([-14, 0.895, -10.5])
    run(30)
    run(120, { ...neutralInput(), move: [1, 0, 0] })
    expect(pos()[0]).toBeGreaterThan(-10)
    expect(pos()[1]).toBeGreaterThan(0.7)
    expect(pos()[1]).toBeLessThan(1.05)
    world.dispose()
  })

  it('climbs the first west stair flight with the original controller', async () => {
    const { world, run, pos } = await setup([-24.45, 0.895, -9.7])
    run(30)
    run(120, { ...neutralInput(), move: [0, 0, 1] })
    expect(pos()[1], JSON.stringify(pos())).toBeGreaterThan(2.3)
    expect(pos()[2]).toBeGreaterThan(-6.3)
    world.dispose()
  })

  it('supports the live pawn, court guns and all three corridor floors', async () => {
    const { world, run, pos } = await setup()
    run(180)
    expect(pos()[1]).toBeGreaterThan(0.75)
    expect(pos()[1]).toBeLessThan(1.05)
    const ctx = [...world.entities.values()].find(e => e.defName === 'pawn')!.ctx
    for (const y of [0, 3.6, 7.2]) {
      const hit = ctx.raycast([4, y + 1, -10.5], [0, -1, 0], 2, { excludeSensors: true })
      expect(hit).not.toBeNull()
      // Exclude the pawn's own location when testing a floor below it.
      const floor = ctx.raycast([7, y + 1, -10.5], [0, -1, 0], 2, { excludeSensors: true })
      expect(floor!.point[1]).toBeCloseTo(y, 2)
    }
    for (const def of ['deagle', 'combat-pistol', 'rifle']) {
      const ent = [...world.entities.values()].find(e => e.defName === def)!
      const p = ent.ctx.part('body').position()
      expect(p[1]).toBeGreaterThan(-0.1)
      expect(p[1]).toBeLessThan(0.7)
    }
    const wall = ctx.raycast([3.5, 2.5, -2.5], [1, 0, 0], 1, { excludeSensors: true })
    expect(wall).not.toBeNull()
    expect(wall!.point[0]).toBeCloseTo(3.9, 2)
    world.dispose()
  })

  for (const [def, slot] of [['deagle', 'hipR'], ['combat-pistol', 'hipR'], ['rifle', 'sling']] as const) {
    it(`${def} equips, fires and reloads while standing on the School`, async () => {
      const { world, seq, pawn, run, pos } = await setup()
      run(90)
      const gun = [...world.entities.values()].find(e => e.defName === def)!
      const state = gun.state as unknown as { mag: number; reload: number }
      const initial = state.mag
      seq.submit({ t: 'gear', id: pawn, slot, item: gun.id })
      run(4)
      run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
      run(40)
      run(1, { ...neutralInput(), buttons: Buttons.GRAB })
      run(30)
      expect(state.mag).toBeLessThan(initial)
      run(1, { ...neutralInput(), buttons: Buttons.RELOAD })
      run(240)
      expect(state.mag).toBe(initial)
      expect(pos()[1]).toBeGreaterThan(0.7)
      world.dispose()
    })
  }
})
