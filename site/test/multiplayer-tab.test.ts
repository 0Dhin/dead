import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { isFocusable, type MenuRow } from '../../content/ui/menu/tabs.view'
import { currentCode, matchLink, mintCode, multiplayerTab, MATCH_PARAM } from '../../content/ui/menu/multiplayer.view'

/**
 * The Multiplayer tab, and the ONE contract in it that nothing else can catch:
 * the codes this menu MINTS have to be codes the worker ACCEPTS.
 *
 * Those two live on opposite sides of the content/site boundary and cannot
 * import each other (content must not reach into the site — P1/P2), so there
 * is no compiler edge between them. Deliberately so: the worker's pattern is
 * WIDER than the mint alphabet — generous in what you accept, narrow in what
 * you mint — which means they are two definitions on purpose, and the thing
 * worth pinning is the relationship rather than the equality. The regex is
 * read out of site/worker.ts as text so this test cannot drift from it by
 * quietly holding its own copy.
 */

const WORKER = fileURLToPath(new URL('../worker.ts', import.meta.url))

/** The worker's accept pattern, lifted from the source it actually uses. */
function acceptPattern(): RegExp {
  const src = readFileSync(WORKER, 'utf8')
  const m = src.match(/^const CODE = \/(.+)\/$/m)
  if (!m) throw new Error('site/worker.ts no longer declares `const CODE = /…/` — this test reads it by shape')
  return new RegExp(m[1])
}

/** The tab reads `location`, which node does not have. */
function atUrl(search: string, origin = 'https://deadaxe.com'): void {
  ;(globalThis as { location?: unknown }).location = { search, origin, assign: () => {} }
}

afterEach(() => {
  delete (globalThis as { location?: unknown }).location
})

const rowsOf = (players: number | null, cap: number | null = 6): readonly MenuRow[] =>
  multiplayerTab(
    () => players,
    () => cap,
  ).rows(0, 0)

describe('match codes', () => {
  it('mints codes the worker accepts', () => {
    const accept = acceptPattern()
    for (let i = 0; i < 500; i++) expect(mintCode()).toMatch(accept)
  })

  it('mints from an alphabet with no lookalikes', () => {
    // The whole reason for a restricted alphabet: a code gets read out loud.
    for (let i = 0; i < 500; i++) expect(mintCode()).not.toMatch(/[IO01]/)
  })

  it('varies — a fixed code would put every party in one match', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) seen.add(mintCode())
    expect(seen.size).toBe(200)
  })

  it('round-trips through the link it builds', () => {
    atUrl('')
    const code = mintCode()
    const link = matchLink(code)
    expect(link).toBe(`https://deadaxe.com/?${MATCH_PARAM}=${code}`)
    atUrl(new URL(link).search)
    expect(currentCode()).toBe(code)
  })

  it('normalizes a lowercased link, because chat clients mangle them', () => {
    atUrl(`?${MATCH_PARAM}=abc234`)
    expect(currentCode()).toBe('ABC234')
  })
})

describe('the multiplayer tab', () => {
  it('offers hosting when solo, and nothing that pretends to be a match', () => {
    atUrl('')
    const rows = rowsOf(null)
    const actions = rows.filter((r) => r.kind === 'action')
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({ label: 'Host a match', hint: 'up to 6 players' })
    // No code, no player count: solo is solo.
    expect(rows.some((r) => r.kind === 'info')).toBe(false)
  })

  it('shows the code, the count and the link once in a match', () => {
    atUrl(`?${MATCH_PARAM}=K7M2QX`)
    const rows = rowsOf(3)
    expect(rows).toContainEqual({ kind: 'info', label: 'Match code', value: 'K7M2QX' })
    // The hub's count ALREADY INCLUDES US — its welcome builds the peer list
    // after adding the joiner, so a lone host sees 1, not 0. This pinned a
    // real off-by-one: the field is called `peers`, which reads like it
    // excludes you, and a party of three showing "4 / 6" is a wrong number
    // nobody would bother reporting.
    expect(rows).toContainEqual({ kind: 'info', label: 'Players', value: '3 / 6' })
    expect(rows).toContainEqual({ kind: 'info', label: 'Link', value: 'https://deadaxe.com/?match=K7M2QX' })
  })

  it('counts a lone host as 1, not 0', () => {
    atUrl(`?${MATCH_PARAM}=K7M2QX`)
    expect(rowsOf(1)).toContainEqual({ kind: 'info', label: 'Players', value: '1 / 6' })
  })

  it('says connecting rather than showing 1 / 6 before the hub answers', () => {
    atUrl(`?${MATCH_PARAM}=K7M2QX`)
    const players = rowsOf(null).find((r) => r.kind === 'info' && r.label === 'Players')
    expect(players).toMatchObject({ value: 'connecting…' })
  })

  it('drops the denominator for a site that sets no cap (copy-portability)', () => {
    atUrl(`?${MATCH_PARAM}=K7M2QX`)
    expect(rowsOf(3, null)).toContainEqual({ kind: 'info', label: 'Players', value: '3' })
    atUrl('')
    expect(rowsOf(null, null).find((r) => r.kind === 'action')).toMatchObject({ hint: undefined })
  })

  it('keeps every action reachable by the focus graph', () => {
    atUrl(`?${MATCH_PARAM}=K7M2QX`)
    const focusable = rowsOf(1).filter(isFocusable)
    expect(focusable.map((r) => (r.kind === 'action' ? r.label : ''))).toEqual([
      'Copy invite link',
      'Leave the match',
    ])
  })
})
