import { el } from '../shared/dom'
import type { Placement } from '../../../content/world/layout'

/**
 * THE INSPECTOR — one placement's numbers, editable.
 *
 * Its own file rather than a section of `main.ts`, and the reason is a bug
 * rather than a line count. These fields are built at module scope and mounted
 * by the `shell()` call, so while they lived in `main.ts` the declarations had
 * to sit ABOVE that call or the whole tool died at boot on a temporal dead
 * zone. That is `conventions.md`'s rule showing its teeth: a self-contained
 * subsystem inside a large file makes the file's own ORDER load-bearing, and
 * an order nothing enforces is an order somebody breaks.
 *
 * The contract is two callbacks, so this knows nothing about selection,
 * staging or the world: `commit` applies an edited placement, `say` reports a
 * refusal. `paint` is called every frame from the tool's loop.
 */

export interface Inspector {
  readonly node: HTMLElement
  /** Show a placement's values, or grey out with `undefined`. Every frame. */
  paint(p: Placement | undefined): void
}

export interface InspectorHooks {
  /** The placement being edited right now, or undefined. Read at the moment a
   *  field changes rather than captured, because the selection moves. */
  current(): Placement | undefined
  commit(next: Placement): void
  say(message: string): void
}

/** A field under its name, the sidebar's stacked idiom. Exported because the
 *  Population section wants the same shape, and two copies of a two-line
 *  factory is exactly how a look drifts. */
export const labelled = (label: string, node: HTMLElement): HTMLElement =>
  el('div', { class: 'wt-field' }, el('span', { class: 'label', text: label }), node)

export function inspector(hooks: InspectorHooks): Inspector {
  const posFields: HTMLInputElement[] = ['x', 'y', 'z'].map(() =>
    el('input', { class: 'wt-num', attrs: { type: 'number', step: '0.05' } }),
  )
  const yawField = el('input', { class: 'wt-num', attrs: { type: 'number', step: '15' } })
  const noteField = el('input', {
    class: 'wt-text',
    attrs: { type: 'text', placeholder: 'why is it here' },
  })
  /**
   * Spawn params as JSON, and the honesty about why.
   *
   * `SpawnParams` is `Record<string, unknown>` — untyped BY DESIGN, because it
   * crosses the wire as JSON and the engine transports it without knowing what
   * any key means. There is no schema to build a form from, so this does not
   * pretend there is one.
   *
   * What it does instead is refuse to write something the sim cannot read: a
   * malformed value paints `--threat` — the one use that token is reserved for,
   * and exactly this case — and the commit is dropped, rather than being
   * written into a file that then fails to parse.
   */
  const paramsField = el('textarea', {
    class: 'wt-json',
    attrs: { rows: '3', spellcheck: 'false' },
  })

  for (const [i, f] of posFields.entries()) {
    f.addEventListener('change', () => {
      const p = hooks.current()
      if (!p) return
      const pos = [...p.pos] as Placement['pos']
      pos[i] = Number(f.value)
      hooks.commit({ ...p, pos })
    })
  }

  yawField.addEventListener('change', () => {
    const p = hooks.current()
    if (!p) return
    // Degrees in the field, radians in the table: a level editor's rotations
    // are read and typed in degrees, and `layout.ts` stores what the spawn op
    // wants. One conversion, at the boundary where a human is.
    hooks.commit({ ...p, yaw: (Number(yawField.value) * Math.PI) / 180 })
  })

  noteField.addEventListener('change', () => {
    const p = hooks.current()
    if (!p) return
    hooks.commit({ ...p, note: noteField.value.trim() || undefined })
  })

  paramsField.addEventListener('change', () => {
    const p = hooks.current()
    if (!p) return
    const raw = paramsField.value.trim()
    if (raw === '') {
      paramsField.classList.remove('bad')
      hooks.commit({ ...p, params: undefined })
      return
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      // An ARRAY parses as JSON and is not a params object. Checked because
      // `typeof [] === 'object'` and the spawn op would carry it happily.
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('not an object')
      }
      paramsField.classList.remove('bad')
      hooks.commit({ ...p, params: parsed as Record<string, unknown> })
    } catch (e) {
      paramsField.classList.add('bad')
      hooks.say(`params: ${e instanceof Error ? e.message : 'not JSON'} — not applied`)
    }
  })

  const node = el(
    'div',
    { class: 'wt-inspect' },
    // Three coordinates on ONE line: they are one value in three parts, and
    // stacking them would read as three unrelated settings.
    el(
      'div',
      { class: 'wt-xyz' },
      ...posFields.map((f, i) =>
        el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'xyz'[i]! }), f),
      ),
    ),
    labelled('yaw°', yawField),
    labelled('note', noteField),
    labelled('params', paramsField),
  )

  const all = [...posFields, yawField, noteField, paramsField]

  return {
    node,
    paint(p) {
      for (const f of all) f.disabled = p === undefined
      if (!p) return
      // NEVER write the field the human is inside. This is called every frame,
      // so without the guard a repaint rewrites the digits under the caret
      // half way through typing them — and the value it writes back is the one
      // the caret was in the middle of replacing.
      const active = document.activeElement
      for (const [i, f] of posFields.entries()) if (f !== active) f.value = String(p.pos[i])
      if (yawField !== active) {
        yawField.value = String(Math.round((((p.yaw ?? 0) * 180) / Math.PI) * 10) / 10)
      }
      if (noteField !== active) noteField.value = p.note ?? ''
      if (paramsField !== active) paramsField.value = p.params ? JSON.stringify(p.params) : ''
    },
  }
}
