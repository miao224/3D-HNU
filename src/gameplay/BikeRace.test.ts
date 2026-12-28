import { readFileSync } from 'node:fs'
import { DoubleSide, Group, InstancedMesh, Mesh, Raycaster, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { createPhysicsWorld } from '../physics'
import type { Vec3 } from '../types/world'
import { validRace } from '../network/Protocol'
import { bikeStatus, giveRoadItem, ramContact, strike, tickStatus, type Attack } from './BikeCombat'
import { canMarkSurfaceAt } from './BlastRules'
import {
  BIKE_ITEMS, BIKE_RAMPS, BIKE_BOOST_PADS, BIKE_CENTERLINE, BIKE_CHECKPOINTS, BIKE_COURSE_LENGTH,
  bikeCoursePoint, BikeRaceCourse, createCampusBikeRack,
} from './BikeRaceCourse'
import {
  BIKE_AI_NAMES, BIKE_BEST_KEY, BikeRaceMode, initialBikeMotion, NITRO_SPEED,
  PEDAL_SPEED, stepBikeMotion, sweepBikeMotion, type BikeEntrant,
} from './BikeRaceMode'
import { BIKE_COLORWAYS, SharedBikeMesh, WHEEL_RADIUS } from './SharedBikeMesh'

const manifest = JSON.parse(readFileSync('public/assets/campus/manifest.json', 'utf8'))
const players: BikeEntrant[] = [
  { id: 'a', name: '麓山', bikeColor: 'hello-blue' },
  { id: 'b', name: '湘江', bikeColor: 'qingju-teal' },
]
const sprint = { forward: 1, sprint: true }

/** Drive through the actual swept motor, aiming a few metres ahead. */
async function driveCircuit(meshes: Mesh[], probes: Vec3[]) {
  const physics = createPhysicsWorld(new EventBus())
  await physics.init()
  const race = new BikeRaceMode({ localId: 'a', aiCount: 0, random: () => 0, motorFor: () => physics })
  try {
    meshes.forEach((mesh, i) => physics.registerStaticTrimesh(mesh.name+'-'+i, mesh))
    const checkRoad = ([x,y,z]: Vec3) => {
      const hit = physics.raycast([x,y+.6,z],[0,-1,0],1.2)
      if (!hit || !/^S_(Roads|Walks)/.test(hit.entityId ?? '') || Math.abs(hit.point[1]-y) > .22)
        throw new Error('Missing Rapier road support at '+[x,y,z]+' hit '+JSON.stringify(hit))
    }
    for (const p of probes) checkRoad(p)
    for (const ramp of BIKE_RAMPS) for (let m=0;m<=28;m++) {
      for (const side of [-2.1,0,2.1]) checkRoad(bikeCoursePoint(ramp.distance+m,side).position)
    }
    const bots = new BikeRaceMode({localId:'a',random:()=>0})
    try {
      bots.start()
      bots.update(3)
      for (let i=0;i<5400 && bots.snapshot().phase==='racing';i++) {
        bots.update(1/30,sprint)
        for (const d of bots.snapshot().racers) if (d.ai) checkRoad(d.position)
      }
      expect(bots.snapshot().racers.filter(r=>r.ai && r.finishedMs && r.checkpointIndex===20)).toHaveLength(5)
    } finally { bots.dispose() }
    race.start()
    race.update(3)
    let jumps = 0, peak = 0, flying = false
    let index = 0
    for (let frame = 0; frame < 6000; frame++) {
      const r = race.snapshot().racers[0]
      if (r.finishedMs !== null) break
      const lift = race.getBike('a')!.root.position.y-r.position[1]
      if (r.status.air) {
        peak = Math.max(peak,lift)
        flying = true
      } else if (flying) {
        expect(peak).toBeCloseTo(3.5,1)
        expect(lift).toBeCloseTo(0)
        checkRoad(r.position)
        jumps++
        flying = false
        peak = 0
      }
      const [x,,z] = r.position
      const range = (i: number) => Math.hypot(BIKE_CENTERLINE[i][0]-x, BIKE_CENTERLINE[i][2]-z)
      while (index+1 < BIKE_CENTERLINE.length && range(index+1) < range(index)) index++
      if (range(index) > 5) throw new Error('Off course at '+index+' m, position '+r.position)
      const [tx,,tz] = bikeCoursePoint(index+5).position
      const delta = r.yaw-Math.atan2(x-tx,z-tz)
      race.update(1/30, { ...sprint, right: Math.sin(delta)*3.6 })
      physics.step(1/30)
    }
    expect(jumps).toBe(3)
    expect(race.podium[0]?.finishedMs).toBeGreaterThan(110000)
    expect(race.podium[0]?.finishedMs).toBeLessThan(179000)
  } finally {
    race.dispose()
    physics.dispose()
  }
}

describe('South Campus circuit', () => {
  it('keeps the line, gates, pads and rack on real road or walk colliders clear of buildings and heritage', async () => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const pavement: Mesh[] = [], buildings: Mesh[] = [], meshes: Mesh[] = []
    for (const chunk of manifest.chunks) {
      if (chunk.id === 'yuelu_academy') continue
      const bytes = readFileSync('public/'+chunk.colliderUrl)
      const gltf = await loader.parseAsync(Uint8Array.from(bytes).buffer, '')
      gltf.scene.updateMatrixWorld()
      gltf.scene.traverse(obj => {
        if (!(obj instanceof Mesh)) return
        meshes.push(obj)
        obj.material.side = DoubleSide
        if (/^S_(Roads|Walks)/.test(obj.name)) pavement.push(obj)
        if (obj.name.startsWith('B_')) buildings.push(obj)
      })
    }
    expect(pavement.length).toBeGreaterThanOrEqual(6)
    expect(buildings.length).toBeGreaterThan(10)
    expect(BIKE_ITEMS).toHaveLength(16)
    expect(BIKE_RAMPS).toHaveLength(3)
    expect(BIKE_COURSE_LENGTH).toBeLessThan(3000)
    expect(BIKE_CHECKPOINTS).toHaveLength(20)
    expect(BIKE_BOOST_PADS).toHaveLength(15)
    expect(BIKE_CENTERLINE.at(-1)).toEqual(BIKE_CENTERLINE[0])
    expect(BIKE_COURSE_LENGTH).toBeGreaterThan(2400)
    const rack = createCampusBikeRack()
    const probes = [...BIKE_CENTERLINE, ...BIKE_CHECKPOINTS.map(p => p.position),
      ...BIKE_ITEMS.map(p => p.position), ...BIKE_RAMPS.map(p => p.position), ...BIKE_BOOST_PADS.map(p => p.position), ...rack.slots.map(p => p.position)]
    const b = manifest.minimap.bounds
    const ray = new Raycaster(new Vector3(), new Vector3(0,-1,0), 0, 1)
    for (const p of probes) {
      const [x,y,z] = p
      if (!canMarkSurfaceAt(p) || Math.hypot(x,z) < 55 || x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) {
        throw new Error('Out of bounds or protected '+p)
      }
      ray.ray.origin.set(x,y+.5,z)
      const hit = ray.intersectObjects(pavement, false)[0]
      if (!hit || Math.abs(hit.point.y-y) > .18) throw new Error('Missing paving at '+p)
      ray.ray.origin.set(x,100,z)
      ray.far = 140
      if (ray.intersectObjects(buildings, false).length) throw new Error('Building at '+p)
      ray.far = 1
    }
    for (const id of ['main_library','fulin_hall','south_stadium','peach_lake','mechanical']) {
      const landmark = manifest.landmarks.find((l: { id: string }) => l.id === id)
      const [x,,z] = landmark.position
      const closest = Math.min(...BIKE_CENTERLINE.map(p => Math.hypot(x-p[0],z-p[2])))
      expect(closest).toBeLessThan(id === 'south_stadium' ? 120 : 75)
    }
    rack.dispose()
    await driveCircuit([...pavement, ...buildings],probes)
    for (const mesh of meshes) {
      mesh.geometry.dispose()
      for (const material of [mesh.material].flat()) material.dispose()
    }
  }, 20000)
})

describe('pedalling and handling', () => {
  it('steers, brakes into reverse, coasts, rings on the press edge and recharges nitro', () => {
    let m = initialBikeMotion()
    for (let i = 0; i < 120; i++) m = stepBikeMotion(m, { forward: 1 }, 1/60)
    expect(m.speed).toBe(PEDAL_SPEED)
    m = stepBikeMotion(m, { forward: 1, right: 1, bell: true }, .1)
    expect(m.yaw).toBeLessThan(0)
    expect(m.bellRang).toBe(true)
    expect(stepBikeMotion(m, { bell: true }, .1).bellRang).toBe(false)
    expect(stepBikeMotion(m, {}, .1).speed).toBeLessThan(m.speed)
    for (let i = 0; i < 15; i++) m = stepBikeMotion(m, { forward: -1 }, .1)
    expect(m.speed).toBe(-4.2)
    for (let i = 0; i < 25; i++) m = stepBikeMotion(m, sprint, .1)
    expect(m.speed).toBe(NITRO_SPEED)
    for (let i = 0; i < 16; i++) m = stepBikeMotion(m, sprint, .1)
    expect(m.boostSec).toBe(0)
    expect(m.cooldownSec).toBeGreaterThan(0)
    const pad = stepBikeMotion(m, { forward: 1 }, .1, true)
    expect(pad.cooldownSec).toBe(0)
    expect(pad.boostSec).toBeGreaterThan(2)
    for (let i = 0; i < 34; i++) m = stepBikeMotion(m, sprint, .1)
    expect(m.boostSec).toBeGreaterThan(2)
  })

  it('reaches 21.5 m/s with the actual PlayerMotor and cannot tunnel through a thin fence on a hitch', async () => {
    const physics = createPhysicsWorld(new EventBus())
    await physics.init()
    try {
      physics.registerStaticBox('road', [0,-.5,0], [15,.5,100], 'road')
      physics.registerStaticBox('fence', [0,1,-48], [12,1,.015], 'fence')
      physics.teleportPlayer([0,.03,0])
      const m = { ...initialBikeMotion(), speed: NITRO_SPEED }
      const advance = (dt: number) => {
        const p = sweepBikeMotion(physics, m, dt).position
        physics.step(dt)
        return p[2]
      }
      for (let i = 0; i < 30; i++) advance(1/60)
      const z = advance(1/60)
      let end = z
      for (let i = 0; i < 60; i++) end = advance(1/60)
      expect(z-end).toBeCloseTo(NITRO_SPEED, 1)
      end = advance(1)
      expect(end).toBeGreaterThan(-48)
      expect(end).toBeLessThan(-47)
    } finally { physics.dispose() }
  })
})

describe('host race', () => {
  it('counts down, triggers pads and bell, awards one lap and personal best, then restarts cleanly', () => {
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn() }
    const bell = vi.fn()
    const race = new BikeRaceMode({ localId: 'a', aiCount: 0, onBell: bell, storage })
    expect(race.snapshot().phase).toBe('idle')
    expect(race.start()).toBe(true)
    for (const label of ['3','2','1']) {
      expect(race.countdownLabel).toBe(label)
      race.update(1, sprint)
    }
    expect(race.countdownLabel).toBe('GO!')
    expect(race.snapshot().elapsedSec).toBe(0)
    for (let i = 0; i < 26; i++) race.update(.1, { forward: 1, bell: true })
    expect(bell).toHaveBeenCalledExactlyOnceWith('a')
    expect(race.snapshot().racers[0].boosting).toBe(true)
    const passed = new Set<number>()
    for (let i = 0; i < 1800; i++) {
      race.update(.1, sprint)
      const s = race.snapshot()
      passed.add(s.racers[0].checkpointIndex)
      if (s.phase === 'finished') break
    }
    expect([...passed]).toEqual(Array.from({length: 21}, (_, i) => i))
    expect(race.snapshot().phase).toBe('finished')
    expect(race.podium[0]).toMatchObject({ id: 'a', rank: 1, lap: 1, checkpointIndex: 20 })
    expect(race.personalBestMs).toBeGreaterThan(110000)
    expect(race.personalBestMs).toBeLessThan(179000)
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(BIKE_BEST_KEY, String(race.personalBestMs))
    expect(race.restart()).toBe(true)
    expect(race.snapshot()).toMatchObject({ phase: 'countdown', round: 2, elapsedSec: 0 })
    expect(race.podium).toHaveLength(0)
    expect(race.snapshot().racers[0].checkpointIndex).toBe(0)
    race.dispose()
  })

  it('all five AI cyclists move smoothly through every gate and rank by crossing time', () => {
    let seed = 123
    const random = () => (seed = (1664525*seed+1013904223)>>>0)/2**32
    const race = new BikeRaceMode({ localId: 'a',random })
    race.start()
    race.update(3)
    const hits = new Set<number>()
    let prev = race.snapshot()
    let maxStep = 0
    for (let i = 0; i < 6000 && prev.phase === 'racing'; i++) {
      race.update(1/30, sprint)
      const s = race.snapshot()
      for (const event of s.events) if (event.type === 'ram' && event.actor.startsWith('bike-ai:') &&
        event.target?.startsWith('bike-ai:')) hits.add(event.serial)
      for (const r of s.racers.filter(v => v.ai)) {
        const before = prev.racers.find(v => v.id === r.id)!
        maxStep = Math.max(maxStep, new Vector3(...before.position).distanceTo(new Vector3(...r.position)))
        if (![0,1].includes(r.checkpointIndex-before.checkpointIndex)) throw new Error('Skipped gate')
      }
      prev = s
    }
    expect(prev.racers.every(r => r.finishedMs && r.finishedMs < 179000)).toBe(true)
    expect(hits.size).toBeGreaterThan(0)
    expect(maxStep).toBeLessThan(1.35) // 29.03 m/s nitro plus outer-lane corner travel
    expect(prev.phase).toBe('finished')
    expect(prev.racers.filter(r => r.ai).map(r => r.name).sort()).toEqual([...BIKE_AI_NAMES].sort())
    expect(prev.racers.every(r => r.finishedMs && r.checkpointIndex === 20)).toBe(true)
    expect(prev.racers.map(r => r.rank)).toEqual([1,2,3,4,5,6])
    expect(prev.racers.map(r => r.finishedMs!)).toEqual(prev.racers.map(r => r.finishedMs!).sort((a,b) => a-b))
    expect(race.podium).toHaveLength(3)
    race.dispose()
  })

  it('keeps an existing faster personal best, times out absent racers and can leave the mode', () => {
    const storage = { getItem: vi.fn(() => '81100'), setItem: vi.fn() }
    const race = new BikeRaceMode({ localId: 'a', aiCount: 0, storage })
    race.start(players)
    race.update(3)
    race.update(241, sprint)
    expect(race.snapshot().phase).toBe('finished')
    expect(race.snapshot().racers[1]).toMatchObject({ id: 'b', finishedMs: null, speed: 0 })
    expect(race.podium).toHaveLength(1)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(race.personalBestMs).toBe(81100)
    race.stop()
    expect(race.snapshot()).toMatchObject({ phase: 'idle', racers: [] })
    expect(race.root.visible).toBe(false)
    expect(race.restart()).toBe(true)
    race.dispose()
  })

  it('rejects teleports, wrong-way crossings and skipped gates on the host', () => {
    let position = bikeCoursePoint(0).position
    const motor = {
      teleportPlayer: vi.fn(),
      stepPlayer: () => ({ position, velocity: [0,0,0] as Vec3, grounded: true }),
    }
    const race = new BikeRaceMode({ localId: 'a', motorFor: () => motor, aiCount: 0 })
    race.start()
    race.update(3)
    for (const d of [79.9, 100, 80.1, 79.9, 209.9, 210.1]) {
      position = bikeCoursePoint(d).position
      race.update(1/30)
    }
    expect(race.snapshot().racers[0].checkpointIndex).toBe(0)
    race.dispose()
  })

  it('keeps authority on the host, serializes independent snapshots and rejects stale or malformed packets', () => {
    const host = new BikeRaceMode({ localId: 'a', aiCount: 1 })
    const client = new BikeRaceMode({ localId: 'b', role: 'client' })
    expect(client.start(players)).toBe(false)
    expect(host.start([players[0],players[0]])).toBe(false)
    expect(host.start(players)).toBe(true)
    expect(host.submitInput('b',1,0,sprint)).toBe(false)
    expect(client.applySnapshot(host.snapshot())).toBe(true)
    host.update(3)
    expect(host.submitInput('b',1,1,sprint)).toBe(true)
    expect(host.submitInput('b',1,1,{})).toBe(false)
    expect(host.submitInput('bike-ai:0',1,2,sprint)).toBe(false)
    expect(host.submitInput('b',0,2,sprint)).toBe(false)
    host.update(.4)
    const packet = JSON.parse(JSON.stringify(host.snapshot()))
    expect(packet.racers.find((r: BikeEntrant) => r.id === 'b').speed).toBeGreaterThan(0)
    expect(host.applySnapshot(packet)).toBe(false)
    expect(client.applySnapshot(packet)).toBe(true)
    expect(client.applySnapshot(packet)).toBe(false)
    expect(client.snapshot()).toEqual(host.snapshot())
    packet.tick++
    packet.racers[0].position[1] = NaN
    expect(client.applySnapshot(packet)).toBe(false)
    client.update(1, sprint)
    expect(client.snapshot()).toEqual(host.snapshot())
    for (let i = 2; i < 610 && host.snapshot().phase === 'racing'; i++) {
      const unfinished = host.snapshot().racers.find(r => r.id === 'b')?.finishedMs === null
      expect(host.submitInput('b',1,i,sprint)).toBe(unfinished)
      host.update(.4, sprint)
    }
    const finish = host.snapshot()
    expect(finish.phase).toBe('finished')
    expect(client.applySnapshot(finish)).toBe(true)
    expect(client.podium).toEqual(host.podium)
    expect(client.personalBestMs).toBe(finish.racers.find(r => r.id === 'b')?.finishedMs)
    expect(host.restart()).toBe(true)
    expect(client.applySnapshot(host.snapshot())).toBe(true)
    expect(client.applySnapshot(finish)).toBe(false)
    expect(client.podium).toEqual([])
    host.dispose()
    client.dispose()
  })
})

describe('pooled visuals', () => {
  it('uses bright double-sided materials for gate and boost-pad geometry', () => {
    const course = new BikeRaceCourse()
    try {
      const meshes: Mesh[] = []
      course.root.traverse(object => { if (object instanceof Mesh) meshes.push(object) })
      const instanced = meshes.filter(mesh => mesh instanceof InstancedMesh)
      expect(instanced.length).toBeGreaterThan(0)
      const dark = instanced.filter(mesh => {
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
        return material.color.getHex() === 0x10233c || material.color.getHex() === 0x0f172a ||
          material.color.getHex() === 0x111827
      })
      expect(dark).toHaveLength(0)
      const gateMaterials = instanced.map(mesh => Array.isArray(mesh.material) ? mesh.material[0] : mesh.material)
      expect(gateMaterials.some(material => material.color.getHex() === 0xc6264e && material.side === DoubleSide)).toBe(true)
      expect(gateMaterials.some(material => material.color.getHex() === 0xffb52e && material.side === DoubleSide)).toBe(true)
      const signs = course.root.children.flatMap(gate => gate.children.filter(child => child instanceof Mesh &&
        child.geometry.type === 'PlaneGeometry'))
      expect(signs).toHaveLength(40)
      expect(signs.every(sign => Math.abs(sign.position.z) >= .28)).toBe(true)
    } finally { course.dispose() }
  })

  it('rolls by actual wheel radius, leans into turns, and preserves an externally mounted avatar', () => {
    const a = new SharedBikeMesh(), b = new SharedBikeMesh('meituan-yellow')
    const rider = new Group()
    a.getRiderMount().add(rider)
    const wheels = a.root.getObjectsByProperty('name','wheel') as Mesh[]
    expect(wheels).toHaveLength(2)
    expect(wheels[0].geometry).toBe((b.root.getObjectByName('wheel') as Mesh).geometry)
    const disposed = vi.fn()
    wheels[0].geometry.addEventListener('dispose', disposed)
    a.updateMotion(.5, 8, .3, true)
    for (const wheel of wheels) expect(wheel.rotation.x).toBeCloseTo(-4/WHEEL_RADIUS)
    expect(a.getSeatOffset().x).toBeLessThan(0)
    expect(a.getSeatOffset().y).toBeGreaterThan(.9)
    a.dispose()
    expect(rider.parent).toBeNull()
    expect(disposed).not.toHaveBeenCalled()
    b.dispose()
    b.dispose()
    expect(disposed).toHaveBeenCalledTimes(1)
  })

  it('rents and returns parked bikes and disposes every shared resource exactly once', () => {
    const rack = createCampusBikeRack()
    const race = new BikeRaceMode({ localId: 'a' })
    const course = new BikeRaceCourse()
    race.start()
    expect(new Set(rack.slots.map(s => s.bike.bikeColor))).toEqual(new Set(BIKE_COLORWAYS))
    expect(rack.take([0,0,0])).toBeUndefined()
    const bike = rack.take(rack.slots[0].position)!
    expect(bike.root.parent).toBeNull()
    rack.returnBike(bike)
    expect(rack.root.children).toHaveLength(4)
    const resources = new Set<{ dispose(): void }>()
    const scene = new Group()
    scene.add(rack.root, race.root, course.root)
    scene.traverse(o => {
      if (!(o instanceof Mesh)) return
      if (o instanceof InstancedMesh) resources.add(o)
      resources.add(o.geometry)
      resources.add(o.material)
      if (o.material.map) resources.add(o.material.map)
    })
    const spies = [...resources].map(v => vi.spyOn(v, 'dispose'))
    for (const owner of [rack, course, race]) { owner.dispose(); owner.dispose() }
    expect(scene.children).toHaveLength(0)
    expect(spies.length).toBeGreaterThan(30)
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('race traffic and roadside rewards', () => {
  function traffic(distance: number, speed = 0, other = 0) {
    const seed = new BikeRaceMode({localId:'a',aiCount:0})
    seed.start(players)
    seed.update(3)
    const snapshot = seed.snapshot()
    seed.dispose()
    snapshot.racers.forEach((r,i)=>{
      Object.assign(r,bikeCoursePoint(i ? distance : 10),{speed:i ? other : speed})
    })
    return snapshot
  }

  it('awards only closing contacts and suppresses sanctuary, height and parallel hits', () => {
    const [a,b] = traffic(11,9,6).racers
    a.position = [152,0,1]
    b.position = [152,0,0]
    a.yaw = b.yaw = 0
    expect(ramContact(a,b)?.actor).toBe(a)
    expect(ramContact(b,a)?.target).toBe(b)
    b.speed = 6.01
    expect(ramContact(a,b)).toBeUndefined()
    b.speed = 0
    b.position[1] = 3
    expect(ramContact(a,b)).toBeUndefined()
    a.position = [0,0,1]
    b.position = [0,0,0]
    expect(ramContact(a,b)).toBeUndefined()
  })

  it('replicates a ram, recovers at exactly 1 s with momentum and protects the following 1.5 s', () => {
    const race = new BikeRaceMode({localId:'a',role:'client'})
    const client = new BikeRaceMode({localId:'b',role:'client'})
    expect(race.applySnapshot(traffic(11.3,10))).toBe(true)
    race.promote()
    race.update(.01,sprint)
    const packet = race.snapshot()
    expect(packet.events).toMatchObject([{actor:'a',target:'b',type:'ram'}])
    expect(client.applySnapshot(packet)).toBe(true)
    expect(client.snapshot()).toEqual(packet)
    packet.racers[0].status.crash = Infinity
    expect(validRace(packet)).toBe(false)
    const victim = () => race.snapshot().racers.find(r=>r.id==='b')!
    race.update(.999,sprint)
    expect(victim().status.crash).toBeCloseTo(.001)
    expect(victim().speed).toBe(0)
    race.update(.001,sprint)
    expect(victim().status).toMatchObject({crash:0,immune:1.5})
    expect(victim().speed).toBeGreaterThan(15)
    race.update(1.499,sprint)
    expect(strike(victim().status,'ram',1)).toBe('ignored')
    race.update(.001,sprint)
    expect(strike(victim().status,'ram',1)).toBe('hit')
    race.dispose()
    client.dispose()
  })

  it('collects one box per pair, boosts for 2.5 s and replenishes after 12 s', () => {
    const race = new BikeRaceMode({localId:'a',aiCount:0,random:()=>0})
    race.start()
    race.update(3)
    for (let i=0;i<700 && !race.snapshot().events.some(e=>e.type==='pickup');i++) race.update(1/60,sprint)
    expect(race.snapshot().respawns.filter(Boolean)).toEqual([12])
    expect(race.snapshot().racers[0].status.nitro).toBe(2.5)
    race.update(.01,sprint)
    expect(race.snapshot().racers[0].speed).toBeCloseTo(NITRO_SPEED*1.35)
    race.update(2.49,sprint)
    expect(race.snapshot().racers[0].status.nitro).toBe(0)
    race.update(9.5)
    expect(race.snapshot().respawns.slice(0,2)).toEqual([0,0])
    race.dispose()
  })

  it.each(['gun','fish','web'] as Attack[])('targets the correct lane and enforces %s ammo and duration', kind => {
    const race = new BikeRaceMode({localId:'a',role:'client'})
    const s = traffic(kind === 'gun' ? 2 : 18)
    giveRoadItem(s.racers[0].status,kind)
    expect(race.applySnapshot(s)).toBe(true)
    expect(race.useItem('a',kind)).toBe(false)
    race.promote()
    expect(race.useItem('a',kind)).toBe(true)
    const state = race.snapshot()
    expect(state.events[0]).toMatchObject({actor:'a',target:'b',type:kind})
    const hit = state.racers[1].status
    if (kind === 'web') expect(hit.slow).toBe(1.5)
    else expect(hit.crash).toBe(kind === 'fish' ? 1.5 : 1)
    expect(hit.fishHit).toBe(kind === 'fish')
    if (kind === 'gun') expect(race.useItem('a',kind)).toBe(true)
    expect(race.useItem('a',kind)).toBe(false)
    race.update(1.5)
    expect(race.snapshot().racers.find(r=>r.id==='b')!.status).toMatchObject({crash:0,slow:0,fishHit:false})
    race.dispose()
  })

  it('pops a helmet once on a ram or incoming item', () => {
    for (const type of ['ram','fish','gun','web'] as const) {
      const s = bikeStatus()
      giveRoadItem(s,'shield')
      expect(strike(s,type,1)).toBe('block')
      expect(s).toMatchObject({shield:false,slow:0,crash:0})
      tickStatus(s,.55)
      expect(strike(s,type,1)).toBe('hit')
    }
  })
})
