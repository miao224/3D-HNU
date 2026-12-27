import {
  BufferGeometry, CylinderGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial,
  SphereGeometry, TorusGeometry, type ColorRepresentation,
} from 'three'
import { Model } from './geometry'
import type { Vec3 } from '../types/world'

const ink = 0x19212e, steel = 0x414e61, brushed = 0x8798a7, edge = 0xbcd0d7
const bark = 0x763b32, walnut = 0xae5039, coral = 0xed8854, red = 0xcd2741, gold = 0xffc553, cream = 0xffebc3
const boreY = .099
export const MUZZLE_Z = -.795

// Octagonal cross-sections along the barrel. Separate normals at the bevels
// keep the highlights sharp even on a small screen. All dimensions are metres.
type Section = [z: number, y: number, width: number, height: number]
function shell(...sections: Section[]) {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = []
  const rings = sections.map(([z, y, w, h]) => {
    const x = w / 2, a = y - h / 2, b = y + h / 2, r = Math.min(w, h) * .2
    return [[-x + r, a, z], [x - r, a, z], [x, a + r, z], [x, b - r, z],
      [x - r, b, z], [-x + r, b, z], [-x, b - r, z], [-x, a + r, z]]
  })
  function face(vertices: number[][]) {
    const k = positions.length / 3
    for (let i = 0; i < vertices.length; i++) {
      positions.push(...vertices[i])
      uvs.push(0, 0)
      if (i > 1) indices.push(k, k + i - 1, k + i)
    }
  }
  for (let i = 1; i < rings.length; i++) {
    const a = rings[i - 1], b = rings[i]
    for (let j = 0; j < 8; j++) {
      const n = (j + 1) % 8
      face([a[j], a[n], b[n], b[j]])
    }
  }
  face(rings[0].reverse())
  face(rings[rings.length - 1])
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** The campus blossom is inlaid on both sides of the receiver. */
function blossom(model: Model, sign: number) {
  const x = sign * .0438
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * .4 * i
    model.add(new SphereGeometry(1, 6, 4).scale(.002, .008, .0046), cream,
      [x, .079 + .009 * Math.cos(a), -.053 + .009 * Math.sin(a)], [a, 0, 0])
  }
  model.add(new CylinderGeometry(.0048, .0048, .003, 10), gold, [x * 1.04, .079, -.053], [0, 0, Math.PI / 2])
}

function action(model: Model) {
  const tube = (color: ColorRepresentation, y: number, front: number, rear: number, r: number, open = false) => {
    model.add(new CylinderGeometry(r, r, rear - front, 14, 1, open), color,
      [0, y, (front + rear) / 2], [Math.PI / 2, 0, 0])
  }
  model.add(shell([-.26, .078, .068, .081], [-.226, .078, .086, .106],
    [.017, .078, .086, .106], [.062, .077, .07, .081]), steel, [0, 0, 0])
  model.box(ink, [0, .029, -.111], [.06, .015, .204])
  tube(ink, boreY, MUZZLE_Z + .016, -.232, .023)
  tube(steel, boreY, MUZZLE_Z, MUZZLE_Z + .056, .025, true)
  tube(gold, boreY, -.762, -.756, .0258)
  tube(red, boreY, -.753, -.737, .0254)
  tube(0x080e19, boreY, -.791, -.783, .021)
  model.add(new TorusGeometry(.021, .004, 6, 16), brushed, [0, boreY, MUZZLE_Z])
  tube(steel, .044, -.693, -.233, .018)
  tube(ink, .044, -.702, -.661, .022)
  tube(gold, .044, -.699, -.691, .0226)
  for (const z of [-.667, -.286]) {
    model.add(shell([z - .009, .071, .051, .107], [z + .009, .071, .051, .107]), steel, [0, 0, 0])
  }
  // Vented steel shroud, raised ribs, notched rear sight and luminous bead.
  tube(brushed, boreY, -.646, -.253, .0275)
  for (let i = 0; i < 10; i++) {
    const z = -.622 + i * .038
    for (const s of [-1, 1]) {
      model.box(ink, [s * .0214, .115, z], [.004, .012, .024], [0, 0, s * .63])
    }
  }
  model.box(ink, [0, .128, -.402], [.018, .007, .608])
  model.box(gold, [0, .132, -.412], [.004, .002, .577])
  model.box(ink, [0, .126, -.125], [.042, .018, .219])
  for (let i = 0; i < 9; i++) model.box(brushed, [0, .136, -.225 + .021 * i], [.049, .008, .013])
  for (const s of [-1, 1]) {
    model.box(ink, [.017 * s, .144, -.035], [.012, .023, .022])
    model.box(cream, [.017 * s, .149, -.023], [.006, .003, .002])
  }
  model.box(ink, [0, .128, -.75], [.018, .019, .035])
  model.add(new SphereGeometry(.008, 10, 6), 0xff5b34, [0, .144, -.75])
  model.add(new SphereGeometry(.004, 8, 5), gold, [0, .145, -.744])

  for (const s of [-1, 1]) {
    model.box(red, [s * .0432, .08, -.116], [.003, .04, .204])
    model.box(gold, [s * .0434, .055, -.103], [.003, .005, .216])
    model.box(ink, [s * .045, .083, -.151], [.004, .027, .125])
    model.box(brushed, [s * .0474, .087, -.153], [.002, .015, .102])
    model.box(edge, [s * .0487, .092, -.153], [.001, .003, .094])
    for (const z of [-.218, .006]) {
      model.add(new CylinderGeometry(.005, .005, .005, 8), gold, [s * .043, .078, z], [0, 0, Math.PI / 2])
    }
    blossom(model, s)
  }
  // Enclosed guard and curved brass trigger, clear of the grip.
  const guard: Vec3[] = [[0, .026, -.107], [0, -.009, -.096], [0, -.018, -.078],
    [0, -.018, -.04], [0, -.007, -.021], [0, .025, -.02]]
  for (let i = 1; i < guard.length; i++) model.rod(ink, guard[i - 1], guard[i], .005)
  model.rod(gold, [0, .025, -.066], [0, .004, -.057], .004)
  model.rod(gold, [0, .004, -.057], [0, -.005, -.064], .004)
}

function stock(model: Model) {
  // Angled palm grip with a flared end, flowing comb and padded butt.
  model.add(shell([-.034, 0, .052, .057], [.036, 0, .058, .073], [.11, 0, .06, .064]),
    walnut, [0, .054, -.014], [1.17, 0, 0])
  model.box(bark, [0, -.049, .03], [.056, .014, .073], [-.4, 0, 0])
  model.add(shell([.034, .075, .064, .073], [.113, .067, .055, .063],
    [.183, .068, .062, .096], [.337, .022, .078, .152]), walnut, [0, 0, 0])
  model.add(shell([.119, .095, .056, .023], [.18, .109, .065, .025],
    [.308, .093, .074, .024]), coral, [0, 0, 0])
  model.add(shell([.325, .026, .078, .149], [.339, .022, .08, .153]), gold, [0, 0, 0])
  model.add(shell([.339, .022, .081, .156], [.363, .021, .078, .155],
    [.37, .021, .062, .139]), ink, [0, 0, 0])
  model.add(shell([.061, .075, .068, .078], [.083, .073, .066, .076]), red, [0, 0, 0])
  for (const s of [-1, 1]) {
    model.box(bark, [s * .034, .051, .242], [.004, .012, .136], [.17, s * .051, 0])
    model.box(gold, [s * .035, .057, .242], [.004, .003, .138], [.17, s * .051, 0])
    for (let i = 0; i < 4; i++) model.box(coral, [s * .029, -.034 + i * .016, .026 - i * .006],
      [.002, .005, .036], [-.4, 0, 0])
  }
}

function forend(model: Model) {
  model.add(shell([-.598, .041, .057, .055], [-.577, .041, .079, .07],
    [-.421, .041, .085, .074], [-.383, .041, .067, .065]), bark, [0, 0, 0])
  for (let i = 0; i < 8; i++) {
    const z = -.575 + .02 * i
    model.add(shell([z, .041, .084, .076], [z + .004, .041, .09, .08],
      [z + .016, .041, .09, .08]), i % 2 ? coral : 0xd67245, [0, 0, 0])
  }
  model.add(shell([-.417, .041, .09, .08], [-.398, .041, .083, .076]), red, [0, 0, 0])
  model.add(shell([-.401, .041, .085, .077], [-.396, .041, .083, .076]), gold, [0, 0, 0])
}

/** Bake all trim into three indexed draws. The pump is the only moving part.
 * Mesh copies reference the same three buffers and two materials. */
export class ShotgunParts {
  private readonly metal = new MeshStandardMaterial({ vertexColors: true, metalness: .36, roughness: .42 })
  private readonly wood = new MeshStandardMaterial({ vertexColors: true, roughness: .69 })
  readonly action = this.bake(action, 'receiver-barrel-rail', this.metal)
  readonly stock = this.bake(stock, 'walnut-stock-grip', this.wood)
  readonly forend = this.bake(forend, 'pump-forend', this.wood)

  private bake(draw: (model: Model) => void, name: string, material: MeshStandardMaterial) {
    const model = new Model()
    draw(model)
    const baked = model.build(name)
    baked.material.dispose()
    const part = new Mesh(baked.geometry, material)
    part.name = name
    part.geometry.userData.shared = material.userData.shared = true
    part.geometry.computeBoundingSphere()
    return part
  }

  dispose() {
    this.action.geometry.dispose()
    this.stock.geometry.dispose()
    this.forend.geometry.dispose()
    this.metal.dispose()
    this.wood.dispose()
  }
}
