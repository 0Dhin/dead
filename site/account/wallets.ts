/**
 * anza-xyz/wallet-adapter, without React. Dead's UI is an in-scene canvas
 * (ADR 0017) so the React modal cannot mount. The adapters themselves are
 * framework-free: Wallet Standard first (what Phantom/Solflare ship today),
 * then the legacy injected adapters as a fallback for older extensions.
 *
 * Connect MUST be called from a user gesture — the first `await` in the
 * click path is `adapter.connect()`, or Chrome greys out the prompt.
 */

import {
  WalletReadyState,
  isWalletAdapterCompatibleStandardWallet,
  type Adapter,
  type MessageSignerWalletAdapter,
} from '@solana/wallet-adapter-base'
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { StandardWalletAdapter } from '@solana/wallet-standard-wallet-adapter-base'
import { getWallets } from '@wallet-standard/app'

export interface ListedWallet {
  name: string
  ready: boolean
  adapter: Adapter
}

function isSolanaStandard(wallet: { chains?: readonly string[] }): boolean {
  return (wallet.chains ?? []).some((c) => typeof c === 'string' && c.startsWith('solana:'))
}

let listedCache: ListedWallet[] | null = null

export function listWallets(): ListedWallet[] {
  if (listedCache) return listedCache
  const out: ListedWallet[] = []
  const seen = new Set<string>()

  try {
    for (const wallet of getWallets().get()) {
      if (!isSolanaStandard(wallet) || !isWalletAdapterCompatibleStandardWallet(wallet)) continue
      const adapter = new StandardWalletAdapter({ wallet })
      if (seen.has(adapter.name)) continue
      seen.add(adapter.name)
      out.push({
        name: adapter.name,
        ready: adapter.readyState === WalletReadyState.Installed || adapter.readyState === WalletReadyState.Loadable,
        adapter,
      })
    }
  } catch {
    // Wallet Standard is a browser API. Node tests take the fallback list.
  }

  for (const adapter of [new PhantomWalletAdapter(), new SolflareWalletAdapter()]) {
    if (seen.has(adapter.name)) continue
    seen.add(adapter.name)
    const ready = adapter.readyState === WalletReadyState.Installed || adapter.readyState === WalletReadyState.Loadable
    out.push({ name: adapter.name, ready, adapter })
  }

  out.sort((a, b) => Number(b.ready) - Number(a.ready) || a.name.localeCompare(b.name))
  listedCache = out
  return out
}

/** Test seam. Production rebuilds on a full reload, which is when wallets appear. */
export function resetWalletList(): void {
  listedCache = null
}

function sigBytes(raw: unknown): Uint8Array | null {
  const a =
    raw instanceof Uint8Array
      ? raw
      : raw && typeof raw === 'object' && 'signature' in raw && (raw as { signature: unknown }).signature instanceof Uint8Array
        ? ((raw as { signature: Uint8Array }).signature)
        : Array.isArray(raw)
          ? Uint8Array.from(raw as number[])
          : null
  if (!a || a.length < 64) return null
  return a.length === 64 ? a : a.subarray(a.length - 64)
}

export function sigToB64(raw: unknown): string | null {
  const bytes = sigBytes(raw)
  if (!bytes) return null
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}

function asSigner(adapter: Adapter): MessageSignerWalletAdapter | null {
  return typeof (adapter as MessageSignerWalletAdapter).signMessage === 'function'
    ? (adapter as MessageSignerWalletAdapter)
    : null
}

export async function connectAndSign(adapter: Adapter, message: string): Promise<{ address: string; signature: string }> {
  if (!adapter.connected) await adapter.connect()
  const pubkey = adapter.publicKey
  const address = pubkey?.toBase58?.() ?? pubkey?.toString?.() ?? ''
  if (!address) throw new Error('Wallet returned no public key')
  const signer = asSigner(adapter)
  if (!signer) throw new Error(`${adapter.name} cannot sign a message`)
  const raw = await signer.signMessage(new TextEncoder().encode(message))
  const signature = sigToB64(raw)
  if (!signature) throw new Error('Wallet returned no signature')
  return { address, signature }
}

export { asSigner }

export async function disconnectAdapter(adapter: Adapter | null): Promise<void> {
  if (!adapter) return
  try {
    if (adapter.connected) await adapter.disconnect()
  } catch {
    /* a dismissed wallet is still a disconnect */
  }
}
