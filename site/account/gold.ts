/**
 * Shared gold with Axe. Amounts are milligrams. The display ladder is Axe's
 * (`src/main.js` formatGold) so a balance cannot read as two different
 * numbers in two games.
 *
 * The database is Axe's Postgres `player_points`, keyed `wallet:<address>`.
 * This file never writes it — Dead reads through Axe's `/api/account/me`
 * so the in-memory session and the ledger stay one owner.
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

/** POST Axe `/api/account/me`. Null on network/4xx — login still stands. */
export async function fetchAccountMe(base: string, proof: GoldProof): Promise<AccountMe | null> {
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
    return {
      playerId: typeof json.playerId === 'string' ? json.playerId : `wallet:${proof.walletAddress}`,
      wallet: json.wallet,
      gold: Math.max(0, Math.floor(Number(json.gold) || 0)),
      deposited: Math.max(0, Math.floor(Number(json.deposited) || 0)),
      lifetime: Math.max(0, Math.floor(Number(json.lifetime) || 0)),
      holder: json.holder === true,
    }
  } catch {
    return null
  }
}
