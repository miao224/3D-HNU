import { Group } from 'three'
import type { Scene } from 'three'
import type { IEventBus } from '../types/events'
import type { InteriorZoneStatus, QualityTier, Vec3 } from '../types/world'
import { interiorAt, localPoint, type InteriorCatalog, type Building } from './InteriorCatalog'
import { generateInterior, type GeneratedInterior } from './InteriorGenerator'
import { roomAt } from './InteriorLayout'
import { InteriorResources } from './InteriorMeshes'

export const INTERIOR_STREAM_RADIUS = 35
export const INTERIOR_MAX_ACTIVE = 2
export const INTERIOR_EVICT_RADIUS = 41
const SWITCH_MARGIN = 3
const FLOOR_MARGIN = .18

/** Only local streaming state is transient. All prop anchors stay available
 * from the catalog regardless of quality, proximity or network authority. */
export class InteriorStreamer {
  readonly group = new Group()
  private readonly pool = new InteriorResources()
  private readonly active = new Map<string, GeneratedInterior>()
  private player?: Vec3
  private status: InteriorZoneStatus | null = null
  private buildings: Building[] = []
  private tier: QualityTier = 'medium'
  private dirty = true
  private disposed = false

  constructor(private readonly bus: IEventBus, _catalog?: InteriorCatalog) {
    this.group.name = 'Enterable interiors'
  }

  init(scene: Scene): void { scene.add(this.group) }

  register(buildings: Building[]): void {
    this.buildings = buildings.slice()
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
    }).filter(item => item.distance <= (item.live ? INTERIOR_EVICT_RADIUS : INTERIOR_STREAM_RADIUS))
      .sort((a, b) => a.priority - b.priority || a.building.id.localeCompare(b.building.id))

    const cap = this.tier === 'low' ? 1 : INTERIOR_MAX_ACTIVE
    const wanted = nearest.slice(0, cap)
    for (const id of this.active.keys()) if (!wanted.some(item => item.building.id === id)) this.unload(id)
    for (const { building } of wanted) if (!this.active.has(building.id)) this.load(building)
  }

  private load(building: Building) {
    const interior = generateInterior(building, this.pool)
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
    slot.dispose()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.leave()
    for (const id of [...this.active.keys()]) this.unload(id)
    this.group.removeFromParent()
    this.group.clear()
    this.buildings = []
    this.pool.dispose()
  }

  get activeIds(): string[] { return [...this.active.keys()] }
  isActive(id: string): boolean { return this.active.has(id) }
  get activeCount(): number { return this.active.size }
  get activeLabelCount(): number { return this.pool.activeLabelCount }
  getExtraSolidColliders() {
    return [...this.active.values()].flatMap(slot => slot.extraColliders)
  }
}
