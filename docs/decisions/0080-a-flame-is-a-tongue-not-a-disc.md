# 0080 — A flame is a tongue, not a disc

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Extends** [0077](0077-fire-is-a-ramp-a-particle-walks.md) (the ramp) and
[0079](0079-a-plume-is-born-where-you-can-see-it.md) (the anchor and the
spacing), and finishes what neither could.

**Where:** `flameAlpha` (`client/src/render/puff.ts`),
`ParticleEmitter.texture` + `.stretch` (`client/src/def.ts`), the node-material
path and the stretch in `emitters.ts`, `content/fx/flame.view.ts`.

**Pinned by:** `client/test/flame-ramp.test.ts` — the flame carries no texture
and does carry an `opacityNode`, a moving particle elongates and a still one
does not, and an emitter without `stretch` is byte-identical.

## The problem

Reported after ADR 0079 had already closed the gaps: *"the flames still sort of
look like circles that are too spaced apart."*

Both halves were still true, and packing them tighter was never going to fix
either.

**A DISC IS THE WRONG SILHOUETTE FOR FIRE.** Every sprite in this system was a
soft radial blob — correct for smoke, dust and a bullet spall, which genuinely
are round. Fire is not. It tapers: wide where the fuel is, drawn to a point as
it cools. A hundred discs a second is a hundred discs.

**AND A FAST PARTICLE IS NOT ROUND.** It covers ground during the frame you are
looking at it. Drawing it as a circle is the tell that gives away a particle
system, and it is also why the gaps kept reading: a round sprite ends where it
ends, while an elongated one reaches its neighbour's birthplace.

## The decisions

### The shape is an expression, not a texture

`flameAlpha(falloff, taper)` is a TEARDROP in the quad's own uv — the allowed
half-width shrinks along +v, so the head stays round and the tail comes to a
point.

Per-fragment for `radialAlpha`'s reason (no sampling grid to lose the shape
to, exact at 1 px and at 200) **plus one that is specific to this**: a
STRETCHED quad samples a texture anisotropically, so a sprite scaled 4:1 smears
its texels into visible streaks along the stretch axis. An expression in uv
space is exact at any aspect.

This retires `flameTexture()`, added hours earlier in ADR 0077's addendum — a
64² noise-chewed disc. It was the right idea (structure, not a smooth blob) in
the wrong medium, and it had no other caller. `puff.ts`'s own header had
already named the ideal: *"The ideal is no texture at all — evaluate the
falloff per fragment."* Deleted rather than kept for a fallback that does not
exist: this renderer is WebGPU-only (schizo ADR 0015), and the depth-soft path
has been on a node material all along.

### `ParticleEmitter.stretch` — align to motion, in screen space

A sprite always faces the camera, so the alignment has to be a screen-space
rotation (`mat.rotation`) plus a non-uniform scale along the quad's local axis.
Together they lay the tongue down the particle's apparent motion.

Two things this gets right that are easy to get wrong, and one of them was
wrong first:

- **Speed is measured in WORLD space, direction in view space.**
  `Vector3.transformDirection` normalises, so taking the length of the
  transformed vector yields 1 for every particle at every speed — which
  stretches a hovering ember exactly as hard as a jet. The first cut did that;
  the test caught it.
- **Only motion ACROSS the screen counts.** A particle flying straight at the
  camera has no planar component and stays a disc, which is genuinely its
  silhouette.

Stretch scales with speed against a reference, so a plume's tail relaxes back
to a disc as drag takes it — which is what fire does.

**Spin and stretch are exclusive.** A stretched sprite's rotation belongs to
its velocity; adding a tumble would twist the tongue off the line it is meant
to lie along. Round sprites keep their spin.

### The other half of "spaced apart" was arithmetic

At 7 m/s and 110 particles/s, neighbours are born 6.4 cm apart. The sprites
were 0.11 m across, so two of them barely touched — and with a falloff that
reaches zero at the rim, "barely touching" is a visible gap. Birth size went to
0.19–0.2, comfortably wider than the spacing, and additive blending turns
overlap into a continuous plume.

That is worth writing down because it is checkable rather than aesthetic:
**a continuous plume needs `size[0] > jetSpeed / rate`.** ADR 0079 fixed where
particles are born and how they move; it did not make them touch.

## Consequences

- `stretch` defaults to 0, so every existing emitter — exhaust, tyre dust,
  impact puffs, the jetpack's own smoke — is byte-identical, and pinned to be.
- The cost is one view-space direction transform per live particle per frame,
  paid only by emitters that ask. The horde's dust does not.
- Anything wanting a directional effect now has the mechanism: sparks, a
  muzzle bloom, rain, blood spatter in flight.
- No CONTENT re-stamp — every file here is client or `.view.ts`.
- **Unwatched**, like every look decision in this run. `FLAME_TAPER`,
  `FLAME_FALLOFF`, `STRETCH_REF_SPEED` and the stretch multiple are reasoned
  and unmeasured, and this is the third consecutive round where the fix for a
  visual complaint was a number I had guessed.


---

## Addendum (2026-08-31) — I finally looked at it, and found two real bugs

Everything above was reasoned and shipped unwatched, across four rounds. Asked
to research the look properly, I ran the game, pinned a burning pack in mid-air
under the `blackout` mood, and read the plume's actual pixels and its actual
sprite state. Two defects fell out immediately, and **neither was findable from
the code or from any test.**

### 1. `flameAlpha` drew SQUARES

```
const r = p.x.div(width).abs().max(p.y.abs())   // ← Chebyshev distance
```

`max(|x|, |y|)` is a SQUARE. Every particle drew as a hard-edged box, and a
column of them read as a stack of little crates — visibly worse than the round
sprite it replaced. The fix is `length()` of the squeezed offset, an ellipse.

The comment above it said "teardrop" and the ADR said "teardrop", and both
were describing intent rather than the expression underneath. **The word in the
comment was doing the reassuring.**

### 2. The ramp was entirely above the bloom threshold

Sampled off the live scene, every particle sat at **R 2.6 / G 1.9 / B 1.0**
against a bloom threshold of 1.15. All three channels over it is white.

The cause is arithmetic that reads fine in hex: four of `FLAME_JET`'s five
stops had `R = 0xff`, and an emissive emitter multiplies by `HDR` 2.6 — so R
stayed pinned at 2.6 through almost the whole ramp. **The temperature gradient
these ADRs are named after had never once been visible.** The plume was a blown
white bar from nozzle to tail, at every age, and every shape and spacing fix
above was invisible underneath it.

The ramps are re-authored to fall below the threshold after the head, and
`site/test/flame-ramps.test.ts` now pins the rule: **only the head of a flame
ramp may bloom.** That one IS unit-testable, because it is arithmetic.

### And the tuning, which was also wrong

Two rigid parallel bars — `spread` and `turbulence` far too low for a plume
this fast, so it was laminar. Raised hard. `opacity` 0.5 → 0.10: additive
overlap at a rate of 110 saturates to white regardless of what the ramp says.
`stretch` 2.6 → 0.6, because a strongly stretched teardrop reads as a repeated
DART, and a recognisable repeated shape gives away a particle system faster
than a blob does.

## The lesson, and it is about the process rather than the fire

Four rounds of visual fixes were shipped on reasoning. Each round's fix was
plausible, well-argued, tested where testable, and **wrong in a way only a
screenshot could show** — a "few centimetres" that was 38, a birth size
narrower than the particle spacing, a normalised vector read as a speed, a box
falloff called a teardrop, a gradient that was solid white.

The pattern is exact: **every one was a number or an expression I could not
see the result of, described by a comment that said what I meant.** Tests
caught none of them because none of them are propositions about behaviour;
they are propositions about pixels.

What made this round different is not more care. It is `npm run dev`, a pinned
body, and `scene.traverse` reading the colours back. That loop should have been
the first thing, not the fifth — and `docs/studio.md` should be able to do it,
which it currently cannot: **the studio runs no emitters**, so the one tool
built for judging looks is blind to every particle effect in the game. That is
in PLAN now, and it is the actual fix for this whole class of failure.
