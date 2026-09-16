/** Model downloads and skeleton cloning can outlast the fixed CPU settle.
 * Keep CPU frames running under the loading cover until bindings drain, then
 * allow a frame for environment-driven presentation to discover them. */
export async function settleModelBindings(
  pending: () => number,
  nextFrame: () => Promise<void>,
  now = () => performance.now(),
  timeoutMs = 30_000,
): Promise<void> {
  const started = now()
  let clearFrames = 0
  while (clearFrames < 2) {
    if (now() - started > timeoutMs) throw new Error('Model preparation timed out waiting for asset bindings')
    await nextFrame()
    clearFrames = pending() === 0 ? clearFrames + 1 : 0
  }
}
