import { qIdent, type SpawnSubmitter } from '@schizo/engine'

const HORDE_DEFAULT = 100
const PLATFORM_Z = 6
const PLATFORM_DECK_TOP = 3.0

export function bootstrap(s: SpawnSubmitter, opts?: { horde?: number }): void {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
  s.spawn('platform', [0, 0, PLATFORM_Z], qIdent(), 0)
  s.spawn('deagle', [-1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z - 0.8], qIdent(), 0)
  s.spawn('combat-pistol', [-1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z + 0.8], qIdent(), 0)
  s.spawn('rifle', [1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z + 0.8], qIdent(), 0)
  s.spawn('warehouse', [0, 0, -40], qIdent(), 0)
  s.spawn('carpark', [-56, 0, 22], qIdent(), 0)
  s.spawn('workshop', [50, 0, -22], qIdent(), 0)
  s.spawn('office', [40, 0, 36], qIdent(), 0)

  // Wave director owns the zombie population now. Removed the legacy
  // bootstrap horde so it can't inflate census counts, hide wave progress,
  // or tank iGPU frame time on startup.
  const TOTAL = Math.max(0, Math.round(opts?.horde ?? HORDE_DEFAULT))
  s.spawn('truck', [10, 0.7, -8], qIdent(), 0)
  s.spawn('trailer', [10, 0.5, -2], qIdent(), 0)
  s.spawn('director', [0, 0, 0], qIdent(), 0, { target: TOTAL })
}
