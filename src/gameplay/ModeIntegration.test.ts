import { Box3, InstancedMesh, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isNetworkMessage } from '../network/Protocol'
import type { PowerUpKind } from '../types/powerups'
import type { Vec3 } from '../types/world'
import { ArenaBoundary, DEFAULT_HIDE_SEEK_ARENAS } from './ArenaBoundary'
import { canLandInArena } from './HideAndSeekMode'
import { fixture as createFixture, player, pose, snapshot } from './testFixture'

// Preserve the legacy pad contract independently of the chest integration suite.
function fixture(specs: Parameters<typeof createFixture>[0], peers?: Parameters<typeof createFixture>[1], host = true) {
  return createFixture(specs, peers, host, undefined, undefined, 'pads')
}

type Game = Awaited<ReturnType<typeof fixture>>['game']

function pickup(game: Game, kind: PowerUpKind): Vec3 {
  const slot = game.getPowerUpSnapshot()!.slots.find(item => item.kind === kind && item.active)!
  const [x, y, z] = slot.position
  return [x, y - .89, z]
}

afterEach(() => { vi.restoreAllMocks() })

describe('campus mode integration', () => {
  it('awards ground pickups once, applies shield before damage, heals and expires movement buffs', async () => {
    const f = await fixture([], [player('runner')])
    f.game.setMode('demolition')
    f.act({ type: 'brawl-start' })
    const take = (kind: PowerUpKind) => f.advance(.01, pose(pickup(f.game, kind)))
    expect(f.game.consumeTeleportCooldown()).toBe(true)
    take('teleport-charge')
    expect(f.game.getTeleportPolicy().cooldownRemainingSec).toBeCloseTo(9.99)
    take('speed-boost')
    take('jump-boost')
    expect(f.game.getMovementModifiers()).toEqual({ speedMultiplier: 1.3, jumpMultiplier: 1.45 })
    take('shield')
    f.act({ type: 'pvp-damage', targetPeerId: 'local', sourceId: 'runner', damage: 65 })
    expect(f.game.getState().localHp).toBe(60)
    expect(f.game.getState().demolitionMatch?.players.runner.damageDealt).toBe(40)
    expect(f.game.getActiveBuffs().map(b => b.id)).not.toContain('shield')
    take('medkit')
    expect(f.game.getState().localHp).toBe(90)
    expect(f.sound.playPickupChime).toHaveBeenCalledTimes(5)
    f.advance(10.1, pose([70, 0, 90]))
    expect(f.game.getMovementModifiers()).toEqual({ speedMultiplier: 1, jumpMultiplier: 1 })
    expect(f.game.getActiveBuffs()).toEqual([])
    expect(f.game.canTeleportNow()).toBe(true)
    f.game.dispose()
  })

  it('replicates host pickups, rejects malformed packets and never replays charges or chimes', async () => {
    const runner = player('guest')
    const host = await fixture([], [runner])
    const guest = await fixture([], [player('local')], false)
    Object.assign(guest.session, { localId: 'guest', hostId: 'local' })
    guest.bus.emit('network:session', guest.session)
    host.game.setMode('demolition')
    const sync = (revision: number) => {
      const data = snapshot(host.game.getState(), revision, 'local')
      expect(isNetworkMessage({ type: 'snapshot', snapshot: data })).toBe(true)
      guest.game.applySnapshot(structuredClone(data))
      return data
    }
    sync(1)
    expect(guest.game.consumeTeleportCooldown()).toBe(true)
    runner.pose.position = pickup(host.game, 'teleport-charge')
    runner.pose.lifeState = 'ghost'
    host.advance(.05)
    expect(host.game.getPowerUpSnapshot()!.receipts?.guest).toBeUndefined()
    runner.pose.lifeState = 'alive'
    host.advance(.05)
    const updated = sync(2)
    expect(guest.game.getTeleportPolicy().cooldownRemainingSec).toBeCloseTo(10)
    guest.game.applySnapshot(updated)
    sync(3)
    expect(guest.game.getTeleportPolicy().cooldownRemainingSec).toBeCloseTo(10)
    expect(guest.sound.playPickupChime).toHaveBeenCalledTimes(1)
    expect(host.sound.playPickupChime).not.toHaveBeenCalled()
    runner.pose.position = pickup(host.game, 'speed-boost')
    host.advance(.1)
    sync(4)
    expect(guest.game.getMovementModifiers().speedMultiplier).toBe(1.3)
    expect(guest.game.getPowerUpSnapshot()!.slots).toEqual(host.game.getPowerUpSnapshot()!.slots)
    updated.powerUps!.slots[0].respawnInSec = Infinity
    expect(isNetworkMessage({ type: 'snapshot', snapshot: updated })).toBe(false)
    host.act({ type: 'brawl-start' })
    sync(5)
    expect(guest.game.getTeleportPolicy().cooldownRemainingSec).toBe(0)
    expect(guest.game.getActiveBuffs()).toEqual([])
    guest.game.dispose()
    host.game.dispose()
  })

  it('keeps an open nine-ray shot in the sanctuary without changing a protected surface', async () => {
    const f = await fixture([])
    f.game.setMode('hide-and-seek')
    f.act({ type: 'start-round' })
    expect(f.game.canTeleportNow()).toBe(false)
    f.advance(90.01, pose([0, 0, 7]))
    expect(f.game.getTeleportPolicy([0, 0, 7])).toMatchObject({ allowed: true, cooldownTotalSec: 22 })
    const arena = DEFAULT_HIDE_SEEK_ARENAS[0]
    const [x, y, z] = arena.center
    expect(f.game.canTeleportNow([x + arena.radius - 5.99, y, z])).toBe(false)
    expect(f.game.canTeleportNow([x + arena.radius - 6, y, z])).toBe(true)
    expect(f.game.consumeTeleportCooldown()).toBe(true)
    f.advance(.01, pose(pickup(f.game, 'utility-charge')))
    expect(f.game.getShotgunCooldownMultiplier()).toBe(.82)
    expect(f.game.getTeleportPolicy().cooldownRemainingSec).toBeCloseTo(13.99)
    f.camera.position.set(0, 1.51, 7)
    f.camera.lookAt(0, 1.51, 0)
    f.boxes.set('protected-monument-plinth', new Box3(new Vector3(-3, 0, -3), new Vector3(3, 4, 3)))
    f.advance(.01, pose([0, 0, 7]))
    f.physics.raycast.mockClear()
    f.bus.emit('controls:primary')
    const rays = f.physics.raycast.mock.calls.filter(([, , range]) => range === 16)
    expect(new Set(rays.map(([, direction]) => direction.join('/'))).size).toBe(9)
    expect((f.scene.getObjectByName('shotgun-pellet-tracers') as InstancedMesh).count).toBe(9)
    expect(f.scene.getObjectByName('shotgun-muzzle-flash')).toBeDefined()
    expect(f.sound.playCue.mock.calls.map(args => args[0])).toEqual(expect.arrayContaining([
      'shotgun-blast', 'shotgun-pump', 'pellet-impact',
    ]))
    expect(f.explosions).toHaveLength(0)
    expect(f.scene.getObjectByName('scorch')).toBeUndefined()
    expect(f.game.getState().demolitionDamage).toEqual({})
    expect(f.sound.setBgmZone).toHaveBeenLastCalledWith('quiet-dongfanghong')
    expect(f.sound.setMode).toHaveBeenLastCalledWith('hide-and-seek', false)
    f.game.dispose()
  })

  it('awards a hider charge for visible movement only and blocks their teleports', async () => {
    const seeker = player('seeker')
    const f = await fixture([], [seeker])
    f.game.setMode('hide-and-seek')
    const random = vi.spyOn(Math, 'random').mockReturnValue(.99)
    f.act({ type: 'start-round', arenaId: 'full-campus' })
    random.mockRestore()
    expect(f.game.getRole('local')).toBe('hider')
    f.advance(90.01, pose([73, 0, 50]))
    expect(f.game.canTeleportNow()).toBe(false)
    const runner = pose(pickup(f.game, 'utility-charge'))
    runner.speed = 5
    const [x, y, z] = runner.position
    seeker.pose.position = [x, y, z + 9]
    f.advance(.2, runner)
    const score = () => f.game.getState().hideSeek.leaderboard!.find(row => row.peerId === 'local')!
    expect(score().kiteRate).toBe(22.5)
    expect(f.game.getActiveBuffs()).toContainEqual(expect.objectContaining({ id: 'utility-charge' }))
    const points = score().kiteScore
    seeker.pose.yaw = Math.PI
    f.advance(.5, runner)
    expect(score().kiteScore).toBe(points)
    expect(score().kiteRate).toBe(0)
    f.act({ type: 'end-round' })
    expect(f.game.getState().hideSeek.phase).toBe('round-end')
    f.game.dispose()
  })

  it('keeps smoke and chime effects at the collected sites and releases them after 4.5 seconds', async () => {
    const f = await fixture([])
    f.game.setMode('hide-and-seek')
    f.act({ type: 'start-round' })
    f.advance(90.01)
    for (const [kind, object] of [['decoy-smoke', 'pickup-smoke'], ['pulse-chime', 'pickup-pulse']] as const) {
      const at = pickup(f.game, kind)
      f.camera.position.set(...at)
      f.advance(.01, pose(at))
      f.advance(.3, pose([at[0] + 5, at[1], at[2]]))
      const fx = f.scene.getObjectByName(object) as InstancedMesh
      expect(fx.visible).toBe(true)
      expect(fx.count).toBeGreaterThan(0)
      expect(Math.abs(fx.instanceMatrix.array[12] - at[0])).toBeLessThan(2)
      f.advance(4.3)
      expect(fx.visible).toBe(false)
    }
    f.game.dispose()
    expect(f.scene.getObjectByName('gameplay-powerups')).toBeUndefined()
  })

  it('validates clamps and fallback spawns and updates the pickup district when the lobby arena changes', async () => {
    const f = await fixture([])
    const gate = new ArenaBoundary(f.context, f.bus)
    const arena = DEFAULT_HIDE_SEEK_ARENAS[0]
    gate.show(arena)
    const outside = pose([arena.center[0] + arena.radius + 1, 12, arena.center[2]])
    f.physics.findLanding.mockReturnValue(undefined)
    gate.update(.1, outside)
    expect(f.physics.teleportPlayer).not.toHaveBeenCalled()
    f.physics.findLanding.mockReturnValueOnce(undefined).mockReturnValueOnce(arena.spawnPosition)
    gate.update(.1, outside)
    expect(f.physics.teleportPlayer).toHaveBeenCalledWith(arena.spawnPosition)
    gate.dispose()
    f.game.setMode('hide-and-seek')
    const west = DEFAULT_HIDE_SEEK_ARENAS[1]
    f.act({ type: 'set-arena', arenaId: west.id })
    const items = f.game.getPowerUpSnapshot()!.slots
    expect(items.length).toBeGreaterThanOrEqual(5)
    expect(items.every(item => canLandInArena(item.position, west))).toBe(true)
    f.game.dispose()
  })
})
