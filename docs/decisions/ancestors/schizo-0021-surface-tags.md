> **Inherited record — schizo ADR 0021.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0021`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0021 — Surface tags: def-static ground material, render-only consumer

**Status:** accepted (2026-07-22)

Vehicles want their tire marks and dust to depend on what they're driving on
— dark rubber streaks + grey burnout smoke on tarmac, a browner rut + tan
dust on dirt, nothing over water. That needs the render layer to know, at a
wheel's contact point, which *surface* the ground is. Two prior gaps made
this impossible and also produced a visible bug:

1. **No surface concept.** Ground was just a coloured collider; nothing said
   "this is tarmac." `PartDef.friction` is close but it's a physics
   coefficient, not a visual material, and it isn't exposed on a raycast hit.
2. **No real ground contact.** The tire FX derived a wheel's contact point
   kinematically (`centre − radius·worldY`) and gated "grounded" on hull
   vertical speed (`|vy| < 3`). Both lie: a ballistic arc has `vy ≈ 0` at its
   apex, so marks were laid *in mid-air* at the top of a jump, and a slowly
   tumbling flipped truck dropped phantom marks wherever its airborne wheels
   happened to be.

## Decision

- **`PartDef.surface?: string`** — a free-form world vocabulary
  (`'tarmac'`, `'concrete'`, `'dirt'`, `'sand'`, `'water'`, …) the engine
  never interprets. It is **def-static like `color`**: carried onto the body
  (`BodyRec.surface`) at spawn and snapshot-restore, spread through prefab
  capture for free, and **never hashed, never on the wire** — both replicas
  load the same def, so the tag is identical everywhere without a byte of
  traffic or a protocol bump. This is the same precedent `color`/`colorSlots`
  set: visual, def-resolved, unhashed.
- **`RaycastHit.surface?: string`** — `world.raycast` resolves the struck
  body's tag onto the hit. That is the whole sim-side surface: the widening
  of the `ctx` raycast contract is one optional string, and the consumer is
  render-only (a script *may* read it, but nothing in the sim does).
- **Render ground-truths contact with a per-wheel down-probe** (`vehicleSlip`,
  the same `world.raycast` capability the rig's foot-IK already uses): cast
  down from each wheel centre, past the vehicle; a hit within
  `radius + margin` is the real contact (its point, its normal, its surface),
  no hit means airborne. This replaces the kinematic guess + the `vy`
  heuristic, so marks/dust never appear off the ground, lie flat on slopes
  (oriented to the probe normal), and carry a surface tag.
- **Surface policy lives in the view, as an allow-list.** `SkidMark.surfaces`
  and `VehicleEmitter.surfaceColors` map a surface tag → its tint; presence
  makes the map an allow-list (only listed surfaces get the effect, unlisted
  or untagged ground gets nothing), absence keeps the old "applies
  everywhere with the base colour" behaviour. The decision is a pure function
  (`skidTint` / `dustPolicy`), unit-tested; the feel is not.

## Consequences

- A world opts in per ground part (`surface: 'tarmac'`) and per vehicle
  (`surfaces` / `surfaceColors` maps). Untagged worlds are unchanged: no
  `surfaces` map ⇒ marks/dust apply everywhere with the base colour, exactly
  as before. The playground tags its plaza floor `'tarmac'` and the warehouse
  slab/apron `'concrete'`; `dunes` tags its desert floor `'sand'` (it carries
  no vehicle today, but the ground is correctly described for when one
  returns).
- The engine stays surface-agnostic: no branch ever reads the string. If a
  world wants surface-dependent *physics* (grip, not just looks), that is a
  separate call — `friction`/`frictionCombine` already exist for it; this tag
  is deliberately the *visual* axis only.

## Declined

- **Reusing `friction` as the surface signal.** It conflates a physics
  coefficient with a visual material (two tarmac lanes at different μ are
  still tarmac), and it isn't on `RaycastHit`. Surface is its own axis.
- **A numeric surface enum.** A string is ergonomic for world authors and,
  being def-static and unhashed, costs nothing on the wire — the usual reason
  to prefer an enum (bandwidth) doesn't apply.
- **Replicating surface as per-tick state.** It's def-static config, not
  simulation state; it belongs with the def (loaded identically on both
  sides), like `color`. Streaming it would be pure waste.
