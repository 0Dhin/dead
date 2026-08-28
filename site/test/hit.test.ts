import { describe, expect, it } from 'vitest'
import {
  Buttons,
  LocalSequencer,
  Registry,
  SimWorld,
  flinchAction,
  neutralInput,
  qIdent,
  vNorm,
  vSub,
  type HitInfo,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { registerAll } from './fixtures'
import { FIRE as RIFLE_FIRE } from '../../content/weapons/rifle/entity'

/**
 * Combat HIT-1 in this world's content: the deagle routes hits on damageable
 * targets through ctx.requestHit (never a shooter-side impulse), and the
 * resulting sequenced hit op lands in each creature's onHit — hp math on the
 * target's own authority. The engine mechanism itself is pinned in
 * engine/test/hit-op.test.ts; this file pins the CONTENT wiring.
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 21, localClient: 1 })
  const requests: HitInfo[] = []
  world.reconfigure({ localClient: 1, onLocalHitRequest: (req) => requests.push(req) })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, requests, seq }
}

/** Drive the deagle's onUse directly with a crafted wielder frame — the
 *  unit seam under the full equip flow (golden-scenarios covers that). */
const fireAt = (world: SimWorld, gunId: number, wielderId: number, eye: V3, at: V3): void => {
  const gun = world.entities.get(gunId)!
  const fwd = vNorm(vSub(at, eye))
  const w = (use: boolean): WielderCtx => ({
    eye,
    fwd,
    look: qIdent(),
    bodyPos: [eye[0], eye[1] - 0.25, eye[2]],
    yaw: qIdent(),
    vel: [0, 0, 0],
    crouched: false,
    wielder: wielderId,
    use,
    aim: false,
    drop: false,
  })
  gun.def.onUse!(gun.ctx, w(false)) // equip tick (syncs the fire edge)
  world.step()
  gun.def.onUse!(gun.ctx, w(true)) // LMB edge → fire
}

describe('hit wiring (combat HIT-1)', () => {
  it('deagle → requestHit → hit op → a damageable target loses hp', async () => {
    const { world, requests, seq } = await setup()
    const target = seq.spawn('pawn', [0, 1, 0], qIdent(), 2) // neutral (someone else's), still hittable
    const shooter = seq.spawn('crate', [0, 0.5, 4], qIdent(), 0)
    const gun = seq.spawn('deagle', [0, 1, 3.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step() // settle

    const dp = world.entities.get(target)!.ctx.part('body').position()
    fireAt(world, gun, shooter, [0, 0.8, 4], dp)

    expect(requests).toHaveLength(1)
    const req = requests[0]
    expect(req.target).toBe(target)
    expect(req).toMatchObject({ amount: 50, impulse: 10, kind: 'bullet', source: shooter })

    // The sequenced op lands → the target's own onHit does the hp math.
    world.step([{ seq: 900, op: { t: 'hit', ...req } }])
    expect((world.entities.get(target)!.state as { health: number }).health).toBeLessThan(100)
  })

  it('a plain prop still takes the direct impulse (no request)', async () => {
    const { world, requests, seq } = await setup()
    const crate = seq.spawn('crate', [0, 0.5, 0], qIdent(), 0)
    const shooter = seq.spawn('crate', [0, 0.5, 4], qIdent(), 0)
    const gun = seq.spawn('deagle', [0, 1, 3.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()

    const cp = world.entities.get(crate)!.ctx.part('body').position()
    const beforeV = world.entities.get(crate)!.ctx.part('body').velocity()
    fireAt(world, gun, shooter, [0, 0.8, 4], cp)
    world.step()

    expect(requests).toHaveLength(0)
    const afterV = world.entities.get(crate)!.ctx.part('body').velocity()
    expect(afterV[2]).toBeLessThan(beforeV[2] - 0.1) // knocked away (-z), shooter-side
  })

  it('health 0 puts the pawn\'s OWN doll into the corpse — no swap, no ops (schizo ADR 0027)', async () => {
    const { world, seq } = await setup()
    const rags: unknown[] = []
    world.reconfigure({ onLocalRagdoll: (opts) => rags.push(opts) })
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    world.step(seq.drain())
    world.step([{ seq: 900, op: { t: 'possess', id: pawn, client: 1, seat: 'pilot' } }])
    for (let t = 0; t < 30; t++) world.step()

    const hit = (amount: number, s: number): void => {
      world.step([
        { seq: s, op: { t: 'hit', target: pawn, part: 'body', point: [0, 1, -0.3], dir: [0, 0, 1], amount, impulse: 10, kind: 'bullet', source: 999 } },
      ])
    }
    type St = { health: number; doll: { mode: number; deadTicks: number; wound: number } }
    hit(34, 901)
    expect((world.entities.get(pawn)!.state as St).health).toBe(66)
    expect((world.entities.get(pawn)!.state as St).doll.mode).toBe(0) // alive: still tracking
    hit(80, 902)
    const st = world.entities.get(pawn)!.state as St
    expect(st.health).toBe(0)
    expect(st.doll.mode).toBe(1) // the 0-crossing edge: the doll owns the body
    expect(st.doll.deadTicks).toBe(240) // t.RESPAWN_TICKS — the corpse timer
    expect(rags).toHaveLength(0) // and NOTHING rode the op lane — no swap exists
    hit(34, 903)
    expect((world.entities.get(pawn)!.state as St).doll.deadTicks).toBe(240) // re-shot corpse: timer untouched
  })

  it('a PARKED (unpossessed) pawn dies on its own doll and respawns in place (schizo ADR 0027)', async () => {
    // Since the corpse is the pawn's own doll (local physics + doll state,
    // no ops), a neutral pawn's death is deterministic on every replica —
    // the old possessed-only guard existed because the swap was a hub op.
    const { world, seq } = await setup()
    const rags: unknown[] = []
    world.reconfigure({ onLocalRagdoll: (opts) => rags.push(opts) })
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 2) // someone else's, never possessed
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()

    world.step([
      { seq: 901, op: { t: 'hit', target: pawn, part: 'body', point: [0, 1, -0.3], dir: [0, 0, 1], amount: 200, impulse: 10, kind: 'bullet', source: 999 } },
    ])
    type St = { health: number; doll: { mode: number } }
    expect((world.entities.get(pawn)!.state as St).health).toBe(0)
    expect((world.entities.get(pawn)!.state as St).doll.mode).toBe(1) // the corpse, on the pawn
    expect(rags).toHaveLength(0) // zero ops — that's what makes it neutral-safe
    for (let t = 0; t < 260; t++) world.step() // the corpse timer (240) runs out
    expect((world.entities.get(pawn)!.state as St).doll.mode).toBe(0)
    expect((world.entities.get(pawn)!.state as St).health).toBe(100) // respawned in place, standing
  })

  it('the corpse timer IS the respawn — spawn point, full health (schizo ADR 0027)', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    world.step(seq.drain())
    world.step([{ seq: 900, op: { t: 'possess', id: pawn, client: 1, seat: 'pilot' } }])
    for (let t = 0; t < 30; t++) world.step()
    const spawnPos = (world.entities.get(pawn)!.state as { spawnPos: V3 }).spawnPos
    expect(spawnPos).not.toBeNull() // recorded at first possession

    world.step([
      { seq: 901, op: { t: 'hit', target: pawn, part: 'body', point: [0, 1, -0.3], dir: [0, 0, 1], amount: 200, impulse: 10, kind: 'bullet', source: 999 } },
    ])
    // The corpse drifts somewhere else while it lies (nudge the anchor).
    world.entities.get(pawn)!.ctx.part('body').setPosition([8, 1, 8])
    for (let t = 0; t < 260; t++) world.step() // RESPAWN_TICKS = 240
    const st = world.entities.get(pawn)!.state as { health: number; staggerTicks: number; doll: { mode: number } }
    expect(st.health).toBe(100)
    expect(st.staggerTicks).toBe(0)
    expect(st.doll.mode).toBe(0)
    const p = world.entities.get(pawn)!.ctx.part('body').position()
    expect(Math.hypot(p[0] - spawnPos[0], p[2] - spawnPos[2])).toBeLessThan(0.2)
  })

  it('a corpse ignores E — the timer alone stands it back up (schizo ADR 0027)', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    world.step(seq.drain())
    world.step([{ seq: 900, op: { t: 'possess', id: pawn, client: 1, seat: 'pilot' } }])
    for (let t = 0; t < 30; t++) world.step()
    world.step([
      { seq: 901, op: { t: 'hit', target: pawn, part: 'body', point: [0, 1, -0.3], dir: [0, 0, 1], amount: 200, impulse: 10, kind: 'bullet', source: 999 } },
    ])
    type St = { doll: { mode: number }; health: number }
    // Hammer E through the corpse's lie-down: a death never gets up early.
    const E = { move: [0, 0, 0] as [number, number, number], yaw: 0, pitch: 0, buttons: Buttons.INTERACT, reach: 0, slot: 0 }
    for (let t = 0; t < 120; t++) {
      world.setInput(1, t % 20 < 10 ? E : neutralInput())
      world.step()
      expect((world.entities.get(pawn)!.state as St).doll.mode).toBe(1)
    }
    world.setInput(1, neutralInput())
    for (let t = 0; t < 140; t++) world.step() // out to the 240-tick timer
    expect((world.entities.get(pawn)!.state as St).doll.mode).toBe(0)
    expect((world.entities.get(pawn)!.state as St).health).toBe(100)
  })

  it('a wisp at 0 hp sinks dark for the KO window, then re-lights', async () => {
    const { world, seq } = await setup()
    const wisp = seq.spawn('wisp', [0, 1.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 5; t++) world.step()

    world.step([
      { seq: 900, op: { t: 'hit', target: wisp, part: 'body', point: [0, 1.4, -0.16], dir: [0, 0, 1], amount: 20, impulse: 10, kind: 'bullet', source: 999 } },
    ])
    const ent = world.entities.get(wisp)!
    expect((ent.state as { hp: number }).hp).toBe(0)
    for (let t = 0; t < 120; t++) world.step()
    const y = ent.ctx.part('body').position()[1]
    expect(y).toBeLessThan(0.6) // grounded, not hovering at 1.4
    for (let t = 0; t < 250; t++) world.step() // past KO_TICKS = 360
    expect((ent.state as { hp: number }).hp).toBe(20) // re-lit
  })

  it('the rifle fires FULL-AUTO on a held trigger and drains its mag', async () => {
    const { world, requests, seq } = await setup()
    const target = seq.spawn('pawn', [0, 1, 0], qIdent(), 2)
    const shooter = seq.spawn('crate', [0, 0.5, 3], qIdent(), 0)
    const gun = seq.spawn('rifle', [0, 1, 2.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()

    const gunEnt = world.entities.get(gun)!
    const dp = world.entities.get(target)!.ctx.part('body').position()
    const eye: V3 = [0, 0.8, 3]
    const fwd = vNorm(vSub(dp, eye))
    const w: WielderCtx = {
      eye, fwd, look: qIdent(), bodyPos: [0, 0.55, 3], yaw: qIdent(), vel: [0, 0, 0],
      crouched: false, wielder: shooter, use: true, aim: false, drop: false,
    }
    for (let t = 0; t < 20; t++) {
      gunEnt.def.onUse!(gunEnt.ctx, w)
      world.step()
    }
    // Cooldown 6 → shots at t 0,6,12,18 = 4 requests, all on the target.
    expect(requests.length).toBe(4)
    for (const r of requests) {
      expect(r.target).toBe(target)
      // The gun's own FIRE spec is the one definition — a hardcoded 4 here is
      // exactly what went stale when the reaction impulse was retuned.
      expect(r).toMatchObject({ amount: RIFLE_FIRE.damage, impulse: RIFLE_FIRE.impulse, kind: 'bullet' })
    }
    expect((gunEnt.state as { mag: number }).mag).toBe(30 - 4)
  })

  it('damage falls off with distance (aimed deagle at ~44 m)', async () => {
    const { world, requests, seq } = await setup()
    const target = seq.spawn('pawn', [0, 1, -40], qIdent(), 2)
    const shooter = seq.spawn('crate', [0, 0.5, 4], qIdent(), 0)
    const gun = seq.spawn('deagle', [0, 1, 3.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()

    const gunEnt = world.entities.get(gun)!
    const dp = world.entities.get(target)!.ctx.part('body').position()
    const eye: V3 = [0, 0.8, 4]
    const fwd = vNorm(vSub(dp, eye))
    const w = (use: boolean): WielderCtx => ({
      eye, fwd, look: qIdent(), bodyPos: [0, 0.55, 4], yaw: qIdent(), vel: [0, 0, 0],
      crouched: false, wielder: shooter, use, aim: true, drop: false,
    })
    // Raise the aim first: aimed shots are cone-0 TRUE, so the long shot
    // can't wander off the target; ~14 ticks eases aimW well past 0.5.
    for (let t = 0; t < 14; t++) {
      gunEnt.def.onUse!(gunEnt.ctx, w(false))
      world.step()
    }
    gunEnt.def.onUse!(gunEnt.ctx, w(true))
    expect(requests).toHaveLength(1)
    expect(requests[0].target).toBe(target)
    expect(requests[0].amount).toBeLessThan(50) // the falloff bit
    expect(requests[0].amount).toBeGreaterThanOrEqual(41) // …but only ~12% at 44 m
  })

  it('zone policy is TARGET policy: legs wing, a headshot KILLS', async () => {
    const { world, seq } = await setup()
    world.reconfigure({ onLocalRagdoll: () => {} })
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    world.step(seq.drain())
    world.step([{ seq: 900, op: { t: 'possess', id: pawn, client: 1, seat: 'pilot' } }])
    for (let t = 0; t < 30; t++) world.step()
    const st = (): { health: number; lastHit: { zone: number } | null } =>
      world.entities.get(pawn)!.state as { health: number; lastHit: { zone: number } | null }
    const py = world.entities.get(pawn)!.ctx.part('body').position()[1]

    const hitAt = (y: number, amount: number, s: number): void => {
      world.step([
        { seq: s, op: { t: 'hit', target: pawn, part: 'body', point: [0, y, -0.3], dir: [0, 0, 1], amount, impulse: 0, kind: 'bullet', source: 999 } },
      ])
    }
    hitAt(py - 0.35, 34, 901) // legs (ly ≈ -0.4)
    expect(st().lastHit?.zone).toBe(2)
    expect(st().health).toBe(100 - Math.round(34 * 0.85)) // 71
    // THIS game's contract (content/pawn/tuning.ts HEADSHOT_LETHAL): a
    // headshot kills outright, whatever the round — even the lightest
    // damage number in the arsenal, a rifle ball at 18.
    hitAt(py + 0.63, 18, 902) // head zone (ly ≈ 0.72)
    expect(st().lastHit?.zone).toBe(0)
    expect(st().health).toBe(0)
  })

  it('a hit pawn announces the flinch (octant+zone in the id) and staggers', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    world.step(seq.drain())
    world.step([{ seq: 900, op: { t: 'possess', id: pawn, client: 1, seat: 'pilot' } }])
    for (let t = 0; t < 30; t++) world.step() // settle; yaw 0 → facing -Z

    // Bullet traveling -Z hits the pawn's center: it came FROM +Z = from
    // BEHIND (octant 4), at torso height (zone 1 chest).
    const py = world.entities.get(pawn)!.ctx.part('body').position()[1]
    world.step([
      { seq: 901, op: { t: 'hit', target: pawn, part: 'body', point: [0, py, 0.3], dir: [0, 0, -1], amount: 34, impulse: 10, kind: 'bullet', source: 999 } },
    ])
    const ent = world.entities.get(pawn)!
    expect(ent.animAction).toBe(flinchAction(1, 4))
    expect(ent.animActionSeq).toBe(1)
    const st = ent.state as { staggerTicks: number; lastHit: { octant: number; zone: number } | null }
    expect(st.staggerTicks).toBeGreaterThan(0)
    expect(st.lastHit).toMatchObject({ octant: 4, zone: 1 })
    // The window winds down on its own — no permanent slow.
    for (let t = 0; t < 40; t++) world.step()
    expect((ent.state as { staggerTicks: number }).staggerTicks).toBe(0)
  })

  it('the wisp records the knock in state (its script owns all motion)', async () => {
    const { world, seq } = await setup()
    const wisp = seq.spawn('wisp', [0, 1.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 5; t++) world.step()

    world.step([
      { seq: 900, op: { t: 'hit', target: wisp, part: 'body', point: [0, 1.4, -0.16], dir: [0, 0, 1], amount: 12, impulse: 10, kind: 'bullet', source: 999 } },
    ])
    const st = world.entities.get(wisp)!.state as { hp: number; kz: number }
    expect(st.hp).toBe(8)
    expect(st.kz).toBeGreaterThan(3) // 10 N·s / 2 kg, one decay tick at most
  })
})
