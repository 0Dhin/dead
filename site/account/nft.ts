/**
 * Schizodio NFT ownership + traits, on-chain. Same collection and the same
 * DAS `searchAssets` Axe uses (`src/main.js` fetchCollectionNFTs). Traits
 * come off `content.metadata.attributes` so a holder is not just a boolean
 * — Body / Hat / whatever the token actually has.
 *
 * DAS is a Helius method. Public RPCs reject it. The live path is Axe's
 * `/api/helius` proxy (the key stays on axe.schizod.io). The Worker's own
 * hybrid pool is a fallback when HELIUS_KEY is set here.
 */

import { axeAccountUrl } from './gold'
import { createRpc, type RpcEnv } from './rpc'

export const SCHIZODIO_COLLECTION = 'EZDyWTdLNpZfuAsTnGFuHnCyBSmXrewaioFh5XZvsLdr'
export const SCHIZODIO_TOKEN_MAX = 998

export interface SchizodioNft {
  mint: string
  name: string
  image: string
  tokenIndex: number | null
  traits: Record<string, string>
}

export interface NftScan {
  holder: boolean
  nfts: SchizodioNft[]
  error: string | null
}

export interface RpcDasEnv extends RpcEnv {
  AXE_ACCOUNT_URL?: string
  SCHIZODIO_COLLECTION?: string
}

const CACHE_MS = 5 * 60 * 1000
const cache = new Map<string, { at: number; scan: NftScan }>()

export function collectionOf(env: { SCHIZODIO_COLLECTION?: string } = {}): string {
  return String(env.SCHIZODIO_COLLECTION || '').trim() || SCHIZODIO_COLLECTION
}

/** Same numbering Axe uses: on-chain tokenId 0..998, marketplace names often 1-based. */
export function schizodioTrueIndex(nft: { tokenId?: string | number; name?: string; jsonUri?: string }): number | null {
  if (nft.tokenId != null && String(nft.tokenId) !== '') {
    try {
      const n = Number(BigInt(nft.tokenId))
      if (Number.isInteger(n) && n >= 0 && n <= SCHIZODIO_TOKEN_MAX) return n
    } catch {
      /* */
    }
  }
  const named = (() => {
    const m = String(nft.name || '').match(/#\s*(\d+)\s*$/)
    return m ? Number(m[1]) : null
  })()
  const fromUri = (() => {
    const m = String(nft.jsonUri || '').match(/\/(\d+)\.json(?:\?|#|$)/i)
    return m ? Number(m[1]) : null
  })()
  if (fromUri != null && named === fromUri + 1 && fromUri >= 0 && fromUri <= SCHIZODIO_TOKEN_MAX) return fromUri
  if (fromUri != null && fromUri >= 0 && fromUri <= SCHIZODIO_TOKEN_MAX && (named == null || named === fromUri)) return fromUri
  if (named === 0) return 0
  if (named != null && named >= 1 && named <= SCHIZODIO_TOKEN_MAX + 1) return named - 1
  return null
}

function withTrueName(nft: SchizodioNft): SchizodioNft {
  const idx = nft.tokenIndex
  if (idx == null) return nft
  const raw = nft.name || 'Schizodio'
  const name = /#\s*\d+\s*$/.test(raw) ? raw.replace(/#\s*\d+\s*$/, '#' + idx) : `${raw} #${idx}`
  return { ...nft, name }
}

function traitsFromAttributes(attrs: unknown): Record<string, string> {
  const traits: Record<string, string> = {}
  if (!Array.isArray(attrs)) return traits
  for (const a of attrs) {
    if (!a || typeof a !== 'object') continue
    const rec = a as { trait_type?: unknown; value?: unknown }
    if (rec.trait_type == null || rec.value == null) continue
    traits[String(rec.trait_type)] = String(rec.value)
  }
  return traits
}

/** Pure parse of a DAS `searchAssets` items array — Axe's shape. */
export function nftsFromDasItems(items: unknown[]): SchizodioNft[] {
  const out: SchizodioNft[] = []
  if (!Array.isArray(items)) return out
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const asset = raw as {
      id?: string
      content?: {
        json_uri?: string
        metadata?: { name?: string; attributes?: unknown }
        links?: { image?: string }
        files?: Array<{ uri?: string }>
      }
    }
    const mint = typeof asset.id === 'string' ? asset.id : ''
    if (!mint) continue
    const jsonUri = asset.content?.json_uri || ''
    const name = asset.content?.metadata?.name || 'Schizodio'
    const nft = withTrueName({
      mint,
      name,
      image: asset.content?.links?.image || asset.content?.files?.[0]?.uri || '',
      tokenIndex: schizodioTrueIndex({ name, jsonUri }),
      traits: traitsFromAttributes(asset.content?.metadata?.attributes),
    })
    out.push(nft)
  }
  return out
}

function dasBody(wallet: string, collection: string): unknown {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'searchAssets',
    params: {
      ownerAddress: wallet,
      grouping: ['collection', collection],
      page: 1,
      limit: 100,
      displayOptions: { showCollectionMetadata: true },
    },
  }
}

function itemsOf(json: unknown): unknown[] | null {
  if (!json || typeof json !== 'object') return null
  const rec = json as { result?: { items?: unknown[] }; error?: unknown }
  if (rec.error) return null
  return Array.isArray(rec.result?.items) ? rec.result!.items! : null
}

async function dasViaAxe(wallet: string, env: RpcDasEnv): Promise<unknown[] | null> {
  const url = `${axeAccountUrl(env.AXE_ACCOUNT_URL)}/api/helius`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(dasBody(wallet, collectionOf(env))),
    })
    if (!res.ok) return null
    return itemsOf(await res.json())
  } catch {
    return null
  }
}

async function dasViaHybrid(wallet: string, env: RpcDasEnv): Promise<unknown[] | null> {
  const helius = String(env.HELIUS_API_KEY || env.HELIUS_KEY || env.HELIUS_RPC_URL || '').trim()
  if (!helius) return null
  const rpc = createRpc(env)
  return itemsOf(await rpc.rpcCall(dasBody(wallet, collectionOf(env))))
}

export async function scanSchizodio(wallet: string, env: RpcDasEnv = {}): Promise<NftScan> {
  if (!wallet) return { holder: false, nfts: [], error: null }
  const now = Date.now()
  const hit = cache.get(wallet)
  if (hit && now - hit.at < CACHE_MS) return hit.scan
  let items: unknown[] | null = await dasViaAxe(wallet, env)
  if (!items) items = await dasViaHybrid(wallet, env)
  let scan: NftScan
  if (!items) {
    scan = hit?.scan ?? { holder: false, nfts: [], error: 'Could not verify NFTs' }
  } else {
    const nfts = nftsFromDasItems(items)
    scan = { holder: nfts.length > 0, nfts, error: null }
  }
  cache.set(wallet, { at: now, scan })
  return scan
}

export async function isSchizodioHolder(wallet: string, env: RpcDasEnv = {}): Promise<boolean> {
  return (await scanSchizodio(wallet, env)).holder
}

export function flattenTraits(nfts: readonly SchizodioNft[]): Array<{ type: string; value: string }> {
  const seen = new Set<string>()
  const out: Array<{ type: string; value: string }> = []
  for (const nft of nfts) {
    for (const [type, value] of Object.entries(nft.traits)) {
      const key = `${type}:${value}`.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ type, value })
    }
  }
  return out
}

export function clearHolderCache(): void {
  cache.clear()
}
