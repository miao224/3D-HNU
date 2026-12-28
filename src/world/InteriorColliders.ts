import { BufferGeometry, Float32BufferAttribute, Mesh, Uint32BufferAttribute } from 'three'
import type { SolidBox } from '../types/world'
import type { FloorPlan } from './InteriorLayout'
import type { InteriorResources } from './InteriorMeshes'
import {
  around, atrium, SLAB, splitSlab, stairPlan, worldPoint, type Building, type Rect,
} from './InteriorPlan'

export const RAIL_HEIGHT = 1.045
export const RAIL_WIDTH = .096
export const RAMP_THICKNESS = .14
// At campus coordinates Rapier rounds the ends of independently rotated
// cuboids and world-space prisms differently. Overlap by two millimetres
// *along* the surface to keep zero-radius support rays on those seams.
const JOIN = .002

export function slabs(b: Building, plan: FloorPlan) {
  return splitSlab(around(0, 0, b.width, b.depth), plan.openings)
}

/** Level balustrades stay on the real edges of the cut slab, outside the
 * inclined guard. Never span the top of an arriving or departing flight. */
export function landingRails(b: Building, level: number): Rect[] {
  if (!level) return []
  const { well, start, x, run, end } = stairPlan(b)
  const t = RAIL_WIDTH, edge = t / 2
  const guards = [well.x1 - edge, well.x2 + edge].map(u => around(u, (start + end) / 2, t, run))
  if (level === b.floors - 1) guards.push(around(x, start + edge, well.x2 - well.x1 + 2 * t, t))
  const voidRect = atrium(b)
  if (voidRect) {
    const { x1, x2, z1, z2 } = voidRect
    guards.push(around(x1 - edge, (z1 + z2) / 2, t, z2 - z1),
      around(x2 + edge, (z1 + z2) / 2, t, z2 - z1),
      around((x1 + x2) / 2, z1 - edge, x2 - x1 + 2 * t, t))
    if (z2 < b.depth / 2) guards.push(around((x1 + x2) / 2, z2 + edge, x2 - x1 + 2 * t, t))
  }
  return guards
}

// Outward winding, XYZ signs encoded by bits 0/1/2. Each prism is closed
// with vertical end faces and follows the grade all the way into the join.
const faces = [
  0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5,
  0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3,
]

export function interiorColliders(b: Building, plans: FloorPlan[], pool: InteriorResources) {
  const extraColliders: SolidBox[] = []
  const vertices: number[] = [], indices: number[] = []
  const { width, depth, offset, doorWidth, floorHeight, floors, foundation, approach } = b
  const half = width / 2, front = depth / 2, h = floorHeight * floors
  const stair = stairPlan(b)
  const doorHeight = b.portal?.height ?? 2.65

  function solid(tag: string, r: Rect, bottom: number, height: number) {
    const { x1, x2, z1, z2 } = r
    extraColliders.push({
      id: 'interior/' + b.id + '/' + tag + '/' + extraColliders.length, tag,
      position: worldPoint(b, (x1 + x2) / 2, bottom + height / 2, (z1 + z2) / 2),
      rotationY: b.entranceYaw, halfExtents: [(x2 - x1) / 2, height / 2, (z2 - z1) / 2],
    })
  }

  function prism(r: Rect, bottomAtFront: number, rise: number, thickness: number) {
    const index = vertices.length / 3
    const extension = rise * JOIN / (r.z2 - r.z1)
    for (let i = 0; i < 8; i++) {
      const y = bottomAtFront + (i & 4 ? -extension : rise + extension) + (i & 2 ? thickness : 0)
      vertices.push(...worldPoint(b, i & 1 ? r.x2 : r.x1, y, i & 4 ? r.z2 + JOIN : r.z1 - JOIN))
    }
    for (const n of faces) indices.push(index + n)
  }

  solid('interior-roof', around(0, 0, width, depth), h - SLAB, SLAB)
  solid('interior-wall', around(0, -front + .08, width, .16), 0, h)
  for (const s of [-1, 1]) solid('interior-wall', around(s * (half - .08), 0, .16, depth), 0, h)
  const left = offset - doorWidth / 2, right = offset + doorWidth / 2
  for (const [x1, x2, y] of [[-half, left, 0], [right, half, 0], [left, right, doorHeight]]) {
    solid('interior-wall', { x1, x2, z1: front - .16, z2: front }, y, h - y)
  }
  const apron = around(offset, front + approach.run / 2, doorWidth + (b.portal ? 0 : .84), approach.run)
  prism(apron, -approach.rise - RAMP_THICKNESS, approach.rise, RAMP_THICKNESS)

  for (const plan of plans) {
    const { level } = plan, y = level * floorHeight, thickness = level ? SLAB : foundation
    for (const r of slabs(b, plan)) {
      const landing = level && r.x1 <= stair.x && r.x2 >= stair.x && r.z2 === stair.well.z1
      const joined = level ? {
        x1: Math.max(-half, r.x1 - JOIN), x2: Math.min(half, r.x2 + JOIN),
        z1: Math.max(-front, r.z1 - JOIN), z2: Math.min(front, r.z2 + JOIN),
      } : r
      solid(landing ? 'interior-stair' : 'interior-floor', joined, y - thickness, thickness)
    }
    for (const rail of landingRails(b, level)) solid('interior-railing', rail, y, RAIL_HEIGHT)
    if (level + 1 < floors) {
      prism(stair.well, y - RAMP_THICKNESS, floorHeight, RAMP_THICKNESS)
      // A joined tread strip sits on the inclined stringer. The shallow
      // bevel lifts the capsule before its leading edge reaches each riser.
      // Leave room for the half-millimetre nosing finish and for
      // world-space rounding, even on the shortest (steepest) flights.
      const bevel = .022
      const begin = vertices.length / 3
      const edge = (z: number, h: number) => {
        for (const side of [-.5, .5]) {
          vertices.push(...worldPoint(b, stair.x + side * (stair.width + .24), y + h, z))
        }
      }
      edge(stair.start + .65, 0)
      edge(stair.start + .34, bevel)
      edge(stair.start, bevel)
      for (let i = 0; i < stair.count; i++) {
        const top = (i + 1) * stair.step
        const z = stair.start - i * stair.tread
        const back = i + 1 === stair.count ? floorHeight : top + bevel
        edge(z, top - bevel)
        edge(z - .1, back)
        edge(z - stair.tread, back)
      }
      for (let i = begin; i < vertices.length / 3 - 2; i += 2) {
        indices.push(i, i + 1, i + 3, i, i + 3, i + 2)
      }
      for (const s of [-1, 1]) {
        const x = stair.x + s * stair.width / 2
        prism({ ...stair.well, x1: x - RAIL_WIDTH / 2, x2: x + RAIL_WIDTH / 2 }, y, floorHeight, RAIL_HEIGHT)
      }
    }
    for (const f of plan.fixtures) {
      if (f.kind === 'aisle') {
        prism(f.footprint, y + (f.yaw ? 0 : f.h) - RAMP_THICKNESS, f.yaw ? f.h : -f.h, RAMP_THICKNESS)
      } else solid('interior-' + f.kind, f.footprint, y + f.lift, f.h)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.setIndex(new Uint32BufferAttribute(indices, 1))
  const collision = new Mesh(geometry, pool.collision)
  collision.name = 'campus/interior/' + b.id + '/inclines'
  return { collision, extraColliders }
}
