import { BoxGeometry, Group, Mesh, Scene } from 'three'
import { describe, expect, it } from 'vitest'
import { EventBus } from '../core/EventBus'
import { CampusGround, isInsideDongfanghongBgmQuietZone } from './CampusGround'
import { InteriorCatalog, type Building } from './InteriorCatalog'
import { generateInterior } from './InteriorGenerator'
import { InteriorResources, MAX_INTERIOR_INSTANCES } from './InteriorMeshes'
import { INTERIOR_MAX_ACTIVE, INTERIOR_STREAM_RADIUS, InteriorStreamer } from './InteriorStreamer'
import { protectedBounds } from './Sanctuaries'

function sampleBuilding(archetype: Building['archetype'] = 'academic'): Building {
  return {
    id: 'test-' + archetype, buildingId: 'test-' + archetype, name: archetype,
    archetype, seed: 123, center: [120, 0, 120], width: 14, depth: 18, offset: 0,
    foundation: .3, silhouette: 6.8, bounds: { min: [113, 0, 111], max: [127, 6.8, 129] },
    entrancePosition: [120, 0, 129], entranceYaw: 0, doorWidth: 2.8, floors: 2,
    floorHeight: 3.4, approach: { run: 1.1, rise: 0 }, propAnchors: [],
  }
}

describe('enterable interior generation', () => {
  it('registers curated modern buildings without EVER hiding real DigitalHNU facades', () => {
    const root = new Group()
    const mesh = new Mesh(new BoxGeometry(50, 12, 63))
    mesh.name = 'B_Fulin'
    mesh.position.set(114, 6, 156)
    root.add(mesh)
    const catalog = new InteriorCatalog()
    const hidden = catalog.inspect(root)
    const ground = new CampusGround()
    const buildings = catalog.build(ground)
    // NEVER hide real DigitalHNU building meshes!
    expect(hidden.size).toBe(0)
    expect(mesh.visible).toBe(true)
    expect(buildings).toHaveLength(1)
    expect(buildings[0].id).toBe('fulin_hall')
    expect(buildings.every(b => !protectedBounds(b.bounds))).toBe(true)
    expect(buildings[0].doorWidth).toBeGreaterThanOrEqual(2.6)
    expect(buildings[0].propAnchors.length).toBeGreaterThanOrEqual(6)
  })

  it.each(['academic', 'library', 'lab', 'cafe-club', 'dorm', 'shop'] as const)(
    'generates %s with <= 180 instances, open door, stairs, and clean label disposal', archetype => {
      const resources = new InteriorResources()
      const generated = generateInterior(sampleBuilding(archetype), resources)
      expect(generated.building.floors).toBe(2)
      expect(generated.building.propAnchors.length).toBeGreaterThanOrEqual(6)
      expect(generated.doors).toHaveLength(2)
      expect(generated.instanceCount).toBeLessThanOrEqual(MAX_INTERIOR_INSTANCES)
      expect(generated.extraColliders.some(c => c.tag === 'interior-stair')).toBe(true)
      expect(generated.collision.geometry.index!.count).toBeGreaterThan(0)
      expect(resources.activeLabelCount).toBeGreaterThan(0)
      generated.dispose()
      expect(resources.activeLabelCount).toBe(0)
      resources.dispose()
    })

  it('streams at most 2 interiors within 35m and disposes distant slots cleanly', () => {
    const bus = new EventBus()
    const streamer = new InteriorStreamer(bus, new InteriorCatalog())
    streamer.init(new Scene())
    streamer.register(Array.from({ length: 8 }, (_, i) => ({
      ...sampleBuilding('academic'), id: 'b' + i, buildingId: 'b' + i,
      center: [120 + i * 12, 0, 120], bounds: { min: [113 + i * 12, 0, 111], max: [127 + i * 12, 6.8, 129] },
    })))
    streamer.setPlayerPosition([120, 0, 120])
    streamer.update()
    expect(streamer.activeCount).toBe(INTERIOR_MAX_ACTIVE)
    expect(INTERIOR_MAX_ACTIVE).toBe(2)
    expect(INTERIOR_STREAM_RADIUS).toBe(35)
    // Move beyond 35m from all buildings -> all unload and labels dispose
    streamer.setPlayerPosition([400, 0, 120])
    streamer.update()
    expect(streamer.activeCount).toBe(0)
    expect(streamer.activeLabelCount).toBe(0)
    streamer.dispose()
    expect(streamer.activeCount).toBe(0)
  })

  it('uses interior materials and the respectful square radius', () => {
    expect(new CampusGround().surfaceAt([120, 1, 120], sampleBuilding('library'))).toBe('wood')
    expect(new CampusGround().surfaceAt([120, 1, 120], sampleBuilding('academic'))).toBe('tile')
    expect(isInsideDongfanghongBgmQuietZone([55, 0, 0])).toBe(true)
    expect(isInsideDongfanghongBgmQuietZone([55.01, 0, 0])).toBe(false)
  })
})
