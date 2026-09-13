/** Copy immediately after a submitted frame, before a preset resizes the
 * WebGPU canvas or replaces its passes. No explicit encoding or CPU pixel reads: one
 * canvas copy covers incomplete preparation draws, underneath the live HUD.
 * The returned release frees the temporary backing store on every exit. */
export function holdPresentation(source: HTMLCanvasElement): () => void {
  const cover = source.ownerDocument.createElement('canvas')
  cover.width = source.width
  cover.height = source.height
  const context = cover.getContext('2d')
  if (!context) throw new Error('Cannot retain the graphics transition frame')
  context.drawImage(source, 0, 0)
  cover.setAttribute('aria-hidden', 'true')
  cover.style.cssText = 'position:fixed;pointer-events:none;z-index:1;'
  const fit = (): void => {
    const rect = source.getBoundingClientRect()
    cover.style.left = `${rect.left}px`
    cover.style.top = `${rect.top}px`
    cover.style.width = `${rect.width}px`
    cover.style.height = `${rect.height}px`
  }
  fit()
  source.after(cover)
  const window = source.ownerDocument.defaultView
  window?.addEventListener('resize', fit)
  return () => {
    window?.removeEventListener('resize', fit)
    cover.remove()
    cover.width = cover.height = 0
  }
}
