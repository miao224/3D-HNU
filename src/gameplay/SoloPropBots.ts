import { Vector3 } from 'three'
import type { Group } from 'three'
import type { GameplayContext } from '../types/gameplay'
import type { LandmarkInfo, PropCatalogItem, Vec3 } from '../types/world'
import { playCue } from '../audio/cues'
import { Effects } from './Effects'
import { disposeTree, seededRandom } from './geometry'
import { propModel } from './PropModels'

interface Bot {
  id: string
  root: Group
  nextHint: number
  height: number
  width: number
  pathAxis: Vector3
  thinkIn: number
  movesLeft: number
  destination?: Vector3
}

// Lateral and forward offsets from the walkable landmark entrance. Perimeter
// props stay aligned to the walkway, with the cone nearer the middle.
const spots: [PropCatalogItem['fallbackShape'], number, number][] = [
  ['bike', -5.4, 4.8], ['cone', 2.7, 9.2], ['bench', 8.6, 1.4],
  ['trashbin', 4.7, 3.1], ['planter', -6.8, 6.4], ['stall', 9.1, 6.2],
]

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
    catalog: PropCatalogItem[],
    count: number,
    variation: number,
  ) {
    this.random = seededRandom('solo-' + variation)
    const landmarks = ctx.world.getLandmarks()
    const square = landmarks.find(l => l.id === 'dongfanghong_square') ?? landmarks[0]
    const gate = landmarks.find(l => l.id === 'yuelu_gate') ?? landmarks.find(l => l.id.includes('academy'))
    for (let i = 0; i < count; i++) {
      const [shape, lateral, forward] = spots[(i + variation) % spots.length]
      const prop = catalog.find(p => p.fallbackShape === shape) ?? catalog[i % catalog.length]
      const root = propModel(prop)
      const id = botId(i)
      root.name = id
      root.userData.peerId = id
      const anchor = i < 3 ? square : gate ?? square
      const side = (variation % 2 ? -1 : 1) * lateral
      const spot = this.chooseSpot(anchor, side, forward, prop.colliderSize)
      root.position.copy(spot.feet)
      root.rotation.y = spot.yaw + (shape === 'bike' ? .28 : 0)
      ctx.scene.add(root)
      this.bots.push({
        id, root, nextHint: 15 + this.random() * 7, height: prop.colliderSize[1],
        width: prop.colliderSize[0], pathAxis: spot.right, thinkIn: 8 + this.random() * 6,
        movesLeft: shape === 'stall' ? 0 : shape === 'bike' ? 2 : 1,
      })
    }
  }

  private chooseSpot(landmark: LandmarkInfo | undefined, side: number, front: number, size: Vec3) {
    const base = new Vector3(...(landmark?.position ?? [0, 0, 0]))
    const aim = landmark ? new Vector3(...landmark.lookAt).sub(base).setY(0) : new Vector3(0, 0, -1)
    if (aim.lengthSq() < .01) aim.set(0, 0, -1)
    aim.normalize()
    const right = new Vector3(-aim.z, 0, aim.x)
    const yaw = Math.atan2(-aim.x, -aim.z)
    const start = base.clone().setY(base.y + .72)
    let fallback = base.clone().addScaledVector(aim, front).addScaledVector(right, side)
    for (let i = 0; i < 8; i++) {
      const shift = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 1.42
      const feet = base.clone().addScaledVector(aim, front + shift).addScaledVector(right, side * (1 - i * .061))
      if (this.bots.some(bot => bot.root.position.distanceTo(feet) < 2.6)) continue
      const to = feet.clone().sub(base)
      const distance = to.length()
      const wall = this.ctx.physics.raycast(start.toArray(), to.normalize().toArray(), distance + size[2] * .5)
      if (wall && wall.distance <= distance + size[2] * .5) continue
      const floor = this.ctx.physics.raycast([feet.x, feet.y + 2, feet.z], [0, -1, 0], 4)
      if (floor) {
        if (floor.normal[1] < .79 || Math.abs(floor.point[1] - base.y) > 1.15) continue
        feet.y = floor.point[1]
      }
      fallback = feet
      break
    }
    return { feet: fallback, yaw, right }
  }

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
      if (this.bots.some(other => other !== bot && other.root.position.distanceTo(destination) < 2.4)) return
      const start: Vec3 = [here.x, here.y + Math.min(.64, bot.height * .5), here.z]
      if (this.ctx.physics.raycast(start, direction.toArray(), length + bot.width * .5)) return
      const floor = this.ctx.physics.raycast([destination.x, here.y + .72, destination.z], [0, -1, 0], 1.45)
      if (!floor || floor.normal[1] < .92 || Math.abs(floor.point[1] - here.y) > .13) return
      destination.y = floor.point[1]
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
      if (practice) this.evade(bot, dt)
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
