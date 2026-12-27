import type { Building } from './InteriorPlan'
import type { FloorPlan } from './InteriorLayout'
import type { Paint } from './InteriorMeshes'

const stripe = 0xfff8df, orange = 0xff722c, steel = 0x354e64, blue = 0x226e89, brass = 0xffba67

/** A full 28 × 15 m hardwood court. Mirror one half in plan space so both
 * arcs, stanchions and rims use exactly the same baseline reference. */
function halfCourt(p: Paint) {
  p.patch(0, .009, -14, 15.06, .07, stripe)
  p.patch(0, .006, -11.1, 4.9, 5.77, blue)
  for (const s of [-1, 1]) {
    p.patch(s * 2.45, .011, -11.1, .067, 5.8, stripe)
    p.patch(s * 6.6, .011, -13.92, .064, .16, stripe)
    for (let i = 0; i < 4; i++) p.patch(s * 2.625, .011, -12.62 + i * .915, .368, .066, stripe)
  }
  p.patch(0, .011, -8.2, 4.96, .07, stripe)
  p.arc(0, .013, -8.2, 1.8, .069, stripe)
  p.arc(0, .013, -12.425, 1.3, .069, stripe, -Math.PI / 2, Math.PI / 2, 24)
  const angle = Math.asin(6.6 / 6.75)
  p.arc(0, .011, -12.425, 6.75, .069, stripe, -angle, angle, 64)
  const length = 14 - 12.425 + 6.75 * Math.cos(angle)
  for (const s of [-1, 1]) p.patch(s * 6.6, .012, -14 + length / 2, .069, length, stripe)

  p.box(0, .34, -15.7, 1.36, .68, 1.72, steel)
  p.box(0, 1.565, -15.39, .484, 2.488, .481, blue)
  p.beam([0, 1.97, -15.4], [0, 3.524, -12.876], .214, steel)
  p.beam([0, 2.748, -15.4], [0, 3.554, -12.876], .084, stripe)
  p.box(0, 3.467, -12.8, 1.8, 1.051, .057, 0xc0efff, 'glass')
  for (const s of [-1, 1]) {
    p.box(s * .907, 3.467, -12.8, .058, 1.11, .089, stripe)
    p.box(0, 3.467 + s * .54, -12.8, 1.83, .054, .092, stripe)
    p.box(s * .295, 3.315, -12.758, .047, .45, .025, blue)
    p.box(0, 3.315 + s * .225, -12.758, .632, .049, .025, blue)
  }
  p.box(0, 3.05, -12.694, .136, .067, .19, orange)
  for (let i = 0; i < 16; i++) {
    const a = Math.PI * i / 8, next = a + Math.PI / 8
    const top = (angle: number): [number, number, number] =>
      [.228 * Math.cos(angle), 3.05, -12.425 + .228 * Math.sin(angle)]
    const low = (angle: number): [number, number, number] =>
      [.156 * Math.cos(angle), 2.669, -12.425 + .156 * Math.sin(angle)]
    p.beam(top(a), top(next), .036, orange)
    p.beam(top(a), low(next + .28), .011, stripe)
    p.beam(top(a), low(a - .28), .011, stripe)
  }
  p.arc(0, 2.67, -12.425, .156, .015, stripe, 0, Math.PI * 2, 16)
  p.box(0, 7.87, -20.45, 8.324, 2.63, .284, steel)
  p.label('', 0, 7.888, -20.295, 8.094, 2.442, 'score')
  for (const s of [-1, 1]) p.box(s * 3.65, 9.569, -20.45, .094, 1.59, .094, steel)
}

export function gymnasium(p: Paint, b: Building, plans: FloorPlan[]) {
  for (const s of [-1, 1]) {
    p.at(0, 0, 0, s > 0 ? 0 : Math.PI)
    halfCourt(p)
    p.patch(7.5, .009, 0, .071, 28, stripe)
    p.patch(8.56, .008, 0, 1.88, 28, blue)
    p.patch(0, .008, 15.126, 19, 2.11, blue)
    for (let i = -16; i <= 16; i++) {
      p.box(b.width / 2 - .226, 2.526, i * 1.744, .124, 4.98, .221, i % 2 ? 0xd09158 : steel)
    }
    for (let i = -8; i <= 8; i++) {
      p.box(i * 2, 7.52, -b.depth / 2 + .23, .204, 4.83, .164, 0xcb8e53)
    }
  }
  p.at()
  p.patch(0, .01, 0, 15, .067, stripe)
  p.arc(0, .011, 0, 1.8, .068, stripe)
  p.arc(0, .012, 0, 1.552, .099, blue)
  p.arc(0, .012, 0, .57, .184, 0xdf6937)

  const ceiling = b.floorHeight * b.floors - .22
  for (let i = -3; i <= 3; i++) {
    const z = i * 6.45
    p.box(0, ceiling - .521, z, b.width - .1, .186, .2, steel)
    p.box(0, ceiling - .067, z, b.width - .1, .124, .124, steel)
    for (let j = -9; j <= 9; j++) {
      p.beam([j * 2 - 1, ceiling - .09, z], [j * 2, ceiling - .508, z], .057, brass)
      p.beam([j * 2, ceiling - .508, z], [j * 2 + 1, ceiling - .09, z], .057, brass)
    }
  }
  for (const f of plans[0].fixtures) {
    const { x, z, w, h, d, yaw, kind } = f
    p.at(x, 0, z, yaw)
    switch (kind) {
      case 'bleacher':
        p.box(0, h / 2, 0, w, h, d, 0xc49c73)
        p.box(0, h - .038, .503, w, .077, .045, stripe)
        p.patch(0, h + .003, -.091, w - 3.56, .621, Number(f.label) % 2 ? blue : 0xd36442)
        // Keep the outer 1.78 metres of each bank open for walkable steps.
        for (let j = -5; j <= 5; j++) {
          p.patch(j * .81, h + .006, -.093, .031, .628, stripe)
          p.panel(j * .81 + .39, h - .15, d / 2 + .004, .142, .071, steel)
        }
        for (const s of [-1, 1]) p.label('第 ' + f.label + ' 排', s * 5.38, h - .16, d / 2 + .006, .759, .162)
        break
      case 'balls':
        for (const s of [-1, 1]) p.box(s * 1.45, .76, 0, .087, 1.52, .731, steel)
        for (const y of [.206, .685, 1.165]) {
          p.box(0, y, 0, w, .088, .583, blue)
          for (let i = -3; i <= 3; i++) p.ball(.365 * i, y + .201, 0, .16, orange)
        }
        p.label(f.label, 0, 1.748, -.26, 2.01, .365)
        break
      case 'mats':
        for (let i = -2; i <= 2; i++) {
          p.round(i * .581, .805, 0, .534, 1.61, .534, i % 2 ? 0x3f8990 : 0x3774a0)
          p.round(i * .581, 1.604, 0, .174, .019, .174, steel)
        }
        p.box(0, .64, .276, w, .084, .044, brass)
        break
      case 'cones':
        for (let i = -2; i <= 2; i++) {
          const u = i * .53
          p.box(u, .031, 0, .436, .062, .436, orange)
          p.round(u, .332, 0, .387, .553, .387, orange, .155, 8)
          p.round(u, .388, 0, .205, .076, .205, stripe, .82, 8)
        }
        break
    }
  }
}
