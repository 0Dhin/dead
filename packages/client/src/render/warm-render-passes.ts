import type { View } from './view'
import { yieldWarmWork } from './warm-batches'

interface PipelineBackend {
  createRenderPipeline(object: unknown, promises: Promise<unknown>[] | null): void
}

const STABLE_FRAMES = 6

/** Scene compile does not prepare shadow overrides or the post chain. Run
 * their real passes behind the loading cover, selecting Three's existing
 * asynchronous backend path. Three's readiness check skips pending draws;
 * repeat after completion until six consecutive frames request no new pipelines.
 *
 * This adapter is scoped to preparation. It uses the backend's own pipeline
 * cache and descriptors, so shadow position/alpha/side overrides are captured
 * in their actual render context instead of reconstructed by a second scene.
 */
export async function warmRenderPasses(
  view: View,
  draw: () => void | Promise<void> = () => view.render(),
  pipelineBudget = Infinity,
): Promise<number> {
  const renderer = view.renderer
  const backend = view.renderer.backend as unknown as PipelineBackend
  const original = backend.createRenderPipeline
  const originalRenderObject = renderer.renderObject
  let jobs: Promise<unknown>[] = []
  const pending = new Set<Promise<void>>()
  let failure: { error: unknown } | undefined
  const checkFailure = (): void => { if (failure) throw failure.error }
  let deferred = false
  const limit = Math.max(1, pipelineBudget)
  let count = 0
  let stable = 0
  backend.createRenderPipeline = function(object, promises) {
    if (promises != null) {
      original.call(this, object, promises)
      return
    }
    const created: Promise<unknown>[] = []
    original.call(this, object, created)
    jobs.push(...created)
    for (const job of created) {
      const tracked = job.then(
        () => { pending.delete(tracked) },
        error => { pending.delete(tracked); failure ??= { error } },
      )
      pending.add(tracked)
    }
  }
  if (Number.isFinite(pipelineBudget)) {
    // Async GPU compilation does not make TSL generation asynchronous. Stop
    // entering objects when either the frame or outstanding-work budget is
    // full. Refill individual slots as jobs finish instead of waiting for the
    // slowest job in a batch. Actual pass/shadow overrides remain untouched.
    renderer.renderObject = function(...args) {
      if (jobs.length >= limit || pending.size >= limit) { deferred = true; return }
      originalRenderObject.apply(this, args)
    }
  }
  try {
    for (;;) {
      await yieldWarmWork()
      checkFailure()
      jobs = []
      deferred = false
      await draw()
      checkFailure()
      count += jobs.length
      if (jobs.length === 0 && pending.size === 0 && !deferred) {
        // A quiet frame can precede a delayed avatar/water state update.
        // Match the reveal's settling window instead of releasing after one.
        if (++stable >= STABLE_FRAMES) return count
        continue
      }
      stable = 0
      // A slow shader keeps one slot, not the entire queue. If no new work
      // was discovered, wait for progress instead of redrawing uselessly.
      if (pending.size > 0) {
        if (!Number.isFinite(limit)) await Promise.all(pending)
        else if (pending.size >= limit || jobs.length === 0) await Promise.race(pending)
      }
      checkFailure()
    }
  } finally {
    // A render exception must not leave a background compile unobserved.
    await Promise.allSettled(pending)
    backend.createRenderPipeline = original
    if (Number.isFinite(pipelineBudget)) renderer.renderObject = originalRenderObject
  }
}
