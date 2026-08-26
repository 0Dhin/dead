import { $, el, fill, type Child } from './dom'

/**
 * THE STUDIO'S CHROME — every widget the tools share, built once (ADR 0055).
 *
 * Before this file, play/pause/step/scrub/speed/loop, the `.on` toggle idiom
 * and the keyboard map were written twice, once per tool, and had already
 * drifted: the clip viewer bound ↑/↓ and guarded against typing in its filter,
 * the anim editor bound Home/End, and neither had the other's. Two tools whose
 * whole job is scrubbing, disagreeing about what the keys do.
 *
 * The altitude to hold: these are FACTORIES — small functions returning DOM,
 * plus a handful of methods where a widget genuinely owns state a caller
 * cannot see (a timeline's pixel→position mapping, a pick's option list). If
 * one starts wanting a lifecycle, a diff or a store, it is trying to become a
 * framework, which ADR 0055 says the studio does not get.
 *
 * Everything visual lives in `theme.css`. Nothing here sets a colour, a size
 * or a font — `studio-theme.test.ts` fails the moment something does.
 */

// --------------------------------------------------------------------------
// The one contract
// --------------------------------------------------------------------------

/**
 * What the chrome can drive.
 *
 * The tools drive genuinely different things and that difference stays: the
 * anim editor advances a SIM TICK by reset-and-replay through a physics world,
 * the clip viewer advances a normalised time through a table with no sim under
 * it, and the model bench has no timeline at all — it implements this only to
 * inherit ↑/↓ subject stepping. What they share is this, and because the
 * keyboard is bound against it rather than against any one tool, they cannot
 * drift apart again.
 *
 * `pos` and `length` are in the tool's OWN unit (ticks here, frames there).
 * The timeline only ever computes `pos / length`, so it does not need to know
 * which, and a widget that asked would be a widget with an opinion about its
 * consumer.
 */
export interface Player {
  /** Read-only through this interface: the chrome asks, it never sets. Play
   *  state is changed via `toggle`/`pause`, which is what the keyboard and the
   *  transport both use. */
  readonly playing: boolean
  /** Play if paused, pause if playing. */
  toggle(): void
  pause(): void
  /** One unit forward or back. Pauses first — stepping while playing is a
   *  race between the step and the next frame. */
  step(d: 1 | -1): void
  /** Absolute, clamped by the implementation. */
  seek(pos: number): void
  readonly pos: number
  readonly length: number
  speed: number
  loop: boolean
  /** ↑/↓ — the next or previous SUBJECT: a scenario in one tool, a clip in
   *  the other. Optional: a tool with one subject has nothing to step. */
  subject?(d: 1 | -1): void
}

// --------------------------------------------------------------------------
// Buttons
// --------------------------------------------------------------------------

export interface ButtonOptions {
  title?: string
  /** Renders in an equal-width cell, so a row of transport glyphs reads as
   *  one instrument rather than five separate buttons. */
  glyph?: boolean
  /** Makes it a latch. The handler receives the NEW state. */
  toggle?: boolean
  /** Initial latch state. */
  on?: boolean
}

export interface Button {
  readonly node: HTMLButtonElement
  /** The latch state, or false for a plain button. Setting it repaints
   *  without firing the handler — for a tool syncing a button to state that
   *  changed elsewhere (a timeline wrapping, a scenario reloading). */
  on: boolean
  label: string
}

export function button(label: string, onClick: (on: boolean) => void, opts: ButtonOptions = {}): Button {
  const node = el('button', {
    text: label,
    title: opts.title,
    class: opts.glyph === true ? 'glyph' : '',
    // A glyph button's accessible name would otherwise be computed from its
    // text, so a screen reader announces "|◀◀" rather than "Go to start".
    // Word buttons already name themselves.
    attrs: opts.glyph === true && opts.title !== undefined ? { 'aria-label': opts.title } : {},
  })
  let latched = opts.on ?? false
  const paint = (): void => {
    node.classList.toggle('on', opts.toggle === true && latched)
  }
  paint()
  node.addEventListener('click', () => {
    if (opts.toggle === true) latched = !latched
    paint()
    onClick(latched)
  })
  return {
    node,
    get on() {
      return latched
    },
    set on(v: boolean) {
      latched = v
      paint()
    },
    get label() {
      return node.textContent ?? ''
    },
    set label(v: string) {
      node.textContent = v
    },
  }
}

// --------------------------------------------------------------------------
// Picks — a grouped <select>
// --------------------------------------------------------------------------

/** One selectable thing. `group` is the optgroup label; entries sharing a
 *  group must be adjacent, which is how both tools already order their data. */
export interface PickItem {
  value: string
  label: string
  group?: string
}

export interface PickOptions {
  /** THE SUBJECT — which scenario, which clip. Renders at name size, because
   *  it is the reason the tool is open and everything else in the bar is a
   *  way of looking at it. At most one per tool. */
  subject?: boolean
}

export interface Pick {
  /** The `.field` wrapper, not the `<select>` — the underline and the caret
   *  belong to it. Put this in a toolbar. */
  readonly node: HTMLElement
  /**
   * Replace the whole list, keeping the current value selected if it survives
   * and falling back to the first if it does not. Returns what is selected
   * afterward.
   *
   * It does NOT fire `onChange`: filling a list is not a human choosing from
   * it, and a `set` that fired would make the anim editor load its first
   * scenario twice at boot — two `Transport.load` calls in flight, both
   * disposing the same wasm world, which is the double-free `transport.ts`
   * documents. The caller reads the return value and acts on it once.
   */
  set(items: readonly PickItem[]): string
  value: string
  /** The values currently listed, in order. */
  readonly values: readonly string[]
  /**
   * The value `d` places after `from` in the list AS SHOWN, wrapping — so ↑/↓
   * steps a filtered list as filtered. `undefined` if the list is empty.
   *
   * Here rather than in each tool because both wrote the identical modular
   * wrap and both got the same edge wrong: when `from` is not in the list at
   * all (the filter just dropped it) `indexOf` returns −1, and −1 + −1 wraps
   * to the LAST entry rather than the first. It is one line either way; it is
   * one line in one place now.
   */
  step(from: string, d: 1 | -1): string | undefined
}

export function pick(title: string, onChange: (value: string) => void, opts: PickOptions = {}): Pick {
  const select = el('select', { title })
  const node = el('div', { class: opts.subject === true ? 'field select subject' : 'field select' }, select)
  let listed: string[] = []
  select.addEventListener('change', () => onChange(select.value))
  return {
    node,
    set(items) {
      const was = select.value
      let group = ''
      let og: HTMLOptGroupElement | null = null
      fill(select)
      for (const it of items) {
        const option = el('option', { text: it.label, attrs: { value: it.value } })
        if (it.group !== undefined && it.group !== group) {
          group = it.group
          og = el('optgroup', { attrs: { label: group } })
          select.append(og)
        }
        ;(it.group !== undefined && og !== null ? og : select).append(option)
      }
      listed = items.map((i) => i.value)
      if (listed.includes(was)) select.value = was
      else if (listed.length > 0) select.value = listed[0]!
      return select.value
    },
    get value() {
      return select.value
    },
    set value(v: string) {
      select.value = v
    },
    get values() {
      return listed
    },
    step(from, d) {
      // A one-item list steps to itself, and both tools act on whatever comes
      // back — the anim editor by rebuilding a physics world, the clip viewer
      // by resetting to frame 0. Filter to a single match, scrub to tick 300,
      // press ↓, and you were back at 0 for no reason you asked for.
      if (listed.length < 2) return undefined
      const i = listed.indexOf(from)
      // Not in the list at all (the filter just dropped it): start from the
      // near end rather than wrapping off it. `indexOf` returns −1, and
      // −1 + −1 lands two short of the end.
      if (i < 0) return listed[d === 1 ? 0 : listed.length - 1]
      return listed[(i + d + listed.length) % listed.length]
    },
  }
}

export interface Filter {
  /** The `.field` wrapper. */
  readonly node: HTMLElement
  value: string
}

/** A free-text narrowing field. Named rather than typed `search` because the
 *  browser's own clear affordance on a search input is chrome we do not own. */
export function filterField(placeholder: string, onInput: (value: string) => void): Filter {
  const input = el('input', {
    title: 'Narrow the list by name',
    attrs: { type: 'text', placeholder, spellcheck: 'false' },
  })
  const node = el('div', { class: 'field filter' }, input)
  input.addEventListener('input', () => onInput(input.value.trim().toLowerCase()))
  return {
    node,
    get value() {
      return input.value
    },
    set value(v: string) {
      input.value = v
    },
  }
}

// --------------------------------------------------------------------------
// The timeline
// --------------------------------------------------------------------------

/** Percent of bar width below which a playhead move is invisible. A 4000 px
 *  bar is 0.025 % per pixel, so this is comfortably sub-pixel. */
const REPAINT_EPSILON = 0.01

/** A named moment worth jumping to — a scenario's own table of contents. */
export interface Beat {
  pos: number
  label: string
}

export interface Timeline {
  readonly node: HTMLElement
  /** Move the playhead. Called every frame, so it does the cheap thing and
   *  only touches the DOM when the rounded position actually changed. */
  draw(pos: number, length: number): void
  beats(beats: readonly Beat[], length: number): void
}

/**
 * The scrub bar.
 *
 * Divs rather than `<input type=range>`, and the reason is the beats: a range
 * input cannot carry marks inside its own track, so the old tools drew a
 * second absolutely-positioned layer on top of one and hoped the two agreed
 * about where the ends were. They did not quite — a range thumb is inset by
 * half its width at both ends, and the beat layer was not.
 *
 * Seeks are NOT throttled here, and the reason is NOT that something else
 * coalesces them — an earlier version of this comment claimed `Transport.seek`
 * did, and that is false in the case that matters. Its queue only absorbs a
 * request that arrives while a replay is genuinely in flight, and a replay
 * finishes inside its own microtask drain, so the next pointer event always
 * finds it idle. Dragging this bar costs one full reset-and-replay per pointer
 * event, exactly as it did before the rewrite.
 *
 * It is left that way because scrubbing is the one gesture whose whole value
 * is that the frame under your cursor is the frame you are looking at, and a
 * throttle here is felt immediately. Where the same cost is NOT worth paying —
 * the key editor's sweep, which is not asking to see every intermediate tick —
 * the caller coalesces to one seek per rendered frame (`anim/main.ts`).
 */
export function timeline(onSeek: (pos: number) => void): Timeline {
  const track = el('div', { class: 'track' })
  const fillBar = el('div', { class: 'fill' })
  const head = el('div', { class: 'head' })
  const beatLayer = el('div', { class: 'beats' })
  const node = el(
    'div',
    {
      class: 'timeline',
      // ADR 0055 keeps the studio in DOM for "inspectable, selectable"
      // controls, and this was the one that did not get the benefit: a plain
      // div, reachable only by pointer, scrubbable only via the global arrow
      // keys — which are themselves unavailable while the picker has focus.
      attrs: { role: 'slider', tabindex: '0', 'aria-label': 'Timeline', 'aria-valuemin': '0' },
    },
    track,
    fillBar,
    beatLayer,
    head,
  )

  let length = 1
  let dragging = false

  /** Pointer x → position, clamped. */
  const at = (clientX: number): number => {
    const box = node.getBoundingClientRect()
    const frac = box.width > 0 ? (clientX - box.left) / box.width : 0
    return Math.round(Math.max(0, Math.min(1, frac)) * length)
  }

  node.addEventListener('pointerdown', (e) => {
    // Primary button only. Right-clicking the bar to reach a context menu
    // used to pause playback and seek to wherever the cursor was first.
    if (e.button !== 0) return
    // A click on a beat is a jump to that beat, not a seek to the pixel the
    // label happens to start at.
    if (e.target !== node && (e.target as HTMLElement).closest('.beat') !== null) return
    dragging = true
    node.setPointerCapture(e.pointerId)
    onSeek(at(e.clientX))
  })
  node.addEventListener('pointermove', (e) => {
    if (dragging) onSeek(at(e.clientX))
  })
  const release = (e: PointerEvent): void => {
    if (!dragging) return
    dragging = false
    if (node.hasPointerCapture(e.pointerId)) node.releasePointerCapture(e.pointerId)
  }
  node.addEventListener('pointerup', release)
  node.addEventListener('pointercancel', release)

  let painted = -1
  return {
    node,
    draw(pos, len) {
      length = Math.max(1, len)
      const pct = (Math.max(0, Math.min(length, pos)) / length) * 100
      // Below this the playhead would not move a pixel on any plausible bar
      // width, so the DOM write is pure cost — and this runs every frame.
      if (Math.abs(pct - painted) < REPAINT_EPSILON) return
      painted = pct
      head.style.left = `${pct}%`
      fillBar.style.width = `${pct}%`
      node.setAttribute('aria-valuemax', String(length))
      node.setAttribute('aria-valuenow', String(Math.round(pos)))
    },
    beats(list, len) {
      length = Math.max(1, len)
      const sorted = [...list].sort((a, b) => a.pos - b.pos)
      fill(
        beatLayer,
        ...sorted.map((b, i) => {
          const mark = el(
            'div',
            { class: 'beat', title: `${b.label} (${b.pos})`, attrs: { role: 'button', tabindex: '0' } },
            el('span', { text: b.label }),
          )
          const left = (b.pos / length) * 100
          mark.style.left = `${left}%`
          // Budget each label the room up to the NEXT beat, so ten named beats
          // on one bar truncate instead of overprinting each other. The last
          // one gets the rest of the bar. Hovering lifts the clip (theme.css)
          // — the full name is one pointer away, and the title carries it too.
          const next = sorted[i + 1]
          const gap = (next !== undefined ? (next.pos / length) * 100 : 100) - left
          mark.style.maxWidth = `${gap}%`
          const jump = (): void => onSeek(b.pos)
          mark.addEventListener('click', jump)
          mark.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return
            e.preventDefault()
            // Without this the window binding sees the same Space and toggles
            // playback, so keyboard-jumping to a beat also started the
            // timeline running. A beat is neither an input nor a select, so
            // `bindKeys`' own guards do not cover it.
            e.stopPropagation()
            jump()
          })
          return mark
        }),
      )
    },
  }
}

// --------------------------------------------------------------------------
// The transport cluster
// --------------------------------------------------------------------------

/**
 * The transport glyphs, built ONLY from Geometric Shapes and an ASCII bar.
 *
 * The obvious characters for this — ⏮ U+23EE, ⏸ U+23F8, ⏭ U+23ED — carry
 * `Emoji_Presentation=Yes`, so a browser draws them from a colour emoji font
 * by default. They came out BRIGHT ORANGE, on a UI whose entire argument is
 * that the only saturated thing on screen is the thing trying to kill you.
 * Neither U+FE0E (the text-presentation selector) nor `font-variant-emoji:
 * text` moved Chrome on Linux off Noto Color Emoji — both are in place as
 * belt and braces, but the fix that actually works is not to use a character
 * that has a colour form at all.
 *
 * ◀ and ▶ (U+25C0 / U+25B6) default to text, ▮ (U+25AE) has no emoji form,
 * and the bars are ASCII. Nothing here can be drawn in colour.
 *
 * The BAR COUNT is what tells the two jobs apart, which the first cut got
 * wrong: `▶|` for step and `▶▶|` for jump-to-end sat next to each other and
 * merged into one shape. Now a single arrow against a bar is one frame
 * (`|◀`, `▶|`) and a doubled one is the whole way (`|◀◀`, `▶▶|`) — the
 * editing-suite convention — which leaves PLAY as the only bare arrow on the
 * row, and it is the one drawn at full ink.
 */
const TEXT = '\uFE0E'
const GLYPH = {
  first: `|◀◀${TEXT}`,
  prev: `|◀${TEXT}`,
  play: `▶${TEXT}`,
  pause: '▮▮',
  next: `▶${TEXT}|`,
  last: `▶▶${TEXT}|`,
} as const

/** Playback speeds, slowest useful to real time. ⅒× is what a 9-frame hit
 *  react needs to be readable at all. */
const SPEEDS: readonly [string, number][] = [
  ['1×', 1],
  ['½×', 0.5],
  ['¼×', 0.25],
  ['⅒×', 0.1],
]

export interface TransportCluster {
  /** The glyph run and its speed/loop controls, as ONE tight group — a
   *  transport is an instrument, not five neighbouring buttons. */
  readonly node: HTMLElement
  /** Sync the play glyph to the player — called every frame, because a
   *  timeline that stops at its end pauses without anybody clicking. */
  sync(): void
}

/**
 * ⏮ ◀ ▶ ▶| ⏭ plus speed and loop, wired to a `Player`.
 *
 * Both tools get the identical five, which is the point of a shared chrome —
 * the clip viewer used to omit the two jump buttons for no reason its user
 * could see, while Home and End did the job from the keyboard anyway.
 */
export function transport(player: Player): TransportCluster {
  const nodes: HTMLElement[] = [
    button(GLYPH.first, () => player.seek(0), { title: 'Go to start (Home)', glyph: true }).node,
    button(GLYPH.prev, () => player.step(-1), { title: 'Step back (←)', glyph: true }).node,
  ]

  const play = button(GLYPH.play, () => player.toggle(), { title: 'Play / pause (Space)', glyph: true })
  // The one you reach for without looking, so it is the one at full ink.
  play.node.classList.add('primary')
  nodes.push(play.node)

  nodes.push(button(GLYPH.next, () => player.step(1), { title: 'Step forward (→)', glyph: true }).node)
  nodes.push(
    button(GLYPH.last, () => player.seek(player.length), { title: 'Go to end (End)', glyph: true }).node,
  )

  const speed = pick('Playback speed', (v) => {
    player.speed = Number(v)
  })
  speed.node.classList.add('compact')
  speed.set(SPEEDS.map(([label, v]) => ({ value: String(v), label })))
  speed.value = String(player.speed)
  nodes.push(speed.node)

  const loop = button(
    'loop',
    (on) => {
      player.loop = on
    },
    { title: 'Loop the timeline', toggle: true, on: player.loop },
  )
  nodes.push(loop.node)

  let was: boolean | null = null
  return {
    node: el('div', { class: 'cluster' }, ...nodes),
    sync() {
      if (player.playing === was) return
      was = player.playing
      play.label = player.playing ? GLYPH.pause : GLYPH.play
    },
  }
}

// --------------------------------------------------------------------------
// Readout
// --------------------------------------------------------------------------

/**
 * One instrument: a tracked-caps label over a mono value.
 *
 * This replaces `bits.join('<span class="sep"></span>')`, which both tools
 * built by hand and which put every field's name and value on one line at the
 * same rank — so a reader scanning for `up` had to read the values to find the
 * labels. Label over value is the game's own HUD idiom, and it lets proximity
 * do the grouping instead of a separator.
 */
export interface Field {
  label: string
  value: string
  /** Renders in THREAT. For a value that means something is WRONG — a joint
   *  past its cone — never merely for emphasis. */
  warn?: boolean
}

export interface Readout {
  readonly node: HTMLElement
  /** Called every frame. Skips the DOM write when nothing visible changed,
   *  which matters at 60 Hz over a dozen fields. */
  draw(fields: readonly Field[]): void
}

export function readout(): Readout {
  const node = el('div', { class: 'readout' })
  let painted = ''
  return {
    node,
    draw(fields) {
      const key = fields.map((f) => `${f.label} ${f.value} ${f.warn === true ? 1 : 0}`).join('')
      if (key === painted) return
      painted = key
      fill(
        node,
        ...fields.map((f) =>
          el(
            'div',
            { class: 'instrument' },
            el('span', { class: 'label', text: f.label }),
            el('span', { class: f.warn === true ? 'value warn' : 'value', text: f.value }),
          ),
        ),
      )
    },
  }
}

// --------------------------------------------------------------------------
// Assembly
// --------------------------------------------------------------------------

/** Pushes everything after it to the far end of the bar. */
export const spacer = (): HTMLElement => el('div', { class: 'spacer' })

/**
 * Where you are, and the way back.
 *
 * A breadcrumb rather than a back arrow: `◀ studio` said how to leave without
 * ever saying what you had arrived at, so the bar named the exit and not the
 * room. `STUDIO ▸ ANIM` does both in the same width.
 */
export const crumb = (here: string): HTMLElement =>
  el(
    'div',
    { class: 'crumb' },
    el('a', { text: 'studio', title: 'Back to the studio', attrs: { href: '/studio/' } }),
    el('span', { class: 'tick', text: '▸' }),
    el('span', { class: 'here', text: here }),
  )

/** A row of controls inside the chrome. */
export const toolbar = (...children: Child[]): HTMLElement => el('div', { class: 'toolbar' }, ...children)

/**
 * The keyboard legend, at the quiet end of a row.
 *
 * Keys only. It used to lead with a sentence about dragging to orbit and
 * wheeling to zoom, set at the same weight as the controls it sat beside —
 * which is a lot of permanent furniture to explain the two gestures every 3D
 * view on earth already uses.
 */
export function hint(...keys: string[]): HTMLElement {
  return el('div', { class: 'hint' }, ...keys.map((k) => el('kbd', { text: k })))
}

export interface Tag {
  readonly node: HTMLElement
  /** In force, or not. Ink and weight, never a hue. */
  on: boolean
  label: string
}

/**
 * A one-word state beside a name.
 *
 * Returns an object rather than a raw element, because its caller changes it —
 * and while this returned an element, `clip/main.ts` re-implemented the whole
 * body on every selection, class-name strings included. A factory whose output
 * you have to rebuild by hand is not a factory. The rule the rest of this file
 * follows: anything with state returns `{ node, ...accessors }`.
 */
export function tag(label: string, on = false): Tag {
  const node = el('span', { class: on ? 'tag on' : 'tag', text: label })
  let latched = on
  return {
    node,
    get on() {
      return latched
    },
    set on(v: boolean) {
      latched = v
      node.classList.toggle('on', v)
    },
    get label() {
      return node.textContent ?? ''
    },
    set label(v: string) {
      node.textContent = v
    },
  }
}

/**
 * The bar every tool docks at the bottom of the viewport, mounted into the
 * page. Rows are toolbars, the readout, a timeline row — whatever the tool
 * passes, in order.
 */
export function chrome(...rows: Child[]): HTMLElement {
  const node = el('div', { class: 'chrome' }, ...rows)
  $('app').append(node)
  return node
}

// --------------------------------------------------------------------------
// The keyboard — bound ONCE, against the contract
// --------------------------------------------------------------------------

/**
 * The studio's keys. Every tool gets all of them; a tool whose `Player` has no
 * `subject` simply has ↑/↓ do nothing.
 *
 * The typing guard is the part that was in one tool and not the other: with a
 * filter field focused, space is a space and ← is a cursor, not a transport
 * command. Checking the focused element rather than the event target covers
 * the case where a key repeat arrives after focus moved.
 */
export function bindKeys(player: Player): void {
  addEventListener('keydown', (e) => {
    const focused = document.activeElement
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) return
    // A focused select owns ALL FOUR arrows, not just its own axis. Splitting
    // them meant ↑/↓ changed the scenario while ←/→ stepped the transport, so
    // one widget answered two different owners depending on which way you
    // pressed.
    if (focused instanceof HTMLSelectElement && e.key.startsWith('Arrow')) return
    if (e.metaKey || e.ctrlKey || e.altKey) return

    switch (e.key) {
      case ' ':
        player.toggle()
        break
      case 'ArrowLeft':
        player.step(-1)
        break
      case 'ArrowRight':
        player.step(1)
        break
      case 'ArrowUp':
        player.subject?.(-1)
        break
      case 'ArrowDown':
        player.subject?.(1)
        break
      case 'Home':
        player.pause()
        player.seek(0)
        break
      case 'End':
        player.pause()
        player.seek(player.length)
        break
      default:
        return
    }
    e.preventDefault()
  })
}

/**
 * The legend for `bindKeys`, listing every key it actually binds.
 *
 * The comment here used to claim the two could not drift, while omitting Home
 * and End — false on the commit that wrote it, which is the shape of rule-rot
 * CLAUDE.md warns about. There is no mechanism forcing these to agree; what
 * there is, is one list and one binder in one file, twenty lines apart.
 */
export const KEY_HINT = ['space', '←', '→', '↑', '↓', 'home', 'end'] as const
