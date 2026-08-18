# RULES — what must not break

Where enforcement is a test or the check script, THAT is the authority —
this document describes it, it does not replace it. A rule in a comment
rots; every rule here names its enforcer. Changing a rule is an ADR
([decisions/](decisions/)), not an edit.

## A — Altitude (the safe zone)

The kit's social contract, for humans and agents alike: **`content/` is
the safe place to create; everything outside it is the framework and gets
a higher level of thinking and explicit human attention.**

| # | Rule | Enforced by |
|---|---|---|
| A1 | Creating and changing things happens in `content/` — plus the three recipe files (`site/manifest.sim.ts`, `site/manifest.client.ts`, `site/config.ts`) and docs. No approval friction there. | the guard hook allowlist (`.claude/hooks/content-guard.mjs`) |
| A2 | Any agent file-write elsewhere (packages/, the rest of site/, root configs, the guard itself) requires an explicit human approval, with a warning that names the boundary | the committed PreToolUse hook (`.claude/settings.json`) — sessions opened in this repo |
| A3 | Before a framework edit, answer: could this be content instead? which seam does it hang off? which gates does it touch? | `packages/CLAUDE.md` + `site/CLAUDE.md`, loaded when working there |
| A4 | A content need that seems to require a framework change is a design smell first and a framework change second — write the ADR reasoning before the code | culture; C4 backs it |
| A5 | The guard's allowlist itself is framework (editing `.claude/` prompts too) — loosening the safe zone is a human decision by construction | A2 covers `.claude/**` |
| A6 | A2's prompting can be switched OFF for a stretch of deliberate framework work (`npm run guard:off`), and back on (`npm run guard:on`). A1/A3–A5 are unaffected: the altitude rule is still the rule, it just stops asking. | `.claude/guard-off`, a gitignored sentinel the hook checks; `npm run check` names it on every run while it is thrown |

## D — Determinism

| # | Rule | Enforced by |
|---|---|---|
| D1 | Sim code uses IEEE-exact math only: no `Math.sin/cos/tan/atan2/pow/exp/log`, trig is `dSin`/`dCos` | `engine/test/determinism-guard.test.ts` + `npm run check` (one BANNED list: `engine/src/det-guard.ts`) |
| D2 | No wall clock in sim: time is `ctx.tick` | same |
| D3 | No native randomness in sim: `ctx.rng` | same |
| D4 | The ban list has ONE home, imported by both enforcers | `det-guard.ts` is the only definition; both import it |
| D5 | Same seed + same op/input stream ⇒ bit-identical worlds. (Scope note: a replica under ADR 0032's `trimPose` holds a carried pose for trimmed doll parts, so replica-vs-hub `world.hash()` parity is not claimed for trimmed entities — the parity test runs snapshots-off and is unaffected. The flag defaults off; see the ADR's accepted costs.) | `engine/test/determinism.test.ts` (the canary), `replay.test.ts`, `server/test/parity.test.ts` (over the wire) |
| D6 | Rapier is the exact-pinned deterministic build; nothing imports the package directly except `engine/src/sim/physics.ts` | pinned version in engine package.json; loader comment |
| D7 | Escape hatch: `// det-ok: <reason>` on the line — a reason, not a bypass | both enforcers honor it |

The canary is the loudest test in the repo: green means exact prediction,
working replays, and cross-runtime parity are all still true.

## S — The sim/view seam

| # | Rule | Enforced by |
|---|---|---|
| S1 | Sim never imports render: no `three` (incl. three/webgpu, three/tsl), no `view.ts`/`*.view.ts`, no assets, from any sim-domain file | `npm run check` (import graph over the content closure) |
| S2 | From sim code, only the three-free `@schizo/client/def` and `@schizo/client/config` subpaths are legal | `npm run check` |
| S3 | Render derives; it never mutates the sim outside the intent lanes | culture + the `ctx` sandbox (scripts can't reach three or sockets) |
| S4 | Never stream what a replica can derive — anim/audio/gear/riders are functions of replicated state; poses ride the anim-intent lanes | `docs/netcode.md`; new streams need an ADR |

## P — Portability (what makes content universal)

| # | Rule | Enforced by |
|---|---|---|
| P1 | An entity folder (contains `entity.ts`) is a copy-portable unit: no file imports into another entity folder | `npm run check` (schizo ADR 0018, prehistory) |
| P2 | No content file relatively imports outside `content/` — the site may read content, never the reverse | `npm run check` |
| P3 | Shared content machinery lives BESIDE the folders (a category `kit.ts`, `props.ts`) or graduates to a package | P1 makes the wrong place fail |
| P4 | The world is content too: `content/world/` passes the same rules | `npm run check` (no carve-outs exist) |
| P5 | Escape hatch: `// portable-ok: <reason>` — expect to almost never need it | the check honors it |

## N — Netcode

| # | Rule | Enforced by |
|---|---|---|
| N1 | The hub is the truth; the one client write is the validated rest op for held entities | `server/src/hub.ts` reqRest guard |
| N2 | Solo ships zero netcode | dynamic-import seam in `client/src/createApp.ts`; grep the built bundle for a wire token |
| N3 | Gameplay never branches on solo-vs-match — the Authority interface is the whole surface | `authority.ts` doc contract; `session` is diagnostics-only |
| N4 | Compatibility fails at the door: protocol, engine, CONTENT stamp | `server/test/door.test.ts` |
| N5 | The CONTENT stamp cannot rot: the check recomputes it from the sim closure + packages' det-domain sources | `npm run check` (fails with the paste-ready value) |
| N6 | `packages/server` stays runtime-agnostic: no `node:`, no ws, no fs, no wall clock of its own | code review + `site/server.ts` being the only entry; a DO entry is the proof |

## G — The goldens

| # | Rule | Enforced by |
|---|---|---|
| G1 | `golden-pose` / `golden-scenarios` snapshots are the rig's contract — BYTE-identical through refactors | `client/test/` snapshot suites |
| G2 | An intended feel change re-baselines deliberately (`vitest -u`) and says so in the commit | culture; the diff shows it |
| G3 | Doll/rig parity holds to the 4-decimal contract | `body/test/golden-parity.test.ts` |

## C — Content & process

| # | Rule | Enforced by |
|---|---|---|
| C1 | Adding a thing = a folder + 2 manifest lines (+1 client line if it has a view) + a CONTENT re-stamp — never an engine edit | `docs/RECIPES.md`; N5 catches the forgotten stamp |
| C2 | Feel-relevant changes are feel-tested in the running site — tests don't feel | culture; say so plainly when you haven't looked |
| C3 | Visual verification is manual, on real hardware — headless GPU lies (SwiftShader) | culture, stated in CLAUDE.md |
| C4 | Every invariant gets a test; every non-obvious call gets an ADR cited from code | this file's own format |
| C5 | STATUS.md describes the present — replaced, never appended | culture (the fy scar: a 113 KB STATUS nobody read) |
| C6 | A new source folder gets its row in docs/architecture.md in the same change | culture, until it rots once |
