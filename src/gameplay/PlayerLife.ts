import type { AvatarPoseState, LifeState } from '../types/avatar'
import type { IEventBus } from '../types/events'
import type { GameplayContext, ISoundEngine } from '../types/gameplay'
import type { Vec3 } from '../types/world'

type Zone = Parameters<NonNullable<ISoundEngine['setBgmZone']>>[0]

export function musicZone(ctx: GameplayContext, at: Vec3 | undefined, life: LifeState, action: boolean): Zone {
  const interior = at && ctx.world.getInteriorAt?.(at)
  if (at && (ctx.world.isInsideDongfanghongBgmQuietZone?.(at) ?? Math.hypot(at[0], at[2]) <= 25)) {
    return 'quiet-dongfanghong'
  }
  if (life === 'ghost') return 'ghost'
  if (action) return 'action'
  return interior ? 'interior' : 'campus'
}

/** Own the local viewer transition in both games. Keep the last corporeal
 * position so leaving ghost flight never strands a player inside a building. */
export class PlayerLife {
  state: LifeState = 'alive'
  private body?: Vec3

  constructor(private readonly ctx: GameplayContext, private readonly bus: IEventBus) {}

  set(state: LifeState, at?: Vec3, action = false): void {
    if (state === this.state) return
    const previous = this.state
    this.state = state
    const { physics, avatar, sound } = this.ctx
    if (state === 'ghost' && at) this.body = [...at]
    physics.setDownedMode?.(state === 'downed')
    physics.setGhostMode?.(state === 'ghost')
    if (previous === 'ghost' && this.body) {
      at = this.body
      physics.teleportPlayer(this.body)
      this.body = undefined
    }
    avatar.setLocalLifeState?.(state)
    avatar.setLocalViewerGhost?.(state === 'ghost')
    if (state === 'ghost') sound.play('ghost-whoosh')
    if (state === 'downed') sound.play('downed-alarm')
    sound.setBgmZone?.(musicZone(this.ctx, at, state, action))
    this.bus.emit('avatar:life-state', { peerId: 'local', state })
  }

  pose(pose: AvatarPoseState, hp = this.state === 'alive' ? 100 : 0, downedTimeLeft = 0): void {
    pose.lifeState = this.state
    pose.hp = hp
    pose.maxHp = 100
    pose.downedTimeLeft = downedTimeLeft
    if (this.state !== 'alive') {
      pose.morphedPropId = null
      pose.emote = 'none'
    }
  }
}
