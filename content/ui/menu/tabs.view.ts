/**
 * What each tab holds.
 *
 * Every tab reduces to the same two lists — an optional RAIL of categories
 * down the left, and a list of ROWS in the content column — so the shell has
 * exactly one thing to lay out, navigate and paint. A tab that needed its own
 * layout would need its own focus graph, and a second focus graph is a second
 * chance to strand a control where only a mouse can reach it.
 *
 * Empty tabs are built and MARKED rather than hidden. A tab that appears the
 * day its first feature lands moves every tab beside it.
 */

import type { Category, Control } from '../settings/schema.view'

export type MenuRow =
  /** A read-only fact. Not focusable. */
  | { kind: 'info'; label: string; value: string }
  /** A settings control. Focusable, and adjustable left/right. */
  | { kind: 'control'; control: Control }
  /** An empty-state line. Not focusable. */
  | { kind: 'note'; text: string }
  /** A plain focusable action. */
  | { kind: 'action'; label: string; hint?: string; run(): void }

export const isFocusable = (r: MenuRow): boolean => r.kind === 'control' || r.kind === 'action'

export interface TabModel {
  readonly id: string
  readonly label: string
  /** Category names down the rail. Empty means the tab uses the full width. */
  readonly rail: readonly string[]
  /**
   * Sub-tab labels for the selected rail entry, or empty for no strip.
   *
   * A THIRD level of navigation, which this file's header is otherwise wary
   * of — but it is not a second focus graph, only three more nodes in the one
   * that exists, because `FocusGraph` derives neighbours geometrically
   * (ADR 0022). Controls is the only user: a page per device.
   */
  subtabs?(railIndex: number): readonly string[]
  /** Rows for the selected rail entry, and its selected sub-tab. */
  rows(railIndex: number, subIndex: number): readonly MenuRow[]
  /** A region the panel leaves UNPAINTED so the world shows through — the
   *  character well on HOME. Fraction of the content column. */
  readonly well?: { x: number; y: number; w: number; h: number }
}

export interface HomeFacts {
  hp: number
  max: number
  ammo: { mag: number; size: number } | null
  peers: number | null
  fps: number
  /** Shared gold, already formatted. Null while guest or while Axe is down. */
  gold: string | null
}

/**
 * @param multiplayer False when the site has parked multiplayer (ADR 0053),
 *   which drops the Session row: `peers` is then null forever, so the row can
 *   only ever read "Solo" — a fact about a feature that is not there, printed
 *   at the top of the menu every time it opens. Injected rather than read,
 *   because the flag is the SITE's (site/config.ts MULTIPLAYER) and content
 *   must not reach into the site (P2) — the route `maxPlayers` already takes.
 */
export function homeTab(facts: () => HomeFacts, multiplayer: () => boolean = () => true): TabModel {
  return {
    id: 'home',
    label: 'Home',
    rail: [],
    // The left 44% is the character well: the panel paints nothing there, so
    // the dimmed world — and the pawn the camera has just turned to frame —
    // shows through it. A portrait drawn INTO the panel would be a second copy
    // of the character; this is the character.
    well: { x: 0, y: 0, w: 0.44, h: 1 },
    rows: () => {
      const f = facts()
      const out: MenuRow[] = [
        { kind: 'info', label: 'Condition', value: `${Math.ceil(f.hp)} / ${Math.round(f.max)}` },
        { kind: 'info', label: 'Magazine', value: f.ammo ? `${f.ammo.mag} / ${f.ammo.size}` : '—' },
      ]
      // Above Frame when there is a session to have at all.
      if (multiplayer()) {
        out.push({ kind: 'info', label: 'Session', value: f.peers === null ? 'Solo' : `${f.peers} online` })
      }
      out.push({ kind: 'info', label: 'Frame', value: `${f.fps.toFixed(0)} fps` })
      if (f.gold) out.push({ kind: 'info', label: 'Gold', value: f.gold })
      return out
    },
  }
}

export function emptyTab(id: string, label: string, note: string): TabModel {
  return {
    id,
    label,
    rail: [],
    rows: () => [{ kind: 'note', text: note }],
  }
}

/** The category at a rail index, clamped. */
const catAt = (cats: readonly Category[], i: number): Category | undefined =>
  cats[Math.max(0, Math.min(cats.length - 1, i))]

export function settingsTab(categories: () => readonly Category[]): TabModel {
  return {
    id: 'settings',
    label: 'Settings',
    get rail() {
      return categories().map((c) => c.label)
    },
    subtabs: (railIndex) => catAt(categories(), railIndex)?.pages?.map((p) => p.label) ?? [],
    rows: (railIndex, subIndex) => {
      const cat = catAt(categories(), railIndex)
      if (!cat) return []
      // A category with pages shows the selected one; one without shows its
      // groups. Clamped rather than trusted: the shell resets `subIndex` when
      // the rail moves, and a clamp here means a stale one is a wrong page
      // rather than an empty screen.
      const groups = cat.pages
        ? (cat.pages[Math.max(0, Math.min(cat.pages.length - 1, subIndex))]?.groups ?? [])
        : (cat.groups ?? [])
      if (groups.length === 0) return [{ kind: 'note', text: cat.empty ?? 'Nothing here yet.' }]
      const out: MenuRow[] = []
      for (const g of groups) {
        // A group header is drawn as a note row, which is also what makes it
        // unfocusable — navigation should step between things you can change,
        // not pause on every heading.
        if (groups.length > 1) out.push({ kind: 'note', text: g.label })
        for (const c of g.controls) out.push({ kind: 'control', control: c })
        // Actions last within their group: a row that DOES something sitting
        // among rows that hold a value invites pressing it while scanning.
        for (const a of g.actions ?? []) out.push({ kind: 'action', label: a.label, hint: a.hint?.(), run: a.run })
      }
      return out
    },
  }
}

