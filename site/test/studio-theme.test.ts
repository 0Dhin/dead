import { readdirSync, readFileSync, statSync } from 'node:fs'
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

/** Every file under site/studio/, recursively. */
function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

const rel = (f: string): string => path.relative(STUDIO, f).split(path.sep).join('/')

/**
 * The tools still carrying their own pre-ADR-0055 stylesheet.
 *
 * A MIGRATION LIST, not an exemption: it shrinks by one entry per phase
 * (docs/studio.md) and the last removal deletes the constant along with it.
 * Written down rather than left implicit so the half-migrated state is a
 * visible, shrinking thing instead of a test that quietly covers one file.
 *
 * `clip/main.ts` is on it for a hand-typed `#d4553f` in its over-limit
 * readout — a DIFFERENT red from the game's `THREAT`, which is the exact
 * second definition this test exists to catch. Phase 2 replaces it.
 */
const LEGACY: readonly string[] = ['anim/index.html', 'clip/index.html', 'clip/main.ts']

/**
 * Hex or rgb()/rgba() literals. Deliberately NOT matching CSS colour keywords:
 * `transparent` and `currentColor` carry no value of their own, so they cannot
 * drift from a token — they inherit whatever the token-derived cascade gives
 * them.
 */
const COLOUR = /#[0-9a-f]{3,8}\b|\brgba?\([^)]*\)/gi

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

describe('the studio wears the game\'s ink', () => {
  it('uses only token colours in theme.css', () => {
    const css = readFileSync(THEME, 'utf8')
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

  it('pins every token the studio uses to the value the game holds', () => {
    // The other direction, and the one that actually catches drift: theme.css
    // could be internally consistent and still be a snapshot of last month's
    // tokens. Each of these must appear in the file verbatim.
    const css = norm(readFileSync(THEME, 'utf8'))
    for (const [value, name] of TOKEN_COLOURS) {
      expect(
        css.includes(value),
        `${name} = ${value} is not in theme.css. The game's tokens moved and the studio's ` +
          `copy did not follow — paste the new value into site/studio/shared/theme.css.`,
      ).toBe(true)
    }
  })

  it('keeps every other studio file out of the colour business', () => {
    const offenders: string[] = []
    for (const file of walk(STUDIO)) {
      if (file === THEME) continue
      if (LEGACY.includes(rel(file))) continue
      if (!/\.(ts|css|html)$/.test(file)) continue
      for (const literal of readFileSync(file, 'utf8').match(COLOUR) ?? []) {
        offenders.push(`${rel(file)}: ${literal}`)
      }
    }
    expect(
      offenders,
      `a colour typed outside theme.css is a second definition of the look. ` +
        `Use a theme.css class, or a var(--token) — never a literal.`,
    ).toEqual([])
  })

  it('keeps every studio page free of its own stylesheet', () => {
    const offenders = walk(STUDIO)
      .filter((f) => f.endsWith('.html'))
      .filter((f) => !LEGACY.includes(rel(f)))
      .filter((f) => /<style[\s>]/i.test(readFileSync(f, 'utf8')))
      .map(rel)
    expect(
      offenders,
      `three drifting <style> blocks are what ADR 0055 exists to end. ` +
        `The rule belongs in shared/theme.css.`,
    ).toEqual([])
  })

  it('links the theme from every studio page', () => {
    // A page that forgets the link renders as unstyled HTML on a white ground,
    // which is both ugly and the exact opposite of the palette.
    const pages = walk(STUDIO).filter((f) => f.endsWith('.html') && !LEGACY.includes(rel(f)))
    for (const file of pages) {
      expect(
        readFileSync(file, 'utf8').includes('theme.css'),
        `${rel(file)} does not link shared/theme.css`,
      ).toBe(true)
    }
  })
})
