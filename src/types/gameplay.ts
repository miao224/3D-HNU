import type { Mesh, PerspectiveCamera, Scene } from 'three'
import type { AvatarPoseState, IAvatarSystem } from './avatar'
import type { INetworkManager, RoomStateSnapshot } from './network'
import type { IPhysicsWorld } from './physics'
import type { IWorldSystem, Vec3 } from './world'

export type GameModeId = 'free-roam' | 'demolition' | 'hide-and-seek'
export type WeaponId = 'c4' | 'firework-rpg' | 'shock-grenade'

export interface DemolitionEvent {
  id: string
  actorId: string
  weapon: WeaponId
  origin: Vec3
  radius: number
  power: number
  timestamp: number
}

export interface BuildingDamageState {
  targetId: string
  hp: number
  maxHp: number
  destroyed: boolean
}

export type HideSeekPhase = 'lobby' | 'hiding' | 'seeking' | 'round-end'
export type HideSeekRole = 'hider' | 'seeker' | 'spectator'

export interface HideSeekState {
  phase: HideSeekPhase
  /** Unsigned host-selected seed, present in the lobby and throughout the round. */
  layoutSeed?: number
  /** Seconds remaining in this phase. */
  timeLeft: number
  seekerIds: string[]
  caughtIds: string[]
  scores: Record<string, number>
  winner?: 'hiders' | 'seekers'
  soloBotsCount: number
  hidingDurationSec?: number
  seekingDurationSec?: number
  durationPreset?: 'quick' | 'standard' | 'long'
}

/** Network-safe requests. The host validates the actor and resolves hits. */
export type GameplayAction =
  | { type: 'fire'; weapon: WeaponId; origin: Vec3; direction: Vec3 }
  | { type: 'detonate' }
  | { type: 'reset-damage' }
  | { type: 'start-round'; soloBotsCount?: number; hidingDurationSec?: number; seekingDurationSec?: number }
  | { type: 'set-duration'; preset: 'quick' | 'standard' | 'long' }
  | { type: 'morph'; propId: string | null }
  | { type: 'tag'; targetId: string }
  | { type: 'end-round' }

export interface GameplayState {
  mode: GameModeId
  demolitionDamage: Record<string, BuildingDamageState>
  hideSeek: HideSeekState
}

export interface GameplayContext {
  scene: Scene
  camera: PerspectiveCamera
  world: IWorldSystem
  physics: IPhysicsWorld
  avatar: IAvatarSystem
  sound: ISoundEngine
  network: INetworkManager
}

export interface IGameplaySystem {
  init(context: GameplayContext): Promise<void>
  setMode(mode: GameModeId): void
  /** Called on the authority for accepted local and remote requests. */
  handleAction(action: GameplayAction, actorId: string): void
  /** Replicated effects only. Damage comes from the authoritative snapshot. */
  applyDemolitionEvent(event: DemolitionEvent): void
  applySnapshot(snapshot: RoomStateSnapshot): void
  getState(): GameplayState
  getRole(peerId: string): HideSeekRole
  /** Keep visual slots in physics spawn order until clearDebris(). */
  getDebrisMeshes(): Mesh[]
  update(dt: number, localPose: AvatarPoseState): void
  dispose(): void
}

export type SoundId =
  | 'ui' | 'footstep' | 'jump' | 'land' | 'morph' | 'tag'
  | 'fuse' | 'launch' | 'explosion' | 'round-start' | 'round-end'

export interface ISoundEngine {
  /** Call from a user gesture. Repeated calls can resume a suspended context. */
  unlock(): Promise<void>
  setMuted(muted: boolean): void
  /** Linear gain in [0, 1]. */
  setVolume(volume: number): void
  play(id: SoundId, position?: Vec3): void
  updateListener(camera: PerspectiveCamera): void
  dispose(): void
}
