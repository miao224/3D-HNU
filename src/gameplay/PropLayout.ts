import { HERITAGE_BOUNDS, inSanctuary } from '../core/Monuments'
import type { AvatarPoseState } from '../types/avatar'
import type { IPhysicsWorld } from '../types/physics'
import type {
  HideSeekArenaSpec, InteriorArchetype, InteriorZoneSpec, LandmarkInfo, PropCatalogItem, Vec3,
} from '../types/world'
import { isHeritageName, protectedBounds } from '../world/Sanctuaries'
import { isInsideArena } from './ArenaBoundary'
import { defaultProps } from './PropModels'

type Shape = PropCatalogItem['fallbackShape']
type Kind = 'edge' | 'parking' | 'curb' | 'vendor' | 'interior'
type Lane = [kind: Kind, x1: number, z1: number, x2: number, z2: number, slots: number]
interface Zone { id: string; quota: number; lanes: Lane[] }
interface Slot { zone: string; kind: Kind; at: Vec3; yaw: number; room?: InteriorZoneSpec }
type Physics = Pick<IPhysicsWorld, 'raycast' | 'raycastWithFilter'>
const transient = ['round-prop', 'sports-ball']

/** Survey permanent support only, even when reconstructing a seed in a
 * running round. Ordinary movement and weapon rays still hit the props. */
function survey(physics: Physics, at: Vec3, direction: Vec3, distance: number) {
  return physics.raycastWithFilter
    ? physics.raycastWithFilter(at, direction, distance, transient)
    : physics.raycast(at, direction, distance)
}

export interface Placement {
  zone: string
  indoor?: true
  item: PropCatalogItem
  position: Vec3
  yaw: number
  radius: number
}

// X/Z metres surveyed on the extracted campus. Each line follows a real edge,
// leaving the middle of the path free. Reversed ends turn a bench around.
const zones: Zone[] = [
  { id: 'dongfanghong_square', quota: 7, lanes: [
    ['edge', 17.2, -4.85, 22, -4.85, 3], ['edge', 22, 4.55, 17.2, 4.55, 3],
    ['edge', 25.2, 13, 25.2, 7.8, 3], ['curb', 26.6, -4.5, 26.6, -11.4, 4],
    ['parking', 25.9, 10.8, 25.9, 3.6, 4], ['curb', 24.8, -4.5, 24.8, -12.1, 4],
    ['vendor', 24.8, -10.5, 24.8, -5.4, 3], ['curb', 6, 16.35, 16, 15.05, 5],
  ] },
  { id: 'red_hall', quota: 4, lanes: [
    ['edge', 10.2, 31, 10.2, 52, 8], ['edge', 17.4, 51.8, 17.4, 31, 8],
    ['parking', 10.4, 32.2, 10.4, 37.2, 3], ['curb', 11.5, 27, 18.6, 24.7, 4],
  ] },
  { id: 'yuelu_gate', quota: 6, lanes: [
    ['edge', -188.5, -99, -188.5, -92.5, 4], ['edge', -176.5, -79, -169.6, -79, 4],
    ['edge', -173.5, -57.7, -186, -57.7, 6], ['curb', -191, -63.5, -191, -58.5, 3],
    ['parking', -179, -76.1, -173.6, -76.1, 3], ['vendor', -188, -64, -188, -59.2, 3],
    ['parking', -186.6, -99.8, -186.6, -94.6, 3],
    ['edge', -172, -61, -182.2, -61, 5], ['curb', -191.1, -81.6, -191.1, -76.8, 3],
    ['curb', -191.1, -96, -191.1, -91, 3], ['parking', -194.4, -80.8, -194.4, -76, 3],
  ] },
  { id: 'grand_auditorium', quota: 5, lanes: [
    ['edge', -164, -36, -142, -36, 6], ['curb', -160, -32, -144, -32, 5],
    ['parking', -132, -36, -116, -36, 5], ['vendor', -154, -26, -140, -26, 4],
    ['edge', -124, -24, -104, -24, 5], ['curb', -145, -18, -125, -18, 5],
  ] },
  { id: 'main_library', quota: 5, lanes: [
    ['parking', 37.5, -31.4, 42.5, -31.4, 3], ['parking', 54, -32, 59.2, -32, 3],
    ['edge', 43.8, -44, 43.8, -35.9, 4], ['edge', 53.5, -35.8, 53.5, -44, 4],
    ['curb', 37.8, -22.8, 43.8, -17.1, 4], ['vendor', 51.3, -23.4, 55.9, -23.4, 3],
    ['parking', 37, -26, 41.6, -26, 3], ['edge', 52.1, -27.4, 56.8, -27.4, 3],
  ] },
  { id: 'south_campus_lawn', quota: 4, lanes: [
    ['edge', 25, 26.2, 31.9, 24.2, 4], ['edge', 46.7, 29.3, 46.7, 41.6, 6],
    ['curb', 31, 20, 40, 19.5, 5], ['parking', 46.6, 33.8, 46.6, 39, 3],
    ['edge', 39.2, 48, 45, 48, 3], ['edge', 42.1, 32.9, 42.1, 43.3, 5],
  ] },
  { id: 'fulin_hall', quota: 4, lanes: [
    ['edge', 128, 117.8, 134, 117.8, 3], ['curb', 128, 114.2, 134, 114.2, 3],
    ['edge', 141, 119.3, 141, 123.9, 3], ['parking', 145.3, 117.8, 149.9, 117.8, 3],
  ] },
  { id: 'zibei_pavilion', quota: 3, lanes: [
    ['edge', 76.1, -25.1, 83.9, -25.1, 4], ['edge', 76.3, -7.6, 81, -7.6, 3],
    ['curb', 89.9, -18.5, 89.9, -12.5, 4],
  ] },
  { id: 'south_stadium', quota: 4, lanes: [
    ['edge', 112, -26, 136, -26, 6], ['parking', 116, -18, 132, -18, 4],
    ['curb', 146, -20, 162, -20, 4], ['vendor', 122, -12, 134, -12, 3],
  ] },
  { id: 'school_arch', quota: 5, lanes: [
    ['vendor', 970.5, 46.6, 970.5, 50.8, 3], ['vendor', 978.2, 57, 972.8, 57, 3],
    ['edge', 970.3, 56.8, 970.3, 66.7, 5], ['edge', 979.4, 48.8, 980.1, 42.1, 4],
    ['parking', 966, 42.1, 966.65, 37.2, 3], ['curb', 970, 51.1, 975.2, 51.1, 3],
    ['edge', 981.9, 68, 981.3, 73.2, 3],
    ['edge', 973, 59.4, 978, 59.4, 3], ['parking', 973, 48.7, 977.8, 48.7, 3],
    ['edge', 977.2, 61.8, 972.4, 61.8, 3], ['curb', 966, 54.6, 965.5, 59.2, 3],
    ['edge', 971, 42.5, 971, 46.3, 3],
  ] },
  // Reserve smaller forecourts as additional starting areas for solo bots.
  { id: 'name_stone', quota: 0, lanes: [
    ['edge', 897.2, 74.6, 897.2, 82.4, 4], ['parking', 887.8, 82.2, 892.8, 82.2, 3],
    ['curb', 887.6, 64.6, 887.6, 69.6, 3],
  ] },
]

const shapes: Record<Kind, Shape[]> = {
  edge: ['bench', 'planter', 'trashbin'], parking: ['bike'], curb: ['cone'], vendor: ['stall', 'trashbin'],
  interior: ['desk', 'chair', 'extinguisher', 'box-stack', 'dispenser', 'bookshelf', 'locker', 'coffee-table'],
}

const furnishings: Record<InteriorArchetype, Shape[]> = {
  academic: ['desk', 'chair', 'desk', 'dispenser', 'extinguisher', 'bookshelf'],
  library: ['bookshelf', 'desk', 'bookshelf', 'chair', 'dispenser', 'extinguisher'],
  lab: ['desk', 'locker', 'extinguisher', 'chair', 'box-stack'],
  'cafe-club': ['coffee-table', 'chair', 'coffee-table', 'dispenser', 'bookshelf'],
  dorm: ['locker', 'desk', 'chair', 'box-stack', 'dispenser'],
  shop: ['box-stack', 'dispenser', 'locker', 'box-stack', 'extinguisher'],
}

function propPool(room: InteriorZoneSpec): Shape[] {
  const design = room.designArchetype ?? room.archetype
  switch (design) {
    case 'lecture':
    case 'gymnasium': return furnishings.academic
    case 'canteen': return furnishings['cafe-club']
    default: return furnishings[design]
  }
}

function insideArena(at: Vec3, arena: HideSeekArenaSpec | undefined, margin: number): boolean {
  return arena?.id === 'full-campus' || isInsideArena(at, arena, margin)
}

/** Plan coordinates, relative to the room centre or to its offset door. */
function localXZ([x, , z]: Vec3, room: InteriorZoneSpec, atDoor = false) {
  const { min, max } = room.bounds
  const dx = x - (atDoor ? room.entrancePosition[0] : (min[0] + max[0]) / 2)
  const dz = z - (atDoor ? room.entrancePosition[2] : (min[2] + max[2]) / 2)
  const c = Math.cos(room.entranceYaw), s = Math.sin(room.entranceYaw)
  return [dx * c - dz * s, dx * s + dz * c]
}

function blocksEntrance(at: Vec3, radius: number, room: InteriorZoneSpec): boolean {
  const [x, z] = localXZ(at, room, true)
  const halfWidth = (room.portal?.width ?? room.doorWidth ?? 2.8) / 2
  if (Math.abs(x) > halfWidth + radius) return false
  const cut = room.portal?.cutoutBounds
  return Math.abs(z) < 3 + radius || !!cut &&
    at[0] >= cut.min[0] - radius && at[0] <= cut.max[0] + radius &&
    at[2] >= cut.min[2] - radius && at[2] <= cut.max[2] + radius
}

// Extra approach clearances for actual entrances where the landmark looks
// through the facade towards the centre of the building.
const doorways = [[-199.4, -88.5], [-166, -70], [14.2, 57], [48, -47], [987.5, 54]]

export function nextLayoutSeed(previous?: number): number {
  let seed = Math.floor(Math.random() * 0x100000000) >>> 0
  if (previous !== undefined && (previous & 0xffff) === (seed & 0xffff)) seed = (seed + 1) >>> 0
  return seed
}

/** Mulberry32. Only the host chooses a seed. All placement decisions then
 * depend on that integer and the shared terrain, never on a player's camera. */
export function layoutRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const copy = items.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const current = copy[i]
    copy[i] = copy[j]
    copy[j] = current
  }
  return copy
}

export function separated(point: Vec3, radius: number, others: Placement[], landmarks: LandmarkInfo[]): boolean {
  const [x, y, z] = point
  const clear = (a: number, b: number, margin: number) => Math.hypot(x - a, z - b) >= radius + margin
  if (inSanctuary(point, radius) || (x < 21.5 && x > 0 && Math.abs(z) < 3 + radius)) return false
  if (HERITAGE_BOUNDS.some(([, x1, x2, z1, z2]) =>
    Math.hypot(Math.max(x1 - x, 0, x - x2), Math.max(z1 - z, 0, z - z2)) <= radius)) return false
  return landmarks.every(l => clear(l.position[0], l.position[2], 3) && clear(l.lookAt[0], l.lookAt[2], 3))
    && doorways.every(([a, b]) => clear(a, b, 3))
    && others.every(p => Math.abs(y - p.position[1]) >= 2.25 || clear(p.position[0], p.position[2], p.radius + .36))
}

/** Check the full, rotated footprint. A centre hit alone can leave wheels or
 * bench legs hanging over steps. Ignore roofs, water and transient bodies. */
export function supportedPosition(physics: Physics, at: Vec3, yaw: number, size: Vec3): Vec3 | undefined {
  const [x, y, z] = at
  const [w, h, d] = size
  const cos = Math.cos(yaw), sin = Math.sin(yaw)
  const height = Math.max(3, h + .35)
  let ground: number | undefined
  for (const u of [0, -.5, .5]) {
    for (const v of [0, -.5, .5]) {
      const dx = u * w * cos + v * d * sin, dz = -u * w * sin + v * d * cos
      const hit = survey(physics, [x + dx, y + height, z + dz], [0, -1, 0], height + 2.25)
      if (!hit || hit.normal[1] < .9 || Math.abs(hit.point[1] - y) > 2.25) return
      // Some paved forecourts are baked into the library and pavilion meshes.
      if (hit.entityId?.startsWith('campus/') && !/\/(S_(?!Water)|B_Library|B_Zibei)/.test(hit.entityId)) return
      if (hit.tag === 'destructible' || hit.tag === 'debris') return
      ground ??= hit.point[1]
      if (Math.abs(hit.point[1] - ground) > .046) return
      if (u || v) {
        const span = Math.hypot(dx, dz)
        if (survey(physics, [x, ground + h * .46, z], [dx / span, 0, dz / span], span + .15)) return
      }
    }
  }
  return ground === undefined ? undefined : [x, ground, z]
}

function slots(zone: string, y: number, [kind, x, z, endX, endZ, n]: Lane): Slot[] {
  const dx = endX - x, dz = endZ - z
  const yaw = Math.atan2(-dz, dx) + (kind === 'parking' ? Math.PI / 2 : 0)
  return Array.from({ length: n }, (_, i) => ({
    zone, kind, yaw, at: [x + dx * i / (n - 1), y, z + dz * i / (n - 1)],
  }))
}

/** A shared set of surveyed slots scoped to the active arena. The decoration
 * pass is identical on every peer. Solo practice fills spare slots inside the arena. */
export class PropLayout {
  readonly decorations: Placement[] = []
  private readonly candidates: Slot[] = []
  private readonly indoorSlots: Slot[] = []
  private readonly byShape = new Map<Shape, PropCatalogItem>()

  constructor(
    private readonly physics: Physics,
    readonly landmarks: LandmarkInfo[],
    catalog: PropCatalogItem[],
    readonly seed: number,
    private readonly interiors: InteriorZoneSpec[] = [],
    readonly arena?: HideSeekArenaSpec,
  ) {
    for (const item of catalog) this.byShape.set(item.fallbackShape, item)
    for (const item of defaultProps) {
      if (shapes.interior.includes(item.fallbackShape) && !this.byShape.has(item.fallbackShape)) {
        this.byShape.set(item.fallbackShape, item)
      }
    }
    // Chunks need not arrive in the same order on each peer. Lay out the
    // shared indoor anchors before the local outdoor terrain queries.
    for (const room of [...interiors].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
      if (isHeritageName(room.name) || isHeritageName(room.buildingId) || protectedBounds(room.bounds)
        || (room.portal && protectedBounds(room.portal.cutoutBounds))
        || landmarks.some(l => l.protected && (l.id === room.buildingId || l.interiorId === room.id))) continue
      this.furnish(room)
    }
    const indoorCount = this.decorations.length
    const random = layoutRandom(seed)
    for (const zone of zones) {
      const landmark = landmarks.find(l => l.id === zone.id)
      if (!landmark) continue
      const quota = Math.min(indoorCount + 38,
        this.decorations.length + zone.quota + (zone.quota ? Math.floor(random() * 2) : 0))
      for (const lane of shuffled(zone.lanes, random)) {
        const row = slots(zone.id, landmark.position[1], lane).filter(s => insideArena(s.at, arena, 1.5))
        if (!row.length) continue
        this.candidates.push(...row)
        if (this.decorations.length >= quota) continue
        const kind = lane[0]
        const limit = kind === 'parking' ? 3 : 2
        const n = Math.min(row.length, quota - this.decorations.length, 1 + Math.floor(random() * limit))
        const first = Math.floor(random() * (row.length + 1 - n))
        const options = kind === 'edge' ? shuffled(shapes.edge, random) : shapes[kind]
        for (let i = 0; i < n; i++) {
          const point = this.place(row[first + i], options[i % options.length], this.decorations, random)
          if (point) this.decorations.push(point)
        }
      }
    }
    // If an area was unavailable, fill from remaining safe arena-scoped slots.
    const minTarget = indoorCount + (arena && arena.id !== 'full-campus' ? 28 : 24)
    if (this.decorations.length < minTarget) {
      for (const slot of shuffled(this.candidates, random)) {
        const point = this.place(slot, shapes[slot.kind][0], this.decorations, random)
        if (point) this.decorations.push(point)
        if (this.decorations.length >= minTarget) break
      }
    }
  }

  /** Only the shared catalog knows the stair openings and atrium voids.
   * Use its clear anchors verbatim, including spare slots for solo hiders.
   * Never generate substitute points or raycast a locally streamed room. */
  private furnish(room: InteriorZoneSpec): void {
    const random = layoutRandom(this.seed ^ room.seed)
    const levels = new Map<number, Vec3[]>()
    const rise = room.floorHeight ?? (room.bounds.max[1] - room.bounds.min[1]) / room.floors
    if (!Number.isFinite(rise) || rise <= 0 || !Number.isFinite(room.entranceYaw)) return
    const sorted = [...room.propAnchors].sort((a, b) => a[1] - b[1] || a[0] - b[0] || a[2] - b[2])
    for (const at of sorted) {
      if (!at.every(Number.isFinite) || !insideArena(at, this.arena, 1)) continue
      const height = at[1] - room.bounds.min[1]
      const level = Math.round(height / rise)
      if (level < 0 || level >= room.floors || Math.abs(height - level * rise) > .1) continue
      const floor = levels.get(level) ?? []
      floor.push(at)
      levels.set(level, floor)
    }
    for (const anchors of levels.values()) {
      const quota = Math.max(1, Math.min(12, Math.floor(anchors.length * .72)))
      const kinds = shuffled(propPool(room), random)
      let placed = 0
      for (const at of shuffled(anchors, random)) {
        const yaw = room.entranceYaw + Math.floor(random() * 4) * Math.PI / 2
        const slot: Slot = { zone: room.id, room, at, yaw, kind: 'interior' }
        if (placed >= quota) {
          this.indoorSlots.push(slot)
          continue
        }
        for (let i = 0; i < kinds.length; i++) {
          const point = this.place(slot, kinds[(placed + i) % kinds.length], this.decorations, random)
          if (!point) continue
          this.decorations.push(point)
          placed++
          break
        }
      }
    }
  }

  private place(slot: Slot, shape: Shape, taken: Placement[], random: () => number): Placement | undefined {
    const item = this.byShape.get(shape)
    if (!item) return
    const [width, , depth] = item.colliderSize
    const radius = Math.hypot(width, depth) * .5
    if (!insideArena(slot.at, this.arena, radius + 0.5)) return
    if (slot.room) {
      const { entrancePosition: entry, bounds: { min, max } } = slot.room
      const [x, y, z] = slot.at
      const dx = (Math.abs(Math.cos(slot.yaw)) * width + Math.abs(Math.sin(slot.yaw)) * depth) * .5
      const dz = (Math.abs(Math.sin(slot.yaw)) * width + Math.abs(Math.cos(slot.yaw)) * depth) * .5
      if (x - dx < min[0] || x + dx > max[0] || z - dz < min[2] || z + dz > max[2] ||
        y < min[1] - .1 || y + item.colliderSize[1] > max[1] + .1 || inSanctuary(slot.at, radius)) return
      if (slot.room.width && slot.room.depth) {
        const [u, v] = localXZ(slot.at, slot.room)
        if (Math.abs(u) + radius > slot.room.width / 2 || Math.abs(v) + radius > slot.room.depth / 2) return
      }
      if (Math.abs(entry[1] - y) < (slot.room.portal?.height ?? 2) && blocksEntrance(slot.at, radius, slot.room)) return
      if (taken.some(p => Math.abs(p.position[1] - y) < 2.25 &&
        Math.hypot(p.position[0] - x, p.position[2] - z) < radius + p.radius + .12)) return
      return { position: [...slot.at], yaw: slot.yaw, radius, item, zone: slot.zone, indoor: true }
    }
    if (!separated(slot.at, radius, taken, this.landmarks)) return
    // The outdoor solo-bot fan must not invent hiding spots inside a building.
    for (const room of this.interiors) {
      const { min, max } = room.bounds
      const [x, , z] = slot.at
      if ((x >= min[0] - radius && x <= max[0] + radius && z >= min[2] - radius && z <= max[2] + radius)
        || blocksEntrance(slot.at, radius, room)) return
    }
    const yaw = slot.yaw + (shape === 'bike' ? (random() - .5) * .13 : 0)
    const position = supportedPosition(this.physics, slot.at, yaw, item.colliderSize)
    if (position && insideArena(position, this.arena, radius + 0.5)) {
      return { position, yaw, radius, item, zone: slot.zone }
    }
  }

  bots(count: number, pose?: AvatarPoseState): Placement[] {
    const random = layoutRandom(this.seed ^ 0xa53ca32b)
    // A seeker can start on monument steps or outside the arena. Pick a safe
    // non-sanctuary staging anchor inside the active arena so bots always have valid cover.
    const validPose = pose && !inSanctuary(pose.position, 2) && insideArena(pose.position, this.arena, 2)
    let origin: Vec3 = validPose
      ? pose.position
      : this.arena?.spawnPosition ?? this.landmarks.find(l => l.id === 'dongfanghong_square')?.position ?? [20.5, 0, -.5]
    if (inSanctuary(origin, 2) && this.arena) {
      const safeSlot = this.candidates.find(s => !inSanctuary(s.at, 2) && insideArena(s.at, this.arena, 2))
      if (safeSlot) origin = safeSlot.at
      else {
        const [cx, cy, cz] = this.arena.center
        for (const [ox, oz] of [[0, 30], [30, 30], [0, 0], [35, 0], [0, -35]]) {
          const probe: Vec3 = [cx + ox, cy, cz + oz]
          if (!inSanctuary(probe, 4) && insideArena(probe, this.arena, 8)) {
            origin = probe
            break
          }
        }
      }
    }
    const [x, y, z] = origin
    const yaw = pose?.yaw ?? 0
    const result: Placement[] = []
    const taken = this.decorations.slice()
    const trySlot = (slot: Slot, maxOutdoorDist = 12.8, requireLos = true) => {
      if (!insideArena(slot.at, this.arena, 1.5)) return
      const dx = slot.at[0] - x, dz = slot.at[2] - z, distance = Math.hypot(dx, dz)
      if (slot.room) {
        if (distance > 90 || Math.hypot(distance, y - slot.at[1]) < 3.5) return
      } else {
        if (distance < 3.5 || distance > maxOutdoorDist || Math.abs(slot.at[1] - y) > 2.25) return
        if (requireLos && this.physics.raycast([x, y + .85, z], [dx / distance, 0, dz / distance], distance)) return
      }
      const options = slot.room ? propPool(slot.room) : shapes[slot.kind]
      for (const shape of shuffled(options, random)) {
        const point = this.place(slot, shape, taken, random)
        if (point) {
          result.push(point)
          taken.push(point)
          break
        }
      }
    }
    // Indoor hiders may be behind walls or upstairs. Do not require a direct
    // line of sight from the seeker, which would force every bot outdoors.
    for (const slot of shuffled(this.indoorSlots, random)) {
      if (result.length >= Math.ceil(count / 3)) break
      trySlot(slot)
    }
    for (const slot of shuffled(this.candidates, random)) {
      if (result.length >= count) break
      trySlot(slot)
    }
    // Also support starting off the surveyed plazas. Sample a fan in front
    // first, then the surrounding paths, with the same clearance and arena checks.
    for (let i = 0; i < 150 && result.length < count; i++) {
      const angle = yaw + (random() - .5) * (i < 35 ? 2.3 : Math.PI * 2)
      const r = 4.5 + random() * 8
      const px = x - Math.sin(angle) * r, pz = z - Math.cos(angle) * r
      if (px > 6 && px < 24 && Math.abs(pz) > 4.8 && Math.abs(pz) < 16) continue
      const kind = (['edge', 'parking', 'curb'] as const)[i % 3]
      trySlot({ zone: 'nearby', at: [px, y, pz], kind, yaw })
    }
    // If local surroundings were blocked by sanctuaries, fill remaining bots from wider safe arena slots.
    if (result.length < count) {
      for (const slot of shuffled(this.candidates, random)) {
        if (result.length >= count) break
        trySlot(slot, this.arena?.radius ?? 80, false)
      }
    }
    return result
  }
}
