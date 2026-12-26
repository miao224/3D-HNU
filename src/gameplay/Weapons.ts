import {
  BoxGeometry, Color, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, InstancedMesh,
  Mesh, MeshBasicMaterial, Object3D, SphereGeometry, TorusGeometry, Vector3,
} from 'three'
import type { IEventBus } from '../types/events'
import type { GameplayAction, GameplayContext, WeaponId } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import { playCue } from '../audio/cues'
import { defaultRules, protectionNotice, type BlastRules } from './BlastRules'
import { traceTrajectory, positionAt, releaseOffset, releaseWeight, type Trajectory } from './TrajectoryPreview'
import { ink } from './Effects'
import { disposeTree, Model } from './geometry'

type Fire = Extract<GameplayAction, { type: 'fire' }>
type Detonator = (origin: Vec3, weapon: WeaponId, actorId: string) => void

interface Pack {
  root: Group
  light: Mesh<SphereGeometry, MeshBasicMaterial>
  actorId: string
  origin: Vec3
  beepAt: number
  detonateAt: number
}

interface Projectile {
  actorId: string
  weapon: WeaponId
  root: Group
  body: Group
  trail?: InstancedMesh
  offset: Vector3
  path: Trajectory
  pack?: ReturnType<typeof buildPack>
  detonateAt?: number
  age: number
}

const up = new Vector3(0, 1, 0)
const spark = new Object3D()

function buildPack() {
  const root = new Group()
  root.name = 'remote-c4'
  const model = new Model()
  model.box(0x273646, [0, 0, .049], [.37, .234, .086])
  for (const x of [-.117, 0, .117]) {
    model.box(0x729478, [x, 0, .101], [.105, .204, .053])
    model.box(0xf7bd4f, [x, -.054, .129], [.103, .028, .008])
  }
  model.box(0x222738, [0, .041, .147], [.185, .096, .043])
  model.box(0x62fff3, [-.026, .04, .17], [.085, .026, .005])
  root.add(model.build('trigger'))
  const light = new Mesh(new SphereGeometry(.037, 10, 6), ink(0xff4052))
  light.position.set(.05, .04, .179)
  light.add(new Mesh(new SphereGeometry(.082, 10, 6), ink(0xff2029, .22)))
  root.add(light)
  return { root, light }
}

function rocket(body: Group): InstancedMesh {
  const model = new Model()
  model.add(new CylinderGeometry(.108, .108, .59, 10), 0xe13647, [0, 0, 0])
  model.add(new ConeGeometry(.176, .27, 10), 0xffba4a, [0, .4, 0])
  for (const y of [-.22, .15, .254]) model.add(new CylinderGeometry(.115, .115, .051, 10), 0xffdb75, [0, y, 0])
  body.add(model.build('paper-rocket'))
  const core = new Mesh(new SphereGeometry(.127, 10, 8), ink(0xfffca9))
  core.position.y = -.36
  body.add(core)
  const flame = new Mesh(new ConeGeometry(.144, 1.05, 10), ink(0xff843e, .87))
  flame.rotation.x = Math.PI
  flame.position.y = -.83
  body.add(flame)
  const sparks = new InstancedMesh(new IcosahedronGeometry(.044), ink(0xffffff), 12)
  sparks.frustumCulled = false
  const color = new Color()
  for (let i = 0; i < sparks.count; i++) sparks.setColorAt(i, color.set(i % 2 ? 0xfff586 : 0xffb049))
  body.add(sparks)
  for (let i = 0; i < 2; i++) {
    const ribbon = new Mesh(new BoxGeometry(.056, 2.74, .022), ink(i ? 0xff4770 : 0xffdb6d, .82))
    ribbon.position.set(i ? .12 : -.12, -1.63, 0)
    ribbon.rotation.z = i ? .074 : -.074
    body.add(ribbon)
  }
  return sparks
}

function orb(body: Group): void {
  body.add(new Mesh(new IcosahedronGeometry(.15, 1), ink(0x65fff5)))
  body.add(new Mesh(new IcosahedronGeometry(.22, 1), ink(0x3973ff, .29)))
  for (const sign of [-1, 1]) {
    const band = new Mesh(new TorusGeometry(.19, .021, 6, 16), ink(sign > 0 ? 0xf1ffff : 0x5576c5))
    band.rotation.x = sign * .68
    body.add(band)
  }
}

export class Weapons {
  private readonly root = new Group()
  private readonly packs = new Set<Pack>()
  private readonly shots = new Set<Projectile>()
  private readonly cooldown = new Map<string, number>()
  private time = 0

  constructor(
    private readonly ctx: GameplayContext,
    private readonly bus: IEventBus,
    private readonly explode: Detonator,
    private readonly rules: BlastRules = defaultRules,
  ) {
    this.root.name = 'campus-weapons'
    ctx.scene.add(this.root)
  }

  get busy(): boolean { return this.packs.size + this.shots.size > 0 }

  fire({ origin, direction, weapon }: Fire, actorId: string): void {
    const aim = new Vector3(...direction)
    if (!origin.every(Number.isFinite) || !direction.every(Number.isFinite) || aim.lengthSq() < .00001) return
    if (!['c4', 'shock-grenade', 'firework-rpg'].includes(weapon) || this.shots.size >= 32) return
    const c4 = weapon === 'c4'
    if (!c4 && (this.cooldown.get(actorId) ?? 0) > this.time) return
    if (c4) {
      const count = [...this.packs, ...this.shots].filter(p => p.actorId === actorId && (!('weapon' in p) || p.weapon === 'c4')).length
      if (count >= 6) {
        this.hint(actorId, '最多携带 6 枚炸药，用副动作连环引爆')
        return
      }
    }
    const path = traceTrajectory(this.ctx.physics, { origin, direction }, weapon, this.rules)
    if (path.protectedId) {
      this.hint(actorId, protectionNotice(path.protectedId))
      return
    }
    if (c4 && !path.hit) {
      this.hint(actorId, '请瞄准弧线范围内的墙面或地面')
      return
    }
    aim.normalize()
    const grenade = weapon === 'shock-grenade'
    if (!c4) this.cooldown.set(actorId, this.time + (grenade ? .84 : .42))
    const root = new Group()
    root.name = weapon
    root.position.set(...origin)
    const body = new Group()
    root.add(body)
    let trail: InstancedMesh | undefined
    const pack = c4 ? buildPack() : undefined
    if (pack) body.add(pack.root)
    else if (grenade) orb(body)
    else {
      trail = rocket(body)
      root.quaternion.setFromUnitVectors(up, aim)
    }
    this.root.add(root)
    playCue(this.ctx.sound, trail ? 'rpg-fire' : 'grenade-throw', origin)
    const offset = new Vector3()
    if (actorId === this.ctx.network.getSession().localId) {
      releaseOffset(this.ctx, offset).applyQuaternion(root.quaternion.clone().invert())
    }
    body.visible = false
    this.shots.add({ root, body, trail, offset, weapon, path, pack, actorId, age: 0 })
  }

  private land(shot: Projectile): void {
    const { actorId, weapon, path, pack } = shot
    const origin = path.impact
    if (this.rules.impact(origin, weapon)) return
    if (!pack) {
      this.explode(origin, weapon, actorId)
      return
    }
    const { root, light } = pack
    root.position.set(...origin)
    root.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...path.normal).normalize())
    this.root.add(root)
    const detonateAt = shot.detonateAt ?? Infinity
    this.packs.add({ actorId, origin, root, light, beepAt: this.time + .75, detonateAt })
    playCue(this.ctx.sound, 'c4-place', origin)
    if (shot.detonateAt === undefined) this.hint(actorId, '炸药已吸附 · 副动作或 R 引爆')
    this.tickPacks()
  }

  private hint(actorId: string, text: string): void {
    if (actorId === this.ctx.network.getSession().localId) this.bus.emit('ui:toast', { text, level: 'info', durationMs: 1800 })
  }

  detonate(actorId: string): void {
    let at = this.time
    for (const pack of this.packs) {
      if (pack.actorId !== actorId || pack.detonateAt !== Infinity) continue
      pack.detonateAt = at
      at += .12
    }
    for (const shot of this.shots) {
      if (shot.actorId !== actorId || !shot.pack || shot.detonateAt !== undefined) continue
      shot.detonateAt = Math.max(at, this.time + shot.path.duration - shot.age)
      at = shot.detonateAt + .12
    }
    this.tickPacks()
  }

  private tickPacks(): void {
    for (const pack of this.packs) {
      if (pack.detonateAt <= this.time + 1e-8) {
        this.packs.delete(pack)
        disposeTree(pack.root)
        this.explode(pack.origin, 'c4', pack.actorId)
        continue
      }
      const remaining = pack.beepAt - this.time
      pack.light.scale.setScalar(remaining < .145 ? 1.9 : .75)
      if (remaining <= 0) {
        this.ctx.sound.play('c4-tick', pack.origin)
        pack.beepAt = this.time + 1.42
      }
    }
  }

  update(dt: number): void {
    this.time += dt
    this.tickPacks()
    for (const shot of this.shots) {
      const { root, path } = shot
      shot.age += dt
      if (shot.age + 1e-8 >= path.duration) {
        this.shots.delete(shot)
        this.land(shot)
        disposeTree(root)
        continue
      }
      root.position.set(...positionAt(path, shot.age))
      const { body, trail } = shot
      // Keep the ribbons in front of the first-person near plane. Offset just
      // the visual release from the hand, never the authoritative shot ray.
      body.visible = true
      body.position.copy(shot.offset).multiplyScalar(releaseWeight(path, shot.age))
      const distance = this.ctx.camera.position.distanceTo(root.position)
      if (trail) {
        body.scale.setScalar(Math.min(1, distance * .19, shot.age * 10))
        body.rotation.y = shot.age * 11
        for (let i = 0; i < trail.count; i++) {
          const t = (shot.age * 3.6 + i / trail.count) % 1
          spark.position.set(Math.sin(11 * i) * t * .36, -t * 3.4 - .45, Math.cos(i * 7) * t * .36)
          spark.scale.y = i % 3 === 0 ? 5 : 1.1
          spark.updateMatrix()
          trail.setMatrixAt(i, spark.matrix)
        }
        trail.instanceMatrix.needsUpdate = true
      } else {
        body.rotation.set(shot.age * 5, shot.age * 9, 0)
        body.scale.setScalar(Math.min(1, distance * .54) * (1 + .09 * Math.sin(shot.age * 26)))
      }
    }
  }

  removeActor(id: string): void {
    this.cooldown.delete(id)
    for (const pack of this.packs) {
      if (pack.actorId !== id) continue
      disposeTree(pack.root)
      this.packs.delete(pack)
    }
    for (const shot of this.shots) {
      if (shot.actorId !== id) continue
      disposeTree(shot.root)
      this.shots.delete(shot)
    }
  }

  clear(): void {
    for (const pack of this.packs) disposeTree(pack.root)
    for (const shot of this.shots) disposeTree(shot.root)
    this.packs.clear()
    this.shots.clear()
    this.cooldown.clear()
  }

  dispose(): void {
    this.clear()
    this.root.removeFromParent()
  }
}
