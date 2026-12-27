import type { Mesh, Scene, WebGLRenderer } from 'three'

/** Right-handed world coordinates in metres, +Y up. Also used for vector dimensions. */
export type Vec3 = [number, number, number]
export type TimeOfDay = 'morning' | 'noon' | 'sunset' | 'night'
export type QualityTier = 'low' | 'medium' | 'high'
export type SurfaceMaterial = 'stone' | 'grass' | 'wood' | 'tile' | 'road'
export type InteriorArchetype = 'academic' | 'library' | 'lab' | 'cafe-club' | 'dorm' | 'shop'
/** Visual layout. Keep the six existing archetypes as deterministic prop pools. */
export type InteriorDesignArchetype = InteriorArchetype | 'lecture' | 'gymnasium' | 'canteen'
export type LandmarkCategory = 'heritage' | 'academic' | 'sports-lake' | 'campus-life'
export type HideSeekArenaId = 'core-academic' | 'yuelu-hall' | 'full-campus'

export interface MapBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export interface MinimapConfig {
  url: string
  bounds: MapBounds
  northUp: true
}

export interface TreePrototypeSpec {
  id: string
  url: string
  trunkHeight: number
  canopyRadius: number
}

export interface HideSeekArenaSpec {
  id: HideSeekArenaId
  name: string
  subtitle: string
  center: Vec3
  radius: number
  spawnPosition: Vec3
  landmarkIds: string[]
}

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
  category?: LandmarkCategory
  enterable?: boolean
  protected?: boolean
  /** References InteriorZoneSpec.id. Protected destinations never have an interior. */
  interiorId?: string
}

export type LandmarkSpec = LandmarkInfo

export interface CampusChunkEntry {
  id: string
  name: string
  /** URLs in the manifest are relative to the manifest file. */
  url: string
  colliderUrl?: string
  bounds?: MapBounds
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
  kind?: 'structure' | 'wall' | 'barrel' | 'prop'
  explosiveChain?: boolean
  interiorBuildingId?: string
}

/** One opening shared by the exported facade, collision shell and streamed lobby. */
export interface InteriorDoorPortalSpec {
  /** World-space centre of the finished threshold at floor level. */
  position: Vec3
  /** Horizontal outward unit vector [sin(entranceYaw), 0, cos(entranceYaw)]. */
  normal: Vec3
  /** Clear dimensions in metres after fitting the frame. */
  width: number
  height: number
  label: string
  /** World AABB enclosing the cut through all facade layers, including the reveal. */
  cutoutBounds: { min: Vec3; max: Vec3 }
}

export interface InteriorZoneSpec {
  id: string
  name: string
  buildingId: string
  /** Single owning chunk for a building that may straddle a stream boundary. */
  chunkId?: string
  archetype: InteriorArchetype
  seed: number
  bounds: { min: Vec3; max: Vec3 }
  floors: number
  floorHeight?: number
  entrancePosition: Vec3
  entranceYaw: number
  doorWidth?: number
  designArchetype?: InteriorDesignArchetype
  portal?: InteriorDoorPortalSpec
  /** Local plan dimensions along the facade and inward, before rotation. */
  width?: number
  depth?: number
  propAnchors: Vec3[]
}

export interface InteriorZoneStatus {
  buildingId: string
  buildingName: string
  /** One-based storey number. */
  floor: number
  roomLabel: string
}

export interface DestructibleTreeSpec {
  id: string
  position: Vec3
  height: number
  canopyRadius: number
  colorHex: string
  trunkColorHex: string
  prototypeId?: string
  scale?: number
  rotationY?: number
  protected?: boolean
}

/** World-space box. Rotation is around +Y in radians. */
export interface SolidBox {
  id: string
  position: Vec3
  halfExtents: Vec3
  rotationY?: number
  tag?: string
}

/** One uninterrupted visible span. A gate is a gap between spans. */
export interface FenceSegmentSpec {
  id: string
  chunkId: string
  kind: 'railing' | 'balustrade' | 'handrail' | 'fence' | 'chain-link' | 'wall'
  /** World-space bottom centreline endpoints, following the grade. */
  start: Vec3
  end: Vec3
  /** Vertical rise from each endpoint to the visible top, in metres. */
  height: number
  /** Full collision thickness in metres, measured perpendicular to the span. */
  thickness: number
}

export interface PropCatalogItem {
  id: string
  name: string
  url?: string
  fallbackShape:
    | 'bike' | 'trashbin' | 'bench' | 'cone' | 'stall' | 'planter'
    | 'desk' | 'bookshelf' | 'dispenser' | 'extinguisher' | 'box-stack'
    | 'locker' | 'coffee-table' | 'chair'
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
  interiors?: InteriorZoneSpec[]
  fenceSegments?: FenceSegmentSpec[]
  /** Individual solid parts of fixed facilities, excluding fence spans. */
  facilityColliders?: SolidBox[]
  minimap?: MinimapConfig
  treePrototypes?: TreePrototypeSpec[]
  trees?: DestructibleTreeSpec[]
  hideSeekArenas?: HideSeekArenaSpec[]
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
  getInteriorZones?(): InteriorZoneSpec[]
  /** View-local streaming state. The authoritative hunt layout still spans every zone. */
  isInteriorActive?(id: string): boolean
  getInteriorAt?(pos: Vec3): InteriorZoneSpec | null
  setPlayerPositionForStreaming?(pos: Vec3): void
  getDestructibleTrees?(): DestructibleTreeSpec[]
  getSurfaceAt?(pos: Vec3): SurfaceMaterial
  isInsideDongfanghongBgmQuietZone?(pos: Vec3): boolean
  getExtraSolidColliders?(): SolidBox[]
  /** True once the world has supplied collision geometry for this coordinate. */
  getChunkColliderReady?(x: number, z: number): boolean
  /** Highest walkable outdoor surface at or below ceiling, or null if unavailable. */
  getGroundHeightAt?(x: number, z: number, ceiling?: number): number | null
  getMinimapConfig?(): MinimapConfig | null
  getHideSeekArenas?(): HideSeekArenaSpec[]
  setTreeVisible?(treeId: string, visible: boolean): void
  restoreAllTreesVisual?(): void
  /** Loaded campus and tree triangles include all instances, independent of view and shadow passes. */
  getMemoryStats?(): { meshes: number; triangles: number; interiorsLoaded: number }
  /** Static, non-destructible surfaces with unique names and current world matrices. */
  getColliderMeshes(): Mesh[]
  update(dt: number): void
  dispose(): void
}
