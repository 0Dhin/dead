// THE WARM'S BINDING, and the one thing about it that is not a GPU question.
//
// `warmScene` binds the scene pass's render target and its MRT for the length
// of a compile that may run for seconds. Whether the compile produces the
// right pipelines is hardware's to answer (C3) and is measured by counting
// them on a real adapter (ADR 0124). What runs HERE is the part that broke:
// the state the compile holds has to go back even when nobody waits for the
// compile to finish, because a frame drawn with two colour attachments bound
// builds the post chain's one-output quad against them, WebGPU refuses the
// pipeline, and the frame is presented BLACK (ADR 0125).
import { describe, expect, it, vi } from 'vitest'
import { WARM_BLIND_MS, WARM_STALL_MS, releaseWarmBinding, warmScene } from '../src/render/warm'
import type { View } from '../src/render/view'

/** The four calls `warmScene` makes on a renderer, recorded in order, plus a
 *  compile the test decides the fate of. */
function mkView(): {
  view: View
  calls: string[]
  settle: () => void
  passTarget: object
  passMrt: object
  priorTarget: object
  priorMrt: object
  /** Pretend the GPU finished one more pipeline. */
  compiled: () => void
} {
  const passTarget = { name: 'scene-pass-target' }
  const passMrt = { name: 'output+normal' }
  const priorTarget = { name: 'whatever-was-bound' }
  const priorMrt = { name: 'whatever-mrt-was-set' }
  const calls: string[] = []
  const pipelines = new Map<number, number>()
  let target: unknown = priorTarget
  let mrt: unknown = priorMrt
  let settle!: () => void
  const compile = new Promise<void>((r) => {
    settle = r
  })
  const scene = { traverse: (cb: (o: unknown) => void) => cb({ visible: true, frustumCulled: true }) }
  const view = {
    renderer: {
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => {
        target = t
        calls.push(`target:${(t as { name?: string })?.name ?? String(t)}`)
      },
      getMRT: () => mrt,
      setMRT: (m: unknown) => {
        mrt = m
        calls.push(`mrt:${(m as { name?: string })?.name ?? String(m)}`)
      },
      compileAsync: () => {
        calls.push('compile')
        return compile
      },
      // What the stall test reads (`readPipelineCounts`).
      _pipelines: { caches: pipelines, programs: {} },
      info: { memory: {} },
    },
    scene,
    camera: {},
    scenePass: { renderTarget: passTarget, getMRT: () => passMrt },
  } as unknown as View
  return {
    view,
    calls,
    settle,
    passTarget,
    passMrt,
    priorTarget,
    priorMrt,
    compiled: () => pipelines.set(pipelines.size, pipelines.size),
  }
}

describe('warmScene’s binding (ADR 0125)', () => {
  it('binds the scene pass and its MRT for the compile', async () => {
    const { view, calls, settle } = mkView()
    const done = warmScene(view)
    // The bind and the compile are SYNCHRONOUS with the call — the projection
    // happens before `compileAsync` yields, which is the same ordering the
    // visibility restore depends on.
    expect(calls).toEqual(['target:scene-pass-target', 'mrt:output+normal', 'compile'])
    settle()
    await done
    // …and afterwards exactly what was there before is back.
    expect(view.renderer.getRenderTarget()).toMatchObject({ name: 'whatever-was-bound' })
    expect(view.renderer.getMRT()).toMatchObject({ name: 'whatever-mrt-was-set' })
  })

  it('gives the attachments back when the caller stops waiting', async () => {
    // THE BLACK FRAME. The app's watchdog releases the frame when a compile
    // overruns; before this, it released it into a renderer still bound to two
    // colour attachments, and every frame after was dropped by WebGPU until
    // the compile happened to settle.
    const { view, settle, priorTarget, priorMrt } = mkView()
    const done = warmScene(view)
    expect(view.renderer.getRenderTarget()).toMatchObject({ name: 'scene-pass-target' })

    releaseWarmBinding()

    expect(view.renderer.getRenderTarget()).toBe(priorTarget)
    expect(view.renderer.getMRT()).toBe(priorMrt)
    // The compile is still running, and finishing must not re-bind anything
    // or undo the release.
    settle()
    await done
    expect(view.renderer.getRenderTarget()).toBe(priorTarget)
    expect(view.renderer.getMRT()).toBe(priorMrt)
  })

  it('is a no-op when no warm holds anything', () => {
    const { view, calls, settle } = mkView()
    releaseWarmBinding()
    expect(calls).toEqual([])
    // …and stays idempotent across a real warm.
    const done = warmScene(view)
    releaseWarmBinding()
    const after = calls.length
    releaseWarmBinding()
    releaseWarmBinding()
    expect(calls.length).toBe(after)
    settle()
    return done
  })

  it('waits on a SLOW compile for as long as it keeps producing', async () => {
    // THE CASE THAT MUST NOT BE INTERRUPTED. Cutting a live compile loose
    // leaves three building each remaining program against the renderer's
    // current MRT while the descriptor still carries the captured context's
    // two attachments: measured as 36 invalid pipelines and five GPU faults
    // (ADR 0125). A compile that is still creating pipelines is slow, not
    // stuck, and the picture is held for it either way.
    vi.useFakeTimers()
    try {
      const { view, settle, compiled } = mkView()
      const done = warmScene(view)
      let over = false
      void done.then(() => {
        over = true
      })
      // Four times the stall window, one pipeline just inside each poll.
      for (let i = 0; i < (WARM_STALL_MS / 1000) * 4; i++) {
        compiled()
        await vi.advanceTimersByTimeAsync(1_000)
        expect(over, `gave up after ${i + 1} s of progress`).toBe(false)
      }
      // Still bound, still waiting — and it ends when the compile does.
      expect(view.renderer.getRenderTarget()).toMatchObject({ name: 'scene-pass-target' })
      settle()
      await done
      expect(view.renderer.getRenderTarget()).toMatchObject({ name: 'whatever-was-bound' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up on a STUCK compile, and hands the renderer back', async () => {
    // A lost adapter, a background tab, an unsettled queue: all of them stop
    // creating pipelines at once, which is what separates them from slow.
    vi.useFakeTimers()
    try {
      const { view, priorTarget, priorMrt, compiled } = mkView()
      const done = warmScene(view)
      const caught = done.catch((e: Error) => e.message)
      compiled()
      await vi.advanceTimersByTimeAsync(1_000)
      // …and then nothing, ever again.
      await vi.advanceTimersByTimeAsync(WARM_STALL_MS + 1_000)
      expect(await caught).toMatch(/stalled/)
      expect(view.renderer.getRenderTarget()).toBe(priorTarget)
      expect(view.renderer.getMRT()).toBe(priorMrt)
    } finally {
      vi.useRealTimers()
    }
  })

  it('hands the attachments back even when the bind itself throws', async () => {
    // Every path out has to release. A throw between taking the binding and
    // awaiting the compile used to leave the renderer pointed at the scene
    // pass with its MRT set and nothing left to put it back — the black frame
    // by a shorter road than the watchdog's (ADR 0125).
    const { view, priorTarget, priorMrt } = mkView()
    ;(view.scenePass as unknown as { getMRT: () => never }).getMRT = () => {
      throw new Error('MRT unavailable')
    }
    await expect(warmScene(view)).rejects.toThrow('MRT unavailable')
    expect(view.renderer.getRenderTarget()).toBe(priorTarget)
    expect(view.renderer.getMRT()).toBe(priorMrt)
  })

  it('hands them back when the compile itself rejects', async () => {
    const { view, priorTarget, priorMrt } = mkView()
    ;(view.renderer as unknown as { compileAsync: () => Promise<void> }).compileAsync = () =>
      Promise.reject(new Error('device lost'))
    await expect(warmScene(view)).rejects.toThrow('device lost')
    expect(view.renderer.getRenderTarget()).toBe(priorTarget)
    expect(view.renderer.getMRT()).toBe(priorMrt)
  })

  it('is still bounded when there is no pipeline count to watch', async () => {
    // `readPipelineCounts` writes -1 when a three upgrade renames the field it
    // reads. There is no progress signal then, and no deadline behind us
    // either — the caller stands its own down before the compile starts — so
    // without this the picture is held for a session that never comes back.
    vi.useFakeTimers()
    try {
      const { view, priorTarget } = mkView()
      ;(view.renderer as unknown as { _pipelines: undefined })._pipelines = undefined
      const done = warmScene(view)
      const caught = done.catch((e: Error) => e.message)
      await vi.advanceTimersByTimeAsync(WARM_STALL_MS * 2)
      expect(await Promise.race([caught, Promise.resolve('still waiting')])).toBe('still waiting')
      await vi.advanceTimersByTimeAsync(WARM_BLIND_MS)
      expect(await caught).toMatch(/no pipeline count/)
      expect(view.renderer.getRenderTarget()).toBe(priorTarget)
    } finally {
      vi.useRealTimers()
    }
  })

  it('puts visibility back synchronously, before anything is awaited', () => {
    // ADR 0124's ordering, pinned here because the binding change is next to
    // it: the compile projects the scene inside the synchronous half, so the
    // flags are restored before a frame could ever draw with them.
    const seen: { visible: boolean; frustumCulled: boolean }[] = []
    const { view, settle } = mkView()
    const objects = [
      { visible: false, frustumCulled: true },
      { visible: true, frustumCulled: false },
    ]
    ;(view.scene as unknown as { traverse: (cb: (o: unknown) => void) => void }).traverse = (cb) => {
      for (const o of objects) cb(o)
    }
    const compiled = vi.fn(() => {
      // What the compile sees: everything drawable.
      for (const o of objects) seen.push({ ...o })
      return new Promise<void>(() => {})
    })
    ;(view.renderer as unknown as { compileAsync: () => Promise<void> }).compileAsync = compiled
    void warmScene(view)
    expect(seen).toEqual([
      { visible: true, frustumCulled: false },
      { visible: true, frustumCulled: false },
    ])
    expect(objects).toEqual([
      { visible: false, frustumCulled: true },
      { visible: true, frustumCulled: false },
    ])
    releaseWarmBinding()
    settle()
  })
})
