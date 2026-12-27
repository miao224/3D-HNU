import {
  BackSide, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Mesh, MeshBasicMaterial,
  MeshToonMaterial, Sphere, Vector3, type Group, type Texture,
} from 'three'
import type { AvatarPresetId } from '../types/avatar'

export const INK_WIDTH = .004
const LINING = .005
const SECTORS = 48
const STEP = Math.PI * 2 / SECTORS
const SIN = Float64Array.from({ length: SECTORS }, (_, i) => Math.sin(i * STEP))
const COS = Float64Array.from({ length: SECTORS }, (_, i) => Math.cos(i * STEP))
const RIGHT = SIN.map(side => .5 + .5 * Math.tanh(3 * side))
// Include both shells and the chord error between adjacent samples. The
// narrowest layer (the lining) still has room for the ink on the leg.
const GAP = .015 + INK_WIDTH + LINING + .008
const navy = 0x283158, ivory = 0xfff8ee, rose = 0xd72d55, mint = 0xc7f4df
const jade = 0x17777c, gold = 0xffc65b, plum = 0x743549

type Ring = {
  drop: number; width: number; depth: number; color: number
  release: number; fold: number
  // Front and back of the pattern when folded over a seated lap.
  frontY: number; frontZ: number; backY: number; backZ: number
}

function ring(drop: number, width: number, depth: number, color: number,
  frontY: number, frontZ: number, backY: number, backZ: number): Ring {
  const release = Math.min(1, Math.max(0, (drop + .05) / .26))
  return { drop, width, depth, color, frontY, frontZ, backY, backZ, release, fold: .012 + .052 * release }
}

// The colour belongs to the strip below each ring. A border is sewn into
// the pattern, so no independent cones, overlapping panels or end caps.
function pattern(preset: AvatarPresetId): Ring[] {
  const long = preset === 'yuelu-hanfu', photo = preset === 'lushan-photo'
  const fabric = long ? mint : photo ? plum : navy
  const belt = long ? jade : photo ? 0xc9553c : navy
  const hip = [
    ring(-.137, .17, .132, belt, .147, -.132, .137, .132),
    ring(-.092, .181, .143, fabric, .149, -.158, .064, .15),
    ring(-.046, .196, .155, fabric, .151, -.178, -.012, .158),
    ring(.008, .215, .17, fabric, .155, -.2, -.091, .144),
    ring(.065, .234, .186, fabric, .16, -.223, -.15, .102),
    ring(.115, .25, .2, fabric, .165, -.245, -.177, .044),
  ]
  if (long) return [
    ring(-.219, .183, .145, jade, .219, -.145, .219, .145),
    ...hip,
    ring(.17, .264, .214, mint, .167, -.272, -.181, -.036),
    ring(.225, .277, .224, mint, .172, -.298, -.176, -.109),
    ring(.28, .29, .236, mint, .175, -.325, -.17, -.193),
    ring(.33, .302, .245, mint, .174, -.353, -.16, -.254),
    ring(.388, .315, .257, mint, .164, -.397, -.152, -.321),
    ring(.44, .329, .269, mint, .15, -.442, -.15, -.378),
    ring(.49, .344, .28, mint, .131, -.486, -.15, -.429),
    ring(.525, .355, .289, gold, .114, -.515, -.156, -.46),
    ring(.537, .36, .293, mint, .109, -.525, -.158, -.47),
    ring(.55, .365, .297, jade, .103, -.536, -.16, -.482),
    ring(.588, .38, .308, jade, .085, -.568, -.17, -.518),
    ring(.628, .397, .321, jade, .068, -.601, -.18, -.555),
  ]
  if (photo) return [...hip,
    ring(.163, .262, .213, plum, .168, -.27, -.182, -.028),
    ring(.208, .276, .227, 0x9d4d51, .171, -.292, -.18, -.085),
    ring(.217, .28, .23, plum, .172, -.296, -.179, -.096),
    ring(.23, .284, .233, plum, .173, -.303, -.178, -.112),
  ]
  return [...hip,
    ring(.155, .276, .222, navy, .167, -.266, -.182, -.015),
    ring(.164, .283, .227, ivory, .168, -.271, -.182, -.027),
    ring(.173, .29, .233, navy, .169, -.276, -.182, -.039),
    ring(.181, .297, .238, rose, .17, -.28, -.181, -.049),
    ring(.21, .32, .257, rose, .172, -.296, -.179, -.088),
  ]
}

/** Posed hip-space collision primitives, with axis along the bone. Each
 * capsule is a conservative bound for one portion of the taper.
 * The knee ellipsoid and shoe are independent of the calf's articulation. */
class Limb {
  x = 0
  y = 0
  z = 0
  sin = 0
  cos = 1

  pose(x: number, y: number, z: number, pitch: number) {
    this.x = x
    this.y = y
    this.z = z
    this.sin = Math.sin(pitch)
    this.cos = Math.cos(pitch)
  }

  // The parameter along a ray out from this ring's centre is a scale
  // factor. Take the far exit, even when a fast swing has already put
  // the entire leg outside the unposed pattern.
  exit(cy: number, cz: number, dx: number, dy: number, dz: number, scale: number) {
    const y = cy - this.y, z = cz - this.z
    const v = z * this.cos - y * this.sin
    const dv = dz * this.cos - dy * this.sin
    const h = -y * this.cos - z * this.sin
    const dh = -dy * this.cos - dz * this.sin
    const u = -this.x
    const a = dx * dx + dv * dv
    const b = u * dx + v * dv
    const c = u * u + v * v
    scale = capsule(a, b, c, h, dh, -.002, .128, .086, scale)
    scale = capsule(a, b, c, h, dh, .12, .334, .077, scale)
    return ellipsoid(u, h - .328, v, dx, dh, dv, .064, .065, .066, scale)
  }

  calf(cy: number, cz: number, dx: number, dy: number, dz: number, scale: number) {
    const y = cy - this.y, z = cz - this.z
    const v = z * this.cos - y * this.sin
    const dv = dz * this.cos - dy * this.sin
    return capsule(dx * dx + dv * dv, -this.x * dx + v * dv, this.x * this.x + v * v,
      -y * this.cos - z * this.sin, -dy * this.cos - dz * this.sin, 0, .304, .07, scale)
  }

  shoe(cy: number, cz: number, dx: number, dy: number, dz: number, scale: number) {
    const y = cy - this.y, z = cz - this.z
    const v = z * this.cos - y * this.sin, dv = dz * this.cos - dy * this.sin
    const h = -y * this.cos - z * this.sin, dh = -dy * this.cos - dz * this.sin
    const u = -this.x
    scale = capsule(dx * dx + dv * dv, u * dx + v * dv, u * u + v * v, h, dh, -.048, .016, .082, scale)
    // The toe and sole have stronger curvature than the knee at the hem.
    scale = ellipsoid(u, h - .016, v + .043, dx, dh, dv, .081, .065, .138, scale, GAP + .006)
    return ellipsoid(u, h - .065, v + .046, dx, dh, dv, .083, .029, .143, scale, GAP + .006)
  }
}

// Solve a radial ray against the finite bone. If the far cylinder exit
// is beyond a joint, the last contact is on that joint's spherical cap.
// This also handles a ray parallel to the thigh when sitting down.
function capsule(a: number, b: number, c: number, h: number, dh: number,
  top: number, bottom: number, r: number, scale: number) {
  const radius = r + GAP
  const radial = c - radius * radius
  if (a * scale + b >= 0 && (a * scale + 2 * b) * scale + radial > 0) return scale
  let end = dh > 0 ? bottom : top
  if (a > 1e-12) {
    const d = b * b - a * radial
    if (d <= 0) return scale
    const exit = (Math.sqrt(d) - b) / a
    if (exit <= scale) return scale
    const along = h + dh * exit
    if (along >= top && along <= bottom) return exit
    end = along < top ? top : bottom
  }
  h -= end
  a += dh * dh
  b += dh * h
  const d = b * b - a * (radial + h * h)
  return d <= 0 ? scale : Math.max(scale, (Math.sqrt(d) - b) / a)
}

function ellipsoid(x: number, y: number, z: number, dx: number, dy: number, dz: number,
  rx: number, ry: number, rz: number, scale: number, padding = GAP) {
  x /= rx + padding; y /= ry + padding; z /= rz + padding
  dx /= rx + padding; dy /= ry + padding; dz /= rz + padding
  const a = dx * dx + dy * dy + dz * dz
  const b = x * dx + y * dy + z * dz
  const c = x * x + y * y + z * z - 1
  const d = b * b - a * c
  return d <= 0 ? scale : Math.max(scale, (Math.sqrt(d) - b) / a)
}

function dynamic(length: number) {
  return new BufferAttribute(new Float32Array(length * 3), 3).setUsage(DynamicDrawUsage)
}

function strip(indices: number[], a: number, b: number) {
  for (let j = 0; j < SECTORS; j++) {
    const k = (j + 1) % SECTORS
    indices.push(a + j, b + j, a + k, a + k, b + j, b + k)
  }
}

/** One draw for the outside, folded hem and lining, one for the inverted
 * hull. All copies of a vertex read the same deformed sample and normal. */
class Fabric {
  private readonly position: BufferAttribute
  private readonly normal: BufferAttribute
  private readonly outline: BufferAttribute
  private readonly rows: number[] = []

  constructor(hips: Group, rings: Ring[], long: boolean, ramp: Texture, ink: number) {
    const indices: number[] = [], colors: number[] = [], count = rings.length
    const tint = new Color()
    const row = (r: number, color: number) => {
      const offset = this.rows.length * SECTORS
      this.rows.push(r)
      for (let j = 0; j < SECTORS; j++) {
        // Jacquard ribbons in the rear pleats continue down from the bow.
        const ribbon = long && (j === 3 || j === SECTORS - 3) && color === mint
        tint.setHex(ribbon ? jade : color).multiplyScalar(j % 2 ? 1 : .84)
        colors.push(tint.r, tint.g, tint.b)
      }
      return offset
    }
    let bottom = row(0, rings[0].color)
    for (let i = 1; i < count; i++) {
      const color = rings[i - 1].color
      const top = i > 1 && rings[i - 2].color !== color ? row(i - 1, color) : bottom
      bottom = row(i, color)
      strip(indices, top, bottom)
    }
    const outline = new BufferGeometry()
    outline.setIndex(indices.slice())
    const outer = this.rows.length * SECTORS
    this.outline = dynamic(outer)
    outline.setAttribute('position', this.outline)
    for (let i = count - 1; i >= 0; i--) {
      const inner = row(i, long ? 0x79b9b2 : 0x362a47)
      strip(indices, bottom, inner)
      bottom = inner
    }
    const geometry = new BufferGeometry()
    this.position = dynamic(this.rows.length * SECTORS)
    this.normal = dynamic(this.position.count)
    geometry.setIndex(indices)
    geometry.setAttribute('position', this.position)
    geometry.setAttribute('normal', this.normal)
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
    // Conservative bounds also cover a folded lap or a recovering foot.
    geometry.boundingSphere = outline.boundingSphere = new Sphere(new Vector3(0, -.2, 0), 1.1)
    const cloth = new Mesh(geometry, new MeshToonMaterial({ vertexColors: true, gradientMap: ramp }))
    cloth.name = 'skirt'
    cloth.castShadow = cloth.receiveShadow = true
    const line = new Mesh(outline, new MeshBasicMaterial({ color: ink, side: BackSide }))
    line.name = 'skirt-ink'
    line.raycast = () => {}
    hips.add(cloth, line)
  }

  write(vertices: Float32Array) {
    const last = vertices.length / 3 - SECTORS
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i] * SECTORS, offset = i * SECTORS
      const outer = offset < this.outline.count
      for (let j = 0; j < SECTORS; j++) {
        const k = row + j, v = 3 * k
        const a = 3 * (Math.max(0, row - SECTORS) + j), b = 3 * (Math.min(last, row + SECTORS) + j)
        const c = 3 * (row + (j + SECTORS - 1) % SECTORS), d = 3 * (row + (j + 1) % SECTORS)
        const ux = vertices[b] - vertices[a], uy = vertices[b + 1] - vertices[a + 1], uz = vertices[b + 2] - vertices[a + 2]
        const vx = vertices[d] - vertices[c], vy = vertices[d + 1] - vertices[c + 1], vz = vertices[d + 2] - vertices[c + 2]
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
        const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
        nx /= length; ny /= length; nz /= length
        const x = vertices[v], y = vertices[v + 1], z = vertices[v + 2], p = offset + j
        if (outer) {
          this.position.setXYZ(p, x, y, z)
          this.normal.setXYZ(p, nx, ny, nz)
          this.outline.setXYZ(p, x + nx * INK_WIDTH, y + ny * INK_WIDTH, z + nz * INK_WIDTH)
        } else {
          this.position.setXYZ(p, x - nx * LINING, y - ny * LINING, z - nz * LINING)
          this.normal.setXYZ(p, -nx, -ny, -nz)
        }
      }
    }
    this.position.needsUpdate = this.normal.needsUpdate = this.outline.needsUpdate = true
  }
}

class Leg {
  readonly thigh = new Limb()
  readonly shin = new Limb()
  readonly boot = new Limb()
  pitch = 0
  lower = 0

  read(leg: Group, knee: Group, ankle: Group) {
    const p = this.pitch = leg.rotation.x, q = this.lower = p + knee.rotation.x
    const x = leg.position.x, y = knee.position.y * Math.cos(p), z = knee.position.y * Math.sin(p)
    this.thigh.pose(x, 0, 0, p)
    this.shin.pose(x, y, z, q)
    this.boot.pose(x, y + ankle.position.y * Math.cos(q), z + ankle.position.y * Math.sin(q), q + ankle.rotation.x)
  }

  clearance(cy: number, cz: number, x: number, y: number, z: number, long: boolean, scale: number) {
    scale = this.thigh.exit(cy, cz, x, y, z, scale)
    scale = this.shin.calf(cy, cz, x, y, z, scale)
    return long ? this.boot.shoe(cy, cz, x, y, z, scale) : scale
  }
}

export class PleatedSkirt {
  private readonly long: boolean
  private readonly rings: Ring[]
  private readonly cloth: Fabric
  private readonly left = new Leg()
  private readonly right = new Leg()
  private readonly positions: Float32Array
  private readonly excess: Float32Array
  private readonly needs: Float32Array
  private readonly centers: Float32Array
  private atRest = false
  sit = 0
  prone = 0
  air = 0

  constructor(hips: Group, preset: AvatarPresetId, ramp: Texture, ink: number) {
    this.long = preset === 'yuelu-hanfu'
    this.rings = pattern(preset)
    this.cloth = new Fabric(hips, this.rings, this.long, ramp, ink)
    this.excess = new Float32Array(this.rings.length * SECTORS)
    this.positions = new Float32Array(this.excess.length * 3)
    this.needs = new Float32Array(this.excess.length)
    this.centers = new Float32Array(this.rings.length * 2)
  }

  reset() {
    this.excess.fill(0)
    this.sit = this.prone = this.air = 0
    this.atRest = false
  }

  update(p: Record<string, Group>, dt: number) {
    const left = this.left, right = this.right
    left.read(p.leftLeg, p.leftKnee, p.leftAnkle)
    right.read(p.rightLeg, p.rightKnee, p.rightAnkle)
    const swing = Math.max(Math.abs(left.pitch), Math.abs(right.pitch))
    const still = !swing && !left.lower && !right.lower && !this.sit && !this.prone
    if (still && this.atRest) return
    const relax = dt > 0 ? Math.exp(-24 * dt) : 0
    const seated = this.sit, down = this.prone, standing = 1 - seated - down
    const kick = right.lower - left.lower
    let settling = false
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i], base = i * SECTORS, d = r.drop
      const { release, fold } = r
      const thigh = Math.max(0, Math.min(1, (d + .08) / .36))
      const calf = Math.max(0, (d - .32) / .31)
      // Fold the lower part back round the hips while crawling. The front
      // panel is shallower, leaving space for the knees above the ground.
      const bend = -.51 * thigh, sn = Math.sin(bend), cs = Math.cos(bend)
      const depth = r.depth * (1 - .39 * thigh)
      const cy = -d * (standing + cs * down) + seated * (r.frontY + r.backY) * .5
      const cz = -d * sn * down + seated * (r.frontZ + r.backZ) * .5
      const ry = -depth * sn * down + seated * (r.backY - r.frontY) * .5
      const rz = r.depth * standing + depth * cs * down + seated * (r.backZ - r.frontZ) * .5
      this.centers[i * 2] = cy
      this.centers[i * 2 + 1] = cz
      const width = r.width * (1 - .17 * release * (seated + down))
      for (let j = 0; j < SECTORS; j++) {
        const side = SIN[j], back = COS[j]
        const offset = 3 * (base + j)
        const pitch = left.pitch + (right.pitch - left.pitch) * RIGHT[j]
        const lower = left.lower + kick * RIGHT[j]
        const lift = Math.max(0, -back * (pitch + lower * calf))
        const x = width * side
        const y = ry * back + standing * release * ((.035 + .026 * calf) * lift + .01 * swing)
        const z = rz * back - standing * release * (.027 * pitch + .036 * lower * calf)
        this.positions[offset] = x
        this.positions[offset + 1] = y
        this.positions[offset + 2] = z
        let scale = left.clearance(cy, cz, x, y, z, this.long, 1 - fold)
        scale = right.clearance(cy, cz, x, y, z, this.long, scale)
        this.needs[base + j] = Math.max(0, scale - (1 - fold))
      }
    }
    if (this.long) {
      // A recovering shoe draws the fabric along the full length of its
      // pleat. Ease the extra opening to zero before the fitted hip.
      for (let i = this.rings.length - 2; i >= 0 && this.rings[i].drop > .115; i--) {
        const carry = ((this.rings[i].drop - .115) / (this.rings[i + 1].drop - .115)) ** 1.5
        for (let k = i * SECTORS; k < (i + 1) * SECTORS; k++) {
          this.needs[k] = Math.max(this.needs[k], this.needs[k + SECTORS] * carry)
        }
      }
    }
    for (let i = 0; i < this.rings.length; i++) {
      const base = i * SECTORS, cy = this.centers[i * 2], cz = this.centers[i * 2 + 1]
      const fold = this.rings[i].fold
      for (let j = 0; j < SECTORS; j++) {
        const k = base + j, offset = 3 * k
        // Spread tension on both sides of a passing knee. The required
        // radius is a hard minimum. Only excess from older frames can lag.
        let tension = this.needs[k]
        for (let n = 1; n <= 4; n++) {
          const nearby = Math.max(this.needs[base + (j + n) % SECTORS], this.needs[base + (j - n + SECTORS) % SECTORS])
          tension = Math.max(tension, nearby * (1 - .05 * n * n))
        }
        let extra = tension + Math.max(0, this.excess[k] - tension) * relax
        if (extra - tension < .0001) extra = tension
        else settling = true
        this.excess[k] = extra
        const scale = (j % 2 ? 1 : 1 - fold) + extra
        this.positions[offset] *= scale
        this.positions[offset + 1] = cy + this.positions[offset + 1] * scale
        this.positions[offset + 2] = cz + this.positions[offset + 2] * scale
      }
    }
    this.atRest = still && !settling
    this.cloth.write(this.positions)
  }
}
