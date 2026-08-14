import { box, cylinder, defineEntity, num, sphere } from '@schizo/engine'
import type { Views } from '@schizo/client/def'

export const ground = defineEntity({
  parts: {
    slab: {
      geometry: box(512, 2, 512),
      pos: [0, -1, 0],
      fixed: true,
      friction: 0.8,
      restitution: 0, // the engine default (0.1) averages into every wheel contact as bounce
      surface: 'tarmac', // the plaza floor — dark rubber skid marks + grey burnout smoke (schizo ADR 0021)
      color: 0x4a5548,
    },
    // The catch net: fast crash debris can tunnel the 2 m slab (measured
    // live — a detached truck mirror punched through and free-fell for 16
    // minutes, streaming its 81-part entity at 20 Hz the whole time). A
    // second floor 40 m down catches tunnelers out of sight and lets them
    // sleep; the engine kill floor (KILL_FLOOR_Y) backstops anything that
    // tunnels even this. A separate part, NOT a thicker slab, on purpose:
    // deepening the slab shifts its local-space contact arithmetic and
    // nudged every tuned trajectory on the map (the handbrake-drift pin
    // caught the truck tipping). Nothing touches the net in normal play,
    // so every tuned contact stays byte-identical.
    net: {
      geometry: box(512, 2, 512),
      pos: [0, -40, 0],
      fixed: true,
      friction: 0.8,
      color: 0x2e3630,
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

/** The prop collection — the manifest spreads this into the registry.
 *  (`ground` is the world floor singleton, kept as its own export above.) */
export const defs = { ground, crate, ball, drum, plank }

/** Render/tool half (single-file category convention: `defs` + `views`). */
export const views: Views = {
  crate: { paletteHints: { params: { size: 0.7 } } },
  ball: { paletteHints: {} },
  drum: { paletteHints: {} },
  plank: { paletteHints: {} },
}
