import { describe, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { bootstrap } from '../../content/world/world'
import { defs } from '../manifest.sim'

/**
 * THE HORDE BENCH — the instrument every phase of [docs/horde.md](../../docs/horde.md)
 * is measured with, and the reason that plan can say "measure first" and mean
 * it. Not a test: a dev tool, like `blueprint.test.ts`, and OPT-IN for the
 * same reason — it takes minutes and `npm test` must stay fast.
 *
 *   HORDE_BENCH=1 npx vitest run site/test/horde-bench.test.ts
 *   HORDE_BENCH=1 HORDE_SCENE=crush HORDE_N=240 npx vitest run site/test/horde-bench.test.ts
 *   HORDE_BENCH=1 HORDE_SCENE=crush HORDE_N=240 HORDE_PROF=/tmp/crush.cpuprofile \
 *     npx vitest run site/test/horde-bench.test.ts
 *
 * Knobs: `HORDE_SCENE` (rest|crush|approach|arc|dynamic|driving|corpses|all, default all) · `HORDE_N`
 * (comma-separated counts; defaults per scene) · `HORDE_WARMUP` / `HORDE_MEASURE`
 * ticks · `HORDE_PROF` writes a V8 cpuprofile of the MEASURE window only.
 *
 * SEVEN SCENES, because they fail differently:
 *
 *  · **rest** — the shipped world (`bootstrap`, packs and all) with a pawn at
 *    spawn. The far-field case: almost everything hibernating, and the number
 *    that tells you what a big map costs when nobody is being chased.
 *  · **crush** — N zombies converged on one possessed pawn (ADR 0012's own
 *    scenario). The case the player reports as lag, and the one that scales
 *    SUPER-linearly: per-zombie cost rises with density because the proximity
 *    queries each see a denser neighbourhood.
 *  · **dynamic** — the shipped world with the pawn WALKED through the horde
 *    ring on a sinusoid, so hibernate/wake, sight acquisition and the LOD
 *    transitions all cycle. Catches anything that is only cheap while nothing
 *    changes regime — a static bench cannot see a wake-path regression.
 *  · **driving** — the truck swept back and forth THROUGH the ring at speed,
 *    with the pawn riding alongside. The only scene that makes ragdolls, and
 *    it exists because the other three all measure `rag: 0`: a body being
 *    bowled over costs several times a hibernating one for as long as it is
 *    tumbling, so a horde you drive through is a different workload from a
 *    horde you stand in. Reports PEAK ragdolls as well as the count at the
 *    end. What it does NOT measure is what the bodies cost once they have
 *    STOPPED — that is `corpses` below, and it is why that scene exists.
 *  · **corpses** — N bodies killed on the spot round a pinned pawn, warmed
 *    past the settle AND past `CORPSE_SOLID`, so the window reads the steady
 *    FROZEN field rather than the tumble. It exists because the cost of a
 *    corpse had never been measured by anything: `driving` is the only other
 *    scene that makes ragdolls and it reports `rag: 0`, and a settled corpse
 *    turned out to be the most expensive body in the game — 210–292 µs against
 *    a live crusher's 31–60 (ADR 0060, docs/horde.md). Read it against
 *    `HORDE_WARMUP=120`, which is mid-settle and the only steady state the
 *    pre-0060 code had, to see the tiers land.
 *  · **approach** — a marked WAVE walking in from 45 m on a pinned pawn.
 *    Added after it turned out the other four could not see an 8.2 ms/tick
 *    hole that had been shipped for the whole of phase 2, because they all
 *    measure a crowd that is either ON you or spread at REST. A crowd
 *    between those two states is a third workload: `crush` sits inside
 *    SENSE_RANGE where the gaze ray runs and the depth LOD sleeps four
 *    fifths of the pile, and `rest` sits past every radius where distance
 *    sleeps all of it. The walk-in is the band where NEITHER applies, and it
 *    is also the only band a player spends a wave watching. It is a
 *    TRANSIENT, not a steady state — the crowd really is closing — so it
 *    reports the mean distance at each end of the measured window, and a
 *    number without that distance beside it means nothing.
 *  · **arc** — the same walk-in, in the world's REAL geometry: packs on one
 *    behind-biased bearing (bootstrap's packs, the Director's arc), stacked
 *    in depth, where `approach`'s ring spreads every body into its own
 *    front rank. The pair brackets the band: `approach` is the all-visible
 *    worst case, `arc` is the shipped case the depth estimate serves.
 *
 * NO SCENE RUNS A DIRECTOR. `rest`, `dynamic` and `driving` go through
 * `bootstrap` in SANDBOX (see `build`); the rest hand-spawn. So the population
 * is placed once and stays placed, and "rest 800" means the 800 that were
 * placed — which is what a bench wants and was NOT true before ADR 0042. The
 * `zombies` / `hib` / `rag` columns exist so that is visible: a count that does
 * not match N is the first thing to explain, and reading it is how a 5x
 * regression was eventually caught.
 *
 * READ THE NUMBERS AS RATIOS, not as frames. This is node, and the browser has
 * measured ~0.55-0.65x of these ms; what carries across is the shape of the
 * curve and the size of a win.
 */

type Scene = 'rest' | 'crush' | 'dynamic' | 'driving' | 'approach' | 'arc' | 'corpses'

/** Where an `approach` wave starts, and how wide the band is. 45 m sits just
 *  inside the director's own 52-78 m spawn ring, so the measured window is
 *  the part of that walk a player can actually see coming. */
/** The golden angle. Every scene that scatters bodies over a disc walks it, so
 *  the layout is a crowd rather than a spiral arm and no two bodies land on
 *  each other. */
const GOLDEN_ANGLE = 2.399963229728653

const APPROACH_FROM = 45
const APPROACH_BAND = 12

/** Ticks past the hibernation settle. `approach` takes its own, and that is
 *  the whole point of the scene: it is a transient, so a 900-tick warmup
 *  would spend the entire walk-in before the clock started and measure the
 *  crush at the other end of it. 180 puts the window on the band. */
const SCENE_WARMUP: Partial<Record<Scene, number>> = { approach: 180, arc: 180, corpses: 600 }
const SCENE_MEASURE: Partial<Record<Scene, number>> = { approach: 900, arc: 900, corpses: 300 }
const warmupOf = (s: Scene): number => Number(process.env.HORDE_WARMUP ?? SCENE_WARMUP[s] ?? 900)
const measureOf = (s: Scene): number => Number(process.env.HORDE_MEASURE ?? SCENE_MEASURE[s] ?? 600)
const DEFAULT_N: Record<Scene, number[]> = {
  rest: [200, 800],
  crush: [60, 120, 240, 400],
  dynamic: [200],
  driving: [200],
  approach: [50, 100],
  arc: [100],
  corpses: [40, 120, 300],
}

interface Stats {
  scene: Scene
  n: number
  zombies: number
  hibernating: number
  ragdolling: number
  phantoms: number
  peakRag: number
  bodies: number
  mean: number
  p50: number
  p95: number
  min: number
  /** Mean distance from the pawn at each end of the measured window. Only
   *  the `approach` scene moves, and there the numbers are meaningless
   *  without it — 8 ms at 30 m and 8 ms at 3 m are different findings. */
  dFrom: number
  dTo: number
}

const build = async (scene: Scene, n: number): Promise<{ world: SimWorld; pawnId: number }> => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  let pawnId: number
  if (scene === 'crush') {
    // A mob already on top of you — a golden-angle disc so it is a crowd and
    // not a queue, which is what makes the depth LOD (ADR 0012) the thing
    // under test rather than the distance LOD.
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    pawnId = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawnId, client: 1, seat: '' } as never)
    for (let i = 0; i < n; i++) {
      const r = 0.5 * Math.sqrt(i + 1)
      const a = i * GOLDEN_ANGLE
      seq.spawn('zombie', [Math.cos(a) * r, 0.9, Math.sin(a) * r], qIdent(), 0)
    }
  } else if (scene === 'corpses') {
    // A FIELD OF THE DEAD — the scene that was missing while a corpse was the
    // most expensive body in the game, and the reason nobody knew it was.
    // `driving` is the only other scene that makes ragdolls and it reports
    // rag 0 (ADR 0047), so the corpse tiers had no instrument at all.
    //
    // N bodies scattered over a disc wide enough that this is a FIELD and not
    // one pile, killed on the spot, and warmed past the settle AND past
    // `CORPSE_SOLID` — so what the window reads is the steady frozen state
    // rather than the tumble. The pawn is pinned in the middle by `walk`,
    // because a corpse the LOD has switched off measures the cheap case.
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    pawnId = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawnId, client: 1, seat: '' } as never)
    const dead: number[] = []
    for (let i = 0; i < n; i++) {
      const r = 1.6 * Math.sqrt(i + 1)
      const a = i * GOLDEN_ANGLE
      dead.push(seq.spawn('zombie', [Math.cos(a) * r, 0.9, Math.sin(a) * r], qIdent(), 0))
    }
    world.step(seq.drain())
    for (const id of dead) {
      const rec = world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!.rb.translation()
      seq.submit({
        t: 'hit', target: id, part: '', point: [rec.x, rec.y + 0.5, rec.z], dir: [0, 0, 1],
        amount: 500, impulse: 0, kind: 'bullet', source: pawnId,
      } as never)
    }
  } else if (scene === 'approach') {
    // A wave, the way the Director makes one: a band of bodies out past
    // sight range, each carrying `mark` so it knows where to walk. The mark
    // is the entire difference between this scene and a field of loiterers —
    // it is what sets `st.trail`, and `st.trail` is what the trail veto reads.
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    pawnId = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawnId, client: 1, seat: '' } as never)
    for (let i = 0; i < n; i++) {
      const r = APPROACH_FROM - APPROACH_BAND * ((i + 0.5) / n)
      const a = i * GOLDEN_ANGLE
      seq.spawn('zombie', [Math.cos(a) * r, 0.9, Math.sin(a) * r], qIdent(), 0, {
        mark: [0, 0],
      })
    }
  } else if (scene === 'arc') {
    // `approach`, in the world's REAL wave geometry. The ring above is the
    // one shape depth can never help: every body is its own front rank, so
    // the crowd rule idles and the scene measures the all-visible worst case.
    // The shipped world is not a ring — bootstrap places PACKS and the
    // Director spawns behind-biased into a ±0.85 rad arc — so this puts the
    // same marked walk-in into that geometry: packs of 7 whose centres sit
    // in one arc, walking a shared corridor, stacked in DEPTH. The scene the
    // 12–20 m rank estimate exists for; read its win off the `hib` column
    // while the wave crosses the band.
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    pawnId = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawnId, client: 1, seat: '' } as never)
    const fr = (x: number): number => x - Math.floor(x)
    const packs = Math.ceil(n / 7)
    let placed = 0
    for (let g = 0; g < packs && placed < n; g++) {
      const cr = APPROACH_FROM - APPROACH_BAND * ((g + 0.5) / packs)
      const ca = Math.PI + (fr(g * 0.618033988749895) * 2 - 1) * 0.85
      const cx = Math.cos(ca) * cr
      const cz = Math.sin(ca) * cr
      for (let k = 0; k < 7 && placed < n; k++) {
        const mr = 1.75 * Math.sqrt((k + 1) / 7)
        const ma = (g * 7 + k) * GOLDEN_ANGLE
        seq.spawn('zombie', [cx + Math.cos(ma) * mr, 0.9, cz + Math.sin(ma) * mr], qIdent(), 0, {
          mark: [0, 0],
        })
        placed++
      }
    }
  } else {
    // SANDBOX, and this is load-bearing rather than incidental. `bootstrap`'s
    // `horde` means whatever the MODE means by it (ADR 0042): in survival it is
    // the Director's population CEILING, which wave 1 never approaches, so
    // `{ horde: 200 }` seeded a world with twelve zombies in it and `rest 100`
    // and `rest 200` measured the same thing. Every rest/dynamic/driving number
    // taken between ADR 0042 and this line is void for that reason. Sandbox is
    // the mode where the number is the number, which is what a bench wants.
    bootstrap(seq, { mode: 'sandbox', horde: n })
    pawnId = seq.spawn('pawn', [0, 0.9, scene === 'dynamic' ? 30 : 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawnId, client: 1, seat: '' } as never)
  }
  world.step(seq.drain())
  return { world, pawnId }
}

const run = async (scene: Scene, n: number): Promise<Stats> => {
  const { world, pawnId } = await build(scene, n)
  const pawnEnt = world.entities.get(pawnId)!
  const pawnBody = world.bodies.get(pawnEnt.partIds.get('body')!)!

  // The dynamic scene drives the pawn by placing it: a bench must not depend
  // on the input/prediction stack to move a body, and a placed capsule still
  // wakes every LOD gate that a walked one does.
  //
  // The crush scene PINS the pawn instead, and keeps it alive. Both are load
  // bearing, and the first version of this bench had neither: left to itself a
  // crush dissolves — the mob shoves the pawn out of the pile, kills it, loses
  // its mark and wanders off, so a long warmup measured a DISPERSING crowd
  // (240 packed read 10.1 ms after 900 ticks against 17.0 after 300). What we
  // want to hold steady is the thing that hurts: N bodies packed around a
  // point, pressing, indefinitely. Pinning the mark is how a bench says that.
  const pawnSt = pawnEnt.state as { health: number; t: { MAX_HEALTH: number } }

  // The driving scene needs the truck's bodies as ONE assembly: it is pushed
  // by writing every part's velocity (so it keeps its speed through a pile
  // instead of grinding to a halt on the first body), and rewound by shifting
  // every part rigidly, which is the only way to move a jointed thing without
  // tearing its joints apart.
  const truckRecs: { rb: { setLinvel: (v: object, w: boolean) => void; setTranslation: (p: object, w: boolean) => void; translation: () => { x: number; y: number; z: number } } }[] = []
  if (scene === 'driving') {
    for (const ent of world.entities.values()) {
      if (ent.defName !== 'truck') continue
      for (const bid of ent.partIds.values()) {
        const rec = world.bodies.get(bid)
        if (rec && !rec.fixed) truckRecs.push(rec as never)
      }
    }
  }
  const SWEEP_SPEED = 14 // m/s — the truck's own top speed, the honest worst case
  const SWEEP_FROM = -70
  const SWEEP_TO = 70

  const walk = (tick: number): void => {
    if (scene === 'dynamic') {
      const r = 30 + 25 * Math.sin(tick / 300)
      const a = tick / 900
      pawnBody.rb.setTranslation({ x: r * Math.cos(a), y: 0.9, z: r * Math.sin(a) }, true)
    } else if (scene === 'crush' || scene === 'approach' || scene === 'arc' || scene === 'corpses') {
      // `approach` pins the mark for `crush`'s reason and one more: a wave
      // that shoves the pawn even slightly turns the measured window into a
      // chase, and the distances the numbers are read against stop meaning
      // anything. The crowd is deliberately NOT pinned — it is supposed to be
      // closing, and pinning it would wake every body on every tick
      // (Rapier re-wakes anything a script translates) and measure that.
      pawnBody.rb.setTranslation({ x: 0, y: 0.9, z: 0 }, true)
      pawnSt.health = pawnSt.t.MAX_HEALTH
    } else if (scene === 'driving' && truckRecs.length > 0) {
      const head = truckRecs[0]!.rb.translation()
      if (head.x > SWEEP_TO) {
        // Rewound as a rigid body, along a fresh lane through the ring.
        const dz = ((tick / 97) % 9) * 6 - 24
        for (const rec of truckRecs) {
          const p = rec.rb.translation()
          rec.rb.setTranslation({ x: p.x - (SWEEP_TO - SWEEP_FROM), y: p.y, z: p.z + dz }, true)
        }
      }
      for (const rec of truckRecs) rec.rb.setLinvel({ x: SWEEP_SPEED, y: 0, z: 0 }, true)
      // The pawn rides alongside: the corpses it makes must be NEAR someone,
      // or the crowd LOD quietly turns them off and the scene measures the
      // cheap case instead of the expensive one.
      pawnBody.rb.setTranslation({ x: head.x - 6, y: 0.9, z: head.z + 3 }, true)
      pawnSt.health = pawnSt.t.MAX_HEALTH
    }
  }

  const WARMUP = warmupOf(scene)
  const MEASURE = measureOf(scene)

  /** Mean horizontal distance from the pawn over the living zombies. */
  const meanDist = (): number => {
    const p = pawnBody.rb.translation()
    let sum = 0
    let count = 0
    for (const ent of world.entities.values()) {
      if (ent.defName !== 'zombie') continue
      const rec = world.bodies.get(ent.partIds.get('body')!)
      if (!rec) continue
      sum += Math.hypot(rec.currPos[0] - p.x, rec.currPos[2] - p.z)
      count++
    }
    return count === 0 ? 0 : sum / count
  }

  for (let t = 1; t <= WARMUP; t++) {
    walk(t)
    world.step()
  }
  const dFrom = meanDist()

  const prof = process.env.HORDE_PROF
  let session: import('node:inspector').Session | undefined
  if (prof) {
    const { Session } = await import('node:inspector')
    session = new Session()
    session.connect()
    // Start AFTER warmup: the settling ticks are a different workload and
    // would smear the profile of the steady state we are asking about.
    await new Promise((r) => session!.post('Profiler.enable', r))
    await new Promise((r) => session!.post('Profiler.setSamplingInterval', { interval: 100 }, r))
    await new Promise((r) => session!.post('Profiler.start', r))
  }

  const samples: number[] = []
  let peakRag = 0
  for (let t = 1; t <= MEASURE; t++) {
    walk(WARMUP + t)
    const a = performance.now()
    world.step()
    samples.push(performance.now() - a)
    // Peak matters more than the final count: ragdolls retire on a 10 s
    // timer, so what a driving scene costs is how many are down AT ONCE.
    if (scene === 'driving' && t % 10 === 0) {
      let rag = 0
      for (const ent of world.entities.values()) {
        if (ent.defName !== 'zombie') continue
        if ((ent.state as { doll?: { mode?: number } }).doll?.mode === 1) rag++
      }
      if (rag > peakRag) peakRag = rag
    }
  }
  // Mean from the SAMPLES, not from a wall-clock span around the loop: the
  // span also contains `walk()` (which in `driving` writes every truck part's
  // velocity) and the ragdoll census, so the headline number and the
  // percentiles beside it would be measuring different things.

  if (session && prof) {
    const { writeFileSync } = await import('node:fs')
    const profile = await new Promise<unknown>((resolve) =>
      session!.post('Profiler.stop', (_e, res) => resolve((res as { profile: unknown }).profile)),
    )
    writeFileSync(prof, JSON.stringify(profile))
    out(`  profile → ${prof}\n`)
  }

  let zombies = 0
  let hibernating = 0
  let ragdolling = 0
  let phantoms = 0
  for (const ent of world.entities.values()) {
    if (ent.defName !== 'zombie') continue
    zombies++
    const st = ent.state as { doll?: { hibernating?: boolean; mode?: number }; phantom?: number }
    if (st.doll?.hibernating) hibernating++
    if (st.doll?.mode === 1) ragdolling++
    if (st.phantom === 1) phantoms++
  }

  const sorted = [...samples].sort((a, b) => a - b)
  return {
    scene,
    n,
    zombies,
    hibernating,
    ragdolling,
    phantoms,
    peakRag,
    bodies: world.bodies.size,
    mean: samples.reduce((a, b) => a + b, 0) / MEASURE,
    p50: sorted[MEASURE >> 1]!,
    p95: sorted[Math.floor(MEASURE * 0.95)]!,
    min: sorted[0]!,
    dFrom,
    dTo: meanDist(),
  }
}

const f = (x: number): string => x.toFixed(2).padStart(6)

/** Straight to stdout: vitest intercepts `console.log` and a bench whose
 *  numbers never reach the terminal is not an instrument. */
const out = (s: string): void => void process.stdout.write(s)

const report = (rows: Stats[]): void => {
  out(
    `\n| scene | N | zombies | hib | phm | rag | peak | bodies | d m→m | mean | p50 | p95 | min |\n` +
      `|---|---|---|---|---|---|---|---|---|---|---|---|---|\n` +
      rows
        .map(
          (r) =>
            `| ${r.scene} | ${r.n} | ${r.zombies} | ${r.hibernating} | ${r.phantoms} | ${r.ragdolling} | ${r.peakRag} | ` +
            `${r.bodies} | ${r.dFrom.toFixed(0)}→${r.dTo.toFixed(0)} | ` +
            `**${f(r.mean)}** | ${f(r.p50)} | ${f(r.p95)} | ${f(r.min)} |`,
        )
        .join('\n') +
      `\n\nms/tick · warmup + measured ticks are per scene ` +
      `(${rows.map((r) => `${r.scene} ${warmupOf(r.scene)}+${measureOf(r.scene)}`).join(' · ')})` +
      ` · node (browser ≈ 0.6x)\n`,
  )
}

const scenes = ((): Scene[] => {
  const s = process.env.HORDE_SCENE
  if (!s || s === 'all') return ['rest', 'crush', 'approach', 'arc', 'dynamic', 'driving', 'corpses']
  return s.split(',') as Scene[]
})()

const counts = (scene: Scene): number[] =>
  process.env.HORDE_N ? process.env.HORDE_N.split(',').map(Number) : DEFAULT_N[scene]

describe.skipIf(!process.env.HORDE_BENCH)('horde bench', () => {
  for (const scene of scenes) {
    it(`${scene}: ${counts(scene).join(', ')}`, { timeout: 30 * 60_000 }, async () => {
      const rows: Stats[] = []
      for (const n of counts(scene)) rows.push(await run(scene, n))
      report(rows)
    })
  }
})
