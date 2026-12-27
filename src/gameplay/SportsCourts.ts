import { Vector3 } from 'three'
import type { Sport } from '../types/ui'
import type { IWorldSystem, SolidBox } from '../types/world'

/** Right-handed facility coordinates. +Z points out through the home goal
 * or towards the back of the glass, matching CampusFacilities and InteriorGym. */
export class CourtFrame {
  readonly sin: number
  readonly cos: number

  constructor(readonly center: Vector3, readonly yaw: number) {
    this.sin = Math.sin(yaw)
    this.cos = Math.cos(yaw)
  }

  point(x: number, y: number, z: number): Vector3 {
    return new Vector3(this.center.x + this.cos * x + this.sin * z, this.center.y + y,
      this.center.z - this.sin * x + this.cos * z)
  }

  lateral(p: Vector3): number {
    return (p.x - this.center.x) * this.cos - (p.z - this.center.z) * this.sin
  }

  depth(p: Vector3): number {
    return (p.x - this.center.x) * this.sin + (p.z - this.center.z) * this.cos
  }
}

export class Hoop extends CourtFrame {
  readonly board: Vector3
  readonly halfBoard: Vector3

  constructor(rim: Vector3, yaw: number, indoor: boolean) {
    super(rim, yaw)
    this.board = indoor ? this.point(0, .417, .375) : this.point(0, .404, .399)
    this.halfBoard = indoor ? new Vector3(.9, .5255, .0285) : new Vector3(.895, .51, .016)
  }
}

export interface SportsCourt {
  id: string
  sport: Sport
  frame: CourtFrame
  halfWidth: number
  halfLength: number
  spots: Vector3[]
  goals: CourtFrame[]
  hoops: Hoop[]
  indoor?: boolean
}

function goal(a: SolidBox, b: SolidBox, away: boolean): CourtFrame {
  const [x, y, z] = a.position, [u, , v] = b.position
  return new CourtFrame(new Vector3((x + u) / 2, y - 1.22, (z + v) / 2),
    Math.atan2(v - z, x - u) + (away ? Math.PI : 0))
}

function outdoorHoop(base: SolidBox): Hoop {
  const center = new Vector3(...base.position)
  center.y -= base.halfExtents[1]
  const frame = new CourtFrame(center, base.rotationY ?? 0)
  return new Hoop(frame.point(0, 3.049, -2.414), frame.yaw, false)
}

/** Read the same paired support records as the visible outdoor facilities.
 * No placeholder balls at world origin while the manifest is loading. */
export function sportsCourts(world: IWorldSystem): SportsCourt[] {
  const courts: SportsCourt[] = []
  const boxes = world.getExtraSolidColliders?.() ?? []
  const posts = boxes.filter(box => box.tag === 'goal-upright')
  if (posts.length >= 4) {
    const a = goal(posts[0], posts[1], false), b = goal(posts[2], posts[3], true)
    const frame = new CourtFrame(a.center.clone().lerp(b.center, .5), a.yaw)
    courts.push({
      id: 'pitch', sport: 'football', frame, halfWidth: 32, halfLength: Math.abs(frame.depth(a.center)),
      spots: [frame.point(0, 0, 0), frame.point(-12, 0, 21), frame.point(12, 0, -21)],
      goals: [a, b], hoops: [],
    })
  }
  const bases = boxes.filter(box => box.tag === 'facility-base')
  for (let i = 0; i + 1 < bases.length; i += 2) {
    const a = outdoorHoop(bases[i]), b = outdoorHoop(bases[i + 1])
    const center = a.center.clone().lerp(b.center, .5)
    center.y -= 3.049
    courts.push({
      id: 'outdoor-' + i / 2, sport: 'basketball', frame: new CourtFrame(center, a.yaw),
      halfWidth: 7.5, halfLength: 14, spots: [center], hoops: [a, b], goals: [],
    })
  }
  const gym = world.getInteriorZones?.().find(zone => zone.id === 'south_gym')
  if (gym) {
    const { min, max } = gym.bounds
    const frame = new CourtFrame(new Vector3((min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2), gym.entranceYaw)
    courts.push({
      id: gym.id, sport: 'basketball', frame, indoor: true, halfWidth: 7.5, halfLength: 14,
      spots: [frame.point(0, 0, -5), frame.point(0, 0, 5)], goals: [],
      hoops: [new Hoop(frame.point(0, 3.05, -12.425), frame.yaw + Math.PI, true),
        new Hoop(frame.point(0, 3.05, 12.425), frame.yaw, true)],
    })
  }
  return courts
}
