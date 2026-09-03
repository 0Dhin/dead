// view.ts may import entity.ts (that direction is safe — views key off sim
// data); the builder assembles def+view together, so the base view lives
// there. This file adds the wheel materials and the caster dust.
import { view } from './entity'
import type { EmitterDriveState, ViewDef } from '@schizo/client/def'
import { tireMaterial } from '@schizo/client/materials'

/**
 * SOLID tyres, which is what these chairs actually run — no pneumatic
 * sidewall, no tread blocks, so the rib count is dialled right down and the
 * two rubbers sit close together. ONE shared factory reference per look, so
 * both rear wheels dedupe into a single pool (one draw call) and both casters
 * into another.
 */
const rearTyre = (): unknown => tireMaterial({ tread: 0x1e2124, sidewall: 0x121417, ribs: 2 })
const casterTyre = (): unknown => tireMaterial({ tread: 0x24272b, sidewall: 0x15171a, ribs: 1 })

const chairView = {
  ...view,
  partMaterial: {
    wheelL: rearTyre,
    wheelR: rearTyre,
    castL: casterTyre,
    castR: casterTyre,
  },
  // NO AUDIO, deliberately — the same call the truck made (2026-08-12) and for
  // the same reason: a wheelchair has three real sounds (the hum of solid tyres
  // on a hard floor, the tick of a caster crossing a joint, the squeal of a
  // clamped rim) and placeholder synth loops would be none of them. The
  // machinery is untouched: an `audio: { … }` block right here, one entry per
  // sound, each with a `drive(s)` off replicated state — ChairFlags.GRAB is
  // already on the wire for the squeal.
  emitters: {
    // Caster dust: these are 8" wheels dragging a person's weight, so on
    // anything loose they kick up a thin, low plume — nothing like the truck's
    // burnout, and nothing at all on hard ground (`surfaceColors` is an
    // allow-list, so an untagged or paved surface emits none). Ground-truthed
    // at each wheel's own down-probe, `soft` so it fades into the ground
    // instead of showing a billboard seam.
    dust: {
      wheels: ['castL', 'castR', 'wheelL', 'wheelR'],
      rate: 14,
      life: 0.8,
      buoyancy: 0.25,
      size: [0.05, 0.26],
      color: 0xb39a74,
      surfaceColors: { dirt: 0xb39a74, sand: 0xcbb790, grass: 0xa9a67f },
      soft: true,
      opacity: 0.22,
      spread: 0.35,
      spin: 0.6,
      sizeJitter: 0.3,
      turbulence: 0.35,
      // Speed alone, with a walking-pace deadzone: a chair standing still or
      // being nudged raises nothing, and a brisk push over dirt raises a wisp.
      // No heat term — nobody has ever burned rubber in a wheelchair.
      drive: (s: EmitterDriveState) => Math.max(0, Math.min(1, (s.speed - 0.8) / 1.6)),
    },
  },
} satisfies ViewDef
export default chairView
