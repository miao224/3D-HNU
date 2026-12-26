import { BoxGeometry, Group, LoadingManager, Mesh, Raycaster, Vector3 } from 'three'
import type { Object3D, Scene } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { IEventBus } from '../types/events'
import type {
  CampusChunkEntry, CampusChunkManifest, LoadProgress, QualityTier, Vec3,
} from '../types/world'
import { CampusColliders } from './colliders'
import { FALLBACK_MANIFEST, fallbackPlaza } from './fallback'
import { assetURL, manifestURL, validateManifest } from './manifest'
import { CampusPresentation, disposeTree } from './presentation'
import { InteriorCatalog } from './InteriorCatalog'
import { InteriorStreamer } from './InteriorStreamer'
import { isInsideDongfanghongBgmQuietZone } from './CampusGround'
import type { DestructibleTreeSpec, InteriorZoneSpec, SurfaceMaterial } from '../types/world'
import { generateCampusTrees } from './Trees'

export { FALLBACK_MANIFEST, validateManifest }

export class CampusLoader {
  private readonly root = new Group()
  private readonly manager = new LoadingManager()
  private readonly gltf = new GLTFLoader(this.manager).setMeshoptDecoder(MeshoptDecoder)
  private readonly controller = new AbortController()
  private readonly presentation = new CampusPresentation()
  private readonly colliders = new CampusColliders()
  private readonly catalog = new InteriorCatalog()
  private readonly interiors: InteriorStreamer
  private manifest?: CampusChunkManifest
  private url = manifestURL()
  private loading?: Promise<void>
  private ready = false
  private tier: QualityTier = 'medium'
  private interiorZones: ReturnType<InteriorCatalog['build']> = []
  private trees: DestructibleTreeSpec[] = []

  constructor(private readonly bus: IEventBus) {
    this.root.name = 'Campus'
    this.interiors = new InteriorStreamer(bus, this.catalog)
  }

  init(scene: Scene): void {
    scene.add(this.root)
    this.interiors.init(scene)
  }

  loadInitialChunks(progress: LoadProgress): Promise<void> {
    this.loading ??= this.stream(progress).then(() => { this.ready = !this.controller.signal.aborted })
    return this.loading
  }

  getLandmarks() { return this.manifest?.landmarks.slice() ?? [] }
  getDestructibles() { return this.manifest?.destructibles.slice() ?? [] }
  getProps() { return this.manifest?.propCatalog.slice() ?? [] }
  getColliderMeshes(): Mesh[] { return this.colliders.meshes.concat(this.colliders.getSolidMeshes()) }
  getInteriorZones(): InteriorZoneSpec[] { return this.interiorZones.map(zone => ({ ...zone, propAnchors: zone.propAnchors.slice() })) }
  getInteriorAt(pos: Vec3): InteriorZoneSpec | null { return this.interiors.getInteriorAt(pos) }
  setPlayerPositionForStreaming(pos: Vec3): void { this.interiors.setPlayerPosition(pos) }
  getDestructibleTrees(): DestructibleTreeSpec[] { return this.trees.slice() }
  getSurfaceAt(pos: Vec3): SurfaceMaterial {
    return this.colliders.ground.surfaceAt(pos, this.interiors.getInteriorAt(pos))
  }
  isInsideDongfanghongBgmQuietZone(pos: Vec3): boolean { return isInsideDongfanghongBgmQuietZone(pos) }
  getExtraSolidColliders() {
    return this.colliders.barriers.solids.slice().concat(this.interiors.getExtraSolidColliders())
  }

  setQuality(tier: QualityTier): void {
    this.tier = tier
    this.presentation.setQuality(tier)
    this.interiors.setQuality(tier)
  }

  follow(position: Vec3): void {
    this.presentation.follow(position)
    this.interiors.setPlayerPosition(position)
  }

  update(evening: number): void {
    this.presentation.update(evening)
    this.interiors.update(1 / 60)
  }

  dispose(): void {
    this.controller.abort()
    this.manager.abort()
    this.presentation.dispose()
    this.interiors.dispose()
    this.colliders.dispose()
    disposeTree(this.root)
    this.manifest = undefined
  }

  private async stream(progress: LoadProgress): Promise<void> {
    const { signal } = this.controller
    progress(0, '载入校园地图')
    try {
      const response = await fetch(this.url, { signal })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      if (response.url) this.url = new URL(response.url)
      const manifest = validateManifest(await response.json())
      if (signal.aborted) return
      this.manifest = manifest
    } catch (error) {
      if (signal.aborted) return
      this.report('校园地图加载失败，已启用离线广场', error)
      this.installFallback()
      progress(1, '离线广场就绪')
      return
    }

    const chunks = this.manifest.chunks.slice().sort((a, b) => b.priority - a.priority)
    const failed = new Set<string>()
    // A manifest has no per-file byte counts. Divide work per chunk, using
    // available transfer lengths and reserving the tail for decode and physics.
    for (const [i, entry] of chunks.entries()) {
      if (signal.aborted) return
      const report = (fraction: number) => {
        if (!signal.aborted) progress(.04 + .95 * (i + fraction) / chunks.length, entry.name)
      }
      report(0)
      try {
        await this.load(entry, report)
      } catch (error) {
        if (signal.aborted) return
        failed.add(entry.id)
        this.report(entry.name + '加载失败', error)
      }
      report(1)
    }
    if (signal.aborted) return
    if (failed.size === chunks.length) this.installFallback()
    else if (failed.size) this.patchMissingAreas(failed)
    this.presentation.setQuality(this.tier)
    this.interiorZones = this.catalog.build(this.colliders.ground)
    this.colliders.finalizeSolids()
    this.interiors.register(this.interiorZones)
    this.interiors.setQuality(this.tier)
    this.trees = generateCampusTrees(this.colliders.ground)
    progress(1, failed.size ? '备用场景就绪' : '校园就绪')
  }

  private async load(entry: CampusChunkEntry, report: (fraction: number) => void): Promise<void> {
    const { signal } = this.controller
    const url = assetURL(entry.url, this.url)
    const { scene } = await this.gltf.loadAsync(url, event => {
      if (event.total > 0) report(.82 * Math.min(1, event.loaded / event.total))
    })
    if (signal.aborted) {
      disposeTree(scene)
      return
    }
    report(.86)
    let collision: Object3D = scene
    if (entry.colliderUrl) {
      try {
        collision = (await this.gltf.loadAsync(assetURL(entry.colliderUrl, this.url))).scene
      } catch (error) {
        if (!signal.aborted) this.report(entry.name + '使用可见网格碰撞', error)
      }
    }
    try {
      if (signal.aborted) {
        disposeTree(scene)
        return
      }
      this.attach(entry.id, scene, collision)
    } finally {
      if (collision !== scene) disposeTree(collision)
    }
  }

  private attach(id: string, scene: Group, collision: Object3D = scene): void {
    scene.name = 'Campus/' + id
    this.root.add(scene)
    const replaced = this.catalog.inspect(scene)
    this.presentation.add(scene, replaced)
    const start = this.colliders.meshes.length
    this.colliders.add(collision, id, replaced)
    if (this.ready) {
      for (const solid of this.colliders.barriers.solids) {
        const mesh = new Mesh(new BoxGeometry(2, 2, 2))
        mesh.name = solid.id
        mesh.position.fromArray(solid.position)
        mesh.rotation.y = solid.rotationY ?? 0
        mesh.scale.set(solid.halfExtents[0] * 2, solid.halfExtents[1] * 2, solid.halfExtents[2] * 2)
        mesh.updateMatrixWorld()
        this.bus.emit('world:collider-added', { id: mesh.name, mesh })
      }
    }
    // Initial meshes are consumed by getColliderMeshes() once. Any chunks
    // streamed after that handoff become raycastable as soon as they attach.
    if (this.ready) {
      for (const mesh of this.getColliderMeshes().slice(start)) {
        this.bus.emit('world:collider-added', { id: mesh.name, mesh })
      }
    }
  }

  private installFallback(): void {
    this.manifest = structuredClone(FALLBACK_MANIFEST)
    const spawn = this.manifest.landmarks[0]
    this.attach(spawn.chunkId, fallbackPlaza(spawn.position, spawn.lookAt, true))
  }

  private patchMissingAreas(failed: Set<string>): void {
    // Entry paths can cross chunk boundaries. Check every landing, even when
    // the building loaded and only the neighbouring ground is missing.
    const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0), 0, 1.5)
    const supported = ([x, y, z]: Vec3) => {
      ray.ray.origin.set(x, y + .35, z)
      return ray.intersectObjects(this.colliders.meshes, false).length > 0
    }
    const repaired = new Set<string>()
    for (const point of this.getLandmarks()) {
      const missing = failed.has(point.chunkId)
      if (!missing && supported(point.position)) continue
      const full = missing && !repaired.has(point.chunkId)
      this.attach('fallback/' + point.id, fallbackPlaza(point.position, point.lookAt, full))
      repaired.add(point.chunkId)
    }
    for (const target of this.getDestructibles()) {
      const [x, y, z] = target.position
      const foot: Vec3 = [x, y - target.size[1] / 2 + .024, z]
      if (!supported(foot)) this.attach('fallback/' + target.id, fallbackPlaza(foot, [x, y, z - 1], false))
    }
  }

  private report(message: string, error: unknown): void {
    this.bus.emit('app:error', {
      source: 'world',
      message: message + '（' + (error instanceof Error ? error.message : String(error)) + '）',
    })
  }
}
