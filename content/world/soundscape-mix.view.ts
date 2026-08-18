/**
 * Pure mix math for the world soundscape — no three, no assets, so a
 * headless test can pin the crossfade without spinning up WebAudio.
 *
 * Why equal-power (cos/sin) and not a linear 1−t / t: two uncorrelated
 * beds at 0.5+0.5 linear are ~3 dB hot at the midpoint, which is the
 * "someone turned the world up for a second" bump a loop join makes.
 * Cosine keeps perceived loudness flat across the handoff.
 */

/** t = 0 is fully the outgoing bed, t = 1 is fully the incoming one. */
export function equalPowerFade(t: number): { out: number; inn: number } {
  const x = t < 0 ? 0 : t > 1 ? 1 : t
  const a = x * Math.PI * 0.5
  return { out: Math.cos(a), inn: Math.sin(a) }
}

/**
 * Gains for a current bed of `duration` seconds that has been playing
 * for `elapsed` seconds, with a `fade` second overlap into the next bed.
 *
 * `nextShouldPlay` flips on the frame the overlap begins — the caller
 * starts the incoming voice on that edge and then just follows the gains.
 */
export function crossfadeGains(
  elapsed: number,
  duration: number,
  fade: number,
): { current: number; next: number; nextShouldPlay: boolean } {
  const fadeWin = fade > 0 ? fade : 0
  const remaining = duration - elapsed
  if (remaining > fadeWin) return { current: 1, next: 0, nextShouldPlay: false }
  if (remaining <= 0) return { current: 0, next: 1, nextShouldPlay: true }
  const { out, inn } = equalPowerFade(1 - remaining / fadeWin)
  return { current: out, next: inn, nextShouldPlay: true }
}
