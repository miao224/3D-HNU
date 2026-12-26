import * as RAPIER from '@dimforge/rapier3d-compat'
import type { Mesh, Object3D } from 'three'
import type { IEventBus } from '../types/events'
import type { DebrisSpawnConfig, IPhysicsWorld, MoveInput, PlayerPhysicsState, RaycastHit } from '../types/physics'
import type { Vec3 } from '../types/world'
import { bakeTrimesh } from './bakeTrimesh'
import { DebrisPool } from './DebrisPool'

interface StaticRecord {
  body: RAPIER.RigidBody
  colliders: RAPIER.Collider[]
}

const RAPierInit: { promise?: Promise<void> } = {}
const UP = { x: 0, y: 1, z: 0 }
const VOID_Y = -45
const FALLBACK = '__safety_ground'
const PLAYER_RADIUS = 0.35
const PLAYER_HALF_HEIGHT = 0.55
const PLAYER_CENTER_Y = PLAYER_RADIUS + PLAYER_HALF_HEIGHT

function finiteVec3(value: Vec3): boolean {
  return value.length === 3 && value.every(Number.isFinite)
}

export class PhysicsWorld implements IPhysicsWorld {
  private rapier!: typeof RAPIER
  private world!: RAPIER.World
  private controller!: RAPIER.KinematicCharacterController
  private playerBody!: RAPIER.RigidBody
  private playerCollider!: RAPIER.Collider
  private debris!: DebrisPool
  private readonly staticBodies = new Map<string, StaticRecord>()
  private position: Vec3 = [0, 0, 0]
  private grounded = false
  private verticalVelocity = 0
  private horizontalVelocity: Vec3 = [0, 0, 0]
  private lastGroundedPosition: Vec3 = [0, 0, 0]
  private coyote = 0
  private jumpBuffer = 0
  private initialized = false
  private disposed = false

  constructor(private readonly bus: IEventBus, private readonly debrisCapacity = 96) {}

  async init(): Promise<void> {
    if (this.disposed) return
    if (!RAPierInit.promise) RAPierInit.promise = RAPIER.init()
    await RAPierInit.promise
    if (this.disposed || this.initialized) return
    this.rapier = RAPIER
    this.world = new RAPIER.World({ x: 0, y: -22, z: 0 })
    this.world.timestep = 1 / 60
    this.debris = new DebrisPool(this.world, RAPIER, this.debrisCapacity)

    this.playerBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(this.position[0], PLAYER_CENTER_Y, this.position[2]))
    this.playerBody.userData = { entityId: 'local-player', tag: 'player' }
    this.playerCollider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_RADIUS)
        .setFriction(0).setCollisionGroups(0x0001_ffff),
      this.playerBody,
    )
    this.controller = this.world.createCharacterController(0.03)
    this.controller.enableAutostep(0.45, 0.25, true)
    this.controller.setMaxSlopeClimbAngle(48 * Math.PI / 180)
    this.controller.setMinSlopeSlideAngle(55 * Math.PI / 180)
    this.controller.enableSnapToGround(0.35)
    this.controller.setUp(UP)
    this.initialized = true
    // Only used before a world supplies its first valid collider. The riverside
    // paths and some south campus walkways are well below the square datum.
    this.registerStaticBox(FALLBACK, [0, -.5, 0], [64, .5, 64], 'safety-ground')
  }

  private ensureReady(): boolean {
    return this.initialized && !!this.world && !!this.controller && !!this.playerBody && !!this.playerCollider && !!this.debris
  }

  private removeRecord(id: string) {
    const previous = this.staticBodies.get(id)
    if (!previous || !this.world) return
    for (const collider of previous.colliders) {
      if (collider.isValid()) this.world.removeCollider(collider, true)
    }
    if (previous.body.isValid()) this.world.removeRigidBody(previous.body)
    this.staticBodies.delete(id)
  }

  private createStaticRecord(id: string, colliders: RAPIER.Collider[], body: RAPIER.RigidBody) {
    const metadata = body.userData as { tag?: string; entityId?: string } | undefined
    body.userData = { ...metadata, entityId: id }
    this.staticBodies.set(id, { body, colliders })
  }

  private refreshQueries() {
    if (!this.world) return
    const timestep = this.world.timestep
    this.world.propagateModifiedBodyPositionsToColliders()
    // Rapier updates its broad phase during World.step. A zero-time refresh keeps
    // a collider raycastable immediately after streaming without advancing gameplay.
    this.world.timestep = 0
    this.world.step()
    this.world.timestep = timestep
  }

  registerStaticTrimesh(id: string, mesh: Mesh): void {
    if (!this.ensureReady()) return
    this.removeRecord(id)
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setUserData({ entityId: id }))
    const colliders: RAPIER.Collider[] = []
    const objects: Object3D[] = []
    mesh.updateWorldMatrix(true, true)
    mesh.traverse(object => { if ((object as Mesh).isMesh) objects.push(object) })
    for (const object of objects) {
      const baked = bakeTrimesh(object as Mesh)
      if (!baked) continue
      try {
        const collider = this.world.createCollider(
          RAPIER.ColliderDesc.trimesh(baked.vertices, baked.indices)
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
    this.refreshQueries()
  }

  registerStaticBox(id: string, pos: Vec3, halfExtents: Vec3, tag?: string): void {
    if (!this.ensureReady() || !finiteVec3(pos) || !finiteVec3(halfExtents)
      || halfExtents.some(value => value <= 0)) return
    this.removeRecord(id)
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed()
      .setUserData({ entityId: id, tag }))
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfExtents[0], halfExtents[1], halfExtents[2])
        .setTranslation(pos[0], pos[1], pos[2]).setFriction(0.85).setRestitution(0),
      body,
    )
    this.createStaticRecord(id, [collider], body)
    this.refreshQueries()
  }

  removeStaticBody(id: string): void {
    if (!this.ensureReady()) return
    this.removeRecord(id)
  }

  stepPlayer(input: MoveInput, dt: number): PlayerPhysicsState {
    if (!this.ensureReady() || !Number.isFinite(dt) || dt <= 0) {
      return { position: [...this.position], velocity: [this.horizontalVelocity[0], this.verticalVelocity, this.horizontalVelocity[2]], grounded: this.grounded }
    }
    const clampedDt = Math.min(dt, 0.05)
    const forward = Math.max(-1, Math.min(1, Number.isFinite(input.forward) ? input.forward : 0))
    const right = Math.max(-1, Math.min(1, Number.isFinite(input.right) ? input.right : 0))
    const yaw = Number.isFinite(input.yaw) ? input.yaw : 0
    const len = Math.hypot(forward, right)
    const nx = len > 1 ? right / len : right
    const nz = len > 1 ? forward / len : forward
    const targetSpeed = input.sprint ? 9.6 : 5.8
    // Forward at yaw 0 is -Z. Normalize keyboard diagonals without slowing analog input.
    const targetX = (Math.cos(yaw) * nx - Math.sin(yaw) * nz) * targetSpeed
    const targetZ = (-Math.sin(yaw) * nx - Math.cos(yaw) * nz) * targetSpeed
    const response = len > 0.001 ? 18 : 24
    const blend = 1 - Math.exp(-response * clampedDt)
    this.horizontalVelocity[0] += (targetX - this.horizontalVelocity[0]) * blend
    this.horizontalVelocity[2] += (targetZ - this.horizontalVelocity[2]) * blend

    this.coyote = this.grounded ? 0.12 : Math.max(0, this.coyote - clampedDt)
    if (input.jump) this.jumpBuffer = 0.12
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - clampedDt)
    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0)) {
      this.verticalVelocity = 8.2
      this.grounded = false
      this.coyote = 0
      this.jumpBuffer = 0
    } else if (!this.grounded) {
      this.verticalVelocity += -22 * clampedDt
    } else {
      this.verticalVelocity = Math.min(0, this.verticalVelocity)
    }

    const desired = {
      x: this.horizontalVelocity[0] * clampedDt,
      // Keep a small downward probe while walking. Rapier only snaps on a
      // downward motion, otherwise descending slopes alternate airborne frames.
      y: this.grounded ? -0.012 : this.verticalVelocity * clampedDt,
      z: this.horizontalVelocity[2] * clampedDt,
    }
    this.controller.computeColliderMovement(this.playerCollider, desired, undefined, undefined,
      collider => collider !== this.playerCollider)
    const movement = this.controller.computedMovement()
    this.playerBody.setNextKinematicTranslation({
      x: this.playerBody.translation().x + movement.x,
      y: this.playerBody.translation().y + movement.y,
      z: this.playerBody.translation().z + movement.z,
    })
    this.world.propagateModifiedBodyPositionsToColliders()
    const translation = this.playerBody.translation()
    this.position = [
      Math.round(translation.x * 1e6) / 1e6,
      Math.round((translation.y - PLAYER_CENTER_Y) * 1e6) / 1e6,
      Math.round(translation.z * 1e6) / 1e6,
    ]
    // At 165 Hz the first jump step is only 4.9 cm. Rapier can still report
    // a contact with the floor, which must not cancel the upward velocity.
    this.grounded = this.verticalVelocity <= 0 && this.controller.computedGrounded()
    if (this.verticalVelocity > 0 && movement.y < desired.y * .1) this.verticalVelocity = 0
    if (this.position[1] < VOID_Y) {
      this.teleportPlayer(this.lastGroundedPosition)
    } else if (this.grounded) {
      // The rounded foot can roll partway over a ledge while the controller
      // still reports a contact. Only save points with ground under the centre.
      const [x, y, z] = this.position
      const [a, b, c] = this.lastGroundedPosition
      if (Math.hypot(x - a, y - b, z - c) > .6) {
        const support = this.raycast([x, y + .3, z], [0, -1, 0], .54)
        if (support && support.normal[1] > .65 && support.tag !== 'debris' && support.tag !== 'destructible') {
          this.lastGroundedPosition = [...this.position]
        }
      }
      if (this.verticalVelocity < 0) this.verticalVelocity = 0
    }
    const velocity: Vec3 = [this.horizontalVelocity[0], this.verticalVelocity, this.horizontalVelocity[2]]
    const state = { position: [...this.position] as Vec3, velocity, grounded: this.grounded }
    this.bus.emit('physics:player', state)
    return state
  }

  teleportPlayer(pos: Vec3): void {
    if (!finiteVec3(pos) || pos[1] < VOID_Y || !this.ensureReady()) return
    this.position = [...pos]
    this.lastGroundedPosition = [...pos]
    this.verticalVelocity = 0
    this.horizontalVelocity = [0, 0, 0]
    // Give a freshly teleported spawn one coyote window so jump input arriving
    // on the same frame as a landmark transition is not lost before grounding.
    this.coyote = 0.12
    this.jumpBuffer = 0
    this.grounded = false
    this.playerBody.setTranslation({ x: pos[0], y: pos[1] + PLAYER_CENTER_Y, z: pos[2] }, true)
    this.playerBody.setNextKinematicTranslation({ x: pos[0], y: pos[1] + PLAYER_CENTER_Y, z: pos[2] })
    this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.world.propagateModifiedBodyPositionsToColliders()
    this.bus.emit('physics:teleported', [...pos])
  }

  raycast(origin: Vec3, dir: Vec3, maxDist: number): RaycastHit | null {
    if (!this.ensureReady() || !finiteVec3(origin) || !finiteVec3(dir) || !Number.isFinite(maxDist) || maxDist <= 0) return null
    const length = Math.hypot(...dir)
    if (length < 1e-8) return null
    const ray = new RAPIER.Ray(
      { x: origin[0], y: origin[1], z: origin[2] },
      { x: dir[0] / length, y: dir[1] / length, z: dir[2] / length },
    )
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, undefined, this.playerCollider)
    if (!hit) return null
    const point = ray.pointAt(hit.timeOfImpact)
    const metadata = hit.collider.parent()?.userData as { tag?: string; entityId?: string } | undefined
    return {
      point: [point.x, point.y, point.z],
      normal: [hit.normal.x, hit.normal.y, hit.normal.z],
      distance: hit.timeOfImpact,
      tag: metadata?.tag,
      entityId: metadata?.entityId,
    }
  }

  spawnDebris(configs: DebrisSpawnConfig[]): void {
    if (!this.ensureReady()) return
    this.debris.spawn(configs)
  }

  clearDebris(): void { this.debris?.clear() }

  step(dt: number, debrisMeshes?: Mesh[]): void {
    if (!this.ensureReady() || !Number.isFinite(dt) || dt <= 0) return
    this.world.timestep = Math.min(dt, 0.05)
    this.world.step()
    this.debris.sync(Math.min(dt, 0.05), debrisMeshes)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.world) {
      if (this.controller) this.world.removeCharacterController(this.controller)
      this.world.free()
    }
    this.staticBodies.clear()
    this.initialized = false
  }
}

export function createPhysicsWorld(bus: IEventBus): IPhysicsWorld {
  return new PhysicsWorld(bus)
}
