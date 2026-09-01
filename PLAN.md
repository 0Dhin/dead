# PLAN — what is left to do

**This file holds intentions, never facts.** No measurements, no results, no
"why" — those live in [STATUS.md](STATUS.md) (where we are) and in the doc
that owns each subject. That split is deliberate: the previous PLAN.md carried
its own version of the numbers, drifted out of step with STATUS and
`docs/horde.md`, and had to be deleted. A line here is a checkbox and a
pointer. If you want to know what a thing costs or why it is shaped that way,
follow the link.

Ordered by what gates what, not by size.

---

## 0 — The gate on everything

- [ ] **The live pre-flight.** Nothing since the horde plan's phase 1 has been
      seen on a screen. Until it has, every item in §3 and §4 is a guess.
      → [docs/horde.md](docs/horde.md) part 6, and STATUS's **Owed to eyes**
      for the full list of what needs looking at.

## 1 — Multiplayer, which is where the horde work was heading

> **PARKED, 2026-08-25** ([ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md)).
> `MULTIPLAYER = false` in `site/config.ts`; the focus is the single-player
> run. Nothing below was undone — the code, the hub and the `*-online` tests
> are all still here and still green on every `npm test`, which is the whole
> reason it is a flag. Un-parking: flip it to `true`, `npm run green`, then
> **play a real match** — the tests prove replication, not feel, and feel is
> the half that was not working.


- [x] **Hordes in a match** — DONE (horde plan phase 6, ADR 0028): per-client
      interest with hysteresis at the hub (collect once, encode per client;
      freeze-never-despawn; the untrimmed corrective for bodies that moved
      unwatched), the v8 quantized-single part (~67 → ~32 B for the
      hibernating common case; multi-part stays exact — the v7 rule holds),
      the remote-hold motor cache and the silent-stream freeze in
      `deriveRemoteState`. Pinned by `packages/server/test/interest.test.ts`,
      `packages/engine/test/state-quant.test.ts`,
      `site/test/horde-online.test.ts` and — the one that matters —
      `site/test/match-world.test.ts`, two players in the SHIPPED world;
      measured by the opt-in `site/test/horde-net-bench.test.ts`.
      Radii (100/115 m) await the live two-tab check.
      **It shipped broken first:** the encoding flag rode the part count's
      high bit, the world's 153-part scenery entity set that bit itself, and
      the snapshot lane died for every client in a match (joins fine,
      nothing moves). Fixed same day; ADR 0028 and STATUS carry the
      post-mortem, and the coverage gap it exposed — every online test built
      a toy world — is closed by the match-world suite.
- [ ] **Joint-safe part quantization for the PAWN.** Protocol v7 retreated to
      exact f32 after v6 blew up live on jointed assemblies. Re-attempting it
      means kinematic remote bodies or assembly-relative encoding — an ADR's
      worth of design, not a codec tweak. **Mostly mooted by ADR 0032** (the
      doll is not on the wire while unread — a trimmed pawn is ~32 B, below
      what quantizing 14 parts could reach); what remains is the sub-full-tone
      window, where exact f32 stays the invariant.
      → `packages/engine/src/net/state.ts`, the post-mortem at the top
- [ ] **Accept ADR 0032 (`trimPose` on by default).** Built, measured
      (232 → 21.5 KiB/s per client at six players + contact lane), pinned by
      `site/test/pose-trim.test.ts` — blocked only on watching the flinch
      edge live (take a hit in front of somebody; does the moment read?).
      Flipping the default is one line in `site/hub-config.ts` + the ADR's
      status line.
- [x] **The second lag hunt** — DONE (protocol v10, ADRs 0037–0040): a shot
      is resolved once by the shooter's replica (was: hub + client both —
      double damage, and a coin flip on connection), hub-held-target hits
      skip the op lane entirely (were paying 233–400 ms of stamp margin for
      an op provably inert on every client), the op margin decays to
      measured need instead of ratcheting (LAN lobby ~8 t, was parked
      13–15; mixed lobby recovers, was pinned at cap), match replicas lead
      their stream puppets 4 eased ticks against the 150–280 ms of
      information age that killed a player to a zombie he couldn't see, and
      the corpse dissolve derives from `AnimFlags.DEAD` instead of script
      state no replica has. Pinned by `hit-once`, `margin`, `puppet-lead`,
      `corpse-remote`. STATUS carries the numbers.
- [ ] **Watch the v10 feel changes live.** The puppet lead (ADR 0039) is a
      FEEL change shipped on measurement alone — two tabs, a throttled
      link: a walking horde (should read identical), a lunge (body arrives
      with the damage), a dead stop (a ≤ half-metre eased settle-back is
      the veto condition). `puppetLead: 0` in `session.ts` is the A/B. The
      margin's new equilibrium and the replica corpse dissolve ride the
      same session.
- [ ] **If melee still reads unfair after the lead:** the two follow-ups
      ADR 0039 deliberately deferred — extend ADR 0031's contact lane to
      creatures within melee range (fresher samples, real bandwidth cost —
      measure with `NET_BENCH=1` first), and the tuning question no netcode
      answers: tinyzombie's 7.2 m/s lunge crosses its whole attack window
      faster than a 20 Hz lane can describe it.
- [ ] **Play it over the real internet.** The latency-domain DESIGN gap is
      closed: real players reported "all kinds of problems" and the cause
      measured out as the fixed 3-tick run-ahead collapsing past ~66 ms RTT
      (100 % of input frames late, 15–20 corrections/s — constant
      rubber-banding). Protocol v9 adapts run-ahead and the op margin to the
      measured connection ([ADR 0030](docs/decisions/0030-input-timing-adapts-to-the-measured-connection.md)),
      pinned by `site/test/net-latency.test.ts` at 0–200 ms ± jitter — but
      that is still a SIMULATED pipe (loss is now modeled too — TCP-shaped,
      `site/test/close-quarters.test.ts`). Two people in two cities is the
      test, the dev panel's `ping` + `op margin` readouts and the `?netcap`
      flight recorder (click the badge, send the JSON) are how they report
      it, and the 100/115 m interest radii remain unmeasured against real
      geography. **Requires deploying `multiplayer` → `main` first** — the
      deployed site has none of the 2026-08-17 playback fixes.
- [ ] **Give the hub-driven lane a dedicated e2e again.** `wisp-online.test.ts`
      walked the whole lane in one place — hub claims holder 0, the script runs
      server-side, the body streams to a replica — and was deleted with the
      wisp on 2026-09-01. `director-online` (the claim) and `horde-online`
      (the stream) cover it incidentally, so a regression in the middle of the
      lane is a diagnosis rather than a failure with a name. The replacement
      does not need a shipped entity: a minimal `hubDriven` def defined inside
      the test would prove the lane and cost the game nothing.
      → [ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md),
      [docs/netcode.md](docs/netcode.md)

## 2 — Ship it

- [x] **First deploy** — DONE. The solo site went live as static assets,
      custom domain and cert owned by `wrangler.jsonc`.
- [x] **The domain is deadaxe.com** — DONE in config. Apex + www as custom
      domains; `dead.dhin.dev` retired, not redirected.
      **Live and verified**, and it settled a question the Cloudflare docs
      dodge: `wrangler deploy` DOES detach a custom domain dropped from the
      config, DNS record and all — `dead.dhin.dev` is NXDOMAIN, no dashboard
      cleanup needed.
- [x] **Connect Workers Builds** — DONE, both Workers: `dead` ← `main` →
      deadaxe.com, and `dead-akuma` ← `akuma` → akuma.deadaxe.com. Each runs
      `npm run green` before the build, so a red commit can land on a branch
      but cannot deploy. → [docs/platform.md](docs/platform.md)
- [x] **Wallet login + shared gold** — DONE, [ADR 0049](docs/decisions/0049-a-wallet-is-the-account.md).
      anza-xyz/wallet-adapter (no React), hybrid RPC, Schizodio DAS, gold
      read from Axe `player_points` via `/api/account/me`. Match join is
      still anonymous (`resolvePlayer`).
- [x] **The MatchDO** — DONE, [ADR 0029](docs/decisions/0029-a-match-is-a-durable-object.md).
      One DO per match code, hibernatable sockets → `hub.connection`, a 4 ms
      pump loop → `hub.pump`, the rapier-workerd shim, a 6-player cap at two
      doors, and a rate limit on match creation. No persistence: a match is one run.
      *Done when: two tabs anywhere join it* — **two Chrome tabs did**, on
      `wrangler dev`, seeing each other's pawns.
- [x] **Deploy the match path and read the clock probe** — DONE, and the
      answer is the good one: `250 pumps, wall 996 ms, nominal 1000 ms`. The
      production clock is not frozen, so the fallback never fires in a
      populated match. A real two-client match on Cloudflare held 19.7 Hz
      snapshots. → ADR 0029, "The clock is ours, not the wall's"
- [x] **Redeploy** — DONE. Live carries the review round; verified by filling a
      match past its cap in production (6 admitted, 2 refused with the reason).
      → STATUS, "THE REVIEW ROUND"
- [ ] **Wire `zombie/attack2.mp3` and `attack3.mp3`, or delete them.** Three
      attack variants shipped, one is imported. Random variation is the
      obvious intent and a feel call, not a cleanup.
- [ ] **A second site**, and this is the one that actually tests the kit. Copy
      it, delete the content folders, build a different game. The altitude
      rule, copy-portability and the `@schizo/*` boundary are all hypotheses
      until something else is built on them.

## 2.5 — The interface, now that it exists

COLD LIGHT landed (ADR 0017/0018) and was watched live. What is owed:

- [ ] **Watch the frame cap on a high-refresh panel.** Built, defaulted to 60,
      pinned against synthetic vsyncs at six refresh rates
      (`packages/client/test/frame-cap.test.ts`) — but a pacing test cannot
      answer whether the 2/3-vsync sawtooth at 60-on-144 is VISIBLE, which is
      the only question that decides whether the ladder needs ½/⅓-of-display
      options beside its absolute numbers. Also unwatched: whether 30 feels
      like a playable option or only a thermal one, given `input.pump` polls
      the pad once per drawn frame. → ADR 0043,
      `packages/client/src/frame-cap.ts`
- [ ] **Plug in a gamepad.** The four things that made a pad unplayable are
      fixed and proven headlessly (STATUS, "a pad can now actually play"); what
      is left is everything a fake pad cannot have an opinion about — deadzone
      weight, the response curve at fine aim, nav repeat on a stick, prompts
      switching device on real hardware. First check after that:
      `hang.ts` / `vault.ts` threshold the stick at `> 0.5`, so a hesitant push
      fails to mantle. It is sim code — the fix moves the CONTENT stamp and
      wants the goldens checked, not assumed.
- [ ] **Feel-test rumble on hardware.** Built and unit-tested (shot + hit, a
      strength gate so a light effect cannot cut a heavy one short, toggle and
      strength slider). The two effect shapes are guesses until somebody holds
      the pad. → `packages/client/src/input/rumble.ts`
- [x] **Stick-centre calibration** — DONE, and both halves shipped rather than
      either: `GamepadReader.autoCentre()` adopts a plausible rest at connect,
      and Controls carries explicit *Centre sticks* / *Reset centring* rows with
      the live offset as a hint. This entry had been stale, asking for a
      decision that was already made in code.
- [ ] **Pad glyphs are hardcoded Xbox.** A DualSense also reports
      `mapping: 'standard'`, so a PS player is told to press A. Wants `Gamepad.id`
      sniffing and per-brand tables in `bindings.ts`.
- [x] **Trailer unhitch is keyboard-only** — DONE, [ADR 0021](docs/decisions/0021-a-mode-owns-its-inputs.md).
      It is an action now (`unhitch`, T / D-Down), along with flip-upright,
      which was the same bug one layer down: it rode the `fixed` keyboard-only
      fly toggle, so a pad player who rolled the truck was finished. The tool
      switcher's Digit1-3 went the same way — behind the `build` context
      instead of holding the digit row during play, and since
      [ADR 0076](docs/decisions/0076-the-studio-is-the-level-editor.md) gone
      altogether. (`-`/`=` stay raw on purpose: they are the wheel's fallback,
      not a verb.)
- [x] **Aim assist** — DONE, [ADR 0019](docs/decisions/0019-aim-assist-moves-the-crosshair.md).
      Friction near a target plus a pull gated on the stick actually moving;
      bullet magnetism rejected because ADR 0014 makes the crosshair the truth.
      Pad only, on by default at 0.9 strength, two rows in Controls. **What is
      left is the feel**, and it is the one below.
- [ ] **Feel-test aim assist in a CROWD, which is the only place its hard
      problem exists.** One pass against a real hand has happened and it moved
      the cone from a fixed ANGLE to an angular SIZE; `CONE_MARGIN`,
      `SLOW_MIN`, `PULL_GAIN` and above all `STICKY` are still guesses. The
      test is not "does it help me hit one zombie" — it is: stand in a horde,
      sweep across it, and watch whether the reticle picks one body and holds
      it or tears between three. Also worth a look: whether the deeper friction
      now reads as help or as input lag, and whether the wider close-range cone
      grabs a body you did not mean.
- [ ] **Outer deadzone (saturation).** A worn stick may top out below 1.0, so
      the player never reaches full speed and nothing says why. The companion to
      the centring already in `gamepad.ts`.
- [x] **Pad driving** — DONE, [ADR 0021](docs/decisions/0021-a-mode-owns-its-inputs.md),
      and it took the shape this entry guessed: the context is pushed, the
      reader has `analog()`, and `move` is built from whichever axis actions are
      live rather than from the stick by hand. GTA's layout — RT/LT analog,
      steering on the stick's X only, handbrake RB, horn L3. **The FEEL is
      unheld**: analog throttle is the thing to test first.
- [ ] **A weapon wheel for the pad.** Items are slots now (digits on desktop),
      and the pad cycles on D-Down — the honest answer for three slots and not
      for six. → `packages/client/src/input/stock.ts` `slotNext`
- [ ] **The driving PHYSICS, which the controls pass deliberately left alone.**
      Top speed is 14 m/s (~50 km/h) against GTA's 3-4x, and
      `content/vehicles/truck/entity.ts` records that above ~76 km/h boosted the
      vehicles suite trips real stability guards — wheel camber bends, a hard
      drift rolls it. Suspension and solver work with a golden re-baseline, and
      it wants measuring against the analog input rather than the digital one it
      was tuned on.
- [ ] **Menu UX, the rest of it.** The three-device pass landed (STATUS); what
      is left is smaller and wants eyes first: no drag on a SLIDER (a click
      sets it, holding and sweeping does not — the scrollbars grew a drag and
      the sliders did not, and they are the same gesture), the tab bar has no
      direct shortcut (number keys, or a click-through from the wordmark) —
      **and the SUB-TAB strip has none either now, which is the same gap one
      level down** — and nothing is focused until the first nav press — on opening the menu AND now on
      switching tabs, since null focus stopped silently resolving to the Home
      tab. Defensible, and correct for a mouse (hover fills it in immediately),
      but a pad player sees a screen with no cursor on it.
- [ ] **The bright-backdrop case.** Pale ink with nothing painted behind it has
      nothing to separate it from a headlight cone or a flashlight blob. Read
      the HUD from inside a beam; if it fails, the cheapest fix is a faint
      darkening under marks only, never a panel behind them.
- [ ] **Fill the empty tabs.** Loadout wants the `back`/`head` gear slots to
      exist first; Progression wants a game. (Map was cut — there is no world
      big enough to need one, and a tab that never fills is a permanent
      apology.)
- [ ] **Tab labels are drawn unclipped.** `MenuShell.paint` draws each label
      from `r.x + SPACE.s2` with no clip, so a tab narrower than its word bleeds
      into its neighbour. Latent, not live: at the four tabs we ship the worst
      supported window still gives 56 px, and `ui-layout.test.ts` now trips at
      48. The fix is `drawClipped` (already used for rows) — it wants eyes on
      real hardware first to choose truncate vs abbreviate.
- [ ] **A `?ui=style` style guide** drawn on the real angled surface — every ink
      tier, size, rule rank and state in one place, so a change to `tokens.ts`
      can be judged without hunting for a panel that uses it.
- [ ] **Price it.** The UI declares ≤ 0.3 ms GPU with the HUD up and ≈ 0 closed;
      that is a target, not a measurement. Sweep it in the sidebar within one
      page load (a reload is not an A/B — docs/performance.md).
- [x] **The studio redesign** — DONE, [ADR 0055](docs/decisions/0055-the-studio-wears-the-games-ink.md).
      The dev tools wear the game's ink: one theme pinned to
      `content/ui/tokens.view.ts` by a test, one shared chrome, one keyboard
      map, URL place-keeping. → [docs/studio.md](docs/studio.md)
- [x] **The studio's model tool** — DONE. `/studio/model/`: any def on a
      turntable, prims against colliders (including the doll, which nothing
      drew before), sockets and joint cones, a size row, the VRM skin, the
      checks, `studio.facts()`, and a headless SVG blueprint emitter.
      → [docs/studio-model.md](docs/studio-model.md), [docs/studio.md](docs/studio.md)
- [ ] **A fixed body can never be hidden.** `PrimPools.frame` opens with
      `if (rec.fixed) continue`, so `pools.hide()` on a fixed body marks it and
      the zero-scale write never lands. Nothing in the game hits this today —
      no `hideParts` names a fixed part — but it is a silent no-op waiting for
      the first def that does, and the failure mode is a collider drawn through
      the model meant to replace it. Either honour the hide before the fixed
      skip, or make `hide()` throw on one. → `packages/client/src/render/pools.ts`
- [ ] **`boneWorldOf` is the PIVOT, and its name does not say so.** The drawn
      geometry sits at the bone's own `offset` through it. Consumers are fine
      today (the VRM retarget uses it on both sides of a relative frame, and the
      goldens sample rotations), but it cost this session a wrong measurement
      and it will cost the next reader one too. A doc line on the accessor, or
      a sibling that returns the centre. → `packages/client/src/render/rig.ts`
- [ ] **Graduate the model bench's findings into tests.** The bench is where
      an invariant is discovered; `site/test/` is where it gets pinned. The
      rifle and deagle now verify clean on gaps and symmetry — that is a test
      nobody has written. Same for `hideParts` coverage on a weapon, which
      `anatomy.test.ts` only does for the doll.
      → `site/studio/model/checks.ts`
- [x] **The anim transport's loop-wrap races its own frame loop.** DONE
      (ADR 0075): `advance` refuses while `busy`. Incremental forward seek,
      rAF-coalesced scrub, in/out loop, Shift-drag fine, Shift+←/→ beats.
      → `site/studio/shared/transport.ts`
- [x] **The world tool, and the map as data** — DONE,
      [ADR 0056](docs/decisions/0056-the-map-is-a-table-the-studio-edits.md).
      `content/world/layout.ts` is the map; `/studio/world/` edits it and
      writes it back. The warehouse footprint was hand-typed in five files
      (two of them sim); it is derived now and travels to both population
      authorities as a spawn param.
      → [docs/studio.md](docs/studio.md), [docs/RECIPES.md](docs/RECIPES.md)
- [x] **`content/scenery/`, and the studio reads the tree** — DONE,
      [ADR 0057](docs/decisions/0057-a-thing-lives-in-a-category-and-the-studio-reads-the-tree.md).
      Six buildings into a category with a `kit.ts`; the prim factory went from
      six copies to one and nine duplicated colour literals to none. The model
      bench's def grouping was a regex over names and is now derived from the
      folder layout, shared with the world tool. `site/test/registered.test.ts`
      is the enforcer the add-a-thing recipe's step 2 never had.
- [ ] **`TONE.steel` and `TONE.steelDark` are two names for one role.**
      `0x64707c` on the warehouse and platform; `0x5c6670` on the office and
      workshop; both were called `STEEL` in their own files, which reads as
      drift rather than a decision. Collapsing them is a VISIBLE change to two
      buildings, so it wants eyes rather than a refactor's side effect
      (C2/C3). → `content/scenery/kit.ts`
- [ ] **The warehouse's no-spawn box misses 1.70 m of its plaza-facing end.**
      Found by the world tool's shell overlay, then measured: the office's box
      covers its shell with ~0.8 m of margin; the warehouse's stops at z −22
      while the building reaches −20.30, and over-reaches 6.85 m of open ground
      behind itself. A spawn roll landing in that strip puts a body against the
      north face. NOT fixed with the refactor, because widening it moves where
      the horde arrives and that wants eyes (C2). `site/test/layout.test.ts`
      pins the overhang as non-growing meanwhile.
      → `content/world/layout.ts`, the `exclude` on the warehouse
- [ ] **Anim and clip still forget the camera.** The world tool remembers an
      arbitrary yaw/pitch/dist/target in its URL because a 150 m map is
      unusable otherwise, and the model bench remembers a preset. The pattern
      exists twice now; anim is the copy that would pay for itself, since a
      weapon pose is judged from four specific angles (weapon-hold.md).
- [ ] **Hold the studio's two guesses in a real hand.** `sweep`'s 260 px
      (how far a drag crosses a field's whole range) and the 500 ms URL
      coalescing window are both measured-correct and unfelt. The Pose tab's
      constant board uses the same sweep; Shift-drag on the timeline is 8 px
      per tick — also unfelt. → [docs/studio.md](docs/studio.md), "what is still owed"
- [ ] **The studio does not remember the camera.** The URL keeps what you were
      looking at, not where you were looking from — and a weapon pose is judged
      from four specific angles (docs/weapon-hold.md). Orbit yaw/pitch/dist in
      the query string, plus a button for first person, which is console-only
      (`studio.orbit.fp`) and is the one view that caught the rifle crossing
      the near plane.

## 3 — The game

- [x] **A day/night cycle and moods** — DONE ([ADR 0054](docs/decisions/0054-a-mood-is-a-table-the-clock-reads.md)):
      the look is a `Look` struct and a mood is a table of them read at a phase
      derived from `world.tick`. Nine stops is the day; one stop is a still.
      Six moods, two settings rows, `?mood=` / `?tod=`. Content-only, no CONTENT
      re-stamp. Pinned by `site/test/mood.test.ts`; the palettes were tuned live
      on real hardware (STATUS carries what that changed).
      → `content/world/mood.view.ts`
- [x] **Waves pick the mood.** Every fifth wave borrows the sky and gives it
      back: `ashfall` at wave 5 (the first tank and tiny), `bloodmoon` from
      wave 10 (the first super), the four between left as the player's own
      world. Painted on the BREATHER's rising edge, where `wave` already names
      the wave that is coming — so the blood moon's 2 s fade finishes before
      the bodies arrive (ashfall's 9 s is a creep, still settling into wave 5
      on purpose). The Cycle opts in; a pinned mood opts out. → ADR 0072
- [ ] **The arc: waves drive the CLOCK.** Stage two, deliberately deferred.
      Today the day laps three or four times a session on its own 600 s
      period while the horde escalates underneath it. Mapping the wave number
      to the phase instead would make the nine authored stops the campaign —
      open at dusk, sink to the dead hour, dawn as the payoff for surviving.
      It composes over ADR 0072 (accents over a meter). Wants tuning against
      a felt session length rather than a guess, and an answer for what
      happens past the quota table's saturation at ~wave 17.
- [ ] **The soundscape is mood-blind.** The ambience beds are wave-driven;
      `ashfall` ought to muffle the world and `blackout` ought to empty it.
      Wants either per-mood assets or a filter/gain node on the bed — a
      decision about audio, not another `Look` field.
      → `content/world/soundscape.view.ts`
- [x] **Re-measure HIGH** — DONE. Noon, `deadlight`, one sitting, bracketed by
      an OFF anchor at both ends (0.59–2.10 ms, healthy): **MEDIUM 3.11 ms mean
      (2.75–3.41), HIGH 4.11 (3.67–4.65)** — about **1.0 ms**, and the ranges do
      not overlap, so unlike the god-ray A/B this one separates cleanly. That
      buys 4096 shadows, full-resolution AO, god rays, DoF, always-on
      aberration and 1.5× dust. Two HIGH samples (45.6, 34.3 ms) were discarded
      as transient spikes — the closing anchor proves the adapter was healthy
      through the run, which is exactly what the anchor is for.
- [x] **Gun shadows in the wrong place** — DONE, and it was not the guns: NO
      CHARACTER cast a shadow with Avatars on (`castShadow` defaults false and
      `avatar.ts` never set it), so a held gun's shadow was the only mark near
      a person who cast none. Fixed in the hero avatar path; the crowd tier
      stays off (its `positionNode` skinning is the documented hazard). ~0.5 ms
      at HIGH with 100 bodies. ADR 0054, trap 4.
- [ ] **Look at the residual shadow slip at a raking sun.** Separate, real, and
      unverified by eye: `normalBias` was a fixed world distance while the tier
      ladder resizes the map, so HIGH was biased 1.82 texels. Now derived and
      capped, halving HIGH's peter-panning (14.9 → 8.2 cm at 15°). If shadows
      still read detached at dawn/dusk/golden hour, the next lever is
      `MIN_ELEVATION`, not more bias.
- [ ] **Judge `bloodmoon` and `neon` after the retune.** Both were reported as
      wrong (blood too harsh, neon disliked) and both were rebuilt rather than
      nudged — blood gained a cool shade side because a red key under a red dome
      has no tonal opposition anywhere, neon was rebuilt around magenta-vs-cyan
      with a much darker dome. Retuned on screen, but not by the person who
      reported them.
- [x] **Froxel volumetric fog — one volume for the air** — BUILT through
      phase 2 at HIGH (ADR 0084). What remains: the live look pass by the
      person who tuned the night, GPU numbers on a healthy adapter, spot
      shadows in the volume, and phase 3 (local fog volumes, the temporal
      A/B). MEDIUM promotion waits on a second machine, godrays' bar.
      → [docs/froxel-fog.md](docs/froxel-fog.md)
- [x] **Gather depth of field — replace the addon node** — BUILT (D1+D2);
      the addon and its rest-mix patch are deleted. What remains: eyes on the
      blur in real play, rest/engaged GPU numbers on a healthy adapter, and
      D3 polish (median pass if noise shows, bokeh highlight boost).
      → [docs/gather-dof.md](docs/gather-dof.md)
- [ ] **Measure god rays on a second machine.** They are HIGH-only on one
      sitting's evidence (~0.3 ms, inside a 0.7 ms spread — a bound, not a
      number). If a second GPU agrees they belong in MEDIUM, where the look was
      tuned and where most people will see them. One line.
      → `content/world/quality.view.ts`, the `HIGH` note
- [ ] **Lamps and headlights do not know the hour.** Exposure papers over it
      (an exit sign is a marker at noon and a beacon in `blackout`), but they
      should actually switch at dusk. That is lamp lifecycle, not palette —
      and ADR 0011 says adding/removing a light recompiles, so it wants
      intensity ramps on lights that already exist.
- [ ] **Weather as an orthogonal axis.** Rain and snow cut ACROSS time of day;
      as moods they would need one per hour × per weather. Wants its own axis
      over the mood, and a precipitation system to drive — neither exists.
      Note `ashfall` is deliberately not this: it is a mood, and it is the
      proof that `variant` can carry a whole day.
- [x] **The build mode is gone; the studio is the editor** — DONE
      ([ADR 0076](docs/decisions/0076-the-studio-is-the-level-editor.md)).
      `packages/client/src/tools/` deleted, with the `build` context, the `B`
      door and the kit's `flyToggle` binding. `buildPalette` moved to
      `render/palette.ts` (the studio reads it) and `ExternalRef` to
      `net/authority.ts` (the tow hitch runs on it). Flight and the grab beam
      became `'always' | 'granted'` pawn options; dead grants flight from a
      worn **jetpack** (`content/gear/`) and grants the beam to nothing yet.
      Pinned by `site/test/jetpack.test.ts`. **Eyes owed: the pack in a real
      hand** (§0) — the tank's feel, the gauge's placement, and the pack's
      silhouette on the back.
- [ ] **The gravity gun, if we want the beam back.** The machinery is intact
      and dormant (`packages/body/src/abilities/grab.ts`): granting `canGrab`
      turns the beam, the reach wheel and the `beam`/`carry` brackets back on
      together. Two things to decide first — the ability requires EMPTY HANDS
      today (`!st.weapon`), which a held gravity gun would have to reconsider;
      and `reachIn`/`reachOut` lost their pad buttons to the jetpack, so the
      pair idiom ([ADR 0021](docs/decisions/0021-a-mode-owns-its-inputs.md))
      is where they come back from.
- [ ] **The tank belongs to the PACK, not the pawn.** `PlayerState.flyFuel`
      today, which means two packs share one tank and a spent one cannot be
      swapped for a fresh one — a real item would let you carry a spare. Moving
      it costs the pack a script, and the pack having NO script is currently a
      design claim `site/test/jetpack.test.ts` asserts. Worth doing, worth
      deciding out loud first.
- [ ] **A studio variant picker**, if the truck should have paint jobs again.
      `paletteHints.variants` and `TRUCK_PAINTS` died with the place tool's `T`
      key ([ADR 0076](docs/decisions/0076-the-studio-is-the-level-editor.md));
      the spawn-param mechanism (`colors` over `colorSlots`) is untouched, so
      this is a picker in `site/studio/world/` writing `params`, not plumbing.
- [ ] **Look at the jetpack on a real screen.** It shipped invisible once
      already — a grey box on a grey deck at night — and the fix (hazard-orange
      shell, twin bottles, a twelve-prim static skin) is UNWATCHED. Two
      questions eyes answer and tests cannot: does it read at range on the car
      park's top deck, and does it sit right on a running back (the sling's
      `whenWorn` rule puts a slung rifle on its left side, and that pairing has
      never been drawn).
- [x] **A thruster tell while flying** — DONE
      ([ADR 0077](docs/decisions/0077-fire-is-a-ramp-a-particle-walks.md)): two
      flame plumes out of the modelled nozzles, driven by the wearer's
      `AnimState.FLY` through the new `EmitterDriveState.worn`. **Eyes owed —
      every number in `content/fx/flame.view.ts` is reasoned, not seen** (§0).
- [ ] **Two of four cursor states were dead — audit the rest of that mirror.**
      Fixed in ADR 0077's addendum (`attach` and `seats` were missing from
      `AimSystem`'s interactable predicate, so a worn item and EVERY VEHICLE
      showed no prompt). The class of bug is a hand-written mirror of another
      module's rules; `AimSystem` claims in its header to mirror `runInteract`
      and had drifted. Worth one pass over the other places that claim to
      mirror the sim (the aim assist's target test, `canCarry`, the HUD's
      verb table) before assuming this was the only one.
- [ ] **Fly it, and tune the thrust constants on feel** — ADR 0078 turned the
      jetpack from a velocity-set noclip into a force (gravity always on,
      steering a third of the lift, drag, a plane cap, a kick). Every number is
      reasoned and none is watched, and feel is the category tests are worst
      at. The knobs are all `THRUST_*` in `packages/body/src/tuning.ts`.
- [ ] **The three-beat descent's missing first beat.** A cut thruster goes
      straight from FLY to FALL. Artistically it wants a brief recoil in
      between — the body sagging as the engine dies, ~0.2 s — before the dive
      posture takes over. `AnimState.FALL` is the seam it would hang off.
- [ ] **A thruster SOUND.** The pack is silent. `ViewDef.audio` already keys a
      positional emitter off an entity's own action lane; a worn item's host
      fact now reaches the particle emitters but not the audio ones, so this is
      the same seam one system over — worth doing together with any second
      wearable that needs it, not before.
- [ ] **Spend the fire system on something else, which is the test of it.**
      `content/fx/flame.view.ts` claims to be reusable and has exactly one
      caller. A burning barrel (`FLAME_LAZY`, no jet, high buoyancy) is the
      cheapest second one and would say whether the seam is real.
- [ ] **`RigRenderer` should read `SimWorld.wornOn`** instead of rebuilding the
      reverse gear index every frame (ADR 0077 exposed it; the rig predates
      it). Deliberately not done in that change: the rig is golden-pinned, and
      the swap buys nothing visible — it is a duplication cleanup to do when
      something else is already opening that file.
- [x] **The flame anchors to the sim body, not the drawn bone socket** — DONE
      ([ADR 0079](docs/decisions/0079-a-plume-is-born-where-you-can-see-it.md)),
      and the "few cm" this line used to claim was a guess off by an order of
      magnitude: a worn body sits 38 cm behind the capsule centre.
      `ParticleEmitter.bone` anchors at a drawn bone, which any static-skinned
      def can now use (a muzzle flash on the barrel, sparks at a wheel).
- [ ] **THE STUDIO RUNS NO EMITTERS, and that is why four rounds of fire were
      shipped blind.** `site/studio/` is the tool for judging looks, and
      `EmitterSync` lives in `createApp` — so every particle effect in the game
      (exhaust, tyre dust, impact bursts, blood, the jetpack's flame) is
      invisible to it. Judging fire meant running the whole game, staging a
      pack, pinning a body from the console and reading sprite colours back
      with `scene.traverse`
      ([ADR 0080](docs/decisions/0080-a-flame-is-a-tongue-not-a-disc.md)'s
      addendum has the loop). An FX bench — one emitter, one background, a
      mood switch and a colour readout — is the fix for the whole class.
- [ ] **Feel the jump wind-up in a real hand.** ADR 0083 spends 67 ms of
      input latency on every jump for the grounded push-off gather. Watched as
      studio stills (dip → kick → tuck all read); the LATENCY is feel and only
      a hand can judge it. The knob is `JUMP_WIND_TICKS` (0 = instant).
- [ ] **The charge jump, if wanted.** "Charge up the pump to jump full
      height" — hold-to-charge with a deeper crouch, release to launch.
      Deliberately not built in ADR 0083: max jump height is load-bearing
      (ledge-catch, vault and hang engagements, the parkour suites), so gating
      FULL height behind a charge changes the movement meta, not just the
      look. If wanted, the shape is: wind extends while held (to ~12 ticks),
      liftoff on release, vy scaled between a QUICK floor and the CURRENT max
      — never above it, so every pinned reach stays true.
- [ ] **Feel the new jump in a real hand.** ADR 0082 gave the legs to the
      clips at every speed (the stride-leap scissor is overridden, ~a tenth
      reads through). Watched as studio stills — launch gather, apex tuck,
      brace reach all read; MOTION at full speed is owed eyes. Knobs:
      `JUMP_LEG_AUTHORITY`, and the brace pair shared with the dive.
- [ ] **Fly the inertia layer.** ADR 0081 gives the hover a felt-acceleration
      response (limbs lag a lift, float a cut). The SIGNAL is measured live and
      the response is unit-tested both directions; the AMOUNT is a first pass.
      `ACC_LEG`/`ACC_ARM`/`ACC_CHEST`/`ACC_SURGE` in `gait-clips.view.ts`.
- [ ] **Secondary motion: spring-damped limbs.** The natural next step past
      ADR 0081 — limbs that overshoot and settle rather than tracking
      acceleration instantly. Wants per-bone spring state in the rig, which is
      the golden-pinned path, so it has to prove identity at rest first.
- [ ] **Physical limbs in flight, IF the netcode ever allows it.** The active
      ragdoll already blends drawn bones toward physical parts by `1 − tone`,
      so dropping arm tone in flight would make them genuinely drag. Rejected
      in ADR 0081 on BANDWIDTH, not looks: ADR 0032 trims the doll off the wire
      when unread, and a permanently slack arm would put it back for the whole
      flight. Revisit with the trim decision, not on its own.
- [ ] **Look at the re-tuned flame.** ADR 0080's addendum fixed two bugs found
      by looking (square particles, a ramp entirely above the bloom threshold)
      and re-tuned spread/turbulence/opacity/stretch on top. The BUGS are
      confirmed fixed on screen; the new tuning is one pass and wants a second
      pair of eyes — especially in flight, which is the only place the plume
      has air under it.
- [ ] **Spend `stretch` on the other directional effects.** Sparks, a muzzle
      bloom, blood in flight and rain are all things that are elongated by
      their own motion and are currently drawn round
      ([ADR 0080](docs/decisions/0080-a-flame-is-a-tongue-not-a-disc.md) built
      the mechanism for the jetpack; it costs one view-space transform per live
      particle and is opt-in).
- [ ] **Spend `bone` on the muzzle flash.** `ShotFX` positions its flash from
      the gun's body pose; every weapon is a proxy collider with a bone
      silhouette, so the flash has the same offset problem the jetpack had,
      smaller. Worth checking before assuming it looks right.
- [x] **Game modes** — DONE (ADR 0042): a mode owns the population layer and declares its HUD, in `content/modes/`. `survival` (waves) and `sandbox` (a fixed field, no Director — the live fps sweep, working again). Settings → Gameplay picks one; a match runs the default. Pinned by `site/test/modes.test.ts`. **Eyes owed: the live sweep itself** (§0).
- [ ] **LAST LIGHT** — the generator siege now has a seam to land in (ADR 0042); the design and its three non-code gates are unchanged. → [docs/game-mode.md](docs/game-mode.md)
- [x] **Avatars take the rig's distance LOD** — DONE (animation-scale.md
      phase 1): `AvatarSync` strides its retarget/humanoid/spring work on
      `RigRenderer.lodBandOf`, banking skipped dt; the first-person mesh
      traverse only runs when the answer changes. Pinned by
      `site/test/avatar.test.ts`.
- [x] **Avatars are frustum-culled again** — DONE in code: each skinned mesh
      owns a sphere pointed at the body every frame, through that mesh's own
      world matrix. Was off entirely, so every avatar was submitted in the main
      pass and every shadow pass. **⚠ NOT SEEN ON A SCREEN** — the live check
      could not run (Chrome's GPU adapter started refusing; a browser restart
      clears it). **Watch for bodies popping out at the screen edge and in
      shadows.** → [docs/animation-scale.md](docs/animation-scale.md) phase 1
- [x] **Avatars drop to prims past 50 m** — DONE (animation-scale.md phase 4):
      **870 draw calls → 112** at `?mode=sandbox&horde=800`, same 823 entities.
      Draw calls no longer scale with horde size. 8 m of hysteresis because a
      bind clones a scene graph. Pinned by `site/test/avatar.test.ts`. **Eyes
      owed: walk at a crowd and watch the boundary for a pop.**
- [ ] **Authored motion at horde scale** — the bake, the three tiers, and the
      order to build them in. Supersedes the "fix or delete the clip lane"
      question below: the answer is neither, it is to bake the twelve clips we
      want into key tables (308 KB against the 6.9 MB GLB) and point muscles,
      the rig and a GPU tier at the same data.
      → [docs/animation-scale.md](docs/animation-scale.md)
- [x] **Delete the unreachable mixer path** — DONE 2026-08-23, on the second
      attempt. 262 lines out of `render/avatar.ts` (1670 → 1408) plus the
      `attackClips` def field and the tests that served it.

      **The first attempt's cause, finally diagnosed.** A VRM carries two
      skeletons: `retarget` writes the NORMALIZED bones (that is what `bind`
      collects into `inst.targets`) and the mesh is skinned to the RAW ones.
      `autoUpdateHumanBones` is the only bridge — three-vrm: "copies pose from
      normalizedHumanBones to rawHumanBones on update". The old gate set it to
      `!clipped`, which with the mixer unreachable was always `true`; the
      rewrite set it to `false`. Every write still happened and every
      normalized assertion still passed, while the body froze in its bind pose
      at the origin with `replacedEntities` hiding the prim underneath.

      **Two corrections to the earlier account.** The "fix to `true` did not
      work" conclusion was wrong — it was a stale read taken before the async
      VRM bind completed, and a working fix was reverted on it. Verified since:
      after forcing frames, every avatar tracks its body to within 0.17 m.

      **What made the second attempt safe** was building the detector first:
      `site/test/avatar.test.ts` → "the retarget's writes have to reach the
      skinned skeleton". The fake VRM had no raw bones and no flag, so
      `!== undefined` was false and the branch never ran headlessly — which is
      how a broken build passed 1,110 tests. The fake now models both, and the
      detector was proved by reintroducing the exact shipped line and watching
      two independent tests go red. `driveClips` is gated on `clipped`, which
      requires `attackLive`, which requires `inst.playing === 'attack'` — and
      that is set ONLY inside `driveClips`. The state cannot bootstrap, and the
      else-branch resets `playing` every frame. So `VRM|ZombieScratch` never
      plays and `driveClips`/`fadeTo`/`bindClips` are unreachable (~150 lines).
      The 7 MB bundle cost is already gone — content stopped declaring
      `attackClips`, so nothing fetches the bank at runtime. What is left is
      deleting the unreachable code, and that waits on phase 3: the bake's
      retarget may want `retargetLibClip`/`libToHumanoid`, in the same block.
- [ ] **The tab strip has no plan for a fifth tab.** *(Relieved, not solved, while multiplayer is parked — the strip is back to four. It returns with the tab: ADR 0053.)* Multiplayer landed past a guard that was mirroring a stale count; at 640×480 with a 200 px header inset the tabs are 45 px against a 48 px legibility floor. The remedy the strip's author named is abbreviated labels or a scrolling row. Extent pinned by `site/test/ui-layout.test.ts`.
- [x] **Variant TTK** — tanks/supers never dump on a headshot; normals lose the one-tap after wave 6; HP +4%/wave to 1.5×. Pinned by `site/test/variant-combat.test.ts`.
- [x] **Three drops** — insta-kill, double damage, bullet-time. Walk-over orbs after wave 3. Same test file.
- [x] **Plaza buildings** — workshop + office. Pinned by `site/test/buildings.test.ts`. Eyes still owed (rest silhouette). *(The car park and the staged extra guns went in the 2026-09-01 level cleanup — one of each item, on the deck.)*
- [x] **Bodies are a switch** — DONE: Settings → Graphics → Bodies, or
      `?avatars=off`, swaps every skin for the prim rig live, in both
      directions. Render-only, so it works in a match too. Pinned by
      `site/test/avatar.test.ts`. Measured since: avatars 30 fps against prims
      120 at ~100 bodies, and 112 draws against 57 once the LOD landed.
- [ ] **Decide the zombie-model question.** A four-way choice was researched
      and deferred: a VRM breaks dismemberment, a GLB keeps it, and the
      reserved `RigRenderer.skinnedBones` seam is the path that gets both. The
      Bodies switch does not settle it — it makes the cost of each side
      measurable and lets ADR 0015's dismemberment finally be watched.
      → STATUS, "The pawn"
- [x] **Zombie vocalizations** — DONE, and this line had gone stale: the
      shared zombie view (`creatures/kit.view.ts`) wires swipe/death/hurt
      one-shots on the action lane, and `GroanFX` plays the ambient bank from
      `site/main.ts`. Unused spares (`attack2/3.mp3`) stay for variation when
      the audio lane learns round-robin. Needs ears on real speakers.
- [ ] **Combat feel, in the doc's own order** — real gun recordings first
      (content-only, ranked the single biggest available win); code-side, the
      list is now DONE through item 5. **Landed so far:** manual reload + off-hand
      fetch + slide cycling + multi-joint recoil ([ADR 0058](docs/decisions/0058-a-reload-is-the-window-a-clip-fits-through.md));
      the shot-declaration seam — per-weapon camera kick + FOV punch + muzzle
      light + rumble (`ViewDef.shot`), the hitmarker + kill confirm, and the
      honest crosshair bloom ([ADR 0066](docs/decisions/0066-a-weapon-declares-its-own-shot.md));
      surface-keyed impacts + bullet holes + ejected brass, with scenery
      tagging itself by TONE ([ADR 0067](docs/decisions/0067-a-bullet-leaves-a-mark.md));
      the rifle's learnable recoil pattern on the CAMERA (`kick.pattern` —
      sim-side would make the crosshair lie) and first-person viewmodel sway
      (`VM_*`) — ADR 0066's addendum. **Most of 0066/0067 is unwatched** —
      the muzzle-light stall was caught live and fixed (ADR 0011's dimmer
      rule); every other number is a reasoned first pass awaiting the studio
      loop. Still open code-side: viewmodel FOV/depth scale (the FP
      wall-clip pair), a muzzle smoke wisp, a glass shatter kind.
      → [docs/combat-feel.md](docs/combat-feel.md)
- [x] **THE AXE — the first melee weapon** — DONE, phases 0–5
      ([ADR 0074](docs/decisions/0074-a-swing-is-a-window-the-body-fills.md)):
      the swing window seam, the arc sampled from the same clip the body is
      posed from, the swept-segment hit, one opener plus charge, RMB block
      and an attack from it that is the down clip plus a blend (no second
      authored chop). Damage reduction on a held block is still owed.
      11-prim build on a hip `tool` slot.
      **UNWATCHED** — measured headless against the real rig
      (`axe-swing-pose.test.ts`), never looked at.
      → [docs/melee.md](docs/melee.md)
- [x] **Look at the axe** — DONE, and it cost the chain: measured on the HEAD
      rather than the hand, the follow-up could not reach and the heavy froze
      mid-window. Cut to one strike, carry derived from its own frame 0.
      → [docs/melee.md](docs/melee.md)'s amendment
- [ ] **Pose tab: ghost the joins and onion-skin the live window.** The head
      path is already drawn; what is missing is a faint axe at t=0 and at
      rest-after, and two or three ghost hafts along the live ticks, so a
      mid-stroke overlay that does not meet the stills is visible as a flail.
      One-click "loop this strike" on `[`/`]`. Do not add a second overlay.
      → [docs/studio.md](docs/studio.md) "What would actually make swings cleaner"
- [ ] **First person does not swing.** `viewmodelWeapon` short-circuits the pin
      and reads nothing from `swingBlend`/`swingT`, so the axe is static in the
      main play view while damage lands. Framework, `render/rig.ts`.
- [ ] **Cross-body arcs wring the wrist past `GRIP_WRIST_MAX`.** The weapon
      rides the CLIP's forearm; the drawn one is placed by IK and its twist is
      the solver's. They diverge exactly where a good axe cut goes. The lever is
      the elbow `swivel`, driven from the clip's own twist.
- [x] **The studio hides cylinder prims after a world reset** — DONE
      (ADR 0075): after a full replay, cylinder pools get a fresh cel material
      with the native RNG restored around the uuid. Incremental forward seeks
      skip the reset, so they never hit it.
- [ ] **The axe's BLOCK** — `Defend` is measured and baked and has no reader.
      It needs a second seam (a held item reducing incoming damage, in
      `packages/body/src/damage.ts`), which is a bigger ADR than the pose
      window. → [docs/melee.md](docs/melee.md) §8
- [x] **An elbow POLE for `solveTwoBone`** — DONE, `swivel`, and done TWICE:
      the first one rotated about bone-space Y, which is not a pole and only
      worked on limbs that happen to lie near Y. It is Rodrigues about the
      shoulder→wrist axis now. Zero is bit-for-bit the old solve either way,
      so the goldens never moved.
      → [ADR 0024](docs/decisions/0024-a-weapon-seats-on-the-body.md)
- [x] **A first-person VIEWMODEL** — DONE, `WieldSpec.viewmodel`, plus the
      conditional support arm. Both weapons clear the near plane and the
      crosshair in every stance.
- [ ] **First person still has no viewmodel FOV or depth scale**, which are the
      two that stop a weapon poking through a wall: it is placed in front of the
      CAMERA and nothing keeps it in front of the WORLD. Current practice
      favours a per-vertex scale in the material over a second render pass, and
      `ViewDef.partMaterial` is the seam. First-person sway at its own amplitude
      is the third. → [docs/weapon-hold.md](docs/weapon-hold.md)
- [ ] **Wearables have no assist and no automatic path.** Picking up got easy
      for WEAPONS; `nearestLoosePickup` is deliberately wieldable-only because
      there is no wearable content to test against yet. When the backpack/hat
      folder lands, decide whether `attach` items join it.
      → `packages/body/src/shared.ts`
- [ ] **Nothing tells you a weapon was picked up automatically.** The gun
      appearing is its own feedback and may well be enough; worth a look once
      somebody plays it, alongside the `gearDenied` notice that already exists.
- [ ] **The one-handed pistol carry has had no pass.** Only the aimed pose was
      worked; `deagle hold` t 200–240 shows the carry and nobody has looked at
      what the free arm is doing. `VRM|PistolIdleLoop` is the bank's answer and
      it is a TWO-handed ready — so the first move is the design call, not the
      clip: does the deagle carry one-handed or two?
      → [docs/weapon-hold.md](docs/weapon-hold.md)
- [ ] **Is 0.55 the right ADS speed to PLAY at?** It is a gameplay change, not
      only a look — the aimed walk went from 4.9 m/s to 3.85, which is what
      stopped the stride splaying but also changes every fight in the horde.
      Wants hands on a controller, not a screenshot.
      → [ADR 0059](docs/decisions/0059-the-sight-line-is-the-contact-point.md)
- [ ] **The rifle's crouch stance reads as a lunge.** One leg forward and bent,
      the other back on its toe, under a very upright torso. Watched during the
      weapon pass and left alone: it may not be weapon-specific at all, and
      nobody has compared it against an unarmed crouch.
- [ ] **The point-shoot lean may be too much at speed.** `POINT_LEAN` 0.13 reads
      as commitment standing; hip-firing on the move has not been watched in
      motion. → `rig/tuning.ts`
- [x] **A teammate's gun does not kick** — DONE, exactly the named fix:
      `WieldSpec.fireAction`, edge-detected on the replicated action lane by
      the rig (holder timing bit-identical — the goldens never moved). Also
      fixed the remote scanner treating a reload announce as a shot. Cannot be
      WATCHED until multiplayer un-parks; the mechanism is pinned by
      `site/test/shot-feedback.test.ts`.
      → [ADR 0066](docs/decisions/0066-a-weapon-declares-its-own-shot.md)
- [ ] **Every hand on every weapon is the same four numbers.** `HAND_PISTOL`
      poses lead and support alike on both guns; a magwell grip, a forend grip
      and a pistol's support wrap are three different hands.
- [x] **The weapon HANDLING verbs** — DONE ([ADR 0058](docs/decisions/0058-a-reload-is-the-window-a-clip-fits-through.md)):
      the off hand fetches a magazine (`VRM|PistolReload` on the pawn's off arm
      and head), the slide/bolt cycle and the magazine leaves its well
      (`RigDef.partMotion`), and all three weapons' reload pins moved from thigh
      height to where hands actually work. **Not** via `pose: 'custom'`, which
      this line proposed and which would have broken ADR 0014 — custom rigs pose
      in the first draw pass and the hand-glue lives in the second.
      What is LEFT of it: the draw is still a 16-tick lerp from wherever the gun
      was lying. → [docs/weapon-hold.md](docs/weapon-hold.md)
- [x] **A pistol held above the eye** — DONE
      ([ADR 0059](docs/decisions/0059-the-sight-line-is-the-contact-point.md)):
      `WieldMount.follow`, the aim-pitch lift, a support socket that reads as a
      second hand, an ADS movement penalty, and a body behind hip fire. The
      studio can also draw `ViewDef.model` weapons now (`StageOpts.models`),
      which is why `combat-pistol` had never been judged.
- [ ] **Breathing should start in the body.** The aimed weapon wanders on a
      `dSin` applied to the GUN (`AIM_SWAY`); now that the seat rides the chest
      it should be a slow chest rise the weapon follows. A sim↔render pair —
      move the wander out and cut `AIM_SWAY` to match — rather than a second
      wobble stacked on the first. → [docs/weapon-hold.md](docs/weapon-hold.md)
- [x] **The aim raise is a lerp** — DONE: a damped spring, ~5.7% past the seat
      at 0.25 s, settled by 0.52. Pinned by `site/test/gun-anim.test.ts`.
- [ ] **Nobody shifts their weight.** Legs straight and parallel in every
      stance. Contrapposto is the cheapest remaining win on the whole figure
      and it is not weapon-specific.
- [x] **Let a replica SEE a reload.** Shipped as ADR 0031's item-flag derive
      seam (`WielderCtx.itemFlags` — the gun's own replicated animFlags reach
      the derive path); pinned by `site/test/reload-remote.test.ts`. This
      entry predated the ship and was never checked off.
- [ ] **The shove verb.** `STAGGER_IMPULSE`'s middle escalation shelf is
      unreachable by any shipped weapon, so a whole tier of reaction has never
      fired in play. Content, not framework.
- [ ] **A backpack and/or hat folder** — the `back`/`head` gear slots and the
      avatar gear fit accept tags no content declares.
- [ ] **A non-humanoid creature**, so `pose: 'custom'` has a consumer. The
      extension point is fully built and entirely unproven — nothing in this
      repo uses it. → [docs/animation.md](docs/animation.md)

## 4 — The horde beyond phase 5

All of these are gated on §0 telling us which half of the frame is actually
the wall. → [docs/horde-procgen.md](docs/horde-procgen.md) part 6 has them
ranked by what a player would notice, with the dependencies made explicit.

- [x] **The 12–20 m depth blind spot** — DONE: `estimateRanks` (creature
      kit) counts the corridor toward the viewer off `ctx.peers` — no ray —
      on the gaze cadence, feeding the same `hidden` rule. Measured on the
      new `arc` bench scene (the Director's own pack-in-an-arc geometry;
      the old `approach` RING is the one shape depth cannot help and sat
      flat, which is why the scene pair now exists): arc-100 mean 4.42 →
      3.46 ms (−22 %), p95 12.83 → 8.53 (−34 %), hib 15 → 50 of 100.
      **Eyes still owed:** a body at 15 m is big enough that its doll
      popping may read — the corridor is deliberately capsule-narrow so the
      safe error is under-sleeping; tighten before reverting if it shows.
- [x] **Give `st.seen` its second meaning a second flag.** DONE — `st.trail`
      carries the LOD's visibility promise, `st.seen` stays navigation; the
      writers set both, the lifecycle is pinned by the two-flags describe in
      `site/test/horde.test.ts`. Split precisely so the depth-blind-spot work
      above can diverge them without a fourth regression.
- [x] **The crowd instanced-skinning tier** — DONE and **DEFAULT ON**
      (ADR 0046; `?crowdskin=off` keeps the prim A/B): every zombie past the
      hero budget wears ONE draw per variant — K_j pure-math pose per body,
      palettes in a whole-uploaded DataTexture, MToon `positionNode`
      override held on hardware (151 bodies, 4 draws). The close-range look
      passed its live judging 2026-08-25.
      **Known issue, tracked:** a residual one-frame blink remains at the
      crowd→hero handoff even after the two shipped fixes (bound-only
      `isBound`, exit-overlap + nearest-cap). Quick, cosmetic, cause not yet
      isolated; the hero 50 m drop shows the same one-frame shape in default
      mode, so suspicion sits on the hero bind's first visible frame, not on
      the crowd side. Next probe: forced-frame capture around a staged bind.
- [ ] **The render half of 60 fps at horde-300** — measured 2026-08-25 (30 s
      in-page sampling profile, cold machine, 48–51 fps): rig 4.9 ms
      (golden-pinned FK — not safely compressible), sim 4.3, renderer 4.0,
      crowd 2.2, heroes 2.1. **First lever DONE:** the crowd tier's `K_j`
      pure-math pose path (ADR 0046) — crowd 2.2 → ~0.5 ms, 56 fps same
      sitting, bit-exact parity with the reference clone. **Second lever
      DONE:** audio emitters left the scene graph (ADR 0052) — 6,610 →
      4,782 nodes, and with both levers **horde-300 crowdskin reached
      65–68 fps: the 60 fps target is PASSED** (CPU ~11.4 of ~15 ms).
      Remaining if more headroom is ever wanted: the palette row-range
      upload (~0.4 ms, safe), the 333 pooled Sprites still composing in the
      walk (~0.1 ms). Ears on ADR 0052: listened, passed; crowdskin look:
      passed, flag defaulted ON.
- [ ] **The 120-fps campaign** — accepted 2026-08-25; the staged plan
      (diagnosis, research, budget math) lives in the session artifact "A
      Thousand Zombies at 120" and its phases land here as they go:
      - [x] **Phase 0, the press profiled:** staged 80-zombie press, live —
            SIM 117.9 ms ×15 at 29 fps (the unclamped accumulator's spiral),
            press tick ~12.9 ms vs ~4 idle, rig 11.7 ms (a press is all
            band 0). The crush bench is the headless proxy for Phase 2.
      - [x] **Phase 1, overload degrades on purpose (ADR 0050):** the
            2-step catch-up clamp (refused ticks SHED — fractional slow-mo,
            never a spiral) + the render-only load governor (stride shed
            incl. band 0, hero budget halving, possessed bodies exempt,
            panel line). Same staging after: **88–99 fps, SIM ×1, governor
            L2, recovery verified live.**
      - [ ] **Phase 2, the press sim diet** — the crush profile attributed
            the press tick: ~58 % Rapier, ~12–15 % brains. Two findings
            close the contact half: zombie-vs-zombie was ALREADY
            capsule-vs-capsule (standing dolls are ghosted — the guessed
            diet did not exist), and the solver split (world 4 + stiff
            boosts) was **PROBED AND KILLED** (ADR 0051: −59 % ceiling
            real, but base+boost ≠ base-16 — position-phase behaviour
            broke four tuned crash/corpse behaviours; reverted bit-clean).
            Remaining lever: press-aware DETERMINISTIC brain striding
            (content altitude, zombie-brain.ts), plus ADR 0051's named
            retry conditions if Rapier's iteration semantics ever allow
            an equivalence proof.
      - [ ] **Phase 3, render half to ~4 ms:** far-tier bone LOD (#5 above),
            GPU per-instance culling / indirect draw (#6), the small
            leftovers.
      - [ ] **Phase 4, the thousand:** far-tier pose in a TSL compute shader
            (A3/4e-2 — K_j is the reference implementation + parity harness
            the port needs) and the render-only horizon horde (4e-1).
      - [ ] **Phase 5, the sim leaves the render thread:** Worker +
            SharedArrayBuffer transform mirror — shape (a), DEFAULT. Shape
            (b) "solo is a match" is PARKED: matches feel worse than solo
            today (reported delays), and solo must not import that. The
            match-feel investigation (input-to-photon solo vs match, interp
            buffer, prediction window, send cadence) is its own item and a
            prerequisite for ever revisiting (b).
- [ ] **GPU per-instance culling / indirect draw** — funds the two below
- [ ] **A render-only far horde on the GPU** — "endless" you can see
- [ ] **Far-tier pose in a compute shader**
- [ ] **Far-tier bone LOD** past 50 m — needs eyes before it needs code
- [x] **The `setEnabled` probe** — PROBED AND KILLED on its own measurements
      (2026-08-16, both forms, one sitting). Disable-on-hibernate: rest-800
      −33 % (14.1 → 9.5 ms) but crush-400 **+33 %** and driving +18 % — the
      broadphase remove/re-insert transition is a real cost and a crush
      CHURNS hibernation. Disable-after-90-thinks (meant to dodge the
      churn): worse everywhere, crush-400 +41 % and the rest win gone.
      Whatever enable/disable does inside this Rapier build is not the
      cheap lever the 4 ms ceiling assumed; the post-mortem lives on the
      hibernate entry in `packages/body/src/doll.ts`. A future attempt
      starts by profiling Rapier's setEnabled itself, not with a flag.
- [x] **The island poll** — DONE (ADR 0045): the crush's second wall, found
      by re-profiling after phase 1 removed the first. `authorityPass` polled
      contact pairs of every held awake body every tick (26 % of crush-400);
      now a JS occupancy grid of neutral parts gates the wasm, with a direct
      mode where the held set is small. Same-sitting: crush-400 −32 %, no
      scene regressed. The first gate (held size alone) cost rest-800 +41 %
      for one working-tree commit — the both-sides rule is the lesson.
- [ ] **Update-range instance uploads** — ATTEMPTED AND REVERTED 2026-08-24:
      live, ranged uploads moved 792 MB/s where whole-buffer moved 39 —
      three r185's WebGPU binding path inflates float-indexed attribute
      ranges ~16-20×. The post-mortem (and the writeBuffer-count method that
      caught it) lives in [docs/horde-procgen.md](docs/horde-procgen.md) §5a;
      any re-attempt starts inside three's `WebGPUAttributeUtils`, not here.
- [x] **Phase 3 — a far walker is a phantom** — DONE (ADR 0047): far
      hibernating walkers leave the broadphase (fixed + colliderless, brain-
      integrated, caps route a logical velocity, weapon rays sweep phantoms
      in JS). Same-sitting: rest-800 −48…−55 % (5.86–6.75 ms, 772/800
      phantom) — the retired ≤ 6 ms target, met; crush unchanged; driving
      −10 %. Pinned by `packages/engine/test/phantom.test.ts` +
      `site/test/zombie-phantom.test.ts`.
      **Phase 3b, later:** a wire bit so REPLICAS drop their dynamic bodies
      too (today the win is solo + hub); promote-on-blast when a far-field
      explosion exists. **Eyes owed:** the phantom field live — walking,
      resting, promoting at the ring without a visible seam.
- [x] **The crush's ray budget** — DONE (`zombie-rays.test.ts`): each ray
      species got a cache whose invalidation is correct by construction for
      what the ray answers, never a blind cooldown. Ground (feeds one
      boolean): cached GROUNDED stands while Δy < 0.25 m, vy > −1 and the
      safety recheck holds; cached NOT-grounded is never trusted. Wander wall
      (static walls): a CLEAR stands until half the probe length travelled or
      ~20° of turn — geometric, so a wall provably cannot enter the window.
      Gaze: bodies ≥3 ranks deep re-check at 3× the period; front ranks and
      the ATTACK_RANGE bypass untouched. Same-sitting: crush-400 −11 %,
      rest-800 −6 %, arc −4 %; hib counts unmoved. The suite pins the three
      silent catastrophes: a faller stuck cached-grounded over a despawned
      bridge, a wanderer walking through the office's closed east face, and a
      stretched front rank.
- [ ] **Phase 2's two leftovers:** wanderers as sector COUNTS, and spawn
      visibility as a real occlusion test rather than a distance

## 5 — The body

- [ ] **Rise-phase heel squaring** — the side entry hands the shared rise a
      worse stance than the supine one, through the same exit clip. Suspect:
      yaw drift at entry hand-off. Wants the studio's eyes before more
      numbers. → [getup.md §14](docs/getup.md)
- [ ] **The knees/seated intermediate** — the production shape shipped games
      use, and the most promising lever left on the residual forward lean.
      → [getup.md §6](docs/getup.md)
- [ ] **Getting up against a wall** — explicitly out of scope so far, and
      named by both Rockstar and Respawn as the hardest case.
- [ ] **A real grasp joint + wrists** — ragdoll.md calls this the biggest
      remaining visual ceiling. Today a hand plants a render pin, not a
      constraint.
- [ ] **Toe contact points** — feet are single boxes, so the prone press-up
      pivots flat-footed. An anatomy change (ADR 0004).
- [ ] **Two one-number feel calls, after the pre-flight:**
      `DOLL_RECOVER_TICKS` (a struck arm's tone recovers faster than the arm
      settles) and `STAGGER_TONE`.
- [ ] **Studio feel tuning** — the seated rise carries more of the body than
      it should late in the fold.

Four measured-but-unsolved body problems are NOT tasks here because none has
an agreed fix — they are written up in STATUS's **Open, measured**: limbs
tunnelling thin obstacles (CCD measured and rejected), settled muscles being
inert, the avatar hip correction applied along world Y, and a big body's rise
being more violent than proportional.

## 6 — Debt

- [ ] **`engine/src/sim/world.ts` is 3,500 lines** against the 1,700 the house
      style names. The next subsystem it grows should arrive as a new file.
      → [docs/conventions.md](docs/conventions.md)
- [ ] **`content/pawn/body.vrm` has no recorded provenance**, and there is no
      LICENSE file. Both block sharing the repo with anyone, and both need the
      owner rather than an agent. → [ASSETS.md](ASSETS.md)
- [ ] **No soak/bot harness.** Headless clients driving load and hash-checking
      is how the ancestor found an O(N²) fanout melt at ~40 clients.
- [ ] **Delete the pre-0027 swap plumbing** — dormant since the ragdoll became
      the doll. An ADR rather than a cleanup, because `reqRagdoll` is a wire
      message.

---

## Explicitly not planned

- **Accounts / cloud saves / matchmaking / a portal.** Local-first keeps the
  door open; build it when a game needs it, not to have it.
- **A CLI, codegen, or a scaffolder.** "Copy the repo" is the scaffolder — a
  generator would be a second definition of the folder shape, free to drift
  from the checked one.
- Eight horde techniques were researched and declined on the record, from
  impostors to ORCA. → [horde-procgen.md](docs/horde-procgen.md) part 7.

## The standing gates

Every change: `npm test` · `npm run typecheck` · `npm run check` green;
goldens byte-identical unless deliberately re-baselined; the determinism
canary stays the loudest test in the repo. Feel-relevant work is feel-tested
in the running site — tests don't feel.
