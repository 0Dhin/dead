/**
 * The determinism-domain scan rule — the ONE home for what "banned in the
 * sim" means, imported by both enforcers (the engine's determinism-guard
 * test and `schizo check` in the CLI) so a rule added to one cannot
 * silently miss the other. Tooling API, deliberately not re-exported from
 * the package index: deep-import `@schizo/engine/det-guard`.
 */

// Non-deterministic or implementation-defined calls. IEEE-exact ops
// (Math.sqrt/round/floor/ceil/abs/min/max/sign/trunc) are fine; trig lives in
// math.ts as dSin/dCos. A justified exception — e.g. code that runs once on
// the authority and bakes its result into a replicated op — is allowed by
// putting `// det-ok: <reason>` on the offending line.
export const BANNED =
  /\bMath\.(sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|hypot|exp|expm1|log|log2|log10|log1p|cbrt|pow|random)\s*\(|\bDate\.now\s*\(|\bperformance\.now\s*\(|\bnew\s+Date\b/

/** The domain rule by filename: view.ts / *.view.ts are render domain and
 *  exempt from the sim scan (they may use free Math — they never tick). */
export const isViewFile = (p: string): boolean => {
  const n = p.replace(/\\/g, '/')
  return n.endsWith('/view.ts') || n.endsWith('.view.ts')
}

/** Blank comments (keeping line numbers) so prose mentioning Math.sin doesn't
 *  trip the guard, and honor a same-line `det-ok` opt-out. */
export const codeLines = (src: string): string[] =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line) => (line.includes('det-ok') ? '' : line.split('//')[0]))
