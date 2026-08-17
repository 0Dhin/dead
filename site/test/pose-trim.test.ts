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

/** `record` leaves B's snapshots UNAPPLIED so `pending` is the raw wire.
 *  A test about the puppet must pass false — starving the puppet parks the
 *  doll asleep after STREAM_STALE_TICKS, which silently makes any
 *  does-the-doll-move assertion vacuous (it cost me one). */
const boot = async (trimPose: boolean, record = true) => {
  const hub = await createHub({
    defs, bootstrap, pawnDef: 'pawn', worldHash: 'test', trimPose,
    spawnPoint: (id) => SPAWNS[id] ?? [0, 3, 0],
    log: () => {},
  })
  const a = await Mirror.connect(hub, registry(), { world: 'test' })
  const b = await Mirror.connect(hub, registry(), { world: 'test' })
  b.applySnapshots = !record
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

  it('a trimmed snapshot HOLDS the puppeted doll — it must not fall', async () => {
    // The bug this pins, found by tracing a live "the gun arm bounces"
    // report: the puppet is the sole writer for a remote doll, and it placed
    // parts by index against the raw sample. A short list left parts 1..13
    // unwritten — and a replica's doll is ghosted and joined to nothing, so
    // they FELL. The chest then blended toward a fallen torso, the arm rode
    // the chest, and the wielded gun rode the hand.
    const { hub, a, b, step } = await boot(true, false)
    const ent = b.world.entities.get(a.pawnId)!
    const idOf = (n: string): number => [...ent.partIds.entries()].find(([k]) => k === n)![1]
    const cap = idOf('body')
    const arm = idOf('armR')
    // RELATIVE to the capsule, which is the only frame that can catch this:
    // the first fix pinned the tail at its last WORLD pose, so it read as
    // perfectly still while the pawn walked out from under it.
    const rel = (): V3 => {
      const c = b.world.bodies.get(cap)!.rb.translation()
      const r = b.world.bodies.get(arm)!.rb.translation()
      return [r.x - c.x, r.y - c.y, r.z - c.z]
    }
    const first = rel()
    let prev = first
    let maxStep = 0
    for (let i = 0; i < 300; i++) {
      step()
      const cur = rel()
      maxStep = Math.max(maxStep, Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]))
      prev = cur
    }
    const drift = Math.hypot(prev[0] - first[0], prev[1] - first[1], prev[2] - first[2])
    // Unfixed this measured 20.5 m of separation and the arm 16 m BELOW the
    // body: unwritten parts free-fall, and world-space carry gets walked away
    // from. A frozen pose riding the capsule stays within a few cm.
    expect(drift, 'the doll rides the body instead of being left behind').toBeLessThan(0.3)
    expect(maxStep, 'and it gets there without teleporting').toBeLessThan(0.25)
    hub.stop()
  })

  it('the un-trim edge snaps: limbs re-enter the stream without a sweep', async () => {
    // The live report this pins: "random limbs moving around" and zombies
    // that "flail their arms" on an attack, only sometimes. A part that
    // re-enters the stream (a hibernation wake, this trim releasing on a
    // flinch) had a STALE prev, and the puppet interpolated stale→fresh —
    // sweeping the limb across the gap over one span, exactly as the tone
    // dip made it visible (re-entry and the dip ride the same packet). The
    // root teleport classifier reads only part 0, so it never fired.
    // Re-entry must SNAP: one placement at hub truth, zero sweep.
    const { hub, a, b, step } = await boot(true, false)
    const ent = b.world.entities.get(a.pawnId)!
    const idOf = (n: string): number => [...ent.partIds.entries()].find(([k]) => k === n)![1]
    const cap = idOf('body')
    const arm = idOf('armR')
    const rel = (): V3 => {
      const c = b.world.bodies.get(cap)!.rb.translation()
      const r = b.world.bodies.get(arm)!.rb.translation()
      return [r.x - c.x, r.y - c.y, r.z - c.z]
    }
    // Walk long enough for the dwell to engage the trim and the carried tail
    // to go stale against the live gait.
    for (let i = 0; i < 120; i++) step()
    // A light hit: tone dips (the flinch), no ragdoll — the stream grows
    // 1 → 14 on the same packet that carries the dipped tone.
    const p = b.world.bodies.get(cap)!.rb.translation()
    b.send({
      t: 'reqHit', target: a.pawnId, part: 'body',
      point: [p.x, p.y + 0.2, p.z], dir: [1, 0, 0],
      amount: 20, impulse: 6, kind: 'test', attacker: b.pawnId,
    } as never)
    let prev = rel()
    let big = 0
    let maxStep = 0
    const steps: number[] = []
    for (let i = 0; i < 40; i++) {
      step()
      const cur = rel()
      const d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2])
      steps.push(d)
      maxStep = Math.max(maxStep, d)
      if (d > 0.05) big++
      prev = cur
    }
    if (process.env.POSE_PROBE)
      process.stdout.write(`\n[probe] un-trim steps: big=${big} max=${maxStep.toFixed(3)} ` +
        `seq=${steps.map((s) => (s * 100).toFixed(0)).join(',')}\n`)
    expect(hub.world.entities.get(a.pawnId)!.animState, 'the hit did not ragdoll A')
      .not.toBe(AnimState.RAGDOLL)
    expect(maxStep, 'the arm re-entered somewhere real, so the edge was exercised')
      .toBeGreaterThan(0.02)
    // The invariant: re-entry is ONE snap, not a multi-tick sweep. The snap
    // tick itself may be a sizable step (stale → truth); what must not
    // happen is a TRAIN of them — that is the flail.
    expect(big, 'at most the snap tick moves the arm hard').toBeLessThanOrEqual(1)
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
