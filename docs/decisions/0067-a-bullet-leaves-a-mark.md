# 0067 — A bullet leaves a mark

**Status:** accepted, 2026-08-27
**Where:** `ShotResult.surface/normal/still` (`content/weapons/kit.ts`),
`surfaceImpactKind` + the metal/wood/concrete burst kinds
(`client/render/fx.ts`), `BulletHoles`/`CasingFX` (`client/render/impacts.ts`),
`ShotSpec.casing/hole` (`client/def.ts`), the wiring on both shot feeds +
`ejectCasing` (`client/createApp.ts`), and the tags themselves:
`surfaceOfTone` (`content/scenery/kit.ts`), every vehicle chassis
(`content/vehicles/kit.ts`), the truck's bed (`content/vehicles/truck/entity.ts`),
the plaza's existing `'tarmac'` (`content/props.ts`).
**Pinned by:** `site/test/shot-feedback.test.ts` (surface/normal/still through
the shot; the tag→kind and tone→tag vocabularies). Goldens unmoved — surface
is def-static data ("never hashed, never on the wire"), and nothing here
draws rng.

## The problem

Every bullet in the world vanished on arrival. Two impact kinds existed —
flesh and a tan dust puff — so a round into sheet steel, a plank shelf and a
concrete pillar all made the same little sand cloud, and thirty seconds after
a firefight there was no evidence one had happened. Combat-feel.md names both
halves: **surface-kind impacts** (the world says what it is made of) and
**decals** (permanence — the Vlambeer lesson: what persists proves the shot
happened). The pieces already existed separately: `RaycastHit.surface` (schizo
ADR 0021) was read only by the tyre down-probe, and `skids.ts` is a complete
ring-buffered world-decal system that happens to be keyed to wheels.

## The decision

**The sim's shot ray reports what it hit; the render leaves the right mark.**

1. **`ShotResult` carries `surface`, `normal`, `still`** — three facts the ray
   already knew and threw away. `still` (the struck body is fixed) exists
   because a world-space decal on a crate would hang in the air the moment
   the crate moved: the sim knows dynamics, so the sim says.
2. **`surfaceImpactKind`** maps ADR 0021's tag vocabulary to burst kinds:
   metal → HDR sparks (the one kind that must bloom), wood → dropping chips,
   concrete/tarmac/glass → pale grit, anything else → the old tan dust. Each
   kind brings its own synthesized thud (a tink, a thock) beside the pool.
3. **`BulletHoles`** is `skids.ts`'s recipe verbatim — one InstancedMesh,
   ring buffer, per-instance alpha+tint, laid once and frozen — as a
   normal-oriented scorch quad, tinted per kind, laid only on `still` hits.
4. **`CasingFX`** throws instanced brass with the cheapest physics that
   reads: gravity, ONE floor probe at spawn, a damped bounce, a settle, a
   shrink-out. Per-weapon via `ShotSpec.casing` (a rifle case is longer);
   holes scale via `ShotSpec.hole` (a .50 leaves a .50-sized hole).
5. **The world tags itself at the kit altitude.** Scenery infers surface from
   its TONE — in this palette the tone already IS the material (steel is
   steel, planks are wood), so ninety call sites didn't each get asked.
   Every vehicle chassis is `'metal'`, no opt-in. Unknown tones fall through
   to `'concrete'`, unknown tags to dust — degradation, not error.

Remote guns get all of it free: their render-side probe ray returns the same
`surface`/`normal`/`isDynamic` facts the sim ray does.

## Consequences

- A new surface material is one tag word plus (at most) one row in the kind
  tables. A new gun's litter is two data lines.
- Glass chips grey for now — a real shatter kind is its own future decision.
- The hole ring is 192 deep (~19 pistol magazines); a long siege reuses the
  oldest quietly. Casings cap at 64 live.
- **Unwatched on real hardware** — spark size, brass arc, hole scale are
  first-pass numbers for the studio loop, same caveat as ADR 0066.
