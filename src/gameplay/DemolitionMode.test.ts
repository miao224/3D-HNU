import { describe, expect, it } from 'vitest'
import type { BuildingDamageState, DemolitionEvent, GameplayAction } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import { fixture, rangeHall, player, snapshot } from './testFixture'
import { positionAt, traceTrajectory } from './TrajectoryPreview'

const place = { type: 'fire', weapon: 'c4', origin: [150, 1.51, 0], direction: [0, 0, -2] } satisfies GameplayAction
const shot = { ...place, weapon: 'firework-rpg' } satisfies GameplayAction
const grenade = { ...place, weapon: 'shock-grenade' } satisfies GameplayAction
const event: DemolitionEvent = {
  id: 'e1', timestamp: 1, actorId: 'host', weapon: 'c4', power: 145, radius: 6.8, origin: [150, 1.51, -5],
}

const damage = (hp: number): BuildingDamageState => ({ targetId: rangeHall.id, hp, maxHp: rangeHall.maxHp, destroyed: hp === 0 })

describe('Campus demolition', () => {
  it('activates centred boxes only in demolition and damages from the closest surface, including large targets', async () => {
    const f = await fixture([{ ...rangeHall, position: [150, 1.5, -15], size: [4, 3, 20] }])
    const { game, physics, scene } = f
    expect(f.boxes.size).toBe(0)
    game.setMode('demolition')
    expect(physics.registerStaticBox).toHaveBeenCalledExactlyOnceWith('hall', [150, 1.5, -15], [2, 1.5, 10], 'destructible')
    f.act(shot)
    expect(game.getState().demolitionDamage.hall).toEqual(damage(100))
    expect(scene.getObjectByName('firework-rpg')).toBeDefined()
    f.advance(.035)
    expect(f.explosions).toHaveLength(0)
    f.advance(.12)
    expect(f.explosions).toHaveLength(1)
    expect(f.explosions[0].origin[2]).toBeCloseTo(-5, 8)
    expect(game.getState().demolitionDamage.hall).toEqual(damage(33))
    expect(scene.getObjectByName('hairline-cracks')?.visible).toBe(true)
    expect(scene.getObjectByName('scorched-masonry')?.visible).toBe(false)
    expect(f.states.at(-1)?.demolitionDamage.hall.hp).toBe(33)
    game.dispose()
    expect(f.boxes.size).toBe(0)
  })

  it('fractures once, preserves debris slot order and shrinks each mesh before expiry', async () => {
    const f = await fixture()
    f.game.setMode('demolition')
    f.act(place)
    f.act(place)
    f.act({ type: 'detonate' })
    expect(f.explosions).toHaveLength(0)
    f.advance(.33)
    expect(f.game.getState().demolitionDamage.hall).toEqual(damage(0))
    expect(f.scene.getObjectByName('destructible-hall')).toBeUndefined()
    expect(f.physics.removeStaticBody).toHaveBeenCalledExactlyOnceWith('hall')
    const pieces = f.physics.spawnDebris.mock.calls[0][0]
    const handles = f.game.getDebrisMeshes()
    expect(pieces).toHaveLength(8)
    expect(handles).toHaveLength(8)
    expect(new Set(pieces.map(p => p.color))).toContain(0xd66b54)
    for (const [i, config] of pieces.entries()) {
      expect(config.impulse[1]).toBeGreaterThan(0)
      expect(Math.hypot(...config.angularVelocity)).toBeGreaterThan(0)
      expect(handles[i].position.toArray()).toEqual(config.position)
      expect(handles[i].scale.toArray()).toEqual(config.size)
    }
    f.advance(pieces[0].lifetime - .4)
    expect(handles[0].scale.x).toBeCloseTo(pieces[0].size[0] * .5)
    expect(f.physics.spawnDebris).toHaveBeenCalledTimes(1)
    f.advance(4)
    expect(f.game.getDebrisMeshes()).toBe(handles)
    expect(handles.every(h => !h.visible && !h.parent)).toBe(true)
    f.act({ type: 'reset-damage' })
    expect(handles).toHaveLength(0)
    f.act(place)
    f.act({ type: 'detonate' })
    f.advance(.33)
    expect(f.physics.spawnDebris.mock.calls[1][0]).toEqual(pieces)
    f.game.dispose()
  })

  it('requires a surface, caps packs at six per player and keeps 120ms staggering under uneven updates', async () => {
    const f = await fixture([rangeHall], [player('guest', [150, 0, 0])])
    f.game.setMode('demolition')
    f.physics.raycast.withImplementation(() => null, () => f.act({ ...place, direction: [0, 1, 0] }))
    expect(f.scene.getObjectByName('remote-c4')).toBeUndefined()
    for (let i = 0; i < 7; i++) f.act(place)
    f.game.handleAction(place, 'guest')
    expect(f.scene.getObjectByName('campus-weapons')?.children).toHaveLength(7)
    f.advance(.33)
    f.act({ type: 'detonate' })
    expect(f.explosions).toHaveLength(1)
    f.advance(.119)
    expect(f.explosions).toHaveLength(1)
    f.advance(.001)
    expect(f.explosions).toHaveLength(2)
    f.advance(.359)
    expect(f.explosions).toHaveLength(4)
    f.advance(.121)
    expect(f.explosions).toHaveLength(6)
    expect(new Set(f.explosions.map(e => e.id)).size).toBe(6)
    expect(f.explosions.every(e => e.actorId === 'local')).toBe(true)
    f.game.handleAction({ type: 'detonate' }, 'guest')
    expect(f.explosions.at(-1)?.actorId).toBe('guest')
    expect(f.explosions).toHaveLength(7)
    f.game.dispose()
  })

  it('flies the preview arc and hits multiple targets on first contact with the ground', async () => {
    const f = await fixture([-3.6, 3.6].map((x, i) => ({
      ...rangeHall, id: 'tower-' + i, position: [x + 150, 1.5, -13] as Vec3,
    })))
    f.game.setMode('demolition')
    const path = traceTrajectory(f.physics, grenade, grenade.weapon)
    f.act(grenade)
    const orb = f.scene.getObjectByName('shock-grenade')!
    f.advance(.25)
    expect(orb.position.y).toBeGreaterThan(1.51)
    expect(orb.position.toArray()).toEqual(positionAt(path, .25))
    f.advance(path.duration - .251)
    expect(orb.position.y).toBeGreaterThan(0)
    expect(f.explosions).toHaveLength(0)
    f.advance(.001)
    expect(f.explosions).toHaveLength(1)
    expect(f.explosions[0].weapon).toBe('shock-grenade')
    expect(f.explosions[0].origin).toEqual(path.impact)
    expect(f.physics.spawnDebris).toHaveBeenCalledTimes(2)
    expect(f.game.getDebrisMeshes()).toHaveLength(16)
    expect(orb.parent).toBeNull()
    f.game.dispose()
  })

  it('restores colliders, clears flight and stagger queues, VFX, shake and debris, and publishes full health', async () => {
    const f = await fixture()
    f.game.setMode('demolition')
    f.camera.position.x = 150
    f.act(place)
    f.act(place)
    f.advance(.33)
    f.act(shot)
    f.game.handleAction(grenade, 'unknown')
    const projection = f.camera.projectionMatrix.clone()
    f.act({ type: 'detonate' })
    f.advance(.035)
    expect(f.camera.projectionMatrix.equals(projection)).toBe(false)
    expect(f.scene.getObjectByName('scorch')).toBeDefined()
    f.act({ type: 'reset-damage' })
    expect(f.camera.projectionMatrix.equals(projection)).toBe(true)
    expect(f.scene.getObjectByName('scorch')).toBeUndefined()
    expect(f.scene.getObjectByName('campus-weapons')?.children).toHaveLength(0)
    expect(f.physics.clearDebris).toHaveBeenCalledOnce()
    expect(f.physics.registerStaticBox).toHaveBeenCalledTimes(2)
    expect(f.states.at(-1)?.demolitionDamage.hall).toEqual(damage(100))
    expect(f.sound.playCue).toHaveBeenCalledWith('restore', undefined)
    f.act(grenade)
    f.act({ type: 'reset-damage' })
    f.advance(20)
    expect(f.explosions).toHaveLength(1)
    expect(f.scene.getObjectByName('demolition-effects')?.children).toHaveLength(0)
    expect(f.boxes.size).toBe(1)
    f.game.dispose()
  })

  it.each(['effect-first', 'state-first'])('hydrates damage and plays deduplicated replica effects without echo (%s)', async order => {
    const f = await fixture([rangeHall], [player('host')], false)
    const state = { ...f.game.getState(), mode: 'demolition' as const, demolitionDamage: { hall: damage(28) } }
    f.game.applySnapshot(snapshot(state, 1))
    expect(f.scene.getObjectByName('scorched-masonry')?.visible).toBe(true)
    const before = f.states.length
    if (order === 'effect-first') {
      f.game.applyDemolitionEvent(event)
      expect(f.game.getState().demolitionDamage.hall.hp).toBe(28)
      expect(f.states).toHaveLength(before)
    }
    f.game.applySnapshot(snapshot({ ...state, demolitionDamage: { hall: damage(0) } }, 2))
    f.game.applyDemolitionEvent(event)
    f.game.applyDemolitionEvent(event)
    expect(f.game.getState().demolitionDamage.hall).toEqual(damage(0))
    expect(f.physics.spawnDebris).toHaveBeenCalledTimes(1)
    expect(f.sound.play).toHaveBeenCalledExactlyOnceWith('explosion', event.origin)
    expect(f.explosions).toHaveLength(0)
    f.game.applySnapshot(snapshot({ ...state, demolitionDamage: { hall: damage(100) } }, 3))
    expect(f.boxes.size).toBe(1)
    expect(f.game.getDebrisMeshes()).toHaveLength(0)
    expect(f.scene.getObjectByName('scorch')).toBeUndefined()
    f.game.dispose()
  })

  it('late joins ruined buildings silently and continues with migrated authority', async () => {
    const f = await fixture([rangeHall], [player('host')], false)
    const state = { ...f.game.getState(), mode: 'demolition' as const, demolitionDamage: { hall: damage(0) } }
    f.game.applySnapshot(snapshot(state, 8))
    expect(f.boxes.size).toBe(0)
    expect(f.physics.spawnDebris).not.toHaveBeenCalled()
    f.session.hostId = 'local'
    f.session.isHost = true
    f.bus.emit('network:session', f.session)
    f.act({ type: 'reset-damage' })
    f.game.applySnapshot(snapshot(state, 9, 'host'))
    f.game.applySnapshot(snapshot(state, 7, 'local'))
    expect(f.game.getState().demolitionDamage.hall.hp).toBe(0)
    f.act({ type: 'brawl-start' })
    expect(f.game.getState().demolitionDamage.hall.hp).toBe(100)
    f.act(shot)
    f.advance(.14)
    expect(f.game.getState().demolitionDamage.hall.hp).toBe(33)
    f.game.dispose()
  })

  it('clears old scorch marks on a pristine reset and discards guest predictions on host migration', async () => {
    const f = await fixture([rangeHall], [player('host')], false)
    const state = { ...f.game.getState(), mode: 'demolition' as const, demolitionDamage: { hall: damage(100) } }
    f.game.applySnapshot(snapshot(state, 1))
    f.game.applyDemolitionEvent({ ...event, origin: [110, 0, 10] })
    f.advance(5)
    expect(f.scene.getObjectByName('scorch')).toBeDefined()
    f.game.applySnapshot(snapshot(state, 2))
    expect(f.scene.getObjectByName('scorch')).toBeUndefined()
    f.act(shot)
    f.session.isHost = true
    f.session.hostId = 'local'
    f.bus.emit('network:session', f.session)
    f.advance(.35)
    expect(f.explosions).toHaveLength(0)
    expect(f.game.getState().demolitionDamage.hall.hp).toBe(100)
    f.game.dispose()
  })

  it('preserves authoritative records when a guest has an empty world during host migration', async () => {
    const f = await fixture([], [player('host')], false)
    const state = { ...f.game.getState(), mode: 'demolition' as const, demolitionDamage: { hall: damage(21) } }
    f.game.applySnapshot(snapshot(state, 3))
    state.demolitionDamage.hall.hp = 79
    expect(f.game.getState().demolitionDamage.hall.hp).toBe(21)
    f.session.hostId = 'local'
    f.session.isHost = true
    f.bus.emit('network:session', f.session)
    f.act({ type: 'reset-damage' })
    expect(f.game.getState().demolitionDamage.hall).toEqual(damage(21))
    f.act({ type: 'brawl-start' })
    expect(f.game.getState().demolitionDamage.hall).toEqual(damage(100))
    expect(f.boxes.size).toBe(0)
    f.game.dispose()
  })
})
