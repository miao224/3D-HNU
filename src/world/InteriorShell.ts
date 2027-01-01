import { entryTrim } from './EntryTrim'
import { landingRails, RAIL_HEIGHT, RAIL_WIDTH, RAMP_THICKNESS, slabs } from './InteriorColliders'
import type { FloorPlan } from './InteriorLayout'
import type { Paint } from './InteriorMeshes'
import { around, atrium, designOf, intersects, SLAB, stairPlan, type Building, type Rect } from './InteriorPlan'

const brass = 0xe9bb75, milk = 0xfff4db, light = 0xfff8cf, glass = 0x60bacc

const palettes = {
  library: { beam: 0x734d3c, band: 0xb67449, paint: 0xfaead2, accent: 0x2a6864 },
  lecture: { beam: 0x375469, band: 0x5798a1, paint: 0xfff3db, accent: 0xd68451 },
  lab: { beam: 0x36576a, band: 0x4b91a3, paint: 0xf3f4e9, accent: 0x296a83 },
  dorm: { beam: 0x786150, band: 0xe39970, paint: 0xffefd8, accent: 0x4d8882 },
  gymnasium: { beam: 0x354c65, band: 0x1b6984, paint: 0xede4d0, accent: 0xe37947 },
  canteen: { beam: 0x89573e, band: 0xd77e4c, paint: 0xffedd1, accent: 0x437d75 },
}

function windows(p: Paint, b: Building, plan: FloorPlan) {
  const style = designOf(b), { band, beam, paint } = palettes[style]
  const gym = style === 'gymnasium', h = b.floorHeight - SLAB
  const sill = gym ? 1.42 : .9
  const opening = Math.min(2.66, h - sill - .46)
  for (const s of [-1, 1]) {
    // Positive window Z faces the room.
    p.at(s * b.width / 2, plan.level * b.floorHeight, 0, -s * Math.PI / 2)
    p.box(0, h / 2, .06, b.depth, h, .12, paint)
    p.box(0, .12, .136, b.depth, .24, .05, beam)
    p.box(0, sill - .09, .152, b.depth, .14, .074, band)
    p.box(0, h - .12, .146, b.depth, .23, .06, beam)
    if (gym && !plan.level) continue
    const bays = Math.max(2, Math.floor(b.depth / 5.5))
    const spacing = (b.depth - .9) / bays, width = spacing - .62
    for (let i = 0; i < bays; i++) {
      const x = (i - (bays - 1) / 2) * spacing
      p.label(String((i + plan.level) % 4), x, sill + opening / 2, .127, width, opening, 'window')
      p.box(x, sill, .194, width + .18, .075, .16, milk)
      p.box(x, sill + opening, .147, width + .06, .085, .055, beam)
      for (const u of [-.5, 0, .5]) p.box(x + u * width, sill + opening / 2, .149, .062, opening, .057, beam)
      p.box(x, sill + opening * .78, .149, width, .042, .054, milk)
      if (s === -1 && !gym) p.poolOfLight(x, .008, 1.8, width + .85, 3.45, 0xfff9c2, .32)
    }
  }
}

function railing(p: Paint, r: Rect, y: number, color: number) {
  const w = r.x2 - r.x1, d = r.z2 - r.z1
  const length = Math.max(w, d), n = Math.ceil(length / 2.5)
  p.at((r.x1 + r.x2) / 2, y, (r.z1 + r.z2) / 2, w > d ? 0 : Math.PI / 2)
  p.box(0, .49, 0, length, .84, .029, glass, 'glass')
  p.box(0, .06, 0, length, .12, RAIL_WIDTH, color)
  p.box(0, RAIL_HEIGHT - .05, 0, length, .1, RAIL_WIDTH, color)
  p.box(0, RAIL_HEIGHT - .008, 0, length, .016, RAIL_WIDTH + .003, brass)
  for (let i = 0; i <= n; i++) p.box((i / n - .5) * (length - .06), .525, 0, .059, 1.04, .066, color)
}

function flight(p: Paint, b: Building, level: number) {
  const { width, x, start, run, end, count, step, tread: depth } = stairPlan(b)
  const rise = b.floorHeight, h = RAMP_THICKNESS
  const { beam, band } = palettes[designOf(b)]
  p.at(x, level * rise, (start + end) / 2)
  p.box(0, (rise - h) / 2, 0, width + .26, h, run, beam, 'matte', rise)
  // Finish each tread at the same upper endpoint as the contact surface.
  for (let i = 0; i < count; i++) {
    const y = (i + 1) * step, z = run / 2 - (i + .5) * depth
    p.box(0, y - step / 2, z, width + .24, step, depth, i % 2 ? 0xdab68e : 0xe4c6a0)
    // Inset the strip 1 mm so its front face cannot project beyond the
    // riser or fight the tread face at grazing angles.
    p.box(0, y - .013, z + depth / 2 - .018, width + .25, .027, .034, band)
  }
  for (const side of [-1, 1]) {
    const u = side * width / 2
    p.box(u, rise / 2 + .55, 0, .033, .8, run, glass, 'glass', rise)
    p.box(u, rise / 2 + RAIL_HEIGHT - .05, 0, RAIL_WIDTH, .1, run, beam, 'matte', rise)
    p.box(u, rise / 2 + RAIL_HEIGHT - .012, 0, RAIL_WIDTH + .002, .025, run, brass, 'matte', rise)
    const spans = Math.ceil(run / 1.36)
    for (let i = 0; i <= spans; i++) {
      const t = i / spans
      p.box(u, rise * t + .51, run * (.5 - t), .077, 1.02, .068, beam)
    }
  }
}

function vestibule(b: Building, p: Paint) {
  const { doorWidth: w, offset, depth, approach } = b
  const height = b.portal?.height ?? 2.65
  const { beam, accent } = palettes[designOf(b)]
  p.at(offset, 0, depth / 2)
  // The jamb, mullions and sidelights remain strictly outside the cut.
  for (const s of [-1, 1]) {
    const x = s * (w / 2 + .09)
    p.box(x, height / 2, -.125, .18, height, .36, beam)
    p.box(x, height / 2, .061, .041, height, .022, light, 'glow')
    p.box(x, height / 2, -.312, .048, height, .021, light, 'glow')
    p.box(x + s * .44, 1.53, -.181, .71, 2.92, .018, 0x9cd7d5, 'glass')
    p.box(x + s * .44, 1.21, -.198, .71, .045, .018, brass)
    p.box(x + s * .825, height / 2, -.18, .068, height, .072, beam)
  }
  // The exterior lintel projects 32 cm beyond the facade in the V4 GLBs.
  p.box(0, height + .34, .094, w + 1.96, .68, .71, beam)
  p.box(0, height + .034, .102, w, .062, .706, light, 'glow')
  // Leave the end of the mechanical hall label clear of the projecting side frames.
  const plaqueWidth = w + (b.id === 'mechanical' ? 1.17 : 1.69)
  // The left canopy at Dorm 14 covers the upper part of the sign from
  // the map landing. Fit the artwork above the light strip on the same beam.
  const dorm = b.id === 'dorm_14'
  p.label(b.portal?.label ?? b.name + ' · 可进入', 0, height + (dorm ? .27 : .36), .461,
    dorm ? 4.34 : plaqueWidth, dorm ? .39 : .525)
  p.label('出口   EXIT', -w / 2 - .51, 2.38, -.205, .71, .23, 'exit', Math.PI)
  const mat = Math.min(2.7, depth / 3.9)
  p.patch(0, .012, -mat / 2 - .08, w - .12, mat, accent)
  for (const s of [-1, 1]) {
    p.patch(s * (w / 2 - .2), .015, -mat / 2 - .08, .041, mat - .24, light)
    p.patch(0, .015, -mat / 2 - .08 + s * (mat / 2 - .12), w - .4, .041, light)
  }
  p.poolOfLight(0, .018, -mat / 2 - .08, w + .05, mat + .3, 0xffdd8a, .19)
  entryTrim(b, p, mat)
  p.box(0, -(approach.rise + RAMP_THICKNESS) / 2, approach.run / 2, w + (b.portal ? 0 : .84),
    RAMP_THICKNESS, approach.run, 0xd7be9d, 'matte', approach.rise)
}

export function shell(b: Building, p: Paint, plans: FloorPlan[]) {
  const style = designOf(b), { beam, band, paint } = palettes[style]
  const { width: w, depth: d, offset, floorHeight: rise, floors } = b
  const height = rise * floors, head = b.portal?.height ?? 2.65
  const left = offset - b.doorWidth / 2, right = offset + b.doorWidth / 2
  const wood = style === 'library' || style === 'gymnasium'
  const stair = stairPlan(b)
  p.box(0, height / 2, -d / 2 + .08, w, height, .16, paint)
  // Dorm 14 extends past the GLB at one corner. Recess the exterior finish
  // but keep the backing closed and the room-facing plane in place.
  const recess = b.portal && b.id === 'dorm_14' ? .025 : 0
  const wallZ = d / 2 - (.16 + recess) / 2
  // North Teaching's GLB crosses the room front by a few millimetres.
  // Let it own the exterior, including the flush edges of the slabs.
  const facade: 'front'[] = b.portal && (b.id === 'north_teaching' || recess) ? ['front'] : []
  if (recess) {
    // The exposed return needs an exterior colour, not the bright room paint.
    // Replace only the three outward faces, leaving the portal open.
    const z = d / 2 - recess, trim = 0x756d66
    p.panel((left - w / 2) / 2, height / 2, z, left + w / 2, height, trim)
    p.panel((right + w / 2) / 2, height / 2, z, w / 2 - right, height, trim)
    p.panel(offset, (height + head) / 2, z, right - left, height - head, trim)
  }
  // The projecting jambs and lintel own the three reveals of the portal.
  // Closing the cut wall panels here would double those planes across the
  // entire depth of the wall and leave paired end caps above the opening.
  p.box((left - w / 2) / 2, height / 2, wallZ, left + w / 2, height, .16 - recess,
    paint, 'matte', 0, ['right', ...facade])
  p.box((right + w / 2) / 2, height / 2, wallZ, w / 2 - right, height, .16 - recess,
    paint, 'matte', 0, ['left', ...facade])
  p.box(offset, (height + head) / 2, wallZ, right - left, height - head, .16 - recess,
    paint, 'matte', 0, ['left', 'right', 'bottom', ...facade])
  p.box(0, height - SLAB / 2, -recess / 2, w, SLAB, d - recess, 0xdad7ce, 'glow', 0, facade)
  const voidRect = atrium(b)
  for (const plan of plans) {
    const { level } = plan, y = level * rise
    const thickness = level ? SLAB : b.foundation
    p.at()
    for (const r of slabs(b, plan)) {
      const { x1, x2, z1 } = r
      const z2 = r.z2 === d / 2 ? r.z2 - recess : r.z2
      p.box((x1 + x2) / 2, y - (thickness + .012) / 2, (z1 + z2) / 2, x2 - x1,
        thickness - .012, z2 - z1, 0xe2dbcc, 'glow', 0, r.z2 === d / 2 && (level || !recess) ? facade : undefined)
      p.finish(z2 === r.z2 ? r : { ...r, z2 }, y, wood)
    }
    p.box(0, y + .115, -d / 2 + .18, w, .23, .044, band)
    p.box(0, y + rise - .35, -d / 2 + .2, w, .35, .085, beam)
    windows(p, b, plan)
    for (const r of landingRails(b, level)) railing(p, r, y, beam)
    if (level + 1 < floors) flight(p, b, level)
    p.at()
    const ceiling = y + rise - SLAB
    const rows = Math.max(1, Math.floor(d / 6)), cols = Math.max(2, Math.floor(w / 6))
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const x = (col + .5) * w / cols - w / 2, z = (row + .5) * d / rows - d / 2
      const lightRect = around(x, z, .69, 2.28)
      if (intersects(lightRect, stair.well, .2)) continue
      if (voidRect && (level < floors - 1 || style === 'library') && intersects(lightRect, voidRect, .24)) continue
      p.luminaire(x, ceiling, z, beam)
    }
    const signZ = stair.start + .09
    if (level + 1 < floors) {
      const signY = y + Math.min(2.68, rise - .5)
      p.box(stair.x, signY, signZ, stair.width, .42, .082, beam)
      for (const side of [-.38, .38]) p.box(stair.x + stair.width * side, (ceiling + signY) / 2,
        signZ, .023, ceiling - signY, .023, beam)
      p.label('↑  ' + (level + 2) + 'F ' + plans[level + 1].label, stair.x, signY, signZ + .044, stair.width - .04, .37)
    }
    p.label((level + 1) + 'F ' + plan.label, w / 2 - .211, y + 1.87, stair.end - .85,
      Math.min(3, d / 2 + stair.end - .26), .4, 'sign', -Math.PI / 2)
    if (voidRect && level) {
      const { x1, x2, z1, z2 } = voidRect
      for (const x of [x1, x2]) p.box(x, y - .105, (z1 + z2) / 2, .12, .24, z2 - z1, band)
      for (const z of [z1, z2]) {
        if (z < d / 2) p.box((x1 + x2) / 2, y - .105, z, x2 - x1, .24, .12, band)
      }
    }
  }
  vestibule(b, p)
}
