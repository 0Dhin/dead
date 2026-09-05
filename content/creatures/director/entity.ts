import { BODY, dCos, dSin, defineEntity, qRotate, type Ctx, type V3 } from '@schizo/engine'
import { HORDE_PACE, HORDE_POP, HORDE_SECTORS, Pace, sectorKey, sectorKeyAt, sectorPop, type HordeSpawnParams } from '../kit'
import { WAVE_PAUSE_TICKS, WAVE_START, WAVE_VARIANTS, buildWaveQueue, drainDeaths } from '../waves'
import { isCorpse } from '../corpse'
import { peekBuff } from '../powerups'
import { GOLDEN_FRAC } from '../zombie-brain'

/**
 * THE DIRECTOR — the horde's population and its pacing, in one bodyless
 * entity (docs/horde.md phase 2; Michael Booth, *The AI Systems of Left 4
 * Dead*, GDC 2009), now dressed as COD Zombies ROUNDS.
 *
 * Everything else in this repo makes a body cheaper. This decides whether the
 * body exists — the only lever that bounds a world you can walk across
 * forever, and, not incidentally, the one that makes a horde feel endless.
 *
 * THE WAVE SHAPE, and why it replaced the standing top-up: a maintained
 * population has no on-ramp and no off-ramp — the first ten seconds are the
 * full intensity of minute ten. Waves are the classic fix: a discrete round
 * with a quota, a clear, and a breather. The L4D pacing machinery below is
 * KEPT — it still reads pressure and still decides how FAST spawns arrive —
 * but how MANY arrive is now the wave's quota, not the maintenance target.
 *
 * IT HAS NO PARTS. It is a mind, not a thing: it never collides, never draws,
 * never streams a transform. The engine is content with that — an entity is
 * its script and its state, and a zero-part one ticks and snapshots like any
 * other.
 *
 * WHY HUB-DRIVEN, which is not a detail: it reads pawn positions, and a
 * neutral script doing that would fork the instant two replicas held
 * jitter-buffered copies of a player. Hub-driven means one machine decides
 * and the decision arrives as ops everybody applies — the zombie's lane, the
 * powerup's lane, and the only lane a spawner may use. In solo nothing claims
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

/**
 * A world-space box no body may be spawned inside: `[minX, maxX, minZ, maxZ]`.
 *
 * Declared locally rather than imported, and that is the point of the whole
 * shape. This folder contains an `entity.ts`, so it is a COPY-PORTABLE UNIT
 * (P1) — it may not reach into `content/world/` to find out where the
 * warehouse is, and a four-number tuple is not an abstraction worth a shared
 * module anyway.
 *
 * It used to reach for the answer the only other way available: two AABBs
 * written out by hand, under a comment that said "these literals are
 * duplicated from world.ts + the entity plans on purpose". True at the time —
 * there was nothing to be handed. Now there is. `content/world/layout.ts`
 * derives them from the placements themselves and the world hands them to
 * whichever mode owns the population, which passes them here as a spawn param
 * (`content/modes/survival.ts`). Params are replicated with the op, so every
 * replica's director refuses exactly the same ground.
 *
 * Car park and workshop are deliberately NOT among them: they are open, and a
 * body in a bay or on the shop floor is wanted (ADR 0020).
 */
type Shell = [number, number, number, number]

/** Read defensively: this arrives as untyped JSON on a spawn op, and a world
 *  that passes nothing simply has no closed shells. */
const shellsOf = (v: unknown): Shell[] =>
  Array.isArray(v) ? (v.filter((b) => Array.isArray(b) && b.length === 4) as Shell[]) : []

const inClosedShell = (shells: readonly Shell[], x: number, z: number): boolean => {
  for (const s of shells) if (x > s[0] && x < s[1] && z > s[2] && z < s[3]) return true
  return false
}

interface DirectorState {
  /** Population ceiling — a spawn param, so `?horde=N` still means what it
   *  says out loud. In wave mode it is a SAFETY cap, not a quota: the wave's
   *  own quota is `waveTarget`, and this only stops the total alive from
   *  climbing past the tick budget on a wave bigger than it. */
  target: number
  /** The map's closed shells, handed over at spawn (see `inClosedShell`).
   *  State rather than a module constant because it is a property of the
   *  WORLD this director was spawned into, and `ctx.worldKey` exists for
   *  exactly the class of fact that must not become a module global. */
  shells: Shell[]
  cd: number
  pace: Pace
  paceT: number
  intensity: number
  /** Bodies placed so far: the morph stride, so a director-fed crowd is as
   *  varied as a bootstrap-placed one. */
  made: number
  /** Current wave number (the wave SPAWNING or in flight). Bumped the instant
   *  a wave clears, so during the pause it already names the incoming wave —
   *  the COD "ROUND 3" card that appears while the map is still empty. */
  wave: number
  /** Bodies this wave will place in total. READ by the HUD — it is the
   *  denominator of the round-progress readout, and the reason this is state
   *  rather than a local: the drawing happens on a machine that cannot call
   *  `waveSize()` for the wave the Director thinks it is on. */
  waveTarget: number
  /** Bodies of this wave standing right now. The clear condition's own term is
   *  a local (it must be this tick's, measured after the drain); this copy is
   *  for the readout. */
  waveAlive: number
  /** Deaths banked THIS wave — the numerator beside `waveTarget`. Reset when
   *  the next queue is built, not at the clear, so the round card can show a
   *  finished wave's final tally through the whole breather. */
  waveKills: number
  /** Remaining bodies of this wave to place, as variant indices round-robined
   *  at wave start. Empty queue + zero alive = the wave is over. */
  spawnQueue: number[]
  /** Ticks of breather left before the next wave's first body. 0 = fighting. */
  pauseCd: number
  /** Score: Σ variant.points over every REPORTED death (waves.ts). */
  points: number
  /** Active drop: 0 none, else the kind in powerups.ts. HUD-only copy. */
  buff: number
  /** Ticks left on that drop. 0 when `buff` is 0. */
  buffLeft: number
}

/** The golden fraction — a morph stride that never repeats, so neighbours in
 *  a spawned crowd never match. One definition; `zombie-brain.ts` exports it
 *  rather than each caller carrying the literal. */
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
  state: (params) => {
    const { queue, total } = buildWaveQueue(WAVE_START)
    return {
      target: typeof params.target === 'number' ? params.target : HORDE_POP.target,
      shells: shellsOf(params.shells),
      cd: 0,
      pace: Pace.BUILD_UP,
      paceT: 0,
      intensity: 0,
      made: 0,
      wave: WAVE_START,
      waveTarget: total,
      waveAlive: 0,
      waveKills: 0,
      spawnQueue: queue,
      pauseCd: 0,
      points: 0,
      buff: 0,
      buffLeft: 0,
    }
  },

  onTick(ctx: Ctx) {
    const st = ctx.state as unknown as DirectorState
    const pop = HORDE_POP
    const pace = HORDE_PACE
    // HUD copy of the world-keyed drop. The buff itself lives in powerups.ts
    // (zombies read it on the owner); this is just so the notice strip can
    // name it. Copied every tick, including the breather, or the timer freezes.
    const buff = peekBuff(ctx)
    st.buff = buff?.kind ?? 0
    st.buffLeft = buff ? Math.max(0, buff.until - ctx.tick) : 0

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

    // --- THE WAVE LEDGER. Deaths are REPORTED by the creature that died
    // (waves.ts `reportDeath`), and drained here. What this replaced was an
    // inference from `ctx.entityIds(def).length` falling between ticks, which
    // could not tell a kill from a body walking off the edge of the band — and
    // six things remove a wave body, of which two are deaths. A pawn firing
    // zero shots reached wave 9 with 2,310 points. The whole argument, and the
    // measurement, are in waves.ts.
    //
    // ALIVE is still a census, and correctly so: the clear condition asks "is
    // the map empty", which is a question about bodies present, not about how
    // they left. A straggler that walks away therefore still clears the wave —
    // surviving a round advances it, killing pays for it.
    const banked = drainDeaths(ctx)
    st.waveKills += banked.kills
    st.points += banked.points
    // …and a CORPSE is not one of the living. The census counts entities,
    // which is right for "is the map empty" and was harmless while a body
    // lasted 1.5 s. It is not harmless now: corpse.ts holds one for 45 s and
    // up to `CORPSE_CAP` of them at once, so counting them would spend the
    // hard cap below on the dead and the clear condition could never fire —
    // a wave that never ends, in front of a plaza full of bodies.
    //
    // The corpse ledger answers it because the Director cannot: it sees ids
    // and bodies, and "am I dead" is script state, which never leaves the
    // entity that owns it. Last tick's set, which is a tick of lag on a fact
    // that changes twice per life.
    let waveAlive = 0
    for (const v of WAVE_VARIANTS) {
      for (const id of ctx.entityIds(v.defName)) if (!isCorpse(ctx, id)) waveAlive++
    }
    st.waveAlive = waveAlive

    // --- THE WAVE CLOCK. A wave is over when its queue is empty AND its last
    // body is down. The wave number bumps AT THE CLEAR — so it names the
    // incoming wave through the pause, exactly like the round card — and the
    // fresh queue is built when the pause expires. The `pauseCd !== 0` term
    // is the latch: without it the clear condition stays true through the
    // whole breather (queue still empty, still zero alive) and the wave
    // counter free-runs to infinity.
    if (st.pauseCd > 0) {
      st.pauseCd--
      if (st.pauseCd === 0) {
        const next = buildWaveQueue(st.wave)
        st.spawnQueue = next.queue
        st.waveTarget = next.total
        st.waveKills = 0
      }
      return // the breather: nobody arrives, everything above still ran
    }
    if (st.spawnQueue.length === 0 && waveAlive === 0) {
      st.wave++
      st.pauseCd = WAVE_PAUSE_TICKS
      return
    }

    // NO ROUND-START HEAL, and it is not deferred any more: the pawn already
    // regenerates (content/pawn/entity.ts — 0.35 hp/tick after 300 quiet
    // ticks, so full from zero in ~10 s). The breather is 480 ticks on top of
    // the corpse fade, so a player is at full health when the next wave lands
    // without anybody writing their health. The old note here asked for a
    // framework signal lane to do what regen was already doing.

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

    // --- SPAWN CADENCE. The band is the retirement distance: everything the
    // director counts is something a body would not retire from, so the two
    // rules cannot fight.
    const pressing = st.pace === Pace.BUILD_UP || st.pace === Pace.SUSTAIN
    if (st.cd > 0) {
      st.cd--
      return
    }
    // Charge the cooldown HERE, not after the census below. Every early
    // return past this point — "wave done spawning", "nowhere to put one" —
    // used to skip it, leaving `cd` at zero so the census ran every tick
    // instead of every sixth. It is the healthy case, so it was the common
    // one. A relaxed pace triples the interval instead of stopping outright:
    // the wave still walks in, it just doesn't lean on you.
    st.cd = pressing ? pop.spawnPeriod : pop.spawnPeriod * 3

    // Nothing left of this wave to place — the clear check at the top handles
    // the clock; from here down is placement only.
    if (st.spawnQueue.length === 0) return

    // THE HARD CAP FIRST — L4D's `z_common_limit`, which is a ceiling on
    // bodies ALIVE, not on bodies near you. In wave mode `target` is that
    // ceiling and nothing more: the wave's quota decides how many SPAWN, this
    // decides whether any more may EXIST right now.
    // `Math.max(1, …)` because `target` is reachable at 0 (`?horde=0`, which
    // site/main.ts accepts and world.ts passes straight through) and `0 >= 0`
    // is true on tick one and every tick after: nothing spawned, the queue
    // never drained, the clear could never fire and the wave counter sat at 1
    // over a game that had ended — with the HUD still painting "WAVE 1".
    // A cap of one body is the honest reading of "as few as possible".
    if (waveAlive >= Math.max(1, st.target)) return

    // THE POPULATION LEDGER (kit.ts `sectorPop`): we are going to spawn, so
    // now — and only now — find out how the living are spread over the ground.
    // A sector that already holds its share gets no more, which is what makes
    // the crowd a property of PLACE instead of a ring that follows you.
    //
    // Nothing is stored between ticks. Occupancy is re-derived from live
    // positions every time, so a body that retires frees its slot with no
    // event, no bookkeeping and nothing to leak — see the HordeSectors note.
    occupied.clear()
    for (const v of WAVE_VARIANTS) {
      for (const id of ctx.entityIds(v.defName)) {
        // The dead hold no ground. A sector paved with corpses would refuse
        // the reinforcements the fight there just earned.
        if (isCorpse(ctx, id)) continue
        const cap = ctx.body({ entityId: id, part: 'body' })
        if (!cap) continue
        const q = cap.position()
        const k = sectorKeyAt(q[0], q[2])
        occupied.set(k, (occupied.get(k) ?? 0) + 1)
      }
    }

    const budget = Math.min(pop.spawnBurst, st.spawnQueue.length)
    for (let i = 0; i < budget; i++) {
      // Round-robin the team so a split party is fed evenly rather than
      // whoever happens to be first in the entity map.
      const a = st.made % px.length
      const spot = findSpot(ctx, pawns, st.shells, px[a]!, pz[a]!, pfx[a]!, pfz[a]!)
      if (spot === null) break
      const variant = WAVE_VARIANTS[st.spawnQueue.shift()!]!
      // Book the slot immediately: a burst places two bodies in one tick and
      // the second must see the first, or a sector with one place left takes
      // both of them.
      const k = sectorKeyAt(spot[0], spot[2])
      occupied.set(k, (occupied.get(k) ?? 0) + 1)
      // Bootstrap's morph strides, continued: irrational fractions of the
      // running count, so a director-fed crowd never falls into a pattern and
      // no two neighbours match.
      const n = st.made++
      const vary = 0.9 + 0.22 * fr(n * GOLDEN_FRAC)
      const height = (variant.height ?? 1) * vary
      const girth = 0.9 + 0.32 * fr(n * 0.754877666246693)
      const arm = 1 + 0.14 * fr(n * 0.569840290998053)
      // A MOB ARRIVES KNOWING ROUGHLY WHERE YOU ARE — the `mark` param rides
      // the spawn op like the morph does, so it costs no new capability and
      // no reading of anybody else's state. They walk in, then acquire you
      // themselves at sight range — arriving as a wave rather than a queue.
      const params: HordeSpawnParams = {
        morph: { height, girth, arm: { len: arm } },
        mark: [px[a]!, pz[a]!],
        band: st.target,
        wave: st.wave,
      }
      // Stood on the ground the terrain says is there (ADR 0094), not on y = 0.
      const y = ctx.groundAt(spot[0], spot[2]) + BODY.capsuleHalf * height + 0.05
      ctx.spawn(variant.defName, { pos: [spot[0], y, spot[2]], params })
    }
  },
})

/**
 * Somewhere to put a body: far enough that nobody sees it arrive, near enough
 * that it matters, mostly behind, never inside a closed shell, never closer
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
/** m of water over the ground above which the Director will not place a
 *  body — knee-deep, well under the raster's own wade gate, so a spawn never
 *  starts in a cell the field would refuse to route through. */
const SPAWN_WADE_MAX = 0.35

function findSpot(
  ctx: Ctx,
  pawns: readonly number[],
  shells: readonly Shell[],
  ax: number,
  az: number,
  fx: number,
  fz: number,
): V3 | null {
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
    if (inClosedShell(shells, x, z)) continue
    // Not in a pool (ADR 0105): a body that arrives chest-deep arrives
    // swimming nowhere, and one that arrives under the surface is a body
    // nobody sees walking in. The shallows stay fair — a wader is a threat.
    if (ctx.waterAt(x, z) - ctx.groundAt(x, z) > SPAWN_WADE_MAX) continue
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
