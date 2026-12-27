import { Group, Mesh, PlaneGeometry, Uint8BufferAttribute } from 'three'
import type { SolidBox } from '../types/world'
import { indoorAnchors } from './InteriorAnchors'
import { interiorColliders } from './InteriorColliders'
import { furnish } from './InteriorFurnishings'
import { planFloor, type FloorPlan } from './InteriorLayout'
import {
  attachBatches, buildingGroup, INTERIOR_DRAW_BUDGET, INTERIOR_TRIANGLE_BUDGET,
  InteriorResources, Paint, releaseBatch,
} from './InteriorMeshes'
import type { Building } from './InteriorPlan'
import { shell } from './InteriorShell'
import { isHeritageName, protectedBounds } from './Sanctuaries'

export interface GeneratedInterior {
  building: Building
  visual: Group
  collision: Mesh
  /** V3 sliding leaves only. V4 portals have permanently clear openings. */
  doors: Mesh[]
  instanceCount: number
  plans: FloorPlan[]
  extraColliders: SolidBox[]
  drawCalls: number
  triangles: number
  dispose(): void
}

/** Static, open-sided vestibules share the same material batches as the rooms.
 * The collision mesh is world-space and is never added to the visible scene. */
export function prepareInterior(b: Building) {
  if (isHeritageName(b.name) || protectedBounds(b.bounds) || (b.portal && protectedBounds(b.portal.cutoutBounds))) {
    throw new Error('Protected interior ' + b.id)
  }
  if (!b.propAnchors.length) b = { ...b, propAnchors: indoorAnchors(b) }
  const plans = Array.from({ length: b.floors }, (_, level) => planFloor(b, level))
  const paint = new Paint(b.floorHeight)
  shell(b, paint, plans)
  furnish(b, paint, plans)
  return { building: b, plans, recipe: paint.pack() }
}

export function generateInterior(building: Building, pool: InteriorResources,
  prepared = prepareInterior(building)): GeneratedInterior {
  const { building: b, plans, recipe } = prepared
  const { collision, extraColliders } = interiorColliders(b, plans, pool)
  const visual = buildingGroup(b, 'interior')
  const lease = new Set<string>()
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    releaseBatch(visual)
    collision.geometry.dispose()
    pool.atlas.release(lease)
  }
  try {
    const doors: Mesh[] = []
    if (!b.portal) for (const s of [-1, 1]) {
      const geometry = new PlaneGeometry(b.doorWidth / 2, 2.65)
      geometry.setAttribute('color', new Uint8BufferAttribute(Array(4).fill([54, 146, 177]).flat(), 3, true))
      const pane = new Mesh(geometry, pool.materials.glass)
      pane.position.set(b.offset + s * b.doorWidth / 4, 1.325, b.depth / 2 + .026)
      pane.name = visual.name + '/glass-door'
      doors.push(pane)
      visual.add(pane)
    }
    const triangles = attachBatches(recipe, visual, pool, lease) + 2 * doors.length
    const drawCalls = visual.children.length
    if (triangles > INTERIOR_TRIANGLE_BUDGET || drawCalls > INTERIOR_DRAW_BUDGET) {
      throw new Error(b.id + ' exceeds the interior budget with ' + triangles + ' triangles and ' + drawCalls + ' draws')
    }
    return { building: b, visual, plans, collision, doors, instanceCount: 0, extraColliders, triangles, drawCalls, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
