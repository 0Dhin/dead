import { describe, expect, it } from 'vitest'
import { settleModelBindings } from '../src/render/prepare-models'

describe('model readiness before shader preparation', () => {
  it('waits for a binding that takes more than three CPU frames and gives presentation its final frame', async () => {
    let frame = 0, pending = 2, presented = false
    await settleModelBindings(() => pending, async () => {
      frame++
      if (frame === 5) pending--
      if (frame === 9) pending--
      if (frame === 10) presented = true
    })
    expect(frame).toBe(10)
    expect(presented).toBe(true)
  })
  it('observes work discovered by the first CPU frame even if the queue starts empty', async () => {
    let frame = 0, pending = 0
    await settleModelBindings(() => pending, async () => {
      frame++
      if (frame === 1) pending = 1
      if (frame === 4) pending = 0
    })
    expect(frame).toBe(5)
  })
  it('bounds a binding which never completes', async () => {
    let clock = 0
    await expect(settleModelBindings(() => 1, async () => { clock += 10 }, () => clock, 30))
      .rejects.toThrow('Model preparation timed out')
  })
})
