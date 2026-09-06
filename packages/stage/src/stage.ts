import * as THREE from 'three'
import { DT, LocalSequencer, PILOT_SEAT, Registry, SimWorld, gearOps, qIdent, seatEnterOps, unseatOps } from '@schizo/engine'
import { humanoidIdentity } from '@schizo/body/identity'
import { AvatarSync, ModelSync, PrimPools, RigRenderer, SpeedLines, type FirstPersonView } from '@schizo/client'
import type { Views } from '@schizo/client/def'
import type { Scenario } from './scenarios'

/**
 * The puppet stage: a REAL offline sim (same boot as `?offline` in app.ts)
 * plus the real rig/pools, driven by a scenario's input script. No netcode,
 * no HUD, no tools — and nothing here is imported by the game (the
 * editor-guard test enforces it).
 *
 * Scrub model (plan §4): `stepTo(t)` = reset + replay 0..t. A reset boots a
 * FRESH SimWorld through the same op sequence — `importState` is fresh-world
 * only (late-join baseline), and determinism makes re-running the ops
 * identical anyway: same seed + same ops → the same world, every time. The
 * rig replays deterministically too (golden test's replay case), with
 * Math.random pinned to a reseeded PRNG below. Old bodies are unhooked from
 * the pools explicitly — a discarded world never emits removal events.
 */

const CLIENT = 1
const RNG_SEED = 0x5eed

/** Editor-global: cosmetic jitter (blink, idle breaks) must scrub
 *  deterministically, so the studio owns Math.random. Reseeded per reset. */
const mulberry32 = (seed: number) => (): number => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
let rand = mulberry32(RNG_SEED)
Math.random = () => rand()

/**
 * Optional, and every field defaults to today's exact behaviour.
 *
 * That is a hard requirement rather than politeness: `buildStage` is driven by
 * six test suites including `golden-scenarios` and `golden-parity`, and the
 * goldens are byte-exact (G1-G2). Anything here that changed the op sequence
 * or the render pass for a caller that passes nothing would move them, and a
 * moved golden means the change is wrong rather than the golden.
 */
export interface StageOpts {
  /**
   * Bind VRM skins over the posed prim rig, as the game does.
   *
   * OFF by default and the default is the load-bearing part — the goldens read
   * prim bone transforms and `AvatarSync` must not be in that path. On, it is
   * the single biggest gap between what the studio shows and what ships: the
   * tool draws boxes while the game draws avatars, which taints every
   * animation judgement made here, clips or not.
   */
  avatars?: boolean
  /**
   * Draw `ViewDef.model` weapons — the skinned GLBs — as the game does.
   *
   * OFF by default for the same reason `avatars` is, and it had the same cost:
   * the stage never built a `ModelSync`, so a model-backed weapon drew as its
   * raw collider box. `hideParts: 'all'` is applied by the sync when the GLB
   * lands, and with no sync it never lands and never hides.
   *
   * That is why `combat-pistol` had never been looked at in the studio. It was
   * not an oversight about the weapon; the tool could not show it, and the one
   * thing the tool exists for is showing things.
   */
  models?: boolean
  /**
   * Draw `ViewDef.speedLines` — the marks a fast body leaves (ADR 0115).
   *
   * OFF by default, the third of these and for the same reason as the first
   * two: the goldens read bone transforms through a stage built with no opts,
   * and nothing that is not in that path may appear in it.
   *
   * On, it composes with the scrub for free. A stroke is a STAMP with a life
   * on the system's own clock, and a seek is reset-and-replay, so replaying to
   * tick t lays every mark in order and expires the ones that should be gone
   * — the frame shows exactly the marks alive at t, with no seek-aware code
   * anywhere. Set {@link Stage.camPos} or every ribbon faces the origin.
   */
  speedLines?: boolean
}

export interface Stage {
  /** Reassigned by reset() — always read through the stage, never capture. */
  world: SimWorld
  rig: RigRenderer
  pools: PrimPools
  pawnId: number
  /**
   * Last `stepOne` tick, or −1 after a reset. The studio uses this to seek
   * FORWARD without throwing the world away (ADR 0075).
   */
  tick: number
  /** The camera, when an editor has put it inside the pawn's head. Read on
   *  every step, so it survives the reset-and-replay a scrub does. */
  fp: FirstPersonView | null
  /**
   * Where the viewer is, for the systems that need it — today only the speed
   * lines, whose bursts spray in the SCREEN plane and whose range gate is a
   * distance. Read on every draw, like `fp`, so a scrub keeps it.
   *
   * Set by the editor that owns a camera; left at the origin the marks still
   * draw, they just radiate about the wrong axis.
   */
  camPos: THREE.Vector3
  /** Pixels per metre at one metre of depth — `bufferHeight / (2·tan(vfov/2))`.
   *  The stroke width's pixel floor reads it; 0 leaves the system's default. */
  camPx: number
  scenario: Scenario
  /** Advance one timeline tick (deterministic: fixed DT, alpha 1). */
  stepOne(t: number): void
  /**
   * Re-draw the CURRENT world at an interpolation alpha, without stepping it.
   *
   * `stepOne` renders at alpha 1 — exactly the tick, never a blend — because
   * that is what a golden needs to be byte-exact. A real-time viewer needs the
   * opposite: the game's own loop draws once per rendered FRAME at a
   * fractional alpha between the last two ticks, and anything that does not is
   * a staircase.
   *
   * That is what the studio was, and on a 120 Hz panel against a 60 Hz sim it
   * measured 59 of 120 drawn frames advancing zero ticks — half the frames
   * redrawing an identical pose. Invisible on an idle, obvious on a wallrun,
   * because the artifact scales with how fast the body crosses the screen.
   *
   * Pass `dt: 0` for a pure redraw. The rate estimators inside the rig are
   * guarded on `dt > 0`, so a zero-dt draw re-samples the pose and advances no
   * smoothing — which keeps the total dt each tick contributes at exactly DT
   * however many times a frame is drawn.
   */
  draw(alpha: number, dt: number): void
  /**
   * Jump the stage to timeline tick t.
   *
   * Default: reset + replay 0..t, which is what a backward seek and a
   * constant-edit re-seek need. Pass `{ from: 'here' }` to step forward from
   * `stage.tick` when t is ahead — the input script is pure in t, so the
   * worlds match (ADR 0075). `onTick` fires after every stepped tick.
   */
  stepTo(t: number, onTick?: (tick: number) => void, opts?: { from?: 'reset' | 'here' }): Promise<void>
  /** Back to timeline tick 0 (loop restarts ride this too). */
  reset(): Promise<void>
  /** Free the wasm-side world — the stage is dead after this (scenario switch). */
  dispose(): void
  /**
   * Re-run the SKIN pass without stepping the sim.
   *
   * Binding a VRM is asynchronous, and the stage only advances while an editor
   * is playing — so a scrub to a tick and then a pause is exactly the case
   * where a skin finishes loading with nothing left to bind it, and the body
   * stays a prim. Which is the moment somebody is most likely to be looking.
   *
   * Costs nothing when no skins are bound, and never touches the sim or the
   * rig, so a paused editor calling it every frame changes no pose.
   */
  refreshSkins(dt: number): void
}

/**
 * `pack` is the content the harness stages — a registry of defs and their
 * views — and it is REQUIRED. The stage does not pick.
 *
 * It used to default to the engine's frozen test fixtures, which is how a
 * package meant to be shared with a dev tool ended up importing two other
 * packages' `test/` directories. Every caller but one was already passing its
 * own registry anyway (the pawn package stages the LIVE pawn def against the
 * same scenarios, which is exactly what golden-parity compares), so the
 * default was serving a single test and coupling everything else.
 */
export async function buildStage(
  scenario: Scenario,
  scene: THREE.Scene,
  pack: { registry: Registry; views: Views },
  opts?: StageOpts,
): Promise<Stage> {
  const pools = new PrimPools(scene)
  const rig = new RigRenderer(pools, pack.views)
  // Constructed only when asked for. A caller that passes no opts gets the
  // same object graph it always did, which is what keeps the goldens still.
  // The caller ASKED for skins (`avatars: true`), so a per-client graphics
  // preference must not quietly answer "no" on its behalf — see
  // `AvatarSync.forceAvatars`. Studio-only: nothing in the game sets this.
  const avatars = opts?.avatars === true ? new AvatarSync(scene, pack.views, rig) : null
  if (avatars) avatars.forceAvatars = true
  const models = opts?.models === true ? new ModelSync(scene, pack.views, pools) : null
  const strokes = opts?.speedLines === true ? new SpeedLines(scene, pack.views) : null
  if (strokes) {
    // The same two shares `createApp` gives it, and `drawnBonePos` for the
    // same reason: a mark leaves the hand you can SEE, which under a VRM is
    // not the prim bone.
    strokes.bones = (id, bone, out) => rig.drawnBonePos(id, bone, out)
    strokes.beats = (id) => rig.beatsOf(id)
  }

  let pawnId = 0
  let seq = new LocalSequencer()
  const boot = async (): Promise<SimWorld> => {
    rand = mulberry32(RNG_SEED)
    const world = await SimWorld.create({ registry: pack.registry, seed: 7, localClient: CLIENT })
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const propIds = (scenario.props ?? []).map((p) => {
      // A prop the pack does not know is skipped, not fatal: the golden
      // harness runs the frozen pack, which carries no jetpack, through the
      // same flight scenarios the studio stages with one.
      if (!pack.registry.has(p.def)) return -1
      // Left UNDEFINED when a prop asks for neither, rather than passed as an
      // empty object: `{}` and absent are not the same argument to a def's
      // params, and every existing scenario spawns through this line.
      const params =
        p.size !== undefined || p.height !== undefined
          ? {
              ...(p.size !== undefined ? { size: p.size } : {}),
              ...(p.height !== undefined ? { morph: { height: p.height } } : {}),
            }
          : undefined
      return seq.spawn(p.def, p.pos, qIdent(), 0, params)
    })
    pawnId = seq.spawn('player', scenario.spawnPos ?? [0, 2.2, 0], qIdent(), CLIENT, {
      ...humanoidIdentity(CLIENT),
    })
    seq.submit({ t: 'possess', id: pawnId, client: CLIENT, seat: PILOT_SEAT })
    world.step(seq.drain())
    // Freeze AFTER the spawns exist — walls and obstacles must not be shoved.
    ;(scenario.props ?? []).forEach((p, i) => {
      if (p.freeze && propIds[i]! >= 0) seq.submit({ t: 'freeze', id: propIds[i]!, on: true })
    })
    // seatIn: boot the pawn straight into a named seat (same op triple the
    // mirror's E-flow would emit — deterministic, so backward scrub replays it).
    if (scenario.seatIn) {
      const target = propIds[scenario.seatIn.prop]
      const sd = world.entities.get(target)?.def.seats?.[scenario.seatIn.seat]
      if (sd) {
        for (const op of seatEnterOps({ pawnId, targetId: target, seat: scenario.seatIn.seat, client: CLIENT, drives: sd.drives === true })) seq.submit(op)
      }
    }
    // wearing: boot the pawn with props[prop] in a gear slot — the same op
    // the mirror's E-flow would emit, deterministic, so a backward scrub
    // replays it. The flight scenarios wear their jetpack this way.
    if (scenario.wearing) {
      const item = propIds[scenario.wearing.prop]!
      if (item >= 0 && world.validGear(pawnId, scenario.wearing.slot, item)) {
        for (const op of gearOps({ wearerId: pawnId, slot: scenario.wearing.slot, item })) seq.submit(op)
      }
    }
    world.step(seq.drain())
    // The offline mirror (same as ?offline in app.ts): seats, gear, claims
    // and rests all flow as ops through the local sequencer — without these
    // hooks a scenario can't sit in a truck or equip a weapon.
    const s = seq
    const pawn = pawnId
    world.reconfigure({
      onLocalTake: (id) => {
        const ent = world.entities.get(id)
        if (ent) s.submit({ t: 'claim', id, holder: CLIENT, seq: ent.authSeq + 1 })
      },
      onLocalRest: (id, parts) => {
        const ent = world.entities.get(id)
        if (ent) s.submit({ t: 'rest', id, seq: ent.authSeq, parts })
      },
      onLocalSeatRequest: (id, seat) => {
        const ent = world.entities.get(id)
        const sd = ent?.def.seats?.[seat]
        if (!ent || !sd) return
        if (ent.occupants[seat] !== undefined) return
        if (sd.drives && ent.possessedBy !== null) return
        for (const op of seatEnterOps({ pawnId: pawn, targetId: id, seat, client: CLIENT, drives: sd.drives === true })) s.submit(op)
      },
      onLocalUnseat: () => {
        for (const ent of world.entities.values()) {
          for (const [seatName, who] of Object.entries(ent.occupants)) {
            if (who !== CLIENT) continue
            const sd = ent.def.seats?.[seatName]
            for (const op of unseatOps({ pawnId: pawn, targetId: ent.id, seatName, client: CLIENT, drives: sd?.drives === true, despawnOnExit: sd?.despawnOnExit === true })) s.submit(op)
            return
          }
        }
      },
      onLocalGearRequest: (id, slot, item) => {
        if (world.validGear(id, slot, item)) for (const op of gearOps({ wearerId: id, slot, item })) s.submit(op)
      },
    })
    return world
  }

  const stage: Stage = {
    world: await boot(),
    fp: null,
    camPos: new THREE.Vector3(),
    camPx: 0,
    rig,
    pools,
    pawnId,
    tick: -1,
    scenario,
    stepOne(t) {
      scenario.at?.(stage.world, stage.pawnId, t)
      stage.world.setInput(CLIENT, scenario.input(t))
      stage.world.step(seq.drain()) // mirror hooks queue ops between ticks
      // alpha 1 and a fixed DT: exactly the tick, which is what a golden pins.
      stage.draw(1, DT)
      stage.tick = t
    },
    draw(alpha, dt) {
      rig.frame(stage.world, alpha, dt, undefined, stage.fp ?? undefined)
      // AFTER the rig, always: `AvatarSync` retargets the bone transforms the
      // rig has just written, so running it first would drape every skin over
      // the PREVIOUS tick's pose — a one-frame lag that reads as rubbery
      // limbs rather than as an ordering bug.
      avatars?.frame(stage.world, dt, stage.fp?.entity ?? null)
      // …and the skinned weapons, after the rig for the same reason: a wielded
      // model is glued to the palm the rig has just posed (ADR 0014), so it
      // must read this tick's hand rather than the last one's.
      models?.frame(stage.world, alpha, dt, rig, stage.fp ?? undefined)
      // Write the instance matrices too. Every user of this stage until the
      // studio read bone transforms and never looked at a pixel, so nothing
      // noticed the draw was frozen at spawn — including, memorably, the
      // hide that `rig.frame` had just requested for the pawn's capsule,
      // which is consulted HERE and nowhere else.
      pools.frame(alpha, stage.world.bodies.values(), dt)
      // LAST, after the rig and the retarget, exactly as `createApp` orders
      // it: a stroke leaves the drawn bone, so both halves of `drawnBonePos`
      // want to be this tick's.
      strokes?.frame(stage.world, dt, alpha, stage.camPos, stage.camPx)
    },
    async reset() {
      // The old world is abandoned, not stepped — unhook its render side by
      // hand, then FREE it: each Rapier world lives on the wasm heap, which
      // only grows, so an undisposed world per wrap/scrub crashes the tab
      // within minutes (this was the studio's "scrubbing crashes it" bug).
      for (const rec of stage.world.bodies.values()) pools.remove(rec)
      rig.reset()
      // …and the avatars with it. `rig.reset()` clears the render-side sets an
      // avatar owns but only writes at bind time, so a skin left bound across
      // a reset draws its prim body AND an un-driven VRM parked at the origin.
      avatars?.reset()
      // …and the marks, which are stamped in WORLD space and would otherwise
      // survive into a world that no longer has anything where they were laid.
      strokes?.reset()
      // Body ids restart with the world. A hide left standing would zero-scale
      // a new body that reused the id — forget the previous world's hides.
      pools.forgetWorld()
      stage.world.dispose()
      stage.world = await boot()
      stage.pawnId = pawnId
      stage.tick = -1
    },
    dispose() {
      for (const rec of stage.world.bodies.values()) pools.remove(rec)
      rig.reset()
      avatars?.reset()
      // DISPOSED, not reset: this one owns a mesh in the scene, and the scar
      // two lines down is exactly what a left-behind render object costs.
      strokes?.dispose()
      stage.world.dispose()
      // …and take the pool meshes out of the SCENE. A stage owns render
      // objects as well as a physics world, and only the world was being
      // freed: the studio switches scenario by disposing a stage and booting
      // the next one into the same scene, and the old stage's instanced
      // meshes stayed behind, frozen at their last frame, drawn over the top
      // of the new one.
      pools.dispose()
    },
    refreshSkins(dt) {
      avatars?.frame(stage.world, dt, stage.fp?.entity ?? null)
    },
    async stepTo(t, onTick, opts) {
      const want = Math.max(0, t)
      // Incremental forward: the scenario's input is pure in t, so stepping
      // from here is the same world a reset-and-replay would produce, at a
      // fraction of the cost. Goldens never call stepTo; they stepOne in a
      // loop, so this cannot move a digest.
      if (opts?.from === 'here' && stage.tick >= 0 && want > stage.tick) {
        for (let i = stage.tick + 1; i <= want; i++) {
          stage.stepOne(i)
          onTick?.(i)
        }
        return
      }
      await stage.reset()
      for (let i = 0; i <= want; i++) {
        stage.stepOne(i)
        onTick?.(i)
      }
      // After a full replay the cylinder pool's compiled pipeline is stale
      // (axe haft vanishes; docs/melee.md). Repair once the pool exists.
      pools.repairCelPipelines()
    },
  }
  return stage
}
