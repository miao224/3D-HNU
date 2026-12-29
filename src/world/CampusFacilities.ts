import {
  BoxGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, LatheGeometry, Matrix4, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, Quaternion, TorusGeometry, Vector2, Vector3,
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
  // Sleeve seams, foot plates and mounting hardware inside each surveyed
  // base. Keep the target rectangle, rim and net completely clear.
  model.box(0x102c43, [0,.047,0], [.925,.086,1.086])
  model.box(0x376582, [0,.267,0], [.924,.027,1.084])
  model.box(0x1d506e, [0,1.218,-.198], [.294,1.32,.034])
  for (const s of [-1,1]) {
    model.box(steel, [s*.302,.367,.339], [.169,.037,.186])
    model.box(0x256587, [s*.187,1.215,-.392], [.015,1.334,.28])
    model.box(0x5a97a5, [s*.196,1.215,-.502], [.008,1.334,.021])
    model.box(navy, [s*.634,3.712,-1.96], [.193,.143,.072])
    model.box(steel, [s*.37,3.366,-1.968], [.159,.15,.056])
    model.box(white, [s*.635,3.716,-2.042], [.049,.049,.025])
    for (const z of [-.39,.39]) {
      model.add(new CylinderGeometry(.027,.027,.027,6), 0xc2d2d8, [s*.36,.369,z])
    }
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
    model.box(0x263a40, [x,.027,0], [.167,.047,.501])
    model.box(steel, [x,.392,0], [.116,.057,.455])
    model.box(0x6f4327, [x,.708,-.254], [.111,.389,.044])
    for (const z of [-.178,.178]) {
      model.rod(steel, [x,.232,0], [x,.382,z], .026)
      model.add(new CylinderGeometry(.021,.021,.015,6), steel, [x,.056,z])
    }
    for (const y of [.58,.71,.84]) {
      model.add(new CylinderGeometry(.015,.015,.011,6), dark, [x,y,-.17], [Math.PI/2,0,0])
    }
    for (let j = 0; j < 5; j++) {
      model.add(new CylinderGeometry(.013,.013,.008,6), dark, [x,.471,j*.104-.18])
    }
    model.box(dark, [x, .21, 0], [.079, .42, .46])
    model.box(steel, [x, .51, -.225], [.078, .62, .064], [-.1, 0, 0])
  }
  for (let i = 0; i < 5; i++) model.box([0x9e5f37, 0xb97941, 0xa76438, 0xb97845, 0x91532d][i], [0, .44, i * .104 - .18], [2.2, .06, .092])
  for (const y of [.58, .71, .84]) {
    model.box(y === .71 ? 0x99552b : 0xad673a, [0, y, -.2], [2.2, .11, .053], [-.1, 0, 0])
    model.box(0xd19a62, [0,y+.054,-.205], [2.196,.009,.049])
  }
  model.box(dark, [0,.258,0], [1.642,.057,.062])
  place(group, model.build('Sideline slatted benches'), sites)
}

// Radius, height and finish of each ring in the existing instance frame.
// Reuse the five original batches, including the opaque warm diffuser.
function turnedMetal(rows: [number, number, number][]) {
  const geometry = new LatheGeometry(rows.map(([r, y]) => new Vector2(r, y)), 8)
  const colors: number[] = []
  const tints = rows.map(([, , color]) => new Color(color))
  for (let i = 0; i < geometry.getAttribute('position').count; i++) {
    const tint = tints[i % rows.length]
    colors.push(tint.r, tint.g, tint.b)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return geometry
}

function lampHood() {
  const model = new Model()
  model.box(0x20313b, [0, .038, 0], [.363, .078, .536])
  model.box(0x56717b, [0, .093, 0], [.309, .045, .452])
  model.box(0x36464c, [0, .006, -.239], [.135, .198, .094])
  for (const s of [-1, 1]) model.box(0x849093, [s * .17, .004, 0], [.029, .036, .498])
  return model.build('Street lamps · housings')
}

function streetLamps(group: Group, assemblies: readonly LampAssembly[]) {
  if (!assemblies.length) return
  const footGeo = turnedMetal([
    [.9, -.5, dark], [.9, -.29, steel], [.81, -.22, 0x9c9e96], [.81, .23, 0x586b6b],
    [.66, .5, 0x92a09d], [.49, .5, dark],
  ])
  const shaftGeo = turnedMetal([
    [1.22, -.5, dark], [1.22, -.398, 0x3a4f56], [1.24, -.393, 0xb89b61],
    [1.24, -.383, 0xd9bb78], [1.01, -.377, 0x3b4749], [.88, .456, dark],
    [.96, .493, 0x8b9a99], [0, .5, steel],
  ])
  const armGeo = new CylinderGeometry(1, 1, 1, 8, 1, true)
  const hood = lampHood()
  const headGeo = new BoxGeometry(1, 1, 1)
  const footMat = new MeshLambertMaterial({ vertexColors: true })
  const shaftMat = new MeshLambertMaterial({ vertexColors: true })
  const armMat = new MeshLambertMaterial({ color: steel })
  const headMat = new MeshBasicMaterial({ color: warm })
  const foot = new InstancedMesh(footGeo, footMat, assemblies.length)
  const shaft = new InstancedMesh(shaftGeo, shaftMat, assemblies.length)
  const arm = new InstancedMesh(armGeo, armMat, assemblies.length)
  const housing = new InstancedMesh(hood.geometry, hood.material, assemblies.length)
  const head = new InstancedMesh(headGeo, headMat, assemblies.length)
  foot.name = 'Street lamps · grounded feet'
  shaft.name = 'Street lamps · tapered shafts'
  arm.name = 'Street lamps · curved arms'
  housing.name = 'Street lamps · housings'
  head.name = 'Street lamps · heads'
  const a = new Vector3(), b = new Vector3(), d = new Vector3(), mid = new Vector3()
  const courtyard = new Color(0xffefd5), avenue = new Color(0xe0f2ff)
  const q = new Quaternion(), matrix = new Matrix4()
  for (const [i, lamp] of assemblies.entries()) {
    const [x, ground, z, height, radius, hx, hy, hz, footRadius] = lamp
    matrix.makeScale(footRadius / .9, .18, footRadius / .9).setPosition(x, ground + .09, z)
    foot.setMatrixAt(i, matrix)
    matrix.makeScale(radius, height, radius).setPosition(x, ground + height / 2, z)
    shaft.setMatrixAt(i, matrix)
    const tint = height < 5 ? courtyard : avenue
    shaft.setColorAt(i, tint)
    housing.setColorAt(i, tint)
    // The arm ends inside the socket at the back of the shade.
    const yaw = Math.atan2(hx - x, hz - z)
    a.set(x, ground + height - .025, z)
    b.set(hx - .239 * Math.sin(yaw), hy - .024, hz - .239 * Math.cos(yaw))
    d.subVectors(b, a)
    mid.copy(a).add(b).multiplyScalar(.5); q.setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize())
    matrix.compose(mid, q, new Vector3(.055, d.length(), .055)); arm.setMatrixAt(i, matrix)
    // Align the casing and lens with the arm, retaining its measured anchor.
    matrix.makeRotationY(yaw).setPosition(hx, hy, hz)
    housing.setMatrixAt(i, matrix)
    matrix.scale(d.set(.313, .042, .438)).setPosition(hx, hy - .02, hz)
    head.setMatrixAt(i, matrix)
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
  // Fixture 2913 has thousands of individual collision parts tagged
  // 'bench'. Only the four named sites represent complete slatted seats.
  benches(group, boxes.filter(b => b.tag === 'bench' && b.id.startsWith('sideline-bench-'))
    .map(({ position: [x, y, z], halfExtents, rotationY }) => ({
      origin: [x, y - halfExtents[1], z], yaw: rotationY ?? 0,
    })))
  streetLamps(group, assemblies)
  return group
}
