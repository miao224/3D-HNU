import { describe, expect, it, vi } from 'vitest'
import type { DemolitionEvent, PlayerCombatState } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import { BlastRules } from './BlastRules'
import { blastHit } from './DemolitionPvp'
import { PvpEffects } from './PvpEffects'
import { fixture, rangeHall, player, pose, snapshot } from './testFixture'

const event: DemolitionEvent = {
  id: 'test', actorId: 'a', weapon: 'shock-grenade', origin: [0, 0, 0],
  radius: 10, power: 132, timestamp: 1,
}

async function arena(local: Vec3 = [150, 0, 0], guest: Vec3 = [152, 0, 0]) {
  const other = player('peer', guest)
  const f = await fixture([rangeHall], [other])
  f.camera.position.set(local[0], local[1] + 1.51, local[2])
  const tick = (seconds: number) => f.advance(seconds, pose(local))
  const state = () => f.game.getState().demolitionMatch!
  const damage = (targetPeerId: string, amount = 68) => f.act({
    type: 'pvp-damage', targetPeerId, sourceId: targetPeerId === 'local' ? 'peer' : 'local', damage: amount,
  })
  f.game.setMode('demolition')
  tick(.01)
  f.bus.emit('gameplay:pvp-start', { durationSec: 180 })
  return { ...f, state, damage, tick, other }
}

describe('PVP demolition damage and settlement', () => {
  it('keeps nearby bot SOS text inside either edge of a portrait viewport', async () => {
    const f = await fixture([])
    f.camera.aspect = 390 / 844
    f.camera.updateProjectionMatrix()
    const fx = new PvpEffects(f.context, new BlastRules(), f.bus)
    const bot: PlayerCombatState = {
      peerId: 'bot', nickname: '小鹿', hp: 0, maxHp: 100, lifeState: 'downed', downedTimeLeft: 18,
      damageDealt: 0, eliminations: 0, demolitions: 0, revives: 0,
    }
    for (const x of [-.85, .85]) {
      fx.sos(bot, [x, 0, -4], .016, true)
      const label = f.scene.getObjectByName('label-sos')!
      const half = 4 / f.camera.projectionMatrix.elements[0]
      expect(label.scale.x).toBeCloseTo(.84 * half)
      expect(Math.abs(x + label.position.x) + label.scale.x / 2).toBeLessThan(half)
    }
    fx.dispose()
    f.game.dispose()
  })

  it('attenuates 18..68 damage and returns radial upward knockback', () => {
    expect(blastHit(event, [10, 0, 0])?.damage).toBe(18)
    expect(blastHit(event, [10.01, 0, 0])).toBeUndefined()
    expect(blastHit(event, [0, 11, 0])).toBeUndefined()
    const hit = blastHit(event, [0, 0, 0])!
    expect(hit.damage).toBe(68)
    expect(hit.impulse[1]).toBeGreaterThan(4)
    expect(hit.impulse[0]).toBe(0)
    expect(blastHit(event, [-3, 0, 4])?.impulse).toEqual([-5.25, 6.6, 7])
  })

  it('takes real rocket blasts into downed, broadcasts SOS on F, bleeds out and restarts at full HP', async () => {
    const f = await arena([151, 0, -4], [150, 0, 0])
    const victory = vi.fn()
    const sos = vi.fn()
    f.bus.on('gameplay:victory', victory)
    f.bus.on('gameplay:pvp-sos', sos)
    const rocket = () => {
      f.game.handleAction({ type: 'fire', weapon: 'firework-rpg', origin: [150, 1.51, 0], direction: [0, 0, -1] }, 'peer')
      f.tick(.5)
    }
    expect(f.state()).toMatchObject({ phase: 'brawl-active', timeLeft: 180, botsCount: 0 })
    expect(f.game.getState()).toMatchObject({ localLifeState: 'alive', localHp: 100, localMaxHp: 100 })
    rocket()
    expect(f.game.getState().localHp).toBe(45)
    const [x, y, z] = f.physics.applyPlayerImpulse.mock.calls[0][0]
    expect(x).toBeGreaterThan(0)
    expect(y).toBeGreaterThan(4)
    expect(z).toBeGreaterThan(0)
    expect(f.sound.play).toHaveBeenCalledWith('player-hurt')
    expect(Number.isFinite(f.game.getState().lastDamageDir)).toBe(true)
    rocket()
    expect(f.state().players.local).toMatchObject({ lifeState: 'downed', hp: 0, downedTimeLeft: 20 })
    expect(f.state().players.peer.damageDealt).toBeGreaterThanOrEqual(100)
    expect(f.physics.setDownedMode).toHaveBeenLastCalledWith(true)
    expect(f.context.avatar.setLocalLifeState).toHaveBeenLastCalledWith('downed')
    expect(f.sound.play).toHaveBeenCalledWith('downed-alarm')
    f.bus.emit('controls:primary')
    expect(f.actions.at(-1)).toEqual({ type: 'pvp-sos' })
    expect(sos).toHaveBeenCalledOnce()
    expect(f.scene.getObjectByName('sos-beacon')).toBeDefined()
    expect(f.context.avatar.showSpeechBubble).toHaveBeenCalledWith('local',
      expect.objectContaining({ text: '救救我！还有 20 秒！', channel: 'sos' }))
    expect(f.sound.play).toHaveBeenCalledWith('sos-call', expect.any(Array))
    expect(f.sound.play).toHaveBeenCalledWith('chat-bubble')
    f.tick(19.999)
    expect(f.state().phase).toBe('brawl-active')
    expect(f.state().players.local.downedTimeLeft).toBeCloseTo(.001)
    expect(f.scene.getObjectByName('sos-beacon')).toBeUndefined()
    f.tick(.001)
    expect(f.game.getState().localLifeState).toBe('ghost')
    expect(f.physics.setGhostMode).toHaveBeenLastCalledWith(true)
    expect(f.physics.setDownedMode).toHaveBeenLastCalledWith(false)
    expect(f.context.avatar.setLocalViewerGhost).toHaveBeenLastCalledWith(true)
    expect(f.context.avatar.setLocalLifeState).toHaveBeenLastCalledWith('ghost')
    expect(f.sound.setBgmZone).toHaveBeenLastCalledWith('ghost')
    expect(f.state()).toMatchObject({ phase: 'victory', winnerReason: 'last-standing', winnerId: 'peer' })
    expect(f.state().players.peer.eliminations).toBe(1)
    expect(f.sound.play).toHaveBeenCalledWith('victory-fanfare')
    expect(f.scene.getObjectByName('golden-fireworks')).toBeDefined()
    expect(victory).toHaveBeenCalledExactlyOnceWith({ winnerId: 'peer', winnerName: 'peer', reason: 'last-standing' })
    f.act({ type: 'reset-damage' })
    expect(f.game.getState().demolitionDamage.hall.hp).toBe(0)
    f.act({ type: 'brawl-start', durationSec: 480 })
    expect(f.state().timeLeft).toBe(480)
    expect(f.game.getState().demolitionDamage.hall.hp).toBe(100)
    for (const p of Object.values(f.state().players)) expect(p).toMatchObject({ hp: 100, lifeState: 'alive', eliminations: 0 })
    expect(f.scene.getObjectByName('golden-fireworks')).toBeUndefined()
    expect(f.physics.setGhostMode).toHaveBeenLastCalledWith(false)
    expect(f.context.avatar.setLocalViewerGhost).toHaveBeenLastCalledWith(false)
    f.game.dispose()
  })

  it('supports free rescue, release and betrayal with a 3 second hold and 50 damage finisher', async () => {
    const f = await arena()
    const hit = vi.fn()
    f.bus.on('gameplay:hitmarker', hit)
    f.damage('peer')
    expect(hit).toHaveBeenLastCalledWith({ targetPeerId: 'peer', damage: 68 })
    expect(f.sound.play).toHaveBeenCalledWith('hitmarker')
    expect(f.state().players.local.damageDealt).toBe(68)
    f.damage('peer')
    expect(f.game.getState().revivePrompt).toMatchObject({ targetPeerId: 'peer', distance: 2, progress: 0 })
    f.bus.emit('controls:interact')
    f.tick(1.5)
    expect(f.game.getState().revivePrompt?.progress).toBeCloseTo(.5)
    f.bus.emit('controls:enabled', false)
    f.tick(.2)
    expect(f.game.getState().revivePrompt?.progress).toBe(0)
    f.other.pose.position = [153.21, 0, 0]
    expect(f.game.getState().revivePrompt).toBeNull()
    f.other.pose.position = [153.19, 0, 0]
    f.bus.emit('controls:enabled', true)
    f.bus.emit('controls:interact')
    f.tick(2.999)
    expect(f.state().players.peer.lifeState).toBe('downed')
    f.tick(.001)
    expect(f.game.getState().revivePrompt).toBeNull()
    expect(f.state().players.peer).toMatchObject({ hp: 45, lifeState: 'alive', revivedBy: 'local', downedTimeLeft: 0 })
    expect(f.state().players.local.revives).toBe(1)
    expect(f.sound.play).toHaveBeenCalledWith('revive-tick')
    expect(f.sound.play).toHaveBeenCalledWith('revive-done', f.other.pose.position)
    expect(f.scene.getObjectByName('stars')).toBeDefined()
    f.damage('peer', 45)
    f.damage('peer', 49)
    expect(f.state().players.peer.lifeState).toBe('downed')
    f.damage('peer', 50)
    expect(f.state().players.peer.lifeState).toBe('ghost')
    expect(f.state().winnerId).toBe('local')
    expect(f.state().players.local.eliminations).toBe(1)
    f.game.dispose()
  })

  it('rejects remote damage claims, mid-round restarts and forged instant revives', async () => {
    const f = await arena()
    f.game.handleAction({ type: 'pvp-damage', targetPeerId: 'local', damage: 999 }, 'peer')
    expect(f.game.getState().localHp).toBe(100)
    f.damage('local')
    f.damage('local')
    f.game.handleAction({ type: 'pvp-revive', targetPeerId: 'local', progress: 1 }, 'peer')
    f.tick(.7)
    f.act({ type: 'brawl-start' })
    expect(f.state().players.local.lifeState).toBe('downed')
    for (let i = 0; i < 10; i++) {
      f.game.handleAction({ type: 'pvp-revive', targetPeerId: 'local', progress: 1 }, 'peer')
      f.tick(.3)
    }
    expect(f.state().players.local).toMatchObject({ hp: 45, lifeState: 'alive' })
    expect(f.physics.setDownedMode).toHaveBeenLastCalledWith(false)
    expect(f.state().players.peer.revives).toBe(1)
    f.game.dispose()
  })

  it.each([
    ['hp', { hp: 99 }, { hp: 100 }],
    ['eliminations', { damageDealt: 200 }, { eliminations: 1 }],
    ['damageDealt', { demolitions: 5 }, { damageDealt: 20 }],
    ['demolitions', {}, { demolitions: 1 }],
  ] satisfies [string, Partial<PlayerCombatState>, Partial<PlayerCombatState>][])(
    'ranks by %s at timer expiry and emits only one victory', async (_kind, local, peer) => {
      const f = await arena()
      const state = f.game.getState()
      const match = state.demolitionMatch!
      Object.assign(match.players.local, local)
      Object.assign(match.players.peer, peer)
      match.timeLeft = .5
      f.game.applySnapshot(snapshot(state, 1, 'local'))
      const victory = vi.fn()
      f.bus.on('gameplay:victory', victory)
      f.tick(.499)
      expect(victory).not.toHaveBeenCalled()
      f.tick(.001)
      f.tick(5)
      expect(f.state()).toMatchObject({ timeLeft: 0, phase: 'victory', winnerReason: 'highest-hp', winnerId: 'peer' })
      expect(victory).toHaveBeenCalledExactlyOnceWith({ winnerId: 'peer', winnerName: 'peer', reason: 'highest-hp' })
      f.game.dispose()
    },
  )

  it('runs four moving, throwing solo opponents, including SOS and elimination', async () => {
    const f = await fixture([])
    const tick = () => f.advance(.05, pose([160, 0, 35]))
    f.game.setMode('demolition')
    tick()
    expect(f.game.getState().demolitionMatch?.phase).toBe('sandbox')
    f.act({ type: 'brawl-start' })
    const match = f.game.getState().demolitionMatch!
    const bots = Object.keys(match.players).filter(id => id !== 'local')
    expect(match).toMatchObject({ durationSec: 300, botsCount: 4, phase: 'brawl-active' })
    expect(bots).toHaveLength(4)
    const first = f.scene.getObjectByName(bots[0])!
    const start = first.position.clone()
    for (let i = 0; i < 80; i++) tick()
    expect(first.position.distanceTo(start)).toBeGreaterThan(.1)
    expect(f.explosions.some(e => bots.includes(e.actorId))).toBe(true)
    for (const id of bots) {
      for (let j = 0; j < 3; j++) f.act({ type: 'pvp-damage', targetPeerId: id, damage: 68 })
    }
    expect(f.sound.play).toHaveBeenCalledWith('sos-call', expect.any(Array))
    expect(f.game.getState().demolitionMatch).toMatchObject({ phase: 'victory', winnerId: 'local' })
    expect(first.visible).toBe(false)
    f.game.dispose()
    expect(first.parent).toBeNull()
  })
})
