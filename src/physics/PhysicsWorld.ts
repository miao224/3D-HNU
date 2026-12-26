import * as RAPIER from '@dimforge/rapier3d-compat'
import type { Mesh, Object3D } from 'three'
import type { IEventBus } from '../types/events'
import type { DebrisSpawnConfig, IPhysicsWorld, MoveInput, PlayerPhysicsState, RaycastHit } from '../types/physics'
import type { Vec3 } from '../types/world'
import { bakeTrimesh } from './bakeTrimesh'
import { DebrisPool } from './DebrisPool'
import { FIXED_DT, FixedClock } from './FixedClock'
import { PlayerMotor } from './PlayerMotor'

interface StaticRecord {
  body: RAPIER.RigidBody
  colliders: RAPIER.Collider[]
}

const RAPierInit: { promise?: Promise<void> } = {}
const FALLBACK = '__safety_ground'
const SUPPORT_EXCLUSIONS = ['debris', 'trigger', 'ghost']

function metadata(collider: RAPIER.Collider) {
  return collider.parent()?.userData as { tag?: string; entityId?: string } | undefined
}

function finiteVec3(value: Vec3): boolean {
  return value.length === 3 && value.every(Number.isFinite)
}

export class PhysicsWorld implements IPhysicsWorld {
  private world!: RAPIER.World
  private player!: PlayerMotor
  private debris!: DebrisPool
  private readonly clock = new FixedClock()
  private readonly staticBodies = new Map<string, StaticRecord>()
  private queriesDirty = false
  private initialized = false
  private disposed = false

  constructor(private readonly bus: IEventBus, private readonly debrisCapacity = 96) {}

  async init(): Promise<void> {
    if (this.disposed) return
    if (!RAPierInit.promise) RAPierInit.promise = RAPIER.init()
    await RAPierInit.promise
    if (this.disposed || this.initialized) return
    this.world = new RAPIER.World({ x: 0, y: -22, z: 0 })
    this.world.timestep = FIXED_DT
    this.debris = new DebrisPool(this.world, RAPIER, this.debrisCapacity)

    this.player = new PlayerMotor(this.world, this.bus, (origin, length) =>
      this.raycastWithFilter(origin, [0, -1, 0], length, SUPPORT_EXCLUSIONS))
    this.initialized = true
    // Only used before a world supplies its first valid collider. The riverside
    // paths and some south campus walkways are well below the square datum.
    this.registerStaticBox(FALLBACK, [0, -.5, 0], [64, .5, 64], 'safety-ground')
  }

  private ensureReady(): boolean {
    return this.initialized && !this.disposed
  }

  private removeRecord(id: string) {
    const previous = this.staticBodies.get(id)
    if (!previous || !this.world) return
    for (const collider of previous.colliders) {
      if (collider.isValid()) this.world.removeCollider(collider, true)
    }
    if (previous.body.isValid()) this.world.removeRigidBody(previous.body)
    this.staticBodies.delete(id)
    this.queriesDirty = true
  }

  private createStaticRecord(id: string, colliders: RAPIER.Collider[], body: RAPIER.RigidBody) {
    this.staticBodies.set(id, { body, colliders })
    this.queriesDirty = true
  }

  private refreshQueries() {
    if (!this.queriesDirty) return
    this.queriesDirty = false
    this.world.propagateModifiedBodyPositionsToColliders()
    // Rapier updates its broad phase during World.step. A zero-time refresh keeps
    // a collider raycastable immediately after streaming without advancing gameplay.
    this.world.timestep = 0
    this.world.step()
    this.world.timestep = FIXED_DT
  }

  registerStaticTrimesh(id: string, mesh: Mesh): void {
    if (!this.ensureReady()) return
    this.removeRecord(id)
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setUserData({ entityId: id, tag: mesh.userData.tag ?? mesh.userData.surface }))
    const colliders: RAPIER.Collider[] = []
    const objects: Object3D[] = []
    mesh.updateWorldMatrix(true, true)
    mesh.traverse(object => { if ((object as Mesh).isMesh) objects.push(object) })
    for (const object of objects) {
      const baked = bakeTrimesh(object as Mesh)
      if (!baked) continue
      try {
        const collider = this.world.createCollider(
          RAPIER.ColliderDesc.trimesh(baked.vertices, baked.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED)
            .setFriction(0.85).setRestitution(0),
          body,
        )
        colliders.push(collider)
      } catch {
        // Rapier rejects malformed or non-manifold meshes. Leave valid siblings registered.
      }
    }
    if (colliders.length) {
      this.removeRecord(FALLBACK)
      this.createStaticRecord(id, colliders, body)
    }
    else if (body.isValid()) this.world.removeRigidBody(body)
  }

  registerStaticBox(id: string, pos: Vec3, halfExtents: Vec3, tag?: string): void {
    this.registerStaticOrientedBox(id, pos, halfExtents, 0, tag)
  }

  registerStaticOrientedBox(id: string, pos: Vec3, halfExtents: Vec3, rotationY: number, tag?: string): void {
    if (!this.ensureReady() || !Number.isFinite(rotationY) || !finiteVec3(pos) || !finiteVec3(halfExtents)
      || halfExtents.some(value => value <= 0)) return
    this.removeRecord(id)
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed()
      .setUserData({ entityId: id, tag }))
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfExtents[0], halfExtents[1], halfExtents[2])
        .setTranslation(...pos)
        .setRotation({ x: 0, y: Math.sin(rotationY / 2), z: 0, w: Math.cos(rotationY / 2) })
        .setSensor(tag === 'ghost' || tag === 'trigger').setFriction(.85).setRestitution(0),
      body,
    )
    this.createStaticRecord(id, [collider], body)
  }

  removeStaticBody(id: string): void {
    if (!this.ensureReady()) return
    this.removeRecord(id)
  }

  stepPlayer(input: MoveInput, dt: number): PlayerPhysicsState {
    if (!this.ensureReady()) {
      return { position: [0, 0, 0], velocity: [0, 0, 0], grounded: false, stepDistance: 0, landedImpact: 0 }
    }
    this.refreshQueries()
    return this.player.step(input, dt)
  }

  teleportPlayer(pos: Vec3): void {
    if (this.ensureReady()) this.player.teleport(pos)
  }

  applyPlayerImpulse(impulse: Vec3): void {
    if (this.ensureReady()) this.player.applyImpulse(impulse)
  }

  setDownedMode(enabled: boolean): void {
    if (this.ensureReady()) this.player.setDownedMode(enabled)
  }

  setGhostMode(enabled: boolean): void {
    if (!this.ensureReady()) return
    this.refreshQueries()
    this.player.setGhostMode(enabled)
  }

  raycast(origin: Vec3, dir: Vec3, maxDist: number): RaycastHit | null {
    return this.raycastWithFilter(origin, dir, maxDist)
  }

  raycastWithFilter(origin: Vec3, dir: Vec3, maxDist: number, excludeTags?: string[]): RaycastHit | null {
    if (!this.ensureReady() || !finiteVec3(origin) || !finiteVec3(dir) || !Number.isFinite(maxDist) || maxDist <= 0) return null
    const length = Math.hypot(...dir)
    if (length < 1e-8) return null
    const ray = new RAPIER.Ray(
      { x: origin[0], y: origin[1], z: origin[2] },
      { x: dir[0] / length, y: dir[1] / length, z: dir[2] / length },
    )
    this.refreshQueries()
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, undefined, this.player.collider, undefined,
      excludeTags?.length ? collider => !excludeTags.includes(metadata(collider)?.tag ?? '') : undefined)
    if (!hit) return null
    const point = ray.pointAt(hit.timeOfImpact)
    const data = metadata(hit.collider)
    return {
      point: [point.x, point.y, point.z],
      normal: [hit.normal.x, hit.normal.y, hit.normal.z],
      distance: hit.timeOfImpact,
      tag: data?.tag,
      entityId: data?.entityId,
    }
  }

  spawnDebris(configs: DebrisSpawnConfig[]): void {
    if (!this.ensureReady()) return
    this.debris.spawn(configs)
  }

  clearDebris(): void { this.debris?.clear() }

  step(dt: number, debrisMeshes?: Mesh[]): void {
    if (!this.ensureReady() || !Number.isFinite(dt) || dt <= 0) return
    const ticks = this.clock.advance(dt)
    if (!ticks && debrisMeshes) this.debris.sync(0, debrisMeshes)
    for (let i = 0; i < ticks; i++) {
      this.world.step()
      this.queriesDirty = false
      this.debris.sync(FIXED_DT, debrisMeshes)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.world) {
      this.player?.dispose()
      this.world.free()
    }
    this.staticBodies.clear()
    this.initialized = false
  }
}

export function createPhysicsWorld(bus: IEventBus): IPhysicsWorld {
  return new PhysicsWorld(bus)
}
