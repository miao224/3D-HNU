import { readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { Matrix4, Scene } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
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
    }
    for (const { id, position: [x, y, z], size } of loader.getDestructibles()) {
      const foot = y - size[1] / 2
      expect(foot - ground(x, foot, z), id).toBeLessThan(.32)
      const box = new RAPIER.Cuboid(size[0] / 2, size[1] / 2 - .065, size[2] / 2)
      expect(world.intersectionWithShape({ x, y, z }, rotation, box), id).toBeNull()
    }
    console.info('Verified campus collision meshes', surfaces.length, 'triangles', triangles)
  } finally {
    loader.dispose()
    world.free()
  }
}, 30000)
