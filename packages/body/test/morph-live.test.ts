import { describe, expect, it } from 'vitest'
import { riseIntent, registerAll } from './fixtures'
import {
  BASE_MASS, Registry, SimWorld, neutralInput, qIdent,
  type InputFrame, type V3,
} from '@schizo/engine'
import type { PlayerState } from '../src'

/**
 * A sized body, in a running sim (ADR 0007). Everything else about the morph is
 * tested as arithmetic; this is the part that only a stepped world can answer —
 * whether a body of another size stands on the floor, falls at the right rate,
 * carries its own doll, and gets back up.
 *
 * Two bodies either side of the canonical adult, because the failures are
 * asymmetric: a big body clips through floors and a small one hovers above
 * them, and a bug that scales the wrong way passes at one size.
 */

const SMALL: Record<string, unknown> = { morph: { height: 0.65, girth: 0.7 } }
const BIG: Record<string, unknown> = { morph: { height: 1.8, girth: 1.6 } }

const mk = async (params?: Record<string, unknown>): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 9, localClient: 1 })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: 2, def: 'player', pos: [0, 2.5, 0], rot: qIdent(), owner: 1, params } },
    { seq: 3, op: { t: 'possess', id: 2, client: 1, seat: 'pilot' } },
  ])
  for (let t = 0; t < 120; t++) world.step() // fall, land, settle
  return world
}

const st = (w: SimWorld): PlayerState => w.entities.get(2)!.state as unknown as PlayerState
const partPos = (w: SimWorld, part: string): V3 => {
  const p = w.bodies.get(w.entities.get(2)!.partIds.get(part)!)!.currPos
  return [p[0], p[1], p[2]]
}
const walk = (): InputFrame => ({ ...neutralInput(), move: [0, 0, -1] })

describe('a sized body in a running sim', () => {
  it('stands with its FEET on the floor, at every size', async () => {
    // The single most load-bearing property. A capsule that scaled but whose
    // ground offsets did not leaves a big body sunk to the knees or a small
    // one hovering — and both look like a physics bug rather than a size one.
    for (const params of [undefined, SMALL, BIG]) {
      const w = await mk(params)
      const s = st(w)
      const soleY = partPos(w, 'body')[1] - s.dims.capsuleHalf
      expect(soleY, `sole at ${JSON.stringify(params ?? 'default')}`).toBeGreaterThan(-0.06)
      expect(soleY, `sole at ${JSON.stringify(params ?? 'default')}`).toBeLessThan(0.06)
    }
  })

  it('is genuinely heavier, not just drawn bigger', async () => {
    const big = st(await mk(BIG))
    const small = st(await mk(SMALL))
    expect(big.dims.mass).toBeGreaterThan(BASE_MASS * 3) // 1.8 x 1.6²
    expect(small.dims.mass).toBeLessThan(BASE_MASS * 0.5)
  })

  it('carries a doll laid out at its OWN size, tracking its own capsule', async () => {
    // The doll is pinned to the capsule every tick. If its layout were still
    // canonical, the pelvis would sit at the wrong height and the joints would
    // spend every tick hauling thirteen bodies toward a body that is not there.
    for (const params of [SMALL, BIG]) {
      const w = await mk(params)
      const s = st(w)
      const body = partPos(w, 'body')
      const pelvis = partPos(w, 'pelvis')
      const head = partPos(w, 'head')
      const footL = partPos(w, 'footL')
      // The pelvis rides its pin, near the capsule centre.
      expect(Math.abs(pelvis[1] - body[1]), 'pelvis pinned').toBeLessThan(0.25 * s.dims.heightFactor + 0.05)
      // Head above pelvis above foot, spanning roughly this body's height.
      expect(head[1]).toBeGreaterThan(pelvis[1])
      expect(pelvis[1]).toBeGreaterThan(footL[1])
      const span = head[1] - footL[1]
      expect(span, 'doll spans the body').toBeGreaterThan(s.dims.capsuleHeight * 0.5)
      expect(span, 'doll spans the body').toBeLessThan(s.dims.capsuleHeight * 1.2)
    }
  })

  it('walks without the doll falling behind its carrier', async () => {
    // The pin is one tick behind by design and the muscles smooth it; at a
    // different size a mis-scaled pin would drift further every tick.
    for (const params of [SMALL, BIG]) {
      const w = await mk(params)
      w.setInput(1, walk())
      for (let t = 0; t < 90; t++) w.step()
      const body = partPos(w, 'body')
      const pelvis = partPos(w, 'pelvis')
      const gap = Math.hypot(pelvis[0] - body[0], pelvis[2] - body[2])
      expect(gap, `doll trails at ${JSON.stringify(params)}`).toBeLessThan(0.4)
    }
  })

  it('gets back up after a crash, at either size', async () => {
    // The get-up is authored in metres and pinned along a path. It is the
    // richest consumer of the body's scale, so it is the best end-to-end
    // witness that the sizing is coherent rather than merely consistent.
    for (const params of [SMALL, BIG]) {
      const w = await mk(params)
      const ent = w.entities.get(2)!
      const s = st(w)
      const { dollCrash } = await import('../src/doll')
      ent.ctx.part('body').setVelocity([5, 2, -3])
      dollCrash(ent.ctx, s)
      expect(s.doll.mode).toBe(1)
      // Long enough for the tumble, the settle and the staged rise — and
      // counted, because RAG_FAILSAFE (600) also clears `mode`. Without the
      // count this test would pass on a get-up that never worked at all.
      let ticks = 0
      for (; ticks < 900 && s.doll.mode === 1; ticks++) {
        riseIntent(w, s as never)
        w.step()
      }
      expect(s.doll.mode, `still down at ${JSON.stringify(params)}`).toBe(0)
      expect(ticks, `rose only via the failsafe at ${JSON.stringify(params)}`).toBeLessThan(560)
      // …and it handed the body back standing on the floor, not buried.
      const soleY = partPos(w, 'body')[1] - s.dims.capsuleHalf
      expect(soleY, `sole after rise at ${JSON.stringify(params)}`).toBeGreaterThan(-0.2)
    }
  }, 120_000)

  it('spawns two different bodies in ONE world without either disturbing the other', async () => {
    // Per-instance, not per-build: the whole point of a morph on the spawn op.
    const registry = new Registry()
    registerAll(registry)
    const w = await SimWorld.create({ registry, seed: 9, localClient: 1 })
    w.setInput(1, neutralInput())
    w.step([
      { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
      { seq: 2, op: { t: 'spawn', id: 2, def: 'player', pos: [0, 2, 0], rot: qIdent(), owner: 1, params: BIG } },
      { seq: 3, op: { t: 'spawn', id: 3, def: 'player', pos: [4, 2, 0], rot: qIdent(), owner: 1, params: SMALL } },
    ])
    for (let t = 0; t < 120; t++) w.step()
    const big = w.entities.get(2)!.state as unknown as PlayerState
    const small = w.entities.get(3)!.state as unknown as PlayerState
    expect(big.dims.capsuleHeight).toBeGreaterThan(small.dims.capsuleHeight * 2)
    // Each stands on the same floor at its own height.
    for (const [id, s] of [[2, big], [3, small]] as const) {
      const p = w.bodies.get(w.entities.get(id)!.partIds.get('body')!)!.currPos
      expect(Math.abs(p[1] - s.dims.capsuleHalf), `entity ${id} on the floor`).toBeLessThan(0.06)
    }
  })
})
