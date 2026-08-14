/**
 * Deterministic PRNG (splitmix32 variant). Integer ops only (imul/shift/xor),
 * so results are bit-identical across JS engines. State is a plain u32 so it
 * serializes with world snapshots — script randomness survives late-join
 * imports and authority handoff.
 */
export type Rng = () => number

export function rngNext(state: number): { value: number; state: number } {
  const a = ((state >>> 0) + 0x9e3779b9) | 0
  let t = a ^ (a >>> 16)
  t = Math.imul(t, 0x21f0aaad)
  t = t ^ (t >>> 15)
  t = Math.imul(t, 0x735a2d97)
  t = (t ^ (t >>> 15)) >>> 0
  return { value: t / 4294967296, state: a >>> 0 }
}

export function makeRng(seed: number): Rng {
  let s = seed >>> 0
  return () => {
    const r = rngNext(s)
    s = r.state
    return r.value
  }
}
