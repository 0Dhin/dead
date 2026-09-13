import { Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_MORPH } from '@schizo/engine'
import { AvatarCrowd } from '../src/render/avatar-crowd'

vi.mock('../src/render/avatar', async (original) => ({
  ...await original<typeof import('../src/render/avatar')>(),
  avatarsEnabled: () => true,
}))

describe('crowd preparation shares in-flight builds', () => {
  it('waits for a lazy build already in progress before declaring the crowd ready', async () => {
    const crowd = new AvatarCrowd(new Scene(), { pawn: { avatar: { src: 'pawn.vrm' }, rig: {} } } as never,
      {} as never, async () => { throw new Error('unused') })
    const internal = crowd as unknown as {
      build: () => Promise<void>
      startBuild: (name: string, morph: typeof DEFAULT_MORPH) => Promise<void>
    }
    let finish!: () => void
    const job = new Promise<void>(resolve => { finish = resolve })
    const build = vi.spyOn(internal, 'build').mockReturnValue(job)
    const lazy = internal.startBuild('pawn', DEFAULT_MORPH)
    let ready = false
    const prepare = crowd.prewarm({ entities: new Map() } as never).then(() => { ready = true })
    await Promise.resolve()
    expect(ready).toBe(false)
    expect(build).toHaveBeenCalledOnce()
    finish()
    await Promise.all([lazy, prepare])
    expect(ready).toBe(true)
    expect(build).toHaveBeenCalledOnce()
  })
})
