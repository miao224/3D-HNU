import {
  BoxGeometry, CircleGeometry, Color, ConeGeometry, Float32BufferAttribute, FrontSide, Group,
  IcosahedronGeometry, InstancedMesh, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D,
  PlaneGeometry, Quaternion, Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { BlastRules } from './BlastRules'
import type { IEventBus } from '../types/events'
import { disposeWorldLabel, worldLabel } from './WorldLabel'
import { CameraRig } from '../avatar/CameraRig'
import type { DemolitionEvent, GameplayContext } from '../types/gameplay'
import type { DebrisSpawnConfig } from '../types/physics'
import type { DestructibleTargetSpec, Vec3 } from '../types/world'
import { prefracture } from './Architecture'
import type { Fragment } from './Architecture'
import { Effects, ink, markShared } from './Effects'
import { seededRandom, TAU } from './geometry'

export const DESKTOP_DEBRIS_CAP = 64
export const MOBILE_DEBRIS_CAP = 36
export const MAX_ACTIVE_EXPLOSION_VFX = 24
export const MAX_SCORCH_DECALS = 48

function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches)
    || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
}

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

interface ActiveDebris {
  mesh: SafeShard
  part: Fragment
  age: number
}

/** Rapier writes its slot transforms after gameplay.update, before the
 * scene matrix pass. Batch there so contacts and visuals share one frame. */
class DebrisBatch extends InstancedMesh<RoundedBoxGeometry, MeshLambertMaterial> {
  constructor(geometry: RoundedBoxGeometry, capacity: number, private readonly slots: ActiveDebris[]) {
    super(geometry, new MeshLambertMaterial(), capacity)
    this.name = 'architectural-debris'
    this.frustumCulled = false
    this.receiveShadow = true
    this.count = 0
  }

  override updateMatrixWorld(force?: boolean) {
    this.count = 0
    for (const { mesh, part } of this.slots) {
      mesh.updateMatrixWorld(force)
      if (!mesh.visible) continue
      this.setMatrixAt(this.count, mesh.matrixWorld)
      this.setColorAt(this.count++, this.material.color.set(part.color))
    }
    this.material.color.set(0xffffff)
    this.instanceMatrix.needsUpdate = true
    if (this.instanceColor) this.instanceColor.needsUpdate = true
    super.updateMatrixWorld(force)
  }
}

/**
 * Strictly bounded visual debris pool (max 64 desktop / 36 mobile).
 * Reuses SafeShard meshes and resets Rapier's slot table cleanly before overflow
 * so long multiplayer brawls without manual restore never grow unbounded.
 */
export class DebrisPool {
  readonly meshes: Mesh[] = []
  readonly capacity: number
  private readonly pool: SafeShard[] = []
  private readonly active: ActiveDebris[] = []
  private readonly fragments = new Map<string, Fragment[]>()
  private readonly materials = new Map<number, MeshLambertMaterial>()
  private readonly geometry = new RoundedBoxGeometry(1, 1, 1, 1, .062)
  private readonly batch: DebrisBatch

  constructor(
    private readonly ctx: GameplayContext,
    specs: DestructibleTargetSpec[],
    private readonly rules = new BlastRules(ctx.world.getLandmarks()),
    maxMeshes = isMobileViewport() ? MOBILE_DEBRIS_CAP : DESKTOP_DEBRIS_CAP,
  ) {
    this.capacity = Math.max(1, maxMeshes)
    this.batch = new DebrisBatch(this.geometry, this.capacity, this.active)
    ctx.scene.add(this.batch)
    for (const spec of specs) {
      const parts = prefracture(spec).filter(part => !rules.zone(part.position, Math.hypot(...part.size) / 2))
      for (const part of parts) this.materialFor(part.color)
      this.fragments.set(spec.id, parts)
    }
  }

  get allocatedCount(): number { return this.pool.length }

  private materialFor(color: number): MeshLambertMaterial {
    let material = this.materials.get(color)
    if (!material) {
      material = new MeshLambertMaterial({ color })
      this.materials.set(color, material)
    }
    return material
  }

  private acquireShard(index: number, color: number): SafeShard {
    const material = this.materialFor(color)
    let mesh = this.pool[index]
    if (!mesh) {
      mesh = new SafeShard(this.geometry, material, this.rules)
      mesh.receiveShadow = true
      this.pool[index] = mesh
    } else {
      mesh.material = material
    }
    return mesh
  }

  spawn(targetId: string, event: DemolitionEvent): void {
    if (this.rules.impact(event.origin, event.weapon, event.radius)) return
    const rawParts = this.fragments.get(targetId)
    if (!rawParts?.length) return
    const parts = rawParts.length > this.capacity ? rawParts.slice(0, this.capacity) : rawParts
    // Keep visual slots 1:1 with Rapier's monotonic slot counter without ever
    // letting meshes[] exceed capacity during long no-restore multiplayer brawls.
    if (this.meshes.length + parts.length > this.capacity) this.clear()

    const blast = new Vector3(...event.origin)
    const force = event.weapon === 'shock-grenade' ? 1.8 : 1
    const baseIndex = this.meshes.length
    const configs: DebrisSpawnConfig[] = parts.map((part, i) => {
      const mesh = this.acquireShard(baseIndex + i, part.color)
      mesh.name = targetId + '-' + part.kind
      mesh.release(part)
      mesh.position.set(...part.position)
      mesh.quaternion.identity()
      mesh.scale.set(...part.size)
      mesh.visible = true
      this.meshes.push(mesh)
      this.active.push({ mesh, part, age: 0 })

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
    for (const mesh of this.pool) {
      mesh.visible = false
      mesh.removeFromParent()
    }
    this.batch.count = 0
    this.active.length = 0
    this.meshes.length = 0
  }

  dispose(): void {
    this.clear()
    this.batch.removeFromParent()
    this.batch.material.dispose()
    this.batch.dispose()
    for (const material of this.materials.values()) material.dispose()
    this.geometry.dispose()
    this.fragments.clear()
    this.pool.length = 0
    this.materials.clear()
  }
}

/** Long wedges catch the leading edge of the flash in a single draw. */
function flare(id: string, sharedCone: ConeGeometry) {
  const random = seededRandom(id)
  const rays = new InstancedMesh(sharedCone, ink(0xffffff), 21)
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
  return markShared(shape)
}

function scorchGeometry() {
  const random = seededRandom('shared-scorch-rim')
  const shape = new CircleGeometry(1, 32)
  const positions = shape.getAttribute('position')
  for (let i = 1; i < positions.count; i++) {
    const jitter = .74 + .26 * random()
    positions.setXY(i, positions.getX(i) * jitter, positions.getY(i) * jitter)
  }
  return markShared(shape)
}

interface ScorchSlot {
  mesh: Mesh<CircleGeometry, MeshBasicMaterial>
  active: boolean
  age: number
  claimSeq: number
}

const SCORCH_LIFETIME = 22
const zAxis = new Vector3(0, 0, 1)

export class ExplosionVfx extends Effects {
  private readonly sharedIcosahedron = markShared(new IcosahedronGeometry(1, 1))
  private readonly sharedCone = markShared(new ConeGeometry(1, 1, 5))
  private readonly sharedPlane = markShared(new PlaneGeometry(1, 1))
  private readonly sharedCube = markShared(new BoxGeometry(1, 1, 1))
  private readonly sharedSmoke = smokeGeometry()
  private readonly sharedScorch = scorchGeometry()

  private readonly scorches: ScorchSlot[] = []
  private scorchSeq = 0

  private readonly kick = new Vector3()
  private energy = 0
  private elapsed = 0
  private offset = false
  private readonly reducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  constructor(
    private readonly context: GameplayContext,
    private readonly bus?: IEventBus,
    private readonly rules = new BlastRules(context.world.getLandmarks()),
  ) {
    super(context.scene, 'demolition-effects', MAX_ACTIVE_EXPLOSION_VFX)
  }

  get activeScorchCount(): number { return this.scorches.reduce((n, s) => n + (s.active ? 1 : 0), 0) }
  get totalScorchSlots(): number { return this.scorches.length }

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

    // Compose the explosion's sub-effects under a single bounded VFX slot so
    // up to MAX_ACTIVE_EXPLOSION_VFX (24) concurrent explosions animate cleanly.
    const bundle = new Group()
    bundle.name = 'explosion-bundle'
    bundle.position.set(...origin)

    // 1. Cel-shaded impact flash + starburst rays
    const flash = new Group()
    flash.name = 'cel-flash'
    const outer = new Mesh(this.sharedIcosahedron, ink(0xff782a))
    const core = new Mesh(this.sharedIcosahedron, ink(0xfff9b0))
    core.scale.setScalar(.83)
    core.position.y = .105
    core.renderOrder = 1
    const rays = flare(event.id, this.sharedCone)
    flash.add(outer, core, rays)
    bundle.add(flash)

    // 2. Dual shockwave rings
    const ring1 = new Mesh(this.sharedRing, ink(shock ? 0x49fff4 : 0xffbc46))
    ring1.name = 'shockwave'
    ring1.rotation.x = -Math.PI / 2
    const ring2 = new Mesh(this.sharedRing, ink(shock ? 0xcefaff : 0xffef9d))
    ring2.name = 'shockwave'
    ring2.position.y = .19
    ring2.rotation.x = -Math.PI / 2
    bundle.add(ring1, ring2)

    // 3. Sparks burst (reusing sharedOctahedron)
    const sparkCount = 34
    const sparkSize = radius * .66
    const sparks = new InstancedMesh(this.sharedOctahedron, ink(0xffffff), sparkCount)
    sparks.name = 'sparks'
    sparks.frustumCulled = false
    const sparkColors = [0xff8c35, 0xffffad, 0xffda72]
    const sparkRandom = seededRandom(event.id + '-sparks')
    const sparkMotion = Array.from({ length: sparkCount }, (_, i) => {
      const angle = i * 2.39996
      sparks.material.color.set(sparkColors[i % sparkColors.length])
      sparks.setColorAt(i, sparks.material.color)
      return { x: Math.sin(angle), z: Math.cos(angle), speed: .42 + sparkRandom() * .58, turn: sparkRandom() * TAU, lift: sparkRandom() }
    })
    sparks.material.color.set(0xffffff)
    bundle.add(sparks)

    // 4. Rising cel-shaded smoke (reusing sharedSmoke)
    const smokeRandom = seededRandom(event.id)
    const smokeMat = ink(0xffffff)
    smokeMat.vertexColors = true
    smokeMat.side = FrontSide
    const clouds = new InstancedMesh(this.sharedSmoke, smokeMat, 13)
    clouds.name = 'rising-smoke'
    clouds.frustumCulled = false
    const smokeSpeeds = Array.from({ length: clouds.count }, () => .43 + smokeRandom() * .85)
    bundle.add(clouds)

    // 5. Ground rubble + dust trails (reusing sharedCube & sharedIcosahedron)
    const rubbleGroup = this.buildRubbleGroup(event)
    bundle.add(rubbleGroup.group)

    const particle = new Object3D()
    const totalDuration = 1.58
    this.animate(bundle, totalDuration, u => {
      const age = u * totalDuration

      // Flash (0..0.32s)
      if (age < .32) {
        const t = age / .32
        flash.visible = true
        flash.scale.setScalar(radius * .40 * (.14 + 1 - (1 - t) ** 4))
        outer.material.opacity = .92 * (1 - t * t)
        core.material.opacity = Math.max(0, 1 - t * 1.38)
        rays.material.opacity = Math.max(0, 1 - t * t * 1.72)
      } else flash.visible = false

      // Ring 1 (0..0.51s)
      if (age < .51) {
        const t = age / .51
        ring1.visible = true
        ring1.scale.setScalar(Math.max(.04, (1 - (1 - t) ** 3) * radius))
        ring1.material.opacity = .97 * (1 - t) ** 1.4
      } else ring1.visible = false

      // Ring 2 (0..0.61s)
      if (age < .61) {
        const t = age / .61
        ring2.visible = true
        ring2.scale.setScalar(Math.max(.04, (1 - (1 - t) ** 3) * radius * .78))
        ring2.material.opacity = .97 * (1 - t) ** 1.4
      } else ring2.visible = false

      // Sparks (0..0.73s)
      if (age < .73) {
        const t = age / .73
        sparks.visible = true
        for (let i = 0; i < sparkCount; i++) {
          const { x, z, speed, turn, lift } = sparkMotion[i]
          const reach = sparkSize * (.22 + 1.2 * t * (2 - t)) * speed
          const scale = (1 - t * t) * (sparkSize * .012)
          const y = sparkSize * (1.5 * t * lift - .48 * t * t)
          particle.position.set(x * reach, y, z * reach)
          particle.rotation.set(0, turn + t * 4, x * -1.2)
          particle.scale.set(scale, scale * 5, scale)
          particle.updateMatrix()
          sparks.setMatrixAt(i, particle.matrix)
        }
        sparks.instanceMatrix.needsUpdate = true
        sparks.material.opacity = Math.min(1, (1 - t) * 3)
      } else sparks.visible = false

      // Smoke (0..1.46s)
      if (age < 1.46) {
        const t = age / 1.46
        clouds.visible = true
        for (let i = 0; i < clouds.count; i++) {
          const angle = i * TAU / clouds.count
          const drift = radius * (.06 + .52 * t * (2 - t)) * (i % 3 ? .86 : .32)
          particle.position.set(drift * Math.sin(angle), t * radius * smokeSpeeds[i] * .95, drift * Math.cos(angle))
          particle.scale.setScalar(radius * (.075 + .073 * smokeSpeeds[i]) * (.42 + t * (2 - t)))
          particle.rotation.set(0, angle + t * smokeSpeeds[i], 0)
          particle.updateMatrix()
          clouds.setMatrixAt(i, particle.matrix)
        }
        clouds.instanceMatrix.needsUpdate = true
        smokeMat.color.setRGB(1 - t * .35, .84 + t * .16, .76 + t * .24)
        smokeMat.opacity = Math.min(1, t * 5) * (1 - t * t) * .89
      } else clouds.visible = false

      // Ground rubble (0..1.58s)
      rubbleGroup.draw(u)
    })

    this.scorch(event)
  }

  private screenFlash(intensity: number): void {
    const flash = new Mesh(this.sharedPlane, ink(0xffdfaa))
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
    }, () => disposeWorldLabel(label))
  }

  private buildRubbleGroup(event: DemolitionEvent, target?: DestructibleTargetSpec) {
    const { radius } = event
    const random = seededRandom(event.id + (target?.id ?? 'ground'))
    const count = target ? Math.max(24, Math.min(42, target.shardCount)) : 18
    const group = new Group()
    group.name = target ? 'wall-shatter' : 'ground-rubble'
    const pieces = new InstancedMesh(this.sharedCube, new MeshLambertMaterial(), count)
    const dust = new InstancedMesh(this.sharedIcosahedron, ink(0xe4cab0, .46), count)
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
    const draw = (t: number) => {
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
    }
    return { group, draw }
  }

  /** Quick, bounded spray for wall/structure nonlethal impacts. */
  rubble(event: DemolitionEvent, target?: DestructibleTargetSpec): void {
    const { origin, radius } = event
    if (this.rules.impact(origin, event.weapon, radius)) return
    const { group, draw } = this.buildRubbleGroup(event, target)
    group.position.set(...origin)
    this.animate(group, 1.58, draw)
  }

  private claimScorchSlot(): ScorchSlot {
    for (const slot of this.scorches) {
      if (!slot.active) return slot
    }
    if (this.scorches.length < MAX_SCORCH_DECALS) {
      const material = ink(0x402c39)
      material.polygonOffset = true
      material.polygonOffsetFactor = -1
      const mesh = new Mesh(this.sharedScorch, material)
      mesh.name = 'scorch'
      const slot: ScorchSlot = { mesh, active: false, age: 0, claimSeq: 0 }
      this.scorches.push(slot)
      return slot
    }
    let oldest = this.scorches[0]
    for (const slot of this.scorches) {
      if (slot.claimSeq < oldest.claimSeq) oldest = slot
    }
    return oldest
  }

  private scorch({ origin, radius, id }: DemolitionEvent): void {
    const [x, y, z] = origin
    const below = this.context.physics.raycast([x, y + .12, z], [0, -1, 0], 32)
    if (!below && y > radius + 1) return
    const ground: Vec3 = below?.point ?? [x, 0, z]
    if (this.rules.zone(ground, radius * .41 + .02)) return

    const slot = this.claimScorchSlot()
    slot.active = true
    slot.age = 0
    slot.claimSeq = ++this.scorchSeq

    const random = seededRandom(id)
    const normal = new Vector3(...(below?.normal ?? [0, 1, 0])).normalize()
    const align = new Quaternion().setFromUnitVectors(zAxis, normal)
    const spin = new Quaternion().setFromAxisAngle(zAxis, random() * TAU)

    slot.mesh.position.set(...ground).addScaledVector(normal, .017)
    slot.mesh.quaternion.copy(align).multiply(spin)
    slot.mesh.scale.setScalar(radius * .41)
    slot.mesh.material.opacity = .53
    slot.mesh.visible = true
    if (!slot.mesh.parent) this.root.add(slot.mesh)
  }

  restore(at: Vec3): void {
    if (this.rules.zone(at, 3.8)) return
    this.burst(at, 'stars', 2.2)
    this.ring(at, 3.8, 0x79ffdc, .81)
  }

  override update(dt: number): void {
    super.update(dt)
    for (const slot of this.scorches) {
      if (!slot.active) continue
      slot.age += dt
      if (slot.age >= SCORCH_LIFETIME) {
        slot.active = false
        slot.mesh.visible = false
        slot.mesh.removeFromParent()
      } else {
        const t = slot.age / SCORCH_LIFETIME
        slot.mesh.material.opacity = .53 * (1 - t) ** 2
      }
    }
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
    for (const slot of this.scorches) {
      slot.active = false
      slot.mesh.visible = false
      slot.mesh.removeFromParent()
    }
    this.energy = 0
    if (this.offset) CameraRig.setLensOffset(this.context.camera)
    this.offset = false
  }

  override dispose(): void {
    this.clear()
    for (const slot of this.scorches) {
      slot.mesh.material.dispose()
    }
    this.scorches.length = 0
    this.sharedIcosahedron.dispose()
    this.sharedCone.dispose()
    this.sharedPlane.dispose()
    this.sharedCube.dispose()
    this.sharedSmoke.dispose()
    this.sharedScorch.dispose()
    super.dispose()
  }
}
