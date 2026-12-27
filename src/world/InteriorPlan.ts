import type { InteriorZoneSpec, Vec3 } from '../types/world'

export interface Building extends InteriorZoneSpec {
  /** +Z points out through the portal, +X follows the facade. All distances are metres. */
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

export function designOf(b: Building) {
  const design = b.designArchetype ?? b.archetype
  if (design === 'academic') return 'lecture'
  if (design === 'shop' || design === 'cafe-club') return 'canteen'
  return design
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

export interface Rect { x1: number; x2: number; z1: number; z2: number }

export function around(x: number, z: number, w: number, d: number): Rect {
  return { x1: x - w / 2, x2: x + w / 2, z1: z - d / 2, z2: z + d / 2 }
}

export function contains(r: Rect, x: number, z: number, margin = 0) {
  return x >= r.x1 - margin && x <= r.x2 + margin && z >= r.z1 - margin && z <= r.z2 + margin
}

export function intersects(a: Rect, b: Rect, margin = 0) {
  return a.x1 < b.x2 + margin && a.x2 > b.x1 - margin && a.z1 < b.z2 + margin && a.z2 > b.z1 - margin
}

/** Exact non-overlapping slab partition, including openings which meet an exterior edge. */
export function splitSlab(footprint: Rect, openings: Rect[]): Rect[] {
  let parts = [footprint]
  for (const cut of openings) {
    parts = parts.flatMap(r => {
      if (!intersects(r, cut)) return [r]
      const x1 = Math.max(r.x1, cut.x1), x2 = Math.min(r.x2, cut.x2)
      return [
        { ...r, x2: x1 }, { ...r, x1: x2 },
        { x1, x2, z1: r.z1, z2: cut.z1 }, { x1, x2, z1: cut.z2, z2: r.z2 },
      ].filter(p => p.x2 - p.x1 > .0001 && p.z2 - p.z1 > .0001)
    })
  }
  return parts
}

export const SLAB = .16

/** Recover the inward reach of the oriented cut from the two broad-phase
 * extents after subtracting the projected half-width of the opening. */
export function portalDepth(b: Building) {
  if (!b.portal) return 0
  const { normal, cutoutBounds, position, width } = b.portal
  const axis = Math.abs(normal[0]) > Math.abs(normal[2]) ? 0 : 2
  const extent = normal[axis] > 0 ? cutoutBounds.min[axis] : cutoutBounds.max[axis]
  return (Math.abs(position[axis] - extent) - width / 2 * Math.abs(normal[2 - axis])) / Math.abs(normal[axis])
}

/** Superimposed straight flights. Horizontal guards sit outboard of the inclined ones. */
export function stairPlan(b: Building) {
  const width = designOf(b) === 'library' ? 2.9 : designOf(b) === 'gymnasium' ? 2.7 : 2.1
  const run = Math.min(b.floorHeight * 1.95, b.depth - 3.6)
  const start = b.depth / 2 - Math.min(4.5, (b.depth - run) / 2)
  const end = start - run
  const x = b.width / 2 - width / 2 - .48
  const well = around(x, (start + end) / 2, width + .26, run)
  const count = Math.ceil(b.floorHeight / .172)
  return { x, start, end, run, width, well, count, step: b.floorHeight / count, tread: run / count }
}

/** The gym floor stays open to the trusses. The library gallery stops at both
 * jambs and runs the full depth of the original colonnade before crossing it. */
export function atrium(b: Building): Rect | undefined {
  const front = b.depth / 2
  const style = designOf(b)
  if (style === 'gymnasium') return around(0, 0, 30, 43)
  if (style === 'library' && b.depth >= 16) {
    const half = Math.min(3.35, stairPlan(b).well.x1 - 1.75)
    return { x1: -half, x2: half, z1: front - Math.min(22, b.depth * .68), z2: front }
  }
  if (style === 'canteen' && b.depth >= 24) return around(0, front - 7.5, 7, 7)
  if (style === 'lab' && b.width >= 23 && b.depth >= 12) return around(0, front - 5.5, 5.4, 4)
  if (style === 'dorm' || b.floorHeight - SLAB < (b.portal?.height ?? 2.65)) {
    return { x1: b.offset - 2.5, x2: b.offset + 2.5, z1: front - 2.02, z2: front }
  }
}

export function openings(b: Building, level: number): Rect[] {
  if (!level) return []
  const voidRect = atrium(b)
  return voidRect ? [stairPlan(b).well, voidRect] : [stairPlan(b).well]
}

export const DIRECTORY = {
  library: ['借阅大厅', '社科阅览室', '静读长廊'],
  lecture: ['教学大厅', '研讨教室', '自习长廊'],
  gymnasium: ['篮球馆', '观众回廊'],
  lab: ['成果展厅', '实验室走廊', '研究工作室'],
  canteen: ['风味餐厅', '阳光餐厅'],
  dorm: ['值班大厅', '宿舍走廊', '生活长廊'],
}
