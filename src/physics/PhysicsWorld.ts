import * as RAPIER from '@dimforge/rapier3d-compat'
import type { Mesh, Object3D } from 'three'
import { EventBus } from '../core/EventBus'
import type { IEventBus } from '../types/events'
import type { DebrisSpawnConfig, IPhysicsWorld, MoveInput, PlayerPhysicsState, RaycastHit } from '../types/physics'
import type { HideSeekArenaSpec, Vec3 } from '../types/world'
import { bakeTrimesh } from './bakeTrimesh'
import { DebrisPool } from './DebrisPool'
import { FIXED_DT, FixedClock } from './FixedClock'
import { PlayerMotor } from './PlayerMotor'
import { Walkability, type CampusSupport } from './Walkability'

interface StaticRecord {
  group: string
  colliders: RAPIER.Collider[]
  triangles: number
  tag?: string
}

export interface DynamicBallSpawn {
  position: Vec3
  radius: number
  restitution?: number
  linearDamping?: number
  angularDamping?: number
  mass?: number
}

export interface DynamicBallState {
  position: Vec3
  rotation: [number, number, number, number]
  velocity: Vec3
}

interface DynamicBall {
  body: RAPIER.RigidBody
  collider: RAPIER.Collider
  kinematic: boolean
}

export interface ColliderStats {
  bodies: number
  colliders: number
  triangles: number
}

const RAPierInit: { promise?: Promise<void> } = {}
const VOID_CATCH = 'void-catch'
const SUPPORT_EXCLUSIONS = ['debris', 'trigger', 'ghost', 'sports-ball']
const BALL_GROUPS = 0x0010_fffe

interface Metadata {
  tag?: string
  entityId?: string
}

function finiteVec3(value: Vec3): boolean {
  return value.length === 3 && value.every(Number.isFinite)
}

export class PhysicsWorld implements IPhysicsWorld {
  private world?: RAPIER.World
  private player?: PlayerMotor
  private readonly riders = new Map<number,PlayerMotor>()
  private debris?: DebrisPool
  private readonly clock = new FixedClock()
  private safety?: Walkability
  private catchPlane?: RAPIER.Collider
  private catchX = 1200
  private catchZ = 600
  private readonly groups = new Map<string, RAPIER.RigidBody>()
  private readonly labels = new Map<number, Metadata>()
  private readonly staticBodies = new Map<string, StaticRecord>()
  private readonly balls = new Map<string, DynamicBall>()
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

    this.safety = new Walkability(this.world, (origin, length) =>
      this.raycastWithFilter(origin, [0, -1, 0], length, SUPPORT_EXCLUSIONS))
    this.player = new PlayerMotor(this.world, this.bus, this.safety)
    // Private last line of defence. It cannot support a spawn, appear in a
    // weapon ray or catch debris. The motor rescues before resolving contact.
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setUserData({ tag: VOID_CATCH }))
    this.catchPlane = this.world.createCollider(RAPIER.ColliderDesc.cuboid(this.catchX, .5, this.catchZ)
      .setTranslation(0, this.safety.catchY - .5, 0).setCollisionGroups(0x0004_0001), body)
    this.queriesDirty = true
    this.initialized = true
  }

  private expandCatch(x: number, bottom: number, z: number) {
    const safety = this.safety!
    if (x > this.catchX - 16 || z > this.catchZ - 16) {
      this.catchX = Math.max(this.catchX, x + 32)
      this.catchZ = Math.max(this.catchZ, z + 32)
      this.catchPlane!.setHalfExtents({ x: this.catchX, y: .5, z: this.catchZ })
    }
    if (bottom - 3 < safety.catchY) {
      safety.catchY = Math.floor(bottom - 3)
      this.catchPlane!.setTranslationWrtParent({ x: 0, y: safety.catchY - .5, z: 0 })
    }
  }

  bindCampus(campus: CampusSupport, square?: Vec3) {
    if (!this.safety) return
    this.safety.campus = campus
    const bounds = campus.getMinimapConfig?.()?.bounds
    if (bounds) this.safety.bounds = bounds
    if (square) this.safety.square = [...square]
  }

  setArena(arena?: HideSeekArenaSpec) {
    if (this.safety) this.safety.arena = arena?.id === 'full-campus' ? undefined : arena
  }

  findLanding(position: Vec3): Vec3 | undefined {
    if (!this.ensureReady()) return
    this.refreshQueries()
    return (this.safety!.validate(position) ?? this.safety!.nearby(position))?.feet
  }

  get streamingTarget(): Vec3 | undefined { return this.player?.streamingTarget }

  private ensureReady(): boolean {
    return this.initialized && !this.disposed && !!this.world && !!this.player && !!this.debris
  }

  /** Only authored static bodies count toward the streamed campus budget. */
  getColliderStats(): ColliderStats {
    return {
      bodies: this.groups.size,
      colliders: this.labels.size,
      triangles: this.totalTrimeshTriangles,
    }
  }

  hasStaticBody(id: string): boolean { return this.staticBodies.has(id) }

  private metadata(collider: RAPIER.Collider): Metadata | undefined {
    return this.labels.get(collider.handle) ?? collider.parent()?.userData as Metadata | undefined
  }

  // Campus spans and room parts share a fixed body per chunk or room. Keep
  // hit attribution per collider so a projectile can still identify each ID.
  private groupFor(id: string): string {
    return /^(?:campus|interior|props)\/[^/]+\//.exec(id)?.[0] ?? id
  }

  private fixedBody(group: string) {
    let body = this.groups.get(group)
    if (!body) {
      body = this.world!.createRigidBody(RAPIER.RigidBodyDesc.fixed().setUserData({ entityId: group }))
      this.groups.set(group, body)
    }
    return body
  }

  private removeRecord(id: string) {
    const record = this.staticBodies.get(id)
    if (!record) return
    this.staticBodies.delete(id)
    this.totalTrimeshTriangles -= record.triangles
    const body = this.groups.get(record.group)!
    for (const collider of record.colliders) this.labels.delete(collider.handle)
    if (body.numColliders() === record.colliders.length) {
      // Removing a body owns disposal of all its remaining child handles.
      this.groups.delete(record.group)
      this.world!.removeRigidBody(body)
    } else {
      for (const collider of record.colliders) this.world!.removeCollider(collider, true)
    }
    this.queriesDirty = true
  }

  private record(id: string, group: string, colliders: RAPIER.Collider[], tag?: string, triangles = 0) {
    // Explicit replacements are transactional. A malformed replacement must
    // never tear a hole in a currently loaded floor.
    this.removeRecord(id)
    this.staticBodies.set(id, { group, colliders, triangles, tag })
    for (const collider of colliders) this.labels.set(collider.handle, { entityId: id, tag })
    this.totalTrimeshTriangles += triangles
    this.queriesDirty = true
  }

  private refreshQueries() {
    if (!this.queriesDirty || !this.world) return
    this.world.propagateModifiedBodyPositionsToColliders()
    // Rapier 0.21 can miss a freshly streamed collider on a zero-length step
    // after moving the kinematic body. Flush the broad phase with one ns.
    this.world.timestep = 1e-9
    try {
      this.world.step()
      this.queriesDirty = false
    } finally {
      this.world.timestep = FIXED_DT
    }
  }

  registerStaticTrimesh(id: string, mesh: Mesh): void {
    if (!this.ensureReady() || !mesh || !id) return
    const world = this.world!
    const group = this.groupFor(id)
    const body = this.fixedBody(group)
    const colliders: RAPIER.Collider[] = []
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
        colliders.push(collider)
        triangles += baked.triangleCount
        let x = 0, y = Infinity, z = 0
        for (const index of baked.indices) {
          const i = index * 3
          x = Math.max(x, Math.abs(baked.vertices[i]))
          y = Math.min(y, baked.vertices[i + 1])
          z = Math.max(z, Math.abs(baked.vertices[i + 2]))
        }
        this.expandCatch(x, y, z)
      } catch {
        // Rapier rejects malformed or non-manifold meshes. Leave valid siblings registered.
      }
    }
    if (colliders.length) {
      this.record(id, group, colliders, mesh.userData.tag ?? mesh.userData.surface, triangles)
    } else if (!body.numColliders()) {
      this.groups.delete(group)
      world.removeRigidBody(body)
    }
  }

  registerStaticBox(id: string, pos: Vec3, halfExtents: Vec3, tag?: string): void {
    this.registerStaticOrientedBox(id, pos, halfExtents, 0, tag)
  }

  registerStaticOrientedBox(id: string, pos: Vec3, halfExtents: Vec3, rotationY: number, tag?: string): void {
    if (!this.ensureReady() || !id || !Number.isFinite(rotationY) || !finiteVec3(pos) || !finiteVec3(halfExtents)
      || halfExtents.some(value => value <= 0)) return
    const world = this.world!
    const group = this.groupFor(id)
    const body = this.fixedBody(group)
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfExtents[0], halfExtents[1], halfExtents[2])
        .setTranslation(...pos)
        .setRotation({ x: 0, y: Math.sin(rotationY / 2), z: 0, w: Math.cos(rotationY / 2) })
        .setSensor(tag === 'ghost' || tag === 'trigger').setFriction(.85).setRestitution(0),
      body,
    )
    if (!collider.isSensor() && tag !== 'destructible') {
      const reach = Math.hypot(halfExtents[0], halfExtents[2])
      this.expandCatch(Math.abs(pos[0]) + reach, pos[1] - halfExtents[1], Math.abs(pos[2]) + reach)
    }
    this.record(id, group, [collider], tag)
  }

  /** Add a vertical cylinder directly to the existing fixed chunk body. */
  addStaticCylinder(id: string, center: Vec3, radius: number, halfHeight: number, tag?: string): void {
    if (!this.ensureReady() || !id || !finiteVec3(center) || !Number.isFinite(radius) || !Number.isFinite(halfHeight)
      || radius <= 0 || halfHeight <= 0) return
    const group = this.groupFor(id)
    const body = this.fixedBody(group)
    const sensor = tag === 'ghost' || tag === 'trigger'
    const collider = this.world!.createCollider(
      RAPIER.ColliderDesc.cylinder(halfHeight, radius).setTranslation(...center)
        .setSensor(sensor).setFriction(.85).setRestitution(0), body,
    )
    if (!sensor && tag !== 'destructible') this.expandCatch(
      Math.abs(center[0]) + radius, center[1] - halfHeight, Math.abs(center[2]) + radius,
    )
    this.record(id, group, [collider], tag)
  }

  registerStaticCylinder(id: string, center: Vec3, radius: number, halfHeight: number, tag?: string): void {
    this.addStaticCylinder(id, center, radius, halfHeight, tag)
  }

  /** Toggle a fixture without deleting its Rapier handle or fixed body. */
  setStaticColliderEnabled(id: string, enabled: boolean): void {
    if (!this.ensureReady()) return
    const record = this.staticBodies.get(id)
    if (!record) return
    for (const collider of record.colliders) collider.setEnabled(enabled)
    this.queriesDirty = true
  }

  setTreeVisible(treeId: string, visible: boolean): void {
    if (!treeId) return
    for (const id of this.staticBodies.keys()) {
      if (id.includes(treeId) && /tree|trunk/i.test(id)) this.setStaticColliderEnabled(id, visible)
    }
  }

  removeStatic(id: string): void { this.removeStaticBody(id) }

  removeStaticBody(id: string): void {
    if (!this.ensureReady()) return
    this.removeRecord(id)
  }

  spawnDynamicBall(id: string, config: DynamicBallSpawn): boolean {
    if (!this.ensureReady() || !id || !config || !finiteVec3(config.position) ||
      !Number.isFinite(config.radius) || config.radius <= 0) return false
    this.removeDynamicBall(id)
    const body = this.world!.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setUserData({ entityId: id, tag: 'sports-ball' })
      .setLinearDamping(Number.isFinite(config.linearDamping) ? Math.max(0, config.linearDamping!) : .08)
      .setAngularDamping(Number.isFinite(config.angularDamping) ? Math.max(0, config.angularDamping!) : .14)
      .setCcdEnabled(true).setTranslation(...config.position))
    const collider = this.world!.createCollider(RAPIER.ColliderDesc.ball(config.radius)
      .setMass(Number.isFinite(config.mass) && config.mass! > 0 ? config.mass! : .43)
      .setRestitution(Number.isFinite(config.restitution) ? Math.max(0, Math.min(1, config.restitution!)) : .72)
      .setFriction(.42).setCollisionGroups(BALL_GROUPS), body)
    this.balls.set(id, { body, collider, kinematic: false })
    return true
  }

  applyBallImpulse(id: string, impulse: Vec3): void {
    if (!this.ensureReady() || !finiteVec3(impulse)) return
    const ball = this.balls.get(id)
    if (ball && !ball.kinematic) ball.body.applyImpulse({ x: impulse[0], y: impulse[1], z: impulse[2] }, true)
  }

  setBallPose(id: string, position: Vec3, linearVelocity?: Vec3, kinematic = false): void {
    if (!this.ensureReady() || !finiteVec3(position)) return
    const ball = this.balls.get(id)
    if (!ball) return
    const body = ball.body
    if (ball.kinematic !== kinematic) {
      body.setBodyType(kinematic ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic, true)
      ball.kinematic = kinematic
    }
    body.setTranslation({ x: position[0], y: position[1], z: position[2] }, true)
    if (kinematic) body.setNextKinematicTranslation({ x: position[0], y: position[1], z: position[2] })
    if (linearVelocity && finiteVec3(linearVelocity)) body.setLinvel(
      { x: linearVelocity[0], y: linearVelocity[1], z: linearVelocity[2] }, true,
    )
    else if (kinematic) body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.queriesDirty = true
  }

  getBallState(id: string): DynamicBallState | null {
    const ball = this.balls.get(id)
    if (!ball) return null
    const p = ball.body.translation(), q = ball.body.rotation(), v = ball.body.linvel()
    return { position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w],
      velocity: ball.kinematic ? [0, 0, 0] : [v.x, v.y, v.z] }
  }

  removeDynamicBall(id: string): void {
    const ball = this.balls.get(id)
    if (!ball || !this.world) return
    this.world.removeRigidBody(ball.body)
    this.balls.delete(id)
  }

  clearDynamicBalls(): void {
    for (const id of [...this.balls.keys()]) this.removeDynamicBall(id)
  }

  resetDynamicBalls(): void { this.clearDynamicBalls() }

  createRiderMotor() {
    if (!this.world || !this.safety) throw new Error('Physics is not ready')
    // Remote transforms must never emit local camera, HUD or teleport events.
    const motor = new PlayerMotor(this.world,new EventBus(),this.safety)
    const handle = motor.collider.handle
    this.riders.set(handle,motor)
    return {
      stepPlayer:(input: MoveInput,dt: number) => { this.refreshQueries(); return motor.step(input,dt) },
      teleportPlayer:(at: Vec3) => { this.refreshQueries(); motor.teleport(at) },
      dispose:() => {
        if (!this.riders.delete(handle)) return
        motor.dispose()
        const body = motor.collider.parent()
        if (body) this.world?.removeRigidBody(body)
      },
    }
  }

  stepPlayer(input: MoveInput, dt: number): PlayerPhysicsState {
    if (!this.ensureReady()) {
      return { position: [0, 0, 0], velocity: [0, 0, 0], grounded: false, stepDistance: 0, landedImpact: 0 }
    }
    this.refreshQueries()
    return this.player!.step(input, dt)
  }

  teleportPlayer(pos: Vec3, beforeCommit?: (feet: Vec3) => boolean): void {
    if (!this.ensureReady()) return
    this.refreshQueries()
    this.player!.teleport(pos, beforeCommit)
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
    // Balls are gameplay-owned dynamic actors. They must never occlude a
    // demolition ray, landing support ray or camera probe. Gameplay reads
    // their pose through getBallState instead.
    return this.raycastWithFilter(origin, dir, maxDist, ['sports-ball'])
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
      collider => collider.handle !== this.catchPlane!.handle && !this.riders.has(collider.handle) &&
        (!excludeTags?.length || !excludeTags.includes(this.metadata(collider)?.tag ?? '')))
    if (!hit) return null
    const point = ray.pointAt(hit.timeOfImpact)
    const data = this.metadata(hit.collider)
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
    this.clearDynamicBalls()
    this.staticBodies.clear()
    this.groups.clear()
    this.labels.clear()
    this.safety = undefined
    this.catchPlane = undefined
    this.totalTrimeshTriangles = 0
    const player = this.player
    const world = this.world
    this.player = undefined
    this.debris = undefined
    this.world = undefined
    for (const rider of this.riders.values()) rider.dispose()
    this.riders.clear()
    player?.dispose()
    world?.free()
  }
}

export function createPhysicsWorld(bus: IEventBus): PhysicsWorld {
  return new PhysicsWorld(bus)
}
