import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { GameplayAction, HideSeekState } from '../types/gameplay'
import { botId } from './SoloPropBots'
import { defaultProps } from './PropModels'
import { campuses, fixture, player, pose, snapshot } from './testFixture'

const fire = { type: 'fire', weapon: 'c4', origin: [0, 1.51, 0], direction: [0, 0, -1] } satisfies GameplayAction

function seeking(): HideSeekState {
  return { phase: 'seeking', timeLeft: 145, seekerIds: ['host'], caughtIds: [], scores: { local: 0, host: 0 }, soloBotsCount: 0 }
}

describe('Prop Hunt', () => {
  it('blinds a solo seeker, then allows a full five-bot win using the camera reticle', async () => {
    const f = await fixture()
    f.game.setMode('hide-and-seek')
    expect(f.game.getState().hideSeek.phase).toBe('lobby')
    f.bus.emit('controls:interact')
    expect(f.game.getRole('local')).toBe('seeker')
    expect(f.game.getState().hideSeek).toMatchObject({ phase: 'hiding', timeLeft: 60, soloBotsCount: 5 })
    expect(f.controls).toEqual([false])
    f.advance(59)
    expect(f.scene.getObjectByName('seeker-blindfold')).toBeDefined()
    f.bus.emit('controls:primary')
    expect(f.actions).toHaveLength(1)
    f.advance(1)
    expect(f.game.getState().hideSeek).toMatchObject({ phase: 'seeking', timeLeft: 420 })
    expect(f.scene.getObjectByName('seeker-blindfold')).toBeUndefined()
    expect(f.controls).toEqual([false, true])
    for (let i = 0; i < 5; i++) {
      const bot = f.scene.getObjectByName(botId(i))!
      const base = campuses[0].position
      expect(bot.position.distanceTo(new Vector3(...base))).toBeLessThan(13)
      const centre = new Box3().setFromObject(bot).getCenter(new Vector3())
      // Each seeded formation differs. Approach from above to isolate a single
      // footprint without aiming through a neighbouring decoy.
      f.camera.position.set(centre.x, centre.y + 3, centre.z + .01)
      f.camera.lookAt(centre)
      f.advance(.05, pose([centre.x, centre.y + 3 - 1.51, centre.z + .01]))
      f.bus.emit('controls:primary')
      expect(f.game.getState().hideSeek.caughtIds).toContain(botId(i))
      expect(f.game.getState().hideSeek.scores.local).toBe((i + 1) * 100)
    }
    expect(f.game.getState().hideSeek).toMatchObject({ phase: 'round-end', winner: 'seekers', timeLeft: 0 })
    expect(f.scene.getObjectByName('confetti')).toBeDefined()
    expect(f.scene.getObjectByName('scanner-beam')).toBeDefined()
    expect(f.scene.getObjectByName(botId(0))).toBeUndefined()
    f.bus.emit('controls:interact')
    expect(f.game.getState().hideSeek).toMatchObject({ phase: 'hiding', scores: { local: 500 }, caughtIds: [] })
    expect(f.game.getState().hideSeek.winner).toBeUndefined()
    f.game.dispose()
    expect(f.controls).toEqual([false, true, false, true])
  })

  it('starts every bot near the actual seeker after teleporting away from the square', async () => {
    const f = await fixture()
    f.game.setMode('hide-and-seek')
    const here = pose([972, 0, 42])
    here.yaw = Math.PI / 2
    f.advance(.01, here)
    f.act({ type: 'start-round' })
    const positions = Array.from({ length: 5 }, (_, i) => {
      const bot = f.scene.getObjectByName(botId(i))!
      const [w, , d] = defaultProps.find(item => item.id === bot.userData.morphPropId)!.colliderSize
      return { point: bot.position, radius: Math.hypot(w, d) / 2 }
    })
    for (const { point, radius } of positions) {
      expect(point.distanceTo(new Vector3(...here.position))).toBeLessThan(13)
      expect(point.x).toBeLessThan(here.position[0])
      expect(positions.every(other => point === other.point || point.distanceTo(other.point) >= radius + other.radius + .36)).toBe(true)
    }
    f.game.dispose()
  })

  it('clears a solo prop preview on start and returns a practice room to lobby when a friend arrives', async () => {
    const f = await fixture()
    f.game.setMode('hide-and-seek')
    f.act({ type: 'morph', propId: 'bench' })
    expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith('bench')
    f.act({ type: 'start-round' })
    expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(null)
    f.bus.emit('network:session', { ...f.session, status: 'connected', peerIds: ['guest'] })
    expect(f.game.getState().hideSeek).toMatchObject({ phase: 'lobby', soloBotsCount: 0 })
    expect(f.scene.getObjectByName(botId(0))).toBeUndefined()
    expect(f.controls.at(-1)).toBe(true)
    f.game.dispose()
  })

  it('gives each live prop a 15–22 second hint and awards the round to surviving hiders at timeout', async () => {
    const f = await fixture([], [], true, [], [])
    f.game.setMode('hide-and-seek')
    f.act({ type: 'start-round' })
    f.advance(60)
    f.advance(44.99)
    expect(f.sound.playCue.mock.calls.filter(([id]) => id === 'whistle')).toHaveLength(5)
    f.advance(15.01)
    expect(f.sound.playCue.mock.calls.filter(([id]) => id === 'whistle').length).toBeGreaterThanOrEqual(5)
    f.advance(359.999)
    expect(f.game.getState().hideSeek.phase).toBe('seeking')
    f.advance(.001)
    expect(f.game.getState().hideSeek.winner).toBe('hiders')
    expect(f.toasts.at(-1)).toContain('躲藏者获胜')
    f.game.dispose()
  })

  it('lets a solo bot move only out of sight, then freeze when the seeker looks back', async () => {
    const f = await fixture([], [], true, [])
    f.game.setMode('hide-and-seek')
    f.game.applySnapshot(snapshot({ ...f.game.getState(), hideSeek: {
      ...seeking(), phase: 'hiding', seekerIds: ['local'], layoutSeed: 772, timeLeft: 30, soloBotsCount: 1,
    } }, 1, 'local'))
    f.advance(60)
    f.camera.position.set(20.5, 1.51, -.5)
    const bike = f.scene.getObjectByName(botId(0))!
    const original = bike.position.clone()
    f.camera.lookAt(original)
    f.advance(14)
    expect(bike.position.equals(original)).toBe(true)
    f.camera.lookAt(f.camera.position.clone().multiplyScalar(2).sub(original))
    f.advance(.05)
    const shifted = bike.position.clone()
    expect(shifted.distanceTo(original)).toBeCloseTo(.048)
    f.camera.lookAt(shifted)
    f.advance(.05)
    expect(bike.position.equals(shifted)).toBe(true)
    f.game.dispose()
  })

  it('validates all catalog disguises and pins avatar and outgoing yaw without moving the camera', async () => {
    const f = await fixture([], [player('peer')])
    f.game.setMode('hide-and-seek')
    f.game.handleAction({ type: 'start-round' }, 'peer')
    expect(f.game.getRole('local')).toBe('hider')
    f.advance(.1, { ...pose(), yaw: .31 })
    f.act({ type: 'morph', propId: 'invalid-prop' })
    expect(f.context.avatar.setLocalMorphProp).not.toHaveBeenCalled()
    for (const item of defaultProps) {
      f.bus.emit('controls:primary')
      expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(item.id)
    }
    expect(f.scene.getObjectByName('stars')).toBeDefined()
    f.context.avatar.setCameraMode('first-person')
    f.bus.emit('controls:interact')
    expect(f.context.avatar.getCameraMode()).toBe('third-person')
    f.camera.rotation.y = 1.34
    const outgoing = { ...pose(), yaw: 1.34, morphedPropId: 'planter' }
    f.advance(.08, outgoing)
    expect(f.camera.rotation.y).toBeCloseTo(1.34)
    expect(outgoing.yaw).toBeCloseTo(.31)
    expect(f.context.avatar.updateLocal).toHaveBeenCalledWith(outgoing, 0)
    f.bus.emit('controls:interact')
    expect(f.context.avatar.getCameraMode()).toBe('first-person')
    f.game.setMode('free-roam')
    expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(null)
    f.game.dispose()
  })

  it('enforces a per-hider six second whistle cooldown and keeps scores through role rotation', async () => {
    const f = await fixture([], [player('seeker'), player('ally')])
    f.game.setMode('hide-and-seek')
    f.game.handleAction({ type: 'start-round' }, 'seeker')
    f.advance(60)
    f.bus.emit('controls:secondary')
    expect(f.scene.getObjectByName('notes')).toBeDefined()
    expect(f.game.getState().hideSeek.scores.local).toBe(25)
    f.game.handleAction({ type: 'tag', targetId: 'ally' }, 'ally')
    f.game.handleAction({ type: 'tag', targetId: 'ally' }, 'ally')
    f.advance(5.999)
    f.bus.emit('controls:secondary')
    f.act({ type: 'tag', targetId: 'local' })
    expect(f.game.getState().hideSeek.scores).toEqual({ local: 25, ally: 25, seeker: 0 })
    f.advance(.001)
    f.bus.emit('controls:secondary')
    expect(f.game.getState().hideSeek.scores.local).toBe(50)
    f.advance(420)
    expect(f.game.getState().hideSeek.winner).toBe('hiders')
    f.act({ type: 'start-round' })
    expect(f.game.getState().hideSeek.seekerIds).toEqual(['ally'])
    expect(f.game.getState().hideSeek.scores.local).toBe(50)
    f.game.dispose()
  })

  it('intersects nested remote meshes, rejects forged tags and respects walls, range and miss cooldown', async () => {
    const f = await fixture([], [player('peer')])
    const root = new Group()
    root.userData.peerId = 'peer'
    const pivot = new Group()
    root.add(pivot)
    const body = new Mesh(new BoxGeometry(.8, 2, .8), new MeshBasicMaterial())
    pivot.add(body)
    root.position.set(2, 1, -5)
    f.roots.push(root)
    f.game.setMode('hide-and-seek')
    f.act({ type: 'start-round' })
    f.advance(60)
    f.act({ type: 'tag', targetId: 'peer' })
    expect(f.game.getState().hideSeek.caughtIds).toEqual([])
    expect(f.sound.playCue).toHaveBeenCalledWith('tag-miss', expect.any(Array))
    root.position.set(0, 1, -5)
    f.advance(1.199)
    f.act(fire)
    expect(f.game.getState().hideSeek.caughtIds).toEqual([])
    f.advance(.001)
    f.physics.registerStaticBox('wall', [0, 1.5, -3], [4, 2, .2])
    f.act(fire)
    expect(f.game.getState().hideSeek.caughtIds).toEqual([])
    f.physics.removeStaticBody('wall')
    root.position.set(0, 1, -17)
    f.advance(1.2)
    f.act(fire)
    expect(f.game.getState().hideSeek.caughtIds).toEqual([])
    root.position.set(0, 1, -5)
    f.advance(1.2)
    f.bus.emit('controls:primary')
    expect(f.states.at(-1)?.hideSeek).toMatchObject({ winner: 'seekers', caughtIds: ['peer'], scores: { local: 100 } })
    f.act({ type: 'tag', targetId: 'peer' })
    expect(f.game.getState().hideSeek.scores.local).toBe(100)
    body.geometry.dispose()
    body.material.dispose()
    f.game.dispose()
  })

  it('allows guest seekers to find the host avatar and prohibits a caught hider from acting', async () => {
    const f = await fixture([], [player('seeker', [0, 0, 0]), player('other', [4, 0, -5])])
    f.game.setMode('hide-and-seek')
    f.game.handleAction({ type: 'start-round' }, 'seeker')
    f.advance(60, pose([0, 0, -7]))
    f.act({ type: 'morph', propId: 'stall' })
    f.game.handleAction(fire, 'seeker')
    expect(f.game.getRole('local')).toBe('spectator')
    expect(f.game.getState().hideSeek.scores.seeker).toBe(100)
    expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(null)
    f.act({ type: 'tag', targetId: 'local' })
    expect(f.game.getState().hideSeek.scores.local).toBe(0)
    f.bus.emit('network:peer-left', 'other')
    expect(f.game.getState().hideSeek.winner).toBe('seekers')
    f.game.dispose()
  })

  it('previews guest disguises but waits for authoritative scores, catches, and timeouts', async () => {
    const f = await fixture([], [player('host')], false)
    const state = { ...f.game.getState(), mode: 'hide-and-seek' as const, hideSeek: seeking() }
    f.game.applySnapshot(snapshot(state, 1))
    f.advance(.1)
    f.bus.emit('controls:primary')
    expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith('bike')
    f.bus.emit('controls:secondary')
    expect(f.context.network.sendAction).toHaveBeenLastCalledWith({ type: 'tag', targetId: 'local' })
    expect(f.game.getState().hideSeek.scores.local).toBe(0)
    const updated = { ...state, hideSeek: { ...seeking(), scores: { local: 25, host: 0 } } }
    f.game.applySnapshot(snapshot(updated, 2))
    expect(f.game.getState().hideSeek.scores.local).toBe(25)
    expect(f.scene.getObjectByName('notes')).toBeDefined()
    f.advance(180)
    expect(f.game.getState().hideSeek.phase).toBe('seeking')
    f.game.applySnapshot(snapshot({ ...updated, hideSeek: {
      ...updated.hideSeek, phase: 'round-end', winner: 'seekers', caughtIds: ['local'], timeLeft: 0,
    } }, 3))
    expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(null)
    expect(f.sound.playCue).toHaveBeenCalledWith('tag-hit', [0, 0, 0])
    f.game.dispose()
  })

  it('reassigns a disconnected seeker after peer-left arrives before host election', async () => {
    const f = await fixture([], [player('host'), player('zara')], false)
    const state = { ...f.game.getState(), mode: 'hide-and-seek' as const, hideSeek: seeking() }
    f.game.applySnapshot(snapshot(state, 16))
    f.advance(.1)
    f.bus.emit('controls:primary')
    f.bus.emit('network:peer-left', 'host')
    f.session.isHost = true
    f.session.hostId = 'local'
    f.session.peerIds = ['zara']
    f.bus.emit('network:session', f.session)
    expect(f.game.getRole('local')).toBe('seeker')
    expect(f.game.getRole('zara')).toBe('hider')
    expect(f.game.getRole('host')).toBe('spectator')
    expect(f.context.avatar.setLocalMorphProp).toHaveBeenLastCalledWith(null)
    expect(f.game.getState().hideSeek.timeLeft).toBeCloseTo(144.9)
    f.game.dispose()
  })
})
