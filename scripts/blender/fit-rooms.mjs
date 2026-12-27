/** Reserve the occupied side of the V4 interior walls in the exterior collision
 * streams. Clip against the actual oriented volume, never its world AABB.
 * Inactive interiors keep continuous terrain underneath the complete slab.
 */
import { readFileSync } from 'node:fs'
import { Triangle, Vector3 } from 'three'

const plans = JSON.parse(readFileSync(new URL('./survey/entrances.json', import.meta.url)))
const rooms = plans.map(({ bounds: { min, max }, entranceYaw, width, depth, entrancePosition, outside }) => {
  const c = Math.cos(entranceYaw), s = Math.sin(entranceYaw)
  const x = (min[0] + max[0]) / 2, z = (min[2] + max[2]) / 2
  const u = a => (a[0] - x) * c - (a[2] - z) * s
  const v = a => (a[2] - z) * c + (a[0] - x) * s
  const jamb = u(entrancePosition)
  const floor = min[1]
  return {
    min, max, floor,
    room: [
      a => u(a) + width / 2 - .09, a => width / 2 - .09 - u(a),
      a => v(a) + depth / 2 - .09, a => depth / 2 - .09 - v(a),
      a => a[1] - floor + .105, a => max[1] - .09 - a[1],
    ],
    sill: [
      a => u(a) - jamb + 1.8, a => jamb + 1.8 - u(a),
      a => v(a) - depth / 2 + .11, a => depth / 2 + outside - v(a),
    ],
  }
})

function divide(polygon, signed) {
  const inside = [], outside = []
  let p = polygon.at(-1), h = signed(p)
  for (const q of polygon) {
    const k = signed(q)
    if (h * k < 0) {
      const t = h / (h - k)
      const intersection = p.map((x, i) => x + t * (q[i] - x))
      inside.push(intersection)
      outside.push(intersection)
    }
    if (k >= 0) inside.push(q)
    if (k <= 0) outside.push(q)
    p = q
    h = k
  }
  return [inside, outside]
}

function carve(polygon, planes, floor) {
  const keep = []
  let remainder = polygon
  for (const signed of planes) {
    const [inside, outside] = divide(remainder, signed)
    if (inside.length < 3) return [polygon]
    if (outside.length >= 3) keep.push(outside)
    remainder = inside
  }
  if (floor !== undefined) {
    if (remainder.every(a => a[1] <= floor + .001)) return [polygon]
    keep.push(remainder.map(([x, y, z]) => [x, Math.min(y, floor - .02), z]))
  }
  return keep
}

/** The two academy gates stand on raised stone platforms. The sections at
 * chest height contain the vertical risers, but none of the horizontal
 * treads. Surveyed axes follow the tilted original paved walk. */
function academyApproach(name, vertices, indices) {
  if (name !== 'S_Walks' && name !== 'B_Col_SecondGate') return
  const points = [...vertices], faces = [...indices]
  const slope = .196, cos = 1 / Math.hypot(1, slope)
  function vertex(x, y, offset) {
    points.push(x - slope * cos * offset, y, -98.98 + (x + 251) * slope + cos * offset)
  }
  function strip(samples, low, high, wall = false) {
    let index = points.length / 3
    for (const [j, [x, v]] of samples.entries()) {
      if (wall) { vertex(x, low, v); vertex(x, high, v) }
      else { vertex(x, v, low); vertex(x, v, high) }
      if (j > 0) {
        faces.push(index, index + 1, index + 3, index, index + 3, index + 2)
        index += 2
      }
    }
  }
  if (name === 'S_Walks') {
    // Heights are taken from the top face of each landing. Endpoints
    // feather into the surrounding courtyard so running works both ways.
    strip([[-277, 6.49], [-275, 6.755], [-270, 6.55], [-269.32, 6.739],
      [-263.95, 6.739], [-262.64, 6.27], [-249.3, 5.72], [-247.71, 6.726],
      [-242.31, 6.726], [-239.18, 5.29], [-235, 5.131], [-233.7, 4.934]], -2.64, 3.76)
  } else {
    // Keep the two open door leaves and flanking wall solid at the new
    // landing height. Preserve the entire 2.8 m clear central passage.
    for (const side of [-1, 1]) {
      const inner = .56 + side * 1.4
      strip([[-243.6, inner], [-245.1, inner], [-245.1, .56 + side * 9.7]], 6.62, 10.15, true)
    }
  }
  return { POSITION: Float32Array.from(points), indices: Uint32Array.from(faces) }
}

export function reserveRooms(chunk, name, vertices, indices) {
  if (chunk === 'yuelu_academy') return academyApproach(name, vertices, indices)
  // Positive list excludes every heritage mesh, station, ramp surface and bridge.
  const surface = /^S_(Terrain|Walks)$/.test(name)
  if (!surface && !/^B_Col_(Entrances|District|Fulin|PeachLakeArt|WestExit)$/.test(name)) return
  const polygons = []
  let changed = false
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [0, 1, 2].map(j => {
      const v = indices[i + j] * 3
      return [vertices[v], vertices[v + 1], vertices[v + 2]]
    })
    let parts = [tri]
    for (const { min, max, room, floor, sill } of rooms) {
      if (tri.every(v => v[1] <= floor + (surface ? .001 : -.105)) ||
          tri.every(v => v[1] >= max[1] - .09) ||
          tri.every(v => v[0] < min[0] - 2) || tri.every(v => v[0] > max[0] + 2) ||
          tri.every(v => v[2] < min[2] - 2) || tri.every(v => v[2] > max[2] + 2)) continue
      if (surface) {
        parts = parts.flatMap(t => carve(t, room.slice(0, 4), floor))
        parts = parts.flatMap(t => carve(t, sill, floor))
      } else parts = parts.flatMap(t => carve(t, room))
    }
    if (parts.length !== 1 || parts[0] !== tri) changed = true
    polygons.push(...parts)
  }
  if (!changed) return
  const points = [], faces = [], seen = new Map()
  const tri = new Triangle(new Vector3(), new Vector3(), new Vector3())
  function index(p) {
    const key = p.join('/')
    if (!seen.has(key)) {
      seen.set(key, points.length / 3)
      points.push(...p)
    }
    return seen.get(key)
  }
  for (const polygon of polygons) {
    const p = polygon.map(v => v.map(Math.fround))
    for (let j = 2; j < p.length; j++) {
      tri.a.fromArray(p[0])
      tri.b.fromArray(p[j - 1])
      tri.c.fromArray(p[j])
      if (tri.getArea() > 1e-9) faces.push(index(p[0]), index(p[j - 1]), index(p[j]))
    }
  }
  return { POSITION: Float32Array.from(points), indices: Uint32Array.from(faces) }
}
