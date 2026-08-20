import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, qRotate, type V3 } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { ARM_LATERAL, HEAD_LY, LEG_LY } from '../../content/creatures/zombie-brain'

/**
 * Where an ARM is, derived rather than guessed: the middle of the band between
 * the leg and head cutoffs, and far enough out laterally to clear
 * `ARM_LATERAL`. Hardcoding a height is what broke these tests when the
 * planted-hunch gait dropped `HEAD_LY` from 0.55 to 0.08 — the old aim became
 * a headshot, `joint` resolved to 'neck', and four tests reported that
 * dismemberment had stopped working when only the aim had.
 */
const ARM_LY = (HEAD_LY + LEG_LY) / 2
const ARM_LX = -(ARM_LATERAL + 0.3)

/**
 * DISMEMBERMENT ([ADR 0015](../../docs/decisions/0015-a-limb-is-a-row-in-a-table.md)).
 *
 * Limbs come off, and in this kit that is a table edit rather than a mesh
 * pipeline: a drawn limb is a row in the bone table, a physical one is a row
 * in the part table, and the joint between them is an op that already existed
 * for the truck's bumper. What these tests pin is the four things that had to
 * be true for that to actually work, every one of which was wrong first:
 *
 *  · the joint really goes (the request reaches the op stream at all);
 *  · the part becomes DEBRIS — un-ghosted, so it lands instead of falling
 *    through the world forever;
 *  · the tone lane pins at 0, which is the whole render half (the rig blends a
 *    tracked bone toward its doll part by 1 − tone, so 0 draws the arm where
 *    the arm is);
 *  · and the body still HIBERNATES afterwards, or one flesh wound would cost
 *    us ADR 0009's entire saving on exactly the bodies a player shoots at.
 */

const LIMB_HP = 45 // content/creatures/zombie/entity.ts — kept in step by the first test

const setup = async (opts?: { pawnAt?: V3; zombieAt?: V3; params?: Record<string, unknown> }) => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  // The detach route, wired exactly as LocalAuthority wires it in solo: a
  // NEUTRAL entity may break its own parts. Without this the whole feature is
  // a silent no-op, which is precisely how it behaved before that clause
  // existed — so the test harness must not be more generous than the game.
  const detaches: Array<{ id: number; joint: string }> = []
  world.reconfigure({
    localClient: 1,
    onLocalDetach: (id, joint) => {
      const ent = world.entities.get(id)
      if (!ent) return
      const holder = world.effectiveHolder(ent)
      if (holder === 1 || holder === null) {
        detaches.push({ id, joint })
        seq.submit({ t: 'detach', id, joint })
      }
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', opts?.pawnAt ?? [4, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  // `detach: true` — the zombie ships with dismemberment OFF now (its
  // `LIMB_DETACH` default; a VRM humanoid bone is welded to its parent, so a
  // severed limb cannot travel and the skin aims the arm at invisible debris
  // instead). The machinery ADR 0015 describes is unchanged and still what
  // these tests pin, so they ask for it by name rather than inherit it. The
  // default's own behaviour is pinned in zombie.test.ts.
  const zombie = seq.spawn('zombie', opts?.zombieAt ?? [0, 0.95, 0], qIdent(), 0, {
    detach: true,
    ...(opts?.params ?? {}),
  })
  world.step(seq.drain())
  // ALWAYS drain: ops submitted DURING a step (the detach among them) queue on
  // the sequencer and apply on the NEXT one, which is what the app loop does
  // every tick. A bare `world.step()` here would leave the detach in the queue
  // forever and the limb attached — a harness bug that reads exactly like the
  // feature not working.
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) world.step(seq.drain())
  }
  // Let the doll settle before anybody shoots it. A body spawns with its doll
  // at the layout and snaps it onto the capsule over the first ticks; that is a
  // real transient, and shooting into it is not the case these tests are about.
  tick(30)
  return { world, seq, pawn, zombie, detaches, tick }
}

const ent = (world: SimWorld, id: number) => world.entities.get(id)!
const partPos = (world: SimWorld, id: number, part: string): V3 => {
  const t = world.bodies.get(ent(world, id).partIds.get(part)!)!.rb.translation()
  return [t.x, t.y, t.z]
}
const dollOf = (world: SimWorld, id: number) =>
  (ent(world, id).state as { doll: { tone: Record<string, number>; severed: string[]; hibernating: boolean } }).doll

/**
 * A world-space point on the zombie's capsule at (lx, ly) in ITS OWN frame —
 * `lx` in capsule radii, `ly` in capsule half-heights, which is the pair the
 * zombie's `limbAt` classifies. Recomputed per shot because a zombie turns:
 * a fixed world offset would wander across its anatomy as it faces you.
 */
const shotAt = (world: SimWorld, zombie: number, lx: number, ly: number): V3 => {
  const e = ent(world, zombie)
  const rec = world.bodies.get(e.partIds.get('body')!)!
  const t = rec.rb.translation()
  const q = rec.rb.rotation()
  const dims = (e.state as { dims: { capsuleHalf: number; capsuleRadius: number } }).dims
  const local: V3 = [lx * dims.capsuleRadius, 0, 0]
  const w = qRotate([q.x, q.y, q.z, q.w], local)
  return [t.x + w[0], t.y + ly * dims.capsuleHalf, t.z + w[2]]
}

const shoot = (
  world: SimWorld,
  seq: LocalSequencer,
  zombie: number,
  source: number,
  point: V3,
  amount: number,
): void => {
  seq.submit({
    t: 'hit',
    target: zombie,
    part: '',
    point,
    dir: [0, 0, 1],
    amount,
    impulse: 0,
    kind: 'bullet',
    source,
  })
  world.step(seq.drain())
}

describe('a limb is a row in a table', () => {
  it('takes an arm off, and the arm becomes debris that lands', async () => {
    const { world, seq, pawn, zombie, detaches, tick } = await setup()
    expect(ent(world, zombie).joints.has('shoulderL'), 'starts attached').toBe(true)

    // Two shots to the outboard third of the silhouette at arm height. The
    // point is recomputed each time because the zombie turns to face the pawn.
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, ARM_LX, ARM_LY), LIMB_HP)
    tick()
    expect(ent(world, zombie).joints.has('shoulderL'), 'the joint is gone').toBe(false)
    expect(detaches.map((d) => d.joint), 'one detach, for the arm').toEqual(['shoulderL'])
    expect(dollOf(world, zombie).severed).toContain('shoulderL')

    // …and it is an OBJECT now, not a pose. A doll's parts are ghosted — no
    // contacts, no ray hits — so a severed one that kept that regime would
    // fall through the road forever. This is the assertion that catches it.
    tick(240)
    const arm = partPos(world, zombie, 'armL')
    expect(arm[1], 'the arm fell through the world').toBeGreaterThan(-1)
    expect(arm[1], 'the arm never came off the shoulder').toBeLessThan(1.2)
  }, 60_000)

  it('pins the severed lane at 0 so the rig draws the arm where the arm is', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, ARM_LX, ARM_LY), LIMB_HP)
    tick(120)
    // Tone recovers toward 1 every tick and 1 means "the rig owns this bone",
    // so an unpinned lane would draw the arm back onto the shoulder about half
    // a second after it came off — with the real one lying in the road.
    expect(dollOf(world, zombie).tone.armL, 'the lane recovered a lost limb').toBe(0)
    // The intact arm sits at the zombie's SLACK_ARMS cap (0.55), not 1 — the
    // shamble dangles on purpose. What matters is that it is not PINNED.
    expect(dollOf(world, zombie).tone.armR, 'the OTHER arm got cut too').toBeGreaterThan(0.5)
  }, 60_000)

  it('still hibernates with a limb missing', async () => {
    // The regression that would not have announced itself: the hibernate guard
    // reads "tone fully recovered" as "nothing doll-worthy is happening", and a
    // severed lane sits at 0 forever. One lost arm would have kept the doll
    // awake for the rest of that body's life — 0.23 ms/tick each, on precisely
    // the bodies a player has been shooting at.
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, ARM_LX, ARM_LY), LIMB_HP)
    tick(60)
    // Past the LOD's sleep radius (20 m) but INSIDE the retirement band (95 m):
    // walk further and the body retires itself and there is nothing to assert.
    const pb = world.bodies.get(ent(world, pawn).partIds.get('body')!)!
    for (let t = 0; t < 400; t++) {
      pb.rb.setTranslation({ x: 40, y: 0.9, z: 0 }, true)
      tick()
    }
    expect(dollOf(world, zombie).hibernating, 'a flesh wound cost us the doll LOD').toBe(true)
  }, 60_000)

  it('never grows the arm back, and the ledger keeps what it took', async () => {
    // This test used to be about an ASYMMETRY: death was a 10 s nap and a rise
    // (RESPAWN_TICKS), so damage to the body was temporary by design while
    // damage to its limbs was not — "you cannot kill them for good, but you
    // can take them apart", the only progress a horde offered.
    //
    // The rise is gone (site/test/corpse.test.ts), so the asymmetry is too:
    // both are permanent now. What still needs pinning is the half that was
    // never about the rise — a joint that has gone stays gone for the whole of
    // that body's life, and the damage ledger behind it does not quietly
    // reset, which is what would let a limb come off twice.
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, ARM_LX, ARM_LY), LIMB_HP)
    tick()
    expect(ent(world, zombie).joints.has('shoulderL')).toBe(false)

    // Alive, one-armed, and walking around for a good while — past the 600
    // ticks that used to be a whole death-and-rise cycle.
    tick(900)
    const st = ent(world, zombie).state as { health: number; limb: Record<string, number> }
    expect(st.health, 'died on its own somehow').toBeGreaterThan(0)
    expect(ent(world, zombie).joints.has('shoulderL'), 'it grew the arm back').toBe(false)
    expect(dollOf(world, zombie).severed, 'it forgot the arm was off').toContain('shoulderL')
    expect(st.limb.shoulderL, 'the ledger forgot').toBeGreaterThanOrEqual(LIMB_HP)
  }, 60_000)

  it('decapitates on a lethal headshot, whatever the ledger says', async () => {
    // HEADSHOT_LETHAL deals only the health that was LEFT, so a zombie already
    // down to single figures would otherwise keep its head on the shot that
    // takes it off. Decapitation is the one everybody tries on purpose.
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, 0, 0), 90) // soften the body first
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, 0, 0.8), 5) // …then a small headshot
    tick()
    expect(ent(world, zombie).joints.has('neck'), 'the head stayed on').toBe(false)
    expect(dollOf(world, zombie).tone.head).toBe(0)
  }, 60_000)

  it('cuts each joint exactly once, however long you keep shooting the stump', async () => {
    // `onHit` fires per pellet and the ask is re-issued on every one of them.
    // An op per shot would be a detach storm on the wire for a joint that is
    // already gone.
    const { world, seq, pawn, zombie, detaches, tick } = await setup()
    for (let i = 0; i < 8; i++) {
      shoot(world, seq, zombie, pawn, shotAt(world, zombie, ARM_LX, ARM_LY), LIMB_HP)
      tick(5)
    }
    expect(detaches.length, 'the stump kept detaching').toBe(1)
  }, 60_000)

  it('drags a ruined leg, and a crippled one you can walk away from', async () => {
    // The other half of the ledger (ADR 0015): dismemberment reads it as a
    // threshold, mobility reads it as a gradient. A leg that has taken damage
    // drags before it comes off and never stops dragging after — which is what
    // makes shooting a leg a different decision from shooting a chest.
    const travel = async (wound: boolean): Promise<number> => {
      // Marked, and the mark is 80 m away, so it walks a straight line for the
      // whole measurement instead of wandering on rng legs.
      const { world, seq, pawn, zombie, tick } = await setup({
        pawnAt: [80, 0.9, 0],
        params: { mark: [80, 0] },
      })
      if (wound) {
        // Two shots low and to the left: LEGSHOT_MULT scales damage down, so
        // one is not enough to cross LIMB_HP.
        shoot(world, seq, zombie, pawn, shotAt(world, zombie, -0.5, -0.6), LIMB_HP)
        shoot(world, seq, zombie, pawn, shotAt(world, zombie, -0.5, -0.6), LIMB_HP)
        tick(2)
      }
      const from = partPos(world, zombie, 'body')
      tick(600)
      const to = partPos(world, zombie, 'body')
      return Math.hypot(to[0] - from[0], to[2] - from[2])
    }
    const whole = await travel(false)
    const hurt = await travel(true)
    expect(whole, 'the control never went anywhere — the mark is not working').toBeGreaterThan(5)
    // LIMP_SLOW is 0.55, so a fully ruined leg leaves 45 % of the speed —
    // measured here at 13.3 m against 5.9 m over 600 ticks, a ratio of 0.44.
    // The bounds stay loose because a shot also staggers and flinches, which
    // costs ground the multiplier knows nothing about.
    expect(hurt, 'the wound cost it nothing').toBeLessThan(whole * 0.75)
    expect(hurt, 'a crippled zombie should still be coming').toBeGreaterThan(whole * 0.2)
  }, 60_000)

  it('still hibernates while limping', async () => {
    // The severed case has its own test above; this is the OTHER way a leg
    // lane leaves 1 — the slack cap on a merely damaged leg. Same trap: a tone
    // cap that does not stand aside for the LOD's ramp costs the doll saving
    // on every body a player has winged.
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, -0.5, -0.6), 20) // hurt, not severed
    tick(60)
    const st = ent(world, zombie).state as { limb: Record<string, number> }
    expect(st.limb.hipL, 'the leg took nothing — the test proves nothing').toBeGreaterThan(0)
    const pb = world.bodies.get(ent(world, pawn).partIds.get('body')!)!
    for (let t = 0; t < 400; t++) {
      pb.rb.setTranslation({ x: 40, y: 0.9, z: 0 }, true)
      tick()
    }
    expect(dollOf(world, zombie).hibernating, 'a limp cost us the doll LOD').toBe(true)
  }, 60_000)
})
