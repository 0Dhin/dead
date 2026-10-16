import { describe, expect, it } from 'vitest'
import { CAPSULE_HEIGHT, CROUCH_HEIGHT, registerAll } from './fixtures'
import { AnimAction, AnimFlags, AnimState, LocalSequencer, Registry, SimWorld, qIdent } from '../src/index'
import { decodeStatePacket, encodeStatePacket } from '../src/net'

/**
 * The render-only animation intent lane: a base pose (AnimState), orthogonal
 * modifier bits (AnimFlags), a fire-and-forget one-shot (AnimAction) + its
 * trigger sequence, and aim pitch. It rides the unreliable state stream and is
 * never hashed — these tests pin the wire codec and the trigger semantics.
 */

const twoReplicas = async () => {
  const registry = new Registry()
  registerAll(registry)
  const src = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const dst = await SimWorld.create({ registry, seed: 3, localClient: 2 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1, { colors: [0xff0000] })
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  const ops = seq.drain()
  src.step(ops) // client 1 holds (possesses) the pawn and will stream it
  dst.step(ops) // client 2 receives it, possessed by 1 — not locally held
  return { src, dst, pawn }
}

describe('anim intent channel', () => {
  it('round-trips state / flags / action+seq / aim pitch over the wire', async () => {
    const { src, dst, pawn } = await twoReplicas()

    // Author intent on the holder (values the script would never combine, on
    // purpose — the point is the codec carries whatever it's given).
    const ent = src.entities.get(pawn)!
    ent.animState = AnimState.HANG
    ent.animFlags = AnimFlags.CROUCH | AnimFlags.WIELD
    ent.animAction = AnimAction.WAVE
    ent.animActionSeq = 42
    ent.aimPitch = 0.5
    // Keep the body awake so collectOwnedStates streams it (also wakes it).
    src.bodies.get(ent.partIds.get('body')!)!.rb.setLinvel({ x: 0, y: -1, z: 0 }, true)

    const bytes = encodeStatePacket(1, src.tick, src)!
    expect(bytes).toBeTruthy()
    const pkt = decodeStatePacket(bytes)!
    // (The tone lane codec itself is pinned in `tone-lanes` below.)
    // Wire size is pinned to the field table: 9-byte header + per entity
    // (u32 id + 4 one-byte scalars + the u16 flags word (two bytes since
    // protocol 11 — the byte ran out at bit 7, ADR 0112) + the 3-byte tone
    // word + u16 partCount = 15), then the parts. The count is a FULL u16 carrying nothing but
    // the count — the first v8 cut packed an encoding flag into its high
    // bit and the world's 153-part scenery entity set that bit itself,
    // which desynced every decoder and killed the whole snapshot lane
    // (state.ts records it). A single-part entity therefore spends one
    // explicit encoding byte: this pawn is falling, so its lone streamed
    // part rides quantized — pos 3×u16 (6) + rot smallest-three u32 (4) +
    // vel-flags u8 (1) + linvel 3×u8 (3; angvel is rotation-locked exact
    // zero, so absent) = 14. Multi-part lists stay exact 52 B/part — the
    // v7 rule: quantized re-seat explodes jointed dolls. Proves no
    // stray/dead bytes ride along — the removed `seq` would add 2B/entity,
    // and tone's three are counted here on purpose so the cost of putting
    // it on the wire can never be paid unnoticed.
    const expectedBytes =
      9 +
      pkt.entities.reduce(
        // 17 since protocol 12: the u16 `first` (where the part list starts).
        (s, x) => s + 17 + (x.parts.length === 1 ? 1 + 14 : x.parts.length * 52),
        0,
      )
    expect(bytes.length).toBe(expectedBytes)
    const e = pkt.entities.find((x) => x.entityId === pawn)!
    expect(e).toBeTruthy()
    expect(e.state).toBe(AnimState.HANG)
    expect(e.flags).toBe(AnimFlags.CROUCH | AnimFlags.WIELD)
    expect(e.action).toBe(AnimAction.WAVE)
    expect(e.actionSeq).toBe(42)
    expect(e.aimPitch).toBeCloseTo(0.5, 1)

    // Apply on the receiver: the fields land on its replica of the entity.
    for (const x of pkt.entities)
      dst.applyEntityState(x.entityId, 1, x.parts, x.flags, x.aimPitch, x.state, x.action, x.actionSeq)
    const de = dst.entities.get(pawn)!
    expect(de.animState).toBe(AnimState.HANG)
    expect(de.animFlags).toBe(AnimFlags.CROUCH | AnimFlags.WIELD)
    expect(de.animAction).toBe(AnimAction.WAVE)
    expect(de.animActionSeq).toBe(42)
    // The wire value lands in aimPitchWire; the live aimPitch eases toward it
    // each tick on a remote (deriveRemoteState) — the round-trip carries it.
    expect(de.aimPitchWire).toBeCloseTo(0.5, 1)
  })

  it('a remote pawn eases its aim toward the streamed value (no 20Hz step)', async () => {
    const { dst, pawn } = await twoReplicas()
    const ent = dst.entities.get(pawn)! // possessed by client 1; dst is client 2 → a remote
    // Simulate a streamed aim step 0 → 0.8 (what applyEntityState banks).
    ent.aimPitch = 0
    ent.aimPitchWire = 0.8
    let maxJump = 0
    let prev = 0
    for (let i = 0; i < 20; i++) {
      dst.step([])
      maxJump = Math.max(maxJump, Math.abs(ent.aimPitch - prev))
      prev = ent.aimPitch
    }
    expect(ent.aimPitch).toBeCloseTo(0.8, 2) // converged
    expect(maxJump).toBeLessThan(0.5) // eased — a raw pin would step the full 0.8 in one tick
  })

  it('triggerAnim edges the action sequence (and wraps in a byte)', async () => {
    const { src, pawn } = await twoReplicas()
    const ent = src.entities.get(pawn)!

    const before = ent.animActionSeq
    ent.ctx.triggerAnim(AnimAction.WAVE)
    expect(ent.animAction).toBe(AnimAction.WAVE)
    expect(ent.animActionSeq).toBe((before + 1) & 0xff)

    // Same action twice still edges the sequence — the rig replays it.
    ent.ctx.triggerAnim(AnimAction.WAVE)
    expect(ent.animActionSeq).toBe((before + 2) & 0xff)

    // Wraps at the byte boundary rather than growing unbounded.
    ent.animActionSeq = 255
    ent.ctx.triggerAnim(AnimAction.WAVE)
    expect(ent.animActionSeq).toBe(0)
  })

  it('a remote crouched pawn derives the folded collider (ADR 0006 hole)', async () => {
    const { src, dst, pawn } = await twoReplicas()
    const srcEnt = src.entities.get(pawn)!
    const RADIUS = 0.32 // pawn capsule radius (player def)
    const STAND_HH = CAPSULE_HEIGHT / 2 - RADIUS
    const FOLD_HH = CROUCH_HEIGHT / 2 - RADIUS
    const bodyHh = (w: SimWorld) =>
      (w.bodies.get(w.entities.get(pawn)!.partIds.get('body')!)!.geom as { hh: number }).hh
    // Drive the remote from the owner's replicated flag directly. We do NOT
    // step src — that re-runs the pawn script's onTick, which would recompute
    // animFlags from st.crouching (false here) and clobber our flag.
    const applyFlag = (flags: number) => {
      srcEnt.animFlags = flags
      src.bodies.get(srcEnt.partIds.get('body')!)!.rb.setLinvel({ x: 0, y: 0, z: 0.01 }, true) // stay awake → streams
      for (let i = 0; i < 2; i++) {
        const pkt = decodeStatePacket(encodeStatePacket(1, src.tick, src)!)!
        for (const e of pkt.entities)
          dst.applyEntityState(e.entityId, 1, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq)
        dst.step([])
      }
    }
    // Standing → the remote collider is full height.
    applyFlag(0)
    expect(bodyHh(dst)).toBeCloseTo(STAND_HH, 5)
    // Owner crouches → the remote's capsule folds to the crouch height. Without
    // this it stays full-height, penetrates the ground at the sunk streamed
    // pose, and shoves the body up (the jitter/float bug this closes).
    applyFlag(AnimFlags.CROUCH)
    expect(bodyHh(dst)).toBeCloseTo(FOLD_HH, 5)
    // Standing back up → the remote unfolds (tracks the flag both ways).
    applyFlag(0)
    expect(bodyHh(dst)).toBeCloseTo(STAND_HH, 5)
  })

  it('setAnim keeps state / flags separate and leaves the action channel alone', async () => {
    const { src, pawn } = await twoReplicas()
    const ent = src.entities.get(pawn)!

    ent.ctx.triggerAnim(AnimAction.WAVE)
    const seqAfterTrigger = ent.animActionSeq
    // A continuous-intent write must not clobber an in-flight one-shot.
    ent.ctx.setAnim(AnimState.MANTLE, AnimFlags.AIM, 0.2)
    expect(ent.animState).toBe(AnimState.MANTLE)
    expect(ent.animFlags).toBe(AnimFlags.AIM)
    expect(ent.animAction).toBe(AnimAction.WAVE)
    expect(ent.animActionSeq).toBe(seqAfterTrigger)
  })
})
