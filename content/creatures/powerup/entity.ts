/**
 * A drop — a hovering orb you walk into. Hub-driven: it reads pawn
 * positions, so a neutral tick would fork on jitter. There is no view.ts:
 * the prim colour IS the look, which is the whole entity in one file. The
 * three kinds share this one def.
 */
import { defineEntity, dSin, sphere } from '@schizo/engine'
import { BUFF_DAMAGE, BUFF_KILL, BUFF_SLOW, grantBuff } from '../powerups'

const PICK_R = 1.5 // m — walk over it, don't hunt for a pixel
const LINGER = 2700 // 45 s on the ground then gone
const BOB = 0.14 // m
const HOVER = 0.9 // m — chest height, not a pebble
const BOB_RATE = 0.12

const COLOR: Record<number, number> = {
  [BUFF_KILL]: 0xffd24a,
  [BUFF_DAMAGE]: 0xff6a2a,
  [BUFF_SLOW]: 0x7ad7ff,
}

const kindOf = (params: { kind?: unknown }): number => {
  const k = params.kind
  return typeof k === 'number' && (k === BUFF_KILL || k === BUFF_DAMAGE || k === BUFF_SLOW) ? k : BUFF_KILL
}

export default defineEntity({
  hubDriven: true,
  parts: (params) => ({
    body: {
      geometry: sphere(0.22),
      color: COLOR[kindOf(params)] ?? COLOR[BUFF_KILL],
      sensor: true,
      gravityScale: 0,
      lockRotations: true,
      linearDamping: 4,
      extraMass: 1,
    },
  }),
  state: (params) => ({ kind: kindOf(params), age: 0 }),
  onTick(ctx) {
    const st = ctx.state as { kind: number; age: number }
    st.age++
    if (st.age > LINGER) {
      ctx.despawn()
      return
    }
    const body = ctx.part('body')
    const p = body.position()
    body.setPosition([p[0], HOVER + BOB * dSin(st.age * BOB_RATE), p[2]])
    body.setVelocity([0, 0, 0])
    const r2 = PICK_R * PICK_R
    for (const id of ctx.entityIds('pawn')) {
      const cap = ctx.body({ entityId: id, part: 'body' })
      if (!cap) continue
      const mp = cap.position()
      const dx = mp[0] - p[0]
      const dz = mp[2] - p[2]
      if (dx * dx + dz * dz <= r2) {
        grantBuff(ctx, st.kind)
        ctx.despawn()
        return
      }
    }
  },
})
