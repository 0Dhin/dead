import { describe, expect, it } from 'vitest'
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3 } from 'three'
import { installSchoolBundles, makeSchoolBundles } from '../../content/scenery/school-bundles.view'

describe('School cached rendering', () => {
  it('preserves nested world placement and native instances, including frozen map transforms', () => {
    const root = new Group(), parent = new Group(), geometry = new BoxGeometry(), material = new MeshBasicMaterial()
    root.position.set(4, 0, -8); parent.position.set(2, 1, 3); parent.rotation.y = .4; parent.scale.setScalar(2)
    const mesh = new InstancedMesh(geometry, material, 2)
    mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 0))
    mesh.setMatrixAt(1, new Matrix4().makeTranslation(3, 0, 0))
    root.add(parent); parent.add(mesh); root.updateWorldMatrix(true, true)
    const before = mesh.matrixWorld.clone(), instances = mesh.instanceMatrix.array.slice()
    root.traverse(o => { o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false })
    const cells = makeSchoolBundles(root)
    expect(cells).toHaveLength(1)
    expect(mesh.matrixWorld.elements).toEqual(before.elements)
    expect(mesh.instanceMatrix.array).toEqual(instances)
    expect(mesh.frustumCulled).toBe(false)
    expect(cells[0]!.bounds.containsPoint(new Vector3().setFromMatrixPosition(before))).toBe(true)
  })

  it('leaves glass, hidden objects, shadow casters and custom draw callbacks on their normal path', () => {
    const root = new Group(), geometry = new BoxGeometry(), material = new MeshBasicMaterial()
    const glass = new Mesh(geometry, new MeshBasicMaterial({ transparent: true }))
    const caster = new Mesh(geometry, material); caster.castShadow = true
    const custom = new Mesh(geometry, material); custom.onBeforeRender = () => {}
    const hidden = new Mesh(geometry, material); hidden.visible = false
    const clock = new Mesh(geometry, material); clock.userData.schoolCategory = 'clock'
    root.add(glass, caster, custom, hidden, clock)
    expect(makeSchoolBundles(root)).toHaveLength(0)
    expect(root.children).toEqual([glass, caster, custom, hidden, clock])
  })

  it('culls complete cells and invalidates recorded visibility/material changes', () => {
    const scene = new Scene(), root = new Group(), geometry = new BoxGeometry(), material = new MeshBasicMaterial()
    const front = new Mesh(geometry, material), behind = new Mesh(geometry, material)
    front.position.z = -10; behind.position.z = 30; root.add(front, behind); scene.add(root)
    const camera = new PerspectiveCamera(60, 1, .1, 100); camera.updateMatrixWorld()
    let preparing = false
    const cells = installSchoolBundles(scene, root, () => preparing)
    const renderer = { shadowMap: { enabled: true, type: 1 } } as Parameters<typeof scene.onBeforeRender>[0]
    const render = () => scene.onBeforeRender(renderer, scene, camera, geometry, material, null as never)
    render()
    const frontCell = cells.find(c => c.members.some(m => m.mesh === front))!
    const behindCell = cells.find(c => c.members.some(m => m.mesh === behind))!
    expect(frontCell.group.visible).toBe(true); expect(behindCell.group.visible).toBe(false)
    const version = frontCell.group.version
    front.visible = false; render(); expect(frontCell.group.version).toBeGreaterThan(version)
    const hiddenVersion = frontCell.group.version
    render(); expect(frontCell.group.version).toBe(hiddenVersion)
    material.needsUpdate = true; render(); expect(frontCell.group.version).toBeGreaterThan(hiddenVersion)
    behindCell.group.frustumCulled = false; render(); expect(behindCell.group.visible).toBe(true)
    behindCell.group.frustumCulled = true; preparing = true
    render(); const warmVersion = frontCell.group.version
    expect(behindCell.group.visible).toBe(true)
    render(); expect(frontCell.group.version).toBeGreaterThan(warmVersion)
    preparing = false; const finalWarmVersion = frontCell.group.version; render()
    expect(frontCell.group.version).toBeGreaterThan(finalWarmVersion)
    expect(behindCell.group.visible).toBe(false)
  })
})
