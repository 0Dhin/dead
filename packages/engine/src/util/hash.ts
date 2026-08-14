import xxhash from 'xxhash-wasm'

type H64 = (input: Uint8Array, seed?: bigint) => bigint

let h64raw: H64 | null = null

export async function initHash(): Promise<void> {
  if (h64raw) return
  const { h64Raw } = await xxhash()
  h64raw = h64Raw
}

/** xxhash64 of a byte buffer as a hex string. initHash() must have completed. */
export function hashBytes(bytes: Uint8Array): string {
  if (!h64raw) throw new Error('hash not initialized — call initHash() first')
  return h64raw(bytes).toString(16).padStart(16, '0')
}
