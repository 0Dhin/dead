import type { View } from '@schizo/client'
import { Object3D, Mesh } from 'three'
import { PROBE_STATIONS } from '../content/world/probe.view'
import { makeSchoolIsolation, type SchoolIsolation } from '../content/world/school-isolation.view'
import { schoolBundlesWanted } from '../content/world/school-profile.view'

/** Opt-in, visible diagnostic: ?schoolBench or ?mapBench. All visibility/camera changes
 * are temporary and restored; it never changes map files or simulation. */
export function installSchoolBenchmark(view: View, map: 'school' | 'arena' = 'school') {
  const panel = document.createElement('section')
  panel.style.cssText = 'position:fixed;right:8px;top:8px;z-index:10002;max-width:590px;padding:12px;background:#101820ee;color:white;font:12px system-ui;border:1px solid #789;pointer-events:auto'
  const run = document.createElement('button')
  run.textContent = map === 'school' ? 'Run School FPS comparisons' : 'Run Arena FPS comparisons'
  run.disabled = true
  const status = document.createElement('p')
  status.textContent = 'Waiting for graphics preparation. Keep this tab focused during the test.'
  const output = document.createElement('pre')
  output.style.cssText = 'white-space:pre-wrap;max-height:42vh;overflow:auto;font:11px monospace'
  panel.append(run, status, output)
  document.body.append(panel)
  // Do not let diagnostic clicks capture the game pointer or fire a weapon.
  for (const event of ['pointerdown', 'mousedown', 'click', 'touchstart', 'touchend']) panel.addEventListener(event, e => e.stopPropagation())

  type Case = { name: string; windows: boolean; fixtures: boolean; shadows: boolean; turn?: boolean; pos?: [number, number, number]; yaw?: number; pitch?: number; isolation?: SchoolIsolation }
  const entranceCases: Case[] = [
    { name: 'Baseline', windows: false, fixtures: false, shadows: false },
    { name: 'Windows hidden', windows: true, fixtures: false, shadows: false },
    { name: 'Extra fixtures hidden', windows: false, fixtures: true, shadows: false },
    { name: 'Shadow casters off', windows: false, fixtures: false, shadows: true },
    { name: 'Windows + casters off', windows: true, fixtures: false, shadows: true },
    { name: 'Baseline repeat', windows: false, fixtures: false, shadows: false },
    { name: 'Full 360 camera turn', windows: false, fixtures: false, shadows: false, turn: true },
  ]
  const roomCases: Case[] = [
    { name: 'Ground-floor classroom', windows: false, fixtures: false, shadows: false, pos: [10, 1.8, -1.5], yaw: .8 },
    { name: 'Classroom fixtures hidden', windows: false, fixtures: true, shadows: false, pos: [10, 1.8, -1.5], yaw: .8 },
    { name: 'Upper-floor classroom', windows: false, fixtures: false, shadows: false, pos: [10, 5.4, -1.5], yaw: .8 },
    { name: 'Ground-floor corridor', windows: false, fixtures: false, shadows: false, pos: [0, 1.8, -10.5], yaw: Math.PI / 2 },
  ]
  // The old map's authored spawn station sits on the platform deck. School's
  // eye height would be inside that platform and produce a meaningless test.
  const spawn = PROBE_STATIONS.find(station => station.name === 'spawn')!
  const arenaBase = { windows: false, fixtures: false, shadows: false, pos: spawn.pos, yaw: spawn.yaw, pitch: spawn.pitch }
  const arenaCases: Case[] = [
    { ...arenaBase, name: 'Arena baseline' },
    { ...arenaBase, name: 'Arena shadow casters off', shadows: true },
    { ...arenaBase, name: 'Arena baseline repeat' },
    { ...arenaBase, name: 'Arena full 360 camera turn', turn: true },
    { ...arenaBase, name: 'Arena 360 turn repeat', turn: true },
  ]
  const suite = new URLSearchParams(location.search).get('benchSuite')
  const inspectClassroom = new URLSearchParams(location.search).get('benchPose') === 'classroom'
  const matchedCases: Case[] = [
    { ...entranceCases[0]!, name: 'Matched entrance' },
    { ...roomCases[0]!, name: 'Matched classroom' },
    { ...roomCases[0]!, name: 'Matched classroom repeat' },
  ]
  const matched = suite === 'matched'
  const effects = suite === 'effects'
  const variants: { mode: SchoolIsolation; label: string }[] = [
    { mode: 'baseline', label: 'Baseline' }, { mode: 'fog', label: 'Fog off' },
    { mode: 'shadows', label: 'All shadows off' }, { mode: 'foliage', label: 'Imported foliage hidden' },
    { mode: 'baseline', label: 'Baseline repeat' },
  ]
  const effectCases: Case[] = variants.flatMap(({mode, label}) => [
    { ...entranceCases[0]!, name: `${label}: entrance`, isolation: mode },
    { ...roomCases[0]!, name: `${label}: classroom`, isolation: mode },
    { ...entranceCases[0]!, name: `${label}: courtyard`, isolation: mode, pos: [0, 1.8, 6], yaw: Math.PI },
  ])
  const cases = map === 'arena' ? arenaCases : effects ? effectCases : matched ? matchedCases : suite === 'rooms' ? roomCases : suite === 'short' ? [entranceCases[0]!, entranceCases[6]!, roomCases[0]!] : entranceCases
  let isolation: ReturnType<typeof makeSchoolIsolation> | undefined
  let currentIsolation: SchoolIsolation = 'baseline', preparing = false
  let savedCamera: { fov: number; near: number; far: number } | undefined
  const saved = new Map<Object3D, { visible: boolean; castShadow: boolean }>()
  let index = -1, started = 0, measuredFrom = 0, previous = 0
  let bufferWidth = 0, bufferHeight = 0
  let samples: { dt: number; render: number; draws: number }[] = []
  const results: object[] = []
  const restore = () => {
    for (const [o, state] of saved) { o.visible = state.visible; o.castShadow = state.castShadow }
    saved.clear()
  }
  const stop = async (message: string) => {
    preparing = true
    index = -1
    if (isolation && currentIsolation !== 'baseline') {
      status.textContent = 'Restoring original graphics and preparing them...'
      await view.reconfigure?.(() => isolation!.apply('baseline'))
      currentIsolation = 'baseline'
    }
    restore(); index = -1; run.disabled = false; status.textContent = message
    if (savedCamera) {
      Object.assign(view.camera, { fov: savedCamera.fov, near: savedCamera.near, far: savedCamera.far })
      view.camera.updateProjectionMatrix()
      savedCamera = undefined
    }
    preparing = false
  }
  const apply = async () => {
    preparing = true
    restore()
    const c = cases[index]!
    const nextIsolation = c.isolation ?? 'baseline'
    if (isolation && nextIsolation !== currentIsolation) {
      status.textContent = `${index + 1}/${cases.length}: preparing ${c.name}. Shader preparation is excluded from timing.`
      if (!view.reconfigure) throw new Error('Graphics preparation is unavailable; isolation test cannot run accurately')
      await view.reconfigure(() => isolation!.apply(nextIsolation))
      currentIsolation = nextIsolation
    }
    view.scene.traverse(o => {
      const name = o.name.replaceAll('_', ' ')
      const window = c.windows && /window|interactive sash/i.test(name)
      const fixture = c.fixtures && (o.userData.schoolCategory === 'fixture' || /optional school fixtures|room fittings|sports equipment room|drinks corner|room finishing|windowsill flowers|frame screws|screw slots|coupling sleeves/i.test(name))
      // Leave light/shader variants intact; isolate the extra geometry pass.
      const shadow = c.shadows && o instanceof Mesh && o.castShadow
      if (window || fixture || shadow) {
        saved.set(o, { visible: o.visible, castShadow: o.castShadow })
        if (window || fixture) o.visible = false
        if (shadow) o.castShadow = false
      }
    })
    started = performance.now(); measuredFrom = 0; previous = 0; samples = []
    preparing = false
    status.textContent = `${index + 1}/${cases.length}: ${c.name} — 3 s settling, then 10 s measured`
  }
  run.addEventListener('click', () => {
    document.exitPointerLock?.()
    if (matched || effects) savedCamera = { fov: view.camera.fov, near: view.camera.near, far: view.camera.far }
    if (effects) isolation ??= makeSchoolIsolation(view)
    if (effects && isolation?.foliageMeshes === 0) {
      status.textContent = 'Test stopped: no foliage meshes identified. A hidden-foliage result would be invalid.'
      savedCamera = undefined
      return
    }
    bufferWidth = view.renderer.domElement.width; bufferHeight = view.renderer.domElement.height
    results.length = 0; output.textContent = ''; run.disabled = true; index = 0; void apply().catch(fail)
  })
  const fail = (error: unknown) => { console.error('[school-benchmark]', error); void stop(`Test failed: ${String(error)}`) }
  const originalRender = view.render
  view.render = () => {
    const begin = performance.now()
    originalRender()
    if (index < 0 || preparing) return
    const now = performance.now()
    if (document.hidden || !document.hasFocus()) { stop('Test stopped: tab lost focus. Run again with this tab active.'); return }
    if (view.renderer.domElement.width !== bufferWidth || view.renderer.domElement.height !== bufferHeight) {
      stop('Test stopped: render resolution changed. Run again at a fixed size.'); return
    }
    const elapsed = now - started
    if (elapsed > 3000 && !measuredFrom) measuredFrom = now
    if (elapsed > 3000 && previous > 0) samples.push({ dt: now - previous, render: now - begin, draws: view.renderer.info.render.drawCalls })
    previous = elapsed > 3000 ? now : 0
    // Sample ten full seconds even if the first frame after settling arrives late.
    if (!measuredFrom || now - measuredFrom < 10000 || !samples.length) return
    const times = samples.map(s => s.dt).sort((a, b) => a - b)
    const avg = (key: 'dt' | 'render' | 'draws') => samples.reduce((n, s) => n + s[key], 0) / samples.length
    const row = { test: cases[index]!.name, fps: +(1000 / avg('dt')).toFixed(1),
      p99Ms: +times[Math.min(times.length - 1, Math.floor(times.length * .99))]!.toFixed(1),
      worstMs: +times[times.length - 1]!.toFixed(1), cpuRenderMs: +avg('render').toFixed(1),
      draws: Math.round(avg('draws')), frames: samples.length }
    results.push(row)
    output.textContent = JSON.stringify({ map, device: `${view.device.class}/${view.device.gpu}`, query: location.search,
      ...(isolation ? { foliageMeshes: isolation.foliageMeshes, isolation: currentIsolation, note: 'Each graph change prepared before timing. Same resolution/FOV; tree case hides imported foliage only, not buildings/trunks or collision.' } : {}),
      ...(schoolBundlesWanted(location.search) ? { drawCounterNote: 'draws excludes cached GPU bundle replay; compare FPS/CPU, not this counter as total geometry.' } : {}),
      buffer: [view.renderer.domElement.width, view.renderer.domElement.height], fov: view.camera.fov, results }, null, 2)
    console.info(`[${map}-benchmark]`, JSON.stringify(row))
    if (++index === cases.length) stop('Complete. All objects and shadows restored. Results below are from this device only.')
    else void apply().catch(fail)
  }
  return {
    ready() { run.disabled = false; status.textContent = `Ready. ${cases.length} comparisons take about ${cases.length * 13} seconds${effects ? ' plus graphics preparation between variants' : ''}. Keep this tab active.` },
    update() {
      if (index < 0 && !inspectClassroom) return
      // Fixed entrance viewpoint; only the final case turns. Applied after
      // the game's camera/environment update, immediately before rendering.
      const elapsed = Math.max(0, performance.now() - started - 3000)
      const current = index < 0 ? roomCases[0]! : cases[index]!
      if (matched || (effects && savedCamera)) {
        view.camera.fov = matched ? 44 : savedCamera!.fov
        view.camera.near = matched ? .08 : savedCamera!.near; view.camera.far = matched ? 500 : savedCamera!.far
        view.camera.updateProjectionMatrix()
      }
      const yaw = current.turn ? elapsed / 10000 * Math.PI * 2 : current.yaw ?? 0
      view.camera.position.set(...(current.pos ?? [0, 1.8, 6]))
      view.camera.rotation.set(current.pitch ?? -.08, yaw, 0, 'YXZ')
      view.camera.updateMatrixWorld(true)
    },
  }
}
