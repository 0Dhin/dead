import { box, defineEntity, Buttons, qAxisAngle, qRotate, dSin, type V3, type Ctx } from '@schizo/engine'
import { scooterMountPosition } from '../scooter-mount'
import { SCOOTER_SCALE as SIZE, SCOOTER_HALF as HALF, SCOOTER_DECK as DECK, BOARD_TICKS, KICK_TICKS, EXIT_TICKS, RECOVER_TICKS, ScooterPhase as Phase, ScooterBits as Bits, smoothBand } from '../scooter-fit'

type State = { yaw: number; prevButtons: number; justMounted: boolean; speed: number; phase: number; clock: number; steer: number; light: boolean; side: number; start: V3; exit: V3; ready: boolean }
const local = (ctx: Ctx, p: V3) => ctx.part('chassis').pointToWorld(p)
const mounted = (): V3 => [0, .875 + DECK - HALF, -.02]
function clearExit(ctx: Ctx, side: number, exclude?: number) {
  const start = local(ctx, [0, .4, .075]), end = local(ctx, [side * .65, .4, .075])
  const d: V3 = [end[0] - start[0], 0, end[2] - start[2]]
  if (ctx.raycast(start, [d[0] / .65, 0, d[2] / .65], .95, { excludeSensors: true, exclude })) return false
  const ground = ctx.raycast([end[0], end[1] + .4, end[2]], [0, -1, 0], 1.3, { excludeSensors: true, exclude })
  return !!ground && Math.abs(ground.point[1] - (ctx.part('chassis').position()[1] - HALF)) < .16
}
export default defineEntity({
  parts: {
    chassis: { geometry: box(.44 * SIZE, 1.2 * SIZE, 1.22 * SIZE), density: 22, extraMass: 12, lockRotations: true, friction: .025, frictionCombine: 'min', restitution: 0, ccd: true, surface: 'metal' },
    // A real moving seat anchor carries the pawn through boarding and exit.
    riderMount: { geometry: box(.01, .01, .01), sensor: true, gravityScale: 0, lockRotations: true, lockTranslations: true },
  },
  seats: { rider: { part: 'riderMount', mount: [0, 0, 0], riderHalf: .875, exit: [0, 0, 0], drives: true, posture: 'scooter', ejectImpulse: 65 } },
  state: (): State => ({ yaw: 0, prevButtons: 0, justMounted: false, speed: 0, phase: Phase.PARKED, clock: 0, steer: 0, light: false, side: 1, start: [0, .875 - HALF, .075], exit: [.65, .875 - HALF, .075], ready: false }),
  takeOnInteract: true,
  onInteract(ctx, by) {
    const st = ctx.state as State
    if (ctx.seatOccupant('rider') !== null || st.phase !== Phase.PARKED) return
    const body = ctx.body({ entityId: by.entityId, part: by.part || 'body' }), chassis = ctx.part('chassis')
    if (!body) return
    const p = body.position(), start = scooterMountPosition(p, chassis)
    if (!start) return
    const side = start[0] < 0 ? -1 : 1
    if (!clearExit(ctx, side, by.entityId)) return
    st.start = start; st.side = side
    ctx.part('riderMount').setPosition(p); ctx.part('riderMount').setRotation(chassis.rotation())
    ctx.requestSeat('rider')
  },
  onPossess(ctx) {
    const st = ctx.state as State
    st.justMounted = true; st.phase = Phase.BOARD; st.clock = 0; st.ready = false
  },
  onTick(ctx) {
    const st = ctx.state as State, body = ctx.part('chassis'), input = ctx.input(), riding = ctx.possessor() !== null
    if (st.justMounted) { st.prevButtons = input.buttons; st.justMounted = false }
    if (!riding) { st.phase = Phase.PARKED; st.ready = false }
    if ((input.buttons & Buttons.LIGHT) && !(st.prevButtons & Buttons.LIGHT)) st.light = !st.light
    const velocity = body.velocity(), forward = qRotate(body.rotation(), [0, 0, -1])
    const speed = velocity[0] * forward[0] + velocity[2] * forward[2]
    let braking = !riding || !!(input.buttons & Buttons.JUMP) || st.phase === Phase.BOARD || st.phase === Phase.EXIT || st.phase === Phase.RECOVER
    const demand = riding && !braking ? -input.move[2] : 0
    if (st.phase === Phase.RIDE && Math.abs(speed) < .15 && !demand) st.ready = false
    if (st.phase === Phase.RIDE && demand > 0 && !st.ready && clearExit(ctx, st.side)) { st.phase = Phase.KICK; st.clock = 0 }
    if (st.phase === Phase.KICK && (braking || demand <= 0)) { st.phase = Phase.RECOVER; st.clock = 0; st.ready = false; braking = true }
    const phase = st.phase, progress = st.clock / (phase === Phase.BOARD ? BOARD_TICKS : phase === Phase.EXIT ? EXIT_TICKS : phase === Phase.RECOVER ? RECOVER_TICKS : KICK_TICKS)
    let target = demand * (demand < 0 ? 2.5 : 8.33)
    if (phase === Phase.RIDE && demand > 0 && !st.ready) target = 0
    if (phase === Phase.KICK) target = progress < .25 ? 0 : Math.min(1.35, (progress - .25) * 3)
    const acceleration = braking ? 12 : demand === 0 ? 2.5 : phase === Phase.KICK ? 2.1 : 3.4
    st.speed = speed + Math.sign(target - speed) * Math.min(Math.abs(target - speed), acceleration / 60)
    const turnTarget = braking || phase !== Phase.RIDE ? 0 : input.move[0] * .42
    st.steer += (turnTarget - st.steer) * .12
    st.yaw -= st.steer * Math.min(1, Math.abs(st.speed) / 1.5) * Math.sign(st.speed) * 3.7 / 60
    const rot = qAxisAngle([0, 1, 0], st.yaw), direction = qRotate(rot, [0, 0, -1])
    body.setRotation(rot); body.setAngvel([0, 0, 0]); body.setVelocity([direction[0] * st.speed, velocity[1], direction[2] * st.speed])
    let seat = mounted()
    if (phase === Phase.BOARD) {
      const side: V3 = [st.side * .46, .875 - HALF, .075]
      const walk = smoothBand(progress, 0, .24), hop = smoothBand(progress, .24, .96)
      seat = st.start.map((v, i) => (v + (side[i]! - v) * walk) * (1 - hop) + seat[i]! * hop) as V3
      seat[1] += dSin(Math.PI * hop) * .075
    } else if (phase === Phase.EXIT) {
      const shift = smoothBand(progress, .08, .9)
      seat = seat.map((v, i) => v + (st.exit[i]! - v) * shift) as V3
      seat[1] += dSin(Math.PI * shift) * .04
    }
    const mount = ctx.part('riderMount')
    mount.setPosition(local(ctx, seat)); mount.setRotation(rot); mount.setVelocity([0, 0, 0]); mount.setAngvel([0, 0, 0])
    if (riding && phase === Phase.RIDE && (input.buttons & Buttons.INTERACT) && !(st.prevButtons & Buttons.INTERACT) && Math.abs(speed) < .35) {
      const side = clearExit(ctx, st.side) ? st.side : clearExit(ctx, -st.side) ? -st.side : 0
      if (side) { st.side = side; st.exit = [side * .65, .875 - HALF, .075]; st.phase = Phase.EXIT; st.clock = 0 }
    }
    // The render adapter reads only these replicated intent lanes, not script state.
    const flags = Math.round(Math.min(1, progress) * 1023) | (Math.round((st.steer / .42 + 1) * 127) << 10) | (braking ? Bits.BRAKE : 0) | (st.light ? Bits.LIGHT : 0) | (st.side < 0 ? Bits.LEFT : 0)
    ctx.setAnim(phase, flags)
    if (st.phase === phase && phase !== Phase.PARKED && phase !== Phase.RIDE) {
      st.clock++
      if (phase === Phase.BOARD && st.clock >= BOARD_TICKS) { st.phase = Phase.RIDE; st.clock = 0 }
      if (phase === Phase.KICK && st.clock >= KICK_TICKS) { st.phase = Phase.RIDE; st.clock = 0; st.ready = true }
      if (phase === Phase.RECOVER && st.clock >= RECOVER_TICKS) { st.phase = Phase.RIDE; st.clock = 0 }
      if (phase === Phase.EXIT && st.clock >= EXIT_TICKS) { ctx.unseat(); st.phase = Phase.PARKED; st.clock = 0 }
    }
    st.prevButtons = input.buttons
  },
})
