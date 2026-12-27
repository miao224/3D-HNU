import { RAMP_THICKNESS } from './InteriorColliders'
import type { Fixture, FloorPlan } from './InteriorLayout'
import type { Paint } from './InteriorMeshes'
import { atrium, designOf, type Building } from './InteriorPlan'
import { gymnasium } from './InteriorGym'

const oak = 0xd9965d, maple = 0xf2bf85, walnut = 0x895238, brass = 0xe1ac52
const steel = 0x3c5364, navy = 0x203f55, teal = 0x348681, jade = 0x199671, glass = 0x68bdd4
const white = 0xf5f0de, warm = 0xfff2b0, clay = 0xbd6351, sage = 0x8cb9a6

function desk(p: Paint, w: number, d: number, h: number, color: number, z = 0) {
  p.box(0, h - .04, z, w, .08, d, color)
  for (const s of [-1, 1]) p.support(s * (w / 2 - .14), h - .08, z, .079, d - .12, steel)
}

function chair(p: Paint, x: number, z: number, dir: number, color: number, stool = false) {
  p.box(x, .45, z, .47, .072, .45, color)
  for (const s of [-1, 1]) p.support(x + s * .17, .42, z, .046, .31, steel)
  if (!stool) p.sheet(x, .659, z + dir * .195, .47, .403, .06, color)
}

function lamp(p: Paint, x: number, z: number, y: number, banker = false) {
  p.box(x, y + .016, z, .28, .032, .21, brass)
  p.box(x, y + .19, z, .035, .38, .035, banker ? brass : steel)
  if (banker) {
    p.shade(x, y + .317, z + .04, jade)
    p.poolOfLight(x, y + .004, z + .137, .926, .473, 0xffe186, .38)
  } else p.box(x, y + .375, z + .04, .396, .122, .21, teal, 'glow')
  p.box(x, y + .32, z + .071, .338, .044, .197, warm, 'glow')
}

function screen(p: Paint, x: number, y: number, z: number) {
  p.box(x, y + .14, z, .065, .28, .09, steel)
  p.box(x, y + .398, z, .67, .411, .056, navy)
  p.label('', x, y + .397, z + .031, .606, .335, 'monitor')
  p.box(x, y + .014, z + .297, .47, .028, .141, steel)
}

function shelf(p: Paint, f: Fixture, variant: number) {
  p.box(0, 1.015, 0, f.w - .16, 2.03, .46, walnut)
  for (const s of [-1, 1]) {
    p.box(s * (f.w - .083) / 2, 1, 0, .083, 2, .55, oak)
    for (let i = 0; i < 5; i++) {
      const y = .15 + i * .36
      p.label(String((i + variant) % 4), 0, y + .19, s * .247, f.w - .15, .343,
        'books', s > 0 ? 0 : Math.PI)
    }
  }
  for (let i = 0; i <= 5; i++) for (const s of [-1, 1]) {
    p.panel(0, .145 + .36 * i, s * f.d / 2, f.w + .012, .042, maple, s === 1 ? 0 : Math.PI)
  }
  p.box(0, 1.999, 0, f.w + .044, .073, .566, oak)
  p.label(f.label, 0, 1.94, .288, .74, .167)
}

function library(p: Paint, b: Building, plans: FloorPlan[]) {
  const opening = atrium(b)
  if (!opening) return
  const { x1, x2, z1, z2 } = opening
  const y = b.floorHeight * b.floors - .16, w = x2 - x1, d = z2 - z1
  p.at(0, y, (z1 + z2) / 2)
  p.skylight(0, -.016, 0, w, d - .6)
  for (let i = -2; i <= 2; i++) p.box(i * w / 4, -.084, 0, .125, .144, d - .46, walnut)
  const bays = Math.max(2, Math.round(d / 4))
  for (let i = 0; i <= bays; i++) {
    const z = (i / bays - .5) * (d - .56)
    p.box(0, -.11, z, w, .186, .138, oak)
    if (i === 0 || i === bays) continue
    for (const s of [-1, 1]) {
      const x = s * w * .254, drop = 2.1 + (i % 2) * .83
      p.box(x, -drop / 2, z, .036, drop, .036, brass)
      p.round(x, -drop, z, .89, .44, .89, 0xffc56c, .42, 8)
      p.round(x, -drop - .23, z, .79, .094, .79, warm, .97, 8)
    }
  }
  p.at(0, 0, z1)
  for (const s of [-1, 1]) {
    p.box(s * (w / 2 + .12), y / 2, .02, .26, y, .28, walnut)
    p.box(s * (w / 2 + .12), y / 2, .17, .061, y, .026, brass, 'glow')
  }
  for (const { level, label } of plans) {
    const sign = (level + 1) + 'F ' + label
    const height = (level + 1) * b.floorHeight - .342
    p.box(0, height, .055, 3.7, .512, .152, walnut)
    p.label(sign, 0, height, .135, 3.55, .424)
  }
  p.at(-b.width / 2 + 4.23, 0, b.depth / 2 - 6.1)
  p.poolOfLight(0, .009, 0, 5.65, 3.8, 0xffc867, .23)
}

function lectureRow(p: Paint, w: number, d: number, color: number) {
  desk(p, w, .375, .76, maple, -d / 2 + .19)
  p.box(0, .516, -d / 2 + .044, w - .13, .365, .062, walnut)
  p.box(0, .42, .185, w - .15, .098, .367, color)
  for (let i = 0, n = Math.floor(w / .67); i < n; i++) {
    const x = (i + .5 - n / 2) * w / n
    p.sheet(x, .687, d / 2 - .065, w / n - .081, .46, .094, color)
    p.support(x, .407, .225, .068, .285, steel)
    p.panel(x, .838, d / 2 - .061, .15, .036, brass)
  }
}

function bench(p: Paint, f: Fixture) {
  desk(p, f.w, .92, .9, white, -.335)
  p.box(0, .794, -.373, f.w - .035, .092, .837, teal)
  p.box(0, 1.033, -.734, f.w - .12, .276, .104, steel)
  for (const x of [-.86, -.13, .72]) p.panel(x, 1.05, -.676, .14, .075, white)
  screen(p, -.586, .9, -.517)
  p.box(.59, 1.13, -.366, .667, .46, .476, 0x8ca8a8)
  p.label('', .516, 1.154, -.121, .413, .295, 'scope')
  for (const v of [1.061, 1.225]) p.box(.81, v, -.112, .082, .082, .034, warm)
  for (const s of [-1, 1]) chair(p, .583 * s, .521, 1, teal, true)
}

function drafting(p: Paint, f: Fixture) {
  desk(p, f.w, .98, .815, oak, -.271)
  p.box(0, .968, -.25, f.w - .14, .081, 1.05, maple, 'matte', .273)
  p.box(0, 1.208, -.743, f.w - .36, .389, .054, steel)
  p.label('', 0, 1.21, -.713, f.w - .44, .311, 'draft')
  p.box(0, .894, .261, f.w - .086, .1, .061, brass)
  for (const x of [-.57, .57]) chair(p, x, .56, 1, clay, true)
}

function glassOffice(p: Paint, f: Fixture) {
  const h = f.h
  p.box(0, h / 2, 0, f.w, h, .047, glass, 'glass')
  p.box(0, h - .216, 0, f.w, .432, f.d, steel)
  p.box(0, .18, 0, f.w, .36, f.d, steel)
  p.box(0, 1.26, 0, f.w, .097, .08, sage)
  const n = Math.ceil(f.w / 2.25)
  for (let i = 0; i <= n; i++) p.box((i / n - .5) * f.w, h / 2, 0, .064, h, f.d + .004, navy)
  p.label(f.label, f.w / 2 - 1.27, h - .22, .067, 2.45, .342)
}

function kitchen(p: Paint, f: Fixture) {
  const w = f.w
  p.box(0, 1.445, -1.1, w, 2.89, .19, white)
  p.label('', 0, 1.553, -.997, w, 2.64, 'tiles')
  p.box(0, .48, .499, w, .96, .84, teal)
  p.box(0, 1.005, .461, w, .091, .983, white)
  for (const s of [-1, 1]) p.box(s * (w / 2 - .053), 1.83, .435, .104, 2.04, .149, steel)
  p.box(0, 2.54, .425, w, .82, .234, walnut)
  p.label(f.label, 0, 2.54, .546, w - .063, .766, 'menu')
  p.box(0, 2.099, .425, w - .12, .058, .22, warm, 'glow')
  for (let i = -1; i <= 1; i++) {
    const x = i * w * .294
    p.box(x, 1.096, .45, .79, .093, .521, 0xa0b2b6)
    p.patch(x, 1.146, .45, .713, .435, [clay, 0xe4a245, 0x6a9d55][i + 1])
  }
  for (const z of [.981, 1.17]) p.box(0, .955, z, w, .052, .055, steel)
  for (const x of [-.36, .36]) p.box(w * x, .91, 1, .043, .076, .392, steel)
}

function cooler(p: Paint, f: Fixture, vending: boolean) {
  const w = f.w, h = f.h, z = f.d / 2
  p.box(0, h / 2, -.041, w, h, f.d - .082, vending ? clay : steel)
  p.panel(0, 1.07, z - .076, w - .14, 1.49, 0xbce5e7)
  for (let i = 0; i < 4; i++) {
    const y = .365 + i * .354
    p.box(0, y, z - .036, w - .14, .037, .097, white)
    for (let j = 0; j < 6; j++) {
      const x = (j - 2.5) * (w - .2) / 6
      const color = [clay, jade, brass, teal, 0x599ccc][(i + Math.floor(j / 2)) % 5]
      p.panel(x, y + .132, z - .029, (w - .23) / 7, .226, color)
      p.panel(x, y + .131, z - .025, (w - .23) / 7, .054, white)
    }
  }
  p.box(0, 1.09, z, w - .11, 1.52, .022, 0xb5f1ff, 'glass')
  p.label(f.label, 0, h - .121, z - .056, w - .1, .191)
  p.panel(0, .157, z - .063, w - .19, .136, navy)
}

function dining(p: Paint, f: Fixture) {
  desk(p, f.w, .888, .785, maple)
  for (const s of [-1, 1]) {
    p.box(0, .449, .879 * s, f.w - .083, .105, .469, clay)
    for (const side of [-1, 1]) p.box(side * .728, .203, .879 * s, .088, .406, .337, steel)
  }
  p.box(0, .868, -.056, .236, .167, .137, white)
}

function bunk(p: Paint, f: Fixture, color: number) {
  for (const side of [-1, 1]) for (const end of [-1, 1]) {
    p.box(side * 1.018, 1.065, end * .503, .064, 2.13, .067, walnut)
  }
  for (const y of [.295, 1.516]) {
    p.box(0, y, 0, f.w, .095, f.d - .071, oak)
    p.box(0, y + .123, 0, f.w - .14, .155, f.d - .193, white)
    p.box(-.325, y + .214, 0, 1.354, .069, f.d - .167, color)
    p.box(.727, y + .24, 0, .39, .134, .714, 0xfff8ee)
  }
  for (const y of [1.896, 2.066]) {
    p.box(.225, y, .496, 1.561, .052, .065, oak)
    p.box(0, y, -.496, 2.083, .052, .065, oak)
  }
  for (const x of [-.967, -.518]) p.box(x, .945, .53, .041, 1.89, .064, steel)
  for (let i = 1; i <= 6; i++) p.box(-.741, i * .277, .53, .433, .043, .064, steel)
}

/** Every registered fixture is drawn. Shared silhouettes and graphic details
 * are baked together with the shell, independent of the active quality tier. */
function fixture(p: Paint, f: Fixture, variant: number) {
  const { kind, w, d, h, label } = f
  const color = [teal, clay, 0x6493ac, sage][variant % 4]
  switch (kind) {
    case 'shelves': return shelf(p, f, variant)
    case 'carrel':
      desk(p, w, .72, .775, maple, -.31)
      p.box(0, .71, -.69, w, 1.42, .078, walnut)
      for (const s of [-1, 1]) p.box(s * (w / 2 - .04), .71, -.14, .08, 1.42, 1.174, oak)
      lamp(p, -.48, -.396, .775, true)
      chair(p, .112, .402, 1, teal)
      return
    case 'study':
    case 'reading': {
      const reading = kind === 'reading'
      const z = reading ? 0 : -.34
      desk(p, w, reading ? 1.01 : .81, .75, maple, z)
      for (const s of [-1, 1]) {
        const x = w * .245 * s
        chair(p, x, reading ? .801 : .396, 1, reading ? teal : color)
        if (reading) chair(p, x, -.801, -1, teal)
        lamp(p, x, z, .75, reading)
        p.patch(x - .115, .754, z + .238, .316, .218, white)
      }
      return
    }
    case 'lecture-row': return lectureRow(p, w, d, color)
    case 'tier':
      p.box(0, h / 2, 0, w, h, d, oak)
      p.box(0, h - .018, -d / 2, w, .039, .064, brass)
      return
    case 'aisle':
      p.box(0, (h - RAMP_THICKNESS) / 2, 0, w, RAMP_THICKNESS, d, 0x9d755b, 'matte', -h)
      for (const s of [-1, 1]) p.box(s * (w / 2 - .09), h / 2 + .003, 0, .044, .009, d, warm, 'glow', -h)
      return
    case 'podium':
      p.box(0, .535, 0, w - .22, 1.07, d - .216, walnut)
      p.box(0, 1.05, 0, w, .093, d, maple)
      p.panel(0, .592, d / 2 - .102, w * .685, .519, navy)
      p.label('湖 南 大 学', 0, .602, d / 2 - .098, .826, .205)
      p.beam([.45, 1.093, -.125], [.45, 1.365, .025], .028, navy)
      p.box(.45, 1.359, .04, .069, .052, .117, steel)
      return
    case 'glass-office': return glassOffice(p, f)
    case 'partition':
      p.box(0, h / 2, 0, w, h, d, 0xede8d9)
      if (label) p.label(label, 0, h / 2, d / 2 + .01, .986, .282)
      else p.box(0, .121, 0, w + .01, .242, d + .01, teal)
      return
    case 'whiteboard':
    case 'chalk':
    case 'notice':
    case 'mail':
    case 'lockers': {
      const art = kind === 'notice' || kind === 'mail' || kind === 'lockers' ? '' : label
      p.box(0, h / 2, 0, w, h, d, kind === 'chalk' ? oak : steel)
      p.label(art, 0, h / 2, d / 2 + .005, w - .093, h - .091, kind)
      if (kind === 'chalk' || kind === 'whiteboard') {
        p.box(0, .009, d / 2 + .07, w, .061, .171, oak)
        p.box(-.723, .067, d / 2 + .061, .206, .055, .096, warm)
        p.box(.88, .064, d / 2 + .074, .119, .043, .043, white)
      }
      return
    }
    case 'case':
      p.box(0, .36, 0, w, .72, d, steel)
      p.box(0, .729, 0, w + .045, .069, d + .018, warm, 'glow')
      p.box(0, (h + .77) / 2, 0, w, h - .77, d, glass, 'glass')
      for (let i = -2; i <= 2; i++) {
        const size = .17 + ((i + 2 + variant) % 3) * .122
        p.box(i * .417, .765 + size / 2, .027, .369, size, .435, white)
        p.box(i * .417, .76 + size, .027, .391, .042, .523, teal)
      }
      p.label(label, 0, .43, d / 2 + .008, 1.74, .323)
      return
    case 'reception':
      p.box(0, .498, 0, w - .13, .996, d - .18, walnut)
      p.box(0, 1.033, 0, w, .107, d, maple)
      for (const s of [-1, 1]) p.box(0, s * .375 + .551, d / 2 - .083, w - .16, .046, .023, brass)
      p.label(label, 0, .575, d / 2 - .064, 2.34, .459)
      screen(p, -.768, 1.09, -.124)
      lamp(p, .981, -.021, 1.09, true)
      return
    case 'worktop': return bench(p, f)
    case 'drafting': return drafting(p, f)
    case 'meeting':
      desk(p, w, 1.28, .77, oak)
      for (let i = -1; i <= 1; i++) for (const s of [-1, 1]) chair(p, i * 1.083, s, s, steel)
      screen(p, -.94, .77, -.17)
      return
    case 'counter': return kitchen(p, f)
    case 'vending':
    case 'fridge': return cooler(p, f, kind === 'vending')
    case 'dining': return dining(p, f)
    case 'cafe':
      p.round(0, .746, 0, 1.298, .084, 1.298, maple, 1, 10)
      p.round(0, .352, 0, .28, .704, .28, steel, .7, 6)
      for (const s of [-1, 1]) chair(p, 0, s * .859, s, teal)
      return
    case 'returns':
      p.box(0, h / 2, -.419, w, h, .078, steel)
      for (const s of [-1, 1]) p.box(s * (w / 2 - .05), h / 2, 0, .095, h, d, steel)
      for (let i = 0; i < 4; i++) {
        p.box(0, .26 + i * .366, 0, w, .079, d, sage)
        for (let j = 0; j < 3; j++) p.box(-.587, .322 + i * .366 + j * .048, .086, .7, .04, .493, white)
      }
      p.label(label, 0, 1.692, d / 2, 1.724, .286)
      return
    case 'bunk': return bunk(p, f, color)
    case 'wardrobe':
      p.box(0, h / 2, 0, w, h, d, oak)
      for (const s of [-1, 1]) {
        p.panel(s * w / 4, h / 2, d / 2 + .003, w / 2 - .05, h - .1, maple)
        p.box(s * .088, 1.08, d / 2 + .02, .041, .234, .048, steel)
      }
      return
    case 'curtain':
      p.label('', 0, h / 2, 0, w, h, 'window')
      p.box(0, h, .038, w, .043, .06, brass)
      for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
        p.box(s * (w / 2 - .09 - .143 * i), h / 2, .064, .147, h, i % 2 ? .095 : .033, color)
      }
      return
    case 'sofa':
      p.box(0, .251, .037, w, .502, d - .076, teal)
      p.box(0, .701, -.311, w, .635, .224, sage)
      for (const x of [-1, 1]) p.box(x * (w / 2 - .083), .559, 0, .166, .272, d, sage)
      return
    case 'hoop-base':
    case 'hoop-post':
    case 'bleacher':
    case 'balls':
    case 'cones':
    case 'mats':
      return // Built with the rest of the sports hall below.
  }
}

export function furnish(b: Building, p: Paint, plans: FloorPlan[]) {
  const style = designOf(b)
  if (style === 'library') library(p, b, plans)
  if (style === 'gymnasium') gymnasium(p, b, plans)
  for (const { fixtures, level } of plans) {
    for (const [index, f] of fixtures.entries()) {
      p.at(f.x, level * b.floorHeight + f.lift, f.z, f.yaw)
      if (f.lift === 0 && f.d > .35 && f.w > .4 && !['aisle', 'tier', 'bleacher'].includes(f.kind)) {
        p.poolOfLight(0, .006, 0, f.w + .42, f.d + .377, 0x49333a, .185)
      }
      fixture(p, f, index + 3 * level + b.seed % 13)
    }
  }
}
