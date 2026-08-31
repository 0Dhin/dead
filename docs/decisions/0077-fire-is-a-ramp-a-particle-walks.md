# 0077 — Fire is a ramp a particle walks, and a worn thing asks its wearer

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Extends** [0076](0076-the-studio-is-the-level-editor.md) (the jetpack),
[0041](0041-a-billboard-discards-or-ao-reads-its-corners.md) (the billboard
rules this inherits), and ADR 0054's "the look is a table" one system over.

**Where:** `ParticleEmitter.ramp` + `EmitterDriveState.worn`
(`client/src/def.ts`), the ramp walk in `client/src/render/emitters.ts`,
`SimWorld.wornOn` (`engine/src/sim/world.ts`), `content/fx/flame.view.ts`,
`content/gear/jetpack/view.ts`.

**Pinned by:** `client/test/flame-ramp.test.ts` (the HDR scale, the end-of-life
clamp, the head seed, ageing with emission OFF, and the wearer seam),
`site/test/jetpack.test.ts` (the thrusters burn only while the wearer flies,
throw down their own axis, and sit at the modelled nozzles).

## The problem

The jetpack thrusts and nothing says so. Wanting a flame turned up three
separate walls, and only the first is about fire.

1. **The emitter system could not draw fire.** `emitters.ts` is a good
   particle system — pooled sprites, LOD, soft depth fade, directional `jet`,
   additive `emissive`, burst and continuous — and it had exactly one colour
   per emitter, faded in opacity. That is smoke. Fire's tell is not that it is
   orange; it is a **temperature gradient**: white-hot at the source, yellow,
   orange, deep red, gone. One tint cannot carry a gradient.
2. **A worn thing cannot see itself thrust.** `EmitterDriveState` carried the
   emitter entity's own `animState`/`animFlags`. The jetpack has no script —
   deliberately, ADR 0076 — so its lanes are permanently idle, and whether it
   is firing is a fact about the pawn's legs.
3. **The reverse gear index was private, and being rebuilt.** Finding an
   item's wearer meant scanning every entity's `gear`. `SimWorld` already
   maintains `wornBy` for the stream skip, the rest skip and the pin;
   `RigRenderer` rebuilds its own copy every frame because it could not reach
   it.

A fourth thing shaped the decision: the ask was for *"a fire system we can use
in the future for other weapons and things"*, not a jetpack effect. So the
question was which layer generalises.

## The decisions

### 1. Colour over life — `ParticleEmitter.ramp`

Stops sampled evenly across a particle's life and lerped in RGB. The existing
pool, spawn, LOD, alpha-cutoff and pooling are untouched; this is a colour
write in the integrate loop that already ran.

**Why a ramp and not a second emitter.** The obvious alternative is a bright
short emitter plus a grey long one. It does not work, and the reason is
structural rather than aesthetic: they are two clouds, so they drift apart.
Fire's gradient lives *along one plume*.

**Why RGB and not a perceptual space.** A blackbody ramp travels along the warm
edge of the gamut, where an RGB lerp is nearly indistinguishable from a smarter
one, and staying in RGB keeps this a per-particle multiply on the frame path.
Ramps that cross the colour wheel will band; fire does not cross it.

**The HDR scale is baked at bind time, and had to be.** The single-tint path
multiplies the material's base colour by `HDR` once at construction so it
clears the post chain's bloom threshold (1.15, `view.ts`). A ramp written in
plain hex and applied per frame would overwrite that base with LDR values — a
flame that silently stops blooming, which is most of what makes it read as
fire. `flattenRamp` folds the multiplier in once.

**The end-of-life clamp is not defensive.** `f` reaches exactly `1.0` on the
frame a particle expires. An unclamped index reads two floats past the array
into zeros and writes **black** — invisible under alpha blending and a visible
dark fleck under additive, once per particle, forever. The test drives a full
lifetime and asserts no particle is ever black.

### 2. A worn thing borrows its wearer's lanes — `EmitterDriveState.worn`

Only the replicated anim lanes: they are what a worn thing can honestly ask
about its host, and they are already on every replica, so a remote player's
pack lights up with no new wire traffic.

The rejected alternative was giving every wearable a script whose one job is to
copy its wearer — which would put a tick, replicated script state and a
determinism surface on a box, to move a number the renderer could already see.

### 3. `SimWorld.wornOn` is exposed rather than reconstructed

A read of the index the gear op already maintains. Two private reconstructions
of one map is the duplication; the accessor is not. `RigRenderer` still keeps
its own — it is on the golden-pinned path and moving it buys nothing visible,
so that is PLAN's, not this change's.

### 4. The look is content — `content/fx/flame.view.ts`

Three ramps (`FLAME`, `FLAME_JET`, `FLAME_LAZY`) and one `flame()` builder
whose defaults are fire defaults rather than the emitter's smoke-shaped ones.
Ramps are exported separately from the builder on purpose: a burning barrel
wants `FLAME` with its own physics, not a jetpack with the rate turned down.

A shared content module with no `entity.ts`, the `content/clips/` arrangement —
this is a vocabulary, not a thing, so any folder may import it.

**The tail stop is dim red, not grey smoke, and that is a real constraint of
the medium.** Additive blending has no dark: a grey "smoke" stop still ADDS
light and brightens the scene instead of dirtying it. A plume that genuinely
needs smoke wants a second, non-emissive emitter with a longer life — a
different look, which should have to say so.

### 5. `VehicleEmitter` → `ParticleEmitter`

A type named for one of its callers is a type that gets copied instead of
reused, and it is now on a jetpack. The vehicle-shaped fields (`wheels`,
`surfaceColors`) stay: they are a real anchoring MODE, not a category.

## Consequences

- The jetpack burns two plumes from its modelled nozzles, driven by
  `AnimState.FLY` — the pawn's own declaration, so thrust lights on the frame
  the player asks for it rather than once the physics agrees.
- **The flame anchors to the SIM body, not the drawn bone.** While worn, the
  sim body is pinned to the wearer's rigid capsule while the drawn pack rides
  the chest bone, so a hard lean can slide the plume a few centimetres off the
  nozzle mouths. Accepted: in a hover — the only time it burns — the pawn is
  upright and near-still. The fix, if it ever reads wrong, is plumbing the rig's
  socket into the emitter anchor, which is a bigger change than the defect.
- Anything else that wants fire declares one: a flamethrower, a molotov, a
  burning barrel, a muzzle bloom. None of them need a framework change.
- Goldens unmoved — nothing here touches pose. The CONTENT stamp moves: the
  engine accessor and the content are both in its closure.
- **Unwatched.** Every number in `flame.view.ts` is reasoned, not seen. Colour
  ramps and particle rates are exactly the class of thing tests cannot judge.
