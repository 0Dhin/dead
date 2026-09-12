/**
 * THE TEXTURE UPLOAD LOG (`?texlog`) — which texture is being re-sent, and who
 * is dirtying it.
 *
 * The hitch log (`hitch.ts`) answers "was that frame a stall, and did a counter
 * move". It cannot answer the question a DevTools trace of this game actually
 * raised: **52 % of the time inside the stalled frames was
 * `copyExternalImageToTexture`** — a texture upload — reached through
 * `Bindings._update → Textures.updateTexture`, in the main scene's transparent
 * pass. `renderer.info.memory.textures` does not move for that, because nothing
 * is being CREATED: an existing texture is being uploaded again.
 *
 * **This wraps `Textures.updateTexture`, which is the one place that decides.**
 * Wrapping the GPU queue instead would name a size and nothing else; here the
 * argument is the `THREE.Texture` itself, so an upload can be reported with the
 * texture's own name, class and dimensions. The early-out (already uploaded at
 * this version) is re-derived rather than intercepted, so a call that does no
 * work is not counted as one that does.
 *
 * Two separate bugs can drive that upload, and they are not fixed in the same
 * place, so they are counted apart:
 *
 *   * **dirty** — `version` moved: somebody set `needsUpdate = true`. A repaint.
 *     The fix is upstream, at whatever decided to repaint.
 *   * **cold** — the backend copy was gone: the texture was destroyed and is
 *     being rebuilt. The fix is wherever the churn is, not in a painter.
 *
 * And because "which texture" is only half an answer, the `needsUpdate` setter
 * is wrapped too, so a **dirty** upload can name the game-side line that dirtied
 * it. Stacks are captured for the first few sets per texture and then only
 * counted — a stack capture per set at 60 Hz would distort the thing being
 * measured.
 *
 * OFF unless `?texlog` is in the URL. It exists because "which texture" took
 * four wrong guesses to not answer.
 */
import * as THREE from 'three'

/** How many stacks to keep per texture before it is only counted. Two is
 *  enough to tell "one caller" from "several" without paying 60 captures a
 *  second for a fact established in the first second. */
const STACKS_PER_TEXTURE = 2

/** Frames of game code to keep in a captured stack. Deeper is three's
 *  internals, which is not the question. */
const STACK_FRAMES = 8

/** What an upload cost and who it was. */
interface TexRow {
  /** `texture.name` if it has one, else the class — what a reader can act on. */
  label: string
  /** Pixels the upload carries, so a big one is distinguishable from a small. */
  w: number
  h: number
  /** Uploads since the log started. */
  n: number
  /** `n` as of the previous report — so a report can show what happened
   *  SINCE the last one rather than since boot, where four hundred one-time
   *  asset uploads would otherwise sit in the totals for ever. */
  nAtReport: number
  /** …of which the backend copy was MISSING (destroy/rebuild churn). */
  cold: number
  /** Frames on which this texture uploaded at least once. */
  frames: number
  /** The most recent frame it uploaded on, so `frames` can count edges. */
  lastFrame: number
  /** Times `needsUpdate = true` was set on it. */
  dirtied: number
  /** Distinct game-side stacks that set it, first-seen first. */
  stacks: string[]
}

/** A renderer with the private component this reads. Typed rather than `any` so
 *  a three upgrade that renames it fails here and not silently. */
interface TexturedRenderer {
  _textures?: {
    updateTexture: (texture: object, options?: object) => void
    get: (texture: object) => { initialized?: boolean; version?: number }
  }
}

/** The caller that set `needsUpdate`, minus this file and three's internals. */
const callSite = (): string => {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = STACK_FRAMES + 4
  const raw = new Error().stack ?? ''
  Error.stackTraceLimit = limit
  // Only the LEADING frames are dropped, and only this module's: filtering
  // every line that mentions the file would also eat a caller that happens to
  // live near it, which is exactly the frame being looked for.
  const mine = /texlog\.(?:ts|js|mjs)/
  const lines = raw
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
  while (lines.length > 0 && mine.test(lines[0] ?? '')) lines.shift()
  return (
    lines
      .slice(0, STACK_FRAMES)
      .map((l) => l.replace(/^at /, ''))
      .join('\n           ') || '(no stack)'
  )
}

/** The prototype setter is shared by the whole app, so it is wrapped once and
 *  aimed at whichever log is installed. */
let dirtyHooked = false
let listening: TexLog | null = null

export class TexLog {
  private readonly rows = new Map<string, TexRow>()
  private frame = 0
  /** Uploads on the frame being sampled — the number a hitch line wants. */
  private thisFrame = 0
  private installed = false
  private total = 0
  private cold = 0
  /** The frame the last report was printed on — reports are windowed. */
  private lastReportFrame = 0

  /**
   * Wrap the renderer's texture uploader, and the `needsUpdate` setter that
   * feeds it. Returns false where the private field is gone (a three upgrade),
   * which is reported rather than thrown: a missing diagnostic must never be a
   * broken game.
   */
  install(renderer: unknown): boolean {
    if (this.installed) return true
    const tex = (renderer as TexturedRenderer)._textures
    if (!tex || typeof tex.updateTexture !== 'function') return false
    const original = tex.updateTexture.bind(tex)
    tex.updateTexture = (texture: object, options?: object): void => {
      // three's own early-out, re-derived: `updateTexture` returns immediately
      // when the backend already holds this version. Counting those would
      // report every bound texture every frame and name nothing.
      const data = tex.get(texture) as { initialized?: boolean; version?: number }
      const t = texture as { version?: number }
      const cold = data?.initialized !== true
      if (cold || data.version !== t.version) this.note(texture, cold)
      original(texture, options)
    }
    this.installed = true
    this.watchDirtying()
    return true
  }

  /** Wrap `Texture.prototype`'s `needsUpdate` setter so a repaint names its
   *  author. Silently skipped if three stops defining it there — the upload
   *  half of the log is still worth having on its own.
   *
   *  Wrapped ONCE for the process and dispatched through {@link listening},
   *  because the setter is on a prototype the whole app shares: a second
   *  install would otherwise nest a second wrapper inside the first and every
   *  set would be counted twice. */
  private watchDirtying(): void {
    listening = this
    if (dirtyHooked) return
    const proto = THREE.Texture.prototype as object
    const desc = Object.getOwnPropertyDescriptor(proto, 'needsUpdate')
    if (!desc?.set) return
    const original = desc.set
    Object.defineProperty(proto, 'needsUpdate', {
      ...desc,
      // A plain function, not an arrow: `this` has to stay the TEXTURE.
      set(this: object, value: boolean) {
        if (value === true) listening?.noteDirty(this)
        original.call(this, value)
      },
    })
    dirtyHooked = true
  }

  private noteDirty(texture: object): void {
    const row = this.rowFor(texture)
    row.dirtied++
    if (row.stacks.length < STACKS_PER_TEXTURE) {
      const site = callSite()
      if (!row.stacks.includes(site)) row.stacks.push(site)
    }
  }

  private rowFor(texture: object): TexRow {
    const t = texture as {
      uuid?: string
      name?: string
      image?: { width?: number; height?: number }
      constructor?: { name?: string }
    }
    const key = t.uuid ?? 'unknown'
    let row = this.rows.get(key)
    if (row === undefined) {
      const cls = t.constructor?.name ?? 'Texture'
      row = {
        label: t.name !== undefined && t.name !== '' ? `${t.name} (${cls})` : cls,
        w: t.image?.width ?? 0,
        h: t.image?.height ?? 0,
        n: 0,
        nAtReport: 0,
        cold: 0,
        frames: 0,
        lastFrame: -1,
        dirtied: 0,
        stacks: [],
      }
      this.rows.set(key, row)
    }
    // Dimensions arrive with the image, which may be later than the first set.
    if (row.w === 0) row.w = t.image?.width ?? 0
    if (row.h === 0) row.h = t.image?.height ?? 0
    return row
  }

  private note(texture: object, cold: boolean): void {
    const row = this.rowFor(texture)
    row.n++
    if (cold) {
      row.cold++
      this.cold++
    }
    if (row.lastFrame !== this.frame) {
      row.frames++
      row.lastFrame = this.frame
    }
    this.thisFrame++
    this.total++
  }

  /** Call at the TOP of a frame, beside the hitch log's own sample. Returns the
   *  uploads the PREVIOUS frame made, which is the frame a hitch is about. */
  tick(): number {
    const n = this.thisFrame
    this.thisFrame = 0
    this.frame++
    return n
  }

  get uploads(): number {
    return this.total
  }

  /**
   * The offenders, worst first. A texture uploading on nearly every frame is
   * the bug; one uploading once is an asset arriving and is not interesting.
   * The worst row prints the stacks that dirtied it, because that is the line
   * a fix has to be made at.
   */
  report(limit = 6): string {
    const since = this.frame - this.lastReportFrame
    const all = [...this.rows.values()]
    const live = all.filter((r) => r.n > r.nAtReport)
    // Ranked by what they did in THIS window. A texture that uploaded once at
    // boot is an asset arriving; one that uploads every frame is the bug, and
    // only a window tells them apart.
    const rows = live.sort((a, b) => b.n - b.nAtReport - (a.n - a.nAtReport)).slice(0, limit)
    const windowed = live.reduce((t, r) => t + (r.n - r.nAtReport), 0)
    const lines = rows.map((r) => {
      const d = r.n - r.nAtReport
      return (
        `    ${String(d).padStart(6)} uploads · ${String(r.w)}×${String(r.h)} ` +
        ` ${r.label}  (${r.n} total, ${r.cold} cold, dirtied ${r.dirtied}×)`
      )
    })
    const worst = rows[0]
    const who =
      worst && worst.stacks.length > 0
        ? `\n[texlog] ${worst.label} is dirtied by:\n` +
          worst.stacks.map((st) => `        at ${st}`).join('\n')
        : ''
    for (const r of all) r.nAtReport = r.n
    this.lastReportFrame = this.frame
    if (rows.length === 0) {
      return `[texlog] no texture uploaded in the last ${since} frames (${this.total} since boot)`
    }
    return (
      `[texlog] ${windowed} uploads over the last ${since} frames, from ${live.length} texture(s) ` +
      `— worst first (${this.total} uploads / ${this.rows.size} textures since boot):\n` +
      `${lines.join('\n')}${who}`
    )
  }
}
