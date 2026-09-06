import * as THREE from 'three'
import { SCENARIOS } from '@schizo/stage'
import { MAX_DT, Orbit, bootView } from '../shared/scene'
import { mountKeys } from './keys'
import { mountPose, type PoseStage } from './pose'
import { GROUPS, Transport } from '../shared/transport'
import { el } from '../shared/dom'
import { bool, num, read as readUrl, str, write } from '../shared/url'
import { AnimFlags, AnimState, DT, qRotate, type V3 } from '@schizo/engine'
import { CameraBrain, type CameraFrame } from '@schizo/client'
import { shotBook } from '../../../content/world/camera.view'
import {
  KEY_HINT,
  bindKeys,
  button,
  filterField,
  pick,
  readout,
  timeline,
  transport as transportCluster,
  type Field,
  type Player,
} from '../shared/chrome'
import { shell } from '../shared/shell'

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
 *
 * Its chrome comes from `../shared/chrome.ts` and its look from
 * `../shared/theme.css` (ADR 0055) — what is left in this file is the part
 * that is actually about animation: which scenario, what to read off the
 * pawn, and how first person is staged.
 */

/** getup.ts's CLIPS, in order. */
const CLIP_NAMES = ['prone→knees', 'supine→seated', 'side→seated', 'knees→stand', 'seated→stand']
const PHASES = ['AIR', 'TUMBLE', 'SETTLED', 'ENTRY', 'RISE', 'DEAD']
/** The two phases that are actually playing a get-up clip, so the clip name
 *  and its progress are worth printing. Named because `phase === 3 || 4` asks
 *  a reader to count positions in the array above. */
const PLAYING_A_CLIP = [PHASES.indexOf('ENTRY'), PHASES.indexOf('RISE')]
/** `doll.mode` when the body is a ragdoll rather than driven. */
const DOLL_MODE_RAGDOLL = 1
/**
 * Eye height above the BODY CENTRE, in metres.
 *
 * Not `camEyeH` itself, which the game derives from `pawnOpts.eyeHeight`
 * (1.6 m, measured from the FEET) — this is that minus the canonical body
 * centre. An earlier comment here called it "the game's own camEyeH", which
 * asserted a shared definition that has never existed: this is the third
 * hand-typed copy of the number, after the game's and
 * `site/test/first-person.test.ts`'s.
 *
 * It is also unscaled, so it is only right for a canonical-sized body
 * (ADR 0007). Both are fine for a tool that stages one pawn; neither is fine
 * to forget, so they are written down rather than implied.
 */
const FP_EYE_H = 0.7

/** Where the last page load left off — see `../shared/url.ts` for why. */
const boot = readUrl()
let needle = str(boot, 'filter', '')

const view = await bootView()
const orbit = new Orbit(view.renderer.domElement, view.camera)
orbit.follow = bool(boot, 'follow', true)
// WHERE YOU WERE LOOKING FROM is state too: a weapon pose is judged from four
// specific angles (docs/weapon-hold.md), and `?scenario=…&t=…&yaw=…&pitch=…
// &dist=…` is a frame precise enough for an ADR. Three decimals is a tenth
// of a degree and a millimetre.
orbit.yaw = num(boot, 'yaw', orbit.yaw)
orbit.pitch = num(boot, 'pitch', orbit.pitch)
orbit.dist = num(boot, 'dist', orbit.dist)
orbit.fp = bool(boot, 'fp', false)
if (!orbit.follow) orbit.target.set(num(boot, 'tx', orbit.target.x), num(boot, 'ty', orbit.target.y), num(boot, 'tz', orbit.target.z))
const r3 = (x: number): number => Math.round(x * 1000) / 1000

/**
 * THE GAME'S CAMERA, ON THE BENCH (ADR 0114). The studio's orbit is a tripod;
 * this swaps in the brain the play camera runs — the same shot book, picking
 * the same shot off the pawn's real state — so "does the hang shot show the
 * wall above the hands?" is a scenario and a tick, not a play session. The
 * drag still steers the look and the wheel still zooms; they feed the brain
 * as the mouse would. `?cam=handheld` shows the phone's composition on a
 * desk, which is the only place it gets looked at.
 */
let gameCam = bool(boot, 'gamecam', false)
const gameBrain = new CameraBrain(shotBook)
const studioFov = view.camera.fov

const bar = timeline((t) => {
  transport.playing = false
  void transport.seek(t)
})

let poseOnLoad = (): void => {}
const transport = new Transport(view.scene, (s) => {
  bar.beats(
    (s.beats ?? []).map((b) => ({ pos: b.t, label: b.label })),
    s.ticks,
  )
  // Drop leftover POSE_TRIM / slot edits. Constants stay (Reset all restores those).
  poseOnLoad()
})
// Before the button reads it and before the first load: `avatars` is a
// property of the STAGE BUILD, so setting it afterwards would need a reload.
transport.avatars = bool(boot, 'avatars', false)

/**
 * The transport, as the chrome's contract.
 *
 * `seek` pauses first: every seek in this tool came from a human dragging or
 * clicking, and continuing to play from where they let go is not what the
 * gesture means.
 */
const player: Player = {
  get playing() {
    return transport.playing
  },
  toggle() {
    transport.playing = !transport.playing
  },
  pause() {
    transport.playing = false
  },
  step(d) {
    transport.playing = false
    if (d === 1) transport.stepOne()
    else void transport.seek(transport.tick - 1)
  },
  seek(t) {
    transport.playing = false
    void transport.seek(t)
  },
  get pos() {
    return transport.tick
  },
  get length() {
    return transport.scenario.ticks
  },
  get speed() {
    return transport.speed
  },
  set speed(v: number) {
    transport.speed = v
  },
  get loop() {
    return transport.looping
  },
  set loop(v: boolean) {
    transport.looping = v
  },
  /** Steps the list as SHOWN, so ↑/↓ agrees with the filter. */
  subject(d) {
    const next = scenarioPick.step(transport.scenario.name, d)
    if (next === undefined) return
    scenarioPick.value = next
    void transport.load(next)
  },
  skip(d) {
    transport.playing = false
    const beats = transport.scenario.beats ?? []
    if (beats.length === 0) {
      void transport.seek(transport.tick + d * 10)
      return
    }
    const t = transport.tick
    if (d === 1) {
      const next = beats.find((b) => b.t > t)
      void transport.seek(next ? next.t : transport.scenario.ticks)
    } else {
      let prev = 0
      for (const b of beats) {
        if (b.t < t) prev = b.t
      }
      void transport.seek(prev)
    }
  },
  markIn() {
    transport.playing = false
    transport.loopIn = transport.tick
    if (transport.loopOut > 0 && transport.loopOut <= transport.loopIn) transport.loopOut = 0
  },
  markOut() {
    transport.playing = false
    transport.loopOut = transport.tick
    if (transport.loopOut <= transport.loopIn) {
      transport.loopIn = 0
      transport.loopOut = 0
    }
  },
}

// --- The chrome -----------------------------------------------------------

const scenarioPick = pick('Scenario', (name) => void transport.load(name), { subject: true })

/** The scenario list, narrowed. The clip viewer has had a filter since it was
 *  written and the anim editor never did — 30 scenarios is past the point
 *  where naming the one you want beats scrolling to it. */
function fillList(): string {
  const shown = GROUPS.flatMap((group) =>
    SCENARIOS.filter((sc) => sc.group === group && (needle === '' || sc.name.toLowerCase().includes(needle))).map(
      (sc) => ({ value: sc.name, label: sc.name, group }),
    ),
  )
  return scenarioPick.set(shown)
}

const filter = filterField('filter…', (v) => {
  needle = v
  const chosen = fillList()
  // The pick does not fire its own onChange: if the filter pushed the loaded
  // scenario out of the list, adopt what it fell back to.
  if (chosen !== '' && chosen !== transport.scenario.name) void transport.load(chosen)
})
filter.value = needle

const listed = fillList()
// A `?scenario=` from the URL wins over the list's own first entry, so a
// reload after an edit lands on the scenario being worked on.
const wanted = str(boot, 'scenario', listed)
const named = SCENARIOS.find((sc) => sc.name === wanted)
// A named scenario WINS OVER the filter, and drops it. `?scenario=X&filter=y`
// where y does not match X used to leave the picker blank while the tool
// showed X — and a filter matching nothing at all left `booted` empty, so
// nothing loaded and clearing the filter could not recover it (the fallback
// equalled the constructor's default, so no load fired).
const booted = named?.name ?? listed
if (named !== undefined && !scenarioPick.values.includes(named.name)) {
  needle = ''
  filter.value = ''
  fillList()
}
scenarioPick.value = booted

// BEFORE the cluster is built: `transportCluster` reads `player.speed` and
// `player.loop` once, to set its dropdown and its latch. Restoring them after
// meant a reload at ¼× showed "1×" and a reload with looping off showed the
// loop button lit — and because the latch was wrong, turning looping back on
// took two clicks.
transport.speed = num(boot, 'speed', 1)
transport.looping = bool(boot, 'loop', true)

const cluster = transportCluster(player)

// The key editor is a TAB, not a drawer. It used to be a `.panel` toggled by a
// button — a modal thing that covered the bar it hung off. It is the one part
// of this tool that is a different MODE of work rather than another group of
// controls, which is exactly the case tabs exist for and the only one in the
// studio.
const keysPanel = el('div', { class: 'keys' })

const followBtn = button(
  'follow',
  (on) => {
    // Off = park the camera on a spot and let the body move through it, the
    // studio equivalent of a tripod. On = keep the subject in frame.
    orbit.follow = on
  },
  {
    title: 'Keep the camera on the pawn (off = park it and let the body move through)',
    toggle: true,
    on: orbit.follow,
  },
)

const gameCamBtn = button(
  'game cam',
  (on) => {
    gameCam = on
    if (!on) {
      view.camera.fov = studioFov
      view.camera.updateProjectionMatrix()
    }
  },
  {
    title: "Frame the pawn with the GAME's camera — the shot book behind the play camera (ADR 0114). Drag steers the look, the wheel zooms",
    toggle: true,
    on: gameCam,
  },
)

// Avatars are a REBUILD (see `Transport.avatars`), so this reloads rather than
// toggling a flag — and reloads into the same scenario AND the same tick,
// because losing your place every time you want to check a pose on the real
// skin would make the switch cost more than it is worth.
const avatarsBtn = button(
  'avatars',
  (on) => {
    transport.avatars = on
    const at = transport.tick
    void transport.load(transport.scenario.name).then(() => transport.seek(at))
  },
  {
    title:
      'Draw the VRM skins the game draws, instead of the prim bones. Reloads the scenario — the avatar binds at spawn.',
    toggle: true,
    on: transport.avatars,
  },
)

const read = readout()

/**
 * The shell. The scrubber gets the DECK because a timeline is the only control
 * in the studio whose usefulness scales with how wide it is; everything else,
 * transport included, is a set of buttons and lives in the sidebar with the
 * rest of them.
 */
/**
 * The POSE editor — drag the axe, the elbow or a bone and read the numbers
 * back out. Mounted here rather than inside `pose.ts` because it needs the
 * view's canvas and camera, which this file owns.
 */
/**
 * Re-scrub after a key or pose edit, at most once per rendered frame.
 *
 * A seek here is reset-and-replay of a whole physics world, and `Transport`'s
 * own coalescing does not help: `stepTo` finishes inside its own microtask
 * drain, so the next pointer event always finds the queue empty and starts a
 * fresh replay. Sweeping a field at tick 800 therefore rebuilt a Rapier world
 * and ran 800 steps PER POINTERMOVE, and the tab locked for the length of the
 * drag — on the gesture added specifically to make sweeping cheap.
 *
 * One rAF is the right grain: it is the rate the result can actually be seen
 * at, and it collapses a drag's worth of events into one replay per frame.
 * The Pose tab draws from `axeLocal` every frame when the pawn is holding
 * melee, so the picture is live; this replay is what keeps the HITBOX on
 * the same path. Guns leave the streamed pin alone.
 */
let reseek = 0
const requestReseek = (): void => {
  if (transport.playing || reseek !== 0) return
  reseek = requestAnimationFrame(() => {
    reseek = 0
    if (!transport.playing) void transport.seek(transport.tick)
  })
}

const poser = mountPose(
  view.renderer.domElement as HTMLCanvasElement,
  () => view.camera,
  () => transport.stage as unknown as PoseStage | null,
  view.scene,
  () => transport.tick,
  (needsTick) => {
    if (!needsTick || transport.playing) return
    transport.dirty = true
    requestReseek()
  },
)
poseOnLoad = () => poser.clearSession()

shell({
  tool: 'anim',
  head: [scenarioPick.node, filter.node],
  tabs: [
    {
      id: 'scene',
      label: 'Scene',
      sections: [
        { id: 'playback', title: 'Playback', body: [cluster.node] },
        { id: 'display', title: 'Display', body: [followBtn.node, gameCamBtn.node, avatarsBtn.node] },
        { id: 'facts', title: 'Facts', body: [read.node] },
      ],
    },
    {
      id: 'keys',
      label: 'Keys',
      // The one tab in the studio that asks for extra width — see `TabSpec.wide`.
      wide: true,
      sections: [{ id: 'keytables', title: 'Get-up keys', body: [keysPanel] }],
    },
    {
      id: 'pose',
      label: 'Pose',
      wide: true,
      sections: [{ id: 'poseedit', title: 'Drag to pose', body: [poser.node] }],
    },
  ],
  deck: [bar.node],
  keys: KEY_HINT,
})

bindKeys(player)

// --- Readout. Deliberately generic: it prints whatever the pawn's script
// state exposes for the systems being worked on, so this stays useful for
// animation work that has nothing to do with get-ups.
const fields = (): Field[] => {
  const stage = transport.stage
  const out: Field[] = [{ label: 'tick', value: `${transport.tick} / ${transport.scenario.ticks}` }]
  if (!stage) return out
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
  if (ent) {
    out.push({ label: 'state', value: String(ent.animState) }, { label: 'flags', value: String(ent.animFlags) })
  }
  if (rec) {
    const q = rec.currRot
    // Pelvis up-vector: +1 standing, 0 lying, −1 inverted. The number the
    // get-up work lives and dies by.
    out.push({ label: 'up', value: (1 - 2 * (q[0] * q[0] + q[2] * q[2])).toFixed(2) })
    out.push({ label: 'y', value: rec.currPos[1].toFixed(2) })
  }
  const d = st?.doll
  if (d) {
    if (d.mode === DOLL_MODE_RAGDOLL && d.bh) {
      // Which get-up clip is playing is the single most useful number when
      // looking at a knockdown: the whole design is that a supine landing and
      // a prone one play DIFFERENT motions.
      out.push({ label: 'ragdoll', value: PHASES[d.bh.phase] ?? String(d.bh.phase) })
      if (PLAYING_A_CLIP.includes(d.bh.phase)) {
        out.push({
          label: 'clip',
          value: `${CLIP_NAMES[d.bh.clip] ?? d.bh.clip}${d.bh.mirror ? ' ↔' : ''}`,
        })
        out.push({ label: 'gp', value: d.bh.gp.toFixed(2) })
      }
    }
    if (d.stagger > 0) out.push({ label: 'stagger', value: String(d.stagger) })
    if (d.tone) {
      out.push({
        label: 'tone',
        value: ['head', 'spine', 'armL', 'legL'].map((k) => (d.tone![k] ?? 1).toFixed(1)).join(' '),
      })
    }
  }
  return out
}

// The key editor. Edits mutate the live tables, so a re-scrub to the current
// tick shows the change with no reload — which is the loop the studio exists
// for (docs/getup.md §8.3: ~500 numbers, previously authored blind).
mountKeys(keysPanel, () => {
  transport.dirty = true
  requestReseek()
})

// The pick chose it (or the URL did), and it does not fire its own onChange —
// so this is the ONE load at boot rather than a second one racing the picker's.
await transport.load(booted)
transport.loopIn = num(boot, 'in', 0)
transport.loopOut = num(boot, 'out', 0)

// Hide the pawn while in first person, exactly as the game does — and through
// `onStep`, because a scrub rebuilds the stage and drops the flag otherwise.
transport.onStep = () => {
  const stage = transport.stage
  if (!stage) return
  // Where the viewer is, on every TICK for the same reason the fp camera is
  // below: a scrub replays hundreds of ticks in one go, and the speed lines'
  // bursts spray in the SCREEN plane. Fed once per rendered frame instead,
  // every mark laid during a replay would radiate about whatever axis the
  // camera happened to have when the scrub started.
  stage.camPos.copy(view.camera.position)
  stage.camPx = view.renderer.domElement.height / (2 * Math.tan((view.camera.fov * Math.PI) / 360))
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

// The tick the last page load was parked on. This is the whole point of the
// URL: edit a pose table, save, and vite's reload lands you back on the frame
// you were judging rather than at the top of the first scenario.
//
// AFTER `onStep` is installed, and that ordering is load-bearing. A seek is a
// replay, and the per-tick hooks are what re-apply the render flags a replay
// drops — so a boot seek that ran first left the staged ground drawn and, in
// first person, the pawn's own body drawn in front of the camera. Nothing
// steps again while paused, so neither corrected itself.
const at = num(boot, 't', 0)
if (at > 0) {
  transport.playing = false
  await transport.seek(at)
} else {
  // Nothing to replay, so nothing has called the hooks yet.
  transport.onStep()
}

// The live stage on the console, for poking at a pose that looks wrong
// without adding a print to the sim. `docs/studio.md` documents the shape.
;(globalThis as unknown as { studio: unknown }).studio = { tool: 'anim', transport, orbit, view, pose: poser, gameCam: gameBrain, render: (dt: number) => render(dt) }

/**
 * One frame of the play camera off the stage: the same `CameraFrame` the app
 * builds, from the same replicated facts (state, flags, velocity, facing,
 * health), with the studio's orbit standing in for the mouse. The studio's
 * pitch is the camera's elevation (positive above), the input's is the look
 * (negative down), hence the sign.
 */
const placeGameCamera = (dt: number): boolean => {
  const stage = transport.stage
  if (!stage) return false
  const ent = stage.world.entities.get(stage.pawnId)
  const rec = ent ? stage.world.bodies.get(ent.partIds.get('body') ?? -1) : undefined
  if (!ent || !rec) return false
  const fwd = qRotate(rec.currRot, [0, 0, -1])
  const facing = Math.hypot(fwd[0], fwd[2]) > 0.05 ? Math.atan2(-fwd[0], -fwd[2]) : orbit.yaw
  const vel: V3 = [
    (rec.currPos[0] - rec.prevPos[0]) / DT,
    (rec.currPos[1] - rec.prevPos[1]) / DT,
    (rec.currPos[2] - rec.prevPos[2]) / DT,
  ]
  const st = ent.state as { health?: number }
  const f: CameraFrame = {
    focus: [rec.currPos[0], rec.currPos[1] + FP_EYE_H, rec.currPos[2]],
    subject: {
      state: ent.animState,
      flags: ent.animFlags,
      driving: false,
      bodyDouble: false,
      dead: (st.health ?? 1) <= 0,
      climbing: ent.animState === AnimState.MANTLE || ent.animState === AnimState.VAULT,
      vel,
      facingYaw: facing,
    },
    juiceOff: [0, 0, 0],
    yaw: orbit.yaw,
    pitch: -orbit.pitch,
    dt,
    minDist: 0,
    aiming: (ent.animFlags & AnimFlags.AIM) !== 0,
    roll: 0,
    fovAdd: 0,
    collide: (o, d, m) => {
      const hit = stage.world.raycast(o, d, m, stage.pawnId, undefined, { excludeSensors: true })
      return hit ? hit.distance : null
    },
  }
  gameBrain.zoomTo(orbit.dist)
  gameBrain.update(view.camera, f)
  return true
}

// --- The frame. Sim ticks are fixed 60 Hz; the studio just decides how many
// of them a wall-clock frame is worth, which is what the speed control is.
let last = performance.now()
/**
 * One frame, for a stated dt — the rAF loop below is this plus a clock.
 * Exposed as `studio.render(dt)` because a HIDDEN tab gets no animation
 * frames at all (Chrome throttles them to zero), and a script reading the
 * game camera off the bench needs the brain's eases to have settled: a
 * hundred calls of this is a hundred frames whether the window is on screen
 * or not.
 */
const render = (dt: number): void => {
  transport.advance(dt)
  // Draw ONCE per rendered frame, at the fraction of a tick the wall clock has
  // actually reached. `stepOne` draws at alpha 1 because a golden needs the
  // exact tick; a viewer needs the opposite, and without this the tool drew a
  // staircase — measured at 59 of 120 frames advancing no tick at all on a
  // 120 Hz panel, which is the jitter that showed up on fast moves like the
  // wallrun and hid on an idle.
  //
  // dt 0: this re-samples the pose, it does not advance time. Every tick has
  // already contributed its own DT inside `stepOne`.
  //
  // Never while `busy`: a seek or a load is rebuilding the wasm world behind
  // this, and drawing into a freed one is a crash rather than a glitch. While
  // scrubbing, `stepOne`'s own alpha-1 draws are what you see — which is what
  // you want with a hand on the timeline anyway.
  if (!transport.busy) {
    // BEFORE the draw: the rig re-poses every frame off the weapon's streamed
    // transform, so the pose editor's patch has to be in place first.
    poser.apply()
    transport.stage?.draw(transport.alpha, 0)
    // A skin binds asynchronously and the stage only advances while playing,
    // so a paused editor would sit next to a VRM that finished loading with
    // nothing left to attach it — the body stuck as prims at exactly the tick
    // somebody scrubbed to in order to look at it.
    if (!transport.playing) transport.stage?.refreshSkins(dt)
  }
  cluster.sync()
  bar.draw(transport.tick, transport.scenario.ticks)
  bar.range(transport.loopIn, transport.loopOut || 0, transport.scenario.ticks)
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
  if (!(gameCam && !orbit.fp && placeGameCamera(dt))) orbit.place()
  read.draw(fields())
  poser.refresh()
  // The address bar IS the state (../shared/url.ts). Written every frame
  // because the tick changes every frame; `write` skips the DOM call when the
  // string has not actually moved.
  write({
    scenario: transport.scenario.name,
    t: transport.tick,
    filter: needle,
    speed: transport.speed === 1 ? undefined : transport.speed,
    loop: transport.looping ? undefined : '0',
    follow: orbit.follow ? undefined : '0',
    yaw: r3(orbit.yaw),
    pitch: r3(orbit.pitch),
    dist: r3(orbit.dist),
    fp: orbit.fp || undefined,
    tx: orbit.follow ? undefined : r3(orbit.target.x),
    ty: orbit.follow ? undefined : r3(orbit.target.y),
    tz: orbit.follow ? undefined : r3(orbit.target.z),
    gamecam: gameCam || undefined,
    avatars: transport.avatars,
    in: transport.loopIn || undefined,
    out: transport.loopOut || undefined,
  })
  view.render()
}
const frame = (now: number): void => {
  const dt = Math.min(MAX_DT, (now - last) / 1000)
  last = now
  render(dt)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)

// Vite already reloads this page when a pose table changes; the editor simply
// boots straight back into the same scenario. Editing `getup.ts` and seeing
// the difference is the entire point of the tool.
