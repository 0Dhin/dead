import { describe, expect, it } from 'vitest'
import type { ComputeNode } from 'three/webgpu'
import { PreparedComputes } from '../src/render/prepare-compute'

const node = (name: string) => ({ name }) as ComputeNode
const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0))

describe('startup compute pacing', () => {
  it('holds dispatches while CPU systems settle and preserves dependency order', async () => {
    const calls: string[] = []
    let finish: () => void = () => {}
    const queue = new PreparedComputes(
      n => calls.push((n as ComputeNode).name),
      () => new Promise<void>(resolve => { finish = resolve }),
      async () => { calls.push('yield') },
    )
    queue.begin()
    queue.submit([node('reset'), node('scatter')])
    queue.submit(node('copy-count'))
    expect(calls).toEqual([])
    const done = queue.flush()
    await turn()
    expect(calls).toEqual(['yield', 'reset'])
    finish()
    await turn()
    expect(calls).toEqual(['yield', 'reset', 'yield', 'scatter'])
    finish()
    await turn()
    expect(calls.at(-1)).toBe('copy-count')
    finish()
    await done
    queue.submit(node('live'))
    expect(calls.at(-1)).toBe('live')
  })

  it('cancels undispatched startup work without replaying it in a later warm', async () => {
    const calls: string[] = []
    const queue = new PreparedComputes(n => calls.push((n as ComputeNode).name), async () => {}, async () => {})
    queue.begin()
    queue.submit(node('old'))
    queue.cancel()
    queue.begin()
    queue.submit(node('new'))
    await queue.flush()
    expect(calls).toEqual(['new'])
  })

  it('does not submit dependent work after a GPU failure', async () => {
    const calls: string[] = []
    const queue = new PreparedComputes(n => calls.push((n as ComputeNode).name), async () => { throw new Error('device lost') }, async () => {})
    queue.begin()
    queue.submit([node('first'), node('dependent')])
    await expect(queue.flush()).rejects.toThrow('device lost')
    expect(calls).toEqual(['first'])
    queue.submit(node('live'))
    expect(calls.at(-1)).toBe('live')
  })
})
