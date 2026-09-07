# Glossary

The vocabulary the codebase assumes. Skim it once; refer back often. Terms are
grouped, not alphabetized, so related ideas sit together.

## Entities & structure

- **Game mode** — what a RUN is: who owns the population, and which readouts
  exist. Declared in `content/modes/`
  ([ADR 0042](decisions/0042-a-game-mode-declares-its-world-and-its-hud.md));
  `survival` (waves, the shipped game) and `sandbox` (a fixed crowd, no waves)
  today. A mode owns the population layer only — the map is
  `content/world/`'s, and is the same under every mode. Chosen once at boot
  (`?mode=`, or the title screen's Play list — ADR 0119); a match always runs the
  default.
  ⚠ **Not the same "mode" as** [ADR 0021](decisions/0021-a-mode-owns-its-inputs.md)'s,
  which is an exclusive INPUT context (`gameplay` / `vehicle` / `build` /
  `menu`) deciding which verbs a button can reach — nor the sense in "ragdoll
  is a MODE of the doll" below. Three axes, one overloaded word: this one is
  the rules, that one is the controls, the third is the body. In prose, write
  *game mode* for this one.
- **Category** — a folder directly under `content/` holding related things and
  the `kit.ts` they share: `weapons/`, `creatures/`, `vehicles/`, `scenery/`.
  Every entity folder lives in one ([ADR 0057](decisions/0057-a-thing-lives-in-a-category-and-the-studio-reads-the-tree.md));
  `pawn/` is the one deliberate exception, being the player rather than one of
  a kind. P1 stops the folders importing each other, so the kit is the only
  place two of them may share code. `site/test/registered.test.ts` pins both
  halves.
- **Placement** — one line of `content/world/layout.ts`: a def name, a
  position, an optional yaw, spawn params, a `note`, and — for a closed shell —
  the `exclude` box no body may spawn inside, held RELATIVE to the position so
  it moves with the building. The map is a table of these
  ([ADR 0056](decisions/0056-the-map-is-a-table-the-studio-edits.md)), and
  `/studio/world/` edits it.
- **Entity** — the unit of everything in the world: a prim assembly + optional
  script. Players, crates, cars, weapons, the ground, ragdolls are all entities.
  Defined with `defineEntity(...)` in `content/`.
- **Def / EntityDef** — an entity's static description: `parts`, `joints`,
  `seats`, `state`, `rig`, `wieldable`, handlers. Canonical shape:
  [`entity/def.ts`](../packages/engine/src/entity/def.ts).
- **Prim** — a primitive shape (`box`/`sphere`/`cylinder`/`capsule`/`cone`,
  `PrimGeom`). Both colliders and render meshes are prims; the renderer draws
  each shape from an instanced pool.
- **Part** — one rigid body of an entity, with a `PrimGeom` collider and a
  local pose. An entity is one or more parts.
- **Joint** — a constraint between two parts (`fixed`/`revolute`/`prismatic`/
  `spherical`). Contacts between jointed parts default OFF.
- **Pawn** — the entity a player possesses and controls (the character). Still
  just an entity: `@schizo/body` supplies the machinery (script + `moves/` +
  `abilities/` + humanoid rig), and each world assembles its own thin def in
  `content/pawn/` with its own tuning (schizo ADR 0002).
- **Prefab** — a built weld/hinge assembly captured into a runtime
  `PrefabData` def and replicated via a `defineDef` op, so it spawns like
  built-in content. Pure structure (no scripts). The engine ops survive the
  port; fy's capture UI (weld tools + the P key) was not ported — a world can
  rebuild it on `ToolActions`.

## Sim & determinism

- **Tick** — one 60Hz sim step. Fixed timestep; the clock never varies.
- **Op** — an ordered structural mutation (spawn/despawn/joint/possession/
  freeze/define-def) applied at a tick boundary. Same op stream ⇒ identical worlds.
- **Determinism domain** — the code replayed bit-for-bit on every peer:
  `packages/engine/src/{sim,entity}` (+ the shared `body.ts`/`math.ts`),
  `packages/body/src`, and a world's `content/**` sim files
  (`*.view.ts`/`view.ts` are exempt — render domain). Only IEEE-exact math
  allowed; enforced by the engine's determinism-guard test + `npm run check`.
- **`dSin` / `dCos`** — bit-identical trig (fdlibm polynomials over exact ops).
  Mandatory in the determinism domain; `Math.sin`/`cos` are banned there.
- **Hash** — a checksum of the neutral world state the server and clients compare
  to detect desync. Determinism makes desyncs provable, not suspected.
- **`ctx`** — the capability handle a script sees ([`entity/ctx.ts`](../packages/engine/src/entity/ctx.ts)):
  bodies, raycast, motors, spawn, rng, setAnim. No clock, network, DOM, or renderer.
- **`BodyCap`** — a handle to one rigid body (own or, via raycast, another
  entity's): read pose/velocity, apply impulses, set transform, query
  `wieldable()`/`jointed()`/`heldByOther()`.

## Networking & authority

- **The hub** — the authoritative replica: owns the world, runs every
  script, broadcasts ops + snapshots (protocol v8, [netcode.md](netcode.md)).
- **Interaction ownership (holder)** — what "authority" means since v4: a
  client claims what it physically interacts with so the hub's snapshots
  stop fighting its prediction of those entities. `effectiveHolder(ent)` =
  the hub itself when authoritative, else optimistic-local, else
  possessor, else confirmed `authHolder`.
- **Possession** — the strong, hub-arbitrated grip (a driver over a
  vehicle, a player over their pawn). "Never steal a possessed entity."
  Set via ops (`reqSeat` → `possess`), not by scripts directly.
- **Optimistic take** — interacting with a *neutral* dynamic entity claims
  it locally at once, while the hub confirms; races resolve identically
  because the hub orders claims.
- **Island** — a set of entities connected by contact. A take spreads
  through an island (touch a crate, you predict its pile); a rested island
  publishes exact state and releases back to neutral (the one validated
  client write).
- **Neutral** — an entity no one holds. Its script runs on every replica
  (deterministic), so an at-rest neutral world streams nothing.
- **Snapshot** — the hub's ~20 Hz binary broadcast of the awake world;
  clients interpolate between them and the **Predictor** reconciles the
  local pawn against them ([predict.ts](../packages/client/src/net/predict.ts)).
- **Interest** (ADR 0028) — the per-client filter on the STATE lane: the hub
  collects the awake world once, then sends each client only what is near
  its pawn (enter/drop radii with hysteresis, which must ENCLOSE the world's
  population band). Never applied to the op lane, so every client always
  agrees about what EXISTS. Out of interest a replica freezes at its last
  pose rather than despawning, and gets one untrimmed corrective when it
  comes back.
- **Settled-tail trim** — the hub stops sending an entity's trailing parts
  once they have been bit-identical for `STREAM_STILL_HOLD` ticks; the
  receiver applies parts positionally and leaves un-sent ones alone. What
  makes a hibernating creature cheap on the wire (14 parts → 1). Its
  assumption — "the receiver has already seen the pose this part settled
  at" — is what interest management had to repair per client.
- **Quantized single part** (protocol v8) — the one-part common case (a
  hibernating creature's unjointed capsule) rides a compact encoding, ~67 →
  ~32 B. Multi-part lists stay exact f32: re-seating a JOINTED, MOTORED
  assembly off-grid pumps its joints, which is what protocol v7 retreated
  from. The part COUNT carries nothing but the count — packing a flag in
  its high bit shipped an outage.
- **State lane vs. op lane** — see [architecture.md](architecture.md#the-entity-model-the-tick-the-two-lanes).
- **Jitter buffer** — per-sender playout buffer that turns bursty, lossy remote
  state into smooth motion (adaptive delay + error smoothing).
- **Derived state** — a value a replica can compute from what it already has, so
  it is *never streamed*. Rig poses, seated-rider position (`ridesOwnerSeat`),
  carry/wield arm reach. The central netcode discipline ([netcode.md](netcode.md)).
- **Hit op** (schizo ADR 0014) — the sequenced op a landed shot rides: the shooter's replica bakes its raycast facts into
  `ctx.requestHit` → `reqHit` → the hub orders it → the TARGET's `onHit` runs
  wherever its script runs (its authority; every replica when neutral).
  `EntityDef.onHit` is the opt-in (`BodyCap.hittable()`); entities without it
  take plain shooter-side impulses. What a hit *means* — hp, flinch, death —
  is entirely the target's script; the engine carries `amount`/`impulse`/
  `kind` untouched.
- **Flinch block** — `AnimAction` ids 8–31: a directional hit reaction packed
  as `FLINCH_BASE + zone*8 + octant` (`flinchAction`/`decodeFlinch`), so
  direction + zone replicate inside the one-shot id with zero new wire
  fields. Octant = the body-local direction the hit came FROM (0 = ahead,
  clockwise); zone = head/chest/legs. New actions start at 32.

## Rendering & animation

- **WebGPU door** (schizo ADR 0015) — rendering is WebGPU-only; `makeView` gates on `navigator.gpu` BEFORE
  constructing the renderer (an unguarded `WebGPURenderer` silently falls
  back to WebGL2 — the exact dual path refused) and shows a full-screen
  "WebGPU required" statement, then throws. Points draw 1 px on this
  backend — visible particles are sprites or instanced quads.
- **TSL** — three's Three Shading Language: composable node materials
  compiled to WGSL. The blessed world material path (schizo ADR 0016):
  `ViewDef.material` gives a def's prims their own instanced pools; the exit
  sign's unlit green plate is the shipped example (the wisp's glow was the
  original proof entity, deleted 2026-09-01). `npm run check` bans `three/*`
  from sim files.
- **Cel material** — the stock BotW-flavored look (`render/cel.ts`): 3
  soft light bands via a ramp texture (shade lifted, cool side from the
  hemisphere light), warm fresnel rim. HDR color past the bloom threshold
  (>1.15 linear) is what makes a surface glow.
- **Entity folder** — a directory under `content/` containing
  `entity.ts`: the COPY-PORTABLE unit of world content (schizo ADR 0018).
  `npm run check` enforces that nothing imports from inside another
  entity folder and no world file imports outside `world/`; shared world
  code lives beside the folders (a category `kit.ts`), machinery a second
  world needs becomes a package (pawn, vehicle).
- **Sky palette / Environment** — the stock environment is composable
  parts (schizo ADR 0017):
  `SkyPalette` (Tier-1 data) → `resolveSky` derives the couplings (fog
  color = horizon, hemi fill, ONE `sunDir` for dome disc + shadow light)
  → TSL uniforms + `skyGradientNode`/`sunNode`/`cloudsNode` factories
  (Tier-2 parts). `defaultEnvironment(view, palette?)` composes them and
  returns the live `Environment` handle; the `environment` hook replaces
  everything (Tier 3).
- **Pool** — an instanced draw batch per prim shape (per def × shape when
  the def brings its own material); the renderer never allocates
  per-object meshes for prims.
- **Rig** — a render-only prim-bone skeleton (`RigDef`) posed procedurally each
  frame from replicated state. `pose: 'biped'` animates; `pose: 'static'` rides
  the body rigidly (weapons). Sim never reads a rig.
- **Bone** — one prim in a rig, parented in a chain with a pivot/offset and
  optional base rotation.
- **Anim intent** — render-only animation intent on the state stream for
  stances the physics can't show, in three parts: **AnimState** (the
  mutually-exclusive base pose — `NORMAL`/`HANG`/`MANTLE`/`VAULT`/…),
  **AnimFlags** (orthogonal modifier bits — `CROUCH`/`WIELD`/`AIM`), and
  **AnimAction** (a fire-and-forget one-shot — an emote/melee, via
  `ctx.triggerAnim`). Written by `ctx.setAnim`/`ctx.triggerAnim`. Never hashed,
  never read by sim logic.
- **Ragdoll** — since schizo ADR 0027, a MODE of the pawn's own standing doll, not
  an entity: a crash-grade jolt unlocks the doll's root, everything collides,
  the capsule ghosts and follows the pelvis, and the behavior stack acts the
  crash out (`AnimState.RAGDOLL` blends the whole drawn body to the doll).
  One identity, zero ops, works on parked NPCs. A DEATH is the same mode
  with a corpse timer (`deadTicks`): no get-up, tone drain + wound clutch,
  inline respawn. (The crash-double swap that preceded schizo ADR 0027 —
  spawn/ghost/possess-seat — is retired; its hub flow sits dormant, and
  removing it is an ADR rather than a cleanup because `reqRagdoll` is a wire
  message. See STATUS.md, "Deliberately not done".)
- **Standing doll** — the thirteen ghosted physics parts every pawn carries
  (schizo ADR 0026, `packages/body/src/doll.ts`): root locked and pinned to the
  capsule, muscles tracking the sim **drive pose**. Ghosted =
  collision-group empty filter: no contacts AND no ray hits. Hits land on
  it physically; the rig reveals it through the tone blend. Since schizo ADR 0027
  it is ALSO the crash ragdoll (see **Ragdoll**).
- **Tone** — the 0..1 per-region muscle dial (schizo ADR 0026): 1 = tracks the
  target pose exactly (drawn pose is 100 % rig — the goldens' precondition),
  0 = dead weight. Hits dip the struck region's tone; recovery is a ramp
  back to exactly 1. Drawn bone = slerp(rig, doll, 1 − tone).
- **Wieldable** — an entity marked as a hand-held weapon (`WieldSpec`: muzzle,
  grip, grip socket). The wielder's script pins the body; the rig reaches the arm.
- **Gear / slot / attach** — the body-attachment system. A wearer's
  `EntityDef.slots` names spots with fit TAGS + anchors; an item's
  `EntityDef.attach` says which tags it fits; `EntityInst.gear` (slot → item,
  op-replicated via `reqGear`, hashed) says who wears what. Worn items are
  sensors and their pose is DERIVED per replica (the rider-pin sibling) —
  zero stream. Q stows/draws, E wears.

## The horde

- **Horde** — a crowd of creatures treated as one system, not a sum of
  members (ADR 0012): shared budgets, a crowd LOD, a population director.
  The rules live in `content/creatures/kit.ts`; the contract in
  [horde.md](horde.md).
- **Director** — the bodyless, hub-driven population/pacing entity
  (`content/creatures/director/entity.ts`): maintains the population against
  its caps, places spawns unwitnessed and behind-biased, publishes flow-field
  goals, and runs the build-up/peak/relax pacing machine.
- **Hibernate** — the doll LOD (ADR 0009): far from every pawn (or deep
  enough in the crowd, ADR 0012), a creature's 13 doll parts are parked
  asleep and its brain thinks on a stride; the capsule alone carries the
  walk and the rig owns the whole drawn pose. ~0.026 ms/tick per body
  instead of the doll's full price.
- **Creature LOD** — distance-based policy, not capability removal
  (ADR 0010): `CreatureLod` (`sleepDist`/`wakeDist`/`trailDist`/
  `hideRanks`/`stride`) in the creature kit decides when a doll hibernates
  and how coarsely the brain runs. A hibernated creature can still do
  everything — it just isn't paying for it right now.
- **Attack / tumble budget** — horde-wide concurrency caps (`claimAttack`,
  `askQuietTumble` in the kit): at most N simultaneous windups so a crush
  telegraphs instead of walling, at most N loud ragdolls so a pile-up stays
  affordable. World-scoped state keyed on `ctx.worldKey` (ADR 0027).
- **Dismemberment** — a limb is a row in a table (ADR 0015): a per-joint
  damage ledger (`st.limb`), permanent within a life. At `LIMB_HP` the limb
  is RUINED — and what happens then is a content choice (`LIMB_DETACH`).
  Every zombie in this kit takes the default: the limb goes SLACK, hanging
  off a joint that is still there, because a VRM bone is welded to its
  parent and a severed one cannot travel. A def that opts in, or a spawn
  passing `{ detach: true }`, still severs for real (`ctx.requestDetach`,
  sequenced on the wire) and the piece runs its own retirement clock.

  Every clause here was once the opposite. The ledger "survived the
  rise-again" and dismemberment was "the horde's only permanent progress —
  you cannot kill them for good". There is no rise-again now (`corpse.ts`),
  you can kill them for good, and the default is not to sever at all.
