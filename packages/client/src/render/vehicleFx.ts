import type { SimWorld, V3 } from '@schizo/engine'
import type { ViewDef, Views } from '../def'
import { vehicleSlip } from './vehicleSlip'

/**
 * Shared per-frame vehicle FX derivation — the ONE place per-vehicle slip is
 * computed each frame (the emitter/skid/audio systems used to each call
 * vehicleSlip independently) AND the home of the per-wheel HEAT model.
 *
 * Tire HEAT is the premium "gradual burnout" (GTA / racing-sim) mechanic: heat
 * rises with slip past a threshold and cools over time, so smoke thickness and
 * mark darkness — which key off HEAT, not instantaneous slip — BUILD during a
 * sustained drift and LINGER after it ends. (Screech stays on instantaneous
 * slip: it's immediate when the tyre breaks loose.) Render-only, derived from
 * replicated state via vehicleSlip; nothing rides the wire.
 */

// Heat tuning (live-tunable — this sets the whole buildup/lingering character).
// NET heating needs slip > SLIP_ON + HEAT_COOL/HEAT_RISE (≈6.5 m/s) — i.e. a
// genuine slide, not ordinary cornering; below that the tyre only cools. This
// is the first gate that keeps smoke/marks sparing (GTA-like).
const SLIP_ON = 4 // slip (m/s) above which a wheel heats
const HEAT_RISE = 0.16 // heat/s per (m/s of slip over SLIP_ON)
const HEAT_COOL = 0.4 // heat/s cooldown (≈2.5 s from full to cold)

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

/** Pure per-wheel heat step (headless-testable): rise with slip over the
 *  threshold, cool every frame, clamped [0,1]. */
export function integrateHeat(prevHeat: number, slip: number, dt: number): number {
  return clamp01(prevHeat + Math.max(0, slip - SLIP_ON) * HEAT_RISE * dt - HEAT_COOL * dt)
}

export interface WheelFx {
  slip: number
  heat: number // 0..1
  /** True ground point under the wheel, or null when airborne (no marks/dust). */
  contact: V3 | null
  /** Ground normal at the contact (marks lie flat on slopes), or null airborne. */
  normal: V3 | null
  /** Contacted surface tag ('tarmac'/'dirt'/…), or undefined. */
  surface?: string
  /** This wheel has ground contact (down-probe hit). */
  grounded: boolean
}

export interface VehicleFx {
  speed: number
  forwardSpeed: number
  /** Δ forwardSpeed / dt — the exhaust load / backfire-lift proxy. */
  forwardAccel: number
  lateralSlip: number
  grounded: boolean
  wheels: Record<string, WheelFx>
}

interface Track {
  heat: Map<string, number>
  prevForwardSpeed: number
  hasPrev: boolean
}

export class VehicleFxState {
  private state = new Map<number, VehicleFx>()
  private tracks = new Map<number, Track>()
  private wheelCache = new Map<string, string[]>()

  constructor(private views: Views) {}

  /** Recompute every fx-vehicle's derived state + heat. Call FIRST each frame,
   *  before the emitter/skid/audio systems read `get()`. */
  frame(world: SimWorld, dt: number): void {
    this.state.clear()
    const live = new Set<number>()
    for (const ent of world.entities.values()) {
      const view = this.views[ent.defName]
      if (!view || (!view.emitters && !view.skid)) continue
      const slip = vehicleSlip(world, ent, this.wheelsFor(ent.defName, view))
      if (!slip) continue
      const track = this.track(ent.id)
      const forwardAccel = track.hasPrev ? (slip.forwardSpeed - track.prevForwardSpeed) / Math.max(dt, 1e-4) : 0
      track.prevForwardSpeed = slip.forwardSpeed
      track.hasPrev = true
      const wheels: Record<string, WheelFx> = {}
      for (const [name, w] of Object.entries(slip.wheels)) {
        // Heat only builds on the ground — no mid-air burnout. Airborne, it
        // just cools (slip 0), so smoke lingers correctly once wheels land.
        const heat = integrateHeat(track.heat.get(name) ?? 0, w.grounded ? w.slip : 0, dt)
        track.heat.set(name, heat)
        wheels[name] = { slip: w.slip, heat, contact: w.contact, normal: w.normal, surface: w.surface, grounded: w.grounded }
      }
      this.state.set(ent.id, {
        speed: slip.speed,
        forwardSpeed: slip.forwardSpeed,
        forwardAccel,
        lateralSlip: slip.lateralSlip,
        grounded: slip.grounded,
        wheels,
      })
      live.add(ent.id)
    }
    for (const id of this.tracks.keys()) if (!live.has(id)) this.tracks.delete(id)
  }

  get(id: number): VehicleFx | undefined {
    return this.state.get(id)
  }

  private track(id: number): Track {
    let t = this.tracks.get(id)
    if (!t) {
      t = { heat: new Map(), prevForwardSpeed: 0, hasPrev: false }
      this.tracks.set(id, t)
    }
    return t
  }

  /** Union of the wheel names any of this def's fx (skid / emitters / audio)
   *  references — computed once per def. */
  private wheelsFor(defName: string, view: ViewDef): string[] {
    let w = this.wheelCache.get(defName)
    if (!w) {
      const set = new Set<string>()
      if (view.skid) for (const n of view.skid.wheels) set.add(n)
      if (view.emitters) for (const em of Object.values(view.emitters)) for (const n of em.wheels ?? []) set.add(n)
      if (view.audio) for (const em of Object.values(view.audio)) for (const n of em.wheels ?? []) set.add(n)
      w = [...set]
      this.wheelCache.set(defName, w)
    }
    return w
  }
}
