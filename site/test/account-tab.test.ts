import { describe, expect, it } from 'vitest'
import { accountTab, type AccountHandle, type AccountSnapshot } from '../../content/ui/menu/account.view'
import { homeTab } from '../../content/ui/menu/tabs.view'
import { isFocusable } from '../../content/ui/menu/tabs.view'

function snap(partial: Partial<AccountSnapshot>): AccountSnapshot {
  return {
    status: 'guest',
    wallet: null,
    short: null,
    goldLabel: '—',
    depositedLabel: '—',
    holder: null,
    nftName: null,
    nftCount: 0,
    traits: [],
    error: null,
    wallets: [],
    ...partial,
  }
}

function handle(s: AccountSnapshot, extras: Partial<AccountHandle> = {}): AccountHandle {
  return {
    snapshot: () => s,
    connect: () => {},
    disconnect: () => {},
    refresh: () => {},
    spend: () => {},
    ...extras,
  }
}

describe('the Account tab', () => {
  it('tells you when the site has not wired a handle', () => {
    const rows = accountTab(() => null).rows(0, 0)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'note' })
  })

  it('offers a connect row per detected wallet, and none that pretend to be signed in', () => {
    const rows = accountTab(() =>
      handle(
        snap({
          wallets: [
            { name: 'Phantom', ready: true },
            { name: 'Solflare', ready: false },
          ],
        }),
      ),
    ).rows(0, 0)
    const actions = rows.filter((r) => r.kind === 'action')
    expect(actions.map((r) => (r.kind === 'action' ? r.label : ''))).toEqual(['Connect Phantom'])
    expect(rows.some((r) => r.kind === 'info' && r.label === 'Gold')).toBe(true)
  })

  it('lists every connectable wallet, not only Solflare, and a phone chooser', () => {
    const rows = accountTab(() =>
      handle(
        snap({
          wallets: [
            { name: 'Mobile Wallet Adapter', ready: true, mobile: true },
            { name: 'Phantom', ready: true },
            { name: 'Solflare', ready: true },
          ],
        }),
      ),
    ).rows(0, 0)
    const labels = rows.filter((r) => r.kind === 'action').map((r) => (r.kind === 'action' ? r.label : ''))
    expect(labels).toEqual([
      'Connect wallet',
      'Connect Mobile Wallet Adapter',
      'Connect Phantom',
      'Connect Solflare',
    ])
  })

  it('shows gold and a disconnect once signed in', () => {
    const rows = accountTab(() =>
      handle(
        snap({
          status: 'ready',
          wallet: 'SoL111111111111111111111111111111111111111',
          short: 'SoL1…1111',
          goldLabel: '1.5 g',
          depositedLabel: '0 g',
          holder: true,
          nftName: 'Schizodio #12',
          nftCount: 1,
          traits: [{ type: 'Body', value: 'Snowflake' }],
        }),
      ),
    ).rows(0, 0)
    expect(rows.find((r) => r.kind === 'info' && r.label === 'Gold')).toMatchObject({ value: '1.5 g' })
    expect(rows.find((r) => r.kind === 'info' && r.label === 'Schizodio')).toMatchObject({ value: 'Verified' })
    expect(rows.find((r) => r.kind === 'info' && r.label === 'Wearing')).toMatchObject({ value: 'Schizodio #12' })
    expect(rows.find((r) => r.kind === 'info' && r.label === 'Body')).toMatchObject({ value: 'Snowflake' })
    const actions = rows.filter(isFocusable)
    expect(actions.some((r) => r.kind === 'action' && r.label === 'Disconnect')).toBe(true)
    expect(actions.some((r) => r.kind === 'action' && r.label.startsWith('Connect'))).toBe(false)
  })
})

describe('Home gold', () => {
  it('hides the gold row for a guest', () => {
    const rows = homeTab(() => ({
      hp: 100,
      max: 100,
      ammo: null,
      peers: null,
      fps: 60,
      gold: null,
    })).rows(0, 0)
    expect(rows.some((r) => r.kind === 'info' && r.label === 'Gold')).toBe(false)
  })

  it('shows the formatted balance when signed in', () => {
    const rows = homeTab(() => ({
      hp: 100,
      max: 100,
      ammo: null,
      peers: null,
      fps: 60,
      gold: '2.5 kg',
    })).rows(0, 0)
    expect(rows.find((r) => r.kind === 'info' && r.label === 'Gold')).toMatchObject({ value: '2.5 kg' })
  })
})
