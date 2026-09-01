# 0088 — A skipped frame glides

**Status:** accepted, 2026-09-01 (branch `dhin`). Render only; the goldens
are byte-identical (no LOD centre, no shed — no frame is ever skipped there).
Pinned by `site/test/rig-glide.test.ts`, the crowd case in
`avatar-crowd.test.ts`, and `governor.test.ts`'s re-pointed pose detector.

**Where:** `RigRenderer.glide` (`render/rig.ts`), `AvatarSync.glide`
(`render/avatar.ts`), the per-row delta texture in `render/avatar-crowd.ts`.

## The report

*"When we have lots of zombies the groups move in a jittery manner even
though we are getting 60 fps … it looks like we are removing some of the
frames from the animation. Where there is just a couple of zombies they are
smooth."*

That is exactly what was happening, and the fps readout was telling the
truth: the frame was fine, the BODIES were not being touched on most of them.

## Why, with the arithmetic

The LOD stride (ADR 0009) re-poses a body every 2nd frame past 25 m and every
4th past 50 m; the load governor (ADR 0050) doubles every non-possessed body's
stride per shed level, band 0 included, once sim + rig + avatars pass 15 ms of
a frame — which a big horde at a vsync-capped 60 does. On the frames in
between, `pose()` was not called and NOTHING about the body was written: root
position included. A walking body stood still for one to three frames and
jumped.

How visible that is is pixels per jump, and it is the governor's near case
that hurts, not the far strides the LOD was designed around:

| body | stride | m per jump | px per jump (1080p, 70° fov) | rate |
|---|---|---|---|---|
| 30 m, band 1, walking 1.1 m/s | 2 | 0.037 | ~1 | 30 Hz |
| 60 m, band 2, walking | 4 | 0.073 | ~1 | 15 Hz |
| **5 m, band 0, shed L1, chasing 2.4 m/s** | 2 | 0.080 | **~12** | 30 Hz |
| **5 m, band 0, shed L2, chasing** | 4 | 0.160 | **~24** | 15 Hz |

A couple of zombies never engage the governor and stand inside 25 m, so they
get every frame. A horde engages it, and the bodies you are fighting strobe.

## The decision

**A skipped frame carries the last pose rigidly to wherever the root body has
moved since it was struck.** Limb angles still update on the stride — 30 Hz
limbs are ordinary animation, 15 Hz limbs at 50 m in fog are invisible — but
the silhouette moves every frame, which is the part the eye tracks.

Three tiers draw a body and all three glide:

1. **The prim rig.** `pose()` records the root body's interpolated transform
   as the pose's ANCHOR and resets a cumulative glide to identity. On a skipped
   frame `glide()` samples the root again; if it has not moved (bit-identical
   sample — the far field at rest) it returns on one compare. Otherwise
   D = now ∘ anchor⁻¹ premultiplies every cached bone world matrix in place
   and the ordinary write-out runs with the per-bone hidden flags and squash
   the pose left behind. The bone worlds stay CURRENT for every consumer
   (gear sockets, the skinned tiers), which is why the carry is applied to
   them rather than to the written matrices alone. Cost: 27 matrix multiplies
   and the write-out — a fraction of a pose.
2. **The hero skins** (≤ 32 nearest, strided in bands 1–2). The clone's
   scene root sits at identity after every retarget (`refreshNode` recomposes
   it from the zeroed position), so a skipped frame premultiplies the rig's
   cumulative glide since this avatar's last retarget onto that root and runs
   the one recompose the posed path runs anyway. Springs stay put.
3. **The crowd skins** (up to 256, one instanced draw per variant, ADR 0046).
   A row the stride skips keeps its palette and gets a per-row DELTA — the
   rig's cumulative glide since the row's last fold — in a second 4 × 256
   data texture the vertex stage multiplies after the palette blend. The
   palette's layout and writers are untouched; the delta is 16 floats per
   skipped row and one small texture upload. In band 0 the crowd already
   folds every frame and simply reads the glided bone worlds.

## What it deliberately keeps

The strides, the governor's ladder, and the stride savings on everything
that is not the root: no clip is sampled, no IK solved, no overlay run, no
retarget performed on a glided frame. A body at rest costs one compare.

## Measured

Headless rig cost (`RigRenderer.frame`, node, a walking sandbox horde,
interleaved 2× A/B against the stashed tree; the browser runs ~0.6× and adds
uploads this cannot see):

First cut, every band gliding (interleaved 2×, stashed baseline first):

| scene | bands 0/1/2 | baseline | gliding |
|---|---|---|---|
| horde 300, no shed | 21 / 71 / 208 | 3.19 · 3.11 ms | 3.48 · 3.40 (+9 %) |
| horde 300, shed L2 | 21 / 71 / 208 | 1.14 · 1.11 | 1.45 · 1.52 (+0.35 ms) |
| horde 800, no shed | 24 / 44 / 732 | 6.57 · 6.69 | 7.82 · 7.82 (+18 %) |

The 800 row is what put the gate on the far band: 732 of those bodies are past
50 m, most of them walking, and their jump between poses is about a pixel.
As shipped — the far band glides only under shed:

| scene | baseline | gliding |
|---|---|---|
| horde 300, no shed | 3.13 · 3.21 ms | 3.33 · 3.21 (**+3 %**) |
| horde 800, no shed | 6.64 · 6.84 | 6.90 · 7.02 (**+3 %**) |

The stride keeps ~85 % of what it saved. Under shed the glide's own cost rises
with the number of bodies skipping, which is the trade: the governor buys a
smaller frame at the price of a few matrix multiplies per body instead of a
strobing horde.

## Not done

- Interpolating LIMB angles across skipped frames (a second angle set per
  bone) would make the limbs smooth too, at roughly the FK compose per frame
  — about half the stride's savings. Not needed for the reported jitter,
  which was the root; revisit if 15 Hz limbs read at shed level 2.
- The governor's ladder still sheds band 0 first. With glide the visual
  cost of that lever is now limb rate rather than a strobing body; whether
  to shed the hero budget before the stride is a feel call for a real screen.
- Eyes. Every claim here is arithmetic and a headless test; the strobe was
  reported from a screen and its absence has to be confirmed on one.
