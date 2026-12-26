import { readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { Matrix4, Scene } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { connectWorldPhysics } from '../core/WorldPhysics'
import { createPhysicsWorld } from '../physics'
import { BlastRules } from '../gameplay/BlastRules'
import { PropLayout, separated } from '../gameplay/PropLayout'
import { CampusLoader } from './CampusLoader'
import { localPoint, stairPlan, worldPoint, type Building } from './InteriorCatalog'
import type { Vec3 } from '../types/world'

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
  const registerCampus = connectWorldPhysics(bus, physics)
  const error = vi.fn()
  bus.on('app:error', error)
  const loader = new CampusLoader(bus)
  const scene = new Scene()
  loader.init(scene)
  try {
    await loader.loadInitialChunks(() => {})
    expect(error).not.toHaveBeenCalled()
    expect(imageSizes.length).toBeGreaterThan(0)
    expect(Math.min(...imageSizes)).toBeGreaterThan(0)
    const surfaces = loader.getColliderMeshes()
    registerCampus(loader)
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
    const targets = loader.getDestructibles()
    const rules = new BlastRules(loader.getLandmarks(), targets)
    for (const mesh of surfaces) rules.protectMesh(mesh)
    for (const target of targets) {
      const { id, position: [x, y, z], size } = target
      expect(rules.allowed(target), id).toBe(true)
      const foot = y - size[1] / 2
      // The manifest seats a box on the highest of nine samples across its
      // footprint. Preserve the full 32 cm slope limit even on uneven streets.
      const samples = [-.5, 0, .5].flatMap(dx => [-.5, 0, .5].map(dz =>
        ground(x + dx * size[0], foot, z + dz * size[2])))
      expect(foot, id).toBeCloseTo(Math.max(...samples), 3)
      expect(foot - Math.min(...samples), id).toBeLessThan(.32)
      expect(loader.getInteriorAt([x, y, z]), id).toBeNull()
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
    expect(triangles).toBeGreaterThan(10000)
    const trees = loader.getDestructibleTrees()
    expect(trees).toHaveLength(28)
    for (const { id, position, canopyRadius, height } of trees) {
      const [x, y, z] = position
      expect(rules.zone(position, height + canopyRadius * 1.4), id).toBeUndefined()
      expect(ground(x, y, z), id).toBeCloseTo(y, 3)
      expect(loader.getInteriorAt([x, y + height / 2, z]), id).toBeNull()
    }
    const zones = loader.getInteriorZones()
    const manifest = JSON.parse(readFileSync('public/assets/campus/manifest.json', 'utf8'))
    expect(zones).toHaveLength(28)
    expect(zones).toMatchObject(manifest.interiors)
    loader.setQuality('low')
    const walk = (b: Building, from: Vec3, endZ: number) => {
      physics.teleportPlayer(from)
      const input = { forward: 0, right: 0, yaw: b.entranceYaw, jump: false, sprint: false }
      let feet = from
      for (let frame = 0; frame < 195; frame++) {
        if (frame === 15) input.forward = 1
        feet = physics.stepPlayer(input, 1 / 60).position
        physics.step(1 / 60)
        if (localPoint(b, feet)[2] <= endZ) break
      }
      expect(localPoint(b, feet)[2], b.id).toBeLessThanOrEqual(endZ)
      return feet
    }
    // Include the smallest touch-device streaming budget. Each transition
    // unloads previous bodies and activates the new interior before the walk.
    for (const b of zones) {
      loader.setPlayerPositionForStreaming(b.entrancePosition)
      loader.update(0)
      expect(scene.getObjectByName('furniture/' + b.id)?.children.length, b.id).toBeGreaterThan(0)
      const from = worldPoint(b, b.offset, 0, b.depth / 2 + b.approach.run + 1.5)
      const hit = physics.raycast([from[0], from[1] + .5, from[2]], [0, -1, 0], 5)
      expect(hit, b.id).toBeTruthy()
      from[1] = hit!.point[1] + .03
      const inside = walk(b, from, b.depth / 2 - 2)
      expect(loader.getInteriorAt(inside)?.id, b.id).toBe(b.id)
      expect(inside[1], b.id).toBeCloseTo(b.center[1] + .03, 2)
      const stair = stairPlan(b)
      for (let level = 1; level < b.floors; level++) {
        const bottom = worldPoint(b, stair.x, (level - 1) * b.floorHeight + .03, stair.start + .8)
        const top = walk(b, bottom, stair.end - .8)
        expect(top[1], b.id + ' floor ' + (level + 1)).toBeCloseTo(b.center[1] + level * b.floorHeight + .03, 2)
      }
    }
    loader.setPlayerPositionForStreaming([1000, 0, 0])
    loader.update(0)
    expect(loader.getExtraSolidColliders().some(box => box.tag?.startsWith('interior-'))).toBe(false)
    expect(scene.getObjectByName('Enterable interiors')?.children).toHaveLength(0)
  } finally {
    loader.dispose()
    physics.dispose()
    world.free()
  }
}, 30000)
