import * as THREE from 'three'
import { SCENARIOS } from '@schizo/stage'
import { Orbit, bootView } from '../shared/scene'
import { mountKeys } from './keys'
import { Transport, fillScenarioSelect } from '../shared/transport'

/**
 * The ANIMATION editor — one tool inside the studio (`/studio/`), dev only,
 * and deliberately not an entry in the production build.
 *
 * Why it exists: this kit's animation is code and small data tables
 * (docs/animation.md), which is a good decision that came with one bad
 * consequence — every pose is authored BLIND. The get-up alone is ~500 joint
 * angles across five clips, and the only way to check one used to be running
 * a headless test and reading a scalar back. That does not produce natural
 * motion and no runtime work compensates (docs/getup.md §8.3).
 *
 * It drives `@schizo/stage`, the same harness the goldens drive. That pairing
 * is the whole design: a scenario a human watched is a scenario the goldens
 * pin, and there is no second preview path that could drift from what ships.
 */

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

/** getup.ts's CLIPS, in order. */
const CLIP_NAMES = ['prone→knees', 'supine→seated', 'side→seated', 'knees→stand', 'seated→stand']
const PHASES = ['AIR', 'TUMBLE', 'SETTLED', 'ENTRY', 'RISE', 'DEAD']
/** Eye height above the body centre — the game's own `camEyeH`. */
const FP_EYE_H = 0.7

const view = await bootView()
const orbit = new Orbit(view.renderer.domElement, view.camera)

const scenarioSel = $<HTMLSelectElement>('scenario')
const scrub = $<HTMLInputElement>('scrub')
const beatsEl = $('beats')
const readEl = $('read')
const playBtn = $('play')
const loopBtn = $('loop')
const followBtn = $('follow')

const drawBeats = (): void => {
  beatsEl.innerHTML = ''
  for (const b of transport.scenario.beats ?? []) {
    const el = document.createElement('div')
    el.className = 'beat'
    el.style.left = `${(b.t / transport.scenario.ticks) * 100}%`
    el.textContent = '▲'
    el.title = `${b.label} (t=${b.t})`
    el.style.pointerEvents = 'auto'
    el.style.cursor = 'pointer'
    el.addEventListener('click', () => {
      transport.playing = false
      playBtn.textContent = '▶'
      void transport.seek(b.t)
    })
    beatsEl.appendChild(el)
  }
}

const transport = new Transport(view.scene, (s) => {
  scrub.max = String(s.ticks)
  drawBeats()
})

fillScenarioSelect(scenarioSel)

// --- Readout. Deliberately generic: it prints whatever the pawn's script
// state exposes for the systems being worked on, so this stays useful for
// animation work that has nothing to do with get-ups.
const readout = (): void => {
  const stage = transport.stage
  if (!stage) return
  const ent = stage.world.entities.get(stage.pawnId)
  const rec = ent ? stage.world.bodies.get(ent.partIds.get('pelvis') ?? -1) : undefined
  const st = ent?.state as {
    doll?: {
      mode: number
      bh?: { phase: number; gp: number; clip: number; mirror: boolean }
      stagger: number
      tone?: Record<string, number>
    }
  } | undefined
  const bits: string[] = [`t <b>${transport.tick}</b>/${transport.scenario.ticks}`]
  if (ent) bits.push(`state <b>${ent.animState}</b>`, `flags <b>${ent.animFlags}</b>`)
  if (rec) {
    const q = rec.currRot
    // Pelvis up-vector: +1 standing, 0 lying, −1 inverted. The number the
    // get-up work lives and dies by.
    bits.push(`up <b>${(1 - 2 * (q[0] * q[0] + q[2] * q[2])).toFixed(2)}</b>`)
    bits.push(`y <b>${rec.currPos[1].toFixed(2)}</b>`)
  }
  const d = st?.doll
  if (d) {
    if (d.mode === 1 && d.bh) {
      // Which get-up clip is playing is the single most useful number when
      // looking at a knockdown: the whole design is that a supine landing and
      // a prone one play DIFFERENT motions.
      bits.push(`ragdoll <b>${PHASES[d.bh.phase] ?? d.bh.phase}</b>`)
      if (d.bh.phase === 3 || d.bh.phase === 4) {
        bits.push(`clip <b>${CLIP_NAMES[d.bh.clip] ?? d.bh.clip}</b>${d.bh.mirror ? ' ↔' : ''}`,
          `gp <b>${d.bh.gp.toFixed(2)}</b>`)
      }
    }
    if (d.stagger > 0) bits.push(`stagger <b>${d.stagger}</b>`)
    if (d.tone) bits.push(`tone <b>${['head', 'spine', 'armL', 'legL'].map((k) => (d.tone![k] ?? 1).toFixed(1)).join('/')}</b>`)
  }
  readEl.innerHTML = bits.join('<span class="sep"></span>')
}

// --- Wiring
const pause = (): void => {
  transport.playing = false
  playBtn.textContent = '▶'
}
scenarioSel.addEventListener('change', () => void transport.load(scenarioSel.value))
scrub.addEventListener('input', () => { pause(); void transport.seek(Number(scrub.value)) })
playBtn.addEventListener('click', () => {
  transport.playing = !transport.playing
  playBtn.textContent = transport.playing ? '⏸' : '▶'
})
loopBtn.addEventListener('click', () => {
  transport.looping = !transport.looping
  loopBtn.classList.toggle('on', transport.looping)
})
followBtn.addEventListener('click', () => {
  // Off = park the camera on a spot and let the body move through it, the
  // studio equivalent of a tripod. On = keep the subject in frame.
  orbit.follow = !orbit.follow
  followBtn.classList.toggle('on', orbit.follow)
})
// Avatars are a REBUILD (see `Transport.avatars`), so this reloads rather than
// toggling a flag — and reloads into the same scenario, because losing your
// place every time you want to check a pose on the real skin would make the
// switch cost more than it is worth.
$('avatars').addEventListener('click', () => {
  transport.avatars = !transport.avatars
  $('avatars').classList.toggle('on', transport.avatars)
  const at = transport.tick
  void transport.load(transport.scenario.name).then(() => transport.seek(at))
})
$('first').addEventListener('click', () => { pause(); void transport.seek(0) })
$('last').addEventListener('click', () => { pause(); void transport.seek(transport.scenario.ticks) })
$('prev').addEventListener('click', () => { pause(); void transport.seek(transport.tick - 1) })
$('next').addEventListener('click', () => { pause(); transport.stepOne() })
$<HTMLSelectElement>('speed').addEventListener('change', (e) => {
  transport.speed = Number((e.target as HTMLSelectElement).value)
})
addEventListener('keydown', (e) => {
  if (e.key === ' ') { e.preventDefault(); playBtn.click() }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); $('prev').click() }
  else if (e.key === 'ArrowRight') { e.preventDefault(); $('next').click() }
  else if (e.key === 'Home') { e.preventDefault(); $('first').click() }
  else if (e.key === 'End') { e.preventDefault(); $('last').click() }
})

// The key editor. Edits mutate the live tables, so a re-scrub to the current
// tick shows the change with no reload — which is the loop the studio exists
// for (docs/getup.md §8.3: ~500 numbers, previously authored blind).
const keysEl = $('keys')
const editBtn = $('edit')
mountKeys(keysEl, () => {
  if (!transport.playing) void transport.seek(transport.tick)
})
editBtn.addEventListener('click', () => {
  keysEl.classList.toggle('on')
  editBtn.classList.toggle('on', keysEl.classList.contains('on'))
})

await transport.load(SCENARIOS[0].name)

// Dev-tool affordance: the live stage on the console, for poking at a pose
// that looks wrong without adding a print to the sim.
// Hide the pawn while in first person, exactly as the game does — and through
// `onStep`, because a scrub rebuilds the stage and drops the flag otherwise.
transport.onStep = () => {
  const stage = transport.stage
  if (!stage) return
  if (!orbit.fp) {
    stage.rig.hiddenEntities.delete(stage.pawnId)
    stage.fp = null
    return
  }
  stage.rig.hiddenEntities.add(stage.pawnId)
  // The rig needs the camera to place a viewmodel against, and it needs it on
  // every TICK — a scrub replays hundreds of them in one go, so a camera set
  // once per rendered frame would leave the whole replay posed against a stale
  // one (or none). Derived from the tick's own pawn, which is what the game's
  // own `fpView` does with `playerEyePos`.
  const ent = stage.world.entities.get(stage.pawnId)
  const rec = ent ? stage.world.bodies.get(ent.partIds.get('body') ?? -1) : undefined
  if (!ent || !rec) return
  const q = new THREE.Quaternion(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), ent.aimPitch))
  stage.fp = {
    entity: stage.pawnId,
    pos: [rec.currPos[0], rec.currPos[1] + FP_EYE_H, rec.currPos[2]],
    quat: [q.x, q.y, q.z, q.w],
  }
}

;(globalThis as unknown as { studio: unknown }).studio = { transport, orbit, view }

// --- The frame. Sim ticks are fixed 60 Hz; the studio just decides how many
// of them a wall-clock frame is worth, which is what the speed control is.
let last = performance.now()
const frame = (now: number): void => {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  transport.advance(dt)
  // A skin binds asynchronously and the stage only advances while playing, so
  // a paused editor would sit next to a VRM that finished loading with nothing
  // left to attach it — the body stuck as prims at exactly the tick somebody
  // scrubbed to in order to look at it.
  if (!transport.playing) transport.stage?.refreshSkins(dt)
  if (!transport.playing) playBtn.textContent = '▶'
  scrub.value = String(transport.tick)
  const stage = transport.stage
  if (stage) {
    const ent = stage.world.entities.get(stage.pawnId)
    const rec = ent ? stage.world.bodies.get(ent.partIds.get('body') ?? -1) : undefined
    if (rec) orbit.lookAt(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    // First person: the eye the game uses (`camEyeH` above the body centre),
    // looking along the pawn's own facing and replicated aim pitch. Hides the
    // pawn the way the game does, so what is left on screen IS the viewmodel.
    if (orbit.fp && rec && ent) {
      orbit.eye.set(rec.currPos[0], rec.currPos[1] + FP_EYE_H, rec.currPos[2])
      const q = new THREE.Quaternion(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), ent.aimPitch))
      orbit.dir.set(0, 0, -1).applyQuaternion(q)
    }
  }
  orbit.place()
  readout()
  view.render()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)

// Vite already reloads this page when a pose table changes; the editor simply
// boots straight back into the same scenario. Editing `getup.ts` and seeing
// the difference is the entire point of the tool.
