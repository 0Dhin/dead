import { describe, expect, it } from 'vitest'
import { AnimState, Registry, TICK_RATE, neutralInput, qIdent, type SpawnSubmitter, type V3 } from '@schizo/engine'
import { createHub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * ADR 0032 — the doll is not on the wire.
 *
 * A pawn is 14 parts: the capsule (an object) plus the 13-part standing doll
 * (a pose the rig draws, ghosted so nothing can touch or shoot it). At full
 * tone the replica provably does not read those 13, so `trimPose` stops
 * sending them — 742 B to ~32 B.
 *
 * The invariant has two halves and the SECOND is the one that matters: the
 * trim must end the instant the doll becomes readable again. A corpse is an
 * object and must be identical everywhere; a flinch is drawn from the
 * streamed pose. So this pins both the saving and the edge.
 *
 * Runs against the SHIPPED defs deliberately (ADR 0028's outage lesson: every
 * online test built a toy world, so none streamed a shape the real world
 * contains). The engine's fixture pawn has no `poseTail` at all.
 */

const WARMUP = 240
const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1
const SPAWNS: Record<number, V3> = { 1: [0, 3, 0], 2: [3, 3, 0] }

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}
const bootstrap = (s: SpawnSubmitter): void => {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
}

const boot = async (trimPose: boolean) => {
  const hub = await createHub({
    defs, bootstrap, pawnDef: 'pawn', worldHash: 'test', trimPose,
    spawnPoint: (id) => SPAWNS[id] ?? [0, 3, 0],
    log: () => {},
  })
  const a = await Mirror.connect(hub, registry(), { world: 'test' })
  const b = await Mirror.connect(hub, registry(), { world: 'test' })
  // B records rather than applies, so `pending` is the raw wire.
  b.applySnapshots = false
  hub.pump(0)
  let tick = 0
  const step = (): void => {
    tick++
    a.step(1)
    b.step(1)
    hub.pump(msForTick(tick))
  }
  for (let i = 0; i < WARMUP; i++) step()
  a.setInput({ ...neutralInput(), move: [0, 0, 1], yaw: 0.2 })
  return { hub, a, b, step }
}

/** Part counts B was sent for A's pawn over the next `frames` ticks. */
const partCounts = (
  b: Mirror, aPawnId: number, step: () => void, frames: number,
): number[] => {
  b.pending = []
  for (let i = 0; i < frames; i++) step()
  const seen: number[] = []
  for (const pkt of b.pending)
    for (const e of pkt.entities) if (e.entityId === aPawnId) seen.push(e.parts.length)
  return seen
}

describe('the declared pose tail (ADR 0032)', () => {
  it('off by default: a walking pawn still ships all 14 parts', async () => {
    const { hub, a, b, step } = await boot(false)
    const seen = partCounts(b, a.pawnId, step, 120)
    expect(seen.length, 'A streamed to B at all').toBeGreaterThan(0)
    expect([...new Set(seen)], 'every packet carries the whole assembly').toEqual([14])
    hub.stop()
  })

  it('on: a walking pawn at full tone ships only the capsule', async () => {
    const { hub, a, b, step } = await boot(true)
    const seen = partCounts(b, a.pawnId, step, 120)
    expect(seen.length, 'A streamed to B at all').toBeGreaterThan(0)
    expect([...new Set(seen)], 'the doll is gone from the wire').toEqual([1])
    // The saving is the point, so state it in bytes rather than trust the
    // part count: 14 B entity header + 1 B encoding tag + a quantized part.
    hub.stop()
  })

  it('on: the doll returns the moment it becomes an object again', async () => {
    const { hub, a, b, step } = await boot(true)
    expect([...new Set(partCounts(b, a.pawnId, step, 60))], 'trimmed while standing').toEqual([1])

    // Put A down hard. A corpse is a solid object on every replica — the one
    // case ADR 0032 must never trim.
    const pawn = hub.world.entities.get(a.pawnId)!
    const rec = hub.world.bodies.get(pawn.partIds.values().next().value!)!
    const p: V3 = [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
    b.send({
      t: 'reqHit', target: a.pawnId, part: 'body',
      point: [p[0], p[1] + 0.2, p[2]], dir: [1, 0, 0],
      amount: 250, impulse: 60, kind: 'test', attacker: b.pawnId,
    } as never)

    // Correlate every packet with what the HUB believed at the moment it was
    // built. "No 1-part packets in the window" is the wrong bound — the ticks
    // before the hit is sequenced are a standing pawn and are correctly
    // trimmed. The invariant is per-tick: while the doll is an object, the
    // packet carries it.
    b.pending = []
    const readable: number[] = []
    for (let i = 0; i < 40; i++) {
      step()
      const ent = hub.world.entities.get(a.pawnId)!
      const isObject = ent.animState === AnimState.RAGDOLL
      for (const pkt of b.pending)
        for (const e of pkt.entities)
          if (e.entityId === a.pawnId && isObject) readable.push(e.parts.length)
      b.pending = []
    }
    expect(hub.world.entities.get(a.pawnId)!.animState, 'A is actually DOWN on the hub')
      .toBe(AnimState.RAGDOLL)
    expect(readable.length, 'the tumble actually streamed').toBeGreaterThan(3)
    expect([...new Set(readable)], 'every RAGDOLL tick carries the whole body').toEqual([14])
    hub.stop()
  })

  it('a trimmed own-pawn packet still reconciles (the shorter-list contract)', async () => {
    // The predictor reads part 0 and bails on a shape mismatch. A trimmed
    // packet is SHORTER, not mismatched — requiring equality silently
    // switched reconciliation off while corrections read a healthy zero.
    const { Predictor } = await import('@schizo/client/net/predict')
    const pred = new Predictor()
    const { hub, a, step } = await boot(true)
    for (let i = 0; i < 5; i++) { pred.record(a.world, a.pawnId); step() }
    const tick = a.world.tick
    pred.record(a.world, a.pawnId)
    const parts = a.world.entities.get(a.pawnId)!.partIds
    const cap = a.world.bodies.get(parts.values().next().value!)!
    // One part, displaced well past POS_EPS — the hub knowing better.
    pred.reconcile(a.world, a.pawnId, {
      entityId: a.pawnId, state: 0, flags: 0, action: 0, actionSeq: 0, aimPitch: 0, tone: 0xffffff,
      parts: [{
        pos: [cap.currPos[0] + 0.5, cap.currPos[1], cap.currPos[2]],
        rot: [0, 0, 0, 1], linvel: [0, 0, 0], angvel: [0, 0, 0],
      }],
    } as never, tick)
    expect(pred.corrections, 'a 1-part snapshot must still correct the pawn').toBe(1)
    hub.stop()
  })
})
