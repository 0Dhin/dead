import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'

/**
 * The vehicles' slice of the real-mass budget (schizo ADR 0016) — moved here with the
 * truck + trailer. Physics rides on mass RATIOS: the truck is ~27× an 80 kg
 * pawn, so the pawn leans on it and slides along rather than bulldozing it,
 * while the same shove still moves a 20 kg crate. (The pawn/prop/weapon slice
 * of the table stays in the playground world's mass-budget test.)
 */

const BUDGET: Record<string, number> = {
  truck: 2160, // F-150 SuperCrew curb weight ~2.1–2.4 t
  trailer: 440, // single-axle car-hauler (gate ~40 of it)
  // ~17 kg of chrome folding chair plus a rider's 78 kg carried as hull
  // ballast — the seat pin GHOSTS the occupant, so a chair at its honest bare
  // weight is a shell being shoved around by an invisible person. The trade
  // (an empty chair is heavier than a real one) is argued at RIDER_MASS in
  // `content/vehicles/wheelchair/entity.ts`. ADR 0095.
  wheelchair: 95,
}

const totalMass = (world: SimWorld, id: number): number => {
  let total = 0
  for (const bid of world.entities.get(id)!.partIds.values()) {
    const rec = world.bodies.get(bid)
    if (rec && !rec.rb.isFixed()) total += rec.rb.mass()
  }
  return total
}

describe('vehicle mass budget', () => {
  it('the truck and trailer weigh their documented real-world mass (±15%)', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const ids: Record<string, number> = {}
    let x = 0
    for (const name of Object.keys(BUDGET)) {
      ids[name] = seq.spawn(name, [(x += 12), 1.2, 0], qIdent(), 0)
    }
    world.step(seq.drain())
    for (const [name, target] of Object.entries(BUDGET)) {
      const mass = totalMass(world, ids[name])
      expect(mass, `${name}: ${mass.toFixed(1)}kg vs budget ${target}kg`).toBeGreaterThan(target * 0.85)
      expect(mass, `${name}: ${mass.toFixed(1)}kg vs budget ${target}kg`).toBeLessThan(target * 1.15)
    }
  })

  it('a running pawn cannot shove the parked truck — but still slides a crate', async () => {
    // Drives the REAL possessed walk pipeline (setInput), so this pins the
    // whole stack: the SHOVE_MASS_CAP wish projection (you lean on a heavy
    // vehicle and slide along it — the re-pumped walk wish is otherwise an
    // unbounded force source), the truck's auto-hold, and the 27:1 mass ratio.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    const crate = seq.spawn('crate', [20, 0.36, 0], qIdent(), 0)
    const player = seq.spawn('pawn', [3.2, 0.88, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: player, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 150; t++) {
      world.setInput(1, neutralInput())
      world.step() // settle; truck auto-hold engages
    }

    const bodyOf = (id: number, part: string) => world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!.rb
    const pawn = bodyOf(player, 'body')
    const truckX0 = bodyOf(truck, 'chassis').translation().x

    // Walk hard into the truck's flank for 3 s (yaw 0: move[0] = −1 is −x).
    const push = neutralInput()
    push.move = [-1, 0, 0]
    for (let t = 0; t < 180; t++) {
      world.setInput(1, push)
      world.step()
    }
    const truckPush = Math.abs(bodyOf(truck, 'chassis').translation().x - truckX0)
    expect(truckPush, `truck displaced ${truckPush.toFixed(3)}m by a walking pawn`).toBeLessThan(0.05)

    // Same walk against a 20 kg crate: it must still visibly slide.
    pawn.setTranslation({ x: 21.6, y: 0.88, z: 0 }, true)
    pawn.setLinvel({ x: 0, y: 0, z: 0 }, true)
    for (let t = 0; t < 30; t++) {
      world.setInput(1, neutralInput())
      world.step()
    }
    const crateX0 = bodyOf(crate, 'body').translation().x
    for (let t = 0; t < 180; t++) {
      world.setInput(1, push)
      world.step()
    }
    const cratePush = Math.abs(bodyOf(crate, 'body').translation().x - crateX0)
    expect(cratePush, `crate displaced ${cratePush.toFixed(3)}m`).toBeGreaterThan(0.5)
  }, 60_000)
})
