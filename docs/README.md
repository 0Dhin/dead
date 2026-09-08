# docs/ — the map

Each document answers exactly one question, and each fact lives in exactly
one place. (That is how a predecessor's STATUS.md reached 113 KB and
stopped being read.)

| Doc | Answers | Grows? |
|---|---|---|
| [../CLAUDE.md](../CLAUDE.md) | How do I work on this? | No — stays ~100 lines |
| [../ASSETS.md](../ASSETS.md) | What are the bundled binaries, and may I reuse them? | With the assets |
| [RULES.md](RULES.md) | What must not break? | Slowly, only via an ADR |
| [architecture.md](architecture.md) | Where does code live? What are the seams? | With the code — the map stays complete |
| [RECIPES.md](RECIPES.md) | How do I add a thing / flip to match / ship? | With the kinds of changes we make |
| [netcode.md](netcode.md) | How does multiplayer work? | With the netcode |
| [ui.md](ui.md) | How do I add a readout, tab, setting or keybind? What bites? Which shape does a phone get, and why does no panel have a body? | With the UI |
| [controllers.md](controllers.md) | How does gamepad support work, and what do I do when a pad doesn't? | With the input layer |
| [determinism.md](determinism.md) | Why dSin, and what it buys | Rarely |
| [ragdoll.md](ragdoll.md) | The active ragdoll: design + findings | With the doll |
| [decisions/0007](decisions/0007-bodies-come-in-sizes.md) | Characters come in sizes: the body model, and what scales by which factor | With the body model |
| [animation.md](animation.md) | The anim lanes and the rig contract | With the rig |
| [camera.md](camera.md) | **How does the camera decide what you see?** Shots, the shot book, the brain; the one-owner rule for the look; the FOV policy; the handheld profile; authoring a framing on the anim bench | Before touching a framing |
| [combat-feel.md](combat-feel.md) | AAA gun feel + Euphoria-class hit reactions: what we have, what to build, in what order | Until built, then findings graduate |
| [weapon-hold.md](weapon-hold.md) | The other 99% of the time: how a gun POSE gets judged, and the studio loop that judges it | Living — findings, and what is still owed |
| [melee.md](melee.md) | The first up-close weapon: what the bank's one-handed melee set actually measures, why a swing's arc must be sim truth, and the axe in phases. Nothing built | Until built, then findings graduate |
| [getup.md](getup.md) | Standing back up from a ragdoll: what's wrong now (measured), what the research says, the phased plan | Until it's built, then it becomes the record |
| [game-mode.md](game-mode.md) | What a RUN of dead is: the LAST LIGHT proposal — a generator siege on a fuel clock. Its wave half is built (ADR 0036); the generator is not | Until built, then findings graduate to STATUS/ADRs |
| [decisions/0042](decisions/0042-a-game-mode-declares-its-world-and-its-hud.md) | How game modes work: what a mode owns, how one is added, and why picking one reloads | With the modes |
| [horde.md](horde.md) | Hordes at scale: the measured walls (the crush curve), what L4D + crowd tech teach, the phased plan to L4D-class hordes on proc-gen ground | Until built, then findings graduate to STATUS/ADRs |
| [animation-scale.md](animation-scale.md) | How do authored clips and a horde of hundreds coexist? The bake, the three tiers, and in what order | Until built, then findings graduate |
| [horde-procgen.md](horde-procgen.md) | What does being fully procedural (bodies, skeletons, animation) buy the horde? Why does nothing run on the GPU, and what could? What to build next, ranked by what a player feels. A research pass over horde.md, nothing built | Until acted on, then findings graduate |
| [studio-model.md](studio-model.md) | Why does the model bench exist? The thesis, the evidence it was the right hole, and what is still owed. How to USE it is studio.md | Rarely |
| [studio.md](studio.md) | **How do I SEE this rather than reason about it?** The studio (`npm run dev`, then `/studio/`) — the four tools (anim, clip, model, world): what each answers, the shared chrome and shell, and how to add a fifth. Read it before judging anything visual; **"Driving it from a script" is addressed to agents**, and every tool is a URL that is its whole state. Dev only; never shipped. Pose tab: constant board, overlay keys, cheap scrub ([ADR 0075](decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)) | With the tools |
| [froxel-fog.md](froxel-fog.md) | How does the fog get to froxel quality — one volume for the air? Built through phase 2 at HIGH; ADR 0084 is the record | Rationale; phase 3 still owed |
| [gather-dof.md](gather-dof.md) | What does a modern gather DoF buy over the addon node, and how does it land? Built; the addon is deleted | Rationale; D3 polish still owed |
| [landscape.md](landscape.md) | How does a generated BotW landscape fit a world whose fog is a rule and whose sim is the wall? The bowl, the recipe, the grass, the scatter, the studio editor — built 2026-09-02; ADR 0094 is the record | Rationale + findings; what is owed is listed |
| [water.md](water.md) | How does water get into a recipe-built world without a mesh or a second sim? A pool is a stamp, the engine has liquid volumes, the pawn swims, the surface is BotW's — built 2026-09-04, its surface redrawn 2026-09-07 from real frames; ADRs 0105 and 0121 are the record | Rationale + findings; what is owed is listed |
| [conventions.md](conventions.md) | House style: tunables, comments, file size | Rarely |
| [platform.md](platform.md) | Cloudflare: what ships now, the DO recipe + spike numbers | With the platform |
| [performance.md](performance.md) | Will it run on a phone? What is a frame allowed to cost, how do I measure it honestly, and what is known? | With the budgets and the measurements |
| [glossary.md](glossary.md) | What words mean here | With the vocabulary |
| [decisions/](decisions/) | Why is this the way it is? | Always — ADRs, cited from code |
| [../PLAN.md](../PLAN.md) | What is left to do, in what order? | With the backlog — intentions only, never facts |
| [../STATUS.md](../STATUS.md) | Where are we right now? | **Never** — replaced, not appended |

## The briefs that load where you stand

`CLAUDE.md` files are not part of the table above because they are not read
front-to-back — each one loads when something is edited in its directory, and
says what that altitude demands. There are five besides the root:

| File | Loads when you are editing | Says |
|---|---|---|
| [../content/CLAUDE.md](../content/CLAUDE.md) | `content/` | the safe zone — how a thing is a folder, and the two rules the checker holds you to |
| [../packages/CLAUDE.md](../packages/CLAUDE.md) | `packages/` | ⚠ outside the safe zone — raise your altitude before editing the machinery |
| [../packages/engine/CLAUDE.md](../packages/engine/CLAUDE.md) | `packages/engine/` | the determinism domain, and why the engine never learns a def name |
| [../packages/client/src/render/CLAUDE.md](../packages/client/src/render/CLAUDE.md) | the renderer | the render systems' shared lifecycle, the TSL traps, the golden contract |
| [../site/CLAUDE.md](../site/CLAUDE.md) | `site/` | ⚠ mostly outside the safe zone — the three recipe files are the exception |
