import { Vector3, type Mesh } from 'three'
import type RAPIER from '@dimforge/rapier3d-compat'
import { crossesSanctuary, inSanctuary } from '../core/Monuments'
import type { Vec3 } from '../types/world'
import type { DebrisSpawnConfig } from '../types/physics'

interface Shard {
  body: RAPIER.RigidBody
  collider: RAPIER.Collider
  slot: number
  remaining: number
  fadeTime: number
  previous: Vec3
  radius: number
  mesh?: Mesh
  scale: Vector3
}

/** Physics bodies are bounded. Gameplay's visual slots remain in original spawn order until reset. */
export class DebrisPool {
  private readonly active: Shard[] = []
  private readonly free: Shard[] = []
  private nextSlot = 0
  private initializedSlots = 0

  constructor(
    private readonly world: RAPIER.World,
    private readonly rapier: typeof RAPIER,
    private readonly capacity: number,
  ) {}

  private allocate(): Shard {
    const body = this.world.createRigidBody(this.rapier.RigidBodyDesc.dynamic()
      .setUserData({ tag: 'debris' }).setLinearDamping(0.12).setAngularDamping(0.38).setCcdEnabled(true))
    // Overlapping shards in a blast collide with the campus but skip shard/shard contact pairs.
    const collider = this.world.createCollider(this.rapier.ColliderDesc.cuboid(0.1, 0.1, 0.1)
      .setMass(1).setRestitution(0.28).setFriction(0.72).setCollisionGroups(0x0002_0001), body)
    return { body, collider, slot: 0, previous: [0, 0, 0], radius: 0, remaining: 0, fadeTime: 0, scale: new Vector3() }
  }

  private hide(shard: Shard) {
    if (!shard.mesh) return
    shard.mesh.visible = false
    shard.mesh.scale.copy(shard.scale)
    shard.mesh = undefined
  }

  spawn(configs: DebrisSpawnConfig[]) {
    for (const config of configs) {
      const slot = this.nextSlot++
      const { size, position, impulse, angularVelocity, lifetime } = config
      if (!Number.isFinite(lifetime) || lifetime <= 0 || !size.every(n => n > 0 && Number.isFinite(n))
        || !position.every(Number.isFinite) || !impulse.every(Number.isFinite)
        || !angularVelocity.every(Number.isFinite)) continue

      const radius = Math.hypot(...size) / 2
      if (inSanctuary(position, radius)) continue
      const shard = this.active.length >= this.capacity
        ? this.active.shift()!
        : this.free.pop() ?? this.allocate()
      this.hide(shard)
      const { body, collider } = shard
      body.setEnabled(true)
      collider.setHalfExtents({ x: size[0] / 2, y: size[1] / 2, z: size[2] / 2 })
      body.recomputeMassPropertiesFromColliders()
      body.setTranslation({ x: position[0], y: position[1], z: position[2] }, true)
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true)
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.applyImpulse({ x: impulse[0], y: impulse[1], z: impulse[2] }, true)
      body.setAngvel({ x: angularVelocity[0], y: angularVelocity[1], z: angularVelocity[2] }, true)

      shard.radius = radius
      shard.previous = [...position]
      shard.slot = slot
      shard.remaining = lifetime
      shard.fadeTime = Math.min(0.45, lifetime * 0.3)
      this.active.push(shard)
    }
  }

  sync(dt: number, meshes?: Mesh[]) {
    // Hide never-bound slots too (a burst can exceed capacity before the next render).
    if (meshes) {
      while (this.initializedSlots < Math.min(this.nextSlot, meshes.length)) {
        meshes[this.initializedSlots++].visible = false
      }
    }
    for (let i = this.active.length - 1; i >= 0; i--) {
      const shard = this.active[i]
      shard.remaining -= dt
      const { x, y, z } = shard.body.translation()
      const next: Vec3 = [x, y, z]
      if (shard.remaining <= 0 || crossesSanctuary(shard.previous, next, shard.radius)) {
        this.hide(shard)
        shard.body.setEnabled(false)
        this.active.splice(i, 1)
        this.free.push(shard)
        continue
      }
      shard.previous = next
      const mesh = meshes?.[shard.slot]
      if (!mesh) continue
      if (mesh !== shard.mesh) {
        this.hide(shard)
        shard.mesh = mesh
        shard.scale.copy(mesh.scale)
      }
      mesh.visible = true
      mesh.position.set(x, y, z)
      mesh.quaternion.copy(shard.body.rotation())
      // Shrink out without changing shared materials or the spawn dimensions of a reused mesh.
      mesh.scale.copy(shard.scale).multiplyScalar(Math.min(1, shard.remaining / shard.fadeTime))
    }
  }

  clear() {
    for (const shard of this.active) {
      this.hide(shard)
      shard.body.setEnabled(false)
      this.free.push(shard)
    }
    this.active.length = this.nextSlot = this.initializedSlots = 0
  }
}
