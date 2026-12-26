import type {
  CampusChunkEntry, CampusChunkManifest, DestructibleTargetSpec, InteriorZoneSpec, LandmarkInfo, PropCatalogItem, Vec3,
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

/** Fail early on corrupt manifests, before requesting meshes or registering colliders. */
export function validateManifest(data: unknown): CampusChunkManifest {
  if (!object(data) || !positive(data.version) || !Number.isInteger(data.version) || !vector(data.origin)) {
    throw new Error('Invalid campus manifest')
  }
  const chunks = list<CampusChunkEntry>(data.chunks, 'chunks', item =>
    path(item.url) && optionalPath(item.colliderUrl) && vector(item.center) &&
    positive(item.radius) && Number.isFinite(item.priority))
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
  return { version: data.version, origin: data.origin, chunks, landmarks, destructibles, propCatalog,
    ...(interiors === undefined ? {} : { interiors: interiors as CampusChunkManifest['interiors'] }) }
}

export function manifestURL(base = import.meta.env.BASE_URL, page = globalThis.location?.href ?? 'http://localhost/'): URL {
  return new URL('assets/campus/manifest.json', new URL(base.endsWith('/') ? base : base + '/', page))
}

/** Accept manifest-local paths as well as site-relative assets/... on nested deployments. */
export function assetURL(path: string, manifest: URL): string {
  const siteRelative = /^(?:\.\/)?assets\//.test(path)
  return new URL(path, siteRelative ? new URL('../../', manifest) : manifest).href
}
