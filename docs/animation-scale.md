# Authored motion and the horde — how they coexist, and in what order

*Plan, 2026-08-23. **Phases 1, 2 and 4 have landed, and 3 is most of the way — the bake carries a rest pose, the retarget is in and pinned, and a clip viewer at `/studio/clip/` shows all 116; what is left of 3 is driving the muscles. Phases 0 and 5 have not started** —
each phase in §5 says which. §1 is what we have, measured; §2 is the one idea
the rest hangs off; §3–4 are the design; §6 is what must not break. Every
number names where it came from, and an estimate says so.*

**The question this doc answers.** We want authored animation AND hundreds of
zombies, and those pull in opposite directions: authored motion wants a skinned
mesh, and a skinned mesh is the one thing in this renderer that cannot be
instanced. This is how both are true at once.

**The short version.** The clip is the keystone. Bake it ONCE into key tables
and it feeds three different consumers at three different distances — muscles
up close, the rig in the middle, the GPU far away. What we cannot afford is
three clip *formats*, which is what we have today.

---

## 1. Where we are, measured

### The wall, and it is not where the first guess put it

- **Skinned meshes do not instance, and that is structural, not a bug.** A
  draw call batches "same geometry, same material, same bound resources". A
  skinned character's pose lives in a bone-matrix palette, which IS a bound
  resource — so N characters in N poses need N palettes and therefore N draws.
  Instancing varies a model matrix; it cannot vary a palette.
- **The prim rig sidesteps skinning entirely**, and this is the thing to
  protect. `geomKey` (`packages/client/src/render/pools.ts:11`) collapses every
  box to the literal string `'box'`, so every bone of every character in the
  world is an instance in ONE `InstancedMesh`. There is no skeleton, so there
  is no palette, so there is nothing to make per-character.

MEASURED, `?mode=sandbox&horde=800`, one session, 823 entities either way:
**870 draw calls with avatars against 57 without** — and 112 against 57 once
the avatar LOD in §5 phase 4 landed.

**And the frame-time cost, measured later on real hardware** (sandbox,
~100 bodies, HIGH): avatars on 30 fps, prims 120. The panel read sim 10.0 ms ×2
· rig 2.7 · avatars 7.0 · gpu 10.1, of a 35.9 ms frame — not one villain but
three, which is why `?gfx=low` moved it by only ~5 fps. The avatar pass has
since come down to ~3.2 ms (phase 1). A crush drops to 30 fps with prims TOO,
which is the sim and not this document's subject.

### The assets, counted (2026-08-23, parsing the GLB headers)

| file | triangles | joints | draws each |
|---|---|---|---|
| `content/creatures/zombie/normalzombie.vrm` | **9,021** | 54 | **1** |
| `content/pawn/body.vrm` | 3,022 | 22 | 1 |
| the prim body (27 boxes) | **324** | — | **0 additional** |

`content/animlib.glb` is **6.9 MB / 116 animations**, of which **12 are
zombie-relevant** (`ZombieWalk`, `ZombieWalk2`, `ZombieWalkFwdLoop`,
`ZombieIdleLoop`, `ZombieRise`, `ZombieYell`, `ZombieScratch`, `Death`,
`HitChest`, `HitHead`, `Crawl`, `TiredHunched`). Their rotation tracks total
**19,706 keyframes across all 56 nodes**; the bake keeps 24 of those nodes and
lands at **319 KB of readable TypeScript**, measured (§5 phase 2).

**That is the whole argument in two numbers: 6.9 MB of GLB carrying ~300 KB of
motion we actually want, in a format only one consumer can read.**

### What already scales, and must not be broken

- **The doll hibernates past 20 m** (ADR 0009) — MEASURED: the doll is ~94 % of
  a body's sim cost (0.23 ms/tick with, 0.014 without).
- **The depth LOD bounds awake dolls to ~10 whatever the horde size** (ADR
  0012, `hideRanks: 2`) — MEASURED: 37 bodies within 6 m ran with 9 awake
  dolls; 240 zombies ran with ~10. **Physics-acted animation therefore does not
  scale with horde size. It is already capacity-bounded by design.**
- **The rig has three LOD tiers** (`rig.ts:231-248`): every frame under 25 m,
  every 2nd to 50 m, every 4th beyond, staggered by entity id, IK and probes
  dropped in the far band. MEASURED: `rig.frame` at 200 costs 2.1 ms with a
  `lodCenter` and 23.4 ms without; 7.0 ms at 800.
- **`AvatarSync` had none of that, and now does** (phases 1 and 4): it strides
  on the rig's own band, drops skins past 50 m, and culls what is off screen.
  It used to pay a full 23-bone retarget, humanoid update and spring solve
  every frame for a body at 60 m whose rig re-posed once in four.
- **`fogNear` is 25 m** (`content/world/environment.view.ts:149`) — which is
  what makes a distance swap cheap to hide.

### Why the existing clip path is dead, and why that is the right death

`driveClips` sets `autoUpdateHumanBones = false` and has the clip OWN the drawn
pose for its duration, bypassing the procedural rig and the doll blend both. It
had to carve out an explicit exception so a ragdoll could cut it
(`clipOwnsPose`) — an exception for the thing that should have been the base.
It is also currently unreachable (PLAN §3): the state cannot bootstrap.

`rig/actions.ts` is the counter-example and the shape to copy: an `ActionClip`
blends per channel OVER the live pose (`e[c]*(1−w) + v*w`), so a wave plays
while the legs keep striding, it flows through `boneWorld` into the doll blend,
and it reaches prims and avatars both.

---

## 2. The keystone — one bake, three consumers

**A clip in this engine should be a key table, not a GLB.** ADR 0004 already
says so and already names the bake targets: *"generate, bake to the key tables
(`body/src/getup.ts` for the rise, the gait/air/idle generators in
`client/src/render/rig/poses.ts`), ship the tables, and check the bake in the
studio. The runtime does not change."* It bans inference at runtime, not
authored motion.

A GLB clip can only ever feed a `THREE.AnimationMixer`. A key table of joint
rotations over normalised time can feed **all** of these:

| consumer | domain | what it drives | what it buys |
|---|---|---|---|
| **muscles** (`applyPose` → motors) | sim | the doll's motor targets | the world can interrupt it; deviation IS a shove |
| **the rig** (`ActionClip`) | render | bone angles, blended over locomotion | crisp drawn motion that still takes the doll blend |
| **a GPU tier** (atlas or VAT) | render | a bone atlas, or baked vertices | one draw for the far crowd |

`packages/body/src/getup.ts` already proves consumer 1 at full fidelity: five
authored `GetupClip`s, each key a full 12-joint pose plus per-region tones, a
contact grip bitmask, hand pins and a root channel — *"the 'clip' is a keyframe
table in git driven through the muscles"* — with a live editor at
`site/studio/anim/`.

So the work is not "add an animation system". It is **bake the twelve clips we
want into that format, then point consumers at it.**

---

## 3. The tiers, and who serves each

| tier | bodies (est.) | pose from | why |
|---|---|---|---|
| **acting** — doll awake, ≤20 m | **~10, bounded** | key table → muscles → physics | the fight. Interruptible, deviation-detectable, dismemberable |
| **drawn** — 20–50 m | tens | key table → rig (`ActionClip`) over procgen | reads crisply, costs a table lookup, still takes the doll blend |
| **crowd** — 50 m+, in fog | hundreds | see §4 | silhouette and motion only |

The tier boundaries already exist and are already tuned — 20 m is the doll's,
25/50 m are the rig's, 25 m is the fog's. Nothing new has to be invented to
band this.

**The variation that matters up close does not matter at range.** The per-zombie
gait signature, the wound limp and the leg buckle are what make a crowd read as
individuals — at 3 m. At 60 m in fog, against a 40 m fog wall, they are not
legible. That asymmetry is what makes a hybrid honest rather than a compromise.

---

## 4. The far tier is a three-way choice, and it is a MEASUREMENT

This is the part to resist deciding in advance.

| option | GPU | CPU | assets | keeps |
|---|---|---|---|---|
| **A. prims + CPU pose** (today) | 324 tris/body, ~0 extra draws | `pose()` per bone per stride | none | everything — signature, wound gait, dismemberment |
| **B. prims + GPU pose** (horde-procgen A3) | same | ~0 | none | everything |
| **C. baked skin** (VAT / bone atlas) | ~1k tris/body decimated, 1 draw | ~0 | a bake per mesh per clip | silhouette only |

**The trap to name: VAT does not compete with skinned meshes here, it competes
with PRIMS — and prims are already cheaper.** 324 untextured triangles beats any
decimated skin, which is exactly why `horde-procgen.md` declined impostors too.
C only wins if we decide we want a recognisable *skinned silhouette* at 60 m,
which is an art call, not a performance one.

What C genuinely buys is **CPU**: it replaces per-bone pose work with one
`(clipId, time)` pair per instance. That matters because the CPU is the wall —
`rig.frame` is 7.0 ms at 800, and `performance.md`'s measured GPU never passes
~5.5 ms while the CPU half runs 7–12. But **B buys the same CPU
without any assets**, and horde-procgen's A3 estimates up to ~7 ms/frame at 800
for it.

So: **A is the default, B is the scaling path, C is an art decision.** Phase 0
tells us whether any of them is urgent.

---

## 5. The plan

Ordered by what gates what. Each phase says what DONE means.

### Phase 0 — take the owed measurement · *gates everything*

`?mode=sandbox&horde=800`, Bodies on vs off, **in a focused window**, reading
`gpuMs` (fps is vsync-capped and useless — `performance.md`). Then again at 200.
Re-take the live rows in `docs/horde.md`, which have not been re-taken since the
`?horde` break was fixed.

**Partly done, off the plan:** the fps half was answered on real hardware —
avatars 30, prims 120 at ~100 bodies (§1). What is still owed is the `gpuMs`
half at 800, and the re-taken `docs/horde.md` rows.

### ~~Phase 1 — stop the waste~~ — **LANDED 2026-08-23** (the CPU half)

1. ~~Gate the retarget on the rig's `lodBand`.~~ **DONE.** `RigInst.lod` is
   published whole and `RigRenderer.lodBandOf(id)` exposes it, so `AvatarSync`
   strides on the band the rig has already measured rather than measuring the
   distance twice. Same stride constants as the rig (2 / 4) on purpose — an
   avatar sampling on a different beat than the pose it copies would alias
   against it rather than simply being coarse. **Skipped frames bank their
   dt**, because spring bones integrate time and a strided avatar handed one
   frame of dt for four frames of travel swings at quarter speed under a body
   moving at full speed — the bug `RigInst.lodDt` exists to avoid, one layer
   up. First person is never strided.
2. ~~Gate `setFirstPersonMeshes` on change.~~ **DONE.** It was a full 55-node
   `scene.traverse` per avatar per frame to set a boolean that is true for at
   most one entity in the world.

Pinned by `site/test/avatar.test.ts` — a near avatar updates every frame, one
at 35 m updates every other frame, and the banked dt sums to the elapsed
span (minus at most one stride still in the bank, which is the mechanism
working rather than a leak). Goldens unmoved: without a `lodCenter` every band
is 0, which is the full-rate path.

3. ~~Frustum culling.~~ **CODE LANDED, ⚠ NOT SEEN ON A SCREEN.** Every avatar
   object was `frustumCulled = false`, so all N were submitted in the main pass
   and every shadow pass, on-screen or not. The original reason was sound —
   three culls a skinned mesh from `boundingSphere × matrixWorld`, the bounds
   are the static BIND POSE, and this renderer leaves the VRM's scene root at
   the world origin and drives the body by posing bones, so the sphere sat at
   the origin while the character walked away. The old comment ends *"it's one
   character, always worth drawing"*, which was true when the pawn was the only
   avatar and expired the moment the horde got skins — the same shape of
   expired premise as `horde-procgen.md`'s VAT row.

   Each skinned mesh now owns a sphere that is pointed at the body's world
   position every frame, through **that mesh's own** `matrixWorld` (not the
   scene root's — a VRM mesh carries its own offset inside the armature, and
   assuming otherwise put the sphere most of a body-height out, which is close
   enough to look right and wrong enough to cull a body standing in front of
   you; the test caught it). The radius is the bind-pose extent × 1.75,
   generous on purpose because a ragdoll sprawls outside the standing
   silhouette and a wrongly-culled body VANISHES.

   Pinned by two tests: the sphere lands on the body in world space after
   `matrixWorld` (exactly what `Frustum.intersectsObject` computes), and it
   follows a body that teleports far from the origin — the regression the old
   code had.

   **What is NOT verified: that nothing visibly disappears.** The live check
   was attempted and could not run — Chrome's GPU adapter began refusing
   outright (`adapter refused: … getSupportedExtensions`), a browser GPU-process
   state that a session of killing WebGPU tabs produces and that a browser
   restart clears. The refusal happens before any game code runs, so it says
   nothing about this change; it also means this change has not been watched.
   **Look for bodies popping out at the screen edge, and in shadows.**

**Done means:** far avatars stop costing per-frame CPU (landed), and off-screen
ones stop costing GPU (landed in code, owed on eyes).

### Phase 2 — the bake · *the keystone; unlocks 3, 4 and 5*

**The tool has LANDED** (`site/test/clip-bake.test.ts`, opt-in like
`blueprint.test.ts`):

```bash
CLIP_BAKE_OUT=content/clips/table.ts npx vitest run site/test/clip-bake.test.ts
```

MEASURED output: **12 clips × 24 bones, 319 KB of readable TypeScript** against
the 6.9 MB GLB — 22×. Three things it discards, each because no consumer can
express it: 104 clips that belong to another game, the 30 finger bones (of 56
nodes), and every translation/scale track.

The grid is **uniform** rather than the source's key times, which is what lets
a sampler be `i = t * (frames - 1)` and one lerp — no search, no per-track
cursor, the same arithmetic in a shader, and NLERP instead of slerp (slerp
needs `acos`, banned by D1). The bake does the expensive correct thing offline
so the runtime can do the cheap one. STEP samplers are honoured, not
approximated — the exporter uses them for tracks that never move, like the
eyes, so they are common rather than exotic.

Its guard assertions run in `npm test` even though the bake does not: they pin
that `animlib.glb` still contains every clip we bake from and still names the
bones the consumers map through. A checked-in table whose provenance has
silently changed is otherwise unnoticeable.

**Only what a consumer needs gets baked.** Generated data with no reader is
dead weight, in the repo and in the CONTENT stamp alike, so `content/clips/table.ts`
holds the ten a consumer reads today. Reproduce any one of them with
`CLIP_BAKE_ONLY='VRM|ZombieScratch@43'` (and see `WANTED` for the shipped set).

**The bank is a library, not a leftover.** One of 116 is baked; the other
115 are *unbaked*, not rejected — there is a pistol set, a sword set, emotes,
sitting and driving loops in there, and this game plausibly wants several
later. Verified: **all 116 bake cleanly today** at 24 bones each. Taking one is
a line in `WANTED` and a re-bake — no new tooling, no new format, no decision
re-litigated. `CLIP_BAKE_LIST=1` prints the inventory with the baked ones
ticked, and `CLIP_BAKE_ONLY=…` bakes a name without editing the list, so a clip
can be tried before it is committed to.

That is why `animlib.glb` **stays in the repo as source art** (`ASSETS.md`)
even after nothing fetches it at runtime. Being in the repo and being shipped
to the browser are different questions; only the second one is a frame cost.

**Done:** the tool exists and is pinned, and the GLB has LEFT THE BUNDLE —
content no longer declares `attackClips`, so the 7 MB `?url` import is gone and
the build went **38 MB → 31 MB**. It stays in the repo as source art. The
tables land with their first runtime reader.

### Phase 3 — the acting tier · *the gameplay win*

**Started. The SAMPLER has landed** (`content/clips/sample.ts`, sim domain,
pinned by `site/test/clip.test.ts`), along with the scratch's table
(`content/clips/table.ts`, 273 KB across ten clips today). It is the reader all three consumers share, so it was
worth building before the consumer that needs it:

- **NLERP, never slerp** — `acos` is banned by D1, and the bake's uniform grid
  is what makes a straight lerp safe at these key densities.
- **Clamps rather than wraps.** A one-shot that overran and snapped back to its
  first frame would read as the zombie flinching at the end of every swing.
  Looping is the caller's call because only the caller knows the clip: the walk
  loops, the scratch must not.
- **Returns false for a bone it does not animate, leaving the output alone.**
  That is the difference between a clip that OVERLAYS the drive pose and one
  that replaces it — writing identity would slam every unanimated joint to rest
  and undo the gait underneath.
- **No allocation.** Per animated joint per body per tick at horde scale; the
  horde work already paid for this lesson once in `setVirtual`'s array form.

~~**What is left is the part that needs eyes: the retarget.**~~ **LANDED
2026-08-23** — `content/clips/retarget.ts`, pinned by
`site/test/clip-retarget.test.ts`, watchable in `/studio/clip/`.

It needed the bake to grow a **`CLIP_REST` block** first. A track holds a
bone's absolute local rotation stated in its own BIND frame, and 23 of the 24
bones rest in non-trivial ones (`upper_leg.L` at ~180° about X, `shoulder.L` a
full axis permutation) — so a table without the bind pose is un-retargetable in
principle, not merely unfinished. That is where this phase had stalled.

⚠ **The check this section used to propose is WRONG, and following it produces
arms a quarter-turn out.** It read: *"pushing the SOURCE REST through the
mapping must land on the doll's `REST` — if the basis change is right, rest maps
to rest."* That only holds when both skeletons rest in the same SHAPE. Measured,
they do not: the source rests in a **T-pose** (`upper_arm.L` points along +X)
and the doll rests **arms-down**. Legs and spine agree, arms are 90° apart, so
the error is silent in half the body — the first implementation shipped it and
only a limb-direction check caught it (agreement 0.05 where 1.0 is exact).

A delta needs a shared reference, so the reference is stated: **source rest ↔
the doll's T-pose**, derived from the source's own measured rest rather than
typed as 90°, which carries the arms' real 2.7° droop and the legs' 3.7° splay
for free. The invariant is `source rest → the doll's T-pose, exactly`, and the
real check is the one a rest-to-rest identity could never give: **every limb
points where the source points it, across a whole clip**.

**Phase 3 is DONE.** The swipe acts out through the muscles
(`content/creatures/zombie-brain.ts`, pinned by
`site/test/zombie-swipe-clip.test.ts`): `zombieScratch` retargeted onto the
doll's arm targets, blended over the authored reach pose, and cut by a physical
condition. Watchable at `/studio/anim/` → Creatures → `zombie swipe` and
`zombie swipe, shoved`. Goldens unmoved — the pawn is untouched.

Three findings the build turned up that no assertion asked for:

- **`zombieScratch` exceeds the doll's cones** — its lunge commands the spine
  well past ±0.5 rad (`spine`, `neck`, `hipR` all clamp). The clip will act out
  much flatter than it reads raw. The viewer tints an over-limit joint so this
  reads as the doll being honest rather than as a broken mapping.
- **A foot is not a limb that hangs.** Deriving its reference from a −Y hang
  direction pinned the ankle at exactly its +0.5 limit — a silently clamped
  joint, which looks like a stiff ankle rather than an error.
- **A deviation cut cannot work here, and that is measured.** The obvious way
  to make "shoved out of it" physical is to compare the arm's actual angle
  against the commanded one. On a FREE, unobstructed swing that difference is
  already **median 1.52 rad, peak 2.60** (857 samples) — the muscles are
  springs with finite gain and the clip is fast. Any threshold below that cuts
  every swipe (at 0.9 rad the swing died after six ticks); any above it is past
  what a shove would add. The doll's own state flags are the honest signal: a
  hit heavy enough to interrupt a swing sets them via `dollStagger`/`dollCrash`.

**A clock measures WALL ticks, not think ticks.** The swipe clock initially sat
after the horde LOD's early return, so a zombie thinking every 2nd or 4th tick
stretched a 108-tick swing to 192. This is the same bug phase 1 fixed one layer
up for spring bones ("a strided avatar handed one frame of dt for four frames of
travel swings at quarter speed") — worth naming as a class, not an incident.

The scratch, as an authored `Pose` timeline `qNlerp`'d over `drivePose()`'s
result and written to the motors — the shape `doll.ts` already uses for clutch
and brace (grab is the other shape: an absolute target that overrides it). Exit on a physical condition, not a tick count.

This is **content altitude**: `@schizo/body` exports `track`, `applyPose` and
`drivePose`, and `zombie-brain.ts:413` already calls `driveDoll` itself with the
ordering contract documented.

⚠ **The dead mixer path is NOT deleted.** Removing it was attempted and
reverted — see PLAN §3. It is unreachable, and it is also entangled with the
live retarget through `autoUpdateHumanBones`; a green suite does not prove the
separation.

**Done:** a zombie's swipe can be shoved out of, visibly. Deviation from the
commanded path is detectable (the get-up's `|v − commanded|`, `getup.md` §16).
Pinned by a test. Goldens unmoved — the pawn is untouched.

### ~~Phase 4 — the avatar distance LOD~~ — **LANDED 2026-08-23**, and the BUDGET on top — **LANDED 2026-08-24**

**Distance alone does not bound the count, and the miss was measured live:**
at `?mode=sandbox&horde=300`, 83 bodies stood inside the 50 m drop radius —
~10,000 extra Object3Ds that every world pass traverses and matrix-updates.
Render CPU read 15.4 ms/frame against 3.0 with prims, and the fps halved. The
cost is ~0.15 ms per avatar per frame and it scales with CROWD DENSITY, the
one thing a horde game guarantees.

`AVATAR_BUDGET` (avatar.ts): at most the nearest **24** bodies wear skins,
ranked by the rig's own cached distance, with RANK hysteresis (+6) so a body
oscillating around the boundary does not bind/tear-down per crossing, a
2-per-frame bind budget so a wave crossing the keep radius resolves out of
the fog instead of hitching, and the first-person body exempt on both
admission and eviction. Measured live at MEDIUM, horde=300: **18 → 51 fps**,
render CPU 23.1 → 7.5 ms, and the double-tick spiral broke on its own once
frames fit (2.48 → 1.17 ticks/frame). Pinned by the budget suite in
`site/test/avatar.test.ts`.

**Watched same day, and the press did NOT hide it** — "some zombies stay as
prims" in a big horde. Two corrections, neither of which is raising the cap
and paying the fps back:

- **Visibility outranks distance.** Several skinned slots were standing
  BEHIND the camera — a skin nobody can see is a slot spent on nothing. An
  off-screen candidate's d² takes `AVATAR_OFFSCREEN_PENALTY`, so every
  on-screen body outranks every off-screen one, with 2 m of frustum slack so
  a body half a step off the edge stays dressed.
- **An eviction GRACE (~0.75 s)** on top of the rank hysteresis, because the
  camera re-ranks the whole field in one flick: a look behind and back must
  not be a teardown-and-rebind storm for the fight the player was in.

With the budget no longer wasted behind the camera, 32 skins covers the
visible crowd where 24 could not cover the field. Pinned by two more tests:
budget-many bodies ahead at 20–25 m beat budget-many NEARER bodies behind,
and a half-grace 180° flick tears nothing down.

**The matrix freeze — LANDED, second look.** The first look deferred it as
holstered-pistol territory; the second look found the pose loop ALREADY
maintains its targets' matrices by hand and publishes attach frames from
those, never from `getWorldPosition` — so the hazard was one implicit
`updateMatrixWorld()` in the hips branch, and the pistol pin in
`avatar.test.ts` fired on exactly that line the moment the freeze landed
without it. Avatar subtrees now carry `matrixAutoUpdate = false`, the pose
loop's hips branch composes explicitly, and one recompose per POSED frame
after the springs replaces both three's per-pass recursion over every avatar
node AND the renderer's re-doing of work the loop had already done. A strided
skip frame recomposes nothing — its matrices are stale-but-static, which is
what the renderer should keep drawing.

The endgame past every budget is **ADR 0046 — SHIPPED, default ON since
2026-08-25** — the crowd tier as one instanced draw per variant with
palettes in a data texture, every zombie skinned at O(1) draw cost, posed
by the `K_j = c_j ∘ rawRestWorldQ_j` pure-math fold with the reference
clone kept as the parity oracle (bit-exact at f32, live). The derivations,
the gate and the once-unknowns (MToon-override first among them — it held)
are all in the ADR.

VRM near, prims far, crossing inside the fog — the same bind/teardown the
Bodies switch uses, driven by distance instead of a setting.

**MEASURED, `?mode=sandbox&horde=800`, avatars on: 870 draw calls → 112.**
Same 823 entities, same 11,676 bodies; only the representation changed. Draw
calls no longer scale with horde size, which was the whole objective.

Drop at **50 m**, restore at **42 m**. Three reasons for 50: it is where the
rig's own far band starts, so the body already has no foot IK and no wall
probes there — one fidelity cliff rather than two; the night fog begins at
25 m and is well into the frame by 50; and a far prim body is 324 untextured
triangles against the VRM's 9,021, which is why `horde-procgen.md` declined
impostors too.

**The 8 m of hysteresis is not optional.** A bind clones a whole scene graph
and rebuilds its spring-bone manager, so a body loitering exactly on the
boundary would do that every frame. Same shape as the doll's own 20/16 m
sleep/wake. Pinned by a test that walks a body out, back into the gap, and
confirms it does NOT re-bind until it is properly inside the keep radius.

**A coupling worth knowing:** the drop radius and `AVATAR_STRIDE_FAR` are
joined. Band 2 begins at 50 m and skins are dropped at 50 m, so the far stride
is reachable only in the frame between crossing out and being torn down. Raise
the drop radius and it starts carrying bodies again — which is the intended
relationship, and why it stayed.

Also landed here by construction: with no LOD center `lodDist2Of` reports 0, so
every body reads as at the camera and nothing is dropped. The golden suites
never pass a center, so this feature is invisible to them without a flag anyone
has to remember.

**Still owed — eyes on the swap.** Silhouettes at the boundary read
identically in a static shot (verified), but the real test is walking toward a
crowd and watching for a pop, which needs pointer lock and a focused window.
The dissolve is already there if it does pop.

### ~~Phase 3 — the acting tier~~ — **LANDED 2026-08-23** *(see above)*

### ~~The drawn tier — an authored WALK~~ — **LANDED 2026-08-23**

The zombie shamble is a baked clip: `content/creatures/clip-gait.view.ts`,
pinned by `site/test/clip-gait.test.ts`, watchable at `/studio/anim/` →
Creatures → `zombie walk`.

**It blends OVER the generator, never instead of it.** The clip writes the same
euler targets everything downstream reads, so the foot IK, the flinch overlays,
the action lane, the doll blend and the swipe all keep working on a body whose
legs are clip-driven. That is the same "overlay, don't seize" rule the action
lane follows and the reason the old mixer path could not be made to work.

**A clip pool, filtered by TEMPO and then picked by entity id**, using the
irrational-multiple trick `gaitSigOf` already uses so a spawn wave does not
stripe. `signature` keeps its continuous per-body phase/stride/limp on top:
measured on two adjacent ids, stride 1.45 m vs 1.87 m, phase 1.48 rad vs 5.37,
limp −0.187 vs +0.037.

**The tempo filter is the correction of 2026-08-24, and it is arithmetic rather
than taste.** A phase-locked clip has no say in how fast it plays: the rig
advances `phase += speed·dt·2π / stride`, which fixes the rate at
`bodySpeed / nativeSpeed`, where `nativeSpeed = strideM / duration` is a fact
about the clip. The pair were being handed out on id parity alone:

```
  variant        shamble   zombieWalk (1.09 m/s)   zombieWalk2 (0.68 m/s)
  zombie          1.10          1.01x                    1.62x
  zombie-tank     0.45          0.41x                    0.66x
  zombie-tiny     2.40          2.20x                    3.53x
  zombie-super    1.00          0.92x                    1.47x
```

So **half of every crowd of normal zombies wore a 0.68 m/s clip at 1.62×** while
merely shambling. Its stride is longer, so its cycle was actually slower
(1.11 steps/s against 1.52) while everything inside the cycle ran 1.6× fast —
the arm swing whipping against a long slow stride. Reported as "walking and
flailing their arms, a bit too fast", and reported as *sometimes*, which is the
other half of the crowd being fine.

This is the same bug the blend band already fixed and this half did not inherit:
the band moved to `runFrac` because "a window written in m/s is written for one
body", and the clip CHOICE stayed a coin flip that knew nothing about which body
it was dressing. Now the pool is filtered at each variant's own anchor
(`TEMPO_OK` 1.35×), and whatever survives yields authority in proportion to the
stretch that is left — the generated gait underneath has no authored cadence to
be wrong about, so handing it the difference is the honest fallback, not a
degradation. What that produces:

| variant | walk kept | run kept |
|---|---|---|
| zombie | 1.09 m/s @ 1.01×, full | **both**, 1.16× / 1.33×, full |
| zombie-super | 1.09 m/s @ 1.09×, full | **both**, 1.09× / 1.25×, full |
| zombie-tank | 0.68 m/s @ 1.51×, 0.96 | 2.55 m/s @ 1.82×, 0.74 |
| zombie-tiny | 1.09 m/s @ 2.21×, 0.41 | 2.92 m/s @ 2.05×, 0.54 |

The tank ends up with the slow clip *because* it is slow, which is the whole
point of judging at the anchor. The coarse two-clip variety survives on the
chase — the gait a player actually watches — for both bodies that can wear it.
Restoring it for the WALK wants a third baked clip near 1.1 m/s; that is an
asset, not a tuning.

**`zombieWalkFwdLoop` is deliberately unused.** Measured, its feet strike 0.12
of a cycle apart instead of half a cycle — a drag, not an alternating walk, and
the foot IK has no correct footfall to plant on.

Three things that had to be right, each measured rather than guessed:

- **Sample on PHASE, not on time.** `inst.phase` is distance-driven
  (`speed·dt·2π / stride`), so a clip sampled on it cannot slide. Each clip
  declares its own metres-per-cycle (`GaitClipSource.stride`) to make the lock
  exact. Verified live: ground per gait cycle matches the declared stride ×
  signature.
- **The footfall must meet the IK's schedule.** `foot-ik.ts` plants on "L
  strikes at phase π/2, R half a cycle later". `zombieWalk` really strikes at
  0.34 and `zombieWalk2` at 0.29, so each declares its strike and the sampler
  shifts by the difference.
- **A crossfade is not two lerps.** `applyClipToRig` blends FROM whatever is
  already in the target set, so calling it twice at `1-w` and `w` nests instead
  of crossfading: the GENERATED pose comes back weighted `w·(1-w)` — 24 % at
  halfway, measured — and the first clip is squashed to `(1-w)²`. The endpoints
  are exact, which is why it survived; the test that watched the crossover
  started from an empty pose, so there was nothing there to leak. `blendWeights`
  (`content/clips/rig.view.ts`) takes the weights each layer should END UP with
  and returns the ones that produce them — writing into a caller-owned array,
  because this runs per body per posed frame.
- **The idle edge is a band, not a branch.** It was
  `if (speed <= 0.25) return applyIdle(…)`, cutting between two clips with
  nothing in common — one sampled on a wall clock folding its spine at 0.3, the
  other on the distance phase folding at 0.5 — so a body crossing 0.25 m/s
  changed sampling basis and spine angle on one frame. A zombie jostled in a
  crowd or pulling up to swipe sits exactly there. Now a band (0.10 → 0.45 m/s),
  not hysteresis: the policy is re-run from scratch every posed frame, so a band
  is a pure function of an already-EMA-smoothed speed and cannot chatter because
  it never decides anything — it weighs.
- **The drawn rig takes the pose UNCLAMPED.** The clip→rig path reuses
  `retargetToDoll`, which clamps hinges to the doll's anatomical cones — and
  that was NOT inert: `zombieWalk`'s ankle reaches 0.483 against a 0.5 limit,
  so the drawn toe-off was being flattened by a constraint that belongs to a
  physics body. `retargetToDoll(..., false)` for the drawing, clamped for the
  doll, both halves pinned.

**The clip fades out as the chase builds** (1 at ≤1.4 m/s, 0 by 2.8). An
authored walk is authored at one speed — `zombieWalk` is ≈1.1 m/s, which is
`SHAMBLE_SPEED` almost exactly — and a walk played three times over reads as a
sped-up walk, not a run. The generator is speed-adaptive by construction, so
the chase stays its.

**The goldens caught a real one here.** The first attempt refactored the stride
expression into a shape that was algebraically identical and NOT bit-identical
— IEEE multiplication is not associative, so factoring `tune.strideScale` inside
the lerp rounds differently. The no-clip branch is now the original expression
character for character.

### Phase 5 — the crowd tier · *only if Phase 0 says so*

Pick A, B or C per §4 on the evidence. If it is B, `horde-procgen.md` A3 has the
design and the repo has no compute usage yet, so that is where it starts. If it
is C, Phase 2's tables are already the input.

**Done:** stated when we know which one it is.

---

## 6. What must not break

- **The goldens pin tone-1 byte-identity** (G1–G2). Anything touching
  `inst.angles` or the drive pose for the stock pawn re-baselines
  `golden-pose`/`golden-scenarios` and must say so deliberately.
- **A settled body's motors are ~inert** — MEASURED: a commanded 1.4-rad knee
  fold moved a settled shin **9 mm** (`ragdoll.md`, open). Any clip meant to
  play on a body already on the ground will not visibly play until that is
  solved. It gates corpse motion, crawls, and floor attacks.
- **Sim never imports render (S1), and a clip that drives muscles is sim
  domain** — det-guard scans it: no `Math.sin`, `dSin`/`dCos` only, `ctx.rng`,
  `ctx.tick`. A render-domain clip may never reach a motor.
- **Tone stays the dial** (ADR 0006). "How hard is it acting this out" is a
  replicated per-region number, already free. A clip at tone 0.6 in the arms and
  1.0 in the legs needs no protocol work.
- **Do not re-merge the root channel into the pose channel** (ADR 0004).
- **`?mode` and any mode-shaped choice stays a world seed, not a live setting**
  (ADR 0042) — but a RENDER tier (which mesh draws) is legal as a setting, which
  is why the Bodies switch is.
