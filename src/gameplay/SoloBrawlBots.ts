import { Color, CylinderGeometry, Group, Mesh, PlaneGeometry, SphereGeometry, Vector3 } from 'three'
import type { GameplayContext, PlayerCombatState } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import { BlastRules } from './BlastRules'
import { ink } from './Effects'
import { disposeTree, Model, seededRandom, TAU } from './geometry'
import { worldLabel } from './WorldLabel'
import type { Aim } from './Scanner'
import { flight } from './TrajectoryPreview'

const styles = [
  { name: '小樱', top: 0xf36888, hair: 0x633445, accent: 0xffd484 },
  { name: '阿枫', top: 0x277a94, hair: 0x252d4e, accent: 0x75efd3 },
  { name: '梨夏', top: 0xf9b149, hair: 0x984e39, accent: 0xfff3c2 },
  { name: '小鹿', top: 0x8a68d9, hair: 0x493058, accent: 0xffa1c4 },
]
const skin = 0xffcea3
const uniform = 0x283c58
const white = 0xfff9df
const sphere = (x: number, y: number, z: number) => new SphereGeometry(1, 10, 7).scale(x, y, z)

function student(index: number) {
  const { name, top, hair, accent } = styles[index % styles.length]
  const id = 'brawl-bot-' + index
  const root = new Group()
  root.name = id
  root.userData.peerId = id
  const body = new Group()
  const model = new Model()
  model.add(new CylinderGeometry(.186, .228, .51, 10), top, [0, .95, 0])
  model.add(new CylinderGeometry(.194, .215, .095, 10), white, [0, 1.16, 0])
  model.box(white, [0, 1.035, .185], [.032, .34, .02])
  model.box(accent, [0, 1.105, .205], [.116, .116, .045], [0, 0, Math.PI / 4])
  model.box(uniform, [0, .967, -.192], [.36, .39, .17])
  model.box(accent, [0, .956, -.28], [.25, .18, .03])
  model.add(sphere(.259, .274, .249), skin, [0, 1.469, .025])
  model.add(sphere(.283, .288, .264), hair, [0, 1.527, -.024])
  model.add(sphere(.27, .11, .21), hair, [0, 1.627, .077], [0, 0, .2])
  for (const sign of [-1, 1]) {
    model.add(sphere(.031, .055, .019), uniform, [sign * .101, 1.46, .25])
    model.add(sphere(.012, .018, .008), 0xffffff, [sign * .101, 1.477, .266])
    model.add(sphere(.032, .012, .013), 0xf28777, [sign * .15, 1.396, .22])
    model.add(sphere(.064, .16, .1), hair, [sign * .24, 1.5, .04])
    if (index % 2 === 0) {
      model.add(sphere(.109, .22, .092), hair, [sign * .29, 1.417, -.092], [0, 0, sign * .23])
      model.add(sphere(.084, .067, .065), accent, [sign * .264, 1.569, -.05])
    }
  }
  model.add(sphere(.041, .009, .012), 0x9d4b4b, [0, 1.36, .254])
  if (index % 2) {
    model.add(sphere(.296, .137, .281), top, [0, 1.714, -.018])
    model.add(sphere(.25, .025, .154), accent, [0, 1.684, .219])
  }
  body.add(model.build('campus-student'))
  const limbs = [-1, 1].map(sign => {
    const leg = new Model()
    leg.add(new CylinderGeometry(.102, .077, .56, 8), uniform, [0, -.276, 0])
    leg.add(sphere(.107, .098, .156), white, [0, -.59, .046])
    leg.box(top, [0, -.633, .058], [.201, .046, .23])
    const foot = leg.build('sneakers')
    foot.position.set(sign * .103, .68, 0)
    const arm = new Model()
    arm.add(new CylinderGeometry(.083, .071, .43, 8), top, [0, -.205, 0])
    arm.add(sphere(.072, .087, .077), skin, [0, -.447, 0])
    const sleeve = arm.build('sleeve')
    sleeve.position.set(sign * .248, 1.16, 0)
    sleeve.rotation.z = sign * .12
    body.add(foot, sleeve)
    return { sign, foot, sleeve }
  })
  const board = new Group()
  board.position.y = 2.18
  const label = worldLabel(name, 'bot')
  label.scale.setScalar(1.28)
  const bar = new Mesh(new PlaneGeometry(1, .065), ink(0x18324b))
  const hp = new Mesh(new PlaneGeometry(.96, .047), ink(0x62ffad))
  bar.position.y = -.218
  hp.position.set(0, -.218, .009)
  board.add(label, bar, hp)
  root.add(body, board)
  return {
    id, name, root, body, board, hp, limbs, velocity: new Vector3(), floor: 0, time: index * 1.18,
    heading: index * 2.4, turnIn: .52, fireIn: 1.78 + index * .83, windup: 0, rescueIn: index * 2,
  }
}

type Student = ReturnType<typeof student>
export interface BotDriver {
  players: Record<string, PlayerCombatState>
  position(id: string): Vec3 | undefined
  throwBomb(id: string, aim: Aim): void
  rescue(id: string, target: string): void
  targets(): Vec3[]
}

/** Solve the same throw as the hand preview, including its upward kick.
 * The first crossing is the flatter of the two viable trajectories. */
export function aimGrenade(origin: Vec3, target: Vec3): Aim | undefined {
  const { speed, lift, gravity, limit } = flight['shock-grenade']
  const x = target[0] - origin[0], z = target[2] - origin[2]
  const rise = (t: number) => target[1] - origin[1] - lift * t + .5 * gravity * t * t
  const error = (t: number) => x * x + z * z + rise(t) ** 2 - (speed * t) ** 2
  for (let i = 1; i <= 60; i++) {
    let hi = limit * i / 60
    if (error(hi) > 0) continue
    let lo = limit * (i - 1) / 60
    for (let j = 0; j < 12; j++) {
      const mid = (lo + hi) / 2
      if (error(mid) > 0) lo = mid
      else hi = mid
    }
    return { origin, direction: new Vector3(x, rise(hi), z).normalize().toArray() }
  }
}

export class SoloBrawlBots {
  private readonly bots = new Map<string, Student>()
  private readonly random = seededRandom('campus-rivals')
  private readonly stride = new Vector3()

  constructor(private readonly ctx: GameplayContext, private readonly rules: BlastRules, anchor: Vec3, count: number) {
    for (let i = 0; i < count; i++) {
      const bot = student(i)
      const position = this.spawnNear(anchor, i)
      bot.root.position.set(...position)
      bot.floor = position[1]
      this.bots.set(bot.id, bot)
      ctx.scene.add(bot.root)
    }
  }

  targets() { return [...this.bots.values()].map(bot=>bot.root).filter(root=>root.visible) }
  get roster() { return [...this.bots.values()].map(({ id, name }) => ({ id, name })) }
  position(id: string) { return this.bots.get(id)?.root.position.toArray() }

  private spawnNear([x, y, z]: Vec3, index: number): Vec3 {
    for (let i = 0; i < 80; i++) {
      const a = index * Math.PI / 2 + i * 2.4 + .64
      const distance = 10 + (i % 6) + Math.floor(i / 16) * 6
      const px = x + Math.sin(a) * distance, pz = z + Math.cos(a) * distance
      if (this.rules.zone([px, y, pz], 5)) continue
      if ([...this.bots.values()].some(b => Math.hypot(b.root.position.x - px, b.root.position.z - pz) < 5)) continue
      const ground = this.ctx.physics.raycast([px, y + 3, pz], [0, -1, 0], 9)
      if (!ground || ground.normal[1] < .72 || ground.tag === 'destructible' || ground.tag === 'debris') continue
      if (this.ctx.physics.raycast([px, ground.point[1] + .1, pz], [0, 1, 0], 1.85)) continue
      return [px, ground.point[1] + .024, pz]
    }
    // A player can start while flying over a monument or a loading chunk.
    // Fall back to the open eastern forecourt, never the plinth.
    return [24.5 + index * 2.4, .03, 1.5 - index * 1.35]
  }

  impulse(id: string, impulse: Vec3): void { this.bots.get(id)?.velocity.set(...impulse) }

  /** Apply elimination before settlement can stop the simulation. Living
   * viewers never see opponents in ghost form, even for a single frame. */
  syncLife(players: Record<string, PlayerCombatState>, viewerGhost: boolean): void {
    for (const { id, root, body, board } of this.bots.values()) {
      const ghost = players[id]?.lifeState === 'ghost'
      root.visible = !ghost || viewerGhost
      board.visible = !ghost
      if (root.userData.ghost === ghost) continue
      root.userData.ghost = ghost
      body.traverse(child => {
        if (!(child instanceof Mesh)) return
        child.material.transparent = ghost
        child.material.opacity = ghost ? .48 : 1
        child.material.depthWrite = !ghost
        child.material.color.set(ghost ? 0x9bc8ff : 0xffffff)
      })
    }
  }

  private move(bot: Student, dt: number, speed: number): void {
    const { root: { position: p }, velocity: v } = bot
    const step = Math.min(dt, .12)
    this.stride.set(Math.sin(bot.heading) * speed + v.x, 0, Math.cos(bot.heading) * speed + v.z)
    const length = this.stride.length() * step
    const next = p.clone().addScaledVector(this.stride, step)
    const feet: Vec3 = [p.x, bot.floor, p.z]
    const blocked = length > 0 && (this.rules.crosses(feet, next.toArray(), .45) ||
      this.ctx.physics.raycast([p.x, p.y + .65, p.z], this.stride.normalize().toArray(), length + .38))
    const ground = !blocked && this.ctx.physics.raycast([next.x, bot.floor + .65, next.z], [0, -1, 0], 1.5)
    if (ground && ground.normal[1] > .69 && Math.abs(ground.point[1] - bot.floor) < .53 && ground.tag !== 'debris') {
      bot.floor = ground.point[1] + .023
      p.x = next.x
      p.z = next.z
    } else bot.heading += 1.4
    p.y = Math.max(bot.floor, p.y + v.y * step - 11 * step * step)
    v.y = p.y <= bot.floor ? 0 : v.y - 22 * step
    v.x *= Math.exp(-step * 3.7)
    v.z *= Math.exp(-step * 3.7)
  }

  update(dt: number, driver: BotDriver): void {
    for (const bot of this.bots.values()) {
      const { id, root, board, body, hp, limbs } = bot
      const player = driver.players[id]
      if (!player) continue
      const ghost = player.lifeState === 'ghost', down = player.lifeState === 'downed'
      if (!root.visible) continue
      bot.time += dt
      const p = root.position
      let speed = 0
      if (!down && !ghost) {
        bot.fireIn -= dt
        bot.turnIn -= dt
        bot.rescueIn -= dt
        const opponents = Object.values(driver.players)
          .filter(other => other.peerId !== id && other.lifeState !== 'ghost')
          .flatMap(other => {
            const point = driver.position(other.peerId)
            if (!point) return []
            const dx = point[0] - p.x, dz = point[2] - p.z
            return [{ other, point, distance: Math.hypot(dx, dz), heading: Math.atan2(dx, dz) }]
          }).sort((a, b) => a.distance - b.distance)
        const friend = opponents.find(o => o.other.lifeState === 'downed' && o.other.sosActiveUntil && o.distance < 10)
        const rescue = friend && bot.rescueIn <= 0 && opponents.length >= 2
        const target = rescue ? friend : opponents[0]
        speed = 2.66
        if (target) {
          if (rescue) {
            bot.heading = target.heading
            if (target.distance < 2.6) {
              speed = 0
              driver.rescue(id, target.other.peerId)
            }
          } else {
            if (bot.turnIn <= 0) {
              bot.turnIn = .78 + this.random() * 1.2
              const offset = target.distance > 12 ? .23 : target.distance < 7 ? 2.48 : 1.49
              bot.heading = target.heading + offset * (this.random() > .5 ? 1 : -1)
            }
            if (bot.fireIn <= 0) {
              bot.fireIn = 3.3 + this.random() * 2.32
              const origin: Vec3 = [p.x, p.y + 1.38, p.z]
              const prop = driver.targets().find(at => Math.hypot(at[0] - p.x, at[2] - p.z) < 12)
              const mark = prop && (target.distance > 13 || this.random() < .22) ? prop : target.point
              const aim = aimGrenade(origin, [mark[0] + this.random() * 3 - 1.5, mark[1], mark[2] + this.random() * 3 - 1.5])
              if (aim) {
                bot.windup = .38
                driver.throwBomb(id, aim)
              }
            }
          }
          root.rotation.y = bot.windup > 0 || rescue ? target.heading : bot.heading
        } else bot.heading += dt * TAU * .12
      }
      if (!ghost && !root.userData.rooted) this.move(bot, dt, speed)
      bot.windup = Math.max(0, bot.windup - dt)
      body.rotation.x = down ? -1.21 : 0
      body.position.y = ghost ? .58 + .14 * Math.sin(bot.time * 2) : down ? .17 : .031 * Math.abs(Math.sin(bot.time * 9))
      board.position.y = down ? .98 : ghost ? 2.93 : 2.18
      board.quaternion.copy(root.quaternion).invert().multiply(this.ctx.camera.quaternion)
      hp.scale.x = down ? player.downedTimeLeft / 20 : player.hp / 100
      hp.position.x = (hp.scale.x - 1) * .48
      hp.material.color.set(down ? 0xff264f : 0x62ffad)
      for (const { sign, foot, sleeve } of limbs) {
        const stride = Math.sin(bot.time * 9) * speed * .16 * sign
        foot.rotation.x = down ? -.35 : stride
        sleeve.rotation.x = bot.windup > 0 && sign > 0 ? -bot.windup * 6 : -stride
      }
    }
  }

  dispose(): void {
    for (const { root } of this.bots.values()) disposeTree(root)
    this.bots.clear()
  }
}
