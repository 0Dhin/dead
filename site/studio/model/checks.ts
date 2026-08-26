import * as THREE from 'three'
import type { Bench } from './bench'

/**
 * THE CHECKS — the eye-tests, written as arithmetic.
 *
 * `docs/weapon-hold.md` argues that *"correct is not the same as good, and our
 * tests only ever measured correct"*, and it is right — but that is an argument
 * for measuring BETTER THINGS, not for abandoning measurement. Several of its
 * own acceptance criteria are computable and had simply never been computed.
 *
 * Every check here answers a question somebody has already written down in
 * prose and then had no way to verify:
 *
 * - **Gaps** — `content/weapons/rifle/view.ts` claims *"every piece seated
 *   into its neighbor"* and *"no float gap"*. Nothing checked it.
 * - **Symmetry** — a mistyped sign on one side of a body is invisible until
 *   somebody notices the character limps.
 * - **Hidden parts** — `anatomy.test.ts` pins this for the doll, because *"a
 *   doll part left out of hideParts draws as a bare box inside the
 *   character"*. Nothing pins it for a weapon or a model skin.
 *
 * The loop this is for: **the bench is where you discover the invariant,
 * `site/test/` is where it gets pinned.** A finding here should end up as a
 * test, not stay a number in a dev tool.
 */

/**
 * A gap wide enough to read as a seam on screen.
 *
 * `weapon-hold.md` puts the threshold for a visible float at two centimetres
 * ("a two-centimetre gap reads as floating from every angle") — but that is
 * for a hand against a stock at arm's length. Between two pieces of one
 * object, held at bench distance, a quarter of that already shows.
 */
const SEAM = 0.005

/** An overlap deeper than this is two prims sharing space rather than seated
 *  into one another. Seating is deliberate here — the rifle's furniture is
 *  authored to interlock — so this only flags the extreme. */
const DEEP = 0.03

interface Obb {
  name: string
  centre: THREE.Vector3
  half: THREE.Vector3
  /** Column axes of the box's own frame. */
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3]
}

/**
 * Separation between two oriented boxes along their 15 SAT axes.
 *
 * Positive = a gap, and the value is a true lower bound on the distance
 * (exact when the nearest features are faces, which for axis-ish prims is
 * nearly always). Negative = they overlap, and the magnitude is the shallowest
 * penetration — the distance one would have to move to come apart.
 *
 * Boxes rather than exact geometry because every prim here either is a box or
 * is well approximated by one at the scale the answer matters.
 */
function separation(a: Obb, b: Obb): number {
  const d = new THREE.Vector3().subVectors(b.centre, a.centre)
  let best = -Infinity
  const test = (axis: THREE.Vector3): void => {
    const len = axis.length()
    if (len < 1e-6) return // parallel edge pair — degenerate, skip
    const n = axis.clone().divideScalar(len)
    const ra =
      Math.abs(n.dot(a.axes[0])) * a.half.x +
      Math.abs(n.dot(a.axes[1])) * a.half.y +
      Math.abs(n.dot(a.axes[2])) * a.half.z
    const rb =
      Math.abs(n.dot(b.axes[0])) * b.half.x +
      Math.abs(n.dot(b.axes[1])) * b.half.y +
      Math.abs(n.dot(b.axes[2])) * b.half.z
    best = Math.max(best, Math.abs(n.dot(d)) - ra - rb)
  }
  for (const ax of a.axes) test(ax)
  for (const ax of b.axes) test(ax)
  for (const ax of a.axes) for (const bx of b.axes) test(new THREE.Vector3().crossVectors(ax, bx))
  return best
}

/** The drawn bones as boxes, in world space. */
function boneObbs(bench: Bench): Obb[] {
  const worlds = bench.rig.boneWorldOf(bench.id)
  const rigDef = bench.rig.rigDefOf(bench.id)
  if (!worlds || !rigDef) return []
  const out: Obb[] = []
  for (const [name, m] of worlds) {
    const g = rigDef.bones?.[name]?.geom as
      | { kind: string; he?: number[]; r?: number; hh?: number }
      | undefined
    if (!g) continue
    const half =
      g.kind === 'box' && g.he ? new THREE.Vector3(g.he[0], g.he[1], g.he[2])
      : g.kind === 'sphere' && g.r !== undefined ? new THREE.Vector3(g.r, g.r, g.r)
      : g.r !== undefined && g.hh !== undefined ? new THREE.Vector3(g.r, g.hh, g.r)
      : null
    if (!half) continue
    // `boneWorldOf` gives the PIVOT's world matrix; the geometry sits at the
    // bone's own `offset` through it (`rig.ts`: `vB.set(bone.offset).applyMatrix4(worldM)`).
    // Measuring pivot-to-pivot instead reported a 43 mm float gap between the
    // rifle's magazine and its baseplate, which are in fact seated together —
    // the offset is exactly what carries a geometry off its joint.
    const off = (rigDef.bones?.[name] as { offset?: number[] } | undefined)?.offset
    const centre = new THREE.Vector3(off?.[0] ?? 0, off?.[1] ?? 0, off?.[2] ?? 0).applyMatrix4(m)
    const e = new THREE.Matrix4().extractRotation(m).elements
    out.push({
      name,
      centre,
      half,
      axes: [
        new THREE.Vector3(e[0], e[1], e[2]),
        new THREE.Vector3(e[4], e[5], e[6]),
        new THREE.Vector3(e[8], e[9], e[10]),
      ],
    })
  }
  return out
}

export interface GapFinding {
  a: string
  b: string
  /** Positive is a gap, negative is an overlap. Metres. */
  sep: number
  kind: 'float' | 'deep'
}

/**
 * Neighbouring prims that neither touch nor sensibly interlock.
 *
 * Only PARENT–CHILD pairs, deliberately. Two unrelated prims being apart is
 * the normal state of a model — a barrel is not supposed to touch a magazine —
 * so comparing everything to everything would bury the signal. What a
 * "seated into its neighbor" claim is actually about is the chain.
 */
export function gaps(bench: Bench): GapFinding[] {
  const boxes = new Map(boneObbs(bench).map((o) => [o.name, o]))
  const rigDef = bench.rig.rigDefOf(bench.id)
  const out: GapFinding[] = []
  for (const [name, bone] of Object.entries(rigDef?.bones ?? {})) {
    const parent = (bone as { parent?: string }).parent
    if (parent === undefined) continue
    const a = boxes.get(parent)
    const b = boxes.get(name)
    if (!a || !b) continue
    const sep = separation(a, b)
    if (sep > SEAM) out.push({ a: parent, b: name, sep, kind: 'float' })
    else if (sep < -DEEP) out.push({ a: parent, b: name, sep, kind: 'deep' })
  }
  return out.sort((x, y) => Math.abs(y.sep) - Math.abs(x.sep))
}

export interface SymmetryFinding {
  pair: string
  /** How far the right-hand thing is from its left-hand thing's mirror, m. */
  off: number
}

/**
 * Left/right pairs that are not mirror images across the sagittal plane.
 *
 * Names ending `L`/`R` are the convention throughout — `armL`/`armR`,
 * `sightF` is not a pair. A body is authored symmetric at rest, so anything
 * here is either a typo or a deliberate asymmetry nobody wrote down.
 *
 * The mirror is x → −x, because `muscle.ts` states the body faces −z with +x
 * to its right.
 */
export function symmetry(bench: Bench, tol = 1e-3): SymmetryFinding[] {
  const out: SymmetryFinding[] = []
  const worlds = bench.rig.boneWorldOf(bench.id)
  const at = new Map<string, THREE.Vector3>()
  for (const [name, m] of worlds ?? []) at.set(name, new THREE.Vector3().setFromMatrixPosition(m))
  for (const [name, p] of at) {
    if (!name.endsWith('L')) continue
    const twin = at.get(`${name.slice(0, -1)}R`)
    if (!twin) continue
    const off = new THREE.Vector3(-p.x, p.y, p.z).distanceTo(twin)
    if (off > tol) out.push({ pair: name.slice(0, -1), off })
  }
  return out.sort((a, b) => b.off - a.off)
}

/**
 * Physics parts a rig replaces but forgot to hide.
 *
 * `anatomy.test.ts` pins this for the doll — *"a doll part left out of
 * hideParts draws as a bare box inside the character"* — and nothing pins it
 * anywhere else. The rifle's single collision box is the same failure one
 * entity down: leave it visible and it swallows all nineteen prims, which is
 * exactly what this tool showed the first time it was pointed at one.
 */
export function unhidden(bench: Bench): string[] {
  const ent = bench.world.entities.get(bench.id)
  const rigDef = bench.rig.rigDefOf(bench.id)
  // No rig means the parts ARE the model, so nothing should be hidden.
  if (!ent || !rigDef?.bones || Object.keys(rigDef.bones).length === 0) return []
  const out: string[] = []
  for (const [name, partId] of ent.partIds) {
    const rec = bench.world.bodies.get(partId)
    // A ghost is intangible and already invisible; only a TANGIBLE part drawn
    // beside the model it is supposed to be replaced by is a fault.
    if (!rec || rec.ghosted === true) continue
    if (!bench.pools.isHidden(partId)) out.push(name)
  }
  return out
}

export interface Checks {
  gaps: GapFinding[]
  symmetry: SymmetryFinding[]
  unhidden: string[]
  /**
   * Whether this rig POSES itself, which decides what the numbers above mean.
   *
   * On a `static` rig — a weapon — the drawn shape IS the geometry, so a gap
   * between neighbours is a modelling fault and a left/right difference is a
   * typo. Both are findings.
   *
   * On a `biped` — a character — neither is. Limbs are authored to overlap
   * their parents at the joints precisely so no gap opens when they rotate
   * (the pawn's pelvis and thigh interpenetrate by 10 cm, deliberately), and
   * the rest pose is an IDLE with sway and a gait phase in it, so the two
   * sides are not mirror images and are not supposed to be. Reported anyway,
   * because a reader may still want the number — but not as a fault.
   */
  posed: boolean
}

export function runChecks(bench: Bench): Checks {
  const pose = bench.rig.rigDefOf(bench.id)?.pose
  return {
    gaps: gaps(bench),
    symmetry: symmetry(bench),
    unhidden: unhidden(bench),
    posed: pose !== undefined && pose !== 'static',
  }
}
