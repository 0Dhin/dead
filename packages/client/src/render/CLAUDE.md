# packages/client/src/render — CLAUDE.md

(Ported from fy, minus fy's anim studio — clips and tuning are hand-edited
code; scenarios live in `test/scenarios.ts` as the golden harness. An anim
studio came BACK on 2026-08-09 as `site/studio/`, dev-only, driving that
same scenario library — see docs/getup.md §9. New
since the port: `models.ts` (GLB skins), `avatar.ts` (VRM retarget),
`audio.ts` (positional audio) — all derived-state systems following the
lamps/spin pattern. See `docs/animation.md` for the layer map; the
v1 anim shape is *schizo* ADR 0004, not this repo's 0004.)

Turns replicated sim state into pixels. Read the root [`CLAUDE.md`](../../../../CLAUDE.md),
[`docs/architecture.md`](../../../../docs/architecture.md), and — before touching
rigs — [`docs/animation.md`](../../../../docs/animation.md) (the derived-state
animation decision is *schizo* ADR 0001, in the ancestor repo — the numbers in
this file's citations are ancestors' unless said otherwise).

**Nothing in this folder should be judged by reading it.** `npm run dev`, then
`/studio/anim/?scenario=<name>&t=<tick>` — the SAME `buildStage` the goldens
digest, so the frame you are looking at is the frame they pin, and seeking is
reset-and-replay rather than a guess. `/studio/clip/` is the reference beside
it: the baked table with nothing interpreted, raw next to retargeted, which is
how you tell "the clip is wrong" from "we are reading it wrong".
[`docs/studio.md`](../../../../docs/studio.md) — "Driving it from a script" is
written for an agent, and `globalThis.studio.transport.stage` is the whole
`Stage` (`world`, `rig`, `pools`, `stepTo`, `draw`) if you need numbers rather
than a picture.

## Rules specific to rendering

- **A new drawing system arrives tiered, or it arrives broken on a phone.**
  The six-point checklist is [docs/RECIPES.md](../../../../docs/RECIPES.md)
  "Add a render system", and the budgets it spends against are
  [docs/performance.md](../../../../docs/performance.md) §1. The two failures
  it exists to stop are both real and both shipped here: a graph that
  multiplies an expensive term by zero at low tiers still pays for it (the
  water's framebuffer copy, every tier, every frame), and a compute whose
  thread count is a build-time constant does not get cheaper when the density
  does (the grass, until the rings learned a `minGrass`).

- **A metre in this folder belongs to a BODY, not to the world.** Characters
  come in sizes (ADR 0007), so every length here — a probe, a reach, a plant
  height, an IK guard — multiplies by the right factor off `inst.body`
  (`height` / `leg` / `arm` / `radius`). Which one is the content of the
  decision: a stride is a leg, a wall probe is a radius, a ledge grab is an
  arm. Every factor is exactly 1 for the canonical body, so this costs the
  default pawn nothing and cannot move the goldens.
  The failure mode is not subtle-looking, it is invisible-then-absurd: the
  rig's ground probe was cast 1.35 m from the body centre, so a 1.8×
  character's centre at 1.575 m never found the floor, the rig concluded
  AIRBORNE, and the character stood still in a falling pose. Everything in the
  sim was correct. `morph-standing.test.ts` is the net.

- **Derive, never mutate.** Render code reads sim state; it never writes it and
  never imports the engine's sim classes to poke them. Everything visible is a
  function of already-replicated state (interpolated transform, velocity, seat
  occupancy, `AnimState`/`AnimFlags`/`AnimAction`). The ONE designed exception:
  `pools.ts` decays each body's visual error bank (`errPos`/`errRot`) in place —
  render-only fields the sim never reads (Fiedler error smoothing).
- **Not in the determinism domain.** `Math.sin`, `Math.random`, `performance.now`
  are all fine here — this runs once locally per frame. The determinism rules
  stop at the layer boundary.
- **If a pose needs info the physics can't show** (an input-chosen stance), it
  rides the render-only intent lane from the pawn script — never a new stream.
  Three shapes, pick by kind: a whole-body **`AnimState`** (mutually exclusive —
  hang/mantle/vault/…, `ctx.setAnim`), an orthogonal **`AnimFlags`** modifier bit
  (crouch/wield/aim), or a fire-and-forget **`AnimAction`** one-shot (emotes/
  melee via `ctx.triggerAnim`; the rig runs a local clock keyed off the trigger
  sequence). All three are derived on every replica; none is hashed.

## The rig (`rig.ts`) — the tricky bits

- **Pose driver model:** `pose: 'biped'` animates procedurally; `pose: 'static'`
  rides the body rigidly (weapons). `pose()` runs per visible character per frame.
- **The pitch-sign rule:** `+X` pitch is *forward* for hanging bones but
  *backward* for upward bones (belly/chest/head). Gait lean, aim-head, crouch-fold
  all flip sign for this. Any base-rotated bone whose anim comes from a
  world-space solve must strip the base rotation first. Get this wrong and limbs
  bend the wrong way — check paired `L`/`R` blocks too.
- **Derived holds:** the pawn pins carried/wielded/hung bodies; the rig reaches
  the arm to wherever that body *streams*, so the pose is automatically right on
  every replica. The wielder↔weapon map is `world.wieldPairs()` — the
  SAME rule the sim derive-pin pass reads; never re-derive it locally, and
  never from `st.weapon` (LOCAL-only script state; reading it here broke
  remote pairing once already).
- **…except where a weapon TOUCHES the body**, which the streamed pin cannot
  place: it hangs off the capsule, and the shoulder it wants is on the drawn
  chest, which bobs/leans/blades/folds/retargets away from it (ADR 0024). A
  weapon with a `WieldMount` gets seated by `mountWeapon` in the CHEST frame
  before any hand solves against it, and it brings its own stance — the aim
  blade's sign and the cheek weld are the weapon's to name, not the wielder's.
  Three arm clamps yield to the mount weight (midline, lead-arm inward roll,
  and the lead arm's own IK refinement pass); all three multiply by an exact 1
  at zero, which is what keeps an unmounted grip byte-identical.
- **FIRST PERSON is a third placement, not a correction to those two.** When
  `frame()` is handed a `FirstPersonView` (the app's camera, when it is inside
  somebody's head), a weapon with a `viewmodel` is placed in CAMERA space and
  the seat is skipped — a seat is a body relationship and there is no body in
  view to seat against (ADR 0025). `FP_ARM_BONES` draws the firing forearm and
  hand; `FP_SUPPORT_BONES` draws the off side, and only while it is genuinely
  on the weapon, because a free hand belongs to a body the camera is standing
  inside and hangs around the lens.
- **The elbow is askable for.** `solveTwoBone`'s `swivel` rotates the solved
  elbow about the real shoulder→wrist axis and re-reads the eulers off the
  result; zero never enters that path, so every unswiveled solve is untouched.
  Weapons ask through `mount.leadSwivel`/`supportSwivel`.
- **Hot path — mind allocations.** All per-frame scratch (vectors/quats/
  matrices + the lazily-built chest frame) lives on the ONE `PoseCtx`
  (`rig/ctx.ts`) the driver owns; state modules take it **by reference** —
  never `new THREE.*` in the frame path, never a per-module copy. Gate probe
  raycasts on their precondition; don't recompute a per-frame intermediate
  (the chest frame) per overlay. See
  [`docs/performance.md`](../../../../docs/performance.md).
- **Where code goes** (schizo ADR 0009 records why this stays modules, not
  a data table): `rig.ts` is the DRIVER — setup,
  blend lifecycle, the FK dispatch, the ordered arm-pass chain, foot IK,
  write-out. A whole-body movement state is a module in `rig/states/` with
  its instance memory as ONE sub-object on `RigInst`; always-on body
  language is a pure writer in `rig/overlays.ts`; a new locomotion pose goes
  in `rig/poses.ts`, tuning in `rig/tuning.ts` — never a new inline block in
  `pose()`. **A one-shot for a CREATURE does not go here at all**: content
  registers it on `RigDef.actions` keyed by the def's own id, built with
  `bakedAction` off a baked clip (`content/clips/`, recipe in
  docs/animation.md). `rig/actions.ts` + `rig/clips.ts` are the STOCK set and
  the older euler format — the pawn's wave lives there because it is
  golden-pinned, not because it is the pattern to copy.

## Adding a movement state (the recipe — schizo ADR 0009)

1. **Engine intent**: add the value to `AnimState` (`engine/src/entity/def.ts`);
   the pawn script publishes it via `ctx.setAnim`. (An orthogonal modifier is
   an `AnimFlags` bit instead.)
2. **Tunables**: a `// --- <State>` group at the top of the state's OWN module
   (step 4) — `export const` SCREAMING_CASE + why-comments. Not `rig/tuning.ts`:
   a move is droppable, and its feel has to leave with it (ADR 0005). Put one
   in framework tuning only if it is genuinely shared — either half of a
   sim↔render pair (`CLIMB_HANG`, `VAULT_DUR`; `pawn-coupling.test.ts` pins
   both), or the driver's own vocabulary that the move borrows. `moves.test.ts`
   fails a `WALLRUN_`/`CLIMB_`/`VAULT_`-prefixed export in `rig/tuning.ts`.
3. **Instance state**: ONE `<State>State` sub-object on `RigInst` + its
   line in `mkRigInst()` (both `rig/types.ts` — the driver's `add()` never
   changes).
4. **Module**: `rig/states/<state>.ts` exporting (as needed) `update<State>` /
   `<state>Targets` / `<state>Arms(ctx, …)` — FK writers pure, arm IK through
   `PoseCtx`.
5. **Registry entry** in `rig/moves.ts` — a `MoveModule` naming its states and
   DECLARING what it suppresses (`Suppress.BODY`/`ARMS`/`HOVER`) and keeps
   (`Keep.AIM`/`BOB`/`DOLL`). The driver never learns the name.
   ([ADR 0005](../../../../docs/decisions/0005-moves-are-declared-not-named.md)
   — this replaced "five deliberate insertions in `pose()`", the last of which
   was sweeping a dozen scattered entanglement gates.)
   **Every hook runs every frame and self-gates on its own blend** — except
   `arms`, dispatched only for the active move. Getting that backwards is what
   drifted the wallrun goldens in the fourth decimal.
6. **Scenario** in `test/scenarios.ts` (props + pure input script + beats).
7. **Golden coverage**: add the scenario to `test/golden-scenarios.test.ts`
   with beat samples + an OUTCOME assert (a snapshot must not silently pin
   the wrong move — that assert is what caught the wallrun scenario never
   actually wallrunning).
8. **Docs**: one Map line below; an ADR only if architecture changed.

## Map

`rig.ts` (the driver: instance lifecycle, setup + state classification — the
`moveFrame` lookup is the single cross-state exclusion seam, and the driver
names no droppable state at all (ADR 0005; `moves.ts` holds the registry) — blend lifecycle, FK
dispatch, wield/carry + wall-probe arm passes, write-out — where the
standing-doll blend lives: a `RigDef.doll` rig slerps drawn bones toward the
doll's streamed parts by `1 − tone`, read off the sim's replicated tone word
rather than any envelope of the renderer's — schizo ADR 0026 R2, ADR 0006) and its `rig/`
modules: `tuning.ts` (feel constants + pose tables),
`types.ts` (per-instance state + `RigInst`, including `BodyScale` — the
per-character size factors every metre-valued constant multiplies by), `ctx.ts`
(`PoseCtx`: shared scratch + pose toolkit), `ik.ts` (two-bone IK), `foot-ik.ts`
(foot-plant locomotion IK, by-ref `PoseCtx`), `morph.ts` (the SIZE mechanic's
render half, ADR 0007 — a per-instance scaled skeleton + scaled doll tracks;
returns the shared rig OBJECT unchanged at the identity morph, which is both
the byte-identity guarantee and why a default pawn allocates nothing),
`poses.ts` (FK locomotion generators — gait/air/idle),
`moves.ts` (the movement REGISTRY — declared suppressions, the stock set, and
`moveFrame`), `states/` (one module per movement state: `hang.ts` = hang+mantle — the lean into the wall, the corner grip and the reach past a ledge's end, and a mantle that places its own feet and hands them to the foot IK (ADR 0112), `vault.ts`,
`wallrun.ts`, `wallclimb.ts` = the run UP a wall (ADR 0109 — pitches the root
about the feet, runs the gait on `gaitSpeed` = |vy|), `swim.ts` and `fly.ts` =
the two moves that only TURN the root (a prone swimmer, a flier pitched into
its travel — ADR 0106) and own no pose, `air.ts` = airborne reach telegraph), `overlays.ts` (always-on
body language: crouch/momentum/land/recoil/flinch/aim/wall-avoid/wall-brace —
flinch decodes the action lane's FLINCH block, combat HIT-2 — rigs WITH
`RigDef.doll` tracks skip this FK flinch for the driver's physical blend),
`actions.ts` (the STOCK triggered one-shots — a def's own live on
`RigDef.actions` and are consulted first; a rigged def's ids belong in the
reserved 32-up range, because a low id here collides with these), `clips.ts`
(the older hand-authored euler clip format — prefer baked tables). Then `batches.ts` (ADR 0126 — the static-skin batches, one per (material × 48 m
map cell) with per-INSTANCE culling deliberately OFF, because compaction is what
needs an instance mapping and that mapping can reach the GPU a frame late (it
did, and rocks flipped shapes); the cell carries the culling instead. `?batch=off`.
When `models.ts`
latches a skin `static`, its meshes move into one `BatchedMesh` per
(material, shadow flags, layer, renderOrder) and the emptied root leaves the
scene graph. `perObjectFrustumCulled` is the property the whole thing rests on
— three tests every instance on its own bounds, including from
`onBeforeShadow`, which is what one `InstancedMesh` per archetype lost and was
reverted for. A mesh whose material has a `positionNode` is REFUSED and drawn
loose: batching assigns the instance matrix into `positionLocal`, so the tree
leaves' sway would read the height above the batch origin instead of the
card's own. Note what it does NOT change — the WebGPU backend still loops
`draw()` per surviving instance, so `info.render.drawCalls` and the probe are
unmoved; the saving is one binding + node-graph update instead of hundreds),
`pools.ts` (instanced prim draw; per-def custom-material pools are
the schizo ADR 0016 seam — `ViewDef.partMaterial` extends it per PART so tyres/rims
take their own material without repainting the hull; `overrideRot`/
`overrideScale`, read in `writeMatrix`, are the render-only spin + world-axis
squash seams; virtual instances are the rig's bones — write them through
`setVirtualFrom` (by reference) rather than `setVirtual`'s array form, which
allocated two throwaway arrays per bone per posed body; a `profile` prim — an
outline extruded to a thickness, ADR 0113 — is built at true size by
`makeProfileGeometry` and pooled per distinct outline, which is what the guns
are drawn from), `cel.ts` (the stock BotW cel material + the
normalView fix for three r185's object-space toon bug — drop the model
when upstream fixes it; `makeCelMaterial({colorNode,rimStrength})` is the
seam `tire.ts` reuses to stay in the toon style), `sky.ts` (the procedural sky as world-composable
parts — `SkyPalette` → pure `resolveSky` with the derived couplings
(fog=horizon, hemi fill, ONE sunDir) → live uniforms → gradient/sun/cloud
node factories, schizo ADR 0017), `view.ts` (WebGPU-ONLY renderer behind the
navigator.gpu door schizo ADR 0015; `defaultEnvironment` = thin composition of
sky + fog + `defaultLights` + `defaultGrid` returning a live `Environment`
handle — the grid is a DEV convenience the stock composition includes and a
world is free to drop (this one removes and disposes it, which is not the
same as hiding it: an invisible object still rides every traversal and
shadow pass); bloom post stack — `View.render()` is the frame call, never
`renderer.render`; GOTCHA: `THREE.Points` is 1 px on WebGPU, use sprites.
The `Environment` handle a world RETURNS is the reactive seam (ADR 0016):
`update(EnvFrame)` runs every frame before the draw and `settings` puts named
choices in the ` sidebar — drive uniforms from `update`, never rebuild the
post graph, or you have re-created ADR 0011's headlight stall at the pipeline
level. `View.scenePass` is exposed because MSAA is a render-target property,
so a world that changes it must build a fresh `pass()` and dispose this one),
`models.ts`/`avatar.ts`/`audio.ts` (the asset-binding view systems — each
keeps the SAME hand-rolled lifecycle: scan for wanting entities, a
`pending` reserve so an async load never double-binds, a despawned-
mid-load check AFTER the await, and a drop sweep for dead ids; copy that
shape for a new system — a shared base class was considered and declined,
the three binders differ in semantics.
GOTCHA, and it is the one that bites: when an avatar binds, **the drawn
skeleton is no longer the prim one**, and anything that hangs off a bone has
to follow. The prim bone and the avatar's are 0.30 m apart at the chest on a
stylised VRM — a wielded gun beside the hand, a pack behind the back. The
seam is `RigRenderer.avatarBones`, a rig-OWNED map that `avatar.ts` fills
each retarget: per bone, the rigid move from the prim's frame to the drawn
one, plus the proportion ratios `fitGearOffset` needs to rebuild a
`SlotDef.boneOffset`.
It is one frame stale by construction — the rig draws before the retarget —
so it publishes a whole TRANSFORM, never a pair of positions to subtract, or
a fresh prim bone would get paired with a stale avatar bone and the answer
would depend on entity iteration order. ADR 0007 has the measurements),
`camera.ts` (shoulder cam + framing + the drive-vehicle FOV/roll juice),
- `shots.ts` — the camera as a stack of shots (ADR 0114): `Shot`, `ShotBook`, `CameraBrain`, the FOV policy (`vfovFor`), `anglesOf` for the handback. A player shot never turns the camera; only a camera-owned shot may, and it hands the angles back. The game's book is `content/world/camera.view.ts`.
`chase.ts` (THE DRIVEN VEHICLE'S CAMERA. `chaseRecenter` eases the LOOK back
behind the hull once `InputController.lookIdle` passes the delay — a nudge
through `addLook`, never a rig-private yaw, so the look angle keeps one owner
and a custom `CameraRig` inherits it (ADR 0103). `chaseDistance` measures how
far back to sit from the vehicle's OWN parts rather than a flat metre value —
a length here put the camera 0.7 m past a 5 m truck's tailgate, and a
proportion cannot go stale when content adds a bigger vehicle; measured once
on entry, never per frame. The other half of that fix is `OrbitCamera.shoulder`,
which zeroes the LATERAL framing while driving and leaves the vertical
composition alone — the shoulder shift keeps a pawn off the crosshair and a
vehicle has neither; ADR 0104), `aim.ts` (aim-true cursor / crosshair),
`fx.ts` (muzzle flash + muzzle light — the light is constructor-built and
dimmed by intensity, never toggled: a light-count change recompiles every
pipeline, ADR 0011 — tracers, surface-keyed sprite impact puffs — HDR colors
are what bloom; Points are 1 px on WebGPU, hence sprites), `impacts.ts`
(the marks a shot leaves, ADR 0067: `BulletHoles` — the skids.ts recipe as
normal-oriented scorch quads on `still` hits — and `CasingFX`, instanced
brass with a one-probe floor bounce), `blood.ts` (ADR 0070: the layered read
of a flesh hit — GPU-ballistic drops/mist in ONE instanced draw off the
dust.view.ts pattern, probe-scheduled splat decals through a seeded atlas
with in-shader drying, growing pools keyed off the replicated DEAD flag;
still-surfaces-only is enforced by createApp's probe wrapper, never learned
here).

The VEHICLE render systems (all DERIVED from replicated state, zero wire data —
the lamps/spin pattern): `vehicleSlip.ts` (pure per-wheel + hull slip from body
velocity — the shared "is this wheel sliding", headless-tested cores),
`vehicleFx.ts` (`VehicleFxState`: the once-per-frame slip + the tire-HEAT model
that smoke thickness and mark darkness key off, so they BUILD and LINGER),
`emitters.ts` (continuous + burst billboard particles — burnout smoke / exhaust
/ the layered afterfire, with a body-frame `jet`; `soft` = depth-fade sprites),
`skids.ts` (world-space TSL soft-decal tyre marks, heat-gated + surface-tinted),
`puff.ts` (the shared soft-radial + tread canvas textures), `tire.ts`
(procedural cel tyre + alloy-rim materials, bound per wheel via `partMaterial`),
`wheels.ts` (`WheelSync`: wheel truing against joint flex + the load-driven tyre
squash), `spin.ts` (steering-wheel spinner), `lamps.ts` (headlight/brake
re-tint). The surface-keyed FX and the sim-side grip model (schizo ADR 0022) both read
the schizo ADR-0021 `RaycastHit.surface` tag off a per-wheel down-probe.
