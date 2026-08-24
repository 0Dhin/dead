import type { Q4 } from '@schizo/engine'
import { clipBone, clipBones, clipRoot, type Clip } from '../../../content/creatures/clip'
import { Orbit, bootView } from '../shared/scene'
import { retargetToDoll, emptyPose } from '../../../content/creatures/clip-retarget'
import { loadBank, hasSurvey, restPose, type BankEntry } from './bank'
import { buildSkeleton } from './skeleton'
import { buildDollPreview } from './doll-preview'

/**
 * THE CLIP VIEWER — the RAW lane (docs/animation-scale.md, the bake's first
 * consumer to have eyes on it).
 *
 * Its own tool rather than a tab in `/studio/anim/`, and the reason is not
 * tidiness. The anim editor's unit of work is a SCENARIO: a real offline sim,
 * scrubbed by reset-and-replay, where a tick is the thing that advances. A
 * clip has no sim, no physics and no tick — it is a table sampled at a
 * normalised time. Bolting one onto the other would have meant a transport
 * that means two different things depending on a mode flag, and a stage that
 * spawns a pawn nobody is looking at.
 *
 * Keeping them apart also keeps this tool at ZERO risk to the goldens.
 * `golden-parity` sweeps `SCENARIOS` by filter rather than by name, so every
 * scenario added anywhere is swept into it; this tool adds none.
 *
 * WHAT THIS LANE IS FOR. It answers "what did the animator actually make",
 * with nothing interpreted — no retarget, no joint limits, no physics. That
 * makes it the reference the other two lanes are judged against. When a
 * retargeted pose looks wrong, the question is always whether the mapping is
 * wrong or the clip is, and only a side-by-side answers it.
 */

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const view = await bootView()
const orbit = new Orbit(view.renderer.domElement, view.camera)
// The source skeleton stands on the floor with hips at ~0.94 m; frame the
// torso rather than the feet.
orbit.target.set(0, 0.95, 0)
orbit.dist = 2.1

const bank = loadBank()

// TWO LANES, SIDE BY SIDE — and side by side rather than switchable on
// purpose. The question the retarget raises is never "does this look right"
// in isolation; it is "does this match what the animator made". That is a
// comparison, and a toggle makes the reader hold one of the two in memory.
const SPLIT = 0.62
const skel = buildSkeleton(restPose)
skel.root.position.x = -SPLIT
view.scene.add(skel.root)

const doll = buildDollPreview()
doll.root.position.x = SPLIT
view.scene.add(doll.root)

/** The commanded pose, reused every frame — the retarget writes into it. */
const dollPose = emptyPose()

const clipSel = $<HTMLSelectElement>('clip')
const filterEl = $<HTMLInputElement>('filter')
const scrub = $<HTMLInputElement>('scrub')
const readEl = $('read')
const badgeEl = $('badge')
const playBtn = $('play')
const loopBtn = $('loop')
const rootBtn = $('root')
const restBtn = $('restBtn')

let current: BankEntry = bank.find((b) => b.shipped) ?? bank[0]!
let frame = 0
let playing = true
let speed = 1
let looping = true
let applyRoot = false
let showRest = false

/** Reused across every bone every frame — this runs at 60 Hz over ~22 bones. */
const q: Q4 = [0, 0, 0, 1]

// --- The clip list. Grouped, because 116 in one flat list is not a list
// anyone can think with, and filtered, because naming the one you want beats
// scrolling to it.
const fillList = (): void => {
  const needle = filterEl.value.trim().toLowerCase()
  const shown = bank.filter((b) => needle === '' || b.name.toLowerCase().includes(needle))
  clipSel.innerHTML = ''
  let group = ''
  let og: HTMLOptGroupElement | null = null
  for (const b of shown) {
    if (b.group !== group) {
      group = b.group
      og = document.createElement('optgroup')
      og.label = group
      clipSel.appendChild(og)
    }
    const o = document.createElement('option')
    o.value = b.name
    // A tick marks the clips the GAME can use today. The survey exists to make
    // "we have this" and "we could have this" visibly different things.
    o.textContent = `${b.shipped ? '✓ ' : '  '}${b.name}  ${b.clip.frames}f  ${b.clip.duration.toFixed(2)}s`
    og!.appendChild(o)
  }
  if (shown.length > 0 && !shown.some((b) => b.name === current.name)) select(shown[0]!.name)
  clipSel.value = current.name
}

function select(name: string): void {
  const next = bank.find((b) => b.name === name)
  if (!next) return
  current = next
  frame = 0
  scrub.max = String(current.clip.frames - 1)
  clipSel.value = name
  badgeEl.innerHTML = current.shipped
    ? '<span class="tag ship">shipped</span>'
    : '<span class="tag survey">survey only</span>'
}

/** Step through the list as SHOWN, so ↑/↓ agrees with the filter. */
const stepClip = (dir: number): void => {
  const shown = [...clipSel.querySelectorAll('option')].map((o) => o.value)
  const i = shown.indexOf(current.name)
  const next = shown[(i + dir + shown.length) % shown.length]
  if (next !== undefined) select(next)
}

// --- The pose. Every bone every frame: the clip's value if it animates that
// bone, its REST rotation if not.
//
// Falling back to rest rather than leaving the joint alone matters here in a
// way it does not in the sampler. `clipBone` deliberately leaves the output
// untouched for a bone it does not animate, so a consumer OVERLAYING onto a
// live pose keeps what it had. This tool has no pose underneath — leaving a
// joint alone would mean it keeps whatever the PREVIOUS clip put there, and
// cycling clips would silently accumulate.
const pose = (): void => {
  const c = current.clip
  const p = c.frames > 1 ? frame / (c.frames - 1) : 0
  for (const [name, joint] of skel.joints) {
    if (name === 'hips') continue // the root channel, handled below
    if (!showRest && clipBone(c, name, p, q)) joint.quaternion.set(q[0], q[1], q[2], q[3])
    else joint.quaternion.copy(skel.restRot.get(name)!)
  }
  const hips = skel.joints.get('hips')!
  if (!showRest && applyRoot && clipRoot(c, p, q)) hips.quaternion.set(q[0], q[1], q[2], q[3])
  else hips.quaternion.copy(skel.restRot.get('hips')!)

  // The commanded lane reads the SAME clip at the SAME p — that is what makes
  // the two sides comparable rather than merely adjacent.
  doll.apply(retargetToDoll(showRest ? restAsClip : c, p, dollPose))
}

/**
 * A clip that holds the source's bind pose, so the `rest` toggle drives both
 * lanes. The right-hand side must then show the doll's own REST exactly — the
 * check docs/animation-scale.md asks for, made visible rather than only
 * asserted (`site/test/clip-retarget.test.ts` pins it numerically).
 */
const restAsClip: Clip = {
  duration: 1,
  frames: 2,
  tracks: Object.fromEntries(
    Object.entries(restPose).map(([bone, r]) => [bone, [...r.rot, ...r.rot]]),
  ),
}

const readout = (): void => {
  const c = current.clip
  const bones = clipBones(c).length
  const bits = [
    `frame <b>${Math.round(frame)}</b>/${c.frames - 1}`,
    `t <b>${((frame / Math.max(1, c.frames - 1)) * c.duration).toFixed(2)}</b>s`,
    `bones <b>${bones}</b>`,
    `root <b>${c.root ? (applyRoot ? 'on' : 'off') : '—'}</b>`,
  ]
  bits.push('<b>left</b> source skeleton (raw)', '<b>right</b> doll (commanded)')
  const over = doll.overLimit()
  // Names the joints the doll physically cannot reach, so a pose that looks
  // extreme can be read as "the clip asks for more than a body has" rather
  // than as a broken retarget.
  bits.push(
    over.length === 0
      ? 'limits <b>ok</b>'
      : `<b style="color:#d4553f">${over.length} joint${over.length > 1 ? 's' : ''} past the cone</b> — ${over.join(' ')}`,
  )
  if (showRest) bits.push('<b>REST</b> — the right side must read as the doll\'s own rest pose')
  bits.push(
    hasSurvey
      ? `bank <b>${bank.length}</b> (survey loaded)`
      : `bank <b>${bank.length}</b> shipped — CLIP_BAKE_SURVEY=1 for all 116`,
  )
  readEl.innerHTML = bits.join('<span class="sep"></span>')
}

// --- Wiring
const pause = (): void => { playing = false; playBtn.textContent = '▶' }
const stepFrame = (d: number): void => {
  pause()
  // Round first: `frame` carries a fraction while playing (it advances by
  // dt·fps), and stepping from 12.7 to 13.7 would land the tool between two
  // keys while claiming to be on one.
  frame = Math.max(0, Math.min(current.clip.frames - 1, Math.round(frame) + d))
}

clipSel.addEventListener('change', () => select(clipSel.value))
filterEl.addEventListener('input', fillList)
$('prevClip').addEventListener('click', () => stepClip(-1))
$('nextClip').addEventListener('click', () => stepClip(1))
scrub.addEventListener('input', () => { pause(); frame = Number(scrub.value) })
playBtn.addEventListener('click', () => {
  playing = !playing
  playBtn.textContent = playing ? '⏸' : '▶'
})
$('prev').addEventListener('click', () => stepFrame(-1))
$('next').addEventListener('click', () => stepFrame(1))
$<HTMLSelectElement>('speed').addEventListener('change', (e) => {
  speed = Number((e.target as HTMLSelectElement).value)
})
loopBtn.addEventListener('click', () => {
  looping = !looping
  loopBtn.classList.toggle('on', looping)
})
rootBtn.addEventListener('click', () => {
  applyRoot = !applyRoot
  rootBtn.classList.toggle('on', applyRoot)
})
restBtn.addEventListener('click', () => {
  showRest = !showRest
  restBtn.classList.toggle('on', showRest)
})
addEventListener('keydown', (e) => {
  if (e.target === filterEl) return // typing a filter, not driving the tool
  if (e.key === ' ') { e.preventDefault(); playBtn.click() }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); stepFrame(-1) }
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepFrame(1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); stepClip(-1) }
  else if (e.key === 'ArrowDown') { e.preventDefault(); stepClip(1) }
  else if (e.key === 'Home') { e.preventDefault(); pause(); frame = 0 }
})

select(current.name)
fillList()

;(globalThis as unknown as { clipStudio: unknown }).clipStudio = { bank, skel, view, orbit }

// --- The frame. A clip's own duration is authoritative: playing every table
// at 60 Hz would run a 9-frame hit react and a 90-frame yell at the same
// apparent speed, which is exactly the judgement this tool exists to support.
let last = performance.now()
const tick = (now: number): void => {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  if (playing) {
    const c = current.clip
    const fps = c.duration > 0 ? (c.frames - 1) / c.duration : 30
    frame += dt * fps * speed
    if (frame >= c.frames - 1) {
      if (looping) frame -= c.frames - 1
      else { frame = c.frames - 1; pause() }
    }
  }
  scrub.value = String(Math.round(frame))
  pose()
  orbit.place()
  readout()
  view.render()
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
