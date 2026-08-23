import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'

/**
 * THE CLIP BAKE (docs/animation-scale.md §5 phase 2) — `animlib.glb` in, a key
 * table out.
 *
 * Not a test: a dev tool, like `blueprint.test.ts`, and OPT-IN for the same
 * reason — it writes a file, and `npm test` must not.
 *
 *   # what is in the bank, and how big each clip bakes
 *   CLIP_BAKE_LIST=1 npx vitest run site/test/clip-bake.test.ts
 *
 *   # bake the WANTED list
 *   CLIP_BAKE_OUT=content/creatures/clip-table.ts npx vitest run site/test/clip-bake.test.ts
 *
 *   # bake something else, without editing the list
 *   CLIP_BAKE_ONLY='VRM|PistolReload@40,VRM|Roll@35' CLIP_BAKE_OUT=... npx vitest ...
 *
 * **THE BANK IS A LIBRARY, NOT A LEFTOVER.** `animlib.glb` holds 116 clips and
 * `clip-table.ts` currently holds one; the rest are not dead, they are unbaked.
 * Reaching for one later is a line in `WANTED` and a re-bake — no new tooling,
 * no new format, no decision to re-litigate. That is why the tool takes clip
 * NAMES rather than having the zombie set wired into it, and why the bank stays
 * in the repo as source art (`ASSETS.md`) even once nothing fetches it at
 * runtime. Shipping it to the browser and keeping it in the repo are different
 * questions; only the first one is a cost.
 *
 * The assertions below DO run in `npm test`, because they are about the
 * SOURCE: if somebody swaps `animlib.glb` for a file with different bones or
 * loses a clip we bake from, the checked-in table silently stops matching its
 * own provenance and this is the only place that would notice.
 *
 * WHY BAKE AT ALL, since the GLB already exists. A GLB clip can only ever feed
 * a `THREE.AnimationMixer`, which owns the drawn pose outright and cannot
 * reach the muscles — physics stops being the truth while it plays, which is
 * why that path was reverted and is now unreachable. A key table can feed all
 * three consumers: the doll's motor targets (sim, interruptible), the rig's
 * `ActionClip` blend (render, composes over locomotion), and a GPU tier.
 * ADR 0004 names this bake explicitly and calls it the only sanctioned route
 * for authored motion: "generate, bake to the key tables, ship the tables".
 *
 * WHAT IT THROWS AWAY, and why each is safe:
 *
 *  · **Every clip but twelve.** The bank ships 116 — dances, sword combos,
 *    farming, spellcasting — for a game with zombies in it.
 *  · **Fingers.** 30 of the 56 nodes are finger bones. The doll has 13 parts
 *    and the prim rig draws hands as two boxes; nothing downstream can express
 *    a knuckle, so their keys are dead weight in every consumer.
 *  · **Translation and scale tracks.** Rotation only, which is what
 *    `retargetLibClip` already strips at runtime for the reason its comment
 *    gives: "slamming them onto a differently-proportioned VRM is the crumpled-
 *    plaza pretzel". Root motion is the sim's, not a clip's.
 *
 * WHY UNIFORM SAMPLES rather than the source's key times. A uniform table is
 * sampled by `i = t * (frames - 1)` and one lerp — no search, no per-track key
 * cursor, and the same arithmetic works in a shader. It also lets the runtime
 * use NLERP: slerp needs `acos`, which is banned in the sim domain (D1), and
 * at these key densities the two are indistinguishable. The bake does the
 * expensive, correct thing offline so the runtime can do the cheap one.
 */

/**
 * The clips this game bakes TODAY. Add a line to take another from the bank —
 * that is the whole ceremony, and `CLIP_BAKE_LIST=1` prints the names.
 *
 * Twelve of 116. The other 104 are not rejected, they are unbaked: the bank
 * carries a pistol set, a sword set, emotes, sitting and driving loops, all of
 * which this game plausibly wants later. Nothing here assumes zombies.
 */
const WANTED = [
  'ZombieWalk@32',
  'ZombieWalk2@70',
  'VRM|ZombieWalkFwdLoop@32',
  'VRM|ZombieIdleLoop@32',
  'VRM|ZombieScratch@43',
  'ZombieRise@81',
  'ZombieYell@89',
  'VRM|Death@57',
  'VRM|HitChest@8',
  'VRM|HitHead@10',
  'VRM|Crawl@41',
  'VRM|TiredHunched@25',
] as const

/**
 * Bones no consumer can express. 30 of 56 nodes are fingers; the doll has 13
 * parts and the prim rig draws a hand as one box, so a knuckle key has nowhere
 * to land.
 *
 * This is the line to change if that ever stops being true — a `grip` pose on a
 * weapon, say. It is a bake-time filter, not a format limit: the table is keyed
 * by bone name and a consumer that grows fingers just needs them baked back in.
 */
const DROP = /thumb|index|middle|ring|little|pinky/i
/** Not bones: the mesh node and the armature root. */
const NOT_A_BONE = new Set(['Mesh_1', 'VrmRig'])

interface Gltf {
  nodes: { name?: string }[]
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[]
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
  animations: {
    name?: string
    channels: { sampler: number; target: { node: number; path: string } }[]
    samplers: { input: number; output: number; interpolation?: string }[]
  }[]
}

/** GLB is a 12-byte header then length-prefixed chunks: JSON first, BIN next. */
function readGlb(path: string): { json: Gltf; bin: Buffer } {
  const b = readFileSync(path)
  const jsonLen = b.readUInt32LE(12)
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8')) as Gltf
  const binStart = 20 + jsonLen + 8 // chunk 1 header
  return { json, bin: b.subarray(binStart) }
}

/** Accessor → flat floats. Only what animation samplers use: FLOAT scalars and
 *  vec4s. A byteStride would mean interleaved data, which sampler outputs are
 *  not — assert rather than silently mis-read it. */
function readAccessor(g: Gltf, bin: Buffer, idx: number): Float32Array {
  const acc = g.accessors[idx]!
  const view = g.bufferViews[acc.bufferView]!
  if (acc.componentType !== 5126) throw new Error(`accessor ${idx}: not FLOAT (${acc.componentType})`)
  if (view.byteStride !== undefined) throw new Error(`accessor ${idx}: interleaved`)
  const comps = acc.type === 'VEC4' ? 4 : acc.type === 'VEC3' ? 3 : 1
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0)
  const out = new Float32Array(acc.count * comps)
  for (let i = 0; i < out.length; i++) out[i] = bin.readFloatLE(start + i * 4)
  return out
}

/** Shortest-arc quaternion lerp, normalised. The bake may use this freely; the
 *  runtime uses the same shape because slerp needs `acos` (banned, D1). */
function nlerp(a: Float32Array, ai: number, b: Float32Array, bi: number, t: number, out: number[]): void {
  let d = a[ai]! * b[bi]! + a[ai + 1]! * b[bi + 1]! + a[ai + 2]! * b[bi + 2]! + a[ai + 3]! * b[bi + 3]!
  const s = d < 0 ? -1 : 1 // take the short way round
  let x = a[ai]! + (b[bi]! * s - a[ai]!) * t
  let y = a[ai + 1]! + (b[bi + 1]! * s - a[ai + 1]!) * t
  let z = a[ai + 2]! + (b[bi + 2]! * s - a[ai + 2]!) * t
  let w = a[ai + 3]! + (b[bi + 3]! * s - a[ai + 3]!) * t
  const len = Math.hypot(x, y, z, w) || 1
  x /= len; y /= len; z /= len; w /= len
  out.push(x, y, z, w)
}

interface Baked {
  name: string
  duration: number
  frames: number
  tracks: Record<string, number[]>
}

function bake(g: Gltf, bin: Buffer, clipName: string): Baked {
  const anim = g.animations.find((a) => a.name === clipName)
  if (!anim) throw new Error(`no clip named ${clipName}`)

  // Every rotation channel on a bone we keep, plus the clip's own extent.
  const chans: { bone: string; times: Float32Array; quats: Float32Array; step: boolean }[] = []
  let duration = 0
  for (const ch of anim.channels) {
    if (ch.target.path !== 'rotation') continue
    const bone = g.nodes[ch.target.node]?.name ?? ''
    if (bone === '' || DROP.test(bone) || NOT_A_BONE.has(bone)) continue
    const s = anim.samplers[ch.sampler]!
    // STEP is what the exporter emits for a track that never moves — the eyes
    // here — so it is common rather than exotic, and holding the previous key
    // is its exact meaning. CUBICSPLINE stores tangents either side of every
    // value and would be read as garbage by the LINEAR path, so it is refused
    // rather than approximated.
    if (s.interpolation !== undefined && s.interpolation !== 'LINEAR' && s.interpolation !== 'STEP') {
      throw new Error(`${clipName}/${bone}: ${s.interpolation} sampler — bake handles LINEAR and STEP`)
    }
    const step = s.interpolation === 'STEP'
    const times = readAccessor(g, bin, s.input)
    const quats = readAccessor(g, bin, s.output)
    duration = Math.max(duration, times[times.length - 1] ?? 0)
    chans.push({ bone, times, quats, step })
  }

  // Resample every track onto ONE uniform grid, at the density the densest
  // source track already carries — fidelity kept, no interpolation invented.
  const frames = Math.max(2, ...chans.map((c) => c.times.length))
  const tracks: Record<string, number[]> = {}
  for (const c of chans) {
    const out: number[] = []
    for (let f = 0; f < frames; f++) {
      const t = (f / (frames - 1)) * duration
      let k = 0
      while (k < c.times.length - 2 && c.times[k + 1]! < t) k++
      const t0 = c.times[k]!
      const t1 = c.times[k + 1] ?? t0
      const span = t1 - t0
      const u = c.step ? 0 : span > 0 ? (t - t0) / span : 0
      nlerp(c.quats, k * 4, c.quats, Math.min(k + 1, c.times.length - 1) * 4, u, out)
    }
    tracks[c.bone] = out
  }
  return { name: clipName, duration, frames, tracks }
}

const OUT = process.env.CLIP_BAKE_OUT
const LIST = process.env.CLIP_BAKE_LIST
/** Bake something other than `WANTED` without editing the list — how you try a
 *  clip before committing to it. */
const ONLY = process.env.CLIP_BAKE_ONLY?.split(',').map((s) => s.trim()).filter(Boolean)
const GLB = 'content/animlib.glb'

describe('the clip bake', () => {
  it('the source bank still holds every clip we bake from, with the bones we expect', () => {
    const { json } = readGlb(GLB)
    const have = new Set(json.animations.map((a) => a.name))
    for (const w of WANTED) {
      expect(have.has(w), `animlib.glb no longer contains '${w}' — the checked-in table's provenance is gone`).toBe(true)
    }
    // The bone set is the contract every consumer maps from. A rename upstream
    // would bake a table full of tracks nothing reads.
    const bones = json.nodes
      .map((n) => n.name ?? '')
      .filter((n) => n !== '' && !DROP.test(n) && !NOT_A_BONE.has(n))
    for (const need of ['hips', 'spine', 'chest', 'neck', 'head', 'upper_arm.L', 'lower_arm.L', 'upper_leg.R', 'lower_leg.R', 'foot.R']) {
      expect(bones.includes(need), `animlib.glb lost the '${need}' bone`).toBe(true)
    }
  })

  it('bakes a clip to a uniform, unit-quaternion table', () => {
    const { json, bin } = readGlb(GLB)
    const c = bake(json, bin, 'VRM|ZombieScratch@43')
    expect(c.frames, 'a clip needs at least two keys to interpolate').toBeGreaterThan(1)
    expect(c.duration).toBeCloseTo(1.79, 1)
    // Every track is the SAME length — that is what lets a sampler be one
    // index and one lerp, with no per-track cursor and no search.
    for (const [bone, q] of Object.entries(c.tracks)) {
      expect(q.length, `${bone} is not on the uniform grid`).toBe(c.frames * 4)
      for (let f = 0; f < c.frames; f++) {
        const n = Math.hypot(q[f * 4]!, q[f * 4 + 1]!, q[f * 4 + 2]!, q[f * 4 + 3]!)
        expect(n, `${bone} frame ${f} is not a unit quaternion`).toBeCloseTo(1, 5)
      }
    }
    expect(Object.keys(c.tracks).length, 'fingers should be gone, the body should not be').toBeLessThan(30)
    expect(Object.keys(c.tracks)).toContain('hips')
    expect(Object.keys(c.tracks)).not.toContain('thumb.L.001')
  })

  it.skipIf(!LIST)('lists the bank (dev tool)', () => {
    const { json, bin } = readGlb(GLB)
    const baked = new Set<string>(WANTED)
    const rows = json.animations.map((a) => {
      const c = bake(json, bin, a.name ?? '')
      return { name: a.name ?? '', frames: c.frames, bones: Object.keys(c.tracks).length, dur: c.duration }
    })
    rows.sort((a, b) => a.name.localeCompare(b.name))
    process.stdout.write(`\n${rows.length} clips in ${GLB} — ✓ = baked today\n`)
    for (const r of rows) {
      process.stdout.write(
        `  ${baked.has(r.name) ? '✓' : ' '} ${r.name.padEnd(32)} ${String(r.frames).padStart(3)}f  ${r.dur.toFixed(2)}s  ${String(r.bones).padStart(2)} bones\n`,
      )
    }
    process.stdout.write(`\nbaked today: ${baked.size}. To take another, add its name to WANTED.\n`)
  })

  it.skipIf(!OUT)('writes the table', () => {
    const { json, bin } = readGlb(GLB)
    const clips = (ONLY ?? [...WANTED]).map((w) => bake(json, bin, w))
    const q = (n: number): string => (Math.round(n * 10000) / 10000).toString()
    const body = clips
      .map(
        (c) => `  ${JSON.stringify(clipKey(c.name))}: {
    duration: ${c.duration.toFixed(4)},
    frames: ${c.frames},
    tracks: {
${Object.entries(c.tracks)
  .map(([b, v]) => `      ${JSON.stringify(b)}: [${v.map(q).join(',')}],`)
  .join('\n')}
    },
  },`,
      )
      .join('\n')
    const src = `// GENERATED by site/test/clip-bake.test.ts from content/animlib.glb.
// Do not hand-edit: re-bake instead (docs/animation-scale.md phase 2).
export const CLIP_TABLE = {
${body}
} as const
`
    writeFileSync(OUT!, src)
    const kb = Buffer.byteLength(src) / 1024
    process.stdout.write(`\nbaked ${clips.length} clips -> ${OUT} (${kb.toFixed(0)} KB)\n`)
    for (const c of clips) {
      process.stdout.write(
        `  ${c.name.padEnd(28)} ${String(c.frames).padStart(3)} frames x ${String(Object.keys(c.tracks).length).padStart(2)} bones\n`,
      )
    }
  })
})

/** `VRM|ZombieScratch@43` → `zombieScratch`. The frame-count suffix and the
 *  exporter's prefix are provenance, not identity. */
function clipKey(name: string): string {
  const bare = name.replace(/^VRM\|/, '').replace(/@\d+$/, '')
  return bare.charAt(0).toLowerCase() + bare.slice(1)
}
