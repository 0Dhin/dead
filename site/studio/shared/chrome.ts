import { $, el, fill, type Child } from './dom'

/**
 * THE STUDIO'S CHROME — every widget both tools use, built once (ADR 0055).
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
 * The two tools scrub genuinely different things and that difference stays:
 * the anim editor advances a SIM TICK by reset-and-replay through a physics
 * world, the clip viewer advances a normalised time through a table with no
 * sim under it at all. What they share is this — and because the keyboard is
 * bound against it rather than against either tool, they cannot drift apart
 * again.
 *
 * `pos` and `length` are in the tool's OWN unit (ticks here, frames there).
 * The timeline only ever computes `pos / length`, so it does not need to know
 * which, and a widget that asked would be a widget with an opinion about its
 * consumer.
 */
export interface Player {
  playing: boolean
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

export interface Pick {
  readonly node: HTMLSelectElement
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
  /** The values currently listed, in order — what ↑/↓ steps through, so a
   *  filtered list steps as filtered. */
  readonly values: readonly string[]
}

export function pick(title: string, onChange: (value: string) => void): Pick {
  const node = el('select', { title })
  let listed: string[] = []
  node.addEventListener('change', () => onChange(node.value))
  return {
    node,
    set(items) {
      const was = node.value
      let group = ''
      let og: HTMLOptGroupElement | null = null
      fill(node)
      for (const it of items) {
        const option = el('option', { text: it.label, attrs: { value: it.value } })
        if (it.group !== undefined && it.group !== group) {
          group = it.group
          og = el('optgroup', { attrs: { label: group } })
          node.append(og)
        }
        ;(it.group !== undefined && og !== null ? og : node).append(option)
      }
      listed = items.map((i) => i.value)
      if (listed.includes(was)) node.value = was
      else if (listed.length > 0) node.value = listed[0]!
      return node.value
    },
    get value() {
      return node.value
    },
    set value(v: string) {
      node.value = v
    },
    get values() {
      return listed
    },
  }
}

/** A free-text narrowing field. Named rather than typed `search` because the
 *  browser's own clear affordance on a search input is chrome we do not own. */
export function filterField(placeholder: string, onInput: (value: string) => void): HTMLInputElement {
  const node = el('input', {
    title: 'Narrow the list by name',
    attrs: { type: 'text', placeholder, spellcheck: 'false' },
  })
  node.addEventListener('input', () => onInput(node.value.trim().toLowerCase()))
  return node
}

// --------------------------------------------------------------------------
// The timeline
// --------------------------------------------------------------------------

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
 * Seeks are NOT debounced here. `Transport.seek` already coalesces them
 * (a drag costs one replay, not one per pointer event), and a widget that
 * debounced on top would add lag to a tool whose whole job is scrubbing.
 */
export function timeline(onSeek: (pos: number) => void): Timeline {
  const track = el('div', { class: 'track' })
  const fillBar = el('div', { class: 'fill' })
  const head = el('div', { class: 'head' })
  const beatLayer = el('div', { class: 'beats' })
  const node = el('div', { class: 'timeline' }, track, fillBar, beatLayer, head)

  let length = 1
  let dragging = false

  /** Pointer x → position, clamped. */
  const at = (clientX: number): number => {
    const box = node.getBoundingClientRect()
    const frac = box.width > 0 ? (clientX - box.left) / box.width : 0
    return Math.round(Math.max(0, Math.min(1, frac)) * length)
  }

  node.addEventListener('pointerdown', (e) => {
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
      if (Math.abs(pct - painted) < 0.01) return
      painted = pct
      head.style.left = `${pct}%`
      fillBar.style.width = `${pct}%`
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
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              jump()
            }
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
 */
const TEXT = '\uFE0E'
export const GLYPH = {
  first: `|◀◀${TEXT}`,
  prev: `◀${TEXT}`,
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
  readonly nodes: HTMLElement[]
  /** Sync the play glyph to the player — called every frame, because a
   *  timeline that stops at its end pauses without anybody clicking. */
  sync(): void
}

/**
 * ⏮ ◀ ▶ ▶| ⏭ plus speed and loop, wired to a `Player`.
 *
 * Returns loose nodes rather than a wrapping element so a tool can put a
 * separator or a tool-specific button inside the cluster.
 */
export function transport(player: Player, opts: { ends?: boolean } = {}): TransportCluster {
  const nodes: HTMLElement[] = []
  const ends = opts.ends ?? true

  if (ends) {
    nodes.push(
      button(GLYPH.first, () => player.seek(0), { title: 'Go to start (Home)', glyph: true }).node,
    )
  }
  nodes.push(button(GLYPH.prev, () => player.step(-1), { title: 'Step back (←)', glyph: true }).node)

  const play = button(GLYPH.play, () => player.toggle(), { title: 'Play / pause (Space)', glyph: true })
  nodes.push(play.node)

  nodes.push(button(GLYPH.next, () => player.step(1), { title: 'Step forward (→)', glyph: true }).node)
  if (ends) {
    nodes.push(
      button(GLYPH.last, () => player.seek(player.length), { title: 'Go to end (End)', glyph: true }).node,
    )
  }

  const speed = pick('Playback speed', (v) => {
    player.speed = Number(v)
  })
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
    nodes,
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

/** A vertical rule between clusters of controls. */
export const sep = (): HTMLElement => el('div', { class: 'sep' })

/** Pushes everything after it to the far end of the bar. */
export const spacer = (): HTMLElement => el('div', { class: 'spacer' })

/** The link home. Every tool has one, in the same place, saying the same
 *  thing — it was two different strings in two different corners. */
export const homeLink = (): HTMLElement =>
  el('a', { text: '◀ studio', title: 'Back to the studio', attrs: { href: '/studio/' } })

/** A row of controls inside the chrome. */
export const toolbar = (...children: Child[]): HTMLElement => el('div', { class: 'toolbar' }, ...children)

/** The keyboard legend that sits at the end of a toolbar. Takes key names and
 *  renders them as <kbd>, so a tool lists its keys rather than describing
 *  them in a sentence nobody reads. */
export function hint(text: string, ...keys: string[]): HTMLElement {
  return el(
    'div',
    { class: 'hint' },
    text,
    ...keys.map((k) => el('kbd', { text: k })),
  )
}

/** A one-word state beside a name. `on` marks the thing as in force — ink and
 *  weight, never a hue. */
export function tag(label: string, on = false): HTMLElement {
  return el('span', { class: on ? 'tag on' : 'tag', text: label })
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
    // A select owns its own arrow keys — stepping the transport while the
    // scenario picker has focus would fight the picker.
    if (focused instanceof HTMLSelectElement && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return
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

/** The legend that matches `bindKeys`, so the two cannot drift. */
export const KEY_HINT = ['space', '←', '→', '↑', '↓'] as const
