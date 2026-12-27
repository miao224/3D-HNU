import * as RAPIER from '@dimforge/rapier3d-compat'
import type { AppEventMap, IEventBus } from '../types/events'
import type { MoveInput, PlayerPhysicsState } from '../types/physics'
import type { SurfaceMaterial, Vec3 } from '../types/world'
import { FIXED_DT, FixedClock } from './FixedClock'
import {
  CENTRE, CLEARANCE, HALF_HEIGHT, MAX_SLOPE, MAX_STEP, RADIUS, SNAP, SOLIDS,
  type Landing, type Walkability,
} from './Walkability'

// Each sprint tick is at least two swept moves, including on hitch frames.
const MAX_SUBSTEP_DIST = .1
const GROUND_GRACE = .08
const IDLE_SPEED = .08
const GHOST_MIN: Vec3 = [-420, -24, -450]
const GHOST_MAX: Vec3 = [1180, 220, 450]

interface Transfer {
  destination: Vec3
  elapsed: number
  readyTime: number
  beforeCommit?: (feet: Vec3) => boolean
}

type Rescue = AppEventMap['physics:void-rescue']

function material(tag?: string): SurfaceMaterial | undefined {
  return tag === 'stone' || tag === 'grass' || tag === 'wood' || tag === 'tile' || tag === 'road' ? tag : undefined
}

function axis(value = 0) {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0
}

function boost(value = 1, limit: number) {
  return Number.isFinite(value) ? Math.max(1, Math.min(limit, value)) : 1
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
  private readonly lastSafe: Landing[] = []
  private pending?: Transfer
  private recovery?: Omit<Rescue, 'to'>
  private blockedDirection?: Vec3
  private edge?: Vec3
  private active = false
  private stableTime = 0
  private lastSupportY = 0
  private unsupportedTime = 0
  private airbornePack = false
  private ghost = false
  private downed = false
  private grounded = false
  private supported = false
  private groundGrace = 0
  private coyote = 0
  private jumpBuffer = 0
  private jumpMultiplier = 1
  private readonly drive: Vec3 = [0, 0, 0]
  private pushX = 0
  private pushZ = 0
  private readonly velocity: Vec3 = [0, 0, 0]
  private stepDistance = 0
  private landedImpact = 0
  private surface?: SurfaceMaterial
  private disposed = false

  constructor(
    private readonly world: RAPIER.World,
    private readonly bus: IEventBus,
    private readonly safety: Walkability,
  ) {
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(0, CENTRE, 0).setUserData({ entityId: 'local-player', tag: 'player' }))
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF_HEIGHT, RADIUS)
      .setFriction(0).setCollisionGroups(0x0001_ffff), this.body)
    // Leave 2 mm between the resting capsule and the sweep margin. A sweep
    // exactly at the contact tolerance can stall on a large coplanar triangle.
    this.controller = world.createCharacterController(CLEARANCE - .002)
    this.controller.enableAutostep(MAX_STEP, .28, false)
    this.controller.setMaxSlopeClimbAngle(MAX_SLOPE)
    this.controller.setMinSlopeSlideAngle(55 * Math.PI / 180)
    this.controller.enableSnapToGround(SNAP)
  }

  private syncBody() {
    const [x, y, z] = this.position
    // Each sweep must start at the *resolved* endpoint of the last one.
    // setNextKinematicTranslation alone only takes effect on World.step().
    this.body.setTranslation({ x, y: y + CENTRE, z }, true)
    this.world.propagateModifiedBodyPositionsToColliders()
  }

  private resetMotion(landing?: Landing) {
    this.clock.reset()
    this.drive.fill(0)
    this.velocity.fill(0)
    this.pushX = this.pushZ = this.jumpBuffer = 0
    this.stepDistance = this.landedImpact = this.stableTime = this.unsupportedTime = 0
    this.airbornePack = false
    this.active = this.ghost || !!landing
    this.supported = this.grounded = !!landing
    this.surface = material(landing?.tag)
    this.coyote = landing ? .12 : 0
    this.groundGrace = landing ? GROUND_GRACE : 0
    if (landing) this.position = [...landing.feet]
    this.previous = [...this.position]
    this.lastSupportY = this.renderY = this.position[1]
    this.syncBody()
  }

  get streamingTarget() {
    return this.pending?.destination ?? (this.recovery ? this.safety.arena?.spawnPosition ?? this.safety.square : this.edge)
  }

  private remember(landing: Landing) {
    const last = this.lastSafe[0]?.feet
    const [x, y, z] = landing.feet
    if (last && Math.hypot(x - last[0], y - last[1], z - last[2]) < .6) this.lastSafe[0] = landing
    else {
      this.lastSafe.unshift(landing)
      if (this.lastSafe.length > 4) this.lastSafe.pop()
    }
  }

  private verifiedAnchor(): Landing | undefined {
    for (const saved of this.lastSafe) {
      const current = this.safety.validate(saved.feet)
      if (current && current.room === saved.room && Math.abs(current.feet[1] - saved.feet[1]) < .1) return current
    }
    // This independent fallback never ages out of the four walking anchors.
    const start = this.safety.arena?.spawnPosition ?? this.safety.square
    return this.safety.validate(start) ?? this.safety.nearby(start)
  }

  private finishRecovery() {
    const landing = this.verifiedAnchor()
    if (!landing) return // Stay suspended if even the core chunk is reloading.
    const rescue = this.recovery!
    this.recovery = undefined
    this.resetMotion(landing)
    this.remember(landing)
    this.bus.emit('physics:void-rescue', { ...rescue, to: [...landing.feet] })
  }

  private recover(reason: Rescue['reason'], target: Vec3) {
    this.recovery = { from: [...this.position], reason }
    // Holding W through a rescue must not run off the same edge forever.
    if (Math.hypot(target[0], target[2]) > IDLE_SPEED) this.blockedDirection = target
    this.resetMotion()
    this.finishRecovery()
    if (this.recovery) this.bus.emit('ui:toast', { level: 'info', text: '正在恢复安全落点…' })
  }

  private cancelTransfer() {
    this.pending = undefined
    const origin = this.safety.validate(this.position)
    if (origin) this.resetMotion(origin)
    else this.recover('unsafe-teleport', [0, 0, 0])
  }

  private commit(landing: Landing, beforeCommit?: Transfer['beforeCommit']) {
    if (beforeCommit && !beforeCommit([...landing.feet])) {
      if (this.pending) this.cancelTransfer()
      return
    }
    this.pending = this.recovery = this.blockedDirection = this.edge = undefined
    this.resetMotion(landing)
    this.remember(landing)
    this.bus.emit('physics:teleported', [...this.position])
  }

  teleport(pos: Vec3, beforeCommit?: Transfer['beforeCommit']) {
    if (pos.length !== 3 || !pos.every(Number.isFinite) || (!this.ghost && !this.safety.allowed(pos))) {
      this.bus.emit('ui:toast', { level: 'warning', text: '目的地超出可通行范围，已取消传送' })
      return
    }
    if (this.ghost) {
      if (beforeCommit && !beforeCommit([...pos])) return
      this.position = [...pos]
      this.clampFlight()
      this.resetMotion()
      this.bus.emit('physics:teleported', [...this.position])
      return
    }
    const landing = this.safety.validate(pos)
    if (landing) return this.commit(landing, beforeCommit)

    // World delivery and Rapier registration can happen on different frames.
    // Keep the old body and the camera at a rechecked anchor, never at pos.
    this.pending = { destination: [...pos], beforeCommit, elapsed: 0, readyTime: 0 }
    const current = this.supported ? this.safety.validate(this.position) : undefined
    this.resetMotion(current ?? this.verifiedAnchor())
    this.safety.campus.setPlayerPositionForStreaming?.(this.pending.destination)
    this.bus.emit('ui:toast', { level: 'info', text: '正在加载目的地，确认安全落点…' })
  }

  private updateTransfer(dt: number) {
    const request = this.pending!
    const { destination, beforeCommit } = request
    request.elapsed += dt
    if (this.safety.allowed(destination) && this.safety.ready(destination)) {
      const landing = this.safety.validate(destination)
      if (landing) return this.commit(landing, beforeCommit)
      request.readyTime += dt
      if (request.readyTime >= 1) {
        const nearby = this.safety.nearby(destination)
        if (nearby) return this.commit(nearby, beforeCommit)
      }
    } else request.readyTime = 0
    if (request.readyTime < 1 && request.elapsed < 12 && this.safety.allowed(destination)) return
    this.cancelTransfer()
    this.bus.emit('ui:toast', { level: 'warning', text: '目的地暂时没有安全落点，已取消传送' })
  }

  setGhostMode(enabled: boolean) {
    if (this.ghost === enabled) return
    this.ghost = enabled
    this.pending = this.recovery = this.blockedDirection = this.edge = undefined
    this.collider.setEnabled(!enabled)
    if (enabled) {
      this.clampFlight()
      this.resetMotion()
    } else {
      // Flight never provides an anchor. The round may also request a saved
      // corporeal position immediately after this transition.
      const landing = this.safety.validate(this.position) ?? this.verifiedAnchor()
      if (landing) this.resetMotion(landing)
      else this.recover('unsafe-teleport', [0, 0, 0])
    }
  }

  setDownedMode(enabled: boolean) {
    if (this.downed === enabled) return
    this.downed = enabled
    if (enabled) this.jumpBuffer = 0
  }

  applyImpulse(impulse: Vec3) {
    if (this.ghost || this.pending || !this.active || impulse.length !== 3 || !impulse.every(Number.isFinite)) return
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
      this.drive[1] = 8.2 * this.jumpMultiplier
      this.leaveGround()
    }
  }

  step(input: MoveInput, dt: number): PlayerPhysicsState {
    this.stepDistance = this.landedImpact = 0
    if (input.ghostMode !== undefined) this.setGhostMode(input.ghostMode)
    if (input.downed !== undefined) this.setDownedMode(input.downed)
    this.jumpMultiplier = this.ghost || this.downed ? 1 : boost(input.jumpMultiplier, 1.45)
    const advance = Number.isFinite(dt) && dt > 0
    const held = !!this.pending || !!this.recovery || !this.active
    if (this.pending && advance) this.updateTransfer(Math.min(dt, 1))
    else if (this.recovery && advance) this.finishRecovery()
    const rooted = input.rooted && !this.ghost
    if (rooted) {
      this.drive[0] = this.drive[2] = this.pushX = this.pushZ = this.jumpBuffer = 0
      input = { ...input, forward: 0, right: 0, jump: false, jetpack: undefined }
    }
    if (!held && advance && input.jump && !this.downed && !this.ghost) {
      // Sample edges even on render frames shorter than one fixed tick.
      this.jumpBuffer = .12
      this.tryJump()
    }
    const ticks = held ? 0 : this.clock.advance(dt)
    if (ticks) {
      const target = this.targetVelocity(input)
      for (let i = 0; i < ticks; i++) {
        this.previous[0] = this.position[0]
        this.previous[1] = this.renderY
        this.previous[2] = this.position[2]
        if (this.ghost) this.fly(target)
        else if (!this.walk(target, this.downed ? undefined : input.jetpack)) break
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
    const speed = this.ghost ? (input.sprint ? 16 : 8) : this.downed ? 1.8
      : (input.sprint ? 9.6 : 5.8) * boost(input.speedMultiplier, 1.3)
    const airSpeed = !this.grounded && !this.downed && !this.ghost ? boost(input.jetpack?.airSpeed, 1.2) : 1
    const scale = speed * airSpeed / Math.max(1, Math.hypot(x, y, z))
    const blocked = this.blockedDirection
    if (blocked) {
      const dot = x * blocked[0] + z * blocked[2]
      if (dot > .92 * Math.hypot(x, z) * Math.hypot(blocked[0], blocked[2])) return [0, 0, 0]
      this.blockedDirection = undefined
    }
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

  private walk(target: Vec3, pack?: MoveInput['jetpack']): boolean {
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
    const count = Math.max(1, Math.ceil(Math.hypot(speed, this.drive[1]) * FIXED_DT / MAX_SUBSTEP_DIST))
    const dt = FIXED_DT / count
    const startX = this.position[0], startZ = this.position[2]

    if (this.edge && this.safety.loaded(this.edge[0], this.edge[2]) && this.safety.hasFloorBelow(this.edge)) {
      this.edge = this.blockedDirection = undefined
    }
    if (!idle && this.safety.campus.getChunkColliderReady) {
      const x = startX + vx / speed * 1.5, z = startZ + vz / speed * 1.5
      if (this.safety.inside(x, z) && !this.safety.loaded(x, z)) {
        if (!this.edge) this.bus.emit('ui:toast', { level: 'info', text: '正在加载前方区域…' })
        this.edge = [x, this.position[1], z]
      } else if (!this.blockedDirection) this.edge = undefined
    }
    if (pack && !this.supported && Math.hypot(startX, startZ) > 16.8) this.airbornePack = true
    const floor = pack && !this.supported
      ? this.safety.campus.getGroundHeightAt?.(startX, startZ, this.position[1]+.1) ?? this.lastSupportY
      : this.lastSupportY
    for (let step = 0; step < count; step++) {
      if (!this.supported) {
        const headroom = pack ? floor + pack.ceiling - this.position[1] : 0
        if (pack?.thrust && this.airbornePack && headroom > 0) {
          this.drive[1] = Math.min(9, headroom * 2.2, this.drive[1] + 24 * dt)
        } else {
          this.drive[1] = Math.max(pack ? -7 : -65, this.drive[1] - 22 * dt)
          if (pack && headroom <= 0) this.drive[1] = Math.min(0, this.drive[1])
        }
      }
      const dy = this.supported ? -.0005 : this.drive[1] * dt
      this.controller.computeColliderMovement(this.collider,
        { x: idle ? 0 : vx * dt, y: dy, z: idle ? 0 : vz * dt }, SOLIDS)
      const motion = this.controller.computedMovement()
      if (dy > 0 && motion.y < dy * .1) this.drive[1] = 0
      if (Math.hypot(motion.x, motion.z) >= IDLE_SPEED * dt && !(idle && this.grounded)) {
        // Reject the horizontal part of a sweep crossing a curtain. Never
        // warp to a ground anchor at altitude. Keep the flight guard active
        // through a timed expiry, a stun or a disguise until touchdown.
        const nx = this.position[0] + motion.x, nz = this.position[2] + motion.z
        const arena = this.safety.arena
        const inArena = !arena || Math.hypot(nx - arena.center[0], nz - arena.center[2]) <= arena.radius - RADIUS
        const inMap = !pack || this.safety.inside(nx, nz) && this.safety.loaded(nx, nz)
        if (inArena && inMap && (!this.airbornePack || Math.hypot(nx, nz) > 16.8)) {
          this.position[0] = nx
          this.position[2] = nz
        } else {
          this.drive[0] = this.drive[2] = this.pushX = this.pushZ = 0
        }
      }
      const previousY = this.position[1]
      this.position[1] += motion.y
      const [x, y, z] = this.position
      if (!this.safety.inside(x, z) || !Number.isFinite(y)) {
        this.recover('out-of-bounds', target)
        return false
      }
      if (!this.safety.loaded(x, z)) {
        this.edge = [...this.position]
        this.recover('unloaded', target)
        return false
      }
      if (y <= this.safety.catchY + .1) {
        this.recover('void', target)
        return false
      }
      this.resolveGround(dt, previousY)
      if (this.supported) this.airbornePack = false
      if (!this.supported && this.drive[1] < 0) {
        this.unsupportedTime += dt
        // Bridge narrow seams and complete jump arcs. Look all the way down
        // for legitimate lower storeys before treating a descent as a void.
        if (this.unsupportedTime > .14 && y < this.lastSupportY - .25 && !this.safety.hasFloorBelow(this.position)) {
          this.recover('void', target)
          return false
        }
      }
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
    if (wasGrounded && this.grounded && Math.abs(delta) < MAX_STEP) {
      // Never smooth a foot through a rising tread. Limit downhill lag too.
      if (Math.abs(delta) > .0005) this.renderY = this.position[1] - Math.max(-.018, Math.min(0, delta * Math.exp(-32 * FIXED_DT)))
    } else this.renderY = this.position[1]
    return true
  }

  private resolveGround(dt: number, previousY: number) {
    const [x, y, z] = this.position
    const falling = this.drive[1] <= 0
    const contact = falling && this.controller.computedGrounded()
    // Include the downward sweep, since a wall's snap-to-ground can otherwise
    // put the starting point of this ray just inside the floor.
    const drop = Math.max(0, previousY - y)
    const support = falling && (contact || this.grounded) ? this.safety.supportRay([x, y + drop + .08, z], .31 + drop) : null
    const floorY = support ? support.point[1] + CLEARANCE : y
    // The leading hemisphere meets a ramp before the centre ray leaves
    // the flat apron. Never undo that lift by snapping back into the ramp.
    const flat = !!support && support.normal[1] > .9995 && floorY > y - .0005 && floorY < y + drop + .042
    // Rapier alternates tiny separation nudges on adjacent triangles. Use a
    // stable centre height on flat tiles, retaining the capsule result on slopes.
    if (flat) this.position[1] = Math.round(floorY * 1e5) / 1e5
    this.supported = contact || flat
    if (this.supported) {
      if (!this.grounded) this.landedImpact = Math.max(this.landedImpact, -this.drive[1])
      this.drive[1] = 0
      this.coyote = .12
      this.groundGrace = GROUND_GRACE
      this.unsupportedTime = 0
      this.lastSupportY = this.position[1]
      this.stableTime += dt
      this.surface = material(support?.tag)
      if (support && this.stableTime >= .1) {
        this.stableTime = 0
        const last = this.lastSafe[0]?.feet
        if (!last || Math.hypot(x - last[0], y - last[1], z - last[2]) > .6) {
          const anchor = this.safety.validate(this.position)
          if (anchor) this.remember(anchor)
        }
      }
    } else {
      this.stableTime = 0
      this.groundGrace = Math.max(0, this.groundGrace - dt)
    }
    // Grace affects the pose only. Gravity continues immediately off a ledge.
    this.grounded = this.supported || (falling && this.groundGrace > 0)
    if (!this.grounded) this.surface = undefined
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.world.removeCharacterController(this.controller)
  }
}
