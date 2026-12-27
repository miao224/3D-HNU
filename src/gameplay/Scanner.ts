import { Box3, Mesh, Raycaster, Vector3, type Object3D } from 'three'
import type { AvatarPoseState } from '../types/avatar'
import type { GameplayContext } from '../types/gameplay'
import type { PropCatalogItem, Vec3 } from '../types/world'
import type { SoloPropBots } from './SoloPropBots'
import type { Placement } from './PropLayout'
import { Effects } from './Effects'
import { pelletSpread } from './Shotgun'
import { canMarkSurfaceAt } from './BlastRules'
import { playCue } from '../audio/cues'

export interface Aim { origin: Vec3; direction: Vec3 }

export function eyeRay({ position, yaw, pitch }: AvatarPoseState): Aim {
  return {
    origin: [position[0], position[1] + 1.51, position[2]],
    direction: [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)],
  }
}

/** Project the player's eye onto the centre reticle ray. Third-person camera
 * distance should neither reduce the scanner's reach nor fire from behind us. */
export function cameraRay({ camera }: GameplayContext, pose: AvatarPoseState): Aim {
  const direction = camera.getWorldDirection(new Vector3())
  const origin = camera.getWorldPosition(new Vector3())
  const eye = new Vector3(...eyeRay(pose).origin)
  const distance = eye.clone().sub(origin).dot(direction)
  origin.addScaledVector(direction, Math.max(0, distance))
  if (origin.distanceToSquared(eye) > 1.5 ** 2) origin.copy(eye)
  return { origin: origin.toArray(), direction: direction.toArray() }
}

/** The server never trusts a claimed target ID. It intersects the avatar tree,
 * including nested VRM meshes and bot props, only as far as the first wall. */
export function scan(
  ctx: GameplayContext, vfx: Effects, aim: Aim, bots: SoloPropBots | undefined,
  candidates: Map<string, AvatarPoseState | undefined>, catalog: PropCatalogItem[],
  decorations: Placement[] = [], muzzlePoint?: Object3D,
): string | undefined {
  playCue(ctx.sound, 'shotgun-blast', aim.origin)
  playCue(ctx.sound, 'shotgun-pump', aim.origin)
  const origin = new Vector3(...aim.origin)
  const direction = new Vector3(...aim.direction).normalize()
  const ends: Vec3[] = []
  let nearestDistance = Infinity
  let nearest: string | undefined
  let firstImpact: Vec3 | undefined
  const roots = [...ctx.avatar.getRemoteHitTargets(), ...(bots?.targets() ?? [])]
  const candidateEntries = [...candidates.entries()]
  const rootIds = new Set(roots.map(root => root.userData.peerId).filter((id): id is string => typeof id === 'string'))
  // Every fire action evaluates all nine rays. A hider is accepted when any
  // pellet intersects their visible model or oriented prop volume.
  // Keep the legacy scanner's authoritative wall reach at 16m. Shotgun's
  // deterministic pellet geometry remains 42m capable for direct weapon use,
  // while old prop-hunt requests retain their anti-wall/range contract.
  const scanRange = 16
  for (const pellet of pelletSpread(aim.origin, direction.toArray(), 0, scanRange)) {
    const rayDirection = new Vector3(...pellet.direction)
    const wall = ctx.physics.raycast(aim.origin, pellet.direction, scanRange)
    const far = Math.min(scanRange, wall?.distance ?? scanRange)
    const ray = new Raycaster(origin, rayDirection, .015, far)
    let pelletTarget: string | undefined
    let pelletDistance = far
    function testVolume(id: string | undefined, position: Vec3, yaw: number, propId: string | null) {
      const size = catalog.find(prop => prop.id === propId)?.colliderSize ?? [.62, 1.83, .62]
      const localRay = ray.ray.clone()
      const axis = new Vector3(0, 1, 0)
      localRay.origin.sub(new Vector3(...position)).applyAxisAngle(axis, -yaw)
      localRay.direction.applyAxisAngle(axis, -yaw)
      const bounds = new Box3(new Vector3(-size[0] / 2, 0, -size[2] / 2), new Vector3(size[0] / 2, size[1], size[2] / 2))
      const hit = localRay.intersectBox(bounds, new Vector3())
      if (!hit) return
      const distance = hit.distanceTo(localRay.origin)
      if (distance < ray.near || distance >= pelletDistance) return
      pelletDistance = distance
      pelletTarget = id
    }
    for (const prop of decorations) {
      if (origin.distanceToSquared(new Vector3(...prop.position)) <= (far + prop.radius + 3) ** 2) {
        testVolume(undefined, prop.position, prop.yaw, prop.item.id)
      }
    }
    for (const root of roots) {
      const id = root.userData.peerId
      if (!candidates.has(id) || !root.visible) continue
      if (root.userData.morphPropId) {
        testVolume(id, root.position.toArray(), root.rotation.y, root.userData.morphPropId)
        continue
      }
      root.updateWorldMatrix(true, true)
      const meshes: Mesh[] = []
      root.traverseVisible(child => { if (child instanceof Mesh) meshes.push(child) })
      const [hit] = ray.intersectObjects(meshes, false)
      if (hit && hit.distance < pelletDistance) {
        pelletDistance = hit.distance
        pelletTarget = id
      }
    }
    for (const [id, pose] of candidateEntries) {
      if (pose && !rootIds.has(id)) testVolume(id, pose.position, pose.yaw, pose.morphedPropId)
    }
    const end = ray.ray.at(pelletDistance, new Vector3())
    ends.push(end.toArray())
    if (pelletTarget && pelletDistance < nearestDistance) {
      nearestDistance = pelletDistance
      nearest = pelletTarget
      firstImpact = end.toArray()
    }
    // Only actual contacts produce sparks. A hider hit in front of a wall
    // must never place an effect on the wall behind them.
    if (pelletTarget || wall) {
      const hitPoint = end.toArray()
      firstImpact ??= hitPoint
      vfx.shotgunImpact(hitPoint, !canMarkSurfaceAt(hitPoint), !!pelletTarget)
    }
  }
  // An off-screen/streaming avatar can still have a valid shot.
  const muzzle = new Vector3()
  if (muzzlePoint) muzzlePoint.getWorldPosition(muzzle)
  else {
    const right = new Vector3(-direction.z, 0, direction.x).normalize()
    const up = right.clone().cross(direction)
    muzzle.copy(origin).addScaledVector(direction, .78).addScaledVector(right, .26).addScaledVector(up, -.19)
  }
  const start = muzzle.toArray()
  vfx.pelletTracers(start, ends)
  vfx.shotgunMuzzle(start, direction.toArray(), muzzlePoint)
  if (firstImpact) playCue(ctx.sound, nearest ? 'pellet-impact-hider' : 'pellet-impact', firstImpact)
  return nearest
}
