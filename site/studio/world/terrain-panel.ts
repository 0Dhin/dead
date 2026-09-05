import { el, fill } from '../shared/dom'
import { button } from '../shared/chrome'
import { labelled } from './inspect'
import { POOL_DEPTH_DEFAULT, type TerrainRecipe, type TerrainStamp } from '../../../content/terrain/kit'

/**
 * THE TERRAIN PANEL — the recipe's dials and its stamps, editable (ADR 0094).
 *
 * Its own file for the reason `inspect.ts` gives: fields built at module
 * scope and mounted by `shell()` have to exist before the call, and a panel
 * this size inside `main.ts` makes that file's order load-bearing.
 *
 * Two callbacks carry everything: `change` hands back a whole edited recipe
 * (the caller re-spawns the ground and records the undo), `selectStamp` moves
 * the stamp selection (the caller attaches the gizmo). The panel never touches
 * the world.
 */

export interface TerrainPanel {
  readonly node: HTMLElement
  /** Every frame. */
  paint(): void
}

export interface TerrainHooks {
  recipe(): TerrainRecipe
  stampSel(): number
  change(next: TerrainRecipe, what: string): void
  selectStamp(i: number): void
  addStamp(kind: TerrainStamp['kind']): void
  removeStamp(): void
  say(message: string): void
}

const numField = (step: string): HTMLInputElement =>
  el('input', { class: 'wt-num', attrs: { type: 'number', step } })

/** A dial's field: `get` reads it off a recipe, `set` writes a copy. */
interface DialSpec {
  label: string
  step: string
  get(r: TerrainRecipe): number
  set(r: TerrainRecipe, v: number): void
}

const DIAL_SPECS: DialSpec[] = [
  { label: 'seed', step: '1', get: (r) => r.seed, set: (r, v) => { r.seed = Math.round(v) } },
  { label: 'field y', step: '0.5', get: (r) => r.field.y, set: (r, v) => { r.field.y = v } },
  { label: 'field amp', step: '0.2', get: (r) => r.field.amp, set: (r, v) => { r.field.amp = v } },
  { label: 'field scale', step: '0.001', get: (r) => r.field.scale, set: (r, v) => { r.field.scale = v } },
  { label: 'hills', step: '0.5', get: (r) => r.field.hills, set: (r, v) => { r.field.hills = v } },
  { label: 'hill scale', step: '0.0005', get: (r) => r.field.hillScale, set: (r, v) => { r.field.hillScale = v } },
  { label: 'rim from', step: '4', get: (r) => r.rim.r0, set: (r, v) => { r.rim.r0 = v } },
  { label: 'rim to', step: '4', get: (r) => r.rim.r1, set: (r, v) => { r.rim.r1 = v } },
  { label: 'rim height', step: '2', get: (r) => r.rim.height, set: (r, v) => { r.rim.height = v } },
  { label: 'rim amp', step: '1', get: (r) => r.rim.amp, set: (r, v) => { r.rim.amp = v } },
  { label: 'rim scale', step: '0.0005', get: (r) => r.rim.scale, set: (r, v) => { r.rim.scale = v } },
  { label: 'rim climb', step: '0.02', get: (r) => r.rim.climb, set: (r, v) => { r.rim.climb = v } },
]

/** A structural copy: stamps are copied too, so an edit never reaches into
 *  the imported `TERRAIN`. */
export const cloneRecipe = (r: TerrainRecipe): TerrainRecipe => ({
  ...r,
  field: { ...r.field },
  rim: { ...r.rim },
  stamps: r.stamps.map((s) => ({ ...s })),
})

export function terrainPanel(hooks: TerrainHooks): TerrainPanel {
  const dialInputs = DIAL_SPECS.map((spec) => {
    const f = numField(spec.step)
    f.addEventListener('change', () => {
      const next = cloneRecipe(hooks.recipe())
      const v = Number(f.value)
      if (!Number.isFinite(v)) {
        hooks.say(`${spec.label}: not a number — not applied`)
        return
      }
      spec.set(next, v)
      hooks.change(next, spec.label)
    })
    return f
  })

  const stampList = el('div', { class: 'wt-list' })
  const kindPick = el(
    'select',
    { class: 'wt-num' },
    el('option', { text: 'flatten', attrs: { value: 'flatten' } }),
    el('option', { text: 'raise', attrs: { value: 'raise' } }),
    el('option', { text: 'pool', attrs: { value: 'pool' } }),
  )
  const shapePick = el('select', { class: 'wt-num' }, el('option', { text: 'box', attrs: { value: 'box' } }), el('option', { text: 'disc', attrs: { value: 'disc' } }))
  const xField = numField('1')
  const zField = numField('1')
  const rField = numField('1')
  const hxField = numField('1')
  const hzField = numField('1')
  const hField = numField('0.5')
  const depthField = numField('0.2')
  const wobbleField = numField('0.05')
  const skirtField = numField('1')
  const pavedBox = el('input', { attrs: { type: 'checkbox' } })
  const noteField = el('input', { class: 'wt-text', attrs: { type: 'text', placeholder: 'why is it here' } })

  const editStamp = (mutate: (s: TerrainStamp) => void, what: string): void => {
    const i = hooks.stampSel()
    const r = hooks.recipe()
    if (i < 0 || i >= r.stamps.length) return
    const next = cloneRecipe(r)
    mutate(next.stamps[i]!)
    hooks.change(next, what)
  }
  const numEdit = (f: HTMLInputElement, what: string, set: (s: TerrainStamp, v: number) => void): void => {
    f.addEventListener('change', () => {
      const v = Number(f.value)
      if (!Number.isFinite(v)) {
        hooks.say(`${what}: not a number — not applied`)
        return
      }
      editStamp((s) => set(s, v), `stamp ${what}`)
    })
  }
  kindPick.addEventListener('change', () => editStamp((s) => { s.kind = kindPick.value as TerrainStamp['kind'] }, 'stamp kind'))
  shapePick.addEventListener('change', () =>
    editStamp((s) => {
      s.shape = shapePick.value as TerrainStamp['shape']
      // Carry the size across the shape change, so a box becoming a disc keeps
      // roughly its footprint rather than collapsing to nothing.
      if (s.shape === 'disc') {
        s.r = s.r ?? Math.max(s.hx ?? 10, s.hz ?? 10)
        delete s.hx
        delete s.hz
      } else {
        s.hx = s.hx ?? s.r ?? 10
        s.hz = s.hz ?? s.r ?? 10
        delete s.r
      }
    }, 'stamp shape'),
  )
  numEdit(xField, 'x', (s, v) => { s.x = v })
  numEdit(zField, 'z', (s, v) => { s.z = v })
  numEdit(rField, 'radius', (s, v) => { s.r = Math.max(0, v) })
  numEdit(hxField, 'half x', (s, v) => { s.hx = Math.max(0, v) })
  numEdit(hzField, 'half z', (s, v) => { s.hz = Math.max(0, v) })
  numEdit(hField, 'height', (s, v) => { s.h = v })
  numEdit(depthField, 'depth', (s, v) => { s.depth = Math.max(0.2, v) })
  numEdit(wobbleField, 'wobble', (s, v) => { const c = Math.max(0, Math.min(0.6, v)); if (c > 0) s.wobble = c; else delete s.wobble })
  numEdit(skirtField, 'skirt', (s, v) => { s.skirt = Math.max(0, v) })
  pavedBox.addEventListener('change', () => editStamp((s) => { if (pavedBox.checked) s.paved = true; else delete s.paved }, 'stamp paved'))
  noteField.addEventListener('change', () => editStamp((s) => { const t = noteField.value.trim(); if (t) s.note = t; else delete s.note }, 'stamp note'))

  const addFlat = button('+ flatten', () => hooks.addStamp('flatten'), { title: 'A flat level at the view centre' })
  const addRaise = button('+ raise', () => hooks.addStamp('raise'), { title: 'A lift at the view centre' })
  const addPool = button('+ pool', () => hooks.addStamp('pool'), { title: 'A basin dug at the view centre and filled to a level (ADR 0105)' })
  const del = button('remove', () => hooks.removeStamp(), { title: 'Delete the selected stamp (X)' })

  const discRow = labelled('radius', rField)
  const depthRow = el('div', { class: 'wt-xyz' },
    el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'depth' }), depthField),
    el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'wobble' }), wobbleField),
  )
  const boxRow = el('div', { class: 'wt-xyz' },
    el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'hx' }), hxField),
    el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'hz' }), hzField),
  )

  const stampFields = el(
    'div',
    { class: 'wt-inspect' },
    el('div', { class: 'wt-xyz' },
      el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'kind' }), kindPick),
      el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'shape' }), shapePick),
    ),
    el('div', { class: 'wt-xyz' },
      el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'x' }), xField),
      el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'z' }), zField),
    ),
    discRow,
    boxRow,
    el('div', { class: 'wt-xyz' },
      el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'h' }), hField),
      el('label', { class: 'wt-axis' }, el('span', { class: 'label', text: 'skirt' }), skirtField),
    ),
    depthRow,
    labelled('paved', pavedBox),
    labelled('note', noteField),
  )

  const node = el(
    'div',
    { class: 'wt-terrain' },
    el('div', { class: 'wt-dials' }, ...DIAL_SPECS.map((spec, i) => labelled(spec.label, dialInputs[i]!))),
    el('div', { class: 'label', text: 'stamps' }),
    stampList,
    el('div', { class: 'wt-row' }, addFlat.node, addRaise.node, addPool.node, del.node),
    stampFields,
  )

  const stampInputs = [kindPick, shapePick, xField, zField, rField, hxField, hzField, hField, depthField, wobbleField, skirtField, pavedBox, noteField]
  let paintedList = ''

  return {
    node,
    paint() {
      const r = hooks.recipe()
      const sel = hooks.stampSel()
      const active = document.activeElement
      for (const [i, spec] of DIAL_SPECS.entries()) {
        const f = dialInputs[i]!
        if (f !== active) f.value = String(spec.get(r))
      }
      const key = r.stamps.map((s, i) => `${i === sel ? '*' : ''}${s.kind}${s.shape}${s.x},${s.z}`).join('|')
      if (key !== paintedList) {
        paintedList = key
        fill(
          stampList,
          ...r.stamps.map((s, i) =>
            (() => {
              const row = el(
                'button',
                { class: `wt-item${i === sel ? ' on' : ''}`, attrs: { type: 'button' } },
                el('span', { class: 'wt-def', text: `${s.kind} ${s.shape}` }),
                el('span', { class: 'wt-at', text: `${Math.round(s.x)} ${Math.round(s.z)}` }),
              )
              row.addEventListener('click', () => hooks.selectStamp(i))
              return row
            })(),
          ),
        )
      }
      const s = sel >= 0 ? r.stamps[sel] : undefined
      for (const f of stampInputs) (f as HTMLInputElement).disabled = s === undefined
      discRow.hidden = s?.shape !== 'disc'
      boxRow.hidden = s?.shape !== 'box'
      depthRow.hidden = s?.kind !== 'pool'
      if (!s) return
      if (kindPick !== active) kindPick.value = s.kind
      if (shapePick !== active) shapePick.value = s.shape
      if (xField !== active) xField.value = String(s.x)
      if (zField !== active) zField.value = String(s.z)
      if (rField !== active) rField.value = String(s.r ?? 0)
      if (hxField !== active) hxField.value = String(s.hx ?? 0)
      if (hzField !== active) hzField.value = String(s.hz ?? 0)
      if (hField !== active) hField.value = String(s.h)
      if (depthField !== active) depthField.value = String(s.depth ?? POOL_DEPTH_DEFAULT)
      if (wobbleField !== active) wobbleField.value = String(s.wobble ?? 0)
      if (skirtField !== active) skirtField.value = String(s.skirt)
      if (pavedBox !== active) pavedBox.checked = s.paved === true
      if (noteField !== active) noteField.value = s.note ?? ''
    },
  }
}
