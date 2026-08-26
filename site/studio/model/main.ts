import { defs } from '../../manifest.sim'
import { MAX_DT, Orbit, bootView, studioLights } from '../shared/scene'
import * as THREE from 'three'
import { bool, read as readUrl, str, write } from '../shared/url'
import { buildBench, benchBounds, type Bench } from './bench'
import { inspect } from './inspect'
import {
  bindKeys,
  button,
  chrome,
  crumb,
  filterField,
  hint,
  pick,
  readout,
  spacer,
  toolbar,
  type Field,
  type Player,
} from '../shared/chrome'

/**
 * THE MODEL BENCH — the studio's third tool (docs/studio-model.md).
 *
 * `/studio/anim/` answers what a MOTION looks like. `/studio/clip/` answers
 * what the animator made and whether the retarget kept it. Neither answers the
 * question this one exists for:
 *
 *   **what IS this thing, and do its representations agree?**
 *
 * Every drawable thing here exists in up to four of them — the COLLIDER the
 * sim can hit, the PRIMS that draw, the render-only RIG bones, and a SKIN over
 * the top — and bugs live in the gaps. The rifle is nineteen hand-authored
 * prims over a single collision box; a pawn is 14 sim parts, 27 drawn bones and
 * 14 tracks relating them. Nothing showed two of those at once until now.
 *
 * The subject is one def, alone, frozen at the origin (`bench.ts`). No
 * scenario, no pawn, no script — and no `SCENARIOS` entry, which is what keeps
 * this tool at zero risk to the goldens.
 */

/** The four angles `docs/weapon-hold.md` prescribes for judging a held pose:
 *  front, front-3/4 on the weapon side, profile, rear-3/4. Named after the
 *  judgement rather than the number, so a finding can cite one. */
const VIEWS: Record<string, { yaw: number; pitch: number }> = {
  front: { yaw: 0, pitch: 0.12 },
  'three-quarter': { yaw: 0.7, pitch: 0.18 },
  profile: { yaw: Math.PI / 2, pitch: 0.08 },
  rear: { yaw: Math.PI * 0.78, pitch: 0.18 },
  top: { yaw: 0.7, pitch: 1.2 },
}

/** Air around the subject once it is fitted, as a multiple of the distance
 *  that would touch its bounding sphere to the frame edges. A silhouette is
 *  read against its surroundings, so it should not fill the viewport. */
const FRAME_MARGIN = 1.25

/**
 * Where the key light sits relative to the EYE, in radians — up and to the
 * left of wherever you are looking from.
 *
 * A bench turns one object in the hand, so a light fixed in world space means
 * half of every orbit is spent looking at the shadow side. Every model viewer
 * solves this the same way and so does this one: the key follows the camera,
 * offset far enough that the object still has a lit side and a shaded one
 * (a light ON the eye flattens the form completely, which is the failure mode
 * of a naive headlight).
 *
 * The FILL and RIM stay where `studioEnvironment` put them, so the object
 * keeps a consistent bounce and a consistent edge as it turns.
 */
const KEY_OFF_YAW = 0.6
const KEY_OFF_PITCH = 0.5

const boot = readUrl()
let needle = str(boot, 'filter', '')

const view = await bootView({ bench: true })
const orbit = new Orbit(view.renderer.domElement, view.camera)
orbit.follow = false

let bench: Bench | null = null
/** Serialised the way `Transport.load` is, and for the same reason: two worlds
 *  in flight free the same wasm heap twice. */
let loading = false

// --- The subject list ------------------------------------------------------

/**
 * Every registered def, grouped.
 *
 * The groups are this tool's own, because the manifest has no opinion — and the
 * ordering is the order the plan argues they earn their keep, weapons first.
 */
const GROUP_OF = (name: string): string =>
  /rifle|deagle|pistol/.test(name) ? 'Weapons'
  : /pawn|zombie|director|wisp|powerup/.test(name) ? 'Characters'
  : /truck|trailer/.test(name) ? 'Vehicles'
  : /carpark|office|warehouse|workshop|platform|exitsign|ground/.test(name) ? 'World'
  : 'Props'

const GROUPS = ['Weapons', 'Characters', 'Vehicles', 'Props', 'World'] as const

const subjectPick = pick('Subject', (name) => void load(name), { subject: true })

function fillList(): string {
  const all = Object.keys(defs).sort()
  const shown = GROUPS.flatMap((group) =>
    all
      .filter((n) => GROUP_OF(n) === group && (needle === '' || n.toLowerCase().includes(needle)))
      .map((n) => ({ value: n, label: n, group })),
  )
  return subjectPick.set(shown)
}

const filter = filterField('filter…', (v) => {
  needle = v
  const chosen = fillList()
  if (chosen !== '' && bench !== null && chosen !== bench.def) void load(chosen)
})
filter.value = needle

const listed = fillList()
const wanted = str(boot, 'def', listed)
const booted = Object.prototype.hasOwnProperty.call(defs, wanted) ? wanted : listed
// A named ?def= wins over the filter and drops it, the same precedence the
// anim editor uses — otherwise the picker renders blank beside a loaded thing.
if (!subjectPick.values.includes(booted)) {
  needle = ''
  filter.value = ''
  fillList()
}
subjectPick.value = booted

// --- Layers ----------------------------------------------------------------

const primsBtn = button(
  'prims',
  (on) => {
    bench?.setPrims(on)
  },
  { title: 'The drawn model — prim bones and un-hidden parts', toggle: true, on: bool(boot, 'prims', true) },
)

const colliderBtn = button(
  'collider',
  (on) => {
    if (bench) bench.phys.enabled = on
  },
  {
    title:
      'The colliders the sim can actually hit, INCLUDING the standing doll — which every other tool in the repo skips',
    toggle: true,
    on: bool(boot, 'collider', false),
  },
)

// --- The camera ------------------------------------------------------------

const viewPick = pick('Angle', (name) => applyView(name))
viewPick.set(Object.keys(VIEWS).map((v) => ({ value: v, label: v })))
viewPick.value = str(boot, 'view', 'three-quarter')

function applyView(name: string): void {
  const v = VIEWS[name]
  if (!v) return
  orbit.yaw = v.yaw
  orbit.pitch = v.pitch
  frameSubject()
}

/**
 * Put the whole subject in shot, whatever its size — a rifle is 0.95 m and a
 * warehouse is fifty.
 *
 * Fits the subject's BOUNDING SPHERE to the frustum, using the camera's real
 * fov and aspect, rather than multiplying its longest side by a taste factor.
 * The world runs a 75° vertical fov, which is wide: a multiplier tuned to look
 * right at 50° leaves the subject a fifth of the height it should be, which is
 * exactly what the first cut did.
 *
 * The binding constraint is whichever of the two axes is tighter — vertical on
 * a wide window, horizontal on a tall one — so it takes the max of both.
 */
function frameSubject(): void {
  if (!bench) return
  const box = benchBounds(bench)
  if (box.isEmpty()) return
  const centre = box.getCenter(new THREE.Vector3())
  const radius = box.getSize(new THREE.Vector3()).length() / 2
  const cam = view.camera as THREE.PerspectiveCamera
  const vFov = (cam.fov * Math.PI) / 180
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * cam.aspect)
  orbit.target.copy(centre)
  orbit.dist = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * FRAME_MARGIN
}

/** Swing the key light to sit up-and-left of the current eye. */
const keyDir = new THREE.Vector3()
function turnKeyToEye(): void {
  const key = studioLights?.key
  if (!key) return
  keyDir
    .setFromSphericalCoords(1, Math.PI / 2 - (orbit.pitch + KEY_OFF_PITCH), orbit.yaw + KEY_OFF_YAW)
    .multiplyScalar(orbit.dist + 4)
    .add(orbit.target)
  key.position.copy(keyDir)
  key.target.position.copy(orbit.target)
  key.target.updateMatrixWorld()
}

const read = readout()

chrome(
  toolbar(crumb('model'), subjectPick.node, filter.node, spacer(), primsBtn.node, colliderBtn.node),
  toolbar(viewPick.node, spacer(), hint('drag to orbit', 'wheel to zoom')),
  read.node,
)

/**
 * A `Player` with nothing to play.
 *
 * The chrome binds one contract and the keyboard is bound against it, so a tool
 * with no timeline still implements it — and gets ↑/↓ subject stepping for
 * free, which is the only part of it that means anything here. The transport
 * cluster is simply not put in the toolbar.
 */
const player: Player = {
  playing: false,
  toggle() {},
  pause() {},
  step() {},
  seek() {},
  pos: 0,
  length: 1,
  speed: 1,
  loop: false,
  subject(d) {
    const next = subjectPick.step(bench?.def ?? subjectPick.value, d)
    if (next === undefined) return
    subjectPick.value = next
    void load(next)
  },
}
bindKeys(player)

// --- Loading a subject -----------------------------------------------------

async function load(name: string): Promise<void> {
  while (loading) await new Promise((r) => setTimeout(r, 0))
  loading = true
  try {
    bench?.dispose()
    bench = null
    bench = await buildBench(name, view.scene)
    bench.setPrims(primsBtn.on)
    bench.phys.enabled = colliderBtn.on
    bench.draw()
    frameSubject()
  } finally {
    loading = false
  }
}

// --- The readout -----------------------------------------------------------

const fields = (): Field[] => {
  if (!bench) return [{ label: 'subject', value: 'loading…' }]
  const f = inspect(bench)
  const out: Field[] = [
    { label: 'parts', value: f.counts.ghosted > 0 ? `${f.counts.parts} (${f.counts.ghosted} ghost)` : String(f.counts.parts) },
    { label: 'drawn bones', value: String(f.counts.bones) },
    { label: 'size m', value: f.bounds.size.map((n) => n.toFixed(2)).join(' × ') },
    { label: 'mass kg', value: f.mass.toFixed(1) },
  ]
  if (f.divergence) {
    // Not a fault on a weapon — one collision box under nineteen drawn prims is
    // the design. It IS a fault on a character, so the number is shown either
    // way and the reader decides.
    out.push({ label: `furthest from a collider`, value: `${f.divergence.bone} ${f.divergence.max.toFixed(2)} m` })
  }
  if (f.wield) out.push({ label: 'wieldable', value: 'sockets in studio.facts()' })
  return out
}

// --- Boot ------------------------------------------------------------------

await load(booted)
applyView(viewPick.value)

;(globalThis as unknown as { studio: unknown }).studio = {
  get bench() {
    return bench
  },
  orbit,
  view,
  /** The composed truth about the subject — see `inspect.ts`. This is the
   *  half of the tool that serves an agent rather than a pair of eyes. */
  facts: () => (bench ? inspect(bench) : null),
  load,
}

let last = performance.now()
const frame = (now: number): void => {
  // Clamped like the other tools even though nothing here integrates time — a
  // backgrounded tab must not hand the rig a multi-second step if one is ever
  // added below.
  void Math.min(MAX_DT, (now - last) / 1000)
  last = now
  // The subject is frozen, so there is no sim to advance — but the rig still
  // has to be asked, because a def with a `biped` rig poses itself and a lamp
  // or a fade animates. One draw per frame, at alpha 1.
  if (!loading) bench?.draw()
  orbit.place()
  turnKeyToEye()
  read.draw(fields())
  write({
    def: bench?.def,
    view: viewPick.value,
    filter: needle,
    prims: primsBtn.on ? undefined : '0',
    collider: colliderBtn.on,
  })
  view.render()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
