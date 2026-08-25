/**
 * `/account/*` — the Worker half of a wallet login (ADR 0049).
 *
 * Stateless: every call re-checks the signature. There is no KV and no
 * Durable Object for accounts, so a session token we issued would die with
 * the isolate. The client keeps the signed message and we re-verify it.
 *
 * Gold is NOT stored here. Axe's Postgres is the database; we read it
 * through `https://axe.schizod.io/api/account/me` so two games cannot
 * diverge a balance.
 */

import { fetchAccountMe, writeArcadeGold, axeAccountUrl, type GoldProof } from './gold'
import { flattenTraits, scanSchizodio, type SchizodioNft } from './nft'
import type { RpcEnv } from './rpc'
import {
  isSolanaAddress,
  playerIdForWallet,
  verifyWalletLogin,
  verifyWalletOwnership,
} from './wallet-auth'

export interface AccountEnv extends RpcEnv {
  AXE_ACCOUNT_URL?: string
  SCHIZODIO_COLLECTION?: string
}

export interface AccountReply {
  playerId: string
  wallet: string
  gold: number | null
  deposited: number | null
  lifetime: number | null
  holder: boolean
  nftError: string | null
  nfts: SchizodioNft[]
  traits: Array<{ type: string; value: string }>
  goldSource: 'axe' | 'unavailable'
}

const json = (status: number, body: unknown, origin: string | null): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': origin || '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'POST,OPTIONS',
    },
  })

function corsOrigin(request: Request): string | null {
  return request.headers.get('Origin')
}

function readProof(body: Record<string, unknown>): GoldProof | null {
  const walletAddress = typeof body.walletAddress === 'string' ? body.walletAddress.trim() : ''
  const authMessage = typeof body.authMessage === 'string' ? body.authMessage : ''
  const authSignature = typeof body.authSignature === 'string' ? body.authSignature : ''
  if (!walletAddress || !authMessage || !authSignature) return null
  if (!isSolanaAddress(walletAddress)) return null
  return { walletAddress, authMessage, authSignature }
}

async function snapshot(env: AccountEnv, proof: GoldProof): Promise<AccountReply> {
  const axe = axeAccountUrl(env.AXE_ACCOUNT_URL)
  const [me, scan] = await Promise.all([
    fetchAccountMe(axe, proof),
    scanSchizodio(proof.walletAddress, { ...env, AXE_ACCOUNT_URL: axe }),
  ])
  return {
    playerId: playerIdForWallet(proof.walletAddress),
    wallet: proof.walletAddress,
    gold: me ? me.gold : null,
    deposited: me ? me.deposited : null,
    lifetime: me ? me.lifetime : null,
    holder: scan.holder || me?.holder === true,
    nftError: scan.error,
    nfts: scan.nfts,
    traits: flattenTraits(scan.nfts),
    goldSource: me ? 'axe' : 'unavailable',
  }
}

/**
 * Front door for `/account/*`. Unknown paths 404 so a typo does not fall
 * through to the match handler and mint a Durable Object.
 */
export async function handleAccount(request: Request, env: AccountEnv): Promise<Response> {
  const origin = corsOrigin(request)
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': origin || '*',
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'POST,OPTIONS',
      },
    })
  }

  const path = new URL(request.url).pathname.replace(/\/$/, '')
  if (request.method !== 'POST') return json(405, { error: 'POST only' }, origin)

  let body: Record<string, unknown> = {}
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return json(400, { error: 'json required' }, origin)
  }
  const proof = readProof(body)
  if (!proof) return json(400, { error: 'wallet proof required' }, origin)

  if (path === '/account/login') {
    if (!(await verifyWalletLogin(proof))) return json(401, { error: 'unauthorized' }, origin)
    return json(200, await snapshot(env, proof), origin)
  }

  if (path === '/account/me') {
    if (!(await verifyWalletOwnership(proof.walletAddress, proof.authMessage, proof.authSignature))) {
      return json(401, { error: 'unauthorized' }, origin)
    }
    return json(200, await snapshot(env, proof), origin)
  }

  if (path === '/account/gold') {
    if (!(await verifyWalletOwnership(proof.walletAddress, proof.authMessage, proof.authSignature))) {
      return json(401, { error: 'unauthorized' }, origin)
    }
    const delta = Number(body.delta)
    if (!Number.isFinite(delta) || !Number.isInteger(delta)) {
      return json(400, { error: 'integer delta required' }, origin)
    }
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'dead'
    const ref = typeof body.ref === 'string' ? body.ref : undefined
    const wrote = await writeArcadeGold(axeAccountUrl(env.AXE_ACCOUNT_URL), proof, delta, reason, ref)
    if (!wrote) return json(502, { error: 'gold write failed' }, origin)
    const snap = await snapshot(env, proof)
    snap.gold = wrote.gold
    snap.deposited = wrote.deposited
    snap.lifetime = wrote.lifetime
    snap.goldSource = 'axe'
    return json(wrote.ok ? 200 : 409, { ...snap, ok: wrote.ok, error: wrote.error }, origin)
  }

  return json(404, { error: 'not found' }, origin)
}

export function isAccountPath(pathname: string): boolean {
  return pathname === '/account' || pathname.startsWith('/account/')
}
