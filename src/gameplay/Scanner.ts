import { Box3, Mesh, Raycaster, Vector3 } from 'three'
import type { AvatarPoseState } from '../types/avatar'
import type { GameplayContext } from '../types/gameplay'
import type { PropCatalogItem, Vec3 } from '../types/world'
import type { SoloPropBots } from './SoloPropBots'
import type { Placement } from './PropLayout'
import { Effects } from './Effects'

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
  decorations: Placement[] = [],
): string | undefined {
  const origin = new Vector3(...aim.origin)
  const direction = new Vector3(...aim.direction).normalize()
  const wall = ctx.physics.raycast(aim.origin, direction.toArray(), 16)
  const ray = new Raycaster(origin, direction, .015, Math.min(16, wall?.distance ?? Infinity))
  let nearest: string | undefined
  // Use the same oriented prop volume for local, remote and bot disguises.
  // A ray through bicycle spokes or between bench slats still finds the prop.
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
    if (distance < ray.near || distance > ray.far) return
    ray.far = distance
    nearest = id
  }
  // Decorative props stop the beam and yield a normal miss. They never
  // participate in terrain queries or create obstacles on teleport paths.
  for (const prop of decorations) {
    if (origin.distanceToSquared(new Vector3(...prop.position)) <= (ray.far + prop.radius + 3) ** 2) {
      testVolume(undefined, prop.position, prop.yaw, prop.item.id)
    }
  }
  const roots = [...ctx.avatar.getRemoteHitTargets(), ...(bots?.targets() ?? [])]
  for (const root of roots) {
    const id = root.userData.peerId
    if (!candidates.has(id)) continue
    candidates.delete(id)
    if (!root.visible) continue
    if (root.userData.morphPropId) {
      testVolume(id, root.position.toArray(), root.rotation.y, root.userData.morphPropId)
      continue
    }
    root.updateWorldMatrix(true, true)
    // Three's recursive ray test also visits hidden subtrees and sprites.
    // A morphed player exposes only the visible prop, never their body or label.
    const meshes: Mesh[] = []
    root.traverseVisible(child => { if (child instanceof Mesh) meshes.push(child) })
    const [hit] = ray.intersectObjects(meshes, false)
    if (!hit || hit.distance >= ray.far + 1e-5) continue
    ray.far = hit.distance
    nearest = id
  }
  // The host's own avatar has no remote hit root. Also cover peers whose
  // optional model is still loading. Transform the ray to the prop's yaw.
  for (const [id, pose] of candidates) {
    if (pose) testVolume(id, pose.position, pose.yaw, pose.morphedPropId)
  }
  const muzzle = origin.clone().add(new Vector3(.27, -.22, 0).applyQuaternion(ctx.camera.quaternion))
  const end = ray.ray.at(ray.far, new Vector3())
  vfx.beam(muzzle.toArray(), end.toArray())
  return nearest
}
