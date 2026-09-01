# STATUS — where we are right now

*(Replaced, never appended. History lives in git; why lives in
docs/decisions/. This file had grown to 1400 lines and four internal
contradictions before the 2026-08-14 review cut it back — if it is drifting
that way again, cut it again.)*

**2026-09-01, later still (latest, branch `dhin`).** **THE JETPACK'S LEGS
STOPPED PUMPING.**

Reported as a double kick after letting go of the thrust on a long hold, with
a quick hop looking fine. It was the ascent clip's phase: it is `vy` measured
against the pawn's own `JUMP_VELOCITY` (5.6), so a thrust cut at up to 11
drove it NEGATIVE, the sampler clamped to `jumpStart` p0 — the anticipation
crouch [ADR 0083](docs/decisions/0083-a-jump-winds-up-on-the-ground.md) had
moved to the ground — and the legs re-gathered in mid-air, kicked out and
folded again. Measured at the knee: −97° → −42° → −125° → −89° → −42°, four
direction changes in one arc; the same arc now makes one.

Two lines, both content, both in `applyAir`
([ADR 0085](docs/decisions/0085-the-gather-belongs-to-the-ground.md)): a
declared FALL takes the falling hold outright, rising or not — the ascent
half of the argument
[0078](docs/decisions/0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md)
made about a fall's descent — and the ascent phase is FLOORED, so no launch
at any speed can reach the ground gather again. `site/test/pawn-air.test.ts`
pins both (5 cases; all five fail against the old code). The goldens did not
move and needed no re-baseline: below `JUMP_VELOCITY` the floor is a no-op.
**937 site tests green, typecheck and check green** (no re-stamp — the change
is render domain).

**Unwatched.** Measured frame by frame, not looked at. The pose the arc now
holds — the falling tuck from the cut through the apex — is a feel call that
wants eyes on real hardware.

**2026-09-01, later (branch `dhin`).** **THE LEVEL IS ONE OF EACH,
ON THE DECK.**

The map's item rule is now a sentence: **one of every item, all of them on
the starting platform, nothing loose anywhere else.** The deck carries the
deagle, the combat pistol, the rifle and the axe boxing its centre at ±1.6,
and the jetpack north of them at `[0, 3.3, 4]` — off centre deliberately,
because the middle of the deck is both what a fresh pawn faces (spawn circle
r 3.4 about `[0, 6]`) and where `platform.test.ts` fires the ray that
measures the deck top. Staging the pack there made the test read the pack as
the deck, which is exactly the failure the probe exists to catch.

Deleted with it: the building spares (a second deagle/pistol/rifle and two
more axes), the four crates and drums around the plaza, **the car park**
(`content/scenery/carpark/` — three levels, the 15 % driveable switchback,
its east exit sign) and **the wisp** (`content/creatures/wisp/`, both files).
The wisp was never on the map — it had been registered-but-unplaced since the
2026-08-11 sweep — so removing it is code, not level.

⚠ **The hub-driven lane lost its dedicated proof.** `wisp-online.test.ts`
was the one test that walked the whole lane in one place (hub claims holder
0 → script runs server-side → body streams to a replica), on an entity that
existed for nothing else, and it went with the entity. `zombie-online`
(claim → server-side hunt → hit op), `director-online` (the claim) and
`horde-online` (the stream) still cover the lane — incidentally, through the
entities that ship on it, rather than on purpose.
Recorded in [ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md)
and `docs/netcode.md`; PLAN carries putting a purpose-built one back.

`buildings.test.ts` lost its five car-park cases and gained the item rule as
an assertion (one of each, all on the deck, zero crates and drums) so a
placement dragged back into a building in the studio fails a test rather than
landing silently. Exit signs are three, not four. CONTENT re-stamped
(`163affaeac84b378`). **932 tests green, typecheck and check green.**

**Unwatched: all of it.** Nothing here has been looked at on hardware — how
the five items read spread across the deck, and what the plaza looks like
with 52 × 44 m of car park gone from the west.

**2026-09-01 (branch `dhin`).** **THE MOODS SURVIVE THE NEW AIR.**

The froxel volume's owed live judging happened, mood by mood, and every
bright or low-sun look — dawn, dusk, golden hour, blood moon, neon — had
washed back into exactly the soups `mood.view.ts` records fixing once
already: `keyI · godRays` was authored against the screen march's
peak-extracting `GODRAY_SHAPE`, and the froxel answers the same dial
linearly over the whole sunward frame. The fix is a MAPPING, not a retune:
the froxel compresses the dial above the shipped night's product
(`KEY_DIAL_ANCHOR`/`KEY_DIAL_GAMMA`, froxel.view.ts) — the night is
untouched, dusk's 2.0 lands at ~0.7 — and the dials keep their shaped-march
meaning wherever a tier still runs that march.

Two art-direction bugs found the same sitting, both post, both live-diffed
(`ao`/`localContrast` toggled one at a time, PNG scanlines compared): the
"black outline on everything" was the local-contrast unsharp's ×½…×2 ratio
clamps (a stop each way) printing a doubled line along every silhouette
(now ±~25%, `LC_RATIO_*`), and GTAO — multiplied over LIT colour by design
— coating whole boxy bodies in a grey film with a silhouette fringe (now
through `AO_LIFT` γ 0.5: deep creases keep their grit, the coat goes). NOON
retuned grey-not-white — the horizon is the fog's colour, and glare is not
bleak. Ashfall and blackout needed nothing. Judged live at HIGH: all four
stills, eight of the nine cycle stops (midnight sits below the dial anchor,
bracketed by two judged dark stops), and ashfall at noon and dawn. Still
owed: a full cycle watched TURNING (stops were judged pinned), and the
entry below's phase-2 veil, DoF-in-play, headlight-shaft and
GPU-re-measure items.

**2026-08-31 (branch `dhin`).** **THE AIR IS ONE VOLUME, AND THE
LENS GATHERS** ([ADR 0084](docs/decisions/0084-the-air-is-one-volume.md),
[docs/froxel-fog.md](docs/froxel-fog.md), [docs/gather-dof.md](docs/gather-dof.md)).

Froxel volumetric fog is BUILT, through phase 2, at HIGH: a 160×90×64
frustum grid filled by two compute passes (`froxel.view.ts`), superseding the
box raymarch and the god-ray screen march where the tier carries `froxel > 0`.
The moon finally scatters — the key samples its own shadow map per froxel
with a Henyey-Greenstein phase (`Look.fogAnisotropy`, mood-lerped like
everything else); the spot registry lights headlights and torches
(unshadowed, 8 slots, no recompiles); banks are true 3D; the mist attenuates
in-range surfaces by the volume's own transmittance, licensed by the
`froxel.test.ts` pin that holds the derived extinction to `mistFactor`'s
curve. Measured before the adapter degraded: **~0.2 ms of compute** for the
whole fill, against ~1.2 ms for the two passes it replaces. Findings the hard
way: `storageTexture3D()` without `.toStack()` is dead code eliminated with
no error (reads as "the volume is empty"); white-noise sample jitter BLOTCHES
(far cells decorrelate by metres) — slice centres + a volume-space cross blur
+ an IGN-dithered read is the shape that works.

The gather DoF replaced three's `DepthOfFieldNode` (`dof.view.ts`, the
Jimenez tile-dilated architecture): CoC scaled by the aim ramp at the source,
tile-classified gather (empty tiles pass the SOURCE pixel through — the
resting-sharpness invariant is structural now, and the aim-ramp mix that
patched the addon is deleted), Karis prefilter, scatter-as-gather near field
that spreads past silhouettes, six draws where the addon spent twelve. It
runs in LINEAR before bloom, so a defocused muzzle flash makes a disc that
blooms; local contrast is CoC-gated so grit fades where focus does. Verified
engaged and at rest on hardware (near-field blur over a sharp focal plane;
crisp pixels at rest). The addon's sub-material lesson, for the next one:
every quad-pass Fn needs `.context(builder.getSharedContext())` or reference
nodes (camera near/far, scene depth) silently resolve garbage.

**The adversarial review round paid for itself twice**: both new effects had
the SAME latent inversion — TSL's `a.step(b)` puts the callee in the x slot,
the reverse of GLSL — so the froxel shafts were carved backwards (key scatter
lit only SHADOWED air) and the DoF far field never blurred (it degraded to a
half-res copy that read as "subtle DoF"). Both fixed and re-verified live
(stars become discs under forced bokeh; dusk retuned — `KEY_GAIN` 3 → 0.35,
because 3 was dialled against the inverted gate). Also from review: the OFF
escape hatch now tears everything down (it used to leave the froxel computes
dispatching every frame and pin the DoF's targets), the dilate pass's tile
size is a uniform (it baked 1×1 into the shader on frame 1 — dilation was
dead), tile-max uses integer loads (signed bilinear cancellation ate
one-texel silhouettes), the prefilter got its promised CoC weight, the spot
registry keeps the brightest 8 rather than the first 8, and the near-field
gather gates on genuinely-near taps.

**Owed to eyes (yours):** the phase-2 read — in-range fog now veils along the
REAL path, so walls above the mist carry the low fog their sight-lines cross
(deliberate, and different from the tuned night); whether the DoF blur reads
as a lens IN PLAY (verified via a forced-
bokeh probe and stills, not by aiming); and zombies no longer cutting shafts
out of headlight beams (spot shadows are the known froxel gap — ADR 0084
names the follow-up). GPU costs need re-taking: the adapter came back
degraded (`no timestamp-query`) mid-sitting, so every number after the 0.2 ms
compute median is void.

---

**2026-08-31 (branch `dhin`).** **A JUMP WINDS UP ON THE GROUND**
([ADR 0083](docs/decisions/0083-a-jump-winds-up-on-the-ground.md)).

The "pumping our legs wrong" diagnosis was exact: velocity landed on the
press, so the anticipation crouch could only ever play AIRBORNE — a body that
leaves the ground and then crouches. A jump is press → gather → liftoff now:
`JUMP_WIND_TICKS` (4, 67 ms, 0 = the old instant jump) of grounded wind-up.
The press COMMITS (buffer/coyote spent; the count survives a ledge walked off
mid-wind), `rideVel` reads at liftoff. The gather is existing machinery:
`AnimState.WIND` (u8 slot 8, FALL's argument) + the CROUCH flag borrowed for
the window, so the rig's fold sinks the hips with feet planted and remotes
gather for free; content adds `jumpStart` p0's spine curl + arm load with
`legW: 0`. The airborne arc enters at the KICK (P0 0 → 0.09) — extended legs
at liftoff, no second crouch in the air. The landing lane stands down during a
wind (a bunny-hop press winds while `landT` is hot; two gathers doubled the
crouch). Arms: tempered toward the CLIPS' measured hold (`jumpLoop@0.3`: x ≈ 0,
spread z ±1.25, elbows bent ~0.5) across all three channels at 0.65 — the
procedural curve owns the motion, the clip owns the destination, monotone so
the no-flap guarantee survives. Watched at the apex: arms out and bent, the
balancing spread.

Golden parity broke on 'jump arc' and 'wallrun R' (it jumps onto the wall) and
its own contract named the cure: `JUMP_WIND_TICKS: 0` in LIVE_TUNING — the
`AUTO_PICKUP_RANGE: 0` clause a second time, so the pose pipeline stays
compared tick-for-tick. The zero case first meant "never fires"; zero is now
liftoff on the press tick.

WATCHED in the studio: t154 grounded and dipped, t157 legs extended down-back
(the kick), t167 a gathered apex with calm arms. The charge-to-full-height
variant is deliberately NOT built — max height is load-bearing (ledge/vault/
parkour suites) — and sits in PLAN as the owner's call. **Not watched: the
67 ms in a real hand.**

---

**2026-08-31 (earlier, branch `dhin`).** **THE JUMP'S LEGS ARE AUTHORED AT
EVERY SPEED** ([ADR 0082](docs/decisions/0082-the-air-belongs-to-the-clips.md)).

The rejected thing was the stride-leap scissor: `airTargets` splits the legs
along travel above ~4.5 m/s, and the content layer FED it by fading clip legs
out with ground speed. The legs now ride one authored arc for the whole flight
— `jumpStart`'s crouch-flash → extension → tuck (the spine's own phase), the
apex crossfade into `jumpLoop`'s hold, released into the procedural landing
reach by the dive's own brace clock. The FALL leg-pass pattern, at 0.9
authority, so ~a tenth of the split survives as directional flavour. Torso path
byte-identical; landings untouched. The old "leg pump" is retired at its root:
it was the apex HANDOFF to the procedural curve, and there is no handoff now.

Five tests pinned the rejected policy and were REWRITTEN to pin the new one,
not loosened — a test is a record of a decision, and the decision reversed.
The dive's probe moved to forearm influence (the legs stopped being its
private signal).

WATCHED in the studio (`?scenario=jump arc&t=N&speed=0`): the run stride
gathers without a snap at t+3, the apex is a coherent tuck, the brace has the
legs down and reaching four ticks before touchdown. A tap jump's tuck barely
blooms (release gravity 2.1× shortens the arc) and a held jump's blooms fully
— correct on both. **Not watched: motion at full speed in a real hand.**

---

**2026-08-31 (earlier, branch `dhin`).** **THE HOVER FEELS THE MACHINE**
([ADR 0081](docs/decisions/0081-velocity-says-how-fast-acceleration-says-what-is-being-done-to-you.md)).

The hover's flight response was driven entirely by VELOCITY — `speed` and `vy`
— which is frozen at cruise, and carries no pose change at all through the two
moments a jetpack is most physical: thrust lighting and thrust cutting. Both
are pure acceleration at constant velocity through the instant.

`RigInst.accel` (eased, clamped felt acceleration) has existed for years and
was horizontal-only and invisible to content. `accelY` is its twin — same
clamp, same ease, sharing the landing detector's `prevVy` rather than copying
it — and `PoseClipCtx` now carries both. The hover spends them as INERTIA: a
limb lags the body it hangs off, so under lift the arms and legs trail further
behind and on a cut they float up ahead. Signs opposite to the velocity lean
above it, which is the easy mistake, so the test asserts both directions.

At zero acceleration it contributes nothing and the test pins that — a steady
hover poses exactly as before, so none of the by-eye tuning underneath moved.
Goldens unmoved (the stage's fixture pawn has no `poseClip`).

**Measured live rather than reasoned:** dropping the pawn nine metres in the
running game swings `accelY` 0 → −14 m/s² and back, against `ACC_REF` 10 and a
clamp of 40 — the signal reaches the pose layer and saturates where designed.
**Not verified: how it looks in flight.** The amount is a first pass.

Two richer options deferred with reasons in the ADR: spring-damped secondary
motion (wants per-bone state on the golden-pinned path), and the active ragdoll
(rejected on NETCODE, not looks — ADR 0032 trims the doll off the wire when
unread, so a slack arm in flight would put it back on for the whole flight).

---

**2026-08-31 (earlier, branch `dhin`).** **I LOOKED AT THE FIRE, AND FOUND TWO
BUGS NO TEST COULD** (ADR 0080's addendum).

Four rounds of visual fixes had been shipped on reasoning. Running the game —
a pack pinned in mid-air under `blackout`, sprite colours read back through
`scene.traverse` — found two defects in minutes, and neither was findable from
the code.

**`flameAlpha` drew SQUARES.** `max(|x|, |y|)` is Chebyshev distance, which is
a square, not an ellipse. Every particle was a hard-edged box and a column of
them read as a stack of little crates — visibly worse than the round sprite it
replaced. The comment above it said "teardrop"; the word was doing the
reassuring.

**The ramp was entirely above the bloom threshold.** Measured live, every
particle sat at R 2.6 / G 1.9 / B 1.0 against a threshold of 1.15 — all three
channels over it is white. Four of `FLAME_JET`'s five stops had R = 0xff, and
an emissive emitter multiplies by HDR 2.6, so R stayed pinned across almost the
whole ramp. **The temperature gradient three ADRs are named after had never
once been visible**, and every shape and spacing fix was invisible underneath
it. Ramps re-authored; `site/test/flame-ramps.test.ts` pins the rule — only the
HEAD of a flame ramp may bloom — because that part IS arithmetic.

Also re-tuned from what the screen showed: `spread`/`turbulence` far too low
(the plume was two rigid parallel bars), `opacity` 0.5 → 0.10 (additive overlap
saturates to white regardless of the ramp), `stretch` 2.6 → 0.6 (a strongly
stretched teardrop reads as a repeated DART, which gives away a particle system
faster than a blob does).

Verified good while in there: the pack's silhouette, the light pool it throws,
and the `E EQUIP` prompt from ADR 0079.

**The process lesson is the real one.** Every one of the four rounds' misses was
a number or an expression I could not see the result of, described by a comment
saying what I meant. Tests caught none, because none are propositions about
behaviour. What made this round different is `npm run dev` and reading pixels
back — and **the studio should be able to do that and cannot: it runs no
emitters at all**, so the tool built for judging looks is blind to every
particle effect in the game. That is now PLAN's top FX item.

925 site green. **The two bugs are confirmed fixed on screen; the new tuning is
one pass and still wants eyes in flight.**

---

**2026-08-31 (earlier, branch `dhin`).** **A FLAME IS A TONGUE, NOT A DISC**
([ADR 0080](docs/decisions/0080-a-flame-is-a-tongue-not-a-disc.md)).

Reported after ADR 0079 had already closed the gaps: the flames still read as
circles, still spaced apart. Packing them tighter was never going to fix
either half.

**A disc is the wrong silhouette for fire.** Every sprite here was a soft
radial blob — right for smoke, dust and a spall, which genuinely are round.
Fire tapers. `flameAlpha` is a per-fragment TEARDROP in the quad's own uv: the
head stays round, the tail comes to a point. Per fragment for `radialAlpha`'s
reason plus one specific to this — a STRETCHED quad samples a texture
anisotropically and smears its texels into streaks, so the shape has to be an
expression. This RETIRES `flameTexture()` from hours earlier: right idea, wrong
medium, no other caller, and `puff.ts` had already named "no texture at all"
as the ideal.

**And a fast particle is not round** — it covers ground during the frame you
are looking at it. `ParticleEmitter.stretch` rotates each sprite to its
screen-space motion and elongates it, which is also what closes the residual
gaps: a stretched particle reaches its neighbour's birthplace. Two traps, one
of which I fell into: `transformDirection` NORMALISES, so speed must be
measured in world space (the first cut stretched a hovering ember as hard as a
jet — the test caught it), and only motion ACROSS the screen counts, so a
particle flying at the camera stays a disc, which is genuinely its silhouette.
Spin and stretch are exclusive.

**The other half was arithmetic.** At 7 m/s and 110/s, neighbours are born
6.4 cm apart and the sprites were 0.11 m across — barely touching, which with a
falloff that reaches zero at the rim is a visible gap. Birth size is 0.19–0.2
now. The checkable rule: **a continuous plume needs `size[0] > jetSpeed /
rate`.**

`stretch` defaults to 0, so every existing emitter is byte-identical and pinned
to be. 917 site + 337 client green, no re-stamp. **Unwatched** — and this is
the third round running where the fix for a visual complaint was a number I had
guessed.

---

**2026-08-31 (earlier, branch `dhin`).** **THE PLUME IS BORN WHERE YOU CAN SEE
IT** ([ADR 0079](docs/decisions/0079-a-plume-is-born-where-you-can-see-it.md)).

**The flame hung off the back of the pack, and ADR 0077's "accepted cost" was
a guess that was wrong by an order of magnitude.** An emitter anchored in the
SIM BODY's frame; a worn item's body is pinned 38 cm behind the wearer's
capsule centre (`PLAYER_SLOTS.back`) while the rig draws the pack on the chest
BONE. Not a few centimetres under a lean — visibly detached, at rest.
`ParticleEmitter.bone` emits at a named DRAWN bone instead, through the same
share `AimSystem.pairedWeapon` uses (the rig has already posed), falling back
to the body when there is no instance yet. The pack already models `nozzleL`/
`nozzleR`, so the offset is now ~zero and the flame rides every lean the pack
does.

**The particles beaded because they are born at rest in world space.** A moving
emitter leaves each one where it was made — the gap is `speed / rate`, 25 cm at
flight pace. Two fixes, both general: `inherit` hands each particle a share of
the emitter's own velocity (0.75 for fire — the gas decouples fast, and 1 reads
as a rigid attachment), and emission is now spread ALONG the path the anchor
travelled during the frame rather than stamped at its end. Both need only last
frame's anchor point, which is why neither asks a body for a velocity the bone
path cannot give. Rate 55 → 110 fills in what is left.

917 site green; no re-stamp (every file is client or `.view.ts`). **Unwatched.**

The lesson kept in the ADR: an accepted cost written down with a plausible
number in it reads as considered rather than guessed, and is the one nobody
re-checks.

---

**2026-08-31 (earlier, branch `dhin`).** **A FALL IS NOT A LEAP, AND THRUST IS A
FORCE** ([ADR 0078](docs/decisions/0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md)).

**The legs split because the renderer had ONE airborne pose and it was a
leap's.** `airTargets` splits the legs along travel — right for a running jump,
wrong for every descent that never pushed off, and worst sideways, where a
strafing fall read as a mid-air vault. The physics cannot tell them apart (a
jump's descent and a fall are the same downward velocity), which is
`AnimState.FLY`'s problem verbatim one state over, so `AnimState.FALL` DECLARES
it. Free on the wire: `state` is a u8 holding 0–6, where `AnimFlags` is full at
8 of 8 and a ninth would cost a PROTOCOL_VERSION bump. `PlayerState.leapt` is
the latch — set by the jump, cleared on landing, and cleared when thrust
engages (a held jump means every takeoff begins with a jump, so otherwise the
descent still carried that leap's flag).

**The fix changes legs and nothing else.** The first cut raised the whole dive's
authority and `site/test/pawn-landing.test.ts` refused it — 7.5° of torso travel
against a 4° budget. The test was right and it is the one `pose-clips.view.ts`
exists to satisfy. Nothing was wrong with the torso, so the shared dive is
byte-identical and a fall adds a SECOND layered pass taking only the legs, from
0.5 m/s instead of 8, at 0.95.

**Thrust is a force now, for granted flight only** — the kit's `fly: 'always'`
keeps its noclip, because a debug camera should be instant and weightless.
Gravity never stops (an empty tank is a fall, not a stop); lift nets ~9 m/s²
over GRAVITY 13; steering is a third of the lift, so you lean into a direction
and wait, and momentum is the thing being managed; drag sets a terminal speed;
speed caps on the PLANE, not per axis (a per-axis clamp makes a diagonal 1.41×
faster — pinned); and a kick on engage, because a jetpack that ramps from zero
reads as a lift.

Goldens unmoved — `packages/stage` drives the engine's own fixture pawn, which
publishes no FALL. 916 site green. **Unwatched: all of it, and this is a FEEL
change** — every thrust constant and both fall-dive constants are reasoned, not
seen.

---

**2026-08-31 (earlier, branch `dhin`).** **THE FIRE LOOKS LIKE FIRE, AND THE
CROSSHAIR CAN SAY "WEAR"** (ADR 0077's three addenda).

The first cut of the flame worked and read as a particle demo. **It cast no
light** — `ParticleEmitter.light` builds one PointLight per emitter and dims it
with the same drive the emission uses (ADR 0011), a POINT not a spot because
`volumetric.view.ts` raymarches every spot. **Every particle was the same soft
blob** — `flameTexture()` is the disc with three octaves of value noise eating
its rim, deterministic so it can be tuned against. **It was perfectly steady** —
`flicker` modulates rate and light together off three incommensurate sines (one
sine repeats at a period the eye catches). **It left nothing behind** — a
separate non-emissive `exhaust` emitter, 5× the life, `soft` where the flame is
not. Smoke has to be its own emitter: additive blending has no dark, so a grey
ramp stop would brighten the scene where it should dirty it.

**Two of the four cursor states were UNREACHABLE, and vehicles were affected
too.** `AimSystem` tested `onInteract || wieldable`; `runInteract` accepts
`wieldable`, `attach()` and `interactable()` (= `onInteract || seats`). So a
pure-`attach` item (the pack) and a pure-`seats` entity (the truck) both showed
no prompt and no bracket while E worked fine. ADR 0021 split `equip`/`wear`/
`board` so the HUD could say the right word and two of the three had never
fired — invisible because dead had no wearable, and because a truck that does
not prompt reads as "vehicles just don't prompt".

**Thrust is a HELD JUMP.** The `jetpack` action and its `X` are deleted, not
rebound: a granted flight engages while the jump bit is down and `st.coyote`
is 0. A hold rather than a latch because thrust is a resource you are spending
— a toggle lets you take off and forget. The coyote window does two jobs with
one number: a held jump on flat ground is still an ordinary jump, and walking
off a ledge then holding jump catches you. The kit's `fly: 'always'` noclip
keeps its toggle. The Controls screen needs no new row — "Jump / ascend" was
always the honest name — and the pad gets it on A for free.

910 site + 332 client green. **Unwatched: the new look.** Light range/intensity,
flicker depth, the noise bite and the exhaust are all reasoned, not seen.

---

**2026-08-31 (earlier, branch `dhin`).** **THE JETPACK BURNS, AND FIRE IS A
SYSTEM** ([ADR 0077](docs/decisions/0077-fire-is-a-ramp-a-particle-walks.md)).

`ParticleEmitter.ramp` — colour over a particle's life, lerped in RGB — is what
turned the existing particle system into a fire system. Fire's tell is not that
it is orange; it is a temperature gradient ALONG ONE PLUME, which is why this is
a ramp and not two emitters (two emitters are two clouds, and they drift apart).
The HDR multiplier is baked into the ramp at bind time or an emissive flame
silently stops blooming; the sample index is clamped because `f` hits exactly 1
on a particle's last frame, and reading past the array writes black — invisible
on alpha, a dark fleck on additive.

`EmitterDriveState.worn` carries a WEARER's replicated anim lanes to a worn
item. The jetpack has no script by design, so whether it is thrusting is a fact
about the pawn's legs; the alternative was a script on every wearable whose one
job is to copy its host. `SimWorld.wornOn` exposes the reverse gear index the
gear op already maintains rather than letting a second render system rebuild it
(`RigRenderer` still keeps its own copy — it is on the golden-pinned path, and
that cleanup is PLAN's).

`content/fx/flame.view.ts` is the reusable half: three ramps and a `flame()`
builder with fire defaults. The ramps are exported separately from the builder
so a burning barrel is `FLAME` with its own physics, not a jetpack turned down.
The tail stop is dim red rather than grey smoke — additive blending has no dark,
so a grey stop would brighten the scene instead of dirtying it.

The pack burns two plumes from its modelled nozzles on `AnimState.FLY` — the
pawn's own declaration, so thrust lights on the frame the player asks for it.
Remote packs light up for free. `VehicleEmitter` is `ParticleEmitter` now: a
type named for one of its callers gets copied instead of reused.

Known and accepted: the flame anchors to the SIM body (the hidden proxy box),
not the drawn bone socket, so a hard lean slides the plume a few cm off the
nozzles. In a hover — the only time it burns — the pawn is upright.

908 site + 332 client green. Goldens unmoved. **Unwatched: every number in
`flame.view.ts`.** Ramps and particle rates are exactly what tests cannot judge.

---

**2026-08-31 (earlier, branch `dhin`).** **NO BUILD MODE; THE STUDIO IS THE EDITOR —
and flight is a thing you wear**
([ADR 0076](docs/decisions/0076-the-studio-is-the-level-editor.md)).
`packages/client/src/tools/` is deleted — `ToolController`, place, delete,
grab, the `SchizoAppOptions.tools` seam, the client-side `protectedDefs`, and
`HudState.toolStatus` — along with the `build` context, the `buildMode` action
and its `B`. `site/studio/world/` is now the only way the map is edited.

**Four leaks went with it, all of which were live in the shipped game:** the
place tool survived leaving build mode (and the tool keys were gated on the
context, so `1` could not take you back — you were stuck placing); the wheel
cycled the palette instead of zooming the camera; `X` hovered the pawn in the
middle of a fight, because the kit bound `flyToggle` in `gameplay`; and the
`beam`/`carry` target box fired on every crate and corpse, since it needed
only an empty hand and a dynamic body. The box now appears for `equip` /
`wear` / `board` / `interact` and nothing else.

**Two files in `tools/` were load-bearing elsewhere and moved first, which is
why this was two commits.** `ExternalRef` → `net/authority.ts`: it is the type
on `joint()`/`hitch()`, so the truck's tow coupling ran on it. `buildPalette`
→ `render/palette.ts`: the STUDIO reads it to mark which defs carry an
authored ghost footprint. `ViewDef.paletteHints` is untouched and no content
file changed.

**Fly and the beam are kept as GRANTS, not deleted.** `PawnEntityOptions` took
`fly` and `grab`, each `'always' | 'granted'`, defaulting to `'always'` so the
kit's lean pawn is unchanged for anybody else. A `'granted'` pawn reads
`PlayerState.canFly` / `canGrab`, resolved onto STATE every tick so the client
reads the sim's own answer rather than a second copy — the crosshair bracket
and the GRAB input mask both ask `canGrab`. The gate is re-read every tick, so
losing the grant in mid-air drops you where you are.

**dead grants flight from a worn jetpack** (`content/gear/jetpack/`, the first
`content/gear/` folder and dead's first wearable at all — the `back` slot and
`PLAYER_SLOTS.sling`'s `whenWorn` rifle-on-a-pack rule had never been
exercised). The pack is a box with an `attach` spec and **no script**; the rule
joining it to flight is one expression in `content/pawn/entity.ts`, set before
`base.onTick` so the grant is never a tick late. A tank burns while flying
(12 s cruise, 4 s boosted), refills on the ground in 5 s, and cuts the flight
at empty; `'always'` pawns burn nothing. The gauge is `content/ui/hud/flight.view.ts`,
stacked above health, hidden at a full tank and absent entirely without a pack.

**The verb cost a pad button, and the price is the interesting part.**
`site/test/ui-controller.test.ts` requires every non-`fixed` sim verb to be
pad-reachable; the old fly toggle escaped it by being `fixed`, and a real verb
cannot. The pad was full. `reachIn`/`reachOut` on RB/LB push a BEAMED object
and dead has no beam, so they were two Controls rows bound to verbs that could
not fire — dropped, and the jetpack took RB (and `X` on the keyboard, the key
the dev toggle used).

Nothing grants the beam. `packages/body/src/abilities/grab.ts` is intact and
dormant, and PLAN names what a gravity gun would change: it requires EMPTY
HANDS today, and reach needs its pad buttons back through ADR 0021's pair.

Goldens unmoved; CONTENT re-stamped (`d91d74e1`). 904 tests green.
**The pack is on the car park's TOP DECK** (`[-64, 6.7, 28]`, deck L2 at
y 6.4) — up the east ramp G→L1, then the west ramp L1→L2, both walkable and
driveable. It was invisible on the first cut: a grey box (`0x6b6f73`) on a grey
deck (`TONE.deck 0x8d8a82`) at night. It is a twelve-prim static skin now —
hazard-orange shell, twin gunmetal bottles, brass collars, scorched nozzles —
the same one-collider + `pose: 'static'` build every weapon in this game uses.

**Unwatched: all of it in a real hand** — the tank's feel, the gauge's
placement, and whether the pack now reads at range and on a back.

---

**2026-08-30 (branch `dhin`).** **RMB BLOCK, attack from it is the down
clip.** The catch-in-guard combo is still gone: the block is the authored
still (`GUARD_PALM` etc.) plus `Defend` on the off arm, and LMB from it
plays `MELEE_DOWN` with `blendIn` covering the gap — no `windPull`, no
`leadPitch`, no overlay, no chop pose slot. Same damage as the tap.
Charge does not build while blocking. Damage reduction on a held block is
still PLAN. Pose slots: carry / charge / guard / strike. Unwatched: the
block and the down swing in a real hand.

---

**2026-08-30 (earlier, branch `dhin`).** **THE STUDIO POSES WITH CONSTANTS**
([ADR 0075](docs/decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)).
The Pose tab is a constant board — sweep `SWING_ACROSS`, `windPull`, charge
lift/cock/roll — plus overlay keys on a stroke (`{ t, dp, dr }`, identity at
both joins unless a key is authored there, empty = no-op). The copy block
emits the folded value. Pulling the lead arm moves the pin (the IK follows);
Turn rotates the bone after IK. The palm is clamped to `ARM_TO_WRIST`. Charge
is two authored ends with a knee as cock-onset. Scrubbing steps forward when
it can, coalesces to rAF, loops `[` / `]`, and a full replay repairs the
cylinder pipeline.

The tab is the axe's: the live pin write is gated on `WieldSpec.swingFlag`,
so guns keep their streamed pin (a gun's `animFlags` bits collide with
`MeleeFlags`). Timeline drags no longer steal a text selection. Goldens
unmoved. Unwatched: the board and gun holds in a real hand, Shift-drag feel.

---

**2026-08-29 (latest, branch `dhin`).** **THE AXE, cut back to one strike** —
and the reason it needed cutting is one measurement
([docs/melee.md](docs/melee.md)'s amendment,
[ADR 0074](docs/decisions/0074-a-swing-is-a-window-the-body-fills.md)).

The whole weapon was designed off where the weapon HAND goes, which is what
`melee-clips.test.ts` measures. **The hand is not the weapon.** The axe head
sits 0.575 m further out along the same forearm, so a clip whose hand
accelerates across the body has a head that accelerates SIDEWAYS. Measured on
the head (`axe-arc-survey.test.ts`, new): the shipped follow-up's edge never got
past **0.47 m in front** while sweeping 1.8 m laterally — it could not reach a
zombie standing where zombies stand — and the heavy spent ten ticks of its live
window on a head that had stopped moving, because `TreeChoppingLoop` is an
animation of an axe buried in a stump.

So: **one strike**, on `SwordRegularA`, whose head crosses 0.63 → **0.98 m in
front** at up to 18 m/s. The chain, the per-attack blade rolls, the recovery
clip, `WieldSpec.swingKindMask` and `PoseClipCtx.swingKind` are all gone — three
mediocre attacks fighting each other is worse than one good one, and the
framework channel had no reader left.

**The carry is now the strike's own frame 0.** The melee set opens every attack
from one hanging pose (haft along (0.37, −0.77, −0.52)), so the rest pose is
`clipArc` of the swing's first frame rather than a constant beside it: no join
at either end, nothing to keep in step, and no way to optimise the pose away
from what was drawn — which is how the previous carry came to present the axe
forward like a rifle at a beautiful 5.8° of wrist. Measured now: 32° at the
settled carry against the deagle's 31.5°, the elbow at 88% rather than locked
straight, and the axe trails the body on an inertial swing when you move.

Also: holding the button swings again on a beat (it used to give one swing and
then nothing at all), the head is single-bitted since one strike wants one roll,
and the studio scenario's walking beats now actually swing.

**Watched again, and the blow was still passing beside the player.** Three
fixes, each measured: an authored `WIND_PULL` anticipation (the clip's own first
ten ticks move the head 0.13 m — there is no wind-up in the source, only an
absence); a `SWING_YAW` that turns the arc with the drawn chest, pivoted on the
ARM ROOT rather than the centreline so the reach stays invariant; and
`REACH_MAX` 0.42 → 0.48, which measures better on the drawn hand now one arc no
longer shares a clamp with two others. The live window opens at 0.82 m in front
(was 0.68) and peaks at 1.05 (was 0.97), crossing from 0.44 m outboard to 0.21
inboard where it used to run 0.71 → 0.05.

**And the body stands like it is holding one.** The swing was a window with
nothing either side of it, so between blows the pawn stood normally with an axe
attached. `PoseClipCtx.melee` is the STATE beside that window — the wield blend
gated on the weapon declaring `swingFlag`, so no new per-def bit and 0 for every
gun — and the pawn spends it on `SwordIdle` (whose value is the OFF arm, set
down and away) plus an authored lean, because a clip with 1° of spine has no
opinion about a 1.4 kg head hanging off one hand. The lean only works with its
second half: the head is a child of the chest, so at 7° of chest roll it rolled
7.7° too and the pose read as a hunch rather than a carry. Levelling it is the
difference.

**Two strikes, and a loop rather than a chain.** The single strike ended HIGH
and the guard held the axe HIGH, so the second strike is the chop that falls out
of it: swing up from the carry, hold RMB before it lands to catch the arm in the
guard, chop down, fall back to the carry. All three poses are the source's own
frames — the carry is `SwordRegularA`'s first, the guard is its LAST (the
authored ready pose is gone), and `SwordRegularCombo`'s descent returns to
within 0.01 m of the carry — so nothing between them blends across a gap. The
chop's clip loads itself too: p 0.505→0.52 snaps the head up 0.46 m at 15 m/s,
then drops 0.81 m at 1.03 m of reach.

The timing IS the mechanic, and it cost one line: the guard weight used to be
refused while a swing ran, which bought nothing (the weight only moves the rest
pose) and prevented the player from ever committing early. `Defend` has a reader
at last — not for the weapon hand it barely moves, but for the OFF arm coming up
to cover. `WieldSpec.stanceMask` is back (ADR 0074's amendment) with two readers
this time.

**Then watched, and three things about the chop were wrong.** It led with the
POLL — geometry, not tuning: swept signed, EVERY descending stretch in the bank
scores −0.50 to −0.96 at the roll the up-cut wants, and the rolls that would fix
them sit 120–170° away. A single-bitted axe cannot cut both ways, so
`MELEE_ROLL` carries the choice: a half-turn that gives the edge to the CHOP,
the slower and more readable blow, leaving the up-stroke to lead with its poll.
It also fell the wrong way across the body and then punched straight out; it is
`SwordRegularARec` p 0.30…0.80 now, falling 0.97 m to the carry's side, coming
IN 0.27 m as it drops, landing 0.03 m from the carry, with the haft rotating
from pointing up to pointing down. `Strike.windTicks` gives the load its own
length, because a clip that opens already extended has no frames to wind up in. And the guard was the up-stroke's last frame — free to catch, and
placed where a swing ENDS rather than where a person covers; it is authored now,
haft crossing the body and face with the fist in close, sitting below where the
chop's arc opens so the gap is the wind-up.

**And the head now points where each stroke is going.** The weapon rides the
forearm, so at the START of a stroke it is still oriented by the pose being
left: the up-cut carried its head pointing DOWN through the first third of its
window and the chop carried its UP. `Strike.leadPitch` tips it about the grip,
on a hump — held from tick 0 it would eat the swing's own height, since tipping
the head about the grip moves the head. The chop's "circular outward" motion was
its APPROACH rather than its clip (that clip scores the straightest in the bank
against the ideal diagonal); a ten-tick blend and a cocked-back wind-up became
five ticks and a lift.

**And the attack CHARGES.** Hold it and the arm raises; release and it swings
from that height, with the lift unwound to zero by `hitTo` so every release
lands in the same place and only the opening moves. Full charge opens 0.22 m
higher and climbs 0.59 m against a tap's 0.81. Three bits of the flags byte
carry it, `stanceMask` included, so a replica raises to the same height and a
body pose can read it without the framework learning what a charge is.

Two things only the studio could have caught: `REARM_TICKS` was gating the
charge and not just the swing (a hold through a recovery silently lost twenty
ticks), and the wrist sweep's favourite raise — 1.55 rad — is a straight arm
overhead with the axe at the sky. 0.75 is the picture, and re-sweeping there
showed the roll and the lift interact, so a roll swept at one lift says nothing
about another.

**The raise has a knee and the stroke goes across.** Past 0.45 charge the arm
stops raising and starts winding up: the elbow folds and draws back, and the axe
stands upright in the hand (haft up −0.56 → +0.84). `SWING_ACROSS` tilts the
whole stroke so it finishes 0.14 m above the shoulder instead of 0.50 — even a
tap now travels 1.11 m sideways against 0.35 m of climb. Both were checked on
screen.

**And the studio can pose it by hand now.** The anim tool's Pose tab drags the
weapon, the elbow or a spine bone and emits a block to paste back — no file
write, the same round trip `keys.ts` and the CONTENT stamp already use. It
exists because sweeping constants picked a raise that measured best on every
metric and was, on screen, a straight arm holding an axe at the sky.

Edits are keyed by POSE — `carry`, `charge`, `guard`, `strike`, `chop`, off
`meleeSlot`, the same function the body's pose lane uses to pick its
`POSE_TRIM` table. Only the slot on screen is applied, so nothing done to the
carry follows you into the guard, and one copy carries every slot you touched
with the point each was sampled at (an envelope cannot be divided back out
without it).

Three targets because "drag a body part" is three problems: the weapon is the
sim pin (drag it and the arm follows — measured, a 12 cm drag took the hand
with it), the elbow is `WieldSpec.leadSwivel` (new, defaults 0, goldens
unmoved), and a bone is `POSE_TRIM`, an additive offset over the borrowed clip.
The weapon edit is a render-side lie — the arc is still the hitbox — so the
block says so.

**A pose session landed (2026-08-29).** The guard moved to
`GUARD_PALM [0.258, 0.285, -0.383]` — up and in, so it crosses the chest — the
stroke's finish turned by `SWING_ACROSS 0.61 → 0.705`, and the carry swung
0.347 rad about the arm root with `REST_REACH` opened 0.47 → 0.48.

Three of the block's asks were NOT applied and each for a measured reason: the
carry's full 0.161 m drop needs the grip 0.587 m from a 0.580 m arm; the
strike's grip move is unramped, so it would drag the swing's opening 0.29 m off
the carry it is supposed to start on; and `arc reach x0.754` would fold the
striking arm to 38% of its length. The elbow the session asked for is a seam
that cannot ship on a swinging weapon at all — see docs/melee.md.

**Still owed.** A charged swing pins the wrist at the cone (138°) and the cock
pushed its grip to 0.21 m off the haft, against 0.05 for the carry; every lever
the weapon has was tried and the residual is the lead arm's own solve. First
person does not swing — `viewmodelWeapon` returns before
the pin and reads nothing from `swingBlend`. And cross-body arcs wring the wrist
past `GRIP_WRIST_MAX`, which is why the best-looking clips are unusable; the
lever is the elbow `swivel` driven from the clip's own twist. Gates green: 871
tests, typecheck, CONTENT restamped.

---

**2026-08-28 (latest, branch `dhin`).** **A gun earns its reaction** —
[ADR 0073](docs/decisions/0073-a-gun-earns-its-reaction.md). The Euphoria-class
reaction machinery was all there and had never been watched; watching it found
the fault. `dollImpact` scales every dip by `clamp(impulse/10, 0.5, 1.4)` and
the RIFLE sat on that clamp floor at impulse 4 — a 0.54 spine floor, which
photographs as a body standing still, on the gun fired most. Held at each depth
on a live body: 0.08 is a visible hunch, 0.54 is nothing. Rifle 4 → 7 (0.36 on
one round, and 0.08 by the third as the suppression stack builds), pistol
6 → 8, deagle stays 10 as the bit-true reference; all still under every
shipped body's `STAGGER_IMPULSE` (size-scaled — 40 at identity, ~17.7 on a
`zombie-tiny`, so the pistol clears by 2.2×), so a bullet still cannot shove
and the suppression stumble stays the escalation for sustained fire. A gun may be weak, it may not be
unreadable — that is a test now, reading the exported `DIP_REF_IMPULSE` rather
than a copy. And doll rigs get a directional SNAP back at 0.45: the FK envelope
was removed because it drifted from the sim's own recovery, but that argument
is about MAGNITUDE, and tone is six scalars that cannot say from WHERE. The
write-out blend sorts the two out for free — `lerp(FK + snap, doll, 1 − tone)`,
so physics carries deep hits and the authored jerk carries light ones. CONTENT
restamped; goldens unmoved.

**WATCHED, NOT PLAYED.** Dip depths and the snap's direction were confirmed by
holding a live body at each state and photographing it. Browser automation
cannot drive the interact hold and pointer lock together, so nobody has fired
the retuned rifle at a zombie in a real fight yet. Still open and named:
`shotShockSpin`, `shotFallToKnees`, the unreachable shove shelf, and
ragdoll.md's settled-body bug.

---

**2026-08-28 (branch `dhin`).** **The waves pick the mood** —
[ADR 0072](docs/decisions/0072-the-waves-pick-the-mood.md), closing the item
ADR 0054 and PLAN both left open. Every fifth wave borrows the sky and gives
it back: `ashfall` at wave 5 (the first tank and tiny), `bloodmoon` from wave
10 (the first super), the four waves between left as the world the player
chose. Those intervals are quotas out of `waves.ts`, not a rhythm — the sky
turns when the fight actually changes. It paints on the BREATHER's rising
edge, where `wave` already names the wave that is COMING, so the blood moon
finishes its 2 s fade about two seconds before the first body arrives —
opening the window the soundscape's stinger closes when the breather ends. The Cycle opts in; a pinned
mood opts out. A match is inert — a `hubDriven` Director's frozen `pauseCd`
never transitions, and a join mid-breather seeds rather than paints (a
mid-session resync is the one gap left, and multiplayer is parked). Seen live at all
three: wave 10 turns it, wave 11 gives it back, a pinned neon ignores wave 15.
UNWATCHED: whether the telegraph reads as a warning or a spoiler across a real
run, and the arc (waves driving the clock) is deliberately stage two.

---

**2026-08-28 (branch `dhin`).** **The reticle reads everywhere** —
[ADR 0071](docs/decisions/0071-the-reticle-reads-everywhere.md). The cursor
review found three small, real things. The centre marks now carry a
`CONTOUR` under-stroke (GROUND's own tone, one pixel proud) — the named
exception to "no halo", because the muzzle flash blooms at screen centre on
exactly the frame the reticle is read. The in-world target brackets stop
being the last state hue on screen: `SchizoAppOptions.cursorBrackets` is a
new seam (kit default unchanged), and dead passes achromatic `BRACKETS` from
its tokens. And the **touch tap-interact wiring is restored** — the one line
joining `AimSystem.interactable` to `input.tapInteracts` was lost in the
mid-August merges with every test green, so a phone tap always fired; it is
back, pinned by a source scan, and the handheld prompt says "TAP Equip"
instead of naming an E key that does not exist. UNWATCHED: the contour wants
a look over a muzzle flash on real hardware, and the tap flow wants a real
phone.

---

**2026-08-28 (branch `dhin`).** **A flesh hit bleeds onto the world**
— [ADR 0070](docs/decisions/0070-a-flesh-hit-bleeds-onto-the-world.md). The
LIGHT-blood call is repealed. A wound is four layers now — entry spray, the
exit cone, a hanging mist, and splats that land on their own flight time on
the wall behind, the floor under, and as a pool under the corpse. Three draw
calls, constant at any volume: the airborne half is ballistics in the vertex
shader, the decals dry in-shader off a birth attribute. Pools ride the
replicated DEAD flag, so replicas pool for free. Pinned by
`packages/client/test/blood.test.ts`; render-only, CONTENT stamp unmoved.

**UNWATCHED, and that is the whole caveat** — every number in `blood.ts` is a
first guess and gore is 100 % feel; headless GPU cannot judge it. The review
pass caught what tests could: probes must EXCLUDE the struck body (a corpse's
doll parts go solid, so the pool probe was hitting its own pelvis and no
zombie would ever have pooled). What it cannot catch is whether any of it
looks good. Follow-ups named in the ADR: a `ShotSpec.bleed` weight, blood ON
the body via the tone lanes, a quality tier, and the splatmap RT if sieges
ever recycle wet stains.

---

**2026-08-27 (branch `dhin`).** **A bullet finds the part it hit** —
[ADR 0069](docs/decisions/0069-a-bullet-finds-the-part-it-hit.md). The
reaction machinery was already per-part (dips, clutch, buckle, ledger); the
ADDRESS was a T-pose rectangle map of the capsule. Now the bullet segment is
tested against the posed doll in the victim's onHit — event-driven, thirteen
closed-form tests per landed hit, doll parts still out of the broadphase.
Depth decides limb-vs-core (a mid-stride inner-thigh graze belongs to the
mass behind it — measured, it was severing hips on center-mass kills in the
corpse suite); the pelvis covers but the torso answers (locked root — a kick
on it measured 0.00004 m); the head band DEMOTES on a geometric miss, so
headshots are honestly the head's box + a grace pad, not the capsule width.
On top: SUPPRESSION (stacked hits deepen dips; three quick rifle rounds earn
the stumble one never buys) and the down-body hit as a LOCALIZED jolt
(`DOWN_KICK` 2, measured ~1.4 m/s limb speed; shove-class impulses still
bowl — pinned). Surfaced along the way: a severed-limb corpse deliberately
never freezes (its debris needs the doll driver), which the honest address
made constant under the corpse suite's `detach: true` — those aims, the
doll/zombie head probes, and dismember's re-baselined to PART-true points.
Pinned by `site/test/struck-part.test.ts`; CONTENT restamped; the goldens
never moved (no locomotion path touched, no new rng).

**UNWATCHED — the probe numbers are measurements, not looks.** The suppression
stumble cadence, the corpse jolt, and geometric-headshot difficulty all want
the live loop, and the ADR 0065 avatar divergence bounds how honest a limb
hit can LOOK on a VRM.

---

**2026-08-27 ( branch `dhin`).** **The gun-feel arc: a weapon declares
its shot, a bullet leaves a mark, a one-shot rings out** — ADRs
[0066](docs/decisions/0066-a-weapon-declares-its-own-shot.md),
[0067](docs/decisions/0067-a-bullet-leaves-a-mark.md),
[0068](docs/decisions/0068-a-one-shot-rings-out.md). Combat-feel Part 1 is
code-complete.

**The seam (0066).** createApp's hardcoded shot block — every gun flashing,
kicking and rumbling identically — is `ViewDef.shot` now: per-weapon flash,
muzzle light, camera kick / FOV punch (or a learnable per-burst `pattern` on
the CAMERA — sim-side would make the crosshair lie, ADR 0019's refusal),
rumble, brass, hole scale, confirm sounds. `WieldSpec.fireAction` puts the
rig's recoil and the remote-shot scanner on the replicated action lane (a
teammate's gun kicks; their reload stops drawing a phantom tracer). Each gun
republishes its deterministic cone every tick and fires with that same value
— the crosshair blooms with the truth. `HudState.dealt` pulses the hitmarker
and a kill-watch confirm off `shotRef`. First person got its missing weapon
inertia (`VM_*` viewmodel sway). The kit owns the mechanism as `ShotState` /
`shotState()` / `recordShot`, and each gun exports `FIRE`/`MAG` whole — the
read a future stats/loadout UI takes.

**The world answers (0067).** The shot ray reports `surface`/`normal`/
`still`: metal sparks, wood chips, concrete grit, glass shards — each with
its own synthesized thud — bullet holes persist on still surfaces (the
skids ring-buffer recipe; pale crazing on glass), brass bounces off a
one-probe floor, muzzles smoke into a haze under sustained fire. Scenery
tags itself by TONE (the palette IS the material); every vehicle chassis is
metal.

**The lane recordings will land in (0068).** One-shot emitters pool 3 nodes
(rapid fire keeps its tails), round-robin `alts` takes, per-fire
`rateJitter`. The zombie swipe cycles three takes; `SFXHit.mp3` wired as the
combat pistol's confirm; a stale PLAN line retired (the horde was never
silent). The recipe for the next twenty guns is
[docs/RECIPES.md](docs/RECIPES.md) § "Add a weapon".

Pinned by `site/test/shot-feedback.test.ts` + `audio.test.ts`; the goldens
moved **zero bytes** throughout; CONTENT restamped.

**MOSTLY NOT YET LOOKED AT ON REAL HARDWARE.** The first live look caught
the muzzle-light pipeline stall (fixed — ADR 0011's dimmer rule: built once,
never visibility-toggled) and confirmed the chord fires; every feel number
is a reasoned first pass for the studio loop. Still open: REAL GUN
RECORDINGS (the single biggest win — assets, not code), viewmodel FOV/depth
scale (the FP wall-clip pair), the ammo-economy design call (no reserve ammo
exists).

---

**2026-08-27 ( branch `dhin`).** **The avatar is a different body** —
[ADR 0065](docs/decisions/0065-the-avatar-is-a-different-body.md).

**Reported:** with prims the wall hang is good; with the VRM the character
hangs too low and is not holding the top of the ledge.

**Not a tuning error — the stock avatar's arms cannot reach the ledge.** The
retarget copies bone ANGLES, never hand positions, so wherever the prim solves
IK to a world point the avatar misses it by its own limb-length error. Measured
after the height fit, against the prim's 0.585 m shoulder→wrist:

| VRM | arm | vs prim | reach above hips | vs the 0.970 m lip |
|---|---|---|---|---|
| prim | 0.585 | — | 1.112 | +142 mm slack |
| **body.vrm** | 0.427 | **−27%** | 0.883 | **−87 mm, arms straight** |
| body-alt | 0.437 | −25% | 0.778 | −192 mm |
| tinyzombie | 0.344 | −41% | 0.714 | −256 mm |

All six shipped VRMs are short in the arm, none by the same fraction as in the
leg — one uniform scale cannot fix both ends.

It is a VECTOR, not a height — the first cut corrected Y only, and what came
back was the other half: *"too far away from the wall, only our fingertips are
touching."* The arm at the grip points 0.62 out and 0.78 up, so body.vrm's
158 mm splits into 123 mm vertical and **99 mm horizontal** (a hand's length).
The third axis, along the ledge, is deliberately left: the two hands' errors
are equal and opposite there, so a shared hip offset cannot move a spread.

`hipOffsetY` already solved this at the FEET, and its own docblock states the
rule: where the pelvis is placed by something other than legs, the leg
correction must sit out. Seated and ragdoll were carved out; **hanging — placed
by the arms — was not**. Now `onLegs` and `onHands` partition on `climbBlend`
(the arms' own eased weight), and `gripLiftY` is MEASURED off the drawn pose
each frame — exact after one frame, because lifting the hips moves the hands
one-for-one. Nothing authored per asset, which is what "any VRM the player
picks" needs.

The last knuckle is a TRIM, not a measurement: aligning wrists still drew the
bent hand inside the face, and no humanoid bone reports where a palm surface is
(a 21-bone rig stops at the wrist). `GRIP_TRIM` aims the loop at `primHand +
trim` — 20 mm along the body's facing, 12 mm up, scaled by height and
`skin.gripFit`. It has to sit in the TARGET: added to the applied lift, the
loop cancels it the next frame. Its direction comes from the body's facing, not
the hand bone — `handL`/`handR` carry opposite quarter-turn bases, so a trim
read off one goes sideways on both.

**Still unhandled, same root cause** (ADR 0065 has the table): the weapon's
SUPPORT hand and two-handed carry (the main hand is fine — the gun is glued to
the avatar's), foot plant during stride/crouch/slopes, the wallrun hand brace,
and ragdoll limbs. Sim reach uses the morph's `armReach`, not the VRM's.

**NOT YET LOOKED AT ON REAL HARDWARE.**

---

**2026-08-27 (branch `dhin`).** **A dropped frame is not a dead loop**
— [ADR 0064](docs/decisions/0064-a-dropped-frame-is-not-a-dead-loop.md).

**Reported:** "when we try to hang the game freezes now."

**The freeze is NOT REPRODUCED, and this does not claim to have fixed it.**
What it fixes is why the report carried no evidence. The frame loop ended with
`requestAnimationFrame(frame)` as its last statement with nothing catching, so
**one throw anywhere in a frame ended the game** — frozen picture, live tab,
stopped sim, one console line nobody was told to look for. A recoverable fault
and a fatal GPU stall drew the same screen.

`guardFrame` moves the reschedule outside the `try`: a frame that throws is a
dropped frame, reported once per distinct fault (message + top stack frame),
never swallowed. So the next occurrence tells us which half it is — console
line present ⇒ a throw, named; console empty and still frozen ⇒ the stall is
below the loop.

**What was searched, and came back clean** — the hang path was driven end to
end with a per-tick watchdog, throw trap and bone-finiteness check:

| | |
|---|---|
| studio `hang + mantle` / `hang shimmy`, engine fixture views | 900 ticks, worst tick 4.8 ms, no NaN |
| the same, with the **shipped content views** (pose-clips, gait-clips) | clean; brace 0.12, legsSolid 223/544 ticks |
| **shipped world**, forced hang on a pole, a solid block and the platform lip | 1200 ticks each, no throw, bones finite, farthest 1.95 m |
| the live game in Chrome, forced hang on the platform lip | 200+ ticks, mantled out clean, no console error |
| `braceStep`, `resolveLip` | bounded; no loop in any file this arc touched |

Two apparent freezes in the browser were **the tab going hidden** (no rAF), not
the bug — every reading here records `document.hidden`.

**Not covered by any of it, and where the freeze most likely lives:** the VRM
avatar retarget and the WebGPU draw. Node loads neither, and Chrome is not
mapped on this compositor, so the frame loop could not be run visibly. The
uncovered SIM regime is the **tuck** brace — `hangTired`/`hangRest` never leave
0 in any test; only the resting brace (0.12) is exercised anywhere.

---

**2026-08-27 (branch `dhin`).** **The arms behind the head, on a pole**
— fifth pass on [ADR 0063](docs/decisions/0063-a-hanging-body-hangs.md).

**Reported with a screenshot:** hanging on a thin beam, both arms thrown up and
back over the head.

**The lip IK overrides the arm bones on every frame it finds an edge, so what
was underneath went unseen.** `HANG_POSE` asked for the hand 433 mm above the
shoulder and **425 mm BEHIND the chest** — against the IK grip's 424 above and
339 in FRONT. Any frame the probe missed drew that. The mantle's own release
pose already carries a comment about this exact shape ("the old -2.75 start was
the arms thrown up behind him bug") — fixed there in passing, left standing
here.

Three causes, and the first two are why a POLE in particular:

- **One probe height.** `driveLedgeCatch` uses three "to cover thin lips
  anywhere in the window"; this used one, 0.15 m under the lip — exactly the
  bottom edge of a thin hold. A rail fell through the gap. Six heights now.
- **The remembered edge was only reused while MANTLING.** During a plain hang a
  miss threw the grip away, though the body is pinned to that lip and it cannot
  have moved. Bounded by reach, or the memory becomes the same bug pointing the
  other way when a shimmy walks the body along the wall.
- **The fallback pose**, now −4.2: measured, not chosen — 429 mm above and
  338 mm in front, against the IK's 424 and 339. The pose the arms fall back to
  is the pose they were reaching for.

Measured by injecting the failure — the probe stops answering mid-hang:

| | `lipHit` | drawn upper arm | hand reach |
|---|---|---|---|
| before | 31/281 frames | −22° | 1.12 m |
| after | **281/281** | **66°** | 1.05 m |

It also fired **once per catch** even on a good wall: the first hanging frame
resolved no lip and drew −43°, a one-frame 109° flick at every grab.

`golden-scenarios`' hang snapshot is re-baselined deliberately (G2) — fourth
decimal on the arm bones at all five sampled ticks.

**Tested where it can be:** `resolveLip` takes its raycast as an argument, so
the pole and the mid-hang miss are tested directly rather than through geometry
no scenario stages — the same split `braceStep` uses. Both were verified to
fail against the old single height and the old mantle-only memory.

**NOT YET LOOKED AT ON REAL HARDWARE.**

---

**2026-08-27 (branch `dhin`).** **The feet look for a hold, and holding
one costs** — fourth pass on
[ADR 0063](docs/decisions/0063-a-hanging-body-hangs.md).

**The brace was already there and had stopped reading.** The rig has posed a
climber-feet tuck since long before any of this; the legs going physical is
what muted it. At the hanging leg tone the doll blends three quarters of the
authored pose away, so the drawn thigh lifted **12°** where the pose asks for
53°. A brace TENSES the legs now — the same "act, then relax" rule the shimmy
uses — measured back to **46°**.

**Two braces, not one, and the difference is the mechanic asked for.** A wall
at knee height is somewhere to STAND: legs nearly straight under the body, it
costs almost nothing and holds indefinitely. Something only up near the lip is
a knees-to-chest TUCK: the whole body working, and a few seconds is all anyone
has. Probed separately — rest first, because a body with somewhere to stand has
no reason to fold up:

| | effort | leg tone | tires? |
|---|---|---|---|
| nothing in reach | 0 | 0.25 | — |
| wall at knee height | 0.12 | ~0.32 | never, and it pays a tuck's debt down |
| only a hold by the lip | 1 | 0.80 | after 2.5 s |

Giving up drops the legs for 3.7 s — longer than the hold, because recovering
costs more than spending — and only then allows another attempt.

**The first cut got this wrong** and the existing tests caught it in one run: a
single brace at full effort killed the dangle on every ordinary wall. "Sort of
like how it currently is" is a requirement, and the restful figure is chosen to
meet it.

**What is tested where, and why it is split.** The RESTFUL branch runs
end-to-end on the studio's scenarios. The strenuous one cannot: a block the
pawn can catch reaches the ground, so it always has a knee-height face, and the
geometry that produces a tuck-only hold is a raised parapet no scenario stages.
Rather than fake it, `braceStep` is pure and exported and the clock is unit
tested — the hold, the release, the rest, and a wall paying the debt down.

**NOT YET LOOKED AT ON REAL HARDWARE, and one thing needs your eyes before the
rest is worth tuning:** I could not reproduce the case as described — on every
geometry I could stage, "no wall in the way" gives a straight hang and the legs
only come up when there IS a wall. The rule is built as stated regardless, but
if what you are seeing is something else, the numbers above are the wrong ones
to be tuning.

---

**2026-08-27 (branch `dhin`).** **The world can stop the hanging legs**
— third pass on [ADR 0063](docs/decisions/0063-a-hanging-body-hangs.md).

**Reported:** "when we jump into a wall that is a solid wall sometimes our legs
will go through it… when there is no wall there to block our legs it makes
sense to swing how it currently does, but if there is something in the way it
looks bad."

**The cause is one line of the doll's own regime.** A STANDING doll is ghosted
— `deriveUpright` gives every part `collidesWith: 0`, because the capsule does
the colliding and, in its own words, "legs never — footwork is the capsule's".
Right for a body standing on its legs. A hanging body's legs do no footwork at
all: the capsule is pinned in the air and they are pure dangle, so nothing
could ever stop them. The swing was free-space physics with the world switched
off.

Measured on the studio's crate, which stands the hang 179 mm off the face —
the mildest case there is:

| drawn leg, deepest past the wall face | before | after |
|---|---|---|
| zombie swipe (48 N·s) | −43 mm | **0** |
| a 200 N·s hit | worse | **0** |

**`HANG_COLLIDERS` is the exact complement of `STAGGER_COLLIDERS`** — legs
only, where the stagger takes the upper body only. Requested per tick through
`DollState.legsSolid` and CONSUMED by `driveDoll` (the `hibernate`/`quiet`
shape), so a move cannot leave a body's legs solid behind it. `PAWN_FILTER`
rather than `DOLL_STAGGER_FILTER`: the WORLD may stop these legs, other bodies
may not — a player hanging over a crowd should not have their dangle shoved by
the horde, and a zombie should not climb a wall by walking into a boot.

**Stopped, not stiffened:** the free hang measures exactly as before and passes
the same per-frame smoothness bound, so a contact that chattered would fail it.

**NOT YET LOOKED AT ON REAL HARDWARE**, and three things are still open by
measurement rather than by opinion: the CATCH still puts an arm bone 149 mm
past the face for ~10 bone-frames (pre-existing, the grab's IK); a still hang
has no shoulder shrug, which is the most characteristic thing about hanging off
your hands; and the legs now REST on geometry rather than bracing against it,
because the climber-feet brace is authored and the legs are three-quarters
physics.

---

**2026-08-27 (branch `dhin`).** **The hang, second pass** — the
follow-up on [ADR 0063](docs/decisions/0063-a-hanging-body-hangs.md), including
that ADR's own regression.

**A HIT PUT THE ARMS THROUGH THE WALL, and it was mine.** `Keep.DOLL` lets a
hang's tone lanes reach the blend, and `dollImpact` drops the struck region's
lane on any hit — a zombie swipe took the SPINE to 0.09. The drawn chest
followed it toward a physical torso swinging on the end of a pin, and the arm
chain, whose bones are positioned by their parent (ADR 0061), went with it:
**the drawn hand reached 246 mm inside the crate it was gripping.** Isolated by
removing `Keep.DOLL` and watching it go to zero.

The fix is a statement about what a hanging body IS: it carries its whole
weight through two hands, a pair of arms and a braced torso, and that chain is
exactly the part that does NOT go slack when something hits you — if it did you
would not be hanging. The move PINS the arm and spine lanes at 1 rather than
leaving them alone; only the legs stay free. The head is left free too — a
leaf, nothing hangs off it, and the flinch there is worth keeping.

**And it had to be published on the same tick.** `driveDoll` runs first in the
pawn's tick and had already sent whatever `onHit` left behind, so pinning alone
still left one frame saying the grip was slack — worth 124 mm of the 246,
because the rig eases a tone change at 0.43 of the gap per frame and the arm it
eases toward is dangling. `driveHang` re-publishes the corrected word itself.
**246 mm → 0.**

**THE LEGS SCISSORED, and only while travelling.** A still hang was already
right: hips splay −3°…−1°, feet 229–268 mm apart against hips 190 apart. The
SHIMMY was what came loose — the body translates and the slack legs pendulum
after it unopposed, ranging from **86 mm (crossed) to 533 mm (spread)**. So the
legs TENSE to move and relax to hang, which is what a climber does: foot gap
**195–346 mm** while traversing, and the still hang's dangle untouched. 0.45
was tried and rejected — an 11 mm range is a mannequin.

**THE TORSO TWISTS toward the reaching hand**, on the hand cycle rather than
the traverse, and it does real work as well as reading: the arm IK solves each
hand from the shoulder it hangs off, so twisting the chest carries the reaching
shoulder toward the next hold and the arm extends less to get there.

**Measured and NOT fixed:** the CATCH puts an arm bone 149 mm past the wall
face for ~10 bone-frames as the hands snap onto the lip. Identical before and
after everything here — a pre-existing property of the grab's IK, not of the
hang, and left alone rather than papered over.

**NOT YET LOOKED AT ON REAL HARDWARE.** Whether the tensed traverse still
reads as loose, whether the twist is enough to sell hand-over-hand, and how
much of the upper body still wants work are open.

---

**2026-08-27 (branch `dhin`).** **A hanging body hangs**
([ADR 0063](docs/decisions/0063-a-hanging-body-hangs.md)) — the wall hang's
legs are gravity's now, and the traverse is hand over hand.

**Measured first, on the studio's own `hang shimmy` scenario:** every tone lane
read **1.00** while hanging — legs, arms, spine — which means "the rig owns
this bone entirely". So the sim was actively muscling the legs into the
standing drive pose while the capsule dangled, the renderer was gating the doll
blend off wholesale for any move that owns the body, and every drawn bone came
from one static table plus a 2.9° sine. Travelling 2.38 m of ledge, the drawn
foot moved **88 mm in x, 5 in y, 1 in z** relative to the body — all of it that
same sine, identical to standing still. A statue on rails.

**The legs are the doll's.** The sim drops the LEG lanes to 0.25 while the hang
is live, capped the way every regime caps a lane (`doll.ts` recovers each
toward 1 each tick, so a cap re-applied holds and simply stops holding when the
hang ends). The renderer stops overriding it: the hang module declares a new
**`Keep.DOLL`** and the driver reads the flag rather than the state's name —
`moves.test.ts` failed the first cut for naming `AnimState.HANG`, which is
exactly what ADR 0005 exists to prevent.

**No per-lane switch was needed, and that is the good part:** the sim decides
which parts are physical by what it does to the TONE, and a lane left at 1 has
a blend weight of exactly 0. The arms stay IK'd to the real lip for free. The
mantle takes its legs straight back on the tick it starts, because its beats
are shorter than the recovery ramp.

| drawn foot, relative to the body | before | after |
|---|---|---|
| while shimmying 2.38 m | 88 / 5 / 1 mm | **419 / 66 / 225 mm** |
| per-frame step / jerk | — | 11.9 mm / 1.9 mm |

A pendulum, not a solver fight — and the swing as the body traverses is
secondary motion nobody authored.

**The shimmy is DERIVED.** `driveHang` publishes no flags and `AnimFlags` has
no bit left (ADR 0040 spent the last one) — but the body's POSITION streams to
every replica, and a shimmy is exactly a body moving along a wall. Same
argument ADR 0040 makes for the corpse dissolve. It gets a noise floor
(0.1 m/s): without one the catch's sub-millimetre settle leaked into the pose
and moved a golden digest, which is "nothing changed but the bytes did".

**The hands take turns**, phased on DISTANCE — the hands advance because the
body did, so they cannot skate. Each hand's life relative to the body is a
sawtooth: planted, it slides back as the body passes; in flight (36 % of a
cycle, so both are set most of the time) it swings to the next hold, lifting
clear and opening its fingers.

**The reach amplitude is DERIVED, not tuned**, and that is what kills the
skating: a planted hand must be still in the WORLD, which fixes the amplitude
at `STRIDE · (1 − FLIGHT) / 2` and nothing else. Measured mid-traverse with the
body doing 21.7 mm/frame, the drawn hand's world speed is a **median
4.1 mm/frame, planted on 58 % of frames** against the cycle's own 64 %. The
first cut had the reach as a free 0.9 multiplied by `inst.body.radius` — which
is a FACTOR, not a length — so it was ±0.9 m and the hand crossed 513 mm in a
frame.

**The torso leans** ±8° into the traverse, on the spine (tone 1, so the rig
owns it outright), head leading, hips trailing.

**The conscious casualty:** `golden-parity` compares the shipped pawn against a
frozen fixture that has no doll and cannot dangle, so the two hang scenarios
diverge on purpose. Re-scoped, not loosened — which is what that file's own
header prescribes. Sixteen scenarios still compare, and `site/test/hang.test.ts`
pins the new behaviour directly. `golden-scenarios` is untouched and
byte-identical.

**NOT YET LOOKED AT ON REAL HARDWARE.** Every number here is geometry. Whether
the dangle reads as weight or as noodle legs, whether 0.25 is the right amount
of muscle, whether a 0.62 m hand stride looks like the reach a hand makes, and
whether ±8° of lean is too much are all feel questions — and the studio's
`hang shimmy` scenario is where they get answered.

---

**2026-08-27 (branch `dhin`).** **The snare wears a posture**
([ADR 0062](docs/decisions/0062-the-snare-wears-a-posture.md)) — and the game
opens at the shoulder now, which is what makes it worth having.

**The camera started inside your own head.** The orbit's field opens at
distance 0; it had been fixed for handhelds (no wheel, no `Z`, no pad — a
state a phone could not leave) and left alone on desktop as "one scroll leaves
it". This is a game about a body — the ragdoll, the get-up, the flinch, the
dismemberment and the whole standing-doll blend are only visible from outside
your head — so SHOULDER (3.2 m) is the opening framing on every device now.
Three lines: the `isHandheld` early-return goes and the ring index it already
seeded for phones seeds for everyone.

**A zombie swipe snares you for 89 ticks (1.48 s) at 0.55× with no sprint**,
and nothing said so past its first third:

| | drawn eye displacement |
|---|---|
| peak (t+6) | **137 mm** |
| t+20 | 36 mm |
| t+50 | 13 mm |
| t+60 → t+89 | 8–11 mm — the 5.9 mm standing wander |

Every existing signal — the aim punch, the rumble, the HUD octant pulse, the
0.45 s vignette — is an IMPACT signal. Two findings behind that: **the body was
already labouring on exactly the right clock** (the sim ramps spine tone
0.06 → 1.00 across precisely this window, reaching 1 the tick the stagger
ends), and **nobody could see it**, because of the camera above.

**`VRM|Tired`, baked and wired as a POSTURE.** A window cannot be covered by a
one-shot — it plays and ends — so it rides the pose-clip lane on
`PoseClipCtx.stagger`, a new eased 0..1 off `AnimFlags.STAGGER` (which the pawn
has published for the whole stumble since R3, for this exact reason). That is
`crouch`'s argument verbatim: the flag is replicated intent, the ease is the
renderer's, content can derive neither.

The clip earns its 23 KB on measurement: against the neutral `idleLoop` it
carries **17° more spine pitch and 14° more head drop**, held flat across its
1.67 s while it breathes ±1.4°. And it **closes its own loop to 0.1°** —
tighter than `idleLoop`'s 0.2–0.4° — so it is sampled on the wall clock, can be
entered and left at any phase with no seam, and needs no clock of its own.

**Spine and head only.** The legs are carrying the slowed locomotion, which is
the mechanic itself; the arms are holding a weapon. The torso fold DOES move
the drawn gun with it (a weapon seats in the chest frame, ADR 0024) and that is
wanted — a heavy weapon is the first-person half of the signal.

**The transitions are the asymmetry**: in over 0.13 s, inside the window where
the impact's own flinch is still landing so the two read as one event; out over
0.37 s, trailing the tick the legs get their speed back so the body straightens
rather than snapping upright.

**The two halves hand over.** Measured against an unhurt body running the same
gait, extra fold in the drawn back line: −5.3° at t0 (physics owns the torso
and the impulse snaps it BACKWARD — that is the hit), crossing zero at t≈22,
then 3.2° at t40, 6.1° at t60, 10.0° at t80, 11.8° at t90, back to 2.2° by
t110. The authored fold takes over exactly where the eye signal died.

**Known and accepted:** the fold peaks at the release rather than mid-window,
because what is visible is `clipWeight × tone` and the tone gating it is the
same tone recovering. Engineering around it means the sim publishing a
remaining-fraction — a wire field for a shape the ease-out already reads as
effort → recovery.

**NOT YET LOOKED AT ON REAL HARDWARE.** `TIRED_AUTHORITY` 0.55 gives ~12° of
peak fold; whether that is the right depth, whether the straighten-up tracks
the speed return closely enough, and whether a torso fold is welcome while
aiming down sights are all feel questions. `VRM|TiredHunched` is a one-line
swap if the pass prefers it.

---

**2026-08-27 (branch `dhin`).** **The drawn body is one body**
([ADR 0061](docs/decisions/0061-the-drawn-body-is-one-body.md)). Reported as
"the zombies' arms seem connected weird… a little disconnect on the arms with
the prim model on, and the animation is jerky when they flail" — two defects
that turned out to share a frame.

**A per-bone world lerp cannot hold a chain.** The standing-doll blend
(ADR 0006) lerped each bone's whole world transform toward its own part
independently, so a child started attached to its blended parent and was then
pulled `f` of the way to wherever its own part was. The gap opens as roughly
`f·(1 − f)` times however far the rig's pose and the doll's disagree — and the
middle of that range is where a zombie LIVES: `SLACK_ARMS` 0.55 parks a
shambling zombie's arms at f = 0.4 permanently, with the sim holding them out
in front while the rig draws a walk swinging them at the sides.

**Measured on an ordinary shambling zombie** (330 mm upper arm, 250 mm
forearm):

| | before | after |
|---|---|---|
| shoulder gap | mean 38.1 mm, max 143.7 | **0.0** |
| elbow gap | mean 62.6 mm, max 235.3 | **0.0** |
| elbow gap, staggering | mean 27.1 mm, max 93.7 | **0.0** |
| worst 1-frame drawn hand step | **580 mm** | 94 mm |
| mean drawn hand jerk | 13.3 mm | 5.8 mm |

**Only the rotation blends now**; position comes from the parent bone, so the
chain is continuous at every weight — and so are the untracked bones (shoulder
caps, hands, fingers) that ride it through FK. Three cases still take the
part's own position, and all three are the sim saying physics owns the bone
outright: the root of the chain, a RAGDOLL (left bit-for-bit — positioning a
tumble off the skeleton put an avatar foot 59 mm under the floor), and a limb
CUT OFF, whose lane `SEVER_LANE` already pins at 0 for exactly this reason. A
distance threshold was tried for that last case and **killed on its own
numbers**: at 0.35 m it fired 327 times on an INTACT body over 600 ticks.

**The jerk was the slack caps snapping back.** A windup lifts the arm caps so
the gather has a firm arm; the tick the strike released they reapplied as a
hard `min` — tone 1.0 → 0.55 on one frame, which the rig took instantly. The
drawn hand moved **580 mm while its own physics forearm moved 27 mm**, on every
swipe of every zombie, and it opened the elbow gap from 1 mm to 140 mm on that
same frame. The sim ramps it now (`RELAX_EASE`, 20 ticks), the same shape as
the hibernation-wake ease directly above it.

**And the tone ease stopped being asymmetric.** Taking a dip instantly was
right while the blend moved POSITIONS — a weight step largely cancelled itself.
With position coming from the skeleton it turns entirely into rotation times a
lever arm: the same hit measured 614 mm. One rate both ways reads
318 → 186 → 117 → 40 mm, a decaying burst at the same peak the old blend
produced. The one exception is a body that has just become a RAGDOLL, which is
not flinching — it is being handed to physics wholesale.

**Nothing caught any of it because the goldens sample full-tone poses**, where
the blend is weighted 0 and never runs — which its own comment states as a
feature. The whole blended range was untested. `site/test/doll-blend.test.ts`
asserts the invariant rather than a snapshot: every bone's drawn origin IS its
parent's transform of its own pivot, every frame, at every weight a hunt
reaches. It fails at 210 mm against the old code, and at 281 mm without the
release ease.

**NOT YET LOOKED AT ON REAL HARDWARE.** The numbers are geometry, not feel:
whether the shamble now reads as one body, and whether the softened hit dip
still lands as a flinch, are both live questions.

---

**2026-08-27 (branch `dhin`).** **A corpse leaves the solver**
([ADR 0060](docs/decisions/0060-a-corpse-leaves-the-solver.md)). The report was
a feel one — "the zombies fade away too fast, we want bodies to pile up" — and
the answer was not a fade curve.

**A settled corpse was the most expensive body in the game: 210–292 µs/tick,
against a live crusher's 31–60 and a hibernating zombie's ~19.** 120 corpses
read 31 ms/tick, twice the whole budget, from bodies doing nothing. Probed:
**0 of 560 corpse parts were asleep** — a 13-part jointed ragdoll rings below
Rapier's sleep threshold forever (ADR 0048's trailer lattice again), `mode 1`
blocks the hibernate grant, and the dead branch returns before the phantom
decision, so a corpse was the one body in the world no LOD could reach. The
1.5 s linger was not a framing choice; it was the only thing keeping that off
the frame. **Nothing had ever measured it** — `driving` is the only bench scene
that makes ragdolls and it reports `rag: 0`.

**Hand-sleeping does not rescue it.** Re-asserting the sleep every 10 or 30
ticks measured no better than not sleeping at all; only a re-sleep on EVERY
tick held the parts down, and that still cost 104 µs in wasm writes. A corpse
has to leave the solver, not be quieted inside it.

**Four tiers now** (`content/creatures/corpse.ts`): falling → **solid** (3 s
dynamic, so the next body lands ON it — this is what makes a pile) → **frozen**
(phantom, ADR 0047, pose locked where it settled) → **retiring** (dissolve,
then despawn, farthest first). `CORPSE_LINGER` **90 → 2700 ticks (1.5 s → 45
s)**, `CORPSE_CAP` 150.

| N corpses | before | after (frozen) |
|---|---|---|
| 40 | 7.48 ms | **0.23–0.26** |
| 120 | 23.57 | **0.34–0.35** |
| 300 | 59.36 | **0.39–0.44** (150 held by the cap) |

**1.3–3.7 µs per frozen corpse — cheaper than a hibernating live zombie**, and
60–200× cheaper than what it replaced. Measured with a new seventh bench scene
(`HORDE_SCENE=corpses`); `crush`, `rest` and `driving` are unchanged
same-machine and inside their own run-to-run spread (crush-240 6.51 → 6.28,
rest-800 7.72 → 7.28, driving-200 5.05–6.05 against a baseline 5.21–5.33) —
none of them enters the corpse tiers, all three report `rag: 0`.

**What the cheap tier does NOT cost.** A frozen corpse is still shot — `onHit`
already promotes a phantom, and clearing the freeze latch beside it hands the
body back to the doll driver, so the shove lands on a real ragdoll which
re-settles and re-freezes. It is still bowled by a runaway truck — the
heavy-index promote is ADR 0047's own rule, run here on a 4-tick stride.
Neither is new machinery; neither had ever been reachable from the dead branch.

**Three things were correct at 1.5 s and wrong at 45**, and none of them was in
the corpse code:

- **The Director counted corpses as alive** (`waveAlive` is an entity count),
  so 150 bodies against a target of 30 would have shut the population cap and
  frozen the wave counter at 1 over a plaza full of corpses. It reads the
  corpse ledger now; the sector census skips them too.
- **The crowd tier dropped every corpse to prims** — its gate was `gone > 0`,
  which goes true the tick a body LANDS. A 45 s pile would have been prim
  boxes. The gate is `rig.isFading` now: the fade driver is the only thing that
  can answer "is it dissolving", and the pass that already calls it records it.
- **Corpses outranked the living for the 32 hero avatar slots** on distance
  alone. Penalised, not excluded, so a quiet field still dresses its dead.

**Eviction moves the CLOCK, not the linger** — one corpse a tick, the farthest
one, its `gone` set forward to the start of the fade. So there is still exactly
one `CORPSE_LINGER` for the sim and the view to read, and **nothing ever pops**:
`corpse.test.ts` walks 154 bodies over a full drain and asserts no corpse ever
left the world without dissolving first.

**NOT YET LOOKED AT ON REAL HARDWARE.** Every number here is headless node
(browser ≈ 0.6×). Whether 45 s of bodies READS as a pile, whether the 3 s
stacking window is long enough for the piles a player actually makes, and
whether the far-first eviction is as invisible as it should be, are all
feel questions that a test cannot answer — the tuning pass is owed.

---

**2026-08-26 (branch `dhin`).** **The sight line is the contact point**
([ADR 0059](docs/decisions/0059-the-sight-line-is-the-contact-point.md)) — the
other half of ADR 0024, plus the three things that came out of looking for it.

**A pistol was held above the eye.** ADR 0024 fixed weapons that SEAT on the
body; a pistol seats on nothing, so it stayed pinned to the rigid capsule while
the eye it is supposed to sit under rides the drawn head. Measured, aimed
barrel against the shooting eye: **4.8 cm above standing, 14.8 walking, 23.6
crouch-walking** — a gun above the head of a character looking down it, and an
18.8 cm swing between stances a player switches between constantly. The
per-stance ceilings never caught it because each is satisfied by a gun in a
DIFFERENT place; there was no assertion that the stances agreed.

`WieldMount.follow` moves an unseated weapon by a fraction of the offset
between the drawn body and where the same body would be unanimated. SPLIT —
height from the head (which carries the eye; a chest-only follow still swung
9.8 cm between a still crouch and a crouch-walk) and reach from the chest
(following the head's forward pitch put the gun 61.5 cm out, past the arm's
own 58). BOUNDED at 8 cm, because the drawn gun and the sim pin may part
company but the BULLET still leaves the sim muzzle, and uncapped it reached
21 cm. Result: **2.9 below the eye standing, 0.3 below walking, 4.6 below
crouched, 1.8 above crouch-walking — under 5 cm of spread, from 18.8.**

**The two hands were one mass.** 9.5 cm apart against the rifle's 18, on a body
whose hands are 8.5 cm boxes. Now 13.2–14.5, by sitting the support hand down
and LEFT of the grip — the first attempt moved it down and *forward*, which
widened the gap and pushed the off arm to 0.98 of its length, locked straight,
which is exactly the defect `pistol-hold.test.ts` exists to prevent. The
arm-reach spread actually improved on the shipped numbers too: ~0.10 from ~0.18.

**An armed walk splayed, and it was not an animation bug.** There was no
aim-down-sights movement penalty at all — the pawn walked its full 4.9 m/s with
a rifle shouldered, and at that pace the gait's 1.5 m stride splays the legs
nearly straight under an upper body the mount is holding still. No amount of
animation fixes a body moving faster than the pose it is in.
`PawnTuning.AIM_SPEED_MULT` is 0.55; read one tick stale, because speed is
chosen at the top of the tick and `runWield` owns the aim rule near the bottom.

**Hip fire had no body.** `aimStanceOverlay` keys on `aimBlend`, which is 0 by
definition when the trigger is down and the sights are up — so the point-shoot
was a weapon at the waist under a torso doing nothing. `WieldSpec.pointFlag` +
`pointStanceOverlay`: the chest leans into the weapon, the head drops over the
barrel, a small blade squares the shoulders — a third of the aimed stance in
every term, which is the difference between shooting from the hip and shooting
properly. Replicated, on ADR 0058's flag seam.

**And the studio could not draw the third gun.** `combat-pistol` had never been
staged; adding a scenario found out why. `packages/stage` never built a
`ModelSync`, so a `ViewDef.model` weapon drew as its raw collider box — a flat
black slab where a pistol should be. `StageOpts.models` is opt-in exactly as
`avatars` is (the goldens read the same builder). **Second time this week that
a thing nobody had looked at turned out to be a thing the tool could not
show**; the first was the reload beat that held a semi-auto's trigger down.

**Owed to eyes:** stills again, in a real browser — the rifle's aim-walk before
and after the ADS change, its crouch-aim, hip fire standing and walking, the
deagle aimed, and the combat pistol finally drawing as a pistol. **Nothing in
motion, nothing feel-tested.** The three that most need it: whether 0.55 is the
right ADS speed to PLAY at (it is a gameplay change, not only a look), whether
the point-shoot's forward lean is too much at speed, and the rifle's crouch
stance, whose legs read as a lunge rather than a crouch — unchanged by this
pass and possibly not weapon-specific at all.

CONTENT re-stamped (`23f39cab55030097`). No golden re-baseline — `wield + fire`
aims standing, so the ADS multiplier does not touch it. `npm test` 755 passed /
15 skipped in the site suite, typecheck and check green by exit code.

---

**2026-08-26 (branch `dhin`).** **A reload is the window a clip fits
through** ([ADR 0058](docs/decisions/0058-a-reload-is-the-window-a-clip-fits-through.md)).

A pawn holding a gun had **no authored animation at all** — the pawn's clip
policy opens every entry point with `if (1 - c.wield <= 0.01) return`, and that
was correct: a held weapon is seated in the CHEST frame, so an authored torso
swings the gun (measured, 0.086 m of eye-off-sight against an 0.08 budget). The
trap is thinking the fix is turning some of it back on. For a near pawn the foot
IK owns the legs outright, so a clip can only contribute torso, arms and head —
and while a weapon is up, the mount owns the torso, the wield IK owns both arms
and the aim owns the head. **There is no bone left to give.**

The question with an answer is *when do those owners let go*, and they all let go
at once during a reload: the mount comes down, the support hand must be released
to fetch a magazine, the weapon cannot fire, and the ballistics never cared
(`fireShot` is aim-true — ADR 0014). So the reload gets the off arm and the head.

**What that bought.** `VRM|PistolReload` is baked (17 of 116 now) and drives the
pawn's off arm and head. Measured on the drawn rig through the rifle's reload:
the off hand leaves the weapon, drops **0.28 m** to the belt — hand separation
0.18 → **0.66 m** — works, and comes back, with the head swinging **34°** onto
the job and off it. The lead arm is never taken from the clip: it stays IK'd to
the weapon, which is what lets ONE pistol-authored clip dress a rifle's reload
too. All three weapons' reload pins moved from thigh height to chest height,
which is where the clip says a weapon hand actually goes.

**The bank has no long gun, and none can be sourced — so the clips that could
not be played were measured, and the numbers shipped instead of the tables.**
`VRM|PistolShoot`, retargeted: the firing elbow gives **0.32 rad** where
`RECOIL_ELBOW` gave 0.18; the SUPPORT elbow gives 0.28 where we moved it not at
all; both upper arms roll in; the chest moves a measured **zero**; and the
recovery passes THROUGH rest into a 26% undershoot before settling. That curve
is `RECOIL_ENV` now, with the head on its own slower one — a head nods after a
shot rather than recoiling with it. A clip could not have served here anyway: a
full-auto rifle re-triggers every six ticks and a restarted clip never leaves
its first frames.

**The guns move.** `RigDef.partMotion` is a translation-only driver inside the
STATIC draw branch: the deagle's slide assembly cycles 3.2 cm per shot, the
rifle's bolt 5 cm, and both magazines leave their wells on a reload. Not
`pose: 'custom'`, which `weapon-hold.md` proposed and which would have broken
ADR 0014 — custom rigs pose in the first draw pass and the hand-glue lives in
the second, so the gun would have cycled beautifully while floating off the palm.

**And the raise settles.** `mountBlend` was an exponential ease, which arrives
and stops. It is a damped spring now: ~5.7% past the seat at 0.25 s, back inside
half a percent by 0.52. Worth recording because the first version measured 0.2%
— the spring has to stay engaged while its VELOCITY is positive, not merely
while the target exceeds the weight, or it hands over on the frame it crosses
the seat.

**Two seams for two facts the renderer could not see.** `WieldSpec.reloadFlag`
names the bit of a weapon's own animFlags that means "reloading" — the rig was
reading holder-only script state, which is why a teammate's reload used to leave
their gun welded to the shoulder. `PoseClipCtx.reload`/`reloadT` carry the eased
weight and the envelope to content, which cannot derive either (a sim script may
not read another entity's anim lanes at all — they land at wire-arrival ticks).

**The scenarios were lying.** `deagle hold`'s last beat is labelled *"aimed fire
→ dry → reload"* and held `AIM|GRAB` for sixty ticks — on a SEMI-AUTO, where one
press is one round. Swept live: mag 7 → 6 at tick 802 and nothing after. So the
reload pose, shipped and tested since ADR 0031, **had never once played in the
tool built for looking at poses**. It pulses the trigger now and runs dry;
`rifle hold` gained a reload beat of its own; both run to 1100 ticks.

**Owed to eyes:** everything above was watched as STILLS in the studio — the
rifle's reload at four angles, the deagle's at one, the slide back mid-shot, and
the shouldered pose confirmed unchanged. **Nothing was watched in MOTION and
nothing was feel-tested.** The two that most need it: whether the head's 34°
swing reads as a glance or a flinch at speed, and whether the deagle's recoil
now over-kicks with the sim's own 0.5 rad pin on top of a doubled elbow absorb.

CONTENT re-stamped (`96697fa0e154e5a0` — the clip table and three weapon defs
are sim domain). `golden-scenarios > wield + fire` **deliberately re-baselined**
under G2; every other golden is byte-identical, which is the confinement that
matters. `npm test` 751 passed / 15 skipped in the site suite (11 of them new,
`site/test/gun-anim.test.ts`), typecheck and check green by exit code.

---

**2026-08-26 (branch `dhin`).** **A thing lives in a category, and
the studio reads the tree**
([ADR 0057](docs/decisions/0057-a-thing-lives-in-a-category-and-the-studio-reads-the-tree.md)).

A review of the tree after the world tool landed found `content/` carrying two
shapes for one thing: twelve entity folders inside a category, seven at the
root — and six of those seven were the same kind of thing, buildings.

That was not untidiness. **P3 says shared code lives in a category `kit.ts`
beside the folders, and there was no category, so there was nowhere to put
it.** P1 stops the buildings importing each other, so what they shared got
re-typed: the fixed-prim factory in SIX files, and NINE colour literals across
five — including the safety yellow `0xd7b23a` in all five, which is the colour
that means *you can grab this*.

`content/scenery/` now holds the six with a `kit.ts`. Six prim factories → one;
nine duplicated literals → **zero**; 62 net lines gone. A building's own wall,
cladding and roof stay in its own file, because that is what tells the
warehouse from the office.

**Provably pure.** Every part of all six defs was fingerprinted before and
after — name, geometry, position, rotation, colour, friction, 45 KB of it — and
the dumps are byte-identical. 736 tests green with no test edited.

`pawn/` stays at the root and that is not the exception it looks like: it is
the PLAYER rather than one of a kind, and `pawn/view.ts` already says copying
that folder brings the character with it. The rule is now "in a category,
unless it is a deliberate root singular", and the count is pinned at one.

**The studio stopped keeping its own copy of the same fact.** The model bench
grouped its subject list with a regex over def names —
`/rifle|deagle|pistol/ ? 'Weapons' : …` — a hand-kept restatement of the
directory layout that dropped anything new into `Props` in silence; the world
tool grouped by something else again. `studio/shared/catalog.ts` globs
`content/**/entity.ts` and reads the category off the PATH, the name off the
MANIFEST, joined by IDENTITY (a folder name is not a def name —
`creatures/superzombie/` registers as `zombie-super`). Both tools group from
that one source, and a category invented tomorrow appears without a studio
edit.

**And the gate the add-a-thing recipe never had.** Its four steps: make the
folder, register it, re-stamp, go green. Three had enforcers; **registration
had none** — write `content/foo/entity.ts`, forget the manifest line, and all
three gates stayed green while the def simply did not exist.
`site/test/registered.test.ts` closes it, matched by identity so a renamed
folder keeps working. Verified by planting an unregistered folder: it names it.

**Recorded, not fixed:** `TONE.steel` and `TONE.steelDark` are two names for
one role (`0x64707c` on three buildings, `0x5c6670` on two, both called `STEEL`
in their own files). That reads as drift, but collapsing them is a visible
change to three buildings and wants eyes (C2/C3). PLAN carries it.

Three gates green by exit code (**740 tests**), build clean.

One thing the pass fixed along the way: the plan view flattened `scene.fog`
but a MIST graphics tier overrides that with a `scene.fogNode`, so at `gfx=3`
the whole-map view was a white sheet with the buildings barely in it. The node
is lifted while the plan is up and put back on leaving — and `G` now restores
the pitch it took, so the toggle is a round trip.

**Eyes owed:** unchanged from below. The plaza has been looked at since the
scenery move (plan view, `gfx=3`, everything where it was), which the
fingerprint already made a formality.

---

**2026-08-26 (branch `dhin`).** **The map is a table, and the studio
edits it** ([ADR 0056](docs/decisions/0056-the-map-is-a-table-the-studio-edits.md)).

The ask was a world editor. What the research found first was that **the map's
coordinates had no single home.** The warehouse's footprint
`x ∈ (−22, 22), z ∈ (−62, −22)` was hand-typed in **five files** — two of them
sim: `content/creatures/director/entity.ts` and `content/modes/sandbox.ts` —
plus the office's box in three and the car park's in two. The director's own
comment said so (*"duplicated from world.ts + the entity plans on purpose"*)
and was RIGHT at the time: P1 forbids an entity folder reaching into a sibling,
and while the world was a *function* there was nothing to reach for. The
consequence only shows when you build an editor: drag the warehouse ten metres
and nothing goes red, while the director starts spawning inside it.

So the change is two halves that need each other.

**`content/world/layout.ts` — the map as data.** Twenty-two placements,
`{ def, pos, yaw?, params?, exclude?, note? }`, one per line, and `world.ts` is
a loop over it. `exclude` is a closed shell's no-spawn box RELATIVE to its
`pos`, so it moves with the building; `closedShells()` derives the world-space
boxes and `world.ts` hands them to `seedMode` → the mode → the Director as a
**spawn param**. Every folder stays copy-portable: the director never learns
where the warehouse is, it is told where not to spawn. Two of the five copies
die; the three in tests stay, because a test that derives its expectation from
the code under test asserts nothing.

Two properties were comments and are now enforcers (`site/test/layout.test.ts`):
**order** (two suites take the first match by def name, so the opening guns
precede the loot copies) and **one placement per line** (a file-format
contract, and what lets the write-back replace lines by index without a
TypeScript parser).

**`/studio/world/` — the fourth tool.** It boots the game's own `bootstrap`,
not a copy. Time does not advance, so what you see is the world AS SPAWNED —
the guns visibly hover the 30 cm they are staged above the deck, which is what
the table says and what keeps the gizmo and the mesh in the same place. Editing
is despawn-and-respawn: no `move` op invented, and **the side effect is the
point** — `FlowField.raster` is keyed on `entitiesRev`, so the nav grid
re-derives the instant you let go of a drag. Verified live: moving the
warehouse 26 m took blocked cells 1179 → 1149 and the exclusion box to
`[4, 48]`, i.e. `26 ± 22`, with the building.

Six overlays that all existed and could never be drawn together: the flow
raster, the colliders (`showGhosted`), the closed shells, a mode's seed rings,
the selection and the handle.

**Three calls that will read as surprising, all measured:**

- **It wears the WORLD's light, not `studioEnvironment()`.** The neutral sweep
  exists to judge a silhouette; this tool's subject is the world. So it **pins
  the mood and the time** and opens at **Noon** (the game's live cycle changes the light under you, and a night
  plan view is close to a black rectangle — `?tod=0.12` from 140 m up is
  outlines and nothing else) and the **plan view flattens the fog** (562 m at
  noon, 150 m at night — correct for a player at eye height, and the reason a
  whole-map view came out as grey ghosts). It cannot flatten a `fogNode`, so a
  MIST tier keeps its haze and the readout says so.
- **The gizmo is monochrome.** `TransformControls` is in the tree and refused:
  RGB axes would put a second colour language on the thing your eye is locked
  to, and `--threat` would stop being the only chroma in frame. Ink tiers plus
  a letter cap. The one chroma left is `FlowDebug`'s own red, reused rather
  than reskinned so the editor shows byte-for-byte what `?flowdebug` shows.
- **The studio writes to `content/`.** `POST /__studio/layout`, a vite plugin
  marked `apply: 'serve'`, one path. It carries a PLAN (replace/append/remove
  by index + the entry `count` it believes), never source text — so the
  author's constants and comments survive (**verified: a one-building move is a
  one-line diff**) and a stale tab is refused by name. It then shells out to
  the real `npm run check` and reports what it printed, because importing
  `check/main.ts` would `process.exit` the dev server and a second stamp
  implementation is the drift the stamp exists to prevent.

`Orbit` gained pan, a plan view (a 24° lens, distance-compensated so the toggle
changes the projection and nothing else) and `frame()` — all opt-in, so the
three older tools are untouched. `sandbox.ts` exports `R_IN`, `PACK_SPREAD`,
`DENSITY_REF` and `fieldRadius` so the seed overlay draws the field the mode
places rather than a picture of a number.

**What the tool found on its first run, and did not fix.** The exclusion boxes
were transcribed byte-for-byte so the refactor moved no body — then measured
against the real geometry. The office's covers its shell with ~0.8 m of margin
all round. **The warehouse's misses 1.70 m of the plaza-facing end** (box stops
at z −22, the building reaches −20.30) while over-reaching 6.85 m of open
ground behind itself. A spawn roll in that strip puts a body against the north
face. Widening it moves where the horde arrives, which is a feel change that
wants eyes rather than a refactor's side effect (C2), so `layout.test.ts` pins
the overhang as non-growing and PLAN carries the fix.

Three gates green by exit code (**736 tests**), `npm run build` emits no
`studio/`, and `studio-theme.test.ts` confirms no colour literal leaked into
the new tool.

**A review pass then found the one that would have hurt.** `rebuild()` seeded
its working table from the FILE, so toggling the population preview or nudging
the body count — both "let me look at this" gestures — silently reverted every
unsaved edit, with nothing in the change list to say it had happened. Edits are
carried across a rebuild now, entry by entry so only what differs re-spawns.

The same pass found the write-back diffing by INDEX, which made a deletion
re-describe everything after it: removing the sixth of twenty-two placements
reported seventeen changes and would have rewritten seventeen file lines —
flattening arithmetic and notes on entries nobody touched — to express one
removal. The stage tracks which FILE LINE each entry came from now; that
deletion is one line. Verified on the real file: a move, an add and a delete in
one save produce a three-line diff.

It also turned up the DRY failure that mattered most: `layers.ts` was computing
`pos + offset` itself to draw the no-spawn boxes — a fourth copy of the fact,
inside the tool built to end the copies. It goes through `closedShells()` now,
which took a layout parameter to make that possible.

**Added because the tool is meant to be used:** ctrl+Z (inverse operations, not
snapshots — `remove` returns the placement AND its file line so undo restores
both), ctrl+S, a `reset` that re-spawns from the table after a step, a live
subject line that names the selection, a `•` on every row that differs from the
file, and a list that scrolls to follow the selection. The `unsaved` tag is
DERIVED from the change list rather than a flag, so undoing back to the
original map says `saved` again — which the flag could never do.

**Three bugs the live drive found, all fixed and all worth the shape:** a press
on the gizmo depended on a previous pointer MOVE having set the hover, so a
scripted or touch drag worked only intermittently (`begin` hit-tests for
itself now); the `click` that follows `pointerup` re-picked whatever was under
the cursor, so every drag ended by selecting the ground; and the sidebar's mood
picker lied — `?mood` absent means "whatever the GAME last remembered", and the
studio shares an origin with it in dev, so a stored `goldenhour` lit the map
while the panel said `deadlight`. `shell.ts` already said a dev tool must never
WRITE a key the game reads; this is the other half.

**Eyes owed:** the tool has been driven in a real Chrome — select, drag, add,
remove, save, and the whole-map plan view all confirmed on screen — but nobody
has yet used it to actually *design* anything, which is the only test of
whether the loop is short enough. The 1.70 m warehouse overhang is owed a
decision. And the horde has not been watched arriving with the derived
exclusions in force.

---

**2026-08-26 (branch `dhin`).** **The studio moved into a sidebar.**

`chrome(...rows)` is gone. Every tool called it and got a bar across the bottom
of the viewport — three stacked toolbars, flat, ungrouped, gaining a row every
time a tool gained a control. `shared/shell.ts` replaces it with a floating
left sidebar (accordion sections, height fitting content, capped at the
viewport) and a full-width deck, and ONE RULE decides which a control goes in:
**the deck is for what needs the width of the screen; everything else is in the
sidebar.** In practice the deck holds only the scrubber. The model bench has no
timeline, so it has no deck at all.

It is a RE-LAYOUT, not a rewrite: `button`, `pick`, `filterField`, `readout`,
`timeline`, `transport`, `tag`, `hint`, `Player` and `bindKeys` are untouched.
Sections are declared as data, so open/shut, persistence, the chevron and the
keyboard come free. Tabs exist and exactly one tool uses them — anim's key
editor, which is a different mode of work rather than another group of
controls, and which sets `wide: true` because ~500 tunables at 268px would have
been worse than the drawer it replaced.

A design pass on top of it: furniture stepped back to `--ink-dim` so the DATA
keeps the top ink tier; the subject alone at title size, so the panel has a
focal point; an instrument that puts label and value on one line when they fit
and stacks them when they do not, from one rule; the scrollbars styled to the
same `TRACK` token as the timeline, which `tokens.view.ts` had asked for and
nothing had ever done; folding to a real 54px rail rather than 114px of
leftover crumb; and a fault count on a shut section painted THREAT, because an
accordion that can hide a fault is worse than no accordion.

Two things the pass found. `bindKeys` took space unconditionally — fine when
nothing focusable was anything but a select or an input, wrong the moment every
section header became a button, so space on a header played the scenario
instead of opening the section. And `toolbar()`, `spacer()`, `.toolbar`,
`.spacer` and `.tool-card.soon` were all dead; the commit before this one
claimed `toolbar` survived in the deck, and it did not.

Sidebar state is remembered under **`studio.ui.*`** and the hygiene test now
FAILS any studio file that names `schizo.setting` in code, or that reaches
`localStorage` outside `shell.ts`. That is this week's avatar bug turned into a
rule rather than a memory.

**2026-08-26. The model bench stopped lying, and the variants got watched.**

The bench claimed to hold its subject still. It did not: a `biped` rig keeps
its own clock, so drawing every rendered frame with a fixed `dt` over a world
that never steps **walks the subject on the spot** — 55° → 43° → 35° of thigh
swing across three seconds at `world.tick` 31. Every "the zombie's arms are
twisted" report was a body caught mid-stride. `draw(dt = 0)` is the contract
now; only the settle loop passes `DT`.

Four more, all measured: settling ran a fixed 30 ticks when ADR 0009 parks the
doll at tick 14, after which the capsule walks away from its own colliders at
1.56 cm/tick (24.8 cm by tick 30 — the "collider is in a weird position"
report); lift, framing and the `size m` field came off COLLIDERS, so the
rifle's magazine sank 10.4 cm through the floor and the gun measured
0.07 × 0.14 × 0.95 instead of 0.14 × 0.25 × 0.95; the bench built no
`ModelSync`, so the combat pistol drew as a bare black box with its GLB never
loaded; and creatures spawned bare at adult height, making `zombie-tank` a
1.75 m 80 kg body when it ships at 2.24 m and 103 kg.

**The studio shares `localStorage` with the game, and it cost the skin button.**
`gfx.avatars` is the Settings menu's Avatars/Prims choice. Set the GAME to prims
— reasonable while studying prim models — and the studio's `skin` button became
a silent no-op in another tab, still lit, for pawn and every zombie. Both tools
set `AvatarSync.forceAvatars` now; it is off by default so shipped paths still
obey the player. The shape generalises: every `schizo.setting.*` key reaches the
studio the same way.

**`zombie variants` is a new scenario, and it found something in the game.**
No Creatures scenario had ever staged anything but `zombie`, so the tank, tiny
and super had never been watched move — their tempo multipliers (0.41× and
2.20× against the walk clip) were computed and never looked at. Staged side by
side at their shipped heights, chest pitch across `t = 200…800`: `zombie`
48.7–54.8°, `zombie-super` 47.4–55.4°, `zombie-tiny` a flat 23.5–24.8°, and
**`zombie-tank` 33.0–96.8°** — a 64° swing that folds it past horizontal
mid-walk. The tank's authored shamble anchor is 0.45 m/s and `IDLE_IN` is
0.45 m/s, so it walks along the floor of the idle→locomotion band; that band is
still absolute m/s, which is the calibration bug `clip-gait.view.ts` records
having already fixed for walk→run by switching to a per-variant fraction.
**Not fixed** — it retunes how every zombie walks, and a feel change wants a
human on real hardware.

Also unfixed and now measured: the combat pistol's GLB is 0.196 m long against
its 0.31 m collider, and the sim's `muzzle` socket sits 10 cm from the model's
`Gun_Muzzle` node. Its `view.ts` says the fit is *"identity until"* a first
look; this was the first look.

**2026-08-26. The studio wears the game's ink —
one theme, one chrome, one keyboard map ([ADR 0055](docs/decisions/0055-the-studio-wears-the-games-ink.md)).**

The dev tools were three hand-rolled `<style>` blocks, a transport wired twice
with drift already in the keyboard (one tool had ↑/↓, the other Home/End,
neither had both), and a look — amber accent, rounded web chrome — that
belonged to nobody. They are now one family in COLD LIGHT.

`site/studio/shared/theme.css` is the only stylesheet, and every value in it is
a pinned copy of a `content/ui/tokens.view.ts` export. `site/test/studio-theme.test.ts`
holds the copy honest in both directions and forbids a colour literal or a
`<style>` block anywhere else under `site/studio/` — the CONTENT-stamp idiom,
applied to a palette. `shared/chrome.ts` is the widgets once, bound to a
`Player` interface both tools implement; the models underneath stay as
different as they were (a sim tick replayed through physics on one side, a
normalised time into a table on the other), which is what the interface exists
to bridge without flattening. `shared/url.ts` makes the address bar the state,
so vite's reload after a pose edit lands you on the same tick of the same
scenario instead of at the top of the first one.

**Three things it found by being looked at.** The transport glyphs
(`⏮ ⏸ ⏭`) rendered BRIGHT ORANGE from Noto Color Emoji, on a UI whose whole
argument is that only a threat carries chroma — neither U+FE0E nor
`font-variant-emoji: text` moved Chrome off it, so they are Geometric Shapes
now. `write()` at frame rate issued 60 `replaceState` calls a second, which
Chrome silently throttles: the URL froze at a stale tick with no error, in
exactly the case the feature exists for. And `clip/main.ts` carried a
hand-typed `#d4553f` for its over-limit warning — a *different* red from the
game's `THREAT`, caught by the new test on its first run.

**The studio is typechecked for the first time.** `site/tsconfig.json` never
included `studio/**`, so none of it ever was; bringing it under the gate needed
`vite/client` types and turned up a real pre-existing error.

**A review pass then found the rule had a hole in it.** The checker matched CSS
colour syntax, and three.js takes `0xRRGGBB` — so the clip viewer's skeleton and
doll had gone on wearing that same amber, and the over-limit tint had gone on
being a second red, in the 3D lane, beside the caption whose copy of the bug had
just been fixed. `shared/palette.ts` now DERIVES the preview's colours by
importing the tokens (TypeScript can, where CSS cannot), the figure is
achromatic, and the fault tint is the only chroma in the frame. The same pass
found the drift guard was checking presence rather than name-to-value pairing —
swapping two definitions kept it green while the studio rendered inverted.

**The scene became a viewport.** The tools booted the kit's stock daylight — a
blue sky, clouds and a 512 m grid — which is not what the game shows either, so
the studio was displaying a third environment chosen by nobody, with a green
floor and ruled grid under the very silhouettes it exists to judge.
`studioEnvironment()` replaces it with a room: a neutral cool sweep, three-point
lighting whose RIM is what separates a body from its backdrop, and a fading
floor with a tight shadow box so the contact shadow has an edge. The character
is untouched — its skin, materials, weapon and animation are still exactly what
the game draws, which is the whole promise of staging shipped content.

**And the clip viewer's two lanes can finally be compared.** They were drawn
back to back, because the source skeleton faces +Z and the body faces −Z, and
the 180° `SOURCE_TO_BODY` that reconciles them lived inside the retarget where
no viewer could see it. The `root` toggle leaned the raw lane while the doll
stood up straight, because a `Pose` carries no root by construction (ADR 0004).
Both were correct arithmetic behind a useless picture; both are now applied to
the PREVIEW, which changes no data. The camera also sat at 2.1 m for a pair of
figures spanning 2 m — so the doll was cropped at the knees and read as twice
the skeleton's size when the two measure 1.81 m and 1.71 m.

**And the studio drew a staircase.** The sim is 60 Hz and a panel is not;
`Stage.stepOne` renders at alpha 1 — exactly the tick, which is what a golden
needs — and the studio had no second path. Measured on a 120 Hz panel, **59 of
120 drawn frames advanced zero ticks** and redrew an identical pose. It reads as
jitter, it scales with how fast the body crosses the screen, and so it looks
like an animation problem and is not one: an idle hides it, a wallrun shows it.
`Stage.draw(alpha, dt)` splits drawing from stepping, and the anim tool now
draws once per rendered frame at the fraction of a tick the clock has reached —
the same thing the game's loop does. `stepOne` still draws at alpha 1, so no
golden moved.

**And the studio has a third tool.** `/studio/model/` is the bench phase 1 of
`docs/studio-model.md` argues for: one def, alone, at rest, in its own world —
no scenario, no pawn, no `SCENARIOS` entry, so zero risk to the goldens. Any of
the registered defs, a prims layer against a collider layer, the four camera
angles `weapon-hold.md` prescribes, and a readout carrying part count, drawn
bone count, bounds, mass and the furthest a drawn bone sits from any collider.
`studio.facts()` returns the same composed truth as data, which is the half
that serves an agent: it removes the need to walk a `parent` chain and compose
quaternions by hand, which is exactly the process that produced ADR 0024's
wrong mount off correct-looking numbers.

**It is complete now, not just phase 1.** The bench carries prims against
colliders, the VRM skin over the parts it rides, a size row (ADR 0007 made
legible in one frame), a weapon's own `WieldSpec` drawn — grip and support as
oriented triads, the muzzle and its ray, the mount's seat — and the joint cones
the clip viewer means by *"N past the cone"*. `model/checks.ts` turns three
prose claims into arithmetic: OBB gaps between neighbouring prims by SAT,
left/right symmetry, and colliders drawn over the model meant to replace them.
**The rifle's and the deagle's "every piece seated into its neighbor, no float
gap" now verifies.** What a check MEANS depends on the rig: on a static one a
gap is a fault, on a biped it is the design (the pawn's pelvis and thigh
overlap by 5.3 cm on purpose, and an idle is not a mirror image).

And there is a headless half — `site/test/model-blueprint.test.ts`, opt-in on
`MODEL_BLUEPRINT=`, emitting an orthographic SVG plus JSON of any def's
colliders from node with no GPU. It generalises the truck blueprint, which
exists because *"the browser was unavailable"*, and it is the answer to
*headless GPU is SwiftShader and lies*: a picture that is not pixels.

**And it caught its own first false positive, which is worth recording.** A
zombie on the bench looked like its arms were twisted into knots while the VRM
over the same body looked fine. The zombie was not broken: the bench spawned
its subject into a world with NO FLOOR, so a self-posing rig had nothing to
plant on and posed an airborne body from the frame it was born. Fixed — the
bench spawns a floor and gives a `biped` half a second to settle; a `static`
rig gets neither, because a weapon settled for half a second is a weapon lying
on its side. The generalisable half: **prims expose pose errors a skinned mesh
hides**, because a continuous VRM bound through correction quaternions absorbs
a bad rotation where thirteen separate boxes turn each one into a seam.

**The rifle has now been looked at by itself, and the ragdoll has been drawn at
all.** `PhysDebug` gained a `showGhosted` flag — off in the game, on here —
because the standing doll's 13 parts are all ghosted and with them skipped
there was no tool anywhere in the repo that could draw what the ragdoll is made
of. The bench reports the pawn as 14 parts (13 ghost) against 27 drawn bones,
the truck as 111 parts and 2010 kg, the warehouse as 153 parts across 44 m.

Only `content/ui/tokens.view.ts` moved on the content side, and only to export
two font stacks and let the palette import four inks. No sim code was touched —
the CONTENT stamp is unchanged and the goldens never moved.

---

**2026-08-25.** **The look is a table the clock reads —
a day/night cycle, six moods, god rays (ADR 0054).**

`content/world/mood.view.ts` holds the look as DATA: a `Look` is every number
the world's appearance is made of at one instant, a `Mood` is a table of them
around a 0…1 clock, and the phase comes from `world.tick` — deterministic,
replicated for free, nothing new on the wire (S4). Nine stops IS the cycle; one
stop is a still; `variant()` derives one mood from another, which is what makes
`ashfall` the day put through an ash filter rather than a second table to keep
in step. A mood is never cut to — each carries its own `fade`. The shipped night
is a row in that table, pinned against the modules its numbers came from.

A `Look` reaches the whole environment: dome and clouds, the luminary's
direction/colour/key/fill, which disc is drawn, stars, the mist band and its
character, volumetric shafts, god rays, mote tints and population, and the grade
— including the ASC-CDL split tone and a shade-side tint, the two levers no mood
could previously state. `windSpeed` is now the world's one wind (clouds, mist,
volumetrics, dust), integrated as `windPhase` so a change alters speed and never
teleports the pattern.

**Also here:** god rays for the KEY light (`godrays.view.ts` — the blind spot
`volumetric.view.ts` has always documented), shaped by a power curve and leaned
toward the light so they read as beams rather than haze; **Resolution** as its
own settings row driving the pixel ratio (the only lever that reaches the post
chain and the UI); a settings page with a hierarchy (Display / World / Restore);
and choice rows hit-tested as the strip they are painted as — they ran
`adjust(+1)` wherever you clicked, so they looked like buttons and behaved like
a spinner.

**HIGH is a real top tier again.** Its shadow map went back to 4096 (the "the
moon barely draws an edge at 0.5" premise died with the cycle) and AO runs at
full resolution — which moves how FAR AO exists, since the fade is derived from
the buffer height. `pixelRatio: 2` is inert on a 1× monitor, so on most desktops
those two are what HIGH actually buys.

**Measured**, one machine, one sitting each, bracketed by OFF-tier anchors
(~1 ms; if OFF is not ~1 ms the adapter has degraded and the sitting is void):

| | without | with |
|---|---|---|
| HIGH vs MEDIUM, noon | 3.11 ms | **4.11 ms** (ranges do not overlap) |
| god rays, HIGH | 3.91 ms | 4.20 ms (inside the spread) |
| avatar shadows, HIGH + 100 bodies | 3.80 ms | 4.26 ms (inside the spread) |

**Two shadow bugs, found from one report** ("gun shadows in the wrong place when
held or holstered"):

1. **No character cast a shadow.** `castShadow` defaults to false and
   `avatar.ts` never set it, so with the shipped default the player and every
   hero body cast nothing while the prim pools did. A held gun is a prim riding
   a pawn, so its shadow was the only mark near a person casting none — which
   reads as the GUN being wrong. Fixed in the hero path; the crowd tier stays
   off (its `positionNode` skinning is the documented hazard). **The one
   framework edit in all of this** — nothing in `content/` has a handle on
   meshes `AvatarSync` creates.
2. **`normalBias` was a fixed world distance while the tier ladder resizes the
   map**, so "~a texel" held on exactly one tier. Unnoticed while the key had
   ONE elevation (48.9°, 3.5 cm of slip); the cycle floors it at 14°, where
   `bias / tan(15°)` is 14.9 cm. Now derived from the box and capped at the
   shipped 0.04 so it only ever comes down — HIGH 0.022, slip 8.2 cm, no tier
   regressed. **Not verified by eye.**

**Owed to eyes:** the residual shadow slip at a raking sun; god rays on a second
machine; and whether `bloodmoon` and `neon` now land after their retune. PLAN
carries all three.

No CONTENT re-stamp (`326b312024437e5b` — render-domain by construction).
`npm test` 714 passed / 14 skipped, typecheck and check green by exit code.

---

**2026-08-25 (branch `dhin`).** **Multiplayer is parked behind one
flag — solo is the game now (ADR 0053).**

`MULTIPLAYER = false` in `site/config.ts` is the whole switch. `site/main.ts`
forces `net = 'solo'` and refuses `?net=match` and `?match=CODE`; a stale
invite link falls into the solo world with one line under the reticle
(`hud.bootNotice`, nine seconds, then gone) rather than a red banner retrying a
hub forever. `menuTabs()` in `content/ui/hud/hud.view.ts` drops the Multiplayer
tab and the Home tab's Session row, which could only ever have read "Solo".

**Nothing was deleted** — not the netcode, not `packages/server`, not the
Durable Object in `wrangler.jsonc` (dropping `MatchDO` would need a
`deleted_classes` migration to undo later, for no saving), and above all not
the ten `site/test/*-online.test.ts` files. Those do not read the flag and
stay green: they are what keeps un-parking a flag flip instead of a
re-derivation of ADRs 0028–0040. `npm run dev:server` + `?net=match` is still
a working local match loop for whoever picks it back up.

No CONTENT re-stamp (`326b312024437e5b` unchanged — views and site files are
outside the digest). Pinned by `site/test/multiplayer-off.test.ts` (10 tests),
which asserts the absence in BOTH directions. `npm test` 657 passed / 14
skipped, typecheck and check green by exit code.

It follows the branch: **deadaxe.com still offers multiplayer until this
reaches `main`.**

---

**2026-08-25 (branch `dhin`).** **The 120-fps campaign opened: the
press profiled, the spiral killed, overload now degrades on purpose
(ADR 0050).**

The reported in-horde 30 fps dip was reproduced on demand (a staged
80-zombie press): **SIM 117.9 ms ×15 at 29 fps** — the fixed-step
accumulator had no ceiling, so a ~13 ms press tick (vs ~4 idle) owed more
ticks every frame, the textbook spiral. Phase 1 landed same-day: the
2-step catch-up clamp (refused ticks are SHED — fractional slow-mo under
overload, never a spiral; local authority only, determinism untouched) and
the render-only load governor (every pose stride doubles per level, band 0
included; hero budget halves; player-possessed bodies exempt; the panel
prints `governor shedding L<n>`). Same staging after: **88–99 fps, SIM ×1,
governor at L2 while the press ate the pawn on screen; recovery L2→L1→off
verified live.** Pinned by `site/test/governor.test.ts` (6 tests); goldens
structurally untouched. The full staged plan (Phases 2–5: press sim diet,
render half to ~4 ms, GPU compute pose + horizon horde, sim in a Worker —
SAB mirror by default, "solo is a match" parked on match feel) is in
PLAN §4 and the "A Thousand Zombies at 120" artifact.

---

**2026-08-25 (branch `dhin`).** **The render campaign: measured,
two levers landed, 60 fps at horde-300 passed — and crowdskin is now the
default.**

Measured first, as PLAN §4 ordered. A fresh-boot reading on a cold machine
put horde-300 crowdskin at **48–51 fps** (yesterday's 34–37 was ~40 %
thermal drift on top of the real number), and a 30 s in-page sampling
profile (JS self-profiling API — the dev server now sends
`Document-Policy: js-profiling`, dev-only, in vite.config.ts) attributed the
~18 ms of frame JS: rig 4.9 ms (golden-pinned FK — not safely compressible),
sim 4.3, renderer 4.0 (the scene graph is 6,610 nodes; ~1.6 ms of matrix
walk + 0.7 ms `_projectObject` — 924 pooled Audio nodes and 333 Sprites
still `matrixAutoUpdate`), crowd tier 2.2, hero avatars 2.1. The ×2
catch-up spiral did NOT reproduce cold — ticks sat at 1; it was largely the
thermal machine.

The lever: `buildKjProgram` folds the crowd's whole reference-clone machine
(`poseTargets` walk, three-vrm normalized→raw, forced `updateMatrixWorld`)
into one constant per raw joint — K_j = c_j ∘ rawRestWorldQ_j — and the
per-frame row is quat math off the rig's posed bones, no Object3D touched.
Crowd pass **10.8 % → 2.6 % of wall (~2.2 → ~0.5 ms)**; panel avatars
5.1–5.3 → 3.1 ms; **fps 48–51 → 56, same sitting**. The parity gate beat
its spec: the K_j palette matches the reference clone **bit-exactly at
f32** on the real VRM, live (`__schizo.crowd.parityProbe`, verified to
detect a perturbed input), and headlessly across settling poses
(avatar-crowd.test.ts, 10 tests). The reference path stays as oracle and as
fallback for a VRM the fold refuses.

**The second lever landed the same sitting: audio emitters left the scene
graph (ADR 0052).** The 924 holders + 924 sounds (~1,850 of the graph's
6,610 nodes — three's walk visits every child, silent or not) were the
render bucket's biggest single tenant. A `PositionalAudio` needs only a
current `matrixWorld` for its panner, so holders are detached roots now,
composed by hand ONLY while their sound is playing, with an audibility cull
(15×/12× refDistance hysteresis, `cullDecision` pinned headlessly) on top.
Scene 6,610 → 4,782 nodes; audio's whole tick 1.2 % of wall; **horde-300
crowdskin 48–51 → 65–68 fps over the two levers** — the 60 fps target is
PASSED with headroom (CPU ~11.4 of ~15 ms; sim ~3.8, rig ~5.0, avatars
~2.8). Verified live: a forced one-shot's panner tracks its body to
centimetres while detached — and verified BY EAR the same day: the horde
soundscape was listened to after the change and passed.

**Then the flag flipped: crowdskin is DEFAULT ON** (ADR 0046). The
close-range look passed its live judging — it fixes prim-era issues
besides — which was the last gate. `?crowdskin=off` keeps the prim A/B,
and the gfx.avatars 'Prims' setting now un-dresses the crowd through the
ordinary exit overlap (new pin in avatar-crowd.test.ts). A same-day review
pass tightened both new systems: one shared per-body fit for the shipping
pose AND the parity probe (the gate must measure what ships), and the dead
scene-membership code dropped from audio.ts.

**Phase 2 opened with the crush profiled and closed its solver half with a
recorded negative result (ADR 0051).** The press tick is ~58 % Rapier and
the census killed the guessed contact diet (zombie-vs-zombie was already
capsule-only — standing dolls are ghosted and asleep). The real lever — 
world solver 4 + stiff per-body boosts, raw ceiling **crush-240 −59 %** — 
was probed to working code and KILLED on its own measurements: Rapier's
additional iterations do not reproduce base-16's position phase, and four
tuned behaviours broke in a row (a tumble foot 0.35 m under the floor, the
leg sweep bulldozing, the elevated get-up landing short, the corpse sprawl
propping). Reverted bit-clean the same sitting — goldens untouched, 620
tests green. The ADR carries the census, the numbers, and two explicit
retry conditions (an equivalence proof, or an island-splitting upright
pelvis). Phase 2's remaining lever is brains (~12–15 % of the press tick):
press-aware deterministic striding, content altitude.

### Picking up here

All three gates green by exit code (647 tests) with `main` merged in —
the wallet/account work below now rides on this branch. The guard is back
ON. Note the renumber the merge forced: both branches had independently
claimed **ADR 0049**, so the audio-emitter one became
[ADR 0052](docs/decisions/0052-audio-emitters-live-outside-the-scene-graph.md)
and 0049 is the wallet ADR alone. **Next: Phase 2's brain striding**
(content/creatures/zombie-brain.ts — safe zone), measured against the
crush bench; the staged-press recipe for live
checks: teleport a 70-zombie ring to the pawn via the console (the pawn
itself refuses teleports — its controller re-asserts).

**A review pass then found the one that would have hurt.** `rebuild()` seeded
its working table from the FILE, so toggling the population preview or nudging
the body count — both "let me look at this" gestures — silently reverted every
unsaved edit, with nothing in the change list to say it had happened. Edits are
carried across a rebuild now, entry by entry so only what differs re-spawns.

The same pass found the write-back diffing by INDEX, which made a deletion
re-describe everything after it: removing the sixth of twenty-two placements
reported seventeen changes and would have rewritten seventeen file lines —
flattening arithmetic and notes on entries nobody touched — to express one
removal. The stage tracks which FILE LINE each entry came from now; that
deletion is one line. Verified on the real file: a move, an add and a delete in
one save produce a three-line diff.

It also turned up the DRY failure that mattered most: `layers.ts` was computing
`pos + offset` itself to draw the no-spawn boxes — a fourth copy of the fact,
inside the tool built to end the copies. It goes through `closedShells()` now,
which took a layout parameter to make that possible.

**Added because the tool is meant to be used:** ctrl+Z (inverse operations, not
snapshots — `remove` returns the placement AND its file line so undo restores
both), ctrl+S, a `reset` that re-spawns from the table after a step, a live
subject line that names the selection, a `•` on every row that differs from the
file, and a list that scrolls to follow the selection. The `unsaved` tag is
DERIVED from the change list rather than a flag, so undoing back to the
original map says `saved` again — which the flag could never do.

**Three bugs the live drive found, all fixed and all worth the shape:** a press
on the gizmo depended on a previous pointer MOVE having set the hover, so a
scripted or touch drag worked only intermittently (`begin` hit-tests for
itself now); the `click` that follows `pointerup` re-picked whatever was under
the cursor, so every drag ended by selecting the ground; and the sidebar's mood
picker lied — `?mood` absent means "whatever the GAME last remembered", and the
studio shares an origin with it in dev, so a stored `goldenhour` lit the map
while the panel said `deadlight`. `shell.ts` already said a dev tool must never
WRITE a key the game reads; this is the other half.

**Eyes owed:** the gun at a full sprint and the phantom ring live; and now
the governor's L1/L2 look during a real fight (the shed strides read fine
in screenshots — feel wants a human). Tracked, not owed: the residual
one-frame blink at the crowd→hero handoff (PLAN §4 carries the next
probe).

---

**2026-08-25 (branch `akuma`).** **A Solana wallet is the account,
and gold is Axe's gold** ([ADR 0049](docs/decisions/0049-a-wallet-is-the-account.md)).

Menu → Account connects Phantom / Solflare / Wallet Standard through
anza-xyz/wallet-adapter (no React — the UI is still a canvas). The signed
message is Axe's `Axe login <addr> <ts>`, so the player_id is
`wallet:<address>` and the gold row is the same `player_points` row Axe
already writes. The Worker verifies the signature and the Schizodio NFT
(hybrid RPC + Helius DAS, same pool as Axe), then **reads** gold from
`https://axe.schizod.io/api/account/me`. It does not open a second
Postgres connection. Matches stay anonymous; binding `resolvePlayer` to
the wallet is a later cut.

`HELIUS_KEY` is a Worker secret. Without it, login still works and Holder
reads false. Local `npm run dev` has no Worker and falls back to Axe
directly.

---

**2026-08-24 (branch `dhin`).** **The 15–30 fps report, part 1: a
parked truck never slept (ADR 0048).**

Reproduced live at horde-300: 34 fps, the frame sim-bound and stepping ×2 in
a catch-up spiral. Inside the sim, an EMPTY field's Rapier step measured
1.59 ms — the parked truck 1.05 of it, the trailer 0.33, forever. Three
wakers, each defeating a sleep the kit's comments already promised: the
motor cap woke on every nonzero re-assert (suspension preload = every tick),
the auto-hold's impulse fired every idle tick (an impulse is a wake at any
magnitude), and the trailer's 34-part weld lattice rings at 1–6 cm/s below
the sleep threshold indefinitely. Fixes: the MotorCap identical-write latch
(persisted through snapshots — the motor-track round-trip test caught the
one-extra-wake divergence), the hold's 2 cm/s creep floor, and
`parkAssembly` for the lattice. Paired: empty field 1.59 → 0.27 ms,
rest-300 −25 %, rest-800 11.48 → 9.05, crush/driving flat. Pinned by
`site/test/vehicle-sleep.test.ts`.

**Part 2, the gun that "lags behind us": the attach frame was internally
inconsistent.** Reproduced headlessly with a live-loop-shaped probe
(interleaved render alphas at a 7 m/s run): the drawn gun oscillated ±6 cm
fore-aft against the hand EVERY render frame. The AttachFrame delta's
"one frame late is cheap" doctrine assumes `pos` and `primPos` are sampled
the same instant — but the pose loop's maintained-matrix walk skipped
unmapped intermediates (the VRM's shoulders: targets' parents that are
nobody's target), so every hand frame carried the previous frame's
translation while `primPos` was current, and the delta double-counted a
frame of travel. Three fixes, layered: `AvatarTarget.gap` (recompose the
unmapped ancestors in the walk — the root cause), `rig.reglueWielded`
(AvatarSync re-glues wielded weapons the moment fresh frames publish, so
prim guns like the deagle/rifle sample THIS frame), and `models.frame`
moved after `avatars.frame` (GLB guns like the combat-pistol get the same
freshness). Post-fix the gun-to-drawn-hand offset is constant to
millimetres at every alpha. Pinned by `site/test/wield-glue.test.ts`.

Live after both parts (same session, thermally degraded machine): horde-300
crowdskin 34 → 37 fps, sim/tick 4.75 → 3.9 ms browser. The frame is still
catch-up-stepping ×2 — the remaining wall is the RENDER half (rig ~5.3 ms,
avatars ~4.9 of which crowdskin ~2.5), which is the next campaign.
CONTENT `326b312024437e5b`. **Eyes owed: the gun glue at a live run** —
headless geometry says glued; feel says nothing yet.

(Its "picking up here" — the fresh-boot reading, the render-half campaign —
was answered by the 2026-08-25 entry above. The untracked
`content/pawn/body-alt.vrm` is deliberately untracked; ASSETS.md says why.)

---

**2026-08-24 (branch `dhin`).** **Phase 3 landed: a far walker is a
phantom, and rest-800 met the retired target (ADR 0047).**

A far hibernating zombie's bodies stay but leave the broadphase — fixed and
colliderless, moved by the brain's own integration off the same think path,
with the caps routing a logical velocity the wire streams. Demote at 34 m
from the nearest pawn, promote at 26 m (outside the doll wake band — the LOD
chain never gaps), both through a flip budget; a landed hit and an unmanned
heavy mover promote past it; weapon rays opt into a JS capsule sweep so a
160 m rifle still connects. Same-sitting bench: **rest-800 12.96 →
5.86–6.75 ms (−48…−55 %, 772/800 phantom)** — on the ≤ 6 ms target the
loiter had retired as unreachable; rest-200 −26 %; crush unchanged at every
N (zero phantoms in a crush by construction — the setEnabled lesson answered
with distance hysteresis); driving −10 %, its peakRag 1→0 investigated and
noise (the bench pawn chases the truck, shielding its path; the unmanned
case has its own test). Scope honestly held back: replicas keep dynamic
bodies until a Phase-3b wire bit, and explosions (`nearby()`) skip phantoms.

Engine mechanism `setEntityPhantom` + `ctx.setPhantom` (15 new tests across
`packages/engine/test/phantom.test.ts` and `site/test/zombie-phantom.test.ts`);
CONTENT restamped `37bbf0d82222c1e1`. The three lessons that cost the most:
a fixed body reports NOT-sleeping forever (the wire and still-pass needed
phantom clauses), a resting phantom needs hand-rolled friction (0.07 m/s of
sub-threshold residue walked it forever — the loiter test caught it), and
nothing physical can catch a phantom whose floor despawned (mandatory
bounded-clock ground recheck). **Not yet seen on a screen** — the phantom
field wants the live sweep like everything else in §0.

---

**2026-08-24 (branch `dhin`).** **The second blink was the mirror of
the first, one layer down — and the crowd now exits the way it enters.**

The look passed ("we like the crowdskin") with one residue: a quick flash of
nothing, still. Traced to the frame ORDER: `rig.frame` (which hides prims for
`replacedEntities`) runs before the crowd's pass, so a crowd→prim exit —
leaving the 60 m ring, cap overflow, a corpse retiring — deleted the entry
AFTER the rig had already hidden the prims that frame: skin dropped, prims
not back until next frame, nobody drawing for one. And the cap selection was
ENTITY-MAP order, not nearest, so at horde 300 membership churned constantly
and scattered those one-frame exits everywhere along an approach.

Two fixes, one shape: **exits overlap like entries.** A departing body draws
one last crowd frame on its still-valid row while `replacedEntities.delete`
sends the prims back for the next rig pass — overlap, never a gap — and the
row frees only after the draw list was built against it. Selection over the
cap is now NEAREST-first (the hero tier's own ranking shape), so the bodies
that fall to prims are at the far edge of the ring, in fog, and membership
stops flapping. The `wasDressed` sweep is retired — every exit goes through
the departing path, one mechanism instead of two.

`avatar-crowd.test.ts` is 8 tests now: the new pins are the EXACT departure
frame (prims already returning AND the skin still drawn — overlap asserted on
that single frame) and nearest-cap selection via the constructor's test seam.

Recorded, not churned: the HERO tier's own distance-drop (50 m, default mode
without the flag) has the same one-frame shape — inside ~98 % fog, never
reported, and covered by the crowd overlap the moment crowdskin defaults on.

---

**2026-08-24 (branch `dhin`).** **The blink of nothing at the hero
radius was the crowd letting go one bind too early.**

Reported within the hour of the crowd tier shipping — the feedback loop
working exactly as the flag intended: approach a crowd-dressed zombie, and at
the hero keep radius it blinked out for a beat, then came back moving. The
mechanism: the crowd excluded PENDING hero ids while the un-dress sweep kept
their prims hidden because "the hero has it" — so for the frames an async
bind takes, the body was drawn by NOBODY. The very gap the same-frame handoff
was built to prevent, reintroduced from the other side.

`AvatarSync.isBound` is BOUND-only now: the crowd dresses straight through
the pending window and hands over the frame the hero instance appears.
Pinned by a new invariant test that drives a deliberately SLOW hero bind and
asserts, on every frame, that an id with hidden prims is either crowd-dressed
or hero-bound — zero uncovered frames, with both the crowd-only and
hero-bound phases proven to occur.

The requested review sweep over the day: island-pass fields and match-client
semantics clean; every ray-cache state field initialised; no stale
bound-or-pending assumptions left in the crowd; no debug leftovers. Found and
fixed in passing: a per-rAF closure allocation in the crowd wiring (hoisted),
a `freshRows` leak for bodies seated-then-departed before their first pose,
and the crowd's cloned geometries missing from `dispose`.

Still yours to judge with `?crowdskin`: the transition (now gapless by
construction), and the close-range look that decides the default.

---

**2026-08-24 (branch `dhin`).** **A hundred and fifty-one zombies wore
skins in four draws.**

ADR 0046 Phase 1 is BUILT, flag-gated behind `?crowdskin` (default OFF until
the close-range look is judged). `avatar-crowd.ts`: one detached reference
clone per src, bound through `bindCore` — the same corrections, fit and
targets the hero tier derives — posed per crowd body through `poseTargets` +
`humanoid.update()` (no springs), the raw skeleton's world matrices read into
a palette `DataTexture` row, and the whole crowd drawn as one `InstancedMesh`
per src with an MToon clone whose `positionNode`/`normalNode` do the palette
skinning. Rows are STABLE via a slot free-list, because strided bodies are
not re-posed every frame and a shuffled row would dress one body in another's
pose; a freshly-seated body poses immediately whatever its stride says.

**Verified live the same day**: `?mode=sandbox&horde=300&crowdskin` drew
**151 crowd bodies in 4 instanced draws** beside 17 hero clones — the WGSL
compiled under MToon's `positionNode` override (the design's top-ranked
unknown, and it held), the poses were genuine retargets mid-stride, no origin
blob, no vertex explosion. The forced-frame screenshot method from
docs/performance.md is what made the check possible with the window in use.

The deliberate Phase-1 exclusions, each with its reason in the module header:
springs (bind drape at crowd distance — eyes), crowd shadows OFF (whether the
depth path honours `positionNode` is only checkable live, and the failure is
a giant unskinned blob), retiring corpses (fall back to prims, which already
dissolve), first person (always hero). `avatar-crowd.test.ts` pins the
headless half: membership, the palette hips row landing on the pelvis, row
stability under churn, the hero handoff with no prim flash, and the corpse
fallback.

**What decides the default:** stand in a horde with `?crowdskin` and look.
If a crowd body at 10 m passes beside a hero body, the flag flips on and the
"some zombies stay as prims" era ends — every zombie skinned, at four draws.

---

**2026-08-24 (branch `dhin`).** **The crowd tier's seams are cut, and
the hero tier did not move a hair.**

ADR 0046's enabling surgery, landed alone so any drift would be attributable:

- **`bindCore(vrm, rigDef, skin, morph, attachBones)`** — the entity-
  independent half of a bind: the correction machinery (limb-axis selection,
  roll pinning, the missing-child wrist rule), the fit, the hip/clip/ankle
  measurements, the targets, the fingers, the cull radius. `bind` is now
  bookkeeping around it. The crowd tier will bind its per-src reference clone
  through the SAME derivation — one implementation, two callers, which is the
  whole point: that machinery is hundreds of lines of hard-won geometry and a
  second derivation against another rest basis is "a second retarget with its
  own basis to get wrong".
- **`poseTargets(targets, faceFix, faceYaw, bones, hipLift, perTarget?)`** —
  the per-frame retarget loop (parent-first, every matrix maintained by hand),
  with the hero's attach-frame publish as the callback so the pistol-offset
  contract is untouched by construction. The seat/ragdoll hip context stays
  hero-side, resolved before the call.

Zero behavior change, proven rather than claimed: all 33 avatar tests
(pistol pin, budget suite, frustum suite included), the full battery, and the
CONTENT stamp did not move. Four orphaned scratch fields deleted.

The ADR is updated with the reference-clone insight that reshaped its plan:
the crowd does not need the `K_j` pure-math path to ship — one detached
reference clone per src, posed per crowd body through these two seams and
`humanoid.update()` (no springs), palettes read straight off the raw
skeleton. Parity with the hero tier is then BY CONSTRUCTION, and `K_j`
becomes a later optimization with a reference implementation to measure
against. Next session starts at the crowd module itself: palette texture,
TSL `positionNode` override (the one ranked unknown), membership, the
`?crowdskin` flag.

---

**2026-08-24 (branch `dhin`).** **The avatars are frozen out of the
per-pass matrix walk, and the crowd endgame is designed.**

Two pieces. First, THE FREEZE: every render pass of the world scene was
recomposing every avatar node's matrices — including redoing work the pose
loop had ALREADY done by hand (its target loop maintains `matrixWorld`
explicitly). Avatar subtrees now carry `matrixAutoUpdate = false`, so a pass
visit is two boolean checks, and one explicit recompose per POSED frame
(after the springs) is the only full walk. The first attempt at this was
deferred as holstered-pistol territory; the second look found the publish
reads the loop's own matrices, never `getWorldPosition` — and the ONE implicit
`updateMatrixWorld()` in the hips branch was the whole hazard.
**`avatar.test.ts`'s pistol pin fired on exactly that line** when the freeze
landed without the fix, which is the pin doing precisely what it was built
for. Strided skip frames recompose nothing: stale-but-static matrices are
what the renderer should keep drawing. All 33 avatar tests green; live delta
owed (the window was in use — both probe attempts found `document.hidden`).

Second, **ADR 0046 (PROPOSED): the crowd wears one draw** — the design for
every zombie skinned at O(1) draw cost, captured while the derivations were
fresh rather than implemented at the tail of a long session. The two facts
that took real reading: the correction constants must come FROM `bind`
(refactor `deriveCorrections` out; a second derivation against the raw rest
basis is "a second retarget with its own basis to get wrong"), and
normalized→raw is a constant right-multiply, so the whole crowd pose is one
quat multiply per mapped joint: `rawWorldQ = fyWorldQ ∘ K_j`,
`K_j = c_j ∘ rawRestWorldQ_j`. Parity gate: the hero path IS the reference —
a crowd palette must match the hero body it would have been. Honest unknowns
ranked, MToon `positionNode` override first; the §5a post-mortem is cited so
the palette upload never touches attribute update ranges.

Also: ADR 0045 was missing from the decisions index — caught here, both
indexed.

---

**2026-08-24 (branch `dhin`).** **The budget was spending skins on
zombies behind the camera.**

The avatar budget's first live viewing came back within the hour: "some
zombies stay as prims" in a big horde — the press did not hide the mix, and
the owed-eyes note on the previous entry is settled: it reads. The fix is not
a bigger cap paying the fps back; it is aiming the cap.

- **Visibility outranks distance** (`AVATAR_OFFSCREEN_PENALTY`): an
  off-screen candidate ranks after every on-screen one, with 2 m of frustum
  slack so a body half a step off the edge stays dressed. The slots that were
  dressing zombies behind the camera now dress the wall of them in front.
- **An eviction grace (~0.75 s)** on top of the rank hysteresis: a camera
  flick re-ranks the whole field twice in a second, and without the grace a
  look-behind was a teardown-and-rebind storm for the fight the player was
  standing in. A flick comes back inside the grace; a real turn commits past
  it and the new view dresses at 2 binds/frame.
- **The cap rises 24 → 32** — affordable because it is no longer wasted, and
  32 on-screen covers a crush's visible wall.

Pinned by two more suite entries: budget-many bodies ahead at 20–25 m beat
budget-many NEARER bodies behind the camera, and a half-grace 180° flick
tears nothing down. 33 avatar tests total; render-only, CONTENT untouched.

A lead considered and deliberately not taken: freezing avatar subtrees out of
three's per-pass matrix recursion (~0.6 ms at this budget). `matrixAutoUpdate
= false` makes `getWorldPosition` compose from stale locals while the
attach-frame publish reads bone world transforms mid-pose — the holstered-
pistol class of bug. Recorded in animation-scale.md with the hazard named.

**Live verification owed for the aim specifically** — the measuring tab was
backgrounded mid-probe (the machine was in use). The check is one look: stand
in a horde; the wall in FRONT should be skinned to ~32 deep, prims only at
the edges of vision and behind.

---

**2026-08-24 (branch `dhin`).** **Eighty-three avatars were standing
inside the drop radius, and every render pass paid for all of them.**

The live frame decomposition at `?mode=sandbox&horde=300` (the measurement the
whole performance arc kept demanding) found the render half's monster: render
CPU 15.4 ms/frame at tier OFF — three passes, 36 draws, no shadows, no post.
Flipping avatars to prims dropped it to 3.0 and doubled the fps, and the scene
census said why: **12,321 objects with avatars, 2,543 without** — 83 VRM
subtrees, 4,181 bones, traversed and matrix-updated by every world pass. The
distance LOD (drop at 50 m) is correct and insufficient: distance does not
bound COUNT, and crowd density is the one thing a horde game guarantees.

**`AVATAR_BUDGET`: at most the nearest 24 bodies wear skins.** Ranked by the
rig's own cached distance (no new measurement), rank hysteresis +6 so the
boundary cannot flap a bind/tear-down cycle, 2 binds/frame so a wave crossing
the keep radius resolves out of the fog instead of hitching, first person
exempt on both admission and eviction. A cap is honest about what fidelity
buys: nobody parses eighty skinned zombies — the nearest two dozen carry the
look.

Measured live, MEDIUM tier, horde=300, avatars on:

| | before | after |
|---|---|---|
| fps | 18 | **51** |
| render CPU/frame | 23.1 ms | 7.5 ms |
| ticks/frame | 2.48 (spiraling) | 1.17 |
| bound skins | 83 | 24 exactly |

The double-tick spiral broke on its own once frames fit — the sim share fell
from 17.8 to 7.6 ms/frame with no sim change in this commit.

Pinned by the budget suite in `avatar.test.ts` (cap exact and nearest-first,
rank hysteresis survives arrivals, first person unevictable — the first draft
of that last one caught a real hole: the exemption protected a bound body but
nothing ADMITTED it, so first person now jumps the queue on both sides).
Render-only: CONTENT untouched.

**Owed eyes:** a rank-25 body in a crush wears prims at ~15–25 m now. The
argument says the press hides it; the argument has not been watched. If it
reads, the knob is one constant, and a settings row beside Bodies is the
obvious follow-up.

---

**2026-08-24 (branch `dhin`).** **The zombie brains stopped paying for
rays that answer questions nobody re-asked.**

The crush's remaining walls after ADR 0045 were Rapier (~56 %) and the brains
(~33 %, mostly rays). The rays got caches — and the design rule is the point:
**every invalidation is correct by construction for what its ray actually
answers; none is a blind cooldown**, because a blind cooldown is how a zombie
walks through a wall for a quarter second.

- **Ground probe** (the volume item, ~200/tick at crush-400) feeds exactly one
  boolean — grounded, apply fall gravity or not; physics owns placement either
  way. A cached GROUNDED stands while the body has not moved 0.25 m
  vertically since the probe, is not obviously falling (vy > −1 — the tell
  fires ~0.1 s into any drop), and a ~0.5 s safety recheck holds. A cached
  NOT-grounded is never trusted: falling is transient and the landing wants
  tick accuracy.
- **Wander wall probe** — geometric, not temporal: walls are static, so a
  CLEAR answer remains provably clear until the body has travelled half the
  probe's length or turned ~20° out of the corridor it asked about. A blocked
  answer is never cached; blocked immediately turns the leg, which
  invalidates anyway.
- **Gaze** — bodies ≥3 ranks deep re-check sight at 3× SIGHT_PERIOD; three
  bodies deep is invisible from the outside whatever it does. Front ranks
  (0–2) and the ATTACK_RANGE bypass are untouched, so nothing about a zombie
  a player can see reacts later.

Same-sitting A/B: crush-400 9.93 → 8.84 (−11 %), rest-800 −6 %, arc −4 %,
hibernation counts unmoved. Composed with ADR 0045, a crush tick is ~39 %
cheaper than this morning. Live, `?mode=sandbox&horde=300` uncapped holds
31 fps median / p90 36 ms with sim at 6.6 ms/tick — the wall at that count is
now clearly the double-tick spiral plus render, which is where the GPU tranche
(PLAN §4) picks up.

`zombie-rays.test.ts` pins the three silent catastrophes: a faller stuck
cached-grounded over a despawned bridge (the vy tell must drag it down), a
wanderer aimed at the office's closed east face (a fresh probe must say
blocked before the shell), and a stretched front rank (a clear-line gaze must
reset to the plain period). The first draft of the wall test aimed at the
warehouse and the zombie walked in through its open truck bay — the content
being right and the test being wrong, kept in the comment.

CONTENT restamped (`2dd22216bbdde693`). Feel note owed eyes: sight latency
for DEEP-pile zombies is now up to ~0.8 s worst-case (3 ranks deep, stretched
period, think stride) — invisible by the argument above, but the argument has
not been watched.

---

**2026-08-24 (branch `dhin`).** **The upload-ranges half of the perf
commit was a live regression, and it is reverted on its own measurements.**

Reported as "even lower fps now", and it was: 15 fps median / p90 278 ms at
`?mode=sandbox&horde=300`. Bisected live by swapping ONE file back — old
`pools.ts` + new engine ran ~6-10× faster, so the island fix was innocent and
the update-ranges change was guilty. Then the mechanism, with
`GPUQueue.writeBuffer` patched to count:

| | whole-buffer uploads | ranged uploads |
|---|---|---|
| writeBuffer traffic | 39 MB/s | **792 MB/s** |
| writeBuffer CPU | 6.6 ms/s | **504 ms/s** |

A subrange that uploads twenty times the bytes of the full buffer it replaced.
The span math caps at buffer size, so the inflation is inside three r185's
WebGPU backend — the WebGL fallback verifiably honours float-indexed attribute
ranges, but on WebGPU the update flows through node/binding machinery whose own
range bookkeeping is in different units, consistent with a float-indexed range
re-scaled by an item stride a second time. Post-mortem and the method that
caught it: docs/horde-procgen.md §5a; the PLAN entry is reopened pointing at
three's `WebGPUAttributeUtils` as where any re-attempt starts.

The honest accounting: the previous entry labelled this half "GPU-side effect
unmeasured — the bench has no GPU", shipped it anyway, and the doc it
implemented had said "measure before building". The headless tests pinned the
attribute-side contract perfectly and were blind to the backend. It was not
nothing; it was negative.

**The island fix survives and is now verified live**: after the revert,
`horde=300` uncapped reads 28 fps median / p90 42 ms, sim 6.54 ms/tick at 300
packed — in line with the headless A/B. What limits that scene now is the
double-tick spiral (2.2 ticks/frame) plus render, which is where the ranked
plan continues (rays, then the GPU tranche).

---

**2026-08-24 (branch `dhin`).** **The crush had grown a second wall,
and it was authority bookkeeping about nothing.**

Asked for: lots of zombies, smooth. The research pass re-profiled crush-400 and
found the 2026-08-12 story obsolete — phase 1's peer grid really did remove the
ball-query wall (40 % then, absent now), and behind it sat a NEW top bucket no
document knew about: **`authorityPass` → `contactPairsWith`, 26 % inclusive**.
The Fiedler island take ("a body I hold touching a neutral entity claims it")
answered its question by polling Rapier for the contact pairs of every held
awake body, every tick. A crush claims itself in its first seconds — the pile
touches the pawn and the take spreads hop by hop — after which four hundred
wasm queries per tick existed to prove nothing takeable remains. Scripts never
cared: neutral scripts run on every replica by design.

**Fixed by asking the JS side first (ADR 0045).** A census walk sorts entities
into held/neutral, then either polls directly (small held set — rest) or hashes
neutral parts into a Set of coarse cells and lets each held body skip the wasm
query unless its neighbourhood is occupied (crush). Conservative by
construction: sleeping neutrals occupy cells, the sweep widens with the largest
neutral part, false positives cost one query, false negatives cannot happen.
Same-sitting A/B, all four regime scenes:

| scene | before | after | Δ |
|---|---|---|---|
| crush-400 | 17.45 | 11.86 | **−32 %** |
| rest-800 | 16.50 | 15.78 | −4 % |
| dynamic-200 | 8.30 | 7.69 | −7 % |
| driving-200 | 6.30 | 6.21 | −1 % |

The first version gated on held size alone and cost **rest-800 +41 %** — the
shipped world at rest holds just over the threshold while its neutral far field
is ~11k parts, so the grid was eleven thousand inserts to gate two queries.
Both costs scale with different populations (~11 µs a poll, ~0.1 µs an insert),
so both sides gate the mode now. That regression lived in one working tree for
under an hour and is recorded because the shape will recur.

`authority-island.test.ts` pins the gate from both modes with ballast-forced
thresholds, cell-boundary and negative-quadrant keys, and a double-run hash.
Post-fix profile: authorityPass is gone from the top buckets; a crush tick is
now Rapier's step (~56 %) and zombie-brain rays (~33 %) — the named next
levers (PLAN §4).

**Also landed: update-range instance uploads** (horde-procgen §5a). The bone
pool re-uploaded its whole buffer at CAPACITY every frame — 2 MiB/frame at
horde 800 — to describe mostly unmoved rows. `frame()` now queues one merged
span of the slots actually written; marking is `touch()`-only (a write that
set `dirty` without widening the span would leave a stale row on the GPU — a
body frozen mid-air, no error, no failing test), and the pool never clears
ranges (the backend clears after upload; an invisible pool's pending rows must
survive to its next visible frame). `pools-ranges.test.ts` pins span coverage,
accumulation, the swap-release backfill and growth. **GPU-side effect
unmeasured** — the bench has no GPU and the live sweep is still owed.

The ray budget was deliberately NOT rushed: three ray species with different
correctness stakes (gaze latency is feel, ground is slopes, wander is walls).
It is queued in PLAN §4 with the measurement that motivates it.

CONTENT restamped (`de0fbe81d13a8509` — engine sim changed, old solo replays refuse
at the door by design). Not watched live: the browser window stayed hidden all
session (`document.hidden`), so the frame-rate effect on screen is owed eyes.

---

**2026-08-24 (branch `dhin`).** **The scan lines were ambient occlusion,
and the fix for them was pinned to a criterion that made it useless.**

Reported as scan lines in the distance, mid-screen, with fog suspected. Measured
off the reporter's screenshot before touching the game: exactly **6.006 px**
period with a 5th harmonic at 1.2 (thin lines, not a ripple), **purely
vertical**, and constant at 6.0 while the local gradient swung +0.18 to −0.09 per
row — quantisation would have moved the spacing from 5 px to 57, so the period is
a fixed screen grid, not the picture. Same rows over the building at 60 m as over
fog at hundreds.

Bisected live on the 6 px amplitude: `medium` 1.43 · ao+volumetric+dust off 0.44
· **ao alone 1.53**. Ambient occlusion, and 6 screen px is 3 texels of the
half-res AO buffer.

**Why it degenerates.** GTAO offsets by `radius` in view space, projects that to
the screen and reads a depth, so the estimate is worth what
`texels(d) = radius·(H_ao/2)·P₁₁/d` says. Below a few texels every sample snaps
to the same texel centres and the horizon becomes sub-texel PHASE — which on a
grazing ground plane advances smoothly with screen row, so the error is a ramp
and prints as bands at the grid's own frequency. Ray-casting the ground per row
put the artifact at **20–47 m**, where the span runs 5.1 down to 2.2.

**The mitigation already existed and could not reach it.** `AO_FADE 30/60` was
added for this exact symptom — `post.test.ts` names it, "rows of dark dashes" —
and it works (forced to 5/15 the artifact hits the floor). But its numbers were
read off the MIST: "30 m is already 75 % fog, so nothing is being taken away that
anyone could still see". That answers *where can we afford to lose AO*, not
*where does AO stop being true*, and the test pinned it — requiring near ≥ 28 m
and far ≥ 55 m while the artifact needs the fade done by ~25–30. The windows do
not overlap. 30/60 was the MINIMUM that passed CI, the fade lived entirely inside
the region it was meant to fix, and tightening it failed the test.

Now derived from what governs: `keep = smoothstep(3.5, 5.5, texels)`, anchored to
the measurement (banding from 20–25 m at radius 0.25 = ~5 texels). Verified on
real hardware — 10 m → 10.7 texels, 20 m → 5.3, 30 m → 3.6 — so the fade starts
at **19.4 m** and completes by **30.6 m**, landing on the measured artifact.
A uniform, not a constant, because the canvas, the DPR a preset caps and the
camera projection all move without the graph rebuilding. ADR 0044.

Two escapes measured and rejected: full-res AO is 71–240 ms a frame, and a wider
radius (0.75 would keep AO honest to ~61 m) is a look change nobody has looked
at — left documented on `AO_RADIUS` as the lever that buys distance.

**Two things the review caught, both invisible to the tests.** `GTAONode` sizes
off `renderer.getDrawingBufferSize`, NOT the scene pass, so an initial
`renderScale` term described a buffer that does not exist — inert today (AO only
runs where the scale is 1) and a silent mis-fade the day it is not. Removing it
also removed the closure that carried it, which had hit a temporal dead zone
below the `apply()` that assigns it and booted to a black screen: headless tests
never call `environment(view)`, so only running the game found it.

**Looked at and approved by eye.** What is NOT verified is the amplitude drop as
a number — the probe needs `document.hidden` false and the window was minimised.

---

**2026-08-24 (branch `dhin`).** **Half of every crowd was wearing a
walk clip animated for a body 1.6× slower.**

Reported as zombies "walking and flailing their arms — sometimes a bit too fast
or jarring", with the note that most of the time it looks good. Both halves of
that sentence turned out to be load-bearing.

**A phase-locked clip has no say in how fast it plays.** The rig advances
`phase += speed·dt·2π / stride` to keep the feet on the ground, which fixes the
playback rate at `bodySpeed / nativeSpeed` — and `nativeSpeed = strideM /
duration` is a fact about the clip, not a preference. The two walks were being
handed out on id parity alone:

| variant | shamble | zombieWalk (1.09 m/s) | zombieWalk2 (0.68 m/s) |
|---|---|---|---|
| zombie | 1.10 | 1.01× | **1.62×** |
| zombie-tank | 0.45 | 0.41× | 0.66× |
| zombie-tiny | 2.40 | **2.20×** | **3.53×** |
| zombie-super | 1.00 | 0.92× | **1.47×** |

201 of 400 ids picked the 0.68 m/s clip, so **half a crowd played its walk 1.6×
fast while merely shambling** — and the other half was the "most of the time it
is good". The look it makes is specific: that clip's stride is LONGER, so its
cycle was actually slower (1.11 steps/s against 1.52) while everything inside
the cycle ran 1.6× fast. Gesture decoupled from cadence — arms whipping against
a long slow stride.

It is the same bug the blend band already fixed and this half never inherited.
The band moved to `runFrac` because "a window written in m/s is written for one
body"; the clip CHOICE stayed a coin flip that knew nothing about the body it
was dressing. The pool is now filtered at each variant's own anchor (TEMPO_OK
1.35×) and whatever survives yields authority for the stretch left over — the
generated gait underneath has no authored cadence to be wrong about. The tank
ends up with the slow clip *because* it is slow; normal and super keep BOTH
chase clips, so the two-clip variety survives on the gait a player watches.

**Two transition bugs found on the way, both in the arithmetic.**

1. A CROSSFADE IS NOT TWO LERPS. `applyClipToRig` blends from whatever is
   already in the target set, so `1-rb` then `rb` nests instead of crossfading:
   the generated pose came back weighted `rb·(1-rb)` — **24% at halfway,
   measured** — with the walk squashed to `(1-rb)²`. Mid-acceleration the arms
   were a three-way mix of generator, walk and run on three different phases.
   The endpoints are exact, which is why it survived: the test watching the
   crossover started from an EMPTY pose, so there was nothing there to leak.
   `blendWeights` now takes the weights each layer must end up with (and writes
   into caller-owned scratch — the readable `{w, apply}[]` shape would have been
   ~84k allocations a second at 200 bodies, in `pose()`).
2. THE IDLE EDGE WAS A BRANCH. `if (speed <= 0.25) return applyIdle(…)` cut
   between two clips with nothing in common — one on a wall clock folding its
   spine at 0.3, the other on the distance phase folding at 0.5 — so a body
   crossing 0.25 m/s changed sampling basis and spine angle in one frame. A
   zombie jostled in a crowd sits exactly there. Now a band (0.10→0.45), not
   hysteresis: the policy is re-run per posed frame, so a band is a pure
   function of an already-smoothed speed and cannot chatter.

Also corrected a test that passed by luck: "the legs are out of phase" measured
SIGN disagreement, which is a fact about a clip's stance rather than its gait.
`zombieWalk` hunches with both thighs ahead of the hip and scores 120/120
"agreement" while alternating perfectly at 0.55 of a cycle. It now measures the
phase lag.

A standing body is unchanged — `smoothstep` clamps, so `moving` is exactly 0 at
rest and the idle applies at precisely the authority it always did. The goldens
are all eight pawn scenarios and cover none of this, so their passing is not
evidence: `site/test/clip-gait.test.ts` is the gate, and it now pins the tempo
window from BOTH sides (below 1.332 the normal loses its chase pair; at 1.473
the slow walk returns to the super — checked by moving the constant and watching
it fail), the leak coefficient across the whole crossover, `blendWeights`'
composition against a scalar model, and the idle edge for step changes.

**Watched live** (40 zombies: 27 shambling, 7 chasing, 4 mid-crossover) and it
runs clean — **but nobody has judged the LOOK yet**, which is the only question
that matters here. A third baked walk near 1.1 m/s would restore the coarse
two-clip variety the normal zombie just lost; that is an asset, not a tuning.

---

**2026-08-24 (branch `dhin`).** **The frame rate is a player's
setting now, and the naive way to write it loses a fifth of it.**

Asked for because the game runs *too fast* on a strong machine — which is not
the complaint it sounds like. A loop drawing 144 frames of a 60 Hz sim spends
most of its budget on interpolation nobody asked for, and what a player feels
is the fans, the heat, the battery, and a picture whose pacing keeps changing
as they walk around.

**Settings → Graphics → Frame Rate.** `30 · 60 · 90 · 120 · 144 · Display`,
default 60, `?fps=60|off` writing through to the same key. Its own row and not
a preset field, for the reason BODIES is not one either: the tiers are a
monotone ladder ("down is never dearer") and a cap is orthogonal to all of it
— a machine that holds HIGH may still want 60 for heat, one on OFF may want
everything its panel gives. `quality.test.ts` pins the tier key set precisely
so that question gets asked out loud.

**The gate is where the work was.** The version everyone writes first —
`if (now - last < 1000 / cap) return` — undershoots, because rAF only fires on
refresh boundaries and a threshold the display cannot land on exactly is always
crossed a whole vsync late. Measured against synthetic vsyncs:

| panel | asked for | naive gate delivers |
|---|---|---|
| 144 Hz | 60 | **48** |
| 165 Hz | 60 | 55 |
| 120 Hz | 90 | **60** |
| 240 Hz | 144 | 120 |

A player asks for 90 on a 120 Hz panel and gets 60. Fixed by advancing the
deadline BY the interval rather than TO `now` (so this frame's lateness is the
next one's earliness) and admitting the vsync NEAREST the deadline rather than
the first one past it, with the refresh period measured from the raw callback
cadence. Every cap now lands within 1 fps on 60/75/120/144/165/240 Hz panels,
and holds over a ten-minute run.

**What it does not touch:** the sim. `dt` accumulates across refused callbacks,
so the fixed 60 Hz accumulator steps the ticks its elapsed time owes at any cap
— the CONTENT stamp did not move, which is the proof. The gate skips the WHOLE
frame rather than just the draw, because `input.pump` latches the frame's
action edges and clears its pulses at the end of itself: pumping on a callback
that then does not read them eats a tap.

Legal in a match (render-only, no hub agreement). The dev panel's fps label
said `vsync-capped` unconditionally and now names what is actually limiting the
number — with the rule that follows: **a perf sweep is taken at Display**,
because a capped loop is idling and an idling loop's `gpuMs` measures nothing.

Pinned by `packages/client/test/frame-cap.test.ts` — the ladder and its
labels, the storage reader's fresh-profile default, and the gate driven by
synthetic vsyncs at six refresh rates against every cap. ADR 0043.

**Not looked at on real hardware, and one question a test cannot answer:** 60
on a 144 Hz panel alternates 13.9 and 20.8 ms gaps forever (exact 60 average,
7 ms sawtooth). Whether that reads as judder decides whether the ladder wants
½/⅓-of-display options beside the absolute numbers. Filed in PLAN §2.5.

---

**2026-08-27 (branch `dhin`).** **A holstered pistol was one frame of
travel behind the hip.**

Reported as guns floating behind the body while moving, with the note that the
rifle on the back was fine — and that second half is what found it.

The HIPS are the one bone whose POSITION the retarget overrides (the
leg-proportion correction that lands an avatar's soles where the prim's are),
and the attach frame every worn item hangs off was published BEFORE that
correction. So a hip socket carried `node.position` from the previous frame:
one frame older than the prim bone `applyAttach` pairs it against, and the delta
it adds cannot close a gap it does not know about. Measured on a pawn running at
7 m/s with a holstered pistol, in the pelvis's own frame:

| | standing | running |
|---|---|---|
| before | z +0.098 | z +0.213 |
| after | z +0.098 | z +0.098 |

0.115 m is one frame of travel at 7 m/s, exactly. Nothing overrides the CHEST
node's position, which is why a slung rifle looked attached the whole time.

The publish now runs after the correction. Sprint holds too (z +0.098 at
11 m/s), the goldens cannot move (they read prim bones with avatars off), and
`avatar.test.ts` pins it — the test fails at 0.1152 m without the fix.

**Not looked at on real hardware.**

---

**2026-08-26, later still (branch `dhin`).** **The harsh idle
transition was not the clips.**

Reported as the idle clip changing "all of a sudden". Measured instead of
believed, and the clips were innocent — the crossfade is 2.5 s and moves at
22°/s. What the trace found was a one-frame pop of **317°/s in the thigh**,
every 7.6 s, exactly on the weight-shift wrap.

**Three discontinuities, each found by measuring the frame it happened on.**

1. THE TRANSFER EASED FROM CENTRE. `settling` restarts at 0 each cycle while
   `stance` flips, so `stance * settling` snapped the pelvis from fully shifted
   to centre in one frame and then eased to the far side. It runs from the OTHER
   HIP now (`stance * (2 * settling − 1)`), which is continuous at the wrap by
   construction. 317°/s → 180.
2. THE PELVIS POPPED WHEN A FOOT LEFT THE GROUND. The reach backstop's `drop` is
   computed from PLANTED feet, so the frame a foot lifts its requirement
   vanishes: 8 mm of pelvis in one frame, and 4 mm back as it landed. Eased
   now — quickly on the way down, gently back — which can only ever leave the
   pelvis lower than the reach demanded, never a foot short of the floor.
3. …AND THE TWO USES OF `drop` HAD TO AGREE. It sinks the pelvis and the leg
   solve adds it back to the target; easing one and not the other is the pelvis
   moving under a leg that did not expect it. That was a bug introduced and
   caught inside the same hour, by the thigh still popping 2.8° after the pelvis
   was smooth.

Standing now: the worst single-frame motion is **157°/s**, which is a foot
mid-adjust — five times gentler than a walk stride (750–1050°/s) — and the
median across a run is 0.8°/s. The pelvis's largest single-frame move is 3.1 mm
against the 8 mm pop it replaced. It does not reach zero and the reason is
structural: the hip sits ~4.5 cm above what the leg can reach, so the backstop
is engaged the whole time a body stands and every re-plant necessarily changes
it.

**And the stances now hand over on a band rather than a line.** The standing
posture and the gait clips both hung off the rig's 0.25 m/s idle threshold as a
hard `>`, so two different poses swapped inside one frame at a walking pace.
They crossfade over the first metre of travel instead.

The goldens moved **digest-only** — every sampled value inside the 4-decimal
contract — twice over, so the eased drop is invisible in a walk and only fixes
the idle.

**Cleanup found while here:** `inst.stance` is cleared before the pose dispatch
rather than in the walking branch alone, so it means what its doc says for a
body that is seated, ragdolling or mid-vault too.

**Not looked at on real hardware.**

---

**2026-08-26, later (branch `dhin`).** **The standing idle stands on
one hip at a time, and changes its mind about what to do with its arms.**

Measured first. Over 30 s of standing the whole body moved inside a 7° envelope
and a foot travelled **0.9 cm** — the sway was `sin(idle · 0.35)`, a body gliding
from hip to hip forever without ever standing on either, which is the one thing
a person standing still never does.

**The weight shift now HOLDS** (`STANCE_HOLD` 6.5 s on a hip, 1.1 s to
transfer). Two measurements bounded it: at an 18 cm ride the feet travelled
276 cm in 28 s, because a pelvis past ~7.5 cm puts the near foot on the wrong
side of its own hip and trips the foot IK's midline guard. 5.5 cm is double the
old amplitude and holds. A transfer is also the only moment the freed foot gets
to re-place itself — occasionally (0.4), or it is a metronome tapping a foot
down every 15 s. Result: **14 cm of held pelvis travel, 2 re-plants a minute at
5.3 cm each.**

**And TWO postures, because one authored idle is a different statue rather than
a better one.** The bank's idles move about as much as the procedural idle
already does (6–13° against its own 6.9° sway and 14.8° head wander), so a clip
buys a POSTURE — and the value is in changing between them. `idleLoop`
(arms down) and `idleFoldArmsLoop` (elbow 93° against 30°) crossfade every
~21 s. `ClipToRigOpts` gained `headW`, and the postures pass 0: measured, letting
them own the head traded 14.8° of gaze wander for 5.5° of tilt, and the wander is
most of what makes a standing body read as looking at things.

Standing, over 58 s: chest 1.6° → 7.2°, upper arm ~0 → 56°, elbow 2.1° → 41.5°,
shin 5.0° → 24.2°, gaze kept at 13.8°.

**Two regressions the suites caught, both the same shape.** An aimed pistol put
the gun 0.119 m from the eye (budget 0.1) — the sights line up against the
CAPSULE's eye, which never sways, while the weapon rides the drawn chest, which
the pelvis carries. A body lining up a shot plants its stance, so the shift
squares up on `aimBlend`. And the standing posture stacked with the landing clip,
leaving the generated pose reading at 6%: the landing's weight is now worked out
first and the posture stands down for it, the same one-owner rule the crouch and
the gait already follow.

Goldens re-baselined twice, deliberately: the idle beat moved ~5 cm (the shift
itself), and seven scenarios moved **digest-only** — every sampled value inside
the 4-decimal contract, which is the standing lead-in leaving a sub-0.1 mm trace.

**Not looked at on real hardware.**

---

**2026-08-26 (branch `dhin`).** **A long fall stops being one frozen
pose, and learns that the ground is coming.**

Measured first, and the measurement is the whole story: a 60 m drop drew **one
pose for 170 straight frames**. `airTargets` saturates its fall weight at
`vy = −6`, which arrives half a second into any drop, so from there down every
bone is identical — and the pose it holds is the JUMP's throw: arms 43° BEHIND
the body and 24° out, elbows bent 29°, legs 11° FORWARD, head 30° down. Right
for the beat after a leap, wrong for the two and a half seconds after that.

`airDive` (17 frames, ~12 KB) is the opposite shape and the right one: arms
level and 38° out, elbows straight, legs trailing 22° back, head up. It ramps in
on `|vy|` — the honest measure of how long a fall has been going on, since it
keeps growing long after `airTargets` stopped listening — over a band that a hop
never reaches. Measured after: **2.5 m and 5 m falls are untouched**, 12 m leans
in partway, 60 m commits.

**And the driver that was missing: `PoseClipCtx.groundDist`.** A pose that wants
to brace for an impact has to know one is coming, and `vy` cannot say — it
reports the same number 60 m up and 2 m up. The rig already casts a down-ray
every posed frame for `grounded`; while airborne it now casts it `FALL_RAY`
(9 body heights, 15.75 m) instead and publishes the distance. That costs one
already-existing raycast and cannot change `grounded`, which compares the hit
against its own threshold either way — a raycast returns its FIRST hit, so
nothing inside the short range moves. The goldens confirm it: unchanged.

Content states the pacing in SECONDS to impact (`dist / |vy|`), not metres,
because the same 4 m is 0.14 s at 28 m/s and 0.66 s at 6. The dive hands back to
the landing reach between 0.45 s and 0.18 s out. Measured on a 60 m drop: a
smooth ten-frame handover finishing 0.13 s before touchdown.

**Reviewed the session's work while here, and found one miss of my own.** The
hover stance and its flight tip both pose the CHEST, and a weapon is seated in
it — the gait and crouch stances stand down on `wield` and the hover did not.
The gun suites do not fly, so nothing would have reported the muzzle swinging
with a flight lean. Fixed and pinned. Everything else checked out: `AnimState.FLY`
reaches no move (`moveFrame` tests membership, so a sixth value simply matches
nothing), the debug label resolves it by name, and the pawn's vault/wallrun/
ledge paths all return before the fly branch publishes.

**Not looked at on real hardware.**

---

**2026-08-25, later still (branch `dhin`).** **The pawn declares that
it is flying, so a hover no longer has to be guessed at from physics.**

Reported as "entering the hover looks real bad — our legs spread out and our
arms point behind us". The rig inferred a hover from physics alone: airborne,
`|vy|` under `HOVER_VY` (1.5), for `HOVER_AFTER` (0.45 s). That is right about a
body already floating and wrong about every entry into one — and worse than the
0.45 s it looks like, because a pawn climbing into a hover does it at
`FLY_SPEED` (8), so the test never fired AT ALL while it climbed. Measured on
the live pawn: the arm sat at **−58°** and the legs split **26°** for the whole
ascent, because what was drawing was `airTargets` — the JUMP pose.

`AnimState.FLY` is the documented answer to exactly this ("a pose that needs
info the physics cannot show rides the render-only intent lane",
`render/CLAUDE.md`), and it is free on the wire: `state` is a u8 carrying 0–5,
so a sixth value costs no format change and no PROTOCOL_VERSION bump. The pawn
sets it with its fly toggle; the rig hovers from that frame. Measured after:
the arm eases from standing to the hover stance's **−19°**, legs 11°, with no
jump pose at any point. The physics timer stays as the fallback for anything
that floats without declaring it.

**And a hover that is going somewhere now does something about it.** The stance
clip is a body hanging still, which is the right pose for exactly that and reads
as a mannequin being dragged at speed. Content adds a delta over it from drivers
already in the ctx: `speed` tips the torso in and trails the legs (chest −1° →
−15°, thigh +19° → −1° at `FLY_SPEED`), `vy` puts the nose up on a climb and
down on a dive (+18° / −17°, symmetric). The tip tops out at the pawn's own
`FLY_SPEED`, so a 26 m/s boost leans no further than a flight — a body folded
three times as far is a diver, not a flier. No new clips; nothing here needed
one.

`golden-parity` drops the `hover` scenario, using its own "deliberate
divergence" clause rather than dodging it: the shipped pawn can declare the
intent and the frozen fixture cannot, so the two now pose a take-off
differently on purpose. Everything else that scenario exercised is covered by
`jump arc` and `hard land`, which still match bit for bit.

**Not looked at on real hardware.** Six new tests; the framework one drives its
world by hand because the ORDER is the test — an intent has to land between the
sim step and the pose, and both runs must pose exactly once per tick or the
comparison measures an extra frame of easing instead.

---

**2026-08-25, later (branch `dhin`).** **A leg the foot IK is planting
is now the IK's WHOLE leg.**

Reported as "the legs bend the wrong way when crouch-walking" and "the feet do
not move properly walking, running or sprinting", and it was one bug with a
two-line cause. The solve wrote a thigh's PITCH and ROLL and left its TWIST
alone — which cost nothing for years, because the procedural gait states a thigh
as `{x, z}` and so does every overlay, so the y was always 0 and writing it
would have been writing a zero. A CLIP is not so tidy: `applyClipToRig` writes a
hip as a full quaternion, so an authored twist the solve could not reach simply
stayed on the bone while the IK drew the rest of the leg around it.

Measured on the drawn pose, clip on against clip off:

| state | thigh twist before | after |
|---|---|---|
| walk | 11.3° | 0.0° |
| run | 35.8° | 0.0° |
| sprint | 4.7° | 0.0° |
| crouch | **64.9°** | 0.0° |

A leg twisted about its own axis bends its knee sideways, which is why the
crouch — the deepest twist — read as the legs being broken outright.

**It was not only the pawn.** Every zombie has carried 15.5–18° of the same
twist since its walk was authored; the pawn's clips only made it big enough to
name. The fix is in the rig, so both are fixed at once, and the ARM IK had been
passing all three axes all along — this is the leg catching up.

Two measurements say it is right. The drawn LEG bones are now **bit-identical**
between clips on and off across 421 frames of walk/run/sprint/crouch (worst
component 7.1e-15), so the legs are exactly the IK's again and the clips
contribute the torso, arms and head they were scoped to. And a planted foot's
ground point moves **0.0 mm/frame** in every state — there was never a slide;
the phase/stride lock has been holding.

The goldens do not move: writing 0 over 0 is 0, so a body with no clip is
untouched. `packages/client/test/leg-twist.test.ts` pins both halves — a planted
leg carries no twist the solve did not put there, and a body past the IK's reach
(far LOD) keeps its authored hip, which is the one place that whole quaternion
was ever wanted.

---

**2026-08-25 (branch `dhin`).** **The pawn's stances are authored —
walk, run, crouch and hover — and the clip mechanism is now shared.**

Three clips baked (`walkLoop`, `crouchIdleLoop`, `levitateIdle`; +91 KB, table
now 364 KB across 13) and one already in the table reused: `sprintLoop`, which
the zombies' chase reads. `content/pawn/gait-clips.view.ts` is the policy;
`content/clips/rig.view.ts` gained the mechanism it shares with the zombie —
`RIG_STRIKE_P`, `applyGaitClip` (the footfall-aligned sampler) and `band`,
which replaced three inlined copies of `u*u*(3-2*u)` across two files that
could have been reaching for the engine's `smoothstep` all along.

**The pawn declares NO stride, and that is the whole design.** Two measurements
say so. Its legs are not on offer: inside the LOD near band the foot IK writes
`thigh`/`shin`/`foot` outright, so a locomotion clip's legs are overwritten
before they draw — what a clip gives a near pawn is the torso, arms and head,
with the far tier getting the legs for free. And moving the stride would be a
feel change nobody asked for: handing the rig `walkLoop`'s 1.31 m against its
own 3.2 m at a run takes the cadence from 4.4 steps/s to 6.0. So the clips ride
the phase the tuned stride already produces.

**Authority fades because the bank is authored for a human and the pawn is a
video-game character.** Playback rate is `(speed / stride) × duration`:
`walkLoop` runs 0.89× at 1 m/s and 3.66× at a sprint; `sprintLoop` 1.18× at a
walk and 1.95× at 11. So `walkLoop` owns the slow analog band it was authored
for, `sprintLoop` takes everything above it, and the authored share eases to
nothing by `SPRINT_REF` — measured live, the sprint's drawn chest is identical
with the clips on and off, while a 2.1 m/s walk gains 3.5° of authored lean.

**A held weapon takes the torso back.** A weapon is seated in the CHEST frame
(ADR 0024), so an authored torso rotation swings the gun: the live rifle and
pistol suites caught it at 0.086 m of eye-to-sights (budget 0.08) and 0.191 m
of grip separation (0.18). Both stances now stand down on `wield`. The crouch
stance likewise takes the torso FROM the gait rather than stacking on it —
two authored poses lerping one chest compound rather than blend.
`PoseClipCtx` gained `crouch` and `wield` for it, each landing with its first
reader.

Rejected on measurement, and recorded so nobody re-litigates: `crouchFwdLoop`
(a 2 s creep at 0.69 m/s — 3.55× over at the pawn's crouch speed) and
`runAnime` (feet 0.33 of a cycle apart, not half — no honest footfall). The
hover clip is the `Fly (dev)` toggle's, so it is the least valuable of the
four; it cost one line and ~25 KB.

**Not looked at on real hardware.** Nine new tests pin the policy by INFLUENCE
rather than by pose, so a re-bake does not re-baseline them.

---

**2026-08-24 (branch `dhin`).** **Three animation bugs, one shape: a
pose handed between two owners who disagree.** The foot IK's swing memory
across the airborne gap, the jump clips' torso authority across the apex, and
the VRM retarget's hand correction across a missing bone. None was visible to a
test until the thing each actually breaks was measured — and in all three the
drawn skeleton could not tell you, because a clamp, a blend, or an identity
quaternion had already swallowed the evidence.

**The hands were bent outwards because the avatar has no fingers.** The retarget
builds a per-bone correction mapping the VRM bone's local limb axis onto the
prim's, read from where each skeleton puts that bone's CHILD. The pawn's own
skin, `body.vrm`, is a 21-bone Mixamo rig that stops at the wrist — no finger
bones at all — so `leftMiddleProximal` resolved to nothing and the hand fell
back to an IDENTITY correction. Identity asserts the two skeletons' bone axes
already agree; they never do. A prim hand runs down its own −Y, a VRM hand runs
outward along the arm, so both hands drew **90.0° out** — pointing forward from
the wrist while the arm hung down. The forearms were exact in the same frame,
because THEIR child (`leftHand`) exists. Prims were never affected: only
avatars are retargeted.

A bone whose child is missing now falls back to the axis it ARRIVES on (a
normalized bone's own `position`, rest rotations being identity — and a hand
continues its forearm), paired with the same roll pin every other bone gets.
Measured on the stock avatar: **90.0° → 0.0°** on both wrists, palm roll 0.0°
too, and 0.03° worst across a walk — the correction is a bind-time constant, so
it holds in every pose. The 51-bone rig then beside it as `body-dhin.vrm` (and
since promoted to `body.vrm`) measured byte-identical before and after: it takes
the thumb-pinned path, untouched.
True leaves keep identity deliberately — that is where the shoulder-stub lesson
lives.

That finger-less rig was the only one of the six VRMs in the repo without
fingers — all four zombie skins carry 30 each — so this was the player's own
hands and nothing else's. **The pawn has since been swapped onto the 51-bone
rig** (the old Mixamo skin kept beside it as `body-alt.vrm`), which both
articulates its fingers and takes the thumb-pinned path instead. The fix stays
where it is: `body-alt.vrm`, any Mixamo-derived VRM, and anything loaded through
`?avatar=` still land on the missing-child branch.

The site's fake VRM had zero-length bones — every node at the origin — so it had
no bone AXES, and a skeleton with no axes has none to get wrong. It carries the
shipped rig's real T-pose offsets now, finger-less on purpose (that is the shape
the wrist test needs), and the wrist test fails at 89.99° without the fix.

**…and then the hands were paddles, for a second reason.** With fingers finally
present, the bone map drives ONE joint per finger because the prim rig has one
bone per finger — a VRM has three. The two joints below each knuckle were mapped
by nothing, and `fingers` on the prim is the middle/ring/little BLOCK, so the
ring and little had no driver at all. Measured on the new avatar at idle: 39.5°
at the index knuckle, 44.2° at the middle, **0.0° at all ten other joints**. Two
bent knuckles and three dead-straight fingers.

Not a missing pose — `HAND_RELAX` has been applied to every prim hand all along.
The curl existed; it stopped at the knuckle, on the one skeleton with somewhere
further to go. So each driven knuckle now lends its bend to the joints under it
(1.0 to the middle joint, 0.6 to the tip; 0.6/0.4 for a thumb, which opposes
rather than curls), and ring and little take the middle's whole — which is what
that block already means on the prim. The bend is measured from where the
retarget RESTS each knuckle, not from identity: a driven knuckle carries both
skeletons' axis corrections, which is why a straight-fingered idle measures
39.5° where `HAND_RELAX` asks for 20°, and lending that offset down the finger
would splay it.

Idle now reads 20/20/12 on the index, 29/29/17 on the middle, ring and little,
7/5 past the thumb knuckle — a soft curl, and the trigger finger straighter than
the rest because `HAND_RELAX` says so. The propagation is exactly linear in the
driver, verified at two different angles (0.35 and 0.5 rad, both landing on
their authored value to a tenth of a degree), so a pistol grip's 1.32 rad closes
to 76°/76°/45° — a fist. Local rotations only: three-vrm's normalized→raw copy
reads them against rest constants captured at setup, so no matrix is maintained
by hand and the pass rides the avatar's own distance stride.

Every mapped bone on the new avatar now aims within **0.0°** of where the prim
aims it, soles flat to 0.0°, head level to 0.0°; the fit auto-scales 0.9223× and
drops the hips 19 cm (its legs are 40.8% of its height against the prim's
51.7%), leaving 4.4 cm of foot offset that varies by 0.2 cm through a walk — an
offset, not a slide. What is left is the FACE: the asset ships 17 blendshapes
(blink, visemes, emotions, look directions) and nothing drives any of them, so
prims blink and avatars never do.

**The torso tilt was four authority handoffs in one jump.** The upper body
tilted forward, back, and forward again through a flight. Both air clips CURL
the torso forward (chest −0.29 to −0.37 rad) while the procedural air pose
leans it BACK (+0.14 at a running jump, where the stride leap owns it) — so
every fade of clip authority swung the torso across that gap, and there were
four: in at launch, out at the apex (which was "deliberately nobody's"), in for
the fall, out again as the fall sped up. Measured on the shipped pawn, the
drawn back line made arcs of **+9.9°, −21.3°, +19.2°** inside one jump, and a
drop from height rocked 20° back mid-fall with nothing physical under it.

`content/pawn/pose-clips.view.ts` now gives the torso ONE owner from launch to
touchdown — the takeoff gather crossfading into the falling hold across the
apex (the two poses are 0.08 rad apart at the seam), with the second blend's
weight compensated so the procedural share stays at exactly 1 − AIR_AUTHORITY
right through the handover. The fast-fall release is gone: it was written to
hand back the landing reach — legs down, arms out — and the call it guards sets
`legW: 0, armW: 0`, so all it could actually release was the torso. The apex
still belongs to the procedural tuck for the LEGS and ARMS, which is where that
beat's value was; nothing had to be switched off for it. Same jump now: **one
arc, +12.1°**, and a fall holds its back still (< 4° of travel through the
middle of a drop, against ~20°).

This is the ARMS lesson already in that file — clip arms made four reversals a
jump, so the arms went to one owner — applied to the other bone group. The
goldens did not move, because content's `poseClip` rides on top of the pipeline
they pin. `site/test/pawn-landing.test.ts` grew three tests: the torso's
authority is CONSTANT across the flight (measured by influence, not by pose),
the apex still hands the legs and arms over, and — on a real timeline with the
live pawn — a flight makes at most two torso arcs and a fall holds still.

**The landing leg-kick was the foot IK remembering a swing from before the
jump.**

Land from a height or at speed and one leg would sometimes shoot out straight
and hold there for a fifth of a second. The foot IK's swing memory — `lift`
(where the foot left the ground) and `swingFrom` (where in the gait cycle it
left) — outlived the stretch where the IK is switched OFF: rig.ts's `wantIK`
reset clears `planted`/`hasTarget` and nothing else. So the first grounded
frame resumed a swing that had ended before the jump, toward a world point the
body had since flown metres away from — and when `swingFrom` landed ahead of
the cycle position, the swing's smoothstep went NEGATIVE and extrapolated the
target away from the ground instead of interpolating to it. `solveTwoBone`
clamps an unreachable target, so what drew was a locked leg pointing at
nothing. A fresh foot now restarts its swing from the last drawn ankle
(`rig/foot-ik.ts`): a real position, no raycast, and `s` starts at 0, so the
first IK target IS the pose the air left behind.

Measured over 144 landings (3 speeds × 24 heights × 2 phase offsets), worst
foot target past the leg's own reach: **2.223 m mean / 8.740 m max / 96 of 144
over half a metre → 0.082 m mean / 0.408 m max / none over half a metre.** A
healthy running stride asks for 0.085 m. `landing-reach.test.ts` pins it, and
asserts on the TARGET because the clamp means a leg flung 8 m and a leg at the
end of a stride draw the same locked knee. Four goldens moved and were
re-baselined — leg bones only, and only at the beats just after the body comes
back to the ground (`landed`, the vault exit, the wallrun's t220, the mantle's
t430/470); everything airborne or steady is byte-identical.

**Neither has been looked at on real hardware.** Every number above is
headless, and a jump is a feel question — `jump arc` and `hard land` in
`/studio/anim/` are the beats. Two known residuals, both a different mechanism
from what was fixed:

- The remaining +12.1° torso arc is the AUTHORED leap: the push-off extends the
  body (`jumpStart` runs upright at p≈0.05–0.1) before it gathers forward. If
  that still reads as a rock rather than as effort, the lever is
  `ASCENT_CLIP_P0` — enter the arc at the extension instead of at the crouch —
  and it is a feel call, not a bug.
- A plant made at the very start of a gait cycle by a body already at full
  speed runs out of reach within four frames, and the early release's swing
  takes most of a cycle to catch up: a trailing straight leg, 0.41 m of
  over-reach on the fastest drops (2 landings in 144). That is the release
  curve's business, not the swing memory's.

---

**2026-08-23 (branch `dhin`).** **Authored motion reaches a body
through the muscles, and there is a tool for looking at it.**

**The bake keeps the bind pose.** A clip track holds a bone's absolute local
rotation stated in its OWN bind frame, and 23 of the 24 bones rest in
non-trivial ones (`upper_leg.L` ~180° about X, `shoulder.L` a full axis
permutation) — so the old table was un-retargetable *in principle*, not merely
unfinished. `CLIP_REST` fixes that. The root channel (`hips`) is now held out of
`tracks` structurally, so no consumer can pose a joint with it by accident
(ADR 0004). Two bugs fell out: `root` is a childless SIBLING of `hips`, not the
skeleton root; and the key function silently collapsed
`IdleTalkingLoop@70`/`@88` into one entry, baking 116 clips into 115.

**Two studio tools now, not one.** `/studio/clip/` is new: the whole bank on its
own skeleton, source beside the retargeted doll, 116 clips grouped and
filterable, ✓ marking the 12 that ship. Joints commanded past their cone are
tinted and named — which is how we know `zombieScratch` asks the spine for far
more than its ±0.5 rad. `/studio/anim/` grew an **avatars** toggle (VRM skins,
as the game draws) and a **Creatures** group staging a real zombie.

**Shipped 3 clips (94 KB); 116 surveyed** to a gitignored studio-only table.
Surveying and shipping are different questions: `content/` is sim domain and
inside the CONTENT stamp, so a clip nothing reads weights the stamp forever.
The shipped table briefly held twelve, nine of which had no reader — 224 KB of
motion nothing could play. Trimmed to the three a consumer actually reads
(the scratch and the two walks); the survey is where the other 113 live.

**The retarget is derived, not authored** (`content/clips/retarget.ts`).
⚠ `docs/animation-scale.md`'s own stated check — "rest maps to rest" — is WRONG
for this pair and produces arms a quarter-turn out: the source rests in a
**T-pose**, the doll rests **arms-down**. Legs and spine agree, so the error is
silent in half the body. The reference is stated instead (source rest ↔ the
doll's T-pose), and the real check is that every limb points where the source
points it. The doc has been corrected.

**The pawn's whole jump is authored** (`content/pawn/pose-clips.view.ts`) —
takeoff, air and landing, each on its honest driver, all at content altitude so
the goldens never move. The ASCENT plays `jumpStart`'s extension→tuck arc
driven by vy against the pawn's own JUMP_VELOCITY (imported — one definition);
the EARLY FALL holds `jumpLoop`'s tuck, released as the fall speeds up so the
procedural landing reach returns before a landing can register. Both air clips
were REJECTED at first measurement and earned their way back used surgically —
the rejection was for replacing `airTargets` wholesale, and the apex plus the
fast-fall reach stay procedural because those parts are genuinely better. The
APEX is deliberately nobody's: both clips fade to zero near vy 0, so the sim's
own APEX_HANG beat keeps the procedural tuck — and the apex-silence test
caught the fall tuck ramping in during the hang (a third visible at |vy| 0.3)
and moved its ramp clear. Running jumps keep the directional stride leap: the
clips fade with ground speed so a strafe jump still reads as a sideways vault.
`PoseClipCtx.airborne` became `mode: 'ground' | 'air' | 'hover'` — a hover is
also off the ground, and an air clip over the hover pose was the bug the
boolean could not express.

The second feel pass, all three complaints measured before touching anything:
the LEGS still pumped (riding the clip to its −131° tuck meant an 80° unfold
across the apex, then a refold for the fall) — the legs now play ONLY the
push-off, a crouch-flash at the launch instant sweeping to extension, then hand
to the procedural curve, and the fall never touches them; live, the shin makes
ONE reversal per jump (the push-off itself) where it made several. The
crouch-flash doubles as the ANTICIPATION beat the forward jump lacked, and the
spine still gathers at every speed. The ARMS went too far behind (−74° at
launch, the procedural throw, golden-pinned) — tempered in content instead: a
fixed lerp toward a mild ready-raise, peak backswing −0.82 rad from −1.07,
which preserves monotonicity so the flap cannot return.

The first FLAP, found by feel and fixed by measurement: clip arms reversed direction
FOUR times across one jump — every phase handoff swung them 0.3–0.4 rad against
the procedural air arms, which read as flapping wings. The air clips drive legs
and spine only now (`ClipToRigOpts.armW`/`legW`); the procedural arm curve is
monotone in vy and cannot reverse. Verified live: 0 arm reversals, and the one
shin reversal left is the authored extension→gather itself. The FORWARD jump's
share is the spine: the bank holds no real run-leap clip (`ninjaJump*` is a
−160° somersault tuck, `airDive` near-static), so the clip's direction-agnostic
takeoff curl now plays at every speed while the legs still yield to the
directional stride leap.

The LANDING half, from the previous pass: Only
the landing: measured, `jumpLoop` is a flat spine and a ±7° knee against
`airTargets`' vy-blended phases and apex tuck, and `jumpStart`'s push-off has no
anticipation window to play in (the sim applies jump velocity instantly). The
clip's authored compress is ~0.3 s — mud, five times the game's — so it is
TIME-WARPED: the game keeps its 0.06 s snap and the clip contributes its shape
(knee to −119°, spine curl, the recovery arm swing). Severity-scaled off the
rig's own SOFT→HARD ramp, which also means light hops get NO clip — a normal
jump lands under `SOFT_VY` and never fires a landing event, which is the
procedural absorb's job and stays it. The wield passes run after the seam, so
an armed pawn's weapon arm is re-claimed by its mount and the landing plays
legs-and-body — no gating needed. Content altitude, so all three golden suites
are untouched (`golden-parity` builds its live pawn from `pawnView()`, not from
`content/pawn/`). Watched in the studio: touchdown to deepest in 0.05 s, arm
swing peaking at +1.05 rad through the recovery, handed back by 0.46 s.
`PoseClipSource.stride` became OPTIONAL — a reaction clip must not hijack the
distance a gait covers per cycle, and the pawn is the case that forced the
split. `landT`/`landSev`/`airborne` joined `PoseClipCtx` with their first
reader, per the rule.

**A swiping zombie was playing the friendly wave emote.** `AnimAction.WAVE` is
`1` and the zombie fired `triggerAnim(1)` for its landed swipe; the rig looks an
action id up in a SHARED stock table, so the strike drew the wave over itself.
The id space is per-def by design — that is why two guns both call their shot
`1` — but a RIGGED def also hits the stock table, and the zombie was the one
entity that was both rigged and using low ids. The pawn had it right with
`ACTION_EQUIP = 32`. Zombie actions live at 32/33/34 now, pinned.

**The clip system moved to `content/clips/`** and its drawn half is shared. The
conversion was four unexported functions inside the zombie's gait file, which
was the copy-paste waiting to happen the moment a second consumer wanted one;
`clip-gait.view.ts` is 360 → 274 lines and holds only policy. `RigDef.gaitClip`
became `poseClip`, called ONCE after the state dispatch instead of once per
branch — so a new state needs no new hook. `RigDef.actions` lets content
register triggered poses, and `bakedAction` builds one off a baked table, which
retires `rig/clips.ts`'s euler format for everything new.

**The zombie yells when it first sees you** — the beat that had no body
language. `zombieYell` is the biggest motion in the bank (39° spine, 36° arm)
and it rides the REPLICATED anim lane rather than a script clock, because a
drawn pose driven from script state plays on the hub and nowhere else. An
overlay at 0.7 authority and cut to 1.2 s from its authored 3.71 s: measured
live, spine −54° → −71° at peak → back, ending exactly on time.

**The recipe is written down** (docs/animation.md): pick the lane, pick what
drives `p` — distance for locomotion, wall clock for idles, `vy` for airborne, a
physical envelope for reactions, a replicated trigger for acts — band on
`runFrac` not m/s, blend over never replace, and measure the clip first.

**The zombie shamble is an authored clip.** Two of them — `zombieWalk` and
`zombieWalk2` — picked per body by entity id, blended OVER the procedural gait
rather than replacing it, and faded out as a chase builds. Blending over is
what keeps the foot IK, the flinch overlays, the doll blend and the swipe all
working on clip-driven legs. Sampled on the rig's DISTANCE-driven phase so the
feet cannot slide, each clip declaring its own metres-per-cycle and its own
heel-strike point (the foot IK plants on a fixed schedule and a clip that
strikes elsewhere plants a foot that is still swinging). Verified live: two
adjacent ids walk with strides 1.45 m and 1.87 m, phases 1.48 and 5.37 rad, and
opposite limps. `/studio/anim/` → Creatures → `zombie walk`.

**The swipe acts out.** `zombieScratch` drives the zombie's arm motors over the
authored reach pose and is cut by a physical condition — ragdoll, stagger,
clutch. A mixer cannot be interrupted; this can. Watchable at Creatures →
`zombie swipe, shoved`.

**A deviation cut was built, measured, and removed.** On a free swing the arm
already trails its commanded target by a **median 1.52 rad, peak 2.60** — the
noise floor is the whole range, so no threshold separates a shove from spring
lag. Recorded in code so nobody re-adds it.

**The mixer path is gone** — 262 lines out of `render/avatar.ts`, on the second
attempt. The first one broke the game and the cause is now diagnosed rather
than guessed: `retarget` writes a VRM's NORMALIZED bones, the mesh is skinned
to its RAW ones, and `autoUpdateHumanBones` is the only bridge between them.
The rewrite set it false, so every write still happened and every normalized
assertion still passed while the body froze in bind pose at the origin.

What made the retry safe was building the detector FIRST. The fake VRM had no
raw skeleton and no flag, so that branch never ran headlessly — which is how a
broken build passed 1,110 tests. It models both now, and the detector was
proved by reintroducing the exact shipped line and watching two independent
tests go red before deleting anything.

**Known gaps.** The clip viewer and the acting tier have been watched in the
studio on this machine, and the game boots with its avatars driven and placed
(player hips tracking its body, 9 bodies replaced at `?mode=sandbox&horde=8`) — but
the swipe has NOT been felt in gameplay at speed, and feel is not a thing tests
answer. `zombieScratch` exceeds the doll's spine cone, so it acts out flatter
than it reads raw; whether that is acceptable is an eye question. Phases 0 and 5
of `docs/animation-scale.md` are untouched.

---

**2026-08-23, earlier (branch `dhin`).** **The game has modes, bodies are a
switch, and the avatar finally has an LOD.**

**Modes.** A mode owns the POPULATION layer and declares which HUD it wants
(`content/modes/`, ADR 0042); `content/world/world.ts` keeps the map and ends
in one `seedMode` call. Two of them: `survival` (the Director and its waves —
the default, and the only thing a match runs) and `sandbox` (a fixed field, no
Director, no round card). Picked with `?mode=` or Settings → Gameplay, which
writes the choice and reloads, because the population authority is decided once
at boot. Pinned by `site/test/modes.test.ts`: one authority per mode, sandbox
places its exact count with `band` on every body, the field grows as √n.

This restores a MEASUREMENT, not a toggle. `?horde=N` had been dead above ~61
since ADR 0036 made `target` a ceiling and `ffcd6ea` deleted the static field,
so `docs/horde.md`'s sweep gate and `quality.view.ts`'s whole preset ordering
rested on a command that silently measured the shipped hundred. The spelling is
now `?mode=sandbox&horde=N`. **No live row in `docs/horde.md` has been
re-taken.**

**Bodies.** Settings → Graphics → Bodies (or `?avatars=off`) turns every skin
into the prim rig underneath it on the NEXT FRAME in both directions —
`AvatarSync` polls the key the way `render/audio.ts` polls its volumes.
Render-only by construction, so unlike the mode it is legal in a match. The
pawn's VRM is **on** now: the 2026-08-14 argument for prims was an argument for
a toggle, not for shipping the game looking like its own debug view.

**The avatar LOD** (docs/animation-scale.md phases 1 and 4). It strides on the
rig's own distance bands, tears the skin down past 50 m with 8 m of hysteresis,
and is frustum-culled against a sphere that follows the body rather than the
bind-pose bounds it used to be culled by — which is why culling was off
entirely before. **870 draws → 112** at `?mode=sandbox&horde=800`, same 823
entities, against the prim pool's 57.

**Clips are a key table now, not a GLB.** `site/test/clip-bake.test.ts` (opt-in,
like `blueprint.test.ts`) turns any of `animlib.glb`'s 116 clips into
TypeScript; `content/creatures/clip.ts` is the sim-domain sampler all three
future consumers share. One clip is baked so far. Nothing declares
`attackClips` any more, so the 6.9 MB bank stopped shipping — **build 38 MB →
31 MB**.

**Where the frame actually goes**, measured on real hardware at ~100 bodies:
avatars 30 fps against prims 120, and at 30 the panel reads sim 10.0 ms ×2 ·
rig 2.7 · avatars 7.0 · gpu 10.1. **No single villain** — which is why `?gfx=low`
moves it by ~5 fps, and why a crush drops to 30 with prims too. The HUD grew
the rows that say so (sim / rig / avatars / cpu, with `×N` when the fixed-step
accumulator runs more than once).

**Known gaps.** The 50 m swap and the frustum culling have **NOT been watched on
a screen** — headless GPU is SwiftShader and lies about both. One menu
combination is under the legibility floor: 640×480 at a 200 px inset, 45 px
against 48; narrow, real, older than this change, and pinned rather than hidden
(PLAN §3 carries the remedy). The zombie scratch clip cannot start —
`driveClips` is gated on a state only `driveClips` sets (PLAN §3).

**2026-08-19, evening (branch `main`).** **The plaza has buildings.**
Three warehouse-grammar shells sit at the inner spawn ring so the thinned
horde does not leave an empty tarmac: a 3-level open car park at
`[-56, 0, 22]` (columns + 15 % switchback, L1 underside 2.9 — clear of the
walker band), a one-storey workshop at `[50, 0, -22]` with a permanent west
truck bay, and a two-storey office at `[40, 0, 36]` with a 2.4 m west door
and an interior stair. Extra `deagle` / `combat-pistol` / `rifle` plus
crates/drums are staged inside; the platform opening guns stay first.
Director skips the office AABB (and still the warehouse); car park and
workshop stay spawnable. Pinned by `site/test/buildings.test.ts`. Horde
counts and plaza rest (52–78 m, 8–20 s) are unchanged. **Not watched on
hardware** — drive the ramp, walk the stairs, confirm the rest silhouette.

---

**2026-08-19, later.** **The second lag hunt —
protocol v10** ([ADRs 0037–0040](docs/decisions/)). Two live reports ("too
much delay when we shoot", "he died to a zombie he couldn't see") were
measured headlessly against the shipped world, and four defects fell out.

**Every connecting shot was resolved twice in a match.** The hub runs the
shooter's weapon script (authoritative) and the shooter's replica runs the
same script and sends `reqHit`; the hub sequenced both. One trigger edge,
two hit ops, double damage — and only sometimes both connected (the client's
view trails the hub's), so damage was a coin flip on the network. The
shooter's replica is now the ONE resolver for a client-held source
([ADR 0037](docs/decisions/0037-a-shot-is-resolved-once.md)), which is also
what-you-see-is-what-you-hit for free; `reqHit.source` is bound to the
sender. Nothing had caught it because no match test pulled a trigger —
`site/test/hit-once.test.ts` now does.

**A hit on a hub-held target paid the op margin for nothing.** `applyOp`'s
hit dispatch is inert on every client for a hub-driven creature — yet the op
was stamped `tick + margin` like any other: 233 ms measured on a LAN lobby,
400 ms (the cap) in a mixed one, on every shot at a zombie. Those hits are
now applied hub-locally at the next tick and never broadcast (same ADR); the
reaction rides the state lane, which is where a zombie's truth lives anyway.

**The op margin was a ratchet.** It decayed only while EVERY fresh report
beat a comfort bar — a conjunction one high-RTT client falsifies forever —
so a LAN lobby parked at 13–15 ticks and a mixed one pinned at the 24-tick
cap for its whole life. It now decays toward the largest measured NEED
([ADR 0038](docs/decisions/0038-the-op-margin-tracks-need.md)): a LAN lobby
settles at ~8 ticks, and a lobby recovers within seconds of its worst link
leaving. The live margin rides the pong onto the dev panel
(`op margin` row), so a laggy-lobby report can name its cause.

**Remote creatures were drawn a full pipeline behind truth** — 150 ms of
information age at 120 ms RTT, 280 with loss, against a 1.3 m attack window
a lunge crosses in 181–380 ms. Match replicas now LEAD their stream puppets
by 4 eased, root-rigid ticks
([ADR 0039](docs/decisions/0039-the-puppet-leads-the-stream.md),
`SimConfig.puppetLead`, session-enabled) — zeroed on teleports and RAGDOLL,
capped, and pinned yank-free where raw extrapolation (tried before) yanked.

**The corpse dissolve was dead code in a match** — it read script state,
which never reaches a replica; corpses stayed solid until the despawn pop.
The brain now levels `AnimFlags.DEAD` (the last free bit) and the view runs
the same fade curves off replicated facts
([ADR 0040](docs/decisions/0040-a-corpse-tells-its-story-on-the-anim-lanes.md)).
En route, the new source binding exposed that four tests spoke a field
(`attacker`) the protocol never had — corrected to `source`.

**991 tests green** (six new pins), typecheck and check clean, CONTENT
re-stamped. **Not watched on hardware:** the puppet lead is a FEEL change
shipped on measurement alone — ADR 0039 names what to watch (a lunge, a
dead stop) and the one-line off switch; the margin's new equilibrium and the
replica dissolve also deserve one live look.

---

**2026-08-19.** **Anim-lib clips on the raw skeleton.** Mixamo-rest bake
(`parentRestWorld * q * inv(boneRestWorld)`), mixer on the VRM skin,
`autoUpdateHumanBones` off. Rise in the plaza, two walks, MeleeHook on
swipe. Felt live: retarget holds; gait no longer hitching on turns.

---

**2026-08-19.** **Close-in is meaner. The plaza still rests.**

Fog-range smell (20 m, the sleep line) starts a walk-in. Gaze/lurch
stays 12 m. Far bodies still spawn at 52–78 m and rest 8–20 s — that
standing crowd is the look. Personality + a staggered surge so a pack
is not one metronome. Gaze/lurch still 12 m (the expensive ray).

---

**2026-08-19.** **A tank is no longer a one-tap,
and three drops bring the one-tap back on purpose.**

`HEADSHOT_LETHAL` used to dump the bar on every variant, so HP and
headshot-mult were invisible at the dome. Tanks and supers never dump
now (2 / 3 deagle heads at wave 1). Normals dump through wave 6, then
a head is 2.2×. HP grows +4% a round, cap 1.5×.

Kills after wave 3 can leave a walk-over orb: insta-kill (20 s),
double damage (25 s), or bullet time (8 s, horde at 0.35×). One on
the ground, one buff at a time. The notice strip names it in solo.

Pinned by `site/test/variant-combat.test.ts`. Not felt live.

---

**2026-08-19.** **The breather countdown no longer
sits on the score, and a phone can look without shooting.**

The round card's meter row was 3 px tall — sized for the progress bar —
and the breather painted `15s` with a 13 px numeral in that same slot, on
the same right edge as the score. Both glyphs shared pixels. The row is a
number tall now; the bar is a 3 px mark *inside* it.

A handheld also gets a combat pad: Xbox face buttons (Y next · X
reload · B crouch · A jump) and two trigger circles (LT aim, RT fire)
above the magazine. The left stick is drawn under the walking thumb,
not parked in a corner. Hold AIM to look while ADS; Settings → HUD
has tap-to-toggle aim. A phone's Controls page drops keyboard binds.
Look is look again; a look tap still interacts when the crosshair says
so. Desktop and a laptop touchscreen keep the looking-thumb trigger.

The input layer is still not a binding device ([ADR 0035](docs/decisions/0035-a-thumb-is-the-left-stick.md)):
`padAt` names the action id, `hold` presses that verb's own binding, and
several marks can be down at once.

**Not watched on a phone.** The overlap, the pad boxes and the wiring are
pinned. Whether a 56 px JUMP is comfortable under a walking thumb is a
hardware question.

---

**2026-08-19 (branch `dev`).** **The two-branch audit, applied.** A
fifteen-agent review of what `akuma` and `mp-horde-improvements` merged in,
then a second pass on the wave lane after the first one's wave agent died
mid-run — which is the one that mattered, because it found the things no gate
could see.

**The wave system was scoring the wrong thing.** Kills were inferred from
entity counts falling, and six things remove a wave body while two are deaths:
a pawn teleporting 500 m every 400 ticks, firing ZERO shots, reached wave 9
with 2,310 points. Deaths are reported by the creature that dies now
([ADR 0036](docs/decisions/0036-a-wave-is-a-quota-and-a-clear.md)), through a
world-keyed ledger — no framework lane, the same shape ADR 0027 gives the
attack budget. `?horde=0` also locked the game at wave 1 forever (`0 >= 0` at
the hard cap), and the tank and super ramps produced their first body one and
two waves after the gates that name them.

**The wave lane now has its own module** (`content/creatures/waves.ts`) instead
of being pasted at the bottom of `kit.ts` at module-scope indentation, and its
own tests — it had none at all.

**The corpse dissolve was inert on every shipped zombie.** `ViewDef.fade`
drives prim instances; `avatar.ts` zero-scales exactly those prims for anything
wearing a `.vrm`. A corpse lay solid for 396 ticks and popped in one frame —
the failure the feature was written to remove, 3.6 s later than before. Skinned
meshes now dither out off a uniform.

**`makeZombie` is a factory rather than a fork.** `zombie/entity.ts` went from
1,000 lines to 84; it never called the factory extracted from it, 40 constants
were name-and-value identical, and the two had already drifted — the corpse
clock landed in one and not the other, so three of four zombies in a wave ran
the code it replaced. Verified by running both defs side by side for 1,400
ticks through hunt, wounding, death and despawn: identical at 140 samples.

**A blur releases the thumbs.** An app switch returned a phone player mid-walk
with the trigger held; the handler cleared the on-screen buttons and left the
sticks latched.

**The kit no longer knows what a director is.** Two IIFEs scanning every entity
for `defName === 'director'`, twice per frame, moved to the site behind a
`hudExtra` selector.

Also: the wave card gained round progress and a breather countdown, and is
SUPPRESSED in a match — the hub claims the Director, so every client read a
frozen number. Nine `portable-ok` escapes gone, the four zombie views became
one, `despawnOnDeath`/`relaxFloor`/`WAVE_HEAL_HP`/`drawnRoot` deleted as
unread, and six documents corrected that described a game this is not.

**971 tests green**, typecheck and check clean. **Not watched on hardware** —
the dissolve, the slack limbs, the wave card and the touch fix are all things
tests cannot see.

---

**2026-08-18 (latest, branch `dev` — off `main`, NOT deployed).** **`dev` is
the confluence: `mp-horde-improvements` + `dhin`'s review round + `akuma`'s
mobile and corpse work, all on one tree.** Three branches that forked from the
same commit (`27ab945`) and never saw each other. What the merge had to decide,
written down because none of it is visible in the diff:

- **ADR 0033 was claimed twice.** `dhin` used it for "a headshot death may not
  go to zero tone"; `akuma` used it for "a thumb is the left stick". The thumb
  moved to **0035** — the headshot ADR was cited from `packages/body` and from
  0034, so it was the expensive one to renumber.
- **Two corpse systems.** The wave work retired a body on a flat tick count off
  `ragTicks`; `akuma` built a rest-gated `retire` clock that dissolves and also
  retires severed limbs. `akuma`'s survives, and `despawnOnDeath` is now
  vestigial in `content/creatures/zombie/entity.ts`. **The variants in
  `zombie-brain.ts` still run the flat path** — see the caveat below.
- **Two combat pistols, both kept, deliberately.** `akuma` re-skins the DEAGLE
  with `combatPistol.glb` (view-only; it keeps its tuned ballistics). `dev` has
  a separate `content/weapons/combat-pistol/` weapon with its own entity, SFX
  and first-person viewmodel. They are two guns until somebody looks at both
  and cuts one.
- **`ModelSkin.clips` settled on the array form** (`{ name, onAction }[]`),
  since it lets one clip answer to more than one action; `akuma`'s record form
  was ported. `models.ts` kept `dev`'s placement half (viewmodel, holster,
  glue-to-hand, bore align) and gained `akuma`'s `useRig` bone-hiding, so a
  skinned weapon that also has a rig draws prims only until its GLB lands.

**KNOWN INCONSISTENCY, not yet fixed:** the normal zombie retires through
`retire`/`gone` and dissolves; the three variants (`zombie-tiny/-tank/-super`,
which share `content/creatures/zombie-brain.ts`) still pop on the flat
`CORPSE_LINGER` path, because `akuma` never had `zombie-brain.ts` to change.
Porting `retire` into the shared brain is the obvious next job.

Also on this tree: **a ruined limb goes SLACK rather than coming off.** Every
zombie wears a `.vrm` now, and the avatar retarget is rotation-only onto a bone
welded to its parent, so a severed arm cannot travel — it stayed on the
shoulder copying the rotation of invisible debris. Dismemberment is not deleted,
it is opted out of: `LIMB_DETACH` is a default and a spawn overrides it with
`{ detach: true }`, which is how ADR 0015's own tests still pin it.

**NOT GREEN.** Nine failures carried in from `mp-horde-improvements` and
untouched by any merge: an orphaned `interestRadius` hub test, five `horde` and
two `director` tests that assert the bootstrap population the wave work
deleted, and one `items` stow regression. Two typecheck errors, same origin.
**Nothing on this tree has been watched on hardware.**

---

**2026-08-18 (latest, branch `dev` — off `main`, NOT deployed, UNCOMMITTED).**
**The review round's last four findings landed**, and the interesting one was
the live regression: `PART_SNAP_M` judged a part on its own segment length, so
honest whole-body ballistic motion — every limb travelling with a launched
root — read as thirteen simultaneous teleports and remote ragdolls stepped at
raw sample rate instead of interpolating. It is measured **relative to the
root** now, on both call sites as
[ADR 0034's addendum](docs/decisions/0034-a-local-teleport-snaps-the-render-window.md)
asked, and the gate scales with the body (ADR 0007) so a giant's limbs stop
reading as teleports for being big.

Worth knowing before trusting it: **the two lanes do not gain equally.** The
puppet lane gains most — its root bound is 2 m per 50 ms sample and a
ballistic body at ~21 m/s stays under it, so the residual saves every limb.
The local lane gains less: at 60 Hz a body flying fast enough for its limbs to
clear the gate usually has a root over it too, and a root teleport must still
condemn the whole assembly or a placed body's limbs (residual ~zero) would
sweep the entire distance. ADR 0034's knowingly-accepted cost survives intact.

The other three: `PAWN_RATE` refuses garbage at parse (`PAWN_RATE=full` became
NaN, and `tick % NaN === 0` is false forever — the contact lane silently OFF
while the operator believed they had set a rate, which inverts any A/B from
that session); the lag pipe's HUB half is shared as `buildPipe`, closing a
divergence where one suite paid loss/RTO downstream and the other never could;
and `parity.test.ts` carries ADR 0032's D5 scope note, which the ADR promised
and never got.

**891 tests** green across six suites, typecheck + check clean. This tree
stamps **`c3f177fa39f4cb0d`**. **Goldens unmoved** — the four new
`teleport-snap` cases were each verified to FAIL against the old classifier,
so they bite. **Nothing here has been watched on hardware**, and the whole
subject is a render-window change, so that is the caveat that matters.

---

**2026-08-17 (latest, branch `dev` — off `main`, NOT deployed).** **Corpses
stopped flying: the headshot death's zero tone was a solver blowup**
([ADR 0033](docs/decisions/0033-a-headshot-death-may-not-go-to-zero-tone.md)).
A live "sometimes a body just goes flying in the air" report was chased with
a sweep instead of a theory, and it was never random: on the shipped zombie,
**head kills launched 7 of 8 seeds (worst 160.9 m/s, a part 3.20 m up half a
second after the corpse landed); chest and leg kills, 0 of 8.**

`behaviors.ts` dropped the death drain to a literal `0` for a head wound.
Zero tone takes `world.ts`'s `relax` path (stiffness 1e-9, damping 0), so
every joint went FREE on the death tick — and a doll carrying momentum into a
free 13-box chain with hard angular limits pops on ground contact. Two
conditions, both required, which is why it read as random: a head-zone kill
**and** a body that was moving. The player pawn has it too (standing 0/6,
walking 6/6) — which is exactly why the existing headshot test never caught
it: its harness stands still.

`HEADSHOT_DRAIN = 0.5` (half the ramp, never zero) → **0/8, worst 6.5 m/s**,
a chest death's own number. The read survives: `wound === 0` still skips
`pressWound`, so the corpse never reaches for its wound. **Not a dial to
shade** — 0.25 is back to 6/8, and a fast ramp to zero measured *worse* than
the bug (318 m/s); the ADR tables ten rejected fixes with their numbers,
including two that would look obviously right (rigid-body damping; a
per-tick velocity clamp) and are not. `reaction-identity.test.ts` pins it
with a WALKING pawn and fails at 79.6 m/s without the fix.

**And the second report, same sitting: "floating limbs in the air, very
briefly — flickering in and out, out of place"**
([ADR 0034](docs/decisions/0034-a-local-teleport-snaps-the-render-window.md)).
Also not random, and not the same bug. `sampleBodyPose` is a raw prev→curr
lerp, so the render window is a CLAIM that the body travelled between those
points — and a script that *places* a transform makes it false: the body is
drawn strung out across the gap. `PART_SNAP_M` already states the doctrine
("snapped, never interpolated") and its own comment names dollCrash's re-lay,
but it was only ever applied on the PUPPET lane — **and solo has no puppets,
so solo had no guard at all.** Applying the same gate in the post-step sync:

| six-zombie fight, 2600 ticks | before | after |
|---|---|---|
| drawn limb sweeps (upright) | 167 | 18 |
| worst drawn sweep | **18.80 m** | 0.28 m |
| teleports left among them | most | **none** |

The source is the doll LOD's wake — a hibernating doll parks where it slept
while the capsule walks tens of metres on, then the pin re-lays all thirteen
parts in one tick. It reads as ARMS because `SLACK_ARMS = 0.55` holds a
walking zombie's arms at blend 0.45 permanently while spine/legs/head sit at
tone 1 and draw nothing — only the arms are listening when it happens.

**886 tests** green across six suites, typecheck + check clean. This tree
stamps **`1b22ff4afae50299`**. Goldens untouched by both fixes. **Neither has
been watched on real hardware** — the headshot corpse is now measurably less
limp on the way down (a feel change nobody has looked at), and the sweep fix
is by definition a thing you confirm with your eyes (C2/C3).

**Known, not fixed:** corpse limbs still move up to ~0.9 m in a tick once
bodies pile on each other — real motion (velocity matches), so it draws
correctly, but it is ADR 0033's solver pop surviving at smaller scale in the
multi-corpse case that ADR's single-body sweep never exercised.

**The `multiplayer` work below is MERGED into `main`** (through `ea256e6`) —
the "8 commits AHEAD, NOT deployed" framing below was true when written and
is not now. Its technical content is unchanged and still accurate.

---

**2026-08-17 (branch `multiplayer`, since merged to `main`).** **The lag
hunt: the doll left the wire, and four remote-playback bugs died measured**

---

**2026-08-18 (latest, branch `akuma`).** **`akuma` is level with `main`, a
phone now opens the game fullscreen in landscape, a thumb can work the menu,
and a held thumb is a held trigger.** The merge brought protocol
v9, the contact lane and the trimmed doll across (ADRs 0030–0032) with no
CONTENT-stamp conflict — `akuma` had no content divergence to conflict with —
and its tree is byte-identical to `main` at stamp `04fc376a0984f3fc`.

**The mobile shell is `site/display.ts`**, ported from the Axe Engine shell
(axe.schizod.io): fullscreen is requested from the first RELEASE gesture
(`touchend`/`click`, the only kind Android honours), the orientation lock hangs
off a real `fullscreenchange` rather than a `fullscreenElement` read that can be
stale, and returning to the tab re-arms the same path. It is a **no-op on a
precise pointer**, so a desktop player's fullscreen stays their own.
`index.html` gains `viewport-fit=cover`, `user-scalable=no`, the
`*-web-app-capable` pair, and `overscroll-behavior:none` so pull-to-refresh
cannot reload the game mid-play. Three invariants sit in
`site/test/display.test.ts`.

**iOS will not go landscape, and that is not a gap in the port.** iPhone Safari
implements neither `requestFullscreen` nor `ScreenOrientation.lock`, so it gets
the Add-to-Home-Screen standalone path and nothing more — the same as the
reference site, which does not force landscape on an iPhone either. Android is
where this works in full; iPadOS too.

**And the two thumbs now play it** ([ADR
0035](docs/decisions/0035-a-thumb-is-the-left-stick.md)): left walks, right
looks, no on-screen furniture. `input/touch.ts` is **not a binding device** —
the left thumb IS the left stick, merged inside `GamepadReader.stick(0)` through
a `virtual` hook, so every `stick` binding in the scheme reaches it with nothing
declared. `moveForward`/`Back`/`Left`/`Right` on foot AND `steerLeft`/`Right` in
a vehicle are already bound to LX/LY, so a thumb drives the truck for free. The
right thumb writes the one look accumulator the mouse and the right stick write.
`Engagement` grows a third latch (`focused && (lock || pad || touch)`) because a
phone has no pointer lock to satisfy the old two. Constants are the reference's:
split at 0.45, 55 px to full deflection, 0.005 rad/px look. The relative origin
is the load-bearing one — where the finger lands is centre, so a tap is zero.

**Still no touch furniture — but the drawn controls are reachable now** ([ADR
0035's addendum](docs/decisions/0035-a-thumb-is-the-left-stick.md)). The menu
button, tabs, rows, sliders and scrollbars are things the game already draws at
known positions (ADR 0017), and until now the only route to them was the DOM's
`click` — which a tap synthesizes only for the primary touch, only when the
browser did not call the sequence a gesture. So the menu button was a control a
phone could not press, and every other candidate for "tapping it does nothing"
(a 46 px target, the fullscreen transition eating the first release) sat on top
of that one. `TouchSticks` now offers each finger to the UI before it becomes a
thumb on a stick (`TouchUi`), and a claimed finger reports press, drag, release
and the tap — the tap through the same `onPointer` a click uses, so a finger and
a cursor cannot do different things to the same row. A claimed finger drives no
stick, no look and no shot; the menu is MODAL to touch while it is open; the
UI's tap test is TRAVEL only, because a menu press held for two seconds is still
a press. The phantom click stands down for 700 ms after a touch, exactly as
`mousedown` already did, or one tap opens the menu and shuts it again inside two
frames.

**The menu itself takes the gestures a phone expects.** A drag on a list
scrolls it directly (measured against where the finger landed, so the content
stays under the thumb rather than drifting); a drag across a slider scrubs it,
with the direction decided once past a 10-design-px slop so a slider can still
be scrolled past; a scrollbar thumb drags as it does for a mouse. The corner
mark is 56 px inset 12 on a handheld — 46/28 was a comfortable MOUSE target that
read as "too low" on a short screen — and `panelAt` now takes an optional single
panel, because the menu's own top-left corner sits under that mark on a narrow
screen and both surfaces reach the same front plane there, which made the
nearest-hit rule a coin toss for the one control that has to work in both
states.

**The looking thumb is the TRIGGER, held** ([ADR 0035's second
addendum](docs/decisions/0035-a-thumb-is-the-left-stick.md)). The tap gesture
fires one round on release, which is the deagle's cadence and not the rifle's —
`content/weapons/rifle` is full-auto, reads a HELD `use`, and could never be
worked one press per round. So `fire` is down while the thumb is down, and what
that MEANS stays the weapon's: the rifle hoses at its 6-tick beat, the deagle
edge-detects and fires once per press. Four lines in `pump`, nothing in
`content/weapons`.

The trade is that aiming and firing are one thumb, so turning while armed fires
— the alternative is cancelling the shot on the first slide, and then you cannot
track a target while shooting it. `ThumbTrigger` classifies each press ONCE on
the touchdown edge, so a thumb that landed on a car door never becomes a trigger
halfway (the tap still means INTERACT there) and one that landed on a zombie
keeps firing as the crosshair drifts. The release keeps its one-frame shot for
exactly one case: a press so brief no frame observed it, which is what a phone
dropping frames produces. That case is classified against the crosshair at the
release — the only frame-stale answer in the path, and the price of never eating
a shot. It is also the regression the existing wiring suite caught: without it, a
fast tap on something usable shot the door.

**Jump and reload still have no touch route.** Those need a button that does not
exist, which is the UI question ADR 0033 left open and this did not answer.
`pad.touched` stays false for a thumb, so aim assist, rumble and the Gamepad
settings page do not fire for a finger.

**None of this has been seen on a phone.** The claim, the tap test, the trigger
and the geometry are pinned across `packages/client/test/touch.test.ts`,
`touch-wiring.test.ts` (43 between them, 14 new) and
`site/test/ui-layout.test.ts` (4 new). What no test answers: whether a 56 px
mark is comfortable under a thumb, whether a dragged list tracks the finger the
way a phone has taught everyone to expect, and whether a held trigger under the
AIMING thumb is pleasant to play when the rifle's recoil compounds.

**Only the READOUTS were ever too big on mobile.** The report was "the UI is
much larger on mobile", and it was first read as a statement about the whole
interface: the shared `uiScale` floor was lowered from a flat 1 to
`1 / min(dpr, PIXEL_RATIO_CAP)`. That reached the health bar and the magazine
count, but it dragged the start menu and the corner button down with them —
and those two were correct at design size, because they are what a player looks
AT, standing still. The floor is a flat 1 again and `uiScale` is byte-identical
to what it was before the attempt, so both are back where they were on every
screen.

The correction lives in `hudScaleAt` instead, which is the only surface the
report was about. Its 0.3 damp was written for screens BIGGER than the
reference — furniture, the monitor, the 4K display — and applied downward it
inverted, leaving a phone's readouts at 1.0 while its viewport was under half
the reference height: 21 % of the frame's height against a desktop's 9 %.
Applied at FULL strength it overshot the other way, shipped at 0.5 and read as
too small on hardware. So the two directions are two numbers, which is the
honest shape — they were never one decision. `HUD_SHRINK_DAMP` is 0.7, landing
the health panel at 14 %, and it is the single number to turn if it moves
again. The physical legibility floor moved down with it and applies to the
readouts alone: at 0.65 on a 3x phone an 11 px micro-cap is still 21 physical
pixels. **At DPR 1 the floor is 1, so the clamp is inert and `hudScaleAt`
reduces to the expression it always had — no desktop moves at any height.** A
DPR-2 laptop shorter than 820 px moves by 1.7 %.

And a handheld **opens at the SHOULDER framing, not first person**. The orbit
starts at distance 0 by design, and every way out is a device a phone lacks —
the wheel, `Z`, the pad's VIEW button — so the deliberate first-person start was
a state a touch player could not leave. `MenuCameraRig` steps its own framing
index, so a touch player who ever gets a cycle button steps to WIDE exactly as a
pad does. Desktop keeps the 0.

**Unwatched on real hardware.** 14 tests pin the arithmetic
(`packages/client/test/touch.test.ts`), 3 pin the display rules and 6 pin the
scale policy (`site/test/ui-layout.test.ts`, which asserts the menu stays at
design size at every density and the readouts do not); whether the split, the radius and the sensitivity feel
right in a hand is a phone job, and no phone has held it.

> **Mind the `&&` in `npm test`.** The six suites are chained, so the first red
> suite aborts the rest: a red client suite hides body, server, ui and the whole
> 364-test site suite. Run the remaining four by hand before believing a
> green-ish summary.

**2026-08-17 (branch `multiplayer` — 8 commits AHEAD of `main`,
NOT deployed).** **The lag hunt: the doll left the wire, and four remote-
playback bugs died measured**
([ADR 0032](docs/decisions/0032-the-doll-is-not-on-the-wire.md), proposed —
built and running behind `trimPose`, default off). A live "laggy and buggy"
report was chased with instruments instead of theories:

- **Bandwidth, measured then cut.** The state lane is entirely player dolls
  (14.6 KiB/s per pawn, world ≈ 0), 91 % of it limb poses the common case
  never reads (ghosted + rig-drawn at full tone). `trimPose` streams the
  capsule alone while nothing can read the doll: **232.4 → 21.5 KiB/s per
  client at six players with the contact lane on** (hub egress 1394 → 129).
  `POSE_TRIM=1 npm run dev:server` is the dial; production default is off
  until the flinch edge is watched (the ADR's one open proof).
- **Four remote-playback bugs, each reproduced before fixing:** a trimmed
  doll free-fell (then got left behind — the carry is now rigid on the
  root); the playout cap sat below the run-ahead cap, silently bypassing
  the jitter buffer past 180 ms RTT; TCP retransmit stalls strobed the
  watched player (p95 decay forgot recurring spikes — now max-based);
  and the buffer read the tab's OWN boot/GC stalls as network delay
  (playout pinned at cap on a 12 ms link — now tainted across
  self-inflicted bursts, ADR 0030's doctrine applied to the lane it
  missed). Plus **the flail**: a limb re-entering the stream (hibernation
  wake, trim release) swept across the gap instead of snapping — the
  "zombie flails its arms" and "random limbs" reports, one seam.
- **The silent verdicts closed:** a possession-blocked `reqClaim` now
  answers with a targeted losing claim instead of stranding a phantom
  latch (the unfixed mirror of the spawn race), and `reconcileHeld`
  accepts the shorter part lists the settled-tail trim legally sends.
- **New instruments, kept:** `site/test/contact-lane-bench.test.ts` (bytes
  + hub ms on the shipped world), `site/test/close-quarters.test.ts` (the
  lag pipe with TCP-shaped LOSS — the scenario every continuity test
  skipped), the cliff sweep (`NET_SWEEP=1`: the input lane is clean to
  280 ms RTT and gone by 340), the `[jitter]` pin probe, and **`?netcap`**
  — a flight recorder with an on-screen badge that saves the last ~5 s of
  playback state to a JSON file on click/F9, no DevTools needed.

**883 tests** passing across six suites (+ opt-in benches skipped),
typecheck + check clean. This tree stamps **`14aa606f2a513239`**. The wire
format is unchanged (protocol v9); what the hub CHOOSES to send changed, so
hub and tabs must be the same build — the hello door enforces it.

**Nothing from this branch is deployed.** deadaxe.com still runs `main`,
which has none of these fixes — a live-session report from the deployed
site says nothing about this branch. Merging `multiplayer` → `main` is a
clean fast-forward and is the ship gate.

**Protocol v8/v9 notes below are unchanged** (ADR 0028/0030). The horde
review round below is still accurate.

> **The content-altitude guard is back ON** — it was off for this stretch of
> framework work (`npm run guard:off`) and restored at the end of it.

> **The largest owed item in the repo is EYES.** Everything from the horde
> plan's phase 2 onward — the Director, the loiter, the flow field, the
> population geography, dismemberment, wound gait, the gun poses, the
> flashlight, the whole post stack and the new sky — is headless-green and
> mostly unwatched. See **Owed to eyes** below; it front-runs everything.

---

## THE POLISH ROUND — the contact lane, the visible reload, and the race they found

**2026-08-16 (this session) · [ADR 0031](docs/decisions/0031-the-contact-lane-and-the-visible-reload.md) · rides protocol v9, no wire-format change.**

Asked for as "make it feel premium" after v9 landed well; two targeted
upgrades to what players actually look at:

- **The contact lane.** Other clients' pawns + possessed entities stream
  EVERY tick (`HubConfig.pawnRate`, default on, `false` restores the old
  wire) between the 20 Hz snapshots — a remote player carries ~2 ticks less
  latency and the stream puppet's interpolation window all but closes (it
  already spans the ACTUAL sample gap, so nothing needed retuning). Your own
  pawn/possessions stay at 20 Hz (the predictor lanes are untouched), the
  horde never rides it, a lone client sends nothing. ~30 KiB/s per remote
  pawn per client, bounded by the player cap.
  → `packages/server/test/pawn-lane.test.ts`
- **The visible reload.** A teammate's reload was audible and invisible
  (the pose weight needs the magazine countdown — script state, never on
  the wire). The guns now stream a RELOAD level on their own animFlags (the
  flashlight-latch trick), and the derive path reads it back through the
  new `WielderCtx.itemFlags` — present ONLY on derive calls, deliberately
  not a Ctx read (wire-arrival ticks differ per replica; a neutral script's
  sim state reading them would desync). The remote gun swings to the
  magwell and back; the rig's hands follow for free.
  → `site/test/reload-remote.test.ts`, driven through the REAL route
  (spawn → auto-pickup → fire → R), which is how it found:
- **A claim can outrun its spawn — latent since v7, guaranteed under v9.**
  Clients simulate ahead of the hub clock, so a script that takes a
  just-spawned entity (auto-pickup of a dropped gun) sends `reqClaim`
  BEFORE the hub applies the spawn op. The hub's `!ent` guard dropped it
  silently, and `takeAuthority`'s optimistic latch is one-shot — the
  replica held a phantom forever and stopped applying the gun's stream. The
  hub now schedules a claim naming a PENDING spawn just behind that spawn,
  gated on the spawn's owner so nobody can pre-claim someone else's.
- **One pinned test re-read, with its cause verified:** the walking-remote
  continuity suite's zero-backward-yank bound assumed 20 Hz smearing. The
  hub ITSELF steps a full-tone parked doll part ~0.38 m in one tick when
  the walking capsule's re-seat wakes it (measured hub-side at the exact
  yank tick); at 20 Hz that snap interpolated below the 0.25 m threshold —
  the old zero was partly the low-pass. The lane delivers hub truth raw;
  the render never shows it (tone all-1 bodies are unread). Bound is now
  ≤ 6 — a packet-artifact regression measures 100+, and still fails loudly.

**Not verified then, since closed (2026-08-17):** the contact lane's
bandwidth is now measured on the shipped world
(`site/test/contact-lane-bench.test.ts`: ~30 KiB/s per remote pawn per
client at 60 Hz, ×2.7 over off at six players), and ADR 0032's pose trim
makes the lane nearly free (a trimmed pawn is ~32 B). Two-tab feel checks
happened during the lag hunt; what remains unwatched is the trim's flinch
edge specifically (ADR 0032's open proof).

---

## MULTIPLAYER OVER THE REAL INTERNET — the cliff, measured and closed

**2026-08-16 (this session) · [ADR 0030](docs/decisions/0030-input-timing-adapts-to-the-measured-connection.md) · protocol v9.**

Reported as "other players can join but we're experiencing all kinds of
problems" — the first real-geography players, hitting PLAN §1's open item
("RTT, jitter and loss have never been in the loop"). The whole netcode was
loopback-verified; a lag-pipe harness around the REAL stack (hub, Predictor,
JitterBuffer, ClockEstimator, session ordering) found one dominant cause:

**The fixed 3-tick run-ahead collapses past ~66 ms RTT.** The clock estimate
trails the hub by one-way latency (no RTT compensation existed — v4 deleted
it), so past the cliff **100 % of input frames arrive late**, tick-exact
input silently degrades to latest-wins, and the predictor corrects the pawn
on nearly every snapshot: 59 corrections/10 s at 90 ms, 147 at 120 ms, 198 —
every snapshot — at 200 ms, each a 2–11 cm warp. Continuous rubber-banding
while moving and turning, on any real connection; joins unaffected (the op
lane's margins are generous), which is exactly why it presented as "joining
works, playing is a mess".

**The fix is two feedback loops on observed quantities, no latency model**
(ADR 0030 has the design and the rejected alternatives):

- **Adaptive run-ahead** (`client/net/runahead.ts`): the hub reports each
  client's min input-arrival lead in the new pong; the client slews to keep
  it in [2, 7] ticks. Floor 3 = the v8 LAN timeline exactly; cap 20; seeded
  from the hello→welcome RTT so a fresh joiner starts right. Self-inflicted
  catch-up bursts (join, resync, >4 ticks/frame) taint their report window —
  acting on one latched a permanent +2 in the first cut.
- **Adaptive op stamp margin** (hub): clients report min op-arrival slack in
  the ping; the hub widens its margin (floor 6, cap 24) so ops stay
  tick-exact for the client running furthest ahead, decaying 0.5 t/s when
  every fresh report is comfortable. The caps are a PAIR: an 18-tick margin
  cap saturated 3 ticks short at 200 ± 40 and left every op permanently
  late — the cap must cover run-ahead's cap plus delivery jitter (~21 t
  measured).
- **RTT is finally measured** (ping echoes `sent`, 1 s cadence) — the dev
  panel now shows `ping Nms · ahead Nt`. Before this a player could not
  correlate "feels broken" with their connection.

Pinned by `site/test/net-latency.test.ts` — the only online suite that is
NOT loopback: RTT 0 (byte-for-byte v8, run-ahead at the floor, 0
corrections), 120 ms (0 late frames, 0 corrections, 0 late ops — pre-fix:
147 corrections), 200 ± 40 (corrections ≤ 8 vs pre-fix ~198), and a mixed
LAN + 200 ms lobby (neither degrades the other). `runahead.test.ts` pins the
controller as a pure regulator. Protocol 8 → 9 at the door; CONTENT stamp
unmoved (no sim change); ENGINE_VERSION unmoved (no trajectory change).

**Not verified: real geography.** The pipe is simulated. Two people in two
cities is still the test (PLAN §1), now with a ping readout to report with.
The interest radii (100/115 m) also remain unfelt over distance.

---

## THE PIPELINE EXISTS NOW — and akuma has its own live game

**2026-08-17.** Workers Builds is connected, twice, to `0Dhin/dead`:

| | `dead` | `dead-akuma` |
|---|---|---|
| Branch | `main` | `akuma` |
| Serves | deadaxe.com + www | **akuma.deadaxe.com** |
| Build → deploy | `npm run green && npm run build` → `npx wrangler deploy --env=""` | same build → `npx wrangler deploy -e akuma` |

Both run the full bar BEFORE the build, so a red commit can land on a branch
and still cannot reach a live site. That gate is the ordering of two commands,
not a GitHub setting — which is the only reason it is dependable here, because
**GitHub branch protection is unavailable on this repo**: it is private on a
free personal account, and the API answers *"Upgrade to GitHub Pro or make this
repository public."* (Worth knowing even with Pro: required status checks only
block PR *merges*, never direct pushes. Only "require pull requests" does that.)

**akuma is a second WORKER, not a branch preview, and that was forced.**
Cloudflare does not generate preview URLs for Workers implementing a Durable
Object, and preview URLs cannot live on a subdomain other than workers.dev.
Either sentence alone rules it out. `wrangler.jsonc` grew an `env.akuma` that
restates every non-inheritable binding — an environment inherits `main`,
`compatibility_date`, `alias` and `observability`, but **not** `assets`,
`durable_objects`, `migrations` or the rate limit, and a Worker missing those
deploys happily and fails on first request.

The consolation is the good part, and it was **verified rather than assumed**:
a separate Worker means a separate DO namespace, so the same match code on the
two hosts is two different worlds.

```
  deadaxe.com/match/ISOL27        → client 1, sees 1 player
  akuma.deadaxe.com/match/ISOL27  → client 1, sees 1 player
```

Also fixed while here: once any environment exists, a bare `wrangler deploy` is
ambiguous and wrangler warns on every run. Production is the last place to
leave that standing, so `npm run deploy` is `--env=""` now, with `deploy:akuma`
beside it.

### The gate was tested by breaking it on purpose

Claiming a pipeline gates is cheap. So a commit with a deliberately stale
CONTENT stamp — **the exact shape of the failure that motivated all of this** —
went to `akuma` and the whole cycle was watched:

| Push | Check run | Deployed? |
|---|---|---|
| green (`0a780bc`) | `dead` + `dead-akuma` **success** | yes, both |
| **red** (`c1dd2f6`, stale stamp) | `dead-akuma` **failure** | **no — version unchanged** |
| revert (`c6646de`) | **success** | yes |

While the red build was failing, the live akuma client still carried the good
stamp and carried the bad one zero times. And the first green push produced a
`Workers Builds: dead` check run **7 seconds** after the push, where the count
had been zero for the life of the repository.

Matches were then played on the artifact the PIPELINE deployed, not the one
deployed by hand — same code on both hosts, two separate worlds.

---

## THE MATCH IS A DURABLE OBJECT — and the game is deadaxe.com

**2026-08-16 (this session) · [ADR 0029](docs/decisions/0029-a-match-is-a-durable-object.md).**

PLAN §2's oldest open item is closed. One Durable Object per match code;
`getByName(code)` routes everyone holding it to the same live instance
anywhere on earth, and that is the entire matchmaker. `deadaxe.com/?match=CODE`
is the whole join protocol.

**It works, and it was watched working.** Two Chrome tabs on `wrangler dev`,
one code, each seeing the other's pawn stood on the platform. A scripted probe
alongside it measured the parts a screenshot cannot:

| Measured on workerd | Result |
|---|---|
| Hub boot inside the DO (rapier wasm and all) | **37–39 ms** (the spike said 47) |
| Snapshots to each client over 3 s | **59** — the designed 20 Hz, exactly |
| Sim clock advance over 3 s | **176 of ~180 ticks** (the rest is the probe's own 4 Hz sampling quantum) |
| Capacity: 8 joins against a cap of 6 | **6 admitted, 2 refused** at the hub's door, with the reason |
| A client killed WITHOUT a close frame | seat freed in **under 1 s** |

### What is new, and where

`site/hub-config.ts` is the important file, not the exciting one: the world's
policy now lives once, imported by BOTH the node entry and the DO. When it was
inline in `server.ts` the DO would have arrived with a copy, and the first
divergence — a spawn radius, a protected def, the interest radii — would have
shipped as "it plays differently online" with nothing to grep for.

Around it: `site/worker.ts` (the front door — code validation, the Privy seam,
the rate limit), `site/match-do.ts` (sockets, the pump loop, the cap),
`site/rapier-workerd.ts` (the shim the spike designed), `site/workers.d.ts`,
and a Multiplayer menu tab that mints a code and hands you the link.

**One property worth naming:** the client and the hub now ship in the SAME
deploy, so a player cannot be served one build and dial another. The
CONTENT-stamp door is unreachable in production — it guards local dev, where
the hub and the browser are two processes you restart by hand.

### THE REVIEW ROUND — five real findings, and the code got smaller

A read-back over the whole change, looking for what was wrong rather than for
reassurance. **858 tests** now (+3).

- **Refusals never reached the player, and never had.** The hub's hello door
  writes sentences meant to be read — "match full (6/6)", "world content
  mismatch …" — and `connectOnline` threw every one away: its welcome handler
  returned early on any non-welcome message, so the close that followed
  surfaced as "MATCH SERVER UNREACHABLE — start the hub". Advice that is
  actively wrong for somebody whose hub is fine and simply has no seat. It
  survived because until capacity existed, every refusal was a developer's own
  stale tab; a full match is the first one an ordinary player can hit. Fixed
  with `onRefused`, and the app now says MATCH REFUSED with the reason.
  → `client/test/session-refusal.test.ts`
- **The player cap had two doors, and the cheap one had a hole.** The DO also
  returned a 409 before the upgrade. `ctx.getWebSockets()` counts every
  accepted socket, hello or not — so a handful that never introduce themselves
  would lock a match its friends are trying to join, which is precisely what
  the hub's "count ADMITTED clients" comment exists to prevent. Deleted. One
  gate, and it is the one that answers in words.
- **A silent socket held a match open forever.** The pump loop started on
  connect, and a timer is what keeps a Durable Object resident — so anything
  that connected and then said nothing billed ~0.56¢/hour indefinitely, with
  the hub's idle sweep structurally unable to see it (it drops ADMITTED
  clients; that socket never became one). The loop now starts on the first
  inbound message. No second timeout policy to drift beside the hub's, and a
  truer statement besides: the sim runs because somebody is playing.
- **A failed hub boot wedged a match code permanently.** `ensureHub` latched
  the promise and never cleared it on rejection, so one bad boot meant every
  later join awaited the same rejected promise until the DO happened to be
  evicted. Now cleared in a `catch`.
- **13 MB of duplicate audio.** `content/world/ambience.mp3` was byte-identical
  to `content/creatures/director/ambience.mp3` and imported by nothing. Gone.
  **UNDONE, 2026-08-19.** `18a1364` re-added both paths and they are byte-
  identical again — same git blob `21547f47`. `content/world/ambience.mp3` is
  the live one (`content/world/soundscape.view.ts:5`); the director copy is
  imported by nothing. Both are KEPT on purpose (owner's call, 2026-08-19),
  so this bullet is history, not the present state. See ASSETS.md.
  (`zombie/attack2.mp3` and `attack3.mp3` are still unimported — 32 KB, and
  clearly three variants with one wired, so that is an unfinished feature
  rather than litter. Left for whoever wants the variation.)

One DRY fix with no bug behind it: `site/main.ts` and the Multiplayer tab each
had their own "read and normalize the code from the URL". One `currentCode()`
now, in content, imported by the site.

**Known and NOT fixed:** nothing reads the `playerId` the worker resolves and
the DO parks on the socket attachment. It is two lines of dead plumbing today,
kept deliberately — threading a value through a WebSocket upgrade is the
awkward half of the Privy path, and it is proven working in production. Say
the word and it goes.

### Three things the build found that were not the job

- **The menu said "Solo" in a live match, three frames out of four.** `stats`
  is rebuilt at 4 Hz and handed to the HUD as *null* in between (createApp:
  "the HUD keeps its last render"). `fps` carried its last value across those
  frames; `peers` read `?? null` and collapsed, so whether you saw your own
  session depended on which frame the menu painted on. Pre-existing, invisible
  until something read it deliberately, fixed in `hud.view.ts`.
- **`online.peers` INCLUDES YOU.** The hub builds the welcome's peer list
  after adding the joiner, so a lone host sees 1. The name reads like it
  excludes you. The Multiplayer tab shipped "3 / 6" for a party of two before
  a live hub said otherwise — caught by looking, not by thinking, and now
  pinned by a test.
- **`site/worker.ts`'s 404 is load-bearing for diagnosis.** When wrangler dev
  lost its asset index mid-rebuild, the bare "not found" identified the
  misroute in one screenshot. A friendly fall-through to assets would have
  masked it.

### It is deployed, and the two open questions are closed

**https://deadaxe.com is live** (200, valid cert; `www` too), serving CONTENT
`2187ba2cc162cb08` — the SFX round and the match round together. Worker bundle
**794 KiB gzip** against a 10 MiB limit, 6 ms startup, bindings `MATCH`
(Durable Object) and `MATCH_LIMIT` (100/60s).

**A real match ran on Cloudflare**, two clients over the real edge:

| Measured in production | Result |
|---|---|
| Clock probe | `250 pumps, wall 996 ms, nominal 1000 ms` — **the clock is NOT frozen** |
| Sim advance | 689 of ~720 ticks in 12 s (the gap is the 30-tick broadcast quantum) |
| Snapshot rate | **19.7 Hz** against a designed 20 |
| Join | welcome + pawn on both; `2 online` hub-side; clean `left` on disconnect |

1. ~~Read the clock probe.~~ **Done, and it is the good answer.** `Date.now()`
   tracked the timer to within 0.4 %, because a populated match is a firehose
   of inbound input frames and every one is the I/O that advances it. The
   nominal-period fallback never fires; it stays as insurance, and the one
   case still unmeasured is a match where every player is idle at once.
2. ~~Confirm `dead.dhin.dev` detached.~~ **Done, and it answers what the
   Cloudflare docs would not:** `wrangler deploy` DOES remove a custom domain
   dropped from the config, DNS record and all. `dead.dhin.dev` is NXDOMAIN.
   No dashboard cleanup was needed.
3. ~~Finally look at Workers Builds.~~ **ANSWERED, then FIXED — see "THE
   PIPELINE EXISTS NOW" below. It was the bad branch:
   Workers Builds was not connected to this repository and never had been.**
   Pushing `main` (green, 23:08 UTC) produced no build in ten minutes; GitHub
   reports **0 check runs and 0 deployments** for the repo, ever; and every
   deployment Cloudflare lists carries `Source: Unknown (deployment)` — the
   signature of a hand-run `wrangler deploy`. The "three hand-deploys in a
   row" note was not a coincidence to explain away. It was the whole story.

   So **`npm run deploy` is currently the only way anything ships**, and the
   green gate the pipeline was supposed to weld on has never existed — which
   is exactly how `e482552` reached `main` red. Connecting the repo is
   dashboard work (Workers → dead → Builds, authorize the GitHub app, build
   `npm run green && npm run build`, deploy `npx wrangler deploy`, root dir
   `/`); it cannot be done from the CLI.

   **Until then the live site is still the 2026-08-16 morning build**, CONTENT
   `01ceb7224625c7a7`: no SFX, no matches, and `deadaxe.com` unclaimed.

Everything above is localhost. **Nothing has been over the real internet** —
RTT, jitter and loss have still never been in the loop.

---

## THE HORDE REVIEW ROUND — correctness paid, perf measured, phase 6 landed

**2026-08-16 (this session) · ADRs
[0027](docs/decisions/0027-world-scoped-content-services-key-on-worldkey.md) ·
[0028](docs/decisions/0028-interest-is-a-filter-on-the-state-lane.md).**
A full review of the horde as shipped, then the fixes, in the plan's order.

**Correctness (phase 1).** The attack/tumble budgets were module globals —
two `SimWorld`s in one process shared them (the bench's own back-to-back
scenes did; a multi-room host would cross-throttle) — now world-scoped via
the new `ctx.worldKey` (ADR 0027, two-worlds test). `st.seen` split:
`st.trail` now carries the LOD's visibility promise, `seen` stays
navigation — the two-meanings flag that caused three regressions is two
flags, lifecycle pinned. The Director's spawn route has its online test
(`director-online.test.ts` — it passed first try; the wire was sound).
Spawn params are typed (`HordeSpawnParams` + `markOf`/`bandOf`), the
misplaced doc comments sit on their symbols, `holdTumble`/`claimTumble`
are no longer exported, the glossary knows the horde vocabulary.

**Sim perf (phases 2–3), measured same-sitting** (`HORDE_BENCH=1`, node,
this machine — baselines re-run first; they differ from the July sweep's
numbers because sittings are not comparable):

| scene | baseline | after | Δ |
|---|---|---|---|
| rest 800 | 15.96 | 14.44 ms/tick | −9 % |
| crush 400 | 13.27 | 12.23 | −8 % |
| crush 240 | 8.33 | 7.84 | −6 % |
| driving 200 | 6.85 | 6.04 | −12 % |
| arc 100 (see below) | 4.42 | 3.46 · p95 12.83 → 8.53 | −22 % · p95 −34 % |

The wins: `BodyCap.position()` reads one wasm translation instead of three;
`ctx.entityIds` hands out the cached array (readonly) instead of a slice per
think; `setLockedMotion` is latched like the group/friction writes; and the
**12–20 m depth blind spot is closed** — `estimateRanks` (creature kit)
counts the corridor toward the viewer off `ctx.peers`, no ray, feeding the
same `hidden` rule on the gaze cadence. The bench grew an **`arc` scene**
for it: the old `approach` RING is the one geometry depth cannot help
(every body its own front rank — it sat flat, correctly); the Director's
real waves are packs on one bearing, and that is what `arc` measures
(hib 15 → 50 of 100 mid-band). `nearby()`'s allocation chain was assessed
and declined — the horde paths already route around it.

**Render (phase 4).** Far bodies no longer cast wall-ward/brace rays
(3/posed-frame at any distance — the last far-band rays; rig-lod pins the
absolute count now); the bone write-out allocates nothing (by-ref
`setVirtualFrom`, 54 arrays/zombie/pose gone); `wieldPairs` runs once per
frame (aim reads the rig's copy). All golden suites byte-identical.
**Update-range instance uploads stay unbuilt** pending the live gpuMs
measure (the PLAN's own rule).

**Multiplayer hordes (phase 5 — horde plan phase 6, ADR 0028).** Interest
filters the STATE lane per client (collect once, encode per client; ops
never filtered; freeze-never-despawn; one untrimmed corrective for bodies
that moved unwatched — including the fully-asleep case). Protocol v8: the
lone unjointed part rides ~32 B quantized, multi-part stays exact, own
pawns stay exact. The replica taxes fell: the 12-joint remote hold applies
once per remote spell (was ~30 wasm calls/zombie/tick), silent-stream
puppets park asleep. The radii lesson is measured and written down (ADR
0028 §4): **interest must enclose the population band** — 60/72 inside the
52–95 m band made mirrors 65 % worse; the shipped 100/115 over it measures
(two clients 170 m apart, N=100, `horde-net-bench.test.ts`, off → on):

| | off | on |
|---|---|---|
| state lane, KiB/s per client | 85.8 | 57.5 (−33 %) |
| hub ms/tick | 1.61 | 1.55 |
| mirror ms/tick | 1.20 | 1.07 (−11 %) |

**THIS SHIPPED BROKEN AND WAS FIXED THE SAME DAY — read this before the
next protocol change.** v8's first cut packed the quantization flag into
the HIGH BIT of the one-byte part count. The shipped world has scenery
assemblies of **153, 111 and 34 parts**; 153 is `0b10011001`, so the count
set that bit itself, every decoder read the entity as "one quantized part",
ran off the end of the packet and threw — and the whole snapshot lane died
for every client in the match. Reported exactly as it presents: *both
players join, neither sees the other move, no zombie moves, shots do
nothing.* The op lane (JSON) was untouched, which is why joining looked
healthy. The count is now a u16 carrying nothing but the count, with the
encoding as its own byte; that also closes the pre-v8 latent case of a
>255-part entity wrapping its u8. Two other things came out of the same
hunt: the join window (pawn spawn op in flight) leaked the whole world to
fresh joiners, and the per-client interest sets never forgot despawned ids,
which a Director-driven match leaks at ~20/s.

**The coverage gap that let it through is the real finding.** Every online
test in the repo built a TOY world — a ground plane, a pawn, one zombie —
so nothing had ever streamed an entity shape the shipped world contains.
`site/test/match-world.test.ts` now runs the REAL bootstrap with two
clients and asserts the three things a player checks in the first ten
seconds (can I see the other one move, are the creatures alive, does
shooting do anything); `state-quant.test.ts` pins the codec at 2/127/128/
153/300 parts. Both were confirmed to fail with the bug reintroduced. A
40 s two-client soak on the shipped world afterwards: entity counts equal
across hub and both replicas (110/110/110), worst near-zombie tracking
error 0.06 m, zero client errors.

**The setEnabled spike (phase 6 of the round) was PROBED AND KILLED** on
its own criteria, both forms in one sitting. Disable-on-hibernate: rest-800
−33 % (14.1 → 9.5 ms — the far-field promise was real) but crush-400
**+33 %** and driving +18 % — the broadphase remove/re-insert transition is
the cost, and a crush churns hibernation where a resting field transitions
once. The delayed variant built to dodge the churn measured WORSE
everywhere (crush-400 +41 %, the rest win gone). Deleted per the spike
contract — no flag left behind; the post-mortem sits on the hibernate
entry in `doll.ts` and PLAN §4's item records the numbers. The rest-800
"honest floor" stays ~10–14 ms while far bodies stay physical.

**Owed to eyes from this round** (joins the standing pre-flight): the
arrival band at `?horde=200` (does a depth-slept doll at 15 m pop? the
corridor is deliberately capsule-narrow — tighten before reverting),
DROOP/HUNT pitch sign, the `?horde` sweep re-run (sim/rig/gpuMs — decides
whether update-range uploads are worth building), and a two-tab match
walk-apart/walk-back (interest radii feel, pop-in, corpse behavior).

---

## THE GROUND HAS NO GRID

**2026-08-16, reported as "we can see lines we shouldn't be able to".** The
stock `defaultEnvironment` lays a 512 m `GridHelper` over the ground — a dev
convenience, and it read as one: hairlines running to the horizon across a
plaza meant to be asphalt, through the fog, at night. `content/world/
environment.view.ts` now removes and disposes it after composing the stock
environment. Removed rather than hidden on purpose: `visible = false` leaves
an object in the graph for every traversal and shadow pass to walk, and its
buffers on the GPU.

Two things left with it: the per-material `mrtNode` fix that let grid lines
declare a normal for the AO tier (no lines, no missing normals), and the
motivating case for the AO distance fade — the fade stays, but the 2 cm
floater it was mostly hiding is gone, so its band is worth re-reading on
hardware rather than trusting.

**Not verified: the look.** The grid may have been doing unearned work
making the ground read as a surface; without it the plaza could read flat,
especially at night. `npm run build` succeeds, which is the only gate that
touches this file — no unit test executes render code (C3).

---

## THE RIFLE SITS ON THE BODY NOW — a weapon declares its seat

**2026-08-16 · [ADR 0024](docs/decisions/0024-a-weapon-seats-on-the-body.md) ·
pinned by `site/test/gun-mount.test.ts`.** Reported as "the butt of the gun goes
through our body when we aim", which it did — 11.5 cm inside the chest — but the
measurement found four more, all from one cause. Everything a wielded weapon
knew about its wielder was a constant offset from the **capsule**, and the
shoulder it wanted is on the **drawn chest**, which bobs, leans, blades, folds
and (with an avatar) sits 0.30 m elsewhere. Aimed and standing, before:

| | was | now |
|---|---|---|
| buttplate vs the chest's front face | 11.5 cm **inside** | on it (±0.4 cm) |
| firing hand ← shoulder (arm 0.58 m) | 0.20 m, elbow at 154° | 0.41–0.43 m, elbow ~85° |
| forend ← support shoulder | **1.30 × the arm** | 0.82–0.96 × |
| off hand ← the forend it "grips" | **18 cm off the wood** | 4.9 cm (palm pivot) |
| eye ← the sight line | 11–16 cm | 1.3–4.7 cm |
| drawn muzzle ← the look, crouch-walking | **41.9°** | 4.7° |

Two are worth naming on their own. `supportRest: 1` declared the ready carry
two-handed and the carry honoured it, but **nobody had measured the aimed pose**,
where the off hand simply hung 18 cm from a rifle it was supposed to be holding.
And the 42° crouch-walk break had been shipping in silence, because the
ballistics converge on the crosshair from the sim pin: the bullets went exactly
where the player asked while the weapon pointed at the sky. **Nothing that only
a player can see was under test** — that gap is what `gun-mount.test.ts` closes,
and it fails on every one of the six rows above if you stash the fix.

`WieldSpec.mount` is the mechanism: a weapon names the point that touches
(`butt`), where it sits in the wielder's CHEST frame (`pocket`), the torso blade
its stance asks for, and the cheek weld. The blade's SIGN is the load-bearing
part — a pistol opens the firing shoulder into the target, a long gun must lead
with the SUPPORT shoulder or the off arm cannot reach the forend at all. The sim
pin keeps everything ADR 0014 left it (orientation, ballistics, the replicated
body); this decides only where the thing touches.

Three arm clamps had to yield to it — the midline guard, the lead arm's inward
roll bound, and the lead arm's missing IK refinement pass — each of which was
found by the buttplate lifting straight back out of the pocket the mount had
just put it in. All three blend by the mount weight and multiply by an exact 1
at zero, so an unmounted grip (the deagle, and the goldens' frozen fixtures) is
byte-identical.

**And then it was looked at**, which is the part below.

---

## …AND THEN WE LOOKED AT IT, which changed most of it

**2026-08-16 · [docs/weapon-hold.md](docs/weapon-hold.md) · ADR 0024's
addendum.** Every invariant above passed and **the pose was still wrong**. The
head lolled off its neck, the rifle read as hugged diagonally across the chest,
and the elbows sat wherever `asin(x/d)` left them. None of that is a distance
you can assert on; all of it is obvious in one frame.

**The tool for looking could not load the thing.** `site/studio/` exists
precisely so poses are not authored blind — its own header says so — and it
staged `packages/engine/test/fixtures` and nothing else, which meant `deagle`
was not even a registered def and **no weapon had ever been visible in it**.
That is why ADR 0024's geometry was authored off headless numbers. The studio
now stages shipped content over a fixture floor, and `rifle hold` is a scenario
that parks in each stance long enough to orbit it.

What the looking changed:

- **cheek-weld roll 0.35 → 0.07.** Anatomically right, and on a cube with two
  dot eyes it reads as a head falling off. The DOWN says "aiming"; the roll is
  a garnish. General rule now written down: keep the component of a real pose
  that survives being reduced to rectangles.
- **blade −0.7 → −0.45, support hand to the MAGWELL.** The 40° blade existed
  only to buy reach and cost the read. Moving what was being reached FOR buys
  the same reach at 26° and gives the stance its shoulders back.
- **`eyeOffSight` was not constraining anything** — perpendicular distance to
  an infinite line, which a head floating a metre behind the weapon satisfies
  exactly. When a number passes and the picture is wrong, suspect the number.

**The elbow pole shipped** (it was on the rejected list six hours earlier).
`solveTwoBone` takes a `swivel`: rotate the target back by it about Y, solve,
hand the angle out as the upper bone's twist — same world point, elbow swung
around the axis. Zero is bit-for-bit the old solve. Sweeping it is the tool:
the firing elbow's lowest point and its most outboard point are at *different*
swivels, and the shooter is between them. A near-straight limb has no swivel to
spend — the support arm moved 3 cm across the whole sweep before the hand came
off the weapon.

**And the weapon has mass**: it lags the look and settles, by easing a shadow
of the replicated aim direction and rotating the weapon about its own seat, so
the stock stays in the shoulder and the muzzle trails. `gun-mount` bounds it
from BOTH sides — a still weapon on its pin, a turning one trailing 3°–12° —
because without the lower bound the suite would happily pin a gun welded to the
camera. The studio caught the bug in it too: the eased shadow accumulated past
±π instead of wrapping, and drove to 4.7 rad on a spinning character.

**Still owed, in the order a player would notice**: breathing that starts in the
body rather than a `dSin` on the gun · the raise is a lerp, not an arc · the
weapon's own moving parts (bolt, magazine, the off hand fetching one) which need
a `pose: 'custom'` driver · nobody shifts their weight · the head floats at the
neck · the avatar case. [docs/weapon-hold.md](docs/weapon-hold.md) holds the
list and the loop.

---

## PICKING THINGS UP GOT EASIER, and measured first

**2026-08-16 · [ADR 0026](docs/decisions/0026-a-pickup-you-did-not-ask-for.md) ·
pinned by `site/test/pickup.test.ts`.** Asked for as "make it
easy, and maybe guns should just be picked up when our hands are empty", and the
measurement said the first half was overdue. The interact ray asks the player to
put a crosshair on the target's real silhouette, and a gun lying flat is six
centimetres of it:

| distance | deagle aim window | rifle |
|---|---|---|
| 0.5 m | 12.0° × 9.2° | 30.4° × 15.5° |
| 1.0 m | 10.3° × **3.4°** | 26.4° × 8.0° |
| 2.0 m | 6.9° × **1.1°** | 15.5° × 2.3° |
| 4.0 m | 2.9° × **0.0°** | 5.2° × 1.1° |

The YAW window is the one that hurts — a metre away you are aiming at three
degrees of pistol, and at four you are aiming at none.

Two answers, and the split between them is the design. **The assist**: you
pressed the key, so if the ray came back with scenery the nearest loose weapon
roughly in front of you answers instead (1.8 m from your FEET, ≈70° cone). The
ray keeps first refusal, so it can never override what you were actually
pointing at. **Automatic pickup**: you pressed nothing, so it fires only with
EMPTY hands (1.4 m) — which is the whole safety argument, because with nothing
in your hands there is no decision to take away and nothing to lose. The moment
there is, the key comes back.

Three things the existing suite and the traces caught, all of which are the same
mistake in different clothes — an automatic pickup undoing a deliberate act:

- **there are TWO drop paths** (the toss in `runWield`, the long-press in
  `runSlots`) and covering one meant a gun set down at your feet jumped back;
  `items.test.ts`'s "does not immediately pick it back up" failed on exactly it.
- **a holstered weapon is dynamic, a metre away, and held by nobody else**, so
  it passes every "is this loose" test there is. Left in, stowing was impossible
  and boarding a vehicle put the gun straight back in your hands.
- **a timer cannot guard a drop** — any timer expires while you are still
  standing over the thing. The pawn remembers the entity instead, with
  hysteresis: clearing that memory at the same radius that re-takes meant one
  step past the line re-armed it and the next step back took the gun, which is
  what a backpedal looks like tick by tick.

The cursor learned the assist too (`InteractionPolicy.assistRange/Dot`), because
a key that quietly does more than the prompt admits is the same failure as one
that does less.

`AUTO_PICKUP_RANGE: 0` turns the automatic half off, and `golden-parity` sets it
there — parity is a claim about the shared POSE pipeline, and with it on the
live pawn is holding a deagle while the frozen fixture is still walking toward
one, which says nothing about whether they pose alike.

---

## THE PISTOL GOT THE SAME PASS — and found the pole was fake

**2026-08-16 · ADR 0024's second addendum · pinned by
`site/test/pistol-hold.test.ts`.** `deagle hold` in the studio, same method,
same shape of problem one layer over.

**The pistol was anchored on the wrong bone.** Its aim pivoted about the firing
ARM SOCKET — right for the one-handed reach it was written for, and wrong the
moment the off hand joins, because it puts the gun out at the right shoulder and
the support arm has to cross 33 cm of chest to reach it. Measured: **firing arm
0.73 of its length and folded, support arm 0.99 and LOCKED STRAIGHT**, head
pointing **17.6° away from its own gun**. Two arms visibly doing different jobs.
The pivot moved to the **sternum**, the gun came back and up: both arms now work
at 0.77/0.88 with a bend in each, and the barrel sits 1.6 cm under the shooting
eye instead of 14 cm below and 10 cm outboard. The default +0.3 blade was part
of the cause — it leads with the FIRING shoulder, the one doing the stretching —
so the pistol asks for 0.1 and gets its isoceles.

`WieldMount`'s seat is **optional** now: a pistol touches nothing, so it
declares a stance and no `butt`/`pocket`. The three clamp relaxations stayed
with the SEAT, where they belong.

**And `swivel` was not a pole vector.** It shipped this morning as "rotate the
target about bone-space Y and hand the angle out as the twist", which is a
rotation about the LIMB only when the limb happens to lie near Y — true for an
arm hanging at a shouldered rifle, which is why it looked like it worked, false
for an arm extended at a pistol. Sweeping the pistol's firing elbow through its
whole range moved it **three centimetres and dragged the weapon 21 cm off its
own pin**. It is a real pole now: rotate the solved ELBOW about the actual
shoulder→wrist axis (Rodrigues) and read the eulers back off the resulting
basis. Zero still never enters that path, so the unswiveled solve is unchanged.

**Both weapons were re-swept against it and the useful direction flipped sign on
the rifle** — 0.9 was putting the firing elbow 18 cm inboard and rising; −0.5
puts it 10 cm out and 20 cm down. That is what a number tuned against a broken
mechanism does when the mechanism is fixed, and it is the whole argument for
sweeping in the studio instead of reasoning about a sign.

**One difference that is NOT a defect**: a pistol's eye-to-barrel offset opens
up while walking (8 cm → 12 cm) and a rifle's does not. A rifle is bolted to a
shoulder and bobs with the body; a pistol is held out in front of a body bobbing
underneath it, which is what stabilising a weapon looks like. The tests say so
rather than dragging the pistol back onto the gait.

**Not looked at on the pistol**: the one-handed low carry, which had no pass at
all — only the aimed pose was worked. And both guns still pose every hand with
the same four `HAND_PISTOL` numbers.

**Two more things landed with it.** The crosshair no longer offers you what you
are already holding: equipping a weapon pins it in front of your own chest,
directly under the crosshair, so the probe hit it, saw a `wieldable` and offered
to EQUIP the gun in your hands — bracket, tint and prompt. Moving the pistol to
eye height for its isoceles made it constant rather than occasional. The probe
now steps past anything the player owns (wielded or worn) and carries on to what
is behind it, which also fixes the half nobody could see: `aimPoint` is what the
eye ray converges on, so the pawn had been aim-correcting onto its own weapon.
Pinned by `site/test/cursor-own-kit.test.ts`.

And **the studio can show FIRST PERSON now** (`studio.orbit.fp`), which it could
not, which is why first person had never been looked at. It does not survive
being looked at: the aimed rifle's nearest geometry sits at **0.038 m against a
0.05 m near plane** and spans 4.85 half-widths of screen, because a
shoulder-seated weapon in first person puts its stock AT the camera. That is the
mount working as designed for the view it was designed for — first person is a
different pose, and we do not have one. **Nothing was implemented for it**: the
measurements, the screenshots and the researched five-piece plan are in
[docs/weapon-hold.md](docs/weapon-hold.md), and it wants its own pass rather
than a tweak on top of a pose built for a different camera.

---

## ONE CONTROL SYSTEM — a mode owns its inputs, an item is a slot

**2026-08-15 · [ADR 0021](docs/decisions/0021-a-mode-owns-its-inputs.md).**
Asked for as two things — "make driving feel like GTA on a pad" and "give
items a consistent, intuitive set of keys" — which turned out to be one
missing mechanism. **An action could only ever emit a `Buttons` bit**, so
every verb carrying a magnitude or a value had to be special-cased in
`sample()` or handled somewhere else entirely, and "somewhere else" is where
ADR 0018's eleven hardcoded `if`s grew back:

- `createApp` owned **unhitch (`KeyH`)** and the recover hint as raw `keydown`
  handlers gated on `input.locked` — which a pad player never has, so
  **hitching a trailer with a controller meant owning it for the session**.
- `ToolController` claimed **Digit1–3 unconditionally**: a creative-mode
  affordance holding the three most valuable keys on a desktop keyboard.
- The help lines were **string literals** naming keys, a second copy of the
  scheme that lied after any rebind and told pad players to press E.

And the `vehicle` context had been **declared since the day the stack was
written and never pushed by anything** — with every action listing both
contexts, so pushing it would have changed nothing. Driving therefore
reinterpreted the pawn's verbs: throttle was `-move[2]`, the handbrake was
`JUMP`, flip-upright was the dev-only `FLY_TOGGLE`. All silent: the rebinding
screen offered "Jump / ascend" as the only way to move the handbrake, **flip
was unreachable on a pad**, and on a controller **you accelerated and steered
with the same thumb**.

**The fix is two sentences made mechanical.** A mode is a context, and a
context owns its inputs (`vehicle` and `build` join `menu` as EXCLUSIVE —
which is the enabling condition, since `conflicts()` is right to refuse a
shared input unless driving genuinely mutes the pawn). And an action declares
HOW it reaches the frame: `bit` → `buttons`, `axis` → `move[i]`, `scalar` →
`reach`/`slot`. `sample()` sums whatever is live and **never asks which mode
it is in** — there is no branch on a context name anywhere in the input layer,
which is the whole point: the next mode is a table entry, not an `if`.

- **Driving is GTA's**: RT/LT **analog** (`GamepadReader.analog()` — a digital
  throttle is the loudest tell a game was built for a keyboard, and no tuning
  under it helps because the pedal is a switch), steering on the stick's X
  only, handbrake RB, horn L3, headlights D-Right, flip D-Up, unhitch D-Down.
  **On foot is untouched** — GTA's on-foot scheme is the odd one out and every
  other shooter's muscle memory is worth more.
- **It costs no engine surface.** The vehicle verbs reuse the pawn's bits (the
  handbrake is still `JUMP`, the horn is `THROW`), which is exactly what
  carrying `Buttons` opaquely is for.
- **An item is a slot, and a slot has one verb.** A digit means "that slot ↔
  my hands" — draw it, put it back, swap, or **take a worn thing off**, which
  was impossible: `requestGear(slot, null)` existed and nothing called it.
  Choosing was impossible too (`holster` took whatever the scan found first,
  so a pistol and a rifle were a coin toss). `InputFrame.slot` carries `1..n`
  or `-1` for "the next occupied one", which is the only shape a pad can ask
  in. **`Buttons.DROP` is a long press**, and the hold is a GUARD rather than
  a way to save a button — the same idiom as the settings screen's destructive
  rows arming before they fire.
- **The crosshair says what E will do.** `equip`/`wear`/`board` split out of
  one `interact` bucket: one key covering "pick up the rifle", "put on the
  pack" and "get in the truck" is good design and completely opaque when the
  HUD can only draw the glyph.
- **Boarding holsters instead of littering.** `resetForSeat` set
  `st.weapon = null` with **no gear op**, and a wielded weapon is not worn —
  the pawn pins it to the hand every tick — so nulling it left a loose body in
  mid-air. **Getting into a truck dropped your rifle in the road, every
  time.** And because `gun-flashlight.test.ts` already pins that a holstered
  lit gun keeps its lens but stops throwing its beam, that is also the whole
  of "turn the torch off when you get in" — no second mechanism.

**Two bugs found on the way in, both of the kind that only appear at two.**
`ContextStack.live()` read `stack.find(…)` — the BOTTOM-most exclusive —
indistinguishable while `menu` was the only one and wrong the instant there
were two (`['gameplay','vehicle','menu']` resolved against `vehicle`, so the
menu was inoperable and the throttle stayed live under it). And **a context
switch manufactures edges**: an action shadowed last frame and live now reads
as down-and-not-previously-down, so boarding with E held fires `exitVehicle`
on the first driving frame and puts you back on the tarmac. Nothing was
pressed; the stack moved under a finger that never lifted. The sim has carried
a patch of that exact shape since seats existed (`justSeated`); the client had
never had a second play context to need one.

**Deleted, not left beside the new thing:** the hardcoded `ax()` movement and
the by-hand stick add; `PAD_REACH_RATE` (the rate is a table field now);
`AxisSpec.rate`, which was written for a case that turned out not to need it;
the `wheel` `BindDevice` — nothing could reach it and it cannot be made to
work, since a wheel and a held button want different magnitudes for one verb
and a magnitude belongs to the action rather than to a binding a player can
rewrite; `PLAY`; `ContextStack.top`; and the two raw `keydown` verbs.

**KEPT, deliberately:** the wheel's own path in `sample()` (`f.reach`) and the
tool keys in `createApp`. Both are raw and both say why — a wheel is an
accumulator drained per frame rather than a state to sample, and a tool's
palette keys are its private business, not rows in the player's rebinding
screen. The tool keys are now GATED on the `build` context, which is the
honest version of what they always were. `-`/`=` stay raw too: the wheel's
diagnostic fallback, not verbs.

**+31 tests**, and the ones worth knowing are properties rather than paths:
every MODE is complete on both devices (asked per mode, because "can I drive"
is not answerable by looking at one row), one input never means two things at
once in any single context, no two rows in one Keybinds group show the same
glyph, and boarding stows.

### The review pass found three more, and they are the interesting ones

Each was invisible to the tests that existed, and two only exist BECAUSE of
this change — which is the point of reviewing a mechanism rather than a diff.

- **A held digit oscillated at 60 Hz.** `InputFrame.slot` is a level, like
  every other channel, so a held key arrives every tick — read as a level it
  draws on one tick, stows on the next (the item is in hand by then, so the
  toggle branch fires), and flickers for as long as a finger rests on the key.
  The sim edge-detects it now, exactly as it always has for LIGHT and HOLSTER;
  `prevSlot` is `prevButtons`' twin. **The test that passed had sent a
  one-tick press** — realistic input is twelve.
- **A pad rebind ate the stick.** Movement is stick-bound through the table
  now, and `rebind()` replaces per DEVICE CLASS — so rebinding "Move forward"
  onto a face button deleted the left stick from movement, and since
  `PadCapture` scans buttons and can never produce a stick binding, there was
  no way back short of Reset. The rule now: a capture replaces what that
  capture could itself have produced.
- **Opposite stick directions printed the same glyph.** An axis feeds two
  actions from opposite halves of its travel, so "Move forward" and "Move
  back" both read `L Stick ↕` — two rows claiming one input, which is exactly
  the confusion the per-mode grouping exists to remove. The direction is in
  the label now (`↑ ↓ ← →`), and the invariant is a test: **no two rows in one
  group may show the same glyph.**

### RELOAD, and the two collisions it was worth

**2026-08-15 · asked for as "we don't have a reload and we need one".** The
state machine was already there and had been since the guns shipped — a
magazine, a countdown, an auto-reload on a dry trigger, and an `ACTION_RELOAD`
both `view.ts` files already played the mag-click off. What was missing was a
way to ask EARLY, with rounds still in it, which is the only thing a reload
button adds: the deagle's own comment said *"auto — no reload button exists
yet"*, and `docs/combat-feel.md` had it ranked sixth.

**`Buttons.RELOAD` (bit 12) → `WielderCtx.reload` → the item decides.** The
pawn edge-detects it with the `pressed()` it already has, which is not optional:
a level read restarts the countdown every tick and the magazine never lands —
the held-digit bug from ADR 0021's review pass, wearing a different hat. No
protocol change: bits 0–11 were used, 12 was free, and the input frame rides the
reliable lane as JSON, so **v7 stands**.

**TWO reload lengths, and the split is the feature.** Topping up is a magazine
swap; running dry is a swap plus racking the slide (deagle 1.1 → 1.5 s, rifle
1.5 → 2.0). That difference is the whole decision the button buys — reload in
a gap you chose, or fight it down to nothing and pay more — and it does not
exist at all while the only way to reload is to run out. Three silent refusals:
a full magazine, a reload already running, and the draw sweep. Refused rather
than QUEUED, because a queued reload fires at a moment the player has stopped
asking for.

**The pose is a PIN, not an animation**, and that is the part worth copying.
The gun pins its own body every tick and the rig's hand chases wherever it
streams — the route the draw sweep and the hip-point already take — so the
reload is a `reloadW` blend that pulls the gun in and rolls the magwell out to
the off hand. No anim lane, no clip, nothing on the wire. Guarded `if (reloadW
> 0)` like `hipW`, which is what keeps the goldens byte-identical, and a pure
function of the countdown so nothing has to be carried between frames.

**R and X, and both were taken.** They are the genre's two reload inputs and a
player presses them without deciding to, which is what made them worth a
collision each. Both resolved the same way — the verb that was there moved onto
the **HOLD of the same input** (`ActionSpec.pair`): `R` reloads and holds to
drop, `X` reloads and holds to interact. One idiom, taught once. On the pad
that also means interact is a hold, which is what every console shooter does and
which buys something back: **you can no longer swap guns by mistake while
reaching for a reload.**

**ADR 0021 designed that pair and nothing had ever used it, so nothing
supported it.** Three gaps, all found by the gates rather than by reading:

- **`conflicts()` never looked at `mode`**, so the pair was reported as a clash
  and `actions.test.ts` failed outright.
- **The glyph printed bare `X` on both rows.** A hold is part of the INPUT, not
  of the label — `map.glyph()` prints `X hold` now, which also means the
  screen's uniqueness rule stays honest without knowing about pairs.
- **Mode had to become per-device.** A keyboard has the spare key and should not
  pay the pad's 320 ms, so interact is `{ kbm: 'hold', pad: 'longPress' }` —
  the same fact ADR 0022 split the Controls screen over.

**And the first version of the exemption was wrong in the most useful way.** It
let `conflicts()` wave through ANY tap/hold overlap, which made it blind: drop
was moved onto `B` — the build mode's key — and nothing said a word, because
one of the two happened to be a hold. `Z` was the next try and that is dead's
camera framing. **The gate caught both once it was made to.** A pair is a design
decision, so both halves have to NAME each other before the exemption applies.

**What the level rule forbids, and it is not a detail.** `bits()` sends a LEVEL,
not an event, so the tap half always fires on the way to the hold: holding X to
board a truck starts a reload first (it freezes when the weapon stows and
resumes on the draw — existing behaviour). That is survivable only with the
recoverable verb on the tap, which is why throw and drop can never be a pair
whichever way round you put them. It is also why the plan's proposed
`shortPress` mode was DROPPED: a bit true for one frame is exactly the
single-frame pulse `bits()`'s own comment says must not be sent.

**+9 tests**, driven through a real pawn holding a real gun rather than at the
item's seam, because most of what can go wrong is on the way in. The HUD needed
nothing — `createApp` already fed it `reloading` from the countdown, and
`ammo.view.ts` already drops the readout a tier and relabels it.

**THE MAGAZINE LIVES IN `weapons/kit.ts`, and it got there the honest way: it
was written twice first.** Both guns ran the same machine — the countdown, the
two lengths, the pose weight, and the one-tick sentinel that defers the
last-round announce — and keeping the two copies in step was already manual by
the second edit. `MagState` / `MagSpec` / `startReload` / `askReload` /
`tickReload` / `reloadWeight` is the mechanism; `{ size, ticks, emptyTicks,
action }` is what each gun owns, which is the kit's line exactly. 165 lines out
of the two entities, 106 into the kit, and one definition of the sentinel. The
review pass that did it also caught the extraction's own hazard: `MAG` holds
`ACTION_RELOAD`, so it has to be declared after it or the module throws at
load.

**NOT SEEN, and this one is a pose I authored blind.** The tab would not hold
foreground (`WebGPU Device Lost: a valid external Instance reference no longer
exists` — the same wall a previous session hit), so the reload pose has never
been on a screen. The numbers are first guesses off the carry poses. **The pad
pair is unheld too**, and it is the half a player feels: whether hold-X-to-board
reads as deliberate or as broken is not a headless question.

**One real gap, and it is deliberate.** The reload pose is HOLDER-ONLY, like
`hipW` and recoil — a remote player's reload is audible (the action lane carries
it) and invisible. It is where it is because of what a replica can see: the
derive path is fed the WIELDER's replicated animFlags and nothing of the item's
own, and script state does not ride the state lane at all. Closing it means a
way to read an item's own replicated flags, and `setAnim`'s contract currently
says sim logic must never — which is an ADR, not a line.

### WEAPON HANDLING: one path into the hands, one path out

**2026-08-15 · [ADR 0023](docs/decisions/0023-one-path-into-the-hands.md).**
Reported as "we hit a bunch of problems swapping guns", and the audit found
**four ways to put something away and three to take something up**, none of
them agreeing about what a stow does.

**The one that cost a player something: picking a second gun up dropped the
first.** `runInteract` assigned `st.weapon = hit.ref` and stopped — no gear op,
no pin — and a wielded weapon is not WORN, it is pinned to the hand every tick
by the pawn script. So the gun already in your hands stopped being pinned and
fell on the floor behind you. **Walking over a rifle while carrying a pistol
cost you the pistol**, silently. The others were quieter: two of the four stow
paths never pinned the item at its target slot, so it sagged under gravity for
the round trip and snapped back on the confirm tick.

Now `beginStow` and `takeIntoHands` are the only two paths, and every caller
goes through them — Q, a slot digit, a pick-up, a traversal move, boarding a
vehicle.

- **A holstered gun is DARK**, which is what was asked for. Nothing used to
  tell the ITEM anything, so the flashlight switch survived the holster —
  invisible, because the beam is already gated on being wielded, right up until
  you drew the gun again and it came out lit with its lens glowing on your hip
  the whole time. `WielderCtx.stow` is the notice; the deagle and the rifle
  turn themselves off. **It amends a pinned rule** — `gun-flashlight.test.ts`'s
  *"a holstered lit gun keeps its lens"* — and the render half of that rule
  stays, as the second line for a gun worn by any other route.
- **A slot press works both ways now.** Pressing an EMPTY slot with something
  in your hands puts it there, which is also what "press the slot you are
  already holding" means (the item came out of it, so it is empty) — so the
  toggle needs no branch of its own. A slot the item does not fit refuses and
  says so rather than quietly choosing another: the player named a slot.
- **A pick-up refuses rather than dropping.** Both hips full and a pistol in
  hand: the gun on the floor stays there. Recoverable beats irreversible.

**GOLDEN PARITY EARNED ITS KEEP.** `stow` is optional, so an item that ignores
it runs its ORDINARY drive on that tick — which for a weapon means pinning
itself at its carry pose, undoing the slot pin. Pinning before the notice meant
the gun spent the whole stow flight at the hip, and the only thing that noticed
was `wield + fire` drifting two rounding steps at t480, fifty ticks after the
stow, because a weapon in the wrong place is a contact in the wrong place. The
fix is one line of ordering: **notify first, pin last.** That test mostly
measures solver noise and is the reason this shipped correct.

**+7 tests**, each verified by reverting the fix and watching it fail. CONTENT
moves to `1755a6861a59da01` — `WielderCtx`, the pawn and the weapons are all
sim-domain, so the hub and every open tab want a restart. Nothing new crosses
the wire: `stow` rides the existing `useWielded` call, which the engine passes
through without reading.

**Unwatched**, like everything else this session — the swap has not been felt
with a gun in each slot.

### CONTROLS IS ONE PAGE PER DEVICE, and Keybinds is gone

**2026-08-15 · [ADR 0022](docs/decisions/0022-controls-are-split-by-device.md).**
Control configuration was spread over two rail categories that divided along no
line a player would draw: **Controls** held a "Look" group beside a "Gamepad"
group with nothing saying which applied to what, and **Keybinds** printed BOTH
devices' glyphs on every row (`W · L Stick ↑`). A controller player scrolled
past mouse settings to reach their deadzone; a keyboard player read a pad glyph
on every line they would never press. And a rebind took **whatever you pressed
next**, which is ambiguous by construction when the row belongs to both.

Now: **Settings → Controls → [Keyboard & Mouse | Gamepad]**, and the strip
**opens on the device in your hands**. Keybinds is deleted, folded in.

**This reverses a written decision, which is worth saying out loud.** The
rebind painter argued against splitting on two grounds, and both had expired:
*"a row that showed only the device you happen to be holding cannot show you
that you have just overwritten the other one"* — impossible since `rebind()`
started replacing per device class — and *"splitting would lean harder on the
windowing than the information is worth"*, which was wrong on inspection: 38
actions is 38 rows per page either way, and the windowing was fixed first.

- **The strip is a fourth focus region and cost almost nothing**, because
  `FocusGraph` derives neighbours GEOMETRICALLY — Up reaches the tabs and Down
  reaches the rows because that is where they are. `tabs.view.ts` warns that a
  second focus graph is a second chance to strand a control; this is not a
  second graph, it is three more nodes in the one that exists, and
  `ui-layout.test.ts` asserts no dead ends with it present at every size.
- **A row owns one device, and so does its capture.** On the Gamepad page a key
  press does nothing; on the Keyboard page a pad press does nothing. Escape
  cancels on both — it is the one key that can never be bound, and on the pad
  page it is the only cancel a keyboard owner has. The countdown is drawn only
  for a pad capture, since that timeout is the pad's own reason for existing.
- **Sensitivity splits per device; Invert Y does not.** They already scaled
  different baselines (0.0023 for a mouse, 2.6 rad/s for a stick), so one
  slider was always doing two jobs. Invert is a fact about the player rather
  than the instrument, so it is ONE control object shown on both pages —
  which is why the unique-id test became per-page: a global rule would have
  been asserting the opposite of the design.
- **Restore is per device** (`resetDevice`), because one global restore on both
  pages would be two rows doing the same thing.
- **Every verb appears on both pages**, including ones unbound there — the
  digit slots on Gamepad, reach on Keyboard. Hiding a row because it has no
  binding is what makes the missing binding unaddable.

**Kept honest:** the `input.lookSens` key stays the MOUSE one. Renaming it
would be tidier and would silently revert every existing player to 1 — ADR
0021's orphaned-override rule, applied to a setting.

**CONTENT unmoved** (client and view code only). **Unwatched**: the strip has
not been seen on a screen, so whether it reads as a strip rather than as two
more rows is still open.

**And it exposed a controller-only bug in the row windowing, which is the more
useful half.** Reported as *"on Controls → Gamepad we cannot scroll past Aim
assist"* — with mouse and keyboard scrolling fine, which is the tell. **A pad
navigates BY FOCUS**, so it can only scroll a windowed list from the edge of
the window; the wheel moves the offset directly and never consults focus at
all. The edge test read *"scroll when focus is on the LAST VISIBLE row"*, and a
group HEADING cannot hold focus — the Gamepad page's eleventh row is the "Aim
assist" heading, so the deepest focus could ever reach was the tenth, the test
never fired, and thirty-odd rows were unreachable on a controller.

`revealNext` takes a focusable predicate and scrolls to REVEAL the next
focusable row rather than stepping one at a time, so a run of headings costs
one press. It is pure arithmetic in `layout/`, which is what made it testable:
the regression test **walks the real page one Down at a time and asserts every
focusable row is visited** — and with the old rule it names exactly the rows
the player could not reach, starting at 11. **The generalisation is worth more
than the fix: a rule about "the edge of a list" has to mean the edge a CURSOR
can reach, and any UI where one device moves the cursor and another moves the
content will hide that difference from whichever device you tested with.**

Two smaller things from the same pass: **selection follows focus on the strip**
(arriving on a sub-tab shows it, as it does on the rail — the tab bar above
needs a confirm because it is the bigger move), and the row counts in this
file and in ADR 0022 were **corrected against the real page** rather than
estimated: 38 bindable actions, 46 rows on Keyboard & Mouse, 57 on Gamepad.

### …and the menu's scrollbars could not be scrolled

**Reported as "we can't scroll the scrollbars very easily on mouse and
keyboard", and the cause is one line that reads as obviously right.** The input
layer's `wheel` listener opened with `if (!this.locked) return` — and **opening
the menu is precisely what releases pointer lock.** So `Hud.wheel` was wired,
correct, and unreachable: the wheel had never once turned inside the menu.
Thirty rows of Keybinds had a scrollbar, a page-on-click, and nothing else.

It is the same mistake the `keydown` handler carries a comment about — *a modal
screen is operated with the pointer FREE, so gating anything the UI needs on
the lock makes the UI dead* — fixed for the keyboard when COLD LIGHT landed and
missed for the wheel. The hook runs regardless of lock now; what stays gated is
everything BELOW it, so an unclaimed wheel still cannot zoom a camera nobody is
looking through.

Three improvements on top, because a working wheel alone was not the whole of
"easily":

- **It scrolls whichever list is under the cursor.** Rows and rail can both
  outgrow their window, and a wheel that only ever moves one of two visible
  lists appears broken half the time.
- **Three rows a notch**, not one. One row per notch is why a long list felt
  unscrollable — reaching the Menu group meant twenty-odd separate flicks. It
  is the browser's own default for a text line.
- **The thumb DRAGS.** That is what "scrollbar" means to a mouse and it was the
  one thing these bars could not do. A press on the thumb grabs it, a press on
  the track still pages — different gestures, deliberately — and the drag jumps
  to position rather than paging, because a drag is a continuous statement
  about where in the list you want to be. `dragTo` inverts `scrollThumb`
  exactly, and the test asserts the round trip rather than the arithmetic: two
  independent formulas is a grab that drifts off its own ink.

**CONTENT is unmoved**, which is the proof it stayed client-side.

**Unwatched, and this one is squarely a feel change.** The browser tab would
not hold foreground again, so the fix was verified by dispatching synthetic
wheel events at the live app and watching the hook fire while unlocked (it
does) and the camera stay put (it does) — the mechanism, not the hand. Whether
three rows is the right notch, and whether the thumb feels attached while
dragging, are questions for a mouse.

Checked and deliberately NOT changed: the steering rate limiter. `steerAngle`
0.5 over `steerRate` 6.0 is full lock in 83 ms against a human flick of
100–150 ms, so the player's thumb is the slower of the two and the limiter
only catches movement faster than a hand makes. It is still doing its original
job for the keyboard, where the input is a step function. The arithmetic is
written down where the tunable lives rather than left to be re-derived.

**NOT VERIFIED, and it is the important half.** None of this has been felt.
The browser automation would not hold foreground this session, so the live
pass did not happen — the app boots clean and builds, and that is all that was
confirmed. **Analog throttle is the thing to test first**: feather RT and
confirm it is not a switch. Then whether the handbrake wants RB or A, whether
`LONG_PRESS_MS` 320 reads as deliberate or as broken, and whether the
crosshair's new word lands before you press. Also unheld: dead's own HUD does
not draw a help line at all (COLD LIGHT deliberately has none), so the
glyph-driven `worldHelp` is currently correct and invisible — the in-scene
prompt is doing that job alone.

---

## THE GAME STARTS ON A PLATFORM

**2026-08-15 · [ADR 0020](docs/decisions/0020-high-ground-is-content-not-a-navigation-hole.md).**
The opening was a scramble: a fresh pawn arrived on the plaza floor, empty-
handed, inside the world the horde walks, with the two guns lying on the
tarmac somewhere nearby. It now arrives on a **10 × 10 deck three metres up**
with the deagle and the rifle a stride either side of where it lands — so the
first thirty seconds are a look around and a choice of when to go down,
instead of a search under pressure.

**It is content, and the whole thing is one folder** (`content/platform/`) +
two manifest lines + a re-stamp. The only framework touches are the two
config seams that already existed for exactly this and one word beside them:
`spawnPos` in `site/main.ts`, `spawnPoint` in `site/server.ts` (solo and match
have to agree or they are different games), and `platform` joining ground and
pawn in `protectedDefs`, because the place tool should not let you delete the
floor every future spawn arrives on.

**Every height in it is arithmetic off a number that already existed**, and
writing them down is most of what the folder is:

- **3.0 m of deck comes from the zombie's reach.** A swipe lands within
  `SWIPE_LIFT` 2.0 m centre-to-centre, so the deck is sealed while
  `DECK_TOP + CAPSULE_HALF − SWIPE_LIFT` clears the attacker's own centre —
  at 3.0 that floor is 1.875 m against a body centre of `0.875 × height`. It
  would take `height > 2.14` to reach it, and `MORPH_RANGE` caps at 2.0:
  **not "no zombie we spawn" but no zombie this engine can build.** The
  world's tallest walker is 1.12 and clears by nine tenths of a metre.
- **The slab's underside at 2.25 comes from the FLOW FIELD**, and this is the
  one that would have been silent. Goals are the players' own cells, so a
  player on the deck puts the horde's only goal *under the slab*. The first
  draft ringed the legs with a tie-beam at 1.1 m — inside the walker band
  (0.35–2.0) — which walls that goal into an island and kills navigation
  map-wide with nothing to see and no failing test. Eight 0.45 m legs with
  four metres between them are the whole footprint's contribution now, and
  `platform.test.ts` counts the open cells for exactly that reason.
- **The stoop exists because the arithmetic could not see the floor.** The
  slab edge is a textbook lip — the ledge catch probes forward at feet +
  2.05/1.75/1.5, casts down from 0.35 above the hit, and a 3.0 m top answers
  from feet 0.85 through 1.40, which a standing jump crosses twice. What that
  misses is that **there is nowhere to stand when you jump**: the face starts
  at 2.25 and a 1.75 m pawn walks in underneath it. Driven for real, the pawn
  ran under the deck, wedged against a leg and bunny-hopped there forever. So
  one face carries a solid pier from the ground to a cap flush with the deck.
  One pier and not four: a structure with one way in has a front.

**Watched live on the real GPU** (Chrome/WebGPU, `?horde=60`), which settled
two things headless could not. The picture is right — you spawn on the deck,
the yellow grip band reads from across the plaza, the guns are lying where
they were staged, and the horde is *below you*, small, in the fog. And the
perch is worth something: standing on it, untouched, while the pack pressed
into the legs; **stepping off it, dead in about four seconds.** That contrast
is the feature working, and it is also the answer to "is a sealed perch a
fortress" — the deck is safe and nothing else is, including the hang on the
way back up, which puts your centre 1.0 m below the lip and squarely back
inside swipe range.

**Two things NOT verified.** The stoop has not been seen from the plaza — the
climb is pinned end to end through the real ledge-catch/hang/mantle pipeline
by `platform.test.ts`, so it works, but whether it *reads* as the way up from
the ground is a question for eyes I did not get. And the climb has not been
felt with a hand on the keys: a tap-jump deliberately does not reach
(`RELEASE_GRAVITY_MULT` 2.1 — that is the pawn's own variable jump height,
not something the platform gets to opt out of), so the move wants a held
Space, and whether that reads as demanding or as fiddly is a feel call.

---

## COLD LIGHT — the interface, and it is in the scene

**[ADR 0017](docs/decisions/0017-the-ui-draws-itself-last.md) ·
[ADR 0018](docs/decisions/0018-bindings-are-client-side-and-contextual.md).**
The DOM HUD is gone. Every mark is a canvas painted into a texture on an angled
quad in `UiSurface`'s own scene, composited as the **literal last operation** of
the post chain — after grain, after the vignette — so the grade, the fog and the
frame's own reactions can never reach it.

**Watched live, on the real GPU** (Chrome/WebGPU, `?horde=0`): the world, the
HUD, the menu, the character portrait and a settings pick, all confirmed on
screen. That is a first for this repo in a while and it is why the numbers below
are corrections rather than guesses.

- **The design is bone-white and carries no hue.** Not restraint for its own
  sake: `selectiveSaturation` drains the world and spares red, so an accent
  would compete with the one signal the renderer works hardest to protect.
  `ui-tokens.test.ts` fails if a chrome token gains chroma or leans a different
  way from the rest — the rule is a gate, not a comment. Hierarchy is carried by
  a wide type scale (11/13/16/22/40), three weights, three rule ranks, and
  spacing. A pleasant side effect: it is colourblind-safe by construction.
- **Sizing is a FRACTION of the viewport, not a number of pixels** (ADR 0017's
  addendum). Declaring panels in CSS px is a fixed PHYSICAL size: the menu
  occupied half the width of a 2560 display, and its 520 px minimum height was
  taller than a landscape phone. A design space plus a height-driven scale
  fixes both, and the scale floor is 1 — a short screen gets fewer rows, never
  smaller type. Two things that only showed once it filled the screen: a row
  needs a bounded measure even when the panel does not (`MAX_ROW_W`; "Move
  forward" had been sitting 985 px from its "W"), and a clipped list must still
  SCROLL or its tail is unreachable — the rail showed four of six categories on
  a phone and Keybinds and HUD could not be reached by any input.
- **The menu button is its own object in the frame's corner**, and the icon is
  the design system compressed: three stacked rules at the three RANKS. It is
  the logo slot; `paintMenuIcon` is the only thing that draws there. It was
  briefly moved INTO the menu's header (with the panel taken near-full-bleed so
  the mark landed near the corner) and moved back: an inset panel with a curve
  reads as a surface standing in the world where a full-bleed one reads as a
  page, and the curve needs margin to curve into. The menu steps its header
  aside when the two would collide — measured from the real overlap, not a
  breakpoint.
- **THE SURFACE NEVER MOVES.** The drift — a damped lag on the look, the
  reference's own signature — is removed. It was hiding a correctness bug (the
  reticle rode it, so the mark you aim with slid off the point the sim shoots
  at), it was four times too large (a root rotation's screen throw is very
  nearly the angle in radians as a fraction of the frame), and reduced to a
  sixth it was still wrong — because a readout that moves is a readout you have
  to re-find, every time you turn.
- **The ` dev panel is back, and rebuilt around how this repo measures.** It
  had been lost outright when the DOM HUD went — the plan said the sidebar
  stayed and it did not. It is an in-scene panel now, and three of
  `docs/performance.md`'s rules are built into the layout rather than left in a
  document nobody has open while measuring: **`gpuMs` is the hero and fps is
  demoted and labelled vsync-capped**; **the graphics tier is on the panel**, so
  a number can name the preset it was taken at; and **it says loudly when the
  window has lost focus**, which is the failure that made two of that document's
  own figures inferred rather than measured. It also carries `draws` (the one to
  watch when adding visuals), entities/bodies/tick, the net block, and
  `pointer: UNLOCKED` — the tell for "the camera died".
- **The ANGLE was the effect all along**, and it is now doing the whole job:
  9° → 16° yaw, −10° pitch, and the readouts gained the menu's bow so they are
  curved glass rather than tilted stickers. A tilt reads as PLACEMENT; motion
  only ever read as unreliability.
- **A tilted panel does not stay inside its own footprint.** Yawing brings the
  near half closer and projected size goes as 1/z, so that half magnifies
  outward — at 16° a 44 px margin rendered as ~14. `HUD_MARGIN` is 60, and the
  arithmetic is written down where the constant lives.
- **The HUD barely scales; the menu fills the screen.** They are read in
  opposite ways — a menu deliberately, a readout at the edge of vision — so the
  HUD takes a heavily damped share of `uiScale` (0.3) and stays sized against
  the eye rather than the window.
- **Three things the live pass corrected**, each of which reads as plausible on
  paper: the damage wash at `FLOOR_MAX` 0.55 put ~95 % pure red over everything
  outside a small central hole (now 0.22, and suppressed behind the menu); the
  falloff started at 0.42 and flooded the frame rather than rimming it (now
  0.68–1.3); and **HUD scale was scaling the wrong thing** — multiplying a
  panel's `cssW/cssH` gives its layout more ROOM at the same type size, so the
  readout got emptier instead of bigger and the health number fell out of the
  bottom of its own panel at 0.75. `PanelOpts.scale` magnifies the footprint and
  leaves the coordinate space alone.
- **Two ordering bugs that produce no error at all.** `createSchizoApp` built
  the environment — and therefore the post graph — before the HUD existed, so
  the world asked for a surface that was not there yet, silently got none, and
  the chain ended at the grain: everything rendered correctly and the interface
  was simply absent. And a key press shorter than one frame was missed
  entirely, because `update()` sampled "is it down NOW"; a brisk tap is ~30 ms,
  which is a whole frame at 30 fps. Both are fixed and both are the kind that
  only a screen finds.
- **`@schizo/ui` is a new package**, and taking it was the point as much as the
  code: it knows rectangles, textures, focus and events and names no colour,
  panel, tab, readout or key. PLAN.md §2 says the `@schizo/*` boundary is a
  hypothesis until something else is built on it — this is the first thing built
  to test it.
- **The menu does not pause**, which is right for an authoritative sim and is
  also what Division does. It releases pointer lock, pushes an exclusive `menu`
  context so no sim verb fires however it is bound, and sends an explicit
  **NEUTRAL** frame — not silence. The hub holds a client's last frame, so going
  quiet while W is held walks the pawn forever; invisible in solo.
- **The character on HOME is the REAL pawn.** `MenuCameraRig` wraps the stock
  rig and eases the real camera into a three-quarter portrait, aimed to the
  pawn's screen-right so the body lands in the tab's unpainted well. No second
  scene, so it wears what it is wearing, at whatever size `morph` made it.

### Controls are a table now, and a pad can reach them

Eleven hardcoded `if (this.keys.has('KeyF'))` lines became an `ActionMap` over a
rebindable table. **Rebinding cannot desync**: only `Buttons` bits cross the
wire and the engine carries them opaquely, so a binding is client-side by
construction and the CONTENT stamp does not move.

- **Two action domains that cannot mix.** Sim actions carry a bit; UI actions do
  not, so opening the menu has no path to the pawn however it is bound.
- **Contexts**, so `Q` holsters in play and cycles tabs in the menu without
  either being a special case — which is the only honest way to fit dead's verbs
  onto sixteen pad inputs, since a pad has no modifiers.
- **Analog stick movement already worked.** `pawn.ts` clamps with `vClampLen`
  rather than normalising, so a stick at 0.4 gives 0.4 × speed for free. This
  was the largest anticipated cost of controller support and it was already paid.
- **The focus graph is a LAYOUT concern**, in `@schizo/ui` from the start: a pad
  navigates by focus, so a layout returning only rectangles is unusable on one.
  Neighbours are derived geometrically, and **alignment is decisive rather than
  weighted** — a test caught the weighted version choosing a tab 85 px away and
  70 px up over a row 380 px away and perfectly level. Asserted at ten window
  sizes: no dead ends, and every node reaches every other.

### …and a pad can now actually play

The table above was written the day the input layer landed and was true about
the input layer. It was not true about the game: four gaps sat between "the pad
code is correct" and "a controller player can play", and every one of them was
silent.

- **Pointer lock gated the sim frame**, and there is no way to request lock from
  a pad. A controller player could look around — the look accumulator runs in
  `pump()`, outside the gate — while the pawn never moved. `Engagement` replaces
  it: `engaged = locked || pad in hand`, with a latch rather than a live device
  read (a live read freezes the pawn when a pad player bumps a key), the latch
  cleared when a click takes the lock, and a `blur` handler doing the focus job
  that pointer lock used to do by accident. ADR 0018's addendum.
- **Rebinding destroyed the other device's binding.** The capture called
  `set(action, [b])` — the whole list — so rebinding Jump on the keyboard threw
  away its `A`. Invisible, because the row shows the glyph for the device you
  are holding. `Bindings.rebind()` replaces per device class, and rows now show
  both glyphs.
- **A rebind row was a trap on a pad.** Capture listened for `keydown` and
  `mousedown` only and `update()` returned early, so a pad player who opened one
  was stuck with no input that could get them out. `PadCapture` polls, arms on
  an at-rest pad (or it binds the `A` that opened the row, every time), and
  times out at 5 s because Escape is the only cancel and a controller has none.
- **Four settings did nothing.** Look sensitivity, invert Y, stick deadzone and
  response curve each had a key, a default, a reader, a menu row and no consumer
  — `GamepadReader.tuning` was never assigned. Every test passed; the store
  suite proves a reader EXISTS, which was never the question. It now scans for a
  call site.

`conflicts()` also went from written-and-never-called to running after every
bind, naming the clashing verbs under the row. Reported, not refused.

### The menu is navigable by all three devices now

**2026-08-15.** COLD LIGHT was designed pad-first and it shows — the focus
graph, the nav repeat, the windowed lists and the per-device prompts were all
there. What was missing was everything a MOUSE does, plus one bug that only a
pad could reach.

- **Confirm on a focused tab fired a settings row.** Tabs are in the focus
  graph and draw a focus outline, so a pad player navigates up into the bar and
  presses A — and got whatever row sat at that index, flipping a toggle or
  opening a rebind capture. The cause is worth keeping: **`'tab:'` and `'row:'`
  are both four characters**, and the shell read ids with hand-counted offsets
  (`startsWith('rail:')` → `slice(5)`, else `slice(4)`). One `parseFocus` now,
  no magic numbers, and the collision is unrepresentable rather than fixed.
- **Sliders were mouse-inoperable.** `activate` answered for toggles, choices
  and rebinds and simply returned for a slider — so all six (sensitivity, HUD
  scale, deadzone, curve, rumble, aim assist) could only be moved with the
  arrow keys, and clicking one highlighted the row and did nothing. A click on
  the track now sets the value by POSITION, snapped to the control's own step;
  `sliderTrack` is shared with the paint so the grab cannot drift off the ink.
- **There was no hover.** The menu button was the only thing on screen that
  reacted to being pointed at; every row, tab and category was a blind click.
  The pointer now moves FOCUS rather than maintaining a second highlight —
  one state, so the two devices cannot disagree about where the player is.
- **The wheel zoomed the camera behind the menu.** The in-scene UI got first
  refusal on clicks from the start (`input.onPointer`) and never on the wheel,
  so a windowed list — Keybinds is sixteen rows and fits four on a landscape
  phone — had no mouse path to its lower half. `Hud.wheel` is the missing half
  of that seam.
- **Escape closes it.** The kit deliberately does not bind Esc, and is right:
  during play the browser takes it to exit pointer lock and never delivers the
  key. But `back` is live only in the `menu` context, and opening the menu is
  what RELEASES the lock — so by the time the binding can fire, Escape is an
  ordinary key. The general rule holds; this is the one context it does not
  cover. Backspace stays.

Two more found by playing it, both of which had survived every green test:

- **A click did everything TWICE.** `confirm` is bound to mouse 0 in the kit's
  scheme, and dead's menu also routes clicks by POSITION through
  `onPointer` — so one click fired the positional path AND, on the next
  `pump`, a blind `confirm` on whatever was focused. A toggle went off and
  straight back on inside two frames (the crosshair setting, visibly), a
  choice stepped twice, an action row ran twice. The kit's default is not
  wrong; it is wrong HERE, which is what overriding a scheme in content is
  for. The rule is now a test: **no menu verb may carry a mouse binding**,
  because an in-scene UI routes clicks by position and a positionless binding
  for the same verb is a second path.
- **Confirm on a rail category did not enter it.** The rail's selection
  already follows its focus, so pressing A on "Controls" re-selected the
  category that was already showing and nothing moved — and RIGHT, the actual
  way in, is not something anybody guesses. Confirm now moves focus to the
  first row that can take it, deferred to the layout pass because the new
  category's rows do not exist until `frame` recomputes them and the first row
  is usually an unfocusable section heading.

**Focus flashed on HOME whenever you changed tabs**, and the shape of that bug
is worth more than the fix. `selectTab` clears the focus, and the layout then
calls `graph.reseat(null)` — which does not mean "leave it unfocused". It
answers `first()`, and `first()` is top-most-then-left-most, which in this
layout is **always a tab**. So the outline landed on Home, and the next
`mousemove` re-focused whatever was under the cursor and took it away again.
**Only a mouse ever showed it, because only a mouse has a hover to correct
it** — a wrong state that another input path immediately overwrites is visible
on exactly one device, and it is the device nobody was testing the pad work on.
Null focus survives the layout now, and a fresh navigation press starts from
`entryFocus` — the page body — rather than from the tab bar it used to jump to.

**Both windowed lists have real scrollbars.** `moreMark` — a short faint rule
at the cut edge — said "there is more" and nothing else: not how much, not
where you were in it, which on a sixteen-row keybind list showing four is most
of the question. The bar is the SLIDER's idiom turned on its side, so it needs
no new vocabulary: a `TRACK` channel and a full-ink thumb, sized to the
fraction visible and placed at the fraction scrolled, with a floor under the
thumb so a long list still leaves something to see and to hit. Clicking either
side of the thumb pages. **The gutter is reserved whether or not a bar is
drawn** — taking the width only when a list outgrows its window would re-flow
every row the moment it did, and that is the one thing this layout promises
never happens.

**The Defaults category is gone**; each restore now sits at the TOP of the page
it affects — settings on Graphics, controls on Controls. Two rules pulled
opposite ways and both survived: a group's actions draw after its controls
(an action among value rows invites being pressed while scanning), so giving
each restore its own group satisfies that and lets group ORDER put it first.

And two more from play, both in the settings screen itself:

- **The graphics preset appeared not to work, and it was three failures in one
  coat.** `buildSettings` runs from a THUNK the shell re-invokes every time it
  asks a tab for its rows, and the graphics control held its index in a
  closure — so the pick applied (the world really did rebuild its post chain),
  the row snapped back to the boot value, and a second press stepped from the
  stale index. It also never called `writeSetting`, so the choice was lost on
  reload and the dev sidebar disagreed with the menu about which preset was
  live. The control is stateless now, reading and writing the same key the
  sidebar uses — which is what its own comment had always claimed it did.
- **`resetAll` had existed in the store from the beginning and nothing called
  it.** Same shape as the four settings with a reader and no consumer. There is
  a **Defaults** category now, with settings and binds as separate rows (the
  store always said they should be — a player who wants their graphics back
  rarely wants to lose their binds), and a destructive row ARMS on the first
  press and fires on the second rather than growing the shell a modal.
  `SettingSpec.initial` now means the shipped default rather than the value
  this session booted at, which is what gives the reset a target.

**Unwatched**, the rest of it. The hover and the slider grab in particular want
a mouse on the real angled surface — `panelAt` already does that projection for
clicks, so the arithmetic is shared, but "does the grab land where the ink is"
is a question for eyes.

### Aim assist, and the ADS tighten that was mouse-only

**2026-08-15 · [ADR 0019](docs/decisions/0019-aim-assist-moves-the-crosshair.md).**
A twin-stick player in a shooter is strictly worse off than a mouse player, and
no amount of deadzone or curve tuning closes it — those make a stick
comfortable, not accurate. dead had no assist and it was not on the backlog:
nobody had considered it, so it read as "controller support is complete".

**The industry default is unavailable to this game, and that is the design.**
Bullet magnetism — widen the hit test so a near-miss lands — is rejected three
times over: ADR 0014 makes ballistics aim-true (*"the crosshair is truth"*), so
a fat cone makes the crosshair LIE; it is sim code, so it enters the
determinism domain and moves the CONTENT stamp; and it would have to be
bit-identical on the hub. So **everything moves the actual crosshair**:

- **Friction** near a target (look rate → 55 % dead centre), which is the
  larger half of what "console aim feels good" actually is and the half nobody
  notices happening.
- **A pull** toward it, **proportional to how hard the stick is already being
  pushed**. That gate is the entire feature: a pull that runs at rest is a
  reticle that drifts on its own, and it reads as the game playing itself. It
  is asserted three ways, including against a target the assist IS locked onto
  so the test cannot pass by being inert.
- **Adhesion is deliberately absent** — the reticle tracking a strafing body
  while you hold still is the one that genuinely aims for you.

**Target selection is where dead differs from every other shooter.** A normal
game picks the nearest target to the crosshair and stops. This one puts forty
overlapping bodies inside the cone, several within a fraction of a degree,
re-sorting every frame — so naive selection hands the lock around and the pull
tears the reticle between candidates. Worse than no assist, and visible only in
a crowd, which is to say never in testing. Three answers: hysteresis
(`STICKY`), a cone that is an **angular SIZE rather than an angle**, and **one
raycast for the winner only** — a ray per candidate is exactly the per-body
wasm cost horde.md spent two phases removing.

**The cone was the thing that made it feel weak, and the fix is the interesting
one.** It shipped as a flat ~7° half-angle, which sounds neutral and is quietly
backwards: a body's angular size falls off with distance, so a fixed cone
covers eight body-widths at 25 m and barely one at 4 m — most generous where it
is least needed, tightest in the knife fight this game is made of. In a hand
that reads as *"it could be a little more helpful"*, because nothing looks
broken, you just keep missing. It is now `CONE_MARGIN` body-radii of slop:
**~16° at 4 m, ~6° at 20 m**. And the normalization that came with it is the
crowd fix too — ranking by `error / cone` means a body 8° off-axis at 3 m beats
one 3° off-axis at 25 m, which is the body you can see AND the one your bullet
reaches first. Friction went 0.55 → 0.48, hip-fire's share 0.6 → 0.8 (a horde
is fought from the hip; a fight where you have time to pull LT is not the one
that needs help), and the default strength 0.8 → 0.9. A target is a def SHAPE (`def.onHit !== undefined`, the
engine's own `hittable()`), never a name, so the framework still does not know
what a zombie is; bodies already ragdolling are skipped, or the assist drags
your aim to the floor mid-fight.

**It cannot desync, and the stamp proves it.** The assist shapes yaw/pitch
before `sample()` builds the frame, so what crosses the wire is an ordinary
look angle. CONTENT is unmoved — ADR 0018's argument for rebinding, applied to
a whole feature.

**And it exposed an older bug on the way in: ADS did nothing at all on a pad.**
`input.sensScale = pawnAiming ? 0.55 : 1` is written every frame and was read
only by the mousemove handler, so pulling LT tightened nothing. Same shape as
the four settings that had a reader and no call site — **a writer with only one
of its two consumers**, and no type that can catch it.

**Unheld.** Every number is a first guess. The test that matters is not "can I
hit one zombie" but a horde: sweep across it and watch whether the reticle
holds one body or tears between three.

### …and the camera moves, which it did not

**2026-08-15.** A pad player's camera sat wherever it started, for the whole
game. **The wheel is a BUNDLE, not an input** — `input.onWheel` runs a priority
chain of three jobs (claim a tool, push a held object, zoom the camera) — and
the pad had been given exactly one of them, `reach` on LB/RB. Two of three were
missing through a release that called controller support complete, and the
reason none of the assertions caught it is the sharpest part: camera distance
carries **no `Buttons` bit and touches no `InputFrame` field at all**. It is
pure client state, so even the widened "anything that reaches `InputFrame`
needs a pad binding" net — itself written after `reach` slipped through the
first net — walked straight past it. Each net was drawn around the last thing
that escaped.

**A pad gets framings, not a ramp.** `cameraFraming` on **VIEW** steps a
three-entry ring: first person (0) → shoulder (3.2 m) → wide (8.5 m) → wrap.
The two distances are read off `camera.ts`'s own framing window rather than
picked — 3.2 sits just past `FRAME_NEAR` where the over-shoulder offset is
still ~99.6 %, and 8.5 IS `FRAME_FAR`, the distance the framing centres itself
at, so the pawn lands dead centre with ground around it. **A wheel and a button
want different VERBS, not different rates:** a wheel converges on a value by
steps you watch, a button cannot be aimed that way and a held ramp is something
you overshoot. Three framings can be learned by muscle memory; a continuum
cannot be aimed blind.

**VIEW rather than R3**, because R3 is a click on the stick that aims — a
mid-fight press costs a little accuracy in a game whose whole weapon story is
that the crosshair is the truth (ADR 0014). Cheap to choose, invisible to lose,
so there is a test.

**The CONTENT stamp did not move, and that is the point** — ADR 0018 promises a
binding can never require a re-stamp, and a new verb that never reaches the sim
is the case that proves it. The framework side is one optional method
(`CameraRig.zoomTo`); every framing, distance and binding is content.

**Two stale backlog items fell out of the reading**, both claiming work that
was already done: stick-centre calibration ("wants a decision") shipped BOTH
answers — `autoCentre()` at connect and explicit *Centre sticks* / *Reset
centring* rows with a live offset hint — and the deploy item was ticked
earlier the same day. PLAN drifts stale in the direction nobody checks.

**Unwatched.** The three distances are guesses off arithmetic, not off a
screen; at wide, a canonical pawn is ~14 % of screen height.

A pad has since been plugged in, and it moved two of these from theory to
fact. **A GameSir in X-input mode reports `mapping: "standard"` despite a
non-Microsoft vendor ID (`3537:1014`)**, so the `poll()` filter is right as
written and needs no loosening — that had been the largest anticipated risk.
Rumble has an actuator to talk to. The four-layer diagnostic ladder that took
to find, and the USB failure signature that wasted most of a session, are
written down in **[docs/controllers.md](docs/controllers.md)** so the next
person starts at the bottom instead of at the code.

Two corrections came out of real play, both in ADR 0018's addenda, and the
second is the one worth carrying forward: **focus must SUSPEND engagement, not
clear it.** An unfocused document gets no gamepad updates, so clearing the latch
on blur removed the only route back — the game died and stayed dead. Under
`follow_mouse = 1` that needs nothing more than the pointer resting over another
window. The general shape: *a state that can only be re-entered through a
channel the state itself disables is a trap*, and no test that does not model
the channel will find it.

**Still owed to hands.** The logic is covered; the feel is not, and no test will
settle any of it — the two rumble shapes, deadzone weight, the curve at fine
aim, nav repeat on a stick, and `hang.ts` / `vault.ts` thresholding the stick at
`> 0.5` (sim code: the fix moves the CONTENT stamp and wants the goldens checked
rather than assumed). Known gaps are PLAN.md §2.5: trailer unhitch and camera
zoom are keyboard-only, the `vehicle` context is declared and never pushed,
there is no outer deadzone, and the glyphs are hardcoded Xbox.

---

## The look: a night with a frame around it

Four systems, one picture. The palette gets the geometry; everything past it
is the frame, and the frame is where the horror is.

### The post stack ([ADR 0016](docs/decisions/0016-the-look-reacts-but-the-pipeline-is-built-once.md))

Four presets (`off` / `low` / `medium` / `high`) in the ` sidebar, remembered,
plus `?gfx=` for a sweep. **It is content** — `content/world/post.view.ts` +
`quality.view.ts`. The only framework work was the two things content
genuinely could not reach, both hanging off the `Environment` handle ADR 0017
already made the live seam: `update(EnvFrame)` each frame before the draw, and
`settings` in the sidebar. `site/main.ts` was not touched.

**The rule is ADR 0011's, generalized from materials to the pipeline:** build
the graph once per tier, drive everything reactive with uniforms. A damage
flash that added a node would stall on exactly the frame you got hit.

- **The mist is two fog terms and the second is load-bearing.**
  `exponentialHeightFogFactor` fogs by depth BELOW a height, so above it it
  contributes *nothing* — the warehouse roof would sit at 200 m in perfect
  clarity. A gentler `densityFogFactor` puts the aerial haze back. Pinned by
  `mistFactor()`, the same arithmetic in plain JS. The factor reads the
  FRAGMENT's height, so a body dissolves from the ground up: at 40 m its feet
  are at 0.91 and its head at 0.51, and the head only crosses 0.9 near 72 m.
  The 92 m horde ring is past 0.97 at every height a body occupies.
- **The frame answers you.** Health is a rubber band, not a state (the pawn
  regenerates, so the world closes in and opens back up); a hit spikes the
  vignette and the fringe for 0.45 s; and the vignette + local contrast ride
  the **Director's own intensity**, so the picture tightens through a build-up
  and opens in the relax valley. That replaced a `nominalPop` crowd term which
  was a static proxy for exactly this signal, written before anyone noticed
  the real one was being computed one folder over.
- **The vignette was HALVED after playing it** (2026-08-14): `VIG_REST` 0.65 →
  0.34, the falloff moved out to 0.7–1.45, desaturation 0.55 → 0.32 and the
  ceiling 0.92 → 0.72. At 0.65 the corners sat at 35 % brightness before
  anything had happened, so "darkness as a mechanic" had nowhere left to go
  when something did — a vignette already near its floor cannot close in. The
  reactive terms are unchanged and now have room to be felt.
- **The post vignette is BLACK and carries no red.** `DomHud` already owns the
  red wash and the directional tick, which a full-screen effect cannot
  express. The HUD says what happened and from where; the frame says what it
  feels like.
- **Left 4 Dead's fourth filmic effect** is local contrast, and we had three.
  It is an unsharp on luminance expressed as a *ratio*, which is what lets a
  detail signal measured on the linear scene texture be applied to the
  tone-mapped image — a ratio is exposure-invariant where a difference would
  be swamped in the shadows, which is where this world lives. Two more of
  Valve's rules we were getting wrong: **grain now fades out of bright areas**
  (uniform grain "causes players to tire of it fast"; ours stays additive so
  it still works in the blacks, and the gate takes it off the headlights), and
  **the vignette desaturates** as well as darkening, on the same falloff.
- **Two bugs that only real hardware could find**, both of which assemble
  perfectly headless: r185's `chromaticAberration` documents a screen-centre
  default for `center = null` and never implements it (null → shader input →
  the entire graph dies at build, i.e. a black screen), and GTAO turned the
  plaza grid into dark dashes because line geometry has no normals and the
  MRT wrote garbage. Fixed at the source with a per-material `mrtNode` —
  **and retired since: the grid itself is gone** (see "the ground has no
  grid" below), so the material override went with the geometry that
  needed it.

**Costs** (docs/performance.md has the full table and the method): the whole
filmic layer is ~0.8 ms together, AO is **~0.3 ms** (budgeted as the expensive
one; it is not, so it moved DOWN to MEDIUM), volumetrics ~0.9 ms, and depth of
field was **~1.2 ms and twelve draw calls** — more than everything else
combined, paid every frame whether or not you are aiming because the graph
cannot be rebuilt on a keypress. That node also rested SOFT: its composite
blends by CoC alone, so resting bokeh 0 replaced everything outside the focal
band with a half-res copy of itself and HIGH read softer than MEDIUM. First
patched with an aim-ramp mix, then REPLACED outright — the gather DoF
(`dof.view.ts`, docs/gather-dof.md) is six draws, tile-classified so the
resting work collapses, and passes the source through exactly at rest. All of it
sits inside a frame whose CPU half is 7–12 ms: **the sim is still the wall.**

### The fog has two halves

What we had was ABSORPTION — what light loses reaching your eye. What was
missing is the fog **lighting up**, and in a world whose entire lighting
argument is "the headlights are the only warm thing on screen", the beam was
lighting surfaces and nothing in between. That is why the mist read as a
filter over the picture rather than as air in it.

**Cheap half** (no new passes): the ground density is modulated by drifting
world-space noise, so the mist pools and moves; and the fog colour leans
toward the moon as you look toward it, which is most of what "the air glows
near the light" looks like for one dot product.

**Real half** — `content/world/volumetric.view.ts`. `VolumeNodeMaterial`
(first-party, r185) raymarches a camera-following **70 m** volume and
evaluates the REAL lighting model at every step, so lights scatter through the
mist with their own shadow maps cutting shafts out of it. Notably this is the
node `GodraysNode` could not be: that one branches on `isPointLight` /
`isDirectionalLight` only and silently does nothing for a `SpotLight`, which
is what every local light in this game is.

**~0.9 ms and 4 draws**, in MEDIUM rather than HIGH — fog is this game's whole
aesthetic, and putting its best expression behind the top preset would mean
almost nobody saw it. Verified on real hardware with a beam pinned on: the
cone reads through the mist, bodies standing in it separate from the dark, and
the ones outside stay silhouettes. Two things make it affordable: the pass
draws ONE BOX regardless of how many zombies exist, and the volume is small
because our own mist already hides everything past it — so a fixed step count
buys dense steps. Quality and cost move the same way for once.

**Spot lights only, and that is a hard constraint rather than a taste.**
`VolumetricLightingModel.direct()` returns early unless
`light.distance !== undefined`, and `DirectionalLight` has no such property —
so the moon *cannot* scatter. It was briefly added on a measurement that read
"below the noise floor"; the measurement was real but the reading was wrong,
because it measured free by doing nothing. Directional inscattering is in the
game cheaply through the absorption term's sunward tint instead.

### The other half of the air: dust you can see move

**2026-08-19, branch `dhin`.** Volumetrics put LIGHT in the air. What it
cannot do is give the air PARALLAX — discrete near-field specks that slide
against the world as you turn, which is the cue that reads as "atmosphere"
rather than "a filter over the picture". `content/world/dust.view.ts` is that
layer, and it is the first particle system here that belongs to no entity.

**It could not be an emitter, and that is the interesting part.**
`render/emitters.ts` is the kit's particle machinery, but it is
entity-anchored by construction: it scans `world.entities`, looks each up in
`Views`, and emits at a part or a wheel contact. Every particle in the game so
far belongs to a *thing* — exhaust to a tailpipe, dust to a tyre, a puff to a
bullet hole. Ambient dust belongs to the air, so it hangs off the
`Environment.update(EnvFrame)` hook instead, the same seam
`soundscape.view.ts` already uses. **No framework file was touched.**

**The CPU does nothing.** A mote's position is a pure function of (seed,
clock, camera) — no birth, no launch velocity, no drag curve, so there is no
state to integrate and nothing for a particle loop to do. The whole field is
one instanced draw whose vertex shader computes where every mote is; the
per-frame CPU cost is three uniform writes. That is
`docs/horde-procgen.md` §5's "FX and particles as compute", arriving for the
one effect that gets it for free.

**The wrap is what makes it affordable.** Motes live on a fixed lattice,
drifted by a global wind, folded modulo a 26 x 12 x 26 m box centred on the
CAMERA. Walk anywhere and the dust is already there; a mote leaving one face
is the same mote arriving through the opposite one. Constant count, no
spawn/despawn churn, no distance LOD — the volume travels with you. The fold
is why the seed field must stay uniform: a bias toward the floor would not
read as dust settling, it would slide up and down with the camera as a
visible density band. Height falloff is therefore a function of world y in the
shader, where it is stable.

**~0.2 ms and ONE draw call** for 3000 motes at HIGH — toggled live on a
settled scene, 4.85 -> 5.05 ms GPU, and the draw count moved by exactly one.
Treat the millisecond as a ballpark rather than a pinned figure: the dev
panel's reading drifts by a couple of tenths as the wave populates, and a
re-measure on a live scene could not separate the effect from that drift. The
draw count is exact. MEDIUM runs 2000; LOW and OFF draw none, by LOW's own rule that
it keeps only what is load-bearing for reading the world and drops what is
tone. The tier lever is `geometry.instanceCount`, a draw parameter — no buffer
moves and no shader recompiles on a preset change (ADR 0016).

**Deliberately the dumb layer.** It does not sample the lights: volumetrics
already raymarches the real lighting model with real shadow maps, and a cheap
N-light approximation here would cost more and disagree with it. If it ever
reads flat, the mote tint pair is the thing to reach for before a light loop.
Sub-pixel motes have their size clamped to 1.6 px with the alpha paying the
area difference, which is the difference between dust and a field of
fireflies. It also sets `alphaTest` — not for the picture, but because a
transparent billboard that only BLENDS its empty corners still writes them to
the AO normal buffer (ADR 0041, and the section below). **Density and mote size
have not been feel-judged** — they render correctly and cheaply; whether the
field reads as air is still an eyes call.

### The black squares — and the two wrong answers before the right one

**2026-08-19, from "we can see black squares floating around — this seems to
be an issue with all of our particles."** They were real, they were on every
particle system, and **the cause was not in the particles at all**
([ADR 0041](docs/decisions/0041-a-billboard-discards-or-ao-reads-its-corners.md)).

On the AO tiers the scene pass writes TWO attachments:
`scenePass.setMRT(mrt({ output, normal: normalView }))`. That normal target is
**not alpha-blended**, and a billboard has no `normal` attribute —
`THREE.Sprite`'s geometry is `position` + `uv`, and the dust quad was
hand-built the same way. So every fragment of every particle quad, corners
included and at alpha 0.001, overwrote the normal buffer with garbage, while
`depthWrite: false` left the DEPTH of the surface behind it. GTAO read that
mismatch and multiplied a dark block the exact size of the quad over the
composite. A black square with the particle glowing in the middle of it.

**The repo had already met this bug and did not recognise it.**
`environment.view.ts` removes the stock GridHelper partly because "grid lines
carry no normal attribute, so on the AO tier they wrote garbage into the MRT
normal buffer and GTAO turned every line into a trail of dark dashes." Same
defect, different geometry — and the note is four sections down this very file.

The fix is `alphaTest` on every transparent billboard: a discarded fragment
writes nothing — not colour, not depth, not the normal. Alpha blending only
ever claimed "adds nothing to the COLOUR", which was never the same claim.
Applied to `dust.view.ts`, both sprite paths in `emitters.ts`, and the impact
bursts in `fx.ts`; pinned by `packages/client/test/particle-alpha-test.test.ts`
and `site/test/dust.test.ts`.

**Two wrong answers came first, and the reasons are worth keeping.** The
reported symptom was read as a sprite-texture problem, and two genuine texture
defects were found and fixed while chasing it — mipmaps flattening a small
sprite to a uniform block (measured: 0 % alpha contrast at 2×2 and below), and
a canvas backing store being premultiplied so `(255,255,255,0)` is stored as
`(0,0,0,0)` and every fully transparent texel comes back black. Both were real,
both are fixed (`puff.ts` is now a mipmap-free 32² `DataTexture`; the mote is
procedural), and **neither was the reported bug.** The tell that was missed for
two rounds: the squares were 15–18 px, and at that size the sampler picks mip
~1, where contrast is still 100 % — so mipmapping could never have explained
them. The arithmetic was on the page and went unread.

**What makes this one hard to see, recorded so the next person is faster:** it
does not exist below MEDIUM, because `ao` is the switch and OFF/LOW never set
the MRT; it survives every fix aimed at the sprite, because the artifact is
painted by a later pass reading a buffer the sprite corrupted; and it is not in
the sprite's own colours, so texture, blend mode and premultiplication all
inspect clean. The thing that finally found it was toggling ONE object off in
the live scene and watching every square in the frame disappear at once.

**Known residual, deliberately:** `ShotFX`'s tracers are `THREE.Line` and carry
no normal either — 1 px for 0.09 s, so a brief streak rather than a square.
`alphaTest` cannot help a line whose alpha is above any usable cutoff for most
of its life, and the real fix (drawing transparents in a pass after the
G-buffer) is a change to the post stack that this defect does not justify
alone. ADR 0041 has the reasoning.

### …and the AO was printing itself back into the mist

**2026-08-15, from "on high the fog isn't a smooth transition — there's hard
wave noise on top of it."** The horizon band — which should be one flat sheet
of `fogColor` — carried rows of dark horizontal dashes that slid as you turned.
**It was not the fog at all: it was GTAO.** Bisected by preset first (LOW is
clean, MEDIUM is not — so it is nothing HIGH adds), then per feature behind a
throwaway `?no=` override: `ao` alone removes it, and `localContrast`,
`volumetric`, `grain`, `bloom` and `grade` each leave it exactly as it was.
Reported at HIGH and present at MEDIUM too, which is most people.

**AO was re-printing geometry the mist had already erased.** Occlusion is a
statement about how much sky light reaches a SURFACE, and this stack multiplies
it over the composited colour — the deliberate trade in `applyPost`, since
landing it on the ambient term alone costs a second geometry pass this world
cannot spend. At 60 m a ground fragment is **99.6 % fog**: the surface is
almost none of that pixel, so the AO term was modulating the wrong half, and
every wobble in it became ink on what the fog had just finished flattening.
Two things made the wobble large out there rather than small: GTAO's
world-space radius projects to fewer and fewer pixels, so past ~50 m adjacent
half-res texels stand metres apart in the world and every step in depth reads
as an occluder — and the thing it was finding is the **2 cm the plaza grid
floats above the ground** (`defaultGrid`, `position.y = 0.02`), a clearance
that exists only to stop z-fighting and is invisible by design. An invisible
2 cm feature was being drawn more loudly the further away it got, which is the
opposite of how detail is supposed to behave.

> **That specific cause is now gone with the grid** (below). The distance
> fade STAYS — GTAO's world-space radius still collapses to sub-pixel out
> there, and the fix was never about one piece of geometry — but the loudest
> thing it was hiding no longer exists, so whether 30–60 m is still the right
> band is an open question for the next hardware pass, not a settled number.

**The fix is one smoothstep**: AO fades to nothing between 30 m and 60 m
(`AO_FADE_NEAR`), on the viewZ node the depth of field already asks for, so it
costs a mix. What is pinned by `post.test.ts` is not the two metre values but
their relation to the mist — **occlusion may only be taken from fragments the
fog has already taken** (99 %+ at the far end, 70 %+ where the fade starts), so
retuning the mist fails the test until the fade is retuned with it. The fade is
by DISTANCE rather than by the fog's own factor because that factor needs the
fragment's world height, which is an inverse projection per pixel for a term
that is ~0 at both ends anyway.

**Watched on real hardware** (Chrome/WebGPU, `?gfx=high&horde=60`): the band is
a clean gradient, the horde stages against it, and the truck at ~20 m keeps its
contact shading — near-field AO is untouched, which was the thing to check.
CONTENT unmoved: `post.view.ts` is view code, so the hub and open tabs need
nothing.

**A second thing found and NOT changed**, written down where it lives: the
volumetric denoise passes `VOL_DENOISE` as `gaussianBlur`'s `directionNode`
(the per-tap step), not as `sigma`, which defaults to 4 — so the kernel reaches
~12 texels rather than the ~1 the name implies. It was tuned by eye at that
value and looks right; the comment was the thing that was wrong.

### The night is BotW's, the frame is L4D's

**Breath of the Wild supplies the colour language, Left 4 Dead supplies the
frame.**

- **The sky is alive** — `sky.view.ts` (then `night-sky.view.ts`), the repo's first Tier-2 sky
  recomposition (schizo ADR 0017): a procedural starfield that twinkles and
  fades at the horizon, a moon drawn at landmark size (2.6°, past the bloom
  threshold so it glows), clouds occluding both because the stars ride under
  the same cloud mix as the moon. Same live uniforms, so `setSunDir` still
  moves everything at once.
- **The blues are luminous, not crushed.** The palette's chroma came up, the
  horizon band now GLOWS so silhouettes stage against it — the BotW read and
  classic horror staging in one move — and global saturation walked 0.5 → 0.7.
  At 0.5 the night was underexposed grey, which is generic horror, not either
  reference; the cel ramp under all of this was built on "shadows read as
  color, not darkness".
- **The grade is a SPLIT TONE.** Offset (the shadows) pulls red and green down
  hard and blue barely at all, so the darks fall toward blue-black rather than
  grey — grey darks are what make a night scene read as underexposed daylight.
  Slope (the highlights) leaves red alone and trims blue. Cold world, warm
  light: the two ends of the picture disagree, which is what stops a dark
  frame reading as a flat one. The split is free and the crush is not — a
  first pass pushed offset and power harder too and simply produced a darker
  picture at a moment when readability was the complaint.
- **Selective saturation**, the one deliberately artistic move: a flat
  desaturation drains blood, ember eyes and brake lights along with everything
  else. So the world drains and RED DOES NOT. The result is a near-monochrome
  blue-grey night where the only saturated thing on screen is the thing trying
  to kill you. Costs a dot product and a mix.

**The look pass has NOT been seen on real hardware** — the browser extension
dropped before it, and this is a pure look change, so that flag matters more
than usual (C3).

### The lights, and why they are cheap

27 fps at 200 zombies with the beams on was the reading that started this. The
cost model is the part worth remembering: **every shadow-casting light
re-renders the WHOLE instance set**, because the prim pools set
`frustumCulled = false` — a bounding sphere over world-spanning instances is
meaningless. Three casters meant four full geometry passes per frame.

- **ONE headlight beam, not two.** A `beam` is built per PART, so both lenses
  put two shadow-casting spots 1.4 m apart in the scene. It also looked
  *worse*: each cone is ~31 m across at 20 m, so the pair overlapped and each
  one lit the other's shadow — two half-shadows with a small dark core, where
  the night wants one long black silhouette. `headlights.test.ts` fails if
  someone puts the pair back.
- **The moon's shadow map is a tier lever now** (2048² at MEDIUM, ~4.4 cm per
  texel over the ±45 m box, clear of the ~7 cm where coarse texels self-shadow
  into stripes). The BOX is untouched on purpose: it is centred on the origin,
  so shrinking it would take the warehouse's long shadow with it.
- **`LampBeam.decay` 1.15** against three's physical 2 — on an inverse square
  the tarmac at the bumper burns out while 40 m ahead is nearly black, which
  is a photograph of a headlight rather than something you can drive by.
- **The headlight toggle no longer freezes the game.** `LampSync` used to add
  and remove spotlights as their group went active, and a WebGPU pipeline is
  compiled against the scene's **light count** — so every press recompiled
  every material in the world (the 1–2 s stall). Beams are now built when
  their entity is first drawn, lit or not, and live until despawn; on/off is
  `intensity` plus a frozen shadow map, and `BEAM_WARM_FRAMES` (8) gets the
  depth pipelines compiled during load rather than under the first keypress.
- **The zombies' eyes went 0xb01818 → 0xff2a2a.** Bone colours are lit by the
  scene like any surface (no per-bone emissive channel), so under a 0.22 fill
  the old red was simply black. They now hold a dull ember and FLARE when a
  beam crosses a face.

### A CARRIED light is not a mounted one, and the torch was tuned as if it were

**2026-08-15, from "the flashlight lights our character in a way that doesn't
look natural — like it's coming from the wrong way, or over-lighting us."**
Every number on the gun torches was inherited from the headlights, and a
headlight's nearest subject is metres away. A torch is held **20 cm from a hand
and half a metre from a hip**, which is exactly where `1/d^decay` stops being a
falloff and becomes a cliff.

**The arithmetic is the whole complaint.** At the shipped 38 / decay 1.15 the
hand on the grip took **187** where a body at 8 m took **3.5** — a 54× spread
inside one picture, which no tone map survives. **10 / decay 0.5** is the same
light where it is working (3.5 at 8 m, to the second decimal) and a ninth of it
on the wielder (20), and the ground pool at ~1.75 m drops 20 → 7.6, which is
what stops it reading as a white hole punched in the tarmac. The rifle is the
same move (44/1.1 → 11/0.5; its support hand on the forend went 165 → 20) and
it had the worse case of the two.

**And the beam could not see the hand holding it.** `shadow.camera.near` was a
flat 0.5 m for every beam — right for a headlight, wrong for this: geometry
nearer than the near plane is clipped out of the shadow map and therefore
cannot occlude, so the cone went **through the arm** and lit the body behind
it. That is the literal answer to "coming from the wrong way", and it is now
`LampBeam.shadowNear` (0.05 on both guns) — one optional field on the beam
contract, the same shape `mapSize` already has, and the **only** thing in this
pass outside `content/`.

**MEASURED, then WATCHED** (Chrome/WebGPU, third person, both guns). The
before/after is the arm and the gun going from a white silhouette to legible
metal, the pool going from a burnt disc to a soft one — and the arm now cutting
its own shadow into its own beam, which it could not do before.

**The bigger finding was NOT acted on, deliberately** — it is a design call and
it was made: **the beam rides the gun's CARRY pose, and the carry poses point
nowhere near the crosshair.** Measured live: the pistol's beam is **27.3° below
the crosshair** against a cone half-angle of 20.6° (so the crosshair is outside
its own beam — it lights your feet, `HOLD_TILT` −0.85 rad = 48.7° muzzle-down),
and the rifle's is **61.6° off-axis**, up and across the body over your shoulder
into the sky (`RIFLE_TILT` +0.52, `RIFLE_YAW` 0.75). Aiming resolves both to
0.8°. The alternative — a lit gun rising onto the point-along-look pose that
already exists for hip fire — was offered and declined: the carry poses stay.
The torch is true to the BARREL, which is not the same promise as true to the
crosshair, and `gun-flashlight.test.ts` says so now instead of claiming the
opposite.

**Two invariants a carried beam has and a mounted one does not**, both pinned:
its wielder-to-subject exposure ratio (< 10; it was 54) and a shadow near plane
that can take in the hand. Both are pure arithmetic on the beam spec, so they
fail on a retune rather than on a screenshot nobody takes.

---

## The horde

`?horde=N` (solo only) sweeps the size against the fps readout without a
rebuild and a CONTENT re-stamp per number. **The world ships 100** — halved
from 200 when the post stack landed, because the horde is the CPU lever and
the post stack is the GPU one, and sim+rig falls 8.5 → 5.9 ms.

### Its cost, measured

Swept on real hardware (Chrome/WebGPU), standing at spawn, ms per frame —
**this table predates the query-layer work below and the post stack, and
awaits a live re-sweep:**

| zombies | sim | rig | GPU | sim+rig |
|---|---|---|---|---|
| 100 | 4.4 | 1.4 | 1.6 | 5.9 |
| 200 | 6.4 | 2.1 | 4.0 | 8.5 |
| 500 | 11.6 | 7.0 | 7.0 | 18.5 |
| 800 | 17.7 | 7.0 | 8.1 | 24.7 |

**This repo's standing assumption was backwards.** "Render is the larger half
at ~200" is RETRACTED: sim beats rig beats GPU at every size measured, and the
GPU never passes 8 ms even at 800 bodies and 1.45 M triangles. The rig LOD is
doing its share and can be seen doing it: at 200, `rig.frame` costs 2.1 ms
with a `lodCenter` and 23.4 ms without.

### The crush is not the count ([ADR 0012](docs/decisions/0012-the-horde-is-not-a-sum-of-creatures.md))

60 zombies packed ~3.5 m across cost **91.7 ms/tick** while the SAME 60 spread
on the ring cost 4.1. Never the count; always the crowding — and 97 % of it
was the awake doll (13 bodies, 12 motored joints).

**Why ADR 0009's distance LOD could not touch it** is the part worth
remembering. Every radius is satisfied when the mob is standing on you, so the
policy says "keep all of them" exactly when that is unaffordable. And the veto
had already fired anyway: `busy` included `st.seen === 1`, true of every
creature that can see you — with the sleep radius dropped 20 m → 1.5 m, **0 of
60 dolls even REQUESTED hibernation**. No tuning could have reached this; the
shape of the policy was wrong.

- **A doll also sleeps when it is HIDDEN** (`CreatureLod.hideRanks`) — a
  creature behind 2 other bodies cannot be seen whatever its distance, and the
  count is FREE because the sight ray already stepped past exactly those
  bodies. Hysteresis on depth as on distance, with a clamp at 1: at
  `hideRanks: 1` the eased threshold would be 0, `>= 0` is true of everything,
  and a doll that slept could never wake.
- **An ATTACK BUDGET** (`claimAttack`/`holdAttack`): a crush measured 8 of 60
  winding up at once, and eight simultaneous 0.4 s telegraphs are a wall
  rather than eight warnings. Two subtleties, both found by measuring: capping
  *starts per tick* caps nothing (a 24-tick windup lets 24 ticks of starts be
  in the air — a budget of 2 measured 12), and the token must be declared
  BEFORE any early return or a cancelled swipe goes uncounted. Difficulty is
  unchanged; the hits just stop arriving in a clump.
- **They encircle instead of queueing**, each taking a slot off the direct
  line, easing out over the last few metres so the ring closes instead of
  orbiting. A crowd that flows around you interpenetrates less, and
  interpenetration is what makes every query in a pile expensive.
- **The crowd query stopped seeing sleeping dolls.** Each 0.9 m separation
  query handed back 481 candidate colliders and 58,300 WASM→JS callbacks/tick,
  and `crowdSep` discards all of them. `world.nearby` now passes Rapier a
  `filterGroups` mask so colliders that collide with NOTHING are dropped in
  the broadphase — **481.5 → 38.1 per query**.

**60 packed: 91.7 → 14.7 ms/tick (6.3×).** Watched live at 40 dragged into the
player's face: 10 dolls awake of 40, exactly 2 mid-windup, bodies drawing
correctly, and it still killed the player. Legible, not defanged.

### The horde cost 3× more WALKING TOWARD you than standing on you

**2026-08-15, from "it gets laggy when there are large groups of enemies
around."** The bench disagreed at every count — `crush 40` reads 2.6 ms,
`crush 60` 3.2 — and the bench was answering a different question. Every
scene it had measured a crowd either ON the pawn or spread at REST; the
report was about neither. The new **`approach`** scene (50–100 marked bodies
closing from 45 m on a pinned pawn) found it immediately:

| approach | hibernating | ms/tick |
|---|---|---|
| 50, before | **0 of 50** | 8.09 |
| 50, after | 8 of 50 | **2.40** |
| 100, before | **3 of 100** | **16.24** |
| 100, after | 21 of 100 | **4.53** |

A hundred bodies walking in cost the WHOLE 16.7 ms tick budget headless, with
nothing else in the world, while the same hundred standing on the pawn cost
~4. Every phase of the horde plan had been optimizing the cheap case.

**One number, `HORDE_LOD.trailDist` 40 → 20.** A doll may sleep two ways and
between them they must cover every distance: `far` is vetoed by a trail out
to `trailDist`, and `hidden` reads `ranksAhead` — a free by-product of the
creature's GAZE ray, which is only cast inside `SENSE_RANGE` (12 m). So past
12 m nothing reports ranks, and a `trailDist` above `sleepDist` (20) opens a
shell where a marked body is neither far nor hidden and **no rule can sleep
it**. The Director marks every body it spawns, so a wave filled that 20–40 m
shell — three times the area of the disc inside it — by construction.

40 was chosen as "twice the sleep radius" in the same comment that cites ADR
0009's measurement of the thing the veto protects: the arms-out reach, which
that ADR measured invisible past **~16 m**. The rule of thumb and the
measurement were both in the file, disagreed by 2.5×, and the rule of thumb
won. `trailDist` is now pinned to the top of ADR 0009's band, and
`horde.test.ts` fails if it leaves `(wakeDist, sleepDist]`.

**Third `seen`-mark regression in a row**, and the pattern is worth naming:
`st.seen` is written by the Director for NAVIGATION and read by the LOD as a
VISIBILITY promise. Bounding the radius fixes the cost; the two meanings are
still sharing one flag.

**The render half is not the wall and was checked, not assumed:** 50 bodies
at 15 m cost `rig.frame` 2.2 ms (~9 raycasts per near body per frame), and
the same measurement's sim column is the cleanest proof of the fault —
fixed geometry, 50 marked bodies on a ring, **8.1 ms at 8 m, 8.0 at 22 m,
8.2 at 30 m, then 0.53 at 45 m**. Flat across the whole trail radius and off
a cliff at its edge: nothing to do with crowding, everything to do with the
veto. After: 8.2 → 1.04 at 22 m and 0.51 at 30 m.

**Honest residual, unfixed on purpose:** the **12–20 m band**, inside
`sleepDist` but outside `SENSE_RANGE`, where the depth rule is still blind.
That is the remaining p95 (6.5 ms at 50, 13.0 at 100 — the arrival end).
Closing it wants a rank estimate that costs no ray (phase 1's `ctx.peers`
hash already holds the positions) and it is a FEEL risk as much as a cost
one: a body at 15 m is big enough that popping its doll may read. **Wants
eyes before code.** Nothing here has been watched on a screen.

### The query layer stopped allocating

Profiled headless at 800 mostly-hibernating zombies: the zombie brains'
SENSING out-cost the entire Rapier step — `raycast` 22 %, `nearby` 22 %,
`capFor` 21 %, `entityIds` full-world scans 4 %, GC + closure creation ~19 %
serving them. **The wall was never mostly physics; it was the JS wrapped
around the queries.** Three engine levers (`6200744`), each measured by
monkey-patching a live world before being built for real:

- **Caps cached on the rec** (`BodyRec.caps`/`capNeutral`) — `capFor` built a
  ~25-closure BodyCap per call, per proximity result, per ray hit. Safe the
  way `groupBits` is safe (importState builds fresh recs, despawn drops them).
- **A per-def id index behind `ctx.entityIds`**, keyed on an entities REVISION
  counter, not the tick: ops of step N+1 share step N's post-increment tick
  value, and a tick-keyed cache serves them stale.
- **Sleepers stop paying wasm** (`BodyRec.dynamic`/`asleep`). `asleep` is a
  HINT verified with one `isSleeping()` before it is trusted; `pinParts`, the
  one mover that deliberately does not wake its target, clears it by hand.

| headless ms/tick | before | after |
|---|---|---|
| 200 at rest | 9.9 | **5.2** (−48 %) |
| 800 at rest | 33.6 | **15.0** (−55 %) |
| 60-zombie crush | 10.4 | **3.2** (−70 %) |

**NOT re-measured live** — node/tsx numbers; the browser baseline ran ~0.6× of
them. After these, the profile says the next ceilings in order: Rapier's own
step (~800 awake walking capsules), the ground-ray/wall-probe wrapper churn in
far thinks, and the settled-quiet-tumble sleep.

### The plan, phases 0–5 ([docs/horde.md](docs/horde.md))

**horde.md has the full ledger, each phase carrying its measured results.**
The short version:

- **0 — the bench is a citizen** (`site/test/horde-bench.test.ts`, opt-in;
  `rest`/`crush`/`approach`/`dynamic`/`driving` scenes, `HORDE_PROF=<path>`
  for a cpuprofile). Three traps it defends against, all of which produced
  wrong numbers first: a crush **dissolves** during a long warmup unless the
  pawn is pinned and healed (240 packed read 10.1 vs 16.5 ms); **the machine
  drifts** — the same commit measured 13.1 and 17.0 ms an hour apart, so
  baseline and candidate must be run BACK TO BACK; and **a regime nobody
  named is a regime nobody measured** — four green scenes still missed the
  16 ms/tick approach hole above, because every one of them measured a crowd
  either ON the pawn or at REST. When a player report and the bench disagree,
  suspect the scene list first.
- **1 — the crush curve halved** (crush 240 16.01 → **7.90**, crush 400 25.84
  → **12.54**), by `ctx.peers` (one spatial hash per tick over root bodies,
  built from `BodyRec.currPos` so it costs no wasm calls), the gaze on a
  cadence, and `nearby(..., { minMass })`.
- **2 — the Director** (`content/creatures/director/`): a bodyless, hub-driven
  entity that MAINTAINS a population instead of placing one, on L4D's
  four-state pacing (BUILD_UP → SUSTAIN → PEAK_FADE → RELAX), which moves the
  RATE and never what a zombie is. ~0.3 ms at 800. **Pacing reads PRESSURE
  where L4D reads damage** — a script cannot read another entity's state, so
  it counts bodies on you through the phase-1 crowd index.
- **3 became the LOITER** after the obvious mechanism measured impossible:
  **Rapier wakes any translated body on the next step, even with
  `wakeUp: false` and even ghosted**. A hibernated wanderer rests 8–20 s
  between 3–8 s legs — one zero-velocity write then silence. Gated on
  hibernation, after the ungated version parked 59 awake dolls in the pawn's
  wake band and DOUBLED rest-200. Honest win: rest-800 −8 %, awake bodies
  2.4k → ~950; the plan's ≤ 6 ms at 800 is RETIRED as unreachable while far
  bodies stay physical.
- **4 — the flow field** (ADR 0013): sparse 1 m raster from static colliders,
  budgeted multi-goal BFS, 8-neighbour descent that cannot cut a masonry
  corner. Cost invisible at 200 and 800. The L4D invariant — nowhere a pawn
  can stand that a zombie cannot reach — is now a TEST.
- **5 — the hidden-body render tax.** Zero-writes latch once (was 2,800/frame
  at 200), instanceMatrix uploads are dirty-tracked, all-hidden pools go
  `visible = false`. Goldens byte-identical. Fps effect **unwatched**.
- **6 (interest management + single-part quantization) is deliberately NOT
  started** — gated on the live pre-flight.

**The phase-2 regression is the lesson worth keeping:** the Director shipped a
5× regression at 800 (12.9 → 65.0 ms/tick) and it went unnoticed for three
commits, because phase 2 was verified at 200 and the fault only appears at
scale. The tell was in the bench output all along, in the `hib` column (367 of
745 hibernating where it should be 794 of 800). The worst of the three causes:
**the trail veto ate the horde** — ADR 0009 lets a `seen` mark hold a doll
awake, which is right for a few investigators and catastrophic once the
Director MARKS its spawns (378 awake dolls instead of 6). **It ate it twice**
— the `trailDist` bound added here only pushed the same fault from past 40 m
to inside it (see the approach section above), and the `hib` column was
printing the tell on both occasions.

Three more Director bugs, every one found by watching it live while six green
tests said it was fine: nothing retired (`st.seen` cleared only on ARRIVAL, so
a crowd that watched you once was forever ineligible); nothing spawned (it
counted the WORLD's zombies, not the ACTIVE SET inside the band); and they
milled (placed correctly and told nothing — forty seconds later the nearest
was still 35 m out). **Test the systems that decide WHEN by moving the player,
not by asserting a return value.**

### The horde is a PLACE, it comes apart, and no two walk alike

[docs/horde-procgen.md](docs/horde-procgen.md) asks what GENERATED characters
and animation buy at scale, and why nothing runs on the GPU. Its Part 6 ranks
work by what a player would feel; the top three have landed and **none has
been seen on real hardware**.

**Population is a property of PLACE.** L4D's idea with the bookkeeping
deleted: their wanderers are an integer per nav area. Ours does not have to be
*stored* at all — a generated character is a seed, so a sector's population is
a pure function of where that ground is (`creatures/kit.ts` `sectorPop`). No
ledger object, nothing to serialize, nothing to leak. `target` stops being a
quota and becomes a **ceiling**: thin ground settles at 60 where thick fills
to 120. **Two octaves, and the second is load-bearing** — per-sector white
noise reads as uniform, because a 95 m band averages ~110 independent draws,
so a 128 m district sets the mood and a 16 m sector jitters inside it (**3.4×
near-field spread**; walking 400 m north swings the 40 m count 23 → 64). The
per-spot sector gate does NOT work alone: bodies vacate their birth sectors
within a minute, so the TOTAL has to be bounded where bodies ARE. **Depletion
is now real**: killing was a 10 s dirt nap and a rise, and a killed body now
stays killed and leaves the world (below). The ceiling still refills the
ground ahead of you, so the horde is still endless — what changed is that the
plaza behind you stays cleared.

**Limbs come off** ([ADR 0015](docs/decisions/0015-a-limb-is-a-row-in-a-table.md)).
A drawn limb is a row in the rig's bone table, a physical one is a row in the
doll's part table, and the joint between them is the `detach` op that already
existed for the truck's bumper — so dismemberment is a table edit rather than
a mesh pipeline. A part whose joint is gone becomes DEBRIS: out of the doll's
layout, un-ghosted so it lands, and its **tone lane pinned at 0** — which is
the entire render half, because the rig blends a tracked bone toward its doll
part by 1 − tone. Nothing in the renderer learned what a severed limb is. The
limb comes from GEOMETRY, not `hit.part`: an upright doll is ray-invisible, so
a bullet hits the capsule. Whole limbs only; a lethal headshot always
decapitates.

Three traps, all hit first ([ADR 0015](docs/decisions/0015-a-limb-is-a-row-in-a-table.md)
has them in full): a detach is an **OP**, so a limb treated as debris the tick
it ASKED left at **~400 m/s** while the joint was still holding; the hibernate
guard had to learn about severed lanes, or one lost arm keeps that body's doll
awake for life on exactly the bodies a player shoots at; and `onLocalDetach`
was wired for nobody who needed it — the same hole `onLocalHitRequest` had,
for the third time.

**The dead stay dead, and what comes off them goes.** Both were leaks, and the
same one seen twice: a corpse rose after 10 s, and a severed limb lay where it
landed for as long as the body it came off survived. Both are now on one clock
— **land, lie, go** — written once (`retire` in the zombie's entity.ts) and
called from two places, because a corpse and an arm are the same problem at
different scales. The counter only advances while the parts are SLOW, so the
five seconds start when the thing comes to REST rather than when it died: a
body still rolling down a bank holds at 0. Then it sinks 2.4 m over 1.6 s. A
corpse `ctx.despawn()`s at the bottom, which is the only removal that gives the
solver and the renderer anything back; a limb cannot (only whole entities
despawn) so it buries itself and **sleeps**, which costs the solver nothing.

**It is a SINK, not a fade**, and that is a scope decision rather than a taste
one. Per-instance opacity would mean a transparent material on the instanced
prim pools — every body in the world, at horde counts, for a two-second effect
— and it is framework altitude besides. `setPosition` is already content's.
Two traps: the collision groups have to be re-asserted **every tick and after
`driveDoll`**, because `deriveSevered` hands a debris part its collisions back
on every tick it runs, and a one-shot write is overwritten before the step
(a limb then sinks half-way and sits in the floor); and `deadTicks` still has
to be a real tick count rather than 0, since `deadTicks > 0` is what tells the
doll this is a corpse rather than a knockdown that should get up.

**A ruined leg drags, and every body walks differently.** The same ledger read
as a gradient instead of a threshold: a damaged leg drags before it comes off
and never stops after — **13.3 m against 5.9 m** over 600 ticks. Nothing new
crosses the wire; the drag IS the doll's tone lane capped at `SLACK_LEG`. And
the crowd stopped marching in lockstep: every rig started its gait phase at 0
and integrated the same dt, so a hundred zombies at one speed put the same
foot down on the same frame — the strongest "these are copies" tell a horde
has. `RigDef.signature` derives phase offset, stride (±12 %) and a personal
limp from the entity id alone. **Opt-in per def**, because keying on `ent.id`
globally would give the goldens' pawn a nonzero phase and move every digest.

### The field is packs, and the density is its own knob

The field was one golden-angle sunflower over the whole map — even coverage,
which is exactly what reads as EMPTY. The spiral now places **pack centres**
(`PACK_SIZE` 7, `PACK_SPREAD` 3.5 m), each with a huddle on a spiral of its
own, rotated per pack. Median nearest-neighbour distance **fell to 2.2 m** —
shoulder to shoulder, still clear of `CROWD_RADIUS` 0.9. Free, as it happens:
200 in packs is 6.73 ms/tick against 7.41 for the even spread.

**`DENSITY_REF` (2026-08-14 review).** `R_OUT` used to normalize on
`HORDE_DEFAULT`, which made the field's DENSITY move one-for-one with the
shipped COUNT — so halving the default to 100 silently pushed pack centres
from a measured 14.0 m apart to 27.1 m, re-opening the "far too spread apart"
report the packs exist to answer, and made `?horde=200` a 90 m field where
every recorded sweep used 58 m. The reference is now pinned at 170
independently of the default: count and spacing are two knobs, and
`horde.test.ts` sweeps the pack gap at 100/200/500/800 so neither can move the
other again.

### Other horde facts worth keeping

- **"They hit us in fly mode."** Every range in the zombie brain is
  HORIZONTAL — `√(dx² + dz²)` with no vertical term — which is right for
  walking toward someone on a ramp and flatly wrong for hitting them. A pawn
  hovering 30 m up read as distance ZERO to the crowd underneath.
  `SWIPE_LIFT` (2.0 m) gates the windup and the strike; it is **not** a sight
  limit, so they still gather below. Confirmed live: 0 windup-ticks at 30 m,
  634 at ground level.
- **Only STATIC geometry conceals.** The sight ray used to stop on the first
  hit of any kind, so riding the truck made you invisible to the whole map and
  the horde was blind to itself (the front rank ate the rays). A dynamic hit
  is now stepped past, `SIGHT_HOPS` deep.
- **The wire ceiling is gone.** `collectOwnedStates` drops TRAILING parts whose
  transform has been bit-identical for `STREAM_STILL_HOLD` (12 ticks — several
  snapshots, so the replica has certainly received the pose they settled at).
  No protocol change: the receiver already applies parts positionally.
  **741 → 65 B/entity · 144.7 → 12.7 KiB per snapshot · 2.83 → 0.25 MiB/s per
  client (11×).**
- **The floating limb, and the leash.** A doll is thirteen bodies held by
  twelve joints, and a hard enough impulse blows them apart — measured on a
  horde being driven through, a **forearm 151 m from its own pelvis**.
  Pre-existing, not the crowd LOD: with `hideRanks: 0` the separation is
  *worse*. `leashDoll` hauls any part past twice its rest reach back and
  strips the outward velocity, and it runs BEFORE the dormancy early-return,
  because a doll that blows apart and then goes dormant stays blown apart. At
  the truck's top speed (14 m/s): 0 of 800 frames show a floating limb; at
  boost (22 m/s), 294 of 800 remain. A velocity clamp was tried for the
  residual and REVERTED — at 30 m/s it provably never fired and yet still
  moved `corpse-pose`'s settled arms.
- **Driving cost, and the three levers.** ~0.12 ms/tick per ragdolling body,
  six times a hibernating one, each lasting the full 10 s dirt nap. The
  collider cache took the 200-zombie baseline 9.9 → 6.5 ms/tick; the quiet
  tumble (`DollState.quiet`, budgeted and distance-gated, re-derived every
  tick and never latched) took 40 simultaneous ragdolls 11.70 → 8.17.
  **What did NOT improve:** the marginal cost of a ragdoll is still ~0.12 ms
  even with 53 of 59 quiet — the behaviour stack was not the bulk of it;
  thirteen dynamic bodies colliding with the world is.
- **The wake twitch is fixed.** A hibernating doll parks with tone 1, so the
  tick it woke, the zombie's slack caps slammed tone to 0.55 and made the doll
  45 % visible while its arms were still being hauled from the rest layout
  into the shamble. The caps now ease in over `WAKE_EASE` (26 ticks).

---

## The pawn, the guns, the truck

### The pawn

Settled machinery, documented where it lives — [ragdoll.md](docs/ragdoll.md),
[getup.md](docs/getup.md), ADRs 0004–0008. What is worth carrying here:

- **A 13-part / 12-joint / 24-DOF active ragdoll** with per-region muscle TONE
  replicated in three bytes ([ADR 0006](docs/decisions/0006-tone-is-replicated.md)),
  guarded in **both** directions. **Bodies come in sizes**
  ([ADR 0007](docs/decisions/0007-bodies-come-in-sizes.md)): one `morph` spawn
  param sizes capsule, mass, tuning, doll, get-up, skeleton, camera framing,
  IK guards and gear anchors — and an identity morph is byte-exact, so the
  goldens pin every refactor. `?morph=` presets for live testing.
- **Euphoria-class hit reactions** are all in ([combat-feel.md](docs/combat-feel.md)
  Part 2) — wound clutch, leg buckle, vehicle band, reaction identity, the
  mortal beat, the protect-the-head curl, and anticipation (arms up 4.69 m
  before an 8 m/s vehicle arrives). Measured headless; **none watched.**
- **The pawn wears its VRM, and prims are a SWITCH** (2026-08-23; it was
  defaulted off on 2026-08-14). Settings → Graphics → Bodies, or
  `?avatars=off`, turns every skin in the world back into the prim rig on the
  next frame — the pawn and the horde together. The old default was right about
  the problem and wrong about the remedy: the prim character is what the rig,
  the doll, dismemberment and the get-up are built against, and an avatar hides
  the thing being worked on — which is an argument for a toggle, not for
  shipping the game looking like its own debug view. `?avatar=/other.vrm` still
  picks WHICH skin the pawn wears.
- **The VRM** (`content/pawn/body.vrm`) — swapped 2026-08-13 and **seen on
  screen 2026-08-14, in the menu's character portrait, before being defaulted
  off**. The previous "SeedonHusk" file is
  preserved byte-identical as `body-dhin.vrm`; the new file's ASSETS.md
  provenance row is deliberately BLANK and wants filling before the repo stops
  being private.
- **A VRM breaks dismemberment, and the Bodies switch is how you watch it
  anyway**: the retarget is rotation-only, so a severed arm's bone rotates but
  stays on the shoulder, and `replacedEntities` suppresses every prim so the
  fallen piece is drawn by nobody. That is why every zombie ships with
  `LIMB_DETACH` off. `?avatars=off` puts the prims back, which makes ADR 0015's
  machinery observable for the first time — it does NOT set the flag, which is
  sim state and stays a spawn param (`detach`), because a render setting
  reaching a sim number is the desync `quality.view.ts` rule 1 forbids.
  `ViewDef.model` (GLB) is per-PART rigid binding so it KEEPS dismemberment by
  construction. The path that gets both is the reserved-and-empty
  `RigRenderer.skinnedBones` seam (schizo ADR 0024). **A four-way choice was
  offered and deferred.**
- **The avatar draw cost is bounded now** — 112 against the prim pool's 57 at
  `?mode=sandbox&horde=800`, down from 870 before the LOD landed. The GPU-ms
  readings taken alongside those draw counts (80.5 / 6.8 / 70.9 / 22.7) are
  **noise** and should not be cited: they were taken in a throttled tab with
  fps sliding monotonically, and they do not correlate with the draws at all.
  The frame-time question was answered later and elsewhere (see the latest
  entry): the render half is real but smaller than the sim half.
- **Multiplayer is hardened through a live two-player arc** and the fixes are
  in [netcode.md](docs/netcode.md). The two worth remembering: the predictor
  must shift its in-flight history after every correction (un-shifted, a
  gain-≥1 loop compounded banks 0.3 m → tens of km under sustained contact),
  and reconcile snaps disarm the pawn's Δv detector (`ctx.wasCorrected` — 885
  local-only stagger ticks against zero on the hub before it). Untested beyond
  localhost: real-internet RTT, and the crowd-shove FEEL.

### Guns

- **The skyward rifle is dead.** The drawn rifle sat **57° above the sim pin**
  during aimed fire on the move (`site/test/gun-pose.test.ts` measured it).
  ADR 0014's addendum has the three fixes — the grip wrist cone, elbow absorb
  before the wrist conform, and a gated support-hand IK refinement. Divergence
  is now ≤ ~6° everywhere, zero frames over 30° (was 94).
- **The gun is IN the hand — ADR 0014.** It used to float **1.9 cm out of the
  hand walking, 3.8 cm aiming, 9.0 cm during recoil**. The static pass now
  inverts the grip socket off the wielder's real posed `handR`, and
  `remapPoint` publishes the exact sim→drawn delta so muzzle FX ride the drawn
  barrel. Contact is an invariant (`wield-contact.test.ts`: < 1 mm).
  Ballistics stay aim-true — the crosshair is truth; the weapon is theatre.
- **Point-shoot hip-fire** on both guns (firing un-aimed raises the gun and
  aligns the muzzle to the look, within ~4°), and the rifle's ready carry is
  genuinely **two-handed** (the off hand went from 15 cm off the wood to
  0.3 cm walking).
- **An F-toggled flashlight on both guns**: a `light` latch in the gun's own
  state (OFF at spawn, persists through stow/drop — a tossed lit gun keeps
  lighting where it lands), thrown by LampSync as ONE narrow shadow-casting
  beam per gun. Cost pass: **512² shadow maps** (¼ the fill; the blob softens,
  which IS the spook), and a **holstered lit gun stops throwing its beam** — a
  worn torch pointed a full uncullable depth pass into its wearer's back.
  Verified the WebGPU node renderer honors `shadow.autoUpdate`, so an OFF beam
  was already free. Known caveat: with a VRM bound, the beam parks at the SIM
  gun pose, not the remapped drawn one.
- **F is the LIGHTS key everywhere.** It was triple-booked (toss / throw /
  headlights): a new `Buttons.LIGHT` bit rides F, **THROW moved to G**, and
  the vehicle headlight latch reads LIGHT. The "unhitch first" notice moved
  from F to X, where recover actually lives.

### The truck

- **The driver fits**, and the cause was a body mismatch rather than physics:
  the cab was dimensioned around the PRIM skeleton while the player is drawn
  as a VRM whose crown sits **1.036 m above its hips** against the prim's
  ~0.79. Fixed at the roofline (`CAB_LIFT` 0.26, one knob), not by sinking the
  seat. **Watched live.** The body was then reproportioned to match, from one
  shoulder line (`SHOULDER` 1.67) that the beltline, hood, grille, fenders,
  lights, mirrors and taillights all derive from; the skin was closed (flank
  uncovered-runs 37 → 6, 5 of the 6 correct open air) and the shutlines
  aligned on one `SKIN` plane.
- **⚠ Truck stability is CHAOTIC.** Sub-kilo mass changes flip the drift and
  weave guards, and the response is non-monotonic (rise 0.063 at 8, 0.117 at
  6, 0.006 at 4 — a ~20 Hz oscillator). Two closures TOGETHER put the drift
  through its guard while either alone was fine. Every knob records its full
  sweep and says to RE-SWEEP rather than nudge. Best measured margins: slip
  0.375 · level 0.990 · rise 0.0004 · |vy| 0.300.
- **`site/test/blueprint.test.ts`** draws the truck's real spawned bodies as a
  to-scale orthographic blueprint (`BLUEPRINT_OUT=/tmp/t.svg npx vitest run
  site/test/blueprint.test.ts`, skipped without the env var). Built because a
  minimised Chrome pauses rAF — and it turned out to be the better instrument
  for judging proportion anyway.
- **The truck is silent** — both placeholder synth loops are gone, pending
  real recordings. Re-adding is an `audio: {}` block in the truck's view.
- Zombies can claw a driver through the cab — deliberate for now: parking in a
  horde should hurt. Say so if it reads wrong.

---

## Owed to eyes

**Nothing since the horde plan's phase 1 has been seen on a screen.** The
Chrome window was hidden through those sessions — `document.hidden` parks rAF
and the app cannot even boot in that state — so every live probe failed. This
is the repo's largest debt and it front-runs all new work.

**The pre-flight** ([docs/horde.md](docs/horde.md) part 6), in order:

1. The `?horde=N` fps sweep with the ` sidebar, and the `?gfx=` preset sweep
   beside it. **Restart `dev:server` and hard-reload first — the stamp moved.**
2. Play the Director: is it endless? are spawns ever witnessed? does the relax
   valley arrive? Does the frame tightening give a wave away before it lands —
   the risk the Director↔vignette coupling introduces?
3. The loiter's look — a crowd at rest, or a field of statues?
   (`REST_MIN`/`REST_JITTER` in `zombie/entity.ts` are the dials.)
4. Waves routing around the warehouse; a boost drive-through.
5. A two-player localhost match — and since interest management landed
   (ADR 0028), this one has a script: walk apart until you are further than
   the drop radius, then walk back. Nothing should pop in inside readable
   range, no body should be frozen mid-stride near you, and a doll should
   not flop as it rejoins the stream. The radii (100/115 m) are first
   guesses chosen to enclose the population band, not tuned by eye.
6. **The ground without its grid** — new, and the one thing on this list
   that is a removal rather than an addition: does the plaza still read as
   a surface, or as flat nothing, at day and at night? The AO distance-fade
   band (30–60 m) was tuned around a grid artifact that no longer exists.

**And the things only eyes can judge, added since:** whether a limp reads at
prim scale · whether an arm coming off reads in fog at night · whether the
density geography is legible while walking · the new rifle carry and the
hip-braced stock against the VRM torso · **the shouldered rifle mount, which
now measures right in six stances and has never been looked at: the blade, the
cant, the cheek weld, and whether the buttplate reads as pressed into the
shoulder or merely near it (ADR 0024)** · flashlight angle/intensity/decay
(first guesses) · gun-in-hand while sprinting/aiming/firing · the tossed-gun
handoff · the new VRM avatar anywhere at all · aim DoF · the damage ramp while
actually moving · headlights through the mist · whether MEDIUM is too dark to
fight in · **whether the field is too sparse at the shipped 100** · wrists and
fingers on a walk cycle · a holstered gun on a hip at canonical and giant · a
sized body in motion, above all the get-up.

**Read [docs/performance.md](docs/performance.md) before taking a number.**
Three obvious ways to measure this all lie plausibly: a backgrounded tab
reports noise (HIGH read *cheaper* than MEDIUM that way), reloading between
settings is not an A/B (a dead-and-ragdolling pawn cost 18 fps on the SAME
preset — as large as the entire preset range), and fps is useless at all
because it is vsync-capped. Switch settings in the sidebar within one page
load and read `gpuMs`; it reproduces to ±0.1 ms.

---

## What is next

**[PLAN.md](PLAN.md) is the backlog** — every open item, ordered by what gates
what, one line each with a pointer to the doc that owns it. It holds no facts
and no numbers on purpose; this file holds those. The split is what stops the
two contradicting each other, which is exactly how the previous PLAN.md died.

The short version: **the live pre-flight above gates everything**, and the
work behind it is multiplayer hordes, then shipping (deploy → MatchDO → a
second site), then the game itself.

## Open, measured

- **Ragdoll limbs can tunnel thin obstacles.** 5/20 crashes against a 0.18 m
  panel put a limb through it; 1/20 left the whole right arm on the far side —
  the reported "arm stuck in the object". CCD is measured and **rejected**: it
  tears the hip 0.430 m open in ordinary tumbles and breaks the get-up
  ([ragdoll.md §10](docs/ragdoll.md) has the table). The real fix is a swept
  test that respects the constraint chain.
- **A SETTLED body's muscles are ~inert.** A commanded knee fold at 4× gain
  moves a settled shin 9 mm, while the same motors demonstrably reach their
  targets in a TUMBLE. The shot-while-down press, the death clutch and the
  settled writhe are all gated on this. Suspects: Rapier sleep despite wake
  calls; solver warm-start at rest.
- **The avatar hip correction is applied along world Y** where it was derived
  along the body's axis — identical upright, differs only under a wallrun's
  32° tilt. Rotating it into the pelvis frame has its own failure mode through
  a get-up, so it is named rather than guessed at.
- **A big body's rise is more violent than proportional**: the get-up
  interrupt guard has 1.02× of margin at 1.8× against 2.0× at 1×. Fixing it
  means smoothing the rise — feel work, on hardware.
- **Still open from phase 2:** spawn visibility as a real occlusion test
  rather than a distance.
- **Never measured:** bloom at full res; solo fps beyond ~300 zombies live; no
  soak/bot harness has been ported to this kit (the ancestor's soak bots are
  how fy found its O(N²) fanout melt at ~40 clients — rebuild that shape
  against `site/server.ts`).

## Deliberately not done, with reasons

- **The ground-probe cache and the settled quiet-tumble sleep** — targets were
  met without them, and the `driving` bench scene prices the tumble lever
  honestly: 200 zombies driven through cost 14.1 ms/tick with a peak of 10
  simultaneous ragdolls, ~10 % of that tick. Real, but not the wall.
- **Capability opt-outs on creature LOD** ([ADR 0010](docs/decisions/0010-creature-lod-is-distance-not-capability.md))
  — measured and declined. The passes serving seats / wielding / gear already
  gate on def SHAPE and cost 0.08 ms/frame at 500 creatures all together. A
  flag vocabulary would be a second source of truth for what the def says.
- **`renderer.shadowMap.type` is `PCFSoftShadowMap`**, the most expensive
  filter three offers, and dropping the moon's `castShadow` entirely at night
  would delete a whole full-scene depth pass. Both change the baseline look,
  so neither was taken unilaterally.
- **Accounts / cloud saves / matchmaking / a portal.** Local-first design
  keeps the door open; build it when a game needs it, not to have it.
- **A CLI, codegen, or a scaffolder.** "Copy the repo" is the scaffolder —
  that is what copy-portability buys, and a generator would be a second
  definition of the folder shape that could drift from the checked one.
- Smaller standing ones, each with its reason at its own site: the pre-0027
  swap plumbing (an ADR, not a cleanup — `reqRagdoll` is a wire message), the
  two stagger-entry behaviours (feel changes), merging the `Grip.FOOT_*` bits
  with the step windows (they answer for different things; the seam between
  them is a test instead), and velocity-integrated root motion (ADR 0004 —
  open-loop where our latched anchors are self-correcting).

## Known-honest gaps

- The `grip` friction experiment was a **negative result** and is recorded as
  one in [getup.md §13](docs/getup.md) — the sliding it was meant to fix did
  not exist, and the attempted fix measured worse. The channel was kept for
  what it does do; the friction application was removed.
- The content-altitude guard has a temporary off switch (`npm run guard:off` /
  `guard:on`, RULES A6); `npm run check` names it on every run while thrown.
