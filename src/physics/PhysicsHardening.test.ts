import { BufferAttribute, BufferGeometry, BoxGeometry, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { EventBus } from '../core/EventBus'
import { bakeTrimesh, MAX_TRIMESH_TRIANGLES, PhysicsWorld } from './index'

describe('bakeTrimesh memory hygiene and malformed mesh guards', () => {
  it('reuses clean world-space Float32Array and Uint32Array buffers without copying', () => {
    const geometry = new BufferGeometry()
    const positions = new Float32Array([
      0, 0, 0,
      10, 0, 0,
      0, 0, -10,
      10, 0, -10,
    ])
    const indices = new Uint32Array([0, 1, 2, 1, 3, 2])
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setIndex(new BufferAttribute(indices, 1))
    const mesh = new Mesh(geometry, new MeshBasicMaterial())
    mesh.updateMatrixWorld(true)

    const baked = bakeTrimesh(mesh)
    expect(baked).toBeDefined()
    expect(baked!.vertices).toBe(positions)
    expect(baked!.indices).toBe(indices)
    expect(baked!.triangleCount).toBe(2)

    geometry.dispose()
    mesh.material.dispose()
  })

  it('safely rejects empty, NaN-only, degenerate and oversized meshes', () => {
    // Empty geometry
    const empty = new Mesh(new BufferGeometry(), new MeshBasicMaterial())
    empty.updateMatrixWorld(true)
    expect(bakeTrimesh(empty)).toBeUndefined()

    // Degenerate zero-area + NaN triangles
    const badGeo = new BufferGeometry()
    badGeo.setAttribute('position', new BufferAttribute(new Float32Array([
      0, 0, 0, 0, 0, 0, 0, 0, 0,
      NaN, 1, 2, 3, 4, 5, 6, 7, 8,
    ]), 3))
    const badMesh = new Mesh(badGeo, new MeshBasicMaterial())
    badMesh.updateMatrixWorld(true)
    expect(bakeTrimesh(badMesh)).toBeUndefined()

    // Absurdly oversized mesh (> MAX_TRIMESH_TRIANGLES)
    const hugeGeo = new BufferGeometry()
    hugeGeo.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3))
    hugeGeo.setIndex(new BufferAttribute(new Uint32Array((MAX_TRIMESH_TRIANGLES + 1) * 3), 1))
    const hugeMesh = new Mesh(hugeGeo, new MeshBasicMaterial())
    hugeMesh.updateMatrixWorld(true)
    expect(bakeTrimesh(hugeMesh)).toBeUndefined()

    empty.geometry.dispose(); empty.material.dispose()
    badGeo.dispose(); badMesh.material.dispose()
    hugeGeo.dispose(); hugeMesh.material.dispose()
  })
})

describe('PhysicsWorld handle safety, collider stats & teleport wait-for-ground', () => {
  const idle = { forward: 0, right: 0, jump: false, sprint: false, yaw: 0 }

  it('tracks registered trimesh triangle counts and handles repeated removeStaticBody / dispose safely', async () => {
    const physics = new PhysicsWorld(new EventBus())
    await physics.init()

    const boxA = new Mesh(new BoxGeometry(4, 1, 4), new MeshBasicMaterial()) // 12 triangles
    const planeB = new Mesh(new PlaneGeometry(10, 10, 2, 2).rotateX(-Math.PI / 2), new MeshBasicMaterial()) // 8 triangles
    boxA.updateMatrixWorld(true)
    planeB.updateMatrixWorld(true)

    physics.registerStaticTrimesh('chunk-a', boxA)
    expect(physics.getColliderStats()).toEqual({ bodies: 1, colliders: 1, triangles: 12 })

    physics.registerStaticTrimesh('chunk-b', planeB)
    expect(physics.getColliderStats()).toEqual({ bodies: 2, colliders: 2, triangles: 20 })

    // Replacing an existing ID updates counts cleanly without double counting
    physics.registerStaticTrimesh('chunk-a', planeB)
    expect(physics.getColliderStats()).toEqual({ bodies: 2, colliders: 2, triangles: 16 })

    // Repeated removal of the same ID or missing ID must never throw or panic WASM
    expect(() => {
      physics.removeStaticBody('chunk-a')
      physics.removeStaticBody('chunk-a')
      physics.removeStaticBody('never-existed')
    }).not.toThrow()
    expect(physics.getColliderStats()).toEqual({ bodies: 1, colliders: 1, triangles: 8 })

    // Repeated dispose must be completely idempotent and safe against double-free
    expect(() => {
      physics.dispose()
      physics.dispose()
      physics.removeStaticBody('chunk-b')
    }).not.toThrow()
    expect(physics.getColliderStats()).toEqual({ bodies: 0, colliders: 0, triangles: 0 })

    boxA.geometry.dispose(); boxA.material.dispose()
    planeB.geometry.dispose(); planeB.material.dispose()
  })

  it('clears residual velocity/interpolation on teleport and holds smoothly until a late chunk collider arrives', async () => {
    const physics = new PhysicsWorld(new EventBus())
    await physics.init()

    // Build up high sprint velocity + knockback impulse first
    physics.teleportPlayer([0, 0.03, 0])
    physics.applyPlayerImpulse([20, 4, -15])
    for (let i = 0; i < 6; i++) {
      physics.stepPlayer({ ...idle, forward: 1, sprint: true }, 1 / 60)
      physics.step(1 / 60)
    }

    // Teleport far away where NO chunk collider exists yet (outside safety ground)
    const dest: [number, number, number] = [420, 2.03, -180]
    physics.teleportPlayer(dest)

    // Residual interpolation & velocity must be strictly zeroed immediately
    const immediately = physics.stepPlayer(idle, 0.002)
    expect(immediately.position).toEqual(dest)
    expect(immediately.velocity).toEqual([0, 0, 0])

    // Hold cleanly for ~0.4s while secondary chunk is still streaming (no void drop!)
    for (let i = 0; i < 24; i++) {
      const waiting = physics.stepPlayer(idle, 1 / 60)
      physics.step(1 / 60)
      expect(waiting.position[1]).toBeCloseTo(2.03, 3)
      expect(waiting.velocity).toEqual([0, 0, 0])
    }

    // Now the secondary chunk ground collider finishes registering slightly below dest
    const lateFloor = new Mesh(new BoxGeometry(20, 1, 20), new MeshBasicMaterial())
    lateFloor.position.set(420, 1.5, -180) // top surface at y = 2.0
    lateFloor.userData.surface = 'stone'
    physics.registerStaticTrimesh('late-chunk', lateFloor)

    // Player settles smoothly onto the newly arrived collider without falling through
    let settled = physics.stepPlayer(idle, 1 / 60)
    for (let i = 0; i < 30; i++) {
      settled = physics.stepPlayer(idle, 1 / 60)
      physics.step(1 / 60)
    }
    expect(settled.grounded).toBe(true)
    expect(settled.position[1]).toBeCloseTo(2.03, 2)
    expect(settled.surface).toBe('stone')

    physics.dispose()
    lateFloor.geometry.dispose()
    lateFloor.material.dispose()
  })
})
