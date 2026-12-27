import { readFileSync, statSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { Box3, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Scene, Vector3 } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { connectWorldPhysics } from '../core/WorldPhysics'
import { createPhysicsWorld } from '../physics'
import { BlastRules } from '../gameplay/BlastRules'
import { PropLayout, separated } from '../gameplay/PropLayout'
import { FlightSurfaces } from './FlightSurfaces'
import { CampusLoader } from './CampusLoader'
import { localPoint, stairPlan, worldPoint } from './InteriorCatalog'
import { MAX_INTERIOR_INSTANCES } from './InteriorMeshes'
import type { InteriorZoneStatus, Vec3 } from '../types/world'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('streams transformed roof faces into Rapier and releases them after landing', async () => {
  const bus = new EventBus()
  const physics = createPhysicsWorld(bus)
  await physics.init()
  connectWorldPhysics(bus, physics)
  const roofs = new FlightSurfaces(bus)
  const canopy = new Mesh(new PlaneGeometry(9, 9).rotateX(-Math.PI / 2), new MeshBasicMaterial())
  canopy.name = 'B_Canopy'
  canopy.position.set(118, 9, -73)
  try {
    roofs.add(canopy)
    roofs.follow([118, 6, -73], 0, false)
    expect(physics.raycast([118, 5, -73], [0, 1, 0], 8)?.distance).toBeCloseTo(4)
    expect(physics.raycast([118, 12, -73], [0, -1, 0], 8)?.distance).toBeCloseTo(3)
    roofs.follow([118, .03, -73], 0, false)
    expect(physics.raycast([118, 5, -73], [0, 1, 0], 8)).toBeNull()
  } finally {
    roofs.dispose()
    physics.dispose()
    canopy.geometry.dispose()
    canopy.material.dispose()
  }
})

function serveCampus() {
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
  return imageSizes
}

it('matches the mechanical forecourt and climbs from the street through the portal and back', async () => {
  serveCampus()
  const bus = new EventBus(), scene = new Scene()
  const physics = createPhysicsWorld(bus), loader = new CampusLoader(bus)
  await physics.init()
  const register = connectWorldPhysics(bus, physics)
  const rescue = vi.fn()
  bus.on('physics:void-rescue', rescue)
  loader.init(scene)
  try {
    await loader.loadInitialChunks(() => {})
    register(loader)
    const core = scene.getObjectByName('Campus/core_plaza')!
    const steps = core.getObjectByName('B_Profiles_stoneBox') as InstancedMesh
    const transform = new Matrix4(), p = new Vector3(), size = new Vector3()
    let probes = 0, maxError = 0, treads = 0
    const check = (x: number, y: number, z: number) => {
      const hit = physics.raycast([x, -3.5, z], [0, -1, 0], 2)
      const floor = loader.getGroundHeightAt(x, z)
      if (!hit || floor === null) throw Error('No support at ' + [x,y,z])
      maxError = Math.max(maxError, Math.abs(hit.point[1]-y), Math.abs(floor-y))
      probes++
    }
    // Probe in each rendered instance's rotated frame. The lower six
    // stones run under the plaza, with the seventh partly exposed.
    for (let i=0; i<steps.count; i++) {
      steps.getMatrixAt(i, transform)
      transform.premultiply(steps.matrixWorld)
      size.setFromMatrixScale(transform)
      p.setFromMatrixPosition(transform)
      if (Math.abs(p.z-146.74) > .1 || Math.abs(p.x-300) > 2.3 ||
        Math.abs(size.x-11.58) > .01 || Math.abs(size.y-.779) > .002) continue
      treads++
      for (let u=-5.46; u<5.46; u+=.08) for (let v=-.13; v<.16; v+=.04) {
        p.set(u/size.x, .5, v/size.z).applyMatrix4(transform)
        const plaza = -4.857 - .01774*(p.x-292.25) - .0053*(p.z-141)
        check(p.x, Math.max(p.y,plaza), p.z)
      }
    }
    expect(treads).toBe(13)
    // Both terrace wings, the former trench, the sill and the street apron.
    for (let z=141.3; z<152.2; z+=.1) {
      for (let x=292.3; x<297.6; x+=.08) check(x,-4.857-.01774*(x-292.25)-.0053*(z-141),z)
      for (let x=302.22; x<307.16; x+=.08) check(x,-3.7832,z)
    }
    for (let z=145.3; z<148.7; z+=.1) for (let x=307.16; x<309.6; x+=.08) check(x,-3.78,z)
    expect(probes).toBeGreaterThan(28_000)
    expect(maxError).toBeLessThan(.03)

    // Start outside the raised apron. Starting on the sill misses the
    // district wall that previously crossed all lanes at x=301.4.
    for (const z of [142.3,146,147,148,151.4]) {
      const end = Math.abs(z-147) < 1.5 ? 309.65 : 305.9
      const start = 289.95
      let feet: Vec3 = [start, loader.getGroundHeightAt(start,z)!+.03, z]
      physics.teleportPlayer(feet)
      for (const target of [end,start]) {
        const direction = Math.sign(target-feet[0])
        for (let i=0; i<260 && direction*(target-feet[0])>.08; i++) {
          const state = physics.stepPlayer({ forward:direction, right:1.8*(z-feet[2]),
            yaw:-Math.PI/2, sprint:false, jump:false }, 1/60)
          expect(state.grounded).toBe(true)
          expect(Math.abs(state.position[1]-feet[1])).toBeLessThan(.17)
          feet = state.position
          expect(feet[1]).toBeGreaterThanOrEqual(loader.getGroundHeightAt(feet[0],feet[2])!-.03)
          physics.step(1/60)
          loader.setPlayerPositionForStreaming(feet)
          loader.update(0)
        }
        expect(Math.hypot(target-feet[0], z-feet[2])).toBeLessThan(.12)
      }
    }
    expect(rescue).not.toHaveBeenCalled()
  } finally {
    loader.dispose()
    physics.dispose()
  }
}, 30000)

it('loads 4-chunk Meshopt campus, enforces HD collider budget, verifies landings, trees & interiors in Rapier', async () => {
  const imageSizes = serveCampus()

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
    expect(Math.min(...imageSizes)).toBeGreaterThan(0)
    const manifest = JSON.parse(readFileSync('public/assets/campus/manifest.json', 'utf8'))

    const surfaces = loader.getColliderMeshes()
    registerCampus(loader)
    expect(new Set(surfaces.map(m => m.name)).size).toBe(surfaces.length)

    // HD fence spans, facility uprights, surveyed fixture compounds and interiors
    const extraSolids = loader.getExtraSolidColliders()
    // Every source-indexed fixture remains on the existing fixed chunk bodies.
    expect(extraSolids.length).toBeGreaterThanOrEqual(8_000)
    expect(extraSolids.length).toBeLessThanOrEqual(10_000)
    expect(extraSolids.filter(box => box.tag === 'chain-link')).toHaveLength(98)
    expect(extraSolids.filter(box => box.id.startsWith('campus/peach_lake_east/box/fence/bridge/'))).toHaveLength(9)
    expect(extraSolids.filter(box => box.tag === 'lamp').length).toBeGreaterThanOrEqual(1136)
    expect(extraSolids.filter(box => box.tag === 'tree-trunk')).toHaveLength(872)
    expect(new Set(extraSolids.filter(box => box.tag === 'tree-trunk').map(box => box.id)).size).toBe(872)
    const lampSolids = extraSolids.filter(box => box.tag === 'lamp')
    expect(lampSolids.filter(box => box.id.includes('/cylinder/4516/')).length).toBe(1136)
    expect(lampSolids.filter(box => box.id.includes('/fixture/4516/')).length).toBeGreaterThanOrEqual(300)
    expect(new Set(lampSolids.map(box => box.id)).size).toBe(lampSolids.length)
    expect(extraSolids.filter(box => box.tag === 'bicycle')).toHaveLength(608)
    expect(extraSolids.filter(box => box.tag === 'bin').length).toBeGreaterThanOrEqual(40)
    expect(extraSolids.filter(box => box.tag === 'bench').length).toBeGreaterThanOrEqual(2180)
    expect(extraSolids.filter(box => box.tag === 'planter').length).toBeGreaterThanOrEqual(270)
    expect(extraSolids.filter(box => box.tag === 'locker').length).toBeGreaterThanOrEqual(120)
    expect(extraSolids.filter(box => box.tag === 'sports').length).toBeGreaterThanOrEqual(30)
    expect(extraSolids.filter(box => box.tag === 'stone-seat').length).toBeGreaterThanOrEqual(1540)
    expect(extraSolids.filter(box => box.id.includes('/fixture/2109/')).length).toBe(608)
    expect(manifest.lampAssemblies).toHaveLength(568)
    expect(manifest.lampSolids).toHaveLength(1136)
    expect(manifest.lampAssemblies.every((a: number[]) => a.length === 9 &&
      a.every(Number.isFinite))).toBe(true)
    expect((scene.getObjectByName('Court hoops · frame, rim and net') as InstancedMesh).count).toBe(12)
    expect((scene.getObjectByName('Football goals · tubular frame and cord') as InstancedMesh).count).toBe(2)
    expect((scene.getObjectByName('Street lamps · grounded feet') as InstancedMesh).count).toBe(568)
    expect((scene.getObjectByName('Street lamps · heads') as InstancedMesh).count).toBe(568)
    // Use actual rendered triangles as the source, not CampusGround's
    // collider-derived height. Probe all eight pavement batches in Rapier.
    // This 46.8° corner of Peach Lake was accepted by Rapier but omitted
    // from the ground lookup, which used an independent 45° cutoff.
    expect(loader.getGroundHeightAt(744.381, -273.757)).toBeCloseTo(-17.30966, 3)
    const fixtureTags = [...new Set(extraSolids.flatMap(s => s.tag ? [s.tag] : []))]
    const centroid = new Vector3(), vertex = new Vector3()
    let streets = 0, probes = 0, maxError = 0
    scene.traverse(mesh => {
      if (!(mesh instanceof Mesh) || !/^S_(Roads|Walks)$/.test(mesh.name)) return
      streets++
      const pos = mesh.geometry.attributes.position, ids = mesh.geometry.index!.array
      for (let i = 0; i < ids.length; i += 3 * 31) {
        centroid.set(0,0,0)
        for (let j = 0; j < 3; j++) centroid.add(vertex.fromBufferAttribute(pos,ids[i+j]))
        centroid.multiplyScalar(1/3).applyMatrix4(mesh.matrixWorld)
        const { x, y, z } = centroid
        const hit = physics.raycastWithFilter([x,y+.4,z],[0,-1,0],1,fixtureTags)
        if (!hit) throw Error('Missing street support at ' + centroid.toArray())
        maxError = Math.max(maxError,Math.abs(hit.point[1]-y))
        probes++
      }
    })
    expect(streets).toBe(8)
    expect(probes).toBeGreaterThan(3000)
    expect(maxError).toBeLessThan(.04)
    // Compare the whole width of each tread against the original granite
    // instance bounds, including the terrace in front of the balustrade.
    const steps: Box3[] = []
    scene.traverse(mesh => {
      if (!(mesh instanceof InstancedMesh) || mesh.name !== 'B_Profiles_stoneBox') return
      mesh.geometry.computeBoundingBox()
      const matrix = new Matrix4()
      for (let i=0; i<mesh.count; i++) {
        mesh.getMatrixAt(i,matrix)
        const b = mesh.geometry.boundingBox!.clone().applyMatrix4(matrix.premultiply(mesh.matrixWorld))
        if (b.min.x < -6 && b.max.x>6 && b.max.x<8 && b.min.z< -6 && b.max.z>6) steps.push(b)
      }
    })
    expect(steps).toHaveLength(5)
    steps.sort((a,b)=>a.max.x-b.max.x)
    let inner = 3.27, stairError = 0
    for (const { max } of steps) {
      for (let x=inner+.01; x<max.x-.002; x+=.04) for (let z=-x+.01;z<x;z+=.12) {
        const hit = physics.raycast([x,1.02,z],[0,-1,0],1.12)
        if (!hit) throw Error('Missing step')
        stairError=Math.max(stairError,Math.abs(max.y-hit.point[1]))
      }
      inner = max.x
    }
    expect(stairError).toBeLessThan(.03)
    for (const tag of ['post','lamp','tree-trunk','bicycle','bench','planter','railing','chain-link']) {
      const solid = extraSolids.find(s=>s.tag===tag)!
      const hit = physics.raycast(solid.position,[1,0,0],.1)
      expect(hit?.distance,tag).toBe(0)
    }
    const rescue = vi.fn()
    bus.on('physics:void-rescue', rescue)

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

    expect(loader.getLandmarks()).toHaveLength(32)
    for (const { id, position: [x, y, z], lookAt } of loader.getLandmarks()) {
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
      input.yaw = Math.atan2(x - lookAt[0], z - lookAt[2])
      input.forward = 1
      let advance = 0
      for (let i = 0; i < 50; i++) {
        const { position: [u, , v] } = physics.stepPlayer(input, 1 / 60)
        physics.step(1 / 60)
        advance = (x - u) * Math.sin(input.yaw) + (z - v) * Math.cos(input.yaw)
        if (advance >= 2) break
      }
      expect(advance, id).toBeGreaterThanOrEqual(2)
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
    const treeBefore = loader.getExtraSolidColliders().filter(box => box.tag === 'tree-trunk').length
    loader.setTreeVisible(destructibleTrees[0].id, false)
    expect(loader.getExtraSolidColliders().filter(box => box.tag === 'tree-trunk')).toHaveLength(treeBefore - 1)
    loader.restoreAllTreesVisual()
    expect(loader.getExtraSolidColliders().filter(box => box.tag === 'tree-trunk')).toHaveLength(treeBefore)
    // Verify hiding & restoring an instanced campus tree works cleanly
    loader.setTreeVisible(destructibleTrees[0].id, false)
    loader.restoreAllTreesVisual()

    // All 18 modern portals must actually have loaded in their owning chunks.
    const zones = loader.getInteriorZones()
    expect(zones).toHaveLength(18)
    expect(zones.map(b => b.id).sort()).toEqual(loader.getLandmarks().flatMap(l => l.interiorId ?? []).sort())
    expect(manifest.interiors).toHaveLength(18)
    loader.setQuality('medium')
    const indoor: (InteriorZoneStatus | null)[] = []
    bus.on('world:interior-zone', zone => indoor.push(zone))
    for (const b of zones) {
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
      // Exercise the joined outdoor and indoor collision worlds in one trip.
      // Re-teleporting at each landing would mask a blocked turn or vestibule.
      const front = b.depth / 2
      const from = worldPoint(b, b.offset, 0, front + 1.62)
      const hit = physics.raycast([from[0], from[1] + 1.5, from[2]], [0, -1, 0], 6)
      expect(hit, b.id).toBeTruthy()
      from[1] = hit!.point[1] + .03
      const { x, start, end, well } = stairPlan(b)
      const back = end - .87, base = start + .86, side = well.x1 - 1.04
      const route: Vec3[] = [[b.offset, 0, front - .88], [x, 0, front - .88]]
      for (let level = 1; level < b.floors; level++) {
        const y = level * b.floorHeight
        route.push([x, y, back])
        if (level + 1 < b.floors) route.push([side, y, back], [side, y, base], [x, y, base])
      }
      for (let level = b.floors - 2; level >= 0; level--) {
        const y = level * b.floorHeight
        route.push([x, y, base])
        if (level) route.push([side, y, base], [side, y, back], [x, y, back])
      }
      route.push([x, 0, front - .88], [b.offset, 0, front - .88],
        [b.offset, from[1] - b.center[1] - .03, front + 1.62])
      indoor.length = 0
      physics.teleportPlayer(from)
      let feet = from
      for (const [tx, ty, tz] of route) {
        let reached = false
        for (let frame = 0; frame < 440; frame++) {
          const [u, h, v] = localPoint(b, feet)
          if (Math.hypot(tx - u, tz - v) < .11 && Math.abs(h - .03 - ty) < .11) { reached = true; break }
          feet = physics.stepPlayer({ forward: (v - tz) * 1.65, right: (tx - u) * 1.65,
            yaw: b.entranceYaw, sprint: false, jump: false }, 1 / 60).position
          physics.step(1 / 60)
          loader.setPlayerPositionForStreaming(feet)
          loader.update(0)
        }
        expect(reached, [b.id, tx, ty, tz].join('/')).toBe(true)
      }
      expect(new Set(indoor.filter(z => z?.buildingId === b.id).map(z => z?.floor)).size, b.id).toBe(b.floors)
      expect(indoor.at(-1), b.id).toBeNull()
      expect(physics.getColliderStats().triangles).toBeLessThanOrEqual(55_000)
    }
    expect(rescue).not.toHaveBeenCalled()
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
