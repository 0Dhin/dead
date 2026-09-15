import { qAxisAngle, qMul, type EntityDef, type Q4, type V3 } from '@schizo/engine'

// Keep the source identity available to manifest validation when a site
// composes display behavior around an otherwise copy-portable item.
const sources = new WeakMap<EntityDef, EntityDef>()
export function pickupDisplaySource(def: EntityDef): EntityDef {
  return sources.get(def) ?? def
}

interface DisplayState {
  home: V3
  base: Q4
  last: Q4
  tick: number
  released: boolean
}

/** Opt-in staging for loose pickups. The physical target follows the display,
 * so the normal interaction ray hits the item where it is drawn. Once used,
 * carried or knocked out of its display, ordinary item physics take over. */
export function withPickupDisplay(def: EntityDef): EntityDef {
  const wrapped: EntityDef = {
    ...def,
    onTick(ctx) {
      def.onTick?.(ctx)
      if (ctx.params.pickupDisplay !== true) return
      const body = ctx.part('body')
      let display = ctx.state.pickupDisplay as DisplayState | undefined
      if (!display) {
        const p = body.position(), rot = body.rotation()
        display = { home: [p[0], p[1] + .3, p[2]], base: rot, last: rot, tick: ctx.tick, released: false }
        ctx.state.pickupDisplay = display
      } else if (!display.released) {
        const p = body.position(), r = body.rotation()
        // Gear and carry pins are applied by the engine after scripts. A
        // changed position/orientation releases the display on the next tick,
        // so dropping it cannot snap it back to its original desk or roof.
        const moved = p.some((v, i) => Math.abs(v - display!.home[i]!) > .08)
        const dot = Math.abs(r.reduce((sum, v, i) => sum + v * display!.last[i]!, 0))
        if (moved || dot < .995) display.released = true
      }
      if (display.released) return
      const yaw = ((ctx.tick - display.tick) % 1200) / 1200 * Math.PI * 2
      display.last = qMul(qAxisAngle([0, 1, 0], yaw), display.base)
      body.setPosition(display.home)
      body.setRotation(display.last)
      body.setVelocity([0, 0, 0])
      body.setAngvel([0, 0, 0])
    },
    ...(def.onUse ? { onUse(ctx, wielder) {
      const display = ctx.state.pickupDisplay as DisplayState | undefined
      if (display) display.released = true
      def.onUse!(ctx, wielder)
    } } : {}),
  }
  sources.set(wrapped, pickupDisplaySource(def))
  return wrapped
}
