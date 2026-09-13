import { describe, expect, it, vi } from 'vitest'
import type { View } from '../src/render/view'
import { warmRenderPasses } from '../src/render/warm-render-passes'

vi.mock('../src/render/warm-batches', () => ({ yieldWarmWork: async () => {} }))
const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0))

describe('real shadow and post pass preparation', () => {
  it('refills completed slots without waiting for the slowest shader or increasing the work limit', async () => {
    const requested = new Set<number>()
    const finish = new Map<number, () => void>()
    let outstanding = 0
    let peak = 0
    const backend = { createRenderPipeline(object: unknown, jobs: Promise<unknown>[] | null) {
      const id = object as number
      requested.add(id)
      peak = Math.max(peak, ++outstanding)
      jobs!.push(new Promise<void>(resolve => {
        finish.set(id, () => { outstanding--; resolve() })
      }))
    } }
    const renderer = { backend, renderObject(id: number) {
      if (!requested.has(id)) backend.createRenderPipeline(id, null)
    } }
    const view = { renderer, render: () => {
      for (let i = 0; i < 4; i++) renderer.renderObject(i)
    } } as unknown as View
    const done = warmRenderPasses(view, undefined, 2)
    await turn()
    expect([...requested]).toEqual([0, 1])
    finish.get(1)!()
    await turn()
    expect([...requested]).toEqual([0, 1, 2])
    finish.get(2)!()
    await turn()
    expect([...requested]).toEqual([0, 1, 2, 3])
    expect(peak).toBe(2)
    finish.get(0)!()
    finish.get(3)!()
    expect(await done).toBe(4)
  })

  it('waits for outstanding shaders and restores adapters after a pipeline failure', async () => {
    let reject: (error: Error) => void = () => {}
    let finish: () => void = () => {}
    const backend = { createRenderPipeline: vi.fn((_object: unknown, jobs: Promise<unknown>[] | null) => {
      jobs!.push(new Promise<void>((_resolve, fail) => { reject = fail }))
      jobs!.push(new Promise<void>(resolve => { finish = resolve }))
    }) }
    const renderer = { backend, renderObject: () => {} }
    const original = backend.createRenderPipeline
    const originalDraw = renderer.renderObject
    let submitted = false
    const view = { renderer, render: () => {
      if (!submitted) { submitted = true; backend.createRenderPipeline({}, null) }
    } } as unknown as View
    let settled = false
    const done = warmRenderPasses(view, undefined, 2).catch(error => { settled = true; return error })
    await turn()
    reject(new Error('compile failed'))
    await turn()
    expect(settled).toBe(false)
    expect(backend.createRenderPipeline).not.toBe(original)
    finish()
    expect((await done).message).toBe('compile failed')
    expect(backend.createRenderPipeline).toBe(original)
    expect(renderer.renderObject).toBe(originalDraw)
  })

  it('paces new object pipelines while revisiting cached objects and preserving pass arguments', async () => {
    const ready = new Set<number>()
    const batches: number[] = []
    let submitted = 0
    const backend = { createRenderPipeline: (object: unknown, promises: Promise<unknown>[] | null) => {
      submitted++
      promises!.push(Promise.resolve().then(() => { ready.add(object as number) }))
    } }
    const renderer = {
      backend,
      renderObject(object: number, pass: string) {
        expect(this).toBe(renderer)
        expect(pass).toBe('shadow')
        if (!ready.has(object)) backend.createRenderPipeline(object, null)
      },
    }
    const original = renderer.renderObject
    const view = { renderer, render: () => {
      submitted = 0
      for (let i = 0; i < 19; i++) renderer.renderObject(i, 'shadow')
      batches.push(submitted)
    } } as unknown as View
    expect(await warmRenderPasses(view, undefined, 8)).toBe(19)
    expect(batches.slice(0, 3)).toEqual([8, 8, 3])
    expect(ready.size).toBe(19)
    expect(renderer.renderObject).toBe(original)
  })

  it('restores a paced object renderer when drawing fails', async () => {
    const renderer = { backend: { createRenderPipeline: vi.fn() }, renderObject: vi.fn() }
    const original = renderer.renderObject
    const view = { renderer, render: () => { throw new Error('draw failed') } } as unknown as View
    await expect(warmRenderPasses(view, undefined, 8)).rejects.toThrow('draw failed')
    expect(renderer.renderObject).toBe(original)
  })

  it('uses the async backend path and redraws only after pending pipelines finish', async () => {
    let finish: () => void = () => {}
    let frames = 0
    const backend = {
      createRenderPipeline: vi.fn((_object: unknown, promises: Promise<unknown>[] | null) => {
        expect(promises).not.toBeNull()
        promises!.push(new Promise<void>(resolve => { finish = resolve }))
      }),
    }
    const original = backend.createRenderPipeline
    const view = {
      renderer: { backend },
      render: () => { if (++frames === 1) backend.createRenderPipeline({}, null) },
    } as unknown as View
    const done = warmRenderPasses(view)
    await turn()
    expect(frames).toBe(1)
    finish()
    expect(await done).toBe(1)
    expect(frames).toBeGreaterThanOrEqual(6)
    expect(backend.createRenderPipeline).toBe(original)
  })

  it('keeps explicitly supplied compile queues and restores the backend after an error', async () => {
    const explicit: Promise<unknown>[] = []
    const backend = { createRenderPipeline: vi.fn((_object: unknown, promises: Promise<unknown>[] | null) => {
      expect(promises).toBe(explicit)
    }) }
    const original = backend.createRenderPipeline
    const view = { renderer: { backend }, render: () => {
      backend.createRenderPipeline({}, explicit)
      throw new Error('render failed')
    } } as unknown as View
    await expect(warmRenderPasses(view)).rejects.toThrow('render failed')
    expect(backend.createRenderPipeline).toBe(original)
  })

  it('keeps preparation active across a deferred full-frame update', async () => {
    let frames = 0
    const backend = { createRenderPipeline: vi.fn((_object: unknown, promises: Promise<unknown>[] | null) => {
      expect(promises).not.toBeNull()
      promises!.push(Promise.resolve())
    }) }
    const original = backend.createRenderPipeline
    const draw = vi.fn(async () => {
      await turn()
      if (++frames === 1) backend.createRenderPipeline({}, null)
    })
    const view = { renderer: { backend }, render: vi.fn() } as unknown as View
    expect(await warmRenderPasses(view, draw)).toBe(1)
    expect(draw.mock.calls.length).toBeGreaterThanOrEqual(6)
    expect(view.render).not.toHaveBeenCalled()
    expect(backend.createRenderPipeline).toBe(original)
  })

  it('includes a late variant appearing after a quiet frame', async () => {
    let frames = 0
    const backend = { createRenderPipeline: (_object: unknown, promises: Promise<unknown>[] | null) => {
      expect(promises).not.toBeNull()
      promises!.push(Promise.resolve())
    } }
    const view = { renderer: { backend }, render: () => {
      frames++
      if (frames === 1 || frames === 3) backend.createRenderPipeline({}, null)
    } } as unknown as View
    expect(await warmRenderPasses(view)).toBe(2)
    expect(frames).toBeGreaterThan(3)
  })
})
