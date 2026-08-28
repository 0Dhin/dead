# 0069 — A bullet finds the part it hit

**Status:** accepted, 2026-08-27
**Where:** `selectStruckPart`/`partZone`/`partJoint` (`body/src/struck.ts`),
`dollImpact(…, struckPart)` + the suppression accumulator + `DOWN_KICK` +
`suppressedStumble`/`hitStagger` — the one stagger shelf both hit paths
share (`body/src/doll.ts`) — and the paths themselves
(`body/src/damage.ts`, `content/creatures/zombie-brain.ts`).
**Pinned by:** `site/test/struck-part.test.ts` (the probe harness: arm
reaction, geometric headshot + band demotion, suppression shelf, down-body
jolt). **Re-baselined** (deliberate, G2's spirit): the head-hit probes in
`packages/body/test/doll.test.ts` and `site/test/zombie.test.ts`, and every
aim in `site/test/{corpse,dismember}.test.ts` — all now aim at PARTS, because
the harness must say which flesh it means.

## The problem

The reaction machinery was already per-part — impulse on the struck doll
part, regional tone dips, the wound clutch, the leg buckle, the zombie's limb
ledger — but the part itself was INFERRED from a rectangle map of the capsule
surface (`impactPart`): height bands for zones, "lateral offset = arm". That
map assumes a T-pose. An arm raised across the chest registered as chest, a
"headshot" was the whole capsule width at head height, and every walking pose
scrambled it. The acting was per-part; the address was frequently wrong.

## The decision

**After the capsule confirms the hit, ask the doll.** The bullet segment is
tested against the victim's thirteen posed doll parts (each a capsule around
its long axis, built from the same `dollParts` table the physics uses), in
the victim's own onHit — deterministic, event-driven, thirteen closed-form
tests per landed hit, and the doll parts stay OUT of the raycast broadphase
(the capsule remains the one broad target and the forgiving hitbox).

Three rules the geometry alone did not give, each found by measurement:

1. **Depth decides limb vs core.** The capsule model runs limbs a little
   fat, so a belly-height mid-line shot GRAZES the inner thigh of a
   mid-stride leg — and a pure first-along-the-ray rule awarded it the limb
   (measured: the corpse suite's walking zombie severed a hip on every
   center-mass kill). A limb the ray crosses SOLIDLY (inside 0.8× radius)
   wins when struck first — the raised forearm, the side-on arm; an edge
   graze effectively never beats core mass behind it.
2. **The pelvis covers but the torso answers.** Without the pelvis a belly
   shot found only inner thighs; with it, its name leaked to consumers built
   on `impactPart`'s vocabulary — and it is the doll's LOCKED root, so a
   kick on it is a no-op (measured: the corpse-shot probe moved 0.00004 m).
3. **The head band demotes on a miss.** When the ray crosses no part, zone
   falls back to the height band — except the head band, which demotes to
   chest: the head is the precision contract, and only geometry may award
   it. Headshots are honestly harder now (the head box + a 1.2× grace pad,
   not the full capsule width).

On top of the honest address, two reaction behaviors:

- **Suppression.** Hits stack in an accumulator (event-time linear decay —
  no per-tick cost; a lone hit computes to exactly 1, so the tuned dip
  tables are byte-identical for single shots). Stacks deepen the dips, and
  past a shelf the body STUMBLES — impulse honesty holds per round (bullets
  flinch, melee staggers), but three rifle rounds inside a second are
  cumulative momentum and earn the middle shelf.
- **A down body's hit is a localized jolt.** Bullet-class impulses skip the
  whole-corpse capsule shove (it read as a re-tumble) and the struck part's
  kick amplifies instead (`DOWN_KICK` 2 — at 1.5 the joints ate it to a
  sub-visible ~1.05 m/s; 2 lands ~1.4). Gated on `ragTicks > 0`: never the
  killing tick itself, where extra energy on a fresh low-tone corpse is the
  launch pathology ADR 0033 measured. Shove-class impulses (the stagger
  shelf up: melee, charges, trucks) still bowl the body — pinned contract.

## What the honest address surfaced

**A corpse with a severed limb deliberately never freezes**
(`zombie-brain`'s freeze gates on `severed.length === 0`, because the frozen
tier switches off the doll driver that keeps debris colliding). The old
band aims severed rarely; honest selection + the corpse suite's
`detach: true` made it constant, which is why those tests re-baselined to
part-true aims rather than the gate moving. Shipped zombies keep
`LIMB_DETACH` off, so live gameplay is unaffected — but whoever flips
detach on should know severed corpses stay in the solver until they retire.

## Consequences

- Every existing reaction now targets the true limb; the zombie's ledger
  (and dismemberment, where enabled) is keyed by what the bullet crossed.
- Costs stay event-driven: nothing per-frame, nothing on the wire, no
  broadphase change. Selection math is det-domain (dots, clamps, no rng).
- The visual bound is ADR 0065's: players aim at the drawn body, the doll
  tracks the prim rig — a stylized VRM diverges by up to ~30 cm at the
  chest, so part-honesty is as good as that registration.
- **Unwatched on real hardware**, per the standing rule — the probe numbers
  are measurements, not looks.
