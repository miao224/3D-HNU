import { shoulderOffset } from '../avatar/CameraRig'
import { resolveHideSeekArenas } from '../gameplay/ArenaBoundary'
import type { CameraMode } from '../types/avatar'
import type { BuildingDamageState, GameplayState } from '../types/gameplay'
import type { RemotePlayerState } from '../types/network'
import type { IPhysicsWorld } from '../types/physics'
import type { DestructibleTargetSpec, HideSeekArenaSpec, IWorldSystem, LandmarkInfo, Vec3 } from '../types/world'

type Raycasts = Pick<IPhysicsWorld, 'raycast'>

export function activeHuntArena(world: Pick<IWorldSystem, 'getHideSeekArenas'>, state: GameplayState) {
  const hunt = state.hideSeek
  if (state.mode !== 'hide-and-seek' || (hunt.phase !== 'hiding' && hunt.phase !== 'seeking')) return
  const arenas = resolveHideSeekArenas(world)
  return arenas.find(a => a.id === hunt.arenaId) ?? arenas[0]
}

/** Check both the manifest permit list and the actual landing. The old arena
 * lists include a few distant landmarks beyond the six-metre warning band. */
export function arenaAllowsLandmark(arena: HideSeekArenaSpec | undefined, landmark: LandmarkInfo, at = landmark.position) {
  if (!arena || arena.id === 'full-campus') return true
  return arena.landmarkIds.includes(landmark.id) &&
    Math.hypot(at[0] - arena.center[0], at[2] - arena.center[2]) <= arena.radius - 6
}

/** Keep the host's exact arrival point. Only move a joining guest who would
 * otherwise overlap another avatar, and require a clear path to a level floor. */
export function guestArrival(physics: Raycasts, position: Vec3, players: RemotePlayerState[]): Vec3 | undefined {
  const [x, y, z] = position
  const occupied = (px: number, pz: number) => players.some(({ pose: { position: [a, b, c] } }) =>
    Math.abs(y - b) < 1.8 && Math.hypot(px - a, pz - c) < 1.2)
  if (!occupied(x, z)) return
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 4
    const distance = i < 8 ? 2.4 : 4.8
    const vx = Math.sin(angle), vz = -Math.cos(angle)
    const px = x + vx * distance, pz = z + vz * distance
    if (occupied(px, pz) || physics.raycast([x, y + 1, z], [vx, 0, vz], distance + .4)) continue
    const ground = physics.raycast([px, y + 2, pz], [0, -1, 0], 2.5)
    if (ground && ground.normal[1] > .9 && Math.abs(ground.point[1] - y) < .4) {
      return [px, ground.point[1] + .03, pz]
    }
  }
}

/** Orient once on entry. Allow free aim thereafter, including after a shot.
 * The third-person reticle is offset to the side of the character's eyes. */
export function demolitionView(
  physics: Raycasts, position: Vec3, mode: CameraMode, aspect: number,
  targets: DestructibleTargetSpec[], damage: Record<string, BuildingDamageState>,
) {
  const first = mode === 'first-person'
  const offset = first ? 0 : shoulderOffset(aspect)
  const [x, y, z] = position
  const eye = y + (first ? 1.58 : 1.54)
  for (const target of targets) {
    if (damage[target.id]?.destroyed) continue
    const [tx, ty, tz] = target.position
    const dx = tx - x, dz = tz - z
    const distance = Math.hypot(dx, dz)
    if (distance < 2 || distance > 25) continue
    const yaw = Math.atan2(-dx, -dz) + Math.asin(offset / distance)
    const pitch = Math.atan2(ty - eye, Math.sqrt(distance ** 2 - offset ** 2))
    const hit = physics.raycast([x + offset * Math.cos(yaw), eye, z - offset * Math.sin(yaw)],
      [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)], 25)
    if (hit?.entityId === target.id) return { yaw, pitch, name: target.name }
  }
}
