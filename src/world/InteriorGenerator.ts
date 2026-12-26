import { Group, Mesh } from 'three'
import type { SolidBox } from '../types/world'
import { buildingGroup, CollisionBatch, FloorBatch, InteriorResources, Paint, releaseBatch } from './InteriorMeshes'
import { indoorAnchors, stairPlan, worldPoint, type Building } from './InteriorCatalog'
import { furnish } from './InteriorFurnishings'

export interface GeneratedInterior {
  building: Building
  visual: Group
  collision: Mesh
  doors: Mesh[]
  extraColliders: SolidBox[]
  dispose(): void
}

const trim = 0x285669, timber = 0xb2734f, cream = 0xf6e7cc, gold = 0xffc369
const facade = { academic: 0xce8267, library: 0xb76653, lab: 0x95adbb, 'cafe-club': 0x67a595,
  shop: 0x4b8797, dorm: 0xd49a72 }

/** Build the visual and physical envelope from the same plan. Static boxes
 * cover flat surfaces. A single mesh holds the sloped walking surfaces. */
export function generateInterior(b: Building, pool: InteriorResources): GeneratedInterior {
  if (!b.propAnchors.length) b = { ...b, propAnchors: indoorAnchors(b) }
  const visual = buildingGroup(b, 'interior')
  const p = new Paint()
  const finish = new FloorBatch()
  const slopes = new CollisionBatch(b)
  const extraColliders: SolidBox[] = []
  const { width: w, depth: d, floorHeight: storey, offset: entry, doorWidth, floors } = b
  const h = storey * floors, left = -w / 2, right = w / 2, front = d / 2, back = -d / 2
  const doorLeft = entry - doorWidth / 2, doorRight = entry + doorWidth / 2
  const stair = stairPlan(b)
  const a = stair.x - stair.width / 2, c = stair.x + stair.width / 2
  const stone = facade[b.archetype]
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

  // A positive X rotation raises the -Z edge. Place the upper face (not
  // its centre) on the exact line between landings to avoid a lip at either end.
  function incline(x: number, z: number, y: number, run: number, rise: number, width: number, exterior: boolean) {
    const slope = Math.atan2(rise, run)
    const half = .075
    const length = Math.hypot(run, rise)
    const cy = y + rise / 2 - half * Math.cos(slope)
    const cz = z - run / 2 - half * Math.sin(slope)
    slopes.box(x, cy, cz, width, half * 2, length, 0, slope)
    p.box(x, cy, cz, width, half * 2, length, exterior ? 0xbcb5a5 : trim, 'box', 0, slope)
    if (exterior) {
      for (const side of [-1, 1]) {
        p.box(x + side * (width / 2 - .09), cy + .077, cz, .095, .02, length, gold, 'box', 0, slope)
      }
      return
    }
    const steps = Math.ceil(rise / .19)
    for (let i = 0; i < steps; i++) {
      const top = y + (i + 1) * rise / steps
      const tread = z - (i + .5) * run / steps
      p.box(x, top - rise / steps / 2, tread, width, rise / steps, run / steps, timber)
      p.box(x, top + .003, tread + run / steps / 2 - .018, width, .012, .036, gold)
    }
    for (const side of [-1, 1]) {
      const sx = x + side * width / 2
      for (let i = 0; i <= 6; i++) p.box(sx, y + rise * i / 6 + .5, z - run * i / 6, .055, 1, .055, trim)
      p.box(sx, y + rise / 2 + 1, z - run / 2, .095, .1, length, trim, 'box', 0, slope)
      p.box(sx, y + rise / 2 + .5, z - run / 2, .022, .72, length, 0x82bdce, 'glass', 0, slope)
    }
  }

  slab('interior-floor', left, right, back, front, 0, b.foundation, floorColor)
  slab('interior-roof', left, right, back, front, h + .22, .22, cream)
  box('interior-wall', 0, h / 2, back, w, h, .28, cream)
  for (const side of [-1, 1]) box('interior-wall', side * w / 2, h / 2, 0, .28, h, d, cream)
  for (const [x1, x2] of [[left, doorLeft], [doorRight, right]]) {
    box('interior-wall', (x1 + x2) / 2, h / 2, front, x2 - x1, h, .28, cream)
  }
  box('interior-wall', entry, (h + 2.65) / 2, front, doorWidth, h - 2.65, .28, cream)
  incline(entry, front + b.approach.run, -b.approach.rise, b.approach.run, b.approach.rise, doorWidth + .84, true)
  // Side guards are continuous on the open edge of every flight, including
  // the top floor where one can otherwise walk sideways into the stairwell.
  for (const sx of [a, c]) {
    box('interior-railing', sx, (h - storey + 1.08) / 2, (stair.start + stair.end) / 2,
      .1, h - storey + 1.08, stair.run)
    p.box(sx, h - storey + .99, (stair.start + stair.end) / 2, .075, .09, stair.run, trim)
    for (let n = 0; n <= 6; n++) p.box(sx, h - storey + .5, stair.start - n * stair.run / 6, .045, 1, .045, trim)
  }
  const landing = h - storey
  box('interior-railing', stair.x, landing + .52, stair.start, stair.width, 1.04, .09)
  p.box(stair.x, landing + .99, stair.start, stair.width, .1, .09, trim)
  p.box(stair.x, landing + .48, stair.start, stair.width, .88, .04, 0x82bdce, 'glass')

  for (let level = 0; level < floors; level++) {
    const y = level * storey
    if (level) {
      slab('interior-floor', left, a, back, front, y, .18, floorColor)
      slab('interior-floor', c, right, back, front, y, .18, floorColor)
      slab('interior-floor', a, c, stair.start, front, y, .18, floorColor)
      slab('interior-stair', a, c, back, stair.end, y, .18, floorColor)
    }
    if (level < floors - 1) incline(stair.x, stair.start, y, stair.run, storey, stair.width, false)
    // Coloured spandrels and window reveals on the street and the courtyard.
    for (const side of [-1, 1]) {
      const z = side * (front + .16)
      p.box(0, y + storey - .23, z, w + .2, .46, .23, stone)
      const count = Math.max(1, Math.floor(w / 4))
      const bay = w / count
      for (let i = 0; i < count; i++) {
        const x = left + (i + .5) * bay
        if (side === 1 && !level && Math.abs(x - entry) < doorWidth / 2 + bay / 2) continue
        p.box(x, y + 1.72, z, bay * .77, 1.78, .08, trim)
        p.box(x, y + 1.72, z + side * .04, bay * .72, 1.62, .04, 0x74aec2)
        p.box(x, y + 1.72, z + side * .07, .055, 1.62, .05, cream)
        p.box(x, y + .84, z, bay * .81, .09, .32, cream)
        p.box(x, y + 1.72, side * (front - .155), bay * .75, 1.62, .055, 0xbaddec)
        p.box(x, y + 1.72, side * (front - .19), .06, 1.65, .07, trim)
      }
    }
    const lampCount = Math.max(1, Math.floor(w / 6))
    for (let i = 0; i < lampCount; i++) {
      for (let z = back + 2.1; z < front; z += 5) {
        const x = left + (i + .5) * w / lampCount
        if (x > a - .8 && x < c + .8 && z > stair.end && z < stair.start) continue
        p.box(x, y + storey - .215, z, 1.55, .045, .33, 0xfff4db, 'glow')
      }
    }
    if (level < floors - 1) {
      p.box(stair.x, y + 2.64, stair.start, 1.88, .32, .08, trim)
      pool.label(visual, (level + 1) + 'F   ↑   ' + (level + 2) + 'F', stair.x, y + 2.64, stair.start + .045, 1.83, .31)
    }
  }
  const doors: Mesh[] = []
  for (const side of [-1, 1]) {
    const pane = new Mesh(pool.face, pool.pane)
    pane.name = visual.name + '/glass-door'
    pane.position.set(entry + side * doorWidth / 4, 1.325, front + .19)
    pane.scale.set(doorWidth / 2, 2.65, 1)
    pane.rotation.y = side * Math.PI / 2 + Math.PI / 2
    visual.add(pane)
    doors.push(pane)
    // Slightly overlap the masonry so no face is coplanar with the reveal.
    p.box(entry + side * (doorWidth / 2 + .065), 1.325, front, .15, 2.65, .42, trim)
  }
  p.box(entry, 2.93, front + .32, doorWidth + 1.6, .56, .22, trim)
  p.box(entry, 3.25, front + .84, doorWidth + 1.98, .12, 1.84, gold)
  pool.label(visual, b.name, entry, 2.93, front + .44, doorWidth + 1.55, .53)
  pool.label(visual, '出口  EXIT', entry, 2.91, front - .16, 2.15, .32, '#ffffff', '#288774', Math.PI)
  p.flush(visual, pool)
  const floor = finish.mesh(wood ? pool.wood : pool.tile)
  visual.add(floor)
  const furniture = new Group()
  furniture.name = 'furniture/' + b.id
  visual.add(furniture)
  furnish(b, p)
  p.flush(furniture, pool)
  const collision = slopes.finish(pool, 'inclines')
  return {
    building: b, visual, collision, doors, extraColliders,
    dispose() { releaseBatch(visual); floor.geometry.dispose(); collision.geometry.dispose() },
  }
}
