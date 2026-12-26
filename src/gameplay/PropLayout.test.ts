import { Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { HideSeekState } from '../types/gameplay'
import type { InteriorArchetype, InteriorZoneSpec, Vec3 } from '../types/world'
import { defaultProps } from './PropModels'
import { PropLayout } from './PropLayout'
import { RoundProps } from './RoundProps'
import { fixture, player, pose, snapshot } from './testFixture'

function room(archetype: InteriorArchetype, index = 0): InteriorZoneSpec {
  const x = 151 + 18 * index
  const anchors: Vec3[] = []
  for (const y of [0, 3.5]) {
    for (const dx of [2, 5, 8, 11]) for (const z of [35, 38, 41]) anchors.push([x + dx, y, z])
  }
  return {
    id: 'room-' + index, name: archetype, buildingId: 'block-' + index, archetype, seed: 97 + index,
    bounds: { min: [x, 0, 33], max: [x + 13, 7, 43] }, floors: 2, floorHeight: 3.5,
    entrancePosition: [x + 5, 0, 33], entranceYaw: 0, propAnchors: anchors,
  }
}

describe('deterministic indoor prop layouts', () => {
  it('streams the local room visuals without changing the shared scanner layout', () => {
    const rooms = [room('academic'), room('dorm', 1)]
    const layout = new PropLayout({ raycast: () => null }, [], defaultProps, 98, rooms)
    const original = layout.decorations.slice()
    const scene = new Scene()
    let active = rooms[0].id
    const props = new RoundProps(scene, id => active === id)
    props.show(layout)
    const group = scene.getObjectByName('hunt-decorations')!
    const visible = () => new Set(group.children.map(node => node.userData.zone))
    expect(visible()).toEqual(new Set([rooms[0].id]))
    active = rooms[1].id
    props.update()
    expect(visible()).toEqual(new Set([rooms[1].id]))
    active = ''
    props.update()
    expect(group.children).toHaveLength(0)
    expect(layout.decorations).toEqual(original)
    props.dispose()
    expect(scene.children).toHaveLength(0)
  })

  it('furnishes all six archetypes on both storeys using authoritative anchors and layout seed', () => {
    const kinds: InteriorArchetype[] = ['academic', 'library', 'lab', 'cafe-club', 'dorm', 'shop']
    const zones = kinds.map(room)
    const physics = { raycast: vi.fn(() => null) }
    const layout = (seed: number) => new PropLayout(physics, [], defaultProps.slice(0, 6), seed, zones)
    const a = layout(41)
    expect(a.decorations).toEqual(layout(41).decorations)
    expect(a.decorations).not.toEqual(layout(42).decorations)
    const signature = ['desk', 'bookshelf', 'extinguisher', 'coffee-table', 'locker', 'box-stack']
    for (const [index, zone] of zones.entries()) {
      const inside = a.decorations.filter(p => p.zone === zone.id)
      expect(inside.length).toBeGreaterThan(2)
      expect(new Set(inside.map(p => p.position[1]))).toEqual(new Set([0, 3.5]))
      expect(inside.some(p => p.item.fallbackShape === signature[index])).toBe(true)
      for (const p of inside) expect(zone.propAnchors).toContainEqual(p.position)
    }
    expect(physics.raycast).not.toHaveBeenCalled()
  })

  it('leaves indoor hiding spots upstairs while still placing outdoor bots', async () => {
    const f = await fixture([], [], true, [], defaultProps.slice(0, 6))
    const building = room('library')
    building.propAnchors = building.propAnchors.filter(at => at[1] > 0)
    f.context.world.getInteriorZones.mockReturnValue([building])
    f.advance(.01, pose([150, 0, 34]))
    f.game.setMode('hide-and-seek')
    f.act({ type: 'start-round' })
    const props = f.scene.getObjectByName('hunt-decorations')!
    const bots = Array.from({ length: 5 }, (_, i) => f.scene.getObjectByName('bot-' + i)!)
    expect(props.children.length).toBeGreaterThan(0)
    expect(props.children.every(child => child.userData.zone === building.id)).toBe(true)
    expect(bots.some(bot => bot.position.y === 0)).toBe(true)
    const upper = bots.filter(bot => bot.position.y === 3.5)
    expect(upper.length).toBeGreaterThan(0)
    for (const bot of upper) {
      expect(building.propAnchors).toContainEqual(bot.position.toArray())
      expect(props.children.every(obj => obj.position.distanceTo(bot.position) > 1)).toBe(true)
    }
    f.game.dispose()
  })
})

describe('hide-and-seek ghost spectators', () => {
  it('switches a caught guest into ghost flight, replicates the pose and restores everyone on replay or exit', async () => {
    const f = await fixture([], [player('host'), player('friend')], false)
    const body: Vec3 = [143, 0, 16]
    f.advance(.01, pose(body))
    const base = f.game.getState()
    const life = vi.fn()
    f.bus.on('avatar:life-state', life)
    const state: HideSeekState = {
      ...base.hideSeek, layoutSeed: 11, phase: 'seeking', timeLeft: 45, seekerIds: ['host'], caughtIds: [],
    }
    const send = (revision: number, patch: Partial<HideSeekState>) => {
      f.game.applySnapshot(snapshot({ ...base, mode: 'hide-and-seek', hideSeek: { ...state, ...patch } }, revision))
    }
    send(1, {})
    expect(f.game.getRole('local')).toBe('hider')
    send(2, { caughtIds: ['local'] })
    expect(f.game.getRole('local')).toBe('spectator')
    expect(f.game.getState().localLifeState).toBe('ghost')
    expect(f.context.avatar.setLocalLifeState).toHaveBeenLastCalledWith('ghost')
    expect(f.context.avatar.setLocalViewerGhost).toHaveBeenLastCalledWith(true)
    expect(f.physics.setGhostMode).toHaveBeenLastCalledWith(true)
    expect(f.sound.setBgmZone).toHaveBeenLastCalledWith('ghost')
    const flying = pose([149, 20, 17])
    f.advance(.02, flying)
    expect(flying).toMatchObject({ lifeState: 'ghost', hp: 0, morphedPropId: null })
    send(3, { caughtIds: ['local', 'friend'], phase: 'round-end', timeLeft: 0, winner: 'seekers' })
    expect(f.game.getState().localLifeState).toBe('ghost')
    expect(life).toHaveBeenCalledWith({ peerId: 'friend', state: 'ghost' })
    send(4, { phase: 'hiding', layoutSeed: 12 })
    expect(f.context.avatar.setLocalLifeState).toHaveBeenLastCalledWith('alive')
    expect(f.context.avatar.setLocalViewerGhost).toHaveBeenLastCalledWith(false)
    expect(f.physics.setGhostMode).toHaveBeenLastCalledWith(false)
    expect(f.physics.teleportPlayer).toHaveBeenCalledWith(body)
    expect(life).toHaveBeenCalledWith({ peerId: 'friend', state: 'alive' })
    send(5, { caughtIds: ['local'], layoutSeed: 12 })
    expect(f.game.getState().localLifeState).toBe('ghost')
    f.game.setMode('free-roam')
    expect(f.game.getState().localLifeState).toBe('alive')
    expect(f.physics.setGhostMode).toHaveBeenLastCalledWith(false)
    f.game.dispose()
  })

  it('honors a catch already present in a late-join snapshot', async () => {
    const f = await fixture([], [player('host')], false)
    const base = f.game.getState()
    f.game.applySnapshot(snapshot({
      ...base, mode: 'hide-and-seek',
      hideSeek: { ...base.hideSeek, phase: 'seeking', timeLeft: 10, layoutSeed: 101, seekerIds: ['host'], caughtIds: ['local'] },
    }, 5))
    expect(f.game.getState().localLifeState).toBe('ghost')
    expect(f.physics.setGhostMode).toHaveBeenLastCalledWith(true)
    f.game.dispose()
  })
})
