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
 * Shared, because every editor needs it. A model editor scrubbing a rig
 * through a scenario is the same transport as an animation editor scrubbing a
 * pose — building it twice is how the second editor ends up subtly different
 * from the first.
 */
export class Transport {
  stage: Stage | null = null
  scenario: Scenario = SCENARIOS[0]
  tick = 0
  playing = true
  speed = 1
  looping = true
  private acc = 0
  /** Seek is async (reset + replay) and RE-ENTRANT if you let it be. Two
   *  overlapping calls both run `stage.reset()`, which disposes the same wasm
   *  world twice and takes the tab down with
   *  `TypeError: Cannot read properties of undefined (reading 'free')`.
   *  Found the moment the key editor started seeking on every keystroke while
   *  the frame loop was also seeking on a wrap.
   *
   *  So seeks are serialised and COALESCED: a request that arrives mid-seek
   *  replaces any other queued one, because the only frame anybody wants is
   *  the latest. Dragging a slider fires dozens of these and should cost one
   *  replay, not dozens. */
  private seeking = false
  private queued: number | null = null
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
    // Never dispose a stage that a seek is still replaying into.
    while (this.seeking) await new Promise((r) => setTimeout(r, 0))
    this.stage?.dispose()
    this.scenario = next
    this.stage = await buildStage(next, this.scene, studioPack(), { avatars: this.avatars })
    this.tick = 0
    this.acc = 0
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
        this.tick = next
        this.queued = null
        await this.stage.stepTo(next, () => this.onStep?.())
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

  /** Advance by wall-clock dt. Returns true if the timeline wrapped. */
  advance(dt: number): boolean {
    if (!this.playing || !this.stage) return false
    this.acc += dt * 60 * this.speed
    while (this.acc >= 1) {
      this.acc -= 1
      if (this.tick >= this.scenario.ticks) {
        if (!this.looping) {
          this.playing = false
          return false
        }
        void this.seek(0)
        return true
      }
      this.stage.stepOne(++this.tick)
      this.onStep?.()
    }
    return false
  }
}

/** The scenario picker, grouped. Shared so every editor lists them the same. */
export const GROUPS = ['Ground', 'Air', 'Climb', 'Rides', 'Gear', 'Actions', 'Knockdown', 'Creatures'] as const

export function fillScenarioSelect(sel: HTMLSelectElement): void {
  for (const group of GROUPS) {
    const inGroup = SCENARIOS.filter((s) => s.group === group)
    if (inGroup.length === 0) continue
    const og = document.createElement('optgroup')
    og.label = group
    for (const s of inGroup) {
      const o = document.createElement('option')
      o.value = s.name
      o.textContent = s.name
      og.appendChild(o)
    }
    sel.appendChild(og)
  }
}
