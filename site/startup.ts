/** Check the renderer requirement before importing the asset-heavy game.
 * Import failures (including awaited map downloads) otherwise leave the
 * inline loading cover spinning without ever reaching main.ts's catch. */
export async function startGame(
  supported: boolean,
  load: () => Promise<unknown>,
  fail: (message: string) => void,
): Promise<boolean> {
  if (!supported) {
    fail('WebGPU is unavailable in this browser. Update your browser and phone software, or try a supported device.')
    return false
  }
  try {
    await load()
    return true
  } catch (error) {
    console.error('[dead] game module could not load:', error)
    fail('The game could not finish loading. Check your connection and try again. If the page keeps reloading, close other tabs before retrying.')
    return false
  }
}
