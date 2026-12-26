import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three'
import { describe, expect, it } from 'vitest'
import { EventBus } from '../core/EventBus'
import { createPhysicsWorld } from './index'

describe('Rapier physics world', () => {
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
      position: [index * 0.02, 2, 0] as [number, number, number],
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
