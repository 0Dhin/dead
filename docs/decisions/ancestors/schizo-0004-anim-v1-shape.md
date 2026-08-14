> **Inherited record — schizo ADR 0004.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0004`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0004 — Anim v1: faithful biped + custom drivers + avatar-over-rig

**Status:** accepted (2026-07-18)

The port kept fy's biped driver BYTE-IDENTICAL (golden digests are the
contract) rather than extracting the full profile system first. v1 opens
the system at two seams instead: (1) `pose: 'custom'` drivers — Layer 2
as content, composing `@schizo/client/anim` primitives from a creature's
own `anim/*.view.ts` (the playground dog is the proof); a non-humanoid
driver reads replicated state directly and needs no anim-state vocabulary;
(2) VRM avatars as a RETARGET LAYER over the posed prim skeleton
(world-delta, hips-tracking) — the same animation drives prims and avatars,
and the golden-pinned driver never changed. The declarative humanoid-
profile extraction (L/R dedup, blend-clock tables, cherry-pickable states)
is deferred work in port-notes.md, to be done under the same golden gate.

**Superseded detail (ADR 0008):** v1 also shipped `defineAnimStates` for
per-entity semantic vocabularies. It gained zero callers — the humanoid
`AnimState` enum turned out to be the humanoid pawn↔rig contract, and
non-humanoids bypass it entirely via custom drivers. ADR 0008 fixes the
enum as that contract and removes `defineAnimStates`.
