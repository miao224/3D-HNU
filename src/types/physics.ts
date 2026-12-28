import type { Mesh } from 'three'
import type { SurfaceMaterial, Vec3 } from './world'

/** Shared by ground indexing and the swept character controller. */
export const MAX_SLOPE = 48 * Math.PI / 180

/** Axes in [-1, 1]. Forward at yaw 0 is -Z, positive yaw turns left. */
export interface MoveInput {
  forward: number
  right: number
  jump: boolean
  sprint: boolean
  yaw: number
  rooted?: boolean
  jetpack?: { ceiling: number; thrust: boolean; airSpeed: number }
  flyUp?: number
  pitch?: number
  ghostMode?: boolean
  downed?: boolean
  speedMultiplier?: number
  jumpMultiplier?: number
}

export interface PlayerPhysicsState {
  /** Feet in world space. Velocity is measured in metres per second. */
  position: Vec3
  velocity: Vec3
  grounded: boolean
  stepDistance?: number
  landedImpact?: number
  surface?: SurfaceMaterial
}

export interface RaycastHit {
  point: Vec3
  normal: Vec3
  distance: number
  tag?: string
  entityId?: string
}

export interface DebrisSpawnConfig {
  position: Vec3
  /** Full dimensions. */
  size: Vec3
  impulse: Vec3
  angularVelocity: Vec3
  color: number
  /** Lifetime in seconds. */
  lifetime: number
}

export interface IPhysicsWorld {
  init(): Promise<void>
  /** Bake mesh.matrixWorld. Re-registering an ID replaces its previous collider. */
  registerStaticTrimesh(id: string, mesh: Mesh): void
  registerStaticBox(id: string, pos: Vec3, halfExtents: Vec3, tag?: string): void
  registerStaticOrientedBox?(id: string, pos: Vec3, halfExtents: Vec3, rotationY: number, tag?: string): void
  removeStaticBody(id: string): void
  /** Integrate the character once. The rigid-body world advances separately in step(). */
  /** Isolated controller for an authoritative remote racer, sharing only static geometry. */
  createRiderMotor?(): Pick<IPhysicsWorld,'stepPlayer' | 'teleportPlayer' | 'dispose'>
  stepPlayer(input: MoveInput, dt: number): PlayerPhysicsState
  teleportPlayer(pos: Vec3, beforeCommit?: (feet: Vec3) => boolean): void
  /** Verify support, capsule headroom and a clear route out at the requested grade. */
  findLanding?(position: Vec3): Vec3 | undefined
  applyPlayerImpulse?(impulse: Vec3): void
  setGhostMode?(enabled: boolean): void
  setDownedMode?(enabled: boolean): void
  /** Use a normalized world direction and ignore the local character. */
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RaycastHit | null
  raycastWithFilter?(origin: Vec3, dir: Vec3, maxDist: number, excludeTags?: string[]): RaycastHit | null
  spawnDebris(configs: DebrisSpawnConfig[]): void
  clearDebris(): void
  /** Advance once per frame. Optional visuals follow spawn order. Hide expired slots until clear. */
  step(dt: number, debrisMeshes?: Mesh[]): void
  dispose(): void
}
