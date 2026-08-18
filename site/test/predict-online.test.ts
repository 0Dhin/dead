import { describe, expect, it } from 'vitest'
import { Buttons, Registry, neutralInput, type V3 } from '@schizo/engine'
import { entities } from '../../packages/engine/test/fixtures'
import { createHub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { Predictor } from '@schizo/client/net/predict'

/**
 * The predictor against the REAL wire — the coverage gap the quantized state
 * lane (protocol v6) exposed: parity proves lockstep exactness WITHOUT
 * snapshots, and the Mirror skips the predictor, so nothing anywhere checked
 * that reconciliation stays quiet when the authority's snapshots come back
 * QUANTIZED. If the codec's error bands ever grow past the predictor's noise
 * floors (POS_EPS/ROT_EPS/VEL_EPS), corrections fire every packet and the
 * local pawn visibly jitters — "the screen moves on its own". These pin
 * corrections at ZERO in loopback, where nothing else (latency, input-timing
 * slip, tab throttling) can contribute.
 *
 * Mirrors session.ts's exact per-tick order: record the predicted pose,
 * THEN drain due snapshots — own pawn through reconcile, others through
 * applyEntityState.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const MS_PER_TICK = 1000 / 60

const boot = async () => {
  const hub = await createHub({
    defs: entities,
    pawnDef: 'player',
    bootstrap: (s) => {
      s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
    },
    log: () => {},
  })
  const m = await Mirror.connect(hub, registry())
  m.applySnapshots = false // we drain by hand, through the predictor
  hub.pump(0)
  const predictor = new Predictor()
  let tick = 0

  /** One session-ordered tick for the mirror + the hub. */
  const step = (input: Partial<Parameters<Mirror['setInput']>[0]> = {}): void => {
    m.setInput({ ...neutralInput(), ...input })
    m.step(1)
    tick++
    hub.pump(tick * MS_PER_TICK)
    predictor.record(m.world, m.pawnId)
    const due = m.pending.filter((p) => p.tick <= m.world.tick)
    m.pending = m.pending.filter((p) => p.tick > m.world.tick)
    for (const pkt of due) {
      for (const e of pkt.entities) {
        if (e.entityId === m.pawnId) predictor.reconcile(m.world, m.pawnId, e, pkt.tick)
        else m.world.applyEntityState(e.entityId, pkt.sender, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq, e.tone)
      }
    }
  }

  return { hub, m, predictor, step }
}

describe('predictor vs the quantized state lane (protocol v6)', () => {
  it('an IDLE pawn takes zero corrections — quantization noise stays under the floors', async () => {
    const { m, predictor, step } = await boot()
    expect(m.welcomed).toBe(true)
    for (let t = 0; t < 120; t++) step() // settle: spawn drop, ground contact
    predictor.corrections = 0
    for (let t = 0; t < 300; t++) step()
    expect(predictor.corrections, '5 s of standing still must not correct once').toBe(0)
  })

  it('a pawn WALKING on steady input takes zero corrections in loopback', async () => {
    const { m, predictor, step } = await boot()
    for (let t = 0; t < 120; t++) step()
    const capsule = (): { x: number; z: number } => {
      const ent = m.world.entities.get(m.pawnId)!
      const rec = m.world.bodies.get(ent.partIds.values().next().value!)!
      return { x: rec.currPos[0], z: rec.currPos[2] }
    }
    const start = capsule()
    predictor.corrections = 0
    for (let t = 0; t < 300; t++) step({ move: [0, 0, 1] })
    const end = capsule()
    const travelled = Math.hypot(end.x - start.x, end.z - start.z)
    // Guard against a vacuous pass: an input-shape typo once left this test
    // "walking" a stationary pawn. Zero corrections only counts if it moved.
    expect(travelled, 'the pawn actually walked').toBeGreaterThan(5)
    expect(predictor.corrections, 'steady motion must reconcile as confirmed').toBe(0)
  })

  it('input edges stay rare and bounded — the known timing wart does not cascade', async () => {
    const { predictor, step } = await boot()
    for (let t = 0; t < 120; t++) step()
    predictor.corrections = 0
    // Stop-start every half second: 10 edges over 5 s.
    for (let t = 0; t < 300; t++) step(Math.floor(t / 30) % 2 === 0 ? { move: [0, 0, 1] } : {})
    expect(predictor.corrections, 'corrections may fire only at edges, never per-packet').toBeLessThanOrEqual(10)
  })

  it('jumping and turning stay quiet too', async () => {
    const { predictor, step } = await boot()
    for (let t = 0; t < 120; t++) step()
    predictor.corrections = 0
    for (let t = 0; t < 300; t++)
      step({ move: [0, 0, 1], yaw: t * 0.01, buttons: t % 90 === 0 ? Buttons.JUMP : 0 })
    // Yaw sweeps + periodic jumps: allow edge corrections only.
    expect(predictor.corrections).toBeLessThanOrEqual(8)
  })
})

describe('a REMOTE pawn through the quantized lane (the observer view)', () => {
  it("B's view of A moving stays continuous — no jumps, no divergence", async () => {
    const hub = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
        s.spawn('crate', [4, 0.5, 8], [0, 0, 0, 1], 0) // in A's path — contact traffic
      },
      log: () => {},
    })
    const A = await Mirror.connect(hub, registry())
    const B = await Mirror.connect(hub, registry()) // applySnapshots stays true
    hub.pump(0)
    let tick = 0
    const step = (): void => {
      tick++
      A.step(1)
      B.step(1)
      hub.pump(tick * MS_PER_TICK)
    }
    for (let t = 0; t < 120; t++) step() // both settle

    const remoteCapsule = (): [number, number, number] | null => {
      const ent = B.world.entities.get(A.pawnId)
      if (!ent) return null
      const rec = B.world.bodies.get(ent.partIds.values().next().value!)
      return rec ? [rec.currPos[0], rec.currPos[1], rec.currPos[2]] : null
    }
    expect(remoteCapsule(), "B sees A's pawn").not.toBeNull()

    // A walks and turns for 5 s; B watches. A remote pawn at walking speed
    // covers ~0.1 m/tick — anything over 0.5 m in one tick IS the reported
    // "jumping around", and NaN is the physics blowing up.
    A.setInput({ ...neutralInput(), move: [0, 0, 1] })
    let prev = remoteCapsule()!
    let maxStep = 0
    let travelled = 0
    for (let t = 0; t < 300; t++) {
      if (t === 150) A.setInput({ ...neutralInput(), move: [1, 0, 0], yaw: 1.2 })
      step()
      const cur = remoteCapsule()!
      for (const v of cur) expect(Number.isFinite(v), 'finite remote position').toBe(true)
      const d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2])
      maxStep = Math.max(maxStep, d)
      travelled += d
      prev = cur
    }
    expect(travelled, "A actually moved in B's view").toBeGreaterThan(5)
    expect(maxStep, 'no per-tick jump beyond half a metre').toBeLessThan(0.5)

    // A stops; B's view converges onto the hub's truth.
    A.setInput(neutralInput())
    for (let t = 0; t < 120; t++) step()
    const hubEnt = hub.world.entities.get(A.pawnId)!
    const hubRec = hub.world.bodies.get(hubEnt.partIds.values().next().value!)!
    const bView = remoteCapsule()!
    const finalErr = Math.hypot(
      bView[0] - hubRec.currPos[0], bView[1] - hubRec.currPos[1], bView[2] - hubRec.currPos[2],
    )
    expect(finalErr, "B's rest view sits on the hub's truth").toBeLessThan(0.05)

    // EVERY part, not just the capsule — the blind spot that let protocol
    // v6's quantization ship: the capsule stayed glassy while the 13-part
    // jointed doll, re-seated a few mm into constraint violation each
    // snapshot, resonated with its own muscle motors and blew up
    // exponentially (error banks measured at 1e9 m live). Max per-part
    // divergence between B's replica and hub truth must stay small for the
    // WHOLE assembly, or the codec is fighting the solver.
    const bEnt = B.world.entities.get(A.pawnId)!
    const hubIds = [...hubEnt.partIds.values()]
    const bIds = [...bEnt.partIds.values()]
    expect(bIds.length, 'same anatomy on both replicas').toBe(hubIds.length)
    let maxPartErr = 0
    for (let i = 0; i < hubIds.length; i++) {
      const h = hub.world.bodies.get(hubIds[i])!
      const b = B.world.bodies.get(bIds[i])!
      const d = Math.hypot(
        b.currPos[0] - h.currPos[0], b.currPos[1] - h.currPos[1], b.currPos[2] - h.currPos[2],
      )
      maxPartErr = Math.max(maxPartErr, d)
    }
    expect(maxPartErr, 'no part of the jointed doll diverged').toBeLessThan(0.1)
  })
})

describe('the SECOND joiner', () => {
  it("B's input drives B's pawn ON THE HUB, and B's predictor stays quiet", async () => {
    const hub = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => { s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0) },
      log: () => {},
    })
    const A = await Mirror.connect(hub, registry())
    hub.pump(0)
    let tick = 0
    const MS = 1000 / 60
    // A settles alone first — the exact live sequence (A loads, then B joins).
    for (let t = 0; t < 60; t++) { tick++; A.step(1); hub.pump(tick * MS) }

    const B = await Mirror.connect(hub, registry())
    B.applySnapshots = false
    const predictor = new Predictor()
    const stepBoth = (bInput: Parameters<Mirror['setInput']>[0]): void => {
      tick++
      A.step(1)
      B.setInput({ ...neutralInput(), ...bInput })
      B.step(1)
      hub.pump(tick * MS)
      predictor.record(B.world, B.pawnId)
      const due = B.pending.filter((p) => p.tick <= B.world.tick)
      B.pending = B.pending.filter((p) => p.tick > B.world.tick)
      for (const pkt of due) {
        for (const e of pkt.entities) {
          if (e.entityId === B.pawnId) predictor.reconcile(B.world, B.pawnId, e, pkt.tick)
          else B.world.applyEntityState(e.entityId, pkt.sender, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq, e.tone)
        }
      }
    }
    for (let t = 0; t < 120; t++) stepBoth({}) // B settles
    expect(B.welcomed).toBe(true)

    const hubB = (): [number, number] => {
      const ent = hub.world.entities.get(B.pawnId)!
      const rec = hub.world.bodies.get(ent.partIds.values().next().value!)!
      return [rec.currPos[0], rec.currPos[2]]
    }
    const start = hubB()
    predictor.corrections = 0
    for (let t = 0; t < 300; t++) stepBoth({ move: [0, 0, 1] })
    const end = hubB()
    const hubTravel = Math.hypot(end[0] - start[0], end[1] - start[1])
    expect(hubTravel, "B's pawn moved on the HUB — its input arrived and drove it").toBeGreaterThan(5)
    expect(predictor.corrections, "B's prediction was confirmed, not rubber-banded").toBe(0)
  })
})

describe('input-arrival race (why mouse-look rubber-banded)', () => {
  const boot2 = async () => {
    const hub = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => { s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0) },
      log: () => {},
    })
    const m = await Mirror.connect(hub, registry())
    m.applySnapshots = false
    hub.pump(0)
    const predictor = new Predictor()
    return { hub, m, predictor }
  }
  const MS = 1000 / 60
  const drain = (m: Mirror, predictor: Predictor): void => {
    predictor.record(m.world, m.pawnId)
    const due = m.pending.filter((p) => p.tick <= m.world.tick)
    m.pending = m.pending.filter((p) => p.tick > m.world.tick)
    for (const pkt of due)
      for (const e of pkt.entities)
        if (e.entityId === m.pawnId) predictor.reconcile(m.world, m.pawnId, e, pkt.tick)

  }

  it('LOSING the race (hub steps first) diverges a mouse-looking pawn — the live bug', async () => {
    const { hub, m, predictor } = await boot2()
    let tick = 0
    for (let t = 0; t < 120; t++) { tick++; m.step(1); hub.pump(tick * MS); drain(m, predictor) }
    predictor.corrections = 0
    for (let t = 0; t < 300; t++) {
      tick++
      hub.pump(tick * MS) // hub steps tick FIRST — the frame for it hasn't been sent yet
      m.setInput({ ...neutralInput(), move: [0, 0, 1], yaw: tick * 0.02 })
      m.step(1)
      drain(m, predictor)
    }
    // Not an assertion of goodness — an assertion the RACE MATTERS: this is
    // the divergence two players felt as constant rubber-banding. If this
    // ever reads 0, the race stopped mattering and RUN_AHEAD can go.
    expect(predictor.corrections, 'losing the race must diverge').toBeGreaterThan(0)
  })

  it('RUN-AHEAD wins the race: 3 ticks ahead, mouse-look reconciles exactly', async () => {
    const { hub, m, predictor } = await boot2()
    let tick = 0
    for (let t = 0; t < 120; t++) { tick++; m.step(1); hub.pump(tick * MS); drain(m, predictor) }
    // Emulate session RUN_AHEAD_TICKS: the mirror steps 3 ticks ahead, so
    // every frame is queued hub-side before its tick steps.
    for (let i = 0; i < 3; i++) { tick++; m.setInput({ ...neutralInput(), move: [0, 0, 1], yaw: tick * 0.02 }); m.step(1) }
    predictor.corrections = 0
    for (let t = 0; t < 300; t++) {
      hub.pump((tick - 2) * MS) // hub trails 3 ticks behind the mirror
      m.setInput({ ...neutralInput(), move: [0, 0, 1], yaw: (tick + 1) * 0.02 })
      tick++
      m.step(1)
      drain(m, predictor)
    }
    expect(predictor.corrections, 'ahead of the race, prediction is exact').toBe(0)
  })
})

describe('the DRIVEN vehicle (the healing lane vehicles never had)', () => {
  it('a steering truck stays glued to hub truth on the driver\'s replica', async () => {
    const hub = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
        s.spawn('truck', [6, 0.8, 6], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const m = await Mirror.connect(hub, registry())
    m.applySnapshots = false
    hub.pump(0)
    const predictor = new Predictor()
    let tick = 0
    const MS = 1000 / 60
    const step = (input: Parameters<Mirror['setInput']>[0] = {}): void => {
      m.setInput({ ...neutralInput(), ...input })
      m.step(1)
      tick++
      hub.pump(tick * MS)
      predictor.record(m.world, m.pawnId)
      const heldIds: number[] = []
      for (const ent of m.world.entities.values())
        if (ent.id !== m.pawnId && m.world.effectiveHolder(ent) === m.clientId) heldIds.push(ent.id)
      predictor.recordHeld(m.world, heldIds)
      for (const pkt of m.pending.filter((p) => p.tick <= m.world.tick)) {
        for (const e of pkt.entities) {
          if (e.entityId === m.pawnId) {
            const pawn = m.world.entities.get(m.pawnId)
            if (pawn && m.world.ownerSeatOf(pawn) === null) predictor.reconcile(m.world, m.pawnId, e, pkt.tick)
          } else if (heldIds.includes(e.entityId)) {
            predictor.reconcileHeld(m.world, e.entityId, e, pkt.tick)
          } else {
            m.world.applyEntityState(e.entityId, pkt.sender, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq, e.tone)
          }
        }
      }
      m.pending = m.pending.filter((p) => p.tick > m.world.tick)
    }
    for (let t = 0; t < 120; t++) step()

    // Find the truck, walk in blind trust of the fixture, and take the wheel.
    let truckId = -1
    for (const ent of hub.world.entities.values()) if (ent.defName === 'truck') truckId = ent.id
    expect(truckId, 'the truck exists').toBeGreaterThan(0)
    m.send({ t: 'reqSeat', id: truckId, seat: 'driver' })
    for (let t = 0; t < 30; t++) step() // seat flow + op margin land

    expect(m.world.effectiveHolder(m.world.entities.get(truckId)!), 'the mirror drives the truck')
      .toBe(m.clientId)

    // Drive hard: throttle + a slow steering sweep, 8 seconds.
    const hullErr = (): number => {
      const h = hub.world.bodies.get(hub.world.entities.get(truckId)!.partIds.values().next().value!)!
      const l = m.world.bodies.get(m.world.entities.get(truckId)!.partIds.values().next().value!)!
      return Math.hypot(
        l.currPos[0] - h.currPos[0], l.currPos[1] - h.currPos[1], l.currPos[2] - h.currPos[2],
      )
    }
    let maxErr = 0
    let lateErr = 0
    for (let t = 0; t < 480; t++) {
      if (t === 200) {
        // A server-side surprise the prediction never saw — another player
        // clipping the truck, in miniature: a hub-only lateral shove. The
        // unhealed replica keeps driving its phantom forever; the healing
        // lane re-converges within a few snapshots.
        const hullId = hub.world.entities.get(truckId)!.partIds.values().next().value!
        hub.world.bodies.get(hullId)!.rb.applyImpulse({ x: 9000, y: 0, z: 0 }, true)
      }
      step({ move: [0, 0, 1], yaw: Math.sin(t / 60) * 0.8 })
      maxErr = Math.max(maxErr, hullErr())
      if (t > 260) lateErr = Math.max(lateErr, hullErr())
    }
    // The transient right after the shove may reach the kick's size; what
    // matters is convergence: a second after it, the driver's truck is back
    // on hub truth. Unhealed, the phantom keeps the offset (and grows it
    // through every subsequent turn) — this is the assertion that fails
    // without the vehicle lane.
    expect(lateErr, 'the driven hull re-converges after a server-side shove').toBeLessThan(0.35)
    expect(maxErr, 'even the transient stays bounded').toBeLessThan(1.5)
  })
})

describe('a DOWNED remote pawn (the stream puppet)', () => {
  it("B's view of A's knockdown and get-up tracks hub truth — no collapse-yank sawtooth", async () => {
    // LIVE site content, not the engine fixtures: only the real pawn has
    // health — the fixture pawn's pawnTakeHit reads health: undefined and
    // can never die, which made the vacuity guard fire on draft two.
    const { defs: liveDefs } = await import('../manifest.sim')
    const liveRegistry = (): Registry => {
      const r = new Registry()
      for (const [name, def] of Object.entries(liveDefs)) r.register(name, def)
      return r
    }
    const hub = await createHub({
      defs: liveDefs,
      pawnDef: 'pawn',
      bootstrap: (s) => { s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0) },
      log: () => {},
    })
    const A = await Mirror.connect(hub, liveRegistry())
    const B = await Mirror.connect(hub, liveRegistry())
    hub.pump(0)
    let tick = 0
    const MS = 1000 / 60
    const step = (): void => {
      tick++
      A.step(1)
      B.step(1)
      hub.pump(tick * MS)
    }
    for (let t = 0; t < 120; t++) step()

    // Knock A down the way it happens live: B SHOOTS A dead through the hit
    // op (a capsule impulse cannot trip the crash detector — the capsule's
    // velocity is script-integrated and wipes external impulses; and
    // reqRagdoll NO-OPS without a ragdollDef, which made this test's first
    // draft measure a standing pawn: vacuity guard below).
    const aPos = (): V3 => {
      const rec = hub.world.bodies.get(hub.world.entities.get(A.pawnId)!.partIds.values().next().value!)!
      return [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
    }
    const p = aPos()
    B.send({
      t: 'reqHit', target: A.pawnId, part: 'body',
      point: [p[0], p[1] + 0.2, p[2]], dir: [1, 0, 0],
      amount: 250, impulse: 60, kind: 'test', attacker: B.pawnId,
    } as never)
    for (let t = 0; t < 30; t++) step()
    expect(hub.world.entities.get(A.pawnId)!.animState, 'A is actually DOWN on the hub')
      .toBe(5 /* AnimState.RAGDOLL */)

    // Through the tumble, the settle, and the get-up, B's copy of EVERY part
    // of A's pawn must track the hub. Without the puppet the doll lies limp
    // between packets while the hub streams a RISING body — sawtooth banks of
    // ~1 m for the whole rise (the live log's signature).
    // Measure only while the pawn is DOWN on BOTH replicas — the inline
    // respawn teleports the hub's copy to the spawn ring, and B legitimately
    // learns that a packet later (a snap by design, banked by apply).
    let maxErr = 0
    let downTicks = 0
    for (let t = 0; t < 600; t++) {
      step()
      const hubEnt = hub.world.entities.get(A.pawnId)
      const bEnt = B.world.entities.get(A.pawnId)
      if (!hubEnt || !bEnt) continue
      if (hubEnt.animState !== 5 || bEnt.animState !== 5) continue // RAGDOLL on both
      downTicks++
      if (downTicks < 6) continue // let B's first downed packets land
      const hubIds = [...hubEnt.partIds.values()]
      const bIds = [...bEnt.partIds.values()]
      for (let i = 0; i < hubIds.length; i++) {
        const h = hub.world.bodies.get(hubIds[i])
        const b = B.world.bodies.get(bIds[i])
        if (!h || !b) continue
        const d = Math.hypot(
          b.currPos[0] - h.currPos[0], b.currPos[1] - h.currPos[1], b.currPos[2] - h.currPos[2],
        )
        maxErr = Math.max(maxErr, d)
      }
    }
    expect(downTicks, 'the downed phase was actually observed').toBeGreaterThan(60)
    // 0.65, not the original 0.4: the puppet now PLAYS the stream as
    // prev→curr interpolation (one send interval of deliberate latency, so
    // sample swaps are continuous instead of yanking), and this bound
    // measures divergence against hub NOW — a tumbling doll at ~3 m/s wears
    // ~0.15 m of that latency as honest lag. Smooth-and-slightly-late is
    // the design choice; unbounded or sawtoothing error is what must fail.
    expect(maxErr, 'every part of the downed pawn stays on the stream').toBeLessThan(0.65)
  })

  it('a downed pawn streamed THROUGH a bystander does not eject them — the shove explosion', async () => {
    // The live cascade the first downed test missed by killing A alone: on
    // B's replica, no script ghosts A's RAGDOLL capsule, so the puppet used
    // to teleport an UN-ghosted collider into B's local capsule every tick.
    // Solver ejections shoved B metres off hub truth, B's crash detector
    // tripped on the ejection dv, and the pile-up compounded (error banks
    // measured live at 250 km). The derived ragdoll ghost kills the pump.
    const { defs: liveDefs } = await import('../manifest.sim')
    const liveRegistry = (): Registry => {
      const r = new Registry()
      for (const [name, def] of Object.entries(liveDefs)) r.register(name, def)
      return r
    }
    const hub = await createHub({
      defs: liveDefs,
      pawnDef: 'pawn',
      bootstrap: (s) => { s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0) },
      log: () => {},
    })
    const A = await Mirror.connect(hub, liveRegistry())
    const B = await Mirror.connect(hub, liveRegistry())
    hub.pump(0)
    let tick = 0
    const MS = 1000 / 60
    const step = (): void => {
      tick++
      A.step(1)
      B.step(1)
      hub.pump(tick * MS)
    }
    for (let t = 0; t < 120; t++) step()

    // Put A right on top of B's LOCAL capsule position, hub-side, then kill
    // it there — its streamed tumble must pass through B's replica-copy of
    // itself without shoving it.
    const bLocal = B.world.bodies.get(B.world.entities.get(B.pawnId)!.partIds.values().next().value!)!
    const aHubRec = hub.world.bodies.get(hub.world.entities.get(A.pawnId)!.partIds.values().next().value!)!
    // BESIDE B, not overlapping: a LIVE overlapped capsule pair ejects on
    // both replicas at different phases and contaminates the baseline (the
    // first draft measured that ejection, identically, with the fix on and
    // off). The corpse falls AT B's feet; the walk-through does the rest.
    aHubRec.rb.setTranslation({ x: bLocal.currPos[0] + 1.2, y: bLocal.currPos[1], z: bLocal.currPos[2] }, true)
    for (let t = 0; t < 10; t++) step()
    B.send({
      t: 'reqHit', target: A.pawnId, part: 'body',
      point: [bLocal.currPos[0] + 0.3, bLocal.currPos[1] + 0.4, bLocal.currPos[2]], dir: [1, 0, 0],
      amount: 250, impulse: 60, kind: 'test', attacker: B.pawnId,
    } as never)
    for (let t = 0; t < 30; t++) step()
    expect(hub.world.entities.get(A.pawnId)!.animState, 'A is DOWN, on top of B').toBe(5)

    // B now WALKS repeatedly through where A lies. The hub ghosts A's
    // capsule (the holder's script ran there), so hub-B passes freely; the
    // replica must agree — pre-fix, B's local copy hit A's un-ghosted
    // phantom collider, deflected off a body the hub says isn't there, and
    // diverged from hub truth within a second.
    const aRest = (): [number, number] => {
      const r = hub.world.bodies.get(hub.world.entities.get(A.pawnId)!.partIds.values().next().value!)!
      return [r.currPos[0], r.currPos[2]]
    }
    const bLoc = (): [number, number, number] => {
      const r = B.world.bodies.get(B.world.entities.get(B.pawnId)!.partIds.values().next().value!)!
      return [r.currPos[0], r.currPos[1], r.currPos[2]]
    }
    let yawFlip = 0
    let maxBErr = 0
    for (let t = 0; t < 300; t++) {
      const [ax, az] = aRest()
      const [bx, , bz] = bLoc()
      // Aim at A, self-correcting for the yaw convention: if 30 ticks of
      // walking GREW the distance, flip 180° and stay flipped.
      if (t === 30) {
        const d0 = Math.hypot(bLoc()[0] - ax, bLoc()[2] - az)
        if (d0 > Math.hypot(bx - ax, bz - az) + 0.01) yawFlip = Math.PI
      }
      B.setInput({ ...neutralInput(), move: [0, 0, 1], yaw: Math.atan2(ax - bx, az - bz) + yawFlip })
      step()
      const hubB = hub.world.bodies.get(hub.world.entities.get(B.pawnId)!.partIds.values().next().value!)!
      const locB = B.world.bodies.get(B.world.entities.get(B.pawnId)!.partIds.values().next().value!)!
      const d = Math.hypot(
        locB.currPos[0] - hubB.currPos[0], locB.currPos[1] - hubB.currPos[1], locB.currPos[2] - hubB.currPos[2],
      )
      maxBErr = Math.max(maxBErr, d)
    }
    expect(maxBErr, 'walking through the downed pawn, replica and hub agree').toBeLessThan(0.5)
  })
})

describe('two LIVE pawns pushing (run-ahead skew makes remote contact stale)', () => {
  it('sustained mutual shoving stays bounded — no local-only ragdoll fork, no error pump', async () => {
    // The live report this pins: "when the two players touch or push each
    // other we get the issue again" — banks compounding 0.3 m → 27 km.
    // Loopback hid it: at zero skew the streamed remote pose matches local
    // truth and capsule contact resolves identically everywhere. Live, a
    // client simulates RUN_AHEAD ticks past the hub clock and snapshots
    // arrive an interval late, so the remote pawn a replica presses against
    // is 3–7 ticks STALE — pressing on it is a divergence source that
    // re-seeds ~0.3–0.5 m EVERY packet, forever. That sustained source is
    // what armed the real bug, in the predictor: a correction dropped the
    // history behind it but left the 2–3 in-flight ticks AHEAD of it
    // un-shifted, so the next snapshots re-measured and re-applied the same
    // delta — a feedback loop whose gain crosses 1 exactly when corrections
    // fire every packet. The instrumented probe showed the signature: tones
    // matched, every velocity calm at ~2 m/s, while the own-capsule error
    // doubled every few packets (3 → 5 → 11 → 19 → 31 → 68 m…) to 4.5e17 m.
    // Isolated corrections (input edges, a single knock) never expose the
    // overlap — which is why every earlier predictor test stayed green.
    // Modeled here at the worst honest skew (run-ahead + a full send
    // interval, sprinting): approach, then 15 s of shoving with strafe
    // churn. The dv-detector forks this scenario also produces (local-only
    // staggers) are checked to stay COSMETIC: no replica may ragdoll a pawn
    // the hub says is standing, and no error may compound.
    const { defs: liveDefs } = await import('../manifest.sim')
    const liveRegistry = (): Registry => {
      const r = new Registry()
      for (const [name, def] of Object.entries(liveDefs)) r.register(name, def)
      return r
    }
    const hub = await createHub({
      defs: liveDefs,
      pawnDef: 'pawn',
      bootstrap: (s) => { s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0) },
      log: () => {},
    })
    const A = await Mirror.connect(hub, liveRegistry())
    const B = await Mirror.connect(hub, liveRegistry())
    A.applySnapshots = false
    B.applySnapshots = false
    const predA = new Predictor()
    const predB = new Predictor()
    hub.pump(0)
    // RUN_AHEAD_TICKS (3) + a full STATE_SEND_INTERVAL_TICKS (3): the widest
    // in-flight window a zero-RTT client sees — the depth of the correction
    // overlap under test. At 3 the loop gain stays just under 1 and the old
    // code survived; at 6 it exploded. Real internet RTT only widens it.
    const RUN_AHEAD = 6
    for (let t = 0; t < RUN_AHEAD; t++) {
      A.step(1)
      predA.record(A.world, A.pawnId)
      B.step(1)
      predB.record(B.world, B.pawnId)
    }
    let tick = 0
    const MS = 1000 / 60
    const drain = (m: Mirror, pred: Predictor): void => {
      const due = m.pending.filter((p) => p.tick <= m.world.tick)
      m.pending = m.pending.filter((p) => p.tick > m.world.tick)
      for (const pkt of due) {
        for (const e of pkt.entities) {
          if (e.entityId === m.pawnId) pred.reconcile(m.world, m.pawnId, e, pkt.tick)
          else m.world.applyEntityState(e.entityId, pkt.sender, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq, e.tone)
        }
      }
    }
    const step = (): void => {
      A.step(1)
      predA.record(A.world, A.pawnId)
      B.step(1)
      predB.record(B.world, B.pawnId)
      tick++
      hub.pump(tick * MS)
      drain(A, predA)
      drain(B, predB)
    }
    for (let t = 0; t < 120; t++) step() // settle: spawn drop, ground contact

    const cap = (w: (typeof hub)['world'], id: number): [number, number, number] => {
      const rec = w.bodies.get(w.entities.get(id)!.partIds.values().next().value!)!
      return [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
    }
    const hubDist = (): number => {
      const a = cap(hub.world, A.pawnId)
      const b = cap(hub.world, B.pawnId)
      return Math.hypot(a[0] - b[0], a[2] - b[2])
    }
    // Walk them into each other, self-correcting for the yaw convention
    // (the bystander test's trick): if 30 ticks of walking GREW the gap,
    // flip 180° and stay flipped.
    let yawFlip = 0
    const aimInputs = (churn = 0): void => {
      const a = cap(hub.world, A.pawnId)
      const b = cap(hub.world, B.pawnId)
      // Sprint: closing speed scales the per-packet staleness seed — walking
      // shoves sat under the old code's loop-gain threshold and passed.
      A.setInput({ ...neutralInput(), move: [churn, 0, 1], yaw: Math.atan2(b[0] - a[0], b[2] - a[2]) + yawFlip, buttons: Buttons.BOOST })
      B.setInput({ ...neutralInput(), move: [-churn, 0, 1], yaw: Math.atan2(a[0] - b[0], a[2] - b[2]) + yawFlip, buttons: Buttons.BOOST })
    }
    const d0 = hubDist()
    let approach = 0
    for (; approach < 900 && hubDist() > 0.9; approach++) {
      if (approach === 30 && hubDist() > d0 + 0.01) yawFlip = Math.PI
      aimInputs()
      step()
    }
    expect(hubDist(), 'the two pawns actually met').toBeLessThan(1.0)

    // 15 s of sustained shoving. Strafe pressure alternates every 2 s so the
    // contact keeps churning like real play instead of settling into a
    // static wedge.
    let maxOwnErr = 0
    let maxRemoteErr = 0
    let forkTicks = 0
    let hubRagTicks = 0
    let contactTicks = 0
    const partErr = (w: (typeof hub)['world'], id: number): number => {
      const hubEnt = hub.world.entities.get(id)
      const rEnt = w.entities.get(id)
      if (!hubEnt || !rEnt) return 0
      const hubIds = [...hubEnt.partIds.values()]
      const rIds = [...rEnt.partIds.values()]
      let worst = 0
      for (let i = 0; i < hubIds.length; i++) {
        const h = hub.world.bodies.get(hubIds[i])
        const r = w.bodies.get(rIds[i])
        if (!h || !r) continue
        worst = Math.max(worst, Math.hypot(
          r.currPos[0] - h.currPos[0], r.currPos[1] - h.currPos[1], r.currPos[2] - h.currPos[2],
        ))
      }
      return worst
    }
    for (let t = 0; t < 900; t++) {
      aimInputs((Math.floor(t / 120) % 3) - 1)
      step()
      if (hubDist() < 1.0) contactTicks++
      const aOwn = cap(A.world, A.pawnId)
      const aHub = cap(hub.world, A.pawnId)
      const bOwn = cap(B.world, B.pawnId)
      const bHub = cap(hub.world, B.pawnId)
      for (const v of [...aOwn, ...bOwn]) expect(Number.isFinite(v), 'finite positions').toBe(true)
      maxOwnErr = Math.max(
        maxOwnErr,
        Math.hypot(aOwn[0] - aHub[0], aOwn[1] - aHub[1], aOwn[2] - aHub[2]),
        Math.hypot(bOwn[0] - bHub[0], bOwn[1] - bHub[1], bOwn[2] - bHub[2]),
      )
      maxRemoteErr = Math.max(maxRemoteErr, partErr(A.world, B.pawnId), partErr(B.world, A.pawnId))
      const hubARag = hub.world.entities.get(A.pawnId)!.animState === 5
      const hubBRag = hub.world.entities.get(B.pawnId)!.animState === 5
      if (hubARag || hubBRag) hubRagTicks++
      if ((A.world.entities.get(A.pawnId)!.animState === 5) !== hubARag) forkTicks++
      if ((B.world.entities.get(B.pawnId)!.animState === 5) !== hubBRag) forkTicks++
    }
    expect(contactTicks, 'the shove actually sustained contact').toBeGreaterThan(300)
    expect(hubRagTicks, 'a shove is not a crash — the hub downs nobody').toBe(0)
    expect(forkTicks, 'no replica ragdolls a pawn the hub says is standing').toBe(0)
    // 1.5, not the original 1.0: pawn-vs-pawn contact is now the crowd
    // separation force, and at worst-case skew each side computes it against
    // a ~9-tick-stale peer — an honest ~1.3 m transient at the moment of a
    // sprint collision, healing in a handful of corrections (measured: 21
    // over 14 bump cycles, against 417 with solver contact + forged
    // staggers). Compounding growth is what must fail here.
    expect(maxOwnErr, 'own-pawn prediction stays on hub truth through the shove').toBeLessThan(1.5)
    expect(maxRemoteErr, 'the remote pawn stays on the stream through the shove').toBeLessThan(1.5)
  })
})

describe('a WALKING remote pawn rides the stream (the limb sawtooth)', () => {
  it("every part of A moves continuously in B's world — no per-packet yank", async () => {
    // The "one player is still twitching" live log, named by the bank probe:
    // the MOVING player's feet and forearms banked 0.2–0.7 m twenty times a
    // second on the watching replica. At full tone the stream puppet used to
    // stand down, leaving the remote doll's parts as plain dynamic bodies
    // nothing drives between packets (muscles run only where the script
    // does) — and a walking foot oscillates at stride frequency, so the
    // stale coast misses by half a stride and every packet teleports it
    // back. The always-on puppet places every part along the interpolated
    // stream each tick; this pins the CONTINUITY of that motion under
    // run-ahead skew, per part, for a full walking loop.
    const { defs: liveDefs } = await import('../manifest.sim')
    const liveRegistry = (): Registry => {
      const r = new Registry()
      for (const [name, def] of Object.entries(liveDefs)) r.register(name, def)
      return r
    }
    const hub = await createHub({
      defs: liveDefs,
      pawnDef: 'pawn',
      bootstrap: (s) => { s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0) },
      log: () => {},
    })
    const A = await Mirror.connect(hub, liveRegistry())
    const B = await Mirror.connect(hub, liveRegistry())
    hub.pump(0)
    // Model the live skew: both clients simulate ahead of the packets they
    // receive (RUN_AHEAD_TICKS + a send interval — the zero-RTT worst case).
    for (let t = 0; t < 6; t++) {
      A.step(1)
      B.step(1)
    }
    let tick = 0
    const MS = 1000 / 60
    const step = (): void => {
      A.step(1)
      B.step(1)
      tick++
      hub.pump(tick * MS)
    }
    for (let t = 0; t < 120; t++) step()

    // A sprints a wide loop; B stands and watches. Track the per-tick
    // displacement of EVERY part of A's pawn in B's world.
    const partsOfA = (): Array<[number, number, number]> => {
      const ent = B.world.entities.get(A.pawnId)
      if (!ent) return []
      const out: Array<[number, number, number]> = []
      for (const id of ent.partIds.values()) {
        const rec = B.world.bodies.get(id)
        if (rec) out.push([rec.currPos[0], rec.currPos[1], rec.currPos[2]])
      }
      return out
    }
    let prev = partsOfA()
    let prevStep: Array<[number, number, number]> | null = null
    let maxStep = 0
    let backwardYanks = 0
    let travelled = 0
    for (let t = 0; t < 600; t++) {
      A.setInput({ ...neutralInput(), move: [0, 0, 1], yaw: t * 0.01, buttons: Buttons.BOOST })
      step()
      const cur = partsOfA()
      expect(cur.length, 'anatomy intact').toBe(prev.length)
      const steps: Array<[number, number, number]> = []
      for (let i = 0; i < cur.length; i++) {
        for (const v of cur[i]) expect(Number.isFinite(v), 'finite part positions').toBe(true)
        const s: [number, number, number] = [
          cur[i][0] - prev[i][0], cur[i][1] - prev[i][1], cur[i][2] - prev[i][2],
        ]
        steps.push(s)
        const d = Math.hypot(s[0], s[1], s[2])
        maxStep = Math.max(maxStep, d)
        // The sawtooth's signature: a large step OPPOSING the previous one —
        // the packet yanking the part BACK against its own motion. Honest
        // residue can't fake this: playback speed wobble points WITH the
        // motion, and a genuine limb turnaround is acceleration-bounded
        // (~200 m/s² of muscle reaches ~0.06 m of opposing step within one
        // tick) — an opposing step past 0.25 m is teleport-class, full stop.
        const ps = prevStep?.[i]
        if (ps && d > 0.25 && s[0] * ps[0] + s[1] * ps[1] + s[2] * ps[2] < 0) backwardYanks++
        if (i === 0) travelled += d
      }
      prevStep = steps
      prev = cur
    }
    expect(travelled, 'A actually sprinted the loop').toBeGreaterThan(20)
    // Two regimes, cleanly separated: the pre-fix per-packet teleport yanked
    // feet backward against their own swing ~100+ times over this loop
    // (live banks named footL/footR at 0.6–0.7 m, 20×/s); the interpolating
    // puppet's residue is a brief forward speed wobble.
    // The loose step ceiling only guards teleport-class discontinuities.
    //
    // Not zero since ADR 0031's contact lane, and the reason was verified,
    // not assumed: the HUB ITSELF steps a full-tone parked doll part ~0.38 m
    // in one tick when the walking capsule's re-seat wakes it (measured at
    // the exact yank tick, hub-side, this suite). At 20 Hz that snap was
    // sampled across a 3-tick span and interpolated below the 0.25 m
    // threshold — the old zero was partly the low-pass, not the absence.
    // The lane now delivers hub truth raw; the render never shows it (tone
    // all-1 = the rig owns the pose and these bodies are unread). A PACKET
    // artifact regression still fails loudly — it measures 100+, not ≤ 6.
    expect(backwardYanks, 'reversals stay rare hub-truth re-seats, never a per-packet sawtooth').toBeLessThanOrEqual(6)
    expect(maxStep, 'no teleport-class jump').toBeLessThan(0.8)
  })
})
