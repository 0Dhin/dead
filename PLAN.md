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
      → [docs/horde.md](docs/horde.md) part 6, and STATUS's **What is owed to EYES**
      for the full list of what needs looking at.

## 1 — Multiplayer, which is where the horde work was heading

> **PARKED, 2026-08-25** ([ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md)).
> `MULTIPLAYER = false` in `site/config.ts`; the focus is the single-player
> run. Nothing below was undone — the code, the hub and the `*-online` tests
> are all still here and still green on every `npm test`, which is the whole
> reason it is a flag. Un-parking: flip it to `true`, `npm run green`, then
> **play a real match** — the tests prove replication, not feel, and feel is
> the half that was not working.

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

- [ ] **Wire `zombie/attack2.mp3` and `attack3.mp3`, or delete them.** Three
      attack variants shipped, one is imported. Random variation is the
      obvious intent and a feel call, not a cleanup.
- [ ] **A second site**, and this is the one that actually tests the kit. Copy
      it, delete the content folders, build a different game. The altitude
      rule, copy-portability and the `@schizo/*` boundary are all hypotheses
      until something else is built on them.

## 2.5 — The interface, now that it exists

COLD LIGHT landed (ADR 0017/0018) and was watched live. What is owed:

- [ ] **The title on a phone, and on a pad.** Built and held at every size
      (`site/test/title.test.ts`), looked at on a desktop only. Owed: a real
      landscape phone (the boot tap → fullscreen → the title, the thumb
      margins, the 48 px rows), a portrait one, and a stick through the list.
      → [ADR 0119](docs/decisions/0119-the-game-opens-on-the-world-and-play-seeds-it.md)
- [ ] **Change the character from the Account tab.** The seam exists — the
      skin is `views.pawn.avatar.src`, the title's Play beat is where a new
      one loads — and what is missing is the row, the choice's key, and a live
      rebind of the hero's avatar (today `?avatar=` picks it at boot only).
      → `content/ui/menu/account.view.ts`, `packages/client/src/render/avatar.ts`
- [ ] **The horde size has no player-facing control.** The Gameplay settings
      page went when the title took over the mode pick (ADR 0119) and the
      horde row went with it, so the count is `?horde=` and the device
      default only. **The trapdoor that left is closed** (2026-09-09): a swept
      `?horde=` no longer persists, because `0` is a legal value and losing the
      row meant nothing could undo one — it cost two "where are the zombies?"
      reports, the second from a measurement sweep. The key is still read, so
      a row that comes back works; and a remembered `0` now warns at boot,
      because an empty world has to be able to explain itself. If it should be a player's choice again it belongs on the
      title's Play list beside the mode that spends it — where, like the mode,
      it costs no reload. Which modes the number means anything to is
      documented where it is spent (`HORDE_DEFAULT` and each `seed` in
      `content/modes/kit.ts`); the `MODE_HORDE` table that used to say it was
      removed with its only reader.
- [ ] **The bare surface on a real phone, a pad, and the dark moods.** ADR
      0122's stacked shape and mark-as-header were looked at on a desktop with
      `isHandheld` forced, and its material has since gone (that ADR's
      addendum); the layout is held at every size, the picture is not. Owed: a
      phone in both orientations (the 12 px margin under a notch, the 44 px
      strips under a thumb, the corner button at its touch size), a stick
      through the stacked graph, and `blackout`/`pitch` — where the question
      is now the opposite one, whether bone-white marks over a nearly black
      world read as too STARK with nothing under them.
      → [ADR 0122](docs/decisions/0122-the-glass-gets-a-material-and-the-menu-takes-the-frame.md)
- [ ] **The corner mark against a bright sky.** Bare, its three ranked bars
      lose two: `INK` survives golden hour, `INK_DIM` is faint and `INK_FAINT`
      is gone — measured on the production build, and the state the button was
      in before ADR 0122 as well. It is the only way into the menu on a phone,
      so it is the one mark that cannot pick its moment. The remedy, if it is
      wanted, is `CONTOUR` — the reticle's under-stroke (ADR 0071), which is
      the exception that exists for exactly this — and NOT a body; it wants
      `ui-tokens.test.ts`'s scope list widened by one, deliberately, and an
      eye on whether an under-stroke on a 2 px bar reads as a shadow.
      → `content/ui/hud/menu-button.view.ts`
- [ ] **Does the swoop still land without the bars?** ADR 0119's addendum took
      the mask off the title and left the other four cues (the lens opening to
      play's, the orbit handing to the shoulder, the focus rack, the
      cross-fade). It has not been FELT — 1.4 s of motion, which a still
      cannot answer. If it reads flat, the lever named there is the focus
      rack: the title already declares `focus: 'subject'`, so carrying a
      genuinely shallow frame and racking it crisp on Play is the film device
      the mask was standing in for. Cheap to try, and a HIGH-only effect —
      check what it reads as on a tier with no depth of field before spending
      the transition on it.
      → `content/world/camera.view.ts` (the `title` row), [ADR 0119](docs/decisions/0119-the-game-opens-on-the-world-and-play-seeds-it.md)
- [ ] **A second title shot.** One orbit reads well; a book of two or three
      stations cut between on a clock (the pond at dawn, the wood, the plaza
      from the warehouse roof) would show the world the way the probe
      stations already name it. `OwnedSpec` is the seam; a cut needs a fade
      the surface's `dim` can already do.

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
- [ ] **Pad glyphs are hardcoded Xbox.** A DualSense also reports
      `mapping: 'standard'`, so a PS player is told to press A. Wants `Gamepad.id`
      sniffing and per-brand tables in `bindings.ts`.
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
- [ ] **A `?ui=style` style guide** drawn on the real angled surface — every ink
      tier, size, rule rank and state in one place, so a change to `tokens.ts`
      can be judged without hunting for a panel that uses it.
- [ ] **Price it.** The UI declares ≤ 0.3 ms GPU with the HUD up and ≈ 0 closed;
      that is a target, not a measurement. Sweep it in the sidebar within one
      page load (a reload is not an A/B — docs/performance.md).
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
- [x] **Anim and clip remember the camera** — `yaw` `pitch` `dist` (and a
      parked target, first person) in both URLs since ADR 0114; the model
      bench keeps its presets.
- [ ] **Hold the studio's two guesses in a real hand.** `sweep`'s 260 px
      (how far a drag crosses a field's whole range) and the 500 ms URL
      coalescing window are both measured-correct and unfelt. The Pose tab's
      constant board uses the same sweep; Shift-drag on the timeline is 8 px
      per tick — also unfelt. → [docs/studio.md](docs/studio.md), "what is still owed"
- [ ] **Play the camera** ([ADR 0114](docs/decisions/0114-the-camera-is-a-stack-of-shots-and-the-look-has-one-owner.md),
      [docs/camera.md](docs/camera.md)). Every shot was looked at as a still
      on the anim bench with `game cam` on and none has been felt: the lead
      room and the pitch curve on foot (`foot` in
      `content/world/camera.view.ts` — `lead`, `pitchDist`), the hang's low
      composition and the climb's high one (`hang + mantle` t 140 / 330), the
      death blend from inside a death (`shot dead` t 30–120, and in the game),
      and the whole HANDHELD profile on a phone with a notch (the safe-area
      probe and the composition were exercised in a resized window;
      `?cam=handheld` on a desk). The TAKEOVERS are measured, not felt: every
      pair is under 16 cm a frame and starts at rest, but whether flight's
      1.15 s is the right length, and un-aiming's 0.5 s the right snappiness,
      are questions only hands answer — `blend` on each row is the knob.
      Owed after that: post beats for the wave start and clear, whisker rays
      for the death shot, authored dollies when there are cutscenes.
- [ ] **WATCH THE SPEED LINES MOVE** ([ADR 0115](docs/decisions/0115-a-speed-line-is-a-stamp-not-a-trail.md)).
      Nobody has. Every judgement in that ADR came from stills in
      `/studio/anim/` and from numbers read off the live stroke buffer, and
      the numbers that decide whether the effect works are the ones a still
      cannot show: the CEL STEP (`rate: 12` — whether the marks read as
      separate drawings or as a swept ribbon), `ink.steps: 3` (whether the
      fade reads as a cel or as a dissolve), `ink.erase: 0.75` (whether the
      retraction reads as the eye catching up or as the mark sliding), and
      the DUTY CYCLE of the limb family across a stride, which is the whole
      difference between "the gait draws itself" and "there is always ink on
      the screen". `content/fx/speedlines.view.ts` is one file of knobs and
      the row is `Settings → Graphics → Speed lines`; sweep it against a
      sprint, a jump, a hard drop and an axe swing.
      Three specific things to look FOR: (1) daylight — the two-value ink
      exists so the marks read against a noon sky and no still has been taken
      in one; (2) a crowd — the pawn is the only def wearing them, so if
      zombies should too, that is one line each and a judgement about whether
      forty bodies of ink is a picture or a mess; (3) the wake during a long
      FALL, where the marks are vertical and the camera is usually pitched
      down at them.
- [ ] **Aiming REPLACES the shot it aims from** ([ADR 0114](docs/decisions/0114-the-camera-is-a-stack-of-shots-and-the-look-has-one-owner.md)).
      `GameShotBook.pick` tests `aiming` before the state, so raising a weapon
      while flying, hanging or swimming drops that shot's whole framing — the
      lens, the lead room and the composition — for the on-foot aim. It is
      right for the case that matters (standing and aiming) and unnoticed
      today because those states mostly cannot fire. If a jetpack gunfight
      ever exists, `aim` wants to COMPOSE over the state's shot rather than
      replace it: an `aimOf(shot)` that narrows the lens and keeps the rest.
- [ ] **Mounting a vehicle is the last hard cut in the camera.** The focus
      teleports from the eye to the hull, so the takeover — which is
      focus-relative — cannot smooth it, and blending across it would drag the
      camera through the world instead of arriving at the truck. Defensible as
      a scene change; if it ever wants softening, the honest shape is a shot
      that owns the look for the length of the mount, not a longer blend.

## 2.7 — The landscape ([docs/landscape.md](docs/landscape.md), ADR 0094)

Built 2026-09-02, grass rebuilt and given a plant vocabulary 2026-09-03
(ADRs 0098, 0099), never played.
Everything below is named in landscape.md §5 with its reasoning; this is the
list.

- [ ] **Play it.** The grass under a run, the horde through the trunks, the
      truck on the skirt, every mood over the field. STATUS carries the
      detail; nothing here is more urgent than a hand on it.
- [ ] **The grass in MOTION.** ADR 0098's clumped field has been judged from
      stills only, and the wind, the gust fronts and the trail a runner
      leaves are the half a still cannot show. The clump pull moves roots
      together, so a trail through a clumped field is not the trail that was
      tuned through a uniform one.
- [ ] **A fat blade record.** The compute writes only the blade's cell, so
      the vertex shader still rebuilds the ground albedo, the normal and four
      fractal noises sixteen times per near blade. Carrying them in the
      record would take that to once. Measure before building — compaction
      and culling already took the frame from 917k vertices to 311k, and this
      is the next lever only if a GPU number says the vertex stage is hot.
- [ ] **More species.** The vocabulary in `plants.view.ts` makes each of
      these about twenty lines and one geometry call: bluebell drifts for a
      wood floor, rush tussocks for the wet, yellow flag iris, plantain
      rosettes ON the tracks, and last year's dead stalks. Named in the flora
      options and left out of ADR 0099 to keep it landable.
- [ ] **Shelf fungus on trunks and dead wood.** Free variety — it rides an
      object that is already drawn, and it is the only thing that would make
      the `dead` tree kind worth having. Wants the grown tree's trunk
      geometry, which ADR 0099 did not need to understand.
- [ ] **The rim's own flora.** Heather and gorse as a fifth land field and two
      colours in `groundAlbedo`: at 128–236 m through mist, colour is all that
      survives, and the ridgeline is a third of every frame from the plaza and
      the only part of the world with no plant life at all.
- [ ] **The canopy term on the ground.** The other half of ADR 0098's
      occlusion fix: darkening the ground under its own canopy is what makes
      a dense clump read as deep. Left out because the ground is shaded per
      fragment over the whole screen and a 0.9 m Voronoi aliases at distance;
      wants a cheaper cover proxy.
- [ ] **A spawn occlusion test in the Director.** A body on a hillside walks
      down into view above the mist at 92 m; the recipe keeps the band low
      today, which is a workaround.
- [ ] **Terrain LOD rings** — one draw is fine at 512 m and wrong at a
      kilometre; a clipmap.
- [ ] **A second biome.** Two of the three seams exist now. The PALETTE is
      `content/world/palette.view.ts` — every colour the ground and the water
      are, plus the numbers inseparable from them, as one literal a second
      environment restates ([ADR 0127](docs/decisions/0127-a-biome-owns-its-water-and-the-air-stops-thickening.md));
      the WATER rides in it. What is left is the LAND MAP: a scrub or a marsh
      is another set of fields and another scatter table, and the recipe
      should say which. A marsh is the pools' shore fields widened into a
      biome of their own.
- [ ] **A water palette PER POOL.** `Palette.water` is per WORLD today, which
      is what "different environments" needed and no more. A world with a mere
      AND a peat bog in it wants the block on a per-pool uniform —
      `TerrainStamp.lilies`' shape, and the same walk `waterLevel` already
      makes. The cost is a `MAX_POOLS` lookup per water fragment or a material
      per palette (three graphs each, all warmed); nothing needs it yet.
- [ ] **Measure the grown scatter.** ~380 skins, ~1.5 M triangles and ~700
      draws before shadows: the first thing to price on a healthy adapter.
      Tree impostors past the mist, or a merged far mesh, is the lever.
- [ ] **Insect SOUND.** There are none, and the soundscape is two crossfading
      beds — PLAN already carries "the soundscape is mood-blind". Crickets at
      night, cicadas in the heat, a bee's hum as you pass a drift, a
      mosquito's whine. Needs source audio the repo does not have; on value it
      may be the largest single item left for making the world feel inhabited.
- [ ] **Birds.** The same job at a bigger scale: crows over the lot, and a
      FLUSH out of the grass ahead of a runner off the same press tap the
      insects now read. And carrion birds circling a kill, which is the same
      information channel the flies are.
- [ ] **Spider webs.** Static, catch the light, cost nothing, and say neglect
      more efficiently than any amount of rust.
- [ ] **Watch the insects MOVE.** Everything in ADR 0101 was judged from
      stills, and a still is blind to the one thing the system is. Nobody has
      yet seen a butterfly lift out of the grass ahead of them, or the carrion
      flies on an actual body — the mesh is verified live, the effect is not.
- [ ] **A far particle layer.** BotW's air is three layers and ours is now
      two and a half: the mist is their height fog, the mote field is their
      near layer and now falls (ADR 0100), and the far distance is still
      `mistAerial` alone. `dust.view.ts` records why a bigger box was not the
      answer — it bought confetti, not thicker air — so this wants its own
      sparse, slow field rather than a wider one.
- [ ] **Split `Look.fall` when rain arrives.** One number today, and size is
      derived from it. Driving rain is fast AND thin, which is the case that
      needs the two apart.
- [ ] **Feel-tune the low-sun looks.** ADR 0100 took `godRays` from 1.75 to
      0.22 and `fogAnisotropy` from 0.62 to 0.4 on golden hour and dusk, off
      stills. Where the warmth toward a low sun should actually sit is a hand
      question, not a screenshot one — and it is now asked against a fog
      curve with a top ([ADR 0123](docs/decisions/0123-the-fog-has-a-top-not-a-lid.md)),
      whose `MIST_DEEP`, erosion and pool-wisp numbers are all first-pass.
- [ ] **The fog, owed after ADR 0123.** The froxel's compute time at
      160×90×80 (the 0.2 ms was 160×90×64); the pools' wisps and the
      cloud-cut shafts framed at night; MEDIUM and LOW at the rim, where the
      same curve runs through the analytic path alone.
- [ ] **Authored fog volumes.** The pools' wisps are the registry
      (`froxel.view.ts`, off the terrain's pool uniforms); a doorway spill or
      a graveyard pool is the same shape with its own line, and wants a
      `layout.ts`-adjacent list the studio can write.
- [ ] **A painted fog floor, for bigger maps.** The layer is measured from
      one datum (`MIST_FLOOR`, the plaza). A map with regions at different
      heights wants the floor as a channel in the land map the studio already
      edits, read by both halves of the mist.
- [ ] **Shadowed spots in the volume.** The headlight-shaft-cut is still ADR
      0084's named follow-up: the zombie cutting a shaft out of a beam is the
      one read the box march had that the froxel does not.
- [ ] **The other moods over the meadow** — `deadlight`, `goldenhour`,
      `bloodmoon` and `neon` were swept for ADR 0098; `ashfall` and
      `blackout` still have not been looked at over the field.
- [ ] **Edit the scatter and the land map in the studio** — both are
      recipes like the terrain's with no panel; trees and rocks show as
      population, and the fields have no overlay.
- [ ] **Cloud shadows on the scatter** — the ground and the grass carry the
      drifting mask; the pools' stock cel material has no hook for it, so a
      tree stands lit inside a shadow crossing its meadow.
- [ ] **A `surface` per stamp**, so the paved plaza reports `tarmac` to
      tyres and bullets instead of the terrain's `grass`.
- [ ] **Tree impostors for the far scatter**, when the shadow pass says so.
- [ ] **Biomes, a portal graph** — after the world is a kilometre.
- [ ] **PLAY THE WATER** ([docs/water.md §5](docs/water.md)). Walk into the
      pond, feel the wade, swim the mere, hop out onto a bank, drive the
      truck in, watch a walker trudge the shallows and route round the
      middle. Every number in `SWIM_*` and the surface was judged from a
      stepped sim and stills.
- [ ] **The shadow box's edge, on the LAND.** ADR 0127 faded the key's shadow
      tap out at the map's own edge for the WATER, which is where the hard
      parallelogram screamed; the ground receives its shadow through
      `MeshToonNodeMaterial`, where three does `frustumTest.select(shadow, 1)`
      — a hard step no content-side node can reach. The real fix is a cascade
      (`CSMShadowNode`, which `defaultLights`' own comment already names);
      widening the ±45 m box instead trades 2.2 cm/texel for a seam further
      out and is the wrong direction. Framework altitude.
- [ ] **Look at `neon` and `blackout` over the new water**, and at anything
      MOVING on it: the wind lanes, the scum drifting, the rain rings in
      motion, the pads bobbing. Every frame ADR 0127 was judged from is a
      still ([docs/water.md §8](docs/water.md)).
- [ ] **PLAY THE RAIN.** `downpour` is the newest mood in the file and the
      only one whose whole point is motion — the fall rate, the mote size and
      how the rings read at a walk are all guesses from two stills.
- [ ] **Streams and waterfalls.** The next stamp: a polyline with a level
      per point, a channel dug along it, a ribbon sheet with flow along the
      tangent, one liquid box per segment, foam and mist where a segment
      drops. Every seam the pools use takes it unchanged.
- [x] **The water reflects the sky, the body is lit, the shore is a gradient**
      — the whole of docs/water.md §6, built as [ADR 0121](docs/decisions/0121-the-water-mirrors-the-sky-and-the-shore-is-a-gradient.md)
      and recorded in [docs/water.md §7](docs/water.md). What it left owed:
      the planar pass's `gpuMs` on a healthy adapter, and a look at `blackout`,
      `neon` and `ashfall` over it.
- [x] **Lily pads and what floats.** A `lily` species on the grass pipeline —
      the stem is the depth, the pad sits at the level, the wave field bobs
      it — on the pools whose stamp says `lilies` (never the shallows, the
      ford). Fish shadows and drifting leaves came with it (`water.view.ts`).
      Not watched in motion.
- [ ] **Under the surface.** The mist override (`drown`) has been read and
      not seen; the camera wants a grade of its own down there, and the sheet
      a Snell's-window edge rather than a mirror.
- [ ] **A weapon in the water.** The swim drops the wield flag, so a gun
      sits wherever the pin left it. BotW sheathes; ours should stow.
- [ ] **GPU numbers on a healthy adapter** for the terrain, the grass and the
      scatter; none were taken. The grass's blade and vertex counts ARE exact
      (ADR 0098 reads them off the indirect buffers), and the millisecond
      those buy is the number still missing.

## 2.8 — The sandbox ([ADR 0102](docs/decisions/0102-a-sandbox-is-a-map-not-a-ring.md))

Rebuilt 2026-09-03 as a density-scored field over the whole bowl with all four
zombies in it, a `bandRadius` that lets it reach, and a Settings → Gameplay
horde row. Verified in the studio and on hardware; **not fought in.**

- [ ] **Fight the elites.** Tanks and supers are in the world at the right
      sizes, in the right places, and nobody has shot one in this mode — which
      is half of why they were put in it. `ELITE_KEEP` at 60 m and the tank
      pack's cap of three are both guesses until then.
- [ ] **The rim, with a horde on it.** 82–89% of it passes the slope test and
      the bodies stand on it, but the flow field, the get-up and whether a pack
      on a 20 m slope reads as a horde or as a hillside of confused people are
      all unmeasured. It is the first thing placing bodies out there will find.
- [ ] **Re-take the graphics-preset sweep.** `content/world/quality.view.ts`
      orders its whole table on costs measured at 200 bodies in the RING, and
      the field is not a ring any more. Its own ⚠ has said "re-take this"
      since the field was deleted; it now has a second reason.
- [ ] **Does the count still read as the count?** A map-wide 400 is a thinner
      crowd near you than a ringed 400 was. Whether `?horde=400` still *feels*
      like four hundred, and where the rungs should sit, is a hand question.
- [ ] **Restock, or not.** Clear the map and it stays clear until a reload.
      Correct for an instrument, arguable for "complete" — and a top-up loop
      would be a second population authority, which is the thing ADR 0042
      exists to prevent. If it is wanted, it is an action on the Gameplay page
      that re-seeds, not a director.
- [ ] **A census readout.** Sandbox has no HUD line saying what is out there;
      `MODE_UI` is the seam and "how many of each, how many awake" is the
      number a sweep actually wants beside the fps counter.

## 2.9 — Every device, one budget ([the plan](.hermes/plans/2026-09-06_device-tiers-and-optimization.md))

**Landed 2026-09-06** — [ADR 0116](docs/decisions/0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md),
[ADR 0117](docs/decisions/0117-resolution-is-a-governor-and-it-only-ever-repairs.md),
[STATUS](STATUS.md). Detection, the pixel budget, LOW as the handheld tier,
dynamic resolution, streamed audio, the water's two materials, the grass ring
gate, and `npm run probe`. All three gates green, stamp unmoved. What is left
is what could not be done from a desk:

- [ ] **Run it on a phone.** Six specific questions, listed in STATUS under
      "What is owed to a phone" — does LOW read as the game, does the cheap
      water read as water, does one tap dismiss the splash *and* go fullscreen
      *and* start the audio, does iOS play a streamed element, is the
      governor's step visible, and does the classifier name real hardware.
      Everything else in this section is blocked behind this.
- [ ] **Re-take every millisecond.** Nothing in the tree is current: the
      preset table was measured in a ring the world no longer has, before the
      landscape and before LOW was retuned. The stations exist now
      (`content/world/probe.view.ts`), so the sweep is reproducible for the
      first time — one sitting, focused window, `?fps=off`, switching tiers in
      the menu. → [docs/performance.md](docs/performance.md) §3
- [ ] **The unmeasured lines**, in the order they are likely to matter: the
      terrain's fragment shader, the grass, the scatter, both depth-of-field
      states, bloom at full resolution.
- [ ] **MEDIUM·Sparse now falls to two grass rings** (effective density 0.36,
      a hair over LOW·Full's 0.35). It follows from the gate and is
      defensible; it is a visible change at a tier that otherwise did not
      move, and it wants an eye.
- [x] **`BatchedMesh` for the scatter** — **LANDED 2026-09-09**
      ([ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md)),
      after one revert. One batch per (material × 48 m map cell), with
      per-INSTANCE culling deliberately off: it is what compacts the draw list,
      and a compacted list needs an instance→matrix mapping that three ships
      through a texture whose upload it is free to skip — which made rocks and
      bark flip shapes while the camera moved. With no compaction the mapping
      is the identity. The culling moved up to the cell, whose bounds are 48 m
      wide however many shapes stand in it, so every cell size beats the loose
      scene on BOTH passes (the bounds fear that killed instancing does not
      apply to a cell). **821 render objects → 317; opaque-pass median 172 →
      108.** `?batch=off` is the dial.
      **Owed: eyes on the wood in motion.** A still cannot prove the absence of
      a motion artefact, and the last one hid from every still taken.
- [x] **The warm compiles the reflector's pass** — LANDED 2026-09-09
      (ADR 0126's addendum). A pipeline's key holds the target's formats, so
      the planar reflector's second render of the reflect layer compiled on the
      frame the water first appeared: the "hitch when water comes into view"
      report. `warmScene` takes `WarmView`s now, declared by content
      (`Environment.warmViews` → the water) and warmed by the framework.
      **Owed:** `?hitch` on a first approach to water, to see the
      `pipelines +N` gone.
- [ ] **The tree leaves are still 139 loose meshes**, and the reason is a real
      boundary: batching assigns the per-instance matrix into `positionLocal`
      before a material's `positionNode` runs, and the leaf sway's amplitude
      IS `positionLocal.y` — batched, a tree on a hill would sway with the
      hill. Baking the card's local height into an attribute makes them
      batchable and is a content change beside the sway
      (`content/scenery/tree/view.ts`), not a framework one.
- [ ] **The sim off the main thread.** The largest lever the desktop has and
      the only one that changes the frame's SHAPE: sim (3–7 ms, Rapier) and
      the render submit (8–10 ms) are serial in one `rAF` today, and a worker
      would overlap them. **The blocker is specific and was measured
      2026-09-09: the render half casts 122 rays a frame from inside
      `rig.frame`** (0.74 ms — foot-plant IK, the wall/hang/vault probes, the
      brace rays, `aim.ts`, `vehicleSlip.ts`; 18 callsites), against 42 rays a
      tick from the sim. Every one of them is a synchronous Rapier query the
      render thread makes, and a worker makes them all cross a boundary —
      so this needs a render-side answer for them (a static BVH plus the
      snapshot's capsules, or one-frame-late hits) before the thread can move.
      Cross-origin isolation for `SharedArrayBuffer` is cheap here, at least:
      `site/index.html` loads no cross-origin subresource at all. It needs the replicated state to cross a thread
      boundary once per frame (a snapshot into a `SharedArrayBuffer`, which
      the netcode's wire format already is in spirit), the render-only
      derived systems to read from that copy, and the input to go the other
      way one tick late. An ADR before a line of code; docs/netcode.md is the
      map of what already crosses a boundary.
- [ ] **Decide the solver default.** 16 iterations is 5.4 ms per tick on the
      spawn mob, 8 is 4.0–4.5, 4 is 3.6 (in place, same bodies). Rapier's own
      default is 4. It is a feel decision — joint drift on the active doll,
      the stack at the platform — so it ships as `?solver=N` for a solo tab
      and not as a number until somebody has played both.
- [ ] **Bake the ground's static albedo.** Five fractal noises plus a pool
      loop per ground pixel, everywhere on screen, and ground is most of a
      phone's screen. Investigated and not shipped: 25 cm/texel holds for the
      macro, fine and dry layers but **not** for `crackAt`'s ~1 m ridge, and
      RGBA8 bands the 70 m warm→cool gradient. Bakeable at 2048² in a 16-bit
      target with `crackAt` left live — a WP of its own, gated on a frame.
- [ ] **The far plane is 2000 m on a 512 m map.** Trees 400 m out are fully
      drawn into mist. Whether the horizon can be pulled in is a look call
      that varies with the mood's own fog, so it needs a frame, not a number.
- [ ] **God rays and the froxel to MEDIUM** — still at the same bar they have
      been at: a second machine. The froxel's own numbers say it would be
      cheaper *and* better there.
- [ ] **Cascaded shadows are contraindicated, and here is why.** `CSMShadowNode`
      exists in three r185 and the obvious high-end spend is shadows past the
      ±45 m box. The scatter measurement above is the argument against: that
      box is what keeps the depth pass at 12 draws and 13 k triangles, and
      enlarging the shadowed volume is the same regression by another route,
      in a world whose whole aesthetic is mist that hides things past ~90 m.
      Revisit only with a `gpuMs` for the depth pass in hand.
- [ ] **The Rapier packaging.** The browser chunk is 2.2 MB of base64-inlined
      wasm the main thread decodes and compiles synchronously; the non-compat
      package would stream and compile off-thread. It touches D6 and the
      workerd alias, so it is its own change with the determinism canary as
      its gate.
- [ ] **One near-body gather, if it ever measures.** The plan called for a
      single per-frame pass over nearby bodies shared by the press field, the
      ripple sim, the water's spray and the carrion flies; what landed instead
      was the half that was actually costing something — `geomHalfExtents` is
      memoised per geom and every one of those four scans is allocation-free
      now. Four Map walks of a few hundred entities remain, which is tens of
      microseconds and below the noise floor of any instrument here. Build the
      gather when a profile says to, not before.
- [ ] **Re-check the tick-gated scans when multiplayer un-parks.**
      `detectDriving` and `autoHitch` now run only on a frame that stepped a
      tick, which is right in solo and rests on "a snapshot application also
      advances the world" in a match. It does today; a lane that delivered
      possession without a tick would lag the `'vehicle'` input context, and
      that reads as the pawn's wish vector being taken for throttle.
- [ ] **Confirm `_headers` under workerd.** `npm run preview` + `curl -I`.
      Production currently serves `max-age=0, must-revalidate` on hashed
      assets, so every returning player revalidates all 20 MB.

## 2.10 — Smooth as butter ([the plan](.hermes/plans/2026-09-08_smooth-frame.md), [ADR 0124](docs/decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md), [ADR 0125](docs/decisions/0125-a-frame-is-never-one-bad-pixel-from-black.md))

The hitch log and the warm are built, and measured by pipeline count (the ADR
has the table). **The black frames are diagnosed and fixed** (ADR 0125 — a fog
term overflowing to Inf, and the warm's watchdog releasing the frame into a
renderer that still had the pass's MRT bound). Everything below is what that
left, and the top item is now the HIGH report on its own.

- [ ] **A soft-particle material's FIRST DRAW costs an 80–90 ms frame, and a
      full-resolution depth texture, and it is not once.** Measured 2026-09-08
      on the real adapter at 2560×1440, HIGH, crossing the water: ten new
      2560×1440 `DepthTexture` allocations over thirty seconds, each from
      `ViewportDepthTextureNode.updateBefore` inside `_renderTransparents`,
      each with `renderer.info.memory.textures` climbing (137 → 146 and never
      down), and each landing on an 83–92 ms frame that the hitch log records
      as `textures +1 · pipelines ±1`. The materials around them are the
      transparent ones — `speed-lines`, `blood-splats`, `blood-pools`,
      `m_eyes`, `m_mouth`, `water-planar` — and the pipeline churn is a
      release-and-recreate, not a first compile, so **the warm does not cover
      this**. `softParticleFade` (`render/puff.ts`) is the one thing they
      share, and `viewportLinearDepth` is a module singleton, so the ten
      distinct textures are the thing to explain before anything is changed.
      The repro is intermittent between boots (it depends on which FX have
      already drawn), which is why it is written down rather than fixed:
      catch it with the material name on the stack first.
      **How it was caught**, since no tool in the repo does this yet: a CDP
      script drives a HEADED browser (headless has no `navigator.gpu` here),
      forces the viewport with `Emulation.setDeviceMetricsOverride` because
      the compositor tiles the window, wraps `Textures.updateTexture` and
      `backend.destroyTexture` to log every render-target texture built or
      freed with the draw on the stack, and holds the camera with
      `__schizo.probe`. `scripts/probe.mjs` is the nearest thing committed and
      is the shape to grow this into.

- [ ] **The fast-turn swing, measured at a real resolution** (2026-09-08,
      HIGH, 2560×1440, horde 40, six revolutions): p50 19 ms, p90 23–29,
      p99 28–41, and the draw count swinging 253→535 at the pool station with
      view direction. Three pipelines were created in the whole run, so this
      is load, not compilation — the same conclusion ADR 0124 reached at a
      smaller window, now at the size a player uses. The lever is the one
      below it (the planar reflection) and batched scenery.
- [ ] **The five-minute reading**, which nobody has taken: `npm run preview`,
      `?hitch`, five minutes of play at HIGH and MEDIUM in one sitting, by
      [docs/performance.md](docs/performance.md) §3. Exit: zero hitch events
      after seed, `p99` within 1.5× the median, twenty water crossings with
      none. No frame-TIME claim in ADR 0124 is measured.
- [ ] **The warm's own cost** in ms on a live loop — it lands in the loading
      beat by construction, but the beat's length is now partly its.
- [ ] **The planar water reflection is the frame's biggest swing, and it is
      MEASURED** (2026-09-08, HIGH, at the mere, hidden-tab so relative):
      facing the water 727 draws / 26.1 ms gpu, facing away 442 / 19.6, under
      the surface 585 / 6.3 with one FEWER pass. It re-renders the terrain and
      all 143 trees (`REFLECT_LAYER`) at quarter resolution, and it switches on
      and off with view direction and with the waterline — which is exactly
      where the remaining "hitch when I turn fast / cross the surface" reports
      land. It is a load spike, not a stall: the pipelines are warm (a 360°
      turn now compiles zero). Levers, cheapest first: cut what is on
      `REFLECT_LAYER` (rocks are already off it for this reason —
      `content/scenery/rock/view.ts`), clamp the reflection camera's far plane
      to where the mist has closed, or drop `waterReflect` from HIGH.
- [ ] **The reflector's own pipelines, and they are NOT once a session.**
      A second render context the main pass's compile cannot reach — and
      measured 2026-09-08 at 2560×1440, HIGH, crossing the water: bursts of
      `pipelines +7` and `+8` on 75–83 ms frames, minutes into a session, with
      no texture allocation beside them. The reflector's virtual camera sees
      `REFLECT_LAYER` (the terrain and 143 trees), so what compiles is whatever
      newly enters the REFLECTION — which is exactly a fast turn and exactly a
      crossing, and exactly why MEDIUM, which has no reflector
      (`waterReflect: false`), does not do it.
      **Why the warm misses it:** `warmScene` restores visibility and frustum
      culling SYNCHRONOUSLY (ADR 0124's ordering, and it is right about why),
      but the reflector's own `renderer.render` runs from
      `_nodes.updateBefore` in `compileAsync`'s AWAITED loop — after the
      restore. So the reflection is warmed only for what happened to be in
      view at warm time. Whatever is done here has to keep ADR 0124's ordering
      argument intact.
- [ ] **The shadow pass's depth variants**, not warmed either.
- [ ] **The `performance.measure` track** — the four CPU buckets as a DevTools
      Timings lane beside Chrome's own flame chart.
- [ ] **The lamp beams into the warm**, so `BEAM_WARM_FRAMES` is belt to its
      braces rather than the only cover.
- [x] **GC discipline — the baseline heap.** Done 2026-09-12: the scenery
      batches reserved 667.5 MB of vertex arena against 44.8 MB used. Sized
      from the cell now; the boot heap went 835 → 223 MB, and on the reporting
      machine 2150 → 1024 MB. Worth having on its own — but it did NOT change
      the hitches it was found under, so heap size was not their cause.
      → [ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md), the addendum
- [ ] **GC discipline — the per-frame garbage**, which is the half that is
      still unmeasured. Moving and turning allocate where standing still does
      not (headless: flat at idle over ~100 ticks, +24 MB in 12 s while
      spinning); with the baseline down this is survivable, but nobody has run
      the allocation sampler under a horde to name the sites.
- [ ] **The water's planar reflection stalls the frame, and the SHAPE is
      unexplained.** Confirmed 2026-09-12 by bisect on the reporting machine:
      `?reflect=off` removes the hitch, `?water=off` removes it too, the
      surface shading is clear. The pass is a second scene render (ground +
      every grown tree) worn only where `Quality.waterReflect` asks. An extra
      pass should read as steady cost; this reads as a periodic stall, and
      that gap is the open work. Ruled out already: the ReflectorNode target
      Map (one camera, no leak), `setSize` (early-outs unchanged), and
      pipeline compilation (one hitch event of eleven moved `pipelines`).
      Shipped meanwhile: `Quality.waterReflect` is false at HIGH, so no tier
      renders the scene twice and the stall is gone from the product.
      `?reflect=on` is how to wear the pass while working on it.
- [ ] **The resolution governor's step cost.** A step reallocates the AO, the
      bloom mips and the DoF targets on its own frame; the log carries
      `dynamicScale`, so measure before building a fix.
- [ ] **The steady state** (the load half: batched scenery, the sim off the
      main thread) — after the criteria above are met, as its own plan.

Dropped on evidence, so nobody re-opens them: **pre-sizing the prim pools**
(`START_CAPACITY` is 512, so a pool doubles about twice a session and copies
only what is in use) and **a solo catch-up ceiling of 1** (it would run every
sub-60 fps machine at 83 % speed — [ADR 0124](docs/decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md)).

## 3 — The game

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
      never been drawn). **And now the FLIGHT** ([ADR 0106](docs/decisions/0106-flight-is-a-pitched-body-and-a-beat-has-a-clock.md)):
      the body pitches into its travel, the flame tips back with it, an armed
      flier keeps the flight and gives up only its arms, the ignition yanks
      and the cut sags. The ARMS were watched and rebuilt (the addendum: the
      overhead clip sat on the euler pole and swept the arms across the
      front); they trail back now. So were the HEAD and the three directions
      that were not forward ([ADR 0111](docs/decisions/0111-a-flier-leans-into-its-travel-not-its-facing.md)):
      the lean is two axes off the travel decomposition, and `fly drift` is
      the scenario that flies all four at one look. The rest is still
      measured-not-watched. `/studio/anim/?scenario=fly%20drift`, then fly it.
      Knobs: `FLY_PITCH_*`/`FLY_ROLL_MAX`/`FLY_ARMED`/`FLY_BANK` in
      `rig/states/fly.ts`; `FLY_TIP*`, `FLY_ARM_BACK`, `FLY_*_TRAIL_LAT`,
      `FLY_HEAD_COUNTER`, `FLY_CLIMB`, `IGNITE_*`, `CUT_*` in
      `gait-clips.view.ts`.
- [ ] **Yaw the flying body toward its travel, if a drift still reads wrong.**
      ADR 0111 leaned it in two axes and deliberately did not turn it: a
      partial yaw into the drift is what a wingsuit flier does, and it is also
      what swings a chest-seated weapon ([ADR 0024](docs/decisions/0024-a-weapon-is-seated-before-it-is-held.md))
      and fights aiming. Deferred rather than rejected, and it would sit on
      top of the lean rather than replace it. Look at a sideways burn first.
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
- [x] ~~**The three-beat descent's missing first beat.**~~ Built as the CUT
      beat on the state clock (ADR 0106, `applyCutBeat`): 0.3 s of sag —
      shoulders and head drop, knees fold, arms float — before the dive takes
      the body. Unwatched.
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
- [x] ~~**Secondary motion: spring-damped limbs.**~~ The write-out IS a spring
      now ([ADR 0110](docs/decisions/0110-the-write-out-is-a-spring.md)) —
      exactly stepped, critically damped on the trunk, a touch under on the
      limbs. Every golden re-baselined for it. Owed the look: trunk wobble
      after a hard stop or landing is the failure to watch for
      (`EASE_ZETA_CORE`), and whether the limbs' follow-through reads as
      follow-through or as lag (`EASE_ZETA_LIMB`).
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
- [ ] **LAST LIGHT** — the generator siege now has a seam to land in (ADR 0042); the design and its three non-code gates are unchanged. → [docs/game-mode.md](docs/game-mode.md)
- [ ] **Authored motion at horde scale** — the bake, the three tiers, and the
      order to build them in. Supersedes the "fix or delete the clip lane"
      question below: the answer is neither, it is to bake the twelve clips we
      want into key tables (308 KB against the 6.9 MB GLB) and point muscles,
      the rig and a GPU tier at the same data.
      → [docs/animation-scale.md](docs/animation-scale.md)
- [ ] **A fifth tab clips its label on a portrait phone.** *(Relieved while multiplayer is parked — the strip is four. It returns with the tab: ADR 0053.)* The stacked strip sizes its cells to their words and the four shipped tabs fit a 390-wide phone in full; Multiplayer's eleven letters would not. The remedy is a `short` label on `TabModel` for the stacked shape, or a scrolling band. The old 640×480 gap is gone — that frame stacks now. → [ADR 0122](docs/decisions/0122-the-glass-gets-a-material-and-the-menu-takes-the-frame.md), `site/test/ui-layout.test.ts`
- [ ] **Decide the zombie-model question.** A four-way choice was researched
      and deferred: a VRM breaks dismemberment, a GLB keeps it, and the
      reserved `RigRenderer.skinnedBones` seam is the path that gets both. The
      Bodies switch does not settle it — it makes the cost of each side
      measurable and lets ADR 0015's dismemberment finally be watched.
      → STATUS, "The pawn"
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
- [ ] **Pose tab: ghost the joins and onion-skin the live window.** The head
      path is already drawn; what is missing is a faint axe at t=0 and at
      rest-after, and two or three ghost hafts along the live ticks, so a
      mid-stroke overlay that does not meet the stills is visible as a flail.
      One-click "loop this strike" on `[`/`]`. Do not add a second overlay.
      → [docs/studio.md](docs/studio.md) "What would actually make swings cleaner"
- [ ] **PLAY the axe** ([ADR 0093](docs/decisions/0093-the-axe-swings-like-an-axe.md))
      — the third rebuild: a hammer's grip, the one axe stroke in the clip
      bank for both attacks, the cock over the right shoulder, the riposte a
      poll bash. Every pose was LOOKED at in the studio, paused, from three
      sides; none of it has been played. What a hand will find first: the
      raise's 0.2 s in a tap, the follow-through past centre (`swingYaw`
      0.15), the off arm reaching for a haft it is not holding through the
      chop (the clip is two-handed and the body lane has no per-side weight),
      the carry's blade forward-in at 68° of wrist, first person.
      `/studio/anim/?scenario=axe%20swing`, then play. The knobs a feel pass
      will reach for: `STRIKE_*.hold` / `.ticks` / `.reach`, `swingYaw`,
      `MELEE_COCKED.from` (0–0.09, the Pose board), `carryRollTrim` and the
      guard's three (the tables in `tune.ts`), `CHARGE_COMMIT`, the aim's
      20° / 0.25 m bounds, `GUARD_BLOCK`. NOT a knob: `HAFT_RAKE` and
      `MELEE_ROLL` — the socket derives from them and every pose was swept
      against them; move one and re-sweep the lot.
- [ ] **Watch the wall run** ([ADR 0091](docs/decisions/0091-a-move-that-keeps-the-bob-keeps-the-ground-gait.md))
      — the legs stride again on the live pawn; whether the feet still read as
      pressing the face under the run clip is a look. **And the wall CLIMB,
      its roll into the run, its kick and its peel**
      ([ADR 0109](docs/decisions/0109-a-run-up-a-wall-and-the-edges-of-one.md)):
      the climb's POSE was watched and rebuilt (the addendum: an upright body
      with authored legs and arms, where the first cut pitched it 49° and let
      the ground gait dangle). Four studio scenarios (`wallclimb`,
      `wallclimb → wallrun`, `wallclimb kick`, `wallclimb → ledge`); the lean
      and the push-off (`WALLCLIMB_TILT`/`WALLCLIMB_OUT`) and the cadence
      (`WALLCLIMB_LEG_*`/`WALLCLIMB_KNEE_*`) are the numbers most likely to
      want a hand, and the reaching hand measures 0.1 m INTO the face for the
      two ticks of the catch — worth a look before it is worth a fix. The arm
      swing was widened after a second look (both arms had been reaching
      together); `WALLCLIMB_ARM_SWING`/`WALLCLIMB_ELBOW_SWING` are the pair
      that sets how differently the two arms read. The catch, kick and peel beats
      (`content/pawn/beats.view.ts`) are additive and small on purpose; if
      they do not read, scale the `CATCH_*`/`KICK_*`/`PEEL_*` amounts before
      lengthening them.
- [ ] **Play the sprint, the stop and the pivot**
      ([ADR 0107](docs/decisions/0107-the-sprint-s-upper-body-is-the-anime-run.md),
      [ADR 0108](docs/decisions/0108-a-stop-and-a-cut-at-speed-are-fired-reactions.md)).
      The anime run owns the sprint's arms and torso from 7.5 m/s; a sprint stop
      fires a skid and a hard cut fires a pivot, both measured to fire exactly
      once. Whether the skid's back-lean and forward arms read as a plant, and
      whether the pivot's roll reads as a push, are looks: `sprint stop` t 158,
      `sprint pivot` t 158. Neither has a sound or a dust puff yet, and a skid
      wants both — the press field and the footstep pool are the seams.
- [ ] **Watch the hang, the corner, the climb-up and the stop**
      ([ADR 0112](docs/decisions/0112-a-stop-is-a-transition-and-a-ledge-has-an-end.md)).
      All four were measured, none has been watched on real hardware. The hang
      leans into the wall now (`HANG_POSE` in `rig/states/hang.ts`; the lean
      is what makes the lip reachable, so lessen it only with the reach in
      view — the elbow of a shimmy grazes the face past 0.15). The corner is
      an arête grip (`SIDE_*`) with a small chest turn and a head peek
      (`CORNER_*`), and the reach past it pats every 1.1 s (`REACH_*`); the
      look is `hang ledge end` t 275 / 300 / 440. The mantle is three beats on
      the sim's own curve (`MANTLE_PULL`/`MANTLE_STAND` in `moves/mantle.ts`,
      the rig's `CREST_*`/`STAND_*`/`LEAD_HOOK_*`/`TRAIL_LAND_*`): whether the
      trailing foot's swing-through reads as a kick or a flicker is the frame
      to judge (`hang + mantle` t 412–418), and the catch's arm swing passes
      15 cm through the face for two frames, as it always did. The stop's
      settle now ramps in over 0.06 s under the skid (`sprint stop` t 152–160);
      what is left of the pop is the run's sink letting go over three frames,
      which is the sim's own deceleration showing through.
- [ ] **Play the guns** ([ADR 0113](docs/decisions/0113-a-gun-is-drawn-from-its-blueprint-and-held-from-the-bank.md)).
      The AKM and the Mark XIX were looked at on the bench and in both hold
      scenarios as stills — the isoceles and support cup from both front
      quarters, the mid-draw glance, the armed walk's stride — and none of it
      has been played; the outlines are `profile` prims in each gun's
      `view.ts` and a wrong-looking part is a point list to edit. Owed in
      motion: the draw beat at speed (`rifle hold` t 94–110 — `DRAW_*` in
      `content/pawn/gun-clips.view.ts`), the armed walk's torso against the
      raise (`rifle hold` t 200–260), the lean into a downward aim
      (`AIM_TORSO_PITCH_DOWN`), and whether the bakelite reads as bakelite
      under the day cycle. Still owed from the hold doc: breathing
      that starts in the chest, contrapposto, first-person depth scale.
- [ ] **A wall run's second arm.** The palm brush is one hand; the outer arm
      only flies wide on the catch beat. A run along a wall in the films pumps
      the outer arm and drags the inner fingertips the whole way — the
      `wallrunArm` shape, extended to the other side with a lower weight.
- [ ] **The axe's follow-ups, in the order they will be missed:** a
      directional camera kick on a landed cut (FOV-only today); a trail on the
      live window; real sounds for the four ids (two are the same file). When
      multiplayer un-parks: the overhead's aim warp and the hit-stop are not
      on the flags byte — a replica walks the unaimed arc and never stops.
- [ ] **The elbow should follow the hand's roll.** The weapon rides the
      CLIP's forearm; the drawn one is placed by IK and its twist is the
      solver's, so the wrist conform pays the difference and the elbow sits
      wherever `roll = asin(x/d)` put it — forward, at shoulder height,
      through the chop's impact. **Every constant `leadSwivel` was swept at
      the drawn body and every one throws the hand off the haft** (0.48 m at
      −0.5; ADR 0093 has the table), which is the measurement `rig.ts` made
      when the knob was added, now repeated on the chop. So it is the
      per-frame derivation or nothing. ADR 0090 worked
      around it three times (a reach floor, the clamps yielding, a rigid
      carry of the orientation through blends); the fix is a swivel derived
      per frame from the requested hand rotation in the lead-arm pass, gated
      on `meleeBlend` so guns keep their bytes.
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
- [ ] **Every hand on every weapon is the same four numbers.** `HAND_PISTOL`
      poses lead and support alike on both guns; a magwell grip, a forend grip
      and a pistol's support wrap are three different hands.
- [ ] **Breathing should start in the body.** The aimed weapon wanders on a
      `dSin` applied to the GUN (`AIM_SWAY`); now that the seat rides the chest
      it should be a slow chest rise the weapon follows. A sim↔render pair —
      move the wander out and cut `AIM_SWAY` to match — rather than a second
      wobble stacked on the first. → [docs/weapon-hold.md](docs/weapon-hold.md)
- [ ] **Nobody shifts their weight.** Legs straight and parallel in every
      stance. Contrapposto is the cheapest remaining win on the whole figure
      and it is not weapon-specific.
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
            an equivalence proof. The plain global 16 → 8 was **PROBED
            AND KILLED** too (ADR 0087, 2026-09-01): −32 % on a wave
            walking in, and nine behaviour tests broke — the camber
            guard, a crate a pawn can no longer push, hanging legs that
            do not swing. The awake doll's JS-side wasm diet landed
            instead (ADR 0086) and measured neutral: the tick is the
            solver.
      - [ ] **Phase 3, render half to ~4 ms:** ~~far-tier bone LOD (#5
            above)~~ landed 2026-09-01 unwatched, GPU per-instance
            culling / indirect draw (#6), the small leftovers. Also
            landed that day, all render-only and goldens-identical: the
            dressed-body hidden-write latch, the dissolve latch, one clip
            layer past the far gate, the tick-edge scans gated on frames
            that ticked, and the clip retarget's ~150 arrays per call
            made in-place (parity-probed bit-exact over every clip).
            Still open from the same audit: the rig's ~150–250 target
            allocations per posed body (`t`, `gaitTargets`, `handTargets`
            — a scratch-with-mask refactor across the pose writers), the
            ~22 full entity walks per frame keyed on nothing, and the two
            per-frame rankings of the zombie population.
            **A skipped frame GLIDES** (ADR 0088, same day): the stride and
            the governor no longer hold a body still between poses. Owed:
            eyes on a big horde, and the call on whether 15 Hz LIMBS under
            shed level 2 read — the next lever there is interpolating the
            angle set across skipped frames, at about half the stride's
            savings, or shedding the hero budget before the stride.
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
- [ ] **Far-tier bone LOD** past 50 m — BUILT 2026-09-01 (`FAR_DROP_BONES`
      in `render/rig.ts`: eyes, fingers, thumbs, shoulder caps; the neck
      kept), pinned by `site/test/rig-far-lod.test.ts`. What is owed is the
      look: an arm ending at the wrist at 50 m in fog, on a real screen.
- [ ] **Update-range instance uploads** — ATTEMPTED AND REVERTED 2026-08-24:
      live, ranged uploads moved 792 MB/s where whole-buffer moved 39 —
      three r185's WebGPU binding path inflates float-indexed attribute
      ranges ~16-20×. The post-mortem (and the writeBuffer-count method that
      caught it) lives in [docs/horde-procgen.md](docs/horde-procgen.md) §5a;
      any re-attempt starts inside three's `WebGPUAttributeUtils`, not here.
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

- [ ] **A seated pawn should not drive its standing doll at all.** It is
      drawing nothing (the rig's doll blend is off while seated) and it poses
      the legs to a STANDING rest whose feet go through the floor. Since
      [ADR 0097](docs/decisions/0097-a-seated-capsule-is-an-anchor-not-a-body.md)
      that is wasted work rather than a source of error — the capsule it used
      to be blamed for dragging is ghosted now — so this is a cost and
      tidiness item, not a bug.
- [ ] **The wheelchair's TRICK system has never been watched, and it is
      almost entirely feel.** The hop, the wheelie hop's extra height, the air
      spin, the pitch control and the auto-level are pinned by tests; whether
      0.7 s of air is enough to enjoy, whether the spin rate reads, and whether
      "let off the throttle to steer in the air" is discoverable are all
      questions only hands answer.
      → [ADR 0095](docs/decisions/0095-a-wheelchair-is-not-a-small-car.md)
- [ ] **A rider thrown out of a seat has never been WATCHED.** The tumble is
      `dollCrash`'s leg sweep along the swipe's own direction and the physics
      is pinned; whether it reads as being knocked out of a chair rather than
      as a body dropping through it is a look, and so is the chair rolling on
      without you. → [ADR 0096](docs/decisions/0096-a-ragdoll-lets-go-of-its-seat.md)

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
- [ ] **A pad mapping for the wheelchair's two rims.** The mouse half is the
      good half (a hand per button); on a pad LB was free but RB is the
      handbrake and both triggers are the pedals, so the right rim landed on
      Y. Wants either a per-vehicle binding set or a rethink of the DRIVE
      context's pad layout.
      → [ADR 0095](docs/decisions/0095-a-wheelchair-is-not-a-small-car.md)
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
