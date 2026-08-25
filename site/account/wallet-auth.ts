/**
 * Sign-In-With-Solana, the same proof Axe uses to bind `wallet:<address>`
 * gold. A Solana address IS an ed25519 public key (base58). The client signs
 * `Axe login <address> <epoch-ms>` and we verify it here so a tab cannot
 * simply claim a wallet — or spend that wallet's gold — without the key.
 *
 * The message prefix is Axe's on purpose (ADR 0049): the gold database is
 * keyed by the wallet, and Axe's `/api/account/me` will only honour a proof
 * it already knows how to check. A second prefix would be a second account.
 *
 * Web Crypto throughout, so the same file runs in the Worker and in node
 * tests. No `node:crypto`, no `bs58`.
 */

export const AUTH_LOGIN_PREFIX = 'Axe login'
export const AUTH_MSG_MAX_AGE_MS = 10 * 60 * 1000

export function buildAuthMessage(address: string, ts: number): string {
  return `${AUTH_LOGIN_PREFIX} ${address} ${ts}`
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_MAP: Record<string, number> = Object.create(null)
for (let i = 0; i < BASE58_ALPHABET.length; i++) BASE58_MAP[BASE58_ALPHABET[i]] = i

/** Bitcoin/Solana base58 → bytes, or null. Leading `1`s are leading zeros. */
export function base58Decode(str: string): Uint8Array | null {
  if (typeof str !== 'string' || str.length === 0) return null
  const bytes: number[] = []
  for (let i = 0; i < str.length; i++) {
    const value = BASE58_MAP[str[i]]
    if (value === undefined) return null
    let carry = value
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58
      bytes[j] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  for (let i = 0; i < str.length && str[i] === '1'; i++) bytes.push(0)
  return Uint8Array.from(bytes.reverse())
}

/** Copy into a standalone ArrayBuffer so Web Crypto accepts it as BufferSource. */
function asBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.length)
  out.set(bytes)
  return out
}

/** 64-byte ed25519 signature, base58 or standard base64. */
export function decodeSignature64(s: string): Uint8Array | null {
  const b58 = base58Decode(s)
  if (b58 && b58.length === 64) return b58
  try {
    const bin = atob(s)
    if (bin.length !== 64) return null
    const out = new Uint8Array(64)
    for (let i = 0; i < 64; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

export function isSolanaAddress(addr: string): boolean {
  const raw = base58Decode(addr)
  return !!raw && raw.length === 32
}

export function walletAddrFromPlayerId(playerId: string): string | null {
  return typeof playerId === 'string' && playerId.startsWith('wallet:') ? playerId.slice(7) : null
}

export function playerIdForWallet(address: string): string {
  return `wallet:${address}`
}

async function ed25519Verify(address: string, message: string, signature: string): Promise<boolean> {
  try {
    const raw = base58Decode(address)
    if (!raw || raw.length !== 32) return false
    const sig = decodeSignature64(signature)
    if (!sig) return false
    const key = await crypto.subtle.importKey('raw', asBufferSource(raw), { name: 'Ed25519' }, false, ['verify'])
    return crypto.subtle.verify({ name: 'Ed25519' }, key, asBufferSource(sig), new TextEncoder().encode(message))
  } catch {
    return false
  }
}

/** True iff `signature` is a valid ed25519 signature of `message` by `address`. */
export async function verifyWalletSignature(
  address: string,
  message: string,
  signature: string,
): Promise<boolean> {
  return ed25519Verify(address, message, signature)
}

export interface WalletProof {
  walletAddress?: string
  authMessage?: string
  authSignature?: string
}

function parseLoginMessage(message: string, address: string): { ts: number } | null {
  const parts = message.split(' ')
  if (parts.length !== 4 || `${parts[0]} ${parts[1]}` !== AUTH_LOGIN_PREFIX) return null
  if (parts[2] !== address) return null
  const ts = Number(parts[3])
  if (!Number.isFinite(ts)) return null
  return { ts }
}

/**
 * Fresh, address-bound, validly-signed login. Used at connect so a replayed
 * proof from last week cannot mint a session.
 */
export async function verifyWalletLogin(identity: WalletProof, now = Date.now()): Promise<boolean> {
  const { walletAddress, authMessage, authSignature } = identity
  if (!walletAddress || !authMessage || !authSignature) return false
  const parsed = parseLoginMessage(authMessage, walletAddress)
  if (!parsed) return false
  if (Math.abs(now - parsed.ts) > AUTH_MSG_MAX_AGE_MS) return false
  return verifyWalletSignature(walletAddress, authMessage, authSignature)
}

/**
 * Address-bound signature, no freshness. A gold READ may replay the stored
 * proof — replaying it only re-reads your own balance.
 */
export async function verifyWalletOwnership(
  address: string,
  message: string,
  signature: string,
): Promise<boolean> {
  if (!address || !message || !signature) return false
  if (!parseLoginMessage(message, address)) return false
  return verifyWalletSignature(address, message, signature)
}
