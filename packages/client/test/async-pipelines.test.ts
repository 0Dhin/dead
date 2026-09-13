import { expect, it, vi } from 'vitest'
import { useAsyncPipelines } from '../src/render/async-pipelines'

it('routes first-use pipelines asynchronously without taking over preparation queues', async () => {
  const queues: Promise<unknown>[][] = []
  const backend = { createRenderPipeline(_object: unknown, jobs: Promise<unknown>[] | null) {
    expect(this).toBe(backend)
    expect(jobs).not.toBeNull()
    queues.push(jobs!)
    jobs!.push(Promise.resolve())
  } }
  useAsyncPipelines(backend)
  backend.createRenderPipeline({}, null)
  const preparation: Promise<unknown>[] = []
  backend.createRenderPipeline({}, preparation)
  expect(queues[1]).toBe(preparation)
  expect(queues[0]).not.toBe(preparation)
  await Promise.all(queues.flat())
})

it('observes first-use compile failures instead of leaving unhandled promises', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const error = new Error('pipeline failed')
    const backend = { createRenderPipeline(_object: unknown, jobs: Promise<unknown>[] | null) {
      jobs!.push(Promise.reject(error))
    } }
    useAsyncPipelines(backend)
    backend.createRenderPipeline({}, null)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(warning).toHaveBeenCalledWith('[schizo] first-use graphics pipeline failed:', error)
  } finally { warning.mockRestore() }
})
