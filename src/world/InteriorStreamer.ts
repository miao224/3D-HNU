import { Group, OrthographicCamera, Scene, WebGLRenderTarget } from 'three'
import type { WebGLRenderer } from 'three'
import type { IEventBus } from '../types/events'
import type { InteriorZoneStatus, QualityTier, Vec3 } from '../types/world'
import { indoorAnchors } from './InteriorAnchors'
import { interiorAt, localPoint, type InteriorCatalog, type Building } from './InteriorCatalog'
import { generateInterior, prepareInterior, type GeneratedInterior } from './InteriorGenerator'
import { roomAt } from './InteriorLayout'
import { InteriorResources } from './InteriorMeshes'

export const INTERIOR_STREAM_RADIUS = 35
export const INTERIOR_MAX_ACTIVE = 2
export const INTERIOR_EVICT_RADIUS = 41
const PREPARE_RADIUS = 65
const SWITCH_MARGIN = 3
const FLOOR_MARGIN = .18

/** Only local streaming state is transient. All prop anchors stay available
 * from the catalog regardless of quality, proximity or network authority. */
export class InteriorStreamer {
  readonly group = new Group()
  private readonly pool = new InteriorResources()
  private readonly active = new Map<string, GeneratedInterior>()
  private cached?: GeneratedInterior
  private readonly recipes = new Map<Building, ReturnType<typeof prepareInterior>>()
  private scene?: Scene
  private renderer?: WebGLRenderer
  private idle?: number
  private predicted?: Building
  private player?: Vec3
  private status: InteriorZoneStatus | null = null
  private buildings: Building[] = []
  private tier: QualityTier = 'medium'
  private dirty = true
  private disposed = false

  constructor(private readonly bus: IEventBus, _catalog?: InteriorCatalog) {
    this.group.name = 'Enterable interiors'
  }

  init(scene: Scene, renderer?: WebGLRenderer): void {
    this.scene = scene
    this.renderer = renderer
    scene.add(this.group)
  }

  register(buildings: Building[]): void {
    if (this.disposed) return
    this.buildings = buildings.map(b => b.propAnchors.length ? b : { ...b, propAnchors: indoorAnchors(b) })
    const current = new Set(this.buildings)
    for (const b of this.recipes.keys()) if (!current.has(b)) this.recipes.delete(b)
    if (this.cached && !current.has(this.cached.building)) {
      this.cached.dispose()
      this.cached = undefined
    }
    this.predicted = undefined
    this.schedule()
    this.dirty = true
  }

  setQuality(tier: QualityTier): void {
    this.tier = tier
    this.dirty = true
  }

  setPlayerPosition(pos: Vec3): void {
    if (this.disposed || !pos.every(Number.isFinite)) return
    if (this.player && pos.every((v, i) => v === this.player![i])) return
    this.player = [...pos]
    this.dirty = true
  }

  getInteriorAt(pos: Vec3) { return interiorAt(this.buildings, pos) }

  update(): void {
    if (this.disposed || !this.player) return
    const at = this.getInteriorAt(this.player)
    if (this.dirty || (at && !this.active.has(at.id))) this.select(this.player, at)
    for (const { building, doors } of this.active.values()) {
      if (!doors.length) continue
      const [x, y, z] = building.entrancePosition
      const distance = Math.hypot(this.player[0] - x, this.player[2] - z)
      const amount = this.player[1] > y + 2.6 ? 0 : Math.max(0, Math.min(1, (6.6 - distance) / 1.8))
      for (const [i, pane] of doors.entries()) {
        pane.position.x = building.offset + (i ? 1 : -1) * (1 + 2 * amount) * building.doorWidth / 4
      }
      if (amount && !doors[0].userData.opened) this.bus.emit('audio:play', { id: 'door-open', position: building.entrancePosition })
      doors[0].userData.opened = amount > 0
    }
    const slot = at && this.active.get(at.id)
    if (!slot) { this.leave(); return }

    const [x, y, z] = localPoint(at, this.player)
    const prior = this.status?.buildingId === at.buildingId ? this.status.floor - 1 : undefined
    let level = Math.max(0, Math.min(at.floors - 1, Math.round(y / at.floorHeight)))
    if (prior !== undefined && Math.abs(y - prior * at.floorHeight) < at.floorHeight / 2 + FLOOR_MARGIN) {
      level = prior
    }
    const roomLabel = roomAt(at, slot.plans[level], x, z)
    if (prior === level && this.status?.roomLabel === roomLabel) return
    this.status = { buildingId: at.buildingId, buildingName: at.name, floor: level + 1, roomLabel }
    this.bus.emit('world:interior-zone', { ...this.status })
  }

  private leave() {
    if (!this.status) return
    this.status = null
    this.bus.emit('world:interior-zone', null)
  }

  private select(at: Vec3, occupied: Building | null) {
    this.dirty = false
    const nearest = this.buildings.map(building => {
      const [x, , z] = localPoint(building, at)
      const distance = Math.hypot(
        Math.max(0, Math.abs(x) - building.width / 2),
        Math.max(0, Math.abs(z) - building.depth / 2),
      )
      const live = this.active.has(building.id)
      const priority = occupied === building ? -Infinity : distance - (live ? SWITCH_MARGIN : 0)
      return { building, priority, distance, live }
    }).sort((a, b) => a.priority - b.priority || a.building.id.localeCompare(b.building.id))

    const cap = this.tier === 'low' ? 1 : INTERIOR_MAX_ACTIVE
    const wanted = nearest.filter(item =>
      item.distance <= (item.live ? INTERIOR_EVICT_RADIUS : INTERIOR_STREAM_RADIUS)).slice(0, cap)
    // Rescue a returning slot before an outgoing room replaces it. All old
    // solids are removed before the destination is registered.
    const reuse = wanted.find(item => item.building === this.cached?.building) && this.cached
    if (reuse) this.cached = undefined
    for (const [id, slot] of this.active) {
      if (!wanted.some(item => item.building === slot.building)) this.unload(id)
    }
    for (const { building } of wanted) if (!this.active.has(building.id)) {
      this.load(building, building === reuse?.building ? reuse : undefined)
    }
    const next = wanted.length < cap ? nearest.find(item =>
      !this.active.has(item.building.id) && item.distance <= PREPARE_RADIUS) : undefined
    const retained = nearest.find(item => item.building === this.cached?.building)
    this.predicted = next && (!retained || next.distance + SWITCH_MARGIN < retained.distance)
      ? next.building : undefined
    this.schedule()
  }

  private recipe(building: Building) {
    const ready = this.recipes.get(building)
    if (ready) return ready
    const recipe = prepareInterior(building)
    this.recipes.set(building, recipe)
    return recipe
  }

  // Build at most one packed CPU recipe per idle slice. Read the latest
  // prediction inside the callback so a teleport cannot start a stale job.
  private schedule() {
    if (this.disposed || this.idle !== undefined || typeof requestIdleCallback === 'undefined') return
    if (!this.predicted && this.recipes.size === this.buildings.length) return
    this.idle = requestIdleCallback(() => {
      this.idle = undefined
      if (this.disposed) return
      const b = this.predicted ?? this.buildings.find(b => !this.recipes.has(b))
      if (!b) return
      if (this.recipes.has(b)) {
        this.predicted = undefined
        this.prewarm(b.id)
      } else this.recipe(b)
      this.schedule()
    }, { timeout: this.predicted ? 180 : 1500 })
  }

  private load(building: Building, reuse?: GeneratedInterior) {
    const interior = reuse ?? generateInterior(building, this.pool, this.recipe(building))
    this.group.add(interior.visual)
    this.active.set(building.id, interior)
    this.bus.emit('world:collider-added', { id: interior.collision.name, mesh: interior.collision })
    for (const collider of interior.extraColliders) this.bus.emit('world:solid-added', collider)
  }

  private unload(id: string) {
    const slot = this.active.get(id)
    if (!slot) return
    if (this.status?.buildingId === slot.building.buildingId) this.leave()
    this.bus.emit('world:collider-removed', slot.collision.name)
    for (const collider of slot.extraColliders) this.bus.emit('world:collider-removed', collider.id)
    this.active.delete(id)
    slot.visual.removeFromParent()
    for (const [i, pane] of slot.doors.entries()) {
      pane.position.x = slot.building.offset + (i ? 1 : -1) * slot.building.doorWidth / 4
      pane.userData.opened = false
    }
    if (this.disposed || !this.buildings.includes(slot.building)) {
      slot.dispose()
      return
    }
    this.cached?.dispose()
    this.cached = slot
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.leave()
    for (const id of [...this.active.keys()]) this.unload(id)
    this.cached?.dispose()
    this.cached = undefined
    if (this.idle !== undefined) cancelIdleCallback(this.idle)
    this.predicted = this.scene = this.renderer = undefined
    this.recipes.clear()
    this.group.removeFromParent()
    this.group.clear()
    this.buildings = []
    this.pool.dispose()
  }

  get activeIds(): string[] { return [...this.active.keys()] }
  isActive(id: string): boolean { return this.active.has(id) }
  get activeCount(): number { return this.active.size }
  get activeLabelCount(): number { return this.pool.activeLabelCount }
  get preparedId(): string | undefined { return this.cached?.building.id }
  getExtraSolidColliders() {
    return [...this.active.values()].flatMap(slot => slot.extraColliders)
  }

  /** Build a detached room ahead of a predicted approach without registering
   * physics, emitting events, or adding visible geometry. */
  prewarm(buildingId: string): boolean {
    if (this.disposed) return false
    if (this.active.has(buildingId) || this.preparedId === buildingId) return true
    const building = this.buildings.find(b => b.id === buildingId)
    if (!building) return false
    this.cached?.dispose()
    this.cached = undefined
    const slot = generateInterior(building, this.pool, this.recipe(building))
    this.cached = slot
    const renderer = this.renderer, scene = this.scene
    if (renderer?.compileAsync && scene) {
      // Prepare the on-screen program with the live fog. A separate tiny
      // draw uploads all buffer and texture data without touching the canvas.
      const camera = new OrthographicCamera(-90, 90, 90, -90, .1, 220)
      camera.position.set(...building.center)
      camera.position.y += 100
      camera.rotation.x = -Math.PI / 2
      void renderer.compileAsync(slot.visual, camera, scene).then(() => {
        if (this.cached !== slot || renderer.xr.isPresenting) return
        const stage = new Scene(), target = new WebGLRenderTarget(4, 4)
        stage.fog = scene.fog
        stage.add(slot.visual)
        const prior = renderer.getRenderTarget()
        const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel()
        try {
          renderer.setRenderTarget(target)
          renderer.render(stage, camera)
        } finally {
          renderer.setRenderTarget(prior, face, mip)
          slot.visual.removeFromParent()
          target.dispose()
        }
      }).catch(error => {
        if (!this.disposed) this.bus.emit('app:error', { source: 'world', message: String(error) })
      })
    }
    return true
  }
}
