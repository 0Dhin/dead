import * as THREE from 'three'
import { MAX_DT, Orbit, bootView, studioLights } from '../shared/scene'
import { el, fill } from '../shared/dom'
import { bool, num, read as readUrl, str, write } from '../shared/url'
import { shell, row } from '../shared/shell'
import {
  bindKeys,
  button,
  filterField,
  pick,
  readout,
  tag,
  type Field,
  type Player,
} from '../shared/chrome'
import { FlowDebug } from '../../../packages/client/src/render/flow-debug'
import { buildPalette } from '../../../packages/client/src/render/palette'
import { defs } from '../../manifest.sim'
import { catalog } from '../shared/catalog'
import { views } from '../../manifest.client'
import {
  DEFAULT_MOOD,
  MOODS,
  MOOD_IDS,
  TOD_CYCLE_INDEX,
  TOD_LABELS,
  TOD_PHASES,
  isMoodId,
} from '../../../content/world/mood.view'
import type { Placement } from '../../../content/world/layout'
import { STAMPS, TERRAIN } from '../../../content/world/terrain'
import { POOL_DEPTH_DEFAULT, poolSpill, poolsOf, terrainHeightAt, worstGradeIn, type TerrainRecipe, type TerrainStamp } from '../../../content/terrain/kit'
import { FLOW_MAX_GRADE } from '../../../packages/engine/src/sim/flow'
import { HORDE_POP } from '../../../content/creatures/kit'
import { makeTerrainView, type TerrainView } from '../../../content/world/terrain.view'
import { buildWorldStage, STEP_TICKS, type WorldStage } from './stage'
import { gizmo } from './gizmo'
import { layers } from './layers'
import { pick as pickEntity, selection } from './select'
import { asSource, changesIn, planFor, samePlacement } from './emit'
import { inspector, labelled } from './inspect'
import { planIsEmpty, terrainAsSource, terrainChanges, terrainPlanFor } from './terrain-emit'
import { cloneRecipe, terrainPanel } from './terrain-panel'

/**
 * THE WORLD TOOL — *where does everything go, and does the map still work?*
 *
 * The fourth studio tool, and the first one whose subject is not a thing but
 * an arrangement of things. `docs/studio.md` has the table it joins; what is
 * worth knowing before reading this file is the two calls that make it
 * different from its three siblings.
 *
 * ── 1. IT WEARS THE WORLD'S OWN LIGHT, NOT THE STUDIO'S ──
 *
 * `studioEnvironment()` exists because a character's SILHOUETTE has to be
 * judged against a neutral sweep, and that reasoning is exactly right for the
 * three tools that show one subject. It is wrong here. This tool's subject is
 * the world, and a map judged under a lighting rig nobody ships is a map
 * judged wrong — the whole question "is this readable at night, is the car
 * park a black hole under `blackout`" is a question about the game's own mood
 * table (ADR 0054), which the studio's room deliberately does not have.
 *
 * So the default is `environment(view)`: the game's sky, its moods, its post
 * chain, its volumetrics. `?look=studio` falls back to the neutral room, for
 * when the question is geometry rather than atmosphere and the night is in the
 * way. The CHROME is unchanged studio ink either way — ADR 0055 is about the
 * interface, and this is the room.
 *
 * ── 2. IT EDITS, WHICH NO OTHER TOOL DOES ──
 *
 * `stage.ts` has the editing contract (time does not advance; a commit is a
 * despawn and a respawn; the flow raster therefore re-derives itself on every
 * release). `emit.ts` has the write-back contract (lines by index, so the
 * author's file survives). What is here is the part that is actually about
 * being a tool: what is selected, which layers are on, and what the sidebar
 * says.
 */

/**
 * How far the wheel may pull back, in metres.
 *
 * The map spans about 180 m corner to corner — the car park sits at x −82 and
 * the workshop reaches x 61. Holding all of it in the PLAN view is what sets
 * this: that view is a 24° lens, so its ground coverage is `2·d·tan(12°)`, and
 * 180 m of it needs `d ≈ 425`. 600 leaves room to pull back past the edges,
 * which is where you stand to see whether the whole thing reads.
 */
const MAX_DIST = 600

/** Where the camera starts on a first visit: high, back, and looking at the
 *  plaza rather than at the origin, which is under the platform. */
const HOME = { yaw: 0.6, pitch: 0.72, dist: 96, target: new THREE.Vector3(0, 0, -6) }

/**
 * The tool's own keys, on top of the studio's shared set.
 *
 * `shift-drag` is in here despite not being a key: panning is the one gesture
 * a reader cannot discover from this panel, an orbit-only viewport being what
 * every other studio tool has trained them to expect.
 */
const KEYS = ['\\', 'F frame', 'G plan', 'X delete', 'ctrl+Z undo', 'ctrl+S save', 'shift-drag pan'] as const

const boot = readUrl()

/**
 * THE TOOL OPENS AT NOON, and this is the line that does it.
 *
 * The game's own default is the LIVE day cycle (`TOD_CYCLE_INDEX`), which is
 * right for playing and wrong for editing in two ways: the light changes under
 * you while you work, and something like half of the cycle is a night in which
 * the plan view of this map is very close to a black rectangle. Measured, not
 * assumed — `?tod=0.12` from 140 m up shows outlines and nothing else.
 *
 * So the tool pins Noon unless the URL says otherwise. It is written into the
 * query string rather than passed as an argument because that is the only
 * surface `environment.view.ts` offers — `bootTod` reads `location.search` when
 * `environment()` is called — and doing it HERE, before the dynamic import
 * below, means no reload. The picker then shows Noon because it reads the same
 * parameter, so the sidebar and the sky agree at boot rather than after the
 * first change.
 *
 * `?tod=` still wins, and Live is still one pick away.
 */
const NOON = String(TOD_PHASES[2])
pin('tod', NOON)

/**
 * …AND THE MOOD, for a second reason that is a trap rather than a preference.
 *
 * `bootMood()` falls back to the REMEMBERED setting when `?mood` is absent, and
 * the studio shares an origin with the game in dev — so a mood the player last
 * chose in the menu drives the editor's sky while the sidebar's picker, which
 * only reads the URL, goes on saying `deadlight`. Caught exactly that way:
 * `schizo.setting.mood` was `1`, the map was lit for golden hour, and the panel
 * disagreed with the window.
 *
 * `shell.ts` states the general shape of this ("a dev tool never writes into a
 * key the game reads"); this is the other half, which is that a dev tool must
 * not silently READ one either. Pinning the parameter makes the tool's default
 * explicit and the picker truthful, and `?mood=` still wins.
 */
pin('mood', DEFAULT_MOOD)

/** Write a query parameter the tool needs a definite value for, before
 *  anything reads `location.search`. No reload: the environment is imported
 *  below. */
function pin(key: string, value: string): void {
  if (boot.has(key)) return
  const q = new URLSearchParams(location.search)
  q.set(key, value)
  history.replaceState(null, '', `${location.pathname}?${q.toString()}`)
  boot.set(key, value)
}

const view = await bootView({ bench: false })
const orbit = new Orbit(view.renderer.domElement, view.camera)
orbit.maxDist = MAX_DIST
orbit.panEnabled = true
orbit.follow = false
// THE CAMERA, IN THREE PASSES, and the order is load-bearing both times it
// was got wrong. `Orbit.plan` is not a flag — it rewrites `pitch` and scales
// `dist` together, because a lens change that did not move the camera would be
// a 3.6× zoom rather than a plan view. So:
//
//  1. the first-visit defaults;
//  2. the plan toggle, which derives a pitch and a distance from them;
//  3. anything the URL actually PINNED, which wins over both.
//
// Applying the URL before (2) let the toggle re-scale a distance the URL had
// already been written with, so reloading a plan-view link zoomed out 3.6×
// every time. Applying it before (2) the other way round let the toggle
// overwrite a pinned pitch, so `?plan=1` came back as a three-quarter view.
// `has` rather than a fallback is what separates "pinned" from "absent".
orbit.yaw = HOME.yaw
orbit.pitch = HOME.pitch
orbit.dist = HOME.dist
orbit.target.copy(HOME.target)
if (bool(boot, 'plan', false)) orbit.plan = true
if (boot.has('yaw')) orbit.yaw = num(boot, 'yaw', orbit.yaw)
if (boot.has('pitch')) orbit.pitch = num(boot, 'pitch', orbit.pitch)
if (boot.has('dist')) orbit.dist = num(boot, 'dist', orbit.dist)
if (boot.has('tx')) {
  orbit.target.set(num(boot, 'tx', 0), num(boot, 'ty', 0), num(boot, 'tz', 0))
}

/**
 * THE GAME'S OWN LOOK, loaded lazily and only when asked for.
 *
 * A dynamic import because `environment.view.ts` reaches the whole post stack
 * — bloom, god rays, volumetrics, the mist node — and `?look=studio` should
 * not pay for a graph it is not going to build.
 */
let gameEnv: { update?: (f: never) => void; settings?: unknown } | null = null
const lookMode = str(boot, 'look', 'world')
if (lookMode === 'world') {
  const { environment } = await import('../../../content/world/environment.view')
  gameEnv = environment(view) as unknown as typeof gameEnv
  // The studio's own floor disc belongs to the studio's room. With the game's
  // environment up, the world's own ground is what you are standing on and a
  // second floor 2 cm above it is a 160 m grey disc through the middle of the
  // map.
  if (studioLights) studioLights.floor.visible = false
}
/**
 * THE GROUND IN THE NEUTRAL ROOM. The terrain is drawn by the game's
 * environment, so under `?look=studio` there would be no ground at all — a
 * map floating in a grey void, with its buildings 44 m above the catch net.
 * The room gets its own terrain view (no grass: the room is for geometry).
 */
const roomTerrain: TerrainView | null = lookMode === 'world' ? null : makeTerrainView(view)

// One FlowDebug for the page, not one per stage: it caches nothing per world
// (it re-reads the raster on its own cadence) and has no `dispose`, so the
// stage hands it a world every frame across as many rebuilds as the population
// toggle causes. See the note at the bottom of `stage.ts`.
const flowDebug = new FlowDebug(view.scene)
const overlays = layers()
view.scene.add(overlays.group)
const marks = selection()
view.scene.add(marks.group)
const handle = gizmo()
view.scene.add(handle.group)

const caster = new THREE.Raycaster()
const ndc = new THREE.Vector2()
let stage: WorldStage | null = null
let sel = -1
let needle = str(boot, 'filter', '')
let stamp: string | null = null
/**
 * THE GROUND'S WORKING RECIPE (ADR 0094) — a copy of `TERRAIN`, edited in
 * place through the terrain panel and re-spawned on every change. The file
 * is not written until a save; `stampOrigins` is the stamps' `origins`, for
 * the same reason the placements keep one.
 */
let recipe: TerrainRecipe = cloneRecipe(TERRAIN)
let stampOrigins: Array<number | null> = STAMPS.map((_, i) => i)
/** The selected stamp, or −1. Exclusive with `sel`: the gizmo serves one. */
let stampSel = -1
/** The recipe's worst grade in the horde's band, recomputed on change. */
let gradeWorst = 0
/**
 * How many entries differ from the file — DERIVED, never a flag.
 *
 * It was a `dirty` boolean set by every mutating path and cleared by `save`,
 * which is one place to forget per path and, worse, unfixable by UNDO: undoing
 * back to the original map left the panel still claiming unsaved work. The
 * change list already computes the truth every frame, so the tag reads that
 * instead and cannot disagree with the list printed underneath it.
 */
let changeCount = 0
/** Which list rows differ from the file, so a reader can see WHICH of the
 *  twenty-two they have touched without reading the change list and matching
 *  names by eye. */
let changed = new Set<number>()
/** The change list as last painted, so a frame that changed nothing writes no
 *  DOM. Same memo the readout and the timeline keep. */
let paintedChanges = ''

/*
 * EVERY MUTABLE MODULE VALUE IS DECLARED ABOVE THIS LINE, and that is a rule
 * rather than a tidiness preference. The tool's functions are hoisted and its
 * boot sequence calls them, so a `let` declared beside the function that reads
 * it is a temporal dead zone waiting for the first caller that runs earlier —
 * which has now happened twice: once on the inspector's fields (fixed by
 * moving them to `inspect.ts`) and once on `changed`, which `paintList` reads
 * during the very first `rebuild`. Neither is caught by the typechecker.
 */

// --------------------------------------------------------------------------
// The palette — what can be placed
// --------------------------------------------------------------------------

/**
 * What can be placed, grouped the way the model bench groups it.
 *
 * By CATEGORY, from the tree (`shared/catalog.ts`) — this used to group by
 * "does it have `paletteHints`", which is a real distinction but the wrong one
 * to sort a list by: it put the warehouse and a crate in the same bucket and
 * told a reader nothing about either. The two tools that list defs now group
 * them identically, from one source.
 *
 * `paletteHints` still matters and is still shown: a def that carries them has
 * a ghost footprint and a label somebody chose, which is worth knowing before
 * you drop one. It rides as a mark on the option rather than as the grouping.
 *
 * `ground` is excluded because there is exactly one and it is the world.
 */
const HINTED = new Set(buildPalette(defs, views).map((p) => p.def))
// …and `terrain` for the same reason: one per world, edited through its own
// panel rather than placed.
const PLACEABLE = catalog().filter((it) => it.value !== 'ground' && it.value !== 'terrain')

// --------------------------------------------------------------------------
// Chrome
// --------------------------------------------------------------------------

/**
 * THE SUBJECT LINE — what you are looking at, at title size.
 *
 * A plain element rather than the `pick` the other tools use, because this
 * tool has exactly one world and a `<select>` holding one option is a control
 * that looks interactive and is not. What it shows instead is the SELECTION,
 * which is the thing that actually varies here — so the panel's focal point
 * tracks the work rather than printing a constant.
 */
const subject = el('div', { class: 'wt-subject', text: 'the shipped map' })

const dirtyTag = tag('saved')
const filter = filterField('narrow the list', (v) => {
  needle = v
  paintList()
})

const list = el('div', { class: 'wt-list' })
const changeList = el('div', { class: 'wt-changes' })
const read = readout()

const modePick = pick('Population to preview', (v) => {
  overlays.seedMode = v === 'sandbox' ? 'sandbox' : 'survival'
  void rebuild()
})
modePick.set([
  // "none" still runs `bootstrap`, which still seeds the default mode — so a
  // bodyless Director exists and the entity count is one above the placement
  // count. Labelled rather than special-cased: not calling `seedMode` would
  // mean not calling the real bootstrap, which is the promise this tool rests
  // on.
  { value: 'none', label: 'none — no bodies' },
  { value: 'survival', label: 'survival — the director' },
  { value: 'sandbox', label: 'sandbox — a fixed field' },
])
modePick.value = str(boot, 'pop', 'none')

const hordeField = el('input', {
  class: 'wt-num',
  attrs: { type: 'number', min: '0', max: '800', step: '10', value: String(num(boot, 'horde', 100)) },
})
hordeField.addEventListener('change', () => {
  overlays.seedCount = Number(hordeField.value)
  if (modePick.value !== 'none') void rebuild()
})

const moodPick = pick('The look the map is judged under', (v) => {
  applyMood(v, todPick.value)
})
moodPick.set(MOOD_IDS.map((id) => ({ value: id, label: MOODS[id].label })))
const bootMood = str(boot, 'mood', DEFAULT_MOOD)
moodPick.value = isMoodId(bootMood) ? bootMood : DEFAULT_MOOD

/**
 * Time of day, in the GAME'S OWN vocabulary.
 *
 * `?tod` is a raw PHASE (0…1), not an index into `TOD_LABELS` — the parameter
 * exists so a sweep can land between the named stops, which is exactly what
 * tuning a mood needs. The first cut of this picker wrote the index and the
 * environment read it as a phase of `4`, so every stop but Live meant the same
 * thing: nothing.
 *
 * So the option VALUES are phases, and `live` is the absence of a pin rather
 * than a phase — `TOD_PHASES[0]` is deliberately negative for callers who
 * forget that. A link copied out of this tool therefore means the same thing
 * to the game, which is the point of using its parameter rather than one of
 * our own.
 */
const todPick = pick('Time of day', (v) => applyMood(moodPick.value, v))
todPick.set(
  TOD_LABELS.map((label, i) => ({
    value: i === TOD_CYCLE_INDEX ? 'live' : String(TOD_PHASES[i]),
    label,
  })),
)
todPick.value = str(boot, 'tod', NOON)

// Under `?look=studio` there is no mood to change — the neutral room has no
// table behind it. Disabled rather than left to fail with a message, because a
// control that answers "not here" is a control that should not have been
// offered.
if (lookMode !== 'world') {
  for (const node of [moodPick.node, todPick.node]) {
    node.classList.add('off')
    node.querySelector('select')?.setAttribute('disabled', 'true')
  }
}

const flowBtn = button('flow', (on) => { flowDebug.enabled = on }, {
  title: 'The nav raster the horde walks — blocked cells',
  toggle: true,
  on: bool(boot, 'flow', false),
})
const colBtn = button('colliders', (on) => { if (stage) stage.phys.enabled = on }, {
  title: 'What the sim can actually hit',
  toggle: true,
  on: bool(boot, 'col', false),
})
const shellBtn = button('shells', (on) => { overlays.showShells = on }, {
  title: 'The boxes no body may spawn inside',
  toggle: true,
  on: bool(boot, 'shells', true),
})
const seedBtn = button('seed field', (on) => { overlays.showSeed = on }, {
  title: 'Where a mode puts bodies',
  toggle: true,
  on: bool(boot, 'seed', false),
})
const stampBtn = button('stamps', (on) => { overlays.showStamps = on; paintStamps() }, {
  title: "The terrain's stamps — edge and skirt",
  toggle: true,
  on: bool(boot, 'stamps', true),
})
const planBtn = button('plan view', (on) => { orbit.plan = on }, {
  title: 'Top-down through a long lens (G)',
  toggle: true,
  on: bool(boot, 'plan', false),
})
const snapBtn = button('snap', (on) => {
  handle.snap = on ? 0.25 : 0
  handle.yawStep = on ? Math.PI / 12 : 0
}, { title: 'Round drags to 0.25 m and 15°', toggle: true, on: bool(boot, 'snap', true) })

const stepBtn = button('step ¼s', () => {
  stage?.step(STEP_TICKS)
  say('stepped — what you see is where physics put it, not what the table says')
}, { title: `Run ${STEP_TICKS} sim ticks: does it come to rest where you meant?` })

const resetBtn = button('reset', () => {
  void rebuild().then(() => say('back to the authored positions — your edits are kept'))
}, { title: 'Undo the stepping: re-spawn from the table' })

const addPick = pick('Place one at the view centre', (v) => {
  if (v !== '' && stage) placeAt(v)
  addPick.value = ''
})
addPick.set([
  { value: '', label: 'add a thing…' },
  ...PLACEABLE.map((it) => ({ ...it, label: HINTED.has(it.value) ? `${it.value} ·` : it.value })),
])

const delBtn = button('remove', () => removeSelected(), { title: 'Delete the selected placement (X)' })
const frameBtn = button('frame', () => frameSelected(), { title: 'Put the selection on screen (F)' })
const homeBtn = button('home', () => {
  orbit.yaw = HOME.yaw
  orbit.pitch = HOME.pitch
  orbit.dist = HOME.dist
  orbit.target.copy(HOME.target)
}, { title: 'Back to the opening view' })

const saveBtn = button('save', () => void save(), {
  title: 'Write the changed lines into content/world/layout.ts and terrain.ts',
})
const copyBtn = button('copy TS', () => {
  if (!stage) return
  const src = [asSource(stage.layout, stage.origins), terrainAsSource(recipe, stampOrigins)].filter(Boolean).join('\n')
  void navigator.clipboard?.writeText(src)
  say(src === '' ? 'nothing changed' : 'the changed lines are on the clipboard')
}, { title: 'The changed entries, to paste by hand' })

const notice = el('div', { class: 'wt-notice' })

/**
 * The placement editor, wired to the three things it is not allowed to know
 * about: which placement is current, how an edit is applied, and where a
 * refusal is reported. See `inspect.ts` for why it is not inline here.
 */
const place = inspector({ current: () => selected(), commit, say })

/** The terrain editor, wired the same way: it never touches the world. */
const terrainUi = terrainPanel({
  recipe: () => recipe,
  stampSel: () => stampSel,
  change: (next, what) => commitRecipe(next, what),
  selectStamp,
  addStamp,
  removeStamp,
  say,
})

const ui = shell({
  tool: 'world',
  head: [row(subject, dirtyTag.node), filter.node],
  sections: [
    { id: 'things', title: 'Things', body: [list, row(addPick.node, delBtn.node)] },
    { id: 'place', title: 'Placement', body: [place.node] },
    { id: 'terrain', title: 'Terrain', open: false, body: [terrainUi.node] },
    { id: 'layers', title: 'Layers', body: [row(flowBtn.node, colBtn.node), row(shellBtn.node, seedBtn.node), row(stampBtn.node)] },
    {
      id: 'population',
      title: 'Population',
      open: false,
      body: [modePick.node, labelled('bodies', hordeField)],
    },
    { id: 'look', title: 'Look', open: false, body: [moodPick.node, todPick.node] },
    {
      id: 'view',
      title: 'View',
      open: false,
      body: [row(planBtn.node, snapBtn.node), row(frameBtn.node, homeBtn.node), row(stepBtn.node, resetBtn.node)],
    },
    { id: 'facts', title: 'Facts', body: [read.node] },
    { id: 'changes', title: 'Changes', body: [changeList, row(saveBtn.node, copyBtn.node), notice] },
  ],
  keys: [...KEYS],
})

/** The placement under the cursor of the whole tool. ONE definition: the
 *  inspector reads it, the readout reads it, the subject line reads it, and a
 *  second copy of `sel >= 0 && stage ? …` is a second chance to get the
 *  bounds check wrong. */
const selected = (): Placement | undefined =>
  stage && sel >= 0 && sel < stage.layout.length ? stage.layout[sel] : undefined

const paintPlacement = (): void => {
  place.paint(selected())
  const p = selected()
  subject.textContent = p ? `${p.def} #${sel}` : 'the shipped map'
}

/** Report what just happened, once, beside the controls that caused it. It
 *  used to also be a readout field, which put the same sentence in two places
 *  and made the Facts section scroll for a message the reader had already seen. */
function say(msg: string): void {
  notice.textContent = msg
}

// --------------------------------------------------------------------------
// The list
// --------------------------------------------------------------------------

function paintList(): void {
  if (!stage) return
  let selectedRow: HTMLElement | undefined
  fill(
    list,
    ...stage.layout
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => needle === '' || p.def.includes(needle) || (p.note ?? '').includes(needle))
      .map(({ p, i }) => {
        const cls = ['wt-item', i === sel ? 'on' : '', changed.has(i) ? 'edited' : '']
        const node = el(
          'button',
          { class: cls.filter(Boolean).join(' '), attrs: { type: 'button' } },
          el('span', { class: 'wt-def', text: p.def }),
          // One decimal, not `Math.round`: the deagle at −1.6 printed as −2,
          // which is a lie at the precision it is shown to.
          el('span', { class: 'wt-at', text: p.pos.map((v) => String(Math.round(v * 10) / 10)).join(' ') }),
        )
        node.addEventListener('click', () => select(i))
        if (i === sel) selectedRow = node
        return node
      }),
  )
  // FOLLOW THE SELECTION. ↑/↓ walks all twenty-two and `F` frames each in the
  // viewport, so a list that did not scroll would leave the panel showing a
  // different thing from the screen — and a reader looking for the row that is
  // lit would find nothing lit at all.
  selectedRow?.scrollIntoView({ block: 'nearest' })
}

// --------------------------------------------------------------------------
// Editing
// --------------------------------------------------------------------------

function select(i: number): void {
  sel = i
  if (i >= 0) stampSel = -1
  if (stage) marks.show(stage, i)
  paintList()
  paintPlacement()
  paintStamps()
  attachHandle()
}

/** The terrain's own placement is not a thing you drag: moving the ground is
 *  a different world, and the studio edits its RECIPE instead. */
const isTerrain = (p: Placement | undefined): boolean => p?.def === 'terrain'

function attachHandle(): void {
  if (stampSel >= 0 && sel < 0 && stampSel < recipe.stamps.length) {
    const st = recipe.stamps[stampSel]!
    handle.attach(new THREE.Vector3(st.x, terrainHeightAt(recipe, st.x, st.z) + 0.2, st.z), 0)
    return
  }
  if (!stage || sel < 0 || isTerrain(stage.layout[sel])) {
    handle.attach(null, 0)
    return
  }
  const p = stage.layout[sel]!
  handle.attach(new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]), p.yaw ?? 0)
}

// --------------------------------------------------------------------------
// The ground (ADR 0094)
// --------------------------------------------------------------------------

const terrainIndex = (): number => stage?.layout.findIndex((p) => p.def === 'terrain') ?? -1

/** The horde's band, swept at 2 m (the test sweeps at 1; this runs on every
 *  edit). */
const worstGrade = (r: TerrainRecipe): number =>
  worstGradeIn(r, Math.max(HORDE_POP.spawnMax, HORDE_POP.despawnDist) + 10, 2)

const paintStamps = (): void => {
  overlays.stamps(recipe, stampSel, (x, z) => terrainHeightAt(recipe, x, z))
}

/** The recipe onto the world: re-spawn the ground, redraw what depends on it. */
function applyRecipe(): void {
  const i = terrainIndex()
  if (stage && i >= 0) stage.reparam(i, recipe as unknown as Placement['params'])
  gradeWorst = worstGrade(recipe)
  paintStamps()
  attachHandle()
}

function commitRecipe(next: TerrainRecipe, what: string, record = true): void {
  const prev = recipe
  if (record) {
    remember(() => {
      commitRecipe(prev, what, false)
      say(`undid: ${what}`)
    })
  }
  recipe = next
  applyRecipe()
}

function selectStamp(i: number): void {
  stampSel = i
  if (i >= 0) {
    sel = -1
    if (stage) marks.show(stage, -1)
    paintList()
    paintPlacement()
  }
  paintStamps()
  attachHandle()
}

function addStamp(kind: TerrainStamp['kind']): void {
  const t = orbit.target
  const next = cloneRecipe(recipe)
  next.stamps = [
    ...next.stamps,
    {
      kind,
      shape: 'disc',
      x: Math.round(t.x),
      z: Math.round(t.z),
      r: kind === 'pool' ? 14 : 12,
      // A pool starts a body-height under the ground it is dug in, so its
      // banks hold from the first frame; a flatten starts AT the ground.
      h:
        kind === 'flatten' ? Math.round(terrainHeightAt(recipe, t.x, t.z) * 2) / 2
        : kind === 'pool' ? Math.round((terrainHeightAt(recipe, t.x, t.z) - 1.8) * 2) / 2
        : 4,
      ...(kind === 'pool' ? { depth: POOL_DEPTH_DEFAULT, wobble: 0.2 } : {}),
      skirt: kind === 'pool' ? 14 : 10,
    },
  ]
  const origins = [...stampOrigins, null]
  const prevOrigins = stampOrigins
  const prev = recipe
  remember(() => {
    recipe = prev
    stampOrigins = prevOrigins
    stampSel = -1
    applyRecipe()
    say(`undid: added a ${kind}`)
  })
  recipe = next
  stampOrigins = origins
  applyRecipe()
  selectStamp(next.stamps.length - 1)
  say(`added a ${kind} at the view centre — drag it, or type its numbers`)
}

function removeStamp(): void {
  if (stampSel < 0 || stampSel >= recipe.stamps.length) {
    say('no stamp selected')
    return
  }
  const i = stampSel
  const prev = recipe
  const prevOrigins = stampOrigins
  const next = cloneRecipe(recipe)
  next.stamps = next.stamps.filter((_, k) => k !== i)
  const origins = [...stampOrigins]
  origins.splice(i, 1)
  remember(() => {
    recipe = prev
    stampOrigins = prevOrigins
    applyRecipe()
    selectStamp(i)
    say('undid: removed a stamp')
  })
  recipe = next
  stampOrigins = origins
  applyRecipe()
  selectStamp(-1)
  say('removed the stamp — ctrl+Z puts it back')
}

/**
 * UNDO — inverse operations, LIFO.
 *
 * An editor without one is an editor you are afraid of, and this one has a
 * delete on a single keypress. Inverses rather than snapshots of the whole
 * table: restoring a snapshot means re-spawning all twenty-two entities and
 * re-rastering the flow field for a change that touched one of them, where the
 * inverse of a move is one more move.
 *
 * Every inverse is recorded with `record: false` so applying it cannot push
 * its own inverse and turn ctrl+Z into a toggle.
 */
const UNDO_DEPTH = 60
const undos: Array<() => void> = []

function remember(inverse: () => void): void {
  undos.push(inverse)
  // Oldest first. A bound rather than a feature: an unbounded stack on a tool
  // left open all day is a leak nobody would ever notice.
  if (undos.length > UNDO_DEPTH) undos.shift()
}

function undo(): void {
  const inverse = undos.pop()
  if (!inverse) {
    say('nothing to undo')
    return
  }
  inverse()
}

/** Everything the scene and the panel have to catch up on after the table
 *  changes. One function, so a new editing verb cannot forget half of it —
 *  which is how the console's `stage.commit` came to leave the tool
 *  half-updated. */
function touched(): void {
  if (!stage) return
  overlays.shells(stage.layout)
  marks.show(stage, sel)
  attachHandle()
  paintList()
  paintPlacement()
}

function commit(next: Placement): void {
  commitAt(sel, next)
}

function commitAt(i: number, next: Placement, record = true): void {
  if (!stage || i < 0 || i >= stage.layout.length) return
  const prev = stage.layout[i]!
  if (record) {
    remember(() => {
      commitAt(i, prev, false)
      select(i)
    })
  }
  stage.commit(i, next)
  touched()
}

function placeAt(def: string): void {
  if (!stage) return
  // At the view's own target, on the ground. A new thing appearing at the
  // world origin — under the platform, off screen — is a new thing you then
  // have to go and find.
  const t = orbit.target
  const next: Placement = { def, pos: [Math.round(t.x * 4) / 4, 0, Math.round(t.z * 4) / 4] }
  const i = stage.add(next)
  remember(() => {
    stage?.remove(i)
    select(-1)
    touched()
    say(`undid: added ${def}`)
  })
  select(i)
  touched()
  say(`added ${def} — drag it, or type its position`)
}

function removeSelected(): void {
  if (stampSel >= 0 && sel < 0) {
    removeStamp()
    return
  }
  const p = selected()
  if (!stage || !p) {
    say('nothing selected')
    return
  }
  if (isTerrain(p)) {
    say('the ground stays — edit its recipe in the Terrain section')
    return
  }
  const i = sel
  const gone = stage.remove(i)
  // `insert`, not `add`: a deleted thing goes back where it was in the table,
  // because ORDER is load-bearing (`layout.ts`) and re-appending the warehouse
  // after the truck would put a loot gun ahead of a staged one.
  remember(() => {
    stage?.insert(i, p, gone?.origin ?? null)
    select(i)
    touched()
    say(`undid: removed ${p.def}`)
  })
  select(-1)
  touched()
  say(`removed ${p.def} — ctrl+Z puts it back`)
}

function frameSelected(): void {
  if (!stage || sel < 0) return
  orbit.frame(stage.boundsOf(sel))
}

/** One POST to the dev server's write endpoint. Returns the CONTENT stamp it
 *  reported (null when the check stayed clean), or throws the refusal. */
async function post(target: 'layout' | 'terrain', plan: unknown): Promise<string | null> {
  const res = await fetch(`/__studio/${target}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(plan),
  })
  const out = (await res.json()) as { ok?: boolean; stamp?: string | null; error?: string }
  if (!res.ok || out.error !== undefined) throw new Error(out.error ?? 'the write was refused')
  return out.stamp ?? null
}

async function save(): Promise<void> {
  if (!stage) return
  const plan = planFor(stage.layout, stage.origins)
  const mapChanged = Object.keys(plan.replace).length > 0 || plan.append.length > 0 || plan.remove.length > 0
  const tPlan = terrainPlanFor(recipe, stampOrigins)
  const groundChanged = !planIsEmpty(tPlan)
  if (!mapChanged && !groundChanged) {
    say('nothing changed')
    return
  }
  say('saving…')
  try {
    // The map first, then the ground: both move the stamp, and the LAST
    // check's answer is the one that describes the tree.
    if (mapChanged) stamp = await post('layout', plan)
    if (groundChanged) stamp = await post('terrain', tPlan)
    say(
      stamp === null
        ? 'written — check is clean, the stamp did not move'
        : `written — paste CONTENT = '${stamp}' into site/config.ts`,
    )
  } catch (e) {
    // The endpoint is dev-only. A tool opened against a built site, or with the
    // plugin removed, still has `copy TS`.
    say(`no write endpoint (${e instanceof Error ? e.message : 'failed'}) — use copy TS`)
  }
}

// --------------------------------------------------------------------------
// The look
// --------------------------------------------------------------------------

/**
 * Drive the mood through the URL parameters `environment.view.ts` already
 * reads, then rebuild the environment.
 *
 * A blunt instrument — the module resolves its boot mood from the query string
 * at import time, so this writes the URL and reloads. That is honest about what
 * the seam actually offers: the mood is exposed to the GAME as a settings row
 * with a live fade, and reaching that from outside would mean the tool holding
 * a reference the environment does not hand out. A reload here costs a second
 * and lands on the same camera, the same selection and the same layers, because
 * all of them are in the URL.
 */
function applyMood(mood: string, tod: string): void {
  if (lookMode !== 'world') {
    say('moods need the world look — drop ?look=studio')
    return
  }
  const q = new URLSearchParams(location.search)
  // `environment.view.ts`'s own parameter names (`MOOD_PARAM` / `TOD_PARAM`),
  // so a link out of this tool means the same thing to the game.
  q.set('mood', mood)
  // `live` is the absence of a pin, so it is the absence of the parameter —
  // writing a sentinel would make the clock stop at whatever the sentinel
  // parsed to.
  if (tod === 'live') q.delete('tod')
  else q.set('tod', tod)
  location.search = q.toString()
}

// --------------------------------------------------------------------------
// Pointer
// --------------------------------------------------------------------------

const canvas = view.renderer.domElement
let downOnHandle = false
/**
 * A drag just ended, so the `click` that follows is not a selection.
 *
 * `pointerup` fires before `click`, and `handle.end()` clears `dragging` in
 * the first — so by the time the click handler asked "was that a drag?" the
 * answer was already no, and every gizmo drag finished by re-picking whatever
 * happened to be under the cursor. Measured: drag the truck, release over the
 * ground, and the selection jumps to `ground`.
 *
 * A latch the click consumes, rather than a timer or a distance check: the two
 * events are guaranteed adjacent, so this is exact rather than a heuristic.
 */
let swallowClick = false

const toNdc = (e: PointerEvent): void => {
  const r = canvas.getBoundingClientRect()
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.shiftKey) return
  toNdc(e)
  caster.setFromCamera(ndc, view.camera)
  downOnHandle = handle.begin(caster, e.clientX, e.clientY)
  // A press on a handle must not also orbit. The Orbit listener has already
  // seen this event, so it is told to let go rather than asked not to look.
  if (downOnHandle) orbit.release()
})

canvas.addEventListener('pointermove', (e) => {
  toNdc(e)
  caster.setFromCamera(ndc, view.camera)
  if (downOnHandle) {
    const change = handle.drag(caster, e.clientX, e.clientY)
    if (change && stampSel >= 0 && sel < 0) {
      // A stamp drag moves only the handle until release: the ground is
      // regenerated on commit, not per pointer event.
      handle.attach(new THREE.Vector3(...change.pos), 0)
    } else if (change && stage && sel >= 0) {
      // A GHOST while dragging, never the real thing: committing per pointer
      // event would despawn and respawn — and re-raster the whole flow field —
      // sixty times a second. `stage.ts` has the reasoning.
      marks.ghost(new THREE.Vector3(...change.pos), change.yaw)
      handle.attach(new THREE.Vector3(...change.pos), change.yaw)
    }
    return
  }
  if (!handle.dragging) handle.hover(caster)
})

const finish = (e: PointerEvent): void => {
  if (!downOnHandle) return
  const wasDragging = handle.dragging
  const change = handle.drag(caster, e.clientX, e.clientY)
  handle.end()
  downOnHandle = false
  marks.ghost(null, 0)
  if (wasDragging && change && stampSel >= 0 && sel < 0) {
    swallowClick = true
    const next = cloneRecipe(recipe)
    const st = next.stamps[stampSel]
    if (st) {
      st.x = change.pos[0]
      st.z = change.pos[2]
      commitRecipe(next, 'moved a stamp')
    }
  } else if (wasDragging && change && stage && sel >= 0) {
    swallowClick = true
    commit({ ...stage.layout[sel]!, pos: change.pos, yaw: change.yaw === 0 ? undefined : change.yaw })
  } else {
    attachHandle()
  }
}
canvas.addEventListener('pointerup', finish)

canvas.addEventListener('click', (e) => {
  // A click that ended a drag is not a selection gesture. See `swallowClick`.
  if (swallowClick) {
    swallowClick = false
    return
  }
  if (handle.dragging || e.shiftKey) return
  toNdc(e)
  if (!stage) return
  const hit = pickEntity(stage, view.camera, ndc, caster)
  // The ground under the cursor is not a selection: clicking the terrain
  // clears rather than selects, so the map's own things stay the subject.
  select(hit >= 0 && isTerrain(stage.layout[hit]) ? -1 : hit)
})

addEventListener('keydown', (e) => {
  // Same typing guard `bindKeys` uses, and for the same reason: inside a field
  // an `x` is an `x`. Ctrl+Z is exempt because inside a field it is the
  // browser's own undo, which is the right one there.
  const focused = document.activeElement
  const typing = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement

  // The two universal gestures, checked BEFORE the modifier guard below.
  const accel = e.ctrlKey || e.metaKey
  if (accel && !e.altKey && !typing) {
    if (e.key === 'z' || e.key === 'Z') undo()
    else if (e.key === 's' || e.key === 'S') void save()
    else return
    e.preventDefault()
    return
  }

  if (typing || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'f' || e.key === 'F') frameSelected()
  else if (e.key === 'g' || e.key === 'G') { planBtn.on = !planBtn.on; orbit.plan = planBtn.on }
  else if (e.key === 'x' || e.key === 'X') removeSelected()
  else if (e.key === 'Escape') {
    select(-1)
    selectStamp(-1)
  }
  else return
  e.preventDefault()
})

// --------------------------------------------------------------------------
// The player contract — one world, so most of it is inert
// --------------------------------------------------------------------------

/**
 * This tool has no timeline, and implements `Player` anyway.
 *
 * The model bench does the same thing and for the same reason: the keyboard is
 * bound ONCE against this interface (`bindKeys`), so a tool that declined it
 * would be a tool where ↑/↓ silently did nothing while doing something
 * everywhere else. Here they step the SELECTION, which is this tool's answer
 * to "the next subject".
 */
const player: Player = {
  playing: false,
  toggle() {},
  pause() {},
  step() {},
  seek() {},
  pos: 0,
  length: 0,
  speed: 1,
  loop: false,
  subject(d) {
    if (!stage || stage.layout.length === 0) return
    const next = sel < 0 ? 0 : (sel + d + stage.layout.length) % stage.layout.length
    select(next)
    frameSelected()
  },
}
bindKeys(player)

// --------------------------------------------------------------------------
// Boot and the frame loop
// --------------------------------------------------------------------------

/**
 * Boot a world, or boot a different one — and CARRY THE UNSAVED EDITS ACROSS.
 *
 * The carrying is not a nicety. `buildWorldStage` seeds its working layout
 * from `LAYOUT`, which is the FILE, so without this every rebuild silently
 * reverted the map to what was on disk. Toggling the population preview or
 * nudging the body count — both of them "let me look at this" gestures, not
 * editing ones — threw away whatever you had moved, with no warning and
 * nothing in the change list to say it had happened.
 *
 * Re-applied entry by entry rather than by rebuilding the world from the
 * working copy, for two reasons. The stage is built by the game's own
 * `bootstrap` and that promise is worth keeping — an editor that spawned the
 * map its own way could disagree with the game about it. And only the entries
 * that actually differ re-spawn, which is usually none and never more than a
 * handful, where a from-scratch rebuild would pay for all twenty-two.
 */
async function rebuild(): Promise<void> {
  const keepSel = sel
  // A deep-enough copy: `pos` is the only nested value a commit replaces.
  const carried = stage?.layout.map((p) => ({ ...p, pos: [...p.pos] as Placement['pos'] })) ?? null
  const carriedOrigins = stage ? [...stage.origins] : null
  stage?.dispose()
  stage = null
  const mode = modePick.value
  stage = await buildWorldStage(view.scene, {
    mode: mode === 'none' ? undefined : (mode as 'survival' | 'sandbox'),
    horde: mode === 'none' ? 0 : Number(hordeField.value),
    avatars: false,
  })
  if (carried && carriedOrigins) reapply(carried, carriedOrigins)
  // The ground too: a fresh stage spawns the FILE's recipe.
  if (terrainChanges(recipe, stampOrigins).length > 0) {
    const i = terrainIndex()
    if (i >= 0) stage.reparam(i, recipe as unknown as Placement['params'])
  }
  gradeWorst = worstGrade(recipe)
  paintStamps()
  stage.phys.enabled = colBtn.on
  overlays.shells(stage.layout)
  overlays.seedCount = Number(hordeField.value)
  // The flow field does not exist until something asks for a goal, and with no
  // pawn on this map nothing ever does. Aiming it at the view is also the more
  // useful question: is the ground I am looking at ground the horde can reach?
  stage.aimFlow(orbit.target.x, orbit.target.z)
  sel = Math.min(keepSel, stage.layout.length - 1)
  select(sel)
}

/**
 * Bring a freshly-built stage's table to `want`, in whichever of two ways is
 * cheaper.
 *
 * A fresh stage is `LAYOUT` with an identity origin map. When the carried edits
 * only MOVED things, the shapes already agree and each differing entry is one
 * re-spawn — usually one or two. When something was added or removed the shapes
 * do not agree and an entry-by-entry alignment would have to shuffle origins it
 * has no way to set, so the table layer is laid down again from scratch. That
 * is twenty-two re-spawns, on an operation that has just built a whole physics
 * world, and it is the honest price for keeping the fast path simple.
 *
 * "Differs" is `samePlacement`, so it means the same thing here as it does to
 * the change list and to the write-back.
 */
function reapply(want: readonly Placement[], wantOrigins: ReadonlyArray<number | null>): void {
  const s = stage
  if (!s) return
  const sameShape =
    wantOrigins.length === s.origins.length && wantOrigins.every((o, i) => o === s.origins[i])
  if (sameShape) {
    for (let i = 0; i < want.length; i++) {
      if (!samePlacement(s.layout[i]!, want[i]!)) s.commit(i, want[i]!)
    }
    return
  }
  // From the END, so each removal leaves the earlier indices valid.
  while (s.layout.length > 0) s.remove(s.layout.length - 1)
  for (let i = 0; i < want.length; i++) s.insert(i, want[i]!, wantOrigins[i] ?? null)
}

// The selection BEFORE the first build, so `rebuild`'s own `select` is the
// only one that runs — it used to select(-1) and then select(?sel), which
// painted the list twice at boot for no reason a reader could see.
sel = num(boot, 'sel', -1)

// The toggles' BOOT state, applied once. `pick.set()` deliberately does not
// fire its `onChange` (filling a list is not a human choosing from it), so
// anything a pick drives has to be synced here or the sidebar and the scene
// disagree until the first click — which is how the seed rings came up drawing
// survival's band with `?pop=sandbox` in the address bar.
overlays.seedMode = modePick.value === 'sandbox' ? 'sandbox' : 'survival'
await rebuild()
flowDebug.enabled = flowBtn.on
overlays.showShells = shellBtn.on
overlays.showSeed = seedBtn.on
handle.snap = snapBtn.on ? 0.25 : 0
handle.yawStep = snapBtn.on ? Math.PI / 12 : 0

let prev = performance.now()
function frame(): void {
  requestAnimationFrame(frame)
  const now = performance.now()
  const dt = Math.min((now - prev) / 1000, MAX_DT)
  prev = now

  orbit.place()
  handle.frame(view.camera)
  if (stage) {
    stage.draw()
    flowDebug.frame(stage.world, orbit.target.x, orbit.target.z)
    gameEnv?.update?.({
      dt,
      world: stage.world,
      playerId: null,
      health: null,
      hitPulse: null,
      aiming: false,
    } as never)
  }
  flattenFog()
  view.render()

  // ORDER: `paintChanges` is what recomputes `changeCount`, so the tag reads
  // this frame's answer rather than the last one's.
  paintChanges()
  dirtyTag.label = changeCount > 0 ? 'unsaved' : 'saved'
  dirtyTag.on = changeCount > 0
  read.draw(facts())
  terrainUi.paint()
  if (stage && roomTerrain) roomTerrain.update(stage.world)
  write({
    sel: sel >= 0 ? sel : undefined,
    filter: needle,
    flow: flowBtn.on,
    col: colBtn.on,
    shells: shellBtn.on ? undefined : '0',
    seed: seedBtn.on,
    stamps: stampBtn.on ? undefined : '0',
    plan: planBtn.on,
    snap: snapBtn.on ? undefined : '0',
    pop: modePick.value === 'none' ? undefined : modePick.value,
    horde: modePick.value === 'none' ? undefined : hordeField.value,
    look: lookMode === 'world' ? undefined : lookMode,
    // Written even at the default, like `tod` and for the same reason: an
    // absent `mood` means "whatever the GAME last remembered", which is not
    // what the picker beside it is showing.
    mood: moodPick.value,
    // Written even at the default, unlike every other key here: the value the
    // environment booted with has to survive a reload, and an absent `tod` is
    // the LIVE cycle rather than Noon.
    tod: todPick.value === 'live' ? undefined : todPick.value,
    yaw: Math.round(orbit.yaw * 1000) / 1000,
    pitch: Math.round(orbit.pitch * 1000) / 1000,
    dist: Math.round(orbit.dist * 10) / 10,
    tx: Math.round(orbit.target.x * 10) / 10,
    ty: Math.round(orbit.target.y * 10) / 10,
    tz: Math.round(orbit.target.z * 10) / 10,
  })
}

/**
 * A PLAN IS A DIAGRAM, so the plan view takes the weather off.
 *
 * The game's fog is tuned for a player standing on the ground, and it is doing
 * its job: `fogFarFor(look)` gives 562 m at noon and 150 m at night, which is
 * how the world closes itself off at a human's eye height. It is also why this
 * tool could not draw the thing a level editor most wants. Measured, from 420 m
 * up at noon — the whole map fits and every building is a grey ghost; at night
 * from 140 m it is a black rectangle.
 *
 * So while the plan view is up, the fog band is pushed past the camera's own
 * distance. It is written AFTER `environment.update`, which rewrites the fog
 * from the mood every frame, and it is undone the moment the plan view is —
 * ordinary orbiting happens inside the fog's own range and looks right, which
 * is the whole reason this tool wears the world's light in the first place.
 *
 * THE MIST TIERS NEED THE OTHER HALF. At a graphics preset with mist on,
 * `applyPost` installs a `scene.fogNode` that overrides `scene.fog` entirely —
 * so flattening the band did nothing and the plan view came out as a white
 * sheet with the buildings barely in it (measured at `gfx=3`). The node is
 * lifted off while the plan is up and put back after, by reference: that is
 * two material-cache invalidations per TOGGLE, the same cost as switching
 * graphics tier, and not the per-frame rebuild the first version of this note
 * talked itself out of.
 */
/** The mist node while it is lifted, so the exact object goes back. Typed as
 *  the scene's own field rather than `unknown`, so putting it back typechecks
 *  without a cast at the assignment. */
let mist: THREE.Scene['fogNode'] = null

const flattenFog = (): void => {
  const scene = view.scene
  if (!orbit.plan) {
    // Leaving the plan view: give the mist back, once.
    if (mist) {
      scene.fogNode = mist
      mist = null
    }
    return
  }
  if (scene.fogNode) {
    mist = scene.fogNode
    scene.fogNode = null
  }
  // A band beginning past everything the camera can see: `dist` is the
  // distance to the TARGET, so the far corners of a plan view sit a little
  // beyond it, and 2× is comfortably clear of them without pushing the band
  // so far that the depth precision suffers.
  const fog = view.scene.fog
  if (fog instanceof THREE.Fog) {
    fog.near = orbit.dist * 2
    fog.far = orbit.dist * 2.4
  }
}

function paintChanges(): void {
  if (!stage) return
  const changes = changesIn(stage.layout, stage.origins)
  const ground = terrainChanges(recipe, stampOrigins)
  changeCount = changes.length + ground.length
  const key = changes.map((c) => `${c.kind}${c.index}${c.detail}`).join('|') + '#' + ground.join('|')
  if (key === paintedChanges) return
  paintedChanges = key
  // The row marks and the change list are two views of ONE answer, so they are
  // computed and repainted together. Separately, they could not stay in step:
  // `changed` was filled here in the frame loop while `paintList` ran from the
  // edit that caused it, so the mark was always one edit behind and the newest
  // one never appeared at all.
  changed = new Set(changes.filter((c) => c.kind !== 'removed').map((c) => c.index))
  paintList()
  ui.section('changes')?.setBadge(changeCount > 0 ? String(changeCount) : null)
  fill(
    changeList,
    ...(changeCount === 0
      ? [el('div', { class: 'wt-none', text: 'nothing changed' })]
      : [
          ...changes.map((c) =>
            el(
              'div',
              { class: 'wt-change' },
              el('span', { class: 'label', text: c.kind }),
              el('span', { class: 'wt-def', text: c.def }),
              el('span', { class: 'value', text: c.detail }),
            ),
          ),
          ...ground.map((g) =>
            el('div', { class: 'wt-change' }, el('span', { class: 'label', text: 'ground' }), el('span', { class: 'wt-def', text: g })),
          ),
        ]),
  )
}

function facts(): Field[] {
  const out: Field[] = []
  if (!stage) return out
  out.push({ label: 'placements', value: String(stage.layout.length) })
  out.push({ label: 'entities', value: String(stage.world.entities.size) })
  if (sel >= 0) {
    const p = stage.layout[sel]!
    const b = stage.boundsOf(sel)
    const size = new THREE.Vector3()
    b.getSize(size)
    out.push({ label: 'selected', value: `${p.def} #${sel}` })
    out.push({ label: 'at', value: p.pos.map((v) => v.toFixed(2)).join('  ') })
    out.push({ label: 'size m', value: [size.x, size.y, size.z].map((v) => v.toFixed(2)).join(' × ') })
    if (p.note !== undefined) out.push({ label: 'note', value: p.note })
  }
  out.push({ label: 'shells', value: String(stage.layout.filter((p) => p.exclude).length) })
  // The ground: its grid, and whether the horde's band still walks. Half the
  // gate is the recipe's own bar (`terrain.test.ts`); past it a spawn on the
  // field may have no route up.
  out.push({ label: 'ground', value: `${recipe.stamps.length} stamps · seed ${recipe.seed}` })
  out.push({
    label: 'worst grade in the horde band',
    value: `${gradeWorst.toFixed(2)} / ${(FLOW_MAX_GRADE / 2).toFixed(2)}`,
    warn: gradeWorst >= FLOW_MAX_GRADE / 2,
  })
  // The water (ADR 0105): each pool's SPILL — how far its surface stands
  // over the ground past its skirt. Positive is water the sim believes in and
  // nothing draws; `water.test.ts` refuses it, so warn before the save does.
  for (const [i, s] of poolsOf(recipe).entries()) {
    const spill = poolSpill(recipe, s)
    out.push({ label: `pool ${i} spill`, value: `${spill.toFixed(2)} m`, warn: spill > 0 })
  }
  // Says so when the plan view has taken the weather off, because it is a
  // departure from what the game draws and a reader comparing the two should
  // know which they are looking at.
  if (orbit.plan) out.push({ label: 'fog', value: mist ? 'mist lifted' : 'flattened' })
  // Reachability is only meaningful once the field has EXPANDED, and it expands
  // on ticks. Saying "step first" beats reporting a `false` that means "the sim
  // has not run" as though it meant "the horde cannot get there".
  //
  // Asked ONCE. It was asked twice — once for the value and again for the warn
  // flag — which is a wasm round trip per frame for an answer already in hand.
  if (stage.stepped) {
    const ent = stage.world.entities.values().next().value
    const reaches = ent?.ctx.flowReaches([orbit.target.x, 0, orbit.target.z]) === true
    out.push({ label: 'horde reaches the view', value: reaches ? 'yes' : 'no', warn: !reaches })
    // THREAT, because it is the one state that invalidates everything above
    // it: after a step the bodies are where physics put them, not where the
    // table says, so the gizmo and the mesh no longer agree.
    out.push({ label: 'stepped — not authored positions', value: `${stage.world.tick} ticks`, warn: true })
  } else {
    out.push({ label: 'horde reaches the view', value: 'step first' })
  }
  if (stamp !== null) out.push({ label: 'CONTENT to paste', value: stamp, warn: true })
  return out
}

frame()

// The console surface, tagged like every other tool's.
Object.assign(globalThis, {
  studio: {
    tool: 'world',
    get stage() {
      return stage
    },
    get layout() {
      return stage?.layout
    },
    get selected() {
      return sel >= 0 ? stage?.layout[sel] : undefined
    },
    /**
     * Move the SELECTED placement, through everything a drag goes through.
     *
     * Exposed because `stage.commit` is not the whole gesture and reaching for
     * it from the console leaves the tool half-updated: the world moves, and
     * the selection outline, the shell overlay and the change list all stay
     * where they were. Found exactly that way. `stage.commit` is still there
     * for anyone who wants only the world.
     */
    move(pos: [number, number, number], yaw?: number) {
      if (!stage || sel < 0) return
      commit({ ...stage.layout[sel]!, pos, yaw })
    },
    select,
    changes: () => (stage ? changesIn(stage.layout, stage.origins) : []),
    source: () => (stage ? asSource(stage.layout, stage.origins) : ''),
    save,
    /** The ground's working recipe, and the edit gesture the panel uses —
     *  `studio.terrain.change({...studio.terrain.recipe, seed: 8})`. */
    terrain: {
      get recipe() {
        return recipe
      },
      change: (next: TerrainRecipe) => commitRecipe(cloneRecipe(next), 'console edit'),
      selectStamp,
      changes: () => terrainChanges(recipe, stampOrigins),
    },
    orbit,
    view,
  },
})
