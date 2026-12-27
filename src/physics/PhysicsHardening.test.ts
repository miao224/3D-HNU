import { BufferAttribute, BufferGeometry, BoxGeometry, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import type { Collider, World } from '@dimforge/rapier3d-compat'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectWorldPhysics } from '../core/WorldPhysics'
import type { InteriorZoneSpec, SolidBox, Vec3 } from '../types/world'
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
    physics.registerStaticBox('previous-ground', [0, -.5, 0], [5, .5, 5])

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
    expect(immediately.position).toEqual([0, .03, 0])
    expect(immediately.velocity).toEqual([0, 0, 0])

    // Hold cleanly for ~0.4s while secondary chunk is still streaming (no void drop!)
    for (let i = 0; i < 24; i++) {
      const waiting = physics.stepPlayer(idle, 1 / 60)
      physics.step(1 / 60)
      expect(waiting.position).toEqual(immediately.position)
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
    expect(settled.position).toEqual(dest)
    expect(settled.position[1]).toBeCloseTo(2.03, 2)
    expect(settled.surface).toBe('stone')

    physics.dispose()
    lateFloor.geometry.dispose()
    lateFloor.material.dispose()
  })
})

describe('verified landings and streamed collider ownership', () => {
  const idle = { forward: 0, right: 0, jump: false, sprint: false, yaw: 0 }
  const home: Vec3 = [20.5, .03, -.5]
  let bus: EventBus, physics: PhysicsWorld
  beforeEach(async () => {
    bus = new EventBus()
    physics = new PhysicsWorld(bus)
    await physics.init()
    physics.registerStaticBox('home', [20.5, -.5, -.5], [4, .5, 4], 'stone')
    physics.teleportPlayer(home)
  })
  afterEach(() => physics.dispose())

  it('holds at home through both readiness gates and never promotes a floor 45 m below the requested one', () => {
    const target: Vec3 = [90, 12.03, 0]
    const stream = vi.fn()
    let decoded = false
    physics.bindCampus({ getChunkColliderReady: x => x < 50 || decoded, setPlayerPositionForStreaming: stream })
    const arrived = vi.fn(), toast = vi.fn()
    bus.on('physics:teleported', arrived)
    bus.on('ui:toast', toast)
    physics.registerStaticBox('abyss', [90, -33.5, 0], [10, .5, 10])
    physics.teleportPlayer(target)
    expect(stream).toHaveBeenCalledWith(target)
    function hold(count: number) {
      for (let i = 0; i < count; i++) {
        physics.applyPlayerImpulse([5, 9, 1])
        expect(physics.stepPlayer({ ...idle, jump: true, forward: 1 }, .1)).toMatchObject({
          position: home, velocity: [0, 0, 0], stepDistance: 0, landedImpact: 0,
        })
      }
    }
    hold(24)
    decoded = true
    hold(11)
    expect(arrived).not.toHaveBeenCalled()
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ level: 'warning' }))
    expect(physics.streamingTarget).toBeUndefined()
    expect(physics.findLanding(target)).toBeUndefined()
    physics.teleportPlayer(target)
    hold(5)
    decoded = false
    physics.registerStaticBox('balcony', [90, 11.5, 0], [4, .5, 4], 'tile')
    hold(30)
    decoded = true
    expect(physics.stepPlayer(idle, .016)).toMatchObject({ position: target, velocity: [0, 0, 0], grounded: true })
    expect(arrived).toHaveBeenCalledExactlyOnceWith(target)
  })

  it('requires a full footprint, headroom, a capsule exit and permanent support', () => {
    const at: Vec3 = [0, .03, 0]
    const arrived = vi.fn()
    bus.on('physics:teleported', arrived)
    function rejected(pos: Vec3 = at) {
      physics.teleportPlayer(pos)
      expect(physics.stepPlayer(idle, 0).position).toEqual(home)
      expect(arrived).not.toHaveBeenCalled()
    }
    rejected([NaN, .03, 0])
    rejected([2500, .03, 0])
    physics.registerStaticBox('pad', [0, -.5, 0], [4, .5, 4], 'destructible')
    rejected()
    physics.registerStaticBox('pad', [0, -.5, 0], [4, .5, 4], 'wood')
    for (let i = 0; i < 8; i++) {
      const a = Math.PI * i / 4
      // Only one of eight rays hits this unstable tile.
      physics.registerStaticBox('loose', [.55 * Math.sin(a), -.09, .55 * Math.cos(a)], [.05, .1, .05], 'destructible')
      rejected()
    }
    physics.removeStaticBody('loose')
    physics.registerStaticBox('ceiling', [0, 1.86, 0], [3, .1, 3])
    rejected()
    physics.removeStaticBody('ceiling')
    for (const side of [-1, 1]) {
      physics.registerStaticBox('x' + side, [side * .68, 1, 0], [.02, 1, 1])
      physics.registerStaticBox('z' + side, [0, 1, side * .68], [1, 1, .02])
    }
    rejected()
    physics.removeStaticBody('x1')
    physics.teleportPlayer(at)
    expect(arrived).toHaveBeenCalledExactlyOnceWith(at)
  })

  it('retries only on the same floor and only after the interior is active', () => {
    let active = false
    const room = { id: 'room' } as InteriorZoneSpec
    physics.bindCampus({ getInteriorAt: pos => pos[0] < 10 ? room : null, isInteriorActive: () => active })
    physics.registerStaticBox('mezzanine', [2, 3.5, 0], [2, .5, 4])
    const target: Vec3 = [0, 4.03, 0]
    const permit = vi.fn(() => true)
    physics.teleportPlayer(target, permit)
    expect(physics.stepPlayer(idle, 1).position).toEqual(home)
    active = true
    expect(physics.stepPlayer(idle, .5).position).toEqual(home)
    const settled = physics.stepPlayer(idle, .5)
    expect(settled.grounded).toBe(true)
    expect(settled.position[0]).toBeGreaterThan(.55)
    expect(settled.position[1]).toBe(4.03)
    expect(permit).toHaveBeenCalledExactlyOnceWith(settled.position)
  })

  it('keeps only four verified anchors, rechecks each and falls back to the plaza when support disappears', () => {
    const arrived = vi.fn(), rescued = vi.fn()
    bus.on('physics:void-rescue', rescued)
    for (let i = 1; i <= 5; i++) {
      physics.registerStaticBox('pad' + i, [0, -.5, i * 6], [2, .5, 2])
      physics.teleportPlayer([0, .03, i * 6])
    }
    bus.on('physics:teleported', arrived)
    physics.removeStaticBody('pad5')
    physics.registerStaticBox('pad4', [0, -.5, 24], [2, .5, 2], 'destructible')
    physics.registerStaticBox('overhead', [0, 1.7, 18], [2, .1, 2])
    for (let i = 0; i < 60; i++) physics.stepPlayer(idle, 1 / 60)
    expect(rescued).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: [0, .03, 12], reason: 'void' }))
    physics.removeStaticBody('pad2')
    physics.removeStaticBody('home')
    for (let i = 0; i < 90; i++) physics.stepPlayer(idle, 1 / 60)
    expect(rescued).toHaveBeenCalledTimes(1)
    expect(physics.streamingTarget).toEqual(home)
    expect(physics.stepPlayer(idle, 0).velocity).toEqual([0, 0, 0])
    physics.registerStaticBox('home', [20.5, -.5, -.5], [4, .5, 4])
    for (let i = 0; i < 240; i++) physics.stepPlayer(idle, 1 / 60)
    expect(rescued).toHaveBeenCalledTimes(2)
    expect(rescued).toHaveBeenLastCalledWith(expect.objectContaining({ to: home }))
    expect(arrived).not.toHaveBeenCalled()
  })

  it('keeps the broad catch below new terrain and outside all public or ground queries', () => {
    const { catchPlane, world } = physics as unknown as { catchPlane: Collider; world: World }
    expect(catchPlane.parent()?.userData).toEqual({ tag: 'void-catch' })
    expect(catchPlane.translation().y + catchPlane.halfExtents()!.y).toBe(-24)
    for (const y of [-24, -48]) {
      if (y === -48) physics.registerStaticBox('deep', [0, -44.5, 0], [5, .5, 5])
      expect(physics.raycast([200, 20, 0], [0, -1, 0], 150)).toBeNull()
      expect(physics.raycastWithFilter([200, 20, 0], [0, -1, 0], 150, ['debris'])).toBeNull()
      expect(catchPlane.translation().y + .5).toBe(y)
      expect(physics.findLanding([200, y + .03, 0])).toBeUndefined()
    }
    expect(physics.findLanding([0, -43.97, 0])).toEqual([0, -43.97, 0])
    expect(world.colliders.len()).toBe(4) // player, catch and two authored boxes
  })

  it('holds a transfer to a deeper station until the delivered floor has lowered the catch', () => {
    let delivered = false
    const at: Vec3 = [135, -28.97, 210]
    const arrival = vi.fn()
    bus.on('physics:teleported', arrival)
    physics.bindCampus({ getChunkColliderReady: x => x < 50 || delivered })
    physics.teleportPlayer(at)
    expect(physics.streamingTarget).toEqual(at)
    expect(physics.stepPlayer(idle, 1).position).toEqual(home)
    delivered = true
    expect(physics.stepPlayer(idle, .3).position).toEqual(home)
    expect(arrival).not.toHaveBeenCalled()
    physics.registerStaticBox('campus/station/exit', [135, -29.5, 210], [5, .5, 5], 'tile')
    expect(physics.stepPlayer(idle, .016)).toMatchObject({ position: at, grounded: true, velocity: [0, 0, 0] })
    expect(arrival).toHaveBeenCalledExactlyOnceWith(at)
  })

  it('unifies live and snapshot IDs and releases each Rapier handle exactly once across reloads', () => {
    const { world } = physics as unknown as { world: World }
    const bodies = world.bodies.len(), colliders = world.colliders.len()
    const register = connectWorldPhysics(bus, physics)
    const stair = new Mesh(new BoxGeometry(2, 1, 2), new MeshBasicMaterial())
    stair.name = 'interior/hall/stair'
    const rail: SolidBox = { id: 'interior/hall/rail', position: [3, 1, 0], halfExtents: [.125, 1, 3], tag: 'railing' }
    const snapshot = { getColliderMeshes: () => [stair, stair], getExtraSolidColliders: () => [rail, rail] }
    const mesh = vi.spyOn(physics, 'registerStaticTrimesh'), box = vi.spyOn(physics, 'registerStaticOrientedBox')
    const remove = vi.spyOn(physics, 'removeStaticBody')
    for (let i = 0; i < 100; i++) {
      bus.emit('world:collider-added', { id: stair.name, mesh: stair })
      bus.emit('world:solid-added', rail)
      register(snapshot)
      bus.emit('world:solid-added', { ...rail, id: stair.name })
      expect(physics.raycast([0, 1, 0], [1, 0, 0], 5)?.entityId).toBe(rail.id)
      expect(world.bodies.len()).toBe(bodies + 1)
      expect(world.colliders.len()).toBe(colliders + 2)
      for (const id of [stair.name, rail.id, rail.id, stair.name]) bus.emit('world:collider-removed', id)
      expect(world.bodies.len()).toBe(bodies)
      expect(world.colliders.len()).toBe(colliders)
    }
    expect(mesh).toHaveBeenCalledTimes(100)
    expect(box).toHaveBeenCalledTimes(100)
    expect(remove).toHaveBeenCalledTimes(200)
    stair.geometry.dispose()
    stair.material.dispose()
  })
})
