import { cone, cylinder, dCos, dSin, defineEntity, num, qAxisAngle, qMul, sphere, type PartDef } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A TREE in the plaza's own prim vocabulary (ADR 0094), in four kinds:
 * `round` (a two-course trunk, two branch stubs, a canopy of five spheres
 * with the sunlit ones on top — Breath of the Wild's broadleaf blob), `pine`
 * (four stacked cones, each offset a little), `dead` (a bare trunk and
 * three crooked limbs, for the dry ground), `bush` (three low spheres, no
 * trunk). `size` scales any of them; `tint` (0…1) slides the leaves between
 * two greens and a lighter third.
 *
 * Only the TRUNK and the canopy are solid. The branches are sensors: a stub
 * at head height that stops a running pawn dead would be a wall nobody can
 * see. All arithmetic on `size`; the tilts are `qAxisAngle` and `dSin` —
 * sim domain, and a limb's end has to land on the same float everywhere.
 */

/** Leaf greens, cool → warm → light: the terrain's own family a little
 *  deeper, and the top spheres a step lighter than the rest. */
const GREENS = [0x4d7d38, 0x5a8a3a, 0x7aa64a] as const
const PINES = [0x386532, 0x3f6f36, 0x4f7f40] as const
const TRUNK = 0x6b4a2e
const TRUNK_DARK = 0x5a3d26
const DEAD = 0x8a7d6c
const DEAD_DARK = 0x6f6458

const lerpHex = (a: number, b: number, t: number): number => {
  const ch = (s: number): number => Math.round(((a >> s) & 0xff) + (((b >> s) & 0xff) - ((a >> s) & 0xff)) * t)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
const along = (stops: readonly [number, number, number], t: number): number =>
  t < 0.5 ? lerpHex(stops[0], stops[1], t * 2) : lerpHex(stops[1], stops[2], (t - 0.5) * 2)
/** A hex made lighter by `k` (0 = as is, 1 = white). */
const lighter = (h: number, k: number): number => lerpHex(h, 0xffffff, k)

export default defineEntity({
  parts: (params) => {
    const size = Math.max(0.3, Math.min(1.8, num(params, 'size', 1)))
    const kind = params.kind === 'pine' || params.kind === 'dead' || params.kind === 'bush' ? params.kind : 'round'
    const tint = Math.max(0, Math.min(1, num(params, 'tint', 0.5)))
    const s = size
    const parts: Record<string, PartDef> = {}
    const limb = (name: string, len: number, r: number, yaw: number, tilt: number, at: number, colour: number): void => {
      // A cylinder stands along +Y; tilted over by `tilt` about an axis
      // turned to `yaw`, its far end lands out and up from the trunk.
      const rot = qMul(qAxisAngle([0, 1, 0], yaw), qAxisAngle([1, 0, 0], tilt))
      const dx = dSin(tilt) * dSin(yaw) * len * 0.5
      const dz = dSin(tilt) * dCos(yaw) * len * 0.5
      const dy = dCos(tilt) * len * 0.5
      parts[name] = prim(cylinder(len, r), [dx, at + dy, dz], colour, rot)
      parts[name]!.sensor = true
    }
    if (kind === 'round') {
      const green = along(GREENS, tint)
      const lower = 2.2 * s
      const upper = 1.9 * s
      parts.trunk = prim(cylinder(lower, 0.3 * s), [0, lower / 2, 0], TRUNK_DARK)
      parts.trunkUp = prim(cylinder(upper, 0.22 * s), [0, lower + upper / 2 - 0.1 * s, 0], TRUNK)
      limb('limbA', 1.6 * s, 0.09 * s, 0.7, 1.05, lower * 0.85, TRUNK)
      limb('limbB', 1.4 * s, 0.08 * s, 3.6, 1.1, lower * 1.05, TRUNK)
      const c = 4.6 * s
      parts.crown = prim(sphere(2.2 * s), [0, c, 0], green)
      parts.crownE = prim(sphere(1.6 * s), [1.6 * s, c - 0.5 * s, 0.5 * s], green)
      parts.crownW = prim(sphere(1.5 * s), [-1.4 * s, c - 0.3 * s, -0.8 * s], lerpHex(green, GREENS[0], 0.3))
      parts.crownN = prim(sphere(1.3 * s), [0.3 * s, c - 0.2 * s, -1.6 * s], green)
      parts.crownTop = prim(sphere(1.4 * s), [-0.3 * s, c + 1.3 * s, 0.2 * s], lighter(green, 0.12))
    } else if (kind === 'pine') {
      const green = along(PINES, tint)
      const trunk = 2.6 * s
      parts.trunk = prim(cylinder(trunk, 0.22 * s), [0, trunk / 2, 0], TRUNK_DARK)
      let y = trunk - 0.6 * s
      const tiers: Array<[number, number, number, number]> = [
        [4.2, 2.3, 0.15, -0.1],
        [3.4, 1.8, -0.12, 0.14],
        [2.6, 1.3, 0.08, 0.06],
        [1.8, 0.8, -0.05, -0.08],
      ]
      for (const [i, [h, r, ox, oz]] of tiers.entries()) {
        parts[`tier${i}`] = prim(cone(h * s, r * s), [ox * s, y + (h * s) / 2, oz * s], lighter(green, i * 0.05))
        y += h * s * 0.42
      }
    } else if (kind === 'dead') {
      const trunk = 3.4 * s
      parts.trunk = prim(cylinder(trunk, 0.2 * s), [0, trunk / 2, 0], DEAD_DARK)
      limb('limbA', 1.8 * s, 0.08 * s, 0.4, 0.7, trunk * 0.55, DEAD)
      limb('limbB', 1.5 * s, 0.07 * s, 2.6, 0.9, trunk * 0.75, DEAD)
      limb('limbC', 1.2 * s, 0.06 * s, 4.4, 0.6, trunk * 0.9, DEAD)
    } else {
      const green = along(GREENS, tint)
      parts.a = prim(sphere(0.9 * s), [0, 0.7 * s, 0], green)
      parts.b = prim(sphere(0.7 * s), [0.7 * s, 0.5 * s, 0.3 * s], lighter(green, 0.08))
      parts.c = prim(sphere(0.65 * s), [-0.6 * s, 0.55 * s, -0.4 * s], lerpHex(green, GREENS[0], 0.4))
    }
    for (const p of Object.values(parts)) p.surface = 'wood'
    return parts
  },
})
