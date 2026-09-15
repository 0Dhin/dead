import { Box3, Group, MeshBasicMaterial, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { ViewDef } from '@schizo/client/def'
import scooterUrl from './scooter.glb?url'
import { SCOOTER_SCALE } from '../scooter-fit'
import { schoolMapWanted } from '../../world/map-choice'

// Keep headless manifest/pose imports free of browser asset requests.
const requested = typeof location !== 'undefined' && (schoolMapWanted(location.search) || location.pathname.endsWith('/scooter-fit.html'))
const gltf = requested ? await new GLTFLoader().loadAsync(scooterUrl) : null
const model = new Group(), orient = new Group()
if (gltf) {
const bounds = new Box3().setFromObject(gltf.scene), center = bounds.getCenter(new Vector3())
gltf.scene.position.set(-center.x, -bounds.min.y - .6, -center.z)
orient.rotation.y = Math.PI; orient.add(gltf.scene); model.add(orient)
orient.scale.setScalar(SCOOTER_SCALE)
model.userData.scooterVisual = true
}
export default {
  material: () => new MeshBasicMaterial({ visible: false }),
  model: { make: () => {
    if (!gltf) throw new Error('Scooter model requires browser asset loading')
    return { scene: model, animations: [] }
  }, root: 'chassis', hideParts: 'all' },
} satisfies ViewDef
