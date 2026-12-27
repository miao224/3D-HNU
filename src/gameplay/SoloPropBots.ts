import { crossesSanctuary } from '../core/Monuments'
import { Vector3 } from 'three'
import type { Group } from 'three'
import type { AvatarPoseState } from '../types/avatar'
import type { GameplayContext } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import { separated, supportedPosition, type PropLayout, type Placement } from './PropLayout'
import { playCue } from '../audio/cues'
import { Effects } from './Effects'
import { disposeTree, seededRandom } from './geometry'
import { propModel } from './PropModels'

interface Bot {
  id: string
  root: Group
  nextHint: number
  height: number
  spot: Placement
  pathAxis: Vector3
  thinkIn: number
  movesLeft: number
  destination?: Vector3
}

export const botId = (index: number) => 'bot-' + index

export class SoloPropBots {
  private readonly bots: Bot[] = []
  private readonly random
  private readonly gaze = new Vector3()
  private readonly toBot = new Vector3()
  private readonly stride = new Vector3()

  constructor(
    private readonly ctx: GameplayContext,
    private readonly vfx: Effects,
    private readonly layout: PropLayout,
    count: number,
    pose?: AvatarPoseState,
  ) {
    this.random = seededRandom('solo-' + layout.seed)
    const positions = layout.bots(count, pose)
    for (const [index, spot] of positions.entries()) {
      const { item, position, yaw } = spot
      const root = propModel(item)
      const id = botId(index)
      root.name = id
      root.userData.peerId = id
      root.userData.morphPropId = item.id
      root.position.set(...position)
      root.rotation.y = yaw
      ctx.scene.add(root)
      this.bots.push({
        id, root, spot, nextHint: 15 + this.random() * 7, height: item.colliderSize[1],
        pathAxis: new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), thinkIn: 8 + this.random() * 6,
        movesLeft: item.fallbackShape === 'stall' ? 0 : item.fallbackShape === 'bike' ? 2 : 1,
      })
    }
  }

  get count(): number { return this.bots.length }

  /** Sidestep along the path when the seeker passes with their back turned.
   * Freeze immediately on camera. Never teleport, pass a wall or wander away
   * from the landmark. In a connected room keep the shared layout static. */
  private evade(bot: Bot, dt: number): void {
    if (!bot.movesLeft) return
    const here = bot.root.position
    const camera = this.ctx.camera.position
    this.toBot.subVectors(here, camera)
    const distance = this.toBot.length()
    bot.thinkIn -= dt
    if (distance < 4 || distance > 14 || this.toBot.dot(this.gaze) > 0) return
    if (!bot.destination && bot.thinkIn <= 0) {
      bot.thinkIn = 12 + this.random() * 7
      const sign = this.toBot.dot(bot.pathAxis) > 0 ? 1 : -1
      const direction = this.stride.copy(bot.pathAxis).multiplyScalar(sign)
      const length = 1.26 + this.random() * .72
      const destination = here.clone().addScaledVector(direction, length)
      const { radius, item, yaw } = bot.spot
      const blocked = (p: Vector3) => !separated(p.toArray(), radius, this.layout.decorations, this.layout.landmarks) ||
        this.bots.some(other => other !== bot && (other.destination ?? other.root.position).distanceTo(p) < radius + other.spot.radius + .36)
      if (crossesSanctuary(here.toArray(), destination.toArray(), radius)) return
      if (blocked(destination) || blocked(here.clone().lerp(destination, .5))) return
      const start: Vec3 = [here.x, here.y + Math.min(.64, bot.height * .5), here.z]
      if (this.ctx.physics.raycast(start, direction.toArray(), length + radius)) return
      const floor = supportedPosition(this.ctx.physics, destination.toArray(), yaw, item.colliderSize)
      if (!floor || Math.abs(floor[1] - here.y) > .13) return
      destination.y = floor[1]
      bot.destination = destination
    }
    if (!bot.destination) return
    this.stride.subVectors(bot.destination, here)
    const step = .96 * Math.min(dt, .05)
    if (this.stride.length() > step) here.addScaledVector(this.stride.normalize(), step)
    else {
      here.copy(bot.destination)
      bot.destination = undefined
      bot.movesLeft--
    }
  }

  targets(): Group[] {
    return this.bots.filter(bot => bot.root.visible).map(bot => bot.root)
  }

  position(id: string): Vec3 | undefined {
    return this.bots.find(bot => bot.id === id)?.root.position.toArray()
  }

  sync(caught: string[]): void {
    for (const bot of this.bots) bot.root.visible = !caught.includes(bot.id)
  }

  update(dt: number): void {
    const practice = this.ctx.network.getSession().status === 'offline'
    if (practice) this.ctx.camera.getWorldDirection(this.gaze)
    for (const bot of this.bots) {
      if (!bot.root.visible) continue
      if (practice && !bot.root.userData.rooted) this.evade(bot, dt)
      bot.nextHint -= dt
      if (bot.nextHint > 0) continue
      const position = bot.root.position.toArray()
      playCue(this.ctx.sound, 'whistle', position)
      position[1] += bot.height * .67
      this.vfx.burst(position, 'stars', .44)
      bot.nextHint = 15 + 7 * this.random()
    }
  }

  dispose(): void {
    for (const { root } of this.bots) disposeTree(root)
    this.bots.length = 0
  }
}
