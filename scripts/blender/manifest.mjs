/** Generate and independently re-check all spawns against the final Meshopt geometry.
 *   node scripts/blender/manifest.mjs --write
 *   node scripts/blender/manifest.mjs
 */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { runnerImport } from 'vite'
import { Box3, Matrix4, Triangle, Vector3 } from 'three'
import { assets, decode, probe, readCampus, round, surfaces, xyz } from './inspect.mjs'

const destination = new URL('campus/manifest.json', assets)
const existing = await readFile(destination, 'utf8').then(JSON.parse).catch(() => undefined)
const campus = await readCampus()
const terrain = surfaces(campus).filter(mesh => mesh.name.startsWith('S_') || mesh.name.startsWith('B_'))
const origin = []
const chunks = []
const names = ['东方红广场与书院牌坊', '岳麓书院与自卑亭', '南校区与岳麓山']
for (const [i, [id, { bounds, stats }]] of Object.entries(campus).entries()) {
  const reference = await readFile(new URL('./cache/' + id + '.origin.json', import.meta.url), 'utf8')
    .then(JSON.parse).catch(() => existing?.origin)
  assert(reference, 'Run Blender extraction first.')
  if (!origin.length) origin.push(...reference)
  assert.deepEqual(reference, origin)
  const center = xyz(bounds.getCenter(new Vector3()))
  const radius = Math.ceil(bounds.getSize(new Vector3()).length() / 2)
  chunks.push({ id, name: names[i], url: 'assets/' + stats.path, center, radius, priority: 3 - i })
  console.log(stats)
  assert(stats.bytes <= (i === 2 ? 8000000 : 6000000))
}

const props = [
  ['bike', '校园单车'], ['bench', '后湖长椅'], ['stall', '长沙米粉摊'], ['planter', '兰芷路花箱'],
]
const propCatalog = []
for (const [id, name] of props) {
  const { bounds, stats } = await decode('props/prop_' + id + '.glb')
  console.log(stats)
  assert(stats.bytes <= 500000 && Math.abs(bounds.min.y) < .002)
  const center = bounds.getCenter(new Vector3())
  assert(Math.hypot(center.x, center.z) < .002)
  propCatalog.push({ id, name, url: 'assets/' + stats.path, fallbackShape: id, scale: 1,
    colliderSize: xyz(bounds.getSize(new Vector3())) })
}
propCatalog.push(
  { id: 'trashbin', name: '分类垃圾桶', fallbackShape: 'trashbin', scale: 1, colliderSize: [.63, 1.06, .54] },
  { id: 'cone', name: '校园路锥', fallbackShape: 'cone', scale: 1, colliderSize: [.44, .74, .44] },
)
for (const [id, name, colliderSize] of [
  ['desk', '课桌', [1.2, .75, .6]], ['bookshelf', '图书馆书架', [1.1, 2.1, .45]],
  ['dispenser', '饮水机', [.65, 1.2, .65]], ['extinguisher', '灭火器', [.35, .85, .35]],
  ['box-stack', '实验箱堆', [1.2, 1.2, 1.2]], ['locker', '宿舍储物柜', [.8, 1.9, .55]],
  ['coffee-table', '咖啡桌', [1.3, .72, 1.3]], ['chair', '校园椅', [.55, .9, .55]],
]) propCatalog.push({ id, name, fallbackShape: id, scale: 1, colliderSize })

// Each physical instance needs its own bounds for clearance checks. The small
// shared prototypes remain compressed in memory until a query touches them.
const objects = []
const local = new Matrix4()
for (const { meshes } of Object.values(campus)) {
  for (const mesh of meshes) {
    const geometry = mesh.geometry
    geometry.computeBoundingBox()
    for (let i = 0; i < (mesh.isInstancedMesh ? mesh.count : 1); i++) {
      const transform = mesh.matrixWorld.clone()
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(i, local)
        transform.multiply(local)
      }
      const bounds = geometry.boundingBox.clone().applyMatrix4(transform)
      objects.push({ bounds, transform, geometry, name: mesh.name })
    }
  }
}

function obstacle(x, z, y, width, height, depth) {
  const box = new Box3(new Vector3(x - width / 2, y + .065, z - depth / 2),
                       new Vector3(x + width / 2, y + height, z + depth / 2))
  const tri = new Triangle()
  const temp = new Box3()
  for (const { bounds, geometry, transform, name } of objects) {
    if (!bounds.intersectsBox(box)) continue
    const vertices = geometry.attributes.position
    const indices = geometry.index.array
    for (let i = 0; i < indices.length; i += 3) {
      tri.a.fromBufferAttribute(vertices, indices[i]).applyMatrix4(transform)
      tri.b.fromBufferAttribute(vertices, indices[i + 1]).applyMatrix4(transform)
      tri.c.fromBufferAttribute(vertices, indices[i + 2]).applyMatrix4(transform)
      temp.setFromPoints([tri.a, tri.b, tri.c])
      if (temp.intersectsBox(box) && box.intersectsTriangle(tri)) return name
    }
  }
}

// Look directions follow the actual monument, gate plaque, and building entrances.
// X/Z are sampled in the final Y-up frame. The supplied elevation is only a
// search hint for rejecting roofs or tunnels at a different level.
const sites = [
  ['dongfanghong_square', '东方红广场', '向西望向纪念台与岳麓山', 0, 20.5, -.5, 0, [0, 5.8, 0]],
  ['yuelu_gate', '岳麓书院', '千年学府 · 头门外坪', 1, -187, -85, 3.4, [-199.4, 6.1, -88.5]],
  ['school_arch', '书院牌坊', '牌楼路东端 · 湘江畔', 0, 975, 53, -15.6, [987.47, -12.8, 54.03]],
  ['south_campus_lawn', '南校区草坪', '校一楼前 · 香樟树下', 2, 37, 37, -.2, [14, 7, 65]],
  ['grand_auditorium', '大礼堂', '重檐歇山 · 西门石阶', 2, -185, -70, 3.4, [-132, 10, -70]],
  ['name_stone', '湖南大学校碑', '校名石刻与旧馆遗柱', 0, 891, 74, -11.6, [876.8, -9, 74]],
  ['zibei_pavilion', '自卑亭', '行远自迩 · 登高自卑', 1, 83, -15, -1, [77.6, 1, -14.65]],
  ['main_library', '图书馆总馆', '三开间门廊与临街阅览室', 2, 46, -29, 0, [46, 11, -82]],
  ['red_hall', '校一办公楼', '红楼北庭 · 实事求是', 2, 15, 37, 0, [14.25, 5, 64]],
  ['fulin_hall', '复临舍', '复临舍北庭 · 红砖与玻璃幕墙', 2, 139, 116, -2.2, [131, 1, 124.5]],
]
const targets = [
  ['square_kiosk', '广场临时岗亭', 'dongfanghong_square', 31, 8, 0, [3.2, 3, 2.8], 90, 20, '#C55742', 'structure'],
  ['campus_board', '湖大文化宣传墙', 'dongfanghong_square', 36, -2, 0, [1, 2.5, 5], 105, 22, '#CA905F', 'wall'],
  ['night_stall', '麓山夜摊美食车', 'school_arch', 940, 48, -12.3, [2.2, 2.52, 1.4], 70, 15, '#F29A40', 'prop', true],
  ['annex', '旧实验副楼', 'name_stone', 926, 85, -12, [5, 4.6, 4], 165, 34, '#B6745D', 'structure'],
  ['rest_pavilion', '复临舍前坪休憩亭', 'fulin_hall', 128, 114, -2, [3.6, 3.5, 3.6], 125, 27, '#735544', 'structure'],
  ['cycle_shelter', '单车停放棚', 'fulin_hall', 145, 118, -2.1, [4.5, 2.6, 2.2], 85, 18, '#4C8F94', 'structure'],
  ['modern_wall_south', '南校区现代分隔墙', 'south_campus_lawn', 177, 136, -3, [8, 2.8, .6], 120, 28, '#B86E57', 'wall'],
  ['modern_wall_east', '东区教学楼矮墙', 'fulin_hall', 220, 142, -3.7, [10, 2.4, .5], 110, 24, '#A87362', 'wall'],
  ['maker_kiosk', '创客临时展亭', 'fulin_hall', 197, 144, -3.4, [4.5, 3.2, 4], 125, 26, '#5D8CA0', 'structure'],
  ['campus_barrel_a', '烟花物资桶 A', 'fulin_hall', 184, 136, -3.1, [.9, 1.35, .9], 55, 12, '#E56D4A', 'barrel'],
  ['campus_barrel_b', '烟花物资桶 B', 'fulin_hall', 187, 139, -3.2, [.9, 1.35, .9], 55, 12, '#F2C34E', 'barrel'],
  ['campus_bike_shed', '现代单车棚', 'south_campus_lawn', 162, 132, -2.6, [6, 2.8, 3.4], 100, 22, '#4C8F94', 'structure'],
  ['campus_notice_prop', '社团公告展示架', 'south_campus_lawn', 232, 144, -4.1, [2.4, 2.2, .5], 65, 16, '#D8A05F', 'prop'],
]

function ground(x, z, expected) {
  const result = probe(terrain, x, z, expected + 2, 4)[0]
  if (!result) throw new Error('Missing ground at ' + [x, z])
  return result
}

function support(x, z, expected, [w, h, d], spawn) {
  const middle = ground(x, z, expected)
  const samples = [middle.point.y]
  for (const dx of [-w / 2, 0, w / 2]) {
    for (const dz of [-d / 2, 0, d / 2]) {
      samples.push(ground(x + dx, z + dz, expected).point.y)
    }
  }
  const spread = Math.max(...samples) - Math.min(...samples)
  const y = spawn ? middle.point.y : Math.max(...samples)
  const blocked = obstacle(x, z, y, w, h, d)
  if (blocked || spread > (spawn ? .1 : .32)) {
    throw new Error('Obstruction or uneven ground ' + [x, z, blocked ?? 'slope', round(spread)])
  }
  console.log('Support', x, z, middle.object.name, 'ground', round(y), 'spread', round(spread))
  return y
}

const landmarks = sites.map(([id, name, subtitle, index, x, z, expected, lookAt]) => {
  const y = support(x, z, expected, [1.2, 2.45, 1.2], true)
  return { id, name, subtitle, position: [x, round(y + .024), z], lookAt, chunkId: chunks[index].id }
})
const destructibles = targets.map(([id, name, landmarkId, x, z, expected, size, maxHp, shardCount, colorHex, kind, chain]) => {
  const y = support(x, z, expected, size, false)
  for (const { position: [px, , pz] } of landmarks) {
    assert(Math.hypot(px - x, pz - z) > 2 + Math.hypot(size[0], size[2]) / 2)
  }
  return { id, name, landmarkId, position: [x, round(y + size[1] / 2), z], size, maxHp, shardCount, colorHex,
    kind, ...((kind === 'barrel' || chain) && { explosiveChain: true }) }
})

// Use the same decoded surfaces and entrance plans as the runtime. A fresh
// extraction must keep the indoor catalogue and its exact world-space anchors.
const { module: { InteriorCatalog } } = await runnerImport('./src/world/InteriorCatalog.ts')
const { module: { CampusColliders } } = await runnerImport('./src/world/colliders.ts')
const catalog = new InteriorCatalog()
const colliders = new CampusColliders()
for (const [id, { scene }] of Object.entries(campus)) colliders.add(scene, id, catalog.inspect(scene))
const interiors = catalog.build(colliders.ground).map(({ id, name, buildingId, archetype, seed,
  bounds, floors, floorHeight, entrancePosition, entranceYaw, doorWidth, propAnchors }) => ({
  id, name, buildingId, archetype, seed, bounds, floors, floorHeight, entrancePosition, entranceYaw, doorWidth, propAnchors,
}))
colliders.dispose()
const manifest = { version: 1, origin, chunks, landmarks, destructibles, propCatalog, interiors }
if (process.argv.includes('--write')) await writeFile(destination, JSON.stringify(manifest, null, 2) + '\n')
else assert.deepEqual(existing, manifest)
console.log('Manifest validated', Buffer.byteLength(JSON.stringify(manifest, null, 2) + '\n'), 'bytes')
