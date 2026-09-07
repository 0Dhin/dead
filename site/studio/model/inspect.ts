import { geomHalfExtents } from '@schizo/engine'
import * as THREE from 'three'
import type { Bench } from './bench'
import { benchBounds, drawnBounds } from './bench'
import { runChecks, type Checks } from './checks'

/**
 * THE FACTS API — the composed truth about a def, as data.
 *
 * This is the half of the model bench that serves an agent rather than a pair
 * of eyes, and the reason it exists is specific. A weapon's geometry is ~19
 * bones, each stated as a `pivot` in its PARENT's frame with an optional
 * rotation and an optional `parent`. To answer "where is the muzzle" from the
 * source you must walk that chain and compose the quaternions in your head —
 * which is precisely the process that produced ADR 0024's wrong mount off
 * numbers that all looked correct.
 *
 * So: ask the tool. Everything here is read off a LIVE bench — real bodies in
 * a real world, drawn by the real rig — so it cannot disagree with what is on
 * screen, which a second reader of the same source files eventually would.
 *
 * `studio.facts()` in the browser console.
 */

/** Rounded so a diff is readable and a paste is short. Sub-millimetre on a
 *  metre-scale body, which is finer than any authored number here. */
const P = 4
const r = (n: number): number => Math.round(n * 10 ** P) / 10 ** P
const v3 = (v: THREE.Vector3): [number, number, number] => [r(v.x), r(v.y), r(v.z)]

export interface PartFacts {
  name: string
  /** `box` / `sphere` / `cylinder` / `cone` / `capsule`. */
  kind: string
  /** Half-extents, or radius/half-height — whatever the kind carries. */
  size: number[]
  /** World position at rest. */
  pos: [number, number, number]
  /** Ghosted parts are the standing doll — present in the sim, intangible. */
  ghosted: boolean
}

export interface BoneFacts {
  name: string
  kind: string
  /**
   * WORLD position of the drawn bone's GEOMETRY CENTRE — pivot composed down
   * the parent chain, then the bone's own `offset` applied through it.
   *
   * Expensive to derive by hand and easy to get subtly wrong: `boneWorldOf`
   * alone gives the PIVOT, and a bone with a non-zero `offset` draws nowhere
   * near it — the rifle's magazine is 5.5 cm from its own pivot.
   */
  pos: [number, number, number]
  parent?: string
}

export interface ModelFacts {
  def: string
  /** Sim parts: what the world can hit. */
  parts: PartFacts[]
  /** Drawn bones: what you see. Empty for a def whose view declares no rig. */
  bones: BoneFacts[]
  counts: { parts: number; ghosted: number; bones: number }
  /**
   * How big the thing IS — the drawn shape unioned with its colliders.
   *
   * Not colliders alone. The rifle is one 0.075 × 0.14 × 0.95 box under prims
   * that reach past it in every direction, so a collider-only answer to "how
   * big is the rifle" is a description of something you cannot see. Unioned
   * rather than drawn-only because a collider that sticks out past the model
   * is itself worth knowing about.
   */
  bounds: { min: [number, number, number]; max: [number, number, number]; size: [number, number, number] }
  /** Total mass of the tangible parts, kg. */
  mass: number
  /**
   * Whether this subject's ragdoll has PARKED (ADR 0009), which changes what
   * the ghosted parts in the collider layer MEAN.
   *
   * A parked doll is asleep in place: those thirteen boxes are where the body
   * last drove them, not where it is now, and they will not move again. It is
   * the right answer for the game — nobody is near enough for the doll to be
   * worth simulating, the parts are ghosted and never drawn, and waking re-lays
   * them under the body — but a bench draws ghosts, so without saying this the
   * tool shows a character standing beside its own colliders and looks broken.
   *
   * Every creature parks here, because a bench has no pawn on it.
   */
  dollParked: boolean
  /**
   * The biggest distance from a DRAWN bone centre to the nearest COLLIDER
   * centre — the headline number of this whole tool.
   *
   * Measured against EVERY collider, ghosts included — on a character the
   * ghosted doll is what the drawn bones track, and excluding it reports every
   * limb as a metre from the capsule, which is true and useless.
   *
   * A weapon is one collision box under nineteen drawn prims, so a large value
   * there is expected and correct; what matters is being able to read it at
   * all. On a character it should be small, and a large one means the thing you
   * see is not the thing you can hit.
   */
  divergence: { max: number; bone: string } | null
  /**
   * Where a wieldable's sockets sit. Every one is a vector typed into
   * `entity.ts` and drawn nowhere, which is what this row is for.
   */
  wield?: Record<string, unknown>
  /** The eye-tests as arithmetic. See `checks.ts`. */
  checks: Checks
}

export function inspect(bench: Bench): ModelFacts {
  const ent = bench.world.entities.get(bench.id)

  const parts: PartFacts[] = []
  const partPos: THREE.Vector3[] = []
  let mass = 0
  for (const [name, partId] of ent?.partIds ?? []) {
    const rec = bench.world.bodies.get(partId)
    if (!rec) continue
    const g = rec.geom
    const size =
      g.kind === 'box' ? [r(g.he[0]), r(g.he[1]), r(g.he[2])]
      : g.kind === 'sphere' ? [r(g.r)]
      : g.kind === 'heightfield' ? [r(g.sx), r(g.maxY - g.minY), r(g.sz)]
      : g.kind === 'profile' || g.kind === 'convex' ? geomHalfExtents(g).map(r)
      : [r(g.r), r(g.hh)]
    const pos = new THREE.Vector3(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    parts.push({ name, kind: g.kind, size, pos: v3(pos), ghosted: rec.ghosted === true })
    // GHOSTS COUNT for the divergence. They are intangible to the world but
    // they are still colliders, and on a character they are THE colliders the
    // drawn bones are supposed to track — measuring against the capsule alone
    // reported every limb as a metre adrift, which is true and useless.
    partPos.push(pos)
    // Read from the physics body rather than re-derived from density × volume:
    // the body is what the sim actually shoves, and `mass-budget.test.ts` uses
    // the same source for the same reason. Tangible only — a frozen body reads
    // as fixed and carries no mass, so this is the AUTHORED mass, which is the
    // number the budget is written in.
    if (rec.ghosted !== true) mass += rec.rb.mass()
  }

  // The drawn skeleton, composed. `boneWorldOf` is the same seam the VRM
  // retarget and the golden tests read, so this is not a parallel derivation.
  const bones: BoneFacts[] = []
  const rigDef = bench.rig.rigDefOf(bench.id)
  const worlds = bench.rig.boneWorldOf(bench.id)
  const centre = new THREE.Vector3()
  let worst: { max: number; bone: string } | null = null
  for (const [name, m] of worlds ?? []) {
    const bone = rigDef?.bones?.[name]
    // The GEOMETRY centre, not the pivot: the prim sits at the bone's own
    // `offset` through that matrix. See `checks.ts`, which measures with it.
    const off = (bone as { offset?: number[] } | undefined)?.offset
    centre.set(off?.[0] ?? 0, off?.[1] ?? 0, off?.[2] ?? 0).applyMatrix4(m)
    bones.push({
      name,
      kind: (bone?.geom as { kind?: string } | undefined)?.kind ?? 'unknown',
      pos: v3(centre),
      ...(bone?.parent !== undefined ? { parent: bone.parent } : {}),
    })
    // Ghosts included — see `partPos` above.
    let near = Infinity
    for (const p of partPos) near = Math.min(near, centre.distanceTo(p))
    if (near !== Infinity && (worst === null || near > worst.max)) worst = { max: r(near), bone: name }
  }

  const box = drawnBounds(bench).union(benchBounds(bench))
  const size = new THREE.Vector3()
  box.getSize(size)

  const facts: ModelFacts = {
    def: bench.def,
    parts,
    bones,
    counts: {
      parts: parts.length,
      ghosted: parts.filter((p) => p.ghosted).length,
      bones: bones.length,
    },
    bounds: { min: v3(box.min), max: v3(box.max), size: v3(size) },
    mass: r(mass),
    dollParked:
      (ent?.state as { doll?: { hibernating?: boolean } } | undefined)?.doll?.hibernating === true,
    divergence: worst,
    checks: runChecks(bench),
  }
  const wieldable = ent?.def?.wieldable
  if (wieldable) facts.wield = wieldable as unknown as Record<string, unknown>
  return facts
}
