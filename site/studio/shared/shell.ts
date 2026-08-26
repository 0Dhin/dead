import { $, el, type Child } from './dom'
import { crumb, hint } from './chrome'

/**
 * THE SHELL — where a tool's controls live, decided once for all three.
 *
 * Every tool used to call `chrome(...rows)` and get a bar across the bottom of
 * the viewport: three stacked toolbars, flat, ungrouped, growing a row every
 * time something was added. The model bench had two rows of toggles before you
 * counted its readout, and nothing in any of them said which controls belonged
 * together.
 *
 * This replaces the bar with two regions, and ONE RULE decides which a control
 * goes in:
 *
 *   **The deck is for what needs the WIDTH OF THE SCREEN. Everything else is
 *   in the sidebar.**
 *
 * In practice the deck holds exactly one thing — the scrubber — because a
 * timeline is the only control here whose usefulness scales with how wide it
 * is. Transport glyphs, speed, loop, every toggle and every readout are
 * sidebar. A tool with no timeline (the model bench) has no deck at all, and
 * its viewport runs to the bottom of the window.
 *
 * A tool declares its CONTENT; it never declares its layout. That is the whole
 * DRY claim, and it is what keeps three tools that look alike from drifting
 * into three tools that merely resemble each other.
 *
 * Nothing in `chrome.ts` changed to make this work. `button`, `pick`,
 * `filterField`, `readout`, `timeline`, `transport`, `tag` and `hint` are the
 * same factories they were — this is a re-layout, not a rewrite, and the
 * smallness of that diff is the point.
 */

// --------------------------------------------------------------------------
// Persistence — deliberately NOT the game's settings namespace
// --------------------------------------------------------------------------

/**
 * Where the sidebar's own shape is remembered.
 *
 * `studio.ui.*`, and never `schizo.setting.*`. The studio and the game are
 * served from ONE ORIGIN in dev, so they share `localStorage` — which is
 * exactly how the game's Avatars/Prims setting came to silently disable the
 * studio's `skin` button in a different tab, with the button still lit
 * (fixed in 16e984f). The bug is closed; the shape of it is not, and the only
 * defence is that a dev tool never writes into a key the game reads.
 *
 * Workspace shape lives here rather than in the URL on purpose. The URL is the
 * SUBJECT — which scenario, which tick, which layers — so that a reload after
 * a code edit lands you back where you were. Which accordions you happen to
 * have open is not part of that, and putting it there would make every link
 * you paste carry your furniture.
 */
const uiKey = (tool: string, k: string): string => `studio.ui.${tool}.${k}`

/** Both guarded: a sandboxed iframe throws on access rather than returning
 *  null, and a dev tool must not die because storage is unavailable. */
function readUi(tool: string, k: string): string | null {
  try {
    return localStorage.getItem(uiKey(tool, k))
  } catch {
    return null
  }
}
function writeUi(tool: string, k: string, v: string): void {
  try {
    localStorage.setItem(uiKey(tool, k), v)
  } catch {
    /* private mode, blocked storage — the tool still works, it just forgets */
  }
}

/**
 * Put children side by side inside a band that otherwise stacks.
 *
 * The sidebar's head is a COLUMN — picker, then filter, each on its own row —
 * because those are the two widest things in the panel. A short thing that
 * belongs to one of them (the clip viewer's shipped/edited tag) would take a
 * whole row to itself and read as a third control rather than an annotation.
 */
export const row = (...children: Child[]): HTMLElement =>
  el('div', { class: 'sb-row' }, ...children)

// --------------------------------------------------------------------------
// Sections
// --------------------------------------------------------------------------

export interface SectionSpec {
  /** Stable across renames of `title` — it is the persistence key. */
  id: string
  title: string
  /** Open on a first visit. Afterwards the reader's own choice wins. */
  open?: boolean
  body: Child[]
}

export interface Section {
  readonly node: HTMLElement
  readonly id: string
  open: boolean
  /**
   * A word on the header, shown whether the section is open or shut.
   *
   * The reason a shut section is allowed to exist: `Camera · three-quarter`
   * and `Checks · 1` still answer their question from the header, so closing
   * one costs nothing. Without this an accordion just hides information.
   *
   * `warn` paints it THREAT, which is the one use the token reserves and
   * exactly this case: a shut Checks section with two faults inside it has to
   * be able to say so from the header, or collapsing it hides a fault.
   */
  setBadge(text: string | null, warn?: boolean): void
}

function buildSection(tool: string, spec: SectionSpec): Section {
  const chev = el('span', { class: 'chev', text: '▾' })
  const badge = el('span', { class: 'badge' })
  const head = el(
    'button',
    { class: 'acc-head', attrs: { type: 'button', 'aria-expanded': 'true' } },
    chev,
    el('span', { class: 'acc-title', text: spec.title }),
    badge,
  )
  const body = el('div', { class: 'acc-body' }, ...spec.body)
  const node = el('section', { class: 'acc' }, head, body)

  // Stored choice wins over the tool's default; absent means use the default.
  const stored = readUi(tool, spec.id)
  let open = stored === null ? spec.open !== false : stored === '1'

  const paint = (): void => {
    node.classList.toggle('shut', !open)
    chev.textContent = open ? '▾' : '▸'
    head.setAttribute('aria-expanded', String(open))
  }
  paint()

  head.addEventListener('click', () => {
    open = !open
    paint()
    writeUi(tool, spec.id, open ? '1' : '0')
  })

  return {
    node,
    id: spec.id,
    get open() {
      return open
    },
    set open(v: boolean) {
      open = v
      paint()
      writeUi(tool, spec.id, v ? '1' : '0')
    },
    setBadge(text, warn = false) {
      // Written through `textContent` and a class rather than rebuilt, because
      // this is called from the frame loop on at least one tool.
      const next = text ?? ''
      if (badge.textContent !== next) badge.textContent = next
      badge.classList.toggle('on', next !== '')
      badge.classList.toggle('warn', warn && next !== '')
    },
  }
}

// --------------------------------------------------------------------------
// Tabs
// --------------------------------------------------------------------------

export interface TabSpec {
  id: string
  label: string
  sections: SectionSpec[]
  /**
   * This tab needs more than the panel's default width.
   *
   * One user, and it earns it: the get-up key editor is a grid of ~500 tunable
   * numbers that was a full-width drawer before this. At 268px its fields
   * shrink to about four characters, which is narrower than the values they
   * hold — moving it into the sidebar must not make editing it worse than it
   * was. The panel widens only while that tab is up, so the tool it shares a
   * sidebar with is not permanently paying for it.
   */
  wide?: boolean
}

/**
 * A tool's sections, split into sets you SWITCH BETWEEN rather than scroll
 * through.
 *
 * Used by exactly one tool, and that restraint is deliberate. Accordions
 * already cover clip and model completely; adding a second navigation model to
 * a panel that does not need one is what makes a sidebar feel heavy. The one
 * genuine case is the anim tool's key editor, which is not a section you
 * scroll past but a different MODE of work — editing tuning tables versus
 * watching a scenario — and which already lived behind a modal drawer.
 *
 * The trigger for a second use, so it stays a decision rather than a habit: a
 * tool needs tabs when its sections stop being a list you read down and become
 * two sets you switch between.
 */
export interface ShellSpec {
  /** `anim` | `clip` | `model`. The crumb's word, and the persistence prefix. */
  tool: string
  /** Identity and selection — the subject picker, the filter, a tag. Never
   *  collapses: it is how you change what you are looking at. */
  head: Child[]
  /** Flat sections. Mutually exclusive with `tabs`. */
  sections?: SectionSpec[]
  /** Tabbed sections. Mutually exclusive with `sections`. */
  tabs?: TabSpec[]
  /** Full-width, bottom, for the one control that wants the whole screen. */
  deck?: Child[]
  /** The keyboard legend, at the quiet end of the sidebar. */
  keys?: readonly string[]
}

export interface Shell {
  readonly sidebar: HTMLElement
  readonly deck: HTMLElement | null
  /** By `SectionSpec.id`, for a tool that sets badges from its frame loop. */
  section(id: string): Section | undefined
  /** Folded to a rail, so the frame is unobstructed. */
  folded: boolean
}

/** The key that folds the sidebar away. Free: `KEY_HINT` binds only space, the
 *  four arrows, Home and End, and `bindKeys` ignores everything else. */
const FOLD_KEY = '\\'

/**
 * Build the tool's shell and mount it.
 *
 * Called once per tool, at boot, exactly where `chrome()` used to be.
 */
export function shell(spec: ShellSpec): Shell {
  const app = $('app')
  const sections = new Map<string, Section>()

  const fold = el('button', {
    class: 'fold',
    text: '⟨',
    title: `Fold the sidebar away (${FOLD_KEY})`,
    attrs: { type: 'button', 'aria-label': 'Fold the sidebar' },
  })

  const headNode = el(
    'div',
    { class: 'sb-head' },
    el('div', { class: 'sb-crumb' }, crumb(spec.tool), fold),
    ...spec.head,
  )

  const bodyNode = el('div', { class: 'sb-body' })
  const tabsNode = el('div', { class: 'sb-tabs', attrs: { role: 'tablist' } })
  // Created before the tab wiring below, which toggles a class on it.
  const sidebar = el('aside', { class: 'sidebar' })

  const mount = (specs: SectionSpec[]): HTMLElement => {
    const group = el('div', { class: 'sb-group' })
    for (const s of specs) {
      const built = buildSection(spec.tool, s)
      sections.set(s.id, built)
      group.append(built.node)
    }
    return group
  }

  if (spec.tabs && spec.tabs.length > 0) {
    const panels = new Map<string, HTMLElement>()
    const buttons = new Map<string, HTMLElement>()
    const stored = readUi(spec.tool, 'tab')
    let active = spec.tabs.some((t) => t.id === stored) ? stored! : spec.tabs[0]!.id

    const show = (id: string): void => {
      active = id
      sidebar.classList.toggle('wide', spec.tabs!.find((t) => t.id === id)?.wide === true)
      for (const [tid, panel] of panels) panel.classList.toggle('on', tid === id)
      for (const [tid, b] of buttons) {
        b.classList.toggle('on', tid === id)
        b.setAttribute('aria-selected', String(tid === id))
      }
      writeUi(spec.tool, 'tab', id)
    }

    for (const t of spec.tabs) {
      const panel = mount(t.sections)
      panel.classList.add('sb-panel')
      panels.set(t.id, panel)
      bodyNode.append(panel)
      const b = el('button', {
        class: 'sb-tab',
        text: t.label,
        attrs: { type: 'button', role: 'tab', 'aria-selected': 'false' },
      })
      b.addEventListener('click', () => show(t.id))
      buttons.set(t.id, b)
      tabsNode.append(b)
    }
    show(active)
  } else {
    bodyNode.append(mount(spec.sections ?? []))
  }

  const footNode =
    spec.keys && spec.keys.length > 0 ? el('div', { class: 'sb-foot' }, hint(...spec.keys)) : null

  sidebar.append(headNode)
  if (spec.tabs && spec.tabs.length > 0) sidebar.append(tabsNode)
  sidebar.append(bodyNode)
  if (footNode) sidebar.append(footNode)
  app.append(sidebar)

  const deck = spec.deck && spec.deck.length > 0 ? el('div', { class: 'deck' }, ...spec.deck) : null
  if (deck) {
    app.append(deck)
    // The one thing the deck's existence changes elsewhere: a tool WITH a deck
    // must not let the sidebar run under it.
    document.body.classList.add('has-deck')
  }

  let folded = readUi(spec.tool, 'folded') === '1'
  const paintFold = (): void => {
    sidebar.classList.toggle('folded', folded)
    fold.textContent = folded ? '⟩' : '⟨'
    fold.title = folded ? `Show the sidebar (${FOLD_KEY})` : `Fold the sidebar away (${FOLD_KEY})`
  }
  const setFolded = (v: boolean): void => {
    folded = v
    paintFold()
    writeUi(spec.tool, 'folded', v ? '1' : '0')
  }
  paintFold()
  fold.addEventListener('click', () => setFolded(!folded))

  // Bound here rather than in `bindKeys`, because folding is a property of the
  // SHELL and `bindKeys` is bound against the `Player` contract — a tool with
  // no shell (there are none today, but the contract allows it) should not
  // acquire a key for a panel it does not have.
  addEventListener('keydown', (e) => {
    if (e.key !== FOLD_KEY || e.metaKey || e.ctrlKey || e.altKey) return
    const focused = document.activeElement
    // Same typing guard `bindKeys` uses, and for the same reason: inside a
    // filter field a backslash is a backslash.
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) return
    setFolded(!folded)
    e.preventDefault()
  })

  return {
    sidebar,
    deck,
    section: (id) => sections.get(id),
    get folded() {
      return folded
    },
    set folded(v: boolean) {
      setFolded(v)
    },
  }
}
