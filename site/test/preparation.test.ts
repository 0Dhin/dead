import { describe, expect, it, vi } from 'vitest'
import { enterPreparedMode } from '../preparation'
import { MODE_WARM_AFTER_SEED } from '../../content/modes/kit.view'
import { seedSurvival } from '../../content/modes/survival'

describe('startup work is reused by mode selection', () => {
  it('does not start the survival director before shared preparation finishes or warm it again', async () => {
    let finish!: () => void
    const ready = new Promise<void>(resolve => { finish = resolve })
    const seed = vi.fn(() => true)
    const warm = vi.fn(async () => {})
    const entering = enterPreparedMode(ready, seed, MODE_WARM_AFTER_SEED.survival, warm)
    await Promise.resolve()
    expect(seed).not.toHaveBeenCalled()
    finish()
    await entering
    expect(seed).toHaveBeenCalledOnce()
    expect(warm).not.toHaveBeenCalled()
  })

  it('warms after a sandbox field is actually seeded', async () => {
    const order: string[] = []
    await enterPreparedMode(Promise.resolve(), () => { order.push('seed'); return true },
      MODE_WARM_AFTER_SEED.sandbox, async () => { order.push('warm') })
    expect(order).toEqual(['seed', 'warm'])
  })

  it('does not continue after failed preparation or rejected seeding', async () => {
    const seed = vi.fn(() => true)
    const warm = vi.fn(async () => {})
    await expect(enterPreparedMode(Promise.reject(new Error('load failed')), seed, true, warm)).rejects.toThrow('load failed')
    expect(seed).not.toHaveBeenCalled()
    await expect(enterPreparedMode(Promise.resolve(), () => false, true, warm)).rejects.toThrow('could not be started')
    expect(warm).not.toHaveBeenCalled()
  })

  it('pins the reason survival needs no second scene compile', () => {
    const spawn = vi.fn()
    seedSurvival({ spawn } as never, 100)
    expect(spawn).toHaveBeenCalledOnce()
    expect(spawn.mock.calls[0]![0]).toBe('director')
  })
})
