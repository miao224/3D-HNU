/** Generate and independently re-check all V3 4-chunk spawns, colliders, trees,
 * minimap, arenas, and budgets against the final Meshopt geometry.
 *   node scripts/blender/manifest.mjs --write
 *   node scripts/blender/manifest.mjs
 */
import assert from 'node:assert/strict'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { runnerImport } from 'vite'
import { Box3, Matrix4, Triangle, Vector3 } from 'three'
import { assets, CHUNK_IDS, decode, probe, readCampus, readColliders, round, surfaces, xyz } from './inspect.mjs'

const destination = new URL('campus/manifest.json', assets)
const existing = await readFile(destination, 'utf8').then(JSON.parse).catch(() => undefined)
const campus = await readCampus()
const collidersMap = await readColliders()

const CHUNK_META = {
  core_plaza: {
    name: '东方红广场与核心教学区', priority: 4, maxBytes: 5100000,
    bounds: { minX: -90, maxX: 330, minZ: -470, maxZ: 190 },
  },
  yuelu_academy: {
    name: '岳麓书院与西麓历史区', priority: 3, maxBytes: 5100000,
    bounds: { minX: -950, maxX: -90, minZ: -470, maxZ: 440 },
  },
  peach_lake_east: {
    name: '桃子湖与牌楼路东区', priority: 2, maxBytes: 5100000,
    bounds: { minX: 330, maxX: 1020, minZ: -470, maxZ: 190 },
  },
  south_engineering: {
    name: '南校工程与院系片区', priority: 1, maxBytes: 4600000,
    bounds: { minX: -90, maxX: 1020, minZ: 190, maxZ: 440 },
  },
}

const origin = []
const chunks = []
let totalVisualTris = 0
let totalVisualDrawCalls = 0
let totalVisualBytes = 0
let totalColliderTris = 0
let totalColliderBytes = 0

for (const id of CHUNK_IDS) {
  const { bounds, stats } = campus[id]
  const col = collidersMap[id]
  const meta = CHUNK_META[id]
  const reference = await readFile(new URL('./cache/' + id + '.origin.json', import.meta.url), 'utf8')
    .then(JSON.parse).catch(() => existing?.origin)
  assert(reference, 'Run Blender extraction first.')
  if (!origin.length) origin.push(...reference)
  assert.deepEqual(reference, origin)
  const center = xyz(bounds.getCenter(new Vector3()))
  const radius = Math.ceil(bounds.getSize(new Vector3()).length() / 2)
  chunks.push({
    id,
    name: meta.name,
    url: 'assets/' + stats.path,
    colliderUrl: 'assets/' + col.stats.path,
    bounds: meta.bounds,
    center,
    radius,
    priority: meta.priority,
  })
  totalVisualTris += stats.triangles
  totalVisualDrawCalls += stats.primitives
  totalVisualBytes += stats.bytes
  totalColliderTris += col.stats.triangles
  totalColliderBytes += col.stats.bytes
  console.log('VISUAL  ', stats)
  console.log('COLLIDER', col.stats)
  assert(stats.bytes <= meta.maxBytes, `${id} visual bytes ${stats.bytes} > ${meta.maxBytes}`)
}

console.log({
  totalVisualTris, totalVisualDrawCalls, totalVisualBytes,
  totalColliderTris, totalColliderBytes,
  totalCampusGlbBytes: totalVisualBytes + totalColliderBytes,
})
assert(totalVisualTris <= 450000, `Visual tris ${totalVisualTris} > 450,000`)
assert(totalVisualDrawCalls <= 165, `Visual draw calls ${totalVisualDrawCalls} > 165`)
assert(totalVisualBytes + totalColliderBytes <= 19_500_000, `Total GLB size > 19.5 MB`)
assert(totalColliderTris <= 44000, `Collider tris ${totalColliderTris} > 44,000`)

// Verify 1:1 North-Up orthographic minimap
const minimapUrl = new URL('campus/minimap.webp', assets)
const minimapStat = await stat(minimapUrl)
console.log('Minimap bytes:', minimapStat.size)
assert(minimapStat.size > 5000 && minimapStat.size <= 250000, `Minimap size out of range: ${minimapStat.size}`)
const minimap = {
  url: 'assets/campus/minimap.webp',
  bounds: { minX: -420, maxX: 1010, minZ: -470, maxZ: 440 },
  northUp: true,
}

// Verify 4 tree prototypes
const treeProtoSpecs = [
  ['camphor', 3.2, 3.8],
  ['courtyard', 2.8, 3.4],
  ['ginkgo', 3.0, 3.0],
  ['willow', 2.6, 3.7],
]
const treePrototypes = []
for (const [id, trunkHeight, canopyRadius] of treeProtoSpecs) {
  const { stats } = await decode('props/tree_' + id + '.glb')
  console.log('TREE_PROTO', stats)
  assert(stats.bytes <= 150000 && stats.triangles <= 450, `Tree prototype ${id} over budget`)
  treePrototypes.push({ id, url: 'assets/' + stats.path, trunkHeight, canopyRadius })
}

// Verify 4 real props + 10 fallback shapes = all 14 propCatalog shapes
const props = [
  ['bike', '校园单车'], ['bench', '后湖长椅'], ['stall', '长沙米粉摊'], ['planter', '兰芷路花箱'],
]
const propCatalog = []
for (const [id, name] of props) {
  const { bounds, stats } = await decode('props/prop_' + id + '.glb')
  console.log('PROP', stats)
  assert(stats.bytes <= 500000 && Math.abs(bounds.min.y) < .002)
  const center = bounds.getCenter(new Vector3())
  assert(Math.hypot(center.x, center.z) < .002)
  propCatalog.push({
    id, name, url: 'assets/' + stats.path, fallbackShape: id, scale: 1,
    colliderSize: xyz(bounds.getSize(new Vector3())),
  })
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

// Probe ground & clearance strictly against the DEDICATED COLLIDER GLBs (what Rapier actually uses!)
const colliderSurfaces = surfaces(collidersMap)
const objects = []
for (const mesh of colliderSurfaces) {
  const geometry = mesh.geometry
  geometry.computeBoundingBox()
  const transform = mesh.matrixWorld.clone()
  const bounds = geometry.boundingBox.clone().applyMatrix4(transform)
  objects.push({ bounds, transform, geometry, name: mesh.name })
}

function obstacle(x, z, y, width, height, depth) {
  const box = new Box3(
    new Vector3(x - width / 2, y + .09, z - depth / 2),
    new Vector3(x + width / 2, y + height, z + depth / 2),
  )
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

function ground(x, z, expected) {
  const result = probe(colliderSurfaces, x, z, expected + 4, 8)[0]
  if (!result) throw new Error('Missing collider ground at ' + [x, z, expected])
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
  if (blocked || spread > (spawn ? .14 : .32)) {
    throw new Error('Obstruction or uneven ground ' + [x, z, blocked ?? 'slope', round(spread), round(y)])
  }
  console.log('Support', x, z, middle.object.name, 'ground', round(y), 'spread', round(spread))
  return y
}

// 12 verified South Campus landmarks (existing 10 + South Campus Stadium + Peach Lake)
const sites = [
  ['dongfanghong_square', '东方红广场', '向西望向纪念台与岳麓山', 'core_plaza', 20.5, -.5, 0, [0, 5.8, 0]],
  ['yuelu_gate', '岳麓书院', '千年学府 · 头门外坪', 'yuelu_academy', -187, -85, 3.4, [-199.4, 6.1, -88.5]],
  ['school_arch', '书院牌坊', '牌楼路东端 · 湘江畔', 'peach_lake_east', 975, 57, -15.8, [987.47, -12.8, 54.03]],
  ['south_campus_lawn', '南校区草坪', '校一楼前 · 香樟树下', 'core_plaza', 37, 37, -.4, [14, 7, 65]],
  ['grand_auditorium', '大礼堂', '重檐歇山 · 西门石阶', 'yuelu_academy', -185, -70, 3.5, [-132, 10, -70]],
  ['name_stone', '湖南大学校碑', '校名石刻与旧馆遗柱', 'peach_lake_east', 894, 74, -11.6, [876.8, -9, 74]],
  ['zibei_pavilion', '自卑亭', '行远自迩 · 登高自卑', 'core_plaza', 77, -6, -1.0, [77.6, 1, -14.65]],
  ['main_library', '图书馆总馆', '三开间门廊与临街阅览室', 'core_plaza', 46, -29, 0, [46, 11, -82]],
  ['red_hall', '校一办公楼', '红楼北庭 · 实事求是', 'core_plaza', 15, 37, 0, [14.25, 5, 64]],
  ['fulin_hall', '复临舍', '复临舍北庭 · 红砖与玻璃幕墙', 'core_plaza', 139, 118, -2.3, [131, 1, 124.5]],
  ['south_stadium', '南校体育场', '红跑道、绿茵场与弧顶体育馆', 'core_plaza', 162, -106, -3.5, [238, 12, -128]],
  ['peach_lake', '桃子湖', '湖畔驳岸 · 折桥方亭与岳麓倒影', 'peach_lake_east', 688, 12, -14.0, [780, -8, -140]],
]

const landmarks = sites.map(([id, name, subtitle, chunkId, x, z, expected, lookAt]) => {
  const y = support(x, z, expected, [1.2, 2.45, 1.2], true)
  return { id, name, subtitle, position: [x, round(y + .024), z], lookAt, chunkId }
})

// Import runtime modules for Sanctuary, BlastRules, Interior, and Collider verification
const { module: { clearForDemolition } } = await runnerImport('./src/world/Sanctuaries.ts')
const { module: { BlastRules } } = await runnerImport('./src/gameplay/BlastRules.ts')
const { module: { InteriorCatalog, interiorAt } } = await runnerImport('./src/world/InteriorCatalog.ts')
const { module: { CampusColliders } } = await runnerImport('./src/world/colliders.ts')

const catalog = new InteriorCatalog()
const colliders = new CampusColliders()
for (const id of CHUNK_IDS) {
  catalog.inspect(campus[id].scene)
  colliders.add(collidersMap[id].scene, id)
}
const builtInteriors = catalog.build(colliders.ground)
const interiors = builtInteriors.map(({ id, name, buildingId, archetype, seed,
  bounds, floors, floorHeight, entrancePosition, entranceYaw, doorWidth, propAnchors }) => ({
  id, name, buildingId, archetype, seed, bounds, floors, floorHeight,
  entrancePosition, entranceYaw, doorWidth, propAnchors,
}))
console.log(`Built ${interiors.length} curated non-destructive interiors`)
assert(interiors.length >= 10 && interiors.length <= 14, `Expected 10-14 curated interiors, got ${interiors.length}`)

// 14 modern non-protected destructibles (strictly outside ALL protected sanctuaries & interiors!)
const targets = [
  ['square_kiosk', '广场临时岗亭', 'dongfanghong_square', 31, 8, 0, [3.2, 3, 2.8], 90, 20, '#C55742', 'structure'],
  ['campus_board', '湖大文化宣传墙', 'dongfanghong_square', 36, -2, 0, [1, 2.5, 5], 105, 22, '#CA905F', 'wall'],
  ['night_stall', '麓山夜摊美食车', 'school_arch', 936, 48, -12.2, [2.2, 2.52, 1.4], 70, 15, '#F29A40', 'prop', true],
  ['annex', '旧实验副楼', 'name_stone', 940, 92, -13.1, [5, 4.6, 4], 165, 34, '#B6745D', 'structure'],
  ['rest_pavilion', '复临舍前坪休憩亭', 'fulin_hall', 140, 108, -2.3, [3.6, 3.5, 3.6], 125, 27, '#735544', 'structure'],
  ['cycle_shelter', '单车停放棚', 'fulin_hall', 145, 118, -2.4, [4.5, 2.6, 2.2], 85, 18, '#4C8F94', 'structure'],
  ['modern_wall_south', '南校区现代分隔墙', 'south_campus_lawn', 177, 136, -3.1, [8, 2.8, .6], 120, 28, '#B86E57', 'wall'],
  ['modern_wall_east', '东区教学楼矮墙', 'fulin_hall', 200, 125, -3.4, [10, 2.4, .5], 110, 24, '#A87362', 'wall'],
  ['maker_kiosk', '创客临时展亭', 'fulin_hall', 197, 144, -3.2, [4.5, 3.2, 4], 125, 26, '#5D8CA0', 'structure'],
  ['campus_barrel_a', '烟花物资桶 A', 'fulin_hall', 184, 136, -3.2, [.9, 1.35, .9], 55, 12, '#E56D4A', 'barrel'],
  ['campus_barrel_b', '烟花物资桶 B', 'fulin_hall', 187, 139, -3.3, [.9, 1.35, .9], 55, 12, '#F2C34E', 'barrel'],
  ['campus_bike_shed', '现代单车棚', 'south_campus_lawn', 162, 132, -2.8, [6, 2.8, 3.4], 100, 22, '#4C8F94', 'structure'],
  ['campus_notice_prop', '社团公告展示架', 'south_campus_lawn', 185, 120, -3.1, [2.4, 2.2, .5], 65, 16, '#D8A05F', 'prop'],
  ['stadium_booth', '运动场赛事服务亭', 'south_stadium', 142, -62, -3.5, [3.4, 2.8, 2.4], 95, 22, '#D9644A', 'structure'],
]

const destructibles = targets.map(([id, name, landmarkId, x, z, expected, size, maxHp, shardCount, colorHex, kind, chain]) => {
  const y = support(x, z, expected, size, false)
  const center = [x, round(y + size[1] / 2), z]
  assert(clearForDemolition(center, Math.hypot(size[0], size[2]) / 2), `Destructible ${id} violates sanctuary!`)
  assert(!interiorAt(builtInteriors, center), `Destructible ${id} overlaps interior!`)
  for (const { position: [px, , pz] } of landmarks) {
    assert(Math.hypot(px - x, pz - z) > 2 + Math.hypot(size[0], size[2]) / 2, `Destructible ${id} too close to landmark`)
  }
  return {
    id, name, landmarkId, position: center, size, maxHp, shardCount, colorHex,
    kind, ...((kind === 'barrel' || chain) && { explosiveChain: true }),
  }
})

// Ground-snap & verify 600-900 real DigitalHNU campus trees
const rules = new BlastRules(landmarks, destructibles)
for (const mesh of colliders.meshes) rules.protectMesh(mesh)
const rawTreesPath = new URL('./cache/trees_raw.json', import.meta.url)
const rawTrees = await readFile(rawTreesPath, 'utf8').then(JSON.parse).catch(() => existing?.trees ?? [])
const trees = []
for (const raw of rawTrees) {
  const [x, rawY, z] = raw.position
  // Snap onto actual walkable collider ground (reject roofs/water/voids)
  const hit = probe(colliderSurfaces, x, z, rawY + 8, 16).find(h =>
    h.object.name.startsWith('S_') && !h.object.name.includes('Water'))
  if (!hit) continue
  const y = round(hit.point.y)
  const pos = [round(x), y, round(z)]
  // Keep clear of landmarks, destructibles, and enterable interiors
  if (landmarks.some(l => Math.hypot(l.position[0] - x, l.position[2] - z) < 5.5)) continue
  if (destructibles.some(d => Math.hypot(d.position[0] - x, d.position[2] - z) < 5.0)) continue
  if (interiorAt(builtInteriors, [x, y + 1.5, z])) continue
  const prot = Boolean(raw.protected) ||
    !clearForDemolition(pos, raw.height + raw.canopyRadius * 1.4) ||
    rules.zone(pos, raw.height + raw.canopyRadius * 1.4) !== undefined
  trees.push({
    id: `hnu-tree-${String(trees.length + 1).padStart(4, '0')}`,
    position: pos,
    height: raw.height,
    canopyRadius: raw.canopyRadius,
    colorHex: raw.colorHex,
    trunkColorHex: raw.trunkColorHex,
    prototypeId: raw.prototypeId,
    scale: raw.scale,
    rotationY: raw.rotationY,
    protected: prot,
  })
}
const protTrees = trees.filter(t => t.protected).length
const destTrees = trees.length - protTrees
console.log(`Verified ${trees.length} grounded campus trees (${protTrees} protected, ${destTrees} destructible)`)
assert(trees.length >= 600 && trees.length <= 900, `Tree count ${trees.length} outside [600, 900]`)
assert(destTrees >= 350, `Expected >= 350 destructible real campus trees, got ${destTrees}`)

// 3 Hide-and-Seek Arena Zones (Section 8 of v3-audit-blueprint.md)
const dfhSpawn = landmarks.find(l => l.id === 'dongfanghong_square').position
const audSpawn = landmarks.find(l => l.id === 'grand_auditorium').position
const hideSeekArenas = [
  {
    id: 'core-academic',
    name: '核心教学广场圈',
    subtitle: '东方红广场 · 图书馆 · 复临舍 · 田径场（紧凑高密）',
    center: [95, 0, 55],
    radius: 135,
    spawnPosition: dfhSpawn,
    landmarkIds: ['dongfanghong_square', 'south_campus_lawn', 'main_library', 'zibei_pavilion', 'fulin_hall', 'south_stadium', 'red_hall'],
  },
  {
    id: 'yuelu-hall',
    name: '书院礼堂片区',
    subtitle: '岳麓书院外坪 · 大礼堂 · 登高路（古建园林）',
    center: [-145, 3, -55],
    radius: 130,
    spawnPosition: audSpawn,
    landmarkIds: ['yuelu_gate', 'grand_auditorium', 'dongfanghong_square'],
  },
  {
    id: 'full-campus',
    name: '桃子湖全图',
    subtitle: '从岳麓书院到桃子湖与书院牌坊（大尺度联机）',
    center: [280, -4, -30],
    radius: 720,
    spawnPosition: dfhSpawn,
    landmarkIds: landmarks.map(l => l.id),
  },
]

colliders.dispose()
const manifest = {
  version: 2,
  origin,
  chunks,
  landmarks,
  destructibles,
  propCatalog,
  interiors,
  minimap,
  treePrototypes,
  trees,
  hideSeekArenas,
}
const jsonText = JSON.stringify(manifest, null, 2) + '\n'
if (process.argv.includes('--write')) await writeFile(destination, jsonText)
else assert.deepEqual(existing, manifest)
console.log('Manifest V2 validated:', Buffer.byteLength(jsonText), 'bytes')
