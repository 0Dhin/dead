import { qRotate, type BodyMorph, type Ctx, type HitEvent } from '@schizo/engine'
import { dollParts } from './muscle'

/**
 * WHICH PART DID THE BULLET ACTUALLY HIT (ADR 0069).
 *
 * The shot ray hits the CAPSULE — one collider — and until this module the
 * struck part was inferred from a rectangle map of the capsule surface
 * (`impactPart`): height bands for zones, "lateral offset = arm". That map
 * assumes a T-pose; an arm raised across the chest registered as chest, and
 * a "headshot" was the whole capsule width at head height.
 *
 * This is the honest answer: after the capsule confirms the hit, test the
 * bullet segment against THIS entity's thirteen posed doll parts — each
 * approximated as a capsule around its long axis — and take the first one
 * struck along the ray. Runs only on landed hits, on one entity, in the
 * victim's own onHit (deterministic: the doll parts are sim bodies, and the
 * math below is dot products, clamps and one sqrt-free comparison).
 *
 * The doll parts stay OUT of the raycast broadphase on purpose (they are
 * ghosted — a horde's worth of parts would swamp it); the capsule remains
 * the one broad target and the forgiving hitbox. When the ray grazes the
 * capsule but crosses no part, this returns null and the caller falls back —
 * the miss is the honesty, not an error.
 */

/** Extra reach on every part's capsule (m) — covers the box corners the
 *  capsule model shaves, and a little hit forgiveness. */
const PAD = 0.02
/** The head alone gets a fatter pad: geometric headshots are the precision
 *  contract (zone 0 damage), and a head-sized target with no grace reads as
 *  punishing rather than earned. */
const HEAD_PAD = 1.2
/** The test segment: start behind the capsule surface point (the ray hit
 *  the shell; the parts are inside), run far enough to cross any morph. */
const RAY_BACK = 0.2
const RAY_LEN = 1.4

interface PartShape {
  name: string
  /** Half-length of the capsule segment along the part's local Y. */
  halfSeg: number
  r2: number
}

/** Per-morph part capsules, derived once from the same `dollParts` table the
 *  physics builds from (so the shapes cannot drift from the doll). */
const shapeCache = new WeakMap<BodyMorph, PartShape[]>()

function shapesOf(morph: BodyMorph): PartShape[] {
  let s = shapeCache.get(morph)
  if (s) return s
  s = []
  for (const [name, def] of Object.entries(dollParts({ morph }))) {
    const g = def.geometry
    if (g.kind !== 'box') continue
    const r = (Math.max(g.he[0], g.he[2]) + PAD) * (name === 'head' ? HEAD_PAD : 1)
    s.push({ name, halfSeg: Math.max(0, g.he[1] - r), r2: r * r })
  }
  shapeCache.set(morph, s)
  return s
}

const LEG_PARTS = new Set(['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'])
const CORE_PARTS = new Set(['head', 'torso', 'pelvis'])
/**
 * When does a LIMB beat a CORE part on the same ray? By how SOLIDLY the ray
 * crossed it, not just by who was first. The capsule model runs limbs a
 * little fat (PAD + corner cover), so a mid-line shot at belly height GRAZES
 * the inner thigh of a mid-stride leg — and awarding that graze the limb
 * made a center-mass kill sever a leg (measured: the corpse suite's walking
 * zombie, every time). Meanwhile a side-on shot through a hanging arm into
 * the chest leads the torso by barely the arm's own thickness, so a pure
 * lead margin cannot separate the two cases. Depth can: the arm hit passes
 * near the limb's AXIS, the thigh graze near its rim.
 *
 * So: a SOLID limb crossing (inside INNER × radius) wins whenever the bullet
 * met it first; an edge graze only when it leads any core by EDGE_LEAD —
 * i.e. effectively never when there is body mass behind it, and always when
 * the limb is all the ray found.
 */
const LIMB_INNER = 0.8
const EDGE_LEAD = 0.25 / RAY_LEN // ray-parameter units
export const ARM_PARTS = new Set(['armL', 'armR', 'foreArmL', 'foreArmR'])

/** Damage-zone vocabulary (damage.ts: 0 head / 1 chest / 2 legs) for a doll
 *  part. Arms count as chest — there is no arm damage lane (yet). */
export const partZone = (part: string): number =>
  part === 'head' ? 0 : LEG_PARTS.has(part) ? 2 : 1

/** The severable joint a part hangs from (SEVER_PARTS vocabulary) — the
 *  zombie's limb ledger keys on it. '' = torso/pelvis, nothing severs. */
export const partJoint = (part: string): string => {
  if (part === 'head') return 'neck'
  if (ARM_PARTS.has(part)) return part.endsWith('R') ? 'shoulderR' : 'shoulderL'
  if (LEG_PARTS.has(part)) return part.endsWith('R') ? 'hipR' : 'hipL'
  return ''
}

export interface StruckPart {
  part: string
  zone: number
}

/**
 * The narrow phase. Closest-approach of the bullet segment to each part's
 * axis segment (Ericson's segment-segment, branchless where it can be);
 * among parts within their radius, the SMALLEST ray parameter wins — the
 * first flesh the bullet met, so a shot through a raised forearm into the
 * chest reports the forearm.
 */
export function selectStruckPart(ctx: Ctx, hit: HitEvent, morph: BodyMorph): StruckPart | null {
  const shapes = shapesOf(morph)
  const ox = hit.point[0] - hit.dir[0] * RAY_BACK
  const oy = hit.point[1] - hit.dir[1] * RAY_BACK
  const oz = hit.point[2] - hit.dir[2] * RAY_BACK
  // d1 = the full test segment vector (dir is unit — length RAY_LEN).
  const dx = hit.dir[0] * RAY_LEN
  const dy = hit.dir[1] * RAY_LEN
  const dz = hit.dir[2] * RAY_LEN
  let coreT = Infinity
  let corePart: string | null = null
  let limbT = Infinity
  let limbPart: string | null = null
  let limbSolid = false
  for (const sh of shapes) {
    const cap = ctx.part(sh.name)
    const c = cap.position()
    const axis = qRotate(cap.rotation(), [0, 1, 0])
    // Part segment: c ± axis·halfSeg. e2 = its full vector; r = start point.
    const e2x = axis[0] * (sh.halfSeg * 2)
    const e2y = axis[1] * (sh.halfSeg * 2)
    const e2z = axis[2] * (sh.halfSeg * 2)
    const p2x = c[0] - axis[0] * sh.halfSeg
    const p2y = c[1] - axis[1] * sh.halfSeg
    const p2z = c[2] - axis[2] * sh.halfSeg
    // Segment-segment closest approach (s on the bullet, u on the part).
    const rx = ox - p2x
    const ry = oy - p2y
    const rz = oz - p2z
    const a = dx * dx + dy * dy + dz * dz
    const e = e2x * e2x + e2y * e2y + e2z * e2z
    const f = e2x * rx + e2y * ry + e2z * rz
    const cD = dx * rx + dy * ry + dz * rz
    let s: number
    let u: number
    if (e <= 1e-9) {
      // The part is a sphere (halfSeg 0): closest point on the bullet only.
      s = Math.min(1, Math.max(0, -cD / a))
      u = 0
    } else {
      const b = dx * e2x + dy * e2y + dz * e2z
      const denom = a * e - b * b
      s = denom > 1e-9 ? Math.min(1, Math.max(0, (b * f - cD * e) / denom)) : 0
      u = Math.min(1, Math.max(0, (b * s + f) / e))
      s = Math.min(1, Math.max(0, (b * u - cD) / a))
    }
    const gx = ox + dx * s - (p2x + e2x * u)
    const gy = oy + dy * s - (p2y + e2y * u)
    const gz = oz + dz * s - (p2z + e2z * u)
    const d2 = gx * gx + gy * gy + gz * gz
    if (d2 <= sh.r2) {
      if (CORE_PARTS.has(sh.name)) {
        if (s < coreT) {
          coreT = s
          corePart = sh.name
        }
      } else if (s < limbT) {
        limbT = s
        limbPart = sh.name
        limbSolid = d2 <= sh.r2 * (LIMB_INNER * LIMB_INNER)
      }
    }
  }
  const part =
    limbPart && (limbSolid ? limbT < coreT : limbT + EDGE_LEAD < coreT)
      ? limbPart
      : corePart ?? limbPart
  if (!part) return null
  // The pelvis COVERS (a belly shot must find core mass, not the inner-thigh
  // lottery beside it) but never REPORTS: it is the doll's locked root while
  // standing — an impulse on it is a no-op, measured on the corpse-shot
  // probe — and `impactPart`'s vocabulary never had it, so no consumer
  // (kick, clutch, ledger) was built for it. The torso answers for it.
  const named = part === 'pelvis' ? 'torso' : part
  return { part: named, zone: partZone(named) }
}
