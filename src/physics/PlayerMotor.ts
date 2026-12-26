import * as RAPIER from '@dimforge/rapier3d-compat'
import type { IEventBus } from '../types/events'
import type { MoveInput, PlayerPhysicsState, RaycastHit } from '../types/physics'
import type { SurfaceMaterial, Vec3 } from '../types/world'
import { FIXED_DT, FixedClock } from './FixedClock'

const RADIUS = .35
const HALF_HEIGHT = .55
const CENTRE = RADIUS + HALF_HEIGHT
const CLEARANCE = .03
const MAX_SUBSTEP_DIST = .18
const GROUND_GRACE = .08
const IDLE_SPEED = .08
const VOID_Y = -45
const GHOST_MIN: Vec3 = [-420, -24, -450]
const GHOST_MAX: Vec3 = [1180, 220, 450]
const SOLIDS = RAPIER.QueryFilterFlags.ONLY_FIXED | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS

function axis(value = 0) {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0
}

/** The motor owns the simulation position. Rendering never feeds a lerped pose back to Rapier. */
export class PlayerMotor {
  readonly collider: RAPIER.Collider
  private readonly body: RAPIER.RigidBody
  private readonly controller: RAPIER.KinematicCharacterController
  private readonly clock = new FixedClock()
  private position: Vec3 = [0, 0, 0]
  private previous: Vec3 = [0, 0, 0]
  private renderY = 0
  private lastSafe: Vec3 = [0, 0, 0]
  private ghost = false
  private downed = false
  private grounded = false
  private supported = false
  private groundGrace = 0
  private coyote = 0
  private jumpBuffer = 0
  private readonly drive: Vec3 = [0, 0, 0]
  private pushX = 0
  private pushZ = 0
  private readonly velocity: Vec3 = [0, 0, 0]
  private stepDistance = 0
  private landedImpact = 0
  private surface?: SurfaceMaterial
  private checkGroundOnNextTick = false
  private awaitingGround = false
  private awaitingGroundTimer = 0
  private disposed = false

  constructor(
    private readonly world: RAPIER.World,
    private readonly bus: IEventBus,
    private readonly supportRay: (origin: Vec3, length: number) => RaycastHit | null,
  ) {
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(0, CENTRE, 0).setUserData({ entityId: 'local-player', tag: 'player' }))
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF_HEIGHT, RADIUS)
      .setFriction(0).setCollisionGroups(0x0001_ffff), this.body)
    // Leave 2 mm between the resting capsule and the sweep margin. A sweep
    // exactly at the contact tolerance can stall on a large coplanar triangle.
    this.controller = world.createCharacterController(CLEARANCE - .002)
    this.controller.enableAutostep(.38, .28, true)
    this.controller.setMaxSlopeClimbAngle(48 * Math.PI / 180)
    this.controller.setMinSlopeSlideAngle(55 * Math.PI / 180)
    this.controller.enableSnapToGround(.35)
  }

  private syncBody() {
    const [x, y, z] = this.position
    // Each sweep must start at the *resolved* endpoint of the last one.
    // setNextKinematicTranslation alone only takes effect on World.step().
    this.body.setTranslation({ x, y: y + CENTRE, z }, true)
    this.world.propagateModifiedBodyPositionsToColliders()
  }

  private resetMotion() {
    this.clock.reset()
    this.drive.fill(0)
    this.velocity.fill(0)
    this.pushX = this.pushZ = this.coyote = this.jumpBuffer = this.groundGrace = 0
    this.stepDistance = this.landedImpact = 0
    this.supported = this.grounded = false
    this.surface = undefined
    this.checkGroundOnNextTick = false
    this.awaitingGround = false
    this.awaitingGroundTimer = 0
    this.previous = [...this.position]
    this.renderY = this.position[1]
    this.syncBody()
  }

  private hasGroundBelow(pos: Vec3): boolean {
    return this.supportRay([pos[0], pos[1] + 1.0, pos[2]], 45) !== null
  }

  teleport(pos: Vec3) {
    if (!pos.every(Number.isFinite) || pos.length !== 3 || (!this.ghost && pos[1] < VOID_Y)) return
    this.position = [...pos]
    if (this.ghost) this.clampFlight()
    else this.lastSafe = [...pos]
    this.resetMotion()
    // Accept a jump on the first tick of a landmark transition.
    if (!this.ghost) {
      this.coyote = .12
      // Defer wait-for-ground probe until the first physics tick after teleport.
      this.checkGroundOnNextTick = true
    }
    this.bus.emit('physics:teleported', [...this.position])
  }

  setGhostMode(enabled: boolean) {
    if (this.ghost === enabled) return
    this.ghost = enabled
    this.collider.setEnabled(!enabled)
    if (enabled) this.clampFlight()
    else if (this.world.intersectionWithShape(this.body.translation(), this.body.rotation(),
      this.collider.shape, SOLIDS, undefined, this.collider)) {
      // A spectator can be inside a wall when the round ends.
      this.teleport(this.lastSafe)
      return
    }
    this.resetMotion()
  }

  setDownedMode(enabled: boolean) {
    if (this.downed === enabled) return
    this.downed = enabled
    if (enabled) this.jumpBuffer = 0
  }

  applyImpulse(impulse: Vec3) {
    if (this.ghost || impulse.length !== 3 || !impulse.every(Number.isFinite)) return
    // Bound extreme inputs so even stacked blasts have a finite sweep budget.
    const x = this.pushX + impulse[0], z = this.pushZ + impulse[2]
    const limit = 180 / Math.max(180, Math.hypot(x, z))
    this.pushX = x * limit
    this.pushZ = z * limit
    this.drive[1] = Math.max(-65, Math.min(65, this.drive[1] + impulse[1]))
    if (this.drive[1] > 0) this.leaveGround()
  }

  private leaveGround() {
    this.supported = this.grounded = false
    this.groundGrace = this.coyote = this.jumpBuffer = 0
  }

  private tryJump() {
    if (this.jumpBuffer > 0 && (this.supported || this.coyote > 0)) {
      this.drive[1] = 8.2
      this.leaveGround()
    }
  }

  step(input: MoveInput, dt: number): PlayerPhysicsState {
    this.stepDistance = this.landedImpact = 0
    if (input.ghostMode !== undefined) this.setGhostMode(input.ghostMode)
    if (input.downed !== undefined) this.setDownedMode(input.downed)
    const advance = Number.isFinite(dt) && dt > 0
    if (advance && input.jump && !this.downed && !this.ghost) {
      // Sample edges even on render frames shorter than one fixed tick.
      this.jumpBuffer = .12
      this.tryJump()
    }
    const ticks = this.clock.advance(dt)
    if (ticks) {
      const target = this.targetVelocity(input)
      for (let i = 0; i < ticks; i++) {
        this.previous[0] = this.position[0]
        this.previous[1] = this.renderY
        this.previous[2] = this.position[2]
        if (this.ghost) this.fly(target)
        else this.walk(target)
        if (this.position[1] < VOID_Y) {
          this.teleport(this.lastSafe)
          break
        }
      }
    }
    const alpha = this.clock.alpha
    const [x, y, z] = this.previous
    const state: PlayerPhysicsState = {
      position: [
        x + (this.position[0] - x) * alpha,
        y + (this.renderY - y) * alpha,
        z + (this.position[2] - z) * alpha,
      ],
      velocity: [...this.velocity], grounded: this.grounded,
      stepDistance: this.stepDistance, landedImpact: this.landedImpact, surface: this.surface,
    }
    if (advance) this.bus.emit('physics:player', state)
    return state
  }

  private targetVelocity(input: MoveInput): Vec3 {
    const yaw = Number.isFinite(input.yaw) ? input.yaw : 0
    const pitch = this.ghost && Number.isFinite(input.pitch) ? input.pitch! : 0
    const right = axis(input.right), forward = axis(input.forward)
    const horizontal = forward * Math.cos(pitch)
    const x = Math.cos(yaw) * right - Math.sin(yaw) * horizontal
    const z = -Math.sin(yaw) * right - Math.cos(yaw) * horizontal
    const y = this.ghost ? Math.sin(pitch) * forward + axis(input.flyUp) : 0
    const speed = this.ghost ? (input.sprint ? 16 : 8) : this.downed ? 1.8 : input.sprint ? 9.6 : 5.8
    const scale = speed / Math.max(1, Math.hypot(x, y, z))
    return [x * scale, y * scale, z * scale]
  }

  private clampFlight() {
    for (let i = 0; i < 3; i++) {
      const p = this.position[i]
      this.position[i] = Math.max(GHOST_MIN[i], Math.min(GHOST_MAX[i], p))
      if (p !== this.position[i]) this.drive[i] = 0
    }
  }

  private fly(target: Vec3) {
    const blend = 1 - Math.exp(-15 * FIXED_DT)
    for (let i = 0; i < 3; i++) {
      this.drive[i] += (target[i] - this.drive[i]) * blend
      if (!target[i] && Math.abs(this.drive[i]) < .01) this.drive[i] = 0
      this.position[i] += this.drive[i] * FIXED_DT
    }
    this.clampFlight()
    this.renderY = this.position[1]
    for (let i = 0; i < 3; i++) this.velocity[i] = this.drive[i]
    this.syncBody()
  }

  private walk(target: Vec3) {
    if (this.checkGroundOnNextTick) {
      this.checkGroundOnNextTick = false
      if (!this.hasGroundBelow(this.position)) {
        this.awaitingGround = true
        this.awaitingGroundTimer = 1.5
      }
    }
    if (this.awaitingGround) {
      const movingIntent = Math.hypot(target[0], target[2]) >= IDLE_SPEED
      if (this.hasGroundBelow(this.position) || movingIntent || this.jumpBuffer > 0 || this.awaitingGroundTimer <= 0) {
        this.awaitingGround = false
        this.awaitingGroundTimer = 0
      } else {
        this.awaitingGroundTimer = Math.max(0, this.awaitingGroundTimer - FIXED_DT)
        this.drive.fill(0)
        this.velocity.fill(0)
        this.supported = true
        this.grounded = true
        this.renderY = this.position[1]
        this.syncBody()
        return
      }
    }
    this.tryJump()
    this.jumpBuffer = Math.max(0, this.jumpBuffer - FIXED_DT)
    this.coyote = Math.max(0, this.coyote - FIXED_DT)
    const moving = Math.hypot(target[0], target[2]) >= IDLE_SPEED
    const blend = 1 - Math.exp(-(moving ? 18 : 24) * FIXED_DT)
    this.drive[0] += (target[0] - this.drive[0]) * blend
    this.drive[2] += (target[2] - this.drive[2]) * blend
    if (Math.hypot(this.drive[0], this.drive[2]) < IDLE_SPEED) this.drive[0] = this.drive[2] = 0
    const vx = this.drive[0] + this.pushX, vz = this.drive[2] + this.pushZ
    const speed = Math.hypot(vx, vz)
    const idle = speed < IDLE_SPEED
    const wasGrounded = this.grounded
    const count = Math.ceil(Math.max(1, speed * FIXED_DT / MAX_SUBSTEP_DIST))
    const dt = FIXED_DT / count
    const startX = this.position[0], startZ = this.position[2]

    for (let step = 0; step < count; step++) {
      if (!this.supported) this.drive[1] = Math.max(-65, this.drive[1] - 22 * dt)
      const dy = this.supported ? -.0005 : this.drive[1] * dt
      this.controller.computeColliderMovement(this.collider,
        { x: idle ? 0 : vx * dt, y: dy, z: idle ? 0 : vz * dt }, SOLIDS)
      const motion = this.controller.computedMovement()
      if (dy > 0 && motion.y < dy * .1) this.drive[1] = 0
      if (Math.hypot(motion.x, motion.z) >= IDLE_SPEED * dt && !(idle && this.grounded)) {
        this.position[0] += motion.x
        this.position[2] += motion.z
      }
      const previousY = this.position[1]
      this.position[1] += motion.y
      this.resolveGround(dt, previousY)
      this.syncBody()
    }

    const dx = this.position[0] - startX, dz = this.position[2] - startZ
    const distance = Math.hypot(dx, dz)
    // Animation and footsteps follow measured motion, including sliding along
    // a wall. Holding W against a railing should leave the character at rest.
    const stopped = distance < IDLE_SPEED * FIXED_DT
    this.velocity[0] = stopped ? 0 : dx / FIXED_DT
    this.velocity[2] = stopped ? 0 : dz / FIXED_DT
    this.velocity[1] = this.grounded ? 0 : this.drive[1]
    if (!stopped && wasGrounded && this.grounded) this.stepDistance += distance
    // Cancel the part of a blast stopped by a wall, retaining tangential slide.
    const lostX = vx - this.velocity[0], lostZ = vz - this.velocity[2]
    const lossSq = lostX * lostX + lostZ * lostZ
    if (lossSq > 1) {
      const blocked = Math.max(0, (this.pushX * lostX + this.pushZ * lostZ) / lossSq)
      this.pushX -= blocked * lostX
      this.pushZ -= blocked * lostZ
    }
    const drag = Math.exp(-(this.grounded ? 6.2 : 1.35) * FIXED_DT)
    this.pushX *= drag
    this.pushZ *= drag
    if (Math.hypot(this.pushX, this.pushZ) < IDLE_SPEED) this.pushX = this.pushZ = 0

    const delta = this.position[1] - this.renderY
    if (wasGrounded && this.grounded && Math.abs(delta) < .065) {
      if (Math.abs(delta) > .0005) this.renderY += delta * (1 - Math.exp(-32 * FIXED_DT))
    } else this.renderY = this.position[1]
  }

  private resolveGround(dt: number, previousY: number) {
    const [x, y, z] = this.position
    const falling = this.drive[1] <= 0
    const contact = falling && this.controller.computedGrounded()
    // Include the downward sweep, since a wall's snap-to-ground can otherwise
    // put the starting point of this ray just inside the floor.
    const drop = Math.max(0, previousY - y)
    const support = falling && (contact || this.grounded) ? this.supportRay([x, y + drop + .08, z], .19 + drop) : null
    const floorY = support ? support.point[1] + CLEARANCE : y
    const flat = !!support && support.normal[1] > .9995 && floorY > y - .042 && floorY < y + drop + .042
    // Rapier alternates tiny separation nudges on adjacent triangles. Use a
    // stable centre height on flat tiles, retaining the capsule result on slopes.
    if (flat) this.position[1] = Math.round(floorY * 1e5) / 1e5
    this.supported = contact || flat
    if (this.supported) {
      if (!this.grounded) this.landedImpact = Math.max(this.landedImpact, -this.drive[1])
      this.drive[1] = 0
      this.coyote = .12
      this.groundGrace = GROUND_GRACE
      if (support && support.normal[1] > .65) {
        const tag = support.tag
        this.surface = tag === 'stone' || tag === 'grass' || tag === 'wood' || tag === 'tile' || tag === 'road' ? tag : undefined
        if (tag !== 'destructible' && Math.hypot(x - this.lastSafe[0], y - this.lastSafe[1], z - this.lastSafe[2]) > .6) {
          this.lastSafe = [...this.position]
        }
      }
    } else {
      this.groundGrace = Math.max(0, this.groundGrace - dt)
    }
    // Grace affects the pose only. Gravity continues immediately off a ledge.
    this.grounded = this.supported || (falling && this.groundGrace > 0)
    if (!this.grounded) this.surface = undefined
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    try {
      this.world.removeCharacterController(this.controller)
    } catch {
      // Ignore already-freed character controller handle.
    }
  }
}
