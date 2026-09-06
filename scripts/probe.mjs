/**
 * `npm run probe` — what does a frame SUBMIT, at each station, at each tier.
 *
 * ── THE IDEA, WHICH IS SMALLER THAN IT LOOKS ─────────────────────────────
 *
 * Headless GPU is SwiftShader and it lies about time (RULES C3). It does not
 * lie about draw calls, triangles, geometries, textures or buffer sizes —
 * those are what the renderer SUBMITTED, and they are identical on every
 * adapter. Most render regressions are visible there: the scatter stopped
 * being instanced, a tier stopped building its post chain, a ring that was
 * supposed to be gated off is still dispatching.
 *
 * So this drives a real browser at a fixed set of camera stations, reads the
 * counters through `__schizo.probe()`, and writes them to
 * `site/test/probe-baseline.json` with **the milliseconds thrown away**. The
 * golden (`site/test/probe-golden.test.ts`, opt-in behind `PROBE=1`) compares
 * a fresh run against it, so a change to the SHAPE of the frame is a
 * deliberate re-baseline with a line in the commit — the same discipline the
 * pose goldens have, applied to what the frame costs.
 *
 * ── WHY NOT PUPPETEER ────────────────────────────────────────────────────
 *
 * It would be one more dependency, a second browser download, and a version
 * to keep in step. The DevTools protocol is a WebSocket and `ws` is already a
 * dependency (site/server.ts). Two CDP methods are enough: `Page.navigate`
 * and `Runtime.evaluate` with `awaitPromise`.
 *
 *   npm run probe                      # every tier, into the baseline
 *   npm run probe -- --gfx=low         # one tier, printed
 *   npm run probe -- --write           # overwrite the baseline (re-baseline)
 *   npm run probe -- --keep            # leave the dev server and browser up
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE = resolve(ROOT, 'site/test/probe-baseline.json')
/** Every tier, cheapest first — the order the ladder is argued about in. */
const TIERS = ['off', 'low', 'medium', 'high']
/** The dev server's port. Vite's default, and `npm run dev` does not move it. */
const PORT = 5173
const DEBUG_PORT = 9333
/** How long to wait for the world to exist before giving up. Generous: a cold
 *  vite server transforms a few hundred modules on the first request, and a
 *  software adapter compiles pipelines at a walking pace. */
const BOOT_TIMEOUT_MS = 120_000

const args = process.argv.slice(2)
const flag = (name) => args.some((a) => a === `--${name}`)
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]

const log = (...m) => console.log('[probe]', ...m)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── the dev server ────────────────────────────────────────────────────────

async function waitForPort(url, timeoutMs) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (r.ok) return true
    } catch {
      /* not up yet */
    }
    await sleep(300)
  }
  return false
}

async function startDevServer() {
  if (await waitForPort(`http://localhost:${PORT}/`, 1500)) {
    log(`dev server already up on ${PORT} — using it`)
    return null
  }
  log('starting the dev server…')
  const proc = spawn('npm', ['run', 'dev'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout.on('data', () => {})
  proc.stderr.on('data', () => {})
  if (!(await waitForPort(`http://localhost:${PORT}/`, 60_000))) {
    proc.kill()
    throw new Error('the dev server never came up on ' + PORT)
  }
  return proc
}

// ── the browser, over CDP ─────────────────────────────────────────────────

function startBrowser() {
  // WebGPU headless needs the unsafe flag AND a software adapter to fall back
  // to; Vulkan+SwiftShader is the combination Dawn actually offers on Linux.
  // `--enable-unsafe-webgpu` is what makes an unsupported (software) adapter
  // eligible at all — without it `navigator.gpu.requestAdapter()` returns
  // null and the game shows its WebGPU door instead of booting.
  const flags = [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
    '--use-vulkan=swiftshader',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-gpu-sandbox',
    '--no-sandbox',
    '--window-size=1280,720',
    '--hide-scrollbars',
    '--mute-audio',
    'about:blank',
  ]
  const bin = process.env.CHROME ?? 'chromium'
  log(`launching ${bin}…`)
  return spawn(bin, flags, { stdio: ['ignore', 'pipe', 'pipe'] })
}

async function connect() {
  const until = Date.now() + 20_000
  while (Date.now() < until) {
    try {
      const r = await fetch(`http://localhost:${DEBUG_PORT}/json/list`)
      const tabs = await r.json()
      const page = tabs.find((t) => t.type === 'page')
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
    } catch {
      /* not listening yet */
    }
    await sleep(200)
  }
  throw new Error('the browser never opened a debugging port')
}

/** A minimal CDP client: send a method, await its reply by id, and collect
 *  every page-side error along the way.
 *
 *  The errors are half the value of running a real browser at all. A frame
 *  can submit exactly the right number of draws while a system throws every
 *  tick — the counts would look perfect and the game would be broken. This is
 *  what catches that, and it costs one extra event subscription. */
function cdp(url) {
  const ws = new WebSocket(url)
  const pending = new Map()
  const errors = []
  let nextId = 1
  const ready = new Promise((res, rej) => {
    ws.once('open', res)
    ws.once('error', rej)
  })
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString())
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails
      errors.push('EXCEPTION ' + String(d.exception?.description ?? d.text).split('\n')[0].slice(0, 200))
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push('console.error ' + msg.params.args.map((a) => a.value ?? a.description ?? '?').join(' ').slice(0, 200))
    }
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.error) p.reject(new Error(msg.error.message))
    else p.resolve(msg.result)
  })
  return {
    ready,
    errors,
    send(method, params = {}) {
      const id = nextId++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        ws.send(JSON.stringify({ id, method, params }))
      })
    },
    close: () => ws.close(),
  }
}

/** Evaluate an expression in the page and return its value, or throw with the
 *  page's own message — a silent `undefined` here is the difference between
 *  "not booted yet" and "the probe is broken", and they must not look alike. */
async function evaluate(client, expression, awaitPromise = false) {
  const r = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  })
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  }
  return r.result?.value
}

async function probeTier(client, tier) {
  const url = `http://localhost:${PORT}/?gfx=${tier}&fps=off&mode=sandbox&horde=0`
  client.errors.length = 0
  await client.send('Page.navigate', { url })
  const until = Date.now() + BOOT_TIMEOUT_MS
  let lastErr = 'still booting'
  while (Date.now() < until) {
    await sleep(500)
    try {
      const state = await evaluate(
        client,
        `(() => {
           if (!window.__schizo) return 'no __schizo'
           if (typeof window.__schizo.probe !== 'function') return 'no probe'
           if (!window.__schizo.world || window.__schizo.world.tick < 30) return 'world at tick ' + (window.__schizo.world?.tick ?? '?')
           return 'ready'
         })()`,
      )
      if (state === 'ready') break
      lastErr = state
    } catch (e) {
      lastErr = String(e.message).split('\n')[0]
    }
  }
  const state = await evaluate(client, `window.__schizo && typeof window.__schizo.probe === 'function' ? 'ready' : 'no'`)
  if (state !== 'ready') throw new Error(`the world never booted at ${tier} — ${lastErr}`)
  // `awaitPromise`, because the probe drives the app's own render loop and
  // waits for real frames — see `ProbeHost`. A synchronous evaluate here
  // would return a pending Promise and the counts would be empty.
  const report = await evaluate(client, 'window.__schizo.probe().then(r => JSON.parse(JSON.stringify(r)))', true)
  report.errors = [...new Set(client.errors)]
  return report
}

/**
 * Strip the milliseconds. THE WHOLE DISCIPLINE, in one function: a headless
 * timing is SwiftShader's and means nothing, so it must not be able to enter
 * a file anybody might later compare against.
 */
function countsOnly(report, tier) {
  return {
    tier,
    // Kept in the baseline: a tier that starts throwing is a regression the
    // counts alone cannot show, and a committed empty array is what makes the
    // first non-empty one visible in a diff.
    errors: report.errors ?? [],
    stations: report.stations.map((s) => ({
      station: s.station,
      drawCalls: s.drawCalls,
      triangles: s.triangles,
      geometries: s.geometries,
      textures: s.textures,
      passes: s.passes,
      buffer: s.buffer,
      pixelRatio: s.pixelRatio,
    })),
  }
}

async function main() {
  let dev = null
  let browser = null
  /** Reassigned on a retry — a crashed tab cannot be reused. */
  let client = null
  try {
    dev = await startDevServer()
    browser = startBrowser()
    const wsUrl = await connect()
    client = cdp(wsUrl)
    await client.ready
    await client.send('Page.enable')
    await client.send('Runtime.enable')

    const only = opt('gfx')
    const tiers = only ? [only] : TIERS
    const out = {
      takenAt: new Date().toISOString(),
      note: 'COUNTS ONLY — headless timings are SwiftShader and mean nothing',
      tiers: {},
      unavailable: {},
    }
    for (const tier of tiers) {
      log(`probing ${tier}…`)
      let report = null
      // ONE RETRY, ON A FRESH TAB. A software rasterizer falls over on the
      // heavier tiers — MSAA-4 with an MRT, six depth-of-field targets and a
      // pair of 3D storage textures is a lot to ask of a CPU — and it takes
      // the page with it. That is a fact about SwiftShader, not about the
      // game, so a tier that cannot be probed headlessly is RECORDED as
      // unavailable rather than allowed to lose the tiers that can.
      for (let attempt = 0; attempt < 2 && report === null; attempt++) {
        try {
          if (attempt > 0) {
            log(`  retrying ${tier} on a fresh tab…`)
            client.close()
            client = cdp(await connect())
            await client.ready
            await client.send('Page.enable')
            await client.send('Runtime.enable')
          }
          report = await probeTier(client, tier)
        } catch (e) {
          if (attempt === 1) {
            log(`  ${tier} UNAVAILABLE headlessly: ${e.message}`)
            out.unavailable[tier] = e.message
          }
        }
      }
      if (report === null) continue
      out.device = report.device
      out.tiers[tier] = countsOnly(report, tier)
      for (const s of report.stations) {
        log(`  ${s.station.padEnd(8)} draws ${String(s.drawCalls).padStart(5)}  tris ${String(s.triangles).padStart(9)}  passes ${String(s.passes).padStart(3)}  buf ${s.buffer[0]}×${s.buffer[1]}`)
      }
      if (report.errors.length > 0) {
        log(`  ⚠ ${report.errors.length} page error(s) at ${tier}:`)
        for (const e of report.errors.slice(0, 5)) log(`    ${e}`)
      }
    }

    if (flag('write') || !only) {
      mkdirSync(dirname(BASELINE), { recursive: true })
      writeFileSync(BASELINE, JSON.stringify(out, null, 2) + '\n')
      log(`wrote ${BASELINE}`)
    } else {
      log('not written — pass --write to re-baseline')
    }
  } finally {
    if (!flag('keep')) {
      client?.close()
      browser?.kill()
      dev?.kill()
    }
  }
}

main().catch((e) => {
  console.error('[probe] FAILED:', e.message)
  process.exitCode = 1
})
