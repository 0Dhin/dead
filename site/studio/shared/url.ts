/**
 * The URL is the studio's state (ADR 0055).
 *
 * The loop this exists for: you look at a pose, edit `getup.ts` or a weapon's
 * mount, save, and vite reloads the page. Before this, that reload dropped you
 * at the FIRST scenario on tick 0 — so the tool built to shorten the
 * tune-look-tune loop charged a re-navigation on every single save, which is
 * the one moment it is being used hardest. Now the reload lands where you were,
 * and the change you just made is on screen.
 *
 * The second thing it buys is free: a pose is a link. `?scenario=rifle%20hold&t=300`
 * names a frame precisely enough to put in an ADR, which is the same job the
 * beat labels do one level up.
 *
 * Deliberately NOT a settings store. There is no persistence layer here, no
 * localStorage, no schema — a tool's state is small enough to read in the
 * address bar, and being able to read it there is most of the value. If a
 * preference ever genuinely outgrows a query string, that is the day to
 * decide what to do about it.
 */

/** What a tool wants remembered. Values are stringified; `undefined`, `''`
 *  and `false` drop the key rather than writing `?filter=` or `?rest=0`. */
type UrlState = Record<string, string | number | boolean | undefined>

/** Read the current query string. */
export function read(): URLSearchParams {
  return new URLSearchParams(location.search)
}

/** A string param, or the fallback. */
export function str(params: URLSearchParams, key: string, fallback: string): string {
  return params.get(key) ?? fallback
}

/** A finite number param, or the fallback. A malformed one falls back rather
 *  than throwing: a hand-edited URL should misbehave gently. */
export function num(params: URLSearchParams, key: string, fallback: number): number {
  const raw = params.get(key)
  if (raw === null) return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

/** A boolean param. Present-and-not-`0`/`false` reads as true, so `?root`
 *  works as well as `?root=1`. */
export function bool(params: URLSearchParams, key: string, fallback: boolean): boolean {
  const raw = params.get(key)
  if (raw === null) return fallback
  return raw !== '0' && raw !== 'false'
}

/**
 * How often the address bar may actually be written, in ms.
 *
 * Both tools call `write` from their frame loop, and while playing the tick
 * changes every frame — so the naive version issued 60 `replaceState` calls a
 * second (measured: 120 in 2 s). **Chrome silently throttles that**: past
 * roughly a hundred calls in a rolling window it starts dropping them, with no
 * error, and the URL freezes at whatever it last accepted. Found by playing
 * for a while and watching the bar stay on `t=202` while the tool was at 420 —
 * which is precisely the case this feature exists to serve, since the URL is
 * only read after a reload.
 *
 * 500 ms is slower than any reload and far under the throttle. The trailing
 * flush below is what makes it safe: the LAST position is always written, so
 * pausing on a frame and reloading lands on that frame, not on the one half a
 * second before it.
 */
const MIN_MS = 500

let last = ''
let at = 0
let pending: string | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function apply(query: string): void {
  last = query
  at = performance.now()
  // `replaceState`, never `pushState`: scrubbing a timeline would otherwise
  // write a history entry per frame and turn the back button into a rewind
  // nobody asked for.
  history.replaceState(null, '', query === '' ? location.pathname : `${location.pathname}?${query}`)
}

export function write(state: UrlState): void {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(state)) {
    if (v === undefined || v === '' || v === false) continue
    params.set(k, typeof v === 'boolean' ? '1' : String(v))
  }
  const query = params.toString()
  if (query === last) {
    // Back to what is already written — cancel anything queued, or the timer
    // would later "restore" a state the tool has since left. Sequence: pause
    // on tick 300, press → then ← inside half a second, save a pose table.
    // Vite reloads and the page comes back on 301, because the queued write
    // for 301 fired after the return to 300 was swallowed here.
    pending = null
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    return
  }

  const now = performance.now()
  const wait = MIN_MS - (now - at)
  if (wait <= 0) {
    pending = null
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    apply(query)
    return
  }
  // Too soon: remember the latest and flush it when the window opens. Only the
  // newest matters, so a burst costs one write rather than one per frame.
  pending = query
  if (timer === null) {
    timer = setTimeout(() => {
      timer = null
      if (pending !== null && pending !== last) apply(pending)
      pending = null
    }, wait)
  }
}
