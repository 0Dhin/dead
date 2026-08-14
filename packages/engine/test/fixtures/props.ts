import { box, cylinder, defineEntity, sphere, type SpawnParams } from '@schizo/engine'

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

// Real-mass budget (schizo ADR 0016): pick the TARGET MASS of the default-size prop,
// derive density = mass / prim volume. Never use material density on a solid
// prim — real objects are hollow (a solid-oak 0.7 m cube would be 240 kg; the
// EMPTY CRATE it depicts is ~20). Non-default spawn sizes scale mass with
// volume, which is the right physical read. Carryability: CARRY_MAX_MASS 30.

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

export const ball = defineEntity({
  parts: (params) => ({
    body: {
      geometry: sphere(num(params, 'radius', 0.35)),
      density: 2.5, // ~0.45 kg — an inflated play ball, light and bouncy
      restitution: 0.55,
      color: num(params, 'color', 0xd8534f),
    },
  }),
})

export const drum = defineEntity({
  parts: (params) => ({
    body: {
      geometry: cylinder(num(params, 'height', 0.9), num(params, 'radius', 0.35)),
      density: 43, // ~15 kg — an empty steel drum
      friction: 0.6,
      color: num(params, 'color', 0x6a8bad),
    },
  }),
})

export const plank = defineEntity({
  parts: (params) => ({
    body: {
      geometry: box(num(params, 'length', 2.4), 0.16, 0.6),
      density: 35, // ~8 kg — a 2.4 m construction plank
      friction: 0.7,
      color: num(params, 'color', 0xa88d5c),
    },
  }),
})

/** The prop collection — the root registry spreads this into `entities`.
 *  (`ground` is the world floor singleton, kept as its own export above.) */
export const props = { crate, ball, drum, plank }
