import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  AUTH_LOGIN_PREFIX,
  AUTH_MSG_MAX_AGE_MS,
  base58Decode,
  buildAuthMessage,
  playerIdForWallet,
  verifyWalletLogin,
  verifyWalletOwnership,
  verifyWalletSignature,
  walletAddrFromPlayerId,
} from '../account/wallet-auth'

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function base58Encode(buf: Uint8Array): string {
  let int = 0n
  for (const b of buf) int = int * 256n + BigInt(b)
  let out = ''
  while (int > 0n) {
    out = ALPHA[Number(int % 58n)] + out
    int /= 58n
  }
  for (const b of buf) {
    if (b === 0) out = '1' + out
    else break
  }
  return out || '1'
}

function makeWallet() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const address = base58Encode(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32))
  const signB64 = (msg: string) => sign(null, Buffer.from(msg, 'utf8'), privateKey).toString('base64')
  return { address, sign: signB64 }
}

describe('wallet-auth (the Axe login proof)', () => {
  it('base58 round-trips and rejects lookalikes', () => {
    for (let i = 0; i < 80; i++) {
      const buf = crypto.getRandomValues(new Uint8Array(1 + (i % 40)))
      if (i % 3 === 0) buf[0] = 0
      expect(base58Decode(base58Encode(buf))).toEqual(buf)
    }
    expect(base58Decode('0OIl')).toBeNull()
    expect(base58Decode('')).toBeNull()
  })

  it('accepts a genuine fresh signature', async () => {
    const w = makeWallet()
    const msg = buildAuthMessage(w.address, Date.now())
    expect(msg.startsWith(AUTH_LOGIN_PREFIX)).toBe(true)
    expect(await verifyWalletLogin({ walletAddress: w.address, authMessage: msg, authSignature: w.sign(msg) })).toBe(true)
  })

  it('rejects a forged signature', async () => {
    const w = makeWallet()
    const msg = buildAuthMessage(w.address, Date.now())
    const forged = Buffer.alloc(64, 7).toString('base64')
    expect(await verifyWalletSignature(w.address, msg, forged)).toBe(false)
    expect(await verifyWalletLogin({ walletAddress: w.address, authMessage: msg, authSignature: forged })).toBe(false)
  })

  it('rejects a signature from a different key', async () => {
    const victim = makeWallet()
    const attacker = makeWallet()
    const msg = buildAuthMessage(victim.address, Date.now())
    expect(
      await verifyWalletLogin({
        walletAddress: victim.address,
        authMessage: msg,
        authSignature: attacker.sign(msg),
      }),
    ).toBe(false)
  })

  it('rejects a stale login (replay)', async () => {
    const w = makeWallet()
    const msg = buildAuthMessage(w.address, Date.now() - AUTH_MSG_MAX_AGE_MS - 1000)
    expect(await verifyWalletLogin({ walletAddress: w.address, authMessage: msg, authSignature: w.sign(msg) })).toBe(false)
    expect(await verifyWalletOwnership(w.address, msg, w.sign(msg))).toBe(true)
  })

  it('rejects a message that names a different address', async () => {
    const a = makeWallet()
    const b = makeWallet()
    const msg = buildAuthMessage(b.address, Date.now())
    expect(await verifyWalletLogin({ walletAddress: a.address, authMessage: msg, authSignature: a.sign(msg) })).toBe(false)
  })

  it('keys the gold row the way Axe does', () => {
    const addr = 'SoLanaAddress111111111111111111111111111'
    expect(playerIdForWallet(addr)).toBe(`wallet:${addr}`)
    expect(walletAddrFromPlayerId(`wallet:${addr}`)).toBe(addr)
    expect(walletAddrFromPlayerId('guest:x')).toBeNull()
  })
})
