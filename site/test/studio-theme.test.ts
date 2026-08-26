import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as tokens from '../../content/ui/tokens.view'

/**
 * The studio's stylesheet is a PINNED COPY of the game's tokens, and this is
 * what stops it being a second definition (ADR 0055).
 *
 * CSS cannot import TypeScript, so `site/studio/shared/theme.css` restates the
 * values from `content/ui/tokens.view.ts` as custom properties. That copy is
 * only safe if drift is loud, so:
 *
 *   1. every colour literal in theme.css IS a token value;
 *   2. no colour literal exists anywhere else under site/studio/;
 *   3. no studio page carries a <style> block.
 *
 * Same idiom as the CONTENT stamp: a copy that cannot drift quietly, with the
 * checker naming the value to re-paste. When this goes red after a change to
 * `tokens.view.ts`, the fix is to paste the new value into theme.css — never
 * to relax the test.
 *
 * (1) is the drift guard. (2) and (3) are what keep (1) meaningful: a rule
 * that only governs one file is one `style="color:#e8b563"` away from being
 * decorative.
 */

const STUDIO = fileURLToPath(new URL('../studio', import.meta.url))
const THEME = path.join(STUDIO, 'shared/theme.css')

/**
 * Files nothing in this test may judge: they are GENERATED, so a hit names a
 * file the developer cannot fix by editing. `clip-bank.gen.ts` is the survey
 * bake — gitignored, ~2.9 MB, present only on a machine that has run it.
 */
const GENERATED = /\.gen\.ts$/

/** Every hand-written file under site/studio/, recursively. */
function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (!GENERATED.test(entry)) out.push(full)
  }
  return out
}

const rel = (f: string): string => path.relative(STUDIO, f).split(path.sep).join('/')

/**
 * Source with its comments removed.
 *
 * These rules are about what the code DOES, and prose about a rule is not a
 * breach of it. Scanning raw text made this test fail twice on its own
 * documentation — once on a page comment that mentioned a style block, once on
 * `palette.ts` explaining which colour spellings the checker looks for. Both
 * times the honest fix was to stop reading the comments.
 *
 * Deliberately naive: block comments, line comments, HTML comments. It does
 * not parse strings, so a `//` inside a URL literal would eat the rest of that
 * line — acceptable, because a false NEGATIVE here costs a missed colour and
 * the two positives it removes were costing real edits to real prose.
 */
const code = (src: string): string =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
/**
 * Hex or rgb()/rgba() literals. Deliberately NOT matching CSS colour keywords:
 * `transparent` and `currentColor` carry no value of their own, so they cannot
 * drift from a token — they inherit whatever the token-derived cascade gives
 * them.
 */
const COLOUR = /#[0-9a-f]{3,8}\b|\brgba?\([^)]*\)/gi

/**
 * The OTHER way to write a colour here, and the one that got away.
 *
 * The first cut of this test matched CSS syntax only. three.js materials take
 * `0xRRGGBB`, so the clip viewer's skeleton and doll went on carrying the amber
 * accent ADR 0055 had just declared dead — and the over-limit tint went on
 * being a different red from `THREAT`, which is the exact defect this test
 * caught in the readout caption sitting beside it. A rule that only sees one
 * of the two spellings is not a rule.
 */
const THREE_HEX = /\b0x[0-9a-f]{6}\b/gi

/**
 * The 3D preview's palette, which DERIVES from the tokens by import rather
 * than copying them — TypeScript can reach `tokens.view.ts` where CSS cannot.
 * It is therefore the one file allowed to name three.js colours, and it does
 * so only by converting a token.
 */
const PALETTE = 'shared/palette.ts'

/** Whitespace inside an rgba() and hex case are not differences a reader can
 *  see, so they are not differences this test reports. */
const norm = (css: string): string => css.toLowerCase().replace(/\s+/g, '')

/** Every colour the game's tokens define — the full set a studio colour is
 *  allowed to be. */
const TOKEN_COLOURS = new Map<string, string>()
for (const [name, value] of [
  ['INK', tokens.INK],
  ['INK_DIM', tokens.INK_DIM],
  ['INK_FAINT', tokens.INK_FAINT],
  ['GROUND', tokens.GROUND],
  ['RAIL', tokens.RAIL],
  ['THREAT', tokens.THREAT],
  ['TRACK', tokens.TRACK],
  ['RULE.section', tokens.RULE.section.color],
  ['RULE.group', tokens.RULE.group.color],
  ['RULE.row', tokens.RULE.row.color],
] as const) {
  // First name wins, so the message for a shared value (TRACK and RULE.row are
  // the same rgba by design) names the one a reader is likelier to mean.
  if (!TOKEN_COLOURS.has(norm(value))) TOKEN_COLOURS.set(norm(value), name)
}

/**
 * Which CSS custom property carries which token. The pairing is the thing
 * being pinned — a list of values alone cannot tell an inverted palette from a
 * correct one.
 */
const PINNED: readonly [string, string, string][] = [
  ['--ink', 'INK', tokens.INK],
  ['--ink-dim', 'INK_DIM', tokens.INK_DIM],
  ['--ink-faint', 'INK_FAINT', tokens.INK_FAINT],
  ['--ground', 'GROUND', tokens.GROUND],
  ['--rail', 'RAIL', tokens.RAIL],
  ['--threat', 'THREAT', tokens.THREAT],
  ['--track', 'TRACK', tokens.TRACK],
  ['--rule-section', 'RULE.section', tokens.RULE.section.color],
  ['--rule-group', 'RULE.group', tokens.RULE.group.color],
  ['--rule-row', 'RULE.row', tokens.RULE.row.color],
]

describe('the studio wears the game\'s ink', () => {
  it('uses only token colours in theme.css', () => {
    const css = code(readFileSync(THEME, 'utf8'))
    const found = css.match(COLOUR) ?? []
    expect(found.length, 'theme.css defines no colours at all — did it move?').toBeGreaterThan(5)
    for (const literal of found) {
      expect(
        TOKEN_COLOURS.has(norm(literal)),
        `theme.css carries ${literal}, which is not a value content/ui/tokens.view.ts exports. ` +
          `The studio's look is a pinned copy of the game's (ADR 0055): re-paste the token, ` +
          `or add the colour to tokens.view.ts first if the GAME needs it too.`,
      ).toBe(true)
    }
  })

  it('pins every token to the CSS property that carries it, by name', () => {
    // The other direction, and the one that actually catches drift.
    //
    // Asking only whether each token literal appears SOMEWHERE in the file is
    // not enough: swap two definitions (`--ink: #a8b6bd; --ink-dim: #f2f6f8;`)
    // and every literal is still present while the studio renders inverted.
    // So this parses `--name: value` and checks the PAIRS.
    const css = readFileSync(THEME, 'utf8')
    const declared = new Map<string, string>()
    for (const [, name, value] of css.matchAll(/(--[a-z-]+)\s*:\s*([^;]+);/g)) {
      declared.set(name!, norm(value!))
    }
    for (const [cssVar, token, value] of PINNED) {
      expect(
        declared.get(cssVar),
        `${cssVar} must carry ${token} (${value}). The game's tokens moved and the studio's ` +
          `copy did not follow — paste the new value into site/studio/shared/theme.css.`,
      ).toBe(norm(value))
    }
  })

  it('keeps every other studio file out of the colour business', () => {
    const offenders: string[] = []
    for (const file of walk(STUDIO)) {
      if (file === THEME) continue
      if (!/\.(ts|css|html)$/.test(file)) continue
      const src = code(readFileSync(file, 'utf8'))
      for (const literal of src.match(COLOUR) ?? []) offenders.push(`${rel(file)}: ${literal}`)
      // The palette file names three.js colours by converting tokens, and its
      // own header quotes the two literals it replaced — so it is exempt from
      // the 0x rule it exists to satisfy.
      if (rel(file) === PALETTE) continue
      for (const literal of src.match(THREE_HEX) ?? []) offenders.push(`${rel(file)}: ${literal}`)
    }
    expect(
      offenders,
      `a colour typed outside theme.css is a second definition of the look. ` +
        `For chrome use a theme.css class or a var(--token); for anything drawn ` +
        `in the 3D scene use shared/palette.ts, which imports the tokens. Never a literal.`,
    ).toEqual([])
  })

  it('derives the 3D preview palette from the tokens rather than restating them', () => {
    // The scene lane is where the amber survived ADR 0055's first pass. This
    // asserts the shape that makes that impossible: the palette IMPORTS the
    // tokens, so there is no copy to keep in step.
    const file = path.join(STUDIO, PALETTE)
    expect(existsSync(file), `${PALETTE} is missing — the 3D lane has nowhere to get its colours`).toBe(true)
    const src = readFileSync(file, 'utf8')
    expect(src, 'shared/palette.ts must import from the game tokens').toMatch(
      /import \{[^}]*\} from '.*content\/ui\/tokens\.view'/,
    )
    // And the fault tint must be THREAT — the one thing the chroma rule is FOR.
    expect(src, 'the over-limit tint must be THREAT, not a second red').toMatch(/fault: hex\(THREAT\)/)
  })

  it('keeps every studio page free of its own stylesheet', () => {
    const offenders = walk(STUDIO)
      .filter((f) => f.endsWith('.html'))
      .filter((f) => /<style[\s>]/i.test(code(readFileSync(f, 'utf8'))))
      .map(rel)
    expect(
      offenders,
      `three drifting <style> blocks are what ADR 0055 exists to end. ` +
        `The rule belongs in shared/theme.css.`,
    ).toEqual([])
  })

  it('never writes into the GAME\'s settings namespace', () => {
    // The studio and the game are served from ONE ORIGIN in dev, so they share
    // `localStorage`. That is how the game's Avatars/Prims choice
    // (`schizo.setting.gfx.avatars`) came to silently disable the studio's
    // `skin` button in a different tab, with the button still lit — reported as
    // a broken tool, fixed in 16e984f.
    //
    // The studio may READ a game setting through a client API; what it must not
    // do is name that namespace itself, in either direction. Its own workspace
    // state lives under `studio.ui.*`.
    const offenders = walk(STUDIO)
      .filter((f) => f.endsWith('.ts'))
      // CODE, not comments: `shell.ts` names the namespace in a comment for
      // the express purpose of saying never to use it.
      .filter((f) => /schizo\.setting/.test(code(readFileSync(f, 'utf8'))))
      .map(rel)
    expect(
      offenders,
      'a dev tool must not write into a key the game reads — use studio.ui.*',
    ).toEqual([])
  })

  it('keeps the studio\'s own storage under one prefix', () => {
    // One prefix, so everything the studio remembers can be found and cleared
    // in one go — and so a second tool cannot invent a second convention.
    const shell = readFileSync(path.join(STUDIO, 'shared/shell.ts'), 'utf8')
    expect(shell, 'the shell owns the storage prefix').toMatch(/`studio\.ui\.\$\{tool\}\.\$\{k\}`/)
    const others = walk(STUDIO)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('shell.ts'))
      .filter((f) => /localStorage/.test(code(readFileSync(f, 'utf8'))))
      .map(rel)
    expect(others, 'storage goes through shared/shell.ts, not per tool').toEqual([])
  })

  it('leaves space and enter to a focused button', () => {
    // Every accordion header in the sidebar is a <button>, and `bindKeys`
    // binds space to play/pause. Without this guard, space on a focused
    // section header played the scenario instead of opening the section —
    // measured, not theorised. Arrows still belong to the transport: a button
    // has no use for them.
    const src = readFileSync(path.join(STUDIO, 'shared/chrome.ts'), 'utf8')
    expect(src, 'bindKeys must not steal space from a focused button').toMatch(
      /focused instanceof HTMLButtonElement &&[\s\S]{0,80}'Enter'/,
    )
  })

  it('links the theme from every studio page', () => {
    // A page that forgets the link renders as unstyled HTML on a white ground,
    // which is both ugly and the exact opposite of the palette.
    const pages = walk(STUDIO).filter((f) => f.endsWith('.html'))
    for (const file of pages) {
      expect(
        readFileSync(file, 'utf8').includes('theme.css'),
        `${rel(file)} does not link shared/theme.css`,
      ).toBe(true)
    }
  })
})
