import type { Mesh, Scene, WebGLRenderer } from 'three'

/** Right-handed world coordinates in metres, +Y up. Also used for vector dimensions. */
export type Vec3 = [number, number, number]
export type TimeOfDay = 'morning' | 'noon' | 'sunset' | 'night'
export type QualityTier = 'low' | 'medium' | 'high'

/** Keep completion for the five starting destinations while accepting future manifest IDs. */
export type LandmarkId =
  | 'dongfanghong_square'
  | 'yuelu_gate'
  | 'school_arch'
  | 'south_campus_lawn'
  | 'grand_auditorium'
  | (string & Record<never, never>)

export interface LandmarkInfo {
  id: LandmarkId
  name: string
  subtitle: string
  /** Walkable spawn point at the player's feet. */
  position: Vec3
  lookAt: Vec3
  chunkId: string
}

export interface CampusChunkEntry {
  id: string
  name: string
  /** URLs in the manifest are relative to the manifest file. */
  url: string
  colliderUrl?: string
  center: Vec3
  radius: number
  /** Larger values load first. */
  priority: number
}

export interface DestructibleTargetSpec {
  id: string
  name: string
  landmarkId: LandmarkId
  /** Box centre in world space and full dimensions in metres. */
  position: Vec3
  size: Vec3
  maxHp: number
  intactUrl?: string
  shardCount: number
  /** CSS #RRGGBB. */
  colorHex: string
}

export interface PropCatalogItem {
  id: string
  name: string
  url?: string
  fallbackShape: 'bike' | 'trashbin' | 'bench' | 'cone' | 'stall' | 'planter'
  scale: number
  /** Full dimensions after scaling. */
  colliderSize: Vec3
}

export interface CampusChunkManifest {
  version: number
  origin: Vec3
  chunks: CampusChunkEntry[]
  landmarks: LandmarkInfo[]
  destructibles: DestructibleTargetSpec[]
  propCatalog: PropCatalogItem[]
}

/** Progress ranges from 0 through 1. */
export type LoadProgress = (fraction: number, label?: string) => void

export interface IWorldSystem {
  init(scene: Scene, renderer: WebGLRenderer): Promise<void>
  loadInitialChunks(onProgress: LoadProgress): Promise<void>
  setTimeOfDay(tod: TimeOfDay): void
  setQuality(tier: QualityTier): void
  getLandmarks(): LandmarkInfo[]
  getDestructibleSpecs(): DestructibleTargetSpec[]
  getPropCatalog(): PropCatalogItem[]
  /** Static, non-destructible surfaces with unique names and current world matrices. */
  getColliderMeshes(): Mesh[]
  update(dt: number): void
  dispose(): void
}
