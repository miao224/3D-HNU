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
  bodyHandle: number
  colliderHandles: number[]
  triangles: number
}

export interface ColliderStats {
  bodies: number
  colliders: number
  triangles: number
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
  private world?: RAPIER.World
  private player?: PlayerMotor
  private debris?: DebrisPool
  private readonly clock = new FixedClock()
  private readonly staticBodies = new Map<string, StaticRecord>()
  private totalStaticColliders = 0
  private totalTrimeshTriangles = 0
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
    return this.initialized && !this.disposed && !!this.world && !!this.player && !!this.debris
  }

  getColliderStats(): ColliderStats {
    return {
      bodies: this.staticBodies.size,
      colliders: this.totalStaticColliders,
      triangles: this.totalTrimeshTriangles,
    }
  }

  private removeRecord(id: string) {
    const previous = this.staticBodies.get(id)
    if (!previous) return
    this.staticBodies.delete(id)
    this.totalStaticColliders = Math.max(0, this.totalStaticColliders - previous.colliderHandles.length)
    this.totalTrimeshTriangles = Math.max(0, this.totalTrimeshTriangles - previous.triangles)
    const world = this.world
    if (!world) return
    for (const handle of previous.colliderHandles) {
      const liveCollider = world.getCollider(handle)
      if (liveCollider && liveCollider.isValid()) {
        try {
          world.removeCollider(liveCollider, true)
        } catch {
          // Handle already invalidated in WASM; ignore safely.
        }
      }
    }
    const liveBody = world.getRigidBody(previous.bodyHandle)
    if (liveBody && liveBody.isValid()) {
      try {
        world.removeRigidBody(liveBody)
      } catch {
        // Handle already invalidated in WASM; ignore safely.
      }
    }
    this.queriesDirty = true
  }

  private createStaticRecord(id: string, colliderHandles: number[], bodyHandle: number, triangles = 0) {
    this.staticBodies.set(id, { bodyHandle, colliderHandles, triangles })
    this.totalStaticColliders += colliderHandles.length
    this.totalTrimeshTriangles += triangles
    this.queriesDirty = true
  }

  private refreshQueries() {
    if (!this.queriesDirty || !this.world) return
    this.queriesDirty = false
    this.world.propagateModifiedBodyPositionsToColliders()
    // Rapier updates its broad phase during World.step. A zero-time refresh keeps
    // a collider raycastable immediately after streaming without advancing gameplay.
    this.world.timestep = 0
    this.world.step()
    this.world.timestep = FIXED_DT
  }

  registerStaticTrimesh(id: string, mesh: Mesh): void {
    if (!this.ensureReady() || !mesh) return
    const world = this.world!
    this.removeRecord(id)
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setUserData({ entityId: id, tag: mesh.userData?.tag ?? mesh.userData?.surface }))
    const colliderHandles: number[] = []
    let triangles = 0
    const objects: Object3D[] = []
    mesh.updateWorldMatrix(true, true)
    mesh.traverse(object => { if ((object as Mesh).isMesh) objects.push(object) })
    for (const object of objects) {
      const baked = bakeTrimesh(object as Mesh)
      if (!baked) continue
      try {
        const collider = world.createCollider(
          RAPIER.ColliderDesc.trimesh(baked.vertices, baked.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED)
            .setFriction(0.85).setRestitution(0),
          body,
        )
        colliderHandles.push(collider.handle)
        triangles += baked.triangleCount
      } catch {
        // Rapier rejects malformed or non-manifold meshes. Leave valid siblings registered.
      }
    }
    if (colliderHandles.length) {
      this.removeRecord(FALLBACK)
      this.createStaticRecord(id, colliderHandles, body.handle, triangles)
    } else {
      const liveBody = world.getRigidBody(body.handle)
      if (liveBody && liveBody.isValid()) world.removeRigidBody(liveBody)
    }
  }

  registerStaticBox(id: string, pos: Vec3, halfExtents: Vec3, tag?: string): void {
    this.registerStaticOrientedBox(id, pos, halfExtents, 0, tag)
  }

  registerStaticOrientedBox(id: string, pos: Vec3, halfExtents: Vec3, rotationY: number, tag?: string): void {
    if (!this.ensureReady() || !Number.isFinite(rotationY) || !finiteVec3(pos) || !finiteVec3(halfExtents)
      || halfExtents.some(value => value <= 0)) return
    const world = this.world!
    this.removeRecord(id)
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed()
      .setUserData({ entityId: id, tag }))
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfExtents[0], halfExtents[1], halfExtents[2])
        .setTranslation(...pos)
        .setRotation({ x: 0, y: Math.sin(rotationY / 2), z: 0, w: Math.cos(rotationY / 2) })
        .setSensor(tag === 'ghost' || tag === 'trigger').setFriction(.85).setRestitution(0),
      body,
    )
    this.createStaticRecord(id, [collider.handle], body.handle, 0)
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
    return this.player!.step(input, dt)
  }

  teleportPlayer(pos: Vec3): void {
    if (this.ensureReady()) this.player!.teleport(pos)
  }

  applyPlayerImpulse(impulse: Vec3): void {
    if (this.ensureReady()) this.player!.applyImpulse(impulse)
  }

  setDownedMode(enabled: boolean): void {
    if (this.ensureReady()) this.player!.setDownedMode(enabled)
  }

  setGhostMode(enabled: boolean): void {
    if (!this.ensureReady()) return
    this.refreshQueries()
    this.player!.setGhostMode(enabled)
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
    const hit = this.world!.castRayAndGetNormal(ray, maxDist, true, undefined, undefined, this.player!.collider, undefined,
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
    this.debris!.spawn(configs)
  }

  clearDebris(): void { this.debris?.clear() }

  step(dt: number, debrisMeshes?: Mesh[]): void {
    if (!this.ensureReady() || !Number.isFinite(dt) || dt <= 0) return
    const ticks = this.clock.advance(dt)
    if (!ticks && debrisMeshes) this.debris!.sync(0, debrisMeshes)
    for (let i = 0; i < ticks; i++) {
      this.world!.step()
      this.queriesDirty = false
      this.debris!.sync(FIXED_DT, debrisMeshes)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.initialized = false
    this.staticBodies.clear()
    this.totalStaticColliders = 0
    this.totalTrimeshTriangles = 0
    const player = this.player
    const world = this.world
    this.player = undefined
    this.debris = undefined
    this.world = undefined
    try {
      player?.dispose()
    } catch {
      // Ignore already-freed character controller handle.
    }
    try {
      world?.free()
    } catch {
      // Ignore already-freed WASM world.
    }
  }
}

export function createPhysicsWorld(bus: IEventBus): IPhysicsWorld {
  return new PhysicsWorld(bus)
}
