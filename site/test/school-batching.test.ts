import { describe, expect, it } from 'vitest'
import { BoxGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Scene, Vector3 } from 'three'
import { batchSchoolInstances, batchSchoolStatics, makeSchoolWindowBatches } from '../../content/scenery/school-batching.view'
import { shareSchoolMaterials } from '../../content/scenery/school-import.view'

describe('School shared import resources', () => {
  it('shares only identical material definitions and keeps extension indices valid', () => {
    const material = { name: 'frame', pbrMetallicRoughness: { roughnessFactor: .8 }, extras: { indoor: true } }
    const json = { materials: [material, structuredClone(material), { ...material, name: 'Light' }],
      meshes: [{ primitives: [{ material: 0 }, { material: 1 }, { material: 2 }, {}] }] }
    expect(shareSchoolMaterials(json)).toBe(1)
    expect(json.meshes[0]!.primitives.map(p => p.material)).toEqual([0, 0, 2, undefined])
    expect(json.materials).toHaveLength(3)
  })

  it('combines complete instance groups while preserving every world transform and floor boundary', () => {
    const root = new Group(), geometry = new BoxGeometry(), material = new MeshBasicMaterial()
    geometry.clearGroups(); root.position.set(4, 0, -8)
    const meshes = [0, 2, 5].map((y, index) => {
      const parent = new Group(); parent.position.set(index * 14, y, 3); parent.rotation.y = .25 * index
      const mesh = new InstancedMesh(geometry, material, 2)
      mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, .2, 0))
      mesh.setMatrixAt(1, new Matrix4().makeTranslation(1, .2, 0))
      root.add(parent); parent.add(mesh); return mesh
    })
    root.updateWorldMatrix(true, true)
    const before = meshes.slice(0, 2).flatMap(mesh => Array.from({length: 2}, (_, i) => {
      const m = new Matrix4(); mesh.getMatrixAt(i, m); return m.premultiply(mesh.matrixWorld)
    }))
    expect(batchSchoolInstances(root)).toEqual({ replaced: 2, batches: 1 })
    const batch = root.children.find(o => o instanceof InstancedMesh) as InstancedMesh
    root.updateWorldMatrix(true, true)
    expect(batch.count).toBe(4); expect(batch.geometry.groups).toHaveLength(1)
    before.forEach((m, i) => { const actual = new Matrix4(); batch.getMatrixAt(i, actual); actual.premultiply(batch.matrixWorld)
      actual.elements.forEach((n, j) => expect(n).toBeCloseTo(m.elements[j]!, 4)) })
    expect(meshes[2]!.parent).not.toBeNull()
  })

  it('keeps hidden, glass and individually coloured instance groups independent', () => {
    const root = new Group(), geometry = new BoxGeometry(), material = new MeshBasicMaterial()
    const hidden = new Group(); hidden.visible = false; root.add(hidden)
    const a = new InstancedMesh(geometry, material, 1), b = new InstancedMesh(geometry, material, 1)
    a.setColorAt(0, new Color('red')); root.add(a); hidden.add(b)
    const glass = new MeshBasicMaterial({ transparent: true })
    root.add(new InstancedMesh(geometry, glass, 1), new InstancedMesh(geometry, glass, 1))
    expect(batchSchoolInstances(root)).toEqual({ replaced: 0, batches: 0 })
    expect(a.parent).toBe(root); expect(b.parent).toBe(hidden)
  })
})

describe('School render batching preserves geometry and interaction transforms', () => {
  it('instances repeated opaque shapes in local cells without changing world placement', () => {
    const root = new Group(), parent = new Group(), geometry = new BoxGeometry(), material = new MeshBasicMaterial()
    root.position.set(4, 0, -8); parent.position.set(1, 2, 3); parent.rotation.y = .3
    root.add(parent)
    const originals = [0, 2].map(x => { const mesh = new Mesh(geometry, material); mesh.position.x = x; parent.add(mesh); return mesh })
    root.updateWorldMatrix(true, true)
    const before = originals.map(m => m.matrixWorld.clone())
    expect(batchSchoolStatics(root)).toEqual({ replaced: 2, batches: 1 })
    const batch = root.children.find(o => o instanceof InstancedMesh) as InstancedMesh
    root.updateWorldMatrix(true, true)
    for (let i = 0; i < 2; i++) {
      const matrix = new Matrix4(); batch.getMatrixAt(i, matrix); matrix.premultiply(batch.matrixWorld)
      matrix.elements.forEach((n, j) => expect(n).toBeCloseTo(before[i]!.elements[j]!, 5))
    }
    expect(batch.geometry.attributes.position!.count).toBe(geometry.attributes.position!.count)
    expect(batch.material).toEqual([material])
  })

  it('keeps glass and hidden content separate while preserving imported instance transforms across cells', () => {
    const root = new Group(), geometry = new BoxGeometry(), opaque = new MeshBasicMaterial(), glass = new MeshBasicMaterial({ transparent: true })
    const a = new Mesh(geometry, opaque), far = new Mesh(geometry, opaque)
    far.position.x = 48
    const panes = [new Mesh(geometry, glass), new Mesh(geometry, glass)]
    const native = new InstancedMesh(geometry, opaque, 3)
    for (let i = 0; i < 3; i++) native.setMatrixAt(i, new Matrix4().makeTranslation(i * 24, 0, 2))
    const hidden = new Group(); hidden.visible = false; hidden.add(new Mesh(geometry, opaque))
    root.add(a, far, ...panes, native, hidden)
    expect(batchSchoolStatics(root)).toEqual({ replaced: 2, batches: 2 })
    expect(native.parent).toBe(root)
    expect(native.count).toBe(3)
    const batches = root.children.filter(o => o instanceof Mesh && (o.userData.schoolCategory || o === native)) as Mesh[]
    const positions: number[][] = []
    for (const batch of batches) {
      if (batch instanceof InstancedMesh) for (let i = 0; i < batch.count; i++) {
        const matrix = new Matrix4(); batch.getMatrixAt(i, matrix)
        positions.push(new Vector3().setFromMatrixPosition(matrix).toArray())
      }
      else positions.push(batch.geometry.boundingBox!.getCenter(new Vector3()).toArray())
    }
    expect(positions).toEqual(expect.arrayContaining([[0, 0, 0], [48, 0, 0], [0, 0, 2], [24, 0, 2], [48, 0, 2]]))
    expect(positions).toHaveLength(5)
    expect(panes.every(p => p.parent === root)).toBe(true)
  })


  it('merges distinct opaque geometry without losing its transformed vertices or material groups', () => {
    const root = new Group(), material = new MeshBasicMaterial()
    const a = new Mesh(new BoxGeometry(1, 2, 3), material), b = new Mesh(new BoxGeometry(2, 1, 1), material)
    a.position.set(1, 1, 1); b.position.set(3, 1, 2); b.rotation.y = .4
    root.add(a, b); root.updateWorldMatrix(true, true)
    const before = [a, b].flatMap(m => {
      const p = m.geometry.attributes.position!
      return Array.from({length: p.count}, (_, i) => new Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).toArray())
    })
    batchSchoolStatics(root)
    const mesh = root.children.find(o => o instanceof Mesh) as Mesh
    const p = mesh.geometry.attributes.position!
    expect(p.count).toBe(before.length)
    before.forEach((v, i) => new Vector3().fromBufferAttribute(p, i).toArray().forEach((n, axis) => expect(n).toBeCloseTo(v[axis]!, 5)))
    expect(mesh.geometry.groups).toHaveLength(1)
    expect(mesh.material).toEqual([material])
  })

  it('shares moving window frames while each leaf moves independently and glass stays visible', () => {
    const scene = new Scene(), geometry = new BoxGeometry(), material = new MeshBasicMaterial()
    const glass = new MeshBasicMaterial({ transparent: true })
    const addLeaf = (x: number) => {
      const holder = new Group(), root = new Group(), frame = new Mesh(geometry, material), pane = new Mesh(geometry, glass)
      root.userData.schoolWindowLeaf = true; holder.position.set(x, 1, -4); frame.position.y = .4
      root.add(frame, pane); holder.add(root); scene.add(holder)
      return { root, holder, frame, pane }
    }
    const a = addLeaf(0), b = addLeaf(3), system = makeSchoolWindowBatches(scene)
    a.frame.updateMatrix(); const local = a.frame.matrix.clone()
    system.update()
    let batch = scene.children.find(o => o instanceof InstancedMesh) as InstancedMesh
    expect(batch.count).toBe(2); expect(a.frame.visible).toBe(false); expect(a.pane.visible).toBe(true)
    const first = new Matrix4(), second = new Matrix4()
    batch.getMatrixAt(1, second)
    a.holder.position.y += .7; a.holder.rotation.y = .2
    system.update(); batch.getMatrixAt(0, first)
    const expected = a.root.matrixWorld.clone().multiply(local)
    first.elements.forEach((n, i) => expect(n).toBeCloseTo(expected.elements[i]!, 5))
    expect(a.frame.parent).toBeNull()
    const unchanged = new Matrix4(); batch.getMatrixAt(1, unchanged)
    expect(unchanged.equals(second)).toBe(true)
    const version = batch.instanceMatrix.version; system.update()
    expect(batch.instanceMatrix.version).toBe(version)
    // A late-bound leaf rebuilds capacity while retaining every previous pose.
    addLeaf(6); system.update()
    batch = scene.children.find(o => o instanceof InstancedMesh) as InstancedMesh
    expect(batch.count).toBe(3)
    b.holder.removeFromParent(); system.update(); batch.getMatrixAt(1, second)
    expect(new Vector3().setFromMatrixScale(second).length()).toBe(0)
  })

  it('freezes static descendants only after their world placement is known', () => {
    const scene = new Scene(), holder = new Group(), root = new Group(), mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
    holder.position.set(4, 0, -8); root.userData.schoolStaticRoot = true; mesh.position.y = 2
    root.add(mesh); holder.add(root); scene.add(holder)
    makeSchoolWindowBatches(scene).update()
    expect(new Vector3().setFromMatrixPosition(mesh.matrixWorld).toArray()).toEqual([4, 2, -8])
    expect(mesh.matrixAutoUpdate).toBe(false); expect(mesh.matrixWorldAutoUpdate).toBe(false)
  })
})
