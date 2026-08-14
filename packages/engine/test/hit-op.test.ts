import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import {
  LocalSequencer,
  Registry,
  SimWorld,
  box,
  defineEntity,
  qIdent,
  vScale,
  type HitEvent,
  type HitInfo,
} from '../src/index'

/**
 * The hit op (combat ledger): a shooter's replica reports a landed hit
 * with `ctx.requestHit`; the sequenced op dispatches the TARGET's `onHit`
 * exactly where its script runs — the authority holder, or every replica
 * when neutral. The shooter never mutates the target directly (it doesn't
 * hold it); entities without `onHit` never see the op.
 */

type DummyState = { hp: number; lastKind: string; lastPart: string; hits: number }

const setup = async (localClient = 1) => {
  const registry = new Registry()
  registerAll(registry)
  // A damageable target: the content pattern — hp math + its own knockback.
  registry.register(
    'dummy',
    defineEntity({
      parts: { body: { geometry: box(0.4, 0.4, 0.4), density: 100, friction: 0.5 } },
      state: { hp: 100, lastKind: '', lastPart: '', hits: 0 },
      onHit(ctx, hit: HitEvent) {
        const st = ctx.state as DummyState
        st.hp -= hit.amount
        st.lastKind = hit.kind
        st.lastPart = hit.part
        st.hits++
        if (hit.impulse > 0) ctx.part('body').applyImpulseAt(vScale(hit.dir, hit.impulse), hit.point)
      },
    }),
  )
  const world = await SimWorld.create({ registry, seed: 7, localClient })
  const requests: HitInfo[] = []
  world.reconfigure({ localClient, onLocalHitRequest: (req) => requests.push(req) })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const shooter = seq.spawn('crate', [0, 0.5, 2], qIdent(), 0)
  const target = seq.spawn('dummy', [0, 0.3, 0], qIdent(), 0)
  const prop = seq.spawn('crate', [2, 0.5, 0], qIdent(), 0)
  world.step(seq.drain())
  for (let t = 0; t < 30; t++) world.step() // settle
  return { world, requests, seq, shooter, target, prop }
}

const hitOp = (target: number, over: Partial<HitInfo> = {}): HitInfo & { t: 'hit' } => ({
  t: 'hit',
  target,
  part: 'body',
  point: [0, 0.3, -0.2],
  dir: [0, 0, 1],
  amount: 34,
  impulse: 0,
  kind: 'bullet',
  source: 999,
  ...over,
})

describe('hit op', () => {
  it('dispatches onHit on a NEUTRAL target with the baked payload', async () => {
    const { world, target } = await setup()
    world.step([{ seq: 100, op: hitOp(target) }])
    const st = world.entities.get(target)!.state as DummyState
    expect(st.hp).toBe(66)
    expect(st.lastKind).toBe('bullet')
    expect(st.lastPart).toBe('body')
  })

  it('the handler impulse moves the body (target applies its own knock)', async () => {
    const { world, target } = await setup()
    world.step([{ seq: 100, op: hitOp(target, { impulse: 8 }) }])
    const rec = world.bodies.get(world.entities.get(target)!.partIds.get('body')!)!
    const v = rec.rb.linvel()
    expect(v.z).toBeGreaterThan(0.5) // 8 N·s on the 6.4 kg dummy, +z hit dir
  })

  it('a target held by ANOTHER client does not dispatch here', async () => {
    const { world, target } = await setup()
    world.step([{ seq: 100, op: { t: 'claim', id: target, holder: 2, seq: 1 } }])
    world.step([{ seq: 101, op: hitOp(target) }])
    expect((world.entities.get(target)!.state as DummyState).hp).toBe(100)
  })

  it('a target held by THIS client dispatches (the authority reacts)', async () => {
    const { world, target } = await setup()
    world.step([{ seq: 100, op: { t: 'claim', id: target, holder: 1, seq: 1 } }])
    world.step([{ seq: 101, op: hitOp(target) }])
    expect((world.entities.get(target)!.state as DummyState).hp).toBe(66)
  })

  it('neutral dispatch converges: two replicas apply the same op identically', async () => {
    const a = await setup(1)
    const b = await setup(2)
    a.world.step([{ seq: 100, op: hitOp(a.target, { impulse: 8 }) }])
    b.world.step([{ seq: 100, op: hitOp(b.target, { impulse: 8 }) }])
    const stA = a.world.entities.get(a.target)!.state as DummyState
    const stB = b.world.entities.get(b.target)!.state as DummyState
    expect(stA).toEqual(stB)
  })

  it('a missing target no-ops; an onHit-less entity is never dispatched', async () => {
    const { world, prop } = await setup()
    world.step([{ seq: 100, op: hitOp(4242) }]) // despawned between request and exec
    world.step([{ seq: 101, op: hitOp(prop) }]) // plain crate: no onHit
    // No throw, no state: the crate has no hp to check — surviving both steps IS the assert.
    expect(world.entities.get(prop)).toBeDefined()
  })

  it('ctx.requestHit fills defaults and routes the full payload to the session hook', async () => {
    const { world, requests, shooter, target } = await setup()
    const ctx = world.entities.get(shooter)!.ctx
    ctx.requestHit({ entityId: target, part: 'body' }, { point: [1, 2, 3], dir: [0, 0, 1], amount: 34 })
    expect(requests).toEqual([
      {
        target,
        part: 'body',
        point: [1, 2, 3],
        dir: [0, 0, 1],
        amount: 34,
        impulse: 0,
        kind: 'hit',
        source: shooter,
      },
    ])
  })

  it('hittable() tells shooters which path to take', async () => {
    const { world, shooter, target, prop } = await setup()
    const ctx = world.entities.get(shooter)!.ctx
    expect(ctx.body({ entityId: target, part: 'body' })!.hittable()).toBe(true)
    expect(ctx.body({ entityId: prop, part: 'body' })!.hittable()).toBe(false)
  })
})
