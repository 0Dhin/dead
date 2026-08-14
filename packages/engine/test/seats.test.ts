import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Buttons, Registry, SimWorld, neutralInput, qIdent, type Op, type OpEnvelope } from '../src/index'

/**
 * Multi-seat vehicles: several players sit in one vehicle at fixed mounts,
 * exactly one seat (drives: true) routes input. Two replicas in lockstep on
 * the same ordered op stream — client 1 drives, client 2 rides. No state
 * streams here on purpose: occupancy and riding must be op-driven.
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const wA = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const wB = await SimWorld.create({ registry, seed: 3, localClient: 2 })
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

const posOf = (w: SimWorld, ent: number, part: string): [number, number, number] => {
  const e = w.entities.get(ent)!
  const t = w.bodies.get(e.partIds.get(part)!)!.rb.translation()
  return [t.x, t.y, t.z]
}

const GROUND = 1
const TRUCK = 2
const PAWN_A = 3
const PAWN_B = 4

describe('multi-seat vehicles', () => {
  it('driver drives, passengers ride their mounts, exactly one seat controls', async () => {
    const { wA, wB, submit, stepBoth } = await setup()
    submit({ t: 'spawn', id: GROUND, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 })
    submit({ t: 'spawn', id: TRUCK, def: 'truck', pos: [0, 0.6, 0], rot: qIdent(), owner: 0 })
    submit({ t: 'spawn', id: PAWN_A, def: 'player', pos: [4, 2, 0], rot: qIdent(), params: { colors: [0xff0000] }, owner: 1 })
    submit({ t: 'spawn', id: PAWN_B, def: 'player', pos: [-4, 2, 0], rot: qIdent(), params: { colors: [0x00ff00] }, owner: 2 })
    submit({ t: 'possess', id: PAWN_A, client: 1, seat: 'pilot' })
    submit({ t: 'possess', id: PAWN_B, client: 2, seat: 'pilot' })
    stepBoth()
    for (let t = 0; t < 90; t++) stepBoth() // settle

    // A takes the driver seat (the server's driver op triple).
    submit({ t: 'possess', id: PAWN_A, client: null, seat: '' })
    submit({ t: 'ghost', id: PAWN_A, on: true })
    submit({ t: 'possess', id: TRUCK, client: 1, seat: 'driver' })
    stepBoth()

    // Seat picking on B's replica: driver taken → first free passenger seat.
    let requested: string | null = null
    wB.reconfigure({ onLocalSeatRequest: (_id, seat) => { requested = seat } })
    const truckB = wB.entities.get(TRUCK)!
    truckB.def.onInteract!(truckB.ctx, { entityId: PAWN_B, part: '' })
    expect(requested).toBe('passenger')

    // B boards (the server's passenger op pair — the pawn stays possessed).
    submit({ t: 'ghost', id: PAWN_B, on: true })
    submit({ t: 'possess', id: TRUCK, client: 2, seat: 'passenger' })
    stepBoth()

    for (const w of [wA, wB]) {
      const truck = w.entities.get(TRUCK)!
      expect(truck.possessedBy).toBe(1) // the passenger did NOT displace the driver
      expect(truck.occupants).toEqual({ driver: 1, passenger: 2 })
    }

    // Only the DRIVER's input moves the truck: B mashes W, truck stays parked.
    const before = posOf(wA, TRUCK, 'chassis')
    const wFrame = neutralInput()
    wFrame.move = [0, 0, -1]
    for (let t = 0; t < 120; t++) {
      wA.setInput(2, wFrame)
      wB.setInput(2, wFrame)
      wA.setInput(1, neutralInput())
      wB.setInput(1, neutralInput())
      stepBoth()
    }
    const parked = posOf(wA, TRUCK, 'chassis')
    expect(Math.hypot(parked[0] - before[0], parked[2] - before[2])).toBeLessThan(0.5)

    // A drives: the truck moves, and both pawns ride their mounts.
    for (let t = 0; t < 240; t++) {
      wA.setInput(1, wFrame)
      wB.setInput(1, wFrame)
      wA.setInput(2, neutralInput())
      wB.setInput(2, neutralInput())
      stepBoth()
    }
    const driven = posOf(wA, TRUCK, 'chassis')
    expect(Math.hypot(driven[0] - parked[0], driven[2] - parked[2])).toBeGreaterThan(3)
    // Seat mounts from the def (not hardcoded) — driving straight keeps the
    // chassis ~unrotated, so an unrotated add is fine at this 1.0m tolerance.
    // Survives a vehicle model redo that moves the seats.
    const seatsDef = wA.entities.get(TRUCK)!.def.seats!
    const dm = seatsDef.driver.mount
    const pm = seatsDef.passenger.mount
    // A's pawn rides the driver mount on A's replica.
    const pawnA = posOf(wA, PAWN_A, 'body')
    expect(
      Math.hypot(pawnA[0] - (driven[0] + dm[0]), pawnA[1] - (driven[1] + dm[1]), pawnA[2] - (driven[2] + dm[2])),
    ).toBeLessThan(1.0)
    // B's pawn rides the passenger mount on B's replica (B's truck sits at the
    // spawn — no state stream in this harness; riding is op-driven).
    const truckBPos = posOf(wB, TRUCK, 'chassis')
    const pawnB = posOf(wB, PAWN_B, 'body')
    expect(
      Math.hypot(pawnB[0] - (truckBPos[0] + pm[0]), pawnB[1] - (truckBPos[1] + pm[1]), pawnB[2] - (truckBPos[2] + pm[2])),
    ).toBeLessThan(1.0)
    // THE lag regression: on the DRIVER's replica, the passenger pawn must
    // sit in its seat of the MOVING truck — replicas derive rider placement
    // from the mount (ridesOwnerSeat), never from the owner's stale stream
    // (absent in this harness; ~RTT behind in real life).
    const pawnBonA = posOf(wA, PAWN_B, 'body')
    expect(
      Math.hypot(pawnBonA[0] - (driven[0] + pm[0]), pawnBonA[1] - (driven[1] + pm[1]), pawnBonA[2] - (driven[2] + pm[2])),
    ).toBeLessThan(1.0)

    // Passenger E exits: the pawn script (still possessed) asks to unseat.
    let unseated = false
    wB.reconfigure({ onLocalUnseat: () => { unseated = true } })
    const eFrame = neutralInput()
    eFrame.buttons = Buttons.INTERACT
    for (let t = 0; t < 5 && !unseated; t++) {
      wB.setInput(2, eFrame)
      stepBoth()
    }
    expect(unseated).toBe(true)
    // The server's passenger unseat pair:
    submit({ t: 'possess', id: TRUCK, client: null, seat: 'passenger' })
    submit({ t: 'ghost', id: PAWN_B, on: false })
    stepBoth()
    for (const w of [wA, wB]) {
      expect(w.entities.get(TRUCK)!.occupants).toEqual({ driver: 1 })
      expect(w.entities.get(TRUCK)!.possessedBy).toBe(1) // A still drives
    }

    // Driver exits (the full driver triple): the truck is empty again.
    submit({ t: 'possess', id: TRUCK, client: null, seat: 'driver' })
    submit({ t: 'ghost', id: PAWN_A, on: false })
    submit({ t: 'possess', id: PAWN_A, client: 1, seat: 'pilot' })
    stepBoth()
    for (const w of [wA, wB]) {
      expect(w.entities.get(TRUCK)!.occupants).toEqual({})
      expect(w.entities.get(TRUCK)!.possessedBy).toBeNull()
    }
  }, 60_000)
})
