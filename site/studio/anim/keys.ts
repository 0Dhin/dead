import { CLIPS, type GetupClip, type GetupKey } from '@schizo/body'
import { el, fill } from '../shared/dom'
import { button, pick } from '../shared/chrome'

/**
 * The KEY EDITOR — live numeric editing of a get-up clip, with the change
 * visible on the very next scrub.
 *
 * This closes the loop the studio was built to close. Until now the tool could
 * SHOW you that a pose was wrong; fixing it meant editing `getup.ts`, waiting
 * for a reload, and re-scrubbing to the same tick. ~500 authored numbers, one
 * round trip each.
 *
 * How the live half works: the sliders mutate the exported `CLIPS` objects in
 * place, and `sampleGetup` reads those same objects every tick — so a reset-
 * and-replay scrub picks the change up with no reload at all. That is a
 * DELIBERATE mutation of sim-domain data from a dev tool. It is safe only
 * because the studio is a single offline process with no peers to desync from,
 * and it is why the editor is not reachable from the game (nothing in the game
 * entry imports the studio, so it is not in the build).
 *
 * The write-back half is a COPY button rather than a file write. That is the
 * idiom this repo already uses — `npm run check` prints a new CONTENT stamp
 * and asks you to paste it — and it keeps the tool out of the business of
 * rewriting TypeScript it did not author. You tune live, copy the block, paste
 * it over the clip.
 */

/** The scalar fields worth a slider, with the range each is meaningful over. */
const FIELDS: readonly [keyof GetupKey & string, number, number][] = [
  ['root', 0, 1],
  ['rootUp', 0, 1.1],
  ['rootFwd', -0.6, 1.5],
  ['chestUp', 0, 0.7],
  ['chestFwd', -0.4, 0.6],
  ['upright', 0, 1],
  ['core', 0, 1],
  ['arms', 0, 1],
  ['legs', 0, 1],
  ['handL', 0, 1],
  ['handR', 0, 1],
  ['handFwd', 0, 1.5],
  ['handWide', 0, 0.6],
]

const NAMES = ['prone→knees', 'supine→seated', 'side→seated', 'knees→stand', 'seated→stand']

/**
 * Decimals kept when a value is written back or swept.
 *
 * Three is what the authored tables in `getup.ts` carry, so a value that has
 * been through the editor diffs against one that has not. The sweep rounds to
 * the same place for the same reason — if the two disagreed, `copy TS` would
 * emit a number the tool was not actually simulating.
 */
const DECIMALS = 3
const round = (v: number): number => Math.round(v * 10 ** DECIMALS) / 10 ** DECIMALS

/** Re-emit a clip's keys as pasteable TypeScript. Poses are left as-is —
 *  they are quaternions and this editor does not touch them. */
function toSource(clip: GetupClip): string {
  const num = (v: number): string => String(round(v))
  const body = clip.keys
    .map((k) => `    { p: ${num(k.p)}, ${FIELDS.map(([f]) => `${f}: ${num(k[f] as number)}`).join(', ')} },`)
    .join('\n')
  return `// keys, edited in the studio — merge these numbers into the clip\n${body}`
}

/**
 * Drag a field's NAME sideways to sweep its value.
 *
 * "Sweep it; do not reason about it" is the documented method for every
 * angle in this repo (docs/weapon-hold.md), and until now it cost one
 * keystroke per step through a range — so in practice a value got three
 * samples and a guess. A drag across the label walks the whole range in one
 * gesture, with the pose re-scrubbing under it.
 *
 * The gesture is on the LABEL rather than the input because the input still
 * has to be typeable: a number you can drag but not type is a worse control
 * than the one this replaces, and dragging inside a focused text field fights
 * the browser's own selection.
 *
 * SWEEP_PX is how far the pointer travels to cross the field's whole range.
 * Wide enough that a normal drag lands somewhere deliberate rather than at an
 * end; short enough to cross in one motion without lifting.
 */
const SWEEP_PX = 260

/** How long the copy button says "copied". Long enough to read without
 *  looking for it, short enough not to outlast the paste. */
const COPY_FLASH_MS = 1200

function sweep(
  handle: HTMLElement,
  get: () => number,
  set: (v: number) => void,
  lo: number,
  hi: number,
): void {
  let from = 0
  let at = 0
  let dragging = false
  handle.addEventListener('pointerdown', (e) => {
    dragging = true
    from = e.clientX
    at = get()
    handle.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return
    set(at + ((e.clientX - from) / SWEEP_PX) * (hi - lo))
  })
  const release = (e: PointerEvent): void => {
    if (!dragging) return
    dragging = false
    if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId)
  }
  handle.addEventListener('pointerup', release)
  handle.addEventListener('pointercancel', release)
}

export function mountKeys(root: HTMLElement, onEdit: () => void): void {
  let clip = CLIPS[0]

  const rows = el('div')

  const clipPick = pick('Which get-up clip to edit', (v) => {
    clip = CLIPS[Number(v)]
    draw()
  })
  clipPick.set(CLIPS.map((_, i) => ({ value: String(i), label: NAMES[i] ?? `clip ${i}` })))

  const copy = button(
    'copy TS',
    () => {
      void navigator.clipboard.writeText(toSource(clip))
      copy.label = 'copied'
      setTimeout(() => {
        copy.label = 'copy TS'
      }, COPY_FLASH_MS)
    },
    { title: 'Copy these keys as TypeScript, to paste over the clip in getup.ts' },
  )

  const draw = (): void => {
    fill(
      rows,
      ...clip.keys.map((k, ki) =>
        el(
          'div',
          { class: 'panel-row' },
          // The key's own normalised time — the identifier for the row, so it
          // is mono like every other identifier in the studio.
          el('span', { class: 'key', text: `p ${k.p}` }),
          ...FIELDS.map(([field, lo, hi]) => {
            const input = el('input', {
              attrs: {
                type: 'number',
                step: '0.01',
                min: String(lo),
                max: String(hi),
                value: String(k[field]),
              },
            })
            const set = (v: number): void => {
              const clamped = round(Math.max(lo, Math.min(hi, v)))
              input.value = String(clamped)
              // Mutating the live table — see the header.
              ;(k as unknown as Record<string, number>)[field] = clamped
              onEdit()
            }
            input.addEventListener('input', () => {
              const v = Number(input.value)
              if (!Number.isFinite(v)) return
              // Through the same clamp the sweep uses. `min`/`max` on a number
              // input do not stop a TYPED value, so `root: 5` (declared 0..1)
              // used to reach the live table and then come back out of
              // `copy TS` for pasting into getup.ts — while the next sweep on
              // that field silently snapped it to 1.
              set(v)
            })
            const caption = el('span', { class: 'label sweep', text: field })
            sweep(caption, () => Number(k[field]), set, lo, hi)
            return el('label', { title: `${field} @ key ${ki} — drag the name to sweep` }, caption, input)
          }),
        ),
      ),
    )
  }

  root.append(
    el('div', { class: 'panel-head' }, el('span', { class: 'label', text: 'clip' }), clipPick.node, copy.node),
    rows,
  )
  draw()
}
