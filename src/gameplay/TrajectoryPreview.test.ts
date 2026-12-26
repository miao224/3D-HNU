import { Mesh, MeshBasicMaterial } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { PROTECTED_MONUMENTS } from '../core/Monuments'
import type { IPhysicsWorld } from '../types/physics'
import type { Vec3 } from '../types/world'
import { blast, BlastRules } from './BlastRules'
import { fixture, pose } from './testFixture'
import { ARC_CRIMSON, ARC_GOLD, ARC_STEPS, flight, positionAt, traceTrajectory, TrajectoryPreview } from './TrajectoryPreview'

const aim = { origin: [150, 1.51, 0] as Vec3, direction: [0, 0, -1] as Vec3 }

describe('demolition trajectory and sanctuary feedback', () => {
  it.each(['shock-grenade', 'c4'] as const)('samples 28 analytic %s segments without frame-rate drift', weapon => {
    const raycast = vi.fn<IPhysicsWorld['raycast']>(() => null)
    const path = traceTrajectory({ raycast }, aim, weapon)
    const { lift, gravity, speed, limit } = flight[weapon]
    expect(raycast).toHaveBeenCalledTimes(ARC_STEPS)
    expect(path.hit).toBe(false)
    expect(path.duration).toBe(limit)
    expect(positionAt(path, .5)[1]).toBeCloseTo(1.51 + lift * .5 - gravity * .5 ** 2 / 2)
    expect(path.impact[2]).toBeCloseTo(-speed * limit)
    for (const [i, [point, dir, distance]] of raycast.mock.calls.entries()) {
      expect(point).toEqual(positionAt(path, i * limit / ARC_STEPS))
      expect(Math.hypot(...dir)).toBeCloseTo(1)
      expect(distance).toBeGreaterThan(0)
    }
  })

  it.each(['c4', 'shock-grenade', 'firework-rpg'] as const)(
    'matches the first raycast hit, visible preview and live projectile for %s', async weapon => {
      const f = await fixture()
      f.game.setMode('demolition')
      f.camera.position.set(...aim.origin)
      f.bus.emit('gameplay:weapon', weapon)
      f.advance(.016, pose([150, 0, 0]))
      const path = traceTrajectory(f.physics, aim, weapon)
      expect(path.hit).toBe(true)
      expect(path.impact[2]).toBeCloseTo(-5)
      expect(path.protectedId).toBeUndefined()
      const ring = f.scene.getObjectByName('landing-blast-radius') as Mesh
      expect(ring.scale.x).toBe(blast[weapon].radius)
      expect((ring.material as MeshBasicMaterial).color.getHex()).toBe(ARC_GOLD)
      expect(f.scene.getObjectByName('trajectory-beads')?.visible).toBe(weapon !== 'firework-rpg')
      f.bus.emit('controls:primary')
      const shot = f.scene.getObjectByName(weapon)!
      const firstTime = path.duration * .4
      f.advance(firstTime, pose([150, 0, 0]))
      expect(shot.position.toArray()).toEqual(positionAt(path, firstTime))
      expect(f.explosions).toHaveLength(0)
      f.advance(path.duration - firstTime, pose([150, 0, 0]))
      if (weapon === 'c4') {
        expect(f.scene.getObjectByName('remote-c4')?.position.toArray()).toEqual(path.impact)
        expect(f.explosions).toHaveLength(0)
        f.act({ type: 'detonate' })
      }
      expect(f.explosions).toHaveLength(1)
      expect(f.explosions[0].origin).toEqual(path.impact)
      f.game.dispose()
    },
  )

  it.each(PROTECTED_MONUMENTS)('tints the actual arc and radius ring crimson for $id', async m => {
    const f = await fixture([])
    const preview = new TrajectoryPreview(f.context)
    const impact: Vec3 = [m.x, 1, m.z]
    const direction: Vec3 = [0, 0, -1]
    f.physics.raycast.mockReturnValue({ point: impact, normal: [0, 0, 1], distance: 5 })
    const path = preview.update(.016, { origin: [m.x, 1, m.z + 5], direction }, 'firework-rpg')
    expect(path.impact).toEqual(impact)
    expect(path.protectedId).toBeTruthy()
    for (const name of ['trajectory-beads', 'trajectory-ribbon', 'landing-blast-radius', 'landing-pulse']) {
      const mesh = f.scene.getObjectByName(name) as Mesh
      expect((mesh.material as MeshBasicMaterial).color.getHex()).toBe(ARC_CRIMSON)
    }
    preview.dispose()
    f.game.dispose()
  })

  it('stops at the first filtered hit and respects the swept path and full radius even with a safe centre', () => {
    const physics = {
      raycast: vi.fn<IPhysicsWorld['raycast']>(() => null),
      raycastWithFilter: vi.fn<NonNullable<IPhysicsWorld['raycastWithFilter']>>(() => ({
        point: [150, 1.8, -.5], normal: [0, 0, 1], distance: .53,
      })),
    }
    const path = traceTrajectory(physics, aim, 'c4')
    expect(path.impact).toEqual([150, 1.8, -.5])
    expect(physics.raycast).not.toHaveBeenCalled()
    expect(physics.raycastWithFilter).toHaveBeenCalledExactlyOnceWith(aim.origin, expect.any(Array), expect.any(Number), ['debris'])
    const rules = new BlastRules()
    expect(rules.zone([22, 0, 0])).toBeUndefined()
    expect(rules.impact([22, 0, 0], 'shock-grenade')).toBe('dongfanghong_mao_statue')
    const crossed = traceTrajectory({ raycast: () => null }, { origin: [72, 500, 0], direction: [-1, 0, 0] }, 'firework-rpg')
    expect(rules.zone(crossed.impact)).toBeUndefined()
    expect(crossed.protectedId).toBe('protected-path')
  })
})
