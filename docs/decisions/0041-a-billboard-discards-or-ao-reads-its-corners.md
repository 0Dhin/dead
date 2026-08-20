# 41. A billboard discards, or AO reads its corners

Date: 2026-08-19

## Status

Accepted.

## Context

Reported from the running game: *"we can see black squares floating around —
this seems to be an issue with all of our particles."* They were real, they
were on every particle system at once, and they were nothing to do with the
particles' own colour or alpha.

On the AO tiers the scene pass writes **two** attachments, not one
(`content/world/post.view.ts`):

```js
if (q.ao) scenePass.setMRT(mrt({ output, normal: normalView }))
```

GTAO then reconstructs each pixel's position from DEPTH and reads its normal
out of that second attachment.

A particle billboard breaks both halves of that contract at once:

1. **It carries no `normal` attribute.** `THREE.Sprite`'s shared geometry is
   `position` + `uv` and nothing else; the ambient dust quad was hand-built the
   same way. So `normalView` for those fragments is not the surface's normal —
   it is whatever the attribute defaulted to.
2. **The normal attachment is not alpha-blended.** The colour attachment is, so
   a fragment with alpha 0.001 is invisible in the picture — but it still
   overwrites the normal target at full strength. Every fragment of the quad
   does, including the corners outside the sprite's disc.
3. **`depthWrite: false`,** so the depth buffer still holds the surface BEHIND
   the particle.

Put together: GTAO looks up a pixel whose depth belongs to the ground, whose
normal now belongs to a billboard's empty corner, computes a large occlusion
from the mismatch, and multiplies a dark patch over the composite — the exact
size and shape of the quad. A dark square with the actual particle glowing in
the middle of it.

This repo has met this bug before and did not recognise it the second time.
`content/world/environment.view.ts` removes the stock `GridHelper` partly
because *"grid lines carry no normal attribute, so on the AO tier they wrote
garbage into the MRT normal buffer and GTAO turned every line into a trail of
dark dashes."* Same defect, different geometry. It was fixed there by deleting
the object, which is not available to us for particles.

Three things made it hard to see. It is invisible below MEDIUM, because `ao`
is the switch and OFF/LOW do not set the MRT at all. It survives every fix
aimed at the sprite texture, because the artifact is not drawn by the sprite —
it is drawn by a later post pass reading a buffer the sprite corrupted. And it
is not in the sprite's own colours, so inspecting the texture, the blend mode
and the premultiplication all come back clean.

## Decision

**Every transparent billboard sets `alphaTest`.**

A fragment below the cutoff is `discard`ed, so it writes nothing — not colour,
not depth, and not the normal attachment. The empty corners of the quad stop
existing before they can reach the G-buffer.

This is the honest statement rather than a workaround: for the corner of a
particle quad, "there is no surface here" is *true*, and `discard` is how a
fragment says it. Alpha blending only ever said "contribute nothing to the
colour", which was never the same claim.

Each site names its own cutoff rather than sharing one constant. The right
threshold is relative to that material's peak opacity — dust peaks at 0.55,
smoke ranges 0.3–1.0 — so a single shared number would be false precision.
They cite this ADR instead.

Sites:

- `content/world/dust.view.ts` — the ambient mote field
- `packages/client/src/render/emitters.ts` — both the plain and the depth-soft
  sprite paths (exhaust, backfire, tyre dust)
- `packages/client/src/render/fx.ts` — the impact bursts

## Consequences

- The squares are gone. Verified on real hardware at HIGH, by toggling
  `alphaTest` live on both the dust field and a stream of impact bursts.
- **The residual is bounded and hidden.** Fragments above the cutoff still
  overwrite the normal, so AO is still wrong underneath the *visible* part of a
  particle — but that is precisely the region the particle is drawn over, so
  the error is covered by the thing that caused it.
- Cost is a `discard` in the particle fragment shader. It also skips blending
  for the discarded fragments, so it is a small net win on overdraw, which is
  the dominant particle cost (`emitters.ts`).
- **A new normal-less transparent object inherits this bug.** The class is
  "geometry without a `normal` attribute drawn into an MRT pass", not
  "particles". `ShotFX`'s tracers are `THREE.Line`, carry no normal either, and
  are the one known remaining instance: 1 px wide and alive for 0.09 s, so the
  artifact is a brief thin streak rather than a square. Left alone
  deliberately — `alphaTest` cannot help a line whose alpha is above any usable
  cutoff for most of its life, and the fix it *would* need (a normal attribute,
  or drawing particles in a pass after AO) is a bigger change than the defect
  justifies. Recorded here so it is a known cost and not a surprise.
- The architecturally complete answer is to draw transparents in their own pass
  after the G-buffer is consumed. That is a real change to the post stack and
  is not justified by this defect alone; if a second normal-less transparent
  system shows up, revisit it.

## Enforced by

`site/test/dust.test.ts` and `packages/client/test/particle-alpha-test.test.ts`
assert a non-zero `alphaTest` on every particle material, with this reasoning
attached. A rule in a comment rots (C4).
