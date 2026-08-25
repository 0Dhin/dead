/**
 * Hybrid Solana RPC — the same pool Axe races (Helius + public nodes),
 * first valid response wins, per-endpoint EWMA so a slow or rate-limited
 * node sinks. Ported from `/root/Axe/server/lib/rpcHybrid.js` without
 * undici: Workers (and the browser) reuse TLS on `fetch` already.
 *
 * Reads race the fastest few. `sendTransaction` broadcasts to every
 * endpoint. DAS methods (`searchAssets`) only Helius implements, so the
 * public nodes fail fast and Helius wins the race when a key is present.
 */

const DEFAULT_RPCS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
  'https://solana.api.onfinality.io/public',
  'https://endpoints.omniatech.io/v1/sol/mainnet/public',
  'https://solana.drpc.org',
  'https://rpc.ankr.com/solana',
]

export interface RpcEnv {
  SOLANA_RPC_URLS?: string
  SOLANA_RPC_URL?: string
  HELIUS_RPC_URL?: string
  HELIUS_API_KEY?: string
  HELIUS_KEY?: string
  SOLANA_READ_FANOUT?: string
}

export function buildRpcPool(env: RpcEnv = {}): string[] {
  const out: string[] = []
  const add = (u: unknown) => {
    const s = String(u || '').trim()
    if (s && !out.includes(s)) out.push(s)
  }
  String(env.SOLANA_RPC_URLS || '')
    .split(',')
    .forEach(add)
  add(env.SOLANA_RPC_URL)
  if (env.HELIUS_RPC_URL) add(env.HELIUS_RPC_URL)
  else {
    const heliusKey = String(env.HELIUS_API_KEY || env.HELIUS_KEY || '').trim()
    if (heliusKey) add('https://mainnet.helius-rpc.com/?api-key=' + heliusKey)
  }
  DEFAULT_RPCS.forEach(add)
  return out
}

const PER_RPC_TIMEOUT_MS = 20_000

export interface RpcClient {
  rpcRaw(body: unknown): Promise<string>
  rpcCall(body: unknown): Promise<unknown>
  pool: readonly string[]
}

export function createRpc(env: RpcEnv = {}): RpcClient {
  const pool = buildRpcPool(env)
  const fanout = Math.max(1, Number(env.SOLANA_READ_FANOUT || 3))
  const lat = new Map<string, number>()
  const latOf = (ep: string) => (lat.has(ep) ? lat.get(ep)! : -1)
  const rank = () => [...pool].sort((a, b) => latOf(a) - latOf(b))
  const record = (ep: string, ms: number, ok: boolean) => {
    const sample = ok ? ms : Math.max(ms, 1500)
    const prev = lat.get(ep)
    lat.set(ep, prev == null ? sample : prev * 0.7 + sample * 0.3)
  }

  const methodOf = (init: { body: string }) => {
    try {
      const b = JSON.parse(init.body) as { method?: string } | unknown[]
      return Array.isArray(b) ? 'batch' : b?.method
    } catch {
      return null
    }
  }

  async function race(endpoints: string[], init: RequestInit & { body: string }): Promise<string> {
    return Promise.any(
      endpoints.map(async (ep) => {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), PER_RPC_TIMEOUT_MS)
        const start = Date.now()
        try {
          const res = await fetch(ep, { ...init, signal: ctrl.signal })
          const text = await res.text()
          if (!res.ok) throw new Error('http ' + res.status)
          const json: unknown = JSON.parse(text)
          const bad = Array.isArray(json)
            ? json.some((j) => j && typeof j === 'object' && 'error' in j && (j as { error: unknown }).error)
            : json && typeof json === 'object' && 'error' in json && (json as { error: unknown }).error
          if (bad) throw new Error('rpc error')
          record(ep, Date.now() - start, true)
          return text
        } catch (e) {
          record(ep, Date.now() - start, false)
          throw e
        } finally {
          clearTimeout(timer)
        }
      }),
    )
  }

  async function rpcRaw(body: unknown): Promise<string> {
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }
    const method = methodOf(init)
    const endpoints = method === 'sendTransaction' ? pool : rank().slice(0, fanout)
    try {
      return await race(endpoints, init)
    } catch {
      if (endpoints.length < pool.length) return await race(pool, init)
      throw new Error('all RPC endpoints failed')
    }
  }

  async function rpcCall(body: unknown): Promise<unknown> {
    try {
      return JSON.parse(await rpcRaw(body))
    } catch {
      return null
    }
  }

  return { rpcRaw, rpcCall, pool }
}
