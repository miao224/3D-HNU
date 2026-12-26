import { readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { Matrix4, Scene } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { createPhysicsWorld } from '../physics'
import { PropLayout, separated } from '../gameplay/PropLayout'
import { CampusLoader } from './CampusLoader'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('loads the shipped Meshopt triangles and checks every landing in Rapier', async () => {
  // Use the browser loader and decoder with local files. Node has no ImageBitmap
  // decoder. The separate WebGL check exercises the actual WebP image pixels.
  vi.stubGlobal('self', globalThis)
  const imageSizes: number[] = []
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    imageSizes.push(blob.size)
    return { width: 1, height: 1 }
  })
  vi.stubGlobal('ProgressEvent', class {
    constructor(_type: string, data: ProgressEventInit) { Object.assign(this, data) }
  })
  const fetchBlob = globalThis.fetch
  vi.stubGlobal('fetch', async (request: Request | URL | string, init?: RequestInit) => {
    const url = new URL(request instanceof Request ? request.url : request)
    if (url.protocol === 'blob:') return fetchBlob(request, init)
    const bytes = Uint8Array.from(readFileSync('public' + url.pathname))
    return new Response(bytes, { headers: { 'Content-Length': String(bytes.length) } })
  })
  await RAPIER.init()
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  const bus = new EventBus()
  const physics = createPhysicsWorld(bus)
  await physics.init()
  const error = vi.fn()
  bus.on('app:error', error)
  const loader = new CampusLoader(bus)
  loader.init(new Scene())
  try {
    await loader.loadInitialChunks(() => {})
    expect(error).not.toHaveBeenCalled()
    expect(imageSizes.length).toBeGreaterThan(0)
    expect(Math.min(...imageSizes)).toBeGreaterThan(0)
    const surfaces = loader.getColliderMeshes()
    expect(new Set(surfaces.map(m => m.name)).size).toBe(surfaces.length)
    const identity = new Matrix4()
    let triangles = 0
    for (const mesh of surfaces) {
      expect(mesh.name).not.toMatch(/\/[FD]_/)
      expect(mesh.matrixWorld.equals(identity)).toBe(true)
      const positions = mesh.geometry.getAttribute('position').array
      expect(positions).toBeInstanceOf(Float32Array)
      const indices = Uint32Array.from(mesh.geometry.index!.array)
      triangles += indices.length / 3
      world.createCollider(RAPIER.ColliderDesc.trimesh(positions as Float32Array, indices))
      physics.registerStaticTrimesh(mesh.name, mesh)
    }
    world.step()
    const capsule = new RAPIER.Capsule(.54, .34)
    const rotation = { x: 0, y: 0, z: 0, w: 1 }
    const down = { x: 0, y: -1, z: 0 }
    const ground = (x: number, y: number, z: number) => {
      const hit = world.castRay(new RAPIER.Ray({ x, y: y + .35, z }, down), .85, true)
      expect(hit).not.toBeNull()
      return y + .35 - hit!.timeOfImpact
    }
    for (const { id, position: [x, y, z] } of loader.getLandmarks()) {
      const floor = ground(x, y, z)
      expect(y - floor, id).toBeCloseTo(.024, 3)
      expect(world.intersectionWithShape({ x, y: y + .88, z }, rotation, capsule), id).toBeNull()
      // Exercise the shipped 1.8 m KCC as well as the independent clearance probe.
      physics.teleportPlayer([x, y, z])
      const input = { forward: 0, right: 0, yaw: 0, sprint: false, jump: false }
      for (let i = 0; i < 120; i++) {
        const state = physics.stepPlayer(input, 1 / 60)
        physics.step(1 / 60)
        if (i < 90) continue
        expect(state.grounded, id + ' frame ' + i).toBe(true)
        expect(Math.abs(state.position[1] - y), id).toBeLessThan(.05)
        expect(Math.hypot(state.position[0] - x, state.position[2] - z), id).toBeLessThan(.05)
      }
      expect(physics.raycast([x, y + .5, z], [0, -1, 0], 1)?.entityId, id).toMatch(/^campus\//)
    }
    for (const { id, position: [x, y, z], size } of loader.getDestructibles()) {
      const foot = y - size[1] / 2
      expect(foot - ground(x, foot, z), id).toBeLessThan(.32)
      const box = new RAPIER.Cuboid(size[0] / 2, size[1] / 2 - .065, size[2] / 2)
      expect(world.intersectionWithShape({ x, y, z }, rotation, box), id).toBeNull()
    }
    // Validate the draw against the same production colliders used by players,
    // including the below-datum arch. No flat synthetic floor in this test.
    const landmarks = loader.getLandmarks()
    for (const seed of [1, 2, 73, 343, 0x1234abcd, 0xffffffff]) {
      const layout = new PropLayout(physics, landmarks, loader.getProps(), seed)
      expect(layout.decorations.length).toBeGreaterThanOrEqual(24)
      expect(layout.decorations.length).toBeLessThanOrEqual(38)
      expect(new Set(layout.decorations.map(p => p.zone)).size).toBeGreaterThanOrEqual(4)
      const verify = (all: typeof layout.decorations) => {
        for (const [i, prop] of all.entries()) {
          const [x, y, z] = prop.position
          expect(separated(prop.position, prop.radius, all.slice(0, i), landmarks)).toBe(true)
          const floor = physics.raycast([x, y + .4, z], [0, -1, 0], 1)
          expect(floor?.normal[1]).toBeGreaterThanOrEqual(.9)
          expect(floor?.point[1]).toBeCloseTo(y, 3)
        }
      }
      for (const { position, lookAt } of landmarks) {
        const yaw = Math.atan2(position[0] - lookAt[0], position[2] - lookAt[2])
        const bots = layout.bots(5, { position, yaw, pitch: 0, grounded: true, speed: 0, emote: 'none', morphedPropId: null })
        expect(bots).toHaveLength(5)
        verify([...layout.decorations, ...bots])
      }
    }
    console.info('Verified campus collision meshes', surfaces.length, 'triangles', triangles)
  } finally {
    loader.dispose()
    physics.dispose()
    world.free()
  }
}, 30000)
