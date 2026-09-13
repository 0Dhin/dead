interface PipelineBackend {
  createRenderPipeline(object: unknown, promises: Promise<unknown>[] | null): void
}

/** Keep first-use effects off the synchronous driver compile path after
 * startup. Three skips a pending draw until its cached pipeline is ready.
 * Preparation can still supply its own queue and await the whole batch. */
export function useAsyncPipelines(backend: PipelineBackend): void {
  const create = backend.createRenderPipeline
  backend.createRenderPipeline = function(object, promises) {
    if (promises != null) {
      create.call(this, object, promises)
      return
    }
    const pending: Promise<unknown>[] = []
    create.call(this, object, pending)
    void Promise.all(pending).catch(error => {
      console.warn('[schizo] first-use graphics pipeline failed:', error)
    })
  }
}
