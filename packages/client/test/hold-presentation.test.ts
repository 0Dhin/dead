import { expect, it, vi } from 'vitest'
import { holdPresentation } from '../src/render/hold-presentation'

it('copies before insertion, survives source resizing, and releases its backing store', () => {
  const calls: string[] = []
  const window = { addEventListener: vi.fn(), removeEventListener: vi.fn() }
  const cover = {
    width: 0, height: 0, style: {} as Record<string, string>,
    setAttribute: vi.fn(), remove: vi.fn(),
    getContext: () => ({ drawImage: () => { calls.push('copy') } }),
  }
  const source = {
    width: 1920, height: 1080,
    ownerDocument: { createElement: () => cover, defaultView: window },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 540 }),
    after: () => { calls.push('insert') },
  }
  const release = holdPresentation(source as unknown as HTMLCanvasElement)
  expect(calls).toEqual(['copy', 'insert'])
  source.width = 960
  expect(cover.width).toBe(1920)
  expect(cover.style.width).toBe('960px')
  release()
  expect(cover.remove).toHaveBeenCalledOnce()
  expect([cover.width, cover.height]).toEqual([0, 0])
  expect(window.removeEventListener).toHaveBeenCalledWith('resize', window.addEventListener.mock.calls[0]![1])
})
