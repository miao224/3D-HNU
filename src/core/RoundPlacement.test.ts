import { expect, it } from 'vitest'
import { fixture, player } from '../gameplay/testFixture'
import { PropLayout } from '../gameplay/PropLayout'
import type { InteriorZoneSpec } from '../types/world'
import { HERITAGE_BOUNDS, inSanctuary } from './Monuments'
import { activeHuntArena } from './Placement'

function room(index: number, x: number, z: number): InteriorZoneSpec {
  const id = 'hall-' + index
  return {
    id, name: id, buildingId: id, archetype: 'academic', seed: index + 71,
    bounds: { min: [x - 4, 0, z - 4], max: [x + 4, 7, z + 4] }, floors: 2, floorHeight: 3.5,
    entrancePosition: [x, 0, z - 4], entranceYaw: 0,
    propAnchors: [[x - 2, 0, z], [x + 2, 0, z], [x - 2, 3.5, z], [x + 2, 3.5, z]],
  }
}

it('regenerates seeded arena decorations in outdoor pockets and all 18 modern interiors every round', async () => {
  const f = await fixture([], [player('friend', [50, 0, 15])])
  const modern = Array.from({ length: 18 }, (_, i) => room(i, 86 + i % 6 * 16, 40 + Math.floor(i / 6) * 20))
  // Deliberately supply bad anchors, including one inside the Red Hall
  // footprint but well outside its circular landmark exclusion.
  const rooms = modern.concat(room(18, 0, 0), room(19, 43, 80), room(20, 400, 80))
  const { world } = f.context
  world.getInteriorZones.mockReturnValue(rooms)
  f.game.setMode('hide-and-seek')
  const rounds = []
  for (let i = 0; i < 3; i++) {
    f.act({ type: 'start-round' })
    const state = f.game.getState()
    const arena = activeHuntArena({}, state)!
    const group = f.scene.getObjectByName('hunt-decorations')!
    const seed = group.userData.layoutSeed
    expect(seed).toBe(state.hideSeek.layoutSeed)
    const expected = new PropLayout(f.physics, world.getLandmarks(), world.getPropCatalog(), seed, rooms, arena)
    const placements = group.children.map(node => [node.userData.zone, node.userData.propId, node.position.toArray(), node.rotation.y])
    expect(placements).toEqual(expected.decorations.map(p => [p.zone, p.item.id, p.position, p.yaw]))
    const zones = new Set(group.children.map(node => node.userData.zone))
    expect(zones).toContain('dongfanghong_square')
    for (const zone of modern) expect(zones).toContain(zone.id)
    for (const { position, radius } of expected.decorations) {
      const [x, , z] = position
      expect(Math.hypot(x - arena.center[0], z - arena.center[2]) + radius).toBeLessThan(arena.radius)
      expect(inSanctuary(position, radius)).toBe(false)
      expect(HERITAGE_BOUNDS.some(([, l, r, n, f]) => x >= l && x <= r && z >= n && z <= f)).toBe(false)
    }
    if (rounds.length) {
      expect(seed).not.toBe(rounds.at(-1)!.seed)
      expect(placements).not.toEqual(rounds.at(-1)!.placements)
    }
    rounds.push({ seed, placements })
    f.act({ type: 'end-round' })
  }
  f.game.dispose()
})
