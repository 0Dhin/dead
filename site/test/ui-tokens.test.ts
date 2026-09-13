import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as tokens from '../../content/ui/tokens.view'

/**
 * COLD LIGHT's central rule, as a gate.
 *
 * `content/world/post.view.ts` runs a `selectiveSaturation` that drains the
 * world and deliberately SPARES red, so the only saturated thing on screen is
 * the thing trying to kill you. A UI accent would compete with the one signal
 * the renderer works hardest to protect — so the interface carries no chroma
 * at all, and `THREAT` is the single exception, used only where the UI is
 * reporting threat.
 *
 * That is exactly the kind of rule that rots in a comment. Somebody adds a
 * "just slightly warm" highlight, it looks fine on its own, and the argument
 * for the whole palette is quietly gone. So it is a test.
 */

/** Chroma as max−min across RGB, 0..255. Not HSL saturation: a near-black and
 *  a near-white can both have tiny absolute channel spreads while reading as
 *  neutral, and it is the SPREAD a viewer perceives as a tint. */
function chroma(css: string): number {
  const rgba = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(css)
  let r: number, g: number, b: number
  if (rgba) {
    r = Number(rgba[1])
    g = Number(rgba[2])
    b = Number(rgba[3])
  } else {
    const hex = /^#([0-9a-f]{6})$/i.exec(css.trim())
    if (!hex) throw new Error(`not a colour this test understands: ${css}`)
    const n = parseInt(hex[1], 16)
    r = (n >> 16) & 255
    g = (n >> 8) & 255
    b = n & 255
  }
  return Math.max(r, g, b) - Math.min(r, g, b)
}

/** Channels split by rgb: red, green, blue. */
function rgb(css: string): [number, number, number] {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(css)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])]
  const hex = /^#([0-9a-f]{6})$/i.exec(css.trim())
  if (!hex) throw new Error(`not a colour this test understands: ${css}`)
  const n = parseInt(hex[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * The bound is not zero, and the reason is the design rather than a fudge.
 *
 * COLD LIGHT's inks carry a slight, CONSISTENT cool bias — projected light is
 * not the same white as printed ink, and the world it sits over is a blue-
 * black night whose grade deliberately pushes the darks toward blue. A family
 * that leans one way together reads as neutral; an accent is a colour that
 * leans a DIFFERENT way from everything around it. So the test bounds the
 * chroma and, more importantly, checks that the lean is shared.
 */
const NEUTRAL_MAX = 24
const GROUND_MAX = 26

describe('the UI carries no hue', () => {
  it('keeps every ink tier close to neutral', () => {
    for (const [name, css] of [
      ['INK', tokens.INK],
      ['INK_DIM', tokens.INK_DIM],
      ['INK_FAINT', tokens.INK_FAINT],
    ] as const) {
      expect(chroma(css), `${name} = ${css} reads as a colour`).toBeLessThanOrEqual(NEUTRAL_MAX)
    }
  })

  it('leans every ink the SAME way — a family, not an accent', () => {
    for (const [name, css] of [
      ['INK', tokens.INK],
      ['INK_DIM', tokens.INK_DIM],
      ['INK_FAINT', tokens.INK_FAINT],
      ['GROUND', tokens.GROUND],
      ['RAIL', tokens.RAIL],
    ] as const) {
      const [r, g, b] = rgb(css)
      // Cool: blue is the strongest channel, red the weakest, green between.
      // A warm ink among cool ones, or a green cast, is an accent whether or
      // not anybody called it one.
      expect(b, `${name} = ${css} is not cool-biased`).toBeGreaterThanOrEqual(r)
      expect(g, `${name} = ${css} has a green or magenta cast`).toBeGreaterThanOrEqual(r)
      expect(g, `${name} = ${css} has a green cast`).toBeLessThanOrEqual(b)
    }
  })

  it('allows the grounds only their deliberate cool bias', () => {
    expect(chroma(tokens.GROUND)).toBeLessThanOrEqual(GROUND_MAX)
    expect(chroma(tokens.RAIL)).toBeLessThanOrEqual(GROUND_MAX)
  })

  it('keeps every rule rank achromatic', () => {
    for (const rank of ['section', 'group', 'row'] as const) {
      expect(chroma(tokens.RULE[rank].color), rank).toBeLessThanOrEqual(NEUTRAL_MAX)
    }
  })

  it('reserves the one saturated colour for threat, and it IS saturated', () => {
    // If this ever goes neutral, the damage feedback has stopped being the one
    // thing that stands out — which is the whole reason it is allowed to exist.
    expect(chroma(tokens.THREAT)).toBeGreaterThan(120)
  })

  it('keeps the reticle contour on GROUND, not a new colour', () => {
    // The contour is the one permitted under-stroke (ADR 0071); it must stay
    // the night's own tone or it becomes an outline style of its own.
    const [r, g, b] = rgb(tokens.CONTOUR)
    const [gr, gg, gb] = rgb(tokens.GROUND)
    expect([r, g, b]).toEqual([gr, gg, gb])
  })

  it('keeps the in-world brackets achromatic — the last state hue is gone', () => {
    // ADR 0071: the brackets were the one place a state still wore a colour
    // after COLD LIGHT retired the DOM crosshair's four hues.
    for (const [state, hex] of Object.entries(tokens.BRACKETS)) {
      const r = (hex >> 16) & 255
      const g = (hex >> 8) & 255
      const b = hex & 255
      expect(Math.max(r, g, b) - Math.min(r, g, b), `BRACKETS.${state}`).toBeLessThanOrEqual(NEUTRAL_MAX)
    }
  })
})

/**
 * NOTHING IS PAINTED BEHIND A MARK (ADR 0122's addendum).
 *
 * ADR 0122 gave every panel a material — a tinted body thickening toward the
 * rim, a hairline at the boundary. It made the curve read as shading rather
 * than as bent type, which is what it was for, and it was reverted anyway:
 * a body inside a rim is a window, and every readout became a tile pasted on
 * the picture.
 *
 * This is the rule that replaced it, and it is the ink note's rule from the
 * beginning — so it is worth a gate for the same reason the chroma rule above
 * is. A body comes back one panel at a time, each one defensible on its own,
 * and the argument for a bare surface is gone before anyone re-reads it.
 *
 * Source text rather than behaviour because the alternative needs a WebGPU
 * device: `panelMaterial` decides on the presence of the key, so the presence
 * of the key is the thing to pin. Same idiom as `multiplayer-off.test.ts`.
 */
describe('the surface is bare (ADR 0122’s addendum)', () => {
  const VIEWS = ['menu/shell', 'hud/hud', 'title/title', 'hud/menu-button']

  it('declares no glass on any panel in content', () => {
    for (const rel of VIEWS) {
      const src = readFileSync(new URL(`../../content/ui/${rel}.view.ts`, import.meta.url), 'utf8')
      expect(src, `${rel}.view.ts declares a panel body`).not.toMatch(/^\s*glass:/m)
    }
  })

  it('keeps no body token for one to be declared FROM', () => {
    // The tokens went with the panels. A file that still exported a spec is a
    // loaded gun: the next panel that wants to stand out reaches for it.
    for (const key of ['GLASS', 'GLASS_HUD']) {
      expect(key in tokens, `tokens.view.ts still exports ${key}`).toBe(false)
    }
  })

  it('leaves CONTOUR to the reticle, and to nothing else', () => {
    // The one ground painted under a mark anywhere in the design, and it is
    // argued: the reticle's worst backdrop is GUARANTEED — the muzzle flash
    // blooms at screen centre on exactly the frame it is read. Every other
    // mark may pick its moment. ADR 0071.
    //
    // Pinned as "which FILES may say the word", because that is the shape the
    // exception actually has: it belongs to the CENTRE marks, so it lives
    // with them — the reticle and its brackets in `crosshair`, the hit tick
    // in `damage`, which is the list CONTOUR's own doc gives. A readout
    // reaching for it is the bare surface leaking away one mark at a time,
    // which is how a body arrived the first time.
    const users = readdirSync(new URL('../../content/ui/', import.meta.url), { recursive: true, encoding: 'utf8' })
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.view.ts'))
      .filter((f) => /\bCONTOUR\b/.test(readFileSync(new URL(`../../content/ui/${f}`, import.meta.url), 'utf8')))
    expect(users.sort()).toEqual(['hud/crosshair.view.ts', 'hud/damage.view.ts', 'tokens.view.ts'])
  })
})

describe('the type scale can carry rank', () => {
  it('keeps a visible step between every neighbour', () => {
    // The first version of this scale ran 11/14/14/16/28 — three steps within
    // two pixels of each other, so size could not carry a level and everything
    // landed on the same one. 1.15× is the floor for "you can see it".
    const sizes = [tokens.TYPE.label, tokens.TYPE.value, tokens.TYPE.name, tokens.TYPE.title, tokens.TYPE.hero, tokens.TYPE.display]
    for (let i = 1; i < sizes.length; i++) {
      expect(sizes[i] / sizes[i - 1], `${sizes[i - 1]} → ${sizes[i]}`).toBeGreaterThanOrEqual(1.15)
    }
  })

  it('keeps the label tier small enough for tracked caps to read as technical', () => {
    // Past ~14px, wide tracking stops reading as an instrument label and
    // starts reading as stretched text.
    expect(tokens.TYPE.label).toBeLessThanOrEqual(14)
  })

  it('keeps every weight distinguishable through a render target', () => {
    // 500 vs 600 is the same glyph at 11px sampled through a texture, which is
    // why the strong tier is 700.
    expect(tokens.WEIGHT.strong - tokens.WEIGHT.medium).toBeGreaterThanOrEqual(150)
  })
})

describe('state is expressed without colour', () => {
  it('gives every state a distinct ink+weight pair', () => {
    const seen = new Set<string>()
    for (const [name, s] of Object.entries(tokens.STATE)) {
      const key = `${s.ink}/${s.weight}`
      expect(seen.has(key), `${name} is indistinguishable from an earlier state`).toBe(false)
      seen.add(key)
    }
  })
})
