import * as THREE from 'three'
import { readPipelineCounts } from '../hitch'
import type { ScenePass, View } from './view'
import { warmBatches, yieldWarmWork } from './warm-batches'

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
 * So the warm binds the pass's own target and MRT first (and does it itself,
 * for the reason two sections down), which is exactly the context the frame
 * renders in.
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
 * ── WHY THE BINDING IS HELD HERE AND NOT INSIDE `PassNode` ──
 *
 * `PassNode.compileAsync` binds the pass's target and MRT, `await`s the whole
 * compile, and restores after — so for the length of the compile the RENDERER
 * globally has two colour attachments bound. Anything that draws in that
 * window builds its pipeline against them, and the post chain's own output
 * quad writes ONE colour: WebGPU rejects the pipeline ("Color target has no
 * corresponding fragment stage output"), the command buffer that references it
 * is invalid, and the frame is dropped — a BLACK frame, for as long as the
 * state is wrong.
 *
 * Nothing draws during a warm, by design (`createApp` holds the frame). But
 * the warm is BOUNDED, and a watchdog that gives up while `compileAsync` is
 * still awaiting used to release the frame into exactly that state: measured
 * as ~20 consecutive black frames after "warm timed out", with the GPU fault
 * counter reading 2 (ADR 0125).
 *
 * So the bind lives here, beside the release, and {@link releaseWarmBinding}
 * puts it back for a caller that has stopped waiting. The warm is serialized
 * by its caller, so there is at most one binding at a time.
 *
 * A stall stops further batches (ADR 0128); it does not cancel three's active
 * queue. That batch must settle before its attachments can be released.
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

/**
 * How long the compile may create NOTHING before the warm gives up on it, ms.
 *
 * Not a budget: a compile that is producing pipelines is allowed to take as
 * long as it takes, because the picture is held for it either way and cutting
 * it off corrupts what is left (see the header). Eight seconds is far longer
 * than the gap between two pipelines on any adapter that is working, and far
 * shorter than a player's patience with a loading screen that will never end.
 */
export const WARM_STALL_MS = 8_000
/** …and the fallback when there is no count to watch (a three upgrade that
 *  renames `_pipelines`). A plain deadline, generous because it is bounding a
 *  whole compile rather than a gap in one, and the alternative is a session
 *  that never gets its picture back. */
export const WARM_BLIND_MS = 60_000
/** How often the stall test looks. `setTimeout` still fires in a background
 *  tab, which `requestAnimationFrame` does not — the guard has to work in
 *  exactly the case rAF cannot report. It is THROTTLED there, to about once a
 *  minute, which is why the window below is measured on the clock rather than
 *  counted in polls. */
const WARM_POLL_MS = 1_000

/** What the renderer had bound before the warm took it. Module state because
 *  the warm is serialized on one promise chain (`createApp`), so at most one
 *  binding is ever held — and the watchdog that releases it lives in a
 *  different call stack than the one that took it. */
let held: { view: View; target: THREE.RenderTarget | null; mrt: unknown } | null = null

/**
 * Put the renderer's colour attachments back, for a caller that has given up
 * waiting on {@link warmScene} while its compile is still running.
 *
 * Idempotent, and a no-op when no warm holds a binding. Not calling it is the
 * black frame described in the header: the post chain's output quad cannot be
 * built against the scene pass's MRT.
 */
export function releaseWarmBinding(): void {
  if (held === null) return
  const { view, target, mrt } = held
  held = null
  view.renderer.setRenderTarget(target)
  view.renderer.setMRT(mrt as Parameters<View['renderer']['setMRT']>[0])
}

/** Objects whose flags the warm moves, and what they were. */
interface Restore {
  o: THREE.Object3D
  visible: boolean
  culled: boolean
}

/**
 * A SECOND VIEW OF THE SCENE that the frame renders and the scene pass is not
 * (ADR 0126's addendum).
 *
 * The warm binds the scene pass's target because a pipeline's cache key holds
 * the target's formats and sample count — so a pass that draws the same scene
 * into a DIFFERENT target needs its own compile, and the water's planar
 * reflector is exactly that: on the tier that has it, the whole reflect layer
 * is rendered a second time, from a virtual camera, into the reflector's own
 * half-float target. Nothing warmed it, so those pipelines compiled on the
 * frame the water first came into view — which is the "hitch when the water
 * appears, and the draw calls jump a couple of hundred" report. The jump is
 * the second submission and is by design; the stall was the compile.
 *
 * Declared by CONTENT and warmed by the framework, because which second views
 * a world has is the world's business — the framework must not learn what
 * water is (ADR 0016). `Environment.warmViews` is the seam.
 */
export interface WarmView {
  /** For the log line, so a slow warm can be attributed. */
  name: string
  /** The camera this pass renders from. Its position need not be meaningful:
   *  the warm forces visibility and culling off, so what matters is only that
   *  the pipelines are keyed the same way the frame will key them. */
  camera: THREE.Camera
  /** The target it renders into — the other half of the cache key. A target
   *  still at 0×0 is skipped rather than bound: content sizes its own targets,
   *  and binding an unsized one is a GPU error, not a warm. */
  target: THREE.RenderTarget
}

export interface WarmResult {
  /** The extra views compiled beside the scene pass, by name. */
  views: string[]
  /** Objects the compile walked. */
  objects: number
  /** Pipelines that did not exist before it — the number this exists to make
   *  zero on every later frame. */
  pipelines: number
  ms: number
}

/**
 * Wait for the compile, giving up only once it has stopped making progress.
 *
 * Throws on a stall, which is how the caller learns that the warm did not
 * finish — {@link warmScene}'s own `finally` puts the renderer back either
 * way, and `createApp` turns the throw into one line and a session that
 * compiles on first draw, which is what the game did before any of this.
 */
async function untilStalled(view: View, done: Promise<void>): Promise<void> {
  let settled = false
  const finish = done.then(
    () => {
      settled = true
    },
    (err) => {
      settled = true
      throw err
    },
  )
  const counts = { pipelines: 0, programs: 0 }
  readPipelineCounts(view.renderer, counts)
  let last = counts.pipelines
  // WHEN the last pipeline appeared, not how many times we have looked: a
  // background tab throttles `setTimeout` to about once a minute, and counting
  // polls would make an eight-second window an eight-minute one there.
  let since = performance.now()
  // A count of -1 is "this three build renamed the field" (`readPipelineCounts`
  // never throws). There is no progress to test then — and no deadline behind
  // us either, because the caller stands its own down before the compile
  // starts — so the fallback is a plain deadline. Long enough that it is not a
  // budget, short enough that a renamed field is a slow load rather than a
  // session with no picture in it.
  const blind = last < 0
  while (!settled) {
    await Promise.race([
      finish,
      new Promise<void>((r) => setTimeout(r, WARM_POLL_MS)),
    ])
    if (settled) break
    if (blind) {
      if (performance.now() - since >= WARM_BLIND_MS) {
        throw new Error(`warm gave up after ${WARM_BLIND_MS} ms — no pipeline count to watch on this three build`)
      }
      continue
    }
    readPipelineCounts(view.renderer, counts)
    if (counts.pipelines !== last) {
      last = counts.pipelines
      since = performance.now()
    } else if (performance.now() - since >= WARM_STALL_MS) {
      throw new Error(`warm stalled — no pipeline in ${WARM_STALL_MS} ms, giving up on the rest`)
    }
  }
  return finish
}

/**
 * Compile the whole scene through the real scene pass. Resolves when the GPU
 * has the pipelines; the caller is expected to have suppressed drawing, since
 * the pass's render target is bound for the duration.
 */
export async function warmScene(view: View, extra: readonly WarmView[] = []): Promise<WarmResult> {
  const t0 = performance.now()
  const counts = { pipelines: 0, programs: 0 }
  readPipelineCounts(view.renderer, counts)
  const before = counts.pipelines
  const renderer = view.renderer
  const pass = view.scenePass
  const batches = warmBatches(view.scene)
  const warmed: string[] = []
  let objects = 0
  held = { view, target: renderer.getRenderTarget(), mrt: renderer.getMRT() }

  /**
   * ONE view, start to finish, and it MUST finish before the next one starts.
   *
   * That sequencing is not tidiness, it is the whole correctness of warming
   * more than one target. `compileAsync` projects synchronously and then
   * creates pipelines from a queue that drains across awaits — while the
   * renderer's bound target and MRT go on being read. Starting a second view's
   * compile while the first is in flight therefore builds the FIRST view's
   * remaining pipelines against the SECOND view's attachments: a fragment
   * shader with one output against the scene pass's two-target framebuffer
   * ("Color target has no corresponding fragment stage output ... validating
   * targets[1]"), and a single-sampled depth binding against an MSAA depth
   * texture. Every pipeline in the warm then fails, the count never moves, and
   * the stall watchdog gives up on a warm that compiled nothing. Which is
   * exactly what shipping the first cut of this did.
   *
   * The stall watchdog is therefore PER VIEW: each gets its own
   * `WARM_STALL_MS` of patience, so a world with two views can wait twice as
   * long before giving up. That is the right shape — a stall means nothing is
   * compiling, and the view that has not started yet cannot be blamed for the
   * one that hung — and a stall still throws out of here, so the rest are
   * skipped and the attachments come back through the outer `finally`.
   */
  type Mrt = ReturnType<ScenePass['getMRT']> | null
  const compileOne = async (target: THREE.RenderTarget | null, mrt: Mrt, camera: THREE.Camera): Promise<void> => {
    for (let index = 0; index < batches.length; index++) {
      if (index > 0) await yieldWarmWork()
      // Restore visibility synchronously, before any compile awaits.
      const restore: Restore[] = []
      view.scene.traverse((o) => {
        restore.push({ o, visible: o.visible, culled: o.frustumCulled })
        o.visible = true
        o.frustumCulled = false
      })
      objects = Math.max(objects, restore.length)
      let done: Promise<void>
      try {
        renderer.setRenderTarget(target)
        renderer.setMRT(mrt)
        done = renderer.compileAsync(batches[index]!, camera, view.scene)
      } finally {
        for (const r of restore) {
          r.o.visible = r.visible
          r.o.frustumCulled = r.culled
        }
      }
      try {
        await untilStalled(view, done)
      } catch (error) {
        // Timing out does not cancel three's async queue. Keep its attachments
        // alive until this batch settles, then skip the remaining batches.
        console.warn('[schizo] warm stopped scheduling; waiting for the active batch to release its target', error)
        await done.catch(() => {})
        throw error
      }
    }
  }

  // The OUTER `finally` is the one that matters: every path out of here — a
  // throw from the bind itself, a rejected compile, a stall — has to hand the
  // attachments back, or the frame that resumes is the black one.
  try {
    // A freshly replaced PassNode starts at 1x1. Size and allocate its real
    // attachments before compiling; a resize later would dispose those held
    // by an in-flight compile. These are the renderer's public APIs.
    const size = renderer.getDrawingBufferSize(new THREE.Vector2())
    pass.setSize(size.x, size.y)
    renderer.initRenderTarget(pass.renderTarget)
    // The bind is this module's rather than `PassNode.compileAsync`'s (see the
    // header): the same two lines, but with a release a watchdog can reach.
    await compileOne(pass.renderTarget, pass.getMRT(), view.camera)
    for (const w of extra) {
      // An unsized target means content has not built it yet — skip rather
      // than bind, or the warm is the thing that throws.
      if (w.target.width === 0 || w.target.height === 0) continue
      await compileOne(w.target, null, w.camera)
      warmed.push(w.name)
    }
  } finally {
    releaseWarmBinding()
  }
  readPipelineCounts(view.renderer, counts)
  const after = counts.pipelines
  return {
    views: warmed,
    objects,
    // -1 in, -1 out: an unreadable count must not read as "nothing compiled".
    pipelines: before < 0 || after < 0 ? -1 : after - before,
    ms: performance.now() - t0,
  }
}
