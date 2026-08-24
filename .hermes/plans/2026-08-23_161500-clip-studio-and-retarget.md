# Authored clips you can actually look at — the studio lane, the retarget, and the acting tier

*Plan, 2026-08-23. Follows `docs/animation-scale.md` §5 phase 3, which stopped
at the sentence "what is left is the part that needs eyes: the retarget."
This is that part, plus the tool to see it with.*

**The ask.** Cycle through the animation library and see what the clips look
like — on the rig, on the ragdoll, with IK, in the game's own renderer. And
decide what the other 104 clips are worth.

**The short version.** Three things are missing and they are not the three you
would guess. The sampler has no consumers, the studio cannot stage anything but
a prim-bone pawn, and — the one that gates the rest — **the bake throws away the
source skeleton's bind pose, which is the only thing a correct retarget can be
built from.** Fix that third one and the retarget stops being a matter of taste:
it becomes arithmetic with a check that passes by construction.

---

## 1. Where we actually are (verified 2026-08-23, not recalled)

| Piece | State |
|---|---|
| `site/test/clip-bake.test.ts` | Works. 116/116 clips bake cleanly at 24 bones |
| `content/creatures/clip-table.ts` | **One** clip — `zombieScratch`, 44f × 24 bones, 28 KB |
| `content/creatures/clip.ts` (sampler) | Correct, tested, **zero runtime consumers** — only its own test imports it |
| The retarget | **Does not exist.** Neither bone map is written |
| `site/studio/anim/` | Real sim + real rig, scrub/step/beats/first-person, live get-up key editor |
| The studio's renderer | **Prim bones only.** No `AvatarSync` anywhere in `packages/stage/` or `site/studio/` |
| The studio's subject | **Hardcoded.** `buildStage` spawns `'player'`; no zombie can be staged |
| `driveClips` (old GLB path) | Unreachable — gated on a state only it sets. ~150 dead lines (PLAN §3) |

### The finding that reshapes this

The source skeleton's bones do **not** sit in identity frames. Read straight
out of `animlib.glb`'s node table:

```
upper_leg.L   bind rotation  (0.999, 0, 0, 0.039)      ← ~180° about X
shoulder.L    bind rotation  (-0.5, -0.5, -0.5, 0.5)   ← a full axis permutation
foot.L        bind rotation  (-0.451, 0, 0, 0.892)     ← ~54° about X
toes.L        bind rotation  (0, 0.919, -0.395, 0)     ← 180° about a slanted axis
```

23 of the 24 kept nodes carry an explicit non-trivial bind rotation. A clip
track stores each bone's **absolute local rotation in its own bind frame**;
the doll's `Pose` targets are rotations **away from the doll's own rest**, in
body-local frames where "+x swings a hanging limb forward" (`muscle.ts`). Those
are different coordinate systems, per bone, and the bake currently emits no
rest data at all.

**So today the checked-in table is un-retargetable in principle, not just in
practice.** No amount of care in a consumer recovers a basis that was dropped
at bake time. This is why phase 3 stalled, and it is the first thing to fix.

### And the prior art says the formula is known

STATUS, 2026-08-19: *"Anim-lib clips on the raw skeleton. Mixamo-rest bake
(`parentRestWorld * q * inv(boneRestWorld)`) … Felt live: retarget holds; gait
no longer hitching on turns."*

That attempt died for an unrelated reason (it drove a `THREE.AnimationMixer`,
which owns the drawn pose and cannot reach the muscles). **The retarget maths
worked and was watched.** We are not inventing it — we are moving a known
formula from a mixer onto a key table, where three consumers can read it.

The consequence worth stating plainly: **the per-bone basis rotations are
computed from the two skeletons' rest world transforms, not hand-authored.**
There is no table of twelve magic quaternions to eyeball. And the check
`docs/animation-scale.md` asks for — *"pushing the SOURCE REST through the
mapping must land on the doll's `REST`"* — is satisfied **by construction**:
feed the clip its own bind rotation, the delta is identity, and the
conjugation of identity is identity. If that test ever fails, the bug is in
the arithmetic, not in anyone's taste.

---

## 2. Should we bake the other 104? — Yes to *seeing* them, no to *shipping* them

The bank is a genuine library, and the inventory (run today) says so:

**Worth promoting soon** — the game already has the system that would read them:

| Set | Clips | Why it lands |
|---|---|---|
| Pistol | `PistolIdleLoop`, `PistolReload`, `PistolShoot`, `PistolAim{Up,Neutral,Down}` | Three guns ship; `docs/weapon-hold.md` is an open feel problem. **The three Aim clips bake to 2 frames — they are aim POSES, not clips**, which is exactly the shape a pitch blend wants |
| Melee | `MeleeHook`, `MeleeHookRec`, `PunchJab`, `PunchCross`, `FightingIdle` | Zombie swipe variety beyond the one scratch; the `AnimAction` lane already carries them free |
| Seated | `SittingEnter`, `SittingIdleLoop`, `SittingExit`, `DrivingLoop` | The game has seats and a driveable truck **and no seated pose authored for them** |
| Downed | `LayToIdle`, `KneelingTired`, `Tired` | `LayToIdle` is a get-up. We have five hand-authored get-up clips, ~500 numbers, authored blind (`docs/getup.md` §8.3) |
| Emotes | `Victory`, `Bow`, `HeadNod`, `Angry`, `Confused` | One emote ships (WAVE). The lane is built |

**Not for this game:** farming (3), spellcasting (4), sword (9), shield (4),
swimming (2), levitate/flying (4), plus tree-chopping, pushups, jumping jacks,
meditate, sleeping.

**Data-quality notes worth recording before anyone trusts a name:**
`Backflip@60` / `Backflip@60.001` and `Thow Object@45` / `ThrowObject@45` are
duplicate pairs (one a typo). Several `@N` suffixes do **not** match the baked
frame count — `DrivingLoop@57`→41f, `SwimFwdLoop@80`→33f, `Tired@32`→40f. The
suffix is provenance, not a fact about the clip.

### The decision: survey and shipping are different questions

`content/` is **sim domain, in the CONTENT stamp, and in the bundle**. Verified:
`check/main.ts` seeds its hash by walking every `.ts` under `content/`, so a
clip nothing imports still weights the stamp and still churns it on every
re-bake. 116 clips is roughly 3 MB of TypeScript. Putting a sword combo there
to "have it later" is exactly the dead weight the bake tool's own header warns
against.

But "we cannot judge what we cannot see" is a real objection, and the current
answer — `CLIP_BAKE_LIST=1` prints names and frame counts — tells you a clip
is 2.00s and 24 bones, not whether it is any good.

**So: split the table in two.**

- `content/creatures/clip-table.ts` — **shipped.** Only clips a consumer reads.
  Grows from 1 to the 12 in `WANTED` in phase A; grows further only when
  something uses one.
- `site/studio/anim/clip-bank.gen.ts` — **survey.** All 116, gitignored,
  studio-only, imported dynamically so a fresh clone's studio still boots
  without it. Never in `content/`, so never in the stamp and never in a build.

Same tool, same format, one flag. You get to look at all 116 and the game
carries none of them until you say so.

---

## 3. The plan

Each phase is independently green and independently useful. Altitude, stamp
impact and golden risk are named per phase because they are not uniform.

### The golden constraint that shapes everything

`@schizo/stage` is imported by **six** test suites, including
`golden-scenarios` and `golden-parity`. Five select scenarios **by name** and
are safe against additions. **`golden-parity` does not** — it sweeps
`SCENARIOS.filter(s => s.group !== 'Knockdown' && !s.studioOnly)`.

Therefore, non-negotiable, and pinned by a test of its own:

1. Every scenario this plan adds carries **`studioOnly: true`**. Its doc-comment
   permits this where the parity claim is carried elsewhere; a clip-preview
   scenario makes no parity claim at all, since it is not running the pawn
   pipeline in a comparable way.
2. `buildStage` gains options that **default to today's exact op sequence**.
   Same spawns, same order, byte-identical world when the new options are
   absent. If `golden-pose` or `golden-scenarios` moves by one bit, the change
   is wrong — not the goldens.

---

### Phase A — the bake keeps the bind pose · *gates literally everything*

**`site/test/clip-bake.test.ts`** (site altitude — guard will ask) and
**`content/creatures/clip-table.ts`** (content — safe zone).

1. Emit a **`REST` block** alongside the clips: per bone, its bind `rotation`,
   its `translation`, and its parent, so a consumer can compose rest world
   transforms without re-reading the GLB. This is the missing basis.
2. Emit `root`/`hips` as a **named root channel, kept separate**. ADR 0004:
   *do not re-merge the root channel into the pose channel.* The sim owns root
   motion; a clip's hips track is facing and lean, and it goes in its own slot.
3. Bake the **12 `WANTED` clips** into the shipped table (~319 KB measured).
4. Add `CLIP_BAKE_SURVEY=1` → writes all 116 to the gitignored studio path.
5. `.gitignore` gains `site/studio/**/*.gen.ts`.

**Done:** the table carries enough to reconstruct both skeletons' rest; 12
clips shipped, 116 surveyable. `npm run check` demands a re-stamp — expected,
paste it. Existing guard assertions still run in `npm test`; add one that the
rest block covers every bone any track names.

### Phase B — the studio cycles the raw clips · *the headline ask, and it needs no retarget*

**`packages/stage/`** + **`site/studio/anim/`** (framework — guard will ask).

Drawing the clip on **its own skeleton** needs no mapping at all: the table now
carries the bone hierarchy and rest offsets, so the source skeleton can be
built as prims and posed straight from the sampler.

- A `Clips` group in the scenario list + a clip dropdown, fed by the shipped
  table and — when the survey file exists — all 116.
- Reuses the whole existing transport: scrub, step, speed, loop, orbit.
- `studioOnly: true` on every one of them.

**Done:** you can open `/studio/anim/`, pick any of 116 clips, and scrub it.
This is the deliverable the ask names, and it is deliberately early because
**the raw lane is the ground truth every later lane is judged against.**

### Phase C — the retarget · *the load-bearing piece*

A new module, sim-domain-clean so the doll consumer can use it
(`dSin`/`dCos` only, no allocation in the per-tick path).

- Compose rest world transforms for source and target from the data phase A
  emitted plus the target's own anatomy (`dollJointsRaw()` for the doll,
  `pawnView().rig.bones` for the rig).
- `retarget(bone) = parentRestWorld · (bindᐨ¹ ⊗ clip) · restWorldᐨ¹`, the
  formula STATUS records as having held live.
- **Two target maps.** To the rig it is nearly 1:1 — 20 of 24 bones land
  (`spine→belly`, `chest→chest`, `upper_arm.L→armL`, `lower_leg.R→shinR`, …),
  with `toes`/`eyes` dropped. To the doll it is lossy and must be, because the
  doll is **8 spherical joints + 4 scalar hinges**, not a 24-bone skeleton:
  `spine ← spine∘chest`, `shoulderL ← shoulder.L∘upper_arm.L` (no clavicle),
  and `elbow`/`knee`/`ankle` extract a **single hinge angle** from the delta.

**Two hazards to name now rather than discover:**
- The doll's joint cones are tight — spine is `x:[-0.5,0.5]` rad. A clip that
  folds a body double **will** be clamped, and that is the doll being honest,
  not the retarget failing. The studio must show both so they are
  distinguishable.
- Rapier's three per-axis motors "stop composing faithfully past ~1.5 rad"
  (`muscle.ts`). Deltas beyond that are outside the honest envelope.

**Done:** `rest → REST` passes for all 24 bones on both targets, to a rounding
step, as a plain unit test. Zero effect on goldens — nothing shipped calls it yet.

### Phase D — the studio shows all three lanes · *where the eyes go*

The bake's whole thesis is one table, three consumers. The tool should say
which one you are looking at:

| Lane | Path | Answers |
|---|---|---|
| **raw** | table → source skeleton | what the animator made |
| **drawn** | table → retarget → rig, over live locomotion | what it looks like in the game's renderer |
| **acting** | table → retarget → muscles → physics | what it looks like when the world can interrupt it |

Plus, and this is worth as much as the clip work: **`AvatarSync` in the stage.**
Construct it in `buildStage`, call `avatars.frame(world, DT, fp)` in `stepOne`,
add a prims/VRM toggle. The studio currently shows boxes while the game ships
VRMs — that gap taints every animation judgement made in this tool, clips or
not. Add a **subject picker** (pawn / zombie / variants) in the same pass;
`buildStage` already takes a content `pack`, it just does not take a spawn choice.

**Done:** pick a clip, pick a subject, pick a lane, watch it on a VRM zombie
with foot IK running. Eyes on real hardware — headless GPU is SwiftShader.

### Phase E — the acting tier · *the gameplay win, `animation-scale.md` phase 3*

Content altitude (`@schizo/body` already exports `track`, `applyPose`,
`drivePose`; `zombie-brain.ts:413` already calls `driveDoll` itself).

The scratch as an authored timeline `qNlerp`'d over `drivePose()` and written
to the motors — the shape `doll.ts` already uses for clutch and brace. Exit on
a **physical condition**, not a tick count. Plus a studio scenario that plays
the clip and throws the body mid-swing, because *"a zombie's swipe can be
shoved out of, visibly"* is the phase's stated done-criterion and the only
thing that justifies physics-acted animation over a mixer.

**Known blocker, already measured:** a settled body's motors are ~inert — a
commanded 1.4-rad knee fold moved a settled shin **9 mm** (`docs/ragdoll.md`).
Clips meant to play on a grounded body (crawls, floor attacks, corpse motion)
will not visibly play until that is solved. **In scope to confirm and report;
out of scope to fix here.**

**Done:** the swipe is interruptible and pinned by a test. Goldens unmoved —
the pawn is untouched.

### Phase F — triage, then delete the dead path

> **OUTCOME, appended after the work.** The triage stands. The DELETION was
> attempted and **reverted** — it typechecked, passed the whole suite, and
> broke the game (every avatar in bind pose at the origin). The live retarget
> is entangled with the dead path through `autoUpdateHumanBones`. PLAN §3
> carries the finding and the warning. The blocking question this phase existed
> to answer IS answered: the retarget does not want
> `retargetLibClip`/`libToHumanoid`.
>
> Also landed beyond this plan: an authored WALK for the zombie
> (`RigDef.gaitClip`), which the plan did not anticipate.

With all 116 watchable, promote what earns it into `WANTED` and re-bake. Then
delete `driveClips`/`fadeTo`/`bindClips` (~150 unreachable lines), which PLAN §3
has been holding back precisely until the bake's retarget settled whether
`retargetLibClip`/`libToHumanoid` were still wanted.

**Explicitly deferred, and not mine to decide:** whether authored locomotion
ever replaces the pawn's procedural gait. `WalkLoop`/`JogFwdLoop`/`SprintLoop`
are in the bank and will look tempting in the studio. That swap re-baselines
`golden-pose` and `golden-scenarios` and is a deliberate feel change under G2.
The survey is what makes it an informed choice; making it is a separate call.

---

## 4. What must not break

- **Goldens are byte-exact (G1–G2).** New scenarios are `studioOnly`;
  `buildStage`'s default path stays op-for-op identical. A moved golden means
  the change is wrong.
- **Sim never imports render (S1).** The retarget module used by the doll is
  sim domain: `dSin`/`dCos`, `ctx.rng`, `ctx.tick`, no `three`.
- **NLERP, never slerp.** `acos` is banned (D1); the uniform grid is what makes
  a straight lerp safe.
- **No allocation on the per-tick path** — per joint per body at horde scale.
- **Content imports only `@schizo/*` and its own folder (P1–P3).**
- **The studio never ships.** `site/dist` stays `index.html` only; the survey
  table is gitignored and dynamically imported.
- **Root stays out of the pose channel** (ADR 0004).
- **CONTENT re-stamps** when the shipped table changes. Never hand-merge it —
  run `npm run check` and paste.

## 5. Order of work

A → B → C → D → E → F. A gates everything (no bind pose, no retarget). B is
early on purpose: it delivers the headline ask and produces the reference every
later lane is judged against. C is the risk. D is where the eyes go. E is the
payoff. F is cleanup plus the decision the survey exists to inform.
