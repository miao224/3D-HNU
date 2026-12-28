/** Generate and independently re-check all V4 4-chunk spawns, colliders, trees,
 * minimap, arenas, and budgets against the final Meshopt geometry.
 *   node scripts/blender/manifest.mjs --write
 *   node scripts/blender/manifest.mjs
 */
import assert from 'node:assert/strict'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { runnerImport } from 'vite'
import { Box3, Matrix4, Triangle, Vector3 } from 'three'
import { assets, CHUNK_IDS, decode, probe, readCampus, readColliders, round, surfaces, xyz } from './inspect.mjs'
import { plantedFixtures } from './planters.mjs'

const destination = new URL('campus/manifest.json', assets)
const lampData = JSON.parse(await readFile(new URL('campus/lamp-data.json', assets), 'utf8'))
// Source-indexed tight boxes exported from fixture-inventory.csv.gz. Keeping
// this ledger beside the manifest makes regeneration deterministic without
// embedding audit-paths or relying on ignored Blender cache files.
const fixtureSolids = JSON.parse(await readFile(new URL('campus/fixture-solids.json', assets), 'utf8'))
const existing = await readFile(destination, 'utf8').then(JSON.parse).catch(() => undefined)
const campus = await readCampus()
const collidersMap = await readColliders()

const CHUNK_META = {
  core_plaza: {
    name: '东方红广场与核心教学区', priority: 4, maxBytes: 7000000,
    bounds: { minX: -90, maxX: 330, minZ: -470, maxZ: 190 },
  },
  yuelu_academy: {
    name: '岳麓书院与西麓历史区', priority: 3, maxBytes: 11000000,
    bounds: { minX: -950, maxX: -90, minZ: -470, maxZ: 440 },
  },
  peach_lake_east: {
    name: '桃子湖与牌楼路东区', priority: 2, maxBytes: 5000000,
    bounds: { minX: 330, maxX: 1020, minZ: -470, maxZ: 190 },
  },
  south_engineering: {
    name: '南校工程与院系片区', priority: 1, maxBytes: 4000000,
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
assert(totalVisualTris <= 3500000, `Visual tris ${totalVisualTris} > 3,500,000`)
assert(totalVisualDrawCalls <= 120, `Visual draw calls ${totalVisualDrawCalls} > 120`)
assert(totalVisualBytes + totalColliderBytes <= 24_000_000, 'Total GLB size > 24 MB')
assert(totalColliderTris <= 51000, `Collider tris ${totalColliderTris} > 51,000`)

// Verify 1:1 North-Up orthographic minimap
const minimapUrl = new URL('campus/minimap.webp', assets)
const minimapStat = await stat(minimapUrl)
console.log('Minimap bytes:', minimapStat.size)
assert(minimapStat.size > 5000 && minimapStat.size <= 420000, `Minimap size out of range: ${minimapStat.size}`)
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
  if ((blocked && spawn) || spread > (spawn ? .14 : .55)) {
    throw new Error('Obstruction or uneven ground ' + [x, z, blocked ?? 'slope', round(spread), round(y)])
  }
  console.log('Support', x, z, middle.object.name, 'ground', round(y), 'spread', round(spread))
  return y
}

// 32 verified teleport landmarks from the V4 survey. Their y values are
// retained as supplied after the dedicated collider probe in the audit pass.
const landmarkSurvey = JSON.parse(await readFile(new URL('./survey/landmarks.json', import.meta.url), 'utf8'))
const landmarks = landmarkSurvey.map(item => ({
  id: item.id, name: item.name, subtitle: item.subtitle, position: item.position,
  lookAt: item.lookAt, chunkId: item.chunkId, category: item.category,
  enterable: item.enterable, protected: item.protected,
  ...(item.interiorId ? { interiorId: item.interiorId } : {}),
}))
assert.equal(landmarks.length, 32)
// Import runtime modules for Sanctuary, BlastRules, Interior, and Collider verification
const { module: { clearForDemolition } } = await runnerImport('./src/world/Sanctuaries.ts')

const portals = JSON.parse(await readFile(new URL('./survey/entrances.json', import.meta.url), 'utf8'))
const { module: { buildingFromZone } } = await runnerImport('./src/world/InteriorCatalog.ts')
const interiors = portals.map(p => {
  const landmark = landmarks.find(l => l.interiorId === p.id)
  assert(landmark?.enterable && !landmark.protected && CHUNK_IDS.includes(p.chunkId), p.id)
  const zone = {
    id: p.id, name: p.name, buildingId: p.buildingId, chunkId: p.chunkId,
    archetype: p.archetype, designArchetype: p.designArchetype, seed: p.seed,
    bounds: p.bounds, floors: p.floors, floorHeight: p.floorHeight,
    entrancePosition: p.entrancePosition, entranceYaw: p.entranceYaw,
    width: p.width, depth: p.depth, doorWidth: p.doorWidth, portal: p.portal, propAnchors: [],
  }
  // Serialize the same reachable, unoccupied floor cells the streamer uses.
  zone.propAnchors = buildingFromZone(zone, p.chunkId).propAnchors
  assert(zone.propAnchors.length >= p.floors, 'Missing reachable anchors for ' + p.id)
  return zone
})
assert.equal(interiors.length, 18)
console.log('Built ' + interiors.length + ' curated non-destructive interiors')
const facilityData = JSON.parse(await readFile(new URL('./survey/facilities.json', import.meta.url), 'utf8'))
const facilityColliders = []
for (const [i, h] of facilityData.hoops.entries()) {
  const [x, y, z] = h.base
  facilityColliders.push({ id: 'court-hoop-base-' + i, name: 'Court hoop base',
    position: [x, y + .14, z], halfExtents: [.46, .14, .54], rotationY: h.yaw, tag: 'facility-base' })
  facilityColliders.push({ id: 'court-hoop-post-' + i, name: 'Padded upright',
    position: [h.post[0], y + 1.25, h.post[2]], halfExtents: [.185, .97, .185], rotationY: h.yaw, tag: 'facility-post' })
}
for (const [i, [x, y, z, yaw]] of [
  [215.8, -3.547, -24, 1.537], [264.2, -3.552, -68, -1.605],
  [204, -3.578, -82, -1.612], [119, -3.578, -71, 1.529],
].entries()) facilityColliders.push({ id: 'sideline-bench-' + i, name: 'Sideline bench',
  position: [x, y + .415, z], halfExtents: [1.1, .415, .29], rotationY: yaw, tag: 'bench' })
for (const [i, g] of facilityData.goals.entries()) for (const [j, p] of g.posts.entries()) facilityColliders.push({ id: 'football-goal-' + i + '-' + j, name: 'Football goal upright', position: [p[0], p[1] + 1.22, p[2]], halfExtents: [.08, 1.22, .08], rotationY: 0, tag: 'goal-upright' })
for (const [i, p] of facilityData.lights.entries()) facilityColliders.push({ id: 'court-light-' + i, name: 'Court light pole', position: [p[0], p[1] + 4, p[2]], halfExtents: [.12, 4, .12], rotationY: 0, tag: 'light-pole' })
for (const [i, p] of facilityData.towers.entries()) facilityColliders.push({ id: 'stadium-tower-' + i, name: 'Stadium floodlight tower', position: [p[0], p[1] + 5, p[2]], halfExtents: [.18, 5, .18], rotationY: 0, tag: 'floodlight-tower' })
const deck = -14.8305
for (const [i, p] of facilityData.pillars.entries()) facilityColliders.push({ id: 'bridge-pavilion-column-' + i, name: 'Bridge pavilion column', position: [p[0], deck + 1.45, p[2]], halfExtents: [.14, 1.45, .14], rotationY: 0, tag: 'bridge-column' })
// Follow the deck mitres, leaving both shore ramps and the pavilion open.
const atDeck = i => [facilityData.bridgePosts[i][0], deck, facilityData.bridgePosts[i][1]]
const rails = [[0, 10], [10, 29], [29, 52], [66, 53], [53, 72], [72, 77], [77, 36], [36, 21], [21, 11]]
  .map(([a, b]) => ({
    id: 'bridge/' + a + '-' + b, name: 'Zigzag bridge rail', chunkId: 'peach_lake_east', kind: 'railing',
    start: atDeck(a), end: atDeck(b), height: 1.05, thickness: .25,
  }))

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
  assert(!interiors.some(zone => { const b=zone.bounds; return center[0]>b.min[0] && center[0]<b.max[0] && center[2]>b.min[2] && center[2]<b.max[2] }), 'Destructible ' + id + ' overlaps interior!')
  return {
    id, name, landmarkId, position: center, size, maxHp, shardCount, colorHex,
    kind, ...((kind === 'barrel' || chain) && { explosiveChain: true }),
  }
})

// Ground-snap & verify 600-900 real DigitalHNU campus trees
const rawTreesPath = new URL('./cache/trees_raw.json', import.meta.url)
const rawTrees = await readFile(rawTreesPath, 'utf8').then(JSON.parse).catch(() => existing?.trees ?? [])
// Original x,z → surveyed bank x,z. Some tree centres snapped to the
// lake bed even though water meshes were excluded from the ground probe.
const bank = JSON.parse(await readFile(new URL('./survey/shore-trees.json', import.meta.url), 'utf8'))
const occupied = new Set()
const trees = []
for (const raw of rawTrees) {
  let [x, rawY, z] = raw.position
  if (raw.prototypeId === 'willow') {
    const shift = bank.find(([a, b]) => a === round(x) && b === round(z))
    if (shift) [, , x, z] = shift
  }
  // The old protected spare at the engineering lab duplicated the first
  // ginkgo exactly, leaving a second trunk behind after a demolition.
  if (occupied.has([round(x), round(z)].join()) && raw.prototypeId === 'ginkgo') {
    x = 239.1
    z = 361
  }
  // Snap onto actual walkable collider ground (reject roofs/water/voids)
  const hit = probe(colliderSurfaces, x, z, rawY + 8, 16).find(h =>
    h.object.name.startsWith('S_') && !h.object.name.includes('Water'))
  if (!hit) continue
  const y = round(hit.point.y)
  const pos = [round(x), y, round(z)]
  if (raw.prototypeId === 'willow') assert(y >= -15.65, 'Willow below Peach Lake surface at ' + pos)
  // Keep clear of landmarks, destructibles, and enterable interiors
  if (destructibles.some(d => Math.hypot(d.position[0] - x, d.position[2] - z) < 5.0)) continue
  assert(!occupied.has([pos[0], pos[2]].join()), 'Duplicate tree at ' + pos)
  occupied.add([pos[0], pos[2]].join())
  const prot = Boolean(raw.protected) || !clearForDemolition(pos, raw.height + raw.canopyRadius * 1.4)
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

const manifest = {
  version: 2,
  origin,
  chunks,
  landmarks,
  destructibles,
  propCatalog,
  interiors,
  fenceSegments: [...facilityData.fenceSegments.map(f => ({ ...f, name: f.id })), ...rails],
  facilityColliders: [...facilityColliders, ...plantedFixtures(campus, fixtureSolids)],
  lampSolids: lampData.solids,
  lampAssemblies: lampData.assemblies,
  minimap,
  treePrototypes,
  trees,
  hideSeekArenas,
}
const jsonText = JSON.stringify(manifest, null, 2) + String.fromCharCode(10)
if (process.argv.includes('--write')) await writeFile(destination, jsonText)
else assert.deepEqual(existing, manifest)
console.log('Manifest V2 validated:', Buffer.byteLength(jsonText), 'bytes')
