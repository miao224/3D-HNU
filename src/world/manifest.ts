import type {
  CampusChunkEntry, CampusChunkManifest, DestructibleTargetSpec, DestructibleTreeSpec, FenceSegmentSpec, SolidBox,
  HideSeekArenaSpec, InteriorZoneSpec, LandmarkInfo, MapBounds, MinimapConfig,
  PropCatalogItem, TreePrototypeSpec, Vec3,
} from '../types/world'

type Data = Record<string, unknown>

function object(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function vector(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
}

function sizes(value: unknown): boolean {
  return vector(value) && value.every(positive)
}

function path(value: unknown): boolean {
  return text(value) && !/^(?:javascript|data):/i.test(value.trim())
}

function mapBounds(value: unknown): value is MapBounds {
  return object(value) &&
    typeof value.minX === 'number' && Number.isFinite(value.minX) &&
    typeof value.maxX === 'number' && Number.isFinite(value.maxX) && value.minX < value.maxX &&
    typeof value.minZ === 'number' && Number.isFinite(value.minZ) &&
    typeof value.maxZ === 'number' && Number.isFinite(value.maxZ) && value.minZ < value.maxZ
}

function interiorBounds(value: unknown): value is InteriorZoneSpec['bounds'] {
  if (!object(value) || !vector(value.min) || !vector(value.max)) return false
  const min = value.min, max = value.max
  return min.every((v, i) => v < max[i])
}

function optionalPath(value: unknown): boolean {
  return value === undefined || path(value)
}

function list<T>(value: unknown, label: string, valid: (item: Data) => boolean): T[] {
  if (!Array.isArray(value)) throw new Error('Missing ' + label)
  const ids = new Set<string>()
  for (const item of value) {
    if (!object(item) || !text(item.id) || !text(item.name) || ids.has(item.id) || !valid(item)) {
      throw new Error('Invalid or duplicate item in ' + label)
    }
    ids.add(item.id)
  }
  return value
}

function idList<T>(value: unknown, label: string, valid: (item: Data) => boolean): T[] {
  if (!Array.isArray(value)) throw new Error('Missing ' + label)
  const ids = new Set<string>()
  for (const item of value) {
    if (!object(item) || !text(item.id) || ids.has(item.id) || !valid(item)) {
      throw new Error('Invalid or duplicate item in ' + label)
    }
    ids.add(item.id)
  }
  return value
}

/** Fail early on corrupt manifests, before requesting meshes or registering colliders. */
export function validateManifest(data: unknown): CampusChunkManifest {
  if (!object(data) || !positive(data.version) || !Number.isInteger(data.version) || !vector(data.origin)) {
    throw new Error('Invalid campus manifest')
  }
  const chunks = list<CampusChunkEntry>(data.chunks, 'chunks', item =>
    path(item.url) && optionalPath(item.colliderUrl) &&
    (item.bounds === undefined || mapBounds(item.bounds)) &&
    vector(item.center) && positive(item.radius) && Number.isFinite(item.priority))
  const landmarks = list<LandmarkInfo>(data.landmarks, 'landmarks', item =>
    typeof item.subtitle === 'string' && vector(item.position) && vector(item.lookAt) &&
    chunks.some(chunk => chunk.id === item.chunkId))
  if (!landmarks.length || !chunks.length) throw new Error('Empty campus manifest')
  const destructibles = list<DestructibleTargetSpec>(data.destructibles, 'destructibles', item =>
    landmarks.some(landmark => landmark.id === item.landmarkId) &&
    vector(item.position) && sizes(item.size) && positive(item.maxHp) &&
    positive(item.shardCount) && Number.isInteger(item.shardCount) && optionalPath(item.intactUrl) &&
    text(item.colorHex) && /^#[a-fA-F0-9]{6}$/.test(item.colorHex) &&
    (item.kind === undefined || ['structure', 'wall', 'barrel', 'prop'].includes(String(item.kind))) &&
    (item.explosiveChain === undefined || typeof item.explosiveChain === 'boolean'))
  const propCatalog = list<PropCatalogItem>(data.propCatalog, 'propCatalog', item =>
    optionalPath(item.url) && positive(item.scale) && sizes(item.colliderSize) &&
    text(item.fallbackShape) && ['bike', 'trashbin', 'bench', 'cone', 'stall', 'planter',
      'desk', 'bookshelf', 'dispenser', 'extinguisher', 'box-stack', 'locker', 'coffee-table', 'chair']
      .includes(item.fallbackShape))
  const interiors = data.interiors === undefined ? undefined : list<InteriorZoneSpec>(data.interiors, 'interiors', item =>
    text(item.buildingId) && ['academic', 'library', 'lab', 'cafe-club', 'dorm', 'shop'].includes(String(item.archetype)) &&
    Number.isInteger(item.seed) && interiorBounds(item.bounds) && Number.isInteger(item.floors) &&
    Number(item.floors) >= 1 && Number(item.floors) <= 4 && positive(item.floorHeight) && vector(item.entrancePosition) &&
    Number.isFinite(item.entranceYaw) && positive(item.doorWidth) && item.doorWidth >= 2.6 &&
    Array.isArray(item.propAnchors) && item.propAnchors.length >= 6 && item.propAnchors.length <= 18 &&
    item.propAnchors.every(vector))

  let minimap: MinimapConfig | undefined
  if (data.minimap !== undefined) {
    if (!object(data.minimap) || !path(data.minimap.url) || !mapBounds(data.minimap.bounds) ||
        data.minimap.northUp !== true) {
      throw new Error('Invalid minimap config')
    }
    minimap = {
      url: String(data.minimap.url),
      bounds: { ...data.minimap.bounds },
      northUp: true,
    }
  }

  const treePrototypes = data.treePrototypes === undefined ? undefined
    : idList<TreePrototypeSpec>(data.treePrototypes, 'treePrototypes', item =>
      path(item.url) && positive(item.trunkHeight) && positive(item.canopyRadius))

  const trees = data.trees === undefined ? undefined
    : idList<DestructibleTreeSpec>(data.trees, 'trees', item =>
      vector(item.position) && positive(item.height) && positive(item.canopyRadius) &&
      text(item.colorHex) && /^#[a-fA-F0-9]{6}$/.test(item.colorHex) &&
      text(item.trunkColorHex) && /^#[a-fA-F0-9]{6}$/.test(item.trunkColorHex) &&
      (item.prototypeId === undefined || text(item.prototypeId)) &&
      (item.scale === undefined || positive(item.scale)) &&
      (item.rotationY === undefined || (typeof item.rotationY === 'number' && Number.isFinite(item.rotationY))) &&
      (item.protected === undefined || typeof item.protected === 'boolean'))

  const fenceSegments = data.fenceSegments === undefined ? undefined
    : list<FenceSegmentSpec>(data.fenceSegments, 'fenceSegments', item =>
      chunks.some(chunk => chunk.id === item.chunkId) &&
      ['railing', 'balustrade', 'handrail', 'fence', 'chain-link', 'wall'].includes(String(item.kind)) &&
      vector(item.start) && vector(item.end) && positive(item.height) && positive(item.thickness) &&
      item.thickness >= .2 && item.thickness <= .4)
  const facilityColliders = data.facilityColliders === undefined ? undefined
    : list<SolidBox>(data.facilityColliders, 'facilityColliders', item =>
      vector(item.position) && sizes(item.halfExtents) && Number.isFinite(item.rotationY ?? 0))
  const lampSolids = data.lampSolids === undefined ? undefined : (() => {
    if (!Array.isArray(data.lampSolids)) throw new Error('Invalid lampSolids')
    const ids = new Set<string>()
    const values = data.lampSolids as unknown[]
    if (!values.every(item => object(item) && typeof item.id === 'string' &&
      !ids.has(item.id) && (ids.add(item.id), item.id.startsWith('campus/')) &&
      item.tag === 'lamp' && vector(item.position) && sizes(item.halfExtents) &&
      Number.isFinite(item.rotationY ?? 0))) throw new Error('Invalid lampSolids')
    return values as SolidBox[]
  })()
  const lampAssemblies = data.lampAssemblies === undefined ? undefined : (() => {
    if (!Array.isArray(data.lampAssemblies) ||
      !data.lampAssemblies.every(item => Array.isArray(item) && item.length === 9 &&
        item.every(value => typeof value === 'number' && Number.isFinite(value)))) {
      throw new Error('Invalid lampAssemblies')
    }
    return data.lampAssemblies as number[][]
  })()
  const hideSeekArenas = data.hideSeekArenas === undefined ? undefined
    : list<HideSeekArenaSpec>(data.hideSeekArenas, 'hideSeekArenas', item =>
      ['core-academic', 'yuelu-hall', 'full-campus'].includes(String(item.id)) &&
      typeof item.subtitle === 'string' && vector(item.center) && positive(item.radius) &&
      vector(item.spawnPosition) && Array.isArray(item.landmarkIds) &&
      item.landmarkIds.every(id => typeof id === 'string' && landmarks.some(l => l.id === id)))

  return {
    version: data.version, origin: data.origin, chunks, landmarks, destructibles, propCatalog,
    ...(interiors === undefined ? {} : { interiors: interiors as CampusChunkManifest['interiors'] }),
    ...(minimap === undefined ? {} : { minimap }),
    ...(treePrototypes === undefined ? {} : { treePrototypes }),
    ...(trees === undefined ? {} : { trees }),
    ...(hideSeekArenas === undefined ? {} : { hideSeekArenas }),
    ...(fenceSegments === undefined ? {} : { fenceSegments }),
    ...(facilityColliders === undefined ? {} : { facilityColliders }),
    ...(lampAssemblies === undefined ? {} : { lampAssemblies }),
    ...(lampSolids === undefined ? {} : { lampSolids }),
  }
}

export function manifestURL(base = import.meta.env.BASE_URL, page = globalThis.location?.href ?? 'http://localhost/'): URL {
  return new URL('assets/campus/manifest.json', new URL(base.endsWith('/') ? base : base + '/', page))
}

/** Accept manifest-local paths as well as site-relative assets/... on nested deployments. */
export function assetURL(path: string, manifest: URL): string {
  const siteRelative = /^(?:\.\/)?assets\//.test(path)
  return new URL(path, siteRelative ? new URL('../../', manifest) : manifest).href
}

/** Same half-open ownership planes as geometry_ops.chunks(). */
export function campusChunk(x: number, z: number) {
  if (x < -90) return 'yuelu_academy'
  if (z >= 190) return 'south_engineering'
  return x >= 330 ? 'peach_lake_east' : 'core_plaza'
}
