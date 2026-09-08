import * as THREE from 'three'
import { readPipelineCounts } from '../hitch'
import type { View } from './view'

/**
 * THE WARM — compile every pipeline the scene can need, before anyone is
 * playing (ADR 0124).
 *
 * three's WebGPU renderer creates a render pipeline SYNCHRONOUSLY the first
 * time a material is drawn (`WebGPUPipelineUtils`: the async path exists only
 * inside `compileAsync`). So the first zombie of a variant, the first muzzle
 * flash, the first blood, the first headlight, the first sheet of water are
 * each a main-thread stall on the frame they appear — the "it drops and comes
 * back" report, with the sim's catch-up as the tail. `lamps.ts` has warmed its
 * own beams since ADR 0011 for exactly this reason; this is the general case.
 *
 * ── WHY IT GOES THROUGH THE SCENE PASS ──
 *
 * `renderer.compileAsync(scene, camera)` compiles against whatever render
 * target is bound, and the game does not draw to one: it draws into the post
 * chain's `pass()` target, whose colour format, depth format and MSAA sample
 * count are all in the pipeline's cache key (`WebGPUBackend.getRenderCacheKey`).
 * Warming against the canvas would therefore compile a set of pipelines the
 * frame never uses — a warm that looks like it works and does nothing at all.
 * `PassNode.compileAsync` binds the pass's own target and MRT first, which is
 * exactly the context the frame renders in.
 *
 * ── WHY IT FORCES VISIBILITY ──
 *
 * The compile walks the scene the way a frame does (`_projectObject`), so it
 * skips what a frame would skip: anything `visible === false` (every FX pool at
 * rest — blood, casings, skids, emitter sprites) and anything outside the
 * camera's frustum (most of the map). Those are precisely the materials that
 * have not been compiled yet. So the walk is made to see everything, for the
 * length of the projection only.
 *
 * The restore is SYNCHRONOUS with the call, and that ordering is the whole
 * trick: `compileAsync` PROJECTS the scene — the only part that reads
 * `visible` and `frustumCulled` — before it awaits anything, so the flags are
 * back to normal before any frame could draw with them. (The pipelines
 * themselves are built in an awaited queue after that, which is why the caller
 * has to bound the wait.) Restoring in a `.then()` would leave the scene fully
 * visible for however long the compile takes, which is a frame of every hidden
 * particle in the game arriving at once.
 *
 * ── WHAT IT DOES NOT COVER, STATED PLAINLY ──
 *
 * The SHADOW pass has its own render target and its own depth-only materials,
 * so a caster's depth pipeline is not compiled here. It is a much smaller
 * compile than a lit one, and the one caster that appears mid-play already
 * handles itself (`lamps.ts`'s `BEAM_WARM_FRAMES`); the crowd never casts
 * (`avatar-crowd.ts`). Also not covered: a material that does not exist yet —
 * which is why the caller settles the world first and asks the crowd to build
 * its groups (`AvatarCrowd.prewarm`) before calling this.
 */

/** Objects whose flags the warm moves, and what they were. */
interface Restore {
  o: THREE.Object3D
  visible: boolean
  culled: boolean
}

export interface WarmResult {
  /** Objects the compile walked. */
  objects: number
  /** Pipelines that did not exist before it — the number this exists to make
   *  zero on every later frame. */
  pipelines: number
  ms: number
}

/**
 * Compile the whole scene through the real scene pass. Resolves when the GPU
 * has the pipelines; the caller is expected to have suppressed drawing, since
 * the pass's render target is bound for the duration.
 */
export async function warmScene(view: View): Promise<WarmResult> {
  const t0 = performance.now()
  const counts = { pipelines: 0, programs: 0 }
  readPipelineCounts(view.renderer, counts)
  const before = counts.pipelines
  const restore: Restore[] = []
  view.scene.traverse((o) => {
    // Every object, not only the drawable ones: an invisible GROUP stops the
    // walk at itself, so its children never reach the render list.
    restore.push({ o, visible: o.visible, culled: o.frustumCulled })
    o.visible = true
    o.frustumCulled = false
  })
  // Not awaited yet: the projection and the pipeline creation happen inside
  // this call, synchronously, and the flags have to go back before the next
  // frame — see the header. In a `finally`, because the state this leaves
  // behind if it throws is every hidden particle in the game drawn forever.
  let done: Promise<void> | null = null
  try {
    done = view.scenePass.compileAsync(view.renderer)
  } finally {
    for (const r of restore) {
      r.o.visible = r.visible
      r.o.frustumCulled = r.culled
    }
  }
  await done
  readPipelineCounts(view.renderer, counts)
  const after = counts.pipelines
  return {
    objects: restore.length,
    // -1 in, -1 out: an unreadable count must not read as "nothing compiled".
    pipelines: before < 0 || after < 0 ? -1 : after - before,
    ms: performance.now() - t0,
  }
}
