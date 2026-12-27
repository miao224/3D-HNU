import type { Vec3 } from '../types/world'
import { planFloor, type FloorPlan } from './InteriorLayout'
import { contains, designOf, localPoint, portalDepth, stairPlan, worldPoint, type Building } from './InteriorPlan'

// Flood the flat floors from real access points. A conservative raster excludes
// even the under-stair space, raised seating, open galleries and low furniture.
const STEP = .25
const CLEAR = .7

function flood(b: Building, plan: FloorPlan) {
  const columns = Math.ceil(b.width / STEP), rows = Math.ceil(b.depth / STEP)
  const state = new Uint8Array(columns * rows)
  const stair = stairPlan(b)
  const blocks = [stair.well, ...plan.openings, ...plan.fixtures.filter(f => f.lift < 2.2).map(f => f.footprint)]
  const left = -b.width / 2 + STEP / 2, back = -b.depth / 2 + STEP / 2
  const xAt = (i: number) => left + (i % columns) * STEP
  const zAt = (i: number) => back + Math.floor(i / columns) * STEP
  const cell = (x: number, z: number) => Math.round((x - left) / STEP) + columns * Math.round((z - back) / STEP)
  for (const r of blocks) {
    const x1 = Math.max(0, Math.ceil((r.x1 - CLEAR - left) / STEP))
    const x2 = Math.min(columns, 1 + Math.floor((r.x2 + CLEAR - left) / STEP))
    const z1 = Math.max(0, Math.ceil((r.z1 - CLEAR - back) / STEP))
    const z2 = Math.min(rows, 1 + Math.floor((r.z2 + CLEAR - back) / STEP))
    for (let j = z1; j < z2; j++) state.fill(1, j * columns + x1, j * columns + x2)
  }
  const queue = new Int32Array(state.length)
  let end = 0
  function visit(i: number) {
    if (state[i] !== 0 || Math.abs(xAt(i)) > b.width / 2 - .86 || Math.abs(zAt(i)) > b.depth / 2 - .86) return
    state[i] = 2
    queue[end++] = i
  }
  visit(plan.level ? cell(stair.x, stair.end - .89) : cell(b.offset, b.depth / 2 - .89))
  for (let i = 0; i < end; i++) {
    const at = queue[i]
    visit(at + 1)
    visit(at - 1)
    visit(at + columns)
    visit(at - columns)
  }
  return { blocks, reachable: (x: number, z: number) => state[cell(x, z)] === 2, xAt, zAt, cells: queue.subarray(0, end) }
}

/** Preserve usable serialized anchors. Refit provisional ones in a stable order,
 * leaving space for the largest indoor prop in any quarter-turn orientation. */
export function indoorAnchors(b: Building): Vec3[] {
  if (!b.portal) {
    const result: Vec3[] = []
    const stair = stairPlan(b)
    for (let level = 0; level < b.floors; level++) {
      const y = level * b.floorHeight + .03
      for (const x of [-b.width * .32, b.width * .32, 0]) for (const z of [-b.depth * .28, b.depth * .2]) {
        if (Math.abs(x - stair.x) < 2.2 && z > stair.end - 1.8 && z < stair.start + 1.8) continue
        if (result.filter(p => Math.abs(p[1] - (b.center[1] + y)) < .1).some(p => Math.hypot(p[0] - worldPoint(b, x, y, z)[0], p[2] - worldPoint(b, x, y, z)[2]) < 1.8)) continue
        result.push(worldPoint(b, x, y, z))
        if (result.filter(p => Math.abs(p[1] - (b.center[1] + y)) < .1).length >= 4) break
      }
    }
    return result
  }
  const result: Vec3[] = []
  const stair = stairPlan(b), gym = designOf(b) === 'gymnasium', entry = Math.max(4.6, portalDepth(b) + 1)
  const supplied = b.propAnchors.filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))
    .map(p => localPoint(b, p))
  for (let level = 0; level < b.floors; level++) {
    const y = level * b.floorHeight + .03
    const { blocks, cells, reachable, xAt, zAt } = flood(b, planFloor(b, level))
    const chosen: [number, number][] = []
    function clear(x: number, z: number) {
      if (Math.abs(x) > b.width / 2 - 1 || Math.abs(z) > b.depth / 2 - 1) return false
      if (x > stair.well.x1 - 2.36 && z > stair.end - 2.55) return false
      if (x > b.offset - 2.58 && z > b.depth / 2 - entry) return false
      if (gym && Math.abs(x) < 15.9 && Math.abs(z) < 22.5) return false
      if (blocks.some(r => contains(r, x, z, .86))) return false
      return reachable(x, z) && chosen.every(([u, v]) => Math.hypot(x - u, z - v) >= 1.95)
    }
    for (const [x, h, z] of supplied) {
      if (Math.abs(h - y) < .015 && clear(x, z)) chosen.push([x, z])
      if (chosen.length === 4) break
    }
    // Spread hiding spots among different bays. Avoid directing the entire
    // prop pool to the same vestibule when a plan has several usable wings.
    for (const sx of [-1, 1, 0]) for (const sz of [-1, 1, 0]) {
      if (chosen.length === 4) break
      let best = Infinity, index = -1
      for (const i of cells) {
        const x = xAt(i), z = zAt(i)
        const score = (x - sx * b.width * .41) ** 2 + (z - sz * b.depth * .35) ** 2
        if (score < best && clear(x, z)) { index = i; best = score }
      }
      if (index >= 0) chosen.push([xAt(index), zAt(index)])
    }
    for (const [x, z] of chosen) result.push(worldPoint(b, x, y, z))
  }
  return result
}
