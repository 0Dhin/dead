# 0095 — A wheelchair is not a small car

**Status:** accepted, 2026-09-03 (branch `dhin`). Content:
`content/vehicles/wheelchair/` (a 73-part chrome folding chair and its own
differential drive script), `content/pawn/chair-clips.view.ts` (the push
cycle), one line in `content/world/layout.ts`, and the wheelchair branch of
`content/world/help.view.ts`. Framework, all render/input side and all
additive: a `wheelchair` posture in the client's posture registry,
`PoseClipSource.seated` with `PoseClipCtx.posture`/`turn`, three new DRIVE
actions (`pushLeft`, `pushRight`, `lean`), and `HelpContext.drivingDef`. The
goldens are byte-identical: the new hook is optional and the fixture rigs
declare no `poseClip` at all.

## Context

The kit already had a vehicle category, and it assembles CARS: sprung corners,
an Ackermann rack on one axle, a throttle. A hand-propelled wheelchair shares
none of those, and the interesting question was how far to bend the existing
machinery before writing something else.

**GTA V is the reference this category is tuned against, and here it is the
counter-example.** Its handling model has no differential drive at all, so
every wheelchair mod for it is authored as a tiny car: the front CASTERS are
made the steering axle and a throttle drives the rear pair. It works, and it
feels like a shopping trolley — because a wheelchair does not steer. It is a
differential (skid-steer) machine. Each hand drives one rear wheel; you turn
by pushing one harder than the other, or by pushing one forward while pulling
the other back, which spins the chair inside its own footprint. The casters
are steered by nothing whatsoever: they follow because their axles TRAIL
behind their kingpins.

The second fact is about the body. Hand-rim propulsion is bi-phasic — a push
phase with the hand on the rim (~30 % of the cycle) and a recovery phase with
it off — so the chair surges and coasts about once a second, and the rider's
arms are visibly the engine. The rig's answer for a seat was one STATIC
posture with every other pass switched off, which is exactly right for a truck
driver (a hand on a wheel does not move) and reads as a ghost pushing a
wheelchair.

## Decision

**The chair is content, including its script.** It does not go through the
kit's `assemble`/`driveScript`; it imports the cosmetic builders, the palette,
`parkAssembly` and `dressWheel`'s lessons, and owns its own 73-part assembly
and drive loop. The geometry IS the mechanism: free-swivelling caster forks
with 50 mm of trail, rigid axles, no rack. `CAST_TRAIL` is the entire steering
system.

**Propulsion is a STROKE, not a throttle.** A committed run of ticks with a
push window and a recovery, its cadence rising with pace (0.9 → 1.4 Hz, the
measured range), its strength set by how much recovery the arm was given.
Holding the key auto-repeats at the natural cadence; tapping in time with it
is ~13 % faster; mashing is not. A hand cannot re-grab instantly
(`ARM_RESET`), and a stroke that grabbed low on the rim cannot spin the wheel
up as far (`STROKE_REACH`) — without that second term the rhythm was invisible
in play, because rolling resistance is only 0.21 m/s² and at cruise ANY stroke
tops the chair back up.

**A hand on a rim does two different things, and they need different
authority.** PUSH is muscle and is deliberately weak, because the drive
motor's reaction torque runs into the hull and a strong one puts the chair on
its back wheels every stroke. DRAG is friction — a palm slowing a rim — and
gets real authority. Conflating them is what made the first cut steer like a
barge: a half-lock turn measured 10° in three seconds, because the inside rim
was told to slow with a twelfth of the authority to do it.

**The wheelie is a move you ask for, and a LATCH once you have it.** One tap
pops the casters up — standing still, coasting, mid-stroke, whenever — and a PD
servo balances the chair on its rear wheels until you tap again. It was a HOLD
and a hold was wrong twice over: it needed a finger down through everything
else the hands are doing, and the pop rode a stroke's first tick, so asking for
a wheelie while stopped silently did nothing. It drops itself on the two things
that end a wheelie whether you meant them or not — letting go of the chair, and
going over. Real technique, used for kerbs, and here it is also how you
get over anything the casters would stub into — which it has to actually DO,
so the push torque is lifted ×4 while the chair is up on its back wheels. That
is not a cheat: `PUSH_TORQUE` is held down by exactly one constraint, its own
reaction tipping the chair over backwards, and on a wheelie that constraint is
already spent. Measured against a step: pushed flat the chair clears 4 cm and
stops dead at 8, which is what a kerb does to a wheelchair; leaned back it
takes 12 and still refuses 18, which is what a stair does.

**The rider's arms are DERIVED, with nothing on the wire.** A new optional
`PoseClipSource.seated` lets content layer over the posture pose, and the
push cycle is a function of two facts the rig already publishes: `phase` (the
distance-driven cycle — a hand on a rim is a foot on the ground, lock it to
metres and it cannot slide) and `accel` (ADR 0081 — a wheelchair is only ever
accelerated by a hand on a rim, so positive accel IS a stroke and a hard
negative one IS a palm clamped down). The sim's stroke state machine never
crosses to the renderer and does not need to.

**A hill is a technique change, not more strength.** The stroke is 34 % push
and 66 % coast, and on a climb that coast is the whole problem — traced up a
1:7 slope, a stroke gained 0.9 m/s in 0.38 s and the next 0.7 s of free-wheeling
gave nearly all of it back. So the push FRACTION rises with the grade (to 72 %
at 1:4) and a hand rests on the rims between strokes to stop them running
backwards, which is exactly what a real user climbing does and is why the chair
is not stronger uphill, only less rested. Every pitch judgement is made against
the GROUND NORMAL rather than world up, or a hill reads as a permanent wheelie
and the anti-tip guard shoves the nose into the slope it is climbing.

**It hops, and Space means both things.** A tap is a bunny hop, a hold is the
rim clamp — the escalating pair the input layer already describes, kept inside
this vehicle because it is this chair's meaning for the bit. Out of a WHEELIE
the hop is 40 % bigger, because that is the real technique and because a trick
worth setting up for is worth more than one that is not: 32 cm flat, 80 cm and
three quarters of a second of air off the back wheels.

**In the air the stick is attitude, not drive** — left/right spins, back/forward
pitches. Pitch is GATED on the throttle having been released at some point in
the flight, and that gate is the difference between a trick and a trap: the
pitch axis IS the throttle axis and players hold the throttle, so ungated,
every hop taken while driving nose-dived and four in a row put the rider on the
tarmac. Where the pitch control is off, a weak auto-level runs instead, so a hop
taken while driving lands flat by itself.

## Consequences

- **It is the first seat in the kit with no seatbelt.** A hit hard enough
  throws the rider out, and so does putting the chair on its side — one fact
  with two consequences, declared by `SeatDef.ejectImpulse`. That rule, and the
  seat bug the wheelchair surfaced along the way (a ragdolling rider stayed
  nominally seated and got left behind, on both vehicles), are
  [ADR 0096](0096-a-ragdoll-lets-go-of-its-seat.md).
- **The category now has two shapes of vehicle**, and "driving" stopped being
  one verb: `HelpContext.drivingDef` exists so the world's control hint can
  say `push`/`turn`/`grab rims`/`wheelie` instead of `throttle`/`steer`/
  `handbrake`/`lights`.
- **Three new bits in the DRIVE input context.** The context is EXCLUSIVE, so
  the pawn's own `fire`/`aim`/`crouch` are simply not read while driving —
  which is what frees the mouse buttons and Ctrl to mean one rim each and a
  lean. A car sees them set and ignores them, which is what the engine
  carrying `Buttons` opaquely is for. The pad half is honestly worse than the
  mouse half (LB is free, RB is the handbrake, both triggers are the pedals,
  so the right rim lands on Y).
- **The chair carries its rider as ballast**, because the seat pin ghosts the
  occupant and a 17 kg shell being shoved by an invisible person cartwheels
  off a zombie's knee. An empty chair is therefore heavier than a real one,
  which is the smaller of the two lies.
- **The seat mount is measured, not derived, and by 10 cm** — see below.
- Adding a `seated` lane means content can now animate ANY seat. Nothing else
  declares one, so nothing else moved.

## Measured, and open

~~**A seated pawn's capsule is dragged above its seat mount.**~~ **FIXED**, and
the cause named here was wrong. It was not the doll's pelvis joint: it was
`deriveUpright` re-solidifying the seated capsule every tick so the floor
ejected a third-submerged 1.75 m capsule, which also made it POP whenever the
ejection changed. [ADR 0097](0097-a-seated-capsule-is-an-anchor-not-a-body.md)
has the measurements. The seat mount is its own geometry again and the 10 cm
of fudge this paragraph used to justify is deleted.

**The wheelie servo is an explicit PD at 60 Hz**, so `damping × dt` above 2
flips its sign every tick. The first gains (190/46) oscillated between
nose-down and a 70° backflip; re-derived from the effective inertia
(ω_n = √(GAIN·mass/I)) it holds the balance for 269 ticks out of 270.

**None of it has been PLAYED, and the model has never been on a screen.** The
proportions were checked headlessly (`MODEL_BLUEPRINT=wheelchair`) against
catalogue dimensions and every handling number came off a headless probe. What
a hand would find first: whether the stroke rhythm reads as a skill or as
input lag, whether the arms look like they are driving the wheels, whether a
full-lock turn at pace is a delight or a loss of control, and whether the
handrims read as handrims at all.

## Alternatives rejected

- **A `VehicleSpec` with the casters as the steering axle** — GTA's own answer,
  and the reason its wheelchairs feel like trolleys. It also cannot express
  the pivot, which is the wheelchair's one clear advantage over every other
  vehicle in the game.
- **Publishing the sim's stroke phase through a new lane.** The rider is a
  passenger on its own anim lanes and the chair's script state does not
  replicate, so it would have meant a new field on the seat record carrying the
  mount's flags. Derived from `accel` costs nothing and cannot desync, and the
  surge it keys off is 5 % at cruise — invisible either way.
- **A static `wheelchair` posture and no motion.** One line of framework
  instead of fifteen, and the wheels would turn under frozen hands.
