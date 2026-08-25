/**
 * anza-xyz/wallet-adapter, without React. Dead's UI is an in-scene canvas
 * (ADR 0017) so the React modal cannot mount. The adapters themselves are
 * framework-free, and THIS list is the same one WalletProvider would have
 * built:
 *
 *   1. Wallet Standard — every installed browser / in-app wallet
 *   2. Mobile Wallet Adapter — Android / Seeker, ANY MWA wallet on the phone
 *   3. Phantom + Solflare legacy adapters — iOS universal-link browse, and
 *      older injected extensions
 *
 * Solflare's adapter reports Loadable even when nothing is installed, which
 * is why a phone previously only saw Solflare: the Account tab hid every
 * NotDetected name the moment one adapter looked ready. Mobile Wallet
 * Adapter is the row that actually opens the phone's wallet chooser.
 *
 * Connect MUST be called from a user gesture — the first `await` in the
 * click path is `adapter.connect()`, or Chrome greys out the prompt.
 */

import {
  WalletAdapterNetwork,
  WalletReadyState,
  isWalletAdapterCompatibleStandardWallet,
  type Adapter,
  type MessageSignerWalletAdapter,
} from '@solana/wallet-adapter-base'
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import {
  createDefaultAddressSelector,
  createDefaultAuthorizationResultCache,
  createDefaultWalletNotFoundHandler,
  SolanaMobileWalletAdapter,
} from '@solana-mobile/wallet-adapter-mobile'
import { StandardWalletAdapter } from '@solana/wallet-standard-wallet-adapter-base'
import { getWallets } from '@wallet-standard/app'

export interface ListedWallet {
  name: string
  ready: boolean
  adapter: Adapter
  /** True for the Mobile Wallet Adapter row — the "any installed wallet" door. */
  mobile: boolean
}

function isSolanaStandard(wallet: { chains?: readonly string[] }): boolean {
  return (wallet.chains ?? []).some((c) => typeof c === 'string' && c.startsWith('solana:'))
}

function connectable(state: WalletReadyState): boolean {
  return state === WalletReadyState.Installed || state === WalletReadyState.Loadable
}

function isMobileUserAgent(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
}

function appIdentity(): { name: string; uri: string; icon: string } {
  const origin = typeof location !== 'undefined' ? location.origin : 'https://deadaxe.com'
  return {
    name: 'dead',
    uri: origin,
    // Relative, fetchable, STABLE — MWA keys remembered auth on this triple.
    icon: './icons/app-icon.svg',
  }
}

let listed: ListedWallet[] | null = null
let listening = false

function pushAdapter(out: ListedWallet[], adapter: Adapter, mobile = false): void {
  if (out.some((w) => w.name === adapter.name)) return
  if (adapter.readyState === WalletReadyState.Unsupported) return
  out.push({
    name: adapter.name,
    ready: connectable(adapter.readyState),
    adapter,
    mobile,
  })
}

function collect(): ListedWallet[] {
  const out: ListedWallet[] = []
  const installedStandard: string[] = []

  try {
    for (const wallet of getWallets().get()) {
      if (!isSolanaStandard(wallet) || !isWalletAdapterCompatibleStandardWallet(wallet)) continue
      const adapter = new StandardWalletAdapter({ wallet })
      if (adapter.readyState === WalletReadyState.Installed) installedStandard.push(adapter.name)
      pushAdapter(out, adapter)
    }
  } catch {
    // Wallet Standard is a browser API. Node tests take the fallback list.
  }

  // Same rule WalletProvider uses: on a phone, and NOT already inside a
  // wallet's in-app browser (where a Standard wallet is Installed), prepend
  // Mobile Wallet Adapter so one tap opens every MWA wallet on the device.
  if (typeof window !== 'undefined' && isMobileUserAgent() && installedStandard.length === 0) {
    try {
      pushAdapter(
        out,
        new SolanaMobileWalletAdapter({
          addressSelector: createDefaultAddressSelector(),
          appIdentity: appIdentity(),
          authorizationResultCache: createDefaultAuthorizationResultCache(),
          cluster: WalletAdapterNetwork.Mainnet,
          onWalletNotFound: createDefaultWalletNotFoundHandler(),
        }),
        true,
      )
    } catch {
      // This runtime cannot launch an intent (node tests, unsupported UA).
    }
  }

  pushAdapter(out, new PhantomWalletAdapter())
  pushAdapter(out, new SolflareWalletAdapter())
  return out
}

function refreshReady(list: ListedWallet[]): ListedWallet[] {
  for (const w of list) w.ready = connectable(w.adapter.readyState)
  return list
}

export function listWallets(): ListedWallet[] {
  if (!listed) listed = collect()
  refreshReady(listed)
  if (typeof window !== 'undefined' && !listening) {
    listening = true
    try {
      getWallets().on('register', () => {
        listed = collect()
      })
    } catch {
      /* */
    }
  }
  // Mobile Wallet Adapter first, then installed, then the rest by name.
  return [...listed].sort((a, b) => {
    if (a.mobile !== b.mobile) return a.mobile ? -1 : 1
    if (a.ready !== b.ready) return Number(b.ready) - Number(a.ready)
    return a.name.localeCompare(b.name)
  })
}

/** Test seam. Production rebuilds on a full reload, which is when wallets appear. */
export function resetWalletList(): void {
  listed = null
  listening = false
}

/** Prefetch the MWA adapter so the login tap can launch an intent immediately. */
export function warmMobileWallet(): void {
  try {
    listWallets()
  } catch {
    /* */
  }
}

/** The adapter WalletProvider would auto-select on a phone. */
export function defaultWallet(): ListedWallet | null {
  const listedNow = listWallets()
  return listedNow.find((w) => w.mobile && w.ready)
    ?? listedNow.find((w) => w.ready)
    ?? listedNow[0]
    ?? null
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

export function asSigner(adapter: Adapter): MessageSignerWalletAdapter | null {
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

export async function disconnectAdapter(adapter: Adapter | null): Promise<void> {
  if (!adapter) return
  try {
    if (adapter.connected) await adapter.disconnect()
  } catch {
    /* a dismissed wallet is still a disconnect */
  }
}
