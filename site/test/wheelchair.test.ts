import { describe, expect, it } from 'vitest'
import {
  Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qAxisAngle, qIdent, qRotate,
  qConj, qMul, seatEnterOps, unseatOps, vAdd, vSub, type V3,
} from '@schizo/engine'
import { registerAll } from './fixtures'

/**
 * THE WHEELCHAIR ([ADR 0095](../../docs/decisions/0095-a-wheelchair-is-not-a-small-car.md)).
 *
 * Every number this suite pins was found by measuring, and most of them were
 * found by measuring something that was WRONG — the header on each block says
 * which, because those are the regressions worth naming:
 *
 *   · the wheels were 0.146 kg against an 88 kg hull and the solver could not
 *     brace the ratio, so a straight push wandered into a spin;
 *   · the drive target had the wrong sign about +X and the chair drove
 *     backwards;
 *   · a strong drive motor's REACTION torque put the chair on its back wheels
 *     permanently, dragging its tipping levers for the whole run;
 *   · one shared motor could not both push and brake, so a half-lock turn
 *     measured 10° in three seconds;
 *   · and the wheelie servo's damping × dt was over 2, which flips an explicit
 *     integrator's sign every tick — it oscillated instead of balancing.
 *
 * Behaviour rather than constants wherever a constant would only churn: the
 * asserts are "it pivots on the spot", "it coasts like a wheelchair and not
 * like a truck", "the balance holds", with wide bands around the measurement.
 */

const boot = async (): Promise<{
  world: SimWorld
  seq: LocalSequencer
  chair: number
  pawn: number
  P: (name: string) => { position: () => V3; velocity: () => V3; rotation: () => readonly number[]; angvel: () => V3 }
}> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const chair = seq.spawn('wheelchair', [0, 0.15, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [3, 1.2, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  const ent = world.entities.get(chair)!
  const P = (name: string) => ent.ctx.part(name) as never
  return { world, seq, chair, pawn, P: P as never }
}

/** Take the driver's seat — the server's op triple, as `seat-fit.test.ts` does. */
const sit = (world: SimWorld, seq: LocalSequencer, chair: number, pawn: number): void => {
  seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
  seq.submit({ t: 'ghost', id: pawn, on: true })
  seq.submit({ t: 'possess', id: chair, client: 1, seat: 'rider' })
  world.step(seq.drain())
}

const speedOf = (v: V3): number => Math.sqrt(v[0] * v[0] + v[2] * v[2])
/** Unwrapped heading change (deg) — `atan2` alone wraps, and a pivot test that
 *  wraps reads a 320° spin as −40°, which is how this suite's first draft
 *  concluded the pivot did not work. */
const turned = (from: V3, to: V3): number =>
  (Math.atan2(from[2] * to[0] - from[0] * to[2], from[0] * to[0] + from[2] * to[2]) * 180) / Math.PI

describe('the wheelchair — stance and mass', () => {
  it('settles on its own wheels at the pose it was drawn in', async () => {
    const { world, P } = await boot()
    for (let t = 0; t < 240; t++) world.step()
    // Authored: hull centre 0.395, rear wheel 0.305, caster 0.10, fork 0.21.
    // Sag past a couple of centimetres means the joint chain is carrying load
    // it cannot brace — which is exactly what the 0.146 kg wheels did (the
    // casters sank 4.5 cm, nearly half their radius).
    expect(P('chassis').position()[1]).toBeCloseTo(0.395, 1)
    expect(P('wheelL').position()[1]).toBeCloseTo(0.305, 1)
    expect(P('castL').position()[1]).toBeCloseTo(0.1, 1)
    expect(Math.abs(P('castL').position()[1] - 0.1)).toBeLessThan(0.02)
  })

  it('weighs a chair with somebody in it', async () => {
    const { world, chair } = await boot()
    for (let t = 0; t < 120; t++) world.step()
    let mass = 0
    for (const bid of world.entities.get(chair)!.partIds.values()) {
      const rec = world.bodies.get(bid)
      if (rec && !rec.rb.isFixed()) mass += rec.rb.mass()
    }
    // ~17 kg of chair plus RIDER_MASS of occupant ballast: the seat pin GHOSTS
    // the rider, so a chair modelled at its honest bare weight is a shell
    // carrying an invisible person and skitters off everything it touches.
    // See the entity's RIDER_MASS doc for the trade this makes.
    expect(mass).toBeGreaterThan(95 * 0.85)
    expect(mass).toBeLessThan(95 * 1.15)
  })

  it('parks and sleeps when nobody is in it', async () => {
    const { world, chair } = await boot()
    for (let t = 0; t < 400; t++) world.step()
    const ent = world.entities.get(chair)!
    let awake = 0
    for (const bid of ent.partIds.values()) if (!world.bodies.get(bid)!.rb.isSleeping()) awake++
    // The weld lattice rings below Rapier's own threshold forever, so the
    // script hand-parks it (kit `parkAssembly`). A chair that never sleeps
    // costs solver time on an empty plaza for the whole run.
    expect(awake).toBe(0)
  })
})

describe('the wheelchair — hand propulsion', () => {
  const drive = async (
    ticks: number,
    mutate: (f: ReturnType<typeof neutralInput>, t: number) => void,
    settle = 150,
  ) => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < settle; t++) world.step()
    sit(world, seq, chair, pawn)
    const run = (n: number, m: (f: ReturnType<typeof neutralInput>, t: number) => void): void => {
      for (let t = 0; t < n; t++) {
        const f = neutralInput()
        m(f, t)
        world.setInput(1, f)
        world.step()
      }
    }
    run(ticks, mutate)
    return { world, P, run }
  }

  it('pushes FORWARD — the axle sign, which was inverted and drove it backwards', async () => {
    const { P } = await drive(420, (f) => {
      f.move[2] = -1
    })
    // Nose is −Z, so forward travel is negative z. A NEGATIVE spin about the
    // hull's +X rolls a wheel that way (the kit states the same convention for
    // the truck); the first cut had the sign the other way round.
    expect(P('chassis').position()[2]).toBeLessThan(-4)
    // …and dead straight, which is what the joint-stiffness mass buys.
    expect(Math.abs(P('chassis').position()[0])).toBeLessThan(1.2)
  })

  it('reaches a hand-propelled pace, not a vehicle one', async () => {
    const { P } = await drive(600, (f) => {
      f.move[2] = -1
    })
    const v = speedOf(P('chassis').velocity())
    // TOP_SPEED 2.6 m/s ≈ 9.4 km/h — a brisk self-propelled roll. A wheelchair
    // that does truck speeds is a go-kart with a sling seat.
    expect(v).toBeGreaterThan(1.6)
    expect(v).toBeLessThan(3.0)
  })

  it('coasts like a wheelchair — rolling resistance, not a brake', async () => {
    const { P, run } = await drive(420, (f) => {
      f.move[2] = -1
    })
    const before = speedOf(P('chassis').velocity())
    run(120, () => {})
    const after = speedOf(P('chassis').velocity())
    const decel = (before - after) / 2
    // Measured 0.21 m/s², which is what a chair on solid tyres over a hard
    // floor actually does. The freewheel motor factor sets this: at the
    // original 5 it shed 0.55 m/s² and the chair stopped dead between strokes.
    expect(decel).toBeGreaterThan(0.05)
    expect(decel).toBeLessThan(0.45)
  })

  it('surges and coasts within each stroke instead of holding a throttle', async () => {
    const { P, run } = await drive(480, (f) => {
      f.move[2] = -1
    })
    let peak = 0
    let trough = 99
    for (let t = 0; t < 120; t++) {
      run(1, (f) => {
        f.move[2] = -1
      })
      const v = speedOf(P('chassis').velocity())
      peak = Math.max(peak, v)
      trough = Math.min(trough, v)
    }
    // The push phase is ~34 % of the cycle and the rest is a coast, so the
    // speed ripples. It is a small ripple on purpose — at this rolling
    // resistance a real chair barely slows between pushes — but a THROTTLE
    // would show none at all, and the ripple is what the rider's arms are
    // animating against.
    expect(peak - trough).toBeGreaterThan(0.03)
  })

  it('a clamped rim stops it', async () => {
    const { P, run } = await drive(420, (f) => {
      f.move[2] = -1
    })
    expect(speedOf(P('chassis').velocity())).toBeGreaterThan(1)
    run(75, (f) => {
      f.buttons |= Buttons.JUMP
    })
    expect(speedOf(P('chassis').velocity())).toBeLessThan(0.2)
  })

  it('backs up, slowly — you can only reach so far behind the axle', async () => {
    const { P } = await drive(300, (f) => {
      f.move[2] = 1
    })
    expect(P('chassis').position()[2]).toBeGreaterThan(0.5)
    expect(speedOf(P('chassis').velocity())).toBeLessThan(1.4)
  })
})

describe('the wheelchair — differential steering', () => {
  const steer = async (pre: number, ticks: number, mutate: (f: ReturnType<typeof neutralInput>) => void) => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    for (let t = 0; t < pre; t++) {
      const f = neutralInput()
      f.move[2] = -1
      world.setInput(1, f)
      world.step()
    }
    const nose0 = qRotate(P('chassis').rotation() as never, [0, 0, -1])
    const at0 = P('chassis').position()
    let deg = 0
    let last = nose0
    for (let t = 0; t < ticks; t++) {
      const f = neutralInput()
      mutate(f)
      world.setInput(1, f)
      world.step()
      const n = qRotate(P('chassis').rotation() as never, [0, 0, -1])
      deg += turned(last, n)
      last = n
    }
    const at1 = P('chassis').position()
    return { deg, moved: Math.hypot(at1[0] - at0[0], at1[2] - at0[2]), P }
  }

  it('PIVOTS ON THE SPOT with the stick alone — one rim forward, one back', async () => {
    const { deg, moved } = await steer(0, 180, (f) => {
      f.move[0] = 1
    })
    // The wheelchair's one clear advantage over every other vehicle in the
    // game, and it has to be easy to find: a full turn of the stick with no
    // throttle spins it inside its own footprint.
    expect(Math.abs(deg)).toBeGreaterThan(180)
    expect(moved).toBeLessThan(0.6)
  })

  it('carves rather than spins once it is rolling', async () => {
    const gentle = await steer(180, 180, (f) => {
      f.move[2] = -1
      f.move[0] = 0.25
    })
    const hard = await steer(180, 180, (f) => {
      f.move[2] = -1
      f.move[0] = 1
    })
    // The bias FADES with pace (GTA's `steerSpeedFade`, differential edition):
    // the track is only 0.54 m, so an unfaded full lock at cruise is a 0.9 m
    // radius, which is a spin and not a turn. A quarter of the stick is a
    // correction that keeps the speed; a full one is a hard, speed-scrubbing
    // turn — the curve, not just the extremes.
    expect(Math.abs(gentle.deg)).toBeLessThan(Math.abs(hard.deg))
    expect(gentle.moved).toBeGreaterThan(hard.moved * 1.5)
  })

  it('one rim alone turns the chair — the tank-control layer', async () => {
    const { deg } = await steer(0, 180, (f) => {
      f.buttons |= Buttons.GRAB
    })
    // `pushLeft` on its own: the left hand drives and the right rides. Its
    // authority comes from the DRAG half of the drive loop (the resting hand
    // holds its rim back), which is the half a single shared motor could not
    // provide — without it this measured 17° in three seconds.
    expect(Math.abs(deg)).toBeGreaterThan(90)
  })

  it('a turn is the two hands doing DIFFERENT things, not a steering rack', async () => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    for (let t = 0; t < 300; t++) {
      const f = neutralInput()
      f.move[2] = -1
      f.move[0] = 1
      world.setInput(1, f)
      world.step()
    }
    // No steering hub exists to check, so check the mechanism itself: the two
    // rear wheels are turning at measurably different rates. A steered vehicle
    // would have them locked together by the hull.
    const right = qRotate(P('chassis').rotation() as never, [1, 0, 0])
    const c = P('chassis').angvel()
    const spin = (n: string): number => {
      const w = P(n).angvel()
      return (w[0] - c[0]) * right[0] + (w[1] - c[1]) * right[1] + (w[2] - c[2]) * right[2]
    }
    expect(Math.abs(spin('wheelL') - spin('wheelR'))).toBeGreaterThan(0.5)
  })

  it('the casters swivel FREELY and follow — there is nothing steering them', async () => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    const forkNose = (): V3 => qRotate(P('forkL').rotation() as never, [0, 0, -1])
    const run = (n: number, back: boolean): void => {
      for (let t = 0; t < n; t++) {
        const f = neutralInput()
        f.move[2] = back ? 1 : -1
        world.setInput(1, f)
        world.step()
      }
    }
    run(240, false)
    const fwd = forkNose()
    run(360, true)
    const rev = forkNose()
    // A trailing caster generates a restoring moment the instant travel and
    // fork disagree, so reversing swings both forks right round. Nothing in
    // the script touches their angle — the swivels carry bearing FRICTION and
    // no position motor at all, which is what a caster is.
    expect(turned(fwd, rev)).not.toBeCloseTo(0, 0)
    expect(Math.abs(turned(fwd, rev))).toBeGreaterThan(60)
  })
})

describe('the wheelchair — the wheelie', () => {
  it('is a LATCH — one tap up, one tap down', async () => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    const drive = (n: number, tapAt = -1): void => {
      for (let t = 0; t < n; t++) {
        const f = neutralInput()
        f.move[2] = -1
        if (t === tapAt) f.buttons |= Buttons.CROUCH
        world.setInput(1, f)
        world.step()
      }
    }
    drive(240, 30)
    // One tap and it stays up with nothing held — the whole point. Held, the
    // move needed a finger down through everything else the hands are doing,
    // and it is the move you most want to STAY in.
    expect(P('castL').position()[1]).toBeGreaterThan(0.18)
    drive(180, 10)
    expect(P('castL').position()[1]).toBeLessThan(0.14)
  })

  it('comes up FROM A STANDSTILL, with no stroke to ride', async () => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    for (let t = 0; t < 200; t++) {
      const f = neutralInput()
      if (t === 20) f.buttons |= Buttons.CROUCH
      world.setInput(1, f)
      world.step()
    }
    // The pop used to ride a stroke's first tick, so asking for a wheelie
    // while stopped did nothing at all and the move looked broken.
    expect(P('castL').position()[1]).toBeGreaterThan(0.18)
  })

  it('lifts the casters on a lean and BALANCES there', async () => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    const noseUp = (): number => qRotate(P('chassis').rotation() as never, [0, 0, -1])[1]
    const upright = (): number => qRotate(P('chassis').rotation() as never, [0, 1, 0])[1]
    let held = 0
    let minUp = 9
    for (let t = 0; t < 420; t++) {
      const f = neutralInput()
      f.move[2] = -1
      f.buttons |= Buttons.CROUCH
      world.setInput(1, f)
      world.step()
      minUp = Math.min(minUp, upright())
      if (t > 150) held += noseUp() > 0.15 && noseUp() < 0.55 ? 1 : 0
    }
    // THE REGRESSION THIS EXISTS FOR. The servo is an explicit PD integrated
    // at 60 Hz, so `damping × dt` above 2 makes the correction overshoot and
    // flip sign every tick: at the first gains (190/46) the chair oscillated
    // between nose-down and a 70° backflip and never held anything. Re-derived
    // from the effective inertia (ω_n = √(GAIN·mass/I)), it balances.
    expect(held).toBeGreaterThan(220)
    expect(P('castL').position()[1]).toBeGreaterThan(0.18)
    // …and it is a WHEELIE, not a rollover: it never goes over on its side.
    expect(minUp).toBeGreaterThan(0.6)
  })

  it('comes back down on the casters when the latch is dropped', async () => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    for (let t = 0; t < 300; t++) {
      const f = neutralInput()
      f.move[2] = -1
      if (t === 20) f.buttons |= Buttons.CROUCH
      world.setInput(1, f)
      world.step()
    }
    expect(P('castL').position()[1]).toBeGreaterThan(0.18)
    for (let t = 0; t < 150; t++) {
      const f = neutralInput()
      f.move[2] = -1
      if (t === 10) f.buttons |= Buttons.CROUCH
      world.setInput(1, f)
      world.step()
    }
    // Back on all four, and still driving — a wheelie that ends in a faceplant
    // is a punishment rather than a move.
    expect(P('castL').position()[1]).toBeLessThan(0.14)
    expect(qRotate(P('chassis').rotation() as never, [0, 1, 0])[1]).toBeGreaterThan(0.9)
  })
})

describe('the wheelchair — the seat', () => {
  it('seats exactly one rider, who drives, in the wheelchair posture', async () => {
    const { defs } = await import('../manifest.sim')
    const seats = defs.wheelchair!.seats!
    expect(Object.keys(seats)).toEqual(['rider'])
    expect(seats.rider!.drives).toBe(true)
    expect(seats.rider!.posture).toBe('wheelchair')
    // …and the rig knows that tag. An unrecognised posture silently falls back
    // to the truck-driver sit, which would put the hands on a wheel that is
    // not there — a failure with no error message.
    const { POSTURE_POSES } = await import('../../packages/client/src/render/rig/tuning')
    expect(POSTURE_POSES.wheelchair).toBeDefined()
  })

  it('puts the rider ON the sling, hips back, feet over the footplates', async () => {
    const { world, seq, chair, pawn, P } = await boot()
    for (let t = 0; t < 150; t++) world.step()
    sit(world, seq, chair, pawn)
    for (let t = 0; t < 120; t++) world.step()
    const hip = world.entities.get(pawn)!.ctx.part('body').position()
    const sling = P('seatSling').position()
    // The mount pins the capsule centre, which the rig draws the PELVIS at, so
    // this is the hip: a hand's width into the sling rather than hovering over
    // it or buried in the frame.
    //
    // The drawn result AND the authored mount, which now agree to a
    // millimetre. They did not until ADR 0096: `deriveUpright` re-solidified
    // the seated capsule every tick, the floor ejected a third-submerged
    // 1.75 m capsule, and the rider floated 10 cm above its own seat — so the
    // mount carried a measured fudge instead of its geometry. Pinned tightly
    // BECAUSE it is exact now: any drift back toward a fudge is a regression.
    const slingTop = sling[1] + 0.0175
    expect(hip[1] - slingTop).toBeGreaterThan(0.04)
    expect(hip[1] - slingTop).toBeLessThan(0.09)
    expect(hip[1] - P('chassis').position()[1]).toBeCloseTo(0.165, 2)
    // Hips BACK on the sling: forward of that the arms overshoot the handrims.
    expect(hip[2]).toBeGreaterThan(sling[2])
    // Feet ahead of the hips by about a thigh-plus-shin's reach — the leg
    // triangle WHEELCHAIR_SIT is solved from (see rig/tuning.ts).
    const plate = P('footPlateL').position()
    expect(hip[2] - plate[2]).toBeGreaterThan(0.35)
    expect(hip[2] - plate[2]).toBeLessThan(0.65)
  })

  it('plants a leaver clear of the handrims', async () => {
    const { defs } = await import('../manifest.sim')
    const exit = defs.wheelchair!.seats!.rider!.exit!
    // Handrim plane is |x| 0.318 and the pawn's radius 0.32: un-ghosting any
    // closer puts the rider inside the wheel.
    expect(Math.abs(exit[0])).toBeGreaterThan(0.318 + 0.32)
  })
})

describe('the wheelchair — being hit in it', () => {
  /**
   * A world wired the way the app's Authority wires one, which these two need
   * and the rest of the suite does not: `ctx.unseat()` and `ctx.requestHit()`
   * are REQUESTS — they call out to `world.cfg` and the app turns them into
   * ops. A bare world drops both on the floor, which is how the first pass at
   * this suite convinced itself the seat fix did nothing.
   */
  const boardedWorld = async (): Promise<{
    world: SimWorld
    chair: number
    pawn: number
    step: (n: number, drive?: boolean) => void
    C: (name: string) => { position: () => V3; velocity: () => V3 }
    P: (name: string) => { position: () => V3 }
    occupant: () => number | null
    doll: () => number
  }> => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    let pawn = -1
    world.reconfigure({
      onLocalHitRequest: (req) => {
        const target = world.entities.get(req.target)
        if (target?.def.onHit) seq.submit({ t: 'hit', ...req })
      },
      onLocalUnseat: () => {
        for (const ent of world.entities.values())
          for (const [seatName, who] of Object.entries(ent.occupants)) {
            if (who !== 1) continue
            const sd = ent.def.seats?.[seatName]
            for (const op of unseatOps({
              pawnId: pawn,
              targetId: ent.id,
              seatName,
              client: 1,
              drives: sd?.drives === true,
              despawnOnExit: sd?.despawnOnExit === true,
            }))
              seq.submit(op)
            return
          }
      },
    })
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const chair = seq.spawn('wheelchair', [0, 0.15, 0], qIdent(), 0)
    pawn = seq.spawn('pawn', [4, 1.2, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 150; t++) world.step()
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: chair, client: 1, seat: 'rider' })
    world.step(seq.drain())
    const CE = world.entities.get(chair)!
    const PE = world.entities.get(pawn)!
    return {
      world,
      chair,
      pawn,
      step: (n, drive = true) => {
        for (let t = 0; t < n; t++) {
          const f = neutralInput()
          if (drive) f.move[2] = -1
          world.setInput(1, f)
          world.step(seq.drain())
        }
      },
      C: (name) => CE.ctx.part(name) as never,
      P: (name) => PE.ctx.part(name) as never,
      occupant: () => CE.ctx.seatOccupant('rider'),
      doll: () => (PE.ctx.state as { doll: { mode: number } }).doll.mode,
    }
  }

  /** Land a hit on the rider the way a zombie's swipe does. */
  const swipe = (world: SimWorld, pawn: number, impulse: number, amount = 14): void => {
    const PE = world.entities.get(pawn)!
    const p = PE.ctx.part('body').position()
    PE.def.onHit!(PE.ctx, {
      part: 'body',
      point: [p[0], p[1], p[2]],
      dir: [1, 0, 0],
      amount,
      impulse,
      kind: 'swipe',
      source: 999,
    })
  }

  it('a WALKER rocks the chair and leaves you in it', async () => {
    const r = await boardedWorld()
    r.step(180)
    swipe(r.world, r.pawn, 48) // content/creatures/zombie SWIPE_IMPULSE
    r.step(120)
    expect(r.occupant()).toBe(1)
    expect(r.doll()).toBe(0)
  })

  it('a SUPER throws you out of it, and the chair rolls on without you', async () => {
    const r = await boardedWorld()
    r.step(180)
    const before = Math.hypot(r.C('chassis').velocity()[0], r.C('chassis').velocity()[2])
    expect(before).toBeGreaterThan(1)
    swipe(r.world, r.pawn, 70) // content/creatures/superzombie SWIPE_IMPULSE
    r.step(1)
    // Out of the seat on the edge, not a beat later: the whole bug this
    // pins is a body that stayed nominally seated while it tumbled.
    expect(r.occupant()).toBeNull()
    expect(r.doll()).toBe(1)
    r.step(150)
    // The chair keeps its momentum and coasts — a riderless wheelchair rolling
    // away is the shot, and it is also just what an unbraked chair does.
    const gap = Math.hypot(
      r.C('chassis').position()[0] - r.P('body').position()[0],
      r.C('chassis').position()[2] - r.P('body').position()[2],
    )
    expect(gap).toBeGreaterThan(1)
    expect(r.occupant()).toBeNull()
  })

  it('DEATH takes you out of the seat too — the reported bug', async () => {
    const r = await boardedWorld()
    r.step(180)
    swipe(r.world, r.pawn, 60, 500)
    r.step(1)
    // Before the fix: `doll` went to 1, the seat stayed occupied, and neither
    // `driveDoll` nor the pawn's tick reached the seat pin again — so the
    // corpse simply stopped following. Measured at 6.5 m of separation on the
    // wheelchair and 11.7 m on the truck, which is what "our character stays
    // behind" was.
    expect(r.doll()).toBe(1)
    expect(r.occupant()).toBeNull()
  })

  it('nobody else is locked out of a chair whose rider died in it', async () => {
    const r = await boardedWorld()
    r.step(180)
    swipe(r.world, r.pawn, 60, 500)
    r.step(60)
    // The seat is free the moment the rider leaves it. While it stayed marked
    // occupied by a corpse, the chair was a driven vehicle with a dead driver
    // that no one could take.
    expect(r.occupant()).toBeNull()
  })
})

describe('the wheelchair — kerbs', () => {
  /** Drive at a step of `h` metres and report whether the chair got over it.
   *  The step is a second `ground` slab, offset so its edge lands just ahead
   *  of the chair — a fixed, full-width lip is exactly what a kerb is. */
  const atKerb = async (h: number, lean: boolean): Promise<boolean> => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 4, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    seq.spawn('ground', [0, h, -262], qIdent(), 0) // edge at z = −6
    const chair = seq.spawn('wheelchair', [0, 0.2, 4], qIdent(), 0)
    const pawn = seq.spawn('pawn', [4, 1.4, 4], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) world.step()
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: chair, client: 1, seat: 'rider' })
    world.step(seq.drain())
    const C = world.entities.get(chair)!
    for (let t = 0; t < 900; t++) {
      const f = neutralInput()
      f.move[2] = -1
      if (lean) f.buttons |= Buttons.CROUCH
      world.setInput(1, f)
      world.step()
      if ((C.ctx.part('chassis').position() as V3)[2] < -6.6) return true
    }
    return false
  }

  it('a kerb stops a chair being pushed at it — and the WHEELIE gets it up', async () => {
    // The gradient the move exists for, and the reason it earns a button.
    // 8 cm is a real kerb and it stops a wheelchair dead; leaned back onto the
    // rear wheels, the same chair drives up it. The first cut of the wheelie
    // did NOT do this — the push torque is deliberately weak so its reaction
    // cannot tip the chair, and on a wheelie that constraint is already spent,
    // which is what `WHEELIE_PUSH` says.
    expect(await atKerb(0.08, false), '8 cm, pushed flat').toBe(false)
    expect(await atKerb(0.08, true), '8 cm, on a wheelie').toBe(true)
    expect(await atKerb(0.12, true), '12 cm, on a wheelie').toBe(true)
  }, 60000)

  it('rolls over a lip without needing anything', async () => {
    expect(await atKerb(0.04, false)).toBe(true)
  }, 30000)

  it('does not climb a STAIR — a wheelchair has limits and they are the point', async () => {
    expect(await atKerb(0.22, true)).toBe(false)
  }, 30000)
})

describe('the wheelchair — a chair that has been knocked over', () => {
  /**
   * A world wired the way the app's Authority is, so `onInteract`'s seat
   * REQUEST turns into real ops — this suite is about what E does, so E has to
   * go through the flow it goes through in the game.
   */
  const onFoot = async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    let pawn = -1
    world.reconfigure({
      onLocalSeatRequest: (id, seat) => {
        const ent = world.entities.get(id)
        const sd = ent?.def.seats?.[seat]
        if (!ent || !sd || ent.occupants[seat] !== undefined) return
        for (const op of seatEnterOps({ pawnId: pawn, targetId: id, seat, client: 1, drives: sd.drives === true }))
          seq.submit(op)
      },
    })
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const chair = seq.spawn('wheelchair', [0, 0.15, 0], qIdent(), 0)
    pawn = seq.spawn('pawn', [1.4, 1.2, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) world.step()
    const CE = world.entities.get(chair)!
    const step = (n: number): void => {
      for (let t = 0; t < n; t++) {
        world.setInput(1, neutralInput())
        world.step(seq.drain())
      }
    }
    return {
      world,
      step,
      /** Press E on the chair, the way the pawn's interact does. */
      pressE: (): void => {
        CE.def.onInteract!(CE.ctx, { entityId: pawn, part: '' })
        step(2)
      },
      /** Lay it on its side. */
      knockOver: (): void => {
        const c = CE.ctx.part('chassis').position()
        const rq = qAxisAngle([0, 0, 1], Math.PI * 0.62)
        for (const [n] of CE.partIds) {
          const p = CE.ctx.part(n)
          const q0 = p.position()
          const r = qRotate(rq, [q0[0] - c[0], q0[1] - c[1], q0[2] - c[2]])
          p.setPosition([c[0] + r[0], c[1] + r[1] + 0.4, c[2] + r[2]])
          p.setRotation(rq)
          p.setVelocity([0, 0, 0])
          p.setAngvel([0, 0, 0])
        }
        step(150)
      },
      upright: (): number => qRotate(CE.ctx.part('chassis').rotation() as never, [0, 1, 0])[1],
      occupant: (): number | null => CE.ctx.seatOccupant('rider'),
    }
  }

  it('E STANDS IT UP first, and only then seats you', async () => {
    const r = await onFoot()
    r.knockOver()
    expect(r.upright()).toBeLessThan(0.3)
    r.pressE()
    r.step(90)
    // Nobody climbs into a wheelchair lying on its side. The first press picks
    // it up; the second gets in, which is the order the real gesture has.
    expect(r.upright()).toBeGreaterThan(0.9)
    expect(r.occupant()).toBeNull()
    r.pressE()
    r.step(30)
    expect(r.occupant()).toBe(1)
  })

  it('E on a chair that is standing up just seats you', async () => {
    const r = await onFoot()
    // No regression for the ordinary case: an upright chair takes one press.
    r.pressE()
    r.step(30)
    expect(r.occupant()).toBe(1)
  })
})

describe('the wheelchair — it cannot push itself over', () => {
  const flatOut = async (heave: boolean): Promise<{ upright: number; peak: number }> => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const chair = seq.spawn('wheelchair', [0, 0.15, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [4, 1.2, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) world.step()
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: chair, client: 1, seat: 'rider' })
    world.step(seq.drain())
    const C = world.entities.get(chair)!
    let upright = 9
    let peak = 0
    for (let t = 0; t < 600; t++) {
      const f = neutralInput()
      f.move[2] = -1
      if (heave) f.buttons |= Buttons.BOOST
      world.setInput(1, f)
      world.step()
      upright = Math.min(upright, qRotate(C.ctx.part('chassis').rotation() as never, [0, 1, 0])[1])
      const v = C.ctx.part('chassis').velocity()
      if (t > 200) peak = Math.max(peak, Math.hypot(v[0], v[2]))
    }
    return { upright, peak }
  }

  it('holding the HEAVE from a standstill does not put it on its back', async () => {
    const r = await flatOut(true)
    // THE REGRESSION THIS EXISTS FOR. Four terms feed a stroke's motor torque
    // (the arm, the heave, how close the rim already is, the cadence) and they
    // MULTIPLY — every one was individually reasonable on the day holding
    // Shift from rest walked the chair straight over. The fix is a guard on
    // the OUTCOME (`PITCH_GUARD_AT`), not four more careful numbers.
    expect(r.upright).toBeGreaterThan(0.8)
    expect(r.peak).toBeGreaterThan(3)
  }, 30000)

  it('and neither does flat-out ordinary pushing', async () => {
    const r = await flatOut(false)
    expect(r.upright).toBeGreaterThan(0.9)
    // …while still reaching a real pace. Before the push authority was made to
    // rise as the rim gap closes, the chair crept at its top speed rather than
    // reaching it: 3.0 s to 2 m/s where it now takes 1.4.
    expect(r.peak).toBeGreaterThan(2.2)
  }, 30000)
})

describe('the wheelchair — hills', () => {
  /** Drive squarely up a slab tilted `deg`, and report the height gained.
   *  Aimed by hand first: an unattended chair on a hill rolls and turns, so a
   *  harness that just spawns one is measuring the wrong thing (this suite's
   *  first draft was, and read a 6° climb as a 6° descent). */
  const upSlope = async (deg: number, heave: boolean): Promise<number> => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    const a = (deg * Math.PI) / 180
    const rot = qAxisAngle([1, 0, 0], a)
    seq.spawn('ground', [0, 0, 0], rot, 0)
    const chair = seq.spawn('wheelchair', [0, 0.4, 0], rot, 0)
    const pawn = seq.spawn('pawn', [4, 1.6, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 200; t++) world.step()
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: chair, client: 1, seat: 'rider' })
    world.step(seq.drain())
    const C = world.entities.get(chair)!
    const c = C.ctx.part('chassis').position()
    const dq = qMul(rot, qConj(C.ctx.part('chassis').rotation() as never))
    for (const [n] of C.partIds) {
      const p = C.ctx.part(n)
      p.setPosition(vAdd(c, qRotate(dq, vSub(p.position() as never, c))))
      p.setRotation(qMul(dq, p.rotation() as never))
      p.setVelocity([0, 0, 0])
      p.setAngvel([0, 0, 0])
    }
    world.step()
    const y0 = C.ctx.part('chassis').position()[1]
    for (let t = 0; t < 600; t++) {
      const f = neutralInput()
      f.move[2] = -1
      if (heave) f.buttons |= Buttons.BOOST
      world.setInput(1, f)
      world.step()
    }
    return C.ctx.part('chassis').position()[1] - y0
  }

  it('climbs a wheelchair ramp comfortably', async () => {
    // 1:14 is gentler than the 1:12 an accessibility ramp is built to. Before
    // the grade-scaled push window it was a wall: the push is a third of the
    // cycle and the free-wheeling two thirds gave the hill straight back, so
    // 2° was the ceiling and the report was "you can't go up even a slight
    // upwards angle".
    expect(await upSlope(4, false)).toBeGreaterThan(0.6)
  }, 30000)

  it('climbs a steep one, and the HEAVE is what makes it possible', async () => {
    const plain = await upSlope(10, false)
    const heaved = await upSlope(10, true)
    expect(plain).toBeGreaterThan(0.2)
    expect(heaved).toBeGreaterThan(plain * 1.5)
  }, 60000)

  it('gets harder the steeper it gets, all the way up', async () => {
    // The shape that was asked for: possible everywhere, and progressively
    // more of a grind. 1:4 at a few centimetres a second is a proper struggle,
    // which is what a 1:4 slope in a wheelchair is.
    const gentle = await upSlope(4, false)
    const steep = await upSlope(14, false)
    expect(steep).toBeGreaterThan(0)
    expect(steep).toBeLessThan(gentle)
  }, 60000)
})

describe('the wheelchair — hops and tricks', () => {
  const airRun = async (
    script: (t: number, aloft: boolean, airTicks: number) => { fwd: number; turn: number; btn: number },
    ticks = 460,
  ) => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const chair = seq.spawn('wheelchair', [0, 0.15, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [4, 1.2, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) world.step()
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: chair, client: 1, seat: 'rider' })
    world.step(seq.drain())
    const C = world.entities.get(chair)!
    const base = C.ctx.part('chassis').position()[1]
    let peak = base
    let airTicks = 0
    let yaw = 0
    let last = qRotate(C.ctx.part('chassis').rotation() as never, [0, 0, -1])
    for (let t = 0; t < ticks; t++) {
      const y = C.ctx.part('chassis').position()[1]
      const aloft = y - base > 0.14
      if (aloft) airTicks++
      const sc = script(t, aloft, airTicks)
      const f = neutralInput()
      f.move[2] = -sc.fwd
      f.move[0] = sc.turn
      f.buttons |= sc.btn
      world.setInput(1, f)
      world.step()
      peak = Math.max(peak, C.ctx.part('chassis').position()[1])
      if (aloft) {
        const n = qRotate(C.ctx.part('chassis').rotation() as never, [0, 0, -1])
        yaw += (Math.atan2(last[2] * n[0] - last[0] * n[2], last[0] * n[0] + last[2] * n[2]) * 180) / Math.PI
        last = n
      } else last = qRotate(C.ctx.part('chassis').rotation() as never, [0, 0, -1])
    }
    return {
      air: peak - base,
      aloft: airTicks,
      yaw,
      upright: qRotate(C.ctx.part('chassis').rotation() as never, [0, 1, 0])[1],
      occupant: (): number | null => C.ctx.seatOccupant('rider'),
    }
  }

  const tap = (at: number) => (t: number): number => (t >= at && t < at + 6 ? Buttons.JUMP : 0)

  it('TAP jumps and HOLD brakes, on the same key', async () => {
    const hop = await airRun((t) => ({ fwd: 1, turn: 0, btn: tap(200)(t) }))
    expect(hop.air).toBeGreaterThan(0.25)
    const brake = await airRun((t) => ({ fwd: t < 200 ? 1 : 0, turn: 0, btn: t >= 200 ? Buttons.JUMP : 0 }))
    // A hold is a brake and must never become a jump; a tap is a jump and
    // leaves a few ticks of clamp nobody can feel.
    expect(brake.air).toBeLessThan(0.05)
  }, 30000)

  it('hops HIGHER out of a wheelie — the technique is worth setting up', async () => {
    const flat = await airRun((t) => ({ fwd: 1, turn: 0, btn: tap(200)(t) }))
    const up = await airRun((t) => ({ fwd: 1, turn: 0, btn: (t === 40 ? Buttons.CROUCH : 0) | tap(220)(t) }))
    expect(up.air).toBeGreaterThan(flat.air * 1.8)
  }, 30000)

  it('spins in the air, and lands it', async () => {
    const r = await airRun((t, aloft) => ({
      fwd: 1,
      turn: aloft ? 1 : 0,
      btn: (t === 40 ? Buttons.CROUCH : 0) | tap(220)(t),
    }))
    expect(Math.abs(r.yaw)).toBeGreaterThan(120)
    expect(r.upright).toBeGreaterThan(0.7)
  }, 30000)

  it('hopping while DRIVING is safe — repeatedly', async () => {
    // THE REGRESSION THIS EXISTS FOR. Air pitch shares the throttle's axis, and
    // a player holds the throttle: ungated, every hop taken while driving
    // nose-dived, and four in a row put the chair on its back and the rider on
    // the tarmac. Pitch is gated on the throttle being released at some point
    // in the flight, and an auto-level runs where the control does not.
    const r = await airRun(
      (t) => ({ fwd: 1, turn: 0, btn: t >= 200 && (t - 200) % 90 < 6 ? Buttons.JUMP : 0 }),
      560,
    )
    expect(r.occupant()).toBe(1)
    expect(r.upright).toBeGreaterThan(0.8)
  }, 30000)
})
