import { defs } from '../../manifest.sim'
import { FLOOR_LIFT, Orbit, bootView, studioLights } from '../shared/scene'
import * as THREE from 'three'
import { bool, read as readUrl, str, write } from '../shared/url'
import { buildBench, benchBounds, drawnBounds, type Bench } from './bench'
import { inspect } from './inspect'
import { runChecks } from './checks'
import { disposeOverlayMaterials, jointOverlay, wieldOverlay, type Overlay } from './overlay'
import {
  bindKeys,
  button,
  filterField,
  pick,
  readout,
  type Field,
  type Player,
} from '../shared/chrome'
import { shell } from '../shared/shell'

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
 * The subject is one def on a floor of its own (`bench.ts`) — no scenario, no
 * pawn, no script. With `sizes` on, the same def stands beside itself at other
 * heights.
 */

/**
 * Named angles, so a finding can cite one in a URL rather than describe it.
 *
 * The first four are `docs/weapon-hold.md`'s acceptance set for a held pose —
 * front, front-3/4 on the weapon side, profile, rear-3/4. `top` is this tool's
 * own, for reading a footprint.
 */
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

/** The size row, as height multipliers beside the canonical body. Deliberately
 *  the extremes rather than a smooth ramp — a scaling fault shows at the ends
 *  and hides in the middle. `?morph=` in the game offers the same shape. */
const SIZE_ROW = [0.72, 1.3]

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
      'The colliders the sim can actually hit, including the standing doll — which the game\'s own ?physdebug skips',
    toggle: true,
    on: bool(boot, 'collider', false),
  },
)

let overlays: Overlay[] = []

/** Rebuild the socket/cone overlays for the current subject. They read the
 *  live def, so they are torn down and remade rather than updated. */
function refreshOverlays(): void {
  for (const o of overlays) o.dispose()
  overlays = []
  if (!bench) return
  if (socketsBtn.on) {
    const w = wieldOverlay(bench)
    if (w) {
      view.scene.add(w.group)
      overlays.push(w)
    }
  }
  if (conesBtn.on) {
    const j = jointOverlay(bench)
    if (j) {
      view.scene.add(j.group)
      overlays.push(j)
    }
  }
}

const socketsBtn = button('sockets', () => refreshOverlays(), {
  title:
    "A wieldable's own numbers, drawn: grip and support as oriented frames, the muzzle and its ray, the mount's seat. Every one of them is a vector in entity.ts that nothing has ever drawn.",
  toggle: true,
  on: bool(boot, 'sockets', true),
})

const conesBtn = button('cones', () => refreshOverlays(), {
  title: 'The angular limit each joint allows — what the clip viewer means by "N past the cone"',
  toggle: true,
  on: bool(boot, 'cones', false),
})

const sizesBtn = button(
  'sizes',
  () => {
    if (bench) void load(bench.def)
  },
  {
    title: 'The same body at several heights (ADR 0007). A rebuild — a morph is chosen at spawn.',
    toggle: true,
    on: bool(boot, 'sizes', false),
  },
)

const skinBtn = button(
  'skin',
  () => {
    if (bench) void load(bench.def)
  },
  {
    title: 'Bind the VRM the game binds, over the prims it rides. A rebuild — a skin binds at spawn.',
    toggle: true,
    on: bool(boot, 'skin', false),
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
  // What is DRAWN, unioned with the colliders — because the collider layer is
  // a thing a reader turns on and it has to be in shot when they do. Framing
  // on colliders alone cropped the rifle (nineteen prims reaching past one
  // box); framing on the drawn shape alone would crop a hidden collider.
  const box = drawnBounds(bench).union(benchBounds(bench))
  if (box.isEmpty()) return
  const centre = box.getCenter(new THREE.Vector3())
  const radius = box.getSize(new THREE.Vector3()).length() / 2
  const cam = view.camera as THREE.PerspectiveCamera
  const vFov = (cam.fov * Math.PI) / 180
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * cam.aspect)
  orbit.target.copy(centre)
  orbit.dist = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * FRAME_MARGIN
}

/**
 * Put the floor under the subject, once what is drawn stops changing.
 *
 * Only for a subject the bench spawned no ground slab for — a weapon, a prop,
 * anything whose rig does not stand it up. For those the floor is a backdrop
 * rather than a surface anything rests on, so it can go wherever the model
 * ends; for a character it must stay at zero, because that is where physics
 * put the feet.
 *
 * Deferred to the frame loop rather than done at load because a `ViewDef.model`
 * skin arrives whenever its GLB finishes loading, and until it does the drawn
 * shape is not final. Cheap to re-check: it only acts when the answer moves.
 */
let floorPlaced = false
function settleFloor(): void {
  const floor = studioLights?.floor
  if (floorPlaced || !bench || !floor) return
  // Nothing to decide until every skin is in: measuring a half-loaded subject
  // would place the floor twice and re-frame the camera under the reader.
  if (bench.models.binding > 0) return
  floorPlaced = true
  if (bench.posed) {
    floor.position.y = FLOOR_LIFT
    return
  }
  const box = drawnBounds(bench)
  if (box.isEmpty()) return
  floor.position.y = box.min.y - FLOOR_LIFT
  // The framing at load ran before the skin landed, so redo it now that the
  // drawn shape is final. This is the last thing that moves the camera on its
  // own; every later move is the reader's.
  frameSubject()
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

const readFacts = readout()
const readChecks = readout()

/**
 * The sidebar. No deck: nothing here needs the width of the screen, because
 * there is no timeline — which is exactly why this tool was migrated first.
 *
 * Sections are grouped by the QUESTION they answer, not by widget type:
 * what am I drawing (Layers), what is drawn over it (Overlays), where am I
 * standing (Camera), what is true (Facts), what is wrong (Checks).
 */
const ui = shell({
  tool: 'model',
  head: [subjectPick.node, filter.node],
  sections: [
    { id: 'layers', title: 'Layers', body: [primsBtn.node, colliderBtn.node, skinBtn.node] },
    { id: 'overlays', title: 'Overlays', body: [socketsBtn.node, conesBtn.node] },
    { id: 'camera', title: 'Camera', open: false, body: [viewPick.node, sizesBtn.node] },
    { id: 'facts', title: 'Facts', body: [readFacts.node] },
    { id: 'checks', title: 'Checks', body: [readChecks.node] },
  ],
  // Keys only, and only the ones that DO something here: a tool with no
  // timeline binds space and the arrows to nothing worth advertising.
  keys: ['↑', '↓'],
})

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
    bench = await buildBench(name, view.scene, {
      sizes: sizesBtn.on ? SIZE_ROW : undefined,
      avatars: skinBtn.on,
    })
    bench.setPrims(primsBtn.on)
    bench.phys.enabled = colliderBtn.on
    bench.draw()
    refreshOverlays()
    floorPlaced = false
    frameSubject()
  } finally {
    loading = false
  }
}



// --- The readout -----------------------------------------------------------

/**
 * WHAT IS TRUE about the subject — composed geometry, not judgement.
 *
 * Split from the checks below because they are different kinds of statement
 * and now live in different sections: a fact is a measurement of what is
 * there, a check is a claim that something is wrong. Reading them in one
 * undifferentiated run was the readout's oldest weakness.
 */
const factFields = (): Field[] => {
  if (!bench) return [{ label: 'subject', value: 'loading…' }]
  const f = inspect(bench)
  const out: Field[] = [
    { label: 'parts', value: f.counts.ghosted > 0 ? `${f.counts.parts} (${f.counts.ghosted} ghost)` : String(f.counts.parts) },
    { label: 'drawn bones', value: String(f.counts.bones) },
    { label: 'size m', value: f.bounds.size.map((n) => n.toFixed(2)).join(' × ') },
    { label: 'mass kg', value: f.mass.toFixed(1) },
  ]
  if (f.dollParked) {
    // Said out loud because the collider layer draws ghosts and a parked doll
    // is thirteen of them frozen where the body last drove them. Correct, and
    // invisible in the game — see `ModelFacts.dollParked`. Without this the
    // reader is looking at a character beside its own colliders with no
    // explanation, and reasonably calls it a bug.
    out.push({ label: 'doll', value: 'parked — ghosts are stale (ADR 0009)' })
  }
  if (f.divergence) {
    // Not a fault on a weapon — one collision box under nineteen drawn prims is
    // the design. It IS a fault on a character, so the number is shown either
    // way and the reader decides.
    out.push({ label: `furthest from a collider`, value: `${f.divergence.bone} ${f.divergence.max.toFixed(2)} m` })
  }
  if (f.wield) out.push({ label: 'wieldable', value: 'sockets drawn · studio.facts()' })
  return out
}

/** WHAT IS WRONG, if anything. Prose claims made answerable — see
 *  `checks.ts`, which also explains why the same number is a fault on a
 *  weapon and merely a fact on a character. */
const checkFields = (): Field[] => {
  if (!bench) return []
  const out: Field[] = []
  const c = runChecks(bench)
  if (c.unhidden.length > 0) {
    // The loudest possible fault: a collider drawn beside the model that is
    // supposed to replace it. This is what a rifle's collision box looks like
    // when `hideParts` does not land.
    out.push({ label: 'PARTS DRAWN OVER THE MODEL', value: c.unhidden.join(' '), warn: true })
  }
  // Gaps and symmetry are FAULTS on a static rig and merely facts on a posed
  // one — a character's limbs overlap their parents on purpose and its idle is
  // not a mirror image. See `Checks.posed`.
  const float = c.gaps.filter((g) => g.kind === 'float')
  if (!c.posed) {
    out.push(
      float.length === 0
        ? { label: 'seams', value: 'none' }
        : {
            label: `${float.length} float gap${float.length > 1 ? 's' : ''}`,
            value: `${float[0]!.a}→${float[0]!.b} ${(float[0]!.sep * 1000).toFixed(1)} mm`,
            warn: true,
          },
    )
    if (c.symmetry.length > 0) {
      out.push({
        label: `${c.symmetry.length} asymmetric`,
        value: `${c.symmetry[0]!.pair} ${(c.symmetry[0]!.off * 1000).toFixed(1)} mm`,
        warn: true,
      })
    }
  } else if (float.length > 0) {
    out.push({
      label: `${float.length} gap${float.length > 1 ? 's' : ''} (posed)`,
      value: `${float[0]!.a}→${float[0]!.b} ${(float[0]!.sep * 1000).toFixed(1)} mm`,
    })
  }
  return out
}

// --- Boot ------------------------------------------------------------------

await load(booted)
applyView(viewPick.value)

;(globalThis as unknown as { studio: unknown }).studio = {
  tool: 'model',
  get bench() {
    return bench
  },
  orbit,
  view,
  /** The composed truth about the subject — see `inspect.ts`. This is the
   *  half of the tool that serves an agent rather than a pair of eyes. */
  facts: () => (bench ? inspect(bench) : null),
  /**
   * The eye-tests as arithmetic — float gaps between neighbouring prims,
   * left/right asymmetry, colliders drawn over the model they should hide.
   * A finding here is meant to graduate into `site/test/`, not to live in a
   * dev tool forever.
   */
  checks: () => (bench ? runChecks(bench) : null),
  load,
}

addEventListener('beforeunload', () => {
  for (const o of overlays) o.dispose()
  disposeOverlayMaterials()
})

const frame = (): void => {
  // The subject is frozen, so there is no sim to advance — but the renderers
  // still have to be asked, because a skin binds asynchronously and a lamp or
  // a fade animates. One draw per frame, at alpha 1 and dt 0: the sim has not
  // moved, so neither may the rig's own gait clock (see `bench.ts`).
  if (!loading) {
    bench?.draw()
    settleFloor()
  }
  orbit.place()
  turnKeyToEye()
  const checks = checkFields()
  readFacts.draw(factFields())
  readChecks.draw(checks.length > 0 ? checks : [{ label: 'clear', value: 'nothing to report' }])
  // A SHUT section still has to answer its question, which is the only reason
  // closing one is free. `Camera · three-quarter`, `Checks · 2`.
  ui.section('camera')?.setBadge(viewPick.value)
  ui.section('checks')?.setBadge(
    checks.filter((f) => f.warn === true).length > 0
      ? String(checks.filter((f) => f.warn === true).length)
      : null,
  )
  write({
    def: bench?.def,
    view: viewPick.value,
    filter: needle,
    prims: primsBtn.on ? undefined : '0',
    collider: colliderBtn.on,
    sockets: socketsBtn.on ? undefined : '0',
    cones: conesBtn.on,
    sizes: sizesBtn.on,
    skin: skinBtn.on,
  })
  view.render()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
