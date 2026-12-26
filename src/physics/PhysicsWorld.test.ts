import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three'
import { describe, expect, it } from 'vitest'
import { EventBus } from '../core/EventBus'
import { createPhysicsWorld } from './index'

describe('Rapier physics world', () => {
  const idle = { forward: 0, right: 0, jump: false, sprint: false, yaw: 0 }

  it.each([.006, 1 / 60, 1 / 30])('leaves the floor and lands again on every jump at dt=%s', async dt => {
    const physics = createPhysicsWorld(new EventBus())
    await physics.init()
    physics.teleportPlayer([1, .03, 1])
    for (let i = 0; i < 3; i++) {
      let peak = 0
      for (let frame = 0; frame * dt < 1; frame++) {
        const state = physics.stepPlayer({ ...idle, jump: frame === 0 }, dt)
        if (frame === 0) expect(state.grounded).toBe(false)
        peak = Math.max(peak, state.position[1])
        physics.step(dt)
      }
      expect(peak).toBeGreaterThan(1.4)
      expect(physics.stepPlayer(idle, 0).grounded).toBe(true)
    }
    physics.dispose()
  })

  it('removes the temporary floor for terrain at -20 m and recovers a fall at the last safe spot', async () => {
    const bus = new EventBus()
    const physics = createPhysicsWorld(bus)
    await physics.init()
    expect(physics.raycast([0, 2, 0], [0, -1, 0], 25)?.tag).toBe('safety-ground')
    const floor = new Mesh(new BoxGeometry(8, 1, 8), new MeshBasicMaterial())
    floor.position.y = -20.5
    physics.registerStaticTrimesh('river', floor)
    expect(physics.raycast([0, 2, 0], [0, -1, 0], 25)?.entityId).toBe('river')
    physics.teleportPlayer([0, -19, 0])
    for (let i = 0; i < 60; i++) {
      physics.stepPlayer(idle, 1 / 60)
      physics.step(1 / 60)
    }
    const before = physics.stepPlayer(idle, 0)
    expect(before.grounded).toBe(true)
    expect(before.position[1]).toBeCloseTo(-19.97, 2)
    let rescued = false
    bus.once('physics:teleported', () => { rescued = true })
    let minimum = 0
    for (let i = 0; i < 160 && !rescued; i++) {
      const { position } = physics.stepPlayer({ ...idle, forward: 1 }, 1 / 60)
      minimum = Math.min(position[1], minimum)
      physics.step(1 / 60)
    }
    expect(minimum).toBeLessThan(-44)
    expect(rescued).toBe(true)
    expect(physics.stepPlayer(idle, 0).position[1]).toBeCloseTo(-19.97, 1)
    physics.dispose()
    floor.geometry.dispose()
    floor.material.dispose()
  })

  it('initializes idempotently, collides the player and raycasts tagged boxes', async () => {
    const bus = new EventBus()
    const first = createPhysicsWorld(bus)
    const second = createPhysicsWorld(bus)
    await Promise.all([first.init(), second.init()])
    first.registerStaticBox('target', [0, 1, 0], [1, 1, 1], 'destructible')
    first.teleportPlayer([0, 0, 3])
    const state = first.stepPlayer({ forward: 0, right: 0, jump: false, sprint: false, yaw: 0 }, 1 / 60)
    expect(state.position[1]).toBeGreaterThanOrEqual(-0.01)
    const hit = first.raycast([0, 4, 0], [0, -1, 0], 10)
    expect(hit?.entityId).toBe('target')
    expect(hit?.tag).toBe('destructible')
    first.teleportPlayer([1, 2, 3])
    expect(first.stepPlayer({ forward: 0, right: 0, jump: false, sprint: false, yaw: 0 }, 1 / 60).position).toEqual([1, 2, 3])
    first.dispose()
    second.dispose()
  })

  it('bakes static trimeshes and recycles debris at the configured cap', async () => {
    const physics = createPhysicsWorld(new EventBus())
    await physics.init()
    const mesh = new Mesh(new BoxGeometry(2, 1, 2), new MeshBasicMaterial())
    mesh.position.set(4, 0.5, 0)
    mesh.updateMatrixWorld(true)
    physics.registerStaticTrimesh('campus', mesh)
    expect(physics.raycast([4, 3, 0], [0, -1, 0], 10)?.entityId).toBe('campus')
    physics.spawnDebris(Array.from({ length: 100 }, (_, index) => ({
      position: [100 + index * 0.02, 2, 0] as [number, number, number],
      size: [0.2, 0.2, 0.2] as [number, number, number],
      impulse: [0, 1, 0] as [number, number, number],
      angularVelocity: [0, 0, 1] as [number, number, number],
      color: 0xa4163a, lifetime: 1,
    })))
    physics.step(1 / 60)
    expect((physics as unknown as { debris?: { active: unknown[] } }).debris?.active.length).toBeLessThanOrEqual(96)
    physics.clearDebris()
    expect((physics as unknown as { debris?: { active: unknown[] } }).debris?.active.length).toBe(0)
    physics.dispose()
    mesh.geometry.dispose()
    mesh.material.dispose()
  })
})
