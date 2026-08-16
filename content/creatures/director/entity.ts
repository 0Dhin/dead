import { BODY, dCos, dSin, defineEntity, qRotate, type Ctx, type V3 } from '@schizo/engine'
import { HORDE_PACE, HORDE_POP, HORDE_SECTORS, Pace, hordeBand, nominalPop, sectorKey, sectorKeyAt, sectorPop, type HordeSpawnParams } from '../kit'

/**
 * THE DIRECTOR — the horde's population and its pacing, in one bodyless
 * entity (docs/horde.md phase 2; Michael Booth, *The AI Systems of Left 4
 * Dead*, GDC 2009).
 *
 * Everything else in this repo makes a body cheaper. This decides whether the
 * body exists — the only lever that bounds a world you can walk across
 * forever, and, not incidentally, the one that makes a horde feel endless.
 * Valve's headline number is **thirty** common infected alive at once, in a
 * game nobody describes as sparse: the endlessness is spawn pressure and
 * recycling, and the population underneath it is small, bounded, and follows
 * you around.
 *
 * IT HAS NO PARTS. It is a mind, not a thing: it never collides, never draws,
 * never streams a transform. The engine is content with that — an entity is
 * its script and its state, and a zero-part one ticks and snapshots like any
 * other.
 *
 * WHY HUB-DRIVEN, which is not a detail: it reads pawn positions, and a
 * neutral script doing that would fork the instant two replicas held
 * jitter-buffered copies of a player. Hub-driven means one machine decides
 * and the decision arrives as ops everybody applies — the wisp's lane, the
 * zombie's lane, and the only lane a spawner may use. In solo nothing claims
 * it, so it runs neutral and its spawns are ordinary deterministic script
 * ops. Both paths work; neither forks.
 *
 * WHAT IT DELIBERATELY DOES NOT DO: delete anybody. A body retires ITSELF
 * once it is far from every pawn with nothing to walk toward (the zombie's
 * own onTick) — because `ctx.despawn` despawns the caller, and because "am I
 * still worth existing" is a question a creature can answer alone. The
 * director only decides how many should arrive, and where. Same split ADR
 * 0009 and ADR 0012 draw: the pack sets policy, the individual grants it.
 */

/** Placements tried per spawn before giving up for this tick. L4D's search is
 *  a fallback cascade ending in "anywhere valid" so it can never silently
 *  fail; ours simply tries again next tick, which at `spawnPeriod` 6 is a
 *  tenth of a second away. */
const SPAWN_TRIES = 6
/** Share of spawns aimed BEHIND the team's facing. Valve's number, and their
 *  reasoning is ours: you are looking forward, so behind is where a crowd can
 *  assemble without anybody watching it happen. */
const BEHIND_SHARE = 0.75
/** rad — half-width of the arc counted as "behind". */
const BEHIND_ARC = 1.7
const TWO_PI = 6.283185307179586

/** The warehouse footprint, which bootstrap also refuses to spawn inside — a
 *  body placed in a wall is a body that never walks anywhere. */
const inWarehouse = (x: number, z: number): boolean => x > -22 && x < 22 && z > -62 && z < -22

interface DirectorState {
  /** Population to maintain — a spawn param, so `?horde=N` still means what
   *  it says out loud. */
  target: number
  cd: number
  pace: Pace
  paceT: number
  intensity: number
  /** Bodies placed so far: the morph stride, so a director-fed crowd is as
   *  varied as a bootstrap-placed one. */
  made: number
}

const fr = (n: number): number => n - Math.floor(n)

/** Scratch for the per-tick pressure dedupe — module-level and cleared after
 *  use, so the hot path never allocates (docs/performance.md). */
const pressedIds = new Set<number>()
/** …and for the per-sector occupancy census. Same reason, and it is only
 *  filled on ticks that actually spawn. */
const occupied = new Map<number, number>()

export default defineEntity({
  hubDriven: true,
  parts: {},
  state: (params) => ({
    target: typeof params.target === 'number' ? params.target : HORDE_POP.target,
    cd: 0,
    pace: Pace.BUILD_UP,
    paceT: 0,
    intensity: 0,
    made: 0,
  }),

  onTick(ctx: Ctx) {
    const st = ctx.state as unknown as DirectorState
    const pop = HORDE_POP
    const pace = HORDE_PACE

    // --- The team: where they are, which way they face, and how many bodies
    // are currently ON them. The crowd question is answered by the peer index
    // (phase 1) rather than by measuring every zombie in the world — the
    // director asks it once per pawn, not once per creature.
    // EVERY PAWN IS ITS OWN ANCHOR. An earlier version averaged them into a
    // centroid and spawned around that, which is correct for one player and
    // quietly broken for two: with the team 110 m apart, the ring of spawn
    // spots straddles the empty ground BETWEEN them, so the bodies land where
    // nobody is, fall outside the per-pawn census that decides whether more
    // are wanted, and the director spawns forever into a gap. Placing around
    // a chosen pawn also makes the census agree by construction — `spawnMax`
    // (78 m) sits inside the band (95 m at the shipped size), so a body is
    // always counted by the pawn it was sent to.
    const pawns = ctx.entityIds('pawn')
    const px: number[] = []
    const pz: number[] = []
    const pfx: number[] = []
    const pfz: number[] = []
    let pressed = 0
    for (const id of pawns) {
      const cap = ctx.body({ entityId: id, part: 'body' })
      if (!cap) continue
      const p = cap.position()
      px.push(p[0])
      pz.push(p[2])
      // Facing: the nose is -Z in the body frame, as everywhere in this kit.
      const f = qRotate(cap.rotation(), [0, 0, -1])
      const fl = Math.sqrt(f[0] * f[0] + f[2] * f[2])
      pfx.push(fl > 1e-6 ? f[0] / fl : 0)
      pfz.push(fl > 1e-6 ? f[2] / fl : 1)
      // Deduplicated per pawn: L4D tracks the MAX across the team, and the
      // nearest thing to that here is not letting one zombie standing between
      // two players count twice.
      for (const peer of ctx.peers(p, pace.engageDist)) {
        if (!pawns.includes(peer.entityId) && !pressedIds.has(peer.entityId)) {
          pressedIds.add(peer.entityId)
          pressed++
        }
      }
    }
    pressedIds.clear()
    if (px.length === 0) return // nobody to direct anything at

    // THE FLOW FIELD'S GOALS (ADR 0013): the team, refreshed every tick —
    // cheap, since the field itself rebuilds on its own budgeted schedule.
    // The director owns this for the same reason it owns spawning: it is the
    // one script that already reads every pawn, on the one machine that runs
    // it, so no other entity needs to.
    const goals: V3[] = []
    for (let i = 0; i < px.length; i++) goals.push([px[i]!, 0, pz[i]!])
    ctx.setFlowGoals(goals)

    // --- INTENSITY. Rises with the crowd on you, and does NOT decay while
    // anything is still engaging — that is what makes a long fight read as
    // long instead of quietly relaxing underneath you (see HordePace for why
    // this reads pressure where L4D reads damage).
    st.intensity += pressed * pace.perPressed
    if (pressed === 0) st.intensity -= pace.decay
    if (st.intensity < 0) st.intensity = 0
    if (st.intensity > 1) st.intensity = 1

    // --- THE FOUR STATES. Frequency only: nothing here touches what a zombie
    // IS, only how many of them the world is currently sending.
    // Only the states that read a clock keep one — BUILD_UP waits on
    // intensity, not on time, and an ever-growing counter in serialized state
    // is a number that eventually stops being a number.
    if (st.pace !== Pace.BUILD_UP) st.paceT++
    switch (st.pace) {
      case Pace.BUILD_UP:
        if (st.intensity >= pace.peakAt) {
          st.pace = Pace.SUSTAIN
          st.paceT = 0
        }
        break
      case Pace.SUSTAIN:
        if (st.paceT >= pace.sustainTicks) {
          st.pace = Pace.PEAK_FADE
          st.paceT = 0
        }
        break
      case Pace.PEAK_FADE:
        // The gate that makes the valley real: population is already minimal
        // here, but the relax CLOCK does not start until the team is actually
        // out of trouble. Without it a long fight eats the whole breather.
        if (st.intensity <= pace.relaxAt) {
          st.pace = Pace.RELAX
          st.paceT = 0
        }
        break
      case Pace.RELAX:
        if (st.paceT >= pace.relaxTicks) {
          st.pace = Pace.BUILD_UP
          st.paceT = 0
        }
        break
    }

    // --- POPULATION. Relaxing keeps a FLOOR rather than emptying the map:
    // calm should read as a valley, never as an abandoned world.
    // The band is the retirement distance: everything the director counts is
    // something a body would not retire from, so the two rules cannot fight
    // (a narrower band would spawn replacements for bodies still alive at its
    // edge, and the population would climb forever).
    const band = hordeBand(st.target, pop)
    const band2 = band * band
    const pressing = st.pace === Pace.BUILD_UP || st.pace === Pace.SUSTAIN
    if (st.cd > 0) {
      st.cd--
      return
    }
    // Charge the cooldown HERE, not after the census below. Every early
    // return past this point — "enough alive", "nowhere to put one" — used to
    // skip it, leaving `cd` at zero so the census ran every tick instead of
    // every sixth. It is the healthy case, so it was the common one.
    st.cd = pop.spawnPeriod
    // THE HARD CAP FIRST — L4D's `z_common_limit`, which is a ceiling on
    // bodies ALIVE, not on bodies near you. Without it the two halves of the
    // population flow race: driving across the map fills the band ahead while
    // the bodies behind are still walking to their marks and have not retired
    // yet, so the total climbs. Measured in the `driving` bench scene: 270
    // alive against a target of 200, sustained. The band census below decides
    // whether MORE are wanted; this decides whether any may exist at all.
    if (ctx.entityIds('zombie').length >= st.target) return

    // HOW MANY THIS GROUND HOLDS (kit.ts `nominalPop`) — the ledger's primary
    // term, and `target` is now a CEILING rather than a quota. Standing
    // somewhere thin means the world maintains fewer bodies around you, and
    // that is the whole difference between a horde and a spawn ring.
    //
    // Why this rather than the per-spot sector gate alone, which was the first
    // shape and does NOT work on its own: bodies walk toward you. Within a
    // minute of spawning they have left their birth sectors and piled up near
    // the pawn, the ring sectors read empty again, and the gate happily refills
    // them — so on thin ground the population climbed straight back to
    // `target`. Occupancy is measured where bodies ARE (it has to be: a script
    // cannot read another entity's state, so nobody can be asked where they
    // were born), and the fix is to bound the TOTAL by the ground rather than
    // to chase each body's provenance.
    //
    // MAX over pawns, not the union of their bands: for one player it is
    // exact, and for a split team it under-counts the ground two separated
    // bands cover, which errs toward fewer bodies — the safe direction for a
    // tick budget. The census below counts a body in ANY pawn's band, so the
    // two are consistent about who is in play.
    let ground = 0
    for (let i = 0; i < px.length; i++) {
      const n = nominalPop(px[i]!, pz[i]!, band)
      if (n > ground) ground = n
    }
    const want = Math.min(Math.round(st.target * (pressing ? 1 : pop.relaxFloor)), ground)

    // THE ACTIVE SET, and this is the correction that makes the whole thing
    // work: count only bodies inside the band around the TEAM, never the
    // world's total. A count of the world says "two hundred alive, nothing to
    // do" while all two hundred stand half a kilometre behind you — measured
    // exactly that, live, before this line existed. L4D calls the same idea
    // the Active Area Set: population is created and destroyed as the band
    // moves, and what is outside it is not population, it is scenery waiting
    // to retire.
    // Only ever asks a yes/no question — "are there enough" — so it stops
    // counting the moment the answer is yes, which is nearly every tick once
    // the population is healthy. Full scans then happen only when something
    // has actually gone missing.
    let alive = 0
    for (const id of ctx.entityIds('zombie')) {
      if (alive >= want) return
      const cap = ctx.body({ entityId: id, part: 'body' })
      if (!cap) continue
      const q = cap.position()
      for (let i = 0; i < px.length; i++) {
        const dx = q[0] - px[i]!
        const dz = q[2] - pz[i]!
        if (dx * dx + dz * dz <= band2) {
          alive++
          break
        }
      }
    }
    if (alive >= want) return

    // THE POPULATION LEDGER (kit.ts `sectorPop`): we are going to spawn, so
    // now — and only now — find out how the living are spread over the ground.
    // A sector that already holds its share gets no more, which is what makes
    // the crowd a property of PLACE instead of a ring that follows you.
    //
    // A second full pass over the same ids, deliberately: the census above
    // stops early in the healthy case ("enough alive, nothing to do"), which is
    // nearly every tick, and paying for occupancy there would move this cost
    // onto the ticks that were free. Here we have already established the
    // population is short, so the walk was happening anyway.
    //
    // Nothing is stored between ticks. Occupancy is re-derived from live
    // positions every time, so a body that retires frees its slot with no
    // event, no bookkeeping and nothing to leak — see the HordeSectors note.
    occupied.clear()
    for (const id of ctx.entityIds('zombie')) {
      const cap = ctx.body({ entityId: id, part: 'body' })
      if (!cap) continue
      const q = cap.position()
      const k = sectorKeyAt(q[0], q[2])
      occupied.set(k, (occupied.get(k) ?? 0) + 1)
    }

    const budget = Math.min(pop.spawnBurst, want - alive)
    for (let i = 0; i < budget; i++) {
      // Round-robin the team so a split party is fed evenly rather than
      // whoever happens to be first in the entity map.
      const a = st.made % px.length
      const spot = findSpot(ctx, pawns, px[a]!, pz[a]!, pfx[a]!, pfz[a]!)
      if (spot === null) break
      // Book the slot immediately: a burst places two bodies in one tick and
      // the second must see the first, or a sector with one place left takes
      // both of them.
      const k = sectorKeyAt(spot[0], spot[2])
      occupied.set(k, (occupied.get(k) ?? 0) + 1)
      // Bootstrap's morph strides, continued: irrational fractions of the
      // running count, so a director-fed crowd never falls into a pattern and
      // no two neighbours match.
      const n = st.made++
      const height = 0.9 + 0.22 * fr(n * 0.618033988749895)
      const girth = 0.9 + 0.32 * fr(n * 0.754877666246693)
      const arm = 1 + 0.14 * fr(n * 0.569840290998053)
      // A MOB ARRIVES KNOWING ROUGHLY WHERE YOU ARE — the difference between
      // a horde and ambience, and it does not come free from spawning near
      // somebody. Our zombies see 12 m (`SENSE_RANGE`); the spawn band is
      // 52-78 m. Watched live: a crowd placed correctly around a player just
      // MILLED, because nothing told it anything, and forty seconds later the
      // nearest was still 35 m out wandering. L4D spawns a mob and points it
      // at the survivors; the `mark` param is that instruction, and it rides
      // the spawn op like the morph does, so it costs no new capability and
      // no reading of anybody else's state. They walk in, then acquire you
      // themselves at sight range — arriving as a wave rather than a queue.
      const params: HordeSpawnParams = {
        morph: { height, girth, arm: { len: arm } },
        mark: [px[a]!, pz[a]!],
        band: st.target,
      }
      ctx.spawn('zombie', { pos: [spot[0], BODY.capsuleHalf * height + 0.05, spot[2]], params })
    }
  },
})

/**
 * Somewhere to put a body: far enough that nobody sees it arrive, near enough
 * that it matters, mostly behind, never inside the warehouse, never closer
 * than `spawnMin` to ANY pawn — that last clause is why this re-checks every
 * pawn rather than trusting the anchor it aimed from — and, now, only on
 * ground that has room for another one.
 *
 * L4D's spawn search is a FALLBACK CASCADE, ending in "anywhere valid", so it
 * can never silently fail; ours is two passes over the same shape. The strict
 * pass additionally requires the flow field to REACH the spot, which is a much
 * better "is this walkable ground" test than the hardcoded warehouse box — but
 * that field is built lazily around the players and is legitimately empty for
 * the first ticks of a world and beyond `FLOW_RANGE`. A hard gate on a
 * structure that starts empty is a horde that never arrives, so the second
 * pass drops it.
 *
 * The one gate that is NEVER relaxed is the sector's capacity: that is the
 * feature. A band whose every sector is full simply gets no more bodies, which
 * is the correct answer and is how quiet ground stays quiet.
 */
function findSpot(ctx: Ctx, pawns: readonly number[], ax: number, az: number, fx: number, fz: number): V3 | null {
  const pop = HORDE_POP
  for (let t = 0; t < SPAWN_TRIES * 2; t++) {
    const strict = t < SPAWN_TRIES
    // Behind-biased. Built by ROTATING the backward vector rather than taking
    // an angle off it: `atan2` is banned in sim code (D1) and unnecessary
    // here — a rotation by a jittered angle says the same thing in dCos/dSin,
    // which are the deterministic pair.
    let dx: number
    let dz: number
    if (ctx.rng() < BEHIND_SHARE) {
      const j = (ctx.rng() * 2 - 1) * BEHIND_ARC
      const c = dCos(j)
      const s = dSin(j)
      dx = -fx * c + fz * s
      dz = -fx * s - fz * c
    } else {
      // The rest go anywhere, so the horde never becomes a thing you can
      // outrun by walking backwards.
      const a = ctx.rng() * TWO_PI
      dx = dCos(a)
      dz = dSin(a)
    }
    const r = pop.spawnMin + ctx.rng() * (pop.spawnMax - pop.spawnMin)
    const x = ax + dx * r
    const z = az + dz * r
    if (inWarehouse(x, z)) continue
    // Does this ground have room? Floor (not truncation) so the grid stays
    // continuous across the origin, and inline rather than through
    // `sectorAt` so the search allocates nothing.
    const sx = Math.floor(x / HORDE_SECTORS.size)
    const sz = Math.floor(z / HORDE_SECTORS.size)
    if ((occupied.get(sectorKey(sx, sz)) ?? 0) >= sectorPop(sx, sz)) continue
    if (strict && !ctx.flowReaches([x, 0, z])) continue
    let ok = true
    for (const id of pawns) {
      const cap = ctx.body({ entityId: id, part: 'body' })
      if (!cap) continue
      const p = cap.position()
      const ddx = x - p[0]
      const ddz = z - p[2]
      if (ddx * ddx + ddz * ddz < pop.spawnMin * pop.spawnMin) {
        ok = false
        break
      }
    }
    if (ok) return [x, 0, z]
  }
  return null
}
