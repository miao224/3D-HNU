import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { demolitionView, guestArrival } from '../core/Placement'
import { fixture, hall, player, pose } from '../gameplay/testFixture'
import { cameraRay } from '../gameplay/Scanner'
import type { CameraMode } from '../types/avatar'
import { CameraRig } from './CameraRig'

describe('player camera and placement', () => {
  it.each([0, Math.PI / 2, Math.PI, -Math.PI / 2])('keeps the view aligned with movement at yaw %s', yaw => {
    const camera = new PerspectiveCamera(60, 16 / 9, .075, 2500)
    const rig = new CameraRig(camera)
    const pitch = .2
    const forward = new Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch))
    for (const mode of ['third-person', 'first-person'] as const) {
      rig.setMode(mode)
      rig.update({ ...pose([20.5, .024, -.5]), yaw, pitch }, 1 / 60)
      expect(camera.getWorldDirection(new Vector3()).dot(forward)).toBeCloseTo(1, 8)
    }
  })

  it('pulls in the orbit arm for an obstruction at just one near-plane corner', () => {
    const camera = new PerspectiveCamera(60, 16 / 9, .075, 2500)
    const cast = vi.fn((origin: [number, number, number]) => origin[0] > 0 && origin[1] > 1.54
      ? { point: origin, normal: origin, distance: 1.2 } : null)
    const rig = new CameraRig(camera, cast)
    rig.update(pose(), .02)
    expect(cast).toHaveBeenCalledTimes(5)
    expect(camera.position.distanceTo(new Vector3(0, 1.54, 0))).toBeCloseTo(1.04)
    rig.setMode('first-person')
    rig.update(pose(), .02)
    expect(camera.position.toArray()).toEqual([0, 1.58, 0])
    expect(cast).toHaveBeenCalledTimes(5)
  })

  it.each<[CameraMode, number]>([['first-person', 16 / 9], ['third-person', 16 / 9], ['third-person', 390 / 844]])(
    'centres an unobstructed target in %s at aspect %s', async (mode, aspect) => {
      const f = await fixture()
      f.game.setMode('demolition')
      const here = pose([102, 0, 2])
      const aim = demolitionView(f.physics, here.position, mode, aspect, [hall], {})
      expect(aim?.name).toBe(hall.name)
      f.camera.aspect = aspect
      const rig = new CameraRig(f.camera)
      rig.setMode(mode)
      rig.update({ ...here, ...aim }, 1 / 60)
      const ray = cameraRay(f.context, here)
      const toTarget = new Vector3(...hall.position).sub(new Vector3(...ray.origin)).normalize()
      expect(toTarget.dot(new Vector3(...ray.direction))).toBeCloseTo(1, 7)
      f.physics.registerStaticBox('wall', [101, 1, -2], [2, 2, .1])
      expect(demolitionView(f.physics, here.position, mode, aspect, [hall], {})).toBeUndefined()
      f.game.dispose()
    },
  )

  it('chooses a free arrival spot on supported ground and respects occupied slots', async () => {
    const f = await fixture()
    const here = pose().position
    expect(guestArrival(f.physics, here, [player('far')])).toBeUndefined()
    const players = [player('host', here), player('friend', [0, 0, -2.4])]
    const arrival = guestArrival(f.physics, here, players)!
    expect(arrival[1]).toBeCloseTo(.03)
    expect(Math.hypot(arrival[0], arrival[2])).toBeCloseTo(2.4)
    expect(Math.hypot(arrival[0], arrival[2] + 2.4)).toBeGreaterThan(1.2)
    f.physics.raycast.mockReturnValue(null)
    expect(guestArrival(f.physics, here, players)).toBeUndefined()
    f.game.dispose()
  })
})
