import {
  BoxGeometry, CircleGeometry, Color, ConeGeometry, Float32BufferAttribute, FrontSide, Group,
  IcosahedronGeometry, InstancedMesh, Mesh, MeshLambertMaterial, Object3D, PlaneGeometry, Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { BlastRules } from './BlastRules'
import type { IEventBus } from '../types/events'
import { worldLabel } from './WorldLabel'
import { CameraRig } from '../avatar/CameraRig'
import type { DemolitionEvent, GameplayContext } from '../types/gameplay'
import type { DebrisSpawnConfig } from '../types/physics'
import type { DestructibleTargetSpec, Vec3 } from '../types/world'
import { prefracture } from './Architecture'
import type { Fragment } from './Architecture'
import { Effects, ink } from './Effects'
import { seededRandom, TAU } from './geometry'

// Rapier checks the core monuments on every physics step. It syncs after the
// gameplay update, so enforce the additional mesh footprints before rendering.
class SafeShard extends Mesh {
  private previous?: Vec3
  private radius = 0
  private blocked = false

  constructor(geometry: RoundedBoxGeometry, material: MeshLambertMaterial, private readonly rules: BlastRules) {
    super(geometry, material)
  }

  release(part: Fragment): void {
    this.previous = [...part.position]
    this.radius = Math.hypot(...part.size) / 2
    this.blocked = false
  }

  override updateMatrixWorld(force?: boolean): void {
    if (this.visible && this.previous) {
      const next = this.position.toArray()
      this.blocked ||= this.rules.crosses(this.previous, next, this.radius)
      if (this.blocked) this.visible = false
      else this.previous = next
    }
    super.updateMatrixWorld(force)
  }
}

interface Slot {
  mesh: SafeShard
  part: Fragment
  age: number
}

/**
 * Rapier owns poses. Keep append-only handles until physics.clearDebris(), even
 * after a piece has expired. Restoring the campus reuses its pre-cut pieces.
 */
export class DebrisPool {
  readonly meshes: Mesh[] = []
  private readonly active: Slot[] = []
  private readonly pieces = new Map<string, Slot[]>()
  private readonly materials = new Map<number, MeshLambertMaterial>()
  private readonly geometry = new RoundedBoxGeometry(1, 1, 1, 1, .062)
  private readonly root = new Group()

  constructor(private readonly ctx: GameplayContext, specs: DestructibleTargetSpec[],
    private readonly rules = new BlastRules(ctx.world.getLandmarks())) {
    this.root.name = 'architectural-debris'
    ctx.scene.add(this.root)
    for (const spec of specs) {
      const pieces = prefracture(spec).filter(part => !rules.zone(part.position, Math.hypot(...part.size) / 2)).map(part => {
        let material = this.materials.get(part.color)
        if (!material) {
          material = new MeshLambertMaterial({ color: part.color })
          this.materials.set(part.color, material)
        }
        const mesh = new SafeShard(this.geometry, material, rules)
        mesh.name = spec.id + '-' + part.kind
        mesh.receiveShadow = true
        return { mesh, part, age: 0 }
      })
      this.pieces.set(spec.id, pieces)
    }
  }

  spawn(targetId: string, event: DemolitionEvent): void {
    if (this.rules.impact(event.origin, event.weapon, event.radius)) return
    const pieces = this.pieces.get(targetId)
    if (!pieces?.length) return
    const blast = new Vector3(...event.origin)
    const force = event.weapon === 'shock-grenade' ? 1.8 : 1
    const configs: DebrisSpawnConfig[] = pieces.map(slot => {
      const { part, mesh } = slot
      mesh.release(part)
      mesh.position.set(...part.position)
      mesh.quaternion.identity()
      mesh.scale.set(...part.size)
      mesh.visible = true
      this.root.add(mesh)
      this.meshes.push(mesh)
      slot.age = 0
      this.active.push(slot)

      const radial = mesh.position.clone().sub(blast)
      const distance = radial.length()
      radial.y *= .32
      radial.normalize().multiplyScalar(force * (3.3 + 4.6 * Math.max(0, 1 - distance / event.radius)))
      radial.y = Math.max(0, radial.y) + force * (3.8 + Math.abs(part.spin[0]) * .33)
      return {
        position: [...part.position], size: [...part.size], impulse: radial.toArray(),
        angularVelocity: [...part.spin], color: part.color, lifetime: part.lifetime,
      }
    })
    this.ctx.physics.spawnDebris(configs)
  }

  update(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const slot = this.active[i]
      slot.age += dt
      const left = slot.part.lifetime - slot.age
      if (left < .8) slot.mesh.scale.set(...slot.part.size).multiplyScalar(Math.max(0, left / .8))
      if (left <= 0) {
        slot.mesh.visible = false
        slot.mesh.removeFromParent()
        this.active.splice(i, 1)
      }
    }
  }

  clear(): void {
    this.ctx.physics.clearDebris()
    this.root.clear()
    this.active.length = 0
    this.meshes.length = 0
  }

  dispose(): void {
    this.clear()
    this.root.removeFromParent()
    for (const material of this.materials.values()) material.dispose()
    this.geometry.dispose()
    this.pieces.clear()
    this.materials.clear()
  }
}

/** Long wedges catch the leading edge of the flash in a single draw. */
function flare(id: string) {
  const random = seededRandom(id)
  const rays = new InstancedMesh(new ConeGeometry(1, 1, 5), ink(0xffffff), 21)
  const wedge = new Object3D()
  const up = new Vector3(0, 1, 0)
  const color = new Color()
  for (let i = 0; i < rays.count; i++) {
    const angle = TAU * i / rays.count
    const dir = new Vector3(Math.sin(angle), random() * 1.93 - .38, Math.cos(angle)).normalize()
    const length = .68 + random() * .77
    wedge.position.copy(dir).multiplyScalar(.59 + length * .5)
    wedge.quaternion.setFromUnitVectors(up, dir)
    wedge.scale.set(.16, length, .16)
    wedge.updateMatrix()
    rays.setMatrixAt(i, wedge.matrix)
    rays.setColorAt(i, color.set(i % 3 ? 0xffbb35 : 0xfff8bb))
  }
  return rays
}

function smokeGeometry() {
  const shape = new IcosahedronGeometry(1, 1)
  const points = shape.getAttribute('position')
  const colors = new Float32BufferAttribute(new Float32Array(points.count * 3), 3)
  const shade = new Color()
  for (let i = 0; i < points.count; i += 3) {
    const y = (points.getY(i) + points.getY(i + 1) + points.getY(i + 2)) / 3
    shade.set(y > .52 ? 0xffebbb : y > -.29 ? 0xd7baaa : 0x84788a)
    for (let j = i; j < i + 3; j++) colors.setXYZ(j, shade.r, shade.g, shade.b)
  }
  shape.setAttribute('color', colors)
  return shape
}

export class ExplosionVfx extends Effects {
  private readonly kick = new Vector3()
  private energy = 0
  private elapsed = 0
  private offset = false
  private readonly reducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  constructor(
    private readonly context: GameplayContext, private readonly bus?: IEventBus,
    private readonly rules = new BlastRules(context.world.getLandmarks()),
  ) {
    super(context.scene, 'demolition-effects')
  }

  spawn(event: DemolitionEvent, chain = false): void {
    const { origin, radius, weapon } = event
    if (this.rules.impact(origin, weapon, radius)) return
    const shock = weapon === 'shock-grenade'
    const camera = this.context.camera
    this.kick.set(...origin).sub(camera.position)
    const distance = this.kick.length()
    const intensity = Math.min(1, radius * 1.7 / (distance + 1))
    this.kick.applyQuaternion(camera.quaternion.clone().invert()).normalize()
    if (!this.reducedMotion) {
      this.energy = Math.min(1, this.energy + intensity)
      this.bus?.emit('camera:shake', { intensity })
      if (distance < radius * 5 && !this.rules.zone(camera.position.toArray())) this.screenFlash(intensity)
    }
    this.context.sound.play(chain ? 'chain-blast' : 'explosion', origin)
    const flash = new Group()
    flash.name = 'cel-flash'
    flash.position.set(...origin)
    const outer = new Mesh(new IcosahedronGeometry(1, 1), ink(0xff782a))
    const core = new Mesh(new IcosahedronGeometry(.83, 1), ink(0xfff9b0))
    core.position.y = .105
    core.renderOrder = 1
    const rays = flare(event.id)
    flash.add(outer, core, rays)
    this.animate(flash, .32, t => {
      flash.scale.setScalar(radius * .40 * (.14 + 1 - (1 - t) ** 4))
      outer.material.opacity = .92 * (1 - t * t)
      core.material.opacity = Math.max(0, 1 - t * 1.38)
      rays.material.opacity = Math.max(0, 1 - t * t * 1.72)
    })
    this.ring(origin, radius, shock ? 0x49fff4 : 0xffbc46, .51)
    this.ring([origin[0], origin[1] + .19, origin[2]], radius * .78, shock ? 0xcefaff : 0xffef9d, .61)
    // Longest spark travels 1.42 × size, with up to .06 × size of geometry.
    this.burst(origin, 'sparks', radius * .66)
    this.smoke(event)
    this.scorch(event)
    this.rubble(event)
  }

  private screenFlash(intensity: number): void {
    const flash = new Mesh(new PlaneGeometry(1, 1), ink(0xffdfaa))
    flash.name = 'impact-flash'
    flash.frustumCulled = false
    flash.renderOrder = 90
    flash.material.depthTest = false
    flash.material.fog = false
    this.animate(flash, .135, t => {
      const { camera } = this.context
      const distance = camera.near * 1.4
      const height = 2.2 * distance * Math.tan(camera.getEffectiveFOV() * Math.PI / 360)
      flash.position.copy(camera.position)
      flash.quaternion.copy(camera.quaternion)
      flash.translateZ(-distance)
      flash.scale.set(height * camera.aspect, height, 1)
      flash.material.opacity = .32 * intensity * (1 - t) ** 2
    })
  }

  number(at: Vec3, damage: number, combo = 0): void {
    if (this.rules.zone(at, 1.5)) return
    const text = combo > 1 ? '−' + damage + '  ×' + combo : '−' + damage
    const label = worldLabel(text, combo > 1 ? 'combo' : 'damage')
    this.animate(label, 1.15, t => {
      label.position.set(at[0], at[1] + 1.1 + 1.9 * t * (2 - t), at[2])
      label.quaternion.copy(this.context.camera.quaternion)
      const width = Math.max(1.85, Math.min(4, label.position.distanceTo(this.context.camera.position) * .19))
      label.scale.setScalar(width * (.92 + .31 * Math.sin(Math.min(1, 4 * t) * Math.PI)))
      label.material.opacity = Math.min(1, 4 * (1 - t))
    })
  }

  /** Quick, bounded spray for every impact. Permanent breaches additionally
   * release Rapier fragments, while nonlethal hits shed masonry on contact. */
  rubble(event: DemolitionEvent, target?: DestructibleTargetSpec): void {
    const { origin, radius } = event
    if (this.rules.impact(origin, event.weapon, radius)) return
    const random = seededRandom(event.id + (target?.id ?? 'ground'))
    const count = target ? Math.max(24, Math.min(42, target.shardCount)) : 18
    const group = new Group()
    group.name = target ? 'wall-shatter' : 'ground-rubble'
    group.position.set(...origin)
    const pieces = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), count)
    const dust = new InstancedMesh(new IcosahedronGeometry(1), ink(0xe4cab0, .46), count)
    pieces.name = 'tumbling-shards'
    dust.name = 'dust-trails'
    pieces.frustumCulled = dust.frustumCulled = false
    group.add(pieces, dust)
    const color = new Color()
    const palette = [target?.colorHex ?? '#947168', '#b7aaa0', '#5f5660', target ? '#9d5135' : '#b48c69']
    const body = new Object3D()
    const shards = Array.from({ length: count }, (_, i) => {
      const a = TAU * i / count + random() * .31
      pieces.setColorAt(i, color.set(palette[i % 4]))
      return {
        x: Math.cos(a), z: Math.sin(a), spin: 4 + random() * 14, speed: .3 + random() * .52,
        scale: (target ? .23 : .12) * (.67 + random()), vy: 3.5 + 6.4 * random(),
      }
    })
    this.animate(group, 1.58, t => {
      for (const [i, p] of shards.entries()) {
        for (let trail = 0; trail <= 1; trail++) {
          const u = Math.max(0, t - trail * .064)
          const age = u * 1.58
          const distance = radius * p.speed * u * (2 - u)
          const y = p.vy * age - 8 * age * age
          const height = y < 0 ? Math.max(0, -y * .12 - y ** 2 * .03) : y
          body.position.set(distance * p.x, height + .08, distance * p.z)
          body.rotation.set(age * p.spin, i * .47 + age * 12, age * 7)
          const size = p.scale * Math.min(1, (1 - t) * 3.8)
          if (trail) body.scale.setScalar(size * (1.08 + t * 2))
          else body.scale.set(size * (i % 4 === 3 ? 2.15 : 1), size * .49, size * (i % 4 === 3 ? .34 : .87))
          // Keep the entire dust sprite within the validated horizontal disc.
          const extent = trail ? body.scale.x : body.scale.length() * .5
          if (distance + extent > radius) body.scale.multiplyScalar(Math.max(0, radius - distance) / extent)
          body.updateMatrix()
          const layer = trail ? dust : pieces
          layer.setMatrixAt(i, body.matrix)
        }
      }
      dust.material.opacity = .49 * (1 - t) ** 2
      pieces.instanceMatrix.needsUpdate = dust.instanceMatrix.needsUpdate = true
    })
  }

  private smoke({ origin, radius, id }: DemolitionEvent): void {
    const random = seededRandom(id)
    const material = ink(0xffffff)
    material.vertexColors = true
    material.side = FrontSide
    const clouds = new InstancedMesh(smokeGeometry(), material, 13)
    clouds.name = 'rising-smoke'
    clouds.frustumCulled = false
    clouds.position.set(...origin)
    const puff = new Object3D()
    const speeds = Array.from({ length: clouds.count }, () => .43 + random() * .85)
    this.animate(clouds, 1.46, t => {
      for (let i = 0; i < clouds.count; i++) {
        const angle = i * TAU / clouds.count
        const drift = radius * (.06 + .52 * t * (2 - t)) * (i % 3 ? .86 : .32)
        puff.position.set(drift * Math.sin(angle), t * radius * speeds[i] * .95, drift * Math.cos(angle))
        puff.scale.setScalar(radius * (.075 + .073 * speeds[i]) * (.42 + t * (2 - t)))
        puff.rotation.y = angle + t * speeds[i]
        puff.updateMatrix()
        clouds.setMatrixAt(i, puff.matrix)
      }
      clouds.instanceMatrix.needsUpdate = true
      clouds.material.color.setRGB(1 - t * .35, .84 + t * .16, .76 + t * .24)
      clouds.material.opacity = Math.min(1, t * 5) * (1 - t * t) * .89
    })
  }

  private scorch({ origin, radius, id }: DemolitionEvent): void {
    const [x, y, z] = origin
    const below = this.context.physics.raycast([x, y + .12, z], [0, -1, 0], 32)
    if (!below && y > radius + 1) return
    const ground: Vec3 = below?.point ?? [x, 0, z]
    if (this.rules.zone(ground, radius * .41 + .02)) return
    const random = seededRandom(id)
    const shape = new CircleGeometry(radius * .41, 38)
    const positions = shape.getAttribute('position')
    for (let i = 1; i < positions.count; i++) {
      const jitter = .72 + .28 * random()
      positions.setXY(i, positions.getX(i) * jitter, positions.getY(i) * jitter)
    }
    const mark = new Mesh(shape, ink(0x402c39))
    mark.name = 'scorch'
    const normal = new Vector3(...(below?.normal ?? [0, 1, 0])).normalize()
    mark.position.set(...ground).addScaledVector(normal, .017)
    mark.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), normal)
    mark.material.polygonOffset = true
    mark.material.polygonOffsetFactor = -1
    this.animate(mark, 22, t => { mark.material.opacity = .53 * (1 - t) ** 2 })
  }

  restore(at: Vec3): void {
    if (this.rules.zone(at, 3.8)) return
    this.burst(at, 'stars', 2.2)
    this.ring(at, 3.8, 0x79ffdc, .81)
  }

  override update(dt: number): void {
    super.update(dt)
    this.elapsed += dt
    this.energy = Math.max(0, this.energy - dt * 2.75)
    // Controls own camera position and orientation. Offset only the lens centre.
    if (this.energy === 0 && !this.offset) return
    const { camera } = this.context
    this.offset = this.energy > 0
    const strength = this.energy ** 2 * .028
    CameraRig.setLensOffset(camera,
      (Math.sin(this.elapsed * 97) - this.kick.x * 1.3) * strength,
      (Math.cos(this.elapsed * 74) - this.kick.y - .42) * strength)
  }

  override clear(): void {
    super.clear()
    this.energy = 0
    if (this.offset) CameraRig.setLensOffset(this.context.camera)
    this.offset = false
  }

}
