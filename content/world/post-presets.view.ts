import { RenderPipeline } from 'three/webgpu'
import type { View } from '@schizo/client'
import { applyPost } from './post.view'
import type { EffectState } from './effect-state.view'

type Inputs = Parameters<typeof applyPost>
interface Preset {
  key: string
  pass: View['scenePass']
  pipeline: RenderPipeline
  fog: View['scene']['fogNode']
  effects: EffectState[]
  resources: { dispose(): void }[]
}

/** Two complete graphs, including their pipeline materials, rather than a
 * growing collection of detached targets. The active graph is never evicted.
 * Effect dials remain shared and live while inactive compute is detached. */
export function makePostPresets(
  view: View, uniforms: Inputs[2], mist: Inputs[3],
  vol: Inputs[4], rays: Inputs[5], frox: Inputs[6],
): { apply(q: Inputs[1]): boolean; dispose(): void } {
  const entries = new Map<string, Preset>()
  let active: Preset | undefined
  const stash = (): EffectState[] => [vol?.stash(), rays?.stash(), frox?.stash()]
    .filter((effect): effect is EffectState => effect !== undefined)
  const release = (entry: Preset): void => {
    for (const effect of entry.effects) effect.dispose()
    for (const resource of entry.resources) resource.dispose()
    entry.pipeline.dispose()
  }
  return {
    apply(q): boolean {
      const key = JSON.stringify(q)
      if (active?.key === key) return true
      const previous = active
      if (previous) previous.effects = stash()
      const cached = entries.get(key)
      if (cached) {
        for (const effect of cached.effects) effect.restore()
        cached.effects = []
        view.scenePass = cached.pass
        view.post = cached.pipeline
        view.scene.fogNode = cached.fog
        active = cached
        entries.delete(key)
        entries.set(key, cached)
        console.log('[schizo] graphics graph reused')
        return true
      }
      const oldPass = view.scenePass
      const oldPipeline = view.post
      const resources: Preset['resources'] = []
      const pipeline = new RenderPipeline(view.renderer)
      view.post = pipeline
      try {
        applyPost(view, q, uniforms, mist, vol, rays, frox, resources)
      } catch (error) {
        for (const effect of stash()) effect.dispose()
        for (const resource of resources) resource.dispose()
        pipeline.dispose()
        view.scenePass = oldPass
        view.post = oldPipeline
        if (previous) {
          for (const effect of previous.effects) effect.restore()
          previous.effects = []
          view.scene.fogNode = previous.fog
        }
        throw error
      }
      if (!previous) { oldPass.dispose(); oldPipeline.dispose() }
      active = { key, pass: view.scenePass, pipeline, fog: view.scene.fogNode, resources, effects: [] }
      entries.set(key, active)
      if (entries.size > 2) {
        const oldest = entries.values().next().value!
        entries.delete(oldest.key)
        release(oldest)
      }
      console.log('[schizo] graphics graph prepared')
      return false
    },
    dispose(): void {
      if (active) active.effects = stash()
      for (const entry of entries.values()) release(entry)
      entries.clear()
      active = undefined
    },
  }
}
