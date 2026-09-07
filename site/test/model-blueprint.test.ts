import { describe, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { LocalSequencer, Registry, SimWorld, geomHalfExtents, qIdent, resolveFactory } from '@schizo/engine'
import { entityBounds } from '@schizo/client'
import { defs } from '../manifest.sim'

/**
 * A BLUEPRINT of any def's COLLIDERS — front, side and top, orthographic, to
 * scale, as SVG. Not a test: a dev tool, and the headless half of the studio's
 * model bench (docs/studio-model.md).
 *
 * `site/test/blueprint.test.ts` is the same idea for the truck, and this is
 * that idea generalised — its header says why it exists at all: *"the one that
 * made the F-150 reproportioning possible when the browser was unavailable (a
 * minimised Chrome window pauses rAF, so the game cannot render)."*
 *
 * The point for an AI agent is the one CLAUDE.md makes from the other
 * direction: **headless GPU is SwiftShader and lies**, so a rendered frame is
 * not a trustworthy instrument here. This is vector, deterministic, diffable
 * as text, and involves no GPU at all. A picture that is not pixels.
 *
 * OPT-IN, so `npm test` skips it and nothing writes files in CI:
 *
 *   MODEL_BLUEPRINT=rifle MODEL_OUT=/tmp/rifle.svg npx vitest run -c site/vitest.config.ts test/model-blueprint.test.ts
 *   MODEL_BLUEPRINT=pawn  MODEL_OUT=/tmp/pawn.svg  …
 *
 * `MODEL_FACTS=1` writes the same subject's geometry as JSON beside the SVG —
 * the composed numbers, for a reader that would rather not parse a drawing.
 *
 * WHAT IT DRAWS, and the honest limit: the SIM's parts, because those are what
 * a headless world has. The DRAWN rig lives behind `RigRenderer`, which needs
 * three and a GPU context — so a weapon's nineteen prims are not here, only
 * the one box they hide inside. The bench in the browser is where those are
 * looked at. What this gives an agent is bulk, proportion and placement, which
 * is exactly what the truck blueprint was for.
 */

const SUBJECT = process.env.MODEL_BLUEPRINT
const OUT = process.env.MODEL_OUT
const FACTS = process.env.MODEL_FACTS === '1'

/** Pixels per metre. A 1.75 m body lands at 175 px tall — legible without
 *  scaling in any viewer, and the same scale the truck blueprint uses. */
const PPM = 100

/** Margin around each view, in metres, so a part on the edge is not clipped. */
const PAD = 0.15

interface Slab {
  name: string
  /** World centre. */
  c: [number, number, number]
  /** Half extents, axis-aligned (a rotated prim draws as its bounding box —
   *  close enough to judge a silhouette by, which is the truck blueprint's own
   *  stated compromise). */
  h: [number, number, number]
  ghosted: boolean
}

/** One orthographic view: which world axes map to the drawing's x and y. */
const VIEWS: { name: string; x: 0 | 1 | 2; y: 0 | 1 | 2; flipX?: boolean }[] = [
  { name: 'side', x: 2, y: 1 },
  { name: 'front', x: 0, y: 1 },
  { name: 'top', x: 2, y: 0, flipX: true },
]

const esc = (s: string): string => s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!)

function svg(slabs: Slab[], subject: string): string {
  // One bound for every view, so the three are at the SAME scale and can be
  // compared against each other by eye.
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (const s of slabs) {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i]!, s.c[i]! - s.h[i]!)
      hi[i] = Math.max(hi[i]!, s.c[i]! + s.h[i]!)
    }
  }
  const span = (i: number): number => hi[i]! - lo[i]! + PAD * 2

  const panels: string[] = []
  let offsetX = 0
  for (const v of VIEWS) {
    const w = span(v.x) * PPM
    const h = span(v.y) * PPM
    // Back to front by depth, so a near part covers a far one — the same
    // depth-sort the truck blueprint does.
    const depth = [0, 1, 2].find((a) => a !== v.x && a !== v.y)!
    const sorted = [...slabs].sort((a, b) => a.c[depth]! - b.c[depth]!)
    const rects = sorted.map((s) => {
      const cx = v.flipX === true ? hi[v.x]! - s.c[v.x]! : s.c[v.x]! - lo[v.x]!
      const rw = s.h[v.x]! * 2 * PPM
      const rh = s.h[v.y]! * 2 * PPM
      const px = (cx + PAD) * PPM - rw / 2
      // SVG y grows downward; the world's grows up.
      const py = h - ((s.c[v.y]! - lo[v.y]! + PAD) * PPM + rh / 2)
      const style = s.ghosted
        ? 'fill="none" stroke="#6f7d84" stroke-width="1" stroke-dasharray="4 3"'
        : 'fill="#2b333b" fill-opacity="0.55" stroke="#a8b6bd" stroke-width="1"'
      return `      <rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" ${style}><title>${esc(s.name)}</title></rect>`
    })
    panels.push(
      `  <g transform="translate(${offsetX.toFixed(1)},0)">\n` +
        `    <text x="4" y="14" fill="#6f7d84" font-family="monospace" font-size="11">${v.name}</text>\n` +
        `    <g transform="translate(0,20)">\n${rects.join('\n')}\n    </g>\n` +
        `  </g>`,
    )
    offsetX += w + 24
  }

  const totalH = Math.max(...VIEWS.map((v) => span(v.y) * PPM)) + 20
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${offsetX.toFixed(0)}" height="${totalH.toFixed(0)}" ` +
    `viewBox="0 0 ${offsetX.toFixed(0)} ${totalH.toFixed(0)}">\n` +
    `  <rect width="100%" height="100%" fill="#080c11"/>\n` +
    `  <text x="4" y="${(totalH - 4).toFixed(0)}" fill="#6f7d84" font-family="monospace" font-size="10">` +
    `${esc(subject)} · ${slabs.length} parts · ${PPM} px = 1 m · dashed = ghosted</text>\n` +
    panels.join('\n') +
    `\n</svg>\n`
  )
}

describe('model blueprint (dev tool)', () => {
  it.skipIf(!SUBJECT || !OUT)('draws a def orthographically, from its real bodies', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()

    const entry = (defs as Record<string, { parts?: unknown }>)[SUBJECT!]
    if (!entry) throw new Error(`no such def: ${SUBJECT} — one of ${Object.keys(defs).sort().join(' ')}`)
    const lift = entry.parts ? entityBounds(resolveFactory(entry.parts as never, {})).lift : 0
    const id = seq.spawn(SUBJECT!, [0, lift, 0], qIdent(), 0)
    // One step to create the bodies. Nothing simulates after it — same
    // contract as the browser bench.
    world.step(seq.drain())

    const ent = world.entities.get(id)
    if (!ent) throw new Error(`${SUBJECT} spawned no entity`)
    const slabs: Slab[] = []
    for (const [name, partId] of ent.partIds) {
      const rec = world.bodies.get(partId)
      if (!rec) continue
      const g = rec.geom
      const h: [number, number, number] =
        g.kind === 'box' ? [g.he[0], g.he[1], g.he[2]]
        : g.kind === 'sphere' ? [g.r, g.r, g.r]
        : g.kind === 'capsule' ? [g.r, g.hh + g.r, g.r]
        : g.kind === 'heightfield' ? [g.sx / 2, (g.maxY - g.minY) / 2, g.sz / 2]
        : g.kind === 'profile' || g.kind === 'convex' ? geomHalfExtents(g)
        : [g.r, g.hh, g.r]
      slabs.push({
        name,
        c: [rec.currPos[0], rec.currPos[1], rec.currPos[2]],
        h,
        ghosted: rec.ghosted === true,
      })
    }

    writeFileSync(OUT!, svg(slabs, SUBJECT!))
    if (FACTS) {
      const round = (n: number): number => Math.round(n * 1e4) / 1e4
      writeFileSync(
        OUT!.replace(/\.svg$/, '') + '.json',
        JSON.stringify(
          {
            def: SUBJECT,
            parts: slabs.map((s) => ({
              name: s.name,
              centre: s.c.map(round),
              half: s.h.map(round),
              ghosted: s.ghosted,
            })),
            counts: { parts: slabs.length, ghosted: slabs.filter((s) => s.ghosted).length },
          },
          null,
          2,
        ) + '\n',
      )
    }
    world.dispose()
  })
})
