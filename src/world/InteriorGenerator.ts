import { Group, Mesh } from 'three'
import type { SolidBox } from '../types/world'
import {
  buildingGroup, CollisionBatch, FloorBatch, InteriorResources,
  MAX_INTERIOR_INSTANCES, Paint, releaseBatch,
} from './InteriorMeshes'
import { indoorAnchors, stairPlan, worldPoint, type Building } from './InteriorCatalog'
import { furnish } from './InteriorFurnishings'

export interface GeneratedInterior {
  building: Building
  visual: Group
  collision: Mesh
  doors: Mesh[]
  extraColliders: SolidBox[]
  instanceCount: number
  dispose(): void
}

const trim = 0x285669, timber = 0xb2734f, cream = 0xf6e7cc, gold = 0xffc369

/**
 * Build a tucked, lightweight interior (<= 180 total instances!) inside a real DigitalHNU
 * building footprint. Never generates fake exterior facade boxes — the real DigitalHNU
 * building architecture remains 100% visible outside with a glowing campus entrance portal!
 */
export function generateInterior(b: Building, pool: InteriorResources): GeneratedInterior {
  if (!b.propAnchors.length) b = { ...b, propAnchors: indoorAnchors(b) }
  const visual = buildingGroup(b, 'interior')
  const p = new Paint(MAX_INTERIOR_INSTANCES)
  const finish = new FloorBatch()
  const slopes = new CollisionBatch(b)
  const extraColliders: SolidBox[] = []
  const labelKeys: string[] = []
  const { width: w, depth: d, floorHeight: storey, offset: entry, doorWidth, floors } = b
  const h = storey * floors, left = -w / 2, right = w / 2, front = d / 2, back = -d / 2
  const doorLeft = entry - doorWidth / 2, doorRight = entry + doorWidth / 2
  const stair = stairPlan(b)
  const a = stair.x - stair.width / 2, c = stair.x + stair.width / 2
  const wood = ['library', 'cafe-club', 'dorm'].includes(b.archetype)
  const floorColor = 0xf2efe7

  function box(tag: string, x: number, y: number, z: number, width: number, height: number, depth: number, color?: number) {
    if (width <= 0 || height <= 0 || depth <= 0) return
    extraColliders.push({
      id: visual.name + '/' + tag + '/' + extraColliders.length,
      position: worldPoint(b, x, y, z), halfExtents: [width / 2, height / 2, depth / 2],
      rotationY: b.entranceYaw, tag,
    })
    if (color !== undefined) p.box(x, y, z, width, height, depth, color)
  }

  function slab(tag: string, x1: number, x2: number, z1: number, z2: number, top: number, depth: number, color: number) {
    box(tag, (x1 + x2) / 2, top - depth / 2, (z1 + z2) / 2, x2 - x1, depth, z2 - z1)
    const skin = tag === 'interior-roof' ? 0 : .012
    if (skin) finish.add(x1, x2, z1, z2, top)
    p.box((x1 + x2) / 2, top - (depth + skin) / 2, (z1 + z2) / 2, x2 - x1, depth - skin, z2 - z1, color)
  }

  function incline(x: number, z: number, y: number, run: number, rise: number, width: number, exterior: boolean) {
    const slope = Math.atan2(rise, run)
    const half = .075
    const length = Math.hypot(run, rise)
    const cy = y + rise / 2 - half * Math.cos(slope)
    const cz = z - run / 2 - half * Math.sin(slope)
    slopes.box(x, cy, cz, width, half * 2, length, 0, slope)
    p.box(x, cy, cz, width, half * 2, length, exterior ? 0xbcb5a5 : timber, 'box', 0, slope)
    if (exterior) return
    // Compact stair handrails (2 bars + 2 glass guards = 4 instances per flight instead of 36!)
    for (const side of [-1, 1]) {
      const sx = x + side * width / 2
      p.box(sx, y + rise / 2 + 1, z - run / 2, .09, .1, length, trim, 'box', 0, slope)
      p.box(sx, y + rise / 2 + .5, z - run / 2, .025, .72, length, 0x82bdce, 'glass', 0, slope)
    }
  }

  // Core interior envelope (tucked neatly inside real building footprint)
  slab('interior-floor', left, right, back, front, 0, b.foundation, floorColor)
  slab('interior-roof', left, right, back, front, h + .22, .22, cream)
  box('interior-wall', 0, h / 2, back, w, h, .28, cream)
  for (const side of [-1, 1]) box('interior-wall', side * w / 2, h / 2, 0, .28, h, d, cream)
  for (const [x1, x2] of [[left, doorLeft], [doorRight, right]]) {
    box('interior-wall', (x1 + x2) / 2, h / 2, front, x2 - x1, h, .28, cream)
  }
  box('interior-wall', entry, (h + 2.65) / 2, front, doorWidth, h - 2.65, .28, cream)
  incline(entry, front + b.approach.run, -b.approach.rise, b.approach.run, b.approach.rise, doorWidth + .84, true)

  // Stairwell safety railings
  for (const sx of [a, c]) {
    box('interior-railing', sx, (h - storey + 1.08) / 2, (stair.start + stair.end) / 2,
      .1, h - storey + 1.08, stair.run)
    p.box(sx, h - storey + .99, (stair.start + stair.end) / 2, .075, .09, stair.run, trim)
  }
  const landing = h - storey
  box('interior-railing', stair.x, landing + .52, stair.start, stair.width, 1.04, .09)
  p.box(stair.x, landing + .99, stair.start, stair.width, .1, .09, trim)
  p.box(stair.x, landing + .48, stair.start, stair.width, .88, .04, 0x82bdce, 'glass')

  // Multi-floor slabs, flights, and warm interior ceiling light bars
  for (let level = 0; level < floors; level++) {
    const y = level * storey
    if (level) {
      slab('interior-floor', left, a, back, front, y, .18, floorColor)
      slab('interior-floor', c, right, back, front, y, .18, floorColor)
      slab('interior-floor', a, c, stair.start, front, y, .18, floorColor)
      slab('interior-stair', a, c, back, stair.end, y, .18, floorColor)
    }
    if (level < floors - 1) {
      incline(stair.x, stair.start, y, stair.run, storey, stair.width, false)
      p.box(stair.x, y + 2.64, stair.start, 1.88, .32, .08, trim)
      labelKeys.push(pool.label(visual, (level + 1) + 'F ↑ ' + (level + 2) + 'F',
        stair.x, y + 2.64, stair.start + .045, 1.83, .31))
    }
    // 2 warm luminous ceiling strips per floor (clean lighting, minimal instances)
    for (const side of [-.24, .24]) {
      p.box(side * w, y + storey - .22, 0, 1.2, .05, Math.min(d - 4, 14), 0xfff4db, 'glow')
    }
  }

  // Glowing campus entrance doorway portal flush with real building front
  const doors: Mesh[] = []
  for (const side of [-1, 1]) {
    const pane = new Mesh(pool.face, pool.pane)
    pane.name = visual.name + '/glass-door'
    pane.position.set(entry + side * doorWidth / 4, 1.325, front + .19)
    pane.scale.set(doorWidth / 2, 2.65, 1)
    pane.rotation.y = side * Math.PI / 2 + Math.PI / 2
    visual.add(pane)
    doors.push(pane)
    p.box(entry + side * (doorWidth / 2 + .065), 1.325, front, .15, 2.65, .42, trim)
  }
  p.box(entry, 2.93, front + .32, doorWidth + 1.6, .56, .22, trim)
  p.box(entry, 3.25, front + .72, doorWidth + 1.9, .12, 1.4, gold)
  p.box(entry, 3.16, front + .68, doorWidth + 1.6, .04, .18, 0xfff1c9, 'glow')
  labelKeys.push(pool.label(visual, b.name, entry, 2.93, front + .44, doorWidth + 1.55, .53))
  labelKeys.push(pool.label(visual, '出口  EXIT', entry, 2.91, front - .16, 2.15, .32, '#ffffff', '#288774', Math.PI))

  const shellCount = p.flush(visual, pool)
  const floor = finish.mesh(wood ? pool.wood : pool.tile)
  visual.add(floor)
  const furniture = new Group()
  furniture.name = 'furniture/' + b.id
  visual.add(furniture)
  furnish(b, p)
  const furnCount = p.flush(furniture, pool)
  const collision = slopes.finish(pool, 'inclines')

  return {
    building: b, visual, collision, doors, extraColliders,
    instanceCount: shellCount + furnCount,
    dispose() {
      pool.releaseLabels(labelKeys)
      releaseBatch(visual)
      floor.geometry.dispose()
      collision.geometry.dispose()
    },
  }
}
