import { describe, expect, it, vi } from 'vitest'
import type { DemolitionEvent } from '../types/gameplay'
import type { RoomAction, RoomStateSnapshot } from '../types/network'
import { fixture, rangeHall, player, pose, snapshot } from './testFixture'

/** Two independent factories exchanging only their public wire payloads. */
async function room() {
  const host = await fixture([rangeHall], [player('guest', [150, 0, 0])])
  const guest = await fixture([rangeHall], [player('host', [150, 0, -6])], false)
  host.camera.position.set(150, 1.51, 0)
  guest.camera.position.set(150, 1.51, 0)
  host.session.hostId = host.session.localId = 'host'
  guest.session.localId = 'guest'
  host.bus.emit('network:session', host.session)
  guest.bus.emit('network:session', guest.session)
  const snapshots: RoomStateSnapshot[] = []
  const bursts: DemolitionEvent[] = []
  let revision = 0
  host.bus.on('gameplay:state', state => snapshots.push(structuredClone(snapshot(state, ++revision))))
  host.bus.on('gameplay:demolition', event => bursts.push(structuredClone(event)))
  guest.context.network.sendAction.mockImplementation((action: RoomAction) => {
    if (action.type !== 'set-mode' && action.type !== 'set-time') host.game.handleAction(structuredClone(action), 'guest')
  })
  function deliver() {
    while (bursts.length) guest.game.applyDemolitionEvent(bursts.shift()!)
    while (snapshots.length) guest.game.applySnapshot(snapshots.shift()!)
  }
  return { host, guest, deliver }
}

describe('Host and guest gameplay protocol', () => {
  it('round-trips both rescue directions, SOS, ghost settlement and restart through snapshots', async () => {
    const { host, guest, deliver } = await room()
    guest.context.network.getRemotePlayers()[0].pose.position = [150, 0, -2]
    const tick = (seconds: number) => {
      guest.advance(seconds, pose([150, 0, 0]))
      host.advance(seconds, pose([150, 0, -2]))
      deliver()
    }
    const damage = (target: 'guest' | 'host') => {
      host.act({ type: 'pvp-damage', targetPeerId: target, sourceId: target === 'guest' ? 'host' : 'guest', damage: 68 })
      deliver()
    }
    host.game.setMode('demolition')
    host.act({ type: 'brawl-start' })
    deliver()
    tick(.02)
    expect(guest.game.getState().demolitionMatch?.phase).toBe('brawl-active')
    for (const [victim, rescuer, victimId, rescuerId] of [
      [guest, host, 'guest', 'host'], [host, guest, 'host', 'guest'],
    ] as const) {
      damage(victimId)
      damage(victimId)
      expect(victim.game.getState()).toMatchObject({ localLifeState: 'downed', downedTimeLeft: 20 })
      victim.bus.emit('controls:primary')
      deliver()
      expect(rescuer.scene.getObjectByName('sos-beacon')).toBeDefined()
      expect(rescuer.game.getState().revivePrompt?.targetPeerId).toBe(victimId)
      rescuer.bus.emit('controls:interact')
      for (let i = 0; i < 10; i++) tick(.15)
      expect(rescuer.game.getState().revivePrompt?.progress).toBeCloseTo(.5)
      for (let i = 0; i < 10; i++) tick(.15)
      rescuer.bus.emit('controls:enabled', false)
      expect(victim.game.getState()).toMatchObject({ localLifeState: 'alive', localHp: 45 })
      expect(rescuer.game.getState().demolitionMatch?.players[rescuerId].revives).toBe(1)
      expect(rescuer.scene.getObjectByName('sos-beacon')).toBeUndefined()
    }
    const settle = vi.fn()
    guest.bus.on('gameplay:victory', settle)
    damage('guest')
    damage('guest')
    expect(guest.game.getState().localLifeState).toBe('ghost')
    expect(guest.physics.setGhostMode).toHaveBeenLastCalledWith(true)
    expect(guest.game.getState().demolitionMatch).toEqual(host.game.getState().demolitionMatch)
    expect(settle).toHaveBeenCalledOnce()
    host.act({ type: 'brawl-start' })
    deliver()
    expect(guest.game.getState()).toMatchObject({ localLifeState: 'alive', localHp: 100 })
    expect(guest.physics.setGhostMode).toHaveBeenLastCalledWith(false)
    expect(guest.game.getState().demolitionMatch).toEqual(host.game.getState().demolitionMatch)
    expect(settle).toHaveBeenCalledOnce()
    guest.game.dispose()
    host.game.dispose()
  })

  it('applies guest hits, blocks multiplayer restore and resets both scenes on round start', async () => {
    const { host, guest, deliver } = await room()
    host.game.setMode('demolition')
    deliver()
    guest.advance(.016, pose([150, 0, 0]))
    guest.bus.emit('controls:primary')
    guest.bus.emit('controls:secondary')
    host.advance(.33, pose([150, 0, -6]))
    guest.advance(.33, pose([150, 0, 0]))
    expect(host.boxes.size).toBe(0)
    expect(guest.boxes.size).toBe(1)
    deliver()
    expect(guest.boxes.size).toBe(0)
    expect(guest.game.getState()).toEqual(host.game.getState())
    expect(guest.physics.spawnDebris.mock.calls).toEqual(host.physics.spawnDebris.mock.calls)
    expect(guest.explosions).toHaveLength(0)
    guest.act({ type: 'reset-damage' })
    host.act({ type: 'reset-damage' })
    deliver()
    expect(guest.game.getState()).toEqual(host.game.getState())
    expect(host.boxes.size).toBe(0)
    expect(guest.boxes.size).toBe(0)
    host.act({ type: 'brawl-start' })
    deliver()
    for (const f of [host, guest]) {
      expect(f.boxes.size).toBe(1)
      expect(f.scene.getObjectByName('scorch')).toBeUndefined()
      expect(f.game.getDebrisMeshes()).toHaveLength(0)
      f.game.dispose()
    }
  })

  it('replicates a guest taunt, an authoritative catch, arenaId sync and reversed roles in the next round', async () => {
    const { host, guest, deliver } = await room()
    host.game.setMode('hide-and-seek')
    host.act({ type: 'set-arena', arenaId: 'yuelu-hall' })
    deliver()
    expect(guest.game.getState().hideSeek.arenaId).toBe('yuelu-hall')
    host.act({ type: 'set-arena', arenaId: 'core-academic' })
    const draw = vi.spyOn(Math, 'random').mockReturnValueOnce(0)
    host.act({ type: 'start-round' })
    draw.mockRestore()
    deliver()
    expect(guest.game.getState().hideSeek.arenaId).toBe('core-academic')
    expect(guest.game.getRole('guest')).toBe('hider')
    expect(host.controls).toEqual([false])
    guest.bus.emit('controls:primary')
    expect(guest.context.avatar.setLocalMorphProp).toHaveBeenCalledWith('bike')
    expect(host.context.avatar.setLocalMorphProp).not.toHaveBeenCalled()
    host.advance(90, pose([150, 0, -6]))
    guest.advance(30, pose([150, 0, 0]))
    deliver()
    guest.bus.emit('controls:secondary')
    expect(host.game.getState().hideSeek.scores.guest).toBe(25)
    deliver()
    expect(guest.game.getState()).toEqual(host.game.getState())
    expect(guest.scene.getObjectByName('notes')).toBeDefined()
    host.game.handleAction({ type: 'fire', weapon: 'c4', origin: [150, 1.5, -6], direction: [0, 0, 1] }, 'host')
    deliver()
    expect(guest.game.getState().hideSeek).toMatchObject({ winner: 'seekers', caughtIds: ['guest'], scores: { guest: 25, host: 100 } })
    expect(guest.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(null)
    host.act({ type: 'start-round' })
    deliver()
    expect(guest.controls).toEqual([false])
    host.advance(30, pose([150, 0, -6]))
    deliver()
    expect(guest.controls).toEqual([false])
    guest.bus.emit('controls:primary')
    deliver()
    expect(host.game.getState().hideSeek.scores.guest).toBeGreaterThanOrEqual(25)
    expect(guest.game.getState()).toEqual(host.game.getState())
    host.game.dispose()
    guest.game.dispose()
  })
})
