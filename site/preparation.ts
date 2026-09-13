/** Reuse startup preparation; only a mode that immediately adds visible
 * entities needs another shader pass after seeding. ADR 0128. */
export async function enterPreparedMode(
  ready: Promise<void>,
  seed: () => boolean,
  warmAfterSeed: boolean,
  warm: () => Promise<void>,
): Promise<void> {
  await ready
  if (!seed()) throw new Error('The selected mode could not be started')
  if (warmAfterSeed) await warm()
}
