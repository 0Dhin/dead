import * as THREE from 'three'
import { DT, LocalSequencer, SimWorld, geomHalfExtents, qIdent } from '@schizo/engine'
import { AvatarSync, ModelSync, PrimPools, RigRenderer, entityBounds } from '@schizo/client'
import { resolveFactory } from '../../../packages/engine/src/entity/def'
import { defs } from '../../manifest.sim'
import { PhysDebug } from '../../../packages/client/src/render/phys-debug'
import { studioPack } from '../shared/scene'
import { WAVE_VARIANTS } from '../../../content/creatures/waves'

/**
 * THE BENCH — one def, alone, at rest, in a real world.
 *
 * The other two studio tools drive `@schizo/stage`, whose unit is a SCENARIO:
 * a pawn, a ground, a scripted input timeline. That is the right harness for
 * watching motion and the wrong one for looking at a thing. A rifle staged
 * through it has to be spawned, claimed and equipped by a pawn before you can
 * see it at all, and then it is in a fist.
 *
 * So this boots its own world and puts exactly one entity in it. Same
 * `SimWorld`, same `RigRenderer`, same `PrimPools` the game draws through —
 * the studio's standing rule is that there is no second render path that could
 * drift from what ships (ADR 0055) — but no scenario, no pawn, no script.
 *
 * It adds no `SCENARIOS` entry, which is what keeps it at zero risk to the
 * goldens (`packages/stage/src/scenarios.ts` explains why that matters).
 *
 * The subject holds still because **time does not advance**, not because it is
 * frozen. `draw()` never steps the world, so the boot steps are the only steps
 * there are — and it defaults to `dt = 0`, which is the other half of that
 * sentence and was missing for a while. A `biped` rig keeps its OWN clock: it
 * advances a gait phase by whatever `dt` it is handed, every call. Handed the
 * fixed tick from a render loop that never steps the sim, it walks on the
 * spot — measured at 55° → 43° → 35° of thigh swing over three seconds while
 * `world.tick` sat at 31. Every "the zombie's arms are twisted" report traces
 * back to that: the pose was not broken, it was mid-stride and moving.
 *
 * So the rig's clock only runs where the sim's does. The settle loop below
 * draws with `DT` on each step it takes; after it, every rendered frame draws
 * with 0.
 *
 * A CHARACTER needs more than one of them, and needs a floor. A `biped` rig
 * poses itself from state that starts at zero — gait phase, foot plants, the
 * ragdoll blend — and its foot IK probes downward for ground. Spawned into an
 * empty world it is in free fall on the frame it is born, so the rig poses it
 * AIRBORNE: limbs thrown out, no plant, nothing settled.
 *
 * That distinction cost an hour. Freezing looks like the obvious way to hold a
 * weapon still, and it makes the body FIXED — and `PrimPools.frame` opens with
 * `if (rec.fixed) continue`, so a fixed body never receives another matrix
 * write. Including the zero-scale write that implements hiding. The rifle's
 * rig asks for its collision box to be hidden (`hideParts: ['body']`), that
 * request silently never landed, and the box drew at full size straight
 * through all nineteen prims — a black slab with the sights poking out of it.
 */

/** The one client id this world has. Nothing here is networked. */
const CLIENT = 1

/** A hair of clearance above the computed lift, so a body resting exactly on
 *  the floor plane does not z-fight it. */
const CLEARANCE = 0.002

/** Spacing between size copies, in metres, before the size multiplier. About
 *  a shoulder width plus room to see between them. */
const SIZE_GAP = 0.9

/**
 * The MOST ticks a self-posing rig is given to settle before time stops.
 *
 * Half a second at 60 Hz — enough for the feet to find the floor and the gait
 * to leave its birth pose. A cap rather than a count: `settled` below usually
 * stops first.
 *
 * Only for rigs that POSE themselves. A `static` rig is its geometry — a
 * weapon settled for half a second is a weapon lying on its side, which is a
 * true fact about gravity and the wrong thing to inspect.
 */
const SETTLE_TICKS = 30

/**
 * How high to spawn so the subject's COLLIDERS clear y = 0.
 *
 * A def's parts are authored around its own origin, and where that origin sits
 * inside the shape is the author's business — a pawn's is between its feet, a
 * rifle's is in the middle of its box. Spawning everything at zero therefore
 * buries half of anything centred.
 *
 * `entityBounds().lift` is the kit's own answer to exactly this question (the
 * place tool uses it to drop a ghost onto the ground), so this is that number
 * rather than a second opinion about it.
 *
 * ⚠ It answers about COLLIDERS, and on anything with a rig or a model skin the
 * colliders are not what you see. The rifle's box is 0.28 m deep and its drawn
 * magazine hangs 8.4 cm below the bottom of it, so a lift that puts the box on
 * the floor puts 10.4 cm of magazine THROUGH the floor — measured, and exactly
 * what the bench used to show. The drawn shape is only knowable once the rig
 * has drawn a frame (and a GLB skin has landed), so the floor is placed
 * afterwards from `drawnBounds`, not guessed from here.
 */
function liftOf(def: string): number {
  const entry = (defs as Record<string, { parts?: unknown }>)[def]
  if (!entry?.parts) return 0
  const parts = resolveFactory(entry.parts as never, {})
  return entityBounds(parts).lift + CLEARANCE
}

/**
 * Whether this def's rig poses itself — the one question that decides how the
 * bench presents it.
 *
 * `rig.ts` treats anything that is not `'static'` as self-posing, **including
 * an absent `pose` key**, which is how every character in the repo is authored
 * (`content/creatures/kit.view.ts` and `content/pawn` both omit it). A test
 * for `pose !== undefined && pose !== 'static'` therefore excludes precisely
 * the subjects that need the floor, which is a mistake worth not repeating.
 */
function posesItself(def: string, views: Record<string, unknown>): boolean {
  const pose = (views[def] as { rig?: { pose?: string } } | undefined)?.rig?.pose
  return (views[def] as { rig?: unknown } | undefined)?.rig !== undefined && pose !== 'static'
}

/**
 * Whether this subject's ragdoll has PARKED, which is where settling stops.
 *
 * ADR 0009 lets a doll hibernate when no pawn is near enough for it to matter,
 * and on a bench no pawn is ever near — so every creature parks, a beat after
 * it spawns. Parking sleeps the thirteen doll parts IN PLACE while the capsule
 * walks on without them (`doll.ts` says so in as many words), which is correct
 * and invisible in the game: the parts are ghosted, and waking re-lays them
 * wherever the body has got to.
 *
 * It is neither correct nor invisible HERE, because the collider layer draws
 * ghosts. Measured on the zombie: the doll parks at tick 14, and from there the
 * capsule separates from it at 1.56 cm per tick — 24.8 cm by tick 30, which is
 * a character standing visibly outside its own colliders and was reported as
 * exactly that. Nothing about those ticks improves the pose; they only walk the
 * capsule away from a doll that has stopped following.
 *
 * So this is the settle's real stopping condition and the tick cap is only a
 * backstop. Read defensively: it is another package's state shape, and a def
 * with no doll simply never parks and runs the cap out.
 */
function dollParked(world: SimWorld, id: number): boolean {
  const st = world.entities.get(id)?.state as { doll?: { hibernating?: boolean } } | undefined
  return st?.doll?.hibernating === true
}

/**
 * The height this def actually SHIPS at, as a multiple of the adult capsule.
 *
 * A creature's size is a spawn param, not part of its def: `waves.ts` hands
 * `zombie-tank` a `morph.height` of 1.28, `zombie-tiny` 0.58, `zombie-super`
 * 1.18. So a bench that spawns bare shows all four zombies the same size,
 * reports 80 kg for every one of them, and is quietly describing bodies the
 * game never puts on screen — a tank that is not a tank.
 *
 * Read from `WAVE_VARIANTS` rather than restated, so it cannot drift from what
 * the waves spawn. (The studio already imports content directly where content
 * is the only place a fact lives — `content/clips/sample`, `content/ui/tokens`.)
 *
 * 1 for everything else, which is every def with no morph anyway.
 */
function shippedHeight(def: string): number {
  return WAVE_VARIANTS.find((v) => v.defName === def)?.height ?? 1
}

export interface BenchOpts {
  /**
   * Extra copies of the subject at other body sizes, laid out beside it.
   *
   * [ADR 0007](../../../docs/decisions/0007-bodies-come-in-sizes.md) says
   * bodies come in sizes and that different things scale by different factors.
   * A row of them is the cheapest way to see that hold — or to catch the one
   * thing scaling by the wrong factor, which reads as a broken character
   * rather than as a wrong number.
   *
   * Ignored by a def with no morph, which is everything but a humanoid.
   */
  sizes?: number[]
  /** Bind the VRM skin the game binds. A rebuild, like the anim tool's. */
  avatars?: boolean
}

export interface Bench {
  world: SimWorld
  rig: RigRenderer
  pools: PrimPools
  phys: PhysDebug
  /** The GLB skins, for a def that wears one (`ViewDef.model` — the combat
   *  pistol is the first). Null is not "no skin": every bench has one, it
   *  simply binds nothing when the def declares nothing. */
  models: ModelSync
  /** The entity under inspection — the first, and the one every readout and
   *  overlay is about. */
  id: number
  /** Every spawned entity, including the extra sizes. */
  ids: number[]
  /** The def name it was spawned from. */
  def: string
  /** Whether this subject's rig poses itself — see `posesItself`. It decides
   *  whether the bench gives it a floor to stand on, and it changes what the
   *  checks MEAN (`checks.ts`: `posed`). */
  posed: boolean
  /**
   * Re-draw at the current state, advancing the renderer's own clocks by `dt`.
   *
   * **Zero unless the sim just stepped.** A `biped` rig integrates a gait
   * phase out of `dt` whether or not the world moved, so a render loop that
   * passes a fixed tick walks the subject on the spot over a frozen sim. The
   * tool calls this every rendered frame with no argument; only the settle
   * loop passes `DT`, on the steps it actually takes.
   */
  draw(dt?: number): void
  /**
   * Show or hide the DRAWN model, leaving the colliders alone.
   *
   * Two mechanisms, because there are two kinds of drawn thing: the entity's
   * own physics parts go through `PrimPools.hide` per body, and its render-only
   * rig bones go through `RigRenderer.hiddenEntities` — the same set first
   * person uses to take the pawn's body off the screen.
   */
  setPrims(on: boolean): void
  dispose(): void
}

/**
 * Build a bench around one def.
 *
 * Async because `SimWorld.create` boots the wasm physics world. The caller
 * disposes the previous bench before awaiting a new one — see `main.ts`, which
 * serialises this the way `Transport.load` does, and for the same reason: two
 * worlds in flight free the same wasm heap twice.
 */
export async function buildBench(def: string, scene: THREE.Scene, opts: BenchOpts = {}): Promise<Bench> {
  const pack = studioPack()
  const pools = new PrimPools(scene)
  const rig = new RigRenderer(pools, pack.views)
  // The caller ASKED for skins (`avatars: true`), so a per-client graphics
  // preference must not quietly answer "no" on its behalf — see
  // `AvatarSync.forceAvatars`. Studio-only: nothing in the game sets this.
  const avatars = opts.avatars === true ? new AvatarSync(scene, pack.views, rig) : null
  if (avatars) avatars.forceAvatars = true
  // Unconditional, unlike the VRM avatars. A `ViewDef.model` skin is not a
  // debug overlay a reader opts into — it IS the thing the game draws, and
  // `hideParts` means the prims under it are hidden whether or not anything
  // replaces them. Left out, the combat pistol drew as its bare collision box.
  const models = new ModelSync(scene, pack.views, pools)
  const phys = new PhysDebug(scene)
  // See `showGhosted` in `phys-debug.ts` for why this is off everywhere else.
  phys.showGhosted = true

  const world = await SimWorld.create({ registry: pack.registry, seed: 7, localClient: CLIENT })
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)

  /**
   * Bodies a RENDERER asked to hide — the baseline the prims toggle restores
   * to, rather than "everything visible".
   *
   * Kept live rather than snapshotted once. Two renderers hide parts and they
   * do it on different clocks: a rig applies `hideParts` synchronously when it
   * registers, a model skin applies its own only once the GLB has landed,
   * which is several frames later and may be after the reader has already
   * toggled something. A snapshot taken at boot does not know about the
   * second, so restoring from it un-hid the combat pistol's collision box and
   * drew it straight through the mesh — the same failure the rifle had, one
   * renderer along. `draw` refreshes this whenever the layer is on, where
   * "hidden right now" is by definition the baseline.
   */
  const hiddenBaseline = new Set<number>()
  let primsOn = true

  const posed = posesItself(def, pack.views as Record<string, unknown>)

  const seq = new LocalSequencer()
  // A FLOOR, but only for something that STANDS on one. Without it a character
  // is airborne on the frame it is born and the rig poses it accordingly. It
  // is the fixtures' 512 m slab and it draws — the studio's own floor sits
  // above it and the fog closes the room well inside its edge, so it is never
  // the thing you see.
  //
  // A weapon settles for nothing (no ticks are taken for it), so for one this
  // slab is a 512 m collider in the collider view and a plane pinned at y = 0
  // that the studio floor then has to be kept above — which is exactly the
  // constraint that made the drawn magazine sink through it. Not spawning it
  // is what frees the floor to move to where the model actually ends.
  if (posed) seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const lift = liftOf(def)
  const own = shippedHeight(def)
  const ids: number[] = [seq.spawn(def, [0, lift * own, 0], qIdent(), 0, { morph: { height: own } })]
  // Extra sizes, laid out to the subject's right with a gap that grows with
  // the size so a giant does not stand inside its neighbour.
  let x = 0
  for (const h of opts.sizes ?? []) {
    x += SIZE_GAP * Math.max(1, h)
    ids.push(seq.spawn(def, [x, lift * h, 0], qIdent(), 0, { morph: { height: h } }))
  }
  world.step(seq.drain())
  const id = ids[0]!

  const bench: Bench = {
    world,
    rig,
    pools,
    phys,
    models,
    id,
    ids,
    def,
    posed,
    draw(dt = 0) {
      // alpha 1: there is no previous tick to interpolate from — time is
      // stopped, so the current state IS the frame.
      rig.frame(world, 1, dt, undefined, undefined)
      // AFTER the rig, always: `AvatarSync` retargets the bone transforms the
      // rig has just written, so running it first drapes the skin over the
      // previous pose. Same ordering note the stage carries.
      avatars?.frame(world, dt, null)
      models.frame(world, 1, dt)
      pools.frame(1, world.bodies.values(), dt)
      phys.frame(world, 1)
      // What the renderers have hidden while the layer is on IS the baseline.
      // Re-read rather than remembered, so a skin that binds late is included.
      if (primsOn) {
        hiddenBaseline.clear()
        for (const rec of world.bodies.values()) if (pools.isHidden(rec.id)) hiddenBaseline.add(rec.id)
      }
    },
    setPrims(on) {
      primsOn = on
      for (const e of ids) {
        if (on) rig.hiddenEntities.delete(e)
        else rig.hiddenEntities.add(e)
        // A model skin has no hidden-set of its own to join, so it is taken
        // off the screen the only way a scene graph offers.
        const skin = models.rootOf(e)
        if (skin) skin.visible = on
      }
      for (const rec of world.bodies.values()) {
        // Restore to the RENDERERS' baseline, not to visible. Blanket-unhiding
        // here permanently revealed the parts a rig or a skin exists to
        // replace: on the rifle its single collision box, which duly appeared
        // as a slab swallowing all nineteen drawn prims.
        if (on) {
          // `models.hidesBody` asked FIRST, and not folded into the baseline:
          // with `?prims=0` in the URL the layer is off before the GLB has
          // landed, so there is no frame in which the baseline could have
          // observed the skin's hides. Toggling prims back on then revealed the
          // combat pistol's collision box straight through its mesh.
          if (!hiddenBaseline.has(rec.id) && !models.hidesBody(rec.id)) pools.unhide(rec.id)
        } else {
          pools.hide(rec.id)
        }
      }
    },
    dispose() {
      for (const rec of world.bodies.values()) pools.remove(rec)
      rig.reset()
      avatars?.reset()
      models.dispose()
      world.dispose()
      // …and take the meshes out of the SCENE, not just the pool. The studio
      // switches subject by disposing one bench and booting the next into the
      // same scene; without this the old one stays behind, frozen, drawn over
      // the top of the new one. (`Stage.dispose` carries the same note, having
      // learned it the same way.)
      pools.dispose()
      phys.dispose()
    },
  }
  // One draw first, so the rig registers and applies its own `hideParts` —
  // which the draw then records as the baseline `setPrims` restores to.
  bench.draw()

  // Let a self-posing rig settle, DRAWING ON EVERY STEP. Both halves matter:
  // the sim step lands the feet, and the draw is what lets the rig's own gait
  // and blends converge alongside it. Stepping without drawing leaves the rig
  // at its birth pose; drawing without stepping is the walk-on-the-spot the
  // header describes.
  if (posed) {
    for (let i = 0; i < SETTLE_TICKS; i++) {
      world.step([])
      bench.draw(DT)
      if (dollParked(world, id)) break
    }
  }
  return bench
}

/**
 * World-space bounds of what is actually DRAWN.
 *
 * The other bounds function here measures colliders, and on everything with a
 * rig or a skin those are the wrong shape: the rifle hides its one collision
 * box under nineteen prims that reach 8.4 cm below it, and the combat pistol
 * hides its box entirely under a GLB. Framing, the size readout and the floor
 * all want this one; only the physics questions want the other.
 *
 * Three sources, because there are three ways a thing can be drawn:
 *
 *  · **rig bones** — the prims, through `boneWorldOf`. Note this returns the
 *    bone's PIVOT; the geometry sits at its `offset` through that matrix
 *    (`rig.ts`), and measuring the pivot instead is what once reported a
 *    43 mm float gap between two seated pieces of the rifle.
 *  · **a model skin** — a GLB, measured off the bound scene graph.
 *  · **visible colliders** — for a def with neither, where the parts ARE the
 *    model. A crate is its box.
 *
 * Subject only, never the world: the staged floor is 512 m across and
 * measuring it in turns the subject into a speck.
 */
export function drawnBounds(bench: Bench): THREE.Box3 {
  const box = new THREE.Box3()
  const half = new THREE.Vector3()
  const centre = new THREE.Vector3()
  const rot = new THREE.Matrix4()
  const grow = (): void => {
    box.expandByPoint(centre.clone().sub(half))
    box.expandByPoint(centre.clone().add(half))
  }

  for (const e of bench.ids) {
    const rigDef = bench.rig.rigDefOf(e)
    const worlds = bench.rig.boneWorldOf(e)
    for (const [name, bone] of Object.entries(rigDef?.bones ?? {})) {
      const m = worlds?.get(name)
      const g = (bone as { geom?: { kind: string; he?: number[]; r?: number; hh?: number } }).geom
      if (!m || !g) continue
      if (g.kind === 'box' && g.he) half.set(g.he[0], g.he[1], g.he[2])
      else if (g.kind === 'sphere' && g.r !== undefined) half.set(g.r, g.r, g.r)
      else if (g.r !== undefined && g.hh !== undefined) half.set(g.r, g.hh, g.r)
      else continue
      const off = (bone as { offset?: number[] }).offset
      centre.set(off?.[0] ?? 0, off?.[1] ?? 0, off?.[2] ?? 0).applyMatrix4(m)
      // Rotate the half-extents into world so a tilted prim (the rifle's
      // magazine is one) is bounded rather than clipped.
      const el = rot.extractRotation(m).elements
      half.set(
        Math.abs(el[0]) * half.x + Math.abs(el[4]) * half.y + Math.abs(el[8]) * half.z,
        Math.abs(el[1]) * half.x + Math.abs(el[5]) * half.y + Math.abs(el[9]) * half.z,
        Math.abs(el[2]) * half.x + Math.abs(el[6]) * half.y + Math.abs(el[10]) * half.z,
      )
      grow()
    }

    const skin = bench.models.rootOf(e)
    if (skin) box.union(new THREE.Box3().setFromObject(skin))

    const ent = bench.world.entities.get(e)
    for (const partId of ent?.partIds.values() ?? []) {
      const rec = bench.world.bodies.get(partId)
      // Only what is on screen: a part a rig or a skin has hidden is measured
      // through the thing that replaced it, not twice.
      if (!rec || bench.pools.isHidden(partId)) continue
      const g = rec.geom
      switch (g.kind) {
        case 'box': half.set(g.he[0], g.he[1], g.he[2]); break
        case 'sphere': half.set(g.r, g.r, g.r); break
        case 'cylinder':
        case 'cone': half.set(g.r, g.hh, g.r); break
        case 'capsule': half.set(g.r, g.hh + g.r, g.r); break
      case 'profile': { const he = geomHalfExtents(g); half.set(he[0], he[1], he[2]); break }
        case 'profile': { const he = geomHalfExtents(g); half.set(he[0], he[1], he[2]); break }
      }
      centre.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
      grow()
    }
  }
  return box
}

/**
 * World-space bounds of every body the bench SPAWNED — colliders, ghosts, and
 * the extra size copies with them.
 *
 * That last part matters to a caller: with `sizes` on this is the width of the
 * whole ROW, which is what `frameSubject` wants and not what a reader of one
 * subject's dimensions expects.
 *
 * Deliberately not the kit's `entityBounds`, which measures the AUTHORED parts
 * in the entity frame. That is the right number for spawn clearance and the
 * wrong one here: this tool's question is what the thing actually occupies once
 * its parts are placed, which is only knowable from the live bodies.
 */
export function benchBounds(bench: Bench): THREE.Box3 {
  const box = new THREE.Box3()
  const half = new THREE.Vector3()
  const centre = new THREE.Vector3()
  // The SUBJECT's own bodies, not the world's. The bench spawns a floor for a
  // character to stand on, and that floor is 512 m across — measured in, it
  // takes the framing with it and the subject becomes a speck.
  const mine = new Set<number>()
  for (const e of bench.ids) {
    const ent = bench.world.entities.get(e)
    for (const partId of ent?.partIds.values() ?? []) mine.add(partId)
  }
  for (const rec of bench.world.bodies.values()) {
    if (!mine.has(rec.id)) continue
    const g = rec.geom
    // A conservative box: the prim's own half-extents, unrotated. Exact for a
    // box at rest and an over-estimate for a rotated one, which is the right
    // direction for a bound.
    switch (g.kind) {
      case 'box': half.set(g.he[0], g.he[1], g.he[2]); break
      case 'sphere': half.set(g.r, g.r, g.r); break
      case 'cylinder':
      case 'cone': half.set(g.r, g.hh, g.r); break
      case 'capsule': half.set(g.r, g.hh + g.r, g.r); break
      case 'profile': { const he = geomHalfExtents(g); half.set(he[0], he[1], he[2]); break }
      case 'heightfield': half.set(g.sx / 2, (g.maxY - g.minY) / 2, g.sz / 2); break
    }
    centre.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    box.expandByPoint(centre.clone().sub(half))
    box.expandByPoint(centre.clone().add(half))
  }
  return box
}
