import { Mesh, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { PROTECTED_MONUMENTS } from '../core/Monuments'
import type { DemolitionEvent } from '../types/gameplay'
import type { DestructibleTreeSpec, Vec3 } from '../types/world'
import { DestructibleTrees } from './DestructibleTrees'
import { fixture, player, pose, snapshot } from './testFixture'

function makeInstancedCampusTrees(): DestructibleTreeSpec[] {
  const trees: DestructibleTreeSpec[] = []
  // 810 real campus trees distributed across a dense 30x27 grid in East/South campus (outside monuments).
  let id = 0
  for (let gx = 0; gx < 30; gx++) {
    for (let gz = 0; gz < 27; gz++) {
      const x = 140 + gx * 12
      const z = -20 + gz * 12
      trees.push({
        id: `campus-tree-${id++}`,
        position: [x, 0, z],
        height: 5.5 + (id % 4) * 0.8,
        canopyRadius: 1.8 + (id % 3) * 0.4,
        colorHex: '#3f9b53',
        trunkColorHex: '#6c4830',
        prototypeId: id % 2 === 0 ? 'camphor' : 'ginkgo',
        scale: 1,
        rotationY: (id * 0.7) % (Math.PI * 2),
        protected: false,
      })
    }
  }
  // Explicitly flagged protected trees right in the middle of the valid blast zone.
  trees.push(
    {
      id: 'protected-flag-tree-1',
      position: [152, 0, -4],
      height: 7,
      canopyRadius: 2.2,
      colorHex: '#2e8b57',
      trunkColorHex: '#5c3c28',
      protected: true,
    },
    {
      id: 'protected-mao-tree',
      position: [6, 0, 6],
      height: 6.5,
      canopyRadius: 2.0,
      colorHex: '#2e8b57',
      trunkColorHex: '#5c3c28',
      protected: false,
    },
    {
      id: 'protected-yuelu-tree',
      position: [-210, 8, -40],
      height: 8,
      canopyRadius: 2.4,
      colorHex: '#2e8b57',
      trunkColorHex: '#5c3c28',
      protected: false,
    },
    {
      id: 'protected-red-hall-tree',
      position: [14, 0, 64],
      height: 7,
      canopyRadius: 2.0,
      colorHex: '#2e8b57',
      trunkColorHex: '#5c3c28',
      protected: false,
    },
  )
  return trees
}

describe('Instanced real-tree demolition (800+ trees, spatial hash & bounded pooling)', () => {
  it('indexes 800+ real trees with zero duplicate static meshes, blasts any non-protected tree, blocks protected ones, caps animations at 16, and restores cleanly', async () => {
    const f = await fixture([])
    const trees = makeInstancedCampusTrees()
    const visibleMap = new Map<string, boolean>(trees.map(t => [t.id, true]))
    const setTreeVisible = vi.fn((id: string, visible: boolean) => { visibleMap.set(id, visible) })
    const restoreAllTreesVisual = vi.fn(() => { for (const k of visibleMap.keys()) visibleMap.set(k, true) })

    f.context.world.getDestructibleTrees.mockReturnValue(trees)
    Object.assign(f.context.world, { setTreeVisible, restoreAllTreesVisual })

    const controller = new DestructibleTrees(f.context)
    const grove = f.scene.getObjectByName('destructible-grove')!

    // Zero upfront static tree meshes should be created in instanced mode!
    expect(grove.children).toHaveLength(0)
    // 804 non-protected trees indexed (6 trees inside 七舍 early-heritage bounds + 4 explicit/monument protected trees excluded).
    expect(controller.indexedCount).toBe(804)

    // Blast right next to protected-flag-tree-1 and valid campus trees around [152, 0, -8].
    const blast1: DemolitionEvent = {
      id: 'b1', actorId: 'local', weapon: 'shock-grenade', origin: [152, 0.5, -8], radius: 12, power: 132, timestamp: 1,
    }
    const hits1 = controller.blast(blast1)
    expect(hits1).toBeGreaterThan(0)
    expect(controller.getToppledTreeIds()).toHaveLength(hits1)
    expect(controller.getToppledTreeIds()).not.toContain('protected-flag-tree-1')
    expect(visibleMap.get('protected-flag-tree-1')).toBe(true)
    expect(setTreeVisible).toHaveBeenCalledTimes(hits1)
    for (const id of controller.getToppledTreeIds()) {
      expect(visibleMap.get(id)).toBe(false)
    }
    expect(f.sound.play).toHaveBeenCalledWith('tree-fall', expect.any(Array))

    // Blast 12 more locations across the 810-tree campus to topple 60+ trees!
    for (let i = 0; i < 12; i++) {
      const origin: Vec3 = [180 + i * 28, 0.5, 40 + (i % 4) * 36]
      controller.blast({
        id: `mega-${i}`, actorId: 'local', weapon: 'shock-grenade', origin, radius: 12, power: 132, timestamp: i + 2,
      })
      // Concurrent falling animations MUST stay strictly <= 16, stumps <= 24, leaf bursts <= 16!
      expect(controller.activeFallingCount).toBeLessThanOrEqual(16)
      expect(controller.activeStumpCount).toBeLessThanOrEqual(24)
      expect(controller.activeLeafBurstCount).toBeLessThanOrEqual(16)
    }
    expect(controller.count).toBeGreaterThanOrEqual(40)

    // Animate trees falling, bouncing, settling, and fading out cleanly.
    for (let step = 0; step < 90; step++) controller.update(0.1)
    expect(controller.activeFallingCount).toBe(0)
    expect(controller.activeLeafBurstCount).toBe(0)

    // Protected monument blasts must NEVER topple any tree.
    const beforeProtected = controller.count
    for (const m of PROTECTED_MONUMENTS) {
      expect(controller.blast({
        id: 'prot-' + m.id, actorId: 'local', weapon: 'c4', origin: [m.x, 0, m.z], radius: 6.8, power: 145, timestamp: 99,
      })).toBe(0)
    }
    expect(controller.count).toBe(beforeProtected)
    expect(visibleMap.get('protected-mao-tree')).toBe(true)
    expect(visibleMap.get('protected-yuelu-tree')).toBe(true)
    expect(visibleMap.get('protected-red-hall-tree')).toBe(true)

    // Restore brings ALL trees back in 1ms via world.restoreAllTreesVisual().
    controller.restore(true)
    expect(restoreAllTreesVisual).toHaveBeenCalledOnce()
    expect(controller.getToppledTreeIds()).toEqual([])
    expect(controller.activeFallingCount).toBe(0)
    expect(controller.activeStumpCount).toBe(0)
    expect([...visibleMap.values()].every(v => v)).toBe(true)

    // Late-join hydrate hides only valid non-protected trees and ignores protected ones.
    controller.hydrate(['campus-tree-0', 'campus-tree-5', 'protected-flag-tree-1', 'protected-mao-tree'])
    expect(controller.getToppledTreeIds()).toEqual(['campus-tree-0', 'campus-tree-5'])
    expect(visibleMap.get('campus-tree-0')).toBe(false)
    expect(visibleMap.get('campus-tree-5')).toBe(false)
    expect(visibleMap.get('protected-flag-tree-1')).toBe(true)
    expect(visibleMap.get('protected-mao-tree')).toBe(true)

    // Disposing restores instanced tree visibility for other modes.
    controller.dispose()
    expect(restoreAllTreesVisual).toHaveBeenCalledTimes(2)
    f.game.dispose()
  })

  it('syncs instanced toppled trees through DemolitionMode snapshots, blocks multiplayer manual restore, and restores on brawl restart', async () => {
    const f = await fixture([], [player('peer', [170, 0, 0])])
    const trees: DestructibleTreeSpec[] = [
      { id: 't1', position: [152, 0, -5], height: 6, canopyRadius: 1.8, colorHex: '#4a9e5c', trunkColorHex: '#6c4830' },
      { id: 't2', position: [155, 0, -6], height: 6.5, canopyRadius: 2.0, colorHex: '#4a9e5c', trunkColorHex: '#6c4830' },
      { id: 't-prot', position: [153, 0, -5], height: 6, canopyRadius: 1.8, colorHex: '#4a9e5c', trunkColorHex: '#6c4830', protected: true },
    ]
    const setTreeVisible = vi.fn()
    const restoreAllTreesVisual = vi.fn()
    f.context.world.getDestructibleTrees.mockReturnValue(trees)
    Object.assign(f.context.world, { setTreeVisible, restoreAllTreesVisual })

    f.game.setMode('demolition')
    f.act({ type: 'brawl-start' })
    f.act({ type: 'fire', weapon: 'firework-rpg', origin: [150, 1.51, 0], direction: [0, -0.3, -1] })
    f.advance(.2, pose([150, 0, 0]))

    expect(f.game.getState().toppledTreeIds).toEqual(expect.arrayContaining(['t1', 't2']))
    expect(f.game.getState().toppledTreeIds).not.toContain('t-prot')
    expect(setTreeVisible).toHaveBeenCalledWith('t1', false)
    expect(setTreeVisible).toHaveBeenCalledWith('t2', false)
    expect(setTreeVisible).not.toHaveBeenCalledWith('t-prot', false)
    expect(f.context.network.sendAction).toHaveBeenCalledWith(expect.objectContaining({ type: 'tree-topple', treeId: 't1' }))

    // Multiplayer manual restore is strictly blocked.
    const callsBefore = restoreAllTreesVisual.mock.calls.length
    f.game.handleAction({ type: 'reset-damage' }, 'local')
    f.game.handleAction({ type: 'reset-damage' }, 'peer')
    expect(restoreAllTreesVisual).toHaveBeenCalledTimes(callsBefore)
    expect(f.game.getState().toppledTreeIds).toHaveLength(2)

    // Victory + new brawl restarts and restores all trees automatically.
    for (let i = 0; i < 3; i++) f.act({ type: 'pvp-damage', targetPeerId: 'peer', damage: 68 })
    expect(f.game.getState().demolitionMatch?.phase).toBe('victory')
    f.act({ type: 'brawl-start' })
    expect(restoreAllTreesVisual.mock.calls.length).toBeGreaterThan(callsBefore)
    expect(f.game.getState().toppledTreeIds).toEqual([])

    // Guest snapshot hydration hides toppled instanced trees and ignores protected ones.
    const guest = await fixture([], [player('host')], false)
    const guestSetVisible = vi.fn()
    guest.context.world.getDestructibleTrees.mockReturnValue(trees)
    Object.assign(guest.context.world, { setTreeVisible: guestSetVisible, restoreAllTreesVisual: vi.fn() })
    guest.game.applySnapshot(snapshot({
      ...guest.game.getState(),
      mode: 'demolition',
      toppledTreeIds: ['t1', 't-prot'],
    }, 1))
    expect(guestSetVisible).toHaveBeenCalledWith('t1', false)
    expect(guestSetVisible).not.toHaveBeenCalledWith('t-prot', false)
    expect(guest.game.getState().toppledTreeIds).toEqual(['t1'])

    guest.game.dispose()
    f.game.dispose()
  })

  it('uses shared pooled falling geometries that do not multiply with blast count', async () => {
    const f = await fixture([])
    const trees = makeInstancedCampusTrees().slice(0, 40)
    f.context.world.getDestructibleTrees.mockReturnValue(trees)
    Object.assign(f.context.world, { setTreeVisible: vi.fn(), restoreAllTreesVisual: vi.fn() })

    const controller = new DestructibleTrees(f.context)
    const grove = f.scene.getObjectByName('destructible-grove')!
    for (let i = 0; i < 8; i++) {
      controller.blast({
        id: `geo-${i}`, actorId: 'local', weapon: 'shock-grenade',
        origin: [145 + i * 18, 0.5, -10 + (i % 3) * 18], radius: 12, power: 132, timestamp: i,
      })
    }
    const geometries = new Set<string>()
    grove.traverse(node => {
      if (node instanceof Mesh && node.geometry) geometries.add(node.geometry.uuid)
    })
    // Only the 6 shared pool geometries exist regardless of how many trees were toppled.
    expect(geometries.size).toBeLessThanOrEqual(6)
    expect(new Vector3().length()).toBe(0)
    controller.dispose()
    f.game.dispose()
  })
})
