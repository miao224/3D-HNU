import { Group, InstancedMesh, Mesh, Object3D, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { HideAndSeekMode } from './HideAndSeekMode'
import { SHOTGUN_COOLDOWN_SEC } from './Shotgun'
import { ShotgunModel } from './ShotgunModel'
import { fixture, player, pose } from './testFixture'

function avatar(id: string) {
  const root = new Group()
  const socket = new Object3D()
  socket.position.set(.27, .81, -.08)
  root.add(socket)
  root.userData = { peerId: id, isLocal: id === 'local', rightHandSocket: socket }
  return { root, socket }
}

async function setup() {
  const remote = player('remote')
  const players = [remote, player('hider')]
  const f = await fixture([], players)
  const me = avatar('local'), peer = avatar('remote'), hider = avatar('hider')
  f.scene.add(me.root, peer.root, hider.root)
  f.roots.push(peer.root, hider.root)
  const local = pose()
  f.context.avatar.setCameraMode('first-person')
  const model = new ShotgunModel(f.context)
  const seekers = ['local', 'remote']
  const tick = (dt = 1 / 60) => model.update(dt, local, 'hide-and-seek', 'seeking', 'seeker', seekers, players)
  tick()
  return { f, model, me, peer, hider, players, local, tick, seekers }
}

describe('Seeker shotgun', () => {
  it('gates every copy to a living seeker in the active search, including mid-frame teardown', async () => {
    const { f, model, local, tick, peer, players, seekers } = await setup()
    const absent = () => {
      expect(model.firstPerson.visible || model.thirdPerson.visible).toBe(false)
      expect(peer.socket.children).toHaveLength(0)
      expect(f.camera.parent).toBeNull()
    }
    for (const [mode, phase, role] of [
      ['free-roam', 'seeking', 'seeker'], ['demolition', 'seeking', 'seeker'],
      ['hide-and-seek', 'lobby', 'seeker'], ['hide-and-seek', 'round-end', 'seeker'],
      ['hide-and-seek', 'hiding', 'seeker'], ['hide-and-seek', 'seeking', 'spectator'],
      ['hide-and-seek', 'seeking', 'hider'],
    ] as const) {
      tick()
      expect(model.firstPerson.visible).toBe(true)
      model.update(.016, local, mode, phase, role, seekers, players)
      absent()
    }
    for (const life of ['ghost', 'downed'] as const) {
      local.lifeState = 'alive'
      tick()
      local.lifeState = life
      tick()
      absent()
    }
    model.dispose()
    f.game.dispose()
  })

  it('pools hand copies, follows socket changes and detaches before avatar disposal', async () => {
    const { f, model, me, peer, hider, players, tick, seekers } = await setup()
    const remote = peer.socket.children[0]
    expect(hider.socket.children).toHaveLength(0)
    expect(model.firstPerson.parent).toBe(f.camera)
    expect(f.camera.parent).toBe(f.scene)
    expect(model.thirdPerson.visible).toBe(false)
    f.context.avatar.setCameraMode('third-person')
    tick()
    expect(model.firstPerson.parent).toBeNull()
    expect(f.camera.parent).toBeNull()
    expect(model.thirdPerson.parent).toBe(me.socket)
    expect(model.thirdPerson.visible).toBe(true)
    expect(model.thirdPerson.position.toArray()).toEqual([0, 0, 0])
    const metal = model.firstPerson.children[0] as Mesh
    expect((remote.children[0] as Mesh).geometry).toBe(metal.geometry)
    expect((model.thirdPerson.children[0] as Mesh).material).toBe(metal.material)
    const geometry = vi.spyOn(metal.geometry, 'dispose')
    const material = vi.spyOn(metal.material as Mesh['material'] & { dispose(): void }, 'dispose')
    players[0].pose.lifeState = 'ghost'
    tick()
    expect(remote.parent).toBeNull()
    players[0].pose.lifeState = 'alive'
    peer.root.visible = false
    tick()
    expect(remote.parent).toBeNull()
    peer.root.visible = true
    tick()
    expect(peer.socket.children[0]).toBe(remote)
    seekers.pop()
    tick()
    expect(remote.parent).toBeNull()
    seekers.push('remote')
    tick()
    me.root.removeFromParent()
    expect(me.socket.children).toHaveLength(0)
    expect(peer.socket.children).toHaveLength(0)
    expect(geometry).not.toHaveBeenCalled()
    const replaced = avatar('local')
    delete replaced.root.userData.rightHandSocket
    f.scene.add(replaced.root)
    tick()
    expect(model.thirdPerson.parent).toBe(replaced.root)
    expect(model.thirdPerson.position.y).toBeGreaterThan(.5)
    replaced.root.userData.rightHandSocket = replaced.socket
    tick()
    expect(model.thirdPerson.parent).toBe(replaced.socket)
    model.dispose()
    model.dispose()
    expect(geometry).toHaveBeenCalledTimes(1)
    expect(material).toHaveBeenCalledTimes(1)
    expect(replaced.socket.children).toHaveLength(0)
    expect(peer.socket.children).toHaveLength(0)
    f.game.dispose()
  })

  it('animates only on fire, kicks up and back, slides the pump and recovers within the cadence', async () => {
    const { f, model, local, tick, peer } = await setup()
    const view = model.firstPerson
    const pump = view.getObjectByName('pump-forend')!
    const remotePump = peer.socket.getObjectByName('pump-forend')!
    const rest = view.position.clone(), pitch = view.rotation.x
    tick(.38)
    expect(pump.position.z).toBe(0)
    expect(model.fire(true, 'local')).toBe(view.getObjectByName('muzzlePoint'))
    tick(.035)
    expect(view.position.z).toBeGreaterThan(rest.z + .02)
    expect(view.rotation.x).toBeGreaterThan(pitch + .08)
    tick(.355)
    expect(pump.position.z).toBeCloseTo(.107)
    expect(remotePump.position.z).toBe(0)
    expect(model.fire(false, 'remote')).toBe(peer.socket.getObjectByName('muzzlePoint'))
    tick(SHOTGUN_COOLDOWN_SEC / 2)
    expect(view.position.equals(rest)).toBe(true)
    expect(view.rotation.x).toBeCloseTo(pitch)
    expect(pump.position.z).toBe(0)
    expect(remotePump.position.z).toBeCloseTo(.107)
    local.speed = 5
    local.yaw = .24
    tick(.05)
    expect(view.position.x).not.toBeCloseTo(rest.x, 3)
    expect(view.position.y).not.toBe(rest.y)
    model.dispose()
    f.game.dispose()
  })

  it('starts nine tracers at the real socket, follows recoil and clears on a role change', async () => {
    const f = await fixture([], [player('guest', [30, 0, -5])])
    f.context.avatar.setCameraMode('first-person')
    const hunt = new HideAndSeekMode(f.context, f.bus, vi.fn())
    const round = { ...hunt.getState(), phase: 'seeking' as const, timeLeft: 130, seekerIds: ['local'] }
    hunt.applyState(round)
    const local = pose()
    hunt.update(.016, local)
    const socket = f.camera.getObjectByName('muzzlePoint')!
    const shot = { type: 'fire', weapon: 'c4', origin: [0, 1.51, 0], direction: [0, 0, -1] } as const
    hunt.handleAction({ ...shot, origin: [...shot.origin], direction: [...shot.direction] }, 'local')
    const flash = f.scene.getObjectByName('shotgun-muzzle-flash')!
    expect(flash.position.equals(socket.getWorldPosition(new Vector3()))).toBe(true)
    expect((f.scene.getObjectByName('shotgun-pellet-tracers') as InstancedMesh).count).toBe(9)
    hunt.update(.035, local)
    expect(flash.position.equals(socket.getWorldPosition(new Vector3()))).toBe(true)
    hunt.applyState({ ...round, seekerIds: ['guest'] })
    expect(f.camera.getObjectByName('muzzlePoint')).toBeUndefined()
    hunt.dispose()
    f.game.dispose()
    expect(f.scene.children).toHaveLength(0)
  })
})
