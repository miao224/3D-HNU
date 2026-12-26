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

// 12 curated enterable modern HNU buildings tucked cleanly inside real DigitalHNU
// footprints (strictly excluding ALL protected monuments and heritage buildings!).
// Real DigitalHNU building exteriors are NEVER hidden.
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

function building(site: Site, ground: CampusGround): Building {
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
  result.propAnchors = indoorAnchors(result)
  return result
}

export function indoorAnchors(b: Building): Vec3[] {
  const { width, depth, offset, floors } = b
  const stair = stairPlan(b)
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

/** The flight ascends towards local -Z with clear landings on every floor. */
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

/**
 * Curated non-destructive interior catalog.
 * NEVER hides or replaces real DigitalHNU building meshes (returns empty hidden set).
 */
export class InteriorCatalog {
  private readonly registered = new Map<string, Site>()

  inspect(root: Object3D): Set<Mesh> {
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
    return [...this.registered.values()]
      .map(site => building(site, ground))
      .sort((a, b) => a.id.localeCompare(b.id))
  }
}
