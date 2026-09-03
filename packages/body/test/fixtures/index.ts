import { neutralInput, box, defineEntity, type EntityDef, type Registry, type SpawnParams } from '@schizo/engine'
import { DEFAULT_PAWN_TUNING, pawnEntity } from '../../src/index'
import { gear } from './gear'
import { deagle } from './weapons/deagle'
import { rifle } from './weapons/rifle'

/**
 * Test world for the pawn machinery suites: the pawn itself (registered as
 * 'player' — the name the relocated fy suites spawn) plus verbatim copies of
 * the fy content defs those suites' scenarios were authored against (ground/
 * crate from the engine's frozen fixtures; hat/backpack/deagle/rifle from fy
 * gear.ts + weapons/, minus their render-only rig blocks — M1 split).
 */

const num = (params: SpawnParams, key: string, dflt: number): number =>
  typeof params[key] === 'number' ? (params[key] as number) : dflt

export const ground = defineEntity({
  parts: {
    slab: {
      geometry: box(512, 2, 512),
      pos: [0, -1, 0],
      fixed: true,
      friction: 0.8,
      restitution: 0, // the engine default (0.1) averages into every wheel contact as bounce
      color: 0x4a5548,
    },
  },
})

export const crate = defineEntity({
  parts: (params) => ({
    body: {
      geometry: box(num(params, 'size', 0.7), num(params, 'size', 0.7), num(params, 'size', 0.7)),
      density: 58, // ~20 kg at the 0.7 m default — a packed shipping crate; carryable, with heft
      friction: 0.7,
      color: num(params, 'color', 0xc8975a),
    },
  }),
})

/** A wide fixed slab to crash ONTO — the roof/dock case. The get-up's hoist
 *  assist is ground-RELATIVE (it probes for the floor under the pelvis), and
 *  an earlier version targeted absolute world y and simply never rose on
 *  anything above y 0. Every other fixture puts the floor at 0, so this is
 *  the only way to test that. */
export const platform = defineEntity({
  parts: {
    slab: { geometry: box(6, 0.5, 6), fixed: true, friction: 0.8, restitution: 0, color: 0x5a6a72 },
  },
})

/**
 * Press the stick while lying SETTLED, neutral otherwise. Getting up is a
 * player DECISION now (behaviors.ts: a possessed body rests until intent), so
 * every harness that expects a knocked-down pawn to stand must ask — exactly
 * one tick-loop line: `riseIntent(world, st)`. Released outside SETTLED so
 * the pawn does not walk off through the assertions after it stands.
 */
export const riseIntent = (
  world: { setInput(c: number, f: ReturnType<typeof neutralInput>): void },
  st: { doll: { mode: number; bh: { phase: number } } },
  client = 1,
): void => {
  const inp = neutralInput()
  if (st.doll.mode === 1 && st.doll.bh.phase === 2) inp.move = [0, 0, -1]
  world.setInput(client, inp)
}

/** The stage-harness twin of `riseIntent`: wraps a scenario so its input
 *  presses the stick while the pawn lies SETTLED. `getSt` is a late-bound
 *  getter because the state only exists after buildStage returns. */
export const withRiseIntent = <S extends { input(t: number): { move: [number, number, number] } }>(
  sc: S,
  getSt: () => { doll: { mode: number; bh: { phase: number } } } | null,
): S => ({
  ...sc,
  input: (t: number) => {
    const f = { ...sc.input(t) }
    const st = getSt()
    if (st && st.doll.mode === 1 && st.doll.bh.phase === 2) f.move = [0, 0, -1]
    return f
  },
})

/**
 * THE BENCH — a fixed block with one seat, and nothing else.
 *
 * The seat contract belongs to the body package, not to any vehicle: a body
 * that ragdolls must let go of whatever it was riding, and the truck and the
 * wheelchair are only the two things in one game that happen to have seats.
 * `ejectImpulse` is set so the same fixture covers the hit shelf.
 */
export const bench = defineEntity({
  parts: {
    slab: { geometry: box(1.2, 0.5, 1.2), pos: [0, 0.25, 0], fixed: true, color: 0x6a6f75 },
  },
  seats: {
    rider: { part: 'slab', mount: [0, 0.6, 0], exit: [1.4, 0.7, 0], riderHalf: 0.875, drives: true, ejectImpulse: 65 },
  },
})

/** …and its twin with no eject shelf at all — a closed cab, which must keep
 *  its rider through any hit short of death. */
export const cab = defineEntity({
  parts: {
    slab: { geometry: box(1.2, 0.5, 1.2), pos: [0, 0.25, 0], fixed: true, color: 0x6a6f75 },
  },
  seats: {
    rider: { part: 'slab', mount: [0, 0.6, 0], exit: [1.4, 0.7, 0], riderHalf: 0.875, drives: true },
  },
})

export const entities: Record<string, EntityDef> = {
  // The fixtures pin the FULL pawn (wield + gear), so gear.test etc. keep the
  // weapon machinery covered even though it's now opt-in.
  player: pawnEntity(DEFAULT_PAWN_TUNING, { wield: true }),
  ground,
  crate,
  platform,
  bench,
  cab,
  ...gear,
  deagle,
  rifle,
}

export function registerAll(registry: Registry): void {
  for (const [name, def] of Object.entries(entities)) registry.register(name, def)
}
