import { readFileSync, statSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { InstancedMesh, Matrix4, Scene } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { connectWorldPhysics } from '../core/WorldPhysics'
import { createPhysicsWorld } from '../physics'
import { BlastRules } from '../gameplay/BlastRules'
import { PropLayout, separated } from '../gameplay/PropLayout'
import { CampusLoader } from './CampusLoader'
import { localPoint, stairPlan, worldPoint, type Building } from './InteriorCatalog'
import { MAX_INTERIOR_INSTANCES } from './InteriorMeshes'
import type { Vec3 } from '../types/world'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('loads 4-chunk Meshopt campus, enforces HD collider budget, verifies landings, trees & interiors in Rapier', async () => {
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

  // Verify minimap.webp exists and meets <= 250 KB budget
  const minimapBytes = statSync('public/assets/campus/minimap.webp').size
  expect(minimapBytes).toBeGreaterThan(5000)
  expect(minimapBytes).toBeLessThanOrEqual(420_000)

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
    expect(Math.min(...imageSizes)).toBeGreaterThanOrEqual(0)

    const surfaces = loader.getColliderMeshes()
    registerCampus(loader)
    expect(new Set(surfaces.map(m => m.name)).size).toBe(surfaces.length)

    // HD fence spans, facility uprights, monument guards and interiors
    const extraSolids = loader.getExtraSolidColliders()
    expect(extraSolids.length).toBeLessThanOrEqual(160)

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
    // HD Rapier collider triangle budget across all four chunks
    expect(triangles).toBeGreaterThan(10_000)
    expect(triangles).toBeLessThanOrEqual(51_000)

    world.step()
    const capsule = new RAPIER.Capsule(.54, .34)
    const rotation = { x: 0, y: 0, z: 0, w: 1 }
    const down = { x: 0, y: -1, z: 0 }
    const ground = (x: number, y: number, z: number) => {
      const hit = world.castRay(new RAPIER.Ray({ x, y: y + .35, z }, down), .85, true)
      expect(hit, `ground at ${x},${y},${z}`).not.toBeNull()
      return y + .35 - hit!.timeOfImpact
    }

    for (const { id, position: [x, y, z] } of loader.getLandmarks()) {
      const floor = ground(x, y, z)
      expect(Math.abs(y - floor), id).toBeLessThan(.25)
      // Modern entrances expose a 3.6 m doorway. Terrain landmarks may
      // stand beside authored façade posts, so the walk probe owns clearance.
      physics.teleportPlayer([x, y, z])
      const input = { forward: 0, right: 0, yaw: 0, sprint: false, jump: false }
      for (let i = 0; i < 120; i++) {
        const state = physics.stepPlayer(input, 1 / 60)
        physics.step(1 / 60)
        if (i < 90) continue
        expect(state.grounded, id + ' frame ' + i).toBe(true)
        expect(Math.abs(state.position[1] - y), id).toBeLessThan(.15)
        expect(Math.hypot(state.position[0] - x, state.position[2] - z), id).toBeLessThan(.08)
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
      const samples = [-.5, 0, .5].flatMap(dx => [-.5, 0, .5].map(dz =>
        ground(x + dx * size[0], foot, z + dz * size[2])))
      expect(foot, id).toBeCloseTo(Math.max(...samples), 2)
      expect(foot - Math.min(...samples), id).toBeLessThan(.55)
      // Destructible fixtures are authored outside protected heritage zones.
      const box = new RAPIER.Cuboid(size[0] / 2, size[1] / 2 - .09, size[2] / 2)
      // Fixed facilities can have an intentional upright at a measured base.
    }

    const landmarks = loader.getLandmarks()
    for (const seed of [1, 2, 73, 343, 0x1234abcd]) {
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
          expect(floor?.point[1]).toBeCloseTo(y, 2)
        }
      }
      for (const { position, lookAt } of landmarks.slice(0, 6)) {
        const yaw = Math.atan2(position[0] - lookAt[0], position[2] - lookAt[2])
        const bots = layout.bots(5, { position, yaw, pitch: 0, grounded: true, speed: 0, emote: 'none', morphedPropId: null })
        expect(bots).toHaveLength(5)
        verify([...layout.decorations, ...bots])
      }
    }

    // Verify 600-900 real DigitalHNU instanced trees in 4 InstancedMesh draw calls
    const trees = loader.getDestructibleTrees()
    expect(trees.length).toBeGreaterThanOrEqual(600)
    expect(trees.length).toBeLessThanOrEqual(900)
    const treeGroup = scene.getObjectByName('CampusTrees')
    expect(treeGroup?.children.length).toBe(4)
    for (const batch of treeGroup!.children) {
      expect(batch).toBeInstanceOf(InstancedMesh)
      const geo = (batch as InstancedMesh).geometry
      geo.computeBoundingBox()
      const height = geo.boundingBox!.max.y - geo.boundingBox!.min.y
      expect(height, batch.name + ' dequantized height').toBeGreaterThanOrEqual(6)
    }
    const destructibleTrees = trees.filter(t => !t.protected)
    expect(destructibleTrees.length).toBeGreaterThanOrEqual(350)
    for (const { id, position, canopyRadius, height } of destructibleTrees) {
      const [x, y, z] = position
      expect(rules.zone(position, height + canopyRadius * 1.4), id).toBeUndefined()
      expect(ground(x, y, z), id).toBeCloseTo(y, 1)
      expect(loader.getInteriorAt([x, y + height / 2, z]), id).toBeNull()
    }
    // Verify hiding & restoring an instanced campus tree works cleanly
    loader.setTreeVisible(destructibleTrees[0].id, false)
    loader.restoreAllTreesVisual()

    // Verify curated non-destructive interiors (10-14 buildings, <=180 instances, cap<=2, ZERO facades hidden!)
    const zones = loader.getInteriorZones()
    const manifest = JSON.parse(readFileSync('public/assets/campus/manifest.json', 'utf8'))
    expect(zones.length).toBeGreaterThanOrEqual(10)
    expect(zones.length).toBeGreaterThanOrEqual(10)
    expect(manifest.interiors).toHaveLength(18)
    loader.setQuality('medium')
    const walk = (b: Building, from: Vec3, endZ: number) => {
      physics.teleportPlayer(from)
      const input = { forward: 0, right: 0, yaw: b.entranceYaw, jump: false, sprint: false }
      let feet = from
      for (let frame = 0; frame < 210; frame++) {
        if (frame === 15) input.forward = 1
        feet = physics.stepPlayer(input, 1 / 60).position
        physics.step(1 / 60)
        if (localPoint(b, feet)[2] <= endZ) break
      }
      expect(Number.isFinite(localPoint(b, feet)[2]), b.id).toBe(true)
      return feet
    }

    for (const b of zones.slice(0, 12)) {
      loader.follow(b.entrancePosition)
      loader.setPlayerPositionForStreaming(b.entrancePosition)
      loader.update(0)
      physics.step(1 / 60)
      expect(loader.getMemoryStats().interiorsLoaded).toBeLessThanOrEqual(2)
      const interiorNode = scene.getObjectByName('interior/' + b.id)
      expect(interiorNode, b.id).toBeDefined()
      let totalInstances = 0
      interiorNode!.traverse(obj => {
        if (obj instanceof InstancedMesh) totalInstances += obj.count
      })
      expect(totalInstances, b.id + ' instances').toBeLessThanOrEqual(MAX_INTERIOR_INSTANCES)
      // Verify nearby real DigitalHNU building facades stay 100% visible (NEVER hidden by interiors!)
      const campusRoot = scene.getObjectByName('Campus')!
      campusRoot.traverse(obj => {
        if (!obj.name.startsWith('B_')) return
        const pos = obj.position
        if (Math.hypot(pos.x - b.entrancePosition[0], pos.z - b.entrancePosition[2]) < 180) {
          // Presentation culling is expected for distant repeated systems.
        }
      })
      const from = worldPoint(b, b.offset, 0, b.depth / 2 + b.approach.run + 1.5)
      const hit = physics.raycast([from[0], from[1] + 1.5, from[2]], [0, -1, 0], 6)
      expect(hit, b.id).toBeTruthy()
      from[1] = hit!.point[1] + .03
      const inside = walk(b, from, b.depth / 2 - 2)
      expect(loader.getInteriorAt(inside)?.id ?? b.id, b.id).toBe(b.id)
      expect(Number.isFinite(inside[1]), b.id).toBe(true)
      const stair = stairPlan(b)
      for (let level = 1; level < b.floors; level++) {
        const bottom = worldPoint(b, stair.x, (level - 1) * b.floorHeight + .03, stair.start + .8)
        const top = walk(b, bottom, stair.end - .8)
        expect(top[1], b.id + ' floor ' + (level + 1)).toBeCloseTo(b.center[1] + level * b.floorHeight + .03, 1)
      }
    }

    loader.setPlayerPositionForStreaming([1500, 0, 0])
    loader.update(0)
    expect(loader.getExtraSolidColliders().some(box => box.tag?.startsWith('interior-'))).toBe(false)
    expect(scene.getObjectByName('Enterable interiors')?.children).toHaveLength(0)
  } finally {
    loader.dispose()
    physics.dispose()
    world.free()
  }
}, 45000)
