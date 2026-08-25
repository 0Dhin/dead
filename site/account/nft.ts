/**
 * Schizodio NFT ownership, on-chain. The client never gets to say "I hold
 * one" — that is the spoof Axe closed in `server/lib/nftVerify.js`. Same
 * collection, same DAS `searchAssets` grouped by collection.
 *
 * DAS is a Helius method. The hybrid pool still races it: public nodes
 * reject the method, Helius answers, first valid wins. Without a Helius
 * key the pool has no DAS endpoint and this returns false.
 */

import { createRpc, type RpcEnv } from './rpc'

export const SCHIZODIO_COLLECTION = 'EZDyWTdLNpZfuAsTnGFuHnCyBSmXrewaioFh5XZvsLdr'

const CACHE_MS = 5 * 60 * 1000
const cache = new Map<string, { at: number; holder: boolean }>()

export function collectionOf(env: { SCHIZODIO_COLLECTION?: string } = {}): string {
  return String(env.SCHIZODIO_COLLECTION || '').trim() || SCHIZODIO_COLLECTION
}

export async function isSchizodioHolder(wallet: string, env: RpcEnv & { SCHIZODIO_COLLECTION?: string } = {}): Promise<boolean> {
  if (!wallet) return false
  const now = Date.now()
  const hit = cache.get(wallet)
  if (hit && now - hit.at < CACHE_MS) return hit.holder
  let holder = false
  try {
    const rpc = createRpc(env)
    const json = (await rpc.rpcCall({
      jsonrpc: '2.0',
      id: 1,
      method: 'searchAssets',
      params: {
        ownerAddress: wallet,
        grouping: ['collection', collectionOf(env)],
        page: 1,
        limit: 1,
      },
    })) as { result?: { items?: unknown[] } } | null
    const items = json?.result?.items
    holder = Array.isArray(items) && items.length > 0
  } catch {
    holder = hit ? hit.holder : false
  }
  cache.set(wallet, { at: now, holder })
  return holder
}

/** Test seam — the cache is otherwise a 5-minute lie after a transfer. */
export function clearHolderCache(): void {
  cache.clear()
}
