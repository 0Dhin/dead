# STATUS — where we are right now

*(This file answers ONE question: what is true of the tree today. It is
**replaced, never appended**. The narrative is `git log -- STATUS.md`, the
reasoning is [docs/decisions/](docs/decisions/), the map is
[docs/architecture.md](docs/architecture.md), and what is LEFT is
[PLAN.md](PLAN.md).*

*It was cut back once at 1,400 lines and had grown to 6,809 by 2026-09-01 —
106 dated entries — and by then it was contradicting itself in ways an agent
would act on: an entry three days old still put the jetpack "on the car park's
top deck", which was true when written and false by the time it was read,
because the car park had been deleted. A status file you have to date-check is
not a status file. Cut it again the moment it starts reading like a changelog.)*

**2026-09-05, night, branch `dhin`, uncommitted** — **the character leaves
marks when it moves fast**
([ADR 0115](docs/decisions/0115-a-speed-line-is-a-stamp-not-a-trail.md)).
Speed lines, and the load-bearing word in the ADR's title is *stamp*: a stroke
is laid into the world once and never moved again, which is the whole
difference between an anime smear and a CG trail that wobbles like jelly. One
primitive — a stamped, camera-facing, tapered ribbon with a life — spent three
ways off `ViewDef.speedLines`, the seam `lamps` and `emitters` already use.
LIMB strokes trace a drawn hand's arc, gated on its speed IN THE BODY'S FRAME
so they answer "the animation is fast" rather than "the body is"; the WAKE is
straight marks scattered clear of the silhouette, gated on the body and spiked
on its acceleration; BURSTS are radial punctuation on five edges the rig
already knows (push-off, touchdown, skid, pivot, leaving a wall). Every mark on
a body is born on ONE cel step (12 Hz) and fades in three whole levels, because
a smoothly interpolated alpha is the loudest tell that a computer drew it. The
ink is COLD LIGHT's own two values — bright core, night rim — because
`post.view.ts` spares red and a hued mark would compete with the one signal the
grade protects. `Settings → Graphics → Speed lines` is Off/Subtle/Full/Loud,
polled, and the marks go silent down the sights. One draw call, one mesh, no
render target. Framework: `render/speedlines.ts`, `RigRenderer.drawnBonePos`
and `air` on `beatsOf`, `StageOpts.speedLines`. Content:
`content/fx/speedlines.view.ts` and one line on the pawn — the only def in the
kit that wears them.

**Nothing here was guessed and four things were wrong before they were
measured.** The gates now come from `speedline-gates.test.ts` driving the real
scenarios through the real rig (a sprint's hands run 3.5 m/s median, a run's
2.1 — a run's arm carriage is TIGHTER than a walk's peak, which is the gap the
limb gate sits in). The first cut's strokes were a quarter of a pixel wide six
metres from the lens, because the gain was multiplying width, length, count and
opacity together; there is a `MIN_PX` floor and a weight floor now. `jump arc`
produced two strokes in five seconds — a moment landing between cel steps was
dropped, and the rig's `land` beat never fires for an ordinary jump anyway
(its clock only resets above 4 m/s, correctly, because the absorb POSE must not
fold on a kerb) — it is 20 now. And `resampleRing`'s ring index was a lap out
in exactly the case no full-ring test could see. 61 tests across five
files; the CONTENT stamp did not move, because none of this is sim.

**Looked at as stills in `/studio/anim/`** (the tool draws them now — `hard
land` t78, `walk → run → sprint` t524, `axe swing` t372): the landing's
vertical fall lines and radial spray read, the sprint's wake reads, a hand's
arc reads as a calligraphic comma.

**Then reviewed as a whole**, which found eight more things and not one of them
in a still. Three real bugs: the moment queue only ever GREW (a body out of
range stored every landing and fired them all on the frame it returned),
`reset()` did not reach the GPU (three uploads only the listed `updateRanges`,
so the wipe missed every unlisted slot and `uTime` going back to 0 brought
every dead mark back at full opacity), and a scrub was not repeatable because
the jitter seed was not reset with it. Two leaks: no `dispose`, and update
ranges piling up across a scrub's hundreds of un-drawn ticks. One look bug
hiding behind the ADR's own claim — **the rim was sub-pixel**, so "two values,
not one" was not actually happening; it is a constant pen width in PIXELS now
and `ink.core` became the floor that stops a thin mark going all rim. And two
pieces of dead weight: `toneMapped: false` (inert — the flag exists nowhere in
three's node path, and had it worked it would have been the only material in
the world outside the scene's own exposure) and an export nothing imported.
The frame path allocates nothing now: the ink resolves once per def into a flat
pre-linearised record, and the capture loop stopped iterating a `Map`.

**MEASURED at 0.09 ms a frame at 200 bodies** against a 6 ms frame — and the
same 0.09 ms at 40, because `range` decides who draws and the rest are past it.
That equality is the cost argument, so `speedline-cost.test.ts` asserts it and
leaves the wall clock loose. **Swept across the moods** with the probe holding
marks still: night, bright day, `ashfall`'s pale grey (the worst case for white
ink, and the one that justifies the rim outright) and `bloodmoon`/`neon`'s
saturated frames all read.

**STILL NOT FELT IN MOTION, by anybody** — the agent's Chrome tab reports
`document.hidden` so the game cannot be watched at rate, and the cel step is
the most feel-dependent number in the file. The mood sweep used HELD marks,
which answers "does the ink read" and not "does the effect read".

**2026-09-05, evening, branch `dhin`, uncommitted** — **the camera is a stack
of shots, and the look has one owner**
([ADR 0114](docs/decisions/0114-the-camera-is-a-stack-of-shots-and-the-look-has-one-owner.md),
[docs/camera.md](docs/camera.md)). The one orbit with knobs is a `CameraBrain`
in the composition API's camera slot, running whichever `Shot` the game's
`ShotBook` (`content/world/camera.view.ts`) picks off the pawn's state and
blending across the change. A shot states a horizontal field of view (the
vertical one is a per-aspect POLICY now, clamped 50–95° — a phone in landscape
no longer gets a 120° fish-eye and 16:9 keeps the old 75°/58° to the degree),
a distance, a composition, lead room, a pitch curve, a follow rate, its share
of the juice, a letterbox, a focus rule — and its LOOK OWNER: ten shots are
the player's (foot, aim, hang, climb, wallrun, fly, swim, drive, tumble) and
never turn the camera, and one — `death` — is the camera's: a slow circling
pull-back from a little above, bars, the lens on the body, which hands its
angles back through the one look path when it ends. A handheld profile
recomposes every shot out from under the move thumb with the motion at 45 %,
two settings rows (`Camera motion`, `Field of view`) sit under Graphics, and
the HUD's readouts land inside the safe area off an `env()` probe. Every change of shot is a
TAKEOVER: the camera snapshots its pose and slides into the new solve on a
smoothstep, lens included, over the longest of the incoming shot's `blend`,
0.6 of the outgoing one's, and the dolly at 6 m/s. That came out of the
jetpack reading as too intense, and the measurement found a **cut** rather
than a fast move — the shoulder offset was the one composition number applied
raw, so entering flight moved the camera **55 cm in a single frame**; it is
3.2 cm now, out of flight 44 → 5.5, and a sweep of all 90 ordered shot pairs
found and fixed a second one: leaving the death shot jumped **4.4 m** on the
frame after the handback, because the snapshot was held against a yaw the
handback had just renumbered. The whole book is now pinned to 16 cm a frame.
The anim bench got a `game cam` toggle that runs the real brain over the real
book, a `shot dead` scenario for the one owned shot, and the orbit in every
anim and clip URL. **Looked at as stills on the bench; not felt, not on a phone** —
PLAN lists the looks. Render-only: the CONTENT stamp is unmoved.

**Earlier the same evening, branch `dhin`, committed as `faff095`** — **the guns are drawn
from blueprints and held from the bank**
([ADR 0113](docs/decisions/0113-a-gun-is-drawn-from-its-blueprint-and-held-from-the-bank.md)).
A new prim kind, `profile` — a 2-D outline extruded to a thickness, render
only, boxed for collision — and the rifle is an AKM (the dropped stock, the
raked bakelite grip, the curved bakelite magazine, the gas tube, the slant
brake, the front sight between its ears, a cleaning rod) and the deagle a
Mark XIX (the full-length rib, the chin under the slide's nose, the squared
guard with its hook, the tall straight grip, the hammer spur, the safety
levers), each laid out against the hold numbers the tests already pin. The
bank's six pistol clips were measured in rig space and two things taken: the
pistol's isoceles EXTENDS (firing elbow 24° in `pistolAimNeutral` against
the 87° ours folded to — `AIM_EXTEND` 0.56, the off hand back along the grip
for the clip's asymmetry, the gun kept under the eye by budget) and the
torso leans INTO a downward aim (`AIM_TORSO_PITCH_DOWN` 0.42 against 0.2
up, off `pistolAimDown`/`Up`). Each gun names its hands
(`WieldSpec.hand`/`supportHand`: a magwell wrap, a pistol's cup). The armed
WALK keeps its authored stride: the pawn's clips stand down for a weapon UP
(`PoseClipCtx.aim`/`mount`/`point`, banded off by 0.7 of the raise), not one
carried, and the draw turns the body to the holster for a beat on the wield
ease. Turning the carry's clips on found a latent defect: the NECK is a
clip-only bone, and it froze at the walk's last frame for the length of every
hold and every stop (6.7°, the eye 2 cm off the rifle's sights) — the rig
gives it a rest target every frame now, and every golden moved by that
fraction. The climb-up from the earlier pass was reworked on a look: the
chest goes forward over the platform first, the feet hook near the edge, and
the stand-up rides the hips' walk in (`CLIMB_IN`, pinned to `MANTLE_IN`).
**Looked at as stills** (bench, both hold scenarios, the mid-draw glance and
the armed walk) and **not played**; PLAN lists the looks. The CONTENT stamp moved to `9d9e7a61576b8acb`.

**Earlier the same day, branch `dhin`, committed as `faff095`** — **a stop is a transition, a
hang leans in, a ledge has an end, and the climb-up has feet**
([ADR 0112](docs/decisions/0112-a-stop-is-a-transition-and-a-ledge-has-an-end.md)).
Four reports on the character's movement, each measured before it was
touched. THE STOP was three pops on one frame — the swing foot planted under
the hip the frame the gait let go (559 mm back, 170 mm down in a sixtieth of
a second), the idle entering at full weight shift (55 mm of pelvis), the
settle landing at full depth (30–43 mm) — and none of it was the spring: a
target that moves by a body length on a frame is what every "teleport" here
has been. A foot the stride left in the air now lands where it IS or takes
the idle's own step down; the settle is an envelope; the idle settles onto
its stance over half a second; the sink is eased and the rocker and strafe
rock banded out under a walk, because the sim sheds 40 % of its speed a tick
and anything read straight off it moves in one frame. THE HANG's hands drew
25 mm under the lip and 50 mm short of it: the geometry asked 0.65 m of a
0.57 m arm, so the body leans INTO the wall (pelvis/belly/chest 0.10/0.12/
0.15) and the wrist lands 4 cm over the top, 2 cm off the face. THE END OF A
LEDGE is derived like the shimmy — probe under each hand, bisect for the
corner — and the outer hand wraps the arête (palm on the side face, fingers
over the edge) instead of hanging 0.19 m past the end; the body turns to
look round it; and a push the lip refuses rides the flags
(`HANG_REACH_L/R` — the word is two bytes on the wire now, protocol 11, which
also stops the flashlight bit being truncated) so the hand lets go and feels
along the wall past the corner, a pat every 1.1 s. THE MANTLE is three beats
on the sim's own curve (`moves/mantle.ts`, 60 ticks): a pull, a crest that
rises to standing height with the body folded over its hands and the lead
foot HOOKED on the top by the move's own leg solve, and a step-up that lands
the trailing foot beside it and comes off the hands — and the feet are handed
to the standing foot IK as its plants, so the walk starts from the pose the
climb left instead of planting under the hip 73 mm away. Pinned by
`site/test/pawn-stop.test.ts` and `hang.test.ts`, staged by `hang ledge end`,
every golden re-baselined. **Looked at as stills on real hardware** in the
studio (`hang + mantle` t 300/398/414/426, `hang ledge end` t 300/440,
`sprint stop` t 163) — the hang reads as a hang, the crest folds over a
hooked foot, the corner hand is on the corner and the head looks round it —
**and not played**; PLAN lists what a play has to judge. The CONTENT stamp
moved to `57b57d0dfc2c2cdb`.

**2026-09-04, branch `dhin`, uncommitted** — **the animations were rebuilt
at speed and at the edges**, five ADRs in one pass, none of it watched yet.
The jetpack FLIES AS A PITCHED BODY
([ADR 0106](docs/decisions/0106-flight-is-a-pitched-body-and-a-beat-has-a-clock.md)):
a `FLY_MOVE` in the rig tips the whole skeleton into its travel by speed
(31° at cruise), flares on a release, banks into a turn, and the pawn's new
baked `FlyingForward` crossfades in over the hover on the same band. What
was actually drawn before was the framework's hover stance leaning BACK 29°,
because the whole content layer stood down whenever a weapon was up and the
pawn holds one most of the time; a gun now takes the arms and nothing else.
The ARMS are authored rather than taken from a second clip: `FlyingForwardSuper`
put them overhead, which retargets onto the euler pole (shoulder z ±175°) and
SWEEPS rather than blends — measured, the shoulder crossed −32° → +121° → +175°
as the climb built, and the arms rotated through the body to point forward.
They trail BACK now, monotonically, from 37° behind vertical at a hover to
horizontal at cruise. And the flight LEANS INTO ITS TRAVEL rather than its
facing ([ADR 0111](docs/decisions/0111-a-flier-leans-into-its-travel-not-its-facing.md)):
the pawn flies where it looks, so travel and facing come apart here and
nowhere else, and a lean taken off scalar speed pointed forward for all four
directions. It is two axes now — pitch by the signed forward share, roll by
the lateral one — with the limbs trailing the other way and the authored
`FlyingForward` banded on the forward share alone, so a drift banks and hangs
upright instead of wearing a pose that describes a direction it is not going.
The HEAD had three owners and two were wrong: the clip's 19° of crane
(authored for a PRONE body) is no longer read and the climb glance no longer
saturates, taking the neck extension at cruise from 24° to 4°.
Every EDGE has a beat on a new STATE CLOCK the rig keeps (`stateT`,
`prevState`, the previous flags, all on the pose-clip seam): the ignition's
yank, the cut's sag, a wall's catch, a kick off one, a peel off one. The
SPRINT'S UPPER BODY is `RunAnime` ([ADR 0107](docs/decisions/0107-the-sprint-s-upper-body-is-the-anime-run.md))
from 7.5 m/s — 60° of arm swing where `sprintLoop` had 14°, legs left to the
generator on the same measurement that rejected the clip twice. A STOP and a
CUT at speed are FIRED REACTIONS ([ADR 0108](docs/decisions/0108-a-stop-and-a-cut-at-speed-are-fired-reactions.md)):
the rig clocks a skid off the felt deceleration and a pivot off the path
lead, content states the plant and the push; the head leads a turn taken by
travel; and the smoothed root path can finally pass through a reversal (it
never could — an EMA of unit vectors renormalised every step holds a lead of
π forever). There is a RUN STRAIGHT UP A WALL
([ADR 0109](docs/decisions/0109-a-run-up-a-wall-and-the-edges-of-one.md)):
`AnimState.WALLCLIMB`, the same jump head-on into a tall face, the approach
speed converted to three strides of climb, ending in a ledge catch, a
backwards kick, a peel, or, steered along the face, the sideways wall run it
rolls into and rises with. Its POSE was rebuilt after the first look: pitching
the body 49° at the wall and letting the ground gait pump inside it left the
thighs hanging within 25° of straight down and the arms crossing 180° in half
a second. The body is upright and leaning into the face now, and the legs and
arms are authored in the module — legs driving forward into the wall in
alternation on a phase run off vertical speed, arms reaching up it hand over
hand, past horizontal but well clear of the pole, with a wide enough swing
that the high arm is straight against the face while the low one is folded
and has just pulled past it. Two defects fixed by reading: a kick
off a wall was never a leap, and a droop off one was never a fall. And the
WRITE-OUT IS A SPRING ([ADR 0110](docs/decisions/0110-the-write-out-is-a-spring.md)):
an exactly-stepped damped spring per bone in place of the first-order ease,
so a change of state carries a limb's velocity through it — a deliberate
feel change, every golden re-baselined for it, every live-rig budget in the
site suite held. Seven studio scenarios stage all of it (`fly forward`,
`hover` — which had not flown since ADR 0076 and pinned a standing body —
`sprint stop`, `sprint pivot`, `fly drift`, `wallclimb`,
`wallclimb → wallrun`, `wallclimb kick`, `wallclimb → ledge`); three new site
suites pin it
(`pawn-fly`, `pawn-beats`, `wallclimb`). **The flight arms and the climb have
been looked at and fixed; nothing else here has**, and PLAN lists what is
still owed a look.
The CONTENT stamp moved to `8865591dfd1e8375`.

**Earlier the same day, branch `dhin`** — **the bowl has WATER**
([ADR 0105](docs/decisions/0105-the-water-is-a-level-not-a-mesh.md),
[docs/water.md](docs/water.md)): four `pool` stamps in the field's hollows —
the mere west (34 m, deep enough to swim), the pond just off the lot's west
skirt, the tarn east, the shallows south behind the warehouse. A pool is one
line of the terrain recipe that digs its own basin and names its surface; the
heightfield def turns each into a LIQUID VOLUME the engine reads generically
(`ctx.waterAt`, buoyancy and drag on every solver-owned body, a wade gate in
the flow raster so the horde routes round the deep middle and through the
shelf, shots stopping at the surface with a splash). The pawn wades slower
and jumps shorter, and past chest depth SWIMS — a surface spring, a hop for a
bank, `AnimState.SWIM` and a rig move module from a tread to a crawl; walkers
trudge and never swim. The surface is `content/world/water.view.ts`: one
sheet per pool, depth taken VERTICALLY off the height texture (MSAA forbids a
depth copy mid-pass), colour and alpha by absorption, the dome reflected
through a fresnel and tinted by the body, the luminary's glint and sparkle,
shore foam, wakes off the press field, caustics, rain rings; spray and a
synthesized plop off any body at the surface; the ground paints the bed and a
wet bank, the grass stops at the waterline. The studio has `+ pool`, a depth
field, a wobble field and a spill readout. A SECOND PASS the same day gave
the pools wobbled shorelines and rough beds (the footprint stays the bounding
disc, so the sim and the recipe still agree), replaced the painted wake with
a WAVE FIELD the bodies push (`ripple.view.ts`, the two-buffer wave equation
on a texture under the camera), put the bank's own `swimIdleLoop` and
`swimFwdLoop` on the swimmer through a `mode: 'swim'` on the pose-clip seam
(the rig's move pitches the skeleton prone by speed and lifts it clear; the
avatar's leg correction stands down afloat), let the bed be SEEN through the
surface (a half-float framebuffer copy, bent by the normal), and stood the
cattails in half a metre of water. **Looked at** in the studio and the game
on real hardware — the pond and the mere by day, golden hour and night, a
pawn treading and crawling in the mere with its ring and rings — and **never
played**; the swim was driven by stepping the sim from the page, which
defeats the rig's velocity estimate, so the crawl's lay-out was checked with
its blend pinned. GPU at HIGH with the water and swimmer in frame: 3.3–4.0
ms against 3.2 turned away. Streams and waterfalls are the named next
stamp. The CONTENT stamp moved to `c1be87ad5857d363`.

**Earlier the same day, branch `main`** — **the landscape, a wheelchair and a sandbox
you can walk across are SHIPPED and unplayed.** `dhin`'s twenty commits merged
into `main` today and went to deadaxe.com. It was a real merge, not the
fast-forward the last ship was: `main` had moved three commits ahead on the
vehicle camera, so both sides had claimed **0094 and 0095**, and the camera's
two ADRs were renumbered to **0103** and **0104** to break the tie — the
landscape and the wheelchair keep the numbers their sixty-odd citations use.
Nothing else about the merge was contested; the CONTENT stamp did not move,
because the camera work is client-side only and never enters it.

The chair is the newest thing and the one nothing has looked at:
`content/vehicles/wheelchair/` is a 73-part chrome folding chair on
free-swivelling trailing casters, hand-propelled by a stroke-and-recovery
cycle rather than a throttle, differentially steered (one rim per hand — it
pivots on the spot), with a rim-clamp brake, a LATCHED wheelie you tap into
and out of, a bunny hop on a tap of the same key that clamps the rims when
held, air control for spins and flips, and hills that are climbable to about
1:4 and progressively harder
([ADR 0095](docs/decisions/0095-a-wheelchair-is-not-a-small-car.md)).
Its rider's arms push it: a new `wheelchair` posture plus the rig's first
`PoseClipSource.seated` lane, driven from distance and felt acceleration with
nothing on the wire. It is parked beside the platform. It is also the first
seat in the kit with **no seatbelt** — a super or a tank swipe throws you out,
and so does putting the chair on its side
([ADR 0096](docs/decisions/0096-a-ragdoll-lets-go-of-its-seat.md)), which is
also where the SEAT BUG it surfaced is written up: a ragdolling rider stayed
nominally seated and got left behind, measured at 11.7 m on the truck and 6.5 m
on the wheelchair, and is fixed for both. The MODEL has been looked at on real
hardware; the handling numbers all came off headless probes and **have not been
played.**

Arriving with it from `akuma`: **the vehicle camera**. It comes home behind the
hull a second after the player stops steering the view
([ADR 0103](docs/decisions/0103-the-camera-comes-home-behind-the-vehicle.md)) —
a nudge to the player's own look through `addLook`, so the orbit stays fully
free and you dismount facing where the camera was. And it sits at a distance
measured from the VEHICLE (7.54 m on the truck, was a flat 3.5 m that put the
camera 0.7 m past a 5 m tailgate) and dead centre rather than 0.89 m off to one
side, which was the on-foot shoulder shift charging a mode with no crosshair
([ADR 0104](docs/decisions/0104-a-vehicle-is-framed-by-its-own-size.md)). The
touch look half now banks camera angle from a thumb HELD on FIRE, THROTTLE or
JUMP as well as AIM. None of it has been felt either.

Behind it, **the landscape is built and unshipped.** The ground is a heightfield generated from a
recipe ([ADR 0094](docs/decisions/0094-the-land-rises-out-of-the-mist.md),
[docs/landscape.md](docs/landscape.md)): a paved plaza at y = 0 in a bowl
of rolling grass that sits inside the mist, a rim rising out of it, a LAND
MAP (forest, wet, bare, bloom) that ground, grass and scatter all read, dirt
tracks and patches, a wood of GROWN trees — branches by space colonisation,
painterly leaf cards — pines, bushes, dead trees, cragged rocks and
mushrooms in stands from a seed, a blade field lit with the ground's
normal — zoned, strawed, reedy where wet, flowered with petals where
the map blooms, trampled through a press field, shaded by drifting cloud,
cross-faded by count over three rings to the mist — a broken blue sky at
noon, and a Terrain panel in the studio's world tool that edits the recipe
and writes it back. **The grass was rebuilt on 2026-09-03**
([ADR 0098](docs/decisions/0098-a-clump-is-a-denser-part-of-a-sward.md)): it
is GPU-driven now — a compute culls and compacts each ring into an indirect
draw — which paid for CLUMPS at 0.9 m and five times the near-field density,
**29,787 blades for 311k vertices where the old field drew ~8,100 visible
blades for 917k**. It also fixed the dark stripe at each blade's root
(occlusion is a depth in the canopy scaled by local cover, not a fraction of
the blade), let the meadow have genuinely bare ground, and put the sheen and
back-scatter in the KEY's colour so the field follows a mood instead of
fighting it. There is a **Grass** settings row beside Resolution.

**And on 2026-09-03 the field became a plant VOCABULARY**
([ADR 0099](docs/decisions/0099-a-drift-is-one-species-not-four.md)):
`content/world/plants.view.ts` holds **eight species** — three blade LODs, a
daisy, an umbel, a spike, a clover head, bracken, a cattail and a thistle —
each a stem with parts hung on it in the STEM'S OWN FRAME, in 40–80 vertices.
Species come in DRIFTS now (one patch, one kind, one colour) rather than
rolling a colour per flower; the wood has a fern layer, the wet lowland has
bulrushes where it used to have recoloured grass, worn ground and the tracks
grow thistles, and the plaza is LOSING — moss in the joints, grass through the
cracks, and a line of willowherb along the kerb. The mushroom got the
procedural skin it never had (a rolled cap, gills, a leaning swollen stem,
three to seven from one seed) and its def dropped from five prims to two
sensors. **Seven new species for 8% more vertices**: 30,647 plants in 336k
vertices, against 29,787 in 311k. Every stage was
**looked at** in the studio on real hardware and **none of it has been
played**. It is on deadaxe.com as of today, which makes the unplayed half a
live question rather than a held one.

## The gates, as of this line

`npm test` — **1,852 passing, 16 skipped** across six suites (engine 150,
client 359, body 191, server 22, ui 19, site 1111). `npm run typecheck` clean.
`npm run check` clean, CONTENT `0eb4d4cd05ffcc60` — moved by the animation
pass (two baked clips, `AnimState.WALLCLIMB`, the wall climb and the
`fell`/`leapt` fixes in the pawn).
**Goldens RE-BASELINED, deliberately**, for the write-out spring (ADR 0110 —
every pose moves by construction) and for the `hover` scenario, which now
flies. The stage harness still spawns the flat `ground`, so the terrain and
its water never reach a golden scenario — and the wheelchair's `seated` pose
lane is an optional hook that no fixture rig declares, so it cannot reach one
either.

Three greens is the bar, and none of them is assumed here — re-run them; they
take about a minute together.

## What the game is today

A solo survival run on a paved plaza in a green bowl. Waves and a Director
seed the population (`survival` is the default mode; `sandbox` is the
fixed-field free roam, and the only LIVE performance instrument — since
[ADR 0102](docs/decisions/0102-a-sandbox-is-a-map-not-a-ring.md) its field
covers the whole bowl rather than a ring at the plaza, and Settings → Gameplay
has a **Horde size** row when it is picked). The map is
a table ([ADR 0056](docs/decisions/0056-the-map-is-a-table-the-studio-edits.md))
that the studio's world tool edits: the platform deck, the warehouse parkour
gym, the workshop, the office, three exit signs — and **one of every item,
all on the deck**, nothing loose anywhere else. The ground under it is a
RECIPE ([ADR 0094](docs/decisions/0094-the-land-rises-out-of-the-mist.md)):
a 512 m heightfield at 2 m, the plaza flattened to 0 by a stamp, the field
at −3 m inside the mist, hills of six metres, a rim from 128 m rising to
~26 m, a land map of four fields, and a wood placed by a seed in stands
(~380 entities). The plant field is ELEVEN indirect draws and four small computes — three
passes (arm, scatter, cap) over all the rings, plus the press field bodies
stamp into — costing the CPU a few uniforms and never learning its own count.
Each ring is one species in one habitat. The studio's Terrain panel edits the recipe live and
writes `content/world/terrain.ts` back.

The pawn walks, jumps (with a grounded wind-up), vaults, mantles, hangs,
wall-runs sideways and straight UP (ADR 0109), skids to a stop and plants a
pivot at a sprint (ADR 0108), drives, wields three guns and an axe, wears a
jetpack and flies it pitched into the wind (ADR 0106), ragdolls and gets back
up. It also SITS IN A WHEELCHAIR and pushes itself along: the one
vehicle here that is driven with hands rather than pedals, so it took three
new verbs in the driving input context (a rim each on the mouse buttons, a
lean on Ctrl) and the help line now branches on what is being driven. The axe is three strikes on one button and a modifier
([ADR 0089](docs/decisions/0089-the-edge-is-what-hits.md),
[0090](docs/decisions/0090-the-arm-goes-where-the-actor-s-went.md),
[0092](docs/decisions/0092-a-wind-up-that-outruns-its-own-blow.md),
[0093](docs/decisions/0093-the-axe-swings-like-an-axe.md)): gripped like
a hammer, haft across the fist. A tap is the CHOP — the one axe stroke in
the clip bank, a forehand from the right into the front at neck height,
raised out of the carry over its own ticks; a hold raises the axe to the
chop's ready frame over the right shoulder and the release is the same chop
from there, faster, aimed onto the nearest head within 20°, with a step in;
RMB is a block that stops 65 % of a frontal hit, and LMB from it is the
riposte, the hook clip's backhand — a poll bash, because a backhand at a
forehand's roll leads with the hammer face. The bit is what lands: four
swept tracers and an edge gate decide cut or blunt per contact, and the
active ragdoll answers on the struck part from a point on the skin. The wall run's legs stride
again ([ADR 0091](docs/decisions/0091-a-move-that-keeps-the-bob-keeps-the-ground-gait.md)). The zombie family is four kinds on one brain. Vehicles are the
truck, its trailer and the wheelchair, and the truck's camera drifts back
behind the hull when the look thumb lets go. The look is a day/night mood
table, cel shading, a
froxel air volume and a gather depth of field. The interface is COLD LIGHT,
drawn in-scene rather than in the DOM.

[docs/architecture.md](docs/architecture.md) is the map of where all of that
lives, and every non-obvious call in it has an ADR.

**And on 2026-09-03 the MOODS were retuned**
([ADR 0100](docs/decisions/0100-the-air-is-not-the-horizon.md)), off the
table's own numbers rather than off impressions. Four things were wrong and
each was measurable: `ashfall` never touched `mistDensity`, so at noon you
could see **361 m through an ashstorm against 150 on a clear night**; its dome
measured **0.99× from zenith to horizon** — the flat lid `sky.view.ts` exists
to avoid; **nothing fell in any mood**, the mote field drifting sideways with
an upward bias while ash's own comment claimed it was falling; and the sun was
three additive lobes in ONE colour with no limb, no hue ramp and no elevation
term. Ash owns its air now at every hour, the dome inverts (bright at the
deck), `Look.fall` makes it fall, and the sun is recomposed in content with
limb darkening and a corona that ramps through the horizon's own hue. Two new
fields, `fogTint`/`fogMix`, let the air disagree with the horizon it inherits
— so golden hour finally has cool haze and a cool shade under a warm key.

**The washout was not the sun.** With the corona built and the frame still
hot, `godRays` at zero produced a clean golden hour at once: at `froxel > 0`
that dial scales the volume's KEY scattering, and the low-sun looks carried up
to 1.75 against a shipped-night anchor of 0.25. They are 0.22–0.3 now.

**And on 2026-09-04 something in it started moving**
([ADR 0101](docs/decisions/0101-an-insect-is-a-flight-path.md)). A butterfly
at six metres is ten pixels, so an insect is a FLIGHT PATH rather than a
model: six traces — flutter, hover-dart, column, patrol, orbit, rise — over a
four-vertex diamond, and one sine on the body's width that reads as wings.
Eight species gated on the land map and on a new `look.night` uniform: midges
and mayflies at dusk, gnats in the wood, blowflies on worn ground, fireflies
at night, butterflies over the flower drifts, dragonflies over the wet,
hoverflies anywhere open. **They flee off the press field** — the same tap the
grass uses to lie flat tells an insect how alarmed it is and which way is away
— and a separate single draw deals 168 flies out among the twelve nearest
bodies, because a walking corpse should have flies and a cloud over ground you
cannot see into means there is one in it.

The machinery underneath is now `lattice.view.ts`, extracted from the grass
because the insects needed every line of it. Behaviour-preserving to the
instance: 30,647 plants and 336,546 vertices before and after. It also fixed
two things about to break — one cone for both fields instead of two that could
disagree by a frame, and `TerrainView.onRebind` as a LIST rather than a slot,
where a second sampler registering would have silently unhooked the first.
**Measured: 3.01 ms GPU, 89 fps, 240 draws** in the sandbox at night with the
whole stack on.

**And on 2026-09-03 the sandbox got the whole map**
([ADR 0102](docs/decisions/0102-a-sandbox-is-a-map-not-a-ring.md)). Its field
was a ring FOUR METRES WIDE — pack centres between 29.5 m and 33.7 m at the
shipped `horde=100`, collapsing onto a single circle below about 130 bodies —
covering 2.8% of a 512 m bowl that is 82–100% standable. It is a density-driven
scatter now: pack sites on a jittered grid over the whole map, scored by
`sectorPop`, the field the Director already believes in and this mode had never
asked. Pack size is rolled and biased small, so most sites are ones and twos
wandering and a few are a crowd you come upon.

**The thing that blocked it was the retirement band**, which is why
`bandRadius` exists: every body derived its own despawn radius from a
POPULATION, so a field spread over the bowl deleted four fifths of itself on
the first tick with no Director to replace any of it. A mode that places a
fixed field knows a radius, not a population — measured, `horde=200` is still
exactly 200 twenty seconds later where the old default would have left forty.

**All four zombies are in it now**, which three of them never were: tinies in
twos and threes inside an ordinary pack, tanks and supers leading nearly alone
and never inside 60 m of the spawn. Measured at `horde=400`: 72/23/5/1 against
a late wave's 66/20/10/5, and the elites sit below that on purpose — a mix over
AREA is not a mix over TIME. Bodies are wave 3 now rather than wave 1 by
accident, so powerups can finally drop in the mode where you farm kills.

**Measured on hardware**, standing at the plaza: sim 1.5 ms at `horde=0`,
7.7 at 100, 12.7 ×2 at 400 — so the marginal body gets *cheaper* as the field
grows (0.062 ms/body at 100, 0.028 at 400), because the extra ones land far
out and hibernate. Live at 400: median body at r=131 m, p95 at r=212 m, on the
rim at y=22.7 and in the lowland at y=−0.2. ⚠ The old sweep numbers in
`quality.view.ts` were taken in the ring and do not carry over.

## What is parked

**Multiplayer** — `MULTIPLAYER = false` in `site/config.ts`
([ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md)). Nothing
is deleted: the netcode, `packages/server`, the Durable Object and the
`*-online.test.ts` suite are all still here and still green, and that suite is
exactly what keeps un-parking a flag flip rather than a project.

⚠ One hole opened while parked: the hub-driven lane lost its **dedicated** e2e
when the wisp went in the level cleanup — `wisp-online.test.ts` was the only
test that walked claim → server-side script → stream in one place.
`zombie-online`, `director-online` and `horde-online` still cover the lane, but
incidentally, through the entities that ship on it. PLAN carries putting a
purpose-built one back.

## What is owed to EYES

This is the honest state of the project, and it is longer than it should be.
Everything in this section is BUILT, tested and reasoned — and never looked at,
or looked at in one situation and not the one that matters. Saying so plainly
is the house rule (RULES C2/C3), and the studio is usually the fastest way to
the frame that would settle it ([docs/studio.md](docs/studio.md)).

**The landscape (ADR 0094)** — looked at in the studio, wide and at ground
level, under `goldenhour` only, and never played. What a hand would find
first: the grass's wind and gust fronts in motion **through the clumped field
of ADR 0098** and the trail a run and a horde leave in it (pressed discs were
seen under standing bodies, a decaying trail was not — and neither has been
seen since the rebuild); the truck on the skirt; a ragdoll and a get-up on a grade; the wall
run against a trunk; the mist over the field at night and in every other
mood; the shadow box's texel snap while turning; the day cycle turning over
hills; whether ~390 trees in the shadow pass cost a frame on a healthy
adapter (no GPU number was taken — the adapter reported `no timestamp-query`
all session). The far field: blades stop at 89 m and the ground colour
carries on alone, which is the design and has only been seen from a still.

**The grass rebuild (ADR 0098)** was looked at hard — `/studio/world/` on
real hardware, at eye height over open meadow, under `deadlight`,
`goldenhour`, `bloodmoon` and `neon`, and three decisions in it are
corrections to a version that passed every test (clumps falling to zero read
as islands; the mid ring read as mown ground; blades tapering to a point read
as thorns). What is still owed: `ashfall` and `blackout`; the field in
MOTION, which is the whole of the wind and the trail; the four Grass rows
against a frame; and a GPU millisecond, which needs a healthy adapter and has
never been taken for the grass at all.

**The plants (ADR 0099)** were looked at hard and species by species — the
meadow drifts, a wood floor, a reedbed, the plaza's kerb, and the mushroom on
the studio bench — and FIVE of the decisions in that ADR are corrections to a
version that type-checked and tested clean (parts scaled by plant height, the
biased `r3` lot, a quad that cannot be tapered into a lozenge, a cap profile
that draws a drum, and bracken that reads as reeds). What is owed: every mood
but `deadlight`; eight species blowing in ONE wind, which no still can show;
the trail a runner leaves through a drift; and whether a meadow with flowers
in it still reads as somewhere dangerous.

**The look**
- A full day/night cycle watched **turning**. Every mood was judged pinned at
  its own stop; nothing has watched the transitions between them.
- The froxel's phase-2 read: in-range fog now veils along the REAL sight path,
  so walls above the mist carry the low fog their lines cross. Deliberate, and
  different from the tuned night.
- Whether the gather DoF reads as a **lens in play**. Verified engaged and at
  rest through a forced-bokeh probe and stills — never by aiming at something.
- `bloodmoon` and `neon` after the mood retune; the residual shadow slip at a
  raking sun.

**Movement and feel**
- The jump's 67 ms wind-up in a real hand
  ([0083](docs/decisions/0083-a-jump-winds-up-on-the-ground.md)) — watched in
  the studio frame by frame, never felt.
- The airborne legs at full running speed
  ([0082](docs/decisions/0082-the-air-belongs-to-the-clips.md)).
- The jetpack, all of it: the thrust constants and the fall dive
  ([0078](docs/decisions/0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md)),
  the hover's acceleration inertia in flight
  ([0081](docs/decisions/0081-velocity-says-how-fast-acceleration-says-what-is-being-done-to-you.md)),
  the arc after a thrust cut
  ([0085](docs/decisions/0085-the-gather-belongs-to-the-ground.md)), the tank's
  feel, the gauge's placement, and whether the pack reads at range and on a back.

- The vehicle camera's framing (ADR 0104): whether `CHASE_RADII = 2` — 7.54 m
  on the truck — is a chase camera or a drone, and whether centred reads right
  now that the shoulder shift is off it. Both were derived from measurements
  against the geometry, which is what makes them defensible and not what makes
  them correct.
- The vehicle chase recenter's four numbers (ADR 0103): the 1 s delay, the
  2.6/s rate, the 0.6 s ramp and the −0.09 rad chase pitch. The tests pin
  shape — short way round, no whip on the first frame, no chase while the
  truck is on its nose — and none of them is a verdict on the delay feeling
  like a second. Recentring PITCH at all is the arguable half: drive it
  deliberately looking down over the bonnet and see whether being corrected
  out of it reads as help or as a fight.

**FX**
- Every number in `content/fx/flame.view.ts`. Two rounds of fixes there were
  found by LOOKING and by nothing else; the third round is still unwatched in
  flight.

**The level**
- How the five items read spread across the deck, and what the plaza looks like
  with 52 × 44 m of car park gone from the west.

**The wheelchair (ADRs 0095, 0096)** — the largest single debt on this list.
The MODEL has been on a screen (the studio bench, real WebGPU, three views —
four defects were found and fixed there that headless could not show), and so
has a pawn SITTING in it on the plaza. Everything else is headless: the
handling (top speed 2.6 m/s, coast-down 0.21 m/s², the pivot, the wheelie's
269-of-270 balance, the 8 cm kerb it refuses flat and takes on a wheelie) and
every one of the new hit reactions. What eyes and a hand
would find first: whether the ARMS look like they are driving the wheels —
that is the entire feature, and the push cycle is derived from acceleration
rather than told, so a mismatch between hands and rims is the likeliest fault;
whether the handrims read as rings at all (eight chord segments per wheel);
whether the stroke rhythm reads as a skill or as input lag (a timed tap is only
~13 % faster than holding); whether a full-lock turn at pace is a delight or a
loss of control; whether the wheelie is findable; and whether the drawn rider's
feet actually land on the footplates, which was solved on paper from a leg
triangle and never looked at. Newest and least watched of all: **being thrown
out of it** — the tumble is `dollCrash`'s leg sweep along the swipe's own
direction and it has never been seen, and neither has the chair rolling on
without you. The three-verb pad mapping is known-awkward (the right rim is
on Y).

**Where the chair can GO** is measured and only measured. On the plaza and on
rolling grass it drives straight and never sticks (the grass has no colliders).
It climbs a 1:14 ramp comfortably, a 1:6 with the heave, and grinds up a 1:4;
it clears a 4 cm lip flat, needs the wheelie for 8–12 cm, and refuses 18.
Down the rim's steeper faces it can roll over at pace — recoverable with the
flip key, and arguably right — but nobody has driven it there.

**And nothing about the TRICKS has been seen at all.** The hop, the wheelie
hop's extra height, the air spin, the pitch control and the auto-level are all
pinned by tests and none of them has been on a screen — and unlike the handling
numbers, a trick system is almost entirely feel: whether the air time is enough
to enjoy, whether the spin rate reads, whether landing one is satisfying or
fiddly, and whether "let off the throttle to steer in the air" is discoverable
or just confusing.

**The axe (ADRs 0089, 0090, 0092, 0093)** — rebuilt three times, and the
third time every pose was LOOKED at in the studio, paused, from the side,
the front and three-quarter: the carry, the block, the raise, the chop at
impact, the cock, the heavy at impact. What was found is in 0093 — the edge
gate scores the bit against its own travel and the old cut's bit faced
−0.58 against a target; the grip was a sword's; the cock was a backhand's.
What stands faces the target at 0.9 through the live window, at the drawn
body's hand within 0.056 m of the haft on every stroke.

**None of it has been PLAYED.** Looked at is not felt: the raise's 0.2 s in
a hand, the follow-through past centre, the off arm reaching for a haft it
is not holding (the chop clip is two-handed), the carry's blade forward-in
at 68° of wrist, first person swinging. `/studio/anim/?scenario=axe%20swing`
is the loop. Known and measured, not fixed: the ELBOW — the two-bone solve
puts it forward at shoulder height through the chop, and every constant
`leadSwivel` throws the hand off the haft (0.48 m at −0.5), so the fix is
the rig's per-frame derivation (PLAN). The riposte's wrist rose from 73° to
99° with the socket, a quarter of its frames past 105°. The sounds are
placeholders on all four ids.

**The wall run (ADR 0091)** — the legs stride again on the live pawn,
measured at a run's cadence through `wallrun R`, never watched: whether the
everted feet still read as pressing the face under the clip's legs is a
look.

**The glide (ADR 0088)** — the reported "groups move in a jittery manner at
60 fps" was the LOD stride and the governor's shed holding a body still for
one to three frames between poses, tens of pixels a jump on a near body under
load. A skipped frame now carries the last pose to where the body has moved,
on all three tiers (prims, hero skins, crowd skins). Pinned headlessly; the
strobe was reported from a screen and its absence has to be confirmed on one.
Limbs still animate at the stride rate — 15 Hz at shed level 2 — and whether
that reads is the second thing to look at.

**The far field, since the 2026-09-01 performance pass**
- A body past 50 m no longer draws its eyes, fingers, thumbs or shoulder caps
  (`FAR_DROP_BONES`, `render/rig.ts`), and its gait samples ONE clip layer
  instead of the idle/walk/run crossfade. Both are pinned by tests and neither
  has been seen on a screen: whether an arm ending at the wrist reads through
  the fog at 50 m is the question, and the neck was kept because a gap under
  the head would.

## What is owed to MEASUREMENT

GPU costs are **void from the froxel sitting onward**: the adapter degraded
mid-session (`no timestamp-query`), so every number taken after the 0.2 ms
compute median came through a degraded device. Re-take them on a clean adapter
before quoting a budget — [docs/performance.md](docs/performance.md) carries
the reading procedure, and it exists because this has now happened twice.

The 2026-09-01 performance pass measured only headless: Rapier's step is
64–70 % of a moving-horde tick (41 % at rest-800), the JS-side diet of the
awake doll was neutral inside drift, and the render-side work (far bone LOD,
the hidden-write and dissolve latches, the in-place clip retarget) has no
headless instrument at all — its case is allocation count, and only a Chrome
allocation profile at horde 300 in a focused window can price it.

Never measured at all: bloom at full res; solo fps beyond ~300 zombies live;
and no soak/bot harness has been ported to this kit — the ancestor's soak bots
are how fy found its O(N²) fanout melt at ~40 clients, and rebuilding that
shape against `site/server.ts` is the only thing that would find ours.

## Open, measured

Problems with numbers against them and **no agreed fix**. They are not tasks in
PLAN because nobody knows what the fix is yet.

- **Ragdoll limbs tunnel thin obstacles.** 5/20 crashes against a 0.18 m panel
  put a limb through it; 1/20 left the whole right arm on the far side. CCD is
  measured and **rejected** — it tears the hip 0.430 m open in ordinary tumbles
  and breaks the get-up ([ragdoll.md §10](docs/ragdoll.md) has the table). The
  real fix is a swept test that respects the constraint chain.
- **A SETTLED body's muscles are ~inert.** A commanded knee fold at 4× gain
  moves a settled shin 9 mm, while the same motors demonstrably reach their
  targets mid-tumble. The shot-while-down press, the death clutch and the
  settled writhe are all gated on this. Suspects: Rapier sleep despite wake
  calls; solver warm-start at rest.
- **The avatar hip correction is applied along world Y** where it was derived
  along the body's axis — identical upright, different only under a wallrun's
  32° tilt. Rotating it into the pelvis frame has its own failure mode through
  a get-up, so it is named rather than guessed at.
- **A big body's rise is more violent than proportional**: the get-up interrupt
  guard has 1.02× of margin at 1.8× against 2.0× at 1×. The fix is smoothing
  the rise, which is feel work, on hardware.
- **Spawn visibility is still a distance, not an occlusion test** (horde
  phase 2) — and the terrain makes it urgent: a body spawned on a hillside
  walks DOWN into view above the mist at 92 m. The recipe keeps the spawn
  band low for now; the test belongs in the Director.

## Deliberately not done, with reasons

- **The ground-probe cache and the settled quiet-tumble sleep** — targets were
  met without them, and the `driving` bench prices the lever honestly: 200
  zombies driven through cost 14.1 ms/tick with 10 simultaneous ragdolls, ~10 %
  of that tick. Real, but not the wall.
- **Eight solver iterations** — probed and killed
  ([ADR 0087](docs/decisions/0087-eight-solver-iterations.md)): −32 % on a
  wave walking in, and nine behaviour tests broke, the truck's camber guard
  and a crate a pawn can no longer push among them. The tick is the solver,
  and the solver stays at 16 until Rapier exposes per-island iterations.
- **Reading Rapier's active set once per step** in place of the per-body
  `isSleeping()` verifies — exact, and +4–7 % at rest-800: a wasm→JS callback
  per awake body costs more than a boolean query per sleeper
  ([ADR 0086](docs/decisions/0086-the-awake-doll-crosses-into-wasm-less.md)).
  The rest of that ADR's diet landed and measured neutral on the bench.
- **Capability opt-outs on creature LOD**
  ([ADR 0010](docs/decisions/0010-creature-lod-is-distance-not-capability.md))
  — measured and declined. The passes serving seats / wielding / gear already
  gate on def SHAPE and cost 0.08 ms/frame at 500 creatures together; a flag
  vocabulary would be a second source of truth for what the def already says.
- **`renderer.shadowMap.type` stays `PCFSoftShadowMap`**, the most expensive
  filter three offers, and the moon keeps `castShadow` at night. Both changes
  are cheap and both change the baseline look, so neither is taken unilaterally.
- **Accounts / cloud saves / matchmaking / a portal.** Local-first keeps the
  door open; build it when a game needs it, not to have it.
- **A CLI, codegen or a scaffolder.** "Copy the repo" IS the scaffolder — that
  is what copy-portability buys, and a generator would be a second definition
  of the folder shape, free to drift from the checked one.
- Smaller standing ones, each with its reason at its own site: the pre-0027
  swap plumbing (an ADR, not a cleanup — `reqRagdoll` is a wire message), the
  two stagger-entry behaviours (feel changes), merging the `Grip.FOOT_*` bits
  with the step windows (they answer different questions; the seam is a test
  instead), and velocity-integrated root motion (ADR 0004 — open-loop, where
  our latched anchors are self-correcting).

## Known-honest gaps

- The `grip` friction experiment was a **negative result** and is recorded as
  one in [getup.md §13](docs/getup.md): the sliding it was meant to fix did not
  exist, and the attempted fix measured worse. The channel was kept for what it
  does do; the friction application was removed.
- The content-altitude guard has a temporary off switch (`npm run guard:off` /
  `guard:on`, RULES A6), and `npm run check` names it on every run while it is
  thrown.

## What is missing that you would reasonably assume is there

- **The studio draws no particle emitters at all**, so the tool built for
  judging looks is blind to every FX in the game. PLAN's top FX item.
- **No spot shadows in the froxel volume** — a zombie does not cut a shaft out
  of a headlight beam. Named as the follow-up in
  [ADR 0084](docs/decisions/0084-the-air-is-one-volume.md).
- **No gravity gun.** `packages/body/src/abilities/grab.ts` is intact and
  dormant; nothing grants the beam.
- **No pad-friendly wheelchair mapping.** The two rims are the mouse buttons,
  which is the good half; on a pad LB is free but RB is the handbrake and both
  triggers are the pedals, so the right rim landed on Y. Rebinding works.
- **No build mode.** The studio's world tool is the only way the map is edited
  ([ADR 0076](docs/decisions/0076-the-studio-is-the-level-editor.md)).
- **No terrain LOD, no far grass tier, no trample memory, no scatter
  editor.** [docs/landscape.md §5](docs/landscape.md) lists what the
  first cut named and did not build; water is built (ADR 0105) and
  [docs/water.md §5](docs/water.md) lists what IT still owes — streams,
  waterfalls, a swim nobody has felt.
- **The pinned Rapier's heightfield shape panics**, so the ground is a
  trimesh built from the grid (`heightfieldMesh`). Not a limit anyone hits
  from content; recorded so nobody rediscovers it.

## Branches

`main` → deadaxe.com, `akuma` → akuma.deadaxe.com, both gated on `npm run green`
in CI ([docs/platform.md](docs/platform.md)). `dhin` is where this work happens
and builds nothing; it is fully merged into `main` as of today and holds nothing
`main` lacks. `akuma` is behind again — the camera work it carried came across
in the merge, so pulling `main` into it is the next thing that branch wants.
`origin/dev` still carries **9 unmerged commits from
2026-08-19** — crash damage, the kill floor's stale hint, the dev hub's stall
names, one-weapon-one-player, a GPU profiler leak, the warehouse ceiling fans —
on neither `main` nor `dhin`, and only the stream-puppet idea has re-landed
since (as [ADR 0039](docs/decisions/0039-the-puppet-leads-the-stream.md)).
Deciding what of that is still wanted is open.
