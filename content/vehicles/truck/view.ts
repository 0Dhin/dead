// view.ts may import entity.ts (that direction is safe — views key off sim
// data); the builder assembles def+view together, so the base view lives
// there. This file adds the audio, particle effects, and tyre/rim materials.
import { view } from './entity'
import { VehicleFlags } from '../kit'
import type { EmitterDriveState, ViewDef } from '@schizo/client/def'
import { rimMaterial, tireMaterial } from '@schizo/client/materials'

// Engine OVERRUN — a hard throttle-lift at speed while NOT foot-braking (the
// revs drop, unburnt fuel lights in the pipe). The afterfire trigger, shared by
// the flame layers so they pop together. Event-driven, so it's already sparing.
const overrun = (s: EmitterDriveState): boolean =>
  s.possessed && s.forwardAccel < -9 && s.speed > 6 && (s.animFlags & VehicleFlags.BRAKE) === 0

// Tyre + alloy-rim look (schizo ADR-0016 per-part material seam). ONE shared factory
// reference per material, so all four wheels/rims dedupe into a single pool
// (one draw call each). Colours tuned to the truck's dark-rubber palette.
const tire = (): unknown => tireMaterial({ tread: 0x17191c, sidewall: 0x0b0c0e })
const rim = (): unknown => rimMaterial({ metal: 0x9aa2a8, chrome: 0xd2d9df, gap: 0x1e2225 })
const wheelLook: Record<string, () => unknown> = {}
for (const w of ['wFL', 'wFR', 'wRL', 'wRR']) {
  wheelLook[w] = tire
  wheelLook[`${w}Rim`] = rim
}

const truckView = {
  ...view,
  partMaterial: wheelLook,
  // NO AUDIO, deliberately (2026-08-12). The truck used to carry two
  // placeholder synth loops — an engine drone and a tire screech (ASSETS.md
  // always called them stand-ins) — and they were the wrong sounds, so
  // silence beats them until real recordings land. The machinery is
  // untouched and proven: re-adding is an `audio: { … }` block right here,
  // one entry per sound, each with a `drive(s)` returning gain/rate off
  // replicated state (`s.possessed`, `s.speed`, `s.maxWheelSlip`) — see
  // AudioSync and the ViewDef.audio docs, and git for the old block.
  // Burnout smoke + exhaust + backfire — derived from the shared VehicleFxState
  // (tire heat / engine load), nothing on the wire. PREMIUM TIMING: smoke keys
  // off tire HEAT, so it builds through a drift and lingers after. Look knobs —
  // tune live.
  emitters: {
    // Exhaust: a light diesel wisp when a driver's aboard, thickening under
    // engine LOAD (acceleration) + a touch with speed. Rises, curls, fades.
    exhaust: {
      part: 'chassis',
      offset: [-0.6, -0.3, 2.8], // tailpipe, hull frame (world y ≈ 0.44)
      rate: 16,
      life: 1.4,
      buoyancy: 0.55,
      size: [0.09, 0.5],
      color: 0x585856,
      opacity: 0.3,
      spread: 0.22,
      jet: [0, 0.12, 0.8], // drift up-and-back out of the pipe, not straight up
      spin: 0.5,
      sizeJitter: 0.3,
      turbulence: 0.25,
      drive: (s: EmitterDriveState) =>
        s.possessed
          ? 0.07 + Math.min(0.5, Math.max(0, s.forwardAccel) / 8) + Math.min(0.2, Math.abs(s.forwardSpeed) / 30)
          : 0,
    },
    // Afterfire — a proper layered flame out the tailpipe on engine overrun,
    // not a spherical orange scatter. Three synced burst layers, each JETTING
    // back out the pipe (+Z body = rearward): a small near-white CORE, a larger
    // orange FLAME (both emissive → the bloom stack, view.ts threshold 1.15,
    // flashes them), and a dark smoke PUFF trailing behind. Short-lived, tight
    // spread — reads as a crackling backfire, not confetti.
    backfireCore: {
      part: 'chassis',
      offset: [-0.6, -0.26, 2.9],
      rate: 0,
      burstCount: 5,
      life: 0.1,
      size: [0.09, 0.16],
      color: 0xfff0cf, // hot near-white core
      opacity: 1,
      spread: 0.3,
      jet: [0, 0.2, 3.4], // fast, out the back
      emissive: true,
      burst: overrun,
    },
    backfireFlame: {
      part: 'chassis',
      offset: [-0.6, -0.28, 2.98],
      rate: 0,
      burstCount: 8,
      life: 0.22,
      size: [0.13, 0.46],
      color: 0xff5a18, // orange flame body
      opacity: 0.95,
      spread: 0.45,
      jet: [0, 0.35, 2.6],
      emissive: true,
      burst: overrun,
    },
    backfireSmoke: {
      part: 'chassis',
      offset: [-0.6, -0.3, 3.05],
      rate: 0,
      burstCount: 4,
      life: 0.55,
      size: [0.12, 0.5],
      color: 0x2b2622, // dark diesel puff the pop leaves behind
      opacity: 0.4,
      spread: 0.3,
      jet: [0, 0.5, 1.7],
      buoyancy: 0.5,
      soft: true,
      burst: overrun,
    },
    // Tire burnout SMOKE / dust: billowing particles driven by tire HEAT, so it
    // BUILDS during a sustained drift/burnout and LINGERS after. Rotation, size
    // jitter, and turbulence break up the billboards. GROUND-TRUTHED: emits at
    // the wheel's down-probe contact (nothing in the air), `soft` fades it into
    // the ground/truck (no hard billboard seam), and `surfaceColors` keys the
    // colour to what's underfoot — grey burnout rubber on hard ground, tan dust
    // on dirt/sand (and it's an allow-list, so no dust over untagged ground).
    tire: {
      wheels: ['wFL', 'wFR', 'wRL', 'wRR'],
      rate: 40,
      life: 1.1,
      buoyancy: 0.35,
      size: [0.16, 0.85],
      color: 0xdad9d6,
      surfaceColors: { tarmac: 0xdad9d6, concrete: 0xd7d6d2, dirt: 0xb39a74, sand: 0xcbb790, grass: 0xb9b28a },
      soft: true,
      opacity: 0.34,
      spread: 0.5,
      spin: 0.8,
      sizeJitter: 0.35,
      turbulence: 0.55,
      // Heat drives the smoke through a DEADZONE (no wisp until heat clears 0.3,
      // ~¼ s of hard slip) AND a low-SPEED gate (0 below 3 m/s, full by 5) — so
      // light chirps, ordinary slides, and pulling away from a stop (launch
      // wheelspin) raise NOTHING; only a real burnout/drift AT PACE billows.
      // A touch more density with speed on top.
      drive: (s: EmitterDriveState, w?: string) => {
        if (!w) return 0
        const burn = Math.max(0, ((s.wheelHeat[w] ?? 0) - 0.3) / 0.6)
        const pace = Math.max(0, Math.min(1, (s.speed - 3) / 2)) // 0 ≤3 m/s, 1 ≥5
        return burn * pace * (1 + 0.3 * Math.min(1, s.speed / 18))
      },
    },
  },
  // Skid marks: soft-edged, ribbed tyre tracks (puff.skidTexture) alpha-blended
  // as a rubber SCUFF that conforms to the ground normal (flat on slopes) and is
  // laid ONLY at a grounded wheel's probe contact — never in the air. `surfaces`
  // is the per-terrain tint allow-list: dark rubber on tarmac/concrete, a browner
  // rut on dirt, a pale scuff on sand; a wheel over untagged ground lays nothing.
  // SPARING (GTA-like): a HIGH slip threshold + a tire-heat gate mean marks only
  // appear on a real lockup / burnout / hard drift — not routine cornering — and
  // they ramp from a faint scuff to a black line with heat. ~16 s then fade.
  skid: {
    wheels: ['wFL', 'wFR', 'wRL', 'wRR'],
    slipThreshold: 8,
    heatGate: 0.12,
    minSpeed: 3, // no launch-wheelspin marks pulling away from a stop
    width: 0.34,
    life: 16,
    color: 0x2e2723, // fallback tint if a surface isn't in `surfaces`
    surfaces: { tarmac: 0x2e2723, concrete: 0x2b2622, dirt: 0x3a2e22, sand: 0x8a7a5c, grass: 0x3b3a24 },
  },
  // The truck renders as its full hand-authored prim model (fy's).
} satisfies ViewDef
export default truckView
