import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * THE AUTHORING RULES FOR AMBIENCE, pinned the way the flame ramps are:
 * as arithmetic over the shipped files, because the failure they guard
 * against is silent and lands on a phone rather than here.
 *
 * The soundscape's three beds are minutes long. Twice now the cost of that
 * has been invisible from the code:
 *
 *  · Until 2026-09-06 they were decoded through `THREE.AudioLoader`, i.e.
 *    `decodeAudioData`, which turns a 415-second bed into ~160 MB of resident
 *    32-bit PCM. All three came to ~280 MB — most of a phone's budget, spent
 *    before the world drew a triangle. They are streamed now
 *    (`content/world/soundscape.view.ts`), and the second test below is what
 *    stops the one-line regression back.
 *  · The same bed existed twice on disk (`content/creatures/director/
 *    ambience.mp3`, byte-identical, 13 MB, unreferenced). Git deduplicates
 *    the blob so the repo never noticed; a build that imported both would
 *    have shipped both.
 *
 * Neither is a thing a reviewer can see by reading a diff, so both are here.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/**
 * The per-file ceiling for a looping bed, from the plan that streamed them.
 *
 * A bed is a background wash under a mix at gain 0.38, so it does not need
 * a music bitrate; 96 kbps mp3 puts the longest of the three (415 s) at
 * 5.0 MB. 6 MB is that with room to re-cut a bed slightly longer, and small
 * enough that this fails on the day somebody drops a 320 kbps master in.
 */
const BED_MAX_BYTES = 6 * 1024 * 1024

const BEDS = ['content/world/ambience.mp3', 'content/world/ambience2.mp3', 'content/world/baselayerambience.mp3']

const mp3sUnder = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) mp3sUnder(p, out)
    else if (e.endsWith('.mp3')) out.push(p)
  }
  return out
}

describe('the ambience beds', () => {
  for (const rel of BEDS) {
    it(`${rel} is under the bed ceiling`, () => {
      expect(statSync(join(ROOT, rel)).size).toBeLessThanOrEqual(BED_MAX_BYTES)
    })
  }

  it('are STREAMED, not decoded — the beds never reach an AudioLoader', () => {
    // Source text rather than an import, the way mood.test.ts and
    // ui-settings.test.ts read environment.view.ts: this file pulls in three.
    const src = readFileSync(join(ROOT, 'content/world/soundscape.view.ts'), 'utf8')
    // The one decode that is allowed is the ~11 s wave stinger, which has to
    // start on the frame the wave does and cannot wait on a play() promise.
    const decodes = [...src.matchAll(/load\((\w+)\)/g)].map((m) => m[1])
    expect(decodes).toEqual(['waveUrl'])
    expect(src).toContain('setMediaElementSource')
  })

  it('has no byte-identical twin anywhere in content/', () => {
    const seen = new Map<string, string>()
    const dupes: string[] = []
    for (const p of mp3sUnder(join(ROOT, 'content'))) {
      const h = createHash('sha256').update(readFileSync(p)).digest('hex')
      const first = seen.get(h)
      if (first) dupes.push(`${relative(ROOT, p)} == ${first}`)
      else seen.set(h, relative(ROOT, p))
    }
    expect(dupes).toEqual([])
  })
})
