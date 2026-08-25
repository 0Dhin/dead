import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { menuTabs, type MenuTabSources } from '../../content/ui/hud/hud.view'
import { homeTab, type HomeFacts } from '../../content/ui/menu/tabs.view'
import { bootNotice } from '../../content/ui/hud/notice.view'

/**
 * MULTIPLAYER, PARKED (ADR 0053).
 *
 * Everything here guards ONE failure mode, and it is not a crash: it is the
 * Multiplayer tab quietly coming back. A hidden thing has no symptom — the
 * game looks right either way, and the first report is a player clicking
 * "Host a match" and watching the tab retry a hub that is not there. So the
 * absence is asserted, not assumed.
 *
 * The mirror matters as much: every case is checked BOTH ways. A test that
 * only proves the tab is gone would still pass if `menuTabs` had stopped
 * building it at all, which is the bug that makes un-parking a rewrite.
 */

const FACTS: HomeFacts = {
  hp: 80,
  max: 100,
  ammo: { mag: 7, size: 12 },
  peers: null,
  fps: 60,
  gold: null,
}

const sources = (multiplayer: boolean): MenuTabSources => ({
  facts: () => FACTS,
  account: () => null,
  maxPlayers: () => 6,
  settings: () => [],
  multiplayer,
})

describe('the menu tab list', () => {
  it('carries Multiplayer when the site has matches', () => {
    expect(menuTabs(sources(true)).map((t) => t.id)).toEqual(['home', 'account', 'multiplayer', 'loadout', 'settings'])
  })

  it('drops it — and nothing else — when the site parks them', () => {
    expect(menuTabs(sources(false)).map((t) => t.id)).toEqual(['home', 'account', 'loadout', 'settings'])
  })

  it('still BUILDS the tab, so un-parking is a flag and not a rewrite', () => {
    // The one assertion that would survive somebody "cleaning up" the parked
    // branch: flipping the flag back has to produce a working tab, with the
    // hosting action still in it, without a line of new code.
    //
    // The tab reads `location` to find its own match code, and node has none.
    ;(globalThis as { location?: unknown }).location = { search: '', origin: 'https://deadaxe.com', assign: () => {} }
    try {
      const tab = menuTabs(sources(true)).find((t) => t.id === 'multiplayer')
      expect(tab).toBeDefined()
      const rows = tab!.rows(0, 0)
      expect(rows.some((r) => r.kind === 'action' && r.label === 'Host a match')).toBe(true)
    } finally {
      delete (globalThis as { location?: unknown }).location
    }
  })
})

describe('the Home tab', () => {
  const labels = (multiplayer: boolean): string[] =>
    homeTab(
      () => FACTS,
      () => multiplayer,
    )
      .rows(0, 0)
      .map((r) => (r.kind === 'info' ? r.label : r.kind))

  it('reports the session when there can be one', () => {
    expect(labels(true)).toEqual(['Condition', 'Magazine', 'Session', 'Frame'])
  })

  it('drops the Session row when there cannot', () => {
    // Left in, it reads "Solo" forever — a fact about a feature that is not
    // there, at the top of the menu, every time it opens.
    expect(labels(false)).toEqual(['Condition', 'Magazine', 'Frame'])
  })
})

describe('the boot notice', () => {
  it('says nothing when there is nothing to say', () => {
    expect(bootNotice(null, 0).text).toBe('')
    expect(bootNotice(null, 3).alpha).toBe(0)
  })

  it('holds at full strength, then fades out and stays out', () => {
    expect(bootNotice('parked', 0)).toEqual({ text: 'parked', alpha: 1 })
    expect(bootNotice('parked', 5)).toEqual({ text: 'parked', alpha: 1 })
    // Mid-fade: visible, but on its way down.
    const fading = bootNotice('parked', 8.25)
    expect(fading.alpha).toBeGreaterThan(0)
    expect(fading.alpha).toBeLessThan(1)
    // Gone, and gone for the rest of the session — there is nothing to
    // dismiss it with, so it has to dismiss itself.
    expect(bootNotice('parked', 12).text).toBe('')
    expect(bootNotice('parked', 6000).text).toBe('')
  })
})

/**
 * THE WIRE, checked by reading the source.
 *
 * `site/main.ts` boots the whole app on import and `manifest.client.ts` builds
 * a HUD, so neither can be imported here to be asked a question — the same
 * bind `multiplayer-tab.test.ts` is in with `site/worker.ts`, and the same
 * answer: read the file as text and assert the RELATIONSHIP rather than the
 * spelling. Deliberately loose. It cannot tell you the gate is correct; it can
 * tell you the gate is still connected, which is the failure that would
 * otherwise ship silently as a Host button on a game with no hub.
 */
const src = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('the flag is actually wired', () => {
  it('site/config.ts declares MULTIPLAYER as a widened boolean', () => {
    // `: boolean` is load-bearing, not style — inferred as the literal
    // `false` it narrows `net` to `'solo'` and turns every `net === 'match'`
    // in the codebase into a compile error, so the parked paths stop
    // type-checking and rot.
    expect(src('../config.ts')).toMatch(/export const MULTIPLAYER: boolean =/)
  })

  it('site/main.ts decides `net` through it', () => {
    const main = src('../main.ts')
    expect(main).toMatch(/import \{[^}]*MULTIPLAYER[^}]*\} from '\.\/config'/)
    expect(main).toMatch(/const net = !MULTIPLAYER/)
  })

  it('site/manifest.client.ts hands it to the HUD', () => {
    expect(src('../manifest.client.ts')).toMatch(/hud\.multiplayer = MULTIPLAYER/)
  })
})
