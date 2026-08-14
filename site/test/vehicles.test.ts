import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { VehicleFlags } from '../../content/vehicles/kit'
import { Buttons, DT, LocalSequencer, Registry, SimWorld, neutralInput, qAxisAngle, qIdent, qRotate, unseatOps, type Q4 } from '@schizo/engine'

/**
 * The M6 acceptance: a vehicle defined purely as content (prims + joints +
 * script) drives under possession — no vehicle-specific engine or net code.
 * The same generic authority stream that carries thrown crates carries cars.
 */

const setup = async (def: string) => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const vehicle = seq.spawn(def, [0, 0.4, 0], qIdent(), 0)
  world.step(seq.drain())
  for (let t = 0; t < 90; t++) world.step() // settle onto the suspension
  seq.submit({ t: 'possess', id: vehicle, client: 1, seat: 'driver' })
  world.step(seq.drain())
  return { world, vehicle }
}

const chassisPos = (world: SimWorld, vehicle: number): { x: number; z: number } => {
  const ent = world.entities.get(vehicle)!
  const rec = world.bodies.get(ent.partIds.get('chassis')!)!
  const t = rec.rb.translation()
  return { x: t.x, z: t.z }
}

describe('vehicles as content', () => {
  // The truck used to fold its wheels to 20°+ camber — its own tyres were
  // wedged into the hull and the contact wrench bent the joint chain
  // (schizo ADR 0013).
  it('truck wheels stay upright and seated under hard driving — no camber bend', async () => {
    const { world, vehicle } = await setup('truck')
    const minDist = 3 // governed slower — modest ground covered is enough
    const ent = world.entities.get(vehicle)!
    // Wheel names + their settled distance from the chassis. The seating check
    // below compares against THESE (not a hardcoded offset), so it's geometry-
    // agnostic — works for any vehicle and survives a model redo.
    const c0 = world.bodies.get(ent.partIds.get('chassis')!)!.rb.translation()
    const wheelNames = [...ent.partIds.keys()].filter((n) => /^w[FMR][LR]$/.test(n))
    const seatDist0: Record<string, number> = {}
    for (const n of wheelNames) {
      const w = world.bodies.get(ent.partIds.get(n)!)!.rb.translation()
      seatDist0[n] = Math.hypot(w.x - c0.x, w.y - c0.y, w.z - c0.z)
    }
    const rotOf = (part: string): Q4 => {
      const q = world.bodies.get(ent.partIds.get(part)!)!.rb.rotation()
      return [q.x, q.y, q.z, q.w]
    }

    // Full throttle with alternating hard steer — the load case that used to
    // visibly bend the wheels off their axles (20°+ folds; this guards THAT,
    // not solver-noise flex). 9°: the zero-scrub steering geometry carries
    // the bending moment on a longer carrier→hub lever, so transient flex
    // peaks a hair over the old 8° — traded knowingly for shimmy-free
    // steering (see the kit's hub note).
    const maxCamber = Math.sin((9 * Math.PI) / 180)
    const maxToe = Math.cos((9 * Math.PI) / 180)
    for (let t = 0; t < 360; t++) {
      const f = neutralInput()
      f.move = [t % 120 < 60 ? -1 : 1, 0, -1]
      world.setInput(1, f)
      world.step()
      if (t % 15 !== 0) continue
      const chassisRot = rotOf('chassis')
      const up = qRotate(chassisRot, [0, 1, 0])
      const right = qRotate(chassisRot, [1, 0, 0])
      for (const name of ['wFL', 'wFR', 'wRL', 'wRR']) {
        const spin = qRotate(rotOf(name), [1, 0, 0])
        // Camber: the spin axis must stay in the chassis's horizontal plane.
        const camber = Math.abs(spin[0] * up[0] + spin[1] * up[1] + spin[2] * up[2])
        expect(camber, `${name} camber at tick ${t}`).toBeLessThan(maxCamber)
        // Unsteered rear wheels also must not yaw off the axle (toe).
        if (name === 'wRL' || name === 'wRR') {
          const toe = Math.abs(spin[0] * right[0] + spin[1] * right[1] + spin[2] * right[2])
          expect(toe, `${name} toe at tick ${t}`).toBeGreaterThan(maxToe)
        }
      }
    }
    // And it actually drove somewhere under all that input.
    const c = world.bodies.get(ent.partIds.get('chassis')!)!.rb.translation()
    expect(Math.hypot(c.x, c.z)).toBeGreaterThan(minDist)

    // Regression: wheels must stay seated in their joints while driving —
    // contact impulses fighting the joints used to pop them out visibly.
    for (const name of wheelNames) {
      const w = world.bodies.get(ent.partIds.get(name)!)!.rb.translation()
      const dist = Math.hypot(w.x - c.x, w.y - c.y, w.z - c.z)
      expect(Math.abs(dist - seatDist0[name]), `${name} stayed seated`).toBeLessThan(0.2)
    }
  }, 60_000)

  it('truck rides its springs at the authored stance and never launches itself', async () => {
    const { world, vehicle } = await setup('truck')
    const ent = world.entities.get(vehicle)!
    const chassis = world.bodies.get(ent.partIds.get('chassis')!)!.rb
    // Regression (schizo ADR 0013): the tyres wedged into the hull used to prop the
    // truck ~9 cm above the authored stance on penetration contacts, springs
    // unloaded — every disturbance then fired correction impulses. Settled =
    // authored is the sign the suspension (preload included) carries the load.
    expect(Math.abs(chassis.translation().y - 0.74)).toBeLessThan(0.02)
    const restY = chassis.translation().y

    // Full-throttle boost weave on FLAT ground: any vertical action at all is
    // the solver fighting itself — the fly-into-the-air failure mode.
    let maxRise = 0
    let maxVy = 0
    for (let t = 0; t < 600; t++) {
      const f = neutralInput()
      f.move = [t % 240 < 120 ? -1 : 1, 0, -1]
      f.buttons = Buttons.BOOST
      world.setInput(1, f)
      world.step()
      maxRise = Math.max(maxRise, chassis.translation().y - restY)
      maxVy = Math.max(maxVy, Math.abs(chassis.linvel().y))
    }
    expect(maxRise).toBeLessThan(0.05) // measured 0.00 post-fix, 0.20 before
    expect(maxVy).toBeLessThan(0.5) // measured 0.20 post-fix, 1.35 before
  }, 60_000)

  it('headlights are OFF until F, and the latch survives stepping out', async () => {
    const { world, vehicle } = await setup('truck')
    const ent = world.entities.get(vehicle)!
    const lit = (): boolean => (ent.animFlags & VehicleFlags.LIGHTS) !== 0

    // Off by default — driving is not the same statement as "lights on".
    for (let t = 0; t < 10; t++) {
      world.setInput(1, neutralInput())
      world.step()
    }
    expect(lit(), 'dark when you climb in').toBe(false)

    // F (the LIGHT bit — shared with the gun flashlight) toggles on the
    // RISING edge…
    const press = (down: boolean, ticks = 4): void => {
      for (let t = 0; t < ticks; t++) {
        const f = neutralInput()
        if (down) f.buttons = Buttons.LIGHT
        world.setInput(1, f)
        world.step()
      }
    }
    press(true)
    expect(lit(), 'F switched them on').toBe(true)
    press(true, 20) // …and HELD is not a retrigger
    expect(lit(), 'still on while held').toBe(true)
    press(false)
    expect(lit(), 'still on after release').toBe(true)
    press(true)
    expect(lit(), 'F switched them off again').toBe(false)

    // A latch, not a level: leave them on and step out — a parked truck can
    // keep its lights on you (and its beams keep lighting the road).
    press(false)
    press(true)
    expect(lit()).toBe(true)
    let seq = 9000
    world.step(
      [...unseatOps({ pawnId: 0, targetId: vehicle, seatName: 'driver', client: 1, drives: true, despawnOnExit: false })]
        .map((op) => ({ seq: seq++, op })),
    )
    for (let t = 0; t < 30; t++) world.step()
    expect(ent.possessedBy, 'out of the seat').toBe(null)
    expect(lit(), 'lights stayed on with nobody aboard').toBe(true)
  }, 60_000)

  it('handbrake breaks the rear loose — the truck drifts instead of tracking', async () => {
    // Two identical runs — boost straight to speed, then full-lock left for
    // 2.5 s — one with the handbrake (Space), one without. Drift = the slip
    // angle between velocity and nose opens up; grip = it stays modest.
    const run = async (handbrake: boolean): Promise<{ maxSlip: number; minLevel: number }> => {
      const { world, vehicle } = await setup('truck')
      const ent = world.entities.get(vehicle)!
      const chassis = world.bodies.get(ent.partIds.get('chassis')!)!.rb
      const straight = neutralInput()
      straight.move = [0, 0, -1]
      straight.buttons = Buttons.BOOST
      for (let t = 0; t < 240; t++) {
        world.setInput(1, straight)
        world.step()
      }
      let maxSlip = 0
      let minLevel = 1
      for (let t = 0; t < 150; t++) {
        const g = neutralInput()
        g.move = [-1, 0, -1]
        g.buttons = Buttons.BOOST | (handbrake ? Buttons.JUMP : 0)
        world.setInput(1, g)
        world.step()
        const v = chassis.linvel()
        const q = chassis.rotation()
        const nose = qRotate([q.x, q.y, q.z, q.w], [0, 0, -1])
        const speed = Math.hypot(v.x, v.z)
        if (speed > 4) {
          const cos = Math.max(-1, Math.min(1, (v.x * nose[0] + v.z * nose[2]) / speed))
          maxSlip = Math.max(maxSlip, Math.acos(cos))
        }
        const up = qRotate([q.x, q.y, q.z, q.w], [0, 1, 0])
        minLevel = Math.min(minLevel, up[1])
      }
      return { maxSlip, minLevel }
    }
    const grip = await run(false)
    const drift = await run(true)
    expect(drift.maxSlip).toBeGreaterThan(grip.maxSlip + 0.15) // clearly MORE sideways
    // Genuinely sideways in absolute terms. The handling-assist wave settles
    // the peak around 0.27–0.30 rad (≈16–17°) but ANY truck change re-rolls
    // the deterministic trajectory by ±0.03 (butterfly margin — measured
    // repeatedly). The relative check above is the real guard; this absolute
    // floor only catches the drift dying outright, so it sits well clear.
    // (Re-baselined 0.22 → 0.2 with the swing-latch hardening: doors that
    // used to crack past mid mid-drift and swing free now stay pinned, so
    // their swinging mass no longer feeds the slide — peak settled ~0.21.)
    expect(drift.maxSlip).toBeGreaterThan(0.2)
    expect(drift.minLevel).toBeGreaterThan(0.8) // slides, never tips
  }, 60_000)

  it('a pawn can stand on the truck roof — panels brace their welds', async () => {
    // Regression (mass-ratio flex): a 60 kg pawn on a 0.04 kg welded panel is
    // ~1500:1 across the joint — the solver can't brace it and the pawn
    // grinds straight through the roof. Standable shells carry extraMass.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const veh = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [8, 1.2, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step()

    const roof = world.bodies.get(world.entities.get(veh)!.partIds.get('cabRoof')!)!.rb
    const body = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!.rb
    body.setTranslation({ x: 0, y: 2.97, z: -0.55 }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    // Assert NO PENETRATION every tick of the stable window: before the fix
    // the feet ground 0.8 m down INTO the cab. (The frictionless capsule may
    // slowly glide off a wobbling roof much later — that's pawn design, ADR
    // 0005, not weld flex — so the window stays short and the bar is "never
    // sank", not "stayed forever".)
    let minClearance = Infinity
    for (let t = 0; t < 100; t++) {
      world.setInput(1, neutralInput())
      world.step()
      if (t < 30) continue // landing transient: suspension squats, pawn beds in
      const feet = body.translation().y - 0.875
      const roofTop = roof.translation().y + 0.05
      minClearance = Math.min(minClearance, feet - roofTop)
    }
    expect(minClearance).toBeGreaterThan(-0.06)
    expect(minClearance).toBeLessThan(0.2) // and it IS the roof it stands on
  }, 60_000)

  // Both sides — left doors open through NEGATIVE angles, right positive:
  // the classic L/R sign bug is exactly what this pins.
  it.each([
    { door: 'doorFL', handle: 'handleFL', out: -1 },
    { door: 'doorFR', handle: 'handleFR', out: 1 },
  ])('$door swings open outward, parks, and its handle rides along', async ({ door, handle, out }) => {
    const { world, vehicle } = await setup('truck')
    const ent = world.entities.get(vehicle)!
    const rb = world.bodies.get(ent.partIds.get(door)!)!.rb
    const handleRb = world.bodies.get(ent.partIds.get(handle)!)!.rb
    // Opening magnitude: the door's forward axis vs world forward (truck
    // spawns identity) — 1 closed, ~cos(1.15)≈0.41 at the open limit.
    const openCos = (): number => {
      const q = rb.rotation()
      return qRotate([q.x, q.y, q.z, q.w], [0, 0, 1])[2]
    }
    expect(openCos()).toBeGreaterThan(0.97) // detent holds it shut at rest
    const handleGap0 = (() => {
      const h = handleRb.translation()
      const d = rb.translation()
      return Math.hypot(h.x - d.x, h.y - d.y, h.z - d.z)
    })()

    // Yank the free (rear) edge outward, the way the beam would. The pull is
    // MASS-PROPORTIONAL (accel × m, like the real beam's spring — grab.ts),
    // so the test survives any future mass-budget change: ~145 m/s² is the
    // beam's max-accel-class pull on a panel this size.
    for (let t = 0; t < 120; t++) {
      const g = rb.translation()
      const q = rb.rotation()
      const [ox, oy, oz] = qRotate([q.x, q.y, q.z, q.w], [0, 0, 0.4])
      rb.applyImpulseAtPoint({ x: out * 145 * rb.mass() * DT, y: 0, z: 0 }, { x: g.x + ox, y: g.y + oy, z: g.z + oz }, true)
      world.step()
    }
    for (let t = 0; t < 120; t++) world.step() // release — detent finishes the swing
    const parked = openCos()
    expect(parked).toBeLessThan(0.75) // it opened well past the midpoint
    expect(parked).toBeGreaterThan(0.2) // ...and the limit stopped it near full open

    // Parks open; the handle stayed welded to its door through the swing.
    for (let t = 0; t < 120; t++) world.step()
    expect(Math.abs(openCos() - parked)).toBeLessThan(0.12)
    const h = handleRb.translation()
    const d = rb.translation()
    expect(Math.abs(Math.hypot(h.x - d.x, h.y - d.y, h.z - d.z) - handleGap0)).toBeLessThan(0.05)
  }, 60_000)

  it('truck tailgate: detent holds it closed, a hard pull swings it open to the limit', async () => {
    const { world, vehicle } = await setup('truck')
    const ent = world.entities.get(vehicle)!
    const gate = world.bodies.get(ent.partIds.get('bedTail')!)!.rb
    const upY = (): number => {
      const q = gate.rotation()
      return qRotate([q.x, q.y, q.z, q.w], [0, 1, 0])[1] // 1 = closed upright, ~0 = open flat
    }
    // Closed at rest — the detent doesn't let the spawn drop knock it open.
    expect(upY()).toBeGreaterThan(0.97)

    // Yank the top edge rearward, the way the grab beam would; once past the
    // travel midpoint the detent finishes the swing to the open limit itself.
    // Mass-proportional pull (~55 m/s² × panel mass — the beam's class of
    // force on this panel), so mass-budget changes don't strand the test.
    for (let t = 0; t < 120; t++) {
      const g = gate.translation()
      const q = gate.rotation()
      const [ox, oy, oz] = qRotate([q.x, q.y, q.z, q.w], [0, 0.2, 0])
      gate.applyImpulseAtPoint({ x: 0, y: 0, z: 55 * gate.mass() * DT }, { x: g.x + ox, y: g.y + oy, z: g.z + oz }, true)
      world.step()
    }
    for (let t = 0; t < 120; t++) world.step() // release — detent takes it home
    const parked = upY()
    expect(parked).toBeLessThan(0.35) // it opened...
    expect(parked).toBeGreaterThan(-0.35) // ...and the limit stopped it near flat

    // And it PARKS there — open is a stable pose, not a flop.
    for (let t = 0; t < 180; t++) world.step()
    expect(Math.abs(upY() - parked)).toBeLessThan(0.12)

    // The swing joint never destabilized the truck itself.
    const c = world.bodies.get(ent.partIds.get('chassis')!)!.rb
    const cq = c.rotation()
    expect(qRotate([cq.x, cq.y, cq.z, cq.w], [0, 1, 0])[1]).toBeGreaterThan(0.98)
  }, 60_000)

  it('truck tailgate: a cargo-class shove while ROLLING cannot crack it open', async () => {
    // The cargo regression: launching with a load shoved the gate open in the
    // old latch's blind window (below 2 m/s), and one shove past mid made the
    // detent re-target OPEN and hold it down. Rolling at launch speed, the
    // SAME beam-class shove that opens the gate when parked (test above) must
    // now bounce off — the latch engages at a crawl and the moving flip
    // threshold sits at 0.9 of travel.
    const { world, vehicle } = await setup('truck')
    const ent = world.entities.get(vehicle)!
    const gate = world.bodies.get(ent.partIds.get('bedTail')!)!.rb
    const chassis = world.bodies.get(ent.partIds.get('chassis')!)!.rb
    const upY = (): number => {
      const q = gate.rotation()
      return qRotate([q.x, q.y, q.z, q.w], [0, 1, 0])[1]
    }
    expect(upY()).toBeGreaterThan(0.97)
    for (let t = 0; t < 120; t++) {
      const v = chassis.linvel()
      chassis.setLinvel({ x: v.x, y: v.y, z: -1.2 }, true) // steady launch-speed roll
      const g = gate.translation()
      const q = gate.rotation()
      const [ox, oy, oz] = qRotate([q.x, q.y, q.z, q.w], [0, 0.2, 0])
      gate.applyImpulseAtPoint({ x: 0, y: 0, z: 55 * gate.mass() * DT }, { x: g.x + ox, y: g.y + oy, z: g.z + oz }, true)
      world.step()
    }
    for (let t = 0; t < 120; t++) world.step()
    expect(upY()).toBeGreaterThan(0.9) // still upright — it held the load
  }, 60_000)

  it('pawn rides the seat while driving and exits at the vehicle', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const veh = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [5, 2, 5], qIdent(), 1, { colors: [0xff0000] })
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()

    // Enter the seat (the server's op triple), with E still held afterwards.
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: veh, client: 1, seat: 'driver' })
    world.step(seq.drain())

    const drive = neutralInput()
    drive.move = [0, 0, -1]
    for (let t = 0; t < 300; t++) {
      const f = { ...drive, buttons: t < 20 ? Buttons.INTERACT : 0 }
      world.setInput(1, f)
      world.step()
    }

    const vehEnt = world.entities.get(veh)!
    // Regression: a held E across the possession tick must not insta-unseat.
    expect(vehEnt.possessedBy).toBe(1)

    // Regression: the pawn rides the seat mount instead of drifting off.
    // Derive the expected seat from the def (mount, rotated into the chassis
    // frame) so it tracks the content rather than a hardcoded height.
    const chassis = world.bodies.get(vehEnt.partIds.get('chassis')!)!.rb
    const ct = chassis.translation()
    const cq = chassis.rotation()
    expect(Math.hypot(ct.x, ct.z)).toBeGreaterThan(3) // the truck actually drove (governed slower)
    const mount = vehEnt.def.seats!.driver.mount
    const [mx, my, mz] = qRotate([cq.x, cq.y, cq.z, cq.w], mount)
    const pawnEnt = world.entities.get(pawn)!
    const pb = world.bodies.get(pawnEnt.partIds.get('body')!)!.rb.translation()
    const seatDist = Math.hypot(pb.x - (ct.x + mx), pb.y - (ct.y + my), pb.z - (ct.z + mz))
    expect(seatDist).toBeLessThan(0.3) // now the FULL mount is accounted for

    // Exit through the REAL flow (unseatOps — the same builder the client
    // and hub submit), so the SeatDef.exit placement runs.
    for (const op of unseatOps({ pawnId: pawn, targetId: veh, seatName: 'driver', client: 1, drives: true, despawnOnExit: false }))
      seq.submit(op)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) {
      world.setInput(1, neutralInput())
      world.step()
    }
    const pb2 = world.bodies.get(pawnEnt.partIds.get('body')!)!.rb.translation()
    expect(Math.hypot(pb2.x - ct.x, pb2.z - ct.z)).toBeLessThan(8)
    expect(Math.hypot(pb2.x - 5, pb2.z - 5)).toBeGreaterThan(4)
    // The stuck-exit regression: the pawn PLANTS at the seat's authored exit
    // — beside the door, clear of the closed cab shell, never buried in it.
    // Lateral offset measured in the chassis frame (conjugate rotation).
    const cq2 = chassis.rotation()
    const ct2 = chassis.translation()
    const rel = qRotate(
      [-cq2.x, -cq2.y, -cq2.z, cq2.w] as Q4,
      [pb2.x - ct2.x, pb2.y - ct2.y, pb2.z - ct2.z],
    )
    expect(Math.abs(rel[0])).toBeGreaterThan(1.15)
  }, 60_000)

  it('truck drives forward under throttle', async () => {
    const { world, vehicle } = await setup('truck')
    const start = chassisPos(world, vehicle)
    const drive = neutralInput()
    drive.move = [0, 0, -1]
    for (let t = 0; t < 360; t++) {
      world.setInput(1, drive)
      world.step()
    }
    expect(start.z - chassisPos(world, vehicle).z).toBeGreaterThan(4)
  }, 60_000)

  it('truck settles level and stays planted through a hard corner (anti-roll)', async () => {
    const { world, vehicle } = await setup('truck')
    const ent = world.entities.get(vehicle)!
    const level = (): number => {
      const q = world.bodies.get(ent.partIds.get('chassis')!)!.rb.rotation()
      return qRotate([q.x, q.y, q.z, q.w], [0, 1, 0])[1] // 1 = dead level
    }
    // Sits flat on its springs before anyone touches it.
    expect(level()).toBeGreaterThan(0.98)

    // Full throttle into full lock for 5 s — the load case the sway bars fight.
    // A wrong anti-roll sign is positive feedback here and rolls it onto its side.
    const turn = neutralInput()
    turn.move = [-1, 0, -1] // W + A
    let minLevel = 1
    for (let t = 0; t < 300; t++) {
      world.setInput(1, turn)
      world.step()
      minLevel = Math.min(minLevel, level())
    }
    expect(minLevel).toBeGreaterThan(0.8) // leaned into it but never tipped
    const c = world.bodies.get(ent.partIds.get('chassis')!)!.rb.translation()
    expect(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z)).toBe(true)
    expect(Math.hypot(c.x, c.z)).toBeGreaterThan(2) // and actually drove
  }, 60_000)

  it('welded entities form one authority island', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const a = seq.spawn('crate', [0, 0.36, 0], qIdent(), 0)
    const b = seq.spawn('crate', [0.71, 0.36, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()
    seq.submit({
      t: 'joint', jointId: 1, kind: 'fixed',
      a: { ent: a, part: 'body' }, b: { ent: b, part: 'body' },
      anchorA: [0.355, 0, 0], anchorB: [-0.355, 0, 0],
    })
    world.step(seq.drain())

    world.takeAuthority(a)
    world.step()
    // The weld is an island edge: taking A takes B.
    expect(world.effectiveHolder(world.entities.get(b)!)).toBe(1)
  }, 30_000)

  it('truck holds a smooth full-lock turn — no wheel shimmy, no understeer', async () => {
    // The shimmy, pinned: the steer position motor underdamped for its
    // stiffness limit-cycled against the tyre's scrub torque at ~20 Hz —
    // ±3° of visible camber wobble in any hard turn. The fix is damping
    // that keeps pace with the stiffness (truck.ts steerDamping); this
    // guards BOTH failure modes: wobble (p2p) and the original soft-motor
    // understeer (mean achieved angle vs command).
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [0, 0.7, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step()
    seq.submit({ t: 'possess', id: truck, client: 1, seat: 'driver' })
    world.step(seq.drain())

    const ent = world.entities.get(truck)!
    const rotOf = (part: string): Q4 => {
      const q = world.bodies.get(ent.partIds.get(part)!)!.rb.rotation()
      return [q.x, q.y, q.z, q.w]
    }
    // Straight run-up to speed, then sustained full-lock left with throttle.
    const drive = neutralInput()
    drive.move = [0, 0, -1]
    for (let t = 0; t < 240; t++) {
      world.setInput(1, drive)
      world.step()
    }
    const turn = neutralInput()
    turn.move = [1, 0, -1]
    const steerSig: number[] = []
    const camberSig: number[] = []
    const yawSig: number[] = []
    const speedSig: number[] = []
    let prevNose: [number, number, number] | null = null
    for (let t = 0; t < 240; t++) {
      world.setInput(1, turn)
      world.step()
      const cq = rotOf('chassis')
      const nose = qRotate(cq, [0, 0, -1])
      if (t < 150) { prevNose = nose as [number, number, number]; continue } // sample the established steady state
      const cUp = qRotate(cq, [0, 1, 0])
      const cRight = qRotate(cq, [1, 0, 0])
      const hNose = qRotate(rotOf('wFLHub'), [0, 0, -1])
      steerSig.push(hNose[0] * cRight[0] + hNose[1] * cRight[1] + hNose[2] * cRight[2])
      const spin = qRotate(rotOf('wFL'), [1, 0, 0])
      camberSig.push(spin[0] * cUp[0] + spin[1] * cUp[1] + spin[2] * cUp[2])
      // Actual path curvature: yaw rate from successive nose headings.
      const cross = prevNose![2] * nose[0] - prevNose![0] * nose[2]
      yawSig.push(Math.abs(cross) / DT)
      prevNose = nose as [number, number, number]
      const v = world.bodies.get(ent.partIds.get('chassis')!)!.rb.linvel()
      speedSig.push(Math.hypot(v.x, v.z))
    }
    const p2p = (sig: number[]): number => Math.max(...sig) - Math.min(...sig)
    const mean = (sig: number[]): number => sig.reduce((a, b) => a + b, 0) / sig.length
    // Smooth: wobble at the solver noise floor (measured 0.001; the broken
    // limit cycle was 0.05–0.11), not visibly shimmying.
    expect(p2p(camberSig)).toBeLessThan(0.02)
    expect(p2p(steerSig)).toBeLessThan(0.02)
    // And it actually TURNS: full-speed path radius stays in the planted-pickup
    // band (measured ~25 m; the soft-motor understeer era was ~100 m). Radius,
    // not hub angle — past the tyres' optimal slip the hub angle is just scrub.
    const radius = mean(speedSig) / mean(yawSig)
    expect(radius).toBeLessThan(35)
    expect(radius).toBeGreaterThan(10)
  }, 60_000)

  it('doors stay latched through a hard fast turn', async () => {
    // The detent alone is tuned so the grab beam can pull a PARKED door open
    // — cornering inertia at boosted speed overwhelms it and the doors flap.
    // The latch (kit swing loop) multiplies the closed-side hold once the
    // hull moves faster than a crawl.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [0, 0.7, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step()
    seq.submit({ t: 'possess', id: truck, client: 1, seat: 'driver' })
    world.step(seq.drain())

    const ent = world.entities.get(truck)!
    const doorYaw = (door: string): number => {
      const qc = world.bodies.get(ent.partIds.get('chassis')!)!.rb.rotation()
      const qd = world.bodies.get(ent.partIds.get(door)!)!.rb.rotation()
      // conj(qc)·qd, yaw about Y = the door's opening angle.
      const rx = qc.w * qd.x - qc.x * qd.w - (qc.y * qd.z - qc.z * qd.y)
      const ry = qc.w * qd.y - qc.y * qd.w - (qc.z * qd.x - qc.x * qd.z)
      const rz = qc.w * qd.z - qc.z * qd.w - (qc.x * qd.y - qc.y * qd.x)
      const rw = qc.w * qd.w + qc.x * qd.x + qc.y * qd.y + qc.z * qd.z
      return Math.atan2(2 * (rw * ry + rx * rz), 1 - 2 * (ry * ry + rz * rz))
    }
    const straight = neutralInput()
    straight.move = [0, 0, -1]
    straight.buttons = Buttons.BOOST
    for (let t = 0; t < 300; t++) {
      world.setInput(1, straight)
      world.step()
    }
    // Slalom at boost — alternating hard turns throw the doors both ways.
    let maxOpen = 0
    for (let t = 0; t < 300; t++) {
      const f = neutralInput()
      f.move = [t % 100 < 50 ? -1 : 1, 0, -1]
      f.buttons = Buttons.BOOST
      world.setInput(1, f)
      world.step()
      for (const d of ['doorFL', 'doorFR', 'doorRL', 'doorRR']) {
        maxOpen = Math.max(maxOpen, Math.abs(doorYaw(d)))
      }
    }
    expect(maxOpen).toBeLessThan(0.06) // ≈3.4° — closed, not flapping
  }, 60_000)

  it('X recovers a rolled truck: upright, in place, dead still', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    // Spawn belly-up (rolled π about Z), high enough that the flipped roof
    // clears the ground, and let it crash down onto its roof.
    const truck = seq.spawn('truck', [3, 2.6, -2], qAxisAngle([0, 0, 1], Math.PI), 0)
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) world.step()

    const chassisUp = (): number => {
      const q = world.bodies.get(world.entities.get(truck)!.partIds.get('chassis')!)!.rb.rotation()
      return qRotate([q.x, q.y, q.z, q.w], [0, 1, 0])[1]
    }
    expect(chassisUp()).toBeLessThan(-0.5) // genuinely upside down

    seq.submit({ t: 'possess', id: truck, client: 1, seat: 'driver' })
    world.step(seq.drain())
    // A few neutral ticks first: the justSeated edge-sync swallows buttons held
    // on the possession tick, so F must arrive as a real edge afterwards.
    for (let t = 0; t < 5; t++) {
      world.setInput(1, neutralInput())
      world.step()
    }
    const flip = neutralInput()
    flip.buttons = Buttons.FLY_TOGGLE
    world.setInput(1, flip)
    world.step()
    for (let t = 0; t < 90; t++) {
      world.setInput(1, neutralInput())
      world.step()
    }

    const rb = world.bodies.get(world.entities.get(truck)!.partIds.get('chassis')!)!.rb
    expect(chassisUp()).toBeGreaterThan(0.9) // wheels down
    const p = rb.translation()
    expect(Math.hypot(p.x - 3, p.z - -2)).toBeLessThan(1.0) // recovered IN PLACE
    expect(p.y).toBeGreaterThan(0.5) // settled on its springs, not in the floor
    expect(p.y).toBeLessThan(1.1)
    const v = rb.linvel()
    // Settled, not launched (the bug class was multi-m/s). Loose bound: the
    // residual settle speed swings ±0.3 with any truck trajectory change.
    expect(Math.hypot(v.x, v.y, v.z)).toBeLessThan(0.9)
  }, 60_000)

  it('taillight intent fires at the right times (brake/reverse/handbrake)', async () => {
    // The lamp bits (VehicleFlags, streamed via ctx.setAnim → ent.animFlags)
    // must read like a real car: REVERSE only once actually stopped/backward
    // (the old gate lit the white lens while still creeping forward, showing
    // BRAKE+REVERSE together), BRAKE whenever the throttle opposes motion or
    // the handbrake is held, and the two never both lit.
    const BRAKE = 1 << 0
    const REVERSE = 1 << 1
    const { world, vehicle } = await setup('truck')
    const ent = world.entities.get(vehicle)!
    const chassis = world.bodies.get(ent.partIds.get('chassis')!)!.rb
    const fwdSpeed = (): number => {
      const v = chassis.linvel()
      const nose = qRotate(
        [chassis.rotation().x, chassis.rotation().y, chassis.rotation().z, chassis.rotation().w],
        [0, 0, -1],
      )
      return v.x * nose[0] + v.z * nose[2]
    }

    // Accelerate forward: no lamps (coasting/driving isn't braking).
    const drive = neutralInput()
    drive.move = [0, 0, -1]
    for (let t = 0; t < 120; t++) {
      world.setInput(1, drive)
      world.step()
    }
    expect(ent.animFlags & (BRAKE | REVERSE)).toBe(0)

    // Hold S from speed to a full stop and into reverse. Through the WHOLE
    // sweep: never both bits, and REVERSE only once we're basically stopped.
    const back = neutralInput()
    back.move = [0, 0, 1]
    let sawBrake = false
    let sawReverse = false
    for (let t = 0; t < 220; t++) {
      world.setInput(1, back)
      world.step()
      const f = ent.animFlags
      expect(f & BRAKE && f & REVERSE).toBeFalsy() // never both
      if ((f & REVERSE) !== 0) expect(fwdSpeed()).toBeLessThan(0.15) // not while rolling forward
      if (f & BRAKE) sawBrake = true
      if (f & REVERSE) sawReverse = true
    }
    expect(sawBrake).toBe(true) // braked on the way down
    expect(sawReverse).toBe(true) // and ended up reversing

    // Handbrake (Space) at cruise lights the brake lamps.
    for (let t = 0; t < 120; t++) {
      world.setInput(1, drive)
      world.step()
    }
    const hb = neutralInput()
    hb.buttons = Buttons.JUMP
    world.setInput(1, hb)
    world.step()
    expect(ent.animFlags & BRAKE).not.toBe(0)
  }, 60_000)
})
