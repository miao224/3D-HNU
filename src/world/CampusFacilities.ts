import {
  BoxGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, Quaternion, TorusGeometry, Vector3,
} from 'three'
import type { BufferGeometry, Material } from 'three'
import { Model } from '../core/Model'
import type { SolidBox, Vec3 } from '../types/world'
export type LampAssembly = readonly [number, number, number, number, number, number, number, number, number]

const white = 0xfffdf5, navy = 0x144566, blue = 0x137c9a, steel = 0x54727c
const orange = 0xff5724, warm = 0xfff3b1, dark = 0x263b47
type Site = { origin: Vec3; yaw: number }

function place(group: Group, model: Mesh<BufferGeometry, Material>, sites: Site[]) {
  if (!sites.length) {
    model.geometry.dispose()
    model.material.dispose()
    return
  }
  const batch = new InstancedMesh(model.geometry, model.material, sites.length)
  const matrix = new Matrix4()
  for (const [index, { origin, yaw }] of sites.entries()) {
    matrix.makeRotationY(yaw).setPosition(...origin)
    batch.setMatrixAt(index, matrix)
  }
  batch.name = model.name
  batch.castShadow = model.castShadow
  batch.receiveShadow = model.receiveShadow
  group.add(batch)
}

function hoop(group: Group, sites: Site[]) {
  const model = new Model()
  model.box(navy, [0, .14, 0], [.92, .28, 1.08])
  model.box(blue, [0, .32, 0], [.8, .08, .9])
  model.box(steel, [0, 1.65, -.393], [.21, 2.8, .21])
  model.box(navy, [0, 1.25, -.393], [.37, 1.94, .37])
  model.box(blue, [0, 1.25, -.588], [.33, 1.82, .035])
  for (const y of [.5, 1.93, 2.08]) model.box(white, [0, y, -.393], [.378, .043, .43])
  for (const s of [-1, 1]) {
    model.rod(blue, [s * .3, .34, .36], [s * .084, 1.57, -.29], .059)
    model.rod(white, [0, 2.3, -.393], [s * .37, 3.37, -1.96], .064)
    model.rod(steel, [0, 3.22, -.75], [s * .65, 3.72, -1.956], .034)
    model.box(white, [s * .905, 3.453, -2.015], [.048, 1.11, .082])
    model.box(white, [0, 3.453 + s * .534, -2.015], [1.855, .048, .082])
    model.box(white, [s * .295, 3.31, -2.044], [.043, .45, .016])
    model.box(white, [0, 3.31 + s * .225, -2.044], [.63, .04, .016])
  }
  model.rod(navy, [0, 2.64, -.394], [0, 3.42, -1.955], .118)
  model.box(blue, [0, 2.907, -2.015], [1.85, .085, .095])
  model.box(orange, [0, 3.044, -2.126], [.156, .082, .19])
  model.add(new TorusGeometry(.228, .021, 8, 36), orange, [0, 3.049, -2.414], [Math.PI / 2, 0, 0])
  // Twelve knotted diamonds taper into a free bottom loop.
  for (let level = 0; level < 4; level++) {
    const knot = (i: number, j: number): Vec3 => {
      const t = (i + (j % 2) * .5) * Math.PI / 6
      const r = [.225, .202, .153, .129, .138][j]
      return [Math.cos(t) * r, 3.04 - j * .104, -2.414 + Math.sin(t) * r]
    }
    for (let i = 0; i < 12; i++) for (const shift of [0, level % 2 ? 1 : -1]) {
      model.rod(white, knot(i, level), knot(i + shift, level + 1), .0055)
    }
  }
  model.add(new TorusGeometry(.138, .0055, 5, 24), white, [0, 2.624, -2.414], [Math.PI / 2, 0, 0])
  place(group, model.build('Court hoops · frame, rim and net'), sites)
  const glass = new Mesh(new BoxGeometry(1.79, 1.02, .032).translate(0, 3.453, -2.015),
    new MeshBasicMaterial({ color: 0x8ee4ff, opacity: .32, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true }))
  glass.name = 'Court hoops · tempered glass'
  place(group, glass, sites)
}

function goals(group: Group, posts: SolidBox[]) {
  const sites: Site[] = []
  for (let i = 0; i + 1 < posts.length; i += 2) {
    const [x, y, z] = posts[i].position, [u, , v] = posts[i + 1].position
    sites.push({ origin: [(x + u) / 2, y - 1.22, (z + v) / 2], yaw: Math.atan2(v - z, x - u) + (i ? Math.PI : 0) })
  }
  const model = new Model()
  model.rod(white, [-3.66, 2.44, 0], [3.66, 2.44, 0], .068)
  model.rod(white, [-3.66, .038, 1.98], [3.66, .038, 1.98], .038)
  for (const s of [-3.66, 3.66]) {
    model.rod(white, [s, 0, 0], [s, 2.44, 0], .068)
    model.rod(white, [s, 2.44, 0], [s, 2.44, .78], .042)
    model.rod(white, [s, 2.44, .78], [s, .038, 1.98], .042)
    model.rod(white, [s, .038, 0], [s, .038, 1.98], .042)
    for (let n = 1; n < 15; n++) {
      const z = n * .132
      model.rod(white, [s, 0, z], [s, Math.min(2.44, (1.98 - z) * 2.03), z], .006)
    }
  }
  for (let n = 0; n <= 48; n++) {
    const x = 7.32 * (n / 48 - .5)
    model.rod(white, [x, 2.44, 0], [x, 2.44, .78], .0065)
    model.rod(white, [x, 2.44, .78], [x, 0, 1.98], .0065)
  }
  for (let n = 1; n <= 22; n++) {
    const y = Math.min(2.44, 2.44 * n / 17), z = 1.98 - n * 1.2 / 17 - Math.max(0, n - 17) * .06
    model.rod(white, [-3.66, y, z], [3.66, y, z], .0065)
    if (n < 17) for (const x of [-3.66, 3.66]) model.rod(white, [x, y, 0], [x, y, z], .006)
  }
  place(group, model.build('Football goals · tubular frame and cord'), sites)
}

function lights(group: Group, sites: Site[], tower: boolean) {
  const model = new Model(), h = tower ? 23 : 8
  model.add(new CylinderGeometry(tower ? .112 : .064, tower ? .21 : .12, h, 12), steel, [0, h / 2, 0])
  model.add(new CylinderGeometry(.2, .27, .43, 12), dark, [0, .215, 0])
  const cols = tower ? 5 : 2, rows = tower ? 3 : 1
  for (let j = 0; j < rows; j++) {
    const y = h + j * .76
    model.box(dark, [0, y, 0], [cols * .72, .103, .13])
    for (let i = 0; i < cols; i++) {
      const x = (i - (cols - 1) / 2) * .72
      model.box(steel, [x, y, .165], [.67, .51, .26], [.39, 0, 0])
      model.box(warm, [x, y - .061, .296], [.58, .43, .06], [.39, 0, 0])
    }
  }
  if (tower) {
    for (const x of [-1.5, 1.5]) model.rod(steel, [0, h - 2, 0], [x, h, 0], .064)
    for (const x of [-.31, .31]) model.rod(steel, [x, 1, -.22], [x, h + 1.7, -.22], .03)
    for (let y = 1; y < h; y += .45) model.box(steel, [0, y, -.22], [.65, .04, .09])
  }
  place(group, model.build(tower ? 'Stadium lamp towers' : 'Court floodlights'), sites)
}

function benches(group: Group, sites: Site[]) {
  const model = new Model()
  for (const x of [-.83, .83]) {
    model.box(dark, [x, .21, 0], [.079, .42, .46])
    model.box(steel, [x, .51, -.225], [.078, .62, .064], [-.1, 0, 0])
  }
  for (let i = 0; i < 5; i++) model.box(i % 2 ? 0xa86138 : 0xc68b53, [0, .44, i * .104 - .18], [2.2, .06, .092])
  for (const y of [.58, .71, .84]) model.box(0xb97543, [0, y, -.2], [2.2, .11, .053], [-.1, 0, 0])
  place(group, model.build('Sideline slatted benches'), sites)
}

function streetLamps(group: Group, assemblies: readonly LampAssembly[]) {
  if (!assemblies.length) return
  const footGeo = new CylinderGeometry(.9, 1, 1, 10)
  const shaftGeo = new CylinderGeometry(1, 1.12, 1, 10)
  const armGeo = new CylinderGeometry(1, 1, 1, 8)
  const housingGeo = new BoxGeometry(1, 1, 1)
  const headGeo = new BoxGeometry(1, 1, 1)
  const footMat = new MeshBasicMaterial({ color: steel })
  const shaftMat = new MeshBasicMaterial({ color: dark })
  const armMat = new MeshBasicMaterial({ color: steel })
  const housingMat = new MeshBasicMaterial({ color: dark })
  const headMat = new MeshBasicMaterial({ color: warm })
  const foot = new InstancedMesh(footGeo, footMat, assemblies.length)
  const shaft = new InstancedMesh(shaftGeo, shaftMat, assemblies.length)
  const arm = new InstancedMesh(armGeo, armMat, assemblies.length)
  const housing = new InstancedMesh(housingGeo, housingMat, assemblies.length)
  const head = new InstancedMesh(headGeo, headMat, assemblies.length)
  foot.name = 'Street lamps · grounded feet'
  shaft.name = 'Street lamps · tapered shafts'
  arm.name = 'Street lamps · curved arms'
  housing.name = 'Street lamps · housings'
  head.name = 'Street lamps · heads'
  const a = new Vector3(), b = new Vector3(), d = new Vector3(), mid = new Vector3()
  const q = new Quaternion(), matrix = new Matrix4()
  for (const [i, lamp] of assemblies.entries()) {
    const [x, ground, z, height, radius, hx, hy, hz, footRadius] = lamp
    matrix.makeScale(footRadius / .9, .18, footRadius / .9).setPosition(x, ground + .09, z)
    foot.setMatrixAt(i, matrix)
    matrix.makeScale(radius, height, radius).setPosition(x, ground + height / 2, z)
    shaft.setMatrixAt(i, matrix)
    a.set(x, ground + height, z); b.set(hx, hy - .08, hz); d.subVectors(b, a)
    mid.copy(a).add(b).multiplyScalar(.5); q.setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize())
    matrix.compose(mid, q, new Vector3(.055, d.length(), .055)); arm.setMatrixAt(i, matrix)
    matrix.makeScale(.34, .18, .25).setPosition(hx, hy - .08, hz); housing.setMatrixAt(i, matrix)
    matrix.makeScale(.34, .07, .52).setPosition(hx, hy, hz); head.setMatrixAt(i, matrix)
  }
  group.add(foot, shaft, arm, housing, head)
}

/** Every instance is anchored by its measured physical counterpart. */
export function campusFacilities(boxes: SolidBox[], assemblies: readonly LampAssembly[] = []) {
  const group = new Group()
  group.name = 'South Campus sports facilities'
  function sites(tag: string, aimX?: number, aimZ = 0): Site[] {
    return boxes.filter(b => b.tag === tag).map(({ position: [x, y, z], halfExtents, rotationY }) => ({
      origin: [x, y - halfExtents[1], z], yaw: aimX === undefined ? rotationY ?? 0 : Math.atan2(aimX - x, aimZ - z),
    }))
  }
  hoop(group, sites('facility-base'))
  goals(group, boxes.filter(b => b.tag === 'goal-upright'))
  lights(group, sites('light-pole', 239, -47), false)
  lights(group, sites('floodlight-tower', 161, -91), true)
  benches(group, sites('bench'))
  streetLamps(group, assemblies)
  return group
}
