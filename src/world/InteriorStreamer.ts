import { Group, Vector3 } from 'three'
import type { Scene } from 'three'
import type { IEventBus } from '../types/events'
import type { QualityTier, Vec3 } from '../types/world'
import { InteriorCatalog, interiorAt, localPoint, type Building } from './InteriorCatalog'
import { generateInterior, type GeneratedInterior } from './InteriorGenerator'
import { InteriorResources } from './InteriorMeshes'

export class InteriorStreamer {
  readonly group = new Group()
  private readonly pool = new InteriorResources()
  private readonly active = new Map<string, GeneratedInterior>()
  private readonly player = new Vector3(Infinity, Infinity, Infinity)
  private readonly lastSelection = new Vector3(Infinity, Infinity, Infinity)
  private buildings: Building[] = []
  private tier: QualityTier = 'medium'
  private dirty = true
  private disposed = false

  constructor(private readonly bus: IEventBus, private readonly catalog: InteriorCatalog) {
    this.group.name = 'Enterable interiors'
  }

  init(scene: Scene): void { scene.add(this.group) }

  register(buildings: Building[]): void {
    this.buildings = buildings
    this.dirty = true
  }

  setQuality(tier: QualityTier): void {
    this.tier = tier
    this.dirty = true
  }

  setPlayerPosition(pos: Vec3): void {
    if (!pos.every(Number.isFinite)) return
    this.player.fromArray(pos)
    // Compare against the last selection, not the last 16 ms of walking.
    if (this.player.distanceToSquared(this.lastSelection) >= 1) this.dirty = true
  }

  getInteriorAt(pos: Vec3) { return interiorAt(this.buildings, pos) }

  update(): void {
    if (this.disposed || !Number.isFinite(this.player.x)) return
    if (this.dirty) this.select()
    for (const { building, doors } of this.active.values()) {
      const [x, y, z] = building.entrancePosition
      // Keep the sliding doors clear until the trailing camera is inside.
      // The floor above the entrance should never trigger the ground doors.
      const distance = Math.hypot(this.player.x - x, this.player.z - z)
      const amount = this.player.y > y + 2.6 ? 0 : Math.max(0, Math.min(1, (6.6 - distance) / 1.8))
      for (const [i, door] of doors.entries()) {
        door.position.x = building.offset + (i ? 1 : -1) * (1 + 2 * amount) * building.doorWidth / 4
      }
      if (amount > 0 && !doors[0].userData.opened) {
        this.bus.emit('audio:play', { id: 'door-open', position: building.entrancePosition })
      }
      doors[0].userData.opened = amount > 0
    }
  }

  private select(): void {
    this.dirty = false
    this.lastSelection.copy(this.player)
    const at = this.player.toArray()
    // A large teaching block can be more than 70 m across. Keep its walls
    // solid even on a phone approaching a corner in a dense neighbourhood.
    const nearest = this.buildings.map(building => {
      const [x, , z] = localPoint(building, at)
      const distance = Math.hypot(Math.max(0, Math.abs(x) - building.width / 2),
        Math.max(0, Math.abs(z) - building.depth / 2))
      return { building, distance }
    }).filter(item => item.distance <= 70).sort((a, b) => a.distance - b.distance)
    const cap = this.tier === 'low' ? 3 : 6
    const wanted = new Set(nearest.slice(0, cap).map(item => item.building))
    for (const [id, slot] of this.active) if (!wanted.has(slot.building)) this.unload(id)
    for (const building of wanted) if (!this.active.has(building.id)) this.load(building)
  }

  private load(building: Building): void {
    const interior = generateInterior(building, this.pool)
    this.group.add(interior.visual)
    this.catalog.setSourceVisible(building.id, false)
    this.active.set(building.id, interior)
    this.bus.emit('world:collider-added', { id: interior.collision.name, mesh: interior.collision })
    for (const collider of interior.extraColliders) this.bus.emit('world:solid-added', collider)
  }

  private unload(id: string): void {
    const slot = this.active.get(id)
    if (!slot) return
    this.bus.emit('world:collider-removed', slot.collision.name)
    for (const collider of slot.extraColliders) this.bus.emit('world:collider-removed', collider.id)
    slot.dispose()
    this.catalog.setSourceVisible(id, true)
    this.active.delete(id)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const id of [...this.active.keys()]) this.unload(id)
    this.group.removeFromParent()
    this.group.clear()
    this.pool.dispose()
  }

  get activeIds(): string[] { return [...this.active.keys()] }
  isActive(id: string): boolean { return this.active.has(id) }
  get activeCount(): number { return this.active.size }
  getExtraSolidColliders() {
    return [...this.active.values()].flatMap(slot => slot.extraColliders)
  }
}
