import { Box3, Mesh, Vector3 } from 'three'
import type { Object3D } from 'three'
import type { InteriorArchetype, InteriorZoneSpec, Vec3 } from '../types/world'
import type { CampusGround } from './CampusGround'
import { isHeritageName, protectedBounds } from './Sanctuaries'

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

export interface Building extends InteriorZoneSpec {
  /** In plan coordinates +Z points out of the door, -Z into the lobby. */
  center: Vec3
  width: number
  depth: number
  offset: number
  foundation: number
  silhouette: number
  approach: { run: number; rise: number }
  floorHeight: number
  doorWidth: number
}

// Wall lines measured on the decoded batches. Meshopt batches also include
// paths, landscaping, roof overhangs and, in two cases, neighbouring wings.
// Width is along the entrance facade. Offset is along local +X.
type Survey = [string, string, InteriorArchetype, number, number, number, number, number, number?]
const surveyed: Record<string, Survey> = {
  B_Fulin: ['fulin_hall', '复临舍', 'academic', 114, 156, 50, 63, NORTH, -17],
  B_Library: ['main_library', '图书馆总馆', 'library', 46, -82, 52, 61, SOUTH],
  B_Office: ['faculty_office', '第二办公楼', 'academic', 103, 83, 52, 49, WEST],
  B_District_1543940476: ['nano_lab', '纳米楼', 'lab', -97, -135, 71, 30, SOUTH, -19],
  B_District_1544638613: ['arts_centre', '艺术教育中心', 'cafe-club', -80, 13, 26, 10.8, WEST + .195],
  B_District_1544638614: ['post_shop', '校园邮局', 'shop', -65.5, 2, 15.6, 9.4, NORTH],
  B_District_272516788: ['east_teaching', '教学东楼', 'academic', -1, -201, 85, 28, SOUTH],
  B_District_312886955: ['zeng_hall', '曾宪梓楼', 'library', -42, 81, 30, 22, EAST],
  B_District_312886965: ['chemistry', '化工楼', 'lab', 19, -146, 119, 21, SOUTH, -28],
  B_District_272516776: ['central_teaching', '教学中楼', 'academic', 190, 165, 99, 24, NORTH],
  B_District_272516779: ['business', '工商管理学院', 'academic', 132, 261, 74, 45, WEST],
  B_District_310763589: ['yifu_hall', '逸夫楼', 'lab', -13, 220, 87, 72, NORTH, 12],
  B_District_337142411: ['environment', '环境馆', 'lab', -28, 137.5, 54, 62, EAST],
  B_District_337142451: ['north_teaching', '教学北楼', 'academic', 198, 64, 134, 20, NORTH, 8],
  B_District_337183033: ['quadrangle', '四合院社团中心', 'cafe-club', 238, 114, 49, 45, NORTH],
  B_District_1544900234: ['architecture', '建筑学院', 'academic', 253, 156.5, 23, 31, NORTH],
}

function seeded(id: string): number {
  let seed = 2166136261
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619)
  return seed >>> 0
}

function archetypeFor(name: string): InteriorArchetype {
  if (/library|study|图书|自习/i.test(name)) return 'library'
  if (/lab|research|science|实验|科研|理工/i.test(name)) return 'lab'
  if (/cafe|coffee|club|咖啡|社团|创客/i.test(name)) return 'cafe-club'
  if (/dorm|residence|apartment|宿舍|公寓/i.test(name)) return 'dorm'
  if (/shop|store|market|kiosk|商店|商铺|超市/i.test(name)) return 'shop'
  return 'academic'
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

function building(site: Site, ground: CampusGround): Building {
  const { id, width, depth, offset, yaw } = site
  const [x, z] = planPoint(site, offset, depth / 2)
  const heightAt = (u: number, v: number) => ground.sample(...planPoint(site, u, v))?.height
  let high = -Infinity, low = Infinity
  const nx = Math.ceil(width / 3), nz = Math.ceil(depth / 3)
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    const h = heightAt(width * (i / nx - .5), depth * (j / nz - .5))
    if (h !== undefined) { high = Math.max(h, high); low = Math.min(h, low) }
  }
  const threshold = heightAt(offset, depth / 2) ?? site.bottom
  // Allow for the library's retained stone forecourt at the foot of its steps.
  const floor = Math.max(high, threshold, id === 'main_library' ? 1.7 : -Infinity) + .08
  const foundation = Math.max(.24, floor - Math.min(low, threshold) + .24)
  const floors = Math.min(4, Math.max(2, Math.round((site.top - floor) / STOREY)))
  const silhouette = Math.max(floors * STOREY, site.top - floor)
  const bounds = envelope(site)
  bounds.min[1] = floor
  bounds.max[1] = floor + floors * STOREY
  let run = Math.max(1.1, (floor - threshold) * 2.9)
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
  result.propAnchors = indoorAnchors(result)
  return result
}

export function indoorAnchors(b: Building): Vec3[] {
  const { width, depth, offset, floors } = b
  const stair = stairPlan(b)
  // Reserve the whole flight, both landings and a straight aisle in front
  // of the actual (sometimes offset) entrance for walking and rescue.
  const anchors: [number, number][] = []
  for (const ratio of [-.25, .22, -.38, .35]) {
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

/** The flight ascends towards local -Z. Its two landings are level with
 * adjacent slabs and there is always a clear path back along the side. */
export function stairPlan(b: Building) {
  const side = b.offset > 0 ? -1 : 1
  const x = b.offset + side * Math.min(3.75, b.width / 2 - 1.34)
  const run = Math.min(6.6, b.depth - 3.1)
  const start = b.depth / 2 - Math.min(4.4, (b.depth - run) / 2)
  return { x, start, end: start - run, run, width: 1.82 }
}

export function worldPoint(b: Building, x: number, y: number, z: number): Vec3 {
  const c = Math.cos(b.entranceYaw), s = Math.sin(b.entranceYaw)
  return [b.center[0] + x * c + z * s, b.center[1] + y, b.center[2] - x * s + z * c]
}

export function localPoint(b: Building, [x, y, z]: Vec3): Vec3 {
  const c = Math.cos(b.entranceYaw), s = Math.sin(b.entranceYaw)
  const dx = x - b.center[0], dz = z - b.center[2]
  return [dx * c - dz * s, y - b.center[1], dx * s + dz * c]
}

export function interiorAt(buildings: Building[], point: Vec3): Building | null {
  for (const b of buildings) {
    if (point[1] < b.bounds.min[1] - .12 || point[1] >= b.bounds.max[1]) continue
    const [x, , z] = localPoint(b, point)
    if (Math.abs(x) <= b.width / 2 + .001 && Math.abs(z) <= b.depth / 2 + .001) return b
  }
  return null
}

function fromSurvey([id, name, archetype, x, z, width, depth, yaw, offset = 0]: Survey,
  bottom: number, top: number): Site {
  return { id, name, archetype, x, z, width, depth, yaw, offset, bottom, top }
}

function positionReader(mesh: Mesh) {
  const position = mesh.geometry.getAttribute('position')
  return (i: number) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld)
}

// Keep the original vertices, UVs, normals and material on the retained half.
// Draw and collision use the very same filtered indices.
function retainFaces(mesh: Mesh, retain: (a: Vector3, b: Vector3, c: Vector3) => boolean): void {
  const geometry = mesh.geometry
  const index = geometry.index?.array
  const count = index?.length ?? geometry.getAttribute('position').count
  const read = positionReader(mesh)
  const indices: number[] = []
  for (let i = 0; i < count; i += 3) {
    const a = index?.[i] ?? i, b = index?.[i + 1] ?? i + 1, c = index?.[i + 2] ?? i + 2
    if (retain(read(a), read(b), read(c))) indices.push(a, b, c)
  }
  mesh.geometry = geometry.clone().setIndex(indices)
}

// The export bakes shops on both sides into the same primitive as the road.
// Find each upper brick frontage by its full storey-height vertical triangle.
// Keep the carriageway, poles, inaccessible west slope and walls abutting the
// protected western building where there is no independent shop footprint.
function streetShops(mesh: Mesh): Site[] {
  const index = mesh.geometry.index?.array
  if (!index) return []
  const read = positionReader(mesh)
  const result: Site[] = []
  for (let i = 0; i < index.length; i += 3) {
    const a = read(index[i]), b = read(index[i + 1]), c = read(index[i + 2])
    if (a.y < 7 || a.x < b.x || Math.abs(a.y - b.y) > .02 || a.y - c.y < 3.6) continue
    const width = Math.hypot(b.x - a.x, b.z - a.z)
    if (width < 7 || width > 25) continue
    const frontX = (a.x + b.x) / 2, frontZ = (a.z + b.z) / 2
    const north = frontX * .606 + frontZ * .796 < 4
    if (north && frontX < -97 && frontX > -130) continue
    const yaw = Math.atan2(b.z - a.z, a.x - b.x) + (north ? 0 : -PI)
    const depth = 9
    const x = frontX - Math.sin(yaw) * depth / 2, z = frontZ - Math.cos(yaw) * depth / 2
    const id = 'denggao_' + Math.abs(Math.round(frontX))
    const cafe = (result.length % 2 === 0) === north
    const site = fromSurvey([id, (cafe ? '麓山咖啡' : '登高文创') + ' ' + (result.length + 1),
      cafe ? 'cafe-club' : 'shop', x, z, width - .48, depth, yaw], c.y - 3.6, a.y)
    if (eligible(site)) result.push(site)
  }
  retainFaces(mesh, (a, b, c) => {
    if (Math.min(a.y, b.y, c.y) < 5) return true
    const x = (a.x + b.x + c.x) / 3, z = (a.z + b.z + c.z) / 3
    return !result.some(site => {
      const dx = x - site.x, dz = z - site.z, co = Math.cos(site.yaw), si = Math.sin(site.yaw)
      return Math.abs(dx * co - dz * si) < site.width / 2 + .48 &&
        Math.abs(dx * si + dz * co - site.depth / 2) < 1.75
    })
  })
  return result
}

const buildingName = /^(?:B_|H_|Building|CampusBuilding|modern)|教学楼|办公楼|图书馆|学院|商铺|咖啡|宿舍|实验楼|公寓/i
const fixture = /(?:fence|wall|rail|bridge|stairs?|balustrade|parapet|pillar|planter|trunk|lintel|eaves|ridge|foot|栏|墙|围挡)/i

/** One registration per building, regardless of the number of material primitives. */
export class InteriorCatalog {
  private readonly sites: Site[] = []
  private readonly source = new Map<string, Mesh[]>()

  inspect(root: Object3D): Set<Mesh> {
    root.updateWorldMatrix(true, true)
    const hidden = new Set<Mesh>()
    const batches = new Map<string, Mesh[]>()
    root.traverse(mesh => {
      if (!(mesh instanceof Mesh) || 'isInstancedMesh' in mesh || !mesh.geometry.hasAttribute('position')) return
      let name = mesh.name
      for (let node: Object3D | null = mesh; node && node !== root; node = node.parent) {
        if (isHeritageName(node.name)) return
        if (buildingName.test(node.name) && !/^Buildings$/i.test(node.name)) name = node.name
      }
      if (mesh.name.startsWith('D_Signs_Fulin')) name = 'B_Fulin'
      if (!buildingName.test(name) || fixture.test(name)) return
      const key = name.replace(/_Glow(?:_\d+)?$/, '')
      if (!batches.has(key)) batches.set(key, [])
      batches.get(key)!.push(mesh)
    })

    for (const [key, meshes] of batches) {
      if (key === 'B_Denggao') {
        for (const mesh of meshes) this.sites.push(...streetShops(mesh))
        continue
      }
      const box = new Box3()
      for (const mesh of meshes) box.expandByObject(mesh, true)
      const { min, max } = box
      const candidates: Site[] = []
      if (key === 'B_PailouRoad' && max.x - min.x > 200) {
        // One glTF primitive contains two buildings 300 m apart.
        candidates.push(fromSurvey(['pailou_kiosk', '牌楼路服务站', 'shop', 306.75, -8, 8.8, 7.5, SOUTH],
          -5.04, -.68))
        candidates.push(fromSurvey(['dorm_14', '十四舍', 'dorm', 593.5, 81, 54, 49, NORTH, -7],
          min.y, max.y))
      } else if (surveyed[key] && box.containsPoint(new Vector3(surveyed[key][3], (min.y + max.y) / 2, surveyed[key][4]))) {
        candidates.push(fromSurvey(surveyed[key], min.y, max.y))
      } else {
        const x = (min.x + max.x) / 2, z = (min.z + max.z) / 2
        const width = max.x - min.x, depth = max.z - min.z
        const side = depth > width
        const yaw = side ? (x > 0 ? WEST : EAST) : (z > 0 ? NORTH : SOUTH)
        const id = key.replace(/^[BH]_/, '').toLowerCase()
        candidates.push(fromSurvey([id, key.replace(/^[BH]_/, ''), archetypeFor(key), x, z,
          side ? depth : width, side ? width : depth, yaw], min.y, max.y))
      }

      if (candidates.some(site => !eligible(site))) continue
      if (key !== 'B_Library' && protectedBounds({ min: min.toArray(), max: max.toArray() })) continue
      this.sites.push(...candidates)
      for (const candidate of candidates) this.source.set(candidate.id, meshes)
      for (const mesh of meshes) {
        // Keep the original exterior until the streamer installs its replacement.
        hidden.add(mesh)
      }
    }
    return hidden
  }

  build(ground: CampusGround): Building[] {
    return this.sites.map(site => building(site, ground)).sort((a, b) => a.id.localeCompare(b.id))
  }

  sourceMeshes(buildingId: string): Mesh[] { return this.source.get(buildingId)?.slice() ?? [] }

  setSourceVisible(buildingId: string, visible: boolean): void {
    for (const mesh of this.sourceMeshes(buildingId)) mesh.visible = visible
  }
}
