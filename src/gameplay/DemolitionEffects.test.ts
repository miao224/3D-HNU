import { InstancedMesh, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { PROTECTED_MONUMENTS } from '../core/Monuments'
import type { DemolitionEvent, GameplayAction } from '../types/gameplay'
import type { DestructibleTargetSpec, DestructibleTreeSpec, LandmarkInfo, Vec3 } from '../types/world'
import { BlastRules } from './BlastRules'
import { campuses, fixture, rangeHall, player, pose, snapshot } from './testFixture'

const tree: DestructibleTreeSpec = {
  id: 'maple', height: 6, canopyRadius: 1.6, position: [154, 0, -6],
  trunkColorHex: '#854333', colorHex: '#65bc71',
}
const rpg = { type: 'fire', weapon: 'firework-rpg', origin: [150, 1.51, 0], direction: [0, 0, -1] } satisfies GameplayAction
const barrel: DestructibleTargetSpec = {
  ...rangeHall, kind: 'barrel', position: [153, .7, -5], size: [1, 1.4, 1],
  id: 'supplies', maxHp: 70, explosiveChain: true,
}
const wall: DestructibleTargetSpec = { ...rangeHall, kind: 'wall' }
const mao: Vec3 = [0, 1, 0]
const botanic = [tree, { ...tree, id: 'sacred', position: mao }]
const event: DemolitionEvent = { id: 'blast', actorId: 'host', timestamp: 0, weapon: 'c4', origin: [150, 0, -5], power: 145, radius: 6.8 }

describe('campus demolition effects', () => {
  it.each([['wall', 8, 24], ['structure', 900, 42]] as const)(
    'cracks %s on contact, shatters it on breach, topples and restores the grove', async (kind, shardCount, expected) => {
      const f = await fixture([{ ...wall, kind, shardCount }])
      f.context.world.getDestructibleTrees.mockReturnValue(botanic)
      f.camera.position.set(...rpg.origin)
      const shake = vi.fn()
      f.bus.on('camera:shake', shake)
      f.game.setMode('demolition')
      const oak = f.scene.getObjectByName('destructible-tree-maple')!
      const trunk = oak.getObjectByName('tree-trunk-canopy')!
      expect(f.scene.getObjectByName('destructible-tree-sacred')).toBeUndefined()
      f.act(rpg)
      f.advance(.13)
      expect(f.sound.playCue.mock.calls.filter(([cue]) => cue === 'rpg-fire')).toHaveLength(1)
      expect(f.scene.getObjectByName('hairline-cracks')?.visible).toBe(true)
      const spray = f.scene.getObjectByName('wall-shatter')!.getObjectByName('tumbling-shards') as InstancedMesh
      expect(spray.count).toBe(expected)
      for (const id of ['dust-trails', 'cel-flash', 'rising-smoke', 'shockwave', 'scorch', 'sparks', 'impact-flash', 'label-damage']) {
        expect(f.scene.getObjectByName(id)).toBeDefined()
      }
      expect(shake).toHaveBeenCalledWith(expect.objectContaining({ intensity: 1 }))
      expect(oak.getObjectByName('splintered-stump')?.visible).toBe(true)
      expect((oak.getObjectByName('fluttering-leaves') as InstancedMesh).count).toBeGreaterThanOrEqual(36)
      expect(f.sound.play).toHaveBeenCalledWith('tree-fall', tree.position)
      expect(f.game.getState().demolitionMatch?.treesToppled).toBe(1)
      expect(f.game.getState()).toMatchObject({ toppledTreeIds: ['maple'] })
      f.advance(.45)
      const tilt = new Vector3(0, 1, 0).applyQuaternion(trunk.quaternion)
      expect(tilt.x).toBeGreaterThan(.1)
      expect(tilt.z).toBeLessThan(0)
      f.act(rpg)
      f.advance(.13)
      expect(f.game.getState().demolitionDamage.hall.destroyed).toBe(true)
      expect(f.physics.spawnDebris.mock.calls[0][0]).toHaveLength(expected)
      expect(f.game.getDebrisMeshes()).toHaveLength(expected)
      expect(f.sound.play).toHaveBeenCalledWith('debris-shatter', expect.any(Array))
      expect(f.scene.getObjectByName('label-combo')).toBeDefined()
      f.advance(4)
      expect(oak.getObjectByName('fluttering-leaves')).toBeUndefined()
      expect(new Vector3(0, 1, 0).applyQuaternion(trunk.quaternion).x).toBeGreaterThan(.9)
      f.act({ type: 'reset-damage' })
      expect(f.game.getState()).toMatchObject({ toppledTreeIds: [], demolitionMatch: { treesToppled: 0, buildingsDestroyed: 0 } })
      expect(f.game.getDebrisMeshes()).toHaveLength(0)
      expect(f.scene.getObjectByName('scorch')).toBeUndefined()
      expect(f.boxes.size).toBe(1)
      const building = f.scene.getObjectByName('destructible-hall')!
      expect(building.scale.y).toBeLessThan(.1)
      f.advance(.29)
      expect(trunk.quaternion.w).toBeLessThan(1)
      expect(building.scale.y).toBeGreaterThan(.5)
      f.advance(.31)
      expect(trunk.quaternion.w).toBeCloseTo(1)
      expect(building.scale.y).toBeCloseTo(1)
      expect(oak.userData.toppled).toBe(false)
      expect(oak.getObjectByName('splintered-stump')?.visible).toBe(false)
      f.game.dispose()
    },
  )

  it('launches staggered crate blasts at 220 ms intervals, counts combos and restores the explosives', async () => {
    const f = await fixture([wall, barrel, { ...barrel, id: 'crate', kind: 'prop', position: [147, .7, -5] }])
    f.game.setMode('demolition')
    f.act(rpg)
    f.advance(.12)
    expect(f.explosions).toHaveLength(1)
    expect(f.boxes.size).toBe(1)
    f.advance(.219)
    expect(f.explosions).toHaveLength(1)
    f.advance(.001)
    expect(f.explosions).toHaveLength(2)
    expect(f.explosions[1]).toMatchObject({ origin: barrel.position, power: 185, radius: 12 })
    expect(f.sound.play).toHaveBeenCalledWith('chain-blast', barrel.position)
    expect(f.boxes.size).toBe(0)
    f.advance(.22)
    expect(f.explosions).toHaveLength(3)
    expect(f.game.getState().demolitionMatch).toMatchObject({ buildingsDestroyed: 3, comboCount: 7 })
    f.act({ type: 'reset-damage' })
    expect(f.boxes.size).toBe(3)
    expect(Object.values(f.game.getState().demolitionDamage).every(t => t.hp === t.maxHp)).toBe(true)
    f.act(rpg)
    f.advance(.12)
    f.act({ type: 'reset-damage' })
    f.advance(1)
    expect(f.explosions).toHaveLength(4)
    f.game.dispose()
  })

  it('produces rubble, craters and a shockwave even without nearby buildings', async () => {
    const f = await fixture([])
    f.game.setMode('demolition')
    f.act({ ...rpg, direction: [0, -1, -.4] })
    f.advance(.1)
    expect(f.explosions).toHaveLength(1)
    for (const id of ['ground-rubble', 'tumbling-shards', 'scorch', 'shockwave']) expect(f.scene.getObjectByName(id)).toBeDefined()
    f.game.dispose()
  })

  it('blocks host and guest restore until a restart clears every transient, tree, structure and ghost', async () => {
    const f = await fixture([wall, barrel], [player('peer', [160, 0, 0])])
    f.context.world.getDestructibleTrees.mockReturnValue(botanic)
    f.game.setMode('demolition')
    f.act({ type: 'brawl-start' })
    f.act(rpg)
    f.advance(.13, pose([150, 0, 0]))
    f.advance(.23, pose([150, 0, 0]))
    expect(f.boxes.size).toBe(0)
    for (const requestor of ['peer', 'local']) {
      f.game.handleAction({ type: 'reset-damage' }, requestor)
      expect(f.game.getState().demolitionMatch?.treesToppled).toBe(1)
      expect(f.scene.getObjectByName('scorch')).toBeDefined()
      expect(f.game.getDebrisMeshes().length).toBeGreaterThan(0)
      expect(f.boxes.size).toBe(0)
    }
    for (let i = 0; i < 3; i++) f.act({ type: 'pvp-damage', targetPeerId: 'peer', damage: 68 })
    expect(f.game.getState().demolitionMatch?.phase).toBe('victory')
    f.act({ type: 'brawl-start' })
    expect(f.game.getState()).toMatchObject({ toppledTreeIds: [], demolitionMatch: {
      phase: 'brawl-active', comboCount: 0, treesToppled: 0, buildingsDestroyed: 0,
      players: { local: { hp: 100, lifeState: 'alive' }, peer: { hp: 100, lifeState: 'alive' } },
    } })
    expect(f.boxes.size).toBe(2)
    expect(f.game.getDebrisMeshes()).toHaveLength(0)
    expect(f.scene.getObjectByName('destructible-tree-maple')?.userData.toppled).toBe(false)
    for (const name of ['scorch', 'fluttering-leaves', 'ground-rubble', 'golden-fireworks']) expect(f.scene.getObjectByName(name)).toBeUndefined()
    f.game.dispose()
  })
})

describe('sanctuary enforcement', () => {
  const extra: LandmarkInfo[] = [
    { ...campuses[0], id: 'xiao_jinguang', name: '肖劲光故居', position: [310, 0, -50], lookAt: [314, 1, -50] },
    { ...campuses[0], id: 'aiwanting', name: '爱晚亭', position: [280, 0, 70], lookAt: [280, 1, 72] },
  ]
  const forbidden: Vec3[] = [
    ...PROTECTED_MONUMENTS.map(m => [m.x, 0, m.z] as Vec3),
    [14.25, 2, 64], [-132, 2, -70], [-199, 40, -88], [96, 0, -15], [876, -10, 74], [987, -12, 54],
    [-83, 0, -79], ...extra.map(l => l.position),
  ]

  it('enforces protected footprints with or without loaded landmarks and rejects fake target IDs', async () => {
    const landmarks = [...campuses, ...extra]
    const rules = new BlastRules(landmarks)
    for (const at of forbidden) {
      expect(rules.impact(at, 'c4', .01)).toBeTruthy()
      expect(rules.allowed({ ...rangeHall, position: at })).toBe(false)
      expect(rules.allowed({ ...rangeHall, id: 'tower-2', position: at })).toBe(false)
    }
    expect(rules.crosses([150, 400, -15], [26, 400, -15])).toBe(true)
    expect(rules.zone([NaN, 0, 0])).toBe('invalid')
    expect(rules.impact([101, 0, -15], 'firework-rpg', .01)).toBeTruthy()
    const f = await fixture(forbidden.map((position, i) => ({ ...barrel, id: 'tower-' + i, position })),
      [player('host')], false, landmarks)
    const trees = forbidden.map((position, i) => ({ ...tree, position, id: 'near-' + i }))
    f.context.world.getDestructibleTrees.mockReturnValue(trees)
    f.game.setMode('demolition')
    expect(f.boxes.size).toBe(0)
    expect(f.scene.getObjectByName('destructible-grove')?.children).toHaveLength(0)
    f.game.applySnapshot({ ...snapshot(f.game.getState(), 1), toppledTreeIds: trees.map(t => t.id) })
    forbidden.forEach((origin, i) => f.game.applyDemolitionEvent({ ...event, id: 'bad-' + i, origin, radius: .01 }))
    f.advance(.1)
    expect(f.sound.play).not.toHaveBeenCalled()
    expect(f.physics.spawnDebris).not.toHaveBeenCalled()
    expect(f.scene.getObjectByName('demolition-effects')?.children).toHaveLength(0)
    expect(f.game.getState()).toMatchObject({ toppledTreeIds: [] })
    f.game.dispose()
  })

  it('suppresses swept debris and never projects a scorch into a protected footprint', async () => {
    const f = await fixture([wall])
    f.game.setMode('demolition')
    f.act({ ...rpg, weapon: 'c4' })
    f.act({ type: 'detonate' })
    f.advance(.34)
    const shard = f.game.getDebrisMeshes()[0]
    shard.position.set(80, 0, -15)
    f.scene.updateMatrixWorld()
    expect(shard.visible).toBe(false)
    shard.position.set(155, 0, -15)
    shard.visible = true
    f.scene.updateMatrixWorld()
    expect(shard.visible).toBe(false)
    f.game.dispose()
    const g = await fixture([], [player('host')], false)
    g.game.setMode('demolition')
    g.physics.raycast.mockReturnValue({ point: mao, normal: [0, 1, 0], distance: 1 })
    g.game.applyDemolitionEvent(event)
    expect(g.scene.getObjectByName('scorch')).toBeUndefined()
    g.game.dispose()
  })
})
