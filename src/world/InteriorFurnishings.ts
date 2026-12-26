import { localPoint, stairPlan, type Building } from './InteriorCatalog'
import type { Paint } from './InteriorMeshes'

const walnut = 0x875137, maple = 0xe2aa6c, steel = 0x395565, linen = 0xffefd5
const teal = 0x438787, navy = 0x23586c
const books = [0x3f8387, 0xf19a55, 0xb95251, 0xfacc67, 0x4988ab, 0xf4dbc2]

/** Furniture uses the shared box, cylinder and leaf batches. The foyer, stairs,
 * reserved prop anchors and aisles stay clear even on narrow street frontages. */
export function furnish(b: Building, p: Paint) {
  const { width, depth, floors, floorHeight, archetype, offset } = b
  const stair = stairPlan(b)
  const anchors = b.propAnchors.map(point => localPoint(b, point))
  let seed = b.seed
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000
  }
  function plant() {
    p.box(0, .23, 0, .45, .46, .45, 0xd57158, 'round')
    p.box(0, .45, 0, .51, .09, .51, 0xffbf80, 'round')
    for (let i = 0; i < 5; i++) {
      const a = i * 2.4
      p.box(.21 * Math.sin(a), .8, .21 * Math.cos(a), .34, .86, .25, i % 2 ? 0x458663 : 0x84ae53,
        'leaf', a, .55)
    }
  }
  function desk(top = maple) {
    p.box(0, .76, 0, 1.54, .085, .74, top)
    for (const x of [-.67, .67]) p.box(x, .36, 0, .07, .72, .64, steel)
    p.box(0, .48, -.31, 1.3, .37, .05, walnut)
    p.box(-.24, .82, 0, .48, .04, .32, linen)
    p.box(-.24, .849, 0, .47, .02, .31, teal)
    p.box(.46, .92, -.12, .15, .21, .15, linen, 'round')
  }
  function chair(x: number, z: number, color: number) {
    p.box(x, .46, z, .56, .085, .52, color)
    p.box(x, .7, z + .22, .56, .49, .09, color)
    for (const side of [-1, 1]) {
      p.box(x + side * .22, .22, z, .045, .44, .045, steel)
      p.box(x + side * .22, .022, z, .045, .044, .49, steel)
    }
  }
  function shelf() {
    p.box(0, 1.02, -.17, 1.65, 2.04, .08, walnut)
    for (const side of [-1, 1]) p.box(.81 * side, 1.02, 0, .08, 2.04, .44, walnut)
    for (let i = 0; i <= 4; i++) {
      const y = .09 + i * .48
      p.box(0, y, 0, 1.6, .06, .45, maple)
      if (i === 4) break
      for (let k = 0; k < 10; k++) {
        const h = .25 + random() * .15
        p.box(-.68 + k * .15, y + h / 2 + .03, .025, .127, h, .31, books[Math.floor(random() * books.length)])
      }
    }
  }
  function station(index: number) {
    switch (archetype) {
      case 'library':
        if (index % 3) shelf()
        else { desk(); chair(0, .65, teal) }
        break
      case 'academic':
        desk()
        chair(0, .65, index % 2 ? teal : navy)
        break
      case 'lab':
        desk(0xe7eef2)
        p.box(.36, 1.12, .11, .51, .5, .3, steel)
        p.box(.36, 1.14, .275, .43, .32, .04, 0x82d6d3, 'glow')
        for (const x of [-.52, -.33, -.14]) p.box(x, .98, -.07, .14, .28, .14, x === -.33 ? teal : 0x609ddb, 'round')
        break
      case 'cafe-club':
        p.box(0, .67, 0, 1.14, .09, 1.14, maple, 'round')
        p.box(0, .32, 0, .13, .64, .13, steel, 'round')
        p.box(0, .03, 0, .63, .06, .63, steel, 'round')
        p.box(0, .81, 0, .17, .22, .17, linen, 'round')
        chair(.27, .73, 0xdc7959)
        chair(-.55, .48, navy)
        break
      case 'dorm':
        p.box(0, .22, 0, 1.94, .44, .94, walnut)
        p.box(0, .54, 0, 1.92, .21, .91, linen)
        p.box(-.72, .7, 0, .37, .14, .72, 0xffffff)
        p.box(.27, .68, 0, 1.32, .1, .94, index % 2 ? teal : 0x6897dc)
        break
      case 'shop':
        if (index % 2) shelf()
        else {
          p.box(0, .47, 0, 1.55, .94, .63, teal)
          p.box(0, .98, 0, 1.62, .1, .71, maple)
          for (let i = 0; i < 5; i++) p.box((i - 2) * .29, 1.2, 0, .24, .34, .29, books[i])
        }
    }
  }
  for (let level = 0; level < floors; level++) {
    const y = level * floorHeight
    const large = depth >= 16 && width >= 15
    const front = depth / 2
    const edge = width / 2 - .21
    p.at(0, y, 0, 0)
    // Contrasting wall bases, wayfinding stripes and a woven entry mat.
    for (const x of [-edge, edge]) p.box(x, .145, 0, .14, .29, depth - .3, navy)
    if (large) {
      p.box(offset, .008, front - 2.45, 2.55, .016, 4.58, teal)
      for (const side of [-1, 1]) p.box(offset + side * 1.15, .018, front - 2.45, .055, .008, 4.5, linen)
      p.box(offset, .006, front - 4.78, 2.54, .01, .12, 0xffb956)
      const side = stair.x > offset ? -1 : 1
      const x = offset + side * 3.05
      p.at(x, y, front - 4, 0)
      desk()
      chair(0, -.66, teal)
      p.box(0, .39, .29, 1.46, .78, .12, teal)
      p.box(0, .59, .36, 1.47, .055, .03, 0xffbf58)
      p.at(x - side * 1.34, y, front - 3.75, 0)
      plant()
      if (archetype === 'library') {
        p.at(x, y, front - 6.3, 0)
        shelf()
        p.at(x + side * 1.7, y, front - 6.3, 0)
        shelf()
      }
      if (archetype === 'academic') {
        p.at(offset, y, -front + .27, 0)
        p.box(0, 1.59, 0, 5.44, 1.88, .16, walnut)
        p.box(0, 1.59, .08, 5.2, 1.64, .05, 0x205c52)
        p.box(0, .72, .14, 5.41, .07, .17, linen)
      }
    }
    const columns = Math.max(1, Math.min(9, Math.floor((width - 2) / 3.1)))
    const rows = Math.max(1, Math.min(6, Math.floor((depth - (large ? 8 : 2)) / 3)))
    let index = 0
    for (let row = 0; row < rows; row++) {
      const z = -front + 1.6 + row * (depth - (large ? 10 : 3)) / rows
      for (let i = 0; i < columns; i++) {
        const x = (i + .5 - columns / 2) * (width - 1.5) / columns
        if (Math.abs(x - stair.x) < 2.12 && z >= stair.end - 1.6) continue
        if (Math.abs(x - offset) < 1.8 && z > -1) continue
        if (anchors.some(([ax, ay, az]) => Math.abs(ay - y) < .1 && Math.hypot(ax - x, az - z) < 1.5)) continue
        p.at(x, y, z, 0)
        station(++index)
      }
    }
    p.at(-edge + .56, y, front - .84, 0)
    plant()
  }
}
