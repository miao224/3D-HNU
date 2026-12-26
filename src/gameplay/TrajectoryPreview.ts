import {
  AdditiveBlending, CylinderGeometry, DynamicDrawUsage, FrontSide, Group, InstancedMesh, Mesh, Object3D, RingGeometry,
  SphereGeometry, Vector3,
} from 'three'
import type { GameplayContext, WeaponId } from '../types/gameplay'
import type { IPhysicsWorld, RaycastHit } from '../types/physics'
import type { Vec3 } from '../types/world'
import { blast, defaultRules, type BlastRules } from './BlastRules'
import { ink } from './Effects'
import { disposeTree, TAU } from './geometry'
import type { Aim } from './Scanner'

export const ARC_GOLD = 0xffa01c
export const ARC_CRIMSON = 0xff1748
export const ARC_STEPS = 28
const up = new Vector3(0, 1, 0)

// Both the preview and the local projectile leave the hand at the same
// screen position before converging on the authoritative eye ray.
export function releaseOffset(ctx: GameplayContext, out: Vector3): Vector3 {
  return out.set(.4, -.25, -.66).applyQuaternion(ctx.camera.quaternion)
}

export function releaseWeight(path: Trajectory, age: number): number {
  const duration = path.gravity ? Math.min(.56, path.duration) : path.duration
  const t = duration > 0 ? Math.max(0, 1 - age / duration) : 0
  return path.gravity ? t * t : t
}

export const flight = {
  'shock-grenade': { speed: 11.2, lift: 5.3, gravity: 15.8, limit: 2.45 },
  c4: { speed: 15.5, lift: 3.15, gravity: 15.8, limit: 2.65 },
  'firework-rpg': { speed: 43, lift: 0, gravity: 0, limit: 2.8 },
}

export interface Trajectory {
  origin: Vec3
  velocity: Vec3
  gravity: number
  duration: number
  impact: Vec3
  normal: Vec3
  hit: boolean
  protectedId?: string
  radius: number
}

export function positionAt(path: Pick<Trajectory, 'origin' | 'velocity' | 'gravity'>, t: number): Vec3 {
  const { origin: p, velocity: v, gravity: g } = path
  return [p[0] + v[0] * t, p[1] + v[1] * t - .5 * g * t * t, p[2] + v[2] * t]
}

/** Both the live shot and the reticle use these same chords, ray distances
 * and time of impact. No integration error accumulates across variable frames. */
export function traceTrajectory(
  physics: Pick<IPhysicsWorld, 'raycast' | 'raycastWithFilter'>,
  aim: Aim, weapon: WeaponId, rules: BlastRules = defaultRules,
): Trajectory {
  const { speed, lift, gravity, limit } = flight[weapon]
  const velocity = new Vector3(...aim.direction).normalize().multiplyScalar(speed)
  velocity.y += lift
  const path: Trajectory = {
    origin: [...aim.origin], velocity: velocity.toArray(), gravity, duration: limit,
    impact: [...aim.origin], normal: [0, 1, 0], hit: false, radius: blast[weapon].radius,
  }
  const steps = gravity ? ARC_STEPS : 1
  const margin = weapon === 'c4' ? .26 : 1.2
  let previous = path.origin
  let crossed = false
  const dir = new Vector3()
  for (let i = 1; i <= steps; i++) {
    const next = positionAt(path, i * limit / steps)
    dir.set(next[0] - previous[0], next[1] - previous[1], next[2] - previous[2])
    const length = dir.length()
    let hit: RaycastHit | null = null
    if (length > 1e-8) {
      const direction = dir.normalize().toArray()
      hit = physics.raycastWithFilter
        ? physics.raycastWithFilter(previous, direction, length, ['debris'])
        : physics.raycast(previous, direction, length)
    }
    if (hit && hit.distance >= 0 && hit.distance <= length + 1e-5) {
      path.duration = (i - 1 + Math.min(1, hit.distance / length)) * limit / steps
      path.impact = [...hit.point]
      path.normal = [...hit.normal]
      path.hit = true
    } else path.impact = next
    crossed ||= rules.crosses(previous, path.impact, margin)
    if (path.hit) break
    previous = next
  }
  path.protectedId = rules.impact(path.impact, weapon, path.radius) ??
    rules.zone(path.origin, margin) ?? (crossed ? 'protected-path' : undefined)
  return path
}

/** Reuse the instance buffers, even with continually changing camera aim.
 * The small reticle hugs the hit normal and the large ring projects to the floor. */
export class TrajectoryPreview {
  private readonly root = new Group()
  private readonly beads = new InstancedMesh(new SphereGeometry(1, 8, 6), ink(ARC_GOLD), ARC_STEPS)
  private readonly ribbon = new InstancedMesh(new CylinderGeometry(1, 1, 1, 6), ink(ARC_GOLD), ARC_STEPS)
  private readonly halo = new InstancedMesh(new SphereGeometry(1.85, 8, 6), ink(ARC_GOLD, .17), ARC_STEPS)
  private readonly beam = new InstancedMesh(new CylinderGeometry(3.5, 3.5, 1, 6), ink(ARC_GOLD, .13), ARC_STEPS)
  private readonly ring = new Mesh(new RingGeometry(.986, 1, 96), ink(ARC_GOLD))
  private readonly pulse = new Mesh(new RingGeometry(.968, 1, 96), ink(ARC_GOLD))
  private readonly contact = new Mesh(new RingGeometry(.16, .22, 24), ink(ARC_GOLD))
  private readonly layers = [this.beads, this.ribbon, this.halo, this.beam, this.ring, this.pulse, this.contact]
  private readonly cursor = new Object3D()
  private readonly start = new Vector3()
  private readonly end = new Vector3()
  private readonly axis = new Vector3()
  private readonly hand = new Vector3()
  private elapsed = 0

  constructor(private readonly ctx: GameplayContext, private readonly rules: BlastRules = defaultRules) {
    this.root.name = 'trajectory-preview'
    this.beads.name = 'trajectory-beads'
    this.ribbon.name = 'trajectory-ribbon'
    this.halo.name = 'trajectory-halo'
    this.beam.name = 'trajectory-glow'
    this.ring.name = 'landing-blast-radius'
    this.pulse.name = 'landing-pulse'
    this.contact.name = 'impact-reticle'
    this.halo.instanceMatrix = this.beads.instanceMatrix
    this.beam.instanceMatrix = this.ribbon.instanceMatrix
    this.halo.material.blending = this.beam.material.blending = AdditiveBlending
    this.halo.material.side = this.beam.material.side = FrontSide
    for (const mesh of [this.beads, this.ribbon, this.halo, this.beam]) {
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    }
    this.root.add(...this.layers)
    this.root.visible = false
    ctx.scene.add(this.root)
  }

  hide(): void { this.root.visible = false }

  update(dt: number, aim: Aim, weapon: WeaponId): Trajectory {
    this.elapsed += dt
    this.root.visible = true
    const path = traceTrajectory(this.ctx.physics, aim, weapon, this.rules)
    const color = path.protectedId ? ARC_CRIMSON : ARC_GOLD
    this.root.userData.protectedId = path.protectedId
    for (const layer of this.layers) layer.material.color.set(color)
    const straight = weapon === 'firework-rpg'
    const count = ARC_STEPS
    this.beads.visible = this.halo.visible = !straight
    this.ribbon.material.opacity = straight ? .95 : .34
    this.ribbon.count = this.beam.count = count
    const { cursor, start, end, axis } = this
    releaseOffset(this.ctx, this.hand)
    start.set(...path.origin).addScaledVector(this.hand, releaseWeight(path, 0))
    for (let i = 0; i < count; i++) {
      const u = ((i + 1) / count) ** 1.38
      end.set(...(i === count - 1 ? path.impact : positionAt(path, path.duration * u)))
      end.addScaledVector(this.hand, releaseWeight(path, path.duration * u))
      axis.subVectors(end, start)
      const length = axis.length()
      cursor.position.copy(start).lerp(end, .5)
      cursor.quaternion.setFromUnitVectors(up, axis.normalize())
      // Cap near-camera pixel width so a first-person release never fills
      // the reticle. Even the straight line uses short tapered sections.
      const distance = this.ctx.camera.position.distanceTo(cursor.position)
      const width = Math.min(straight ? .024 : .012, distance * (straight ? .0019 : .0011))
      cursor.scale.set(width, length, width)
      cursor.updateMatrix()
      this.ribbon.setMatrixAt(i, cursor.matrix)
      cursor.position.copy(end)
      const pulse = .5 + .5 * Math.cos(TAU * (u * 2 - this.elapsed * 2))
      cursor.scale.setScalar(Math.min(.058, distance * .006) * (.63 + .37 * pulse))
      cursor.updateMatrix()
      this.beads.setMatrixAt(i, cursor.matrix)
      start.copy(end)
    }
    this.ribbon.instanceMatrix.needsUpdate = this.beads.instanceMatrix.needsUpdate = true
    const [x, y, z] = path.impact
    const [nx, ny, nz] = path.normal
    this.contact.position.set(x + nx * .035, y + ny * .035, z + nz * .035)
    this.contact.quaternion.setFromUnitVectors(axis.set(0, 0, 1), end.set(nx, ny, nz).normalize())
    const ground = ny < .7
      ? this.ctx.physics.raycast([x + nx * .12, y + .06, z + nz * .12], [0, -1, 0], 48)
      : null
    const floor = ground?.point ?? path.impact
    const normal = ground?.normal ?? (ny >= .7 ? path.normal : [0, 1, 0] as Vec3)
    axis.set(...normal).normalize()
    this.ring.position.set(...floor).addScaledVector(axis, .045)
    this.ring.quaternion.setFromUnitVectors(end.set(0, 0, 1), axis)
    this.ring.scale.setScalar(path.radius)
    this.ring.material.opacity = .73 + .2 * Math.cos(this.elapsed * 5)
    this.pulse.quaternion.copy(this.ring.quaternion)
    this.pulse.position.copy(this.ring.position)
    const t = this.elapsed % 1
    this.pulse.scale.setScalar(path.radius * (.08 + .92 * t * (2 - t)))
    this.pulse.material.opacity = .47 * (1 - t)
    return path
  }

  dispose(): void { disposeTree(this.root) }
}
