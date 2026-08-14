import { pawnView } from '@schizo/body'
import type { ViewDef } from '@schizo/client/def'

/**
 * The zombie wears the stock prim-bone biped — same rig, same procedural
 * walk/flinch/ragdoll — recolored entirely by the def's colorSlots (the rot
 * palette lives in entity.ts beside the rest of the body). No avatar: a prim
 * person gone wrong reads better than a draped character here.
 */
const base = pawnView()

export default {
  ...base,
  // No traversal modules (ADR 0005 — moves are content's line to delete):
  // the sim never enters hang/vault/wallrun, so the bundle carries none.
  rig: {
    ...base.rig!,
    moves: [],
    // Every one of them walks differently (docs/horde-procgen.md A5). A crowd
    // of generated bodies otherwise marches in PERFECT unison — every rig
    // starts its gait phase at 0 — which is the strongest "these are copies"
    // tell a horde has, and the bodies are already generated, so their gaits
    // can be too. Phase, stride length and a slight personal limp, all from
    // the entity id: no authoring, no state, nothing on the wire. Opt-in per
    // def precisely so the goldens' pawn keeps its authored walk.
    signature: true,
    // The eyes go red — the one bone-table override; everything else the
    // rot palette (entity.ts colorSlots) already recolors.
    //
    // BRIGHTER since the world went dark. Bone colours are lit by the scene
    // like any other surface (there is no emissive channel per bone), so at
    // night a 0xb01818 eye was simply a black eye: the moon's fill is 0.22
    // and 0.69 red × 0.22 is nothing. 0xff2a2a puts them at the top of the
    // range the fill can reach, so they hold a dull ember in moonlight and
    // FLARE when a headlight sweeps across the face — which is the read we
    // want, since the beam finding eyes in the dark is the whole scare.
    bones: {
      ...base.rig!.bones,
      eyeL: { ...base.rig!.bones.eyeL, color: 0xff2a2a },
      eyeR: { ...base.rig!.bones.eyeR, color: 0xff2a2a },
    },
  },
} satisfies ViewDef
