import { BoxGeometry, BufferGeometry, Group, InstancedMesh, Mesh, Raycaster, Scene, Texture, Vector3 } from 'three'
import type { MeshBasicMaterial } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { connectWorldPhysics } from '../core/WorldPhysics'
import { PhysicsWorld } from '../physics/PhysicsWorld'
import type { InteriorZoneSpec, InteriorZoneStatus, Vec3 } from '../types/world'
import { CampusGround, isInsideDongfanghongBgmQuietZone } from './CampusGround'
import { InteriorCatalog, localPoint, stairPlan, worldPoint, type Building } from './InteriorCatalog'
import { generateInterior } from './InteriorGenerator'
import { entryTrim } from './EntryTrim'
import { InteriorResources, MAX_INTERIOR_INSTANCES, Paint } from './InteriorMeshes'
import { RAIL_HEIGHT } from './InteriorColliders'
import { contains, designOf, intersects, portalDepth } from './InteriorPlan'
import { INTERIOR_EVICT_RADIUS, INTERIOR_MAX_ACTIVE, INTERIOR_STREAM_RADIUS, InteriorStreamer } from './InteriorStreamer'
import { protectedBounds } from './Sanctuaries'

function sampleBuilding(archetype: Building['archetype'] = 'academic'): Building {
  return {
    id: 'test-' + archetype, buildingId: 'test-' + archetype, name: archetype,
    archetype, seed: 123, center: [120, 0, 120], width: 14, depth: 18, offset: 0,
    foundation: .3, silhouette: 6.8, bounds: { min: [113, 0, 111], max: [127, 6.8, 129] },
    entrancePosition: [120, 0, 129], entranceYaw: 0, doorWidth: 2.8, floors: 2,
    floorHeight: 3.4, approach: { run: 1.1, rise: 0 }, propAnchors: [],
  }
}

describe('enterable interior generation', () => {
  it('registers curated modern buildings without EVER hiding real DigitalHNU facades', () => {
    const root = new Group()
    const mesh = new Mesh(new BoxGeometry(50, 12, 63))
    mesh.name = 'B_Fulin'
    mesh.position.set(114, 6, 156)
    root.add(mesh)
    const catalog = new InteriorCatalog()
    const hidden = catalog.inspect(root)
    const ground = new CampusGround()
    const buildings = catalog.build(ground)
    // NEVER hide real DigitalHNU building meshes!
    expect(hidden.size).toBe(0)
    expect(mesh.visible).toBe(true)
    expect(buildings).toHaveLength(1)
    expect(buildings[0].id).toBe('fulin_hall')
    expect(buildings.every(b => !protectedBounds(b.bounds))).toBe(true)
    expect(buildings[0].doorWidth).toBeGreaterThanOrEqual(2.6)
    expect(buildings[0].propAnchors.length).toBeGreaterThanOrEqual(6)
  })

  it.each(['academic', 'library', 'lab', 'cafe-club', 'dorm', 'shop'] as const)(
    'generates %s with <= 180 instances, open door, stairs, and clean label disposal', archetype => {
      const resources = new InteriorResources()
      const generated = generateInterior(sampleBuilding(archetype), resources)
      expect(generated.building.floors).toBe(2)
      expect(generated.building.propAnchors.length).toBeGreaterThanOrEqual(6)
      expect(generated.doors).toHaveLength(2)
      expect(generated.instanceCount).toBeLessThanOrEqual(MAX_INTERIOR_INSTANCES)
      expect(generated.extraColliders.some(c => c.tag === 'interior-stair')).toBe(true)
      expect(generated.collision.geometry.index!.count).toBeGreaterThan(0)
      expect(resources.activeLabelCount).toBeGreaterThan(0)
      generated.dispose()
      expect(resources.activeLabelCount).toBe(0)
      resources.dispose()
    })

  it('streams at most 2 interiors within 35m and disposes distant slots cleanly', () => {
    const bus = new EventBus()
    const streamer = new InteriorStreamer(bus, new InteriorCatalog())
    streamer.init(new Scene())
    streamer.register(Array.from({ length: 8 }, (_, i) => ({
      ...sampleBuilding('academic'), id: 'b' + i, buildingId: 'b' + i,
      center: [120 + i * 12, 0, 120], bounds: { min: [113 + i * 12, 0, 111], max: [127 + i * 12, 6.8, 129] },
    })))
    streamer.setPlayerPosition([120, 0, 120])
    streamer.update()
    expect(streamer.activeCount).toBe(INTERIOR_MAX_ACTIVE)
    expect(INTERIOR_MAX_ACTIVE).toBe(2)
    expect(INTERIOR_STREAM_RADIUS).toBe(35)
    // Only a detached slot retains leases beyond the eviction radius.
    streamer.setPlayerPosition([400, 0, 120])
    streamer.update()
    expect(streamer.activeCount).toBe(0)
    expect(streamer.activeLabelCount).toBeGreaterThan(0)
    expect(streamer.preparedId).toBeDefined()
    streamer.dispose()
    expect(streamer.activeLabelCount).toBe(0)
    expect(streamer.activeCount).toBe(0)
  })

  it('uses interior materials and the respectful square radius', () => {
    expect(new CampusGround().surfaceAt([120, 1, 120], sampleBuilding('library'))).toBe('wood')
    expect(new CampusGround().surfaceAt([120, 1, 120], sampleBuilding('academic'))).toBe('tile')
    expect(isInsideDongfanghongBgmQuietZone([55, 0, 0])).toBe(true)
    expect(isInsideDongfanghongBgmQuietZone([55.01, 0, 0])).toBe(false)
  })
})

// Compact measurements of the eighteen V4 proposals. Reconstruct oriented
// bounds here so tests run on a V3 checkout and on CI without audit files.
type Measurement = [
  string, string, NonNullable<InteriorZoneSpec['designArchetype']>, string, number,
  number, number, number, number, Vec3, number, number, number,
]
const core = 'core_plaza', east = 'peach_lake_east', south = 'south_engineering'
const measurements: Measurement[] = [
  ['main_library', '图书馆总馆', 'library', core, 2787333120,
    18, 46, 3, 3.08, [46, 1.71, -57.758], 0.06083752, 11.9, 0.52],
  ['fulin_hall', '复临舍', 'lecture', core, 176683619,
    15, 32, 3, 3.7, [99.824, 0.02, 136.612], -2.662470835, 3.1, 0.7],
  ['faculty_office', '第二办公楼', 'lecture', core, 1753164992,
    13, 11.8, 3, 3.55, [80.357, 0.04, 83], -1.554797692, 6.25, 1.1],
  ['north_teaching', '教学北楼', 'lecture', core, 1079172138,
    26, 14, 3, 3.65, [181.5, -2.42, 57.427], -3.112600779, 1.05, 1.1],
  ['central_teaching', '教学中楼', 'lecture', core, 3045078476,
    44, 18, 3, 3.7, [198, -2.6, 155.63], -3.091634258, 1.3, 3.5],
  ['electrical_hall', '电气与信息工程学院', 'lab', core, 1632445535,
    30, 14, 2, 4, [167, -1.28, -198.02], 0.073467534, 1.2, 0.9],
  ['business', '工商管理学院', 'lab', south, 716328523,
    38, 9.6, 2, 4, [130, -2.28, 300.37], 0.004200012, 1.5, 0.65],
  ['yifu_hall', '逸夫楼', 'lab', south, 2491358460,
    36, 15, 2, 4, [-20.2, 0.55, 257.38], 0.011999424, 1.85, 0.7],
  ['civil_eng', '土木工程学院', 'lab', south, 3520503175,
    46, 21, 3, 3.8, [276, -4.42, 236.72], 3.134592768, 4.9, 0.62],
  ['law_school', '法学院', 'lecture', east, 1841729680,
    32, 25, 3, 3.6, [338, -3.97, 61.108], 3.138192667, 1.45, 1.15],
  ['fifth_canteen', '第五食堂', 'canteen', east, 3102798647,
    26, 34, 2, 4, [439.461, -6.88, 97], -1.579796084, 1.25, 0.8],
  ['peach_lake_design', '设计艺术学院桃子湖教学区 D2', 'lab', east, 126632167,
    14, 8.1, 2, 3.65, [651.688, -8.91, -115.87], -1.429739373, 1.38, 0.51],
  ['south_gym', '南校体育馆', 'gymnasium', core, 1302154250,
    40, 62, 2, 5.25, [242, 1.49, -96.63], 0.03598446, 6.25, 0.68],
  ['mechanical', '机械与运载工程学院', 'lab', core, 3701607922,
    13, 26, 2, 4, [308.39, -3.78, 147], -1.562996485, 1.25, 1.4],
  ['organic_chem', '化工院有机楼', 'lab', core, 1032912598,
    24, 14, 2, 4, [252.211, -1.24, -243.87], 0.182931766, 1.55, 0.75],
  ['dorm_14', '十四舍', 'dorm', east, 2680058787,
    28, 10, 3, 3.25, [596, -9.05, 57.03], -3.138592663, 1.2, 0.75],
  ['engineering_lab', '工程实验大楼', 'lab', south, 1379494188,
    42, 17, 2, 4, [235, -5.02, 364.257], 3.121295441, 1.1, 0.85],
  ['green_building', '绿建中心', 'lab', south, 576521841,
    20, 30, 2, 4, [346, -6.36, 350.27], -3.127593568, 1.6, 0.65],
]

function spec([id, name, design, chunkId, seed, width, depth, floors, floorHeight, position, yaw, inside, outside]: Measurement): InteriorZoneSpec {
  const c = Math.cos(yaw), s = Math.sin(yaw), [x, y, z] = position
  const offset = id === 'north_teaching' ? -3 : 0
  const bounds = (w: number, d: number, h: number, tangent: number, normal: number, floor: number) => {
    const dx = (w * Math.abs(c) + d * Math.abs(s)) / 2, dz = (w * Math.abs(s) + d * Math.abs(c)) / 2
    const u = x + tangent * c + normal * s, v = z - tangent * s + normal * c
    return { min: [u - dx, floor, v - dz] as Vec3, max: [u + dx, floor + h, v + dz] as Vec3 }
  }
  const archetype = design === 'canteen' ? 'cafe-club' : design === 'lecture' || design === 'gymnasium' ? 'academic' : design
  return {
    id, buildingId: id, chunkId, seed, name, archetype, designArchetype: design, width, depth, floors, floorHeight,
    entranceYaw: yaw, entrancePosition: [...position], doorWidth: 3.6, propAnchors: [],
    bounds: bounds(width, depth, floors * floorHeight, -offset, -depth / 2, y),
    portal: {
      position: [...position], normal: [s, 0, c], width: 3.6, height: 3.2, label: name + ' · 可进入',
      cutoutBounds: bounds(3.6, inside + outside, 3.28, 0, (outside - inside) / 2, y - .03),
    },
  }
}

function catalogOf(zones: InteriorZoneSpec[], owner?: string, catalog = new InteriorCatalog()) {
  const scene = new Group()
  if (owner) scene.name = 'Campus/' + owner
  scene.userData.interiorZones = zones
  expect(catalog.inspect(scene).size).toBe(0)
  return catalog
}

const modern = () => catalogOf(measurements.map(spec)).build(new CampusGround())

describe('V4 owning chunk and exact portal contract', () => {
  it('treats an explicit empty list as authoritative even for a huge chunk', () => {
    const catalog = new InteriorCatalog(), scene = new Group()
    scene.add(new Mesh(new BoxGeometry(1800, 100, 1800)))
    scene.userData.interiorZones = []
    catalog.inspect(scene)
    expect(catalog.build(new CampusGround())).toEqual([])
  })

  it('reads each chunk once and preserves all 18 exact thresholds, floors, seeds, prop pools and orientations', () => {
    const catalog = new InteriorCatalog(), specs = measurements.map(spec)
    for (const owner of [core, east, south]) catalogOf(specs.filter(s => s.chunkId === owner), owner, catalog)
    const buildings = catalog.build(new CampusGround())
    expect(buildings).toHaveLength(18)
    expect(new Set(buildings.map(designOf))).toEqual(new Set(['library', 'lecture', 'lab', 'dorm', 'canteen', 'gymnasium']))
    for (const b of buildings) {
      const original = specs.find(s => s.id === b.id)!
      expect(b).toMatchObject({ ...original, propAnchors: b.propAnchors })
      expect(original.propAnchors).toHaveLength(0)
      expect(b.offset).toBeCloseTo(b.id === 'north_teaching' ? -3 : 0, 6)
      const front = worldPoint(b, b.offset, 0, b.depth / 2)
      const exterior = worldPoint(b, b.offset, 0, b.depth / 2 + 1)
      for (const i of [0, 1, 2]) {
        expect(front[i]).toBeCloseTo(original.portal!.position[i], 6)
        expect(exterior[i] - front[i]).toBeCloseTo(original.portal!.normal[i], 6)
      }
      expect(portalDepth(b)).toBeCloseTo(measurements.find(m => m[0] === b.id)![11], 5)
      expect(b.floors).toBe(original.floors)
      expect(protectedBounds(b.bounds)).toBe(false)
    }
    const again = catalogOf(buildings).build(new CampusGround())
    for (const [i, b] of again.entries()) {
      for (const [j, p] of b.propAnchors.entries()) for (const k of [0, 1, 2]) {
        expect(p[k]).toBeCloseTo(buildings[i].propAnchors[j][k], 8)
      }
    }
  })

  it('fails invalid batches atomically, including cross-chunk duplicates and wrong owners', () => {
    const catalog = new InteriorCatalog(), a = spec(measurements[0]), b = spec(measurements[1])
    expect(() => catalogOf([a, a], core, catalog)).toThrow(/Duplicate/)
    expect(catalog.build(new CampusGround())).toHaveLength(0)
    expect(() => catalogOf([a], east, catalog)).toThrow(/chunk/)
    catalogOf([a], core, catalog)
    expect(() => catalogOf([{ ...b, id: a.id }], core, catalog)).toThrow(/Duplicate/)
    expect(() => catalogOf([{ ...b, buildingId: a.buildingId }], core, catalog)).toThrow(/Duplicate/)
    expect(catalog.build(new CampusGround())).toHaveLength(1)
  })

  it('refuses malformed yaw, dimensions, height, portal, cut, floor count and seeded prop pools', () => {
    const invalid: ((s: InteriorZoneSpec) => void)[] = [
      s => { s.portal!.normal[1] = .3 }, s => { s.portal!.normal = [1, 0, 0] },
      s => { s.portal!.normal[0] = NaN }, s => { s.entranceYaw += .34 },
      s => { s.portal!.position[1] += .012 }, s => { s.doorWidth = 3.4 },
      s => { s.portal!.height = 2.9 }, s => { s.portal!.width = 3.4 },
      s => { s.portal!.cutoutBounds.min[0] += 3 }, s => { s.bounds.max[1] -= .3 },
      s => { s.width = 43 }, s => { s.floors = 1 }, s => { s.floors = 4 },
      s => { s.floorHeight = Infinity }, s => { s.designArchetype = 'lecture' },
      s => { s.portal = undefined }, s => { s.chunkId = undefined },
    ]
    for (const edit of invalid) {
      const s = spec(measurements[0])
      edit(s)
      expect(() => catalogOf([s])).toThrow()
    }
  })

  it('rejects protected names, unreviewed identities and protected bounds on either side of the opening', () => {
    for (const name of ['毛主席像', '岳麓书院', '革命旧址', '国家文物保护单位', '红楼', '大礼堂', '特藏分馆',
      '自卑亭', '胜利斋', '工程馆', '七舍', '肖劲光故居', 'B_OldLibrary', 'heritage', 'memorial']) {
      expect(() => catalogOf([{ ...spec(measurements[0]), name }])).toThrow(/protected/)
    }
    const s = spec(measurements[0])
    const protectedBox = { min: [16, 160, -1] as Vec3, max: [25, 180, 1] as Vec3 }
    expect(() => catalogOf([{ ...s, bounds: protectedBox }])).toThrow(/protected/)
    expect(() => catalogOf([{ ...s, portal: { ...s.portal!, cutoutBounds: protectedBox } }])).toThrow(/protected/)
    expect(() => catalogOf([{ ...s, buildingId: 'red_hall' }])).toThrow(/protected/)
    expect(() => catalogOf([{ ...s, buildingId: 'unreviewed' }])).toThrow(/protected/)
  })
})

describe('static geometry and furnished floor plans', () => {
  it('fits all 18 matte trims around the existing door, floor and sign, leaving unlisted sites alone', () => {
    const buildings = modern()
    expect(buildings).toHaveLength(18)
    for (const b of buildings) {
      const p = new Paint(b.floorHeight)
      entryTrim(b, p, Math.min(2.7, b.depth / 3.9))
      const { batches, artwork } = p.pack()
      expect(artwork, b.id).toHaveLength(0)
      expect(batches.map(t => t.layer), b.id).toEqual(['matte'])
      const { vertices: v, indices } = batches[0]
      const half = b.doorWidth / 2, h = b.portal!.height
      // Test triangle bounds, not vertices alone: a strip could bridge the
      // opening with all its vertices on the jambs. Only floor paint is exempt.
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 3, c = indices[i + 1] * 3, d = indices[i + 2] * 3
        const lo = Math.min(v[a], v[c], v[d]), hi = Math.max(v[a], v[c], v[d])
        const bottom = Math.min(v[a+1], v[c+1], v[d+1]), top = Math.max(v[a+1], v[c+1], v[d+1])
        if (hi > -half && lo < half && bottom < h) {
          expect(top, b.id).toBeLessThanOrEqual(.022)
          expect(Math.max(v[a+2], v[c+2], v[d+2]), b.id).toBeLessThan(0)
        }
        if (hi > -half - .845 && lo < half + .845) {
          expect(top <= h + .0975 || bottom >= h + .6225, b.id).toBe(true)
        }
      }
    }
    const blank = new Paint(3)
    entryTrim({ ...buildings[0], id: 'unknown' }, blank, 2)
    entryTrim({ ...buildings[0], portal: undefined }, blank, 2)
    expect(blank.pack().batches).toHaveLength(0)
  })

  it('measures real indexed triangles and draws for every furnished interior, with no instance or group fanout', () => {
    const pool = new InteriorResources()
    const expected = {
      library: ['reception', 'shelves', 'reading', 'carrel'],
      lecture: ['vending', 'lockers', 'notice', 'tier', 'aisle', 'lecture-row', 'podium', 'chalk'],
      gymnasium: ['hoop-base', 'hoop-post', 'bleacher', 'balls', 'mats', 'cones'],
      dorm: ['reception', 'mail', 'study', 'bunk', 'wardrobe', 'curtain'],
      lab: ['case', 'glass-office', 'whiteboard', 'worktop'],
      canteen: ['counter', 'cafe', 'dining', 'fridge', 'returns'],
    }
    for (const b of modern()) {
      const g = generateInterior(b, pool)
      const fixtures = g.plans.flatMap(plan => plan.fixtures)
      const kinds = fixtures.map(f => f.kind)
      expect(kinds, b.id).toEqual(expect.arrayContaining(expected[designOf(b)]))
      if (['civil_eng', 'peach_lake_design'].includes(b.id)) expect(kinds).toContain('drafting')
      if (b.id === 'business') expect(kinds).toContain('meeting')
      if (b.id === 'main_library') expect(g.plans.map(p => p.label)).toEqual(['借阅大厅', '社科阅览室', '静读长廊'])
      expect(g.plans.length).toBe(b.floors)
      expect(g.doors).toHaveLength(0)
      let draws = 0, triangles = 0
      g.visual.traverse(mesh => {
        if (!(mesh instanceof Mesh)) return
        expect(mesh).not.toBeInstanceOf(InstancedMesh)
        const geom = mesh.geometry as BufferGeometry
        expect(geom.groups).toHaveLength(0)
        expect(Array.isArray(mesh.material)).toBe(false)
        if (mesh.material.transparent) expect(mesh.material.forceSinglePass || mesh.material.side !== 2).toBe(true)
        expect(geom.getAttribute('position').array.every(Number.isFinite)).toBe(true)
        expect(geom.index!.array.every(i => i < geom.getAttribute('position').count)).toBe(true)
        triangles += geom.index!.count / 3
        draws++
      })
      expect(draws).toBe(g.drawCalls)
      expect(draws, b.id).toBeLessThanOrEqual(12)
      expect(triangles).toBe(g.triangles)
      expect(triangles, b.id).toBeLessThanOrEqual(20_000)
      expect(triangles, b.id).toBeGreaterThan(3000)
      const prisms = 1 + 3 * (b.floors - 1) + fixtures.filter(f => f.kind === 'aisle').length
      const treads = (b.floors - 1) * (4 + 6 * stairPlan(b).count)
      expect(g.collision.geometry.index!.count / 3).toBe(prisms * 12 + treads)
      expect(new Set(g.extraColliders.map(c => c.id)).size).toBe(g.extraColliders.length)
      for (const plan of g.plans) {
        for (const [i, f] of plan.fixtures.entries()) {
          const r = f.footprint
          const description = b.id + '/' + plan.level + '/' + f.kind
          expect(r.x1 >= -b.width / 2 && r.x2 <= b.width / 2 && r.z1 >= -b.depth / 2 && r.z2 <= b.depth / 2, description).toBe(true)
          expect([stairPlan(b).well, ...plan.openings].some(hole => intersects(r, hole)), description).toBe(false)
          if (!plan.level) {
            const opening = { x1: b.offset - 1.8, x2: b.offset + 1.8, z1: b.depth / 2 - portalDepth(b), z2: b.depth / 2 }
            expect(intersects(r, opening), description + ' across the vestibule').toBe(false)
          }
          const conflict = plan.fixtures.slice(0, i).find(other => intersects(r, other.footprint, -.002) &&
            other.lift + other.h > f.lift + .002 && f.lift + f.h > other.lift + .002)
          expect(conflict?.kind, description).toBeUndefined()
        }
      }
      g.dispose()
      expect(pool.activeLabelCount).toBe(0)
    }
    pool.dispose()
  })

  it('keeps four reachable prop slots per storey and replaces provisional locations in holes, doors or furniture', () => {
    const pool = new InteriorResources()
    const invalid = measurements.map(spec)
    for (const z of invalid) z.propAnchors = [z.entrancePosition, [0, 0, 0], [NaN, -1, 0]]
    for (const b of catalogOf(invalid).build(new CampusGround())) {
      const g = generateInterior(b, pool)
      expect(b.propAnchors.length, b.id).toBe(b.floors * 4)
      for (const { level, fixtures, openings } of g.plans) {
        const points = b.propAnchors.map(p => localPoint(b, p)).filter(p => Math.abs(p[1] - level * b.floorHeight) < .08)
        expect(points, b.id).toHaveLength(4)
        for (const [i, [x, y, z]] of points.entries()) {
          expect(y).toBeCloseTo(level * b.floorHeight + .03, 5)
          expect(Math.abs(x)).toBeLessThanOrEqual(b.width / 2 - .99)
          expect(Math.abs(z)).toBeLessThanOrEqual(b.depth / 2 - .99)
          expect(Math.hypot(x - b.offset, z - b.depth / 2)).toBeGreaterThan(2.55)
          expect([stairPlan(b).well, ...openings].some(r => contains(r, x, z, .85))).toBe(false)
          expect(fixtures.some(f => f.lift < 2.2 && contains(f.footprint, x, z, .85))).toBe(false)
          expect(points.slice(0, i).some(([u, , v]) => Math.hypot(u - x, v - z) < 1.94)).toBe(false)
        }
      }
      g.dispose()
    }
    pool.dispose()
  })
})

/** Exercise the shipped capsule, autostep and support code, including the
 * world-space trimesh and the separately registered, oriented solid boxes. */
async function withPhysics(check: (b: Building, g: ReturnType<typeof generateInterior>, physics: PhysicsWorld) => void) {
  const pool = new InteriorResources()
  const physics = new PhysicsWorld(new EventBus(), 0)
  await physics.init()
  try {
    for (const b of modern()) {
      const g = generateInterior(b, pool)
      physics.registerStaticTrimesh(g.collision.name, g.collision)
      for (const c of g.extraColliders) physics.registerStaticOrientedBox(c.id, c.position, c.halfExtents, c.rotationY!, c.tag)
      // The exterior chunk supplies a level, continuous landing up to the sill.
      physics.registerStaticOrientedBox('landing', worldPoint(b, b.offset, -.11, b.depth / 2 + 2.12),
        [3, .11, 2], b.entranceYaw, 'stone')
      try {
        check(b, g, physics)
      } finally {
        for (const id of [g.collision.name, 'landing', ...g.extraColliders.map(c => c.id)]) physics.removeStaticBody(id)
        g.dispose()
      }
      expect(physics.getColliderStats()).toEqual({ bodies: 0, colliders: 0, triangles: 0 })
    }
  } finally {
    physics.dispose()
    pool.dispose()
  }
}

describe('V4 Rapier clearance and connectivity', () => {
  it('has one structural face at each doorway reveal and a single transparent glass pass', () => {
    const pool = new InteriorResources()
    expect(pool.materials.glass).toMatchObject({ forceSinglePass: true, transparent: true, depthWrite: false })
    for (const b of modern()) {
      const g = generateInterior(b, pool)
      const matte = g.visual.getObjectByName(g.visual.name + '/matte') as Mesh
      g.visual.updateMatrixWorld()
      const { offset, doorWidth, depth } = b
      const height = b.portal!.height
      for (const inset of [.02, .081, .14]) {
        const origin = new Vector3(...worldPoint(b, offset + .17, height * .43, depth / 2 - inset))
        for (const side of [-1, 0, 1]) {
          const direction = new Vector3(side, side ? 0 : 1, 0).applyQuaternion(g.visual.quaternion)
          const distance = side ? doorWidth / 2 - side * .17 : height * .57
          const ray = new Raycaster(origin, direction, distance - .001, distance + .001)
          expect(ray.intersectObject(matte), b.id + '/reveal/' + side).toHaveLength(1)
        }
      }
      g.dispose()
    }
    pool.dispose()
  })

  it('keeps the north and dorm 14 portal facades clear of room faces without losing the inside finish', () => {
    const pool = new InteriorResources()
    for (const b of modern().filter(b => ['north_teaching', 'dorm_14', 'main_library'].includes(b.id))) {
      const g = generateInterior(b, pool)
      const matte = g.visual.getObjectByName(g.visual.name + '/matte') as Mesh
      g.visual.updateMatrixWorld()
      const outward = new Vector3(...b.portal!.normal)
      // Probe both side panels and the wall above the door, then the upper slab edge.
      for (const dx of [-4, .3, 4]) {
        for (const y of [b.floorHeight + 1.1, 2 * b.floorHeight - .07]) {
          const point = new Vector3(...worldPoint(b, b.offset + dx, y, b.depth / 2))
          const outside = new Raycaster(point.clone().add(outward), outward.clone().negate(), .99, 1.01)
          expect(outside.intersectObject(matte).length > 0, b.id + '/' + dx + '/' + y)
            .toBe(b.id === 'main_library')
          if (b.id === 'dorm_14' && y < 2 * b.floorHeight - .1) {
            const backing = new Raycaster(point.clone().add(outward), outward.clone().negate(), 1.024, 1.026)
            expect(backing.intersectObject(matte)).toHaveLength(1)
          }
          const inside = new Raycaster(point.clone().sub(outward), outward, .839, .841)
          expect(inside.intersectObject(matte)).toHaveLength(1)
        }
      }
      g.dispose()
    }
    pool.dispose()
  })

  it('matches visible nosings and treads across every flight within 3 cm', async () => {
    let samples = 0, flights = 0
    await withPhysics((b, g, physics) => {
      const stair = stairPlan(b)
      for (const { level } of g.plans.slice(0, -1)) {
        flights++
        for (let i = 0; i < stair.count; i++) for (const f of [.02, .25, .5, .75, .98]) {
          const top = level * b.floorHeight + (i + 1) * stair.step
          const z = stair.start - (i + f) * stair.tread
          for (const lane of [-.34, 0, .34]) {
            const p = worldPoint(b, stair.x + lane * stair.width, top + .15, z)
            const hit = physics.raycast(p, [0, -1, 0], 1.1)
            const finish = f * stair.tread >= .001 && f * stair.tread < .035 ? .0005 : 0
            if (!hit || Math.abs(.15 - hit.distance - finish) > .03) {
              throw new Error('Tread grade ' + [b.id, level, i, f, lane, hit?.distance].join('/'))
            }
            samples++
          }
        }
      }
    })
    expect(flights).toBe(26)
    expect(samples).toBe(8715)
  })

  it('supports the full floor grid, stair seams and anchors, with fitted 1.045 m rails and clear air above them', async () => {
    let grid = 0, profiles = 0, anchors = 0
    await withPhysics((b, g, physics) => {
      const stair = stairPlan(b)
      const cast = (x: number, y: number, z: number, distance: number) =>
        physics.raycast(worldPoint(b, x, y, z), [0, -1, 0], distance)
      for (const [i, p] of b.propAnchors.entries()) {
        const [x, y, z] = localPoint(b, p)
        expect(cast(x, y + .22, z, .4)?.distance, b.id + '/anchor/' + i).toBeCloseTo(.25, 3)
        expect(cast(x, y + 2.2, z, 2.2), b.id + '/anchor headroom').toBeNull()
        anchors++
      }
      for (const plan of g.plans) {
        const y = plan.level * b.floorHeight
        for (let x = -b.width / 2 + .45; x < b.width / 2 - .4; x += .75) {
          for (let z = -b.depth / 2 + .45; z < b.depth / 2 - .4; z += .75) {
            if (plan.openings.some(r => contains(r, x, z, .001))) continue
            if (!cast(x, y + .066, z, .11)) throw new Error('Unsupported slab ' + [b.id, x, y, z].join('/'))
            grid++
          }
        }
        if (plan.level === b.floors - 1) continue
        for (let i = 0; i <= 100; i++) {
          const t = i / 100, h = y + b.floorHeight * t, z = stair.start - t * stair.run
          for (const side of [-1, 0, 1]) {
            const x = stair.x + side * stair.width / 2
            const top = h + (side ? RAIL_HEIGHT : 0)
            const hit = cast(x, top + .32, z, .62)
            const actual = hit ? top + .32 - hit.distance : -Infinity
            // An exact riser seam can belong to either neighbouring tread.
            const edge = t * stair.count
            const levels = [Math.ceil(edge - .0001), Math.ceil(edge + .0001)]
            if (side ? Math.abs(actual - top) > .0002
              : !levels.some(n => Math.abs(actual - y - n * stair.step) <= .03)) {
              throw new Error('Stair or rail profile ' + [b.id, plan.level, t, side, hit?.distance].join('/'))
            }
            if (side && cast(x, h + 1.5, z, .35)) throw new Error('Tall stair wall ' + [b.id, plan.level, t].join('/'))
            profiles++
          }
        }
      }
      for (const dx of [-1.79, 0, 1.79]) for (const y of [.5, 1.55, 2.35, 3.195]) {
        const from = worldPoint(b, b.offset + dx, y, b.depth / 2 + .4)
        const [nx, , nz] = b.portal!.normal
        expect(physics.raycast(from, [-nx, 0, -nz], .4 + portalDepth(b)), b.id + ' doorway').toBeNull()
      }
    })
    expect(RAIL_HEIGHT).toBeCloseTo(1, 1)
    expect(grid).toBeGreaterThan(42_000)
    expect(profiles).toBe(26 * 3 * 101)
    expect(anchors).toBe(176)
  }, 30_000)

  it('walks and sprints in both directions on three lines per opening and flight and over the tiered aisles', async () => {
    let doors = 0, flights = 0, aisles = 0
    await withPhysics((b, g, physics) => {
      const { x, start, end, width } = stairPlan(b)
      const front = b.depth / 2
      for (const sprint of [false, true]) {
        function traverse(u: number, y: number, z: number, targetZ: number, targetY: number) {
          const direction = Math.sign(z - targetZ)
          const input = { forward: 0, right: 0, yaw: b.entranceYaw, sprint, jump: false }
          physics.teleportPlayer(worldPoint(b, u, y + .03, z))
          let framesAirborne = 0
          for (let frame = 0; frame < 240; frame++) {
            if (frame === 12) input.forward = direction
            const state = physics.stepPlayer(input, 1 / 60)
            physics.step(1 / 60)
            const [a, h, v] = localPoint(b, state.position)
            framesAirborne = state.grounded ? 0 : framesAirborne + 1
            if (framesAirborne > 2 || h < Math.min(y, targetY) - .08) throw new Error('Lost support in ' + b.id)
            if ((v - targetZ) * direction > 0) continue
            expect(Math.abs(a - u), b.id).toBeLessThan(.12)
            expect(Math.abs(h - targetY - .03), b.id).toBeLessThan(.08)
            return
          }
          throw new Error('Blocked route ' + [b.id, sprint, u, y, z, targetZ].join('/'))
        }
        for (const dx of [-1.28, 0, 1.28]) {
          traverse(b.offset + dx, 0, front + 2.6, front - 2.1, 0)
          traverse(b.offset + dx, 0, front - 2.1, front + 2.6, 0)
          doors += 2
        }
        for (let floor = 1; floor < b.floors; floor++) for (const side of [-1, 0, 1]) {
          const u = x + side * (width / 2 - .482), upper = floor * b.floorHeight, lower = upper - b.floorHeight
          traverse(u, lower, start + .87, end - .87, upper)
          traverse(u, upper, end - .87, start + .87, lower)
          flights += 2
        }
        for (const plan of g.plans) {
          const y = plan.level * b.floorHeight
          for (const f of plan.fixtures.filter(f => f.kind === 'aisle' && f.yaw === 0)) {
            const a = f.z - f.d / 2 - .28, c = f.z + f.d / 2 + 2 * f.h + .37
            traverse(f.x, y, c, a, y)
            traverse(f.x, y, a, c, y)
            aisles += 2
          }
        }
      }
    })
    expect(doors).toBe(216)
    expect(flights).toBe(312)
    expect(aisles).toBe(56)
  }, 45_000)

  it('turns at the landings on 36 continuous round trips from outside to the top storey and back', async () => {
    await withPhysics((b, _g, physics) => {
      const stair = stairPlan(b)
      const x = stair.x, side = stair.well.x1 - 1.04
      const back = stair.end - .87, base = stair.start + .86, front = b.depth / 2
      const route: Vec3[] = [[b.offset, 0, front - .88], [x, 0, front - .88]]
      for (let n = 1; n < b.floors; n++) {
        const y = n * b.floorHeight
        route.push([x, y, back])
        if (n + 1 < b.floors) route.push([side, y, back], [side, y, base], [x, y, base])
      }
      for (let n = b.floors - 2; n >= 0; n--) {
        const y = n * b.floorHeight
        route.push([x, y, base])
        if (n) route.push([side, y, base], [side, y, back], [x, y, back])
      }
      route.push([x, 0, front - .88], [b.offset, 0, front - .88], [b.offset, 0, front + 2.6])
      for (const sprint of [false, true]) {
        let feet = worldPoint(b, b.offset, .03, front + 2.6)
        physics.teleportPlayer(feet)
        for (const [tx, ty, tz] of route) {
          let reached = false
          for (let frame = 0; frame < 360; frame++) {
            const [u, h, v] = localPoint(b, feet)
            if (Math.hypot(tx - u, tz - v) < .11 && Math.abs(h - .03 - ty) < .075) { reached = true; break }
            const state = physics.stepPlayer({ forward: (v - tz) * 1.65, right: (tx - u) * 1.65,
              yaw: b.entranceYaw, sprint, jump: false }, 1 / 60)
            physics.step(1 / 60)
            feet = state.position
          }
          expect(reached, [b.id, sprint, tx, ty, tz].join('/')).toBe(true)
        }
      }
    })
  }, 30_000)
})

function move(stream: InteriorStreamer, point: Vec3) {
  stream.setPlayerPosition(point)
  stream.update()
}

function previewCanvas() {
  // Exercise the DOM branch of texture allocation even under node. No GPU or
  // native canvas package is required to observe actual THREE.dispose events.
  const strokes: string[] = []
  const context = new Proxy({
    fillText: (str: string) => strokes.push(str),
    createLinearGradient: () => ({ addColorStop() {} }),
  }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  return strokes
}

describe('local streaming and lifetime', () => {
  it('pins the occupied building, resists selection churn and keeps full detail when quality drops', () => {
    const bus = new EventBus(), streamer = new InteriorStreamer(bus)
    const b = modern().find(b => b.id === 'fulin_hall')!
    // Two close competitors on the other side of a narrow street.
    const buildings = [-1, 0, 1].map(i => {
      const center = worldPoint(b, i * (b.width + 2), 0, 0)
      return { ...b, id: String(i), buildingId: String(i), center }
    })
    const added = vi.fn(), removed = vi.fn()
    bus.on('world:collider-added', added)
    bus.on('world:collider-removed', removed)
    streamer.init(new Scene())
    streamer.register(buildings)
    streamer.setQuality('high')
    move(streamer, b.center)
    expect(streamer.activeCount).toBe(2)
    const current = streamer.group.getObjectByName('interior/0')!
    const originalMeshes = current.children.slice()
    expect(originalMeshes.length).toBeGreaterThanOrEqual(5)
    for (let i = 0; i < 12; i++) move(streamer, worldPoint(b, i % 2 ? .6 : -.6, .03, 0))
    expect(added).toHaveBeenCalledTimes(2)
    expect(removed).not.toHaveBeenCalled()
    move(streamer, worldPoint(b, 5.5, b.floorHeight + .03, 0))
    expect(streamer.activeIds.sort()).toEqual(['0', '1'])
    streamer.setQuality('medium')
    streamer.update()
    expect(streamer.activeCount).toBe(2)
    streamer.setQuality('low')
    move(streamer, worldPoint(b, b.width / 2 - .1, 2 * b.floorHeight + .03, 0))
    expect(streamer.activeIds).toEqual(['0'])
    expect(streamer.group.getObjectByName('interior/0')).toBe(current)
    expect(current.children.every((m, i) => m === originalMeshes[i])).toBe(true)
    move(streamer, worldPoint(b, b.width / 2 + 2.1, .03, 0))
    expect(streamer.activeIds).toEqual(['1'])
    streamer.dispose()
  })

  it('prepares without visible objects or events and reuses the same GPU resources on every tier', () => {
    previewCanvas()
    const bus = new EventBus(), streamer = new InteriorStreamer(bus)
    const added = vi.fn(), removed = vi.fn(), events = vi.fn()
    bus.on('world:collider-added', added)
    bus.on('world:collider-removed', removed)
    bus.on('world:interior-zone', events)
    bus.on('audio:play', events)
    const [b, other] = modern()
    try {
      streamer.register([b, other])
      expect(streamer.prewarm('unknown')).toBe(false)
      expect(streamer.prewarm(b.id)).toBe(true)
      expect(streamer.group.children).toHaveLength(0)
      expect(streamer.getExtraSolidColliders()).toHaveLength(0)
      expect(added).not.toHaveBeenCalled()
      expect(events).not.toHaveBeenCalled()
      move(streamer, b.entrancePosition)
      const room = streamer.group.getObjectByName('interior/' + b.id)!
      const atlas = (room.getObjectByName(room.name + '/atlas') as Mesh<BufferGeometry, MeshBasicMaterial>).material.map!
      const version = atlas.version
      const release = vi.fn()
      room.children.forEach(child => (child as Mesh).geometry.addEventListener('dispose', release))
      const count = room.children.length
      for (const tier of ['low', 'medium', 'high'] as const) {
        streamer.setQuality(tier)
        move(streamer, [1500, 0, 1500])
        expect(removed).toHaveBeenCalled()
        expect(streamer.getExtraSolidColliders()).toHaveLength(0)
        expect(room.parent).toBeNull()
        expect(streamer.preparedId).toBe(b.id)
        move(streamer, b.entrancePosition)
        expect(streamer.group.children).toContain(room)
        expect(atlas.version).toBe(version)
        expect(release).not.toHaveBeenCalled()
      }
      move(streamer, [1500, 0, 1500])
      expect(streamer.prewarm(other.id)).toBe(true)
      expect(release).toHaveBeenCalledTimes(count)
      streamer.dispose()
      expect(streamer.prewarm(b.id)).toBe(false)
    } finally {
      streamer.dispose()
      vi.unstubAllGlobals()
    }
  })

  it('loads at the plan edge radius and releases only after the outer hysteresis radius', () => {
    const b = modern()[0], streamer = new InteriorStreamer(new EventBus())
    streamer.register([b])
    const at = (distance: number) => move(streamer, worldPoint(b, 0, 0, b.depth / 2 + distance))
    at(INTERIOR_STREAM_RADIUS + .01)
    expect(streamer.activeCount).toBe(0)
    at(INTERIOR_STREAM_RADIUS - .01)
    const room = streamer.group.children[0]
    expect(room).toBeDefined()
    for (const distance of [35.1, 34.9, 36, INTERIOR_EVICT_RADIUS - .01]) {
      at(distance)
      expect(streamer.group.children[0]).toBe(room)
    }
    at(INTERIOR_EVICT_RADIUS + .01)
    expect(streamer.activeCount).toBe(0)
    expect(streamer.activeLabelCount).toBeGreaterThan(0)
    expect(streamer.preparedId).toBeDefined()
    streamer.dispose()
    expect(streamer.activeLabelCount).toBe(0)
  })

  it('emits a single local HUD value per change, including climb hysteresis, room, exit, eviction and teardown', () => {
    const bus = new EventBus(), streamer = new InteriorStreamer(bus)
    const b = modern().find(b => b.id === 'fulin_hall')!
    const events: (InteriorZoneStatus | null)[] = []
    bus.on('world:interior-zone', value => events.push(value))
    streamer.register([b])
    const at = (x: number, y: number, z: number) => move(streamer, worldPoint(b, x, y, z))
    const front = b.depth / 2, stair = stairPlan(b)
    at(b.offset, .03, front + 2)
    expect(events).toEqual([])
    at(b.offset, .03, front - .8)
    at(b.offset, .03, front - 1.6)
    streamer.update()
    expect(events).toEqual([{ buildingId: b.buildingId, buildingName: b.name, floor: 1, roomLabel: '教学大厅' }])
    for (const delta of [-.36, .04, -.08, .09]) at(stair.x, b.floorHeight / 2 + delta, stair.start - stair.run / 2)
    expect(events).toHaveLength(2)
    expect(events.at(-1)).toMatchObject({ floor: 1, roomLabel: '楼梯间' })
    for (const delta of [.27, .04, -.08, .09]) at(stair.x, b.floorHeight / 2 + delta, stair.start - stair.run / 2)
    expect(events).toHaveLength(3)
    expect(events.at(-1)?.floor).toBe(2)
    at(-6.1, b.floorHeight + .03, -front + 2.1)
    expect(events.at(-1)).toEqual({ buildingId: 'fulin_hall', buildingName: '复临舍', floor: 2, roomLabel: '阶梯教室' })
    at(stair.x, 2 * b.floorHeight + .03, stair.end - .88)
    expect(events.at(-1)?.floor).toBe(3)
    at(0, .03, front + .5)
    at(0, .03, front + 1)
    expect(events.at(-1)).toBeNull()
    expect(events.filter(v => v === null)).toHaveLength(1)
    at(0, .03, front - 2)
    streamer.register([])
    streamer.update()
    expect(events.at(-1)).toBeNull()
    streamer.register([b])
    streamer.update()
    expect(events.at(-1)?.floor).toBe(1)
    streamer.dispose()
    streamer.dispose()
    expect(events.at(-1)).toBeNull()
    expect(events.filter(v => v === null)).toHaveLength(3)
  })

  it('retains one atlas across active rooms and disposes the texture exactly once after the last lease', () => {
    const strokes = previewCanvas()
    const pool = new InteriorResources()
    try {
      const buildings = modern()
      const first = generateInterior(buildings.find(b => b.id === 'main_library')!, pool)
      const map = pool.atlas.material.map!
      const dispose = vi.fn()
      map.addEventListener('dispose', dispose)
      const second = generateInterior(buildings.find(b => b.id === 'fifth_canteen')!, pool)
      expect(pool.atlas.material.map).toBe(map)
      const shared = pool.activeLabelCount
      expect(strokes).toEqual(expect.arrayContaining(['1F 借阅大厅', '2F 社科阅览室', '3F 静读长廊', '辣椒炒肉  ¥ 8']))
      first.dispose()
      first.dispose()
      expect(pool.activeLabelCount).toBeLessThan(shared)
      expect(pool.activeLabelCount).toBeGreaterThan(0)
      expect(dispose).not.toHaveBeenCalled()
      const third = generateInterior(buildings.find(b => b.id === 'fulin_hall')!, pool)
      expect(strokes).toContain('F = ma      E = ½mv²')
      expect(pool.atlas.material.map).toBe(map)
      second.dispose()
      expect(dispose).not.toHaveBeenCalled()
      third.dispose()
      expect(dispose).toHaveBeenCalledTimes(1)
      expect(pool.activeLabelCount).toBe(0)
      expect(pool.atlas.material.map).toBeNull()
    } finally {
      pool.dispose()
      vi.unstubAllGlobals()
    }
  })

  it('releases every geometry, texture and Rapier registration over 100 complete stream/evict cycles', async () => {
    previewCanvas()
    const bus = new EventBus(), physics = new PhysicsWorld(bus, 0)
    const streamer = new InteriorStreamer(bus), scene = new Scene()
    const ids = new Set<string>(), liveGeometry = new Set<BufferGeometry>(), textures = new Set<Texture>()
    let created = 0, disposed = 0, freedMaps = 0
    function track(geometry: BufferGeometry) {
      created++
      liveGeometry.add(geometry)
      geometry.addEventListener('dispose', () => {
        expect(liveGeometry.delete(geometry)).toBe(true)
        disposed++
      })
    }
    try {
      await physics.init()
      connectWorldPhysics(bus, physics)
      bus.on('world:collider-added', ({ id, mesh }) => { ids.add(id); track(mesh.geometry) })
      bus.on('world:solid-added', c => ids.add(c.id))
      bus.on('world:collider-removed', id => { if (!ids.delete(id)) throw new Error('Unknown collider ' + id) })
      const buildings = modern()
      streamer.init(scene)
      streamer.register(buildings)
      streamer.setQuality('low')
      for (let i = 0; i < 100; i++) {
        const b = buildings[i % buildings.length]
        move(streamer, b.entrancePosition)
        expect(streamer.activeIds).toEqual([b.id])
        // The slope mesh and all room boxes occupy two shared fixed bodies.
        expect(physics.getColliderStats()).toMatchObject({ bodies: 2, colliders: ids.size })
        for (const id of ids) expect(physics.hasStaticBody(id), id).toBe(true)
        streamer.group.traverse(node => {
          if (!(node instanceof Mesh)) return
          track(node.geometry)
          const map = (node.material as MeshBasicMaterial).map
          if (!map || textures.has(map)) return
          textures.add(map)
          map.addEventListener('dispose', () => { expect(textures.delete(map)).toBe(true); freedMaps++ })
        })
        move(streamer, [1500, 0, 1500])
        physics.step(1 / 60)
        expect(streamer.group.children).toHaveLength(0)
        expect(streamer.activeLabelCount).toBeGreaterThan(0)
        expect(streamer.preparedId).toBe(b.id)
        expect(ids.size).toBe(0)
        expect(liveGeometry.size).toBeGreaterThan(0)
        expect(liveGeometry.size).toBeLessThanOrEqual(13)
        expect(textures.size).toBeLessThanOrEqual(3) // One shared atlas and the wood and tile finishes.
        expect(freedMaps).toBe(0)
        expect(physics.getColliderStats()).toEqual({ bodies: 0, colliders: 0, triangles: 0 })
      }
      streamer.dispose()
      expect(disposed).toBe(created)
      expect(disposed).toBeGreaterThanOrEqual(600)
      expect(textures.size).toBe(0)
      expect(freedMaps).toBe(3)
      expect(scene.children).toHaveLength(0)
    } finally {
      streamer.dispose()
      physics.dispose()
      vi.unstubAllGlobals()
    }
  }, 30_000)
})
