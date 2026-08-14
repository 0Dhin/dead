import { describe, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * A BLUEPRINT of the truck, drawn from its real spawned bodies — side, front
 * and rear, orthographic, to scale. Not a test: a dev tool, and the one that
 * made the F-150 reproportioning possible when the browser was unavailable
 * (a minimised Chrome window pauses rAF, so the game cannot render).
 *
 * OPT-IN — it only runs when you ask for an output path, so `npm test` skips
 * it and nothing writes files in CI:
 *
 *   BLUEPRINT_OUT=/tmp/truck.svg npx vitest run site/test/blueprint.test.ts
 *   rsvg-convert -w 1400 /tmp/truck.svg -o /tmp/truck.png
 *
 * Boxes only, which is every panel on this truck; cylinders draw as their
 * bounding box, which is close enough to judge a silhouette by.
 */

const OUT = process.env.BLUEPRINT_OUT

describe('truck blueprint (dev tool)', () => {
  it.skipIf(!OUT)('draws side, front and rear views', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const veh = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step()

    const ent = world.entities.get(veh)!
    const chassisY = world.bodies.get(ent.partIds.get('chassis')!)!.rb.translation().y
    const groundOffset = chassisY - 0.74 // def-local y ≈ world y − this

    interface Panel {
      name: string
      x: number; y: number; z: number
      hx: number; hy: number; hz: number
      rotX: number
      color: string
      wheel: boolean
    }
    const panels: Panel[] = []
    for (const [name, bid] of ent.partIds) {
      const rec = world.bodies.get(bid)
      if (!rec) continue
      const t = rec.rb.translation()
      const q = rec.rb.rotation()
      // Angle about X (every rotated panel here rakes about X only).
      const rotX = 2 * Math.atan2(q.x, q.w)
      let hx = 0.05
      let hy = 0.05
      let hz = 0.05
      if (rec.geom.kind === 'box') [hx, hy, hz] = rec.geom.he
      else if (rec.geom.kind === 'cylinder') { hx = rec.geom.r; hy = rec.geom.hh; hz = rec.geom.r }
      else if (rec.geom.kind === 'sphere') { hx = hy = hz = rec.geom.r }
      panels.push({
        name, x: t.x, y: t.y - groundOffset, z: t.z, hx, hy, hz, rotX,
        color: `#${rec.color.toString(16).padStart(6, '0')}`,
        wheel: /^w[FR][LR]$/.test(name),
      })
    }

    // Layout: 1 m = 100 px, y up. Side view (z→right, y→up), front (x, y), top (x, z).
    const S = 100
    const view = (
      title: string,
      ox: number,
      oy: number,
      hAxis: 'z' | 'x',
      vAxis: 'y' | 'z',
      depth: (p: Panel) => number,
      flipH: boolean,
    ): string => {
      const parts = [...panels].sort((a, b) => depth(a) - depth(b))
      const rects = parts.map((p) => {
        const hc = hAxis === 'z' ? p.z : p.x
        const hh = hAxis === 'z' ? p.hz : p.hx
        const vc = vAxis === 'y' ? p.y : p.z
        const vh = vAxis === 'y' ? p.hy : p.hz
        const px = ox + (flipH ? -hc : hc) * S - hh * S
        const py = vAxis === 'y' ? oy - vc * S - vh * S : oy + vc * S - vh * S
        const w = hh * 2 * S
        const h = vh * 2 * S
        const rot =
          vAxis === 'y' && hAxis === 'z' && Math.abs(p.rotX) > 0.01
            ? ` transform="rotate(${((flipH ? 1 : -1) * p.rotX * 180) / Math.PI} ${px + w / 2} ${py + h / 2})"`
            : ''
        const stroke = p.wheel ? '#111' : '#00000055'
        return `<rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${p.color}" stroke="${stroke}" stroke-width="0.7"${rot}/>`
      })
      return `<text x="${ox - 300}" y="${oy + 40}" font-family="monospace" font-size="18" fill="#333">${title}</text>\n${rects.join('\n')}`
    }

    const ground = (ox: number, oy: number, w: number): string =>
      `<line x1="${ox - w}" y1="${oy}" x2="${ox + w}" y2="${oy}" stroke="#999" stroke-dasharray="6 4"/>`

    // Side view is the one that judges proportion, so it gets its own row at
    // full size; front and rear sit beside each other under it. Depth sorts
    // FAR→NEAR so the nearest panel is drawn last (on top).
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="1080" viewBox="0 0 1400 1080">
<rect width="1400" height="1080" fill="#f4f4f2"/>
${ground(700, 420, 420)}
${view('SIDE — nose left', 700, 420, 'z', 'y', (p) => -p.x, false)}
${ground(380, 900, 200)}
${view('FRONT', 380, 900, 'x', 'y', (p) => -p.z, false)}
${ground(1020, 900, 200)}
${view('REAR', 1020, 900, 'x', 'y', (p) => p.z, true)}
<text x="60" y="1050" font-family="monospace" font-size="14" fill="#555">1 m = 100 px · dashed line = ground · drawn from the truck's real spawned bodies</text>
</svg>`
    writeFileSync(OUT!, svg)
    console.log(`wrote ${OUT} (${panels.length} panels)`)
  }, 120_000)
})
