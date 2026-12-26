import { describe, expect, it } from 'vitest'
import type { RoomStateSnapshot } from '../types/network'
import { electHost, migrateHost } from './HostElection'

const snapshot: RoomStateSnapshot = {
  roomCode: 'AB2Z', hostId: 'z', mode: 'hide-and-seek', timeOfDay: 'sunset', revision: 4,
  demolitionDamage: { wall: { targetId: 'wall', hp: 2, maxHp: 10, destroyed: false } },
  hideSeek: {
    phase: 'seeking', timeLeft: 10, seekerIds: ['z'], caughtIds: ['d'],
    scores: { b: 2, a: 13 }, soloBotsCount: 0,
  },
}

describe('HostElection', () => {
  it('keeps the creator even when a new peer sorts earlier', () => {
    expect(electHost('z', 'b', ['z', 'a'])).toBe('z')
    expect(electHost('z', 'z', ['Z', '2', 'a'])).toBe('z')
    expect(migrateHost(snapshot, 'a', ['z']).snapshot).toBe(snapshot)
  })

  it('uses the same code-unit order on every peer and in every locale', () => {
    const peers = ['c', 'b', 'a', 'Z']
    for (const id of peers) {
      const others = peers.filter(peer => peer !== id)
      expect(electHost('z', id, others)).toBe('Z')
      expect(electHost(null, id, others.reverse())).toBe('Z')
    }
    expect(electHost(null, 'only', [])).toBe('only')
    expect(electHost('z', 'a', new Set(['a', '2']))).toBe('2')
  })

  it('preserves every field of a running round across successive departures', () => {
    const first = migrateHost(snapshot, 'b', ['a'])
    expect(first).toEqual({ hostId: 'a', migrated: true, snapshot: { ...snapshot, hostId: 'a', revision: 5 } })
    const second = migrateHost(first.snapshot, 'b', [])
    expect(second.snapshot).toEqual({ ...snapshot, hostId: 'b', revision: 6 })
    expect(snapshot.revision).toBe(4)
  })
})
