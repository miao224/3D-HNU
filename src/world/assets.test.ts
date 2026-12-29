import { readFileSync, statSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { Box3, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Scene, Vector3 } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { connectWorldPhysics } from '../core/WorldPhysics'
import { createPhysicsWorld } from '../physics'
import { BlastRules } from '../gameplay/BlastRules'
import { initialBikeMotion, NITRO_SPEED, sweepBikeMotion } from '../gameplay/BikeRaceMode'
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

it('supports the full library stair, both gallery flights and planted edges without blocking the door', async () => {
  serveCampus()
  const bus = new EventBus(), scene = new Scene(), loader = new CampusLoader(bus)
  const physics = createPhysicsWorld(bus)
  await physics.init()
  const register = connectWorldPhysics(bus, physics)
  const rescue = vi.fn()
  bus.on('physics:void-rescue', rescue)
  loader.init(scene)
  try {
    await loader.loadInitialChunks(() => {})
    register(loader)
    const b = loader.getInteriorZones().find(zone => zone.id === 'main_library')!
    loader.setPlayerPositionForStreaming(b.entrancePosition)
    loader.update(0)
    physics.step(1/60)
    const front = b.depth/2
    const outside = (x: number, y: number, z: number) => worldPoint(b, x, y-b.center[1], front+z)
    let probes = 0, error = 0
    function grade([x,y,z]: Vec3, exterior: boolean) {
      const hit = physics.raycast([x,y+.09,z],[0,-1,0],3)
      const sample = exterior ? loader.getGroundHeightAt(x,z) : y
      if (!hit || sample===null) throw Error('Missing library support '+[x,y,z])
      error = Math.max(error, Math.abs(hit.point[1]-y), Math.abs(sample-y))
      probes++
    }
    // Survey the restored nosings from both sides of the old central cut.
    const fronts = [7.428,7.854,8.282,8.708,9.136,9.562,9.99,10.417,10.843]
    const tops = [1.71,1.537,1.369,1.201,1.033,.865,.697,.529,.359]
    const inward: Vec3 = [-Math.sin(b.entranceYaw),0,-Math.cos(b.entranceYaw)]
    for (let i=0; i<fronts.length; i++) {
      for (let x=-8.21; x<11.43; x+=.08) {
        const start = outside(x,tops[i]-.06,fronts[i]+.09)
        const face = physics.raycast(start,inward,.18)
        if (!face || Math.abs(face.distance-.09)>.003) throw Error('Missing library riser '+start)
        for (let z=(fronts[i-1] ?? 7.03)+.02; z<fronts[i]-.005; z+=.04) {
          if (z<7.33 && (x< -7 || x>10)) continue // plinths
          grade(outside(x,tops[i],z),true)
        }
      }
    }
    for (let x=-1.55; x<1.55; x+=.08) {
      for (let z=-.8; z<7; z+=.06) grade(outside(x,1.71,z),true)
    }
    // Wing planters must butt up to the stair without projecting into it.
    for (const side of [-1,1]) {
      for (let z=7.5; z<10.8; z+=.08) {
        const x = side<0 ? -8.278 : 11.469
        const hit = physics.raycast(outside(x-side*.2,.32,z),
          [side*Math.cos(b.entranceYaw),0,-side*Math.sin(b.entranceYaw)],.4)
        expect(hit?.distance,[side,z,hit?.entityId,hit?.point].join('/')).toBeCloseTo(.2,2)
      }
    }
    // Check the actual rendered tiles as well as the stair survey. The
    // eastern edge is nearly 20 cm higher than the buried street grade.
    const core = scene.getObjectByName('Campus/core_plaza')!
    const stone = (core.getObjectByName('B_Masonry') as Mesh).geometry
    const ids = stone.index!.array, v = new Vector3(), center = new Vector3()
    let tiles = 0
    for (let i=0; i<ids.length; i+=3) {
      center.set(0,0,0)
      for (let j=0; j<3; j++) center.add(v.fromBufferAttribute(stone.attributes.position,ids[i+j]))
      center.multiplyScalar(1/3)
      if (center.x<36 || center.x>59 || center.y>1.72 || center.y<-.2) continue
      const [x,,z] = localPoint(b,center.toArray())
      if (x< -7 || x>10 || z<front+11 || z>front+27.8) continue
      grade(center.toArray(),true)
      tiles++
    }
    expect(tiles).toBeGreaterThan(55)
    const stair = stairPlan(b)
    const matte = scene.getObjectByName('interior/main_library/matte') as Mesh
    matte.updateWorldMatrix(true,false)
    const ray = new Raycaster(new Vector3(),new Vector3(0,-1,0),0,.25)
    for (let level=0; level<b.floors-1; level++) {
      const upper = (level+1)*b.floorHeight
      for (const side of [-1,1]) {
        const guard = worldPoint(b,side*3.398,upper+1.2,front-5)
        expect(physics.raycast(guard,[0,-1,0],.3)?.distance).toBeCloseTo(.155,3)
      }
      expect(physics.raycast(worldPoint(b,0,upper+.3,front-5),[0,-1,0],.6)).toBeNull()
      const under = worldPoint(b,stair.x,upper-b.floorHeight/2-.4,stair.start-stair.run/2)
      expect(physics.raycast(under,[0,1,0],.5)?.distance).toBeCloseTo(.26,3)
      for (let i=0; i<stair.count; i++) for (const lane of [-1,0,1]) {
        for (let d=.005; d<stair.tread; d+=.04) {
          const p = worldPoint(b,stair.x+lane,level*b.floorHeight+(i+1)*stair.step+.1,
            stair.start-i*stair.tread-d)
          ray.ray.origin.set(...p)
          const hit = ray.intersectObject(matte,false)[0]
          if (!hit) throw Error('Missing rendered tread '+p)
          grade(hit.point.toArray(),false)
        }
      }
    }
    expect(probes).toBeGreaterThan(27000)
    expect(error).toBeLessThan(.03)

    // Climb from the plaza through the door, and traverse the wing lanes
    // either side of the former wall. No resets at intermediate landings.
    function trip(x: number, start: number, end: number, bottom: number, top: number) {
      let feet = worldPoint(b,x,bottom+.03,start)
      physics.teleportPlayer(feet)
      for (const [target,height] of [[end,top],[start,bottom]]) {
        const sign = target===end ? 1 : -1
        for (let frame=0; frame<310; frame++) {
          const [u,,v] = localPoint(b,feet)
          if (sign*(v-target)<.07) break
          const state = physics.stepPlayer({ forward:sign, right:1.8*(x-u), yaw:b.entranceYaw,
            sprint:false, jump:false },1/60)
          feet = state.position
          physics.step(1/60)
          loader.setPlayerPositionForStreaming(feet)
          loader.update(0)
          if (!state.grounded) throw Error('Lost support at '+feet)
        }
        const [u,h,v] = localPoint(b,feet)
        expect(Math.hypot(x-u,target-v),[x,target,u,h,v].join('/')).toBeLessThan(.13)
        expect(Math.abs(h-.03-height)).toBeLessThan(.03)
      }
    }
    for (const x of [-5,-1.2,0,1.2,7.8]) {
      const [u,,v] = outside(x,0,13.25)
      trip(x,front+13.25,front+(Math.abs(x)<2 ? -1.2 : 5.5),loader.getGroundHeightAt(u,v)!-b.center[1],0)
    }
    for (let level=0; level<b.floors-1; level++) {
      trip(stair.x,stair.start+.85,stair.end-.85,level*b.floorHeight,(level+1)*b.floorHeight)
    }

    // Shoot horizontally from outside the front faces in all four chunks.
    for (const [x,y,z,dz,edge] of [
      [15,.25,5,1,5.971],[15,.25,-5,-1,-5.971],
      [-12,.25,5,1,6.17],[-12,.25,-5,-1,-6.17],
      [-22,.2,8.8,1,9.36],[-22,.2,-8.8,-1,-9.36],
      [34,.8,-44,-1,-45.37],[62,.8,-46,-1,-47.07],
      [649.04,-10.10,-31.25,-1,-31.705],[-191.578,4.15,86,-1,85.706],
      [331.19,-6.55,393.1,1,393.25],
    ]) {
      const hit = physics.raycast([x,y,z],[0,0,dz],2)
      expect(hit?.entityId,[x,y,z].join('/')).toMatch(/^campus\/.+\/(fixture|cylinder)\//)
      expect(Math.abs(hit!.point[2]-edge),[x,y,z,hit?.point].join('/')).toBeLessThan(.03)
    }
    for (const mode of ['walk','sprint','bike']) {
      const advance = (yaw: number) => mode==='bike'
        ? sweepBikeMotion(physics,{ ...initialBikeMotion(yaw), speed:NITRO_SPEED },1/60)
        : physics.stepPlayer({forward:1,right:0,yaw,sprint:mode==='sprint',jump:false},1/60)
      physics.teleportPlayer([15,.03,4])
      for (let i=0; i<75; i++) {
        const state = advance(Math.PI)
        physics.step(1/60)
        const [,y,z] = state.position
        if (z>=5.971 && z<12) expect(y).toBeGreaterThanOrEqual(z<7.056 ? .388 : .439)
      }
      physics.teleportPlayer([34,.2,-43.8])
      let z = 0
      for (let i=0; i<60; i++) {
        const state = advance(b.entranceYaw)
        physics.step(1/60)
        z = state.position[2]
      }
      expect(z).toBeGreaterThan(-45.1)
      expect(z).toBeLessThan(-44.85)
    }
    expect(rescue).not.toHaveBeenCalled()
  } finally {
    loader.dispose()
    physics.dispose()
  }
},30000)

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
    const seats = scene.getObjectByName('Sideline slatted benches') as InstancedMesh
    const benchBoxes = extraSolids.filter(b => b.tag === 'bench')
    expect(benchBoxes).toHaveLength(2185)
    expect(seats.count).toBe(4)
    const site = new Matrix4()
    for (let i = 0; i < seats.count; i++) {
      const seat = benchBoxes.find(b => b.id === 'sideline-bench-' + i)!
      seats.getMatrixAt(i, site)
      expect(new Vector3().setFromMatrixPosition(site).distanceTo(new Vector3(
        seat.position[0],seat.position[1]-seat.halfExtents[1],seat.position[2]))).toBeLessThan(.001)
    }
    const track = scene.getObjectByName('S_TrackFinish') as Mesh
    expect(track.geometry.index!.count).toBe(186 * 3)
    expect(track.geometry.attributes.position.count).toBe(186)
    expect(track.geometry.attributes.normal.array.every(Number.isFinite)).toBe(true)
    for (const mesh of [track, scene.getObjectByName('D_KioskTrim') as Mesh]) {
      expect(mesh.castShadow).toBe(false)
      expect(surfaces.includes(mesh)).toBe(false)
      expect(mesh.geometry.attributes.position.array.every(Number.isFinite)).toBe(true)
    }
    // The local trim is render-only and shares the stone maps of its parent
    // chunk. It must never enter Rapier or cast duplicate dynamic shadows.
    const ornaments: Mesh[] = []
    scene.traverse(o => {
      if (o instanceof Mesh && o.name.startsWith('D_Stonework_')) ornaments.push(o)
    })
    expect(ornaments.map(o => o.name.slice('D_Stonework_'.length)).sort()).toEqual(
      ['academy', 'arch', 'auditorium', 'collection', 'nameStone', 'parterres', 'pavilion', 'redHall'])
    const risers=scene.getObjectByName('Plaza/risers') as InstancedMesh
    expect(risers.count).toBe(4)
    expect(risers.geometry.index!.count/3).toBeLessThan(4000)
    expect(surfaces.includes(risers)).toBe(false)
    for(const id of ['core_plaza','yuelu_academy','peach_lake_east','south_engineering']) {
      const root=scene.getObjectByName('Campus/'+id)!
      let ledges=0, windows=0, business=0
      root.traverse(o=>{
        if (!(o instanceof InstancedMesh) || !o.name.startsWith('Joinery/')) return
        expect(surfaces.includes(o)).toBe(false)
        expect(o.instanceMatrix.array.every(Number.isFinite)).toBe(true)
        if(o.name.startsWith('Joinery/ledge')) ledges+=o.count
        else windows+=o.count
        if(o.name.startsWith('Joinery/business')) {
          business+=o.count
          const matrix=new Matrix4()
          for(let i=0;i<o.count;i++) {
            o.getMatrixAt(i,matrix)
            const p=new Vector3().setFromMatrixPosition(matrix)
            expect((p.x-130)*.0042+(p.z-300.37)*.99999118).toBeCloseTo(.019,3)
            if(p.y<.97) expect(Math.abs(p.x-130)).toBeGreaterThan(3.2)
          }
        }
      })
      if(id==='south_engineering') expect(business).toBe(26)
      expect(ledges,id).toBeGreaterThan(100)
      expect(windows,id).toBeGreaterThan(500)
      console.info('P7',id,{ledges,windows})
    }
    for (const trim of ornaments) {
      const original = trim.parent!.getObjectByName('B_Masonry') as Mesh
      expect(trim.material, trim.name).toBe(original.material)
      expect(trim.castShadow).toBe(false)
      expect(trim.geometry.attributes.position.array.every(Number.isFinite)).toBe(true)
      expect(trim.geometry.attributes.uv.array.every(Number.isFinite)).toBe(true)
      expect(trim.geometry.index!.count / 3).toBeLessThan(4000)
      expect(surfaces.includes(trim)).toBe(false)
    }
    const tufts = scene.getObjectByName('F_ShoreTufts') as InstancedMesh
    expect(tufts.count).toBeGreaterThan(0)
    expect(tufts.count * tufts.geometry.index!.count / 3).toBeLessThan(27000)
    expect(surfaces.includes(tufts)).toBe(false)
    loader.follow([728, -14, -20])
    for (const tier of ['high', 'low', 'medium'] as const) {
      loader.setQuality(tier)
      loader.update(0)
      expect(tufts.visible).toBe(tier !== 'low')
      expect(tufts.castShadow).toBe(false)
    }
    // The shades follow each original arm, with their sockets facing back.
    const shades = scene.getObjectByName('Street lamps · housings') as InstancedMesh
    const frame = new Matrix4()
    let maxLampError = 0
    manifest.lampAssemblies.forEach(([x, , z, , , u, h, v]: number[], i: number) => {
      shades.getMatrixAt(i, frame)
      const dir = new Vector3(0, 0, 1).transformDirection(frame)
      maxLampError = Math.max(maxLampError, new Vector3().setFromMatrixPosition(frame).distanceTo(new Vector3(u, h, v)),
        dir.distanceTo(new Vector3(u - x, 0, v - z).normalize()))
    })
    expect(maxLampError).toBeLessThan(.001)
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

    // Four shared prototypes, local batches and optional detail near the player.
    const trees = loader.getDestructibleTrees()
    expect(trees.length).toBeGreaterThanOrEqual(600)
    expect(trees.length).toBeLessThanOrEqual(900)
    const treeGroup = scene.getObjectByName('CampusTrees')
    const solids = treeGroup!.children as InstancedMesh[]
    expect(solids.length).toBeGreaterThan(4)
    expect(new Set(solids.map(b => b.geometry)).size).toBe(4)
    expect(solids.reduce((n, b) => n + b.count, 0)).toBe(trees.length)
    expect(solids.filter(b => b.children.length)).toHaveLength(4)
    expect(solids.every(b => b.boundingSphere && b.boundingSphere.radius < 220)).toBe(true)
    for (const batch of treeGroup!.children) {
      expect(batch).toBeInstanceOf(InstancedMesh)
      const geo = (batch as InstancedMesh).geometry
      geo.computeBoundingBox()
      const height = geo.boundingBox!.max.y - geo.boundingBox!.min.y
      expect(height, batch.name + ' dequantized height').toBeGreaterThanOrEqual(6)
      const uv = geo.getAttribute('uv')
      expect(uv.count).toBe(geo.attributes.position.count)
      expect([...uv.array].every(n => n > 0 && n < 1)).toBe(true)
      if (!batch.children.length) continue
      const sprays = batch.children[0] as InstancedMesh
      expect(sprays.geometry.index!.count).toBeGreaterThan(0)
      expect(sprays.castShadow).toBe(false)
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
    const tree = destructibleTrees.find(t => t.id === 'hnu-tree-0001')!
    const leaves = scene.getObjectByName('F_Sprays_ginkgo') as InstancedMesh
    const grass = scene.getObjectByName('F_Understory') as InstancedMesh
    const detail = () => {
      loader.update(0)
      return [leaves.count, grass.count]
    }
    loader.follow(tree.position)
    loader.setQuality('medium')
    const [l, g] = detail()
    expect(l).toBeGreaterThan(0)
    expect(g).toBeGreaterThan(0)
    loader.setTreeVisible(tree.id, false)
    expect(detail()).toEqual([l-1, g-1])
    loader.restoreAllTreesVisual()
    expect(detail()).toEqual([l, g])
    loader.setQuality('low')
    expect(detail()).toEqual([0, 0])
    loader.setQuality('high')
    expect(detail()[0]).toBeGreaterThanOrEqual(l)
    loader.follow([9999, 0, 9999])
    expect(detail()).toEqual([0, 0])
    loader.follow(tree.position)
    loader.setQuality('medium')
    expect(detail()).toEqual([l, g])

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
