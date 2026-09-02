import * as THREE from 'three'
import { LEAD_BONES, POSE_TRIM } from '../../../content/pawn/melee-clips.view'
import {
  ARM_TO_WRIST,
  MeleeFlags,
  SHOULDER,
  chargeOf,
  meleeSlot,
  type MeleeSlot,
  type Strike,
} from '../../../content/weapons/melee'
import {
  HEAD_POINT,
  STRIKE_RIPOSTE,
  STRIKE_HEAVY,
  STRIKE_QUICK,
  axeLocal,
  strikePose,
} from '../../../content/weapons/axe/entity'
import { AXE_TUNE, upsertOverlay, type OverlayKey } from '../../../content/weapons/axe/tune'
import { el, fill } from '../shared/dom'
import { button, pick, readout, type Field } from '../shared/chrome'
import { PREVIEW } from '../shared/palette'
import { mountBoard } from './board'

/**
 * THE POSE EDITOR — drag the thing, read the numbers back.
 *
 * Why it exists, and it is the same reason `keys.ts` exists one file over: this
 * kit's poses are code, and code is authored BLIND. The axe's hold took four
 * rounds of sweep-a-constant / screenshot / read-a-scalar, and the sweep picked
 * a raise (1.55 rad) that measured best on every metric and turned out, on
 * screen, to be a straight arm holding an axe at the sky. A number that is
 * optimal and wrong is exactly what a tool like this is for.
 *
 * ── WHAT IT EDITS, AND WHY THOSE THREE ────────────────────────────────────
 *
 * "Drag a body part" is three different problems wearing one sentence, and
 * they have three different owners:
 *
 *   WEAPON — the sim pin (`restLocal`/`guardLocal`/`strikePose`). Dragging it
 *     patches the weapon's streamed transform after the step, so the drawn axe
 *     moves AND the arm follows it, because the rig reaches the lead arm to
 *     wherever the weapon streams. This is where nearly all the pain has been.
 *
 *   ELBOW — `WieldSpec.leadSwivel`, which exists because this editor needed a
 *     handle and which is a real authoring knob regardless. One scalar: the
 *     pole vector the two-bone solve swings the elbow around.
 *
 *   BONES — `POSE_TRIM` in `content/pawn/melee-clips.view.ts`, an additive
 *     offset over the borrowed clips. Spine, head, off arm.
 *
 * The lead arm used to be off-limits — the wield IK overwrote it every
 * frame, so a drag snapped back. Dragging it without Turn now MOVES THE PIN
 * (the arm follows via IK), which is how you extend a swing. Turn still
 * applies `POSE_TRIM` after the solve — a cocked elbow, a wrist — on top of
 * that reach.
 *
 * ── HOW IT TAKES THE POINTER ──────────────────────────────────────────────
 *
 * Click a handle to select it, then drag it. No modifier key, which is the
 * whole point of the second attempt: the first held ALT, and alt-drag was
 * already the camera's, so every pose edit spun the view at the same time.
 *
 * It works because `Orbit` binds its pointer handlers in the BUBBLE phase, so
 * this one binds in CAPTURE and stops the event when — and only when — the
 * cursor is actually over a handle. Miss, and the event goes through untouched
 * and the camera orbits exactly as it always did. There is no mode to be in
 * and nothing to remember: over a handle the pointer poses, everywhere else it
 * orbits.
 *
 * Selection is a click, deselection is a click on empty space (a CLICK, not a
 * drag — an orbit that ended over nothing must not clear what you were working
 * on). Hover previews what a click would take, because handles are invisible
 * points in space and a tool that hides its targets is a guessing game.
 *
 * ── WHY BONES FEEL DIFFERENT TO DRAG ──────────────────────────────────────
 *
 * The weapon and the elbow are read by passes that run on every DRAW, so they
 * move under a paused transport and a drag is live. Bone trims are read by the
 * pose-clip lane, which runs once per TICK, and the angles it writes are then
 * EASED toward — so a bone drag shows nothing at all while paused, and takes
 * several ticks to arrive once it does. Measured: a 1.2 rad chest trim moved
 * the drawn basis by 0.02 on the first tick.
 *
 * So a bone drag asks the transport for a tick as it goes (`onEdit`). That is
 * honest for what bone trims are FOR — the carry and the guard, poses the body
 * settles into and holds — and it is the wrong tool for dressing one frame of
 * a swing, where the tick you step to is no longer the frame you were posing.
 * Use the weapon handle for a swing; it is live.
 *
 * ── THE ONE THING TO BE CAREFUL ABOUT ─────────────────────────────────────
 *
 * The weapon edit is a RENDER-SIDE LIE. The arc IS the hitbox (docs/melee.md):
 * the sim samples the same clip the renderer poses from, so a dragged axe is
 * drawn somewhere the sim does not think it is, and the damage sweep still
 * runs down the old path. That is fine for judging a pose and fatal for
 * judging a hit, so the panel says so and the emitted block is headed
 * `[SIM — re-stamp CONTENT]`. Nothing here writes a file; the round trip is
 * copy-and-paste, the same one `keys.ts` and `npm run check` already use.
 *
 * That also answers the obvious "why not persist it": an override file that
 * the game could read is a second source of truth for a pose, and the first
 * time it disagreed with the constants we would be debugging the tool instead
 * of the axe.
 *
 * ── THIS TAB IS THE AXE'S ──────────────────────────────────────────────────
 *
 * The live pin write is how a swept constant is the picture without a re-seek.
 * Gated on `WieldSpec.swingFlag` (`isMeleeWield`): a gun's `animFlags` uses
 * the same bits as `MeleeFlags`, so writing `axeLocal` onto that body posed
 * the deagle as an axe. Other scenarios leave the streamed pin alone.
 */

/** Drag pixels → radians, for a bone or a weapon rotation. A quarter-turn
 *  across a 400 px drag: fine enough to place a shoulder, coarse enough that
 *  the pose moves while you are looking at it. */
const ROT_PER_PX = Math.PI / 800
/** What CTRL multiplies a drag by. A fifth, because the coarse gain is right
 *  for finding a pose and hopeless for settling one — the last centimetre of a
 *  hand on a haft is a different job from the first ten. */
const FINE = 0.2
/** Radians of ROLL per wheel notch. Roll is the one turn a screen drag cannot
 *  express (it is the axis pointing at you), so it gets the wheel rather than a
 *  third modifier — and 6° a notch makes a half-turn about five flicks. */
const ROLL_PER_NOTCH = Math.PI / 30
/** Drag pixels → metres, at the target's own distance from the camera. Scaled
 *  by depth so the gain is the same near and far. 0.6 rather than 1.0 — a
 *  drag that tracked the cursor exactly turned out to be far too fast for the
 *  job, which is placing a hand to the centimetre. */
const DRAG_GAIN = 0.6
/** How long the copy button says "copied". Matches `keys.ts`. */
const COPY_FLASH_MS = 1200
/** How near the cursor a handle must be to be picked, in CSS pixels. Generous,
 *  because a handle is a point rather than a shape and a body at a framing
 *  that shows all of it puts a shoulder and an elbow within a thumb of each
 *  other. */
const PICK_PX = 26
/** How far the pointer may travel and still count as a CLICK rather than a
 *  drag — the difference between deselecting and finishing an orbit. */
const CLICK_SLOP_PX = 4
/** Marker sizes, in metres. The selected one is bigger because it is the
 *  answer to "what am I about to move" and the hover is only a maybe. */
const MARK_SEL = 0.075
const MARK_HOVER = 0.055

/** Emitted in this order, which is the order a session tends to go in: the
 *  pose you stand in, then the ones you enter from it. */
const SLOTS: readonly MeleeSlot[] = ['carry', 'charge', 'guard', 'strike']

/** Which `Strike` a slot swings, for plotting its arc — the flags say which
 *  of the three it is (ADR 0089). */
const strikeOfSlot = (k: MeleeSlot, flags = 0): Strike | null =>
  k !== 'strike' ? null
  : (flags & MeleeFlags.RIPOSTE) !== 0 ? STRIKE_RIPOSTE
  : chargeOf(flags) > 0 ? STRIKE_HEAVY
  : STRIKE_QUICK

/** How many points the drawn arc is sampled at. One per tick is the honest
 *  number — the sim moves the head once per tick and a smoother line would be
 *  drawing a path the blade never takes. */
const ARC_STEPS = 40

/** The bones worth a handle. Lead-arm bones (`LEAD_BONES`) are trimmed AFTER
 *  the wield IK, so dragging them sticks instead of snapping back to the solve. */
const BONES = ['chest', 'belly', 'head', 'armR', 'foreArmR', 'handR', 'armL', 'foreArmL', 'hipL', 'hipR'] as const

/** The live edit. Zero is "nothing dragged", and the panel reads the same. */
interface Edit {
  /** Grip translation in the WIELDER'S YAW FRAME — the frame every constant in
   *  `entity.ts` is written in, so the numbers paste back without a change of
   *  basis. Moving this moves the hand: the arm has to follow. */
  dp: [number, number, number]
  /** …and the turn ABOUT THE GRIP, so the hand stays put and only the axe
   *  turns in it. Radians, YXZ. */
  dr: [number, number, number]
  leadSwivel: number
  bones: Record<string, { x: number; y: number; z: number }>
}

const zeroEdit = (): Edit => ({ dp: [0, 0, 0], dr: [0, 0, 0], leadSwivel: 0, bones: {} })

/** Has this slot been touched at all? Drives the readout and the emit. */
const isZero = (e: Edit): boolean =>
  e.dp.every((n) => Math.abs(n) < 1e-5) &&
  e.dr.every((n) => Math.abs(n) < 1e-5) &&
  Math.abs(e.leadSwivel) < 1e-5 &&
  Object.values(e.bones).every((d) => Math.abs(d.x) + Math.abs(d.y) + Math.abs(d.z) < 1e-5)

/** What the pointer is currently pushing around. */
type Target = 'weapon' | 'elbow' | 'arcStart' | 'arcWind' | 'arcHit' | 'arcMid' | 'arcEnd' | (typeof BONES)[number]

export interface PoseEditor {
  /** The sidebar panel. */
  node: HTMLElement
  /** The live edits, keyed by slot, exposed on `globalThis.studio.pose` —
   *  readable for a console poke and writable for a scripted repro, which is
   *  how this is tested in a tab where `requestAnimationFrame` never fires. */
  edits: Partial<Record<MeleeSlot, Edit>>
  /** …and the way to get one, creating it if the slot is untouched. */
  editFor: (slot: MeleeSlot) => Edit
  /** Patch the drawn state. Call once per FRAME, before `stage.draw` — the
   *  weapon patch has to land on the transform the rig reads, and the rig
   *  re-poses every frame so a paused drag has to be re-applied every frame
   *  too. Idempotent: see `apply`. A no-op unless the pawn is holding melee. */
  apply: () => void
  /** Refresh the readout and the markers. Cheap; call once per rendered frame. */
  refresh: () => void
  /** Drop session edits and `POSE_TRIM`. Call on scenario load. Does not
   *  restore `AXE_TUNE` — that is Reset all. */
  clearSession: () => void
}

/** The slice of the studio's stage this needs. Structural rather than the
 *  real `Stage`, so the editor does not drag the whole harness into its
 *  imports for four fields. */
export interface PoseStage {
  pawnId: number
  world: {
    entities: Map<number, EntityLike>
    bodies: Map<number, { currPos: number[]; currRot: number[] }>
    /** The sim's wielder↔weapon pairing. Used so a parked prop is not
     *  treated as the thing in the hand. */
    wieldPairs?: () => Map<number, { weapon: EntityLike; pawn: EntityLike }>
  }
  rig: { boneWorldOf: (id: number) => ReadonlyMap<string, THREE.Matrix4> | null }
}
interface EntityLike {
  def: { wieldable?: { leadSwivel?: number; grip?: number[]; swingFlag?: number } }
  /** The weapon's replicated flags — the slot comes off this (see `meleeSlot`). */
  animFlags: number
  partIds: Map<string, number> & { values: () => IterableIterator<number> }
  /** The weapon script's own state. Read only to LABEL the emitted block —
   *  see `poseName`. */
  state?: Record<string, unknown>
}

/**
 * Pose pin / swivel / trim apply only to a swung weapon. Guns share
 * `MeleeFlags` bit positions on their own `animFlags` word, so `meleeSlot`
 * on that word is meaningless.
 */
export const isMeleeWield = (w?: { swingFlag?: number } | null): boolean =>
  w?.swingFlag !== undefined

const qScratch = new THREE.Quaternion()
const vScratch = new THREE.Vector3()
const vPick = new THREE.Vector3()
const vArc = new THREE.Vector3()
const vHead = new THREE.Vector3()


const DEG = 180 / Math.PI
const f3 = (v: readonly number[], k = 1, d = 3): string =>
  `[${v.map((n) => (n * k).toFixed(d)).join(', ')}]`

/**
 * Mount the editor.
 *
 * `getCamera` and `canvas` are how it turns a drag into a world-space move; it
 * takes them as accessors rather than values because the studio's view is
 * built asynchronously and this panel is constructed before it exists.
 */
export function mountPose(
  canvas: HTMLCanvasElement,
  getCamera: () => THREE.Camera | null,
  getStage: () => PoseStage | null,
  scene: THREE.Scene,
  tick: () => number,
  onEdit: (needsTick: boolean) => void,
): PoseEditor {
  /**
   * ONE EDIT PER SLOT, and this is the difference between a toy and a tool.
   *
   * A single shared edit meant that nudging the carry also nudged the guard and
   * every tick of every swing, because the patch was applied unconditionally —
   * so the second pose you looked at was already wrong before you touched it,
   * and the block you copied could only ever describe one of them.
   *
   * Keyed by `meleeSlot`, the kit's own answer to which pose is on screen, so
   * an edit lands exactly where it was made and the emitted block carries all
   * of them at once. Allocated on demand: an untouched slot has no entry, which
   * is also what makes "which slots have edits" a cheap question.
   */
  const edits: Partial<Record<MeleeSlot, Edit>> = {}
  /** Where each slot's edit was SAMPLED — the tick, and the charge or swing
   *  tick that makes an envelope divisible. Recorded on first touch, because
   *  the point you started dragging is the point the numbers describe. */
  const sampledAt: Partial<Record<MeleeSlot, string>> = {}
  /** The slot on screen right now, cached each frame so the pointer handlers
   *  and the readout agree with what `apply` just patched. */
  let slot: MeleeSlot = 'carry'
  const editFor = (k: MeleeSlot): Edit => (edits[k] ??= zeroEdit())
  /** The thing in the pawn's hand, not a parked prop on the ground. */
  const heldWeapon = (stage: PoseStage): EntityLike | undefined => {
    const pairs = stage.world.wieldPairs?.()
    if (pairs) {
      const pawn = stage.world.entities.get(stage.pawnId)
      for (const { weapon, pawn: holder } of pairs.values()) {
        if (holder === pawn) return weapon
      }
      return undefined
    }
    return [...stage.world.entities.values()].find((e) => e.def.wieldable)
  }
  const meleeHeld = (stage: PoseStage | null): EntityLike | undefined => {
    if (!stage) return undefined
    const w = heldWeapon(stage)
    return isMeleeWield(w?.def.wieldable) ? w : undefined
  }
  /** Record where the current slot's edit was sampled, once. */
  const stamp = (): void => {
    const stage = getStage()
    if (stage && !sampledAt[slot]) sampledAt[slot] = poseName(stage, tick())
  }
  /** The edit being dragged — always the CURRENT slot's. */
  const edit = (): Edit => editFor(slot)

  let target: Target | null = 'weapon'
  /** Rotate instead of translate — the latch, or Shift. */
  let turning = false
  let rotating = false
  let dragging = false
  /** Set when this edit will not show without a tick — see the header. */
  let needsTick = false
  /** What the cursor is over, and where a press began — the two facts the
   *  click-vs-drag distinction needs. */
  let hover: Target | null = null
  let downAt: { x: number; y: number } | null = null
  let last: { x: number; y: number } | null = null
  /** Where the picked handle was in world space when the drag began, for the
   *  depth the screen→world conversion needs. */
  let depth = 4

  // --- The handles, DRAWN. ------------------------------------------------
  /**
   * Every handle gets a marker, and they are always on screen.
   *
   * The first version drew only the selection and the hover, which is a
   * chicken and egg: a handle is a point in space with nothing at it, so you
   * cannot hover what you cannot see, and the tool reads as broken rather than
   * subtle. Now the whole set is visible at rest in the faintest tier, the one
   * under the cursor steps up, and the selected one takes the scene's single
   * chroma — the same three-tier read `palette.ts` already uses for the rig.
   */
  const mkMat = (color: number): THREE.LineBasicMaterial =>
    new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true })
  const MAT = {
    idle: mkMat(PREVIEW.tertiary),
    hover: mkMat(PREVIEW.secondary),
    sel: mkMat(PREVIEW.fault),
  }
  const marks = new Map<Target, THREE.LineSegments>()
  const markOf = (id: Target): THREE.LineSegments => {
    let m = marks.get(id)
    if (!m) {
      m = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.OctahedronGeometry(MARK_HOVER)),
        MAT.idle,
      )
      m.renderOrder = 999
      m.visible = false
      marks.set(id, m)
      scene.add(m)
    }
    return m
  }

  /**
   * THE ARC, DRAWN — the path the head takes through the stroke, so "where does
   * this attack reach to" stops being a thing you infer from a blur.
   *
   * Two lines: the whole swing faint, and the LIVE window over it in the
   * brighter tier, because those are different facts — the first is where the
   * axe travels and the second is where it cuts.
   */
  const arcAll = new THREE.Line(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(ARC_STEPS * 3), 3),
    ),
    mkMat(PREVIEW.tertiary),
  )
  const arcLive = new THREE.Line(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(ARC_STEPS * 3), 3),
    ),
    mkMat(PREVIEW.primary),
  )
  for (const l of [arcAll, arcLive]) {
    l.renderOrder = 998
    l.visible = false
    l.frustumCulled = false
    scene.add(l)
  }

  /** The wielder's yaw frame, which is what every local pose in `entity.ts` is
   *  stated in — `toWorld` there is this, and this is the studio's copy of it
   *  because the editor has to plot poses the sim has not run yet. */
  const wielder = (stage: PoseStage): { pos: THREE.Vector3; yaw: THREE.Quaternion } | null => {
    const ent = stage.world.entities.get(stage.pawnId)
    const rec = ent && stage.world.bodies.get(ent.partIds.get('body') ?? -1)
    if (!rec) return null
    return {
      pos: new THREE.Vector3(rec.currPos[0]!, rec.currPos[1]!, rec.currPos[2]!),
      yaw: new THREE.Quaternion(rec.currRot[0]!, rec.currRot[1]!, rec.currRot[2]!, rec.currRot[3]!),
    }
  }

  /** Head position at tick `t` of `a`, in WORLD. `strikePose` already includes
   *  the live bag, so the line you see is the line you are dragging. */
  const headAt = (
    a: Strike,
    t: number,
    charge: number,
    w: { pos: THREE.Vector3; yaw: THREE.Quaternion },
    out: THREE.Vector3,
  ): THREE.Vector3 => {
    const p = strikePose(a, t, charge)
    out
      .set(HEAD_POINT[0], HEAD_POINT[1], HEAD_POINT[2])
      .applyQuaternion(qScratch.set(p.rot[0], p.rot[1], p.rot[2], p.rot[3]))
      .add(vScratch.set(p.pos[0], p.pos[1], p.pos[2]))
    return out.applyQuaternion(w.yaw).add(w.pos)
  }

  const out = readout()
  const modeTag = el('div', { class: 'hint' })
  const copyNote = el('div', { class: 'hint' })

  // --- Where each handle IS, which is what makes it clickable. ---------------
  /**
   * The elbow's handle is the forearm bone's own origin, because that is
   * literally where an elbow is — the joint the swivel rotates around. The
   * weapon's is its GRIP rather than its origin, so the thing you grab is the
   * part the hand is holding rather than a point inside the haft.
   */
  const handleAt = (stage: PoseStage, id: Target, v: THREE.Vector3): boolean => {
    if (id === 'arcEnd' || id === 'arcWind' || id === 'arcHit' || id === 'arcMid' || id === 'arcStart') {
      // Only while a stroke is the pose on screen: an arc handle is meaningless
      // standing still, and a handle floating in space with nothing to do is
      // worse than no handle.
      const flags = meleeHeld(stage)?.animFlags ?? 0
      const a = strikeOfSlot(slot, flags)
      const w = wielder(stage)
      if (!a || !w) return false
      // Only the quick cut carries a wind-up and an overlay — those handles
      // would dress it while you are looking at the overhead or the riposte.
      if ((id === 'arcWind' || id === 'arcStart') && a !== STRIKE_QUICK) return false
      const t =
        id === 'arcStart' ? 0
        : id === 'arcEnd' ? a.hitTo
        : id === 'arcHit' ? a.hitFrom
        : id === 'arcMid' ? Math.round((a.hitFrom + a.hitTo) / 2)
        : Math.max(1, Math.round((a.windTicks ?? a.hitFrom) / 2))
      headAt(a, t, chargeNow(stage), w, v)
      return true
    }
    if (id === 'weapon') {
      const w = meleeHeld(stage)
      const rec = w && stage.world.bodies.get(w.partIds.values().next().value!)
      if (!rec || !w) return false
      const g = w.def.wieldable?.grip ?? [0, 0, 0]
      v.set(g[0]!, g[1]!, g[2]!)
        .applyQuaternion(qScratch.set(rec.currRot[0]!, rec.currRot[1]!, rec.currRot[2]!, rec.currRot[3]!))
        .add(vScratch.set(rec.currPos[0]!, rec.currPos[1]!, rec.currPos[2]!))
      return true
    }
    const bones = stage.rig.boneWorldOf(stage.pawnId)
    const m = bones?.get(id === 'elbow' ? 'foreArmR' : id)
    if (!m) return false
    v.setFromMatrixPosition(m)
    return true
  }

  const ghost = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.OctahedronGeometry(MARK_HOVER)),
    MAT.idle,
  )
  ghost.renderOrder = 998
  ghost.visible = false
  scene.add(ghost)

  const HANDLES: readonly Target[] = ['weapon', 'elbow', 'arcStart', 'arcWind', 'arcHit', 'arcMid', 'arcEnd', ...BONES]

const overlayOf = (_k: MeleeSlot): OverlayKey[] => AXE_TUNE.overlayQuick

const GRIP_WRIST_MAX_DEG = (2.4 * 180) / Math.PI
const HAND_REST = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)

  /** What the running stroke was released at, for plotting its arc. */
  const chargeNow = (stage: PoseStage): number => {
    const c = meleeHeld(stage)?.state?.charged
    return typeof c === 'number' ? c : 0
  }

  /** The handle nearest the cursor, if any is near enough. Screen-space rather
   *  than a ray cast, because handles are points: a ray needs something to
   *  hit, and inventing collision shapes for them would be a second geometry
   *  to keep in step with the first. */
  const pickAt = (cx: number, cy: number): Target | null => {
    const cam = getCamera()
    const stage = getStage()
    if (!stage || !cam || !meleeHeld(stage)) return null
    const r = canvas.getBoundingClientRect()
    let best: Target | null = null
    let bestD = PICK_PX
    for (const id of HANDLES) {
      if (!handleAt(stage, id, vPick)) continue
      vPick.project(cam)
      if (vPick.z > 1) continue // behind the camera
      const sx = r.left + ((vPick.x + 1) / 2) * r.width
      const sy = r.top + ((1 - vPick.y) / 2) * r.height
      const d = Math.hypot(sx - cx, sy - cy)
      if (d < bestD) {
        bestD = d
        best = id
      }
    }
    return best
  }

  const board = mountBoard(() => {
    stamp()
    onEdit(true)
  })

  // --- The block that goes back to the code. ---------------------------------
  /**
   * EVERY slot that was touched, in one block — because a pose session is
   * normally several: fix the carry, scrub to the guard, fix that, run a swing
   * and fix a tick of it. A block that carried only whatever happened to be on
   * screen when you pressed copy would quietly drop the rest.
   *
   * The per-slot header is the load-bearing line. It names the pose AND the
   * sample point, because most of these constants are envelopes rather than
   * values: an edit made at tick 13 of a strike has to be folded into whatever
   * weight is live at tick 13, and without the sample point the number cannot
   * be divided back out. docs/studio.md, "Reading a block back".
   */
  const emit = (): string => {
    const L: string[] = ['AXE POSE EDIT   [SIM — re-stamp CONTENT]']
    let any = false
    const knobs = board.emit()
    if (knobs.length) {
      any = true
      L.push('')
      L.push('── CONSTANTS  (paste these; they are the folded values, not a snapshot)')
      L.push(...knobs)
    }
    for (const k of SLOTS) {
      const e = edits[k]
      if (!e || isZero(e)) continue
      any = true
      L.push('')
      L.push(`── ${k.toUpperCase()}${sampledAt[k] ? `  (sampled ${sampledAt[k]})` : ''}`)
      if (e.dp.some((n) => Math.abs(n) > 1e-4))
        L.push(`  grip moved   ${f3(e.dp)} m      (the ARM must follow)`)
      if (e.dr.some((n) => Math.abs(n) > 1e-4))
        L.push(`  axe turned   ${f3(e.dr, DEG, 1)} deg about the GRIP  (the hand does not move)`)
      if (Math.abs(e.leadSwivel) > 1e-4)
        L.push(`  leadSwivel   0 -> ${e.leadSwivel.toFixed(3)}   (WieldSpec.leadSwivel)`)
      const bones = Object.entries(e.bones).filter(
        ([, d]) => Math.abs(d.x) + Math.abs(d.y) + Math.abs(d.z) > 1e-4,
      )
      if (bones.length) {
        L.push(`  POSE_TRIM.${k} = {`)
        for (const [b, d] of bones)
          L.push(`    ${b}: { x: ${d.x.toFixed(4)}, y: ${d.y.toFixed(4)}, z: ${d.z.toFixed(4)} },`)
        L.push('  }')
      }
    }
    if (askedReach > paidReach + 0.005)
      L.push(`  // asked ${askedReach.toFixed(3)} m from shoulder; arm pays ${paidReach.toFixed(3)} (ARM_TO_WRIST ${ARM_TO_WRIST})`)
    if (!any) L.push('  (nothing dragged)')
    return L.join('\n')
  }

  const copy = button('copy block', () => {
    void navigator.clipboard.writeText(emit())
    fill(copyNote, 'copied — paste it back')
    setTimeout(() => fill(copyNote, HINT), COPY_FLASH_MS)
  })
  const clearSession = (): void => {
    for (const k of SLOTS) {
      delete edits[k]
      delete sampledAt[k]
      for (const b of Object.keys(POSE_TRIM[k])) delete POSE_TRIM[k][b]
    }
  }
  const reset = button('reset all', () => {
    clearSession()
    board.reset()
    onEdit(true)
  })

  const HINT = 'drag moves (arm pulls the pin) · Turn rotates · shift+wheel rolls · ctrl = fine'
  fill(copyNote, HINT)
  const turnBtn = button(
    'turn',
    (on) => {
      turning = on
    },
    { toggle: true, title: 'Rotate the weapon or bone instead of moving it (Shift also works)' },
  )

  const targetPick = pick('target', (v) => {
    target = v as Target
    fill(modeTag, describe(target))
  })
  targetPick.set([
    { value: 'weapon', label: 'weapon (the pin)' },
    { value: 'elbow', label: 'elbow (leadSwivel)' },
    { value: 'arcStart', label: 'arc · opening' },
    { value: 'arcWind', label: 'arc · wind-up' },
    { value: 'arcHit', label: 'arc · hitFrom' },
    { value: 'arcMid', label: 'arc · mid' },
    { value: 'arcEnd', label: 'arc · finish' },
    ...BONES.map((b) => ({ value: b, label: b })),
  ])

  const describe = (t: Target | null): string =>
    t === null ? 'nothing selected — click a handle' :
    t === 'weapon' ? 'moves the grip. On a stroke this writes an overlay key; on a hold it is a still.'
    : t === 'arcEnd' ? 'where the stroke ENDS — drag sideways to turn SWING_ACROSS.'
    : t === 'arcStart' ? 'the OPENING (t=0) — drag writes an overlay key. This is the join with the carry.'
    : t === 'arcWind' ? 'the WIND-UP peak — drag to author windPull.'
    : t === 'arcHit' ? 'live-window OPEN — drag writes an overlay key at hitFrom.'
    : t === 'arcMid' ? 'mid-stroke — drag writes an overlay key.'
    : t === 'elbow' ? 'drag sideways: swings the elbow around the shoulder→wrist line. Live.'
    : LEAD_BONES.has(t) ? 'pulls the pin — the arm follows. Turn rotates this bone on top of the IK.'
    : 'drag turns this bone, added over the clip. Settles over a few TICKS.'
  fill(modeTag, describe(target))

  const stroking = (): boolean =>
    slot === 'strike' && ((meleeHeld(getStage())?.animFlags ?? 0) & MeleeFlags.DOWN) === 0
  const overlayTick = (): number => {
    const a = strikeOfSlot(slot, meleeHeld(getStage())?.animFlags ?? 0)
    const tState = meleeHeld(getStage())?.state?.t
    return typeof tState === 'number' && tState >= 0 ? tState : (a?.hitFrom ?? 0)
  }
  const nudgePin = (d: THREE.Vector3): void => {
    if (stroking()) {
      const tKey = overlayTick()
      const keys = overlayOf(slot)
      const cur = keys.find((k) => Math.abs(k.t - tKey) < 0.5)
      upsertOverlay(keys, tKey, {
        dp: [(cur?.dp[0] ?? 0) + d.x, (cur?.dp[1] ?? 0) + d.y, (cur?.dp[2] ?? 0) + d.z],
      })
    } else {
      const e = edit()
      e.dp[0] += d.x
      e.dp[1] += d.y
      e.dp[2] += d.z
    }
  }
  const turnWeapon = (dPitch: number, dYaw: number, dRoll = 0): void => {
    if (stroking()) {
      const tKey = overlayTick()
      const keys = overlayOf(slot)
      const cur = keys.find((k) => Math.abs(k.t - tKey) < 0.5)
      upsertOverlay(keys, tKey, {
        dr: [(cur?.dr[0] ?? 0) + dPitch, (cur?.dr[1] ?? 0) + dYaw, (cur?.dr[2] ?? 0) + dRoll],
      })
    } else {
      const e = edit()
      e.dr[0] += dPitch
      e.dr[1] += dYaw
      e.dr[2] += dRoll
    }
  }

  // --- Dragging. -------------------------------------------------------------
  /**
   * CAPTURE phase, and it only claims the event when the cursor is over a
   * handle — see the header. Everything it does not claim reaches `Orbit`
   * untouched, which is what lets the same plain left-drag both pose and orbit
   * without a mode or a modifier.
   */
  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return
    downAt = { x: e.clientX, y: e.clientY }
    const hit = pickAt(e.clientX, e.clientY)
    if (!hit) return // let the camera have it
    target = hit
    targetPick.value = hit
    fill(modeTag, describe(target))
    dragging = true
    rotating = e.shiftKey || turning
    last = { x: e.clientX, y: e.clientY }
    if (handleAt(getStage()!, hit, ghost.position)) {
      ghost.visible = true
      if (ghost.parent !== scene) scene.add(ghost)
    }
    canvas.setPointerCapture(e.pointerId)
    e.preventDefault()
    e.stopPropagation()
  }
  const onUp = (e: PointerEvent): void => {
    // A CLICK on empty space clears the selection; a DRAG that ended there was
    // an orbit and must not.
    if (!dragging && downAt) {
      const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y)
      if (moved <= CLICK_SLOP_PX && !pickAt(e.clientX, e.clientY)) {
        target = null
        fill(modeTag, 'nothing selected — click a handle')
      }
    }
    downAt = null
    if (!dragging) return
    dragging = false
    last = null
    ghost.visible = false
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent): void => {
    if (!dragging || !last) {
      // Not dragging: preview what a click would take.
      hover = pickAt(e.clientX, e.clientY)
      canvas.style.cursor = hover ? 'grab' : ''
      return
    }
    const fine = e.ctrlKey ? FINE : 1
    rotating = e.shiftKey || turning
    const dx = (e.clientX - last.x) * fine
    const dy = (e.clientY - last.y) * fine
    last = { x: e.clientX, y: e.clientY }
    const cam = getCamera()
    if (!cam || !target) return

    const yawDelta = (): THREE.Vector3 => {
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0)
      const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1)
      const k = (depth * DRAG_GAIN) / canvas.clientHeight
      const d = right.multiplyScalar(dx * k).add(up.multiplyScalar(-dy * k))
      const w = getStage() && wielder(getStage()!)
      if (w) d.applyQuaternion(w.yaw.clone().invert())
      return d
    }

    if (target === 'elbow') {
      // One scalar, so one axis of the drag. Horizontal, because the elbow
      // swings sideways and a control that moves the way the thing moves needs
      // no label.
      edit().leadSwivel += dx * ROT_PER_PX * 2
    } else if (target === 'arcEnd') {
      // Horizontal drag TURNS the finish about the arm root — that IS
      // SWING_YAW, so write the constant, not a parallel delta.
      AXE_TUNE.swingYaw = Math.max(0, Math.min(1, AXE_TUNE.swingYaw + dx * ROT_PER_PX))
    } else if (target === 'arcWind') {
      const a = strikeOfSlot(slot, meleeHeld(getStage())?.animFlags ?? 0)
      // Only the quick cut has a wind-up to drag.
      if (a && a === STRIKE_QUICK) {
        const d = yawDelta()
        a.windPull[0] += d.x
        a.windPull[1] += d.y
        a.windPull[2] += d.z
      }
    } else if (target === 'arcHit' || target === 'arcMid' || target === 'arcStart') {
      const a = strikeOfSlot(slot, meleeHeld(getStage())?.animFlags ?? 0)
      if (a && a === STRIKE_QUICK) {
        const tKey =
          target === 'arcStart' ? 0
          : target === 'arcHit' ? a.hitFrom
          : Math.round((a.hitFrom + a.hitTo) / 2)
        const keys = overlayOf(slot)
        const cur = keys.find((k) => Math.abs(k.t - tKey) < 0.5)
        const d = yawDelta()
        upsertOverlay(keys, tKey, {
          dp: [
            (cur?.dp[0] ?? 0) + d.x,
            (cur?.dp[1] ?? 0) + d.y,
            (cur?.dp[2] ?? 0) + d.z,
          ],
        })
      }
    } else if (target === 'weapon' || (LEAD_BONES.has(target) && !rotating)) {
      // Pulling the weapon OR the lead arm is the same job: the pin moves and
      // the IK follows. Bone rotation (Turn) is the other job — folding the
      // limb on top of that reach. A lead-arm drag that only rotated is why
      // the one-tap pose could bend but not extend.
      if (rotating) turnWeapon(dy * ROT_PER_PX, dx * ROT_PER_PX)
      else nudgePin(yawDelta())
    } else {
      const b = (edit().bones[target] ??= { x: 0, y: 0, z: 0 })
      b.y += dx * ROT_PER_PX
      b.x += dy * ROT_PER_PX
      // Lead-arm trim is applied after IK every draw, so it is live paused.
      needsTick = !LEAD_BONES.has(target)
    }
    // Stamp the sample point HERE — at the drag, where the slot is certainly
    // the one being edited. Doing it from `refresh` meant the stamp landed on
    // whatever pose happened to be on screen at the next frame, which for a
    // scrub is a different pose entirely: measured, a carry edit made at tick
    // 545 was labelled `tick 1150`. Same class of bug as reading the stage
    // from a cache — a fact recorded somewhere other than where it is known.
    stamp()
    onEdit(needsTick)
    needsTick = false
    e.preventDefault()
    e.stopPropagation()
  }
  /**
   * ROLL, on the wheel, and only with a handle selected and SHIFT held.
   *
   * The third rotation axis points at the camera, so no amount of dragging the
   * cursor across the screen can ask for it — the only way to reach it before
   * this was to orbit ninety degrees and use pitch instead, which moves the
   * view you were judging the pose from. Shift-gated so a plain wheel is still
   * the zoom it has always been, and claimed in CAPTURE like the drag so the
   * orbit never sees the ones we take.
   */
  const onWheel = (e: WheelEvent): void => {
    if (!e.shiftKey || target === null || target === 'elbow') return
    const step = Math.sign(e.deltaY) * ROLL_PER_NOTCH * (e.ctrlKey ? FINE : 1)
    if (target === 'weapon') turnWeapon(0, 0, step)
    else {
      const b = (edit().bones[target] ??= { x: 0, y: 0, z: 0 })
      b.z += step
      needsTick = !LEAD_BONES.has(target)
    }
    stamp()
    onEdit(needsTick)
    needsTick = false
    e.preventDefault()
    e.stopPropagation()
  }
  canvas.addEventListener('wheel', onWheel, { capture: true, passive: false })
  canvas.addEventListener('pointerdown', onDown, { capture: true })
  canvas.addEventListener('pointermove', onMove, { capture: true })
  canvas.addEventListener('pointerup', onUp, { capture: true })
  canvas.addEventListener('pointercancel', onUp, { capture: true })

  // --- Applying, per tick. ---------------------------------------------------
  const q = new THREE.Quaternion()
  const dq = new THREE.Quaternion()
  const eul = new THREE.Euler()
  const vGrip = new THREE.Vector3()
  const vPos = new THREE.Vector3()

  /**
   * Drawn pose comes from `axeLocal` every frame (the same function the sim
   * pin uses), so a swept constant is the picture without a re-seek. Reach
   * meters are the same numbers `axe-swing-pose.test.ts` asserts.
   *
   * Only while a melee weapon is in the hand (see `isMeleeWield`).
   */
  let askedReach = 0
  let paidReach = 0
  let handOff = 0
  let wristDeg = 0
  let armFrac = 0

  const apply = (): void => {
    const stage = getStage()
    if (!stage) return
    const wielded = meleeHeld(stage)
    if (!wielded?.def.wieldable) return
    // The ELBOW rides the def and the BONES ride `POSE_TRIM`, both mutated in
    // place — `keys.ts`'s trick, and safe for the same reason: the studio is
    // one offline process with no peers to desync from.
    //
    // Synced HERE rather than in the drag handler so `edit` is the one owner of
    // the state. The handler used to write `POSE_TRIM` itself, which meant a
    // programmatic edit (a console poke, a scripted repro) moved the panel and
    // not the pawn — two sources of truth, one of them silent.
    // WHICH POSE is on screen, off the replicated flags — the same answer the
    // body's own pose lane gets, because it is the same function.
    const flags = wielded.animFlags ?? 0
    slot = meleeSlot(flags, (flags & MeleeFlags.SWING) !== 0)
    const e = edits[slot]
    // The fallback for an edit that arrived without a drag — a console poke or
    // a scripted repro. The drag stamps itself; this catches the rest.
    if (e && !isZero(e)) stamp()
    wielded.def.wieldable.leadSwivel = e?.leadSwivel || undefined
    // Only THIS slot's bones, and only this slot's table: a trim left standing
    // in another slot is that slot's business and must not be cleared here.
    const trim = POSE_TRIM[slot]
    for (const b of Object.keys(trim)) if (!e || !(b in e.bones)) delete trim[b]
    for (const [b, d] of Object.entries(e?.bones ?? {})) trim[b] = { x: d.x, y: d.y, z: d.z }

    const rec = stage.world.bodies.get(wielded.partIds.values().next().value!)
    const w = wielder(stage)
    if (!rec || !w) return

    const st = wielded.state
    const local = axeLocal({
      t: typeof st?.t === 'number' ? st.t : -1,
      charged: typeof st?.charged === 'number' ? st.charged : 0,
      charge: typeof st?.charge === 'number' ? st.charge : 0,
      lagPitch: typeof st?.lagPitch === 'number' ? st.lagPitch : 0,
      lagRoll: typeof st?.lagRoll === 'number' ? st.lagRoll : 0,
      readyW: typeof st?.readyW === 'number' ? st.readyW : 0,
      kind:
        st?.kind === 'heavy' || st?.kind === 'riposte' || st?.kind === 'quick' ? st.kind
        : (flags & MeleeFlags.RIPOSTE) !== 0 ? 'riposte'
        : chargeOf(flags) > 0 ? 'heavy'
        : 'quick',
      // The overhead's aim, as the sim resolved it: the plotted arc is the
      // one the blade took, not the unaimed one from the bag.
      warpQ: Array.isArray(st?.warpQ) && st.warpQ.length === 4 ? (st.warpQ as [number, number, number, number]) : undefined,
      warpDy: typeof st?.warpDy === 'number' ? st.warpDy : 0,
      warpDz: typeof st?.warpDz === 'number' ? st.warpDz : 0,
    })
    // A hold-drag is still a still: apply the session's dp/dr on top of the
    // live bag. A stroke writes overlay keys instead, which axeLocal already
    // includes.
    if (e && slot !== 'strike') {
      local.pos = [local.pos[0] + e.dp[0], local.pos[1] + e.dp[1], local.pos[2] + e.dp[2]]
      if (e.dr.some((n) => Math.abs(n) > 1e-8)) {
        const g = wielded.def.wieldable.grip ?? [0, 0, 0]
        q.set(local.rot[0], local.rot[1], local.rot[2], local.rot[3])
        vGrip.set(g[0]!, g[1]!, g[2]!).applyQuaternion(q)
        dq.setFromEuler(eul.set(e.dr[0], e.dr[1], e.dr[2], 'YXZ'))
        const palm = vPos.set(local.pos[0], local.pos[1], local.pos[2]).add(vGrip)
        q.premultiply(dq)
        vGrip.set(g[0]!, g[1]!, g[2]!).applyQuaternion(q)
        local.pos = [palm.x - vGrip.x, palm.y - vGrip.y, palm.z - vGrip.z]
        local.rot = [q.x, q.y, q.z, q.w]
      }
    }
    // Clamp the PALM, not the pin origin. The origin sits 0.26 m down the
    // haft from the hand; capping it against ARM_TO_WRIST either refused
    // reach the arm still had or allowed a hand the IK cannot pay.
    const g = wielded.def.wieldable.grip ?? [0, 0, 0]
    q.set(local.rot[0], local.rot[1], local.rot[2], local.rot[3])
    vGrip.set(g[0]!, g[1]!, g[2]!).applyQuaternion(q)
    vPos.set(local.pos[0], local.pos[1], local.pos[2]).add(vGrip)
    const from = [vPos.x - SHOULDER[0], vPos.y - SHOULDER[1], vPos.z - SHOULDER[2]]
    const len = Math.hypot(from[0], from[1], from[2])
    askedReach = len
    if (len > ARM_TO_WRIST && len > 1e-6) {
      const s = ARM_TO_WRIST / len
      vPos.set(SHOULDER[0] + from[0] * s, SHOULDER[1] + from[1] * s, SHOULDER[2] + from[2] * s)
      local.pos = [vPos.x - vGrip.x, vPos.y - vGrip.y, vPos.z - vGrip.z]
      paidReach = ARM_TO_WRIST
    } else {
      paidReach = len
    }

    vPos.set(local.pos[0], local.pos[1], local.pos[2]).applyQuaternion(w.yaw).add(w.pos)
    q.set(w.yaw.x, w.yaw.y, w.yaw.z, w.yaw.w).multiply(
      dq.set(local.rot[0], local.rot[1], local.rot[2], local.rot[3]),
    )
    rec.currPos[0] = vPos.x
    rec.currPos[1] = vPos.y
    rec.currPos[2] = vPos.z
    rec.currRot[0] = q.x
    rec.currRot[1] = q.y
    rec.currRot[2] = q.z
    rec.currRot[3] = q.w

    const cam = getCamera()
    if (cam) depth = Math.max(0.5, cam.position.distanceTo(vPos))

    const bones = stage.rig.boneWorldOf(stage.pawnId)
    if (bones) {
      const hand = bones.get('handR')
      const sh = bones.get('armR')
      const fore = bones.get('foreArmR')
      const g = wielded.def.wieldable.grip ?? [0, 0, 0]
      vGrip.set(g[0]!, g[1]!, g[2]!).applyQuaternion(q).add(vPos)
      if (hand) {
        vHead.setFromMatrixPosition(hand)
        handOff = vHead.distanceTo(vGrip)
      }
      if (sh && hand) {
        vArc.setFromMatrixPosition(sh)
        vHead.setFromMatrixPosition(hand)
        armFrac = vArc.distanceTo(vHead) / ARM_TO_WRIST
      }
      if (fore && hand) {
        const fq = new THREE.Quaternion().setFromRotationMatrix(fore).multiply(HAND_REST)
        const hq = new THREE.Quaternion().setFromRotationMatrix(hand)
        wristDeg = (fq.angleTo(hq) * 180) / Math.PI
      }
    }
  }

  /**
   * WHERE IN A SLOT this edit was sampled, for the block's per-slot header.
   *
   * The SLOT says which constants own an edit; this says which point inside it
   * the numbers describe, and the two answer different halves of the same
   * question. `CHARGE` names the constants; `CHARGE 0.74 held` is what lets
   * the eased weight be divided back out of the delta, which is the difference
   * between a number you can fold in and a number you can only stare at.
   *
   * Read off the weapon's own script state, so it stays a LABEL rather than a
   * second model of what the weapon is doing — the slot itself comes from the
   * replicated flags, which is the half that has to agree with the pose lane.
   */
  const poseName = (stage: PoseStage, tick: number): string => {
    const st = meleeHeld(stage)?.state
    if (!st) return `tick ${tick}`
    const t = typeof st.t === 'number' ? st.t : -1
    const charge = typeof st.charge === 'number' ? st.charge : 0
    const charged = typeof st.charged === 'number' ? st.charged : 0
    if (t >= 0) {
      const down = st.down === true
      return `${down ? 'DOWN' : 'STRIKE'} t=${t}${charged > 0.01 ? ` charged ${charged.toFixed(2)}` : ''} (tick ${tick})`
    }
    const readyW = typeof st.readyW === 'number' ? st.readyW : 0
    if (readyW > 0.5) return `GUARD ${readyW.toFixed(2)} (tick ${tick})`
    if (charge > 0.01) return `CHARGE ${charge.toFixed(2)} held (tick ${tick})`
    return `CARRY (tick ${tick})`
  }

  const meleeBox = el(
    'div',
    {},
    targetPick.node,
    modeTag,
    out.node,
    el('div', { class: 'row' }, turnBtn.node, copy.node, reset.node),
    copyNote,
    board.node,
  )
  const idleHint = el('div', {
    class: 'hint',
    text: "Pose is the axe's. This scenario leaves the streamed pin alone — pick `axe swing` to edit.",
  })
  meleeBox.style.display = 'none'

  const hideMeleeUi = (): void => {
    meleeBox.style.display = 'none'
    idleHint.style.display = ''
    for (const id of HANDLES) markOf(id).visible = false
    ghost.visible = false
    arcAll.visible = false
    arcLive.visible = false
  }
  const refresh = (): void => {
    const stage = getStage()
    if (!stage || !meleeHeld(stage)) {
      hideMeleeUi()
      return
    }
    meleeBox.style.display = ''
    idleHint.style.display = 'none'
    const e = edits[slot]
    const touched = SLOTS.filter((k) => edits[k] && !isZero(edits[k]!))
    const fields: Field[] = [
      // The slot FIRST, because it is the answer to "what am I about to
      // change" and every number under it is scoped to it.
      { label: 'pose', value: slot },
      { label: 'selected', value: target ?? '—', warn: target === null },
      { label: 'grip Δ', value: f3(e?.dp ?? [0, 0, 0]) },
      { label: 'turn Δ°', value: f3(e?.dr ?? [0, 0, 0], DEG, 1) },
      { label: 'swivel', value: (e?.leadSwivel ?? 0).toFixed(3) },
      { label: 'reach m', value: `${paidReach.toFixed(3)}${askedReach > paidReach + 0.005 ? ` (asked ${askedReach.toFixed(3)})` : ''}`, warn: askedReach > paidReach + 0.005 },
      { label: 'arm', value: armFrac.toFixed(2), warn: armFrac > 0.97 },
      { label: 'off-haft', value: `${handOff.toFixed(3)} m`, warn: handOff > 0.16 },
      { label: 'wrist °', value: wristDeg.toFixed(0), warn: wristDeg > GRIP_WRIST_MAX_DEG - 1 },
      { label: 'yaw', value: AXE_TUNE.swingYaw.toFixed(3) },
      // …and which OTHER poses are carrying edits, so a session that spans
      // several never loses track of what is already in the block.
      { label: 'edited', value: touched.length ? touched.join(' ') : '—' },
    ]
    out.draw(fields)
    const flagsNow = meleeHeld(stage)?.animFlags ?? 0
    board.refresh(slot, (flagsNow & MeleeFlags.RIPOSTE) !== 0 ? 'riposte' : chargeOf(flagsNow) > 0 ? 'heavy' : 'quick')
    // Every marker, every frame: bones move, so a handle that did not follow
    // would point at where the elbow WAS. Re-parented if something took them —
    // a scenario change rebuilds the stage into this same scene, and a marker
    // that silently vanished would read as a broken tool rather than a lost
    // child.
    // The arc, when a stroke is the pose on screen.
    const arcA = strikeOfSlot(slot, meleeHeld(stage)?.animFlags ?? 0)
    const w = stage && wielder(stage)
    const showArc = arcA !== null && !!w && !!stage
    arcAll.visible = showArc
    arcLive.visible = showArc
    if (showArc && arcA && w) {
      const charge = chargeNow(stage)
      const pa = arcAll.geometry.attributes.position as THREE.BufferAttribute
      const pl = arcLive.geometry.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < ARC_STEPS; i++) {
        const f = i / (ARC_STEPS - 1)
        headAt(arcA, f * arcA.ticks, charge, w, vHead)
        pa.setXYZ(i, vHead.x, vHead.y, vHead.z)
        // …and the live window stretched over its own span, so the bright line
        // is exactly the ticks that can cut.
        headAt(arcA, arcA.hitFrom + f * (arcA.hitTo - arcA.hitFrom), charge, w, vHead)
        pl.setXYZ(i, vHead.x, vHead.y, vHead.z)
      }
      pa.needsUpdate = true
      pl.needsUpdate = true
    }

    for (const id of HANDLES) {
      const m = markOf(id)
      if (m.parent !== scene) scene.add(m)
      m.visible = stage !== null && handleAt(stage, id, m.position)
      m.material = id === target ? MAT.sel : id === hover ? MAT.hover : MAT.idle
      const k = id === target ? MARK_SEL / MARK_HOVER : 1
      m.scale.setScalar(k)
    }
  }

  const node = el('div', {}, meleeBox, idleHint)
  return { node, edits, editFor, apply, refresh, clearSession }
}
