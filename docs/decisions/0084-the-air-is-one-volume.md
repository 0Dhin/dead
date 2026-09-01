# 0084 — The air is one volume

**Status:** accepted, 2026-08-31
**Context:** docs/froxel-fog.md (the design), docs/performance.md (the costs)

## Decision

On tiers whose preset carries `froxel > 0`, the air is a single
frustum-aligned froxel grid (`content/world/froxel.view.ts`): compute fills
it with media and light each frame, the post chain adds its integrated
in-scatter at each fragment's own depth, and the mist attenuates in-range
surfaces by the volume's own transmittance. It SUPERSEDES the two passes the
tier flags still gate — the camera-box raymarch (`volumetric.view.ts`) and
the key-light screen march (`godrays.view.ts`) — which remain built and
shipped for the tiers below.

## Why

The old split had each module's documented limit sitting exactly where the
other could not reach: the box could not scatter the moon
(`VolumeNodeMaterial` skips directionals), the god rays were colourless
accumulation rescued by a power curve, the absorption banks were sampled at
the fragment rather than through the air, the box's own walls needed an edge
fade to hide, and the quarter-res gaussian denoise bled shafts across
silhouettes by construction. One volume answers all five structurally rather
than by tuning.

Measured on the machine that built it: the whole froxel fill (inject +
integrate, 160×90×64) is **~0.2 ms of compute**, against ~1.2 ms for the two
passes it replaces — and the cost is froxel count, not canvas size.

## The two rules that made it safe

1. **The transmittance curve is design truth.** The froxel extinction is
   DERIVED from the mist's constants (`froxelSigma` — σ(t) = 2t(ρ²b² + a²),
   the exact derivative of the analytic curve), and `froxel.test.ts` pins the
   slice-walk integral to `mistFactor` on level rays. That pin is the licence
   for the mist to hand in-range absorption to the volume; the horde ring
   still arrives out of nothing because the same numbers say so.
2. **Ambient at albedo 1 is an identity, not a look.** Injecting the horizon
   colour against the extinction integrates to exactly `fogColor·(1−T)` —
   the light the old `mix(scene, fogColor, factor)` painted — so unification
   restructured the arithmetic without moving the shipped night's foundation.
   What DID change on froxel tiers is deliberate: banks and ground-mist
   veiling now happen along the real path (a wall above the mist reads the
   low fog its sight-line crosses), which is the fix for the absorption
   noise's documented "honest limit".

## Costs and stances

- Scattering keeps its OWN field (taller than the mist, the mood's
  `shaftDensity` dial, near-cleared) — air that lights up more than it
  absorbs is an art-direction statement, made explicit rather than implied
  by two disagreeing modules.
- No temporal reprojection (docs/froxel-fog.md §6): fixed slice centres +
  a volume-space cross blur + an IGN-dithered read. Two hard-won findings:
  a white-noise jitter of the sample position BLOTCHES (neighbouring cells
  decorrelate by metres at the far slices), and `storageTexture3D(...)`
  needs an explicit `.toStack()` — the un-stacked store is dead code the
  builder eliminates with no error, which reads as "the volume is empty".
- Spot lights are unshadowed in the volume (a fixed 8-slot uniform registry;
  ADR 0011 holds — population changes never recompile). The zombie cutting a
  shaft out of a headlight beam is the one read the box march had that this
  does not, yet; shadowed-spot slots are the known follow-up if eyes miss it.
- MEDIUM keeps the box march until a second machine confirms the froxel
  numbers — the same bar god rays are already waiting at.
- One dial, two responses: the mood's `godRays` was authored against the
  screen march's `GODRAY_SHAPE` peak-extraction, and the froxel answers
  linearly — so it compresses `keyI · godRays` above the shipped night's
  product rather than reading it raw (`KEY_DIAL_ANCHOR`, froxel.view.ts).
  Identity at the night: the reference frame does not move.
