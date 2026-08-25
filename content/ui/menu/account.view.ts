/**
 * Account tab — wallet login, Schizodio holder, shared gold (ADR 0049).
 *
 * The tab draws. It does not talk to a wallet or to Axe. The site hands it
 * an `AccountHandle` the way Multiplayer is handed the player cap: content
 * must not import the site (P2), and a canvas menu cannot mount the React
 * wallet-adapter modal anyway.
 */

import type { MenuRow, TabModel } from './tabs.view'

export type AccountStatus = 'guest' | 'connecting' | 'signing' | 'loading' | 'ready' | 'error'

export interface AccountSnapshot {
  status: AccountStatus
  wallet: string | null
  short: string | null
  goldLabel: string
  depositedLabel: string
  holder: boolean | null
  nftName: string | null
  nftCount: number
  traits: readonly { type: string; value: string }[]
  error: string | null
  wallets: readonly { name: string; ready: boolean; mobile?: boolean }[]
}

export interface AccountHandle {
  snapshot(): AccountSnapshot
  connect(walletName?: string): void
  disconnect(): void
  refresh(): void
  /** Spend (negative) or credit (positive) milligrams on the shared Axe gold row. */
  spend(deltaMg: number, reason: string, ref?: string): void
}

const STATUS_LABEL: Record<AccountStatus, string> = {
  guest: 'Guest',
  connecting: 'Connecting',
  signing: 'Sign in wallet',
  loading: 'Loading',
  ready: 'Signed in',
  error: 'Failed',
}

export function accountTab(account: () => AccountHandle | null): TabModel {
  return {
    id: 'account',
    label: 'Account',
    rail: [],
    rows: () => {
      const handle = account()
      if (!handle) {
        return [{ kind: 'note', text: 'Wallet login is not wired in this build.' }]
      }
      const s = handle.snapshot()
      const out: MenuRow[] = [
        { kind: 'info', label: 'Status', value: STATUS_LABEL[s.status] },
      ]
      if (s.short) out.push({ kind: 'info', label: 'Wallet', value: s.short })
      out.push({
        kind: 'info',
        label: 'Schizodio',
        value:
          s.holder == null
            ? '—'
            : s.holder
              ? s.nftCount > 1
                ? `Verified · ${s.nftCount}`
                : 'Verified'
              : 'Not held',
      })
      if (s.nftName) out.push({ kind: 'info', label: 'Wearing', value: s.nftName })
      for (const t of s.traits.slice(0, 8)) {
        out.push({ kind: 'info', label: t.type, value: t.value })
      }
      if (s.traits.length > 8) {
        out.push({ kind: 'note', text: `+${s.traits.length - 8} more traits` })
      }
      out.push({ kind: 'info', label: 'Gold', value: s.goldLabel })
      out.push({ kind: 'info', label: 'Banked', value: s.depositedLabel })
      if (s.error) out.push({ kind: 'note', text: s.error })

      if (s.status === 'ready' && s.wallet) {
        out.push({
          kind: 'action',
          label: 'Refresh gold',
          hint: 'Same balance as Axe',
          run: () => handle.refresh(),
        })
        out.push({
          kind: 'action',
          label: 'Disconnect',
          run: () => handle.disconnect(),
        })
        return out
      }

      const listed = s.wallets.filter((w) => w.ready)
      if (listed.length === 0) {
        out.push({
          kind: 'note',
          text: 'No wallet is available in this browser. On a phone, install Phantom, Solflare or any Solana wallet and return here.',
        })
        return out
      }
      // One tap opens the phone's wallet chooser (Mobile Wallet Adapter).
      // Named rows remain so a desktop user can pick an extension, and so
      // an iOS user can follow Phantom/Solflare's in-app browse link.
      if (listed.some((w) => w.mobile) || listed.length > 1) {
        out.push({
          kind: 'action',
          label: 'Connect wallet',
          hint: 'Any installed wallet',
          run: () => handle.connect(),
        })
      }
      for (const w of listed) {
        out.push({
          kind: 'action',
          label: `Connect ${w.name}`,
          hint: w.mobile ? 'Phone chooser' : 'Solana',
          run: () => handle.connect(w.name),
        })
      }
      return out
    },
  }
}
