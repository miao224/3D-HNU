import { BoxGeometry, Group, Mesh, Vector3 } from 'three'
import type { Scene } from 'three'
import type { IEventBus } from '../types/events'
import type { QualityTier, Vec3 } from '../types/world'
import { InteriorCatalog } from './InteriorCatalog'
import { generateInterior, type GeneratedInterior } from './InteriorGenerator'
import { InteriorResources } from './InteriorMeshes'

interface Slot {
  interior: GeneratedInterior
  distance: number
}

export class InteriorStreamer {
  readonly group = new Group()
  private readonly pool = new InteriorResources()
  private readonly active = new Map<string, Slot>()
  private readonly dynamicMeshes = new Map<string, Mesh[]>()
  private readonly meshes = new Map<string, Mesh[]>()
  private readonly player = new Vector3(Infinity, Infinity, Infinity)
  private tier: QualityTier = 'medium'
  private dirty = true
  private disposed = false
  private elapsed = 0

  constructor(private readonly bus: IEventBus, private readonly catalog: InteriorCatalog) {
    this.group.name = 'Enterable interiors'
  }

  init(scene: Scene): void { scene.add(this.group) }

  register(buildings: ReturnType<InteriorCatalog['build']>): void {
    this.meshes.clear()
    for (const b of buildings) this.meshes.set(b.id, this.catalog.sourceMeshes(b.id))
    this.buildings = buildings
    this.dirty = true
  }

  private buildings: ReturnType<InteriorCatalog['build']> = []

  setQuality(tier: QualityTier): void {
    this.tier = tier
    this.dirty = true
  }

  setPlayerPosition(pos: Vec3): void {
    if (!pos.every(Number.isFinite)) return
    if (this.player.distanceToSquared(new Vector3(...pos)) > 9) this.dirty = true
    this.player.fromArray(pos)
  }

  getInteriorAt(pos: Vec3) {
    for (const b of this.buildings) {
      if (pos[1] < b.bounds.min[1] - .12 || pos[1] >= b.bounds.max[1]) continue
      const c = Math.cos(b.entranceYaw), s = Math.sin(b.entranceYaw)
      const dx = pos[0] - b.center[0], dz = pos[2] - b.center[2]
      const x = dx * c - dz * s, z = dx * s + dz * c
      if (Math.abs(x) <= b.width / 2 && Math.abs(z) <= b.depth / 2) return b
    }
    return null
  }

  update(dt = 0): void {
    if (this.disposed) return
    this.elapsed += dt
    for (const slot of this.active.values()) {
      const b = slot.interior.building
      const distance = Math.hypot(this.player.x - b.center[0], this.player.z - b.center[2])
      if (distance < 3.5) {
        const amount = Math.min(1, (3.5 - distance) / 1.6)
        for (const [i, door] of slot.interior.doors.entries()) {
          const side = i ? 1 : -1
          door.position.x = side * (b.doorWidth / 4 + amount * b.doorWidth / 4)
        }
        if (amount > .01 && !slot.interior.doors.some(d => d.userData.opened)) {
          slot.interior.doors.forEach(d => { d.userData.opened = true })
          this.bus.emit('audio:play', { id: 'door-open', position: b.entrancePosition })
        } else if (amount <= .01) {
          slot.interior.doors.forEach(d => { delete d.userData.opened })
        }
      }
    }
    if (!this.dirty || !this.buildings.length) return
    this.dirty = false
    const cap = this.tier === 'low' ? 3 : 6
    const nearest = this.buildings.map(building => ({
      building, distance: Math.hypot(this.player.x - building.center[0], this.player.z - building.center[2]),
    })).filter(item => item.distance <= 70).sort((a, b) => a.distance - b.distance).slice(0, cap)
    const wanted = new Set(nearest.map(item => item.building.id))
    for (const item of nearest) if (!this.active.has(item.building.id)) this.load(item.building)
    for (const [id] of this.active) if (!wanted.has(id)) this.unload(id)
    for (const item of nearest) {
      const active = this.active.get(item.building.id)
      if (active) active.distance = item.distance
    }
  }

  private load(building: ReturnType<InteriorCatalog['build']>[number]): void {
    const interior = generateInterior(building, this.pool)
    this.group.add(interior.visual)
    this.catalog.setSourceVisible(building.id, false)
    this.active.set(building.id, { interior, distance: 0 })
    this.bus.emit('world:collider-added', { id: interior.collision.name, mesh: interior.collision })
    const dynamic: Mesh[] = []
    for (const collider of interior.extraColliders) {
      const mesh = boxMesh(collider)
      dynamic.push(mesh)
      this.bus.emit('world:collider-added', { id: collider.id, mesh })
    }
    this.dynamicMeshes.set(building.id, dynamic)
  }

  private unload(id: string): void {
    const slot = this.active.get(id)
    if (!slot) return
    this.bus.emit('world:collider-removed', slot.interior.collision.name)
    for (const collider of slot.interior.extraColliders) {
      this.bus.emit('world:collider-removed', collider.id)
    }
    for (const mesh of this.dynamicMeshes.get(id) ?? []) mesh.geometry.dispose()
    this.dynamicMeshes.delete(id)
    slot.interior.dispose()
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
  get activeCount(): number { return this.active.size }
  getExtraSolidColliders() {
    return [...this.active.values()].flatMap(slot => slot.interior.extraColliders)
  }
}

function boxMesh(collider: { id: string; position: Vec3; halfExtents: Vec3; rotationY?: number; tag?: string }): Mesh {
  const mesh = new Mesh()
  mesh.name = collider.id
  const geometry = new BoxGeometry(
    collider.halfExtents[0] * 2, collider.halfExtents[1] * 2, collider.halfExtents[2] * 2)
  mesh.geometry = geometry
  mesh.position.fromArray(collider.position)
  mesh.rotation.y = collider.rotationY ?? 0
  mesh.updateMatrixWorld()
  return mesh
}
