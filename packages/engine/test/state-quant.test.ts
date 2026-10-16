import { describe, expect, it } from 'vitest'
import { decodeStatePacket, encodeStatePacketFor, type EntityStateMsg } from '../src/net'
import type { Q4, V3 } from '../src/math'

/**
 * The v8 quantized-single part codec (ADR 0028): ONE unjointed part may ride
 * a compact encoding — pos on a 1 cm u16 grid, rotation smallest-three in 32
 * bits, velocities as flagged u8 lanes. These pin the three load-bearing
 * properties: the error bounds are what the ADR promises, everything jointed
 * (multi-part) or out of the quantizer's domain rides EXACT f32 (the v7
 * post-mortem's invariant), and the caller's `exactIds` opt-out is honored
 * (the hub excludes each client's own pawn — the predictor reconciles
 * against it).
 */

const msg = (id: number, parts: EntityStateMsg['parts']): EntityStateMsg => ({
  entityId: id,
  state: 1,
  flags: 2,
  action: 3,
  actionSeq: 4,
  aimPitch: 0.25,
  tone: 0xffffff,
  parts,
})

const part = (pos: V3, rot: Q4, linvel: V3 = [0, 0, 0], angvel: V3 = [0, 0, 0]) => ({
  pos,
  rot,
  linvel,
  angvel,
})

const roundTrip = (entities: EntityStateMsg[], exactIds?: ReadonlySet<number>) => {
  const bytes = encodeStatePacketFor(0, 100, entities, exactIds)!
  return { bytes, pkt: decodeStatePacket(bytes)! }
}

describe('the quantized single part (protocol v8)', () => {
  it('bounds: 1 cm position, ~0.2° rotation, 1/32 m/s velocity', () => {
    const rot: Q4 = [0.24, 0.06, -0.11, 0.96]
    const n = Math.hypot(...rot)
    const q = rot.map((v) => v / n) as Q4
    const src = msg(7, [part([12.345, 0.913, -87.6], q, [1.3, -0.05, 2.61], [0, 0.4, 0])])
    const { bytes, pkt } = roundTrip([src])
    const p = pkt.entities[0].parts[0]
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(p.pos[i] - src.parts[0].pos[i]), `pos[${i}]`).toBeLessThanOrEqual(0.005 + 1e-9)
      expect(Math.abs(p.linvel[i] - src.parts[0].linvel[i]), `linvel[${i}]`).toBeLessThanOrEqual(1 / 32 + 1e-9)
      expect(Math.abs(p.angvel[i] - src.parts[0].angvel[i]), `angvel[${i}]`).toBeLessThanOrEqual(1 / 32 + 1e-9)
    }
    // Quaternion error as a dot product (sign-insensitive): ≥ cos(0.25°).
    const dot = Math.abs(p.rot[0] * q[0] + p.rot[1] * q[1] + p.rot[2] * q[2] + p.rot[3] * q[3])
    expect(dot).toBeGreaterThan(Math.cos((0.25 * Math.PI) / 180))
    // …and it really is the compact form: 17 entity header (the part count
    // is a full u16 — see state.ts on why nothing rides in its bits; the
    // anim flags are a u16 since protocol 11; `first`, the u16 index the
    // list starts at, since 12) + 1 encoding byte + 6 pos +
    // 4 rot + 1 vel-flags + 3 linvel + 3 angvel, packet header 9.
    expect(bytes.length).toBe(9 + 17+ 1 + 17)
  })

  it('a still part drops its velocity lanes entirely', () => {
    const { bytes } = roundTrip([msg(7, [part([1, 2, 3], [0, 0, 0, 1])])])
    expect(bytes.length).toBe(9 + 17+ 1 + 11) // no linvel, no angvel bytes
  })

  it('multi-part lists ride exact f32 — the v7 invariant', () => {
    const parts = [
      part([1.0000001, 2, 3], [0, 0, 0, 1], [0.123456, 0, 0]),
      part([4, 5.0000002, 6], [0, 0.7071067811865476, 0, 0.7071067811865476]),
    ]
    const { bytes, pkt } = roundTrip([msg(7, parts)])
    expect(bytes.length).toBe(9 + 17+ 2 * 52)
    // f32 round-trip: exact to f32 precision, no quantization grid.
    expect(pkt.entities[0].parts[0].pos[0]).toBeCloseTo(1.0000001, 6)
    expect(pkt.entities[0].parts[0].linvel[0]).toBeCloseTo(0.123456, 6)
  })

  it('outside the ±320 m domain, a lone part falls back to exact', () => {
    const { bytes, pkt } = roundTrip([msg(7, [part([500, 2, 3], [0, 0, 0, 1])])])
    expect(bytes.length).toBe(9 + 17+ 1 + 52)
    expect(pkt.entities[0].parts[0].pos[0]).toBe(500)
  })

  it('exactIds opts an entity out — the own-pawn rule', () => {
    const src = [msg(7, [part([1, 2, 3], [0, 0, 0, 1])])]
    const { bytes } = roundTrip(src, new Set([7]))
    expect(bytes.length).toBe(9 + 17+ 1 + 52)
  })

  it('a BIG entity round-trips — the bug that killed the whole lane', () => {
    // THE REGRESSION. The first v8 cut packed the encoding flag into the
    // high bit of a u8 part count. The shipped world has scenery assemblies
    // of 153, 111 and 34 parts; 153 is 0b10011001, so it set that bit
    // itself, every decoder read it as "one quantized part", ran off the end
    // of the packet and threw — killing the snapshot lane for every client
    // in the match while the op lane kept working (join fine, nothing moves).
    // Nothing in the suite streamed an entity that big, so nothing caught it.
    // Sizes here are the real ones: counts above 127 are ordinary.
    for (const n of [2, 127, 128, 153, 300]) {
      const parts = Array.from({ length: n }, (_, i) =>
        part([i * 0.01, 1, 2], [0, 0, 0, 1], [0.5, 0, 0]),
      )
      const { bytes, pkt } = roundTrip([msg(11, parts)])
      expect(pkt.entities.length, `${n} parts: one entity`).toBe(1)
      expect(pkt.entities[0].parts.length, `${n} parts: all of them`).toBe(n)
      expect(bytes.length, `${n} parts: exact encoding`).toBe(9 + 17+ n * 52)
      expect(pkt.entities[0].parts[n - 1].pos[0]).toBeCloseTo((n - 1) * 0.01, 5)
    }
  })

  it('a mixed packet stays aligned — big entity before a quantized one', () => {
    // The failure mode was misalignment, so the ordering case is the test:
    // whatever a big entity does, the entities AFTER it must still decode.
    const big = msg(11, Array.from({ length: 153 }, () => part([1, 2, 3], [0, 0, 0, 1])))
    const small = msg(12, [part([9.5, 1.25, -3.75], [0, 0, 0, 1], [1, 0, 0])])
    const { pkt } = roundTrip([big, small])
    expect(pkt.entities.map((e) => e.entityId)).toEqual([11, 12])
    expect(pkt.entities[1].parts[0].pos[0]).toBeCloseTo(9.5, 2)
  })

  it('`first` rides the wire, and an absent one costs nothing but its two bytes (v12)', () => {
    const tail = msg(13, [part([1, 2, 3], [0, 0, 0, 1]), part([4, 5, 6], [0, 0, 0, 1])])
    const { pkt } = roundTrip([{ ...tail, first: 133 }, msg(14, [part([0, 0, 0], [0, 0, 0, 1])])])
    expect(pkt.entities[0].first).toBe(133)
    expect(pkt.entities[0].parts.length).toBe(2)
    expect(pkt.entities[1].first, 'zero decodes as absent').toBeUndefined()
  })
})
