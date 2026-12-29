import { BoxGeometry, CylinderGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, type Group } from 'three'
import { addKioskTrim } from './KioskTrim'
import { shoreTufts } from './Understory'
import { flowerBeds, lakePavilion, squareStonework } from './Courts'
import { Model } from '../core/Model'

// Local frames measured on the packed DigitalHNU GLBs. +Z faces the approach.
// Decorative facing only: no replacement of the original walls, paving,
// lettering, thresholds or physical stairs. One static batch per landmark.
const steps = [0xaba89e, 0xaaa498, 0xb7b2a8, 0xa8a499, 0xb2aca1]
const slate = 0x646560, seam = 0x515252, lip = 0xc7c0af
const limestone = [0xb5ae9f, 0xaaa79d, 0xbab4a6, 0xb3afa6, 0xc0baac]
const basalt = [0x898984, 0x84827b, 0x92918b, 0x83847e, 0x90918c]

function blocks(m: Model, x: number, y: number, face: number, width: number,
  height: number, count: number, stone = basalt) {
  m.box(seam, [x, y, face], [width, height, .022])
  const pitch = width / count
  for (let i = 0; i < count; i++) {
    const u = x - width / 2 + pitch * (i + .5)
    m.box(stone[(i * 3 + count) % stone.length], [u, y, face + .011],
      [pitch - .012, height - .018, .037])
  }
}

// Break up only the vertical faces. Leave the tread tops, route and side
// returns exposed; the two stairs have different measured pitches.
function nosings(m: Model, x: number, y: number, front: number, w: number,
  step: number, rise: number, count: number, pieces: number) {
  for (let i = 0; i < count; i++) {
    const z = front + step * i, top = y - i * rise
    blocks(m, x, top - rise / 2, z - .028, w, rise - .008, pieces, steps)
    m.box(lip, [x, top - .015, z + .003], [w, .022, .029])
    m.box(slate, [x, top - .035, z + .006], [w - .01, .012, .014])
  }
}

function academy() {
  const m = new Model()
  for (const side of [-1, 1]) {
    // Inside returns stop short of the original couplets and inscription.
    const x = .032 + side * 3.39
    blocks(m, x, .151, -.15, 2.72, .276, 4)
    m.box(0x88877f, [x, .303, -.147], [2.72, .044, .09])
    const wing = .032 + side * 7.936
    blocks(m, wing, .158, 2.474, 6.08, .297, 8)
    m.box(lip, [wing, .326, 2.476], [6.08, .044, .083])
    // Recessed grille, projecting sill, two side reveals and a lintel.
    const window = .032 + side * 7.89
    m.box(0x77736b, [window, 1.284, 2.474], [1.34, .084, .18])
    m.box(lip, [window, 1.327, 2.49], [1.36, .03, .19])
    for (const s of [-1, 1]) {
      m.box(0xa39d90, [window + s * .566, 2.025, 2.452], [.072, 1.374, .077])
    }
    m.box(0xb8b1a3, [window, 2.756, 2.451], [1.27, .084, .115])
    const jamb = .032 + side * 1.439
    m.box(0x827b70, [jamb, 1.471, -.103], [.087, 2.865, .054])
    m.box(lip, [jamb - side * .037, 1.471, -.071], [.017, 2.865, .022])
    // Lower courses run along the front of the terrace outside the stairs.
    blocks(m, .032 + side * 7.95, -.205, 3.029, 5.76, .348, 7)
  }
  m.box(0x948d7d, [.032, 2.958, -.108], [3.05, .104, .099])
  m.box(lip, [.032, 3.019, -.093], [3.15, .041, .124])
  // Follow the existing 197 mm rafter spacing. Stop above the name board.
  for(let i=-53;i<=53;i++) {
    const x=.032+i*.197
    m.box(0x582d26,[x,4.093,2.762],[.106,.077,.32])
  }
  m.box(0x5a362b,[.032,4.046,2.737],[21.38,.054,.125])
  m.box(0x9f6537,[.032,4.027,2.801],[21.375,.026,.027])
  nosings(m, .031, .007, 3.055, 9.185, .325, .101, 4, 8)
  return m
}

function auditorium() {
  const m = new Model()
  nosings(m, 0, -.756, 7.222, 12.35, .34, .1523, 12, 12)
  for (const side of [-1, 1]) {
    const wing = side * 8.636
    blocks(m, wing, -1.047, 6.862, 4.04, .476, 5, limestone)
    blocks(m, wing, -1.535, 6.862, 4.04, .488, 4)
    m.box(slate, [wing, -.775, 6.879], [4.07, .055, .094])
    m.box(lip, [wing, -.721, 6.896], [4.1, .065, .119])
    // Follow the two existing carved panels on each side, outside the relief.
    for (const u of [7.631, 9.64]) {
      for (const s of [-1, 1]) {
        m.box(0xbcb7a7, [side * u, -.093 + s * .425, 6.859], [1.749, .064, .071])
        m.box(0xbcb7a7, [side * u + s * .831, -.093, 6.855], [.055, .793, .058])
      }
    }
    for (const u of [6.625, 8.636, 10.646]) {
      const z = u > 10 ? 6.978 : 6.922
      m.box(0x898779, [side * u, -.103, z], [.15, .909, .036])
      m.box(0xe0d9c7, [side * u, -.103, z + .021], [.103, .856, .028])
      m.box(0xbbbaa9, [side * u, .405, z], [.276, .072, .086])
    }
    for (const u of [3.447, 9.132]) {
      for (const [y,r,h,color] of [[.021,.096,.06,slate],[.064,.101,.03,lip],[.105,.094,.049,0x806c4d]]) {
        m.add(new CylinderGeometry(r,r,h,12,1,true),color,[side*u,y,4.004])
      }
      // Mouldings at the bottom of the existing slender green columns.
      for (const [h, r, y, color] of [[.11, .159, -.692, slate], [.074, .146, -.603, lip],
        [.052, .108, -.542, 0x69685e], [.038, .091, -.5, 0xb7ac8f]]) {
        m.add(new CylinderGeometry(r * .94, r, h, 12), color, [side * u, y, 4.004])
      }
    }
  }
  return m
}

function pavilion() {
  const m = new Model()
  const cx = .03, spring = 1.568
  for (const s of [-1, 1]) {
    const u = cx + s * 2.025
    blocks(m, u, .19, 3.036, 1.96, .37, 3)
    blocks(m, u, .531, 3.036, 1.96, .298, 4)
    m.box(lip, [u, .699, 3.048], [1.965, .053, .089])
    const edge = cx + s * .967
    blocks(m, edge, .206, 3.059, .207, .407, 1, limestone)
    for (let k = 0; k < 3; k++) {
      m.box(limestone[k], [edge, .607 + k * .387, 3.05], [.178, .38, .079])
    }
    m.box(0x8c8578, [edge, spring - .048, 3.074], [.204, .068, .082])
  }
  for (let i=-8;i<=8;i++) {
    const x=cx+i*.346
    if(Math.abs(x-cx)<1.18) continue
    m.box(0x705e54,[x,.16,3.084],[.326,.206,.063])
    m.box(0xb4a38b,[x,.185,3.121],[.273,.115,.039])
  }
  // Fit individual wedge stones to the existing semicircular door. Keep
  // both the old rim and the inner wood visible through the opening.
  const segments = 15
  for (let i = 0; i < segments; i++) {
    const key = i === 7
    const wedge = new BoxGeometry(1, 1, key ? .133 : .091)
    const pos = wedge.getAttribute('position')
    for (let j = 0; j < pos.count; j++) {
      const theta = Math.PI * (i + .5 - pos.getX(j) * .956) / segments
      const radius = pos.getY(j) < 0 ? .879 : key ? 1.125 : 1.058
      pos.setXY(j, radius * Math.cos(theta), radius * Math.sin(theta))
    }
    wedge.computeVertexNormals()
    m.add(wedge, key ? 0xe0d3b8 : limestone[i % limestone.length], [cx, spring, 3.054])
  }
  return m
}

function arch() {
  const m = new Model()
  for (const x of [-3.73, -1.572, 1.572, 3.73]) {
    // All four original posts have the same 40 x 44 cm section. Keep the
    // footing within the existing cap width and the clear passages open.
    m.box(0x797874, [x, .064, 0], [.618, .103, .68])
    m.box(0xd2cbbd, [x, .353, 0], [.618, .055, .696])
    m.box(slate, [x, .515, 0], [.517, .047, .554])
    m.box(0xc3beae, [x, .582, 0], [.473, .093, .511])
    for (const s of [-1, 1]) {
      m.box(0x7f817d, [x, 1.584, s * .224], [.29, 1.739, .024])
      m.box(0xbdb9ad, [x, 1.584, s * .239], [.249, 1.681, .021])
      m.box(lip, [x, 2.581, s * .224], [.454, .087, .094])
    }
  }
  for (const s of [-1, 1]) {
    for(const x of [-3.73,-1.572,1.572,3.73]) {
      m.box(0x9b9c8d,[x,2.663,.213*s],[.579,.083,.125])
      m.box(lip,[x,2.708,.23*s],[.708,.053,.136])
      for(const y of [.794,2.343]) {
        m.box(0x8a8474,[x,y,.253*s],[.173,.173,.023],[0,0,Math.PI/4])
        m.box(0xe3dbc2,[x,y,.268*s],[.116,.116,.021],[0,0,Math.PI/4])
      }
    }
    // Relief around the three original stone fields. No new glyphs.
    for (const u of [-2.65, 0, 2.65]) {
      const w = u ? 1.58 : 2.68, top = u ? 3.703 : 4.377
      for (const t of [-1, 1]) {
        m.box(slate, [u + t * w / 2, (top + 3.052) / 2, s * .111], [.051, top - 3, .071])
        m.box(lip, [u + t * (w / 2 - .04), (top + 3.052) / 2, s * .12], [.023, top - 3.07, .061])
      }
      for (const y of [3.051, top]) m.box(0x7a796f, [u, y, s * .114], [w, .048, .061])
    }
    m.box(slate, [0, 2.736, s * .199], [7.47, .046, .04])
    m.box(lip, [0, 2.879, s * .292], [7.49, .046, .046])
    // Follow the slab edge; the original foundation already enters the hill.
    for (let i = 0; i < 10; i++) {
      m.box(basalt[i % 5], [(i - 4.5) * .934, -.174, s * 1.278], [.922, .323, .026])
    }
    m.box(lip, [0, -.026, s * 1.28], [9.36, .043, .051])
  }
  return m
}

function parterres() {
  const m = new Model()
  // Two straight faces of the flanking beds. Keep the clipped corners,
  // original planting, sloping sides and central monument unchanged.
  for (const side of [-1, 1]) {
    m.box(0x48413b, [16, .083, side * 5.966], [13.48, .136, .024])
    for (let i = 0; i < 16; i++) {
      const x = 16 + (i - 7.5) * .842
      m.box(i % 3 === 0 ? 0x836153 : 0x755448, [x, .211, side * 5.965], [.829, .219, .048])
      m.box(limestone[(i * 3) % 5], [x, .352, side * 6.049], [.834, .084, .239])
    }
    m.box(0x543f37, [16, .29, side * 5.945], [13.46, .022, .026])
  }
  return m
}

function nameStone() {
  const m = new Model()
  // The slab is offset from the stairs. Stop below the relief and the text.
  blocks(m, 2.16, .184, -.007, 10.39, .278, 10, limestone)
  m.box(slate, [2.16, .043, .017], [10.395, .056, .085])
  m.box(lip, [2.16, .341, .016], [10.395, .054, .098])
  // Three splayed risers. Only the exposed span up to the first column.
  for (let i = 0; i < 3; i++) {
    const left = -2.026, right = 9.11 + i * .335
    nosings(m, (left + right) / 2, -.1543 * i, 4.724 + .3845 * i,
      right - left, .3845, .1543, 1, 11)
  }
  for (const x of [-2.99, -6.60]) {
    blocks(m, x, -.214, 6.061, 1.884, .373, 3)
    blocks(m, x, .1, 6.061, 1.884, .25, 2, limestone)
    m.box(slate, [x, .233, 6.074], [1.9, .041, .066])
    for (let j=0;j<5;j++) {
      const u=x+(j-2)*.361
      m.box(0x655d56,[u,.081,6.116],[.312,.167,.051])
      m.box(0xb3a895,[u,.087,6.146],[.267,.138,.039])
    }
    m.box(lip, [x, .276, 6.081], [1.907, .052, .098])
  }
  return m
}

function collection() {
  const m = new Model()
  // Preserve the original projecting tread caps (47 mm). Recess a dark
  // drip line underneath and divide only the visible part of each riser.
  for (let i = 0; i < 5; i++) {
    const z = .038 - i * .423, top = .1722 * (i + 1)
    blocks(m, -.451, top - .114, z - .015, 15.079, .112, 14, steps)
    m.box(slate, [-.451, top - .055, z + .012], [15.08, .016, .044])
  }
  for (const x of [-7.351, -2.751, 1.849, 6.449]) {
    blocks(m, x, 1.001, -1.715, 1.164, .223, 2)
    m.box(lip, [x, 1.123, -1.707], [1.169, .043, .105])
    blocks(m, x, 1.304, -1.865, 1.009, .305, 2, limestone)
    blocks(m, x, 1.604, -1.865, 1.009, .285, 1, limestone)
    m.box(slate, [x, 1.742, -1.847], [1.025, .032, .08])
    for(const side of [-1,1]) {
      m.box(slate,[x+side*.411,1.411,-1.821],[.073,.507,.087])
      m.box(lip,[x+side*.411,1.411,-1.768],[.043,.523,.03])
    }
    m.box(0xb9af9f,[x,1.438,-1.816],[.671,.385,.083])
    m.box(0x928a7f,[x,1.445,-1.768],[.532,.281,.025])
    m.box(lip, [x, 1.776, -1.80], [1.079, .04, .178])
  }
  return m
}

function redHall() {
  const m = new Model()
  for (const side of [-1, 1]) {
    const pier = .477 + side * 2.122
    blocks(m, pier, .167, .991, .953, .274, 2)
    blocks(m, pier, .473, .991, .953, .333, 1, limestone)
    m.box(slate, [pier, .637, 1.006], [.953, .035, .057])
    m.box(lip, [pier, .678, 1.014], [.961, .054, .085])
    // Keep the twin plaques, drainpipes and basement grilles uncovered.
    const mid = .477 + side * 8.44
    m.box(0x837d72, [mid, .04, .372], [11.62, .091, .079])
    m.box(lip, [mid, .092, .374], [11.62, .012, .086])
    for (let bay = 0; bay < 3; bay++) {
      const x = .477 + side * (3.793 + bay * 3.794)
      m.box(0x83766a, [x, 1.376, .276], [2.071, .057, .394])
      m.box(lip, [x, 1.408, .478], [2.149, .042, .111])
      for (const s of [-1, 1]) {
        m.box(0xb0a494, [x + s * .876, 1.35, .283], [.137, .098, .36])
      }
    }
    // Three stepped surrounds along each wing, with dressed brick
    // headers above the original 1.945 and 2.014 m sashes.
    for(let i=1;i<=3;i++) {
      const x=.477+side*i*3.794
      for(const [y,height,width] of [[2.953,2.814,1.945],[7.279,2.199,2.014]]) {
        for(const s of [-1,1]) {
          m.box(0x8e4639,[x+s*(width*.5+.074),y,.362],[.117,height,.078])
          m.box(0xc97052,[x+s*(width*.5+.109),y,.406],[.042,height,.039])
        }
        for(let j=-5;j<=5;j++){
          const top=y+height/2
          m.box(j===0?0xd69771:j%2?0xb4553b:0x9e422e,[x+j*.197,top+.108,.374],
            [.184,j===0 ? .254 : .201,.16],[0,0,-j*.026])
        }
        m.box(0x663932,[x,y+height/2-.013,.356],[width,.038,.116])
        if(y>4) m.box(lip,[x,6.11,.317],[2.24,.102,.391])
      }
    }
    const vent = .477 + side * 7.588
    for (const s of [-1, 1]) {
      m.box(slate, [vent + s * .25, .245, .383], [.033, .292, .09])
    }
    m.box(0x978b7b, [vent, .41, .381], [.602, .058, .129])
  }
  return m
}

export function addLandmarkDetails(root: Group, chunk: string) {
  function place(model: Model, name: string, x: number, y: number, z: number, yaw: number) {
    const batch = model.build('D_Stonework_' + name)
    const { position, normal, color, uv } = batch.geometry.attributes
    // Project in metres, including the returns. Use the campus masonry maps
    // already resident on this chunk, without stretching one tile per box.
    for (let i = 0; i < position.count; i++) {
      const side = Math.abs(normal.getX(i)) > .7
      const horizontal = Math.abs(normal.getY(i)) > .7
      const shade = horizontal ? 1.34 : 1.08 + .35 * uv.getY(i)
      color.setXYZ(i, shade * color.getX(i), shade * color.getY(i), shade * color.getZ(i))
      const u = side ? position.getZ(i) : position.getX(i)
      const v = horizontal ? position.getZ(i) : position.getY(i)
      uv.setXY(i, u / 3.4, v / 3.4)
    }
    const wall = root.getObjectByName('B_Masonry')
    const stone = wall instanceof Mesh && wall.material instanceof MeshStandardMaterial
      && wall.material.vertexColors && wall.material.name === 'HNU_masonry' ? wall.material : undefined
    if (name==='square' && stone) {
      const ring=new InstancedMesh(batch.geometry,stone,4)
      batch.material.dispose()
      ring.name='Plaza/risers'
      for(let i=0;i<4;i++) ring.setMatrixAt(i,new Matrix4().makeRotationY(i*Math.PI/2))
      root.add(ring)
      return
    }
    const mesh = stone ? new Mesh(batch.geometry, stone) : batch
    if (stone) batch.material.dispose()
    mesh.name = batch.name
    mesh.castShadow = false
    mesh.rotation.y = yaw
    mesh.position.set(x, y, z)
    root.add(mesh)
  }
  if (chunk === 'yuelu_academy') {
    place(collection(), 'collection', -66, 2.664, -68, Math.atan2(24.562, .944))
    place(academy(), 'academy', -199.4, 4, -88.5, Math.atan2(6.032, 1.15))
    place(auditorium(), 'auditorium', -156.287, 5.42, -70.72, Math.atan2(-24.562, -.944))
  } else if (chunk === 'core_plaza') {
    addKioskTrim(root)
    place(squareStonework(), 'square', 0,0,0,0)
    flowerBeds(root)
    place(redHall(), 'redHall', 14.25, 0, 58.82, -Math.PI + .02057)
    place(pavilion(), 'pavilion', 77.6, -.89, -14.65, -Math.atan2(.195, 2.155))
    place(parterres(), 'parterres', 0, 0, 0, 0)
  } else if (chunk === 'peach_lake_east') {
    lakePavilion(root)
    const rocks = root.getObjectByName('B_Profiles_shore')
    if (rocks instanceof InstancedMesh) root.add(shoreTufts(rocks))
    place(nameStone(), 'nameStone', 876.879, -11.038, 76.4, Math.PI / 2)
    place(arch(), 'arch', 987.47, -15.965, 54.03, Math.atan2(-9.353, -.947))
  }
}
