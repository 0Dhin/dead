# Gather depth of field — replacing the addon node

**Status: BUILT (D1+D2 in one motion) — 2026-08-31.** `dof.view.ts`
replaced the addon node; the aim-ramp mix is deleted; STATUS carries the
findings. Deviations: no separate median/tent pass yet (IGN kernel rotation +
the half→full bilinear stood in on hardware; add it if noise shows in play),
and D3's polish (bokeh highlight boost, shape) is not started. The one lesson
worth a rule: every sub-material Fn needs `.context(builder.getSharedContext())`
— without it reference nodes resolve garbage, headlessly invisible.

## 1. Why the addon node is the wrong architecture

The rest-state softness is already patched (`post.view.ts` mixes the DOF out
on the aim ramp — r185's composite blends by CoC alone, so zero bokeh was
never a passthrough). The patch is a tourniquet on a structural problem, and
the structure has four more costs the mix cannot reach:

- **The mid-band is mush.** Partially-defocused pixels (CoC between 0 and 1)
  blend the sharp image toward a HALF-RES blur target — so the transition
  band between sharp and blurred, which is most of what a tight focal window
  shows, is a crossfade to a lower-resolution picture rather than a small
  true blur.
- **`blur16` is a `max()` dilate** — non-energy-conserving, so highlights
  grow into blobs rather than resolving into discs.
- **Fixed cost.** 64+16 taps at full kernel reach regardless of CoC:
  ~1.2 ms and twelve draws at rest, with the result then mixed out. The
  graph cannot be rebuilt on a keypress (ADR 0016), but a tile-classified
  gather makes the RESTING WORK collapse instead: tiles whose max CoC is
  under a pixel skip the gather entirely. Same static graph, honest price.
- **Display-space input.** Bokeh is a lens phenomenon; fed tone-mapped pixels
  it can never produce the bright discs that make defocus read as GLASS. The
  muzzle flash and the headlights are authored HDR emitters — while aiming,
  they should bloom into discs, and today they cannot.

## 2. The design

Six passes, owned the way `volumetric.view.ts` owns its pass (built per tier,
uniforms outliving rebuilds, previous target disposed):

1. **CoC** (full res, R16F): signed CoC in pixels from `viewZ` against the
   focus uniform — the artistic focal-band mapping we already tuned
   (`DOF_FOCAL_LENGTH`, aim-scaled strength), not thin-lens physics; clamped
   to `MAX_COC_PX`. The mapping is a pure function pinned by a test.
2. **TileMax → NeighborMax** (1/16 res): per-tile max |CoC| (+ signed min for
   the near field), then a 3×3 dilate so foreground blur can REACH past its
   own silhouette.
3. **Prefilter** (half res): downsample with CoC-premultiplied weights and a
   Karis luma weight — the two lines that prevent, respectively, sharp
   silhouettes bleeding into blur and HDR fireflies flickering in the bokeh.
4. **Gather** (half res): per pixel, kernel radius from the dilated tile —
   ring gather (~48 taps at full radius, blue-noise rotated per pixel),
   near and far fields accumulated separately, scatter-as-gather weighting
   (a tap contributes where its own CoC covers the centre). This is where
   the tile early-out lives.
5. **Post-filter** (half res): 3×3 tent/median over the fields to close
   undersampling noise.
6. **Composite** (full res): far field alpha-blended over the source by
   coverage, near field over both — and where the tile says max CoC < 1 px,
   the SOURCE PIXEL PASSES THROUGH EXACTLY. That is the rest-state invariant
   the current mix approximates, made structural; the aim-ramp mix in
   `post.view.ts` then retires.

**Placement moves to linear HDR** — after the inscattering adds, before
bloom — for the discs (§1). Two knock-ons, named now:

- Blurred HDR highlights then feed bloom, which is correct (a defocused
  flash should glow), and the bloom threshold is untouched because the
  chain is still linear there.
- **Local contrast now runs AFTER the blur** and would re-sharpen bokeh into
  halos. The gate: scale the detail term by the CoC (one extra tap of pass
  1's target) so grit fades exactly where focus does. Cheap, and the kind of
  interaction that decides whether aiming reads as a lens or as a filter
  fighting a filter.

What survives untouched: the autofocus probe and its rack
(`reactTo`/`FOCUS_RANGE`), the aim ramp, every `PostDrive`/`PostUniforms`
seam, `restFor`. The tier still just says `dof: true`.

## 3. Invariants, tests, cost

- CoC mapping pinned in plain JS (zero across the focal band, sign, clamp).
- Kernel generation deterministic and pinned (ring offsets).
- Headless graph construction per tier, as today.
- The passthrough invariant stated where it lives and verified by eye at
  rest against MEDIUM — the specific regression this repo has now shipped
  twice (aberration, then the composite) and should not ship a third time.
- Cost target: ≤ the current 1.2 ms fully engaged, a small fraction at rest
  (CoC + tile passes over an all-zero frame). Measured by the standing
  protocol; the rest-state number is the headline, so take it first.

## 4. Phases

- **D1 — far field.** CoC, tiles, prefilter, far gather, composite; near
  field falls back to far-style blur (no dilation reach). A/B against the
  addon node at HIGH behind a dev toggle. Exit: rest cost measured, engaged
  look judged side by side.
- **D2 — near field + interactions.** NeighborMax reach, separate near
  accumulation, the local-contrast CoC gate, median pass. Exit: a foreground
  arm blurs OVER the wall behind it; no LC halos while aiming.
- **D3 — polish + retirement.** Bokeh highlight boost, optional shape,
  `three`'s `dof` import and the aim-ramp mix deleted, docs/performance.md
  re-measured. ADR if the linear-HDR reorder sticks.

Fallback if D1 overruns: the shipped mix patch is already correct at rest;
the gather is quality work, not a bug fix, and can stop at any phase
boundary without leaving a wound.

## 5. What this touches

Content-altitude only: `content/world/dof.view.ts` (new), `post.view.ts`
(chain placement + LC gate), tests beside them. Render-domain — no CONTENT
re-stamp, goldens cannot move.
