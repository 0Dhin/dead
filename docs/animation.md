# The animation system

Nothing is "saved" as binary animation assets. Procedural animation is
**code + small data tables, colocated with the creature that owns them** —
versioned in git, diffed in review, tuned in an editor buffer. What fy
centralized in one 2,500-line client module is a three-layer system here;
this doc is the map, with the two worked examples (zombie, dog) every
design conversation kept returning to.

The load-bearing invariant (unchanged since fy): animation is **derived
state**. Poses are pure functions of already-replicated facts — interpolated
transforms, velocity, seat occupancy, and the three anim-intent lanes
(`AnimState`/`AnimFlags`/`AnimAction`, set by the entity's own script via
`ctx.setAnim`/`ctx.triggerAnim`). Zero bandwidth; cannot desync. If a pose
needs information physics can't show, it rides an intent lane — never a new
stream.

## The three layers

**Layer 1 — primitives** (`@schizo/client/anim`, morphology-agnostic):
two-bone IK (`solveTwoBone`), foot-plant IK, the `PoseCtx` FK toolkit,
gait/air/idle generators, the overlay writers (crouch, momentum, landing,
recoil, flinch, aim…), pose tables, and `Spring` for secondary motion
(tails, ears). Nothing here knows any creature.

A worked example of the intent-lane discipline: the directional hit
reaction packs direction + zone INTO the `AnimAction` id —
a contiguous flinch block, `flinchAction(zone, octant)` /
`decodeFlinch(id)` in the engine — so a victim's flinch replicates with
zero new wire fields; the humanoid rig decodes it into `flinchOverlay`,
the dog's custom driver buckets its own 4-way ids the same way.

**Layer 2 — profiles** (per creature-kind):
- The **built-in humanoid** is fy's biped driver (`pose: 'biped'` in a
  view's rig), feel-pinned by the golden byte-digest tests. The humanoid
  profile IS that module set — driver + `rig/states/*` + overlays + poses,
  tuning in the client's `render/rig/tuning.ts` except where a state is a
  DROPPABLE move, which keeps its own feel at the top of its own module
  (ADR 0005) — by decision, not by omission: schizo ADR 0009
  records why it stays modules (the dispatch order and exclusion gates are
  the contract) and what would trigger a data-driven reshape (the second
  humanoid variant).
- **Custom drivers** (`pose: 'custom'`) are Layer 2 as content: a function
  receiving `CustomRigCtx` each frame — write local eulers per bone, adjust
  root bob/sway; the runtime FK-composes and draws. Drivers live in the
  creature's own folder as `anim/*.view.ts` (render domain — `Math.sin` and
  probe raycasts are fine there; `npm run check` keeps them out of the sim).

**Layer 3 — bindings** (the view): `rig` (skeleton + driver choice), then a
choice of SURFACE over that posed skeleton — the bones' own prims, or an
`avatar` (a VRM draped over it) — plus tuning overrides. (A third backend, a
welded procedural `skin`, was removed with the body-shape work — schizo ADR 0025.)

**Authored motion** (2026-08-23) enters at two of these layers, never as a
fourth: a baked key table (`content/creatures/clip-table.ts`,
docs/animation-scale.md) is sampled and retargeted, then either written to the
doll's MOTORS (sim — the zombie's swipe, interruptible by physics) or blended
over the generated gait through `RigDef.gaitClip` (render — the zombie's walk).
Both are OVERLAYS on the machine already described; neither replaces the
driver, which is why foot IK, the doll blend, the overlays and the action lane
keep working underneath. A clip that OWNED the drawn pose was tried and
removed — that is what `pose: 'custom'` would be, and it is the wrong shape for
a humanoid.

**Sim side**: the `AnimState`/`AnimFlags` enum is the fixed HUMANOID
contract (ADR 0008) — the shared vocabulary of the humanoid pawn (which
sets it) and the humanoid rig (which reads it to pose). A NON-humanoid
creature doesn't use the enum at all: its `pose: 'custom'` driver reads
replicated state (position, velocity, contacts) directly and decides its
own look. `entity.ts` declares what the creature is *doing* (either as a
humanoid AnimState or as plain replicated state); its anim files decide
what that *looks like*. Zero new netcode either way — the enum is one u8,
custom drivers ride the state stream every replica already has.

## Worked example: the dog (⚠ NOT in this repo — an ancestor's)

> **Status, 2026-08-09.** This example describes the dog that shipped in an
> ancestor repo. **It does not exist here**: there is no
> `content/creatures/dog/` and no `test/dog.test.ts`, and the only creature
> in this kit is `wisp`, which has no rig at all. More to the point,
> `pose: 'custom'` — the extension point this whole section documents — has
> **zero consumers**: it appears only in comments (`def.ts`, `anim.ts`,
> `rig.ts`). The hook is implemented and unexercised.
>
> Left in place because it is still the intended shape and the cheapest
> possible proof (a creature folder is content — no framework edit, inside
> the safe zone). Port it, or mark the path experimental; do not read the
> paragraph below as describing something you can go and look at.

```
creatures/dog/
├─ entity.ts             sim: one box body, deterministic wander (ctx.rng)
├─ view.ts               quadruped skeleton + pose: 'custom' + paletteHints
└─ anim/driver.view.ts   the trot: diagonal-pair gait, two-bone leg IK,
                         velocity-derived facing, tail Spring, head sniff
```

Everything dog lives in the dog's folder. The framework contributed the
`custom` hook and the toolkit — no framework file knows dogs exist. Its
tuning constants sit at the top of its own driver, fy-style. The soak test
runs it hash-synced across replicas: the *sim* wander is deterministic
(`ctx.rng`), the *animation* is derived, and the two never touch.

## Worked example: a zombie (the escalation path)

A zombie is a humanoid skeleton with different movement. In order of
effort, each step staying in the zombie's folder:

1. **Tuning**: `pawnEntity({ ...DEFAULT_PAWN_TUNING, RUN_SPEED: 2.2, … })` —
   a slower, heavier pawn with the stock animation reading it honestly.
2. **Reuse the humanoid states**: a zombie IS a humanoid — it sets the same
   `AnimState`/`AnimFlags` its script already drives (crouch, wield, the
   parkour states if it climbs), and the stock rig poses them for free. No
   new vocabulary: that's the point of the fixed contract (ADR 0008).
3. **Custom driver**: `pose: 'custom'` reusing the humanoid *skeleton* from
   `pawnView()` but a driver of its own — gait generators + overlays from
   the toolkit, arms-forward pose table, per-side limp gain. The driver
   still reads the same humanoid `AnimState`, so climbing/aiming keep working.
4. (If a variant ever needs to cherry-pick STOCK states with different
   wiring, that's the trigger for profile-as-data — see schizo ADR 0009;
   the second consumer shapes that API, not a guess.)

## VRM avatars

`view.avatar = { src }` (with a `rig`) drapes a VRM over the **posed** prim
skeleton: every frame the rig's bone world transforms retarget onto the
avatar's normalized humanoid bones (rest correspondence defined in the body
frame; hips ride the pelvis exactly). The same animation drives prims and
avatars; the prim rig hides once the avatar binds; first person uses
three-vrm's firstPerson layers to hide the head/hair of the *local* pawn
(camera-layer flips would hide every avatar's head in a match); spring
bones (hair/cloth) run via three-vrm. Proportion
fitting is manual (`scale`) in v1 — rotation-true retargeting trades foot
contact for generality, like every retargeter.


## Where things go (the recipe)

- A new **whole-body state** for the stock humanoid → the schizo ADR 0009
  recipe still applies inside the client rig (state module + driver insertions +
  golden coverage).
- A new **creature** → a folder: sim def, skeleton view, `anim/` driver
  composing the toolkit. Add a scenario-style test beside it that asserts
  the *moves*, not just snapshots (`site/test/wisp.test.ts` is the shipped
  example).
- A new **shared creature kit** → `creatures/kit.view.ts` in your world, or
  an npm package exporting drivers/skeletons — profiles are just modules.
- **Sounds** of a creature → `view.audio` in the same folder
  ([`ViewDef.audio`](../packages/client/src/def.ts)): loops driven by the
  same derived facts, one-shots on the same intent lanes the rig reads.

---

## The smoothed root path (2026-08-09)

Locomotion banks off two signals now, not one.

The old term is **reactive**: `inst.yawRate * BANK`, where `yawRate` is the
realized change in facing, eased at `dt·10`. It reports a turn that has already
happened. A person does the opposite — the lean is what *makes* the turn, and
it starts before the heading change finishes.

The new term is **anticipatory**, and it is KIMODO's representation idea
(ADR 0004): their motion features carry *"a smoothed root that emulates paths
drawn in practical animation tools"* rather than an instantaneous velocity. So
the rig keeps `inst.phx/phz` — a slow EMA (`PATH_SMOOTH`, 4/s ≈ 250 ms) of the
travel direction, which is the curve an animator would draw through the
footprints. The angle between the **live** heading and that smoothed path is a
lead indicator: it moves the instant a curve begins, while the eased yaw rate
is still catching up.

```
bank = clamp(yawRate·BANK + pathLead·BANK_LEAD) · speedFrac
```

**What it exposed.** In the `strafe box` scenario the pawn circles a square at
6.9 m/s without ever changing facing — and `yawRate` measures **0.00 for the
entire run**. The reactive term is structurally blind to a turn taken by
travel rather than by facing, which is most of what strafing combat is. The
path term sees it: at the first corner the smoothed path still points along
the old leg while velocity has swung 60° off it, and the body commits into the
curve.

Re-baselined `golden-scenarios` (vault, wallrun, hang+mantle) — a **deliberate
feel change** under G2, watched in the studio at `strafe box` t=205 before
being pinned.

Held below `PATH_MIN_SPEED` rather than decayed, so stopping does not spin the
remembered path while the last of the velocity noise bleeds off.
