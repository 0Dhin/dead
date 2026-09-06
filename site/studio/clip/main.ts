import { qConj, qMul, type Q4 } from '@schizo/engine'
import { clipBone, clipBones, clipRoot, type Clip } from '../../../content/clips/sample'
import { MAX_DT, Orbit, bootView } from '../shared/scene'
import { retargetToDoll, emptyPose, SOURCE_TO_BODY } from '../../../content/clips/retarget'
import { loadBank, hasSurvey, restPose, type BankEntry } from './bank'
import { buildSkeleton } from './skeleton'
import { buildDollPreview } from './doll-preview'
import { bool, num, read as readUrl, str, write } from '../shared/url'
import {
  KEY_HINT,
  bindKeys,
  button,
  filterField,
  pick,
  readout,
  tag,
  timeline,
  transport as transportCluster,
  type Field,
  type Player,
} from '../shared/chrome'
import { row, shell } from '../shared/shell'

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
 * That difference survives ADR 0055 intact: what the two tools now share is
 * the CHROME and the `Player` contract, not the model underneath. This file
 * still advances a frame counter against a clip's own duration; the anim
 * editor still replays a physics world. The keyboard and the widgets simply
 * stopped being written twice.
 *
 * Keeping them apart also keeps this tool at zero risk to the goldens: it
 * adds no `SCENARIOS` entry (`packages/stage/src/scenarios.ts`).
 *
 * WHAT THIS LANE IS FOR. It answers "what did the animator actually make",
 * with nothing interpreted — no retarget, no joint limits, no physics. That
 * makes it the reference the other two lanes are judged against. When a
 * retargeted pose looks wrong, the question is always whether the mapping is
 * wrong or the clip is, and only a side-by-side answers it.
 */

/** Three decimals is a tenth of a degree and a millimetre — enough to put
 *  a camera in an ADR, and short enough to leave the URL readable. */
const r3 = (x: number): number => Math.round(x * 1000) / 1000

const view = await bootView()
const orbit = new Orbit(view.renderer.domElement, view.camera)
// Frame BOTH lanes, which is the only framing this tool has a use for.
//
// It used to sit at 2.1 m, tuned when the right-hand lane was the only thing
// anyone looked at: the two figures together span about 2 m across and 1.8 m
// up, so at that distance the doll was cropped at the knees and read as twice
// the skeleton's size. They are the same height (1.71 m and 1.81 m measured) —
// the camera was just too close to say so.
orbit.target.set(0, 0.9, 0)
orbit.dist = 3.1

const bank = loadBank()

// TWO LANES, SIDE BY SIDE — and side by side rather than switchable on
// purpose. The question the retarget raises is never "does this look right"
// in isolation; it is "does this match what the animator made". That is a
// comparison, and a toggle makes the reader hold one of the two in memory.
/** Half the gap between the two lanes, in metres. Wide enough that the two
 *  figures never overlap at the widest pose in the bank (a jump, arms out),
 *  tight enough that both stay in frame at the default orbit. */
const SPLIT = 0.62
const skel = buildSkeleton(restPose)
skel.root.position.x = -SPLIT
/**
 * TURN THE RAW LANE TO FACE THE WAY THE DOLL DOES.
 *
 * The two skeletons disagree about forward, and that is a fact of the data
 * rather than a mistake: the source faces **+Z** (its toes rest at positive z)
 * and the body faces **−Z** (`muscle.ts`). `SOURCE_TO_BODY` is the one 180°
 * yaw that reconciles them, and `retargetToDoll` already applies it to every
 * bone — inside the arithmetic, where it is invisible.
 *
 * The PREVIEW never did, so the two lanes stood back to back. The retarget was
 * right and the tool was useless: the question this window exists to answer is
 * "does the commanded pose match what the animator made", and you cannot
 * compare two figures facing opposite ways. Turning the raw lane changes no
 * data — it is the same view transform, applied where a viewer can see it.
 */
skel.root.quaternion.set(...SOURCE_TO_BODY)
view.scene.add(skel.root)

const doll = buildDollPreview()
doll.root.position.x = SPLIT
view.scene.add(doll.root)

/** The commanded pose, reused every frame — the retarget writes into it. */
const dollPose = emptyPose()

/** Where the last page load left off — see `../shared/url.ts` for why. */
const boot = readUrl()
// …unless the address bar remembers where you were looking FROM (the same
// three numbers the anim tool keeps — a clip is judged from an angle too).
orbit.yaw = num(boot, 'yaw', orbit.yaw)
orbit.pitch = num(boot, 'pitch', orbit.pitch)
orbit.dist = num(boot, 'dist', orbit.dist)

let current: BankEntry = bank.find((b) => b.shipped) ?? bank[0]!
let frame = 0
let playing = true
let speed = num(boot, 'speed', 1)
let looping = bool(boot, 'loop', true)
let applyRoot = bool(boot, 'root', false)
let showRest = bool(boot, 'rest', false)
let needle = str(boot, 'filter', '')

/** Rate for a clip that declares no duration. Nothing in the shipped bank
 *  does; this only stops a malformed table dividing by zero. */
const FALLBACK_FPS = 30

/** Reused across every bone every frame — this runs at 60 Hz over ~22 bones. */
const q: Q4 = [0, 0, 0, 1]

/** The source's hips at REST — what the root channel's values are a departure
 *  from. Read once; `restPose` is the bind table and does not change. */
const REST_HIPS: Q4 = [...restPose.hips!.rot] as Q4

/** The doll pelvis's own rest orientation, so driving the root composes with
 *  it rather than replacing it. Captured before anything is applied. */
const DOLL_PELVIS_REST = doll.pelvis.quaternion.clone()

/**
 * The frame counter, as the chrome's contract.
 *
 * `pos`/`length` are FRAMES here where the anim editor's are ticks — which is
 * exactly the difference the `Player` interface is built not to care about.
 */
const player: Player = {
  get playing() {
    return playing
  },
  toggle() {
    playing = !playing
  },
  pause() {
    playing = false
  },
  step(d) {
    playing = false
    // Round first: `frame` carries a fraction while playing (it advances by
    // dt·fps), and stepping from 12.7 to 13.7 would land the tool between two
    // keys while claiming to be on one.
    frame = Math.max(0, Math.min(current.clip.frames - 1, Math.round(frame) + d))
  },
  seek(pos) {
    playing = false
    frame = Math.max(0, Math.min(current.clip.frames - 1, pos))
  },
  get pos() {
    return frame
  },
  get length() {
    return current.clip.frames - 1
  },
  get speed() {
    return speed
  },
  set speed(v: number) {
    speed = v
  },
  get loop() {
    return looping
  },
  set loop(v: boolean) {
    looping = v
  },
  /** Steps the list as SHOWN, so ↑/↓ agrees with the filter. */
  subject(d) {
    const next = clipPick.step(current.name, d)
    if (next !== undefined) select(next)
  },
  skip(d) {
    playing = false
    frame = Math.max(0, Math.min(current.clip.frames - 1, Math.round(frame) + d * 10))
  },
}

// --- The chrome -----------------------------------------------------------

const clipPick = pick('Clip', (name) => select(name), { subject: true })
const badge = tag('shipped', true)
const bar = timeline((pos) => player.seek(pos))
const cluster = transportCluster(player)
const read = readout()

const rootBtn = button(
  'root',
  (on) => {
    applyRoot = on
  },
  {
    title:
      "Apply the clip's root channel (hips facing/lean). Off by default: the SIM owns facing, so this is never automatic (ADR 0004)",
    toggle: true,
    on: applyRoot,
  },
)

const restBtn = button(
  'rest',
  (on) => {
    showRest = on
  },
  {
    title: 'Show the rest pose instead of the clip — what every track value is stated relative to',
    toggle: true,
    on: showRest,
  },
)

const filter = filterField('filter…', (v) => {
  needle = v
  fillList()
})
filter.value = needle

/**
 * The same shell as the other two, which is most of what makes them read as
 * one family.
 *
 * The DECK holds the scrubber and nothing else — a timeline is the only
 * control here whose usefulness scales with how wide it is, and the transport
 * that used to sit beside it is a set of buttons like any other, so it lives
 * in the sidebar with them.
 */
shell({
  tool: 'clip',
  head: [row(clipPick.node, badge.node), filter.node],
  sections: [
    { id: 'playback', title: 'Playback', body: [cluster.node] },
    { id: 'display', title: 'Display', body: [rootBtn.node, restBtn.node] },
    { id: 'facts', title: 'Facts', body: [read.node] },
  ],
  deck: [bar.node],
  keys: KEY_HINT,
})

bindKeys(player)

// --- The clip list. Grouped, because 116 in one flat list is not a list
// anyone can think with, and filtered, because naming the one you want beats
// scrolling to it.
function fillList(): void {
  const shown = bank.filter((b) => needle === '' || b.name.toLowerCase().includes(needle))
  const chosen = clipPick.set(
    shown.map((b) => ({
      value: b.name,
      group: b.group,
      // A tick marks the clips the GAME can use today. The survey exists to
      // make "we have this" and "we could have this" visibly different.
      label: `${b.shipped ? '✓ ' : '  '}${b.name}  ${b.clip.frames}f  ${b.clip.duration.toFixed(2)}s`,
    })),
  )
  // The pick does not fire its own onChange (see chrome.ts): if filtering
  // pushed the current clip out of the list, adopt what it fell back to.
  if (chosen !== '' && chosen !== current.name) select(chosen)
}

function select(name: string): void {
  const next = bank.find((b) => b.name === name)
  if (!next) return
  current = next
  frame = 0
  clipPick.value = name
  // Ink and weight, never a hue: a green "shipped" beside an amber "survey"
  // would be two accents fighting the one colour the palette protects.
  badge.label = next.shipped ? 'shipped' : 'survey only'
  badge.on = next.shipped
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
  const hasRoot = !showRest && applyRoot && clipRoot(c, p, q)
  if (hasRoot) hips.quaternion.set(q[0], q[1], q[2], q[3])
  else hips.quaternion.copy(skel.restRot.get('hips')!)

  // The commanded lane reads the SAME clip at the SAME p — that is what makes
  // the two sides comparable rather than merely adjacent.
  doll.apply(retargetToDoll(showRest ? restAsClip : c, p, dollPose))

  // …and the same ROOT, which it could not get from the retarget. A `Pose` has
  // no root component by construction (ADR 0004), so with `root` on the raw
  // lane leaned and the doll stood up straight — the one mode where a reader
  // most wants to trust the comparison was the one where it was invalid.
  //
  // Same arithmetic the retarget uses for a bone: take the clip's departure
  // from the source's own rest, then carry it into the body's frame.
  if (hasRoot) {
    const delta = qMul(q, qConj(REST_HIPS))
    const body = qMul(qMul(SOURCE_TO_BODY, delta), qConj(SOURCE_TO_BODY))
    doll.pelvis.quaternion.set(body[0], body[1], body[2], body[3]).multiply(DOLL_PELVIS_REST)
  } else {
    doll.pelvis.quaternion.copy(DOLL_PELVIS_REST)
  }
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

const fields = (): Field[] => {
  const c = current.clip
  const over = doll.overLimit()
  const out: Field[] = [
    { label: 'frame', value: `${Math.round(frame)} / ${c.frames - 1}` },
    { label: 't', value: `${((frame / Math.max(1, c.frames - 1)) * c.duration).toFixed(2)}s` },
    { label: 'bones', value: String(clipBones(c).length) },
    { label: 'root', value: c.root ? (applyRoot ? 'on' : 'off') : '—' },
    { label: 'left', value: 'source (raw)' },
    { label: 'right', value: 'doll (commanded)' },
    // Names the joints the doll physically cannot reach, so a pose that looks
    // extreme can be read as "the clip asks for more than a body has" rather
    // than as a broken retarget. THREAT, because it is the one thing on
    // screen that means something is wrong.
    over.length === 0
      ? { label: 'limits', value: 'ok' }
      : { label: `${over.length} past the cone`, value: over.join(' '), warn: true },
    {
      label: 'bank',
      value: hasSurvey ? `${bank.length} (survey)` : `${bank.length} shipped · CLIP_BAKE_SURVEY=1 for all 116`,
    },
  ]
  if (showRest) {
    out.push({ label: 'rest', value: "the right side must read as the doll's own rest" })
  }
  return out
}

fillList()
// A `?clip=` from the URL wins over the bank's own first shipped entry, so a
// reload after a bake or a retarget edit lands on the clip being judged.
const wanted = str(boot, 'clip', '')
select(bank.some((b) => b.name === wanted) ? wanted : current.name)
frame = Math.max(0, Math.min(current.clip.frames - 1, num(boot, 'f', 0)))
if (frame > 0) playing = false

;(globalThis as unknown as { studio: unknown }).studio = { tool: 'clip', bank, skel, doll, view, orbit }

// --- The frame. A clip's own duration is authoritative: playing every table
// at 60 Hz would run a 9-frame hit react and a 90-frame yell at the same
// apparent speed, which is exactly the judgement this tool exists to support.
let last = performance.now()
const tick = (now: number): void => {
  const dt = Math.min(MAX_DT, (now - last) / 1000)
  last = now
  if (playing) {
    const c = current.clip
    const fps = c.duration > 0 ? (c.frames - 1) / c.duration : FALLBACK_FPS
    frame += dt * fps * speed
    if (frame >= c.frames - 1) {
      if (looping) frame -= c.frames - 1
      else {
        frame = c.frames - 1
        playing = false
      }
    }
  }
  cluster.sync()
  bar.draw(frame, current.clip.frames - 1)
  pose()
  orbit.place()
  read.draw(fields())
  write({
    clip: current.name,
    f: Math.round(frame),
    filter: needle,
    speed: speed === 1 ? undefined : speed,
    loop: looping ? undefined : '0',
    root: applyRoot,
    rest: showRest,
    yaw: r3(orbit.yaw),
    pitch: r3(orbit.pitch),
    dist: r3(orbit.dist),
  })
  view.render()
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
