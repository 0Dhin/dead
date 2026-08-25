/**
 * Browser account client. Talks to THIS origin's `/account/*` (the Worker),
 * falling back to Axe directly when the Worker is not in front of the page
 * (`npm run dev` on vite, no wrangler).
 *
 * Storage keys are dead-prefixed so they cannot collide with Axe's on a
 * shared localhost origin during local work, but the SIGNED MESSAGE is
 * Axe's (`Axe login …`) so the gold API accepts it.
 */

import type { Adapter } from '@solana/wallet-adapter-base'
import type { AccountHandle, AccountSnapshot, AccountStatus } from '../../content/ui/menu/account.view'
import { AXE_ACCOUNT_DEFAULT, formatGold } from './gold'
import type { AccountReply } from './handle'
import { buildAuthMessage, type WalletProof } from './wallet-auth'
import {
  asSigner,
  defaultWallet,
  disconnectAdapter,
  listWallets,
  sigToB64,
  warmMobileWallet,
  type ListedWallet,
} from './wallets'

export type { AccountHandle, AccountSnapshot, AccountStatus }

const STORAGE_KEY = 'dead_wallet_proof'
const AXE_FALLBACK = AXE_ACCOUNT_DEFAULT

interface StoredProof extends WalletProof {
  walletAddress: string
  authMessage: string
  authSignature: string
}

function shortOf(addr: string): string {
  return addr.length > 8 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr
}

function readStored(): StoredProof | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as StoredProof
    if (!p.walletAddress || !p.authMessage || !p.authSignature) return null
    return p
  } catch {
    return null
  }
}

function writeStored(p: StoredProof | null): void {
  try {
    if (p) localStorage.setItem(STORAGE_KEY, JSON.stringify(p))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* private mode */
  }
}

async function postAccount(path: string, proof: StoredProof): Promise<AccountReply | null> {
  const body = JSON.stringify(proof)
  const headers = { 'content-type': 'application/json' }
  try {
    const res = await fetch(path, { method: 'POST', headers, body })
    if (res.ok) return (await res.json()) as AccountReply
  } catch {
    /* vite has no worker — fall through */
  }
  try {
    const res = await fetch(`${AXE_FALLBACK}/api/account/me`, { method: 'POST', headers, body })
    if (!res.ok) return null
    return (await res.json()) as AccountReply
  } catch {
    return null
  }
}

function goldLine(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return formatGold(n)
}

export function createAccountClient(): AccountHandle {
  let status: AccountStatus = 'guest'
  let wallet: string | null = null
  let gold: number | null = null
  let deposited: number | null = null
  let holder: boolean | null = null
  let nftName: string | null = null
  let nftCount = 0
  let traits: Array<{ type: string; value: string }> = []
  let error: string | null = null
  let adapter: Adapter | null = null
  let inflight = false

  const applyMe = (me: AccountReply | null, addr: string) => {
    wallet = addr
    if (!me) {
      gold = null
      deposited = null
      holder = holder ?? false
      status = 'ready'
      return
    }
    gold = me.gold
    deposited = me.deposited
    holder = me.holder === true
    nftCount = Array.isArray(me.nfts) ? me.nfts.length : 0
    nftName = me.nfts?.[0]?.name ?? null
    traits = Array.isArray(me.traits) ? me.traits : []
    status = 'ready'
    if (me.nftError) error = me.nftError
    else if (me.goldSource === 'unavailable') error = 'Gold service unreachable — balance will appear when Axe is up.'
  }

  const restore = async () => {
    const stored = readStored()
    if (!stored) return
    status = 'loading'
    const me = await postAccount('/account/me', stored)
    if (!me) {
      status = 'guest'
      return
    }
    applyMe(me, stored.walletAddress)
  }

  warmMobileWallet()
  void restore()

  return {
    snapshot(): AccountSnapshot {
      const listed = listWallets()
      return {
        status,
        wallet,
        short: wallet ? shortOf(wallet) : null,
        goldLabel: goldLine(gold),
        depositedLabel: goldLine(deposited),
        holder,
        nftName,
        nftCount,
        traits,
        error,
        wallets: listed.map((w) => ({ name: w.name, ready: w.ready, mobile: w.mobile })),
      }
    },

    connect(walletName?: string): void {
      if (inflight) return
      inflight = true
      error = null
      status = 'connecting'
      void (async () => {
        let chosen: ListedWallet | undefined
        try {
          chosen = walletName
            ? listWallets().find((w) => w.name === walletName)
            : defaultWallet() ?? undefined
          if (!chosen) throw new Error('No Solana wallet available on this device.')
          adapter = chosen.adapter
          const ts = Date.now()
          // connect() is the first await in this click task, so the wallet
          // prompt stays a user gesture. The address is only known after.
          await chosen.adapter.connect()
          const pubkey = chosen.adapter.publicKey
          const address = pubkey?.toBase58?.() ?? pubkey?.toString?.() ?? ''
          if (!address) {
            // Phantom/Solflare iOS adapters navigate to their in-app browser
            // and never return a key on this page. That is the connect.
            status = 'connecting'
            error = 'Opening wallet… return here after it loads.'
            return
          }
          const signer = asSigner(chosen.adapter)
          if (!signer) throw new Error(`${chosen.name} cannot sign a message`)
          status = 'signing'
          const message = buildAuthMessage(address, ts)
          const raw = await signer.signMessage(new TextEncoder().encode(message))
          const signature = sigToB64(raw)
          if (!signature) throw new Error('Wallet returned no signature')
          const proof: StoredProof = { walletAddress: address, authMessage: message, authSignature: signature }
          writeStored(proof)
          status = 'loading'
          const me = await postAccount('/account/login', proof)
          applyMe(me, address)
        } catch (e) {
          status = wallet ? 'ready' : 'error'
          error = e instanceof Error ? e.message : 'Wallet connect failed'
          try {
            await disconnectAdapter(chosen?.adapter ?? adapter)
          } catch {
            /* */
          }
        } finally {
          inflight = false
        }
      })()
    },

    disconnect(): void {
      writeStored(null)
      void disconnectAdapter(adapter)
      adapter = null
      wallet = null
      gold = null
      deposited = null
      holder = null
      nftName = null
      nftCount = 0
      traits = []
      error = null
      status = 'guest'
    },

    refresh(): void {
      const stored = readStored()
      if (!stored || inflight) return
      inflight = true
      void (async () => {
        try {
          const me = await postAccount('/account/me', stored)
          applyMe(me, stored.walletAddress)
        } finally {
          inflight = false
        }
      })()
    },

    spend(deltaMg: number, reason: string, ref?: string): void {
      const stored = readStored()
      if (!stored || inflight) return
      inflight = true
      void (async () => {
        try {
          const res = await fetch('/account/gold', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...stored, delta: Math.trunc(deltaMg), reason, ref }),
          })
          const me = (await res.json().catch(() => null)) as AccountReply | null
          if (me && stored.walletAddress) applyMe(me, stored.walletAddress)
          if (!res.ok) error = (me && 'error' in me && typeof (me as { error?: string }).error === 'string')
            ? (me as { error: string }).error
            : 'Gold write failed'
        } finally {
          inflight = false
        }
      })()
    },
  }
}
