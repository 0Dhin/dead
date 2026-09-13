import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { warmBatches, yieldWarmWork } from '../src/render/warm-batches'

describe('bounded shader queues', () => {
  it('keeps real scene ownership and world transforms while limiting each batch', () => {
    const scene = new Scene()
    const parent = new Group()
    parent.position.set(4, 5, 6)
    scene.add(parent)
    const meshes = Array.from({ length: 19 }, () => new Mesh(new BoxGeometry(), new MeshBasicMaterial()))
    parent.add(...meshes)
    const batches = warmBatches(scene)
    expect(batches.map(b => b.children.length)).toEqual([8, 8, 3])
    expect(batches.flatMap(b => b.children)).toEqual(meshes)
    for (const m of meshes) {
      expect(m.parent).toBe(parent)
      expect(m.matrixWorld.elements.slice(12, 15)).toEqual([4, 5, 6])
    }
    expect(parent.children).toEqual(meshes)
  })

  it('does not compile nested meshes twice', () => {
    const scene = new Scene()
    const roots = Array.from({ length: 10 }, () => new Mesh(new BoxGeometry(), new MeshBasicMaterial()))
    const child = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
    roots[0]!.add(child)
    scene.add(...roots)
    expect(warmBatches(scene).flatMap(b => b.children)).toEqual(roots)
    expect(child.parent).toBe(roots[0])
  })

  it('yields at background priority and pauses new batches in a hidden tab', async () => {
    const events = new EventTarget()
    const doc = Object.assign(events, { hidden: true })
    const postTask = vi.fn(async (fn: () => void) => fn())
    vi.stubGlobal('document', doc)
    vi.stubGlobal('scheduler', { postTask })
    try {
      const pending = yieldWarmWork()
      await Promise.resolve()
      expect(postTask).not.toHaveBeenCalled()
      doc.hidden = false
      events.dispatchEvent(new Event('visibilitychange'))
      await pending
      expect(postTask).toHaveBeenCalledWith(expect.any(Function), { priority: 'background' })
    } finally { vi.unstubAllGlobals() }
  })
})
