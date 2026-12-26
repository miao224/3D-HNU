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
  private sample?: PlayerPhysicsState

  constructor(private readonly world: IWorldSystem, private readonly sound: ISoundEngine) {}

  physics(state: PlayerPhysicsState): void { this.sample = state }

  reset(): void {
    this.distance = this.speedY = 0
    this.previous = this.sample = undefined
    this.grounded = false
  }

  update(pose: AvatarPoseState, sprint?: boolean): void {
    const here = pose.position, before = this.previous
    const state = this.sample
    this.sample = undefined
    this.previous = [...here]
    const vy = state?.velocity[1] ?? 0
    const surface = this.world.getSurfaceAt?.(here) ?? state?.surface
    if (pose.lifeState === 'ghost' || pose.lifeState === 'downed') {
      this.reset()
      return
    }
    if (before && pose.grounded && !this.grounded && (state?.landedImpact ? state.landedImpact > 0 : this.speedY < -2)) {
      this.sound.play('land')
    }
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
    // Fixed-step distance may be zero on an interpolated render frame.
    this.distance += Math.max(0, state?.stepDistance ?? movement)
    const stride = sprint === undefined ? .89 + Math.min(10, pose.speed) * .113 : sprint ? 2.3 : 1.85
    if (this.distance < stride) return
    this.distance %= stride
    this.sound.play(footstepFor(surface, !!this.world.getInteriorAt?.(here)))
  }
}
