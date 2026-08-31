# Architecture — where code lives, and the seams

Open the repo and it's **packages or content**:

```
dead/
├── packages/     the machinery (imported by name: @schizo/*)
├── content/      the things — folder-per-thing, copy-portable, incl. the world
├── site/         the one thin shell that hosts them (vite root)
└── docs/         one question per document — see docs/README.md
```

Both the browser client and the hub embed the SAME deterministic
`SimWorld`; the hub is the one that owns it (docs/netcode.md).

## The map — this list must stay complete

| Where | What | Rule |
|---|---|---|
| `packages/engine` | sim core: SimWorld, ops, entity def/ctx, det math, replay, the wire (`/net`), the check script (`src/check/`) | generic mechanisms only — no entity-specific branches |
| `packages/client` | `createSchizoApp`: WebGPU/TSL render, pools, rigs, avatars, audio, camera/HUD slots, the frame-rate gate (`src/frame-cap.ts`), the Authority seam + session + predictor (`src/net/`) | **derives** from replicated state; never mutates the sim |
| `packages/body` | character machinery: pawn assembly, movement/abilities, the active ragdoll (muscle/drive/behaviors/doll) and the get-up (getup.ts — classification, the roll, the authored sequence, the pins), the humanoid rig views | registers no entity — the site assembles its own pawn |
| `packages/server` | `createHub`: the authoritative hub, runtime-agnostic (no node:, no ws, no fs, injected clock/transport/persistence) + `testkit.ts` (loopback Mirror) | policy from config, never def names hardcoded |
| `packages/stage` | the offline scenario harness (`buildStage` + `scenarios.ts`): a real `SimWorld` + real `RigRenderer` driven by a scripted input timeline, scrubbed by reset-and-replay | ONE harness for two consumers — the goldens digest it, the studio draws it, so a watched scenario is a pinned scenario. Never imported by the game |
| `packages/ui` | ([docs/ui.md](ui.md)) the in-scene interface MECHANISM (ADR 0017): `UiSurface` (own scene + fixed camera + the post composite), angled canvas-textured `Panel`s, `Rect`/`FocusGraph` layout primitives, tracked-text painting, pointer and directional-nav routing | names no colour, panel, tab, readout or key — a game's identity lives in `content/ui/`. The test: *does the file name one of those?* Then it is content |
| `content/ui/` | ([docs/ui.md](ui.md)) COLD LIGHT, dead's interface (ADR 0017): `tokens.view.ts` (the look), the combat HUD, the menu shell and its tabs, the settings schema, dead's default bindings | every file is `*.view.ts` — this is render domain, and the checker classifies content by filename |
| `content/` | one folder per thing (`entity.ts` sim + `view.ts` render + assets), single-file categories (`props.ts`), category kits beside the folders (`vehicles/kit.ts`, `creatures/kit.ts`), **and the world itself** (`content/world/`) | copy-portable units (schizo ADR 0018 — checked): imports only `@schizo/*` + own siblings |
| `content/scenery/` | THE PLAZA'S BUILT GEOMETRY — six folders and a `kit.ts`. `warehouse` (the parkour gym), `platform` ([ADR 0020](decisions/0020-high-ground-is-content-not-a-navigation-hole.md): a sealed 3.0 m perch whose every height is arithmetic off the zombie's reach ceiling, the walker band and the ledge-catch window — `site/test/platform.test.ts` pins all three), `carpark` (3 levels, 7 m driveable switchback, L1 underside 2.9 — the ground floor MUST stay walkable), `workshop` (open west truck bay), `office` (closed, interior stair), `exitsign` (sensors; the glow is view-side). `kit.ts` holds the two things they were all copying: the fixed-prim factory and the tones more than one uses — a building's own wall/cladding/roof stays in its own file, since that is what tells them apart | a category beside the folders (P3), like `weapons/` and `vehicles/`. Fixed parts, no stream, no script; only `exitsign` has a view. Placed by `content/world/layout.ts`, and a CLOSED shell declares its own `exclude` box there ([ADR 0056](decisions/0056-the-map-is-a-table-the-studio-edits.md)) |
| `content/gear/` | THE WORN THINGS — one folder so far, `jetpack`, and it is dead's first wearable at all. A gear item is a single-part def with an `attach` spec and NO script: wearing it is the engine's gear pin, and what wearing it MEANS is a rule in `content/pawn/entity.ts` ([ADR 0076](decisions/0076-the-studio-is-the-level-editor.md)) — so the pack does not know it flies and the pawn does not know what a jetpack is. Single part on purpose: an unjointed multi-part item scatters when dropped | a category beside the folders (P3). No `kit.ts` yet — one thing does not make a category's worth of shared machinery, and P1 will make the wrong place fail when a second arrives |
| `content/weapons/` | THE WEAPONS — the guns (`deagle`, `rifle`, `combat-pistol`), the `axe` (the first melee weapon — [docs/melee.md](melee.md)), a `kit.ts`, a `kit.view.ts` and a `melee.ts`. `kit.ts` is SIM (the magazine rules, `fireShot`'s aim-true hitscan, the shared grip sockets and `WeaponFlags`) and is reached from every `entity.ts`, so it is inside the determinism domain; `kit.view.ts` is the RENDER half — `weaponParts`, the `RigDef.partMotion` driver that cycles a slide or a bolt and drops a magazine ([ADR 0058](decisions/0058-a-reload-is-the-window-a-clip-fits-through.md)). `melee.ts` is the third: SIM, and the one place where a weapon's POSE is its hitbox — the swing chain, the arc (sampled from the same baked clip the drawn body is posed from, so the two cannot drift), the swept-segment hit, and the flag vocabulary ADR 0074's window carries | a category beside the folders (P3), split across the sim/view seam rather than one kit straddling it |
| `content/clips/` | THE CLIP SYSTEM: `table.ts` (generated by the bake), `sample.ts` (the reader), `retarget.ts` (clip → doll joints, SIM) and `rig.view.ts` (clip → drawn rig, RENDER, plus `bakedAction` for the one-shot lane and `addClipToRig`, the ADDITIVE mode — a delta from the clip's own frame 0, for a layer that must not throw away whatever already owns the bone). Shared content module — no `entity.ts`, so any folder may import it | MECHANISM only. Which clip, what drives it and how much authority it takes is POLICY and lives beside the thing deciding (`creatures/clip-gait.view.ts` is the worked example). The recipe is [docs/animation.md](animation.md) |
| `content/modes/` | THE GAME MODES (ADR 0042): `kit.ts` (the `ModeId`/`GameMode` registry, the `?mode=` param, the horde default), `survival.ts` (the shipped game — seeds the Director, waves own the count), `sandbox.ts` (a fixed field, no Director — free roam, and the only LIVE performance instrument), `kit.view.ts` (labels, the per-mode `ModeUi` HUD policy, and the category door) | a category beside the folders, not an entity folder (P3). A mode owns the POPULATION layer only — the map is the world's, and exactly one mode seeds |
| `content/world/` | the curated scene: `layout.ts` (THE MAP AS DATA — every fixed placement, one per line, plus the closed-shell boxes the population authorities are HANDED rather than re-typing; [ADR 0056](decisions/0056-the-map-is-a-table-the-studio-edits.md)), `world.ts` (bootstrap: a loop over that table, then one `seedMode` call), `mood.view.ts` (the look AS DATA — every `Look`, every `Mood`, and the clock that reads them; no `three` in it, [ADR 0054](decisions/0054-a-mood-is-a-table-the-clock-reads.md)), `environment.view.ts` (the wiring: builds once, drives the mood onto uniforms per frame, offers the settings rows), `sky.view.ts` (the Tier-2 dome — stars, three crossfaded discs), `post.view.ts` (the post stack and its uniforms), `volumetric.view.ts` (raymarched light scattering for every SPOT light — headlights, lamps), `godrays.view.ts` (the same for the KEY light, which the volumetric model structurally cannot do — ADR 0054), `dust.view.ts` (the ambient mote field — the matter half; one instanced draw over a camera-anchored wrapping volume, and the one particle system that belongs to no entity), `quality.view.ts` (the graphics presets), `help.view.ts` | just another content folder — passes the same portability check |
| `site/` | `index.html` + `main.ts` (the app), `config.ts` (WS_PORT/NET/CONTENT/SEED/PERSIST/MAX_PLAYERS), `display.ts` (fullscreen + landscape on a handheld, a no-op on a precise pointer), the HAND-WRITTEN manifests, tool configs, `test/`, `public/`, `data/` (runtime saves), `studio/` (dev-only, never shipped — [docs/studio.md](studio.md): `anim/` scrubs scenarios over `@schizo/stage` (and its `pose.ts` / `board.ts` sweep the axe's live `AXE_TUNE` bag — melee only — drag honest handles, and emit a pasteable block — never a file write; overlay keys dress a stroke in `tune.ts`. Seeks step forward when they can, [ADR 0075](decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)), `clip/` cycles the baked animation bank on its own skeleton beside the retargeted doll, `model/` puts ONE def on a bench in its own world — prims against colliders, with a facts API and the geometry checks, `world/` edits the shipped map over the nav raster and the no-spawn boxes and writes `content/world/layout.ts` back), `studio-write.ts` (the ONE dev-server endpoint that writes, `apply: 'serve'`, one path, and it shells out to the real `npm run check` rather than computing a stamp of its own) | the site may read content; content never imports the site |
| `.hermes/plans/` | research and implementation plans written before the work, kept for their reasoning rather than their accuracy — nine files, ~3,500 lines. NOT authoritative: a plan describes what was intended at the time, and several describe things that were built differently or abandoned (the animlib overlay). The tree, the ADRs and STATUS.md are the record; these are the argument that preceded it | tracked on purpose, so the reasoning survives; never cite one as how the code works |
| `site/` — the two hub entries ([ADR 0029](decisions/0029-a-match-is-a-durable-object.md)) | `hub-config.ts` is the world's policy, imported by BOTH so they cannot drift: `server.ts` (node + `ws`, the only `node:`/`ws` file, keeps a save) and `match-do.ts` (one Durable Object per match, hibernatable sockets, its own monotonic clock, no save). `worker.ts` is the front door — `/account/*` (ADR 0049 wallet/gold), then code validation, `resolvePlayer` (still anonymous per match), the rate limit. `site/account/` is the wallet-adapter client, hybrid RPC, SIWS verify, NFT check, and the Axe gold read. `rapier-workerd.ts` makes the wasm boot on workerd; `workers.d.ts` declares the narrow workerd type surface | the hub itself never learns which one hosts it (N6) |
| `docs/` | the discipline layer | each doc answers one question |
| `.claude/` | the committed content-altitude guard: a hook that makes any agent file-write outside `content/`+docs+recipe files require human approval | A-rules in RULES.md; editing the guard prompts too |

## The one-way seams

- **sim → view, never back.** `entity.ts` + everything it reaches is the
  determinism domain; `view.ts`/`*.view.ts` is the render domain. Enforced
  as an import-graph rule by `npm run check`.
- **content → packages, never site.** A content folder that imports the
  site (or another entity's folder) fails the check — that's what makes a
  folder copyable into another site built on this kit.
- **client derives.** Render systems read replicated state; nothing in
  `packages/client` writes the sim outside the intent lanes.

## The seams worth knowing (extension points)

| Seam | Where | Hangs off it |
|---|---|---|
| `EntityDef` | `engine/src/entity/def.ts` | every thing: parts, joints, seats, scripts, wieldable, hubDriven |
| The `ctx` contract | `engine/src/entity/ctx.ts` | everything a script may touch — no three, no sockets, no clock |
| The op set | `engine/src/sim/ops.ts` | structural change; `applyOp` is exhaustive — a new variant is a compile error |
| `Authority` | `client/src/net/authority.ts` | solo/match as a swap, not a rewrite |
| `HubConfig` + `HubPersist` | `server/src/hub.ts` | the site's policy: pawn def, identity, seed, saves, the door, and `interest` — the per-client state-lane filter's radii, which must ENCLOSE the world's population band (ADR 0028) |
| `ctx.worldKey` | `engine/src/entity/ctx.ts` | world identity for content that keeps WORLD-scoped state outside `ctx.state` — key a `WeakMap` on it, never a module global (ADR 0027) |
| `RigDef.poseClip` | `client/src/def.ts` | an AUTHORED POSE: content hands the rig a clip sampler + its metres-per-cycle, and the rig blends it OVER the generated pose rather than in place of it, so the foot IK, overlays, action lane and doll blend all keep working. Called ONCE after the state dispatch, so a new state needs no new hook. Exists because clip tables are content and the rig is framework — `packages/` cannot import `content/` |
| `RigDef.actions` | `client/src/def.ts` | TRIGGERED poses, keyed by the def's own action id and consulted before the stock table. The id space is per-def, but a RIGGED def also hits the shared table, so its ids belong in the reserved 32-up range (`AnimAction`). The lane is replicated (`ctx.triggerAnim`), which is why a drawn pose that needs a trigger belongs here and not on script state |
| Flow builders | `engine/src/entity/flows.ts` | seat/gear/unseat/ragdoll choreography, shared by hub and solo mirror |
| How a weapon is HELD | `WieldSpec.mount` / `.viewmodel` (`engine/src/entity/def.ts`) | the seat, stance, elbows and cheek a weapon asks its wielder for (ADR 0024), and separately where it sits when the camera is inside the head (ADR 0025). Pure data; the rig places it |
| The body model | `engine/src/body.ts` | how big a character is (ADR 0007) — one `morph` spawn param sizes the capsule, the mass, the doll, the get-up, the skeleton, the seat mount and the VRM fit |
| Views + manifests | `site/manifest.client.ts` | what draws, camera/HUD overrides, and the site's numbers the HUD needs (`hud.maxPlayers`) — content must not reach into the site for them |
| Where the hub is | `SchizoAppOptions.hubUrl` (`client/src/api.ts`), resolved in `site/main.ts` | the site owns deployment shape, the kit owns the protocol. `?server=` still overrides; no `hubUrl` falls back to the dev port |
| HUD | `content/ui/hud/hud.view.ts` (wired at `site/manifest.client.ts`) | the whole interface. The stock `DefaultHud` is DOM; this one mounts none and draws into `UiSurface` instead, which `post.view.ts` composites last (ADR 0017). `HudControls` hands it the input controller and the view |
| Control scheme | `content/ui/bindings.view.ts` (wired at `site/main.ts`) | actions and their default bindings (ADR 0018). Omit and the kit's `STOCK_SCHEME` applies |
| Environment | `content/world/environment.view.ts` | the look — retune, recompose, or replace. The returned `Environment` handle carries `update(EnvFrame)` (per frame, before the draw) and `settings` (named choices in the ` sidebar) — ADR 0016 |
| The post stack | `View.post` + `View.scenePass` | a world rebuilds `post.outputNode` for its own chain; graphics presets are content, not framework |
| How often the loop DRAWS | `FPS_CAP_SETTING_KEY` + `FrameGate` (`client/src/frame-cap.ts`) | the player's Frame Rate pick (ADR 0043). A polled setting key, not a callback: the loop reads it every rAF the way `AvatarSync` reads its own, so the menu row's `onSelect` is empty and `?fps=` writes the same key. Render-only — `dt` accumulates across refused callbacks, so the sim steps identically at any cap |

When adding a feature, ask which seam it hangs off before writing a new
one. The engine never knows what a "pawn" or a "truck" is.

## Adding a folder

A new source folder gets a row in the map above — same change, same
commit. (fy enforced this with a docs linter; here it is culture until it
rots once, then it becomes a check.)
