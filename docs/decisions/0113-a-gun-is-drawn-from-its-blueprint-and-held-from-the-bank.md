# 0113 — A gun is drawn from its blueprint, and held from the bank

**Status:** accepted, 2026-09-05 (branch `dhin`). Engine: the `profile` prim
kind (`PrimGeom`, `profile()`, `geomHalfExtents`/`geomBoundRadius`), a box
collider for it (`colliderDescFor`), `WieldSpec.hand`/`supportHand`
(`GripPose`). Client: `makeProfileGeometry` and the per-outline pool key
(`pools.ts`), `PoseClipCtx.aim`/`mount`/`point`, the weapon's finger poses in
`wieldArm`, `AIM_TORSO_PITCH_DOWN`, and the neck's rest target before the
pose-clip seam (`rig.ts`). Studio and debug: the prim switches in the bench,
the world stage, the blueprint tool, `phys-debug`. Content: the rifle and the
deagle rebuilt (`content/weapons/*/view.ts`), the deagle's isoceles and every
gun's hands (`entity.ts`), the carry's authored torso and the draw beat
(`content/pawn/gait-clips.view.ts`, `gun-clips.view.ts`). **A CONTENT re-stamp
was needed.** Pinned by `packages/client/test/profile-prim.test.ts`,
`site/test/wield-body.test.ts`, the reworked stand-down tests in
`pawn-gait.test.ts`, and the untouched budgets of `gun-mount.test.ts` and
`pistol-hold.test.ts`. **A deliberate feel change under G2: goldens
re-baselined** (the neck's rest moves every standing pose by a fraction).

## The ask

*"Improve our gun weapon animations — see if we can learn from the anim clips.
Improve the models of our guns: better geometry, or base them on real gun
blueprints. We want our weapons to be complete and feel amazing to use and
look amazing in every aspect, including how our character is holding the gun
and is animated with it."*

## The models — outlines, not boxes

The rifle was seventeen boxes and cylinders, the deagle sixteen, and both
were the right size and no gun anybody had seen. A silhouette is made of
outlines and a box has one outline: a straight stock, a raked box for a
magazine, a bolt handle on a rifle that fires ten rounds a second.

**A new prim kind: `profile`** — a 2-D outline extruded to a thickness,
render only. The plane is named by the axis it is extruded along, so a side
profile is stated in (z, y) — muzzle-ward negative z first, height second —
exactly the way a blueprint's side elevation reads. `ExtrudeGeometry` builds
it at true size (the instance scale is 1, like a capsule's); the sim boxes it
by its bounds for collision, which is the proxy every drawn part already rode.
One pool per distinct outline: a weapon's parts are a handful of small pools,
against a horde of boxes.

**The rifle is an AKM**, which is what a wooden full-auto 30-round rifle is:
880 mm overall, a 415 mm barrel, a 190 mm stamped receiver with a rounded
dust cover, the gas tube over the front half of the barrel, the front sight
right at the muzzle between its ears, the tangent rear sight forward on the
receiver, the slant brake, a cleaning rod under the barrel, a charging handle
that reciprocates on the right. The outlines: a stock whose lower line drops
to its toe, a bakelite grip raking back under the receiver's tail, a bakelite
magazine that curves forward, a trigger guard that is a loop. All of it laid
out against the numbers the hold already pins — muzzle −0.47, grip +0.14,
support −0.02, butt +0.42, the sight line at ~0.095.

**The deagle is a Mark XIX**, drawn to 269 × 150 mm proportions at a game's
0.30: the flat top rib the whole length of the slide, the stepped chin under
its nose where the short dust cover ends, the squared trigger guard with its
forward hook, the tall straight-backed grip, the hammer spur, the safety
levers on the slide's flanks. The `slide` bone keeps a pivot on the barrel
axis, because `pistol-hold.test.ts` reads the barrel line as barrel − slide —
stated about the origin it measured 22 cm of eye off the barrel before the
pivot moved.

Rejected: an authored GLB per gun. The combat pistol has one and the seam
works, but there are no assets to draw on here, and a prim build in a
cel-shaded world of prim bodies is the house style — what it lacked was
outlines, not polygons.

## The hold — what the bank says

The bank has six pistol clips and no rifle: `pistolIdleLoop`, `pistolShoot`,
`pistolReload`, `pistolAimNeutral`/`Up`/`Down`. Retargeted into rig space
(`applyClipToRig` on the survey table, the arm chain FK'd off the pawn's own
bones):

| | firing elbow | support elbow | hands, from the chest pivot |
|---|---|---|---|
| `pistolAimNeutral` | **24°** — near straight | 54° | 0.44–0.55 m out, +0.06 up, left of centre |
| ours, before | 87° | 72° | 0.41 m out, +0.24 up, on the sternum |
| `pistolAimDown` (hands −0.2 m) | 27° | 42° | chest folded **23°** forward |
| `pistolAimUp` (hands +0.5 m) | 11° | 35° | chest leaned 8° back |

Two things were taken and one was not.

**The arms extend.** The authored isoceles holds the pistol at arm's length;
ours folded both elbows near 90° and read as a compressed ready. `AIM_EXTEND`
went 0.53 → 0.56 (the firing elbow now ~75°, inside the hold test's 0.95
reach ceiling), and the asymmetry — the clip's support arm bends more because
the hands sit nearer the support shoulder — comes from moving the OFF hand
back along the grip (`support` z 0.105 → 0.125) rather than the gun left.
Moving the gun left was tried and costs the sight line: 4 cm of lateral
offset is 4 cm of eye off the barrel, and the looking-up stance was already
at its 10 cm budget.

**The torso leans INTO a downward aim.** The aim-down clip folds the chest
23° for 25° of aim where the aim-up clip leans back 8° for 45°. The stance
overlay's pitch is asymmetric now (`AIM_TORSO_PITCH_DOWN` 0.42 against 0.2
up); the rifle's sight budgets held through it because the seat rides the
same chest the eye does.

**The hands are the weapon's.** Both guns' fingers were the rig's one
`HAND_PISTOL`. `WieldSpec.hand`/`supportHand` name the curl per grip: the
rifle's support hand wraps the magwell with all four fingers and the thumb
closed; a pistol's cups the firing hand with the thumb laid forward.

Not taken: the clip's gun-at-chest-height with the head turned 16° onto it.
Ours holds the barrel under the eye by budget, and a stylised character with
two dot eyes reads "aiming" off the gun being in front of the face.

## The carry — the walk keeps its stride

The pawn's gait and idle clips stood down for `wield` alone, and drew every
armed walk as the bare generator. The stand-down was measured against the
AIMED suites — a stride's worth of chest carried the eye 0.086 m off the
rifle's sights — and it is right there: an aimed weapon is seated in the
chest frame, so an authored torso swings it. A CARRIED weapon is pinned in
the yaw frame and does not move when the chest does; the arm reaches wherever
the chest went. So `PoseClipCtx` carries the rig's `aim`, `mount` and `point`
eases, and the clips stand down for the weapon being UP — banded off by 0.7
of the raise, before the first frame the sight budget is measured on. The
ARMS never come from a clip while a weapon is held at all: the idle posture's
folded free arm beside a drawn pistol is a body forgetting what it holds.

**And the draw has a body.** The weapon sweeps from where it lay to the carry
and the arm followed it; nothing else did. On the rig's own wield ease —
`sin(π·wield)`, a beat at the draw and again at the stow, zero with the gun
up — the chest turns 8° to the holster side and the head glances down and
right at it.

## The neck — a clip-only bone must have an owner

Turning the carry's clips on found it. The walk clip writes the neck; nothing
procedural does; the write-out eases only the bones present in the target
bag. When the clips stood down at the aim the neck FROZE at the stride's last
frame — 6.7° held through the whole rifle hold, the eye 2 cm off the sight
line, `gun-mount.test.ts` red at 0.091 against 0.08. The same latent defect
had been there in every unarmed stop: a body standing after a walk kept the
walk's neck until the next clip touched it. The rig gives the neck a rest
target before the pose-clip seam now, so a clip blends it away and a clip's
absence brings it home. Every golden moved by that fraction.

## Not verified

Looked at as stills on real hardware: the two models on the bench and in
both hold scenarios (`rifle hold` t 98 / 103 / 108 / 170 / 215 / 228 / 250,
`deagle hold` t 170 / 250 from both front quarters), the extended isoceles
and the support cup, the head's glance at the holster mid-draw, the armed
walk's stride under the carried rifle. Not played: the draw beat is three
stills, not a motion, and no one has felt the walk. Owed a look: the beat at
speed, the bakelite magazine's colour under the day cycle, and whether the
AKM's slant brake and front sight read at the distance the game plays at.

One trap for the next person, because it cost an hour here: a vite dev
server left over from a `git stash` bisect served a STALE transform of
`rig.ts` beside a current `foot-ik.ts`, and the mix put NaN in every bone
from the first landing — the anim tool drew sky and nothing else, with the
bench fine and the console silent. Goldens run in node and cannot see it;
check the served source before trusting an empty frame.
