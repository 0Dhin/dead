import { buildStage, SCENARIOS, type Scenario, type Stage } from '@schizo/stage'
import * as THREE from 'three'
import { studioPack } from './scene'

/**
 * Play / pause / step / scrub, over the stage's reset-and-replay scrub model.
 *
 * Seeking to tick t is reset + replay of 0..t. That is why a scenario's
 * `input` and `at` must be pure in `t`, and it is what makes dragging the
 * timeline backwards show exactly the frame you saw on the way forward.
 *
 * Used by the ANIM editor alone. It was written expecting the model editor to
 * share it; that tool turned out to have no timeline at all and boots its own
 * one-entity world instead (`model/bench.ts`), which is the better answer —
 * a scenario is the wrong unit for looking at a thing at rest.
 */
export class Transport {
  stage: Stage | null = null
  scenario: Scenario = SCENARIOS[0]
  tick = 0
  playing = true
  speed = 1
  looping = true
  /**
   * Inclusive loop range. `loopOut === 0` means the scenario's last tick.
   * `[` / `]` in the anim tool set these; wrap seeks to `loopIn` rather than 0.
   */
  loopIn = 0
  loopOut = 0
  /**
   * A constant-edit (or overlay write) made the current tick's pin stale.
   * The next seek, even to the same tick, must reset-and-replay so the sim
   * pin matches the bag. Incremental forward is refused while this is set.
   */
  dirty = false
  private acc = 0
  /** Seek is async (reset + replay) and RE-ENTRANT if you let it be. Two
   *  overlapping calls both run `stage.reset()`, which disposes the same wasm
   *  world twice and takes the tab down with
   *  `TypeError: Cannot read properties of undefined (reading 'free')`.
   *  Found the moment the key editor started seeking on every keystroke while
   *  the frame loop was also seeking on a wrap.
   *
   *  So seeks are SERIALISED, and a request arriving mid-replay replaces any
   *  other queued one.
   *
   *  It does NOT make a drag cheap, and an earlier version of this comment
   *  claimed it did. The queue only absorbs a request that arrives while a
   *  replay is genuinely in flight, and a replay finishes inside its own
   *  microtask drain — so a drag pays one full reset-and-replay per pointer
   *  event. `chrome.ts`'s `timeline` explains why that is left alone. */
  private seeking = false
  private queued: number | null = null
  /**
   * Loads serialise too, and for a worse reason than seeks do.
   *
   * `seek` was guarded from the day the key editor started seeking on every
   * keystroke; `load` never was, because until the chrome rewrite the only way
   * to fire one was the picker, and a human cannot pick twice in a microtask.
   * Arrow-key subject stepping and a filter that adopts a fallback are two new
   * call sites that can.
   *
   * The window that matters is BOOT: the chrome mounts and binds keys before
   * the first `load` resolves, and that first one does the real wasm fetch. So
   * a reload followed immediately by ↓ — or by a keystroke in the filter — put
   * two builds in flight. Both read `this.stage` before either assigned it: if
   * it was set, both dispose the same wasm world (the `free()` crash this
   * class already documents); if it was null, both build, and the scene keeps
   * TWO stages with only the last one tracked — a second ragdoll drawn over
   * the first, its Rapier world never freed.
   */
  private loading = false
  /**
   * Bind VRM skins, as the game does.
   *
   * A REBUILD, not a per-frame flag: `AvatarSync` is constructed with the
   * stage and binds at spawn, so flipping this reloads the scenario. Worth the
   * reload — the studio drawing boxes while the game draws avatars is the
   * single biggest gap between what this tool shows and what ships, and every
   * judgement made here inherits it.
   */
  avatars = false

  /**
   * Called after every stepped or REPLAYED tick. Anything the editor wants to
   * stay true across a scrub hangs off this, because a seek is reset-and-
   * replay: the stage is rebuilt, so per-instance render flags set from
   * outside (the first-person pawn hide) are dropped on the way past.
   */
  onStep?: () => void

  constructor(private scene: THREE.Scene, private onLoad?: (s: Scenario) => void) {}

  async load(name: string): Promise<void> {
    const next = SCENARIOS.find((s) => s.name === name)
    if (!next) return
    // Never dispose a stage that a seek is still replaying into, and never
    // start a second build while one is in flight — see `loading`.
    while (this.seeking || this.loading) await new Promise((r) => setTimeout(r, 0))
    // No "already loaded, skip it" shortcut here: reloading the SAME scenario
    // is exactly what the avatars toggle does to rebuild with skins bound, so
    // an identity check would silently make that button do nothing.
    this.loading = true
    try {
      this.stage?.dispose()
      // Null it across the await. `dispose()` frees the wasm world but leaves
      // the field set, so every `if (!this.stage)` guard in this file would
      // wave a freed stage through — `advance` would step it, `seek` would
      // reset it. Nothing yields inside `buildStage` today, so that window
      // holds no frame; it is one lazy import away from not holding.
      this.stage = null
      this.scenario = next
      this.tick = 0
      this.acc = 0
      this.dirty = false
      this.loopIn = 0
      this.loopOut = 0
      // `models: true` always. The tool exists to show what the GAME draws, and
      // a `ViewDef.model` weapon drew as its raw collider box without a
      // `ModelSync` — `hideParts: 'all'` is applied by the sync when the GLB
      // lands, so with no sync it never lands and never hides. That is why
      // `combat-pistol` had never been looked at: not an oversight about the
      // weapon, the tool could not show it.
      // `speedLines: true` for the same reason as `models`: the tool exists to
      // show what the GAME draws, and the marks a fast body leaves are drawn
      // by the game. It composes with the scrub at no cost — a stroke is a
      // stamp on the system's own clock and a seek is reset-and-replay, so
      // tick t shows exactly the marks alive at t (ADR 0115). The editor is
      // responsible for keeping `stage.camPos` fed.
      this.stage = await buildStage(next, this.scene, studioPack(), {
        avatars: this.avatars,
        models: true,
        speedLines: true,
      })
    } finally {
      this.loading = false
    }
    this.onLoad?.(next)
  }

  async seek(t: number): Promise<void> {
    if (!this.stage) return
    const want = Math.max(0, Math.min(this.scenario.ticks, t))
    if (this.seeking) {
      this.queued = want
      return
    }
    this.seeking = true
    try {
      let next: number | null = want
      while (next !== null) {
        const target = next
        this.queued = null
        const replay = this.dirty || target < this.tick || this.stage.tick < 0
        this.dirty = false
        if (!replay && target === this.tick) {
          // Already there, and the pin is live. A no-op seek used to rebuild
          // the whole world, which is what made a slider at tick 800 hitch.
          next = this.queued
          continue
        }
        await this.stage.stepTo(target, () => this.onStep?.(), { from: replay ? 'reset' : 'here' })
        this.tick = target
        next = this.queued
      }
    } finally {
      this.seeking = false
      this.queued = null
    }
  }

  stepOne(): void {
    if (this.stage && this.tick < this.scenario.ticks) {
      this.stage.stepOne(++this.tick)
      this.onStep?.()
    }
  }

  /**
   * True while a load or a seek is rebuilding the world.
   *
   * Anything that READS the world from outside a tick has to check this. A
   * reset disposes the wasm world and boots a new one across an await, so for
   * that window `stage.world` is a freed handle that still looks like an
   * object — and a caller that touches it takes the tab down with
   * `Cannot read properties of undefined`. That is exactly what the studio's
   * new per-frame `draw` did the first time it existed: it raycast into a
   * world that had just been freed, the exception killed the rAF chain, and
   * the tool sat there with a stale readout looking merely frozen.
   */
  get busy(): boolean {
    return this.seeking || this.loading
  }

  /**
   * How far PAST the last stepped tick the wall clock has reached, 0…1 — the
   * interpolation alpha a rendered frame should draw at.
   *
   * This is the standard fixed-timestep remainder, so a drawn frame lands
   * between the last two ticks rather than snapping to whichever one most
   * recently happened. It costs up to one tick (16.7 ms) of display lag and
   * buys smooth motion, which is the same trade the game's own loop makes.
   *
   * 1 while PAUSED, deliberately: a paused studio is being used to inspect an
   * exact tick, and a blend between two of them is a pose the sim never
   * produced. Stepping with ◀ / ▶| therefore always lands on the real thing.
   */
  get alpha(): number {
    return this.playing ? this.acc : 1
  }

  /** Advance by wall-clock dt. Returns true if the timeline wrapped. */
  advance(dt: number): boolean {
    if (!this.playing || !this.stage) return false
    // A seek is rebuilding the world. Stepping into a freed handle is the
    // loop-wrap race PLAN.md names: `seek(0)` is in flight and this method
    // keeps calling `stepOne`. Refuse until the seek finishes.
    if (this.busy) return false
    this.acc += dt * 60 * this.speed
    const end = this.loopOut > this.loopIn ? this.loopOut : this.scenario.ticks
    while (this.acc >= 1) {
      this.acc -= 1
      if (this.tick >= end) {
        if (!this.looping) {
          this.playing = false
          return false
        }
        void this.seek(this.loopIn)
        return true
      }
      this.stage.stepOne(++this.tick)
      this.onStep?.()
    }
    return false
  }
}

/**
 * The order the scenario groups are listed in. Shared so every editor lists
 * them the same.
 *
 * This used to sit beside a `fillScenarioSelect` that built the `<select>`
 * too. `chrome.ts`'s `pick` owns building grouped lists now — for both tools,
 * which is the point — so what is left here is the part that is genuinely
 * about scenarios rather than about DOM: the order.
 */
export const GROUPS = ['Ground', 'Air', 'Climb', 'Rides', 'Gear', 'Actions', 'Knockdown', 'Creatures'] as const
