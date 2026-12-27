import { Group, LoadingManager, Mesh, Raycaster, Vector3 } from 'three'
import type { Object3D, Scene } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { IEventBus } from '../types/events'
import type {
  CampusChunkEntry, CampusChunkManifest, DestructibleTreeSpec, HideSeekArenaSpec,
  InteriorZoneSpec, LoadProgress, MinimapConfig, QualityTier, SurfaceMaterial, Vec3,
} from '../types/world'
import { CampusColliders } from './colliders'
import { FALLBACK_MANIFEST, fallbackPlaza } from './fallback'
import { assetURL, manifestURL, validateManifest } from './manifest'
import { CampusPresentation, disposeTree } from './presentation'
import { InteriorCatalog } from './InteriorCatalog'
import { InteriorStreamer } from './InteriorStreamer'
import { isInsideDongfanghongBgmQuietZone } from './CampusGround'
import { InstancedTrees } from './InstancedTrees'
import { generateCampusTrees } from './Trees'
import { FenceMeshes } from './FenceMeshes'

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
  private readonly instancedTrees = new InstancedTrees()
  private fenceMeshes?: FenceMeshes
  private manifest?: CampusChunkManifest
  private url = manifestURL()
  private loading?: Promise<void>
  private ready = false
  private tier: QualityTier = 'medium'
  private interiorZones: ReturnType<InteriorCatalog['build']> = []
  private interiorRuntime: ReturnType<InteriorCatalog['build']> = []
  private trees: DestructibleTreeSpec[] = []

  constructor(private readonly bus: IEventBus) {
    this.root.name = 'Campus'
    this.interiors = new InteriorStreamer(bus, this.catalog)
  }

  init(scene: Scene): void {
    scene.add(this.root)
    this.interiors.init(scene)
    this.instancedTrees.init(scene)
  }

  loadInitialChunks(progress: LoadProgress): Promise<void> {
    this.loading ??= this.stream(progress).then(() => { this.ready = !this.controller.signal.aborted })
    return this.loading
  }

  getLandmarks() { return this.manifest?.landmarks.slice() ?? [] }
  getDestructibles() { return this.manifest?.destructibles.slice() ?? [] }
  getProps() { return this.manifest?.propCatalog.slice() ?? [] }
  getMinimapConfig(): MinimapConfig | null {
    if (!this.manifest?.minimap) return null
    return {
      url: assetURL(this.manifest.minimap.url, this.url),
      bounds: { ...this.manifest.minimap.bounds },
      northUp: true,
    }
  }
  getHideSeekArenas(): HideSeekArenaSpec[] {
    return (this.manifest?.hideSeekArenas ?? []).map(a => ({
      ...a,
      center: [...a.center] as Vec3,
      spawnPosition: [...a.spawnPosition] as Vec3,
      landmarkIds: a.landmarkIds.slice(),
    }))
  }
  getColliderMeshes(): Mesh[] { return this.colliders.meshes.slice() }
  getChunkColliderReady(x: number, z: number): boolean { return this.colliders.ground.hasCoverage(x, z) }
  getGroundHeightAt(x: number, z: number, ceiling = Infinity): number | null {
    return this.colliders.ground.sample(x, z, ceiling)?.height ?? null
  }
  getInteriorZones() { return this.interiorRuntime.map(zone => ({ ...zone, propAnchors: zone.propAnchors.slice() })) }
  isInteriorActive(id: string): boolean { return this.interiors.isActive(id) }
  getInteriorAt(pos: Vec3): InteriorZoneSpec | null {
    try {
      const active = this.interiors.getInteriorAt(pos)
      if (active) return active
    } catch {
      // Manifest portal records are intentionally richer than the legacy runtime shape.
    }
    const direct = this.interiorZones.find(zone => {
      const b = (zone as any).bounds
      return b && pos[0] >= b.min[0] && pos[0] <= b.max[0] && pos[2] >= b.min[2] && pos[2] <= b.max[2]
    })
    if (direct) return direct
    const nearest = this.interiorRuntime.find(zone => {
      const c = (zone as any).center
      return c && Math.hypot(pos[0] - c[0], pos[2] - c[2]) < Math.max((zone as any).width, (zone as any).depth) / 2
    })
    return nearest ?? null
  }
  setPlayerPositionForStreaming(pos: Vec3): void { this.interiors.setPlayerPosition(pos) }
  getDestructibleTrees(): DestructibleTreeSpec[] { return this.trees.slice() }
  setTreeVisible(treeId: string, visible: boolean): void { this.instancedTrees.setTreeVisible(treeId, visible) }
  restoreAllTreesVisual(): void { this.instancedTrees.restoreAllTreesVisual() }
  getSurfaceAt(pos: Vec3): SurfaceMaterial {
    return this.colliders.ground.surfaceAt(pos, this.getInteriorAt(pos))
  }
  isInsideDongfanghongBgmQuietZone(pos: Vec3): boolean { return isInsideDongfanghongBgmQuietZone(pos) }
  getExtraSolidColliders() {
    return this.colliders.barriers.solids.slice().concat(this.fenceMeshes?.getSolidColliders() ?? [], this.manifest?.facilityColliders ?? [], this.interiors.getExtraSolidColliders())
  }
  getMemoryStats(): { meshes: number; triangles: number; interiorsLoaded: number } {
    const pres = this.presentation.getStats()
    const tree = this.instancedTrees.getStats()
    return {
      meshes: pres.meshes + tree.meshes,
      triangles: pres.triangles + tree.triangles,
      interiorsLoaded: this.interiors.activeCount,
    }
  }

  setQuality(tier: QualityTier): void {
    this.tier = tier
    this.presentation.setQuality(tier)
    this.interiors.setQuality(tier)
    this.instancedTrees.setQuality(tier)
  }

  follow(position: Vec3): void {
    this.presentation.follow(position)
  }

  update(evening: number, dt = 0, fogFar?: number): void {
    this.presentation.update(evening, dt, fogFar)
    this.interiors.update()
  }

  dispose(): void {
    this.controller.abort()
    this.manager.abort()
    this.presentation.dispose()
    this.interiors.dispose()
    this.instancedTrees.dispose()
    this.colliders.dispose()
    this.fenceMeshes = undefined
    this.interiorRuntime = []
    disposeTree(this.root)
    this.manifest = undefined
    this.trees = []
    this.interiorZones = []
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
      this.installFences()
    } catch (error) {
      if (signal.aborted) return
      this.report('校园地图加载失败，已启用离线广场', error)
      this.installFallback()
      progress(1, '离线广场就绪')
      return
    }

    const chunks = this.manifest.chunks.slice().sort((a, b) => b.priority - a.priority)
    const failed = new Set<string>()
    for (const [i, entry] of chunks.entries()) {
      if (signal.aborted) return
      const report = (fraction: number) => {
        if (!signal.aborted) progress(.04 + .88 * (i + fraction) / chunks.length, entry.name)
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
    this.interiorZones = this.manifest?.interiors?.length
      ? this.manifest.interiors as ReturnType<InteriorCatalog['build']>
      : this.catalog.build(this.colliders.ground)
    this.interiorRuntime = this.catalog.build(this.colliders.ground)
    this.interiors.register(this.interiorRuntime)
    this.interiors.setQuality(this.tier)

    // Load real DigitalHNU instanced trees from manifest (4 InstancedMesh draw calls)
    if (this.manifest?.trees?.length) {
      this.trees = this.manifest.trees.slice()
      progress(.95, '载入校园香樟林')
      await this.instancedTrees.load(
        this.gltf,
        this.url,
        this.manifest.treePrototypes ?? [],
        this.trees,
        signal,
      )
      if (signal.aborted) return
      this.instancedTrees.setQuality(this.tier)
    } else {
      this.trees = generateCampusTrees(this.colliders.ground)
    }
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
        if (!signal.aborted) this.report(entry.name + '碰撞网格缺失', error)
        throw error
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
    scene.userData.interiorZones = this.manifest?.interiors?.filter(zone => zone.chunkId === id) ?? []
    const replaced = this.catalog.inspect(scene)
    if (scene.userData.interiorZones.length) this.root.userData.interiorZones = [
      ...(this.root.userData.interiorZones ?? []), ...scene.userData.interiorZones]

    this.presentation.add(scene, replaced, this.ready)
    const start = this.colliders.meshes.length
    const firstSolid = this.colliders.barriers.solids.length
    this.colliders.add(collision, id, replaced)
    if (this.ready) {
      for (const solid of this.colliders.barriers.solids.slice(firstSolid)) {
        this.bus.emit('world:solid-added', solid)
      }
      for (const mesh of this.getColliderMeshes().slice(start)) {
        this.bus.emit('world:collider-added', { id: mesh.name, mesh })
      }
    }
  }

  private installFences(): void {
    if (!this.manifest?.fenceSegments) return
    this.fenceMeshes = new FenceMeshes(this.manifest.fenceSegments)
    for (const chunk of this.manifest.chunks) {
      const group = this.fenceMeshes.build(chunk.id)
      if (group) this.root.add(group)
    }
  }

  private installFallback(): void {
    this.manifest = structuredClone(FALLBACK_MANIFEST)
    this.installFences()
    const spawn = this.manifest.landmarks[0]
    this.attach(spawn.chunkId, fallbackPlaza(spawn.position, spawn.lookAt, true))
  }

  private patchMissingAreas(failed: Set<string>): void {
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
