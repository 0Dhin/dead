import { Group, type Object3D, type Scene } from 'three'

/** Bound each async compile queue, without reparenting objects or changing the
 * scene the renderer uses for lights and shader caches. ADR 0128. */
export function warmBatches(scene: Scene, limit = 8): Object3D[] {
  const roots: Object3D[] = []
  const visit = (o: Object3D): void => {
    if ('isMesh' in o || 'isLine' in o || 'isPoints' in o || 'isSprite' in o) {
      roots.push(o)
      return // Its drawable children belong to the same compile.
    }
    for (const child of o.children ?? []) visit(child)
  }
  visit(scene)
  if (roots.length <= limit) return [scene]
  scene.updateMatrixWorld()
  const batches: Object3D[] = []
  for (let i = 0; i < roots.length; i += limit) {
    const group = new Group()
    group.matrixWorldAutoUpdate = false
    // Deliberately not Group.add(): the real scene retains structural ownership.
    group.children = roots.slice(i, i + limit)
    batches.push(group)
  }
  return batches
}

/** Browser UI gets priority between batches; hidden tabs do no new work. */
export async function yieldWarmWork(): Promise<void> {
  if (typeof document !== 'undefined' && document.hidden) {
    await new Promise<void>((resolve) => {
      const visible = (): void => {
        if (document.hidden) return
        document.removeEventListener('visibilitychange', visible)
        resolve()
      }
      document.addEventListener('visibilitychange', visible)
      visible()
    })
  }
  const scheduler = (globalThis as typeof globalThis & {
    scheduler?: { postTask(fn: () => void, opts: { priority: 'background' }): Promise<void> }
  }).scheduler
  if (scheduler?.postTask) await scheduler.postTask(() => {}, { priority: 'background' })
  else await new Promise<void>((resolve) => setTimeout(resolve, 0))
}
