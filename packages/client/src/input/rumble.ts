/**
 * Haptics (ADR 0018).
 *
 * Rumble is pure OUTPUT and touches nothing the sim can see, so it sits
 * entirely outside the determinism domain — no stamp, no wire, no replay.
 * What it does have is a scheduling problem that is not obvious until it bites.
 *
 * ── playEffect REPLACES, it does not mix ──────────────────────────────────
 *
 * The Gamepad API has one effect slot per actuator: starting a new effect
 * cancels whatever is playing. So the naive spelling — call it on every event —
 * makes a burst of light taps *erase* a heavy one, and the result is that
 * taking a shotgun round while firing feels like nothing at all. The heavier
 * the moment, the more likely something else is happening during it, which is
 * exactly backwards.
 *
 * Hence the strength gate below: a new effect wins only if it is at least as
 * strong as whatever is still playing. It is two fields and it is the whole
 * reason this is a class rather than a function.
 */

/** Low-frequency (heavy) and high-frequency (light) motor levels, 0..1. */
interface Effect {
  strong: number
  weak: number
  /** Milliseconds. */
  ms: number
}

/**
 * A gunshot: brief and BRIGHT rather than heavy.
 *
 * Weighted to the light motor because that is what reads as a crack; leaning on
 * the heavy motor makes a pistol feel like a door closing. Short enough that a
 * fast semi-auto string stays articulate instead of merging into one buzz.
 */
const SHOT: Effect = { strong: 0.22, weak: 0.55, ms: 70 }

/**
 * Taking damage: the opposite shape — heavy, and long enough to register as an
 * event you did not choose. Scaled by the same `punch` the view-kick uses, so
 * the felt severity and the seen severity cannot drift apart.
 */
const HIT: Effect = { strong: 0.75, weak: 0.3, ms: 180 }

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export interface RumbleTuning {
  enabled: boolean
  /** Scales every effect. 0 is silent, and is the same thing as disabled — a
   *  player who drags it to zero has said what the toggle says. */
  intensity: number
}

/** What a `Gamepad.vibrationActuator` gives us, narrowed to what we call.
 *  Typed structurally because the DOM lib's shape for this has moved more than
 *  once and pinning to it dates the file. */
export interface Actuator {
  playEffect?(type: string, params: Record<string, number>): Promise<unknown>
  reset?(): Promise<unknown> | void
}

/** Phone motor. A pad has vibrationActuator; a thumb has navigator.vibrate. */
export function screenVibrate(): Actuator | null {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  if (!nav || typeof nav.vibrate !== 'function') return null
  return {
    playEffect(_t, p) {
      const mag = Math.max(p.strongMagnitude ?? 0, p.weakMagnitude ?? 0)
      const ms = Math.max(1, Math.round((p.duration ?? 50) * (0.35 + mag * 0.65)))
      nav.vibrate(ms)
      return Promise.resolve()
    },
    reset() {
      nav.vibrate(0)
    },
  }
}

export class Rumble {
  readonly tuning: RumbleTuning = { enabled: true, intensity: 1 }
  /** When the playing effect ends, on the caller's clock. */
  private until = 0
  /** How strong it is, so a lighter one cannot cut it short. */
  private strength = 0

  /**
   * The actuator is fetched per call rather than held, and the supplier is
   * expected to return null when the pad is not the ACTIVE device. That single
   * indirection is what stops a controller buzzing on the desk beside someone
   * playing on the keyboard — a rule that would otherwise have to be repeated
   * at every call site, and forgotten at one of them.
   */
  constructor(private readonly actuator: () => Actuator | null) {}

  /** A weapon may bring its own numbers (ViewDef.shot.rumble) — partial on
   *  purpose, so a gun that only wants to be heavier says one field and
   *  inherits the SHOT shape for the rest. */
  shot(now: number, effect?: { strong?: number; weak?: number; ms?: number }): void {
    this.play(effect ? { ...SHOT, ...effect } : SHOT, 1, now)
  }

  /** `punch` is the view-kick's own 0.5–1.6 severity. */
  hit(punch: number, now: number): void {
    this.play(HIT, punch, now)
  }

  /** Silence it and forget the schedule — on focus loss, disconnect, or a
   *  menu. A pad left buzzing after the window goes away has no way to stop. */
  reset(): void {
    this.until = 0
    this.strength = 0
    const a = this.actuator()
    try {
      void a?.reset?.()
    } catch {
      /* an actuator that refuses to stop is not worth taking the frame down */
    }
  }

  private play(e: Effect, scale: number, now: number): void {
    if (!this.tuning.enabled || this.tuning.intensity <= 0) return
    const a = this.actuator()
    if (!a?.playEffect) return
    const strong = clamp01(e.strong * scale)
    const weak = clamp01(e.weak * scale)
    const s = Math.max(strong, weak)
    // The gate. Equal strength is allowed through so a repeated shot retriggers
    // rather than being swallowed by its own predecessor.
    if (now < this.until && s < this.strength) return
    this.until = now + e.ms
    this.strength = s
    try {
      void a
        .playEffect('dual-rumble', {
          duration: e.ms,
          startDelay: 0,
          strongMagnitude: clamp01(strong * this.tuning.intensity),
          weakMagnitude: clamp01(weak * this.tuning.intensity),
        })
        // Rejects on an actuator that is busy or does not support the type,
        // and an unhandled rejection here would log on every shot.
        ?.catch?.(() => {})
    } catch {
      /* some drivers throw synchronously instead of rejecting */
    }
  }
}
