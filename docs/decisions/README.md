# Decisions — the ADR index

Every non-obvious call gets a numbered record here, cited from code
(`// ADR 0002: …`). This list stays complete.

## Two numbering systems — read this before following a citation

Citations come in two forms, and the prefix is what tells them apart:

- **`ADR 0002`** (bare) — *this* repo. The table below.
- **`schizo ADR 0018`** (repo-prefixed) — an **ancestor's** ADR, carried
  over with the code it explains. The cited ones live in
  [`ancestors/`](ancestors/).

The numbers overlap and mean different things: this repo's 0007 is
"bodies come in sizes"; schizo's 0007 is the vehicle kit. Always read the
prefix. A bare number never refers to an ancestor.

## Prehistory

This kit distills three earlier attempts. Their ADRs are its prehistory:

- **fy** — the game whose repo shape this kit copies; determinism,
  sim/view split, copy-portability all born there.
- **tapestry** — fy inverted into a framework; entity folders as copy
  units, WebGPU-only, the vehicle-kit extraction and its revert (the
  two-consumer lesson).
- **schizo** — tapestry re-aimed at the authoritative model; the active
  ragdoll, one body. Its PLAN.md v4 is the blueprint this kit executed.

Those repos are not public. Every ancestor ADR this codebase actually
cites has been copied into [`ancestors/`](ancestors/) so the citation
resolves without them — 21 records, unedited, each with a header saying
what it is. Their internal paths and commands are the ancestor's; the
*decision* is what carried over.

## This repo

| # | Title |
|---|---|
| [0001](0001-distilled-from-schizo.md) | Distilled from schizo: one site, packages or content, no codegen |
| [0002](0002-authoritative-server.md) | The authoritative server, and what survived of authority |
| [0003](0003-the-world-is-content.md) | The world is just another content folder |
| [0004](0004-no-learned-motion-in-the-sim.md) | No learned motion in the sim domain; bake offline or not at all |
| [0005](0005-moves-are-declared-not-named.md) | Movement states declare what they suppress; the driver stops naming them |
| [0006](0006-tone-is-replicated.md) | Muscle tone is replicated, not re-guessed by the renderer |
| [0007](0007-bodies-come-in-sizes.md) | Bodies come in sizes: the per-region morph returns |
| [0008](0008-the-proximity-sense.md) | The proximity sense: `ctx.nearby`, so a body can brace before impact |
| [0009](0009-the-doll-hibernates.md) | The doll hibernates: an audience-aware LOD for the standing doll |
| [0010](0010-creature-lod-is-distance-not-capability.md) | Creature LOD is DISTANCE, not capability |
| [0011](0011-a-light-is-built-once-and-dimmed.md) | A light is built ONCE and dimmed, never added and removed |
| [0012](0012-the-horde-is-not-a-sum-of-creatures.md) | The horde is not a sum of creatures: depth LOD and the attack budget |
| [0013](0013-flow-over-procedural-ground.md) | Flow over procedural ground |
| [0014](0014-the-drawn-gun-rides-the-drawn-hand.md) | The drawn gun rides the drawn hand (wield contact; aim-true ballistics carry the truth) |
| [0015](0015-a-limb-is-a-row-in-a-table.md) | A limb is a row in a table: dismemberment without a mesh pipeline |
| [0016](0016-the-look-reacts-but-the-pipeline-is-built-once.md) | The look reacts, but the pipeline is built once |
| [0017](0017-the-ui-draws-itself-last.md) | The UI draws itself last: an in-scene interface, composited after the grade |
| [0018](0018-bindings-are-client-side-and-contextual.md) | Bindings are client-side and contextual, and focus is a layout concern |
| [0019](0019-aim-assist-moves-the-crosshair.md) | Aim assist moves the crosshair, never the bullet |
| [0020](0020-high-ground-is-content-not-a-navigation-hole.md) | High ground is content, not a navigation hole |
| [0021](0021-a-mode-owns-its-inputs.md) | A mode owns its inputs; an action declares how it reaches the frame |
| [0022](0022-controls-are-split-by-device.md) | Controls are split by device, behind a sub-tab strip |
| [0023](0023-one-path-into-the-hands.md) | One path into the hands, one path out |
| [0024](0024-a-weapon-seats-on-the-body.md) | A weapon seats on the body, not on the capsule |
| [0025](0025-first-person-is-a-different-pose.md) | First person is a different pose, not a corrected one |
| [0026](0026-a-pickup-you-did-not-ask-for.md) | A pickup you did not ask for |
| [0027](0027-world-scoped-content-services-key-on-worldkey.md) | World-scoped content services key on `ctx.worldKey` |
| [0028](0028-interest-is-a-filter-on-the-state-lane.md) | Interest is a filter on the state lane, never on the op lane |
| [0029](0029-a-match-is-a-durable-object.md) | A match is a Durable Object |
| [0030](0030-input-timing-adapts-to-the-measured-connection.md) | Input timing adapts to the measured connection |
| [0031](0031-the-contact-lane-and-the-visible-reload.md) | The contact lane, and the visible reload |
| [0032](0032-the-doll-is-not-on-the-wire.md) | The doll is not on the wire — **proposed** |
| [0033](0033-a-headshot-death-may-not-go-to-zero-tone.md) | A headshot death may not go to zero tone |
| [0034](0034-a-local-teleport-snaps-the-render-window.md) | A local teleport snaps the render window |
| [0035](0035-a-thumb-is-the-left-stick.md) | A thumb is the left stick |
| [0036](0036-a-wave-is-a-quota-and-a-clear.md) | A wave is a quota and a clear, and a death is reported |
| [0037](0037-a-shot-is-resolved-once.md) | A shot is resolved once, and scheduled where it matters |
| [0038](0038-the-op-margin-tracks-need.md) | The op margin tracks need, not fear |
| [0039](0039-the-puppet-leads-the-stream.md) | The puppet leads the stream, briefly — **not yet watched live** |
| [0040](0040-a-corpse-tells-its-story-on-the-anim-lanes.md) | A corpse tells its story on the anim lanes |
| [0041](0041-a-billboard-discards-or-ao-reads-its-corners.md) | A billboard discards, or AO reads its corners |
| [0042](0042-a-game-mode-declares-its-world-and-its-hud.md) | A game mode declares its world and its HUD |
| [0043](0043-the-frame-cap-is-not-a-graphics-tier.md) | The frame cap is not a graphics tier |
| [0044](0044-ao-is-retired-where-its-estimate-stops-being-valid.md) | AO is retired where its estimate stops being valid, not where the fog hides it |
| [0045](0045-the-island-poll-is-gated-by-occupancy.md) | The island poll asks the JS side first |
| [0046](0046-the-crowd-wears-one-draw.md) | The crowd wears one draw |
| [0047](0047-a-far-walker-is-a-phantom.md) | A far walker is a phantom |
| [0048](0048-a-parked-vehicle-sleeps.md) | A parked vehicle sleeps |
| [0049](0049-a-wallet-is-the-account.md) | A wallet is the account, and gold has one database |
| [0050](0050-overload-degrades-on-purpose.md) | Overload degrades on purpose |
| [0051](0051-the-solver-split-probe.md) | The solver split, probed and killed |
| [0052](0052-audio-emitters-live-outside-the-scene-graph.md) | Audio emitters live outside the scene graph |
| [0053](0053-multiplayer-is-parked-not-deleted.md) | Multiplayer is parked, not deleted |
| [0054](0054-a-mood-is-a-table-the-clock-reads.md) | A mood is a table the clock reads |
| [0055](0055-the-studio-wears-the-games-ink.md) | The studio wears the game's ink |
| [0056](0056-the-map-is-a-table-the-studio-edits.md) | The map is a table the studio edits |
| [0057](0057-a-thing-lives-in-a-category-and-the-studio-reads-the-tree.md) | A thing lives in a category, and the studio reads the tree |
| [0058](0058-a-reload-is-the-window-a-clip-fits-through.md) | A reload is the window a clip fits through |
| [0059](0059-the-sight-line-is-the-contact-point.md) | The sight line is the contact point |
| [0060](0060-a-corpse-leaves-the-solver.md) | A corpse leaves the solver |
| [0061](0061-the-drawn-body-is-one-body.md) | The drawn body is one body |
| [0062](0062-the-snare-wears-a-posture.md) | The snare wears a posture |
| [0063](0063-a-hanging-body-hangs.md) | A hanging body hangs |
| [0064](0064-a-dropped-frame-is-not-a-dead-loop.md) | A dropped frame is not a dead loop |
| [0065](0065-the-avatar-is-a-different-body.md) | The avatar is a different body |
| [0066](0066-a-weapon-declares-its-own-shot.md) | A weapon declares its own shot |
| [0067](0067-a-bullet-leaves-a-mark.md) | A bullet leaves a mark |
| [0068](0068-a-one-shot-rings-out.md) | A one-shot rings out |
| [0069](0069-a-bullet-finds-the-part-it-hit.md) | A bullet finds the part it hit |
| [0070](0070-a-flesh-hit-bleeds-onto-the-world.md) | A flesh hit bleeds onto the world |
| [0071](0071-the-reticle-reads-everywhere.md) | The reticle reads everywhere, and the highlight speaks the world's ink |
| [0072](0072-the-waves-pick-the-mood.md) | The waves pick the mood |
| [0073](0073-a-gun-earns-its-reaction.md) | A gun earns its reaction, and the snap says which way |
| [0074](0074-a-swing-is-a-window-the-body-fills.md) | A swing is a window the body fills |
| [0075](0075-studio-poses-with-constants-and-a-cheap-scrub.md) | The studio poses with constants, overlays, and a cheap scrub |
| [0076](0076-the-studio-is-the-level-editor.md) | The studio is the level editor; the game has no build mode |
| [0077](0077-fire-is-a-ramp-a-particle-walks.md) | Fire is a ramp a particle walks, and a worn thing asks its wearer |
| [0078](0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md) | A fall is not a leap, and thrust is a force |
| [0079](0079-a-plume-is-born-where-you-can-see-it.md) | A plume is born where you can see it, and moves with what made it |
| [0080](0080-a-flame-is-a-tongue-not-a-disc.md) | A flame is a tongue, not a disc |
| [0081](0081-velocity-says-how-fast-acceleration-says-what-is-being-done-to-you.md) | Velocity says how fast; acceleration says what is being done to you |
| [0082](0082-the-air-belongs-to-the-clips.md) | The air belongs to the clips: a jump's legs are authored at every speed |
| [0083](0083-a-jump-winds-up-on-the-ground.md) | A jump winds up on the ground |
| [0084](0084-the-air-is-one-volume.md) | The air is one volume |
| [0085](0085-the-gather-belongs-to-the-ground.md) | The gather belongs to the ground, and a fall never took off |
| [0086](0086-the-awake-doll-crosses-into-wasm-less.md) | The awake doll crosses into wasm less, and the engine stops asking sleepers if they are asleep |
| [0087](0087-eight-solver-iterations.md) | Eight solver iterations, probed and killed |
| [0088](0088-a-skipped-frame-glides.md) | A skipped frame glides |
| [0089](0089-the-edge-is-what-hits.md) | The edge is what hits |
| [0090](0090-the-arm-goes-where-the-actor-s-went.md) | The arm goes where the actor's went |
| [0091](0091-a-move-that-keeps-the-bob-keeps-the-ground-gait.md) | A move that keeps the bob keeps the ground gait |
| [0092](0092-a-wind-up-that-outruns-its-own-blow.md) | A wind-up that outruns its own blow |
| [0093](0093-the-axe-swings-like-an-axe.md) | The axe swings like an axe |
| [0094](0094-the-land-rises-out-of-the-mist.md) | The land rises out of the mist |
| [0095](0095-a-wheelchair-is-not-a-small-car.md) | A wheelchair is not a small car |
| [0096](0096-a-ragdoll-lets-go-of-its-seat.md) | A ragdoll lets go of its seat |
| [0097](0097-a-seated-capsule-is-an-anchor-not-a-body.md) | A seated capsule is an anchor, not a body |
| [0098](0098-a-clump-is-a-denser-part-of-a-sward.md) | A clump is a denser part of a sward |
| [0099](0099-a-drift-is-one-species-not-four.md) | A drift is one species, not four |
| [0100](0100-the-air-is-not-the-horizon.md) | The air is not the horizon, and weather does not care what time it is |
| [0101](0101-an-insect-is-a-flight-path.md) | An insect is a flight path, not a model |
| [0102](0102-a-sandbox-is-a-map-not-a-ring.md) | A sandbox is a map, not a ring |
| [0103](0103-the-camera-comes-home-behind-the-vehicle.md) | The camera comes home behind the vehicle |
| [0104](0104-a-vehicle-is-framed-by-its-own-size.md) | A vehicle is framed by its own size, and centred |
| [0105](0105-the-water-is-a-level-not-a-mesh.md) | The water is a level, not a mesh |
| [0106](0106-flight-is-a-pitched-body-and-a-beat-has-a-clock.md) | Flight is a pitched body, and a beat has a clock |
| [0107](0107-the-sprint-s-upper-body-is-the-anime-run.md) | The sprint's upper body is the anime run |
| [0108](0108-a-stop-and-a-cut-at-speed-are-fired-reactions.md) | A stop and a cut at speed are fired reactions |
| [0109](0109-a-run-up-a-wall-and-the-edges-of-one.md) | A run up a wall, and the edges of one |
| [0110](0110-the-write-out-is-a-spring.md) | The write-out is a spring |
| [0111](0111-a-flier-leans-into-its-travel-not-its-facing.md) | A flier leans into its travel, not its facing |
| [0112](0112-a-stop-is-a-transition-and-a-ledge-has-an-end.md) | A stop is a transition, and a ledge has an end |
| [0113](0113-a-gun-is-drawn-from-its-blueprint-and-held-from-the-bank.md) | A gun is drawn from its blueprint, and held from the bank |
| [0114](0114-the-camera-is-a-stack-of-shots-and-the-look-has-one-owner.md) | The camera is a stack of shots, and the look has one owner |
| [0115](0115-a-speed-line-is-a-stamp-not-a-trail.md) | A speed line is a stamp, not a trail |
| [0116](0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md) | A device picks its own tier, and a tier is a pixel budget |
| [0117](0117-resolution-is-a-governor-and-it-only-ever-repairs.md) | Resolution is a governor, and it only ever repairs |
| [0118](0118-a-corpse-may-not-be-teleported-into-a-free-root.md) | A corpse may not be teleported into a free root |
| [0119](0119-the-game-opens-on-the-world-and-play-seeds-it.md) | The game opens on the world, and Play seeds it: the title screen, the empty boot, two loaders and one idle-time warm |
| [0120](0120-a-rock-is-stood-on-where-it-is-seen.md) | A rock is stood on where it is seen: the `convex` hull collider, the shape grown once in the sim domain for both the hull and the skin, stone palettes, families and a stones pass |
| [0121](0121-the-water-mirrors-the-sky-and-the-shore-is-a-gradient.md) | The water mirrors the sky, and the shore is a gradient: the lifted reflected ray, a lit three-stop body, lace foam, the edge faded to the scene, a wider shore, and a planar reflection on HIGH behind its own `Quality` field |
| [0122](0122-the-glass-gets-a-material-and-the-menu-takes-the-frame.md) | The glass gets a material, the menu takes the frame, and a phone gets its own shape |
| [0123](0123-the-fog-has-a-top-not-a-lid.md) | The fog has a top, not a lid: a scale-height layer integrated along the ray (still squared), two colours mixed by share, one definition for the post and the froxel, the volume to 160 m, shafts cut by cloud, wisps off the pools |
| [0124](0124-a-pipeline-is-compiled-before-anyone-is-playing.md) | A pipeline is compiled before anyone is playing: the hitch log (the frame that stalled, with the counters that name it), the warm through the scene pass, and every avatar group built during the beat |
| [0125](0125-a-frame-is-never-one-bad-pixel-from-black.md) | A frame is never one bad pixel from black: the fog's optical depth saturates (one Inf became one NaN pixel and the bloom made it the whole picture), a finiteness test guards the two nodes that spread, and the warm's wait ends on a stall rather than a clock |
| [0126](0126-a-governor-may-only-read-what-it-can-shed.md) | A governor may only read what it can shed, and a scene is not one object per thing: the scatter folds into `BatchedMesh` multi-draws that still cull per placement, the load governor stops reading a catch-up step as overload when there is nothing worth shedding, and the far band's silhouette advances on the far stride at every shed level |
| [0127](0127-a-biome-owns-its-water-and-the-air-stops-thickening.md) | A biome owns its water, and the air stops thickening: the ground's and the water's colours become one `Palette` a second environment can restate, the meadow's pool goes eutrophic (absorption is the identity, the hex is the residue), a mood may light and tint it, the mist layer saturates below the floor so the pools are not erased by the air they sit in, and `Look.fall` splits into speed, size and wet |
| [0128](0128-a-phone-draws-through-webgl.md) | A phone draws through WebGL: handhelds take three's WebGL2 backend, the lattice draws uncompacted and capped, the press and ripple fields step through a render target, the froxel is never built there |

## Ancestors (cited from this codebase)

Copied in unedited from the ancestor repos named above. Cite them **with
the prefix** — `schizo ADR 0026`, never `ADR 0026`.

| # | Title |
|---|---|
| [schizo 0001](ancestors/schizo-0001-sim-view-def-split.md) | Sim/view def split: ops-vs-draw is the rule |
| [schizo 0002](ancestors/schizo-0002-pawn-is-world-content.md) | The pawn is world content |
| [schizo 0004](ancestors/schizo-0004-anim-v1-shape.md) | The v1 animation shape |
| [schizo 0006](ancestors/schizo-0006-body-morph-size-mechanic.md) | Body morph as a size mechanic |
| [schizo 0009](ancestors/schizo-0009-humanoid-profile-is-modules-not-data.md) | The humanoid profile is modules, not data |
| [schizo 0010](ancestors/schizo-0010-take-on-interact.md) | Take on interact |
| [schizo 0011](ancestors/schizo-0011-world-content-hash.md) | The world content hash |
| [schizo 0012](ancestors/schizo-0012-script-state-publication.md) | Script state publication |
| [schizo 0013](ancestors/schizo-0013-hub-driven-lane.md) | The hub-driven lane, and the six-lane entity contract |
| [schizo 0014](ancestors/schizo-0014-hit-op.md) | The hit op |
| [schizo 0015](ancestors/schizo-0015-webgpu-only-rendering.md) | WebGPU-only rendering |
| [schizo 0016](ancestors/schizo-0016-tsl-world-materials.md) | TSL world materials |
| [schizo 0017](ancestors/schizo-0017-world-owned-environment.md) | The world owns its environment |
| [schizo 0018](ancestors/schizo-0018-entity-folders-are-copy-portable.md) | Entity folders are copy-portable |
| [schizo 0020](ancestors/schizo-0020-vehicle-kit-returns-to-world-content.md) | The vehicle kit returns to world content |
| [schizo 0021](ancestors/schizo-0021-surface-tags.md) | Surface tags |
| [schizo 0022](ancestors/schizo-0022-tire-grip-model.md) | The tire grip model |
| [schizo 0024](ancestors/schizo-0024-procedural-skin-over-the-prim-rig.md) | Procedural skin over the prim rig |
| [schizo 0025](ancestors/schizo-0025-one-body-prim-and-vrm.md) | One body: prim and VRM |
| [schizo 0026](ancestors/schizo-0026-active-ragdoll-one-pose-pipeline.md) | The active ragdoll: one pose pipeline |
| [schizo 0027](ancestors/schizo-0027-the-ragdoll-is-the-doll.md) | The ragdoll is the doll |
