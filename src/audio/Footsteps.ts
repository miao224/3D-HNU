import type { AvatarPoseState } from '../types/avatar'
import type { ISoundEngine, SoundId } from '../types/gameplay'
import type { PlayerPhysicsState } from '../types/physics'
import type { IWorldSystem, SurfaceMaterial, Vec3 } from '../types/world'

export function footstepFor(surface?: SurfaceMaterial, interior = false): SoundId {
  if (interior || surface === 'tile' || surface === 'wood') return 'footstep-indoor'
  if (surface === 'grass') return 'footstep-grass'
  return 'footstep-stone'
}

/** Measure strides in metres so frame rate, a stopped player pushing on a
 * wall and a teleport cannot all sound like running. */
export class Footsteps {
  private previous?: Vec3
  private grounded = false
  private distance = 0
  private speedY = 0
  private building?: string
  private sample?: PlayerPhysicsState

  constructor(private readonly world: IWorldSystem, private readonly sound: ISoundEngine) {}

  physics(state: PlayerPhysicsState): void { this.sample = state }

  reset(): void {
    this.distance = this.speedY = 0
    this.previous = this.sample = undefined
    this.building = undefined
    this.grounded = false
  }

  update(pose: AvatarPoseState): void {
    const here = pose.position, before = this.previous
    const state = this.sample
    this.sample = undefined
    this.previous = [...here]
    const vy = state?.velocity[1] ?? 0
    if (pose.lifeState === 'ghost' || pose.lifeState === 'downed') {
      this.reset()
      return
    }
    const previousBuilding = this.building
    this.building = this.world.getInteriorAt?.(here)?.buildingId
    if (before && previousBuilding !== this.building && pose.grounded &&
      Math.hypot(here[0] - before[0], here[1] - before[1], here[2] - before[2]) < 2.5) {
      this.sound.play('door-open', here)
    }
    if (before && pose.grounded && !this.grounded && (state?.landedImpact ?? -this.speedY) > 2) this.sound.play('land')
    if (before && !pose.grounded && this.grounded && vy > 2) this.sound.play('jump')
    this.grounded = pose.grounded
    this.speedY = vy
    if (!before || !pose.grounded || pose.speed < .18) {
      this.distance = 0
      return
    }
    const movement = Math.hypot(here[0] - before[0], here[2] - before[2])
    if (movement > 2.5) {
      this.distance = 0
      return
    }
    this.distance += movement || Math.max(0, Math.min(.65, state?.stepDistance ?? 0))
    const stride = .89 + Math.min(10, pose.speed) * .113
    if (this.distance < stride) return
    this.distance %= stride
    this.sound.play(footstepFor(this.world.getSurfaceAt?.(here) ?? state?.surface, !!this.building))
  }
}
