import * as RAPIER from '@dimforge/rapier3d-compat'
import type { RaycastHit } from '../types/physics'
import type { HideSeekArenaSpec, IWorldSystem, MapBounds, Vec3 } from '../types/world'

export const RADIUS = .35
export const HALF_HEIGHT = .55
export const CENTRE = RADIUS + HALF_HEIGHT
export const CLEARANCE = .03
export const MAX_SLOPE = 48 * Math.PI / 180
export const MAX_STEP = .38
export const SNAP = .35
export const SOLIDS = RAPIER.QueryFilterFlags.ONLY_FIXED | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
const MIN_NORMAL = Math.cos(MAX_SLOPE)
const RING_RADIUS = .55
const RING_RISE = RING_RADIUS * Math.tan(MAX_SLOPE) + .01
const UP = { x: 0, y: 0, z: 0, w: 1 }
const DIRECTIONS = Array.from({ length: 8 }, (_, i) => ({
  x: Math.sin(i * Math.PI / 4), z: -Math.cos(i * Math.PI / 4),
}))
const CAMPUS = { minX: -950, maxX: 1020, minZ: -470, maxZ: 440 }

export type CampusSupport = Pick<IWorldSystem, 'getChunkColliderReady' | 'getGroundHeightAt' |
  'getInteriorAt' | 'isInteriorActive' | 'getMinimapConfig' | 'setPlayerPositionForStreaming'>

export interface Landing {
  feet: Vec3
  room?: string
  tag?: string
}

type SupportRay = (origin: Vec3, length: number) => RaycastHit | null

/** Only authored, stable surfaces can become anchors. Temporary objects can
 * still stop a real fall, but cannot be used to spawn or restore the player. */
function walkable(hit: RaycastHit | null): hit is RaycastHit {
  return !!hit && hit.normal[1] >= MIN_NORMAL && hit.distance > 0 &&
    hit.tag !== 'destructible' && hit.tag !== 'protected' &&
    !/(?:^|-)(?:wall|roof|fence|railing|handrail|chain-link|balustrade)$/.test(hit.tag ?? '')
}

function footY(hit: RaycastHit): number {
  // On a slope the lower hemisphere touches uphill of its centre.
  return hit.point[1] + (RADIUS + CLEARANCE) / hit.normal[1] - RADIUS
}

/** One landing policy for spawn, manual and gameplay teleports, stable walking
 * anchors and recovery. A downward ray to a lower storey is never a landing. */
export class Walkability {
  campus: CampusSupport = {}
  bounds: MapBounds = CAMPUS
  square: Vec3 = [20.5, .03, -.5]
  arena?: HideSeekArenaSpec
  catchY = -24
  private readonly capsule = new RAPIER.Capsule(HALF_HEIGHT + .015, RADIUS)
  private readonly ringHeights = new Float64Array(DIRECTIONS.length)

  constructor(private readonly world: RAPIER.World, readonly supportRay: SupportRay) {}

  inside(x: number, z: number): boolean {
    const b = this.bounds
    return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ
  }

  allowed(pos: Vec3): boolean {
    const [x, y, z] = pos
    const a = this.arena
    // A queued destination may be in a basement deeper than any chunk
    // currently registered. Check the dynamic lower bound at commit time.
    return pos.length === 3 && pos.every(Number.isFinite) && y <= 220 &&
      this.inside(x, z) && (!a || Math.hypot(x - a.center[0], z - a.center[2]) < a.radius)
  }

  loaded(x: number, z: number): boolean {
    return this.campus.getChunkColliderReady?.(x, z) ?? true
  }

  ready(pos: Vec3): boolean {
    if (!this.loaded(pos[0], pos[2])) return false
    const room = this.campus.getInteriorAt?.(pos)
    return !room || (this.campus.isInteriorActive?.(room.id) ?? true)
  }

  /** Test the whole foot ring against the local grade, allowing a connected
   * ramp to rise more across 55 cm than a single vertical step could. */
  private ringHeight(center: RaycastHit, dx: number, dz: number): number | undefined {
    const x = center.point[0] + dx, z = center.point[2] + dz
    if (!this.inside(x, z) || !this.loaded(x, z)) return
    const hit = this.supportRay([x, center.point[1] + RING_RISE, z], RING_RISE * 2)
    if (!walkable(hit)) return
    const rise = hit.point[1] - center.point[1]
    const [nx, ny, nz] = center.normal
    const grade = -(nx * dx + nz * dz) / ny
    if ((rise > MAX_STEP || rise < -SNAP) && Math.abs(rise - grade) > .06) return
    return footY(hit)
  }

  validate(pos: Vec3): Landing | undefined {
    if (!this.allowed(pos) || pos[1] <= this.catchY + .1 || !this.ready(pos)) return
    const [x, y, z] = pos
    const hit = this.supportRay([x, y + MAX_STEP, z], MAX_STEP + SNAP + CLEARANCE)
    if (!walkable(hit)) return
    const floor = footY(hit)
    if (floor - y > MAX_STEP || y - floor > SNAP || floor <= this.catchY + .1) return
    const center = { x, y: floor + CENTRE + .015, z }
    // On long terrain triangles the intersection predicate can be conservative
    // even at the full 30 mm rest gap. Confirm separation for every candidate.
    let obstructed = false
    this.world.intersectionsWithShape(center, UP, this.capsule, collider => {
      const contact = collider.contactShape(this.capsule, center, UP, .05)
      obstructed = !contact || contact.distance < .001
      return !obstructed
    }, SOLIDS)
    if (obstructed) return
    for (let i = 0; i < DIRECTIONS.length; i++) {
      const d = DIRECTIONS[i]
      const height = this.ringHeight(hit, d.x * RING_RADIUS, d.z * RING_RADIUS)
      if (height === undefined) return
      this.ringHeights[i] = height
    }
    // Reject a pocket inside a hollow hull even if all nine rays see paving.
    // Check an actual route out with the full height and width of the avatar.
    for (let i = 0; i < DIRECTIONS.length; i++) {
      const d = DIRECTIONS[i]
      const movement = { x: d.x * RING_RADIUS, y: this.ringHeights[i] - floor, z: d.z * RING_RADIUS }
      if (this.world.castShape(center, UP, movement, this.capsule, 0, 1, true, SOLIDS)) continue
      const feet: Vec3 = [x, Math.round(floor * 1e5) / 1e5, z]
      return { feet, tag: hit.tag, room: this.campus.getInteriorAt?.(feet)?.id }
    }
  }

  /** Bounded local retries on the requested level only. Do not hop through
   * closed doors, walls, or across a room boundary to repair a bad landing. */
  nearby(pos: Vec3): Landing | undefined {
    if (!this.allowed(pos) || pos[1] <= this.catchY + .1 || !this.ready(pos)) return
    const [x, y, z] = pos
    const room = this.campus.getInteriorAt?.(pos)?.id
    for (const distance of [.85, 1.7, 2.55]) {
      for (const d of DIRECTIONS) {
        const landing = this.validate([x + d.x * distance, y, z + d.z * distance])
        if (!landing || landing.room !== room) continue
        if (!this.world.castRay(new RAPIER.Ray({ x, y: y + CENTRE, z }, { x: d.x, y: 0, z: d.z }),
          distance, true, SOLIDS)) return landing
      }
    }
  }

  /** Long probes are restricted to falling. The outdoor index is a hint
   * only. Rapier may have a nearer indoor slab, bridge or balcony. */
  hasFloorBelow([x, y, z]: Vec3): boolean {
    const ceiling = y + .08
    const ground = this.campus.getGroundHeightAt?.(x, z, ceiling)
    const depth = ceiling - this.catchY
    const hinted = ground == null || !Number.isFinite(ground) || ground > ceiling
      ? depth : Math.min(depth, ceiling - ground + .2)
    const hit = this.supportRay([x, ceiling, z], hinted)
    if (hit && hit.normal[1] >= MIN_NORMAL) return true
    return hinted < depth && (this.supportRay([x, ceiling, z], depth)?.normal[1] ?? 0) >= MIN_NORMAL
  }
}
