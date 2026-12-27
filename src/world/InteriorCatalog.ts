import { Box3, Mesh, Vector3 } from 'three'
import type { Object3D } from 'three'
import type { InteriorArchetype, InteriorZoneSpec, Vec3 } from '../types/world'
import { indoorAnchors } from './InteriorAnchors'
import { localPoint, worldPoint, type Building } from './InteriorPlan'
import type { CampusGround } from './CampusGround'
import { isHeritageName, protectedBounds } from './Sanctuaries'

export { localPoint, stairPlan, worldPoint, type Building } from './InteriorPlan'
export { indoorAnchors } from './InteriorAnchors'

export const STOREY = 3.4
const PI = Math.PI
const NORTH = PI, EAST = PI / 2, WEST = -EAST, SOUTH = 0
type Bounds = InteriorZoneSpec['bounds']

interface Site {
  id: string
  name: string
  archetype: InteriorArchetype
  x: number
  z: number
  width: number
  depth: number
  yaw: number
  offset: number
  bottom: number
  top: number
}

// Legacy V3 assets carry no per-chunk portal records. Preserve their authored
// prop anchors, terrain sampling and seeds for deterministic multiplayer.
type CuratedEntry = [
  id: string, name: string, archetype: InteriorArchetype,
  x: number, z: number, width: number, depth: number, yaw: number,
  offset: number, floors: number, chunkHint: string,
]
export const CURATED_INTERIORS: readonly CuratedEntry[] = [
  ['fulin_hall',        '复临舍',             'academic',  114,  156, 34, 44,   NORTH, -10, 3, 'core_plaza'],
  ['main_library',      '图书馆总馆',         'library',    46,  -86, 38, 34,   SOUTH,   0, 3, 'core_plaza'],
  ['faculty_office',    '第二办公楼',         'academic',  103, 66.5, 36, 12,   SOUTH,   0, 3, 'core_plaza'],
  ['north_teaching',    '教学北楼',           'academic',  211, 64.5, 24, 12,   NORTH,   0, 3, 'core_plaza'],
  ['central_teaching',  '教学中楼',           'academic',  198,  165, 48, 14,   NORTH,   0, 3, 'core_plaza'],
  ['electrical_hall',   '电气与信息工程学院', 'lab',       167, -205, 44, 11,   SOUTH,   0, 3, 'core_plaza'],
  ['business',          '工商管理学院',       'academic',  126,  265, 30, 11,   NORTH,   0, 3, 'south_engineering'],
  ['yifu_hall',         '逸夫楼',             'lab',       -11,246.5, 50, 12,   NORTH,   0, 3, 'south_engineering'],
  ['civil_eng',         '土木工程学院',       'lab',       276,  252, 44, 17,   NORTH,   0, 3, 'south_engineering'],
  ['law_school',        '法学院',             'academic',  338,   70, 44, 18,   NORTH,   0, 3, 'peach_lake_east'],
  ['fifth_canteen',     '五食堂生活楼',       'cafe-club', 460,   93, 30, 28,   WEST,    0, 2, 'peach_lake_east'],
  ['peach_lake_design', '桃子湖设计艺术楼',   'cafe-club',657.5,-108, 15,  7.5, WEST,    0, 2, 'peach_lake_east'],
]

function seeded(id: string): number {
  let seed = 2166136261
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619)
  return seed >>> 0
}

function planPoint(site: Site, x: number, z: number): [number, number] {
  const c = Math.cos(site.yaw), s = Math.sin(site.yaw)
  return [site.x + x * c + z * s, site.z - x * s + z * c]
}

function envelope(site: Site): Bounds {
  const c = Math.abs(Math.cos(site.yaw)), s = Math.abs(Math.sin(site.yaw))
  const dx = (site.width * c + site.depth * s) / 2
  const dz = (site.depth * c + site.width * s) / 2
  return { min: [site.x - dx, site.bottom, site.z - dz], max: [site.x + dx, site.top, site.z + dz] }
}

function eligible(site: Site): boolean {
  return site.width * site.depth >= 42 && site.top - site.bottom >= 3.6 &&
    !isHeritageName(site.name) && !protectedBounds(envelope(site))
}

function legacyBuilding(site: Site, ground: CampusGround): Building {
  const { id, width, depth, offset, yaw } = site
  const [x, z] = planPoint(site, offset, depth / 2)
  const heightAt = (u: number, v: number) => ground.sample(...planPoint(site, u, v))?.height
  let high = -Infinity, low = Infinity
  const nx = Math.max(2, Math.ceil(width / 6)), nz = Math.max(2, Math.ceil(depth / 6))
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    const h = heightAt(width * (i / nx - .5), depth * (j / nz - .5))
    if (h !== undefined) { high = Math.max(h, high); low = Math.min(h, low) }
  }
  const threshold = heightAt(offset, depth / 2 + 1.5) ?? heightAt(offset, depth / 2) ?? site.bottom
  const floorBase = Number.isFinite(high) ? Math.max(threshold, Math.min(high, threshold + 1.8)) : threshold
  const floor = Math.max(floorBase, id === 'main_library' ? 1.5 : -Infinity) + .08
  const foundation = Math.max(.24, floor - Math.min(Number.isFinite(low) ? low : threshold, threshold) + .24)
  const floors = Math.min(3, Math.max(2, Math.round((site.top - floor) / STOREY)))
  const silhouette = Math.max(floors * STOREY, site.top - floor)
  const bounds = envelope(site)
  bounds.min[1] = floor
  bounds.max[1] = floor + floors * STOREY
  let run = Math.max(1.2, (floor - threshold) * 2.9)
  let rise = 0
  for (let i = 0; i < 3; i++) {
    const toe = heightAt(offset, depth / 2 + run) ?? threshold
    rise = Math.max(0, floor - toe - .025)
    if (rise <= run * .46) break
    run = rise * 2.5
  }
  const result: Building = {
    id, buildingId: id, name: site.name, archetype: site.archetype, seed: seeded(id),
    center: [site.x, floor, site.z], width, depth, offset, foundation, silhouette, bounds,
    entrancePosition: [x, floor, z], entranceYaw: yaw, doorWidth: 2.8, approach: { run, rise },
    floors, floorHeight: STOREY, propAnchors: [],
  }
  result.propAnchors = legacyAnchors(result)
  return result
}

function legacyAnchors(b: Building): Vec3[] {
  const { width, depth, offset, floors } = b
  const run = Math.min(6.6, depth - 3.1)
  const start = depth / 2 - Math.min(4.4, (depth - run) / 2)
  const stair = { x: offset + (offset > 0 ? -1 : 1) * Math.min(3.75, width / 2 - 1.34), start, end: start - run }
  const anchors: [number, number][] = []
  for (const ratio of [-.25, .22, -.36, .34]) {
    for (const fraction of [-.34, .34, -.13, .13, 0]) {
      const x = fraction * width, z = ratio * depth
      if (Math.abs(x - stair.x) < 1.95 && z >= stair.end - 1.65 && z <= stair.start + 1.65) continue
      if (Math.abs(x - offset) < 1.55 && z > 0) continue
      if (anchors.some(([a, b]) => Math.hypot(a - x, b - z) < 1.45)) continue
      anchors.push([x, z])
    }
  }
  const result: Vec3[] = []
  for (let floorIndex = 0; floorIndex < floors; floorIndex++) {
    const y = floorIndex * b.floorHeight + .03
    for (const [x, z] of anchors.slice(0, 4)) result.push(worldPoint(b, x, y, z))
  }
  return result
}

export function interiorAt(buildings: Building[], point: Vec3): Building | null {
  for (const b of buildings) {
    if (point[1] < b.bounds.min[1] - .12 || point[1] >= b.bounds.max[1]) continue
    const [x, , z] = localPoint(b, point)
    if (Math.abs(x) <= b.width / 2 + .001 && Math.abs(z) <= b.depth / 2 + .001) return b
  }
  return null
}

// Positive list of reviewed modern identities. Geometry, seeds, floor counts
// and the owning chunk all come from the supplied zones, never the V3 sites.
const approved = new Set([
  ...CURATED_INTERIORS.map(([id]) => id), 'south_gym', 'mechanical', 'organic_chem',
  'dorm_14', 'engineering_lab', 'green_building',
])

function validVector(point: Vec3) {
  return Array.isArray(point) && point.length === 3 && point.every(Number.isFinite)
}

function safeBounds(bounds: Bounds) {
  return bounds && validVector(bounds.min) && validVector(bounds.max) &&
    bounds.min.every((v, i) => v < bounds.max[i]) && !protectedBounds(bounds)
}

function near(a: number, b: number, tolerance = .0001) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < tolerance
}

export function buildingFromZone(spec: InteriorZoneSpec, owner?: string): Building {
  const { id, buildingId, name, chunkId, bounds, portal, width, depth, floors, floorHeight,
    doorWidth, entrancePosition: p, entranceYaw: yaw, archetype, designArchetype } = spec
  const identity = [name, id, buildingId, portal?.label].join(' ')
  if (!approved.has(buildingId) || !id?.trim() || !name?.trim() ||
      isHeritageName(identity) || /革命|烈士|红色|文保|文物|纪念|revolutionary|national.?heritage|red.?hall/i.test(identity) ||
      ('protected' in spec && spec.protected) || !safeBounds(bounds) || !portal || !safeBounds(portal.cutoutBounds)) {
    throw new Error('Unapproved or protected interior ' + id)
  }
  if (!chunkId?.trim() || (owner && chunkId !== owner)) throw new Error('Wrong interior chunk for ' + id)
  const resolvedDoorWidth = doorWidth ?? portal.width
  const design = designArchetype ?? archetype
  const pool = design === 'lecture' || design === 'gymnasium' ? 'academic' : design === 'canteen' ? 'cafe-club' : design
  if (!['academic', 'library', 'lab', 'cafe-club', 'dorm', 'shop'].includes(archetype) ||
      pool !== archetype || !Number.isInteger(spec.seed) || !Array.isArray(spec.propAnchors) ||
      !width || !depth || width < 12 || depth < 7.5 || width > 100 || depth > 100 ||
      (design === 'gymnasium' && (width < 39 || depth < 56)) ||
      !floorHeight || floorHeight < 3 || floorHeight > 6 || (floors !== 2 && floors !== 3) ||
      !validVector(p) || !Number.isFinite(yaw)) {
    throw new Error('Invalid interior plan ' + id)
  }
  const { min, max } = bounds
  const center: Vec3 = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2]
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const dx = p[0] - center[0], dz = p[2] - center[2]
  const offset = dx * c - dz * s
  const { normal, position, cutoutBounds: cut } = portal
  if (!validVector(normal) || !validVector(position) || !portal.label?.trim() ||
      !near(normal[0], s, .00001) || !near(normal[1], 0, .00001) || !near(normal[2], c, .00001) ||
      !position.every((v, i) => near(v, p[i])) || !near(p[1], min[1]) ||
      !near(dx * s + dz * c, depth / 2) || !near(max[1] - min[1], floors * floorHeight) ||
      !near(max[0] - min[0], width * Math.abs(c) + depth * Math.abs(s)) ||
      !near(max[2] - min[2], depth * Math.abs(c) + width * Math.abs(s)) ||
      !resolvedDoorWidth || !near(resolvedDoorWidth, portal.width) || !near(resolvedDoorWidth, 3.6) || !near(portal.height, 3.2) ||
      Math.abs(offset) + resolvedDoorWidth / 2 + .4 > width / 2 ||
      cut.min[1] > p[1] || cut.max[1] < p[1] + portal.height - .0001 ||
      [0, 2].some(i => Math.min(p[i] - cut.min[i], cut.max[i] - p[i]) + .0001 <
        resolvedDoorWidth / 2 * Math.abs(i === 0 ? c : s))) {
    throw new Error('Misaligned interior portal ' + id)
  }
  // V4's exterior landing and approach belong to the campus chunk. A short
  // shared sill covers the join without projecting a second ramp over a stair.
  const result: Building = {
    ...structuredClone(spec), width, depth, floorHeight, doorWidth: resolvedDoorWidth, center, offset,
    foundation: .24, silhouette: floors * floorHeight, approach: { run: .12, rise: 0 },
  }
  result.propAnchors = indoorAnchors(result)
  return result
}

/** Inspect per owning chunk. No interior hides a DigitalHNU facade. */
export class InteriorCatalog {
  private readonly zones = new Map<string, Building>()
  private readonly registered = new Map<string, Site>()
  private explicitZones = false

  inspect(root: Object3D): Set<Mesh> {
    if ('interiorZones' in root.userData) {
      this.explicitZones = true
      const specs: InteriorZoneSpec[] = root.userData.interiorZones
      if (!Array.isArray(specs)) throw new Error('Invalid interiorZones')
      const owner = root.userData.chunkId ?? /^Campus\/([^/]+)$/.exec(root.name)?.[1]
      const pending = new Map<string, Building>()
      const ids = new Set([...this.zones.values()].map(b => b.buildingId))
      for (const spec of specs) {
        if (this.zones.has(spec.id) || pending.has(spec.id) || ids.has(spec.buildingId)) {
          throw new Error('Duplicate interior ' + spec.id)
        }
        pending.set(spec.id, buildingFromZone(spec, owner))
        ids.add(spec.buildingId)
      }
      for (const [id, b] of pending) this.zones.set(id, b)
      return new Set()
    }

    root.updateWorldMatrix(true, true)
    const rootBox = new Box3()
    root.traverse(node => {
      if (node instanceof Mesh && !('isInstancedMesh' in node) && node.geometry.hasAttribute('position')) {
        rootBox.expandByObject(node, true)
      }
    })
    if (rootBox.isEmpty()) return new Set()

    const pt = new Vector3()
    for (const [id, name, archetype, x, z, width, depth, yaw, offset, floors] of CURATED_INTERIORS) {
      if (this.registered.has(id)) continue
      pt.set(x, (rootBox.min.y + rootBox.max.y) / 2, z)
      if (!rootBox.containsPoint(pt)) continue
      const bottom = Math.max(-20, rootBox.min.y)
      const site: Site = {
        id, name, archetype, x, z, width, depth, yaw, offset,
        bottom, top: bottom + floors * STOREY,
      }
      if (eligible(site)) this.registered.set(id, site)
    }
    // NEVER hide any real DigitalHNU facade mesh!
    return new Set()
  }

  build(ground: CampusGround): Building[] {
    const zones = [...this.zones.values()]
    if (!this.explicitZones) {
      for (const site of this.registered.values()) {
        if (!zones.some(b => b.buildingId === site.id)) zones.push(legacyBuilding(site, ground))
      }
    }
    return zones.sort((a, b) => a.id.localeCompare(b.id))
  }
}
