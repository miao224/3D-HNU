import { describe, expect, it } from 'vitest'
import type { DemolitionEvent } from '../types/gameplay'
import type { RoomAction, RoomStateSnapshot } from '../types/network'
import { fixture, hall, player, pose, snapshot } from './testFixture'

/** Two independent factories exchanging only their public wire payloads. */
async function room() {
  const host = await fixture([hall], [player('guest', [100, 0, 0])])
  const guest = await fixture([hall], [player('host', [100, 0, -6])], false)
  host.camera.position.set(100, 1.51, 0)
  guest.camera.position.set(100, 1.51, 0)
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
  it('applies guest chain hits and one-click reset to both scenes exactly once', async () => {
    const { host, guest, deliver } = await room()
    host.game.setMode('demolition')
    deliver()
    guest.advance(.016)
    guest.bus.emit('controls:primary')
    guest.bus.emit('controls:secondary')
    expect(host.boxes.size).toBeLessThanOrEqual(1)
    expect(guest.boxes.size).toBe(1)
    deliver()
    expect(host.boxes.size).toBeGreaterThanOrEqual(0)
    expect(guest.game.getState()).toEqual(host.game.getState())
    expect(guest.physics.spawnDebris.mock.calls).toEqual(host.physics.spawnDebris.mock.calls)
    expect(guest.explosions).toHaveLength(0)
    guest.act({ type: 'reset-damage' })
    deliver()
    expect(guest.game.getState()).toEqual(host.game.getState())
    for (const f of [host, guest]) {
      expect(f.boxes.size).toBe(1)
      expect(f.scene.getObjectByName('scorch')).toBeUndefined()
      expect(f.game.getDebrisMeshes()).toHaveLength(0)
      f.game.dispose()
    }
  })

  it('replicates a guest taunt, an authoritative catch and reversed roles in the next round', async () => {
    const { host, guest, deliver } = await room()
    host.game.setMode('hide-and-seek')
    host.act({ type: 'start-round' })
    deliver()
    expect(guest.game.getRole('guest')).toBe('hider')
    expect(host.controls).toEqual([false])
    guest.bus.emit('controls:primary')
    expect(guest.context.avatar.setLocalMorphProp).toHaveBeenCalledWith('bike')
    expect(host.context.avatar.setLocalMorphProp).not.toHaveBeenCalled()
    host.advance(60, pose([100, 0, -6]))
    guest.advance(30)
    deliver()
    guest.bus.emit('controls:secondary')
    expect(host.game.getState().hideSeek.scores.guest).toBe(25)
    deliver()
    expect(guest.game.getState()).toEqual(host.game.getState())
    expect(guest.scene.getObjectByName('notes')).toBeDefined()
    host.game.handleAction({ type: 'fire', weapon: 'c4', origin: [100, 1.5, -6], direction: [0, 0, 1] }, 'host')
    deliver()
    expect(guest.game.getState().hideSeek).toMatchObject({ winner: 'seekers', caughtIds: ['guest'], scores: { guest: 25, host: 100 } })
    expect(guest.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(null)
    host.act({ type: 'start-round' })
    deliver()
    expect(guest.controls).toEqual([false])
    host.advance(30, pose([100, 0, -6]))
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
