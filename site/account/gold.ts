/**
 * Shared gold with Axe. Amounts are milligrams. The display ladder is Axe's
 * (`src/main.js` formatGold) so a balance cannot read as two different
 * numbers in two games.
 *
 * The database is Axe's Postgres `player_points`, keyed `wallet:<address>`.
 * This file never writes it.
 *
 * Live Axe (axe.schizod.io) did not ship `/api/account/me` at first. Gold
 * therefore has two reads, in order:
 *   1. POST /api/account/me — the dedicated cross-game snapshot (deposited too)
 *   2. GET  /api/profile/wallet:<addr> — the already-deployed read, proof on
 *      the query string. No session is created, so it cannot zero a balance.
 */

export const AXE_ACCOUNT_DEFAULT = 'https://axe.schizod.io'

const LADDER: ReadonlyArray<{ u: string; size: number }> = [
  { u: 't', size: 1e9 },
  { u: 'kg', size: 1e6 },
  { u: 'g', size: 1e3 },
  { u: 'mg', size: 1 },
]

/** mg → a short weight. Never prints raw mg; below 1 g is `0.01 g`. */
export function formatGold(mg: number): string {
  const n = Math.max(0, Number(mg) || 0)
  for (const { u, size } of LADDER) {
    if (u === 'mg') continue
    if (n >= size) {
      const v = Math.round((n / size) * 100) / 100
      return `${v} ${u}`
    }
  }
  return `${Math.round((n / 1000) * 100) / 100} g`
}

export interface AccountMe {
  playerId: string
  wallet: string
  gold: number
  deposited: number
  lifetime: number
  holder: boolean
}

export interface GoldProof {
  walletAddress: string
  authMessage: string
  authSignature: string
}

export function axeAccountUrl(envUrl?: string): string {
  const s = String(envUrl || '').trim()
  return s || AXE_ACCOUNT_DEFAULT
}

function asMe(wallet: string, json: Partial<AccountMe> & { playerId?: string }): AccountMe {
  return {
    playerId: typeof json.playerId === 'string' ? json.playerId : `wallet:${wallet}`,
    wallet,
    gold: Math.max(0, Math.floor(Number(json.gold) || 0)),
    deposited: Math.max(0, Math.floor(Number(json.deposited) || 0)),
    lifetime: Math.max(0, Math.floor(Number(json.lifetime) || 0)),
    holder: json.holder === true,
  }
}

async function fromAccountMe(base: string, proof: GoldProof): Promise<AccountMe | null> {
  const url = `${base.replace(/\/$/, '')}/api/account/me`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(proof),
    })
    if (!res.ok) return null
    const json = (await res.json()) as Partial<AccountMe>
    if (typeof json.wallet !== 'string' || json.wallet !== proof.walletAddress) return null
    return asMe(proof.walletAddress, json)
  } catch {
    return null
  }
}

async function fromProfile(base: string, proof: GoldProof): Promise<AccountMe | null> {
  const pid = encodeURIComponent(`wallet:${proof.walletAddress}`)
  const q = new URLSearchParams({
    authMessage: proof.authMessage,
    authSignature: proof.authSignature,
  })
  const url = `${base.replace(/\/$/, '')}/api/profile/${pid}?${q}`
  try {
    const res = await fetch(url, { method: 'GET' })
    if (!res.ok) return null
    const json = (await res.json()) as {
      profile?: { player_id?: string; total_points?: number; lifetime_points?: number; deposited?: number }
    }
    const p = json.profile
    if (!p || p.player_id !== `wallet:${proof.walletAddress}`) return null
    return asMe(proof.walletAddress, {
      playerId: p.player_id,
      gold: p.total_points,
      lifetime: p.lifetime_points,
      deposited: p.deposited,
      holder: false,
    })
  } catch {
    return null
  }
}

/** POST Axe `/api/account/me`, then the live `/api/profile` read. Null on total failure. */
export async function fetchAccountMe(base: string, proof: GoldProof): Promise<AccountMe | null> {
  return (await fromAccountMe(base, proof)) ?? (await fromProfile(base, proof))
}

export interface GoldWriteResult {
  ok: boolean
  gold: number
  deposited: number
  lifetime: number
  error?: string
}

/** Credit (positive) or spend (negative) the shared Axe gold row. */
export async function writeArcadeGold(
  base: string,
  proof: GoldProof,
  delta: number,
  reason: string,
  ref?: string,
): Promise<GoldWriteResult | null> {
  const url = `${base.replace(/\/$/, '')}/api/account/gold`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...proof,
        delta: Math.trunc(delta),
        reason,
        ref: ref || undefined,
        game: 'dead',
      }),
    })
    const json = (await res.json().catch(() => ({}))) as GoldWriteResult
    if (!res.ok && json && typeof json.gold === 'number') return json
    if (!res.ok) return null
    return {
      ok: json.ok !== false,
      gold: Math.max(0, Math.floor(Number(json.gold) || 0)),
      deposited: Math.max(0, Math.floor(Number(json.deposited) || 0)),
      lifetime: Math.max(0, Math.floor(Number(json.lifetime) || 0)),
      error: json.error,
    }
  } catch {
    return null
  }
}
