import type { LifeState } from '../types/avatar'
import type { GameplayState, GameModeId, HideSeekRole } from '../types/gameplay'
import type { RemotePlayerState } from '../types/network'
import type { IPhysicsWorld } from '../types/physics'
import type { Vec3 } from '../types/world'

interface Participant {
  lifeState: LifeState
  role: HideSeekRole
}

export type SightCheck = (from: Vec3, to: Vec3) => boolean

/** The two viewer surfaces use the same eye-level ray through solid geometry.
 * A GPU depth test also occludes individual pixels of the 3D nameplate. */
export function sightCheck(physics: Pick<IPhysicsWorld, 'raycast'>): SightCheck {
  return (from, to) => {
    const dir: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
    const distance = Math.hypot(...dir)
    return distance < .05 || !physics.raycast([from[0], from[1] + 1.54, from[2]], dir, distance - .03)
  }
}

/** Disguise is deliberately absent. A living hider must remain anonymous even
 * when running between props. Ghost viewers are spectators in either mode. */
export function resolveNameplateVisibility(
  viewer: Participant, target: Participant, mode: GameModeId, distance: number, unobstructed = true,
) {
  const spectating = viewer.lifeState === 'ghost'
  const ghost = target.lifeState === 'ghost'
  const downed = mode === 'demolition' && target.lifeState === 'downed'
  const avatar = !ghost || spectating
  const hunt = mode === 'hide-and-seek' && !spectating
  const hiddenHider = hunt && target.role === 'hider' && viewer.role !== 'hider'
  const distantSeeker = hunt && viewer.role === 'hider' && target.role === 'seeker'
    && (!unobstructed || distance > 28)
  const visible = avatar && !hiddenHider && !distantSeeker
  // Map privacy only. Do not remove a hidden hider from the world, scanner
  // targets or positional audio. Public modes ignore stale round roles.
  const mapDot = hunt && viewer.role === 'seeker' ? avatar && target.role === 'seeker' : visible
  const opacity = mode === 'free-roam' ? Math.max(0, Math.min(1, (85 - distance) / 20)) : 1
  return {
    avatar, mapDot, bubble: visible, nameplate: visible && opacity > 0, opacity,
    depthTest: !downed,
    style: ghost ? 'ghost' : downed ? 'downed' : mode === 'demolition' ? 'combat'
      : mode === 'hide-and-seek' && target.role !== 'spectator' ? target.role : 'campus',
  } as const
}

export type NameplateStyle = ReturnType<typeof resolveNameplateVisibility>['style']

/** Read role and health from the latest round first. A peer's pose can arrive
 * late or still contain the previous round's role. */
export function peerVisibility(
  state: GameplayState | undefined, viewerId: string, viewerLife: LifeState,
  position: Vec3, peer: RemotePlayerState, clear?: SightCheck,
) {
  const mode = state?.mode ?? 'free-roam'
  const hunt = mode === 'hide-and-seek' ? state?.hideSeek : undefined
  function role(id: string, fallback: HideSeekRole = 'spectator'): HideSeekRole {
    if (!hunt || (hunt.phase !== 'hiding' && hunt.phase !== 'seeking')) return fallback
    return hunt.seekerIds.includes(id) ? 'seeker' : 'hider'
  }
  const combat = mode === 'demolition' ? state?.demolitionMatch?.players[peer.peerId] : undefined
  // Either source can cross a round transition first. Hide the peer until both
  // agree they are corporeal again.
  const lifeState = hunt?.caughtIds.includes(peer.peerId) || peer.pose.lifeState === 'ghost'
    ? 'ghost' : combat?.lifeState ?? peer.pose.lifeState ?? 'alive'
  const viewer = { role: role(viewerId), lifeState: viewerLife }
  const target = { role: role(peer.peerId, peer.role), lifeState }
  const at = peer.pose.position
  const distance = Math.hypot(at[0] - position[0], at[1] - position[1], at[2] - position[2])
  const check = viewerLife !== 'ghost' && viewer.role === 'hider' && target.role === 'seeker' && distance <= 28
  const unobstructed = !check || (clear?.(position, at) ?? false)
  return {
    ...resolveNameplateVisibility(viewer, target, mode, distance, unobstructed),
    lifeState,
    hp: combat?.hp ?? peer.pose.hp ?? 100,
    downedTimeLeft: combat?.downedTimeLeft ?? peer.pose.downedTimeLeft ?? 0,
  }
}
