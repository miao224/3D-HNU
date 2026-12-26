import { Box3, CylinderGeometry, Group, SphereGeometry, TorusGeometry, Vector3 } from 'three'
import type { Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { PropCatalogItem, Vec3 } from '../types/world'
import { Model, disposeTree } from './geometry'

// Dimensions are full extents. These are also playable with the empty Wave 0 world.
export const defaultProps: PropCatalogItem[] = [
  { id: 'bike', name: '自行车', fallbackShape: 'bike', scale: 1, colliderSize: [1.72, 1.05, .55] },
  { id: 'trashbin', name: '垃圾桶', fallbackShape: 'trashbin', scale: 1, colliderSize: [.58, .92, .56] },
  { id: 'bench', name: '长椅', fallbackShape: 'bench', scale: 1, colliderSize: [1.85, .94, .68] },
  { id: 'cone', name: '路锥', fallbackShape: 'cone', scale: 1, colliderSize: [.47, .72, .47] },
  { id: 'stall', name: '小摊', fallbackShape: 'stall', scale: 1, colliderSize: [2.2, 2.24, 1.2] },
  { id: 'planter', name: '花盆', fallbackShape: 'planter', scale: 1, colliderSize: [.98, 1.03, .98] },
  { id: 'desk', name: '课桌', fallbackShape: 'desk', scale: 1, colliderSize: [1.18, .8, .72] },
  { id: 'chair', name: '椅子', fallbackShape: 'chair', scale: 1, colliderSize: [.54, .88, .54] },
  { id: 'extinguisher', name: '灭火器', fallbackShape: 'extinguisher', scale: 1, colliderSize: [.32, .78, .32] },
  { id: 'box-stack', name: '箱子', fallbackShape: 'box-stack', scale: 1, colliderSize: [.72, .9, .72] },
  { id: 'dispenser', name: '饮水机', fallbackShape: 'dispenser', scale: 1, colliderSize: [.58, 1.46, .58] },
  { id: 'bookshelf', name: '书架', fallbackShape: 'bookshelf', scale: 1, colliderSize: [1.12, 1.92, .38] },
  { id: 'locker', name: '储物柜', fallbackShape: 'locker', scale: 1, colliderSize: [1.18, 1.82, .48] },
  { id: 'coffee-table', name: '茶几', fallbackShape: 'coffee-table', scale: 1, colliderSize: [1.18, .54, .7] },
]

const steel = 0x304858
const cream = 0xffecd4
const pine = 0x26847e
const teak = 0xb46d41

function bicycle(model: Model) {
  for (const x of [-.54, .54]) {
    model.add(new TorusGeometry(.31, .033, 6, 24), 0x273542, [x, .34, 0])
    model.add(new TorusGeometry(.276, .012, 6, 24), 0xaac6d8, [x, .34, 0])
    for (let i = 0; i < 6; i++) {
      const dx = .27 * Math.cos(i * Math.PI / 6)
      const dy = .27 * Math.sin(i * Math.PI / 6)
      model.rod(0x93a7b7, [x - dx, .34 - dy, 0], [x + dx, .34 + dy, 0], .005)
    }
  }
  const axle: Vec3 = [-.044, .274, .03]
  const seat: Vec3 = [-.235, .818, .03]
  const fork: Vec3 = [.386, .795, .03]
  const rear: Vec3 = [-.54, .34, .03]
  for (const [a, b] of [[axle, seat], [axle, rear], [rear, seat], [seat, fork], [axle, fork]]) {
    model.rod(0x2cb5cc, a, b, .024)
  }
  model.rod(steel, [.54, .34, .03], [.328, .993, .03], .024)
  model.rod(steel, [.328, .993, -.27], [.328, .993, .27], .026)
  model.box(steel, [-.22, .842, .03], [.246, .066, .135])
  model.add(new CylinderGeometry(.095, .095, .035, 12), steel, axle, [Math.PI / 2, 0, 0])
  model.box(0xbacacc, [.542, .828, .016], [.21, .165, .32])
}

function fallback(prop: PropCatalogItem): Object3D {
  const model = new Model()
  switch (prop.fallbackShape) {
    case 'bike': bicycle(model); break
    case 'cone':
      model.box(steel, [0, .035, 0], [.48, .07, .48])
      for (let i = 0; i < 5; i++) {
        model.add(new CylinderGeometry(.149 - i * .028, .177 - i * .028, .132, 12),
          i % 2 ? 0xfff9ed : 0xf65722, [0, .136 + i * .132, 0])
      }
      break
    case 'bench':
      for (const sign of [-1, 1]) {
        model.box(steel, [sign * .69, .215, 0], [.1, .43, .51])
        model.box(steel, [sign * .69, .647, -.274], [.088, .5, .082], [-.14, 0, 0])
      }
      for (let i = 0; i < 4; i++) model.box(i % 2 ? teak : 0xd89156, [0, .445, i * .15 - .2], [1.86, .069, .129])
      for (let i = 0; i < 2; i++) model.box(teak, [0, .664 + .162 * i, -.245 - .024 * i], [1.86, .136, .066], [-.14, 0, 0])
      break
    case 'planter':
      model.add(new CylinderGeometry(.45, .31, .56, 12), 0xdf8968, [0, .28, 0])
      model.add(new CylinderGeometry(.48, .47, .098, 12), 0xf7bb86, [0, .548, 0])
      for (let i = 0; i < 10; i++) {
        const x = Math.cos(i * 2.4) * .3
        const z = Math.sin(i * 2.4) * .3
        model.add(new SphereGeometry(.206, 8, 5), i % 2 ? 0x579e56 : 0x78c466, [x, .7 + (i % 3) * .064, z])
        model.add(new SphereGeometry(.071, 6, 4), i % 2 ? 0xff6d8c : 0xffdf65, [x, .904 + (i % 3) * .05, z])
      }
      break
    case 'trashbin':
      model.box(pine, [0, .406, 0], [.53, .812, .49])
      model.box(steel, [0, .048, 0], [.56, .096, .52])
      model.box(steel, [0, .811, 0], [.61, .158, .57])
      model.box(0x59b3a6, [0, .912, 0], [.635, .063, .59])
      for (const sign of [-1, 1]) {
        model.box(0x172731, [0, .807, .287 * sign], [.42, .113, .014])
        model.box(cream, [0, .488, .25 * sign], [.166, .166, .017], [0, 0, Math.PI / 4])
      }
      break
    case 'desk':
      model.box(teak, [0, .71, 0], [1.16, .074, .68])
      model.box(0xd09260, [0, .515, -.238], [1.02, .28, .054])
      for (const x of [-.47, .47]) {
        model.box(steel, [x, .34, 0], [.064, .68, .078])
        model.box(steel, [x, .025, 0], [.089, .05, .56])
        model.box(steel, [x, .65, 0], [.064, .05, .51])
      }
      model.box(0x307681, [-.29, .762, -.07], [.32, .04, .24], [0, .19, 0])
      model.box(cream, [-.29, .77, -.067], [.314, .019, .247], [0, .19, 0])
      break
    case 'chair':
      model.box(teak, [0, .48, 0], [.5, .08, .5])
      model.box(teak, [0, .79, -.22], [.5, .235, .06], [-.11, 0, 0])
      for (const x of [-.19, .19]) {
        model.box(steel, [x, .22, .18], [.045, .44, .045])
        model.box(steel, [x, .375, -.19], [.045, .75, .045])
      }
      break
    case 'extinguisher':
      model.add(new CylinderGeometry(.14, .17, .63, 10), 0xd5493f, [0, .37, 0])
      model.add(new CylinderGeometry(.173, .175, .065, 10), steel, [0, .04, 0])
      model.box(cream, [0, .4, .148], [.18, .215, .024])
      model.box(0xc43939, [0, .444, .162], [.11, .04, .012])
      model.add(new CylinderGeometry(.1, .11, .15, 10), steel, [0, .76, 0])
      model.rod(steel, [-.1, .77, 0], [.1, .86, 0], .025)
      model.rod(steel, [.057, .78, 0], [.197, .654, 0], .021)
      model.rod(steel, [.197, .654, 0], [.197, .266, 0], .021)
      break
    case 'box-stack':
      for (const x of [-.2, .2]) for (const y of [.2, .6]) {
        model.box(y > .4 ? 0xd68e50 : 0xb8754c, [x, y, 0], [.386, .39, .54])
        model.box(0xedbc7e, [x, y, 0], [.069, .399, .546])
        model.box(cream, [x + .097, y + .067, .273], [.09, .064, .008])
      }
      break
    case 'dispenser':
      model.box(0xe9f6f1, [0, .54, 0], [.54, 1.08, .5])
      model.add(new CylinderGeometry(.153, .186, .32, 12), 0x61add1, [0, 1.258, 0])
      for (const y of [1.15, 1.33, 1.41]) model.add(new CylinderGeometry(.189, .189, .027, 12), 0x89cfe8, [0, y, 0])
      model.box(steel, [0, .727, .252], [.355, .346, .024])
      model.box(0x79b7cf, [0, .543, .276], [.38, .046, .14])
      for (const sign of [-1, 1]) model.box(sign > 0 ? 0x55aef3 : 0xfb6860, [sign * .082, .844, .279], [.086, .069, .09])
      break
    case 'bookshelf': {
      const spines = [0x4f808b, 0xba6a57, 0x427267, 0xe6b061, 0x657cac, 0xf1d5a1]
      model.box(teak, [0, .93, -.156], [1.08, 1.86, .045])
      for (const x of [-.526, .526]) model.box(teak, [x, .93, 0], [.068, 1.86, .36])
      for (let level = 0; level <= 5; level++) {
        const y = .045 + level * .36
        model.box(0xdda069, [0, y, 0], [1.036, .044, .366])
        if (level === 5) break
        for (let i = 0; i < 9 - level % 3; i++) {
          const height = .209 + ((i * 3 + level) % 5) * .019
          model.box(spines[(i + level * 2) % spines.length], [-.423 + i * .102, y + .022 + height / 2, .023],
            [.093, height, .242 + (i % 2) * .021])
        }
      }
      break
    }
    case 'locker':
      model.box(steel, [0, .9, 0], [1.12, 1.76, .43])
      for (const x of [-.27, .27]) {
        model.box(0xa4bfca, [x, .9, .226], [.513, 1.66, .035])
        for (const y of [.25, .317, 1.46, 1.53, 1.6]) model.box(steel, [x, y, .247], [.27, .019, .011])
        model.box(steel, [x + .148, .92, .262], [.046, .157, .05])
        model.box(cream, [x, 1.29, .249], [.18, .081, .01])
      }
      break
    case 'coffee-table':
      model.box(teak, [0, .42, 0], [1.14, .09, .66])
      for (const x of [-.42, .42]) for (const z of [-.2, .2]) model.box(steel, [x, .2, z], [.06, .4, .06])
      break
    case 'stall':
      model.box(teak, [0, .446, 0], [1.91, .892, 1])
      model.box(cream, [0, .907, 0], [2.07, .08, 1.12])
      for (const x of [-.897, .897]) for (const z of [-.433, .433]) model.box(steel, [x, 1.521, z], [.055, 1.25, .055])
      for (let i = 0; i < 9; i++) {
        const color = i % 2 ? cream : 0xe6574c
        model.box(color, [(i - 4) * .245, 2.11, 0], [.245, .084, 1.28], [.137, 0, 0])
        model.box(color, [(i - 4) * .245, 1.948, .638], [.245, .164, .044])
      }
      break
  }
  return model.build('disguise-' + prop.fallbackShape)
}

// Imported campus meshes and procedural stand-ins both use the post-scale
// catalog dimensions and the same foot pivot for aiming and placement.
function fit(object: Object3D, size: Vec3): Object3D {
  const bounds = new Box3().setFromObject(object)
  if (bounds.isEmpty()) return object
  const extent = bounds.getSize(new Vector3())
  const offset = bounds.getCenter(new Vector3())
  const model = new Group()
  model.add(object)
  object.position.sub(offset.setY(bounds.min.y))
  model.scale.set(size[0] / (extent.x || 1), size[1] / (extent.y || 1), size[2] / (extent.z || 1))
  return model
}

/** Both human disguises and bots use the same geometry, pivot and dimensions. */
export function propModel(prop: PropCatalogItem, onLoaded?: () => void): Group {
  const root = new Group()
  root.userData.fallback = true
  const placeholder = fit(fallback(prop), prop.colliderSize)
  root.add(placeholder)
  if (prop.url && typeof document !== 'undefined') {
    const url = prop.url
    // The GLB is an optional visual upgrade. A pending load cannot revive a
    // bot from a completed round. Keep the procedural model on load failure.
    void Promise.resolve().then(async () => {
      const base = new URL(import.meta.env.BASE_URL, document.baseURI)
      const asset = new URL(url.replace(/^\//, ''), /^(?:\.\/)?\/?assets\//.test(url) ? base : new URL('assets/campus/', base))
      if (!root.parent || asset.origin !== base.origin) return
      const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(asset.href)
      if (!root.parent || !scene.children.length) {
        disposeTree(scene)
        return
      }
      disposeTree(placeholder)
      root.add(fit(scene, prop.colliderSize))
      root.userData.fallback = false
      onLoaded?.()
    }).catch(() => {})
  }
  return root
}
