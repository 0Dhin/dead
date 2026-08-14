import { box, defineEntity } from '@schizo/engine'

/**
 * Wearables: plain single-part dynamic props with an `attach` spec — pick one
 * up with E and it goes straight to its body slot (hat → head, pack → back);
 * the engine's gear pin derives its pose on every replica from there. SINGLE
 * part on purpose: an unjointed multi-part item would scatter when dropped.
 * Detail comes from the static rig skin over the one collider (deagle model).
 */

const CAP_RED = 0xc94f3a
const PACK_TAN = 0x8a7455

export const hat = defineEntity({
  attach: { fits: ['hat'] },
  parts: {
    body: { geometry: box(0.27, 0.12, 0.29), density: 32, friction: 0.7, color: CAP_RED }, // ~0.3 kg — a cap (schizo ADR 0016 real masses)
  },
})

export const backpack = defineEntity({
  attach: { fits: ['pack'] },
  parts: {
    body: { geometry: box(0.3, 0.38, 0.14), density: 313, friction: 0.7, color: PACK_TAN }, // ~5 kg — a loaded day pack (schizo ADR 0016 real masses)
  },
})

/** The wearables collection — the root registry spreads this into `entities`. */
export const gear = { hat, backpack }
