import type { Mesh, PerspectiveCamera, Scene } from 'three'
import type { AvatarPoseState, IAvatarSystem, LifeState } from './avatar'
import type { ControlFrame } from './controls'
import type { INetworkManager, RoomStateSnapshot } from './network'
import type { PowerUpSnapshot } from './powerups'
import type { IPhysicsWorld } from './physics'
import type { HideSeekArenaId, IWorldSystem, Vec3 } from './world'

export type GameModeId = 'free-roam' | 'demolition' | 'hide-and-seek' | 'bike-race' | 'worst-class'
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

/** Public round statistics only. Never put a pose, prop or location here. */
export interface HuntStanding {
  peerId: string
  nickname: string
  team: 'hider' | 'seeker'
  caught: boolean
  sightSeconds: number
  kiteScore: number
  kiteRate: number
  catches: number
}

export interface HideSeekState {
  seekerId?: string
  leaderboard?: HuntStanding[]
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
  arenaId?: HideSeekArenaId
}

export interface PlayerCombatState {
  peerId: string
  nickname: string
  hp: number
  maxHp: number
  lifeState: LifeState
  downedTimeLeft: number
  eliminations: number
  damageDealt: number
  revives: number
  demolitions: number
  revivedBy?: string
  sosActiveUntil?: number
}

export type DemolitionMatchPhase = 'sandbox' | 'brawl-active' | 'victory'

export interface DemolitionMatchState {
  phase: DemolitionMatchPhase
  timeLeft: number
  durationSec: number
  players: Record<string, PlayerCombatState>
  winnerId?: string
  winnerName?: string
  winnerReason?: 'last-standing' | 'highest-hp'
  botsCount: number
  comboCount: number
  treesToppled: number
  buildingsDestroyed: number
}

export type RevivePromptState = {
  targetPeerId: string
  targetName: string
  progress: number
  distance: number
} | null

/** Network-safe requests. The host validates the actor and resolves hits. */
export type GameplayAction =
  | { type: 'backward-gun' | 'throw-fish' | 'open-chest' | 'race-restart' }
  | import('../gameplay/WorstClassMode').LessonAction
  | { type: 'bike-input'; round: number; sequence: number; input: import('../gameplay/BikeRaceMode').BikeInput }
  | { type: 'web-shot'; origin: Vec3; direction: Vec3 }
  | { type: 'fire'; weapon: WeaponId; origin: Vec3; direction: Vec3 }
  | { type: 'detonate' }
  | { type: 'reset-damage' }
  | { type: 'start-round'; soloBotsCount?: number; hidingDurationSec?: number; seekingDurationSec?: number; arenaId?: HideSeekArenaId }
  | { type: 'set-duration'; preset: 'quick' | 'standard' | 'long' }
  | { type: 'set-arena'; arenaId: HideSeekArenaId }
  | { type: 'morph'; propId: string | null }
  | { type: 'tag'; targetId: string }
  | { type: 'end-round' }
  | { type: 'pvp-damage'; targetPeerId: string; damage: number; direction?: Vec3; sourceId?: string }
  | { type: 'pvp-sos'; activeUntil?: number }
  | { type: 'pvp-revive'; targetPeerId: string; progress?: number }
  | { type: 'brawl-start'; durationSec?: number; botsCount?: number }
  | { type: 'tree-topple'; treeId: string; origin?: Vec3; impulse?: Vec3; revision?: number }
  | { type: 'chat-bubble'; message: import('./network').ChatMessage }

export interface GearSnapshot {
  pad: number
  players: Record<string, { pack: number; ammo: number; cooldown: number; root: number; immune: number }>
  shot?: { id: string; by: string; hit?: string; from: Vec3; to: Vec3 }
}
export interface RoundExtras {
  lesson?: import('../gameplay/WorstClassMode').LessonSnapshot
  chests?: import('../gameplay/LootChests').ChestSnapshot
  memes?: import('../gameplay/MemeItems').MemeSnapshot
  race?: import('../gameplay/BikeRaceMode').BikeRaceSnapshot
}
export interface GameplayState extends RoundExtras {
  gear?: GearSnapshot
  mode: GameModeId
  demolitionDamage: Record<string, BuildingDamageState>
  hideSeek: HideSeekState
  demolitionMatch?: DemolitionMatchState
  toppledTreeIds?: string[]
  powerUps?: PowerUpSnapshot
  localLifeState?: LifeState
  localHp?: number
  localMaxHp?: number
  downedTimeLeft?: number
  revivePrompt?: RevivePromptState
  hitmarkerAt?: number
  lastDamageDir?: number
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
  update(dt: number, localPose: AvatarPoseState, input?: ControlFrame): void
  dispose(): void
}

export type SoundId =
  | 'ui' | 'footstep' | 'jump' | 'land' | 'morph' | 'tag'
  | 'fuse' | 'launch' | 'explosion' | 'round-start' | 'round-end'
  | 'footstep-stone' | 'footstep-grass' | 'footstep-indoor'
  | 'weapon-switch' | 'c4-tick' | 'debris-shatter' | 'tree-fall'
  | 'hitmarker' | 'player-hurt' | 'downed-alarm' | 'sos-call'
  | 'revive-tick' | 'revive-done' | 'chat-bubble' | 'ghost-whoosh'
  | 'web-shot' | 'web-hit' | 'victory-fanfare' | 'door-open' | 'chain-blast'

export interface ISoundEngine {
  /** Call from a user gesture. Repeated calls can resume a suspended context. */
  unlock(): Promise<void>
  setMuted(muted: boolean): void
  /** Linear gain in [0, 1]. */
  setVolume(volume: number): void
  setBgmVolume?(v: number): void
  setSfxVolume?(v: number): void
  setMode?(mode: GameModeId, intense?: boolean): void
  playModeStart?(mode: GameModeId): void
  jetSound?(on: boolean): void
  playBikeBell?(at?: Vec3): void
  playChestOpen?(rarity: import('../gameplay/LootChests').ChestRarity, at?: Vec3): void
  playHoodEquip?(at?: Vec3): void
  playBackwardGun?(at?: Vec3): void
  playVinegarFishThrow?(at?: Vec3): void
  playVinegarFishSplat?(at?: Vec3): void
  playClassBell?(): void
  playDeskSlam?(): void
  playZakouShout?(at?: Vec3): void
  playPickupChime?(kind: string, at?: Vec3): void
  setBgmZone?(zone: 'campus' | 'quiet-dongfanghong' | 'action' | 'ghost' | 'interior'): void
  play(id: SoundId, position?: Vec3): void
  updateListener(camera: PerspectiveCamera): void
  update?(dt: number): void
  dispose(): void
}
