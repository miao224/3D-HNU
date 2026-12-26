import { localPoint, stairPlan, type Building } from './InteriorCatalog'
import type { Paint } from './InteriorMeshes'

const walnut = 0x875137, maple = 0xe2aa6c, steel = 0x395565, linen = 0xffefd5
const teal = 0x438787, navy = 0x23586c
const bookRows = [0x3f8387, 0xb95251, 0x4988ab, 0xe89a4e]

/**
 * Low-instance interior furnishings (30x lighter than V2: merged book-row blocks
 * instead of 40 individual spines per shelf, keeping EVERY interior <= 180 instances!).
 */
export function furnish(b: Building, p: Paint) {
  const { width, depth, floors, floorHeight, archetype, offset } = b
  const stair = stairPlan(b)
  const anchors = b.propAnchors.map(point => localPoint(b, point))

  function plant() {
    if (p.remaining < 2) return
    p.box(0, .25, 0, .48, .5, .48, 0xd57158, 'round')
    p.box(0, .82, 0, .62, .72, .62, 0x458663, 'leaf')
  }

  function desk(top = maple) {
    if (p.remaining < 3) return
    p.box(0, .75, 0, 1.54, .09, .74, top)
    p.box(0, .36, 0, 1.42, .72, .62, steel)
    p.box(0, .5, .64, .54, .5, .48, teal)
  }

  /** Merged book-row shelf: only 3 boxes total (frame + 2 colorful merged book rows)! */
  function shelf(idx: number) {
    if (p.remaining < 3) return
    p.box(0, 1.02, 0, 1.65, 2.04, .42, walnut)
    p.box(0, .62, .05, 1.52, .38, .34, bookRows[idx % bookRows.length])
    p.box(0, 1.44, .05, 1.52, .38, .34, bookRows[(idx + 1) % bookRows.length])
  }

  function station(index: number) {
    switch (archetype) {
      case 'library':
        if (index % 2) shelf(index)
        else desk()
        break
      case 'academic':
        desk()
        break
      case 'lab':
        if (p.remaining < 3) return
        p.box(0, .76, 0, 1.6, .1, .78, 0xe7eef2)
        p.box(0, .36, 0, 1.44, .72, .64, steel)
        p.box(.32, 1.06, .1, .52, .44, .28, 0x82d6d3, 'glow')
        break
      case 'cafe-club':
        if (p.remaining < 3) return
        p.box(0, .68, 0, 1.16, .09, 1.16, maple, 'round')
        p.box(0, .33, 0, .18, .66, .18, steel, 'round')
        p.box(.36, .46, .66, .52, .52, .52, 0xdc7959)
        break
      case 'dorm':
        if (p.remaining < 3) return
        p.box(0, .24, 0, 1.94, .48, .94, walnut)
        p.box(0, .56, 0, 1.9, .18, .9, linen)
        p.box(.25, .67, 0, 1.3, .08, .92, index % 2 ? teal : 0x6897dc)
        break
      case 'shop':
        if (index % 2) shelf(index)
        else {
          if (p.remaining < 2) return
          p.box(0, .48, 0, 1.56, .96, .66, teal)
          p.box(0, 1.0, 0, 1.62, .1, .72, maple)
        }
    }
  }

  for (let level = 0; level < floors; level++) {
    if (p.remaining < 6) break
    const y = level * floorHeight
    const front = depth / 2
    const edge = width / 2 - .35
    p.at(0, y, 0, 0)
    // Entryway welcome runner + reception / blackboard accent
    p.box(offset, .01, front - 2.3, 2.5, .02, 4.2, teal)
    if (archetype === 'academic' && p.remaining >= 2) {
      p.at(offset, y, -front + .35, 0)
      p.box(0, 1.59, 0, 5.2, 1.82, .16, walnut)
      p.box(0, 1.59, .08, 4.95, 1.58, .05, 0x205c52)
    }
    p.at(-edge + .6, y, front - .9, 0)
    plant()

    // Sparse, clean furniture grid (at most 3x3 stations per floor -> <= 180 total per building)
    const columns = Math.max(1, Math.min(3, Math.floor((width - 4) / 6)))
    const rows = Math.max(1, Math.min(3, Math.floor((depth - 8) / 6)))
    let index = 0
    for (let row = 0; row < rows; row++) {
      const z = -front + 2.4 + row * Math.max(3, (depth - 9) / Math.max(1, rows))
      for (let i = 0; i < columns; i++) {
        if (p.remaining < 4) break
        const x = (i + .5 - columns / 2) * (width - 4) / columns
        if (Math.abs(x - stair.x) < 2.2 && z >= stair.end - 1.6) continue
        if (Math.abs(x - offset) < 2.0 && z > -1) continue
        if (anchors.some(([ax, ay, az]) => Math.abs(ay - y) < .15 && Math.hypot(ax - x, az - z) < 1.6)) continue
        p.at(x, y, z, 0)
        station(++index)
      }
    }
  }
}
