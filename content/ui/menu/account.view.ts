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
  error: string | null
  wallets: readonly { name: string; ready: boolean }[]
}

export interface AccountHandle {
  snapshot(): AccountSnapshot
  connect(walletName?: string): void
  disconnect(): void
  refresh(): void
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
        value: s.holder == null ? '—' : s.holder ? 'Holder' : 'Not held',
      })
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

      const ready = s.wallets.filter((w) => w.ready)
      const listed = ready.length > 0 ? ready : s.wallets
      if (listed.length === 0) {
        out.push({
          kind: 'note',
          text: 'Install Phantom or Solflare, then come back to this tab.',
        })
        return out
      }
      for (const w of listed) {
        out.push({
          kind: 'action',
          label: `Connect ${w.name}`,
          hint: w.ready ? 'Solana' : 'Not detected',
          run: () => handle.connect(w.name),
        })
      }
      return out
    },
  }
}
