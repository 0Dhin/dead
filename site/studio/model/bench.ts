import * as THREE from 'three'
import { DT, LocalSequencer, SimWorld, qIdent } from '@schizo/engine'
import { AvatarSync, PrimPools, RigRenderer, entityBounds } from '@schizo/client'
import { resolveFactory } from '../../../packages/engine/src/entity/def'
import { defs } from '../../manifest.sim'
import { PhysDebug } from '../../../packages/client/src/render/phys-debug'
import { studioPack } from '../shared/scene'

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
 * **It adds no `SCENARIOS` entry, and that is load-bearing.** `golden-parity`
 * sweeps scenarios by FILTER rather than by name, so anything added there is
 * swept into the goldens. A tool that spawns its own world cannot touch them.
 *
 * The subject holds still because **time does not advance**, not because it is
 * frozen. `draw()` never steps the world, so one step to create the bodies is
 * the only step there is.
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
 * How high to spawn so the subject SITS ON the floor rather than through it.
 *
 * A def's parts are authored around its own origin, and where that origin sits
 * inside the shape is the author's business — a pawn's is between its feet, a
 * rifle's is in the middle of its box. Spawning everything at zero therefore
 * buries half of anything centred, which on a bench reads as a modelling fault
 * that is not there.
 *
 * `entityBounds().lift` is the kit's own answer to exactly this question (the
 * place tool uses it to drop a ghost onto the ground), so this is that number
 * rather than a second opinion about it.
 */
function liftOf(def: string): number {
  const entry = (defs as Record<string, { parts?: unknown }>)[def]
  if (!entry?.parts) return 0
  const parts = resolveFactory(entry.parts as never, {})
  return entityBounds(parts).lift + CLEARANCE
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
  /** The entity under inspection — the first, and the one every readout and
   *  overlay is about. */
  id: number
  /** Every spawned entity, including the extra sizes. */
  ids: number[]
  /** The def name it was spawned from. */
  def: string
  /** Re-draw at the current state. Nothing here steps the sim — the subject is
   *  frozen, so one draw is every draw. */
  draw(): void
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
  const avatars = opts.avatars === true ? new AvatarSync(scene, pack.views, rig) : null
  const phys = new PhysDebug(scene)
  // The whole reason this tool exists on the collider side: the standing
  // doll's parts are ghosted, so every other tool in the repo skips them.
  phys.showGhosted = true

  const world = await SimWorld.create({ registry: pack.registry, seed: 7, localClient: CLIENT })
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)

  /** Bodies the RIG asked to hide — its `hideParts`, captured after the first
   *  draw. Anything in here stays hidden however the prims layer is toggled. */
  const rigHidden = new Set<number>()

  const seq = new LocalSequencer()
  const lift = liftOf(def)
  const ids: number[] = [seq.spawn(def, [0, lift, 0], qIdent(), 0)]
  // Extra sizes, laid out to the subject's right with a gap that grows with
  // the size so a giant does not stand inside its neighbour.
  let x = 0
  for (const h of opts.sizes ?? []) {
    x += SIZE_GAP * Math.max(1, h)
    ids.push(seq.spawn(def, [x, lift * h, 0], qIdent(), 0, { morph: { height: h } }))
  }
  // The ONLY step. It exists to create the bodies, not to simulate — after it
  // nothing advances, so the subject stays exactly where its def puts it. One
  // tick of gravity is 1.4 mm and the lift above already clears the floor.
  world.step(seq.drain())
  const id = ids[0]!

  const bench: Bench = {
    world,
    rig,
    pools,
    phys,
    id,
    ids,
    def,
    draw() {
      // alpha 1, fixed DT: the subject does not move, so there is nothing to
      // interpolate and every frame is the same frame.
      rig.frame(world, 1, DT, undefined, undefined)
      // AFTER the rig, always: `AvatarSync` retargets the bone transforms the
      // rig has just written, so running it first drapes the skin over the
      // previous pose. Same ordering note the stage carries.
      avatars?.frame(world, DT, null)
      pools.frame(1, world.bodies.values(), DT)
      phys.frame(world, 1)
    },
    setPrims(on) {
      for (const e of ids) {
        if (on) rig.hiddenEntities.delete(e)
        else rig.hiddenEntities.add(e)
      }
      for (const rec of world.bodies.values()) {
        // Restore to the RIG's baseline, not to visible. `hideParts` is applied
        // once when the rig registers — not per frame — so blanket-unhiding
        // here permanently revealed the parts a rig exists to replace. On the
        // rifle that is its single collision box, which duly appeared as a
        // slab swallowing all nineteen drawn prims.
        if (on) {
          if (!rigHidden.has(rec.id)) pools.unhide(rec.id)
        } else {
          pools.hide(rec.id)
        }
      }
    },
    dispose() {
      for (const rec of world.bodies.values()) pools.remove(rec)
      rig.reset()
      avatars?.reset()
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
  // THEN record what it hid, which is the baseline `setPrims` restores to.
  bench.draw()
  for (const rec of world.bodies.values()) if (pools.isHidden(rec.id)) rigHidden.add(rec.id)
  return bench
}

/**
 * World-space bounds of every body the subject owns — colliders, ghosts and
 * all.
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
  for (const rec of bench.world.bodies.values()) {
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
    }
    centre.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    box.expandByPoint(centre.clone().sub(half))
    box.expandByPoint(centre.clone().add(half))
  }
  return box
}
