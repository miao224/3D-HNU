import { describe, expect, it, vi } from 'vitest'
import { EventBus } from './EventBus'
import { connectWorldPhysics } from './WorldPhysics'

describe('world physics fixture routing', () => {
  it('routes source-indexed tree trunks to tight cylinders', () => {
    const bus = new EventBus()
    const addStaticCylinder = vi.fn()
    const registerStaticOrientedBox = vi.fn()
    const physics = {
      addStaticCylinder,
      registerStaticOrientedBox,
      registerStaticTrimesh: vi.fn(),
      registerStaticBox: vi.fn(),
      hasStaticBody: vi.fn(() => false),
      removeStaticBody: vi.fn(),
      bindCampus: vi.fn(),
    }
    const world = {
      getColliderMeshes: () => [],
      getExtraSolidColliders: () => [{
        id: 'campus/core_plaza/tree/tree-17',
        position: [12, 4, -8] as [number, number, number],
        halfExtents: [.24, 2, .24] as [number, number, number],
        tag: 'tree-trunk',
      }],
      getHideSeekArenas: () => [],
      getLandmarks: () => [],
    }
    connectWorldPhysics(bus, physics as never)(world as never)
    expect(addStaticCylinder).toHaveBeenCalledWith(
      'campus/core_plaza/tree/tree-17', [12, 4, -8], .24, 2, 'tree-trunk',
    )
    expect(registerStaticOrientedBox).not.toHaveBeenCalled()
  })
})
