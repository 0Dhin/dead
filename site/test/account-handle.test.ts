import { generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleAccount, isAccountPath } from '../account/handle'
import { clearHolderCache } from '../account/nft'
import { AUTH_LOGIN_PREFIX, buildAuthMessage as loginMessage } from '../account/wallet-auth'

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

afterEach(() => {
  vi.unstubAllGlobals()
  clearHolderCache()
})

function rpcOk(): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { items: [] } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

describe('account path', () => {
  it('is surgical — a match code is not an account', () => {
    expect(isAccountPath('/account/login')).toBe(true)
    expect(isAccountPath('/account/me')).toBe(true)
    expect(isAccountPath('/match/ABCD')).toBe(false)
    expect(isAccountPath('/')).toBe(false)
  })
})

describe('POST /account/login', () => {
  it('refuses a missing proof', async () => {
    const res = await handleAccount(
      new Request('https://deadaxe.com/account/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      {},
    )
    expect(res.status).toBe(400)
  })

  it('refuses a forged signature', async () => {
    const w = makeWallet()
    const msg = loginMessage(w.address, Date.now())
    const res = await handleAccount(
      new Request('https://deadaxe.com/account/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          walletAddress: w.address,
          authMessage: msg,
          authSignature: Buffer.alloc(64, 3).toString('base64'),
        }),
      }),
      {},
    )
    expect(res.status).toBe(401)
  })

  it('returns the Axe gold row on a genuine proof', async () => {
    const w = makeWallet()
    const msg = loginMessage(w.address, Date.now())
    const proof = { walletAddress: w.address, authMessage: msg, authSignature: w.sign(msg) }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/account/me')) {
          return new Response(
            JSON.stringify({
              playerId: `wallet:${w.address}`,
              wallet: w.address,
              gold: 1500,
              deposited: 200,
              lifetime: 9000,
              holder: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return rpcOk()
      }),
    )
    const res = await handleAccount(
      new Request('https://deadaxe.com/account/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(proof),
      }),
      { AXE_ACCOUNT_URL: 'https://axe.schizod.io', HELIUS_KEY: 'k' },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      playerId: string
      gold: number
      deposited: number
      goldSource: string
    }
    expect(body.playerId).toBe(`wallet:${w.address}`)
    expect(body.gold).toBe(1500)
    expect(body.deposited).toBe(200)
    expect(body.goldSource).toBe('axe')
  })

  it('falls back to Axe /api/profile when /api/account/me is not deployed', async () => {
    const w = makeWallet()
    const msg = loginMessage(w.address, Date.now())
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/account/me')) return new Response('{"error":"Not found"}', { status: 404 })
        if (url.includes('/api/profile/')) {
          return new Response(
            JSON.stringify({
              profile: {
                player_id: `wallet:${w.address}`,
                total_points: 2500,
                lifetime_points: 9000,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/api/helius')) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                items: [
                  {
                    id: 'NftMint',
                    content: {
                      json_uri: 'https://schizod.io/12.json',
                      metadata: {
                        name: 'Schizodio #13',
                        attributes: [{ trait_type: 'Body', value: 'Snowflake' }],
                      },
                    },
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return rpcOk()
      }),
    )
    const res = await handleAccount(
      new Request('https://deadaxe.com/account/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          walletAddress: w.address,
          authMessage: msg,
          authSignature: w.sign(msg),
        }),
      }),
      { AXE_ACCOUNT_URL: 'https://axe.schizod.io' },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      gold: number
      goldSource: string
      holder: boolean
      nfts: Array<{ name: string }>
      traits: Array<{ type: string; value: string }>
    }
    expect(body.gold).toBe(2500)
    expect(body.goldSource).toBe('axe')
    expect(body.holder).toBe(true)
    expect(body.nfts[0]?.name).toBe('Schizodio #12')
    expect(body.traits).toEqual([{ type: 'Body', value: 'Snowflake' }])
  })

  it('still logs in when Axe is down — gold reads unavailable, not zero', async () => {
    const w = makeWallet()
    const msg = loginMessage(w.address, Date.now())
    vi.stubGlobal('fetch', vi.fn(async () => rpcOk()))
    const res = await handleAccount(
      new Request('https://deadaxe.com/account/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          walletAddress: w.address,
          authMessage: msg,
          authSignature: w.sign(msg),
        }),
      }),
      { AXE_ACCOUNT_URL: 'https://axe.schizod.io' },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { gold: number | null; goldSource: string }
    expect(body.gold).toBeNull()
    expect(body.goldSource).toBe('unavailable')
  })
})

describe('the login prefix is Axe\'s', () => {
  it('is the string Axe verifies, not a second identity', () => {
    expect(AUTH_LOGIN_PREFIX).toBe('Axe login')
    expect(loginMessage('Addr', 1)).toBe('Axe login Addr 1')
  })
})
