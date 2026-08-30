import * as THREE from 'three'
import { POSE_TRIM } from '../../../content/pawn/melee-clips.view'
import { MeleeFlags, SHOULDER, meleeSlot, type MeleeSlot } from '../../../content/weapons/melee'
import { STRIKE_DOWN, STRIKE_UP, strikePose } from '../../../content/weapons/axe/entity'
import { el, fill } from '../shared/dom'
import { button, pick, readout, type Field } from '../shared/chrome'
import { PREVIEW } from '../shared/palette'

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
 * What it deliberately does NOT offer is a handle on anything the IK fully
 * owns — the lead arm's own bones. You would drag it and it would snap back on
 * the next tick, and a tool that fights you is worse than no tool.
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
const SLOTS: readonly MeleeSlot[] = ['carry', 'charge', 'guard', 'strike', 'chop']

/** Which `Strike` a slot swings, for plotting its arc. */
const strikeOfSlot = (k: MeleeSlot): typeof STRIKE_UP | null =>
  k === 'strike' ? STRIKE_UP : k === 'chop' ? STRIKE_DOWN : null

/** How many points the drawn arc is sampled at. One per tick is the honest
 *  number — the sim moves the head once per tick and a smoother line would be
 *  drawing a path the blade never takes. */
const ARC_STEPS = 40
/** The head offset in the weapon's own frame, for plotting the arc. The tip
 *  the player watches, not the origin inside the haft. */
const HEAD_POINT: [number, number, number] = [0, 0.312, -0.07]

/** The bones worth a handle: everything the melee lanes actually dress, minus
 *  the lead arm, which the wield IK owns (see the header). */
const BONES = ['chest', 'belly', 'head', 'armL', 'foreArmL', 'hipL', 'hipR'] as const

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
  /**
   * WHERE THE STROKE ENDS — a turn about the arm root and a radial scale, both
   * applied to the whole arc on the same ramp `SWING_ACROSS` rides, so the
   * opening stays on the carry and only the finish moves.
   *
   * That pairing is the reason dragging the end of the line is meaningful at
   * all: the arc is a clip, and a clip cannot be edited by pulling on it. What
   * CAN be edited is the rigid turn the weapon already applies on top of it,
   * and the finish of the stroke is exactly what that turn controls. So the
   * handle is not moving the path — it is solving for the constant that would
   * put the path there.
   */
  arcTurn: number
  arcScale: number
}

const zeroEdit = (): Edit => ({ dp: [0, 0, 0], dr: [0, 0, 0], leadSwivel: 0, bones: {}, arcTurn: 0, arcScale: 1 })

/** Has this slot been touched at all? Drives the readout and the emit. */
const isZero = (e: Edit): boolean =>
  e.dp.every((n) => Math.abs(n) < 1e-5) &&
  e.dr.every((n) => Math.abs(n) < 1e-5) &&
  Math.abs(e.leadSwivel) < 1e-5 &&
  Math.abs(e.arcTurn) < 1e-5 &&
  Math.abs(e.arcScale - 1) < 1e-5 &&
  Object.values(e.bones).every((d) => Math.abs(d.x) + Math.abs(d.y) + Math.abs(d.z) < 1e-5)

/** What the pointer is currently pushing around. */
type Target = 'weapon' | 'elbow' | 'arcEnd' | (typeof BONES)[number]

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
   *  too. Idempotent: see `apply`. */
  apply: () => void
  /** Refresh the readout and the markers. Cheap; call once per rendered frame. */
  refresh: () => void
}

/** The slice of the studio's stage this needs. Structural rather than the
 *  real `Stage`, so the editor does not drag the whole harness into its
 *  imports for four fields. */
export interface PoseStage {
  pawnId: number
  world: {
    entities: Map<number, EntityLike>
    bodies: Map<number, { currPos: number[]; currRot: number[] }>
  }
  rig: { boneWorldOf: (id: number) => ReadonlyMap<string, THREE.Matrix4> | null }
}
interface EntityLike {
  def: { wieldable?: { leadSwivel?: number } }
  /** The weapon's replicated flags — the slot, and nothing else, comes off
   *  this (see `meleeSlot`). */
  animFlags: number
  partIds: Map<string, number> & { values: () => IterableIterator<number> }
  /** The weapon script's own state. Read only to LABEL the emitted block —
   *  see `poseName`. */
  state?: Record<string, unknown>
}

const qScratch = new THREE.Quaternion()
const vScratch = new THREE.Vector3()
const vPick = new THREE.Vector3()
const vArc = new THREE.Vector3()
const vHead = new THREE.Vector3()
const zAxis = new THREE.Vector3(0, 0, 1)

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
  /** Record where the current slot's edit was sampled, once. */
  const stamp = (): void => {
    const stage = getStage()
    if (stage && !sampledAt[slot]) sampledAt[slot] = poseName(stage, tick())
  }
  /** The edit being dragged — always the CURRENT slot's. */
  const edit = (): Edit => editFor(slot)

  let target: Target | null = 'weapon'
  /** Rotate instead of translate — shift, or the mode toggle. */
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

  /** The arc's own ramp — `SWING_ACROSS`'s, so a dragged finish maps onto that
   *  constant rather than onto a shape only this tool knows. */
  const arcRamp = (a: typeof STRIKE_UP, t: number): number => {
    const x = Math.min(1, Math.max(0, t / a.hitTo))
    return x * x * (3 - 2 * x)
  }

  /** Head position at tick `t` of `a`, in WORLD, with the current edit's arc
   *  adjustment folded in — so the line you see is the line you are dragging. */
  const headAt = (
    a: typeof STRIKE_UP,
    t: number,
    charge: number,
    w: { pos: THREE.Vector3; yaw: THREE.Quaternion },
    e: Edit | undefined,
    out: THREE.Vector3,
  ): THREE.Vector3 => {
    const p = strikePose(a, t, charge)
    out
      .set(HEAD_POINT[0], HEAD_POINT[1], HEAD_POINT[2])
      .applyQuaternion(qScratch.set(p.rot[0], p.rot[1], p.rot[2], p.rot[3]))
      .add(vScratch.set(p.pos[0], p.pos[1], p.pos[2]))
    if (e && (e.arcTurn !== 0 || e.arcScale !== 1)) {
      const k = arcRamp(a, t)
      const sh = vArc.set(SHOULDER[0], SHOULDER[1], SHOULDER[2])
      out.sub(sh)
      if (e.arcScale !== 1) out.multiplyScalar(1 + (e.arcScale - 1) * k)
      if (e.arcTurn !== 0) out.applyAxisAngle(zAxis, e.arcTurn * k)
      out.add(sh)
    }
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
    if (id === 'arcEnd') {
      // Only while a stroke is the pose on screen: an arc end is meaningless
      // standing still, and a handle floating in space with nothing to do is
      // worse than no handle.
      const a = strikeOfSlot(slot)
      const w = wielder(stage)
      if (!a || !w) return false
      headAt(a, a.hitTo, chargeNow(stage), w, edits[slot], v)
      return true
    }
    if (id === 'weapon') {
      const w = [...stage.world.entities.values()].find((e) => e.def.wieldable)
      const rec = w && stage.world.bodies.get(w.partIds.values().next().value!)
      if (!rec || !w) return false
      const g = (w.def.wieldable as { grip?: number[] }).grip ?? [0, 0, 0]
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

  const HANDLES: readonly Target[] = ['weapon', 'elbow', 'arcEnd', ...BONES]

  /** What the running stroke was released at, for plotting its arc. */
  const chargeNow = (stage: PoseStage): number => {
    const w = [...stage.world.entities.values()].find((e) => e.def.wieldable)
    const c = w?.state?.charged
    return typeof c === 'number' ? c : 0
  }

  /** The handle nearest the cursor, if any is near enough. Screen-space rather
   *  than a ray cast, because handles are points: a ray needs something to
   *  hit, and inventing collision shapes for them would be a second geometry
   *  to keep in step with the first. */
  const pickAt = (cx: number, cy: number): Target | null => {
    const cam = getCamera()
    const stage = getStage()
    if (!stage || !cam) return null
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
      if (Math.abs(e.arcTurn) > 1e-4)
        L.push(`  SWING_ACROSS += ${e.arcTurn.toFixed(3)} rad   (where the stroke finishes)`)
      if (Math.abs(e.arcScale - 1) > 1e-4)
        L.push(`  arc reach    x${e.arcScale.toFixed(3)}   (scale the head's distance from SHOULDER)`)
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
    if (!any) L.push('  (nothing dragged)')
    return L.join('\n')
  }

  const copy = button('copy block', () => {
    void navigator.clipboard.writeText(emit())
    fill(copyNote, 'copied — paste it back')
    setTimeout(() => fill(copyNote, HINT), COPY_FLASH_MS)
  })
  const reset = button('reset all', () => {
    for (const k of SLOTS) {
      delete edits[k]
      delete sampledAt[k]
      for (const b of Object.keys(POSE_TRIM[k])) delete POSE_TRIM[k][b]
    }
    onEdit(true)
  })

  const HINT = 'click a handle · drag · shift+drag turns · shift+wheel rolls · ctrl = fine'
  fill(copyNote, HINT)

  const targetPick = pick('target', (v) => {
    target = v as Target
    fill(modeTag, describe(target))
  })
  targetPick.set([
    { value: 'weapon', label: 'weapon (the pin)' },
    { value: 'elbow', label: 'elbow (leadSwivel)' },
    ...BONES.map((b) => ({ value: b, label: b })),
  ])

  const describe = (t: Target | null): string =>
    t === null ? 'nothing selected — click a handle' :
    t === 'weapon' ? 'moves the grip; the arm follows. Render-only — paste back.'
    : t === 'arcEnd' ? 'where the stroke ENDS — drag sideways to turn it, up/down to reach further.'
    : t === 'elbow' ? 'drag sideways: swings the elbow around the shoulder→wrist line. Live.'
    : 'drag turns this bone, added over the clip. Settles over a few TICKS — see the header.'
  fill(modeTag, describe(target))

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
    rotating = e.shiftKey
    last = { x: e.clientX, y: e.clientY }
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
    const dx = (e.clientX - last.x) * fine
    const dy = (e.clientY - last.y) * fine
    last = { x: e.clientX, y: e.clientY }
    const cam = getCamera()
    if (!cam || !target) return

    if (target === 'elbow') {
      // One scalar, so one axis of the drag. Horizontal, because the elbow
      // swings sideways and a control that moves the way the thing moves needs
      // no label.
      edit().leadSwivel += dx * ROT_PER_PX * 2
    } else if (target === 'arcEnd') {
      // Horizontal drag TURNS the finish about the arm root; vertical SCALES
      // how far out it reaches. Two axes for the two things a stroke's end
      // actually is — which way it goes and how far — rather than a free
      // point, because a free point has no constant behind it.
      const e = edit()
      e.arcTurn += dx * ROT_PER_PX
      e.arcScale = Math.max(0.4, Math.min(1.8, e.arcScale - dy * 0.002))
    } else if (target === 'weapon') {
      if (rotating) {
        // Screen axes → the two turns you can see: horizontal drag yaws, and
        // vertical drag pitches. Roll is the third and is reachable by orbiting
        // ninety degrees, which is cheaper than a third modifier.
        edit().dr[1] += dx * ROT_PER_PX
        edit().dr[0] += dy * ROT_PER_PX
      } else {
        // Screen plane → world, using the camera's OWN basis so the axe tracks
        // the cursor from wherever you are standing. Scaled by depth so the
        // gain is the same near and far.
        const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0)
        const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1)
        const k = (depth * DRAG_GAIN) / canvas.clientHeight
        const d = right.multiplyScalar(dx * k).add(up.multiplyScalar(-dy * k))
        const e = edit()
        e.dp[0] += d.x
        e.dp[1] += d.y
        e.dp[2] += d.z
      }
    } else {
      const b = (edit().bones[target] ??= { x: 0, y: 0, z: 0 })
      b.y += dx * ROT_PER_PX
      b.x += dy * ROT_PER_PX
      needsTick = true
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
    if (target === 'weapon') edit().dr[2] += step
    else {
      const b = (edit().bones[target] ??= { x: 0, y: 0, z: 0 })
      b.z += step
      needsTick = true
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
   * The last patch written, and the value it was written over.
   *
   * This runs once per FRAME rather than once per tick, because the rig
   * re-poses on every draw and a paused editor is the whole point — a patch
   * applied only on a step would do nothing while you were dragging. Applying
   * a delta to a live value every frame ACCUMULATES, though, so the patch has
   * to be undone before it is re-applied.
   *
   * Undone conditionally: if the transform still reads exactly what was
   * written, this is the same tick and the old baseline is still the truth. If
   * it does not, the sim has stepped and written its own, and THAT is the new
   * baseline. Comparing against what was written (rather than tracking ticks)
   * is what keeps a scrub, a step and a pause all correct without any of them
   * being special-cased.
   */
  let base: { p: number[]; r: number[] } | null = null
  let wrote: { p: number[]; r: number[] } | null = null
  const same = (a: number[], b: number[]): boolean =>
    a.length === b.length && a.every((n, i) => n === b[i])

  const apply = (): void => {
    const stage = getStage()
    if (!stage) return
    const wielded = [...stage.world.entities.values()].find((e) => e.def.wieldable)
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
    if (!rec) return

    // Undo, or re-baseline — see `base` above.
    if (base && wrote && same(rec.currPos, wrote.p) && same(rec.currRot, wrote.r)) {
      rec.currPos.splice(0, rec.currPos.length, ...base.p)
      rec.currRot.splice(0, rec.currRot.length, ...base.r)
    }
    base = { p: [...rec.currPos], r: [...rec.currRot] }

    const moved = e !== undefined && e.dp.some((n) => n !== 0)
    const turned = e !== undefined && e.dr.some((n) => n !== 0)
    if (!moved && !turned) {
      wrote = null
      return
    }

    // Remember the depth for the drag gain, before the patch.
    const cam = getCamera()
    if (cam) depth = Math.max(0.5, cam.position.distanceTo(vPos.set(rec.currPos[0]!, rec.currPos[1]!, rec.currPos[2]!)))

    q.set(rec.currRot[0]!, rec.currRot[1]!, rec.currRot[2]!, rec.currRot[3]!)
    if (turned) {
      // ABOUT THE GRIP, not the origin: turning a weapon about its own origin
      // drags the grip out of the fist and makes the arm chase it, which is the
      // one failure `entity.ts` has already paid for twice. The grip point is
      // the weapon's own, so the hand stays and only the axe turns.
      const g = (wielded.def.wieldable as { grip?: number[] }).grip ?? [0, 0, 0]
      vGrip.set(g[0]!, g[1]!, g[2]!).applyQuaternion(q)
      dq.setFromEuler(eul.set(e!.dr[0], e!.dr[1], e!.dr[2], 'YXZ'))
      const palm = vPos.set(rec.currPos[0]!, rec.currPos[1]!, rec.currPos[2]!).add(vGrip)
      q.premultiply(dq)
      vGrip.set(g[0]!, g[1]!, g[2]!).applyQuaternion(q)
      rec.currPos[0] = palm.x - vGrip.x
      rec.currPos[1] = palm.y - vGrip.y
      rec.currPos[2] = palm.z - vGrip.z
      rec.currRot[0] = q.x
      rec.currRot[1] = q.y
      rec.currRot[2] = q.z
      rec.currRot[3] = q.w
    }
    // THE ARC ADJUSTMENT, on the drawn weapon, on `SWING_ACROSS`'s own ramp —
    // so what you see while dragging is what the constant would do.
    const a = strikeOfSlot(slot)
    const tNow = typeof wielded.state?.t === 'number' ? wielded.state.t : -1
    if (a && e && tNow >= 0 && (e.arcTurn !== 0 || e.arcScale !== 1)) {
      const w = wielder(stage)
      if (w) {
        const k = arcRamp(a, tNow)
        const shoulderW = vArc
          .set(SHOULDER[0], SHOULDER[1], SHOULDER[2])
          .applyQuaternion(w.yaw)
          .add(w.pos)
        const axis = vHead.set(0, 0, 1).applyQuaternion(w.yaw)
        vPos.set(rec.currPos[0]!, rec.currPos[1]!, rec.currPos[2]!).sub(shoulderW)
        if (e.arcScale !== 1) vPos.multiplyScalar(1 + (e.arcScale - 1) * k)
        if (e.arcTurn !== 0) {
          vPos.applyAxisAngle(axis, e.arcTurn * k)
          q.set(rec.currRot[0]!, rec.currRot[1]!, rec.currRot[2]!, rec.currRot[3]!)
          q.premultiply(dq.setFromAxisAngle(axis, e.arcTurn * k))
          rec.currRot[0] = q.x
          rec.currRot[1] = q.y
          rec.currRot[2] = q.z
          rec.currRot[3] = q.w
        }
        vPos.add(shoulderW)
        rec.currPos[0] = vPos.x
        rec.currPos[1] = vPos.y
        rec.currPos[2] = vPos.z
      }
    }
    if (moved) {
      rec.currPos[0] = rec.currPos[0]! + e!.dp[0]
      rec.currPos[1] = rec.currPos[1]! + e!.dp[1]
      rec.currPos[2] = rec.currPos[2]! + e!.dp[2]
    }
    wrote = { p: [...rec.currPos], r: [...rec.currRot] }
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
    const w = [...stage.world.entities.values()].find((e) => e.def.wieldable)
    const st = w?.state
    if (!st) return `tick ${tick}`
    const t = typeof st.t === 'number' ? st.t : -1
    const charge = typeof st.charge === 'number' ? st.charge : 0
    const charged = typeof st.charged === 'number' ? st.charged : 0
    const ready = typeof st.readyW === 'number' ? st.readyW : 0
    const down = st.down === true
    if (t >= 0) return `${down ? 'CHOP' : 'STRIKE'} t=${t}${charged > 0.01 ? ` charged ${charged.toFixed(2)}` : ''} (tick ${tick})`
    if (charge > 0.01) return `CHARGE ${charge.toFixed(2)} held (tick ${tick})`
    if (ready > 0.5) return `GUARD (tick ${tick})`
    return `CARRY (tick ${tick})`
  }

  const refresh = (): void => {
    const stage = getStage()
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
      { label: 'arc °/×', value: `${(((e?.arcTurn ?? 0) * 180) / Math.PI).toFixed(1)} / ${(e?.arcScale ?? 1).toFixed(2)}` },
      // …and which OTHER poses are carrying edits, so a session that spans
      // several never loses track of what is already in the block.
      { label: 'edited', value: touched.length ? touched.join(' ') : '—' },
    ]
    out.draw(fields)
    // Every marker, every frame: bones move, so a handle that did not follow
    // would point at where the elbow WAS. Re-parented if something took them —
    // a scenario change rebuilds the stage into this same scene, and a marker
    // that silently vanished would read as a broken tool rather than a lost
    // child.
    // The arc, when a stroke is the pose on screen.
    const arcA = strikeOfSlot(slot)
    const w = stage && wielder(stage)
    const showArc = arcA !== null && !!w && !!stage
    arcAll.visible = showArc
    arcLive.visible = showArc
    if (showArc && arcA && w) {
      const charge = chargeNow(stage)
      const e = edits[slot]
      const pa = arcAll.geometry.attributes.position as THREE.BufferAttribute
      const pl = arcLive.geometry.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < ARC_STEPS; i++) {
        const f = i / (ARC_STEPS - 1)
        headAt(arcA, f * arcA.ticks, charge, w, e, vHead)
        pa.setXYZ(i, vHead.x, vHead.y, vHead.z)
        // …and the live window stretched over its own span, so the bright line
        // is exactly the ticks that can cut.
        headAt(arcA, arcA.hitFrom + f * (arcA.hitTo - arcA.hitFrom), charge, w, e, vHead)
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

  const node = el(
    'div',
    {},
    targetPick.node,
    modeTag,
    out.node,
    el('div', { class: 'row' }, copy.node, reset.node),
    copyNote,
  )
  return { node, edits, editFor, apply, refresh }
}
