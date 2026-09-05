import * as THREE from 'three'
import { DT, LocalSequencer, SimWorld, geomHalfExtents, type SpawnSubmitter } from '@schizo/engine'
import { AvatarSync, ModelSync, PrimPools, RigRenderer } from '@schizo/client'
import { PhysDebug } from '../../../packages/client/src/render/phys-debug'
import { studioPack } from '../shared/scene'
import { bootstrap } from '../../manifest.sim'
import { LAYOUT, rotOf, type Placement } from '../../../content/world/layout'
import type { ModeId } from '../../../content/modes/kit'

/**
 * THE MAP, IN A REAL WORLD — what `/studio/world/` is looking at.
 *
 * The other three tools each stage a SUBJECT: a scenario, a clip, one def on a
 * bench. This one stages the whole shipped map, by calling the game's own
 * `bootstrap` — the same function `site/main.ts` and the hub both call, not a
 * copy of it. That is the only way an editor's answer to "where is everything"
 * can be trusted, and it is the same promise `shared/scene.ts` makes about
 * staging shipped content.
 *
 * ── TIME DOES NOT ADVANCE, and that is the editing contract ──
 *
 * `draw()` never steps. What you see is the world AS SPAWNED, which is what
 * the table you are editing actually says — and the guns therefore hover the
 * 30 cm they are staged above the deck, visibly, rather than resting on it.
 *
 * That is deliberate and it is the difference between an editor and a viewer.
 * Settle first and the gizmo sits at the spawn position while the mesh sits
 * wherever physics dropped it, so the handle you drag and the thing you are
 * looking at are 30 cm apart and every edit is off by the difference. `step()`
 * exists for when the question is genuinely "does this come to rest where I
 * meant", and any edit re-spawns from the table and discards it.
 *
 * The model bench's warning applies in full and is why `draw` defaults to
 * `dt = 0`: a self-posing rig keeps its OWN clock and walks on the spot over a
 * frozen world if you hand it a fixed tick. Only `step()` passes `DT`.
 *
 * ── EDITING IS DESPAWN-AND-RESPAWN, and the side effect is the point ──
 *
 * There is no `move` op and this tool invents none — structural change stays
 * structural (`engine/src/sim/ops.ts`). Committing a drag despawns the entity
 * and spawns it again at the new place, which bumps `entitiesRev`, which is
 * what `FlowField.raster` is keyed on. So the nav grid re-rasterizes the
 * instant you let go: *did I just seal that doorway with the 1 m cells?*
 * answers itself, with no button and no staleness.
 *
 * It is also why a DRAG shows a ghost rather than moving the real thing —
 * respawning per pointer event would rebuild the physics world sixty times a
 * second. `select.ts` owns the ghost; this owns the commit.
 */

/** The one client id this world has. Nothing here is networked. */
const CLIENT = 1

/**
 * Ticks a `step()` takes.
 *
 * A quarter second — enough for a staged gun to fall its 30 cm and for the
 * flow field to have expanded a few budgets' worth, short enough that holding
 * the button is a scrub rather than a wait.
 */
export const STEP_TICKS = 15

export interface WorldStage {
  world: SimWorld
  /**
   * The renderers, for the CONSOLE.
   *
   * Nothing in the tool reads `rig`, `pools` or `models` — `draw` owns them.
   * They are on the handle because `studio.stage` is a documented console
   * surface (docs/studio.md) and `Bench` exposes the same three for the same
   * reason: the fastest way to answer an unanticipated question about a frame
   * is to reach into the thing that drew it. Deliberate surface, not leftovers.
   */
  rig: RigRenderer
  pools: PrimPools
  models: ModelSync
  /** Read by the tool: the colliders layer. */
  phys: PhysDebug
  /**
   * The tool's working copy of the table — the thing being edited.
   *
   * Seeded from `LAYOUT` and mutated in place. The FILE is not written until
   * a save, so this and `content/world/layout.ts` disagree exactly as long as
   * there are unsaved changes, which is what the tool's change list reports.
   */
  layout: Placement[]
  /** Live entity id per `layout` index. Re-written when a placement is edited,
   *  because an edit is a despawn and a fresh spawn. */
  ids: number[]
  /**
   * Which LINE of the file each working entry came from — `null` for one the
   * tool added.
   *
   * This is what makes the write-back exact. Without it the diff is
   * index-aligned, so deleting the sixth of twenty-two placements reads as
   * "entry 5 became entry 6, entry 6 became entry 7, …" — seventeen changes for
   * one deletion, and seventeen file lines rewritten (losing their arithmetic
   * and their formatting) to express it. Measured: removing the warehouse
   * reported 17. With origins it reports one removal and rewrites one line.
   */
  origins: Array<number | null>
  /** Whether `step()` has ever run — the readouts that depend on physics or on
   *  an expanded flow field say so rather than reporting a zero as a fact. */
  readonly stepped: boolean
  draw(dt?: number): void
  /** Advance real sim ticks, drawing each one, so a rig's own clock keeps step
   *  with the world's (the bench's rule). */
  step(ticks?: number): void
  /** Commit a placement's new position/rotation/params. Returns the new id. */
  commit(index: number, next: Placement): number
  /**
   * Re-spawn a placement with DIFFERENT params while leaving its table entry
   * untouched — the terrain's recipe lives in `terrain.ts`, not in the map
   * line that hands it over, so an edit to the ground must not read as an
   * edit to the map (ADR 0094). Returns the new id.
   */
  reparam(index: number, params: Placement['params']): number
  /** Append a placement and spawn it. Returns its index. */
  add(next: Placement): number
  /** Put a placement BACK at an index — the exact inverse of `remove`, and the
   *  reason undo can restore a deleted thing to where it was in the table
   *  rather than to the end of it. Order is load-bearing (`layout.ts`). */
  insert(index: number, next: Placement, origin: number | null): void
  /** Remove a placement and despawn it. Returns what it took out, so undo can
   *  put the placement back at its index WITH the file line it came from. */
  remove(index: number): { placement: Placement; origin: number | null } | null
  /** The index this entity id belongs to, or −1 for population/unknown. */
  indexOf(entity: number): number
  /** World-space bounds of one placement's live bodies. */
  boundsOf(index: number): THREE.Box3
  /** Point the flow field's goal somewhere, so `blocked` cells raster and
   *  reachability means something after a `step()`. */
  aimFlow(x: number, z: number): void
  dispose(): void
}

export interface StageOpts {
  /** Seed the population layer too. Off by default: the map is the subject,
   *  and a hundred bodies standing on it are a hundred things in the way of
   *  looking at it. */
  mode?: ModeId
  horde?: number
  /** Bind the VRM skins the game binds. Only meaningful with a population. */
  avatars?: boolean
}

/**
 * Boot the shipped map.
 *
 * Async because `SimWorld.create` boots the wasm physics world. The caller
 * disposes the previous stage before awaiting a new one — two worlds in flight
 * free the same wasm heap twice, which is the trap `transport.ts` and
 * `model/bench.ts` both document.
 */
export async function buildWorldStage(scene: THREE.Scene, opts: StageOpts = {}): Promise<WorldStage> {
  const pack = studioPack()
  const pools = new PrimPools(scene)
  const rig = new RigRenderer(pools, pack.views)
  // A quality preference may veto the game; it may not veto a direct
  // instruction from a dev tool. Same rule both other tools follow.
  const avatars = opts.avatars === true ? new AvatarSync(scene, pack.views, rig) : null
  if (avatars) avatars.forceAvatars = true
  const models = new ModelSync(scene, pack.views, pools)
  const phys = new PhysDebug(scene)
  // The map's own ghosted bodies are worth drawing here for the same reason
  // the bench turns this on: with them skipped there is no view anywhere of
  // what a thing is actually made of.
  phys.showGhosted = true

  const world = await SimWorld.create({ registry: pack.registry, seed: 7, localClient: CLIENT })
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)

  const seq = new LocalSequencer()
  const ids: number[] = []
  // A RECORDING SUBMITTER, so the id↔placement mapping comes from the spawn
  // calls themselves rather than from arithmetic on entity ids. It could have
  // been arithmetic — `LocalSequencer` allocates from 1 and `bootstrap` drains
  // `LAYOUT` first, in order, which `site/test/layout.test.ts` pins. Reading
  // the returned ids instead means the mapping survives anything that changes
  // about either, including a bootstrap that one day spawns something before
  // the table.
  const recorder: SpawnSubmitter = {
    spawn(def, pos, rot, owner, params) {
      const id = seq.spawn(def, pos, rot, owner, params)
      ids.push(id)
      return id
    },
  }
  bootstrap(recorder, { mode: opts.mode, horde: opts.horde ?? 0 })
  world.step(seq.drain())

  const layout: Placement[] = LAYOUT.map((p) => ({ ...p, pos: [...p.pos] as Placement['pos'] }))
  // Identity at boot is the identity map: entry i IS file line i.
  const origins: Array<number | null> = LAYOUT.map((_, i) => i)
  let stepped = false

  const spawnOne = (p: Placement): number => {
    const id = seq.spawn(p.def, p.pos, rotOf(p), 0, p.params)
    world.step(seq.drain())
    return id
  }

  const stage: WorldStage = {
    world,
    rig,
    pools,
    phys,
    models,
    layout,
    ids,
    origins,
    get stepped() {
      return stepped
    },
    draw(dt = 0) {
      // alpha 1: with time stopped there is no previous tick to interpolate
      // from, so the current state IS the frame.
      rig.frame(world, 1, dt, undefined, undefined)
      // AFTER the rig, always: `AvatarSync` retargets the bone transforms the
      // rig has just written, so running it first drapes the skin over the
      // previous pose.
      avatars?.frame(world, dt, null)
      models.frame(world, 1, dt)
      pools.frame(1, world.bodies.values(), dt)
      phys.frame(world, 1)
    },
    step(ticks = STEP_TICKS) {
      for (let i = 0; i < ticks; i++) {
        world.step([])
        // Drawn on every step, not just at the end: the sim step lands the
        // bodies and the draw is what lets a rig's own gait and blends
        // converge alongside them. Stepping without drawing leaves every rig
        // at its birth pose.
        stage.draw(DT)
      }
      stepped = true
    },
    commit(index, next) {
      const old = ids[index]
      if (old !== undefined) seq.submit({ t: 'despawn', id: old })
      layout[index] = next
      const id = spawnOne(next)
      ids[index] = id
      return id
    },
    reparam(index, params) {
      const p = layout[index]
      if (!p) return -1
      const old = ids[index]
      if (old !== undefined) seq.submit({ t: 'despawn', id: old })
      const id = spawnOne({ ...p, params })
      ids[index] = id
      return id
    },
    add(next) {
      layout.push(next)
      ids.push(spawnOne(next))
      // No file line behind it — that is what makes it an APPEND at save time.
      origins.push(null)
      return layout.length - 1
    },
    insert(index, next, origin) {
      const at = Math.max(0, Math.min(index, layout.length))
      layout.splice(at, 0, next)
      ids.splice(at, 0, spawnOne(next))
      origins.splice(at, 0, origin)
    },
    remove(index) {
      const placement = layout[index]
      if (!placement) return null
      const old = ids[index]
      if (old !== undefined) {
        seq.submit({ t: 'despawn', id: old })
        world.step(seq.drain())
      }
      const origin = origins[index] ?? null
      layout.splice(index, 1)
      ids.splice(index, 1)
      origins.splice(index, 1)
      return { placement, origin }
    },
    indexOf(entity) {
      const i = ids.indexOf(entity)
      // Anything past the table is population — a director or a body a mode
      // placed. Not editable here: the map is the world's and who stands on it
      // is a mode's (ADR 0042).
      return i >= 0 && i < layout.length ? i : -1
    },
    boundsOf(index) {
      return boundsOfEntity(world, ids[index])
    },
    aimFlow(x, z) {
      // Any entity's ctx will do — `setFlowGoals` is world-scoped, and this is
      // the call that brings the field into existence at all. Without it
      // `world.flowField` is undefined and the blocked-cell overlay has
      // nothing to read.
      const any = world.entities.values().next().value
      any?.ctx.setFlowGoals([[x, 0, z]])
    },
    dispose() {
      for (const rec of world.bodies.values()) pools.remove(rec)
      rig.reset()
      avatars?.reset()
      models.dispose()
      world.dispose()
      // …and out of the SCENE, not just the pool. Switching worlds disposes
      // one stage and boots the next into the same scene; without this the old
      // one stays behind, frozen, drawn over the top of the new one.
      pools.dispose()
      phys.dispose()
      // `FlowDebug` is NOT disposed here, and is not owned here: it caches
      // nothing per world (it re-reads the raster on its own cadence), so the
      // tool builds one and hands the stage's world to it every frame, across
      // as many rebuilds as a population toggle causes. It also has no
      // `dispose` — adding one would be a framework edit for a lifetime this
      // tool does not need.
    },
  }

  // One draw so every rig registers and applies its own `hideParts` before
  // anything is measured or picked.
  stage.draw()
  return stage
}

/**
 * World-space bounds of one entity's bodies.
 *
 * Colliders rather than the drawn shape, unlike the model bench's
 * `drawnBounds`, and the difference is what the number is FOR. There the
 * question was how big a thing looks; here it is what a thing occupies on the
 * map — which is the collider question, and the one the flow raster and the
 * exclusion boxes both answer to.
 *
 * Conservative on rotation: half-extents unrotated, exact for the axis-aligned
 * case that every scenery placement is and an over-estimate otherwise, which
 * is the right direction for a bound.
 */
export function boundsOfEntity(world: SimWorld, entity: number | undefined): THREE.Box3 {
  const box = new THREE.Box3()
  if (entity === undefined) return box
  const ent = world.entities.get(entity)
  if (!ent) return box
  const half = new THREE.Vector3()
  const centre = new THREE.Vector3()
  for (const partId of ent.partIds.values()) {
    const rec = world.bodies.get(partId)
    if (!rec) continue
    const g = rec.geom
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
    if (g.kind === 'heightfield') centre.y += (g.minY + g.maxY) / 2
    box.expandByPoint(centre.clone().sub(half))
    box.expandByPoint(centre.clone().add(half))
  }
  return box
}
