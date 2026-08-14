import { CLIPS, type GetupClip, type GetupKey } from '@schizo/body'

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
 * and it is why the editor is not reachable from the game (`site/dist` is
 * `index.html` only).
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

/** Re-emit a clip's keys as pasteable TypeScript. Poses are left as-is —
 *  they are quaternions and this editor does not touch them. */
function toSource(clip: GetupClip): string {
  const num = (v: number): string => String(Math.round(v * 1000) / 1000)
  const body = clip.keys
    .map((k) => `    { p: ${num(k.p)}, ${FIELDS.map(([f]) => `${f}: ${num(k[f] as number)}`).join(', ')} },`)
    .join('\n')
  return `// keys, edited in the studio — merge these numbers into the clip\n${body}`
}

export function mountKeys(root: HTMLElement, onEdit: () => void): void {
  let clip = CLIPS[0]

  const pick = document.createElement('select')
  CLIPS.forEach((_, i) => {
    const o = document.createElement('option')
    o.value = String(i)
    o.textContent = NAMES[i] ?? `clip ${i}`
    pick.appendChild(o)
  })

  const rows = document.createElement('div')
  rows.className = 'keyrows'

  const copy = document.createElement('button')
  copy.textContent = 'copy TS'
  copy.title = 'Copy these keys as TypeScript, to paste over the clip in getup.ts'
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(toSource(clip))
    copy.textContent = 'copied'
    setTimeout(() => { copy.textContent = 'copy TS' }, 1200)
  })

  const draw = (): void => {
    rows.innerHTML = ''
    clip.keys.forEach((k, ki) => {
      const row = document.createElement('div')
      row.className = 'keyrow'
      const lab = document.createElement('b')
      lab.textContent = `p ${k.p}`
      row.appendChild(lab)
      for (const [field, lo, hi] of FIELDS) {
        const wrap = document.createElement('label')
        wrap.title = `${field} @ key ${ki}`
        const nm = document.createElement('span')
        nm.textContent = field
        const inp = document.createElement('input')
        inp.type = 'number'
        inp.step = '0.01'
        inp.min = String(lo)
        inp.max = String(hi)
        inp.value = String(k[field])
        inp.addEventListener('input', () => {
          const v = Number(inp.value)
          if (!Number.isFinite(v)) return
          // Mutating the live table — see the header.
          ;(k as unknown as Record<string, number>)[field] = v
          onEdit()
        })
        wrap.append(nm, inp)
        row.appendChild(wrap)
      }
      rows.appendChild(row)
    })
  }

  pick.addEventListener('change', () => {
    clip = CLIPS[Number(pick.value)]
    draw()
  })

  const head = document.createElement('div')
  head.className = 'keyhead'
  head.append('clip ', pick, copy)
  root.append(head, rows)
  draw()
}
