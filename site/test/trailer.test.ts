import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { LocalSequencer, Registry, SimWorld, neutralInput, qAxisAngle, qIdent, qRotate, vAdd } from '@schizo/engine'

/**
 * Tow trailer (Wave 3): a passive rolling entity hitched to a truck via a
 * SPHERICAL (ball) joint at the coupler (the same inter-entity `joint` op the
 * weld tool uses). Spherical because an unhitched trailer rests nose-down on
 * its tongue: its axes never align with the truck's at connect time, and a
 * revolute would correct that whole tilt in one solver step — the launch bug.
 * Once hitched, the truck's authority island covers the trailer and it follows
 * behind, swinging freely at the ball.
 */

// Truck rear hitch (chassis-local) and trailer ball (chassis-local) — the two
// joint anchors; kept here so the test documents the hitch geometry.
const TRUCK_HITCH: [number, number, number] = [0, -0.34, 2.7]
const TRAILER_BALL: [number, number, number] = [0, 0, -1.9]

const bodyOf = (world: SimWorld, id: number, part: string) =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!.rb

describe('tow trailer', () => {
  const setup = async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    // Behind the truck (+Z), tongue pointing at its rear.
    const trailer = seq.spawn('trailer', [0, 0.5, 4.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step()
    return { world, seq, truck, trailer }
  }

  it('spawns and stands on its own', async () => {
    const { world, trailer } = await setup()
    const t = bodyOf(world, trailer, 'chassis').translation()
    expect(Number.isFinite(t.y)).toBe(true)
    expect(t.y).toBeGreaterThan(0.2) // didn't sink through the floor
    expect(t.y).toBeLessThan(1.0)
  })

  it('rests with the rear ramp latched closed (upright), not flopped open', async () => {
    // The trailer is a lightly-active NEUTRAL entity: its onTick runs the swing
    // detent that holds the ramp/gate at whichever end of travel it is nearest.
    // At rest that must be CLOSED — a gate that flops open would spill cargo and
    // means the detent (or the gravity-close lean) regressed.
    const { world, trailer } = await setup()
    const chassis = bodyOf(world, trailer, 'chassis').translation()
    const gate = bodyOf(world, trailer, 'gate')
    const gp = gate.translation()
    // Closed = the panel stands up: its centre sits well above the deck. A
    // flopped/fallen gate would drop toward deck height.
    expect(gp.y - chassis.y).toBeGreaterThan(0.7)
    // ...and it is near-vertical (its local up still points mostly +Y).
    const q = gate.rotation()
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z)
    expect(upY).toBeGreaterThan(0.7)
  })

  it('the grab beam opens the ramp to the ground AND lifts it closed again', async () => {
    // The "can't pull the gate down" regression, driven by an emulation of the
    // REAL beam (grab.ts): spring 40/damp 8/clamp 120, ×min(1, BEAM_REF/m),
    // impulse = accel·m·DT at the grabbed point. Pins the whole recipe: the
    // parking brake (pull articulates the hinge instead of dragging the
    // trailer), the low midFrac (crack a third, detent+gravity finish), the
    // unhitched latch bypass, and holdOpen (closing is a lift against gravity,
    // not against the detent spring).
    const { world, trailer } = await setup()
    const chassis = bodyOf(world, trailer, 'chassis')
    const gate = bodyOf(world, trailer, 'gate')
    // Opening angle measured panel-vs-CHASSIS (an absolute reading folds the
    // nose-down tripod pitch into the number — the door-flap lesson).
    const relUpY = (): number => {
      const q = gate.rotation(), c = chassis.rotation()
      const up = (r: { x: number; y: number; z: number; w: number }): [number, number, number] => [
        2 * (r.x * r.y - r.w * r.z), 1 - 2 * (r.x * r.x + r.z * r.z), 2 * (r.y * r.z + r.w * r.x),
      ]
      const g = up(q), h = up(c)
      return g[0] * h[0] + g[1] * h[1] + g[2] * h[2]
    }
    const rotV = (r: { x: number; y: number; z: number; w: number }, v: number[]): number[] => {
      const tx = 2 * (r.y * v[2] - r.z * v[1]), ty = 2 * (r.z * v[0] - r.x * v[2]), tz = 2 * (r.x * v[1] - r.y * v[0])
      return [v[0] + r.w * tx + (r.y * tz - r.z * ty), v[1] + r.w * ty + (r.z * tx - r.x * tz), v[2] + r.w * tz + (r.x * ty - r.y * tx)]
    }
    const ptW = (local: number[]): number[] => {
      const p = gate.translation()
      const o = rotV(gate.rotation(), local)
      return [p.x + o[0], p.y + o[1], p.z + o[2]]
    }
    const m = gate.mass()
    const beamTick = (target: number[], local: number[]): void => {
      const a = ptW(local)
      const p = gate.translation()
      const lv = gate.linvel(), av = gate.angvel()
      const r = [a[0] - p.x, a[1] - p.y, a[2] - p.z]
      const vel = [lv.x + av.y * r[2] - av.z * r[1], lv.y + av.z * r[0] - av.x * r[2], lv.z + av.x * r[1] - av.y * r[0]]
      let acc = [0, 1, 2].map((i) => 40 * (target[i] - a[i]) - 8 * vel[i])
      const len = Math.hypot(acc[0], acc[1], acc[2])
      if (len > 120) acc = acc.map((c) => (c * 120) / len)
      const heavy = Math.min(1, 60 / m)
      gate.applyImpulseAtPoint(
        { x: (acc[0] * heavy * m) / 60, y: (acc[1] * heavy * m) / 60, z: (acc[2] * heavy * m) / 60 },
        { x: a[0], y: a[1], z: a[2] }, true,
      )
    }
    expect(relUpY()).toBeGreaterThan(0.9) // starts closed (upright vs chassis)

    // OPEN: drag the free edge back-and-down toward the ground; release once
    // it cracks past the detent flip — the detent lays it down from there.
    const tip = [0, 0.68, 0]
    const t0 = ptW(tip)
    const chassisZ0 = chassis.translation().z
    for (let t = 0; t < 150; t++) {
      if (relUpY() > 0.8) beamTick([t0[0], 0.2, t0[2] + 1.6], tip)
      world.step()
    }
    for (let t = 0; t < 300; t++) world.step()
    expect(relUpY(), 'ramp should lie fully open').toBeLessThan(0)
    const drift = Math.abs(chassis.translation().z - chassisZ0)
    expect(drift, `trailer dragged ${drift.toFixed(2)}m by the pull — parking brake regressed`).toBeLessThan(0.5)

    // CLOSE: lift the tip up toward above the hinge; past the flip the closed
    // detent takes it home.
    for (let t = 0; t < 240; t++) {
      if (relUpY() < 0.9) {
        const h = ptW([0, -0.725, 0])
        beamTick([h[0], h[1] + 1.45, h[2] - 0.25], tip)
      }
      world.step()
    }
    for (let t = 0; t < 240; t++) world.step()
    expect(relUpY(), 'ramp should stand closed again').toBeGreaterThan(0.9)
  }, 60_000)

  it('follows the truck once hitched, and shares its authority island', async () => {
    const { world, seq, truck, trailer } = await setup()
    // Hitch: spherical joint truck.chassis ↔ trailer.chassis at the ball,
    // mate-seating the coupler onto the tow ball first (the app's flow).
    seq.submit({
      t: 'joint', jointId: 1, kind: 'spherical',
      a: { ent: truck, part: 'chassis' }, b: { ent: trailer, part: 'chassis' },
      anchorA: TRUCK_HITCH, anchorB: TRAILER_BALL, mate: true,
    })
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step() // let the joint settle them together

    // The hitch is an authority-island edge: taking the truck takes the trailer.
    world.takeAuthority(truck)
    world.step()
    expect(world.effectiveHolder(world.entities.get(trailer)!)).toBe(1)

    const truckZ0 = bodyOf(world, truck, 'chassis').translation().z
    const trailerZ0 = bodyOf(world, trailer, 'chassis').translation().z
    const gap0 = trailerZ0 - truckZ0

    // Drive the truck forward (−Z) for 3 s.
    seq.submit({ t: 'possess', id: truck, client: 1, seat: 'driver' })
    world.step(seq.drain())
    const drive = neutralInput()
    drive.move = [0, 0, -1]
    for (let t = 0; t < 180; t++) {
      world.setInput(1, drive)
      world.step()
    }
    const truckZ1 = bodyOf(world, truck, 'chassis').translation().z
    const trailerZ1 = bodyOf(world, trailer, 'chassis').translation().z

    // The truck moved forward a good distance...
    expect(truckZ0 - truckZ1).toBeGreaterThan(3)
    // ...and the trailer came WITH it (didn't stay behind at the start line).
    expect(trailerZ0 - trailerZ1).toBeGreaterThan(3)
    // ...staying roughly a hitch-length behind (didn't detach or telescope).
    const gap1 = trailerZ1 - truckZ1
    expect(Math.abs(gap1 - gap0)).toBeLessThan(1.0)

    // ...and its wheels ROLL — the towed trailer is not a dragged sled. The
    // parking brake must fully release while hitched: Rapier reads a
    // velocity-motor force of 0 as UNLIMITED, so the old release call was
    // an infinite brake and the trailer skidded behind the truck ("moves/
    // slides weird while driving"). Rolling: |angvel.x| ≈ speed / wheel r.
    const tv = bodyOf(world, trailer, 'chassis').linvel()
    const speed = Math.hypot(tv.x, tv.z)
    const spin = Math.abs(bodyOf(world, trailer, 'wL').angvel().x)
    expect(speed).toBeGreaterThan(3) // still under way at measurement time
    expect(spin, `wheel spin ${spin.toFixed(1)} at ${speed.toFixed(1)} m/s`).toBeGreaterThan((speed / 0.36) * 0.6)
  }, 60_000)

  it('turning swings the trailer on the hitch hinge (not rigid)', async () => {
    const { world, seq, truck, trailer } = await setup()
    seq.submit({
      t: 'joint', jointId: 1, kind: 'spherical',
      a: { ent: truck, part: 'chassis' }, b: { ent: trailer, part: 'chassis' },
      anchorA: TRUCK_HITCH, anchorB: TRAILER_BALL, mate: true,
    })
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()
    seq.submit({ t: 'possess', id: truck, client: 1, seat: 'driver' })
    world.step(seq.drain())

    // Full-lock turn; the trailer's heading should diverge from the truck's
    // (the hinge lets it trail at an angle), not stay welded rigid.
    const turn = neutralInput()
    turn.move = [-1, 0, -1]
    let maxHeadingDiff = 0
    for (let t = 0; t < 240; t++) {
      world.setInput(1, turn)
      world.step()
      const tq = bodyOf(world, truck, 'chassis').rotation()
      const rq = bodyOf(world, trailer, 'chassis').rotation()
      // yaw of each about Y
      const ty = Math.atan2(2 * (tq.w * tq.y), 1 - 2 * tq.y * tq.y)
      const ry = Math.atan2(2 * (rq.w * rq.y), 1 - 2 * rq.y * rq.y)
      let d = Math.abs(ty - ry)
      if (d > Math.PI) d = 2 * Math.PI - d
      maxHeadingDiff = Math.max(maxHeadingDiff, d)
    }
    expect(maxHeadingDiff).toBeGreaterThan(0.15) // the hinge articulated
    // Truck stayed upright through it all.
    const q = bodyOf(world, truck, 'chassis').rotation()
    expect(1 - 2 * (q.x * q.x + q.z * q.z)).toBeGreaterThan(0.8)
  }, 60_000)

  it('hitching a crooked, nose-down trailer seats the coupler exactly — nobody launches', async () => {
    // The two hitch sins, pinned at once. Launch: an unhitched trailer ALWAYS
    // rests tilted (tripod, nose-down on its tongue) and the approach is never
    // square-on, so any orientation-constraining joint (revolute was tried)
    // corrects the tilt in one solver step and kicks both bodies. Gap: a joint
    // anchored at the ball's stale resting spot tows across an invisible rod
    // with the tongue dragging near the ground. `mate` + spherical fixes both:
    // the trailer is carried the last few cm so the coupler seats EXACTLY on
    // the tow ball, then the ball joint holds it there, orientation-free.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    // Yawed ~30°, ball ~0.25 m from the hitch — as sloppy as the app's couple
    // zone (0.4 m) ever lets a real hookup be.
    const trailer = seq.spawn('trailer', [1.05, 0.5, 4.5], qAxisAngle([0, 1, 0], 0.5), 0)
    world.step(seq.drain())
    for (let t = 0; t < 150; t++) world.step() // settle: trailer tripods nose-down

    seq.submit({
      t: 'joint', jointId: 1, kind: 'spherical',
      a: { ent: truck, part: 'chassis' }, b: { ent: trailer, part: 'chassis' },
      anchorA: TRUCK_HITCH, anchorB: TRAILER_BALL, mate: true,
    })
    world.step(seq.drain())

    // Watch the connect settle: peak speed of either chassis must stay at a
    // gentle clunk (measured ~0.18 — the levelled wheels landing back at
    // authored height), never bounce- or launch-grade.
    let peak = 0
    const speedOf = (id: number): number => {
      const v = bodyOf(world, id, 'chassis').linvel()
      return Math.hypot(v.x, v.y, v.z)
    }
    for (let t = 0; t < 90; t++) {
      world.step()
      peak = Math.max(peak, speedOf(truck), speedOf(trailer))
    }
    expect(peak).toBeLessThan(0.5)

    // The coupler SEATED: the trailer's ball point sits on the truck's hitch
    // point (a few mm of joint compliance allowed), tongue riding at hitch
    // height — not dragging at its nose-down rest height.
    const worldPoint = (id: number, local: [number, number, number]): [number, number, number] => {
      const b = bodyOf(world, id, 'chassis')
      const p = b.translation(), q = b.rotation()
      return vAdd([p.x, p.y, p.z], qRotate([q.x, q.y, q.z, q.w], local))
    }
    const hw = worldPoint(truck, TRUCK_HITCH)
    const bw = worldPoint(trailer, TRAILER_BALL)
    const gap = Math.hypot(hw[0] - bw[0], hw[1] - bw[1], hw[2] - bw[2])
    expect(gap).toBeLessThan(0.03)
    expect(bw[1]).toBeGreaterThan(0.3) // tongue carried at hitch height, not grounded

    // Both stayed grounded and upright.
    for (const id of [truck, trailer]) {
      const b = bodyOf(world, id, 'chassis')
      expect(b.translation().y).toBeLessThan(1.5)
      const q = b.rotation()
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z)
      expect(upY).toBeGreaterThan(0.8)
    }
  }, 60_000)
})
