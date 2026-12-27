import { Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { MoveInput } from '../types/physics'
import type { Vec3 } from '../types/world'
import { FIXED_DT } from './FixedClock'
import type { Walkability } from './Walkability'
import { PhysicsWorld } from './PhysicsWorld'

const idle: MoveInput = { right: 0, forward: 0, jump: false, sprint: false, yaw: 0 }
const sprint = { forward: 1, sprint: true }
let physics: PhysicsWorld
let bus: EventBus

beforeEach(async () => {
  bus = new EventBus()
  physics = new PhysicsWorld(bus)
  await physics.init()
  physics.registerStaticBox('plaza-floor', [0, -.5, 0], [64, .5, 64], 'stone')
  physics.teleportPlayer([0, .03, 0])
})
afterEach(() => physics.dispose())

function tick(input: Partial<MoveInput> = {}, dt = FIXED_DT) {
  const result = physics.stepPlayer({ ...idle, ...input }, dt)
  physics.step(dt)
  return result
}
function advance(count: number, input: Partial<MoveInput> = {}, dt = FIXED_DT) {
  let state = tick(input, dt)
  for (let i = 1; i < count; i++) state = tick(input, dt)
  return state
}

describe('swept jetpack', () => {
  const jetpack = { thrust: true, ceiling: 16, airSpeed: 1 }
  it('limits altitude, cannot cross the statue column, and lands without void rescue', () => {
    const rescue = vi.fn()
    bus.on('physics:void-rescue', rescue)
    physics.teleportPlayer([22,.03,0])
    tick({ jump:true })
    const top = advance(240,{jetpack,right:-1})
    expect(top.position[0]).toBeGreaterThan(16.8)
    expect(top.position[1]).toBeCloseTo(16.03,1)
    const end = advance(240,{jetpack:{...jetpack,thrust:false},right:-1})
    expect(end.grounded).toBe(true)
    expect(rescue).not.toHaveBeenCalled()
  })
  it('sweeps against roofs, enforces roots and contains the capsule in an arena', () => {
    physics.teleportPlayer([40,.03,0])
    physics.registerStaticBox('roof',[40,5,0],[5,.15,5])
    physics.setArena({id:'core-academic',name:'test',subtitle:'',center:[40,0,0],radius:8,spawnPosition:[40,.03,0],landmarkIds:[]})
    tick({jump:true})
    expect(advance(70,{jetpack}).position[1]).toBeLessThan(3.06)
    expect(advance(90,{jetpack,right:1,rooted:true}).position[0]).toBeCloseTo(40)
    tick({jump:true})
    const edge=advance(150,{jetpack,right:1})
    expect(edge.position[0]).toBeGreaterThan(47)
    expect(edge.position[0]).toBeLessThanOrEqual(47.65)
    expect(edge.velocity[0]).toBe(0)
  })
})

describe('fixed character timing', () => {
  it('keeps exact footing at rest and constant travel across plaza triangle edges on the far campus', () => {
    const tiles = new Mesh(new PlaneGeometry(90, 90, 160, 160).rotateX(-Math.PI / 2), new MeshBasicMaterial())
    tiles.position.set(1000, 3, 0)
    tiles.userData.surface = 'tile'
    physics.registerStaticTrimesh('plaza', tiles)
    tiles.geometry.dispose()
    tiles.material.dispose()
    physics.teleportPlayer([1000, 3, 0])
    const standing = advance(20)
    expect(standing.position).toEqual([1000, 3.03, 0])
    expect(standing.surface).toBe('tile')
    const timings = [1 / 144, 1 / 80, 1 / 45, 1 / 120, 1 / 30]
    for (let i = 0; i < 300; i++) {
      expect(tick({ forward: .002 }, timings[i % 5])).toEqual(standing)
    }
    const walk = { ...sprint, yaw: .8 }
    let last = advance(60, walk)
    for (let i = 0; i < 180; i++) {
      const dt = timings[i % 5]
      const state = tick(walk, dt)
      expect(state.grounded).toBe(true)
      expect(state.position[1]).toBe(3.03)
      expect(state.landedImpact).toBe(0)
      const dx = state.position[0] - last.position[0], dz = state.position[2] - last.position[2]
      expect(Math.hypot(dx, dz) / dt).toBeCloseTo(9.6, 4)
      last = state
    }
    const stopped = advance(30)
    expect(stopped.velocity).toEqual([0, 0, 0])
    expect(advance(120)).toEqual(stopped)
  })

  it('lerps between the same two simulation steps and resets both endpoints on teleport', () => {
    const start = advance(60, sprint)
    const half = tick(sprint, FIXED_DT / 2)
    const end = tick(sprint, FIXED_DT / 2)
    expect(half.position[2]).toBeCloseTo((start.position[2] + end.position[2]) * .5, 8)
    expect(half.stepDistance).toBe(0)
    expect(end.stepDistance).toBeCloseTo(.16, 5)
    tick(sprint, FIXED_DT / 2)
    physics.registerStaticBox('upper-hall', [5, 3.5, -10], [3, .5, 3], 'tile')
    physics.teleportPlayer([5, 4, -10])
    expect(tick({}, .001).position).toEqual([5, 4.03, -10])
  })

  it('drops whole excess ticks on a stall, retaining the fractional tick without extrapolating', () => {
    const start = advance(60, sprint)
    tick(sprint, FIXED_DT * .25)
    const stalled = tick(sprint, 10)
    expect(stalled.stepDistance).toBeCloseTo(4 * .16, 5)
    expect(start.position[2] - stalled.position[2]).toBeCloseTo(4.25 * .16, 5)
    expect(tick(sprint, FIXED_DT / 2).stepDistance).toBe(0)
    expect(tick(sprint, FIXED_DT / 4).stepDistance).toBeCloseTo(.16, 5)
  })

  it('maintains short seam grace while gravity still acts and reports a single landing impact', () => {
    advance(10)
    physics.removeStaticBody('plaza-floor')
    for (let i = 0; i < 4; i++) expect(tick().grounded).toBe(true)
    expect(tick().grounded).toBe(false)
    physics.registerStaticBox('hall', [0, -3.5, 0], [10, .5, 10], 'wood')
    const impacts: number[] = []
    for (let i = 0; i < 90; i++) {
      const sample = tick({ forward: .4 }, 1 / 45)
      if (!sample.grounded) expect(sample.stepDistance).toBe(0)
      if (sample.landedImpact) impacts.push(sample.landedImpact)
    }
    expect(impacts).toHaveLength(1)
    expect(impacts[0]).toBeGreaterThan(10)
    expect(tick().surface).toBe('wood')
  })
})

describe('solid obstacles and impulses', () => {
  it.each([0, .4, Math.PI / 4, 1.3, -Math.PI / 2])('blocks a sprint and a blast at a 4 mm rail, yaw %s', yaw => {
    const x = Math.sin(yaw), z = Math.cos(yaw)
    physics.registerStaticOrientedBox('rail', [0, .55, 0], [4, .55, .002], yaw, 'railing')
    const ray = physics.raycast([x * 3, 1, z * 3], [-x, 0, -z], 4)
    expect(ray?.tag).toBe('railing')
    expect(ray?.distance).toBeCloseTo(2.998, 4)
    for (const impulse of [0, 550]) {
      physics.teleportPlayer([x * 1.4, .03, z * 1.4])
      advance(10)
      physics.applyPlayerImpulse([-impulse * x, 0, -impulse * z])
      for (let i = 0; i < 60; i++) {
        const state = tick({ ...sprint, yaw }, 1 / 30)
        const [px, py, pz] = state.position
        expect(px * x + pz * z).toBeGreaterThan(.35)
        expect(py).toBeCloseTo(.03, 3)
        if (i > 30) {
          expect(state.stepDistance).toBe(0)
          expect(state.velocity).toEqual([0, 0, 0])
        }
      }
    }
  })

  it('walks up real stair treads without jumping', () => {
    for (let i = 1; i <= 5; i++) {
      physics.registerStaticBox('stair-' + i, [0, .1 * i, -2 - .38 * i], [2, .1 * i, .19], 'wood')
    }
    physics.registerStaticBox('landing', [0, .5, -5.09], [2, .5, 1], 'wood')
    const state = advance(60, { forward: 1 })
    expect(state.grounded).toBe(true)
    expect(state.position[1]).toBeCloseTo(1.03, 2)
    expect(state.position[2]).toBeLessThan(-4.4)
  })

  it('decays knockback in the air, lands and stops before a thin wall', () => {
    physics.registerStaticBox('wall', [4, 3, 0], [.003, 3, 5])
    advance(10)
    physics.applyPlayerImpulse([16, 8, 0])
    const initial = tick()
    expect(initial.grounded).toBe(false)
    const flying = advance(12)
    expect(flying.position[0]).toBeGreaterThan(2)
    expect(flying.position[1]).toBeGreaterThan(1)
    expect(flying.velocity[0]).toBeLessThan(initial.velocity[0])
    expect(flying.stepDistance).toBe(0)
    const stopped = advance(120)
    expect(stopped.position[0]).toBeGreaterThan(3.5)
    expect(stopped.position[0]).toBeLessThan(3.65)
    expect(stopped.grounded).toBe(true)
    expect(stopped.velocity).toEqual([0, 0, 0])
  })

  it('filters tags before selecting the closest hit, including active debris and replaced boxes', () => {
    physics.registerStaticBox('ghost', [101, 1, 0], [.1, .5, .5], 'ghost')
    physics.registerStaticBox('trigger', [103, 1, 0], [.1, .5, .5], 'trigger')
    physics.registerStaticBox('door', [105, 1, 0], [.1, .5, .5], 'wall')
    physics.spawnDebris([{
      lifetime: 3, size: [.5, .5, .5], color: 0, impulse: [0, 0, 0],
      position: [102, 1, 0], angularVelocity: [0, 0, 0],
    }])
    physics.step(1 / 60)
    const cast = (...excluded: string[]) => physics.raycastWithFilter([100, 1, 0], [2, 0, 0], 7, excluded)
    expect(cast()?.tag).toBe('ghost')
    expect(cast('ghost')?.tag).toBe('debris')
    expect(cast('ghost', 'debris')?.tag).toBe('trigger')
    expect(cast('ghost', 'trigger', 'debris')?.distance).toBeCloseTo(4.9)
    physics.registerStaticOrientedBox('door', [109, 1, 0], [1, 1, 1], .2)
    expect(cast('ghost', 'trigger', 'debris')).toBeNull()
  })
})

describe('life states', () => {
  it('crawls without sprinting or buffering a jump, then regains normal movement', () => {
    physics.setDownedMode(true)
    const state = advance(90, { ...sprint, jump: true })
    expect(state.grounded).toBe(true)
    expect(state.velocity[2]).toBeCloseTo(-1.8, 4)
    physics.setDownedMode(false)
    expect(tick().grounded).toBe(true)
    expect(tick({ jump: true }).grounded).toBe(false)
  })

  it('flies through walls on the pitched camera vector, hovers and ignores explosions', () => {
    physics.registerStaticBox('tower', [-3, 5, 0], [.7, 10, 10])
    physics.setGhostMode(true)
    const flying = advance(60, { ...sprint, pitch: Math.PI / 6, yaw: Math.PI / 2 })
    expect(flying.position[0]).toBeLessThan(-10)
    expect(flying.velocity[0]).toBeCloseTo(-16 * Math.cos(Math.PI / 6), 4)
    expect(flying.velocity[1]).toBeCloseTo(8, 4)
    expect(flying.grounded).toBe(false)
    expect(flying.stepDistance).toBe(0)
    const hover = advance(90)
    physics.applyPlayerImpulse([150, 10, 0])
    expect(advance(120)).toEqual(hover)
    const lower = advance(20, { flyUp: -1 })
    expect(lower.position[1]).toBeLessThan(hover.position[1] - 1)
    physics.setGhostMode(false)
    expect(advance(100).grounded).toBe(true)
  })

  it.each<[Vec3, Vec3, number]>([
    [[1179, 219, 449], [1180, 220, 450], 1],
    [[-419, -23, -449], [-420, -24, -450], -1],
  ])('clamps every flight axis near %j', (start, end, sign) => {
    physics.setGhostMode(true)
    physics.teleportPlayer(start)
    const state = advance(90, { ghostMode: true, sprint: true, right: sign, forward: -sign, flyUp: sign })
    expect(state.position).toEqual(end)
    expect(state.velocity).toEqual([0, 0, 0])
    expect(state.landedImpact).toBe(0)
  })
})

describe('campus traversal boundaries', () => {
  it.each([.25, .3, .35])('does not cross a %s m wire fence at sprint speed during oblique hitches', width => {
    const yaw = .51
    const x = Math.sin(yaw), z = Math.cos(yaw)
    physics.registerStaticOrientedBox('campus/plaza/wire', [0, 1.8, 0], [18, 1.8, width / 2], yaw, 'chain-link')
    for (const sign of [-1, 1]) {
      physics.teleportPlayer([sign * 9 * x, .03, sign * 9 * z])
      const input = { ...sprint, yaw: yaw + (sign > 0 ? 0 : Math.PI) + .18 }
      const approach = advance(42, input)
      expect(Math.hypot(approach.velocity[0], approach.velocity[2])).toBeCloseTo(9.6, 3)
      for (let i = 0; i < 45; i++) {
        const { position: [px, , pz] } = tick({ ...input, jump: i === 0 }, i % 2 ? 1 / 120 : .24)
        expect(sign * (px * x + pz * z)).toBeGreaterThan(width / 2 + .345)
      }
    }
  })

  it.each([.32, .52, .8, 1, Math.tan(47.5 * Math.PI / 180)])(
    'follows both halves of a sloped stair mesh at grade %s, including the diagonal seam', grade => {
      const ramp = new Mesh(new PlaneGeometry(4, Math.hypot(4, grade * 4))
        .rotateX(-Math.PI / 2 + Math.atan(grade)), new MeshBasicMaterial())
      ramp.position.set(0, 2 * grade, -4)
      physics.registerStaticTrimesh('interior/a/stairs', ramp)
      physics.registerStaticBox('interior/a/landing', [0, 4 * grade - .4, -11], [2, .4, 5])
      expect(physics.findLanding([0, 2 * grade + .03, -4])?.[2]).toBe(-4)
      const rescue = vi.fn()
      bus.on('physics:void-rescue', rescue)
      for (const forward of [1, -1]) {
        let state = tick({ ...sprint, forward })
        for (let i = 0; i < 120 && (forward > 0 ? state.position[2] > -8 : state.position[2] < 0); i++) {
          state = tick({ ...sprint, forward })
          expect(state.grounded).toBe(true)
          expect(Math.abs(state.position[0])).toBeLessThan(.04)
        }
        expect(state.position[1]).toBeCloseTo((forward > 0 ? 4 * grade : 0) + .03, 2)
      }
      expect(rescue).not.toHaveBeenCalled()
      ramp.geometry.dispose()
      ramp.material.dispose()
    },
  )

  it('rejects a 49 degree landing even with a valid storey underneath', () => {
    const incline = new Mesh(new PlaneGeometry(15, 18).rotateX(-Math.PI / 2 + 49 * Math.PI / 180), new MeshBasicMaterial())
    incline.position.y = 5
    physics.registerStaticTrimesh('steep', incline)
    expect(physics.findLanding([0, 5.03, 0])).toBeUndefined()
    incline.geometry.dispose()
    incline.material.dispose()
  })

  it.each(['unloaded', 'out-of-bounds'] as const)('recovers once at an %s edge and allows turning away', reason => {
    let loaded = false
    physics.bindCampus({
      getChunkColliderReady: (_, z) => reason !== 'unloaded' || loaded || z > -4,
      getMinimapConfig: () => ({
        bounds: { minX: -50, minZ: reason === 'unloaded' ? -50 : -4, maxX: 50, maxZ: 50 },
        northUp: true, url: 'map.webp',
      }),
    })
    const rescue = vi.fn()
    bus.on('physics:void-rescue', rescue)
    const safe = advance(180, sprint)
    expect(rescue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: safe.position, reason }))
    expect(safe).toMatchObject({ grounded: true, velocity: [0, 0, 0], landedImpact: 0, stepDistance: 0 })
    if (reason === 'unloaded') {
      expect(physics.streamingTarget?.[2]).toBeLessThanOrEqual(-4)
      loaded = true
      expect(advance(30, sprint).position[2]).toBeLessThan(-5)
    }
    expect(advance(90, { forward: -1 }).position[2]).toBeGreaterThan(0)
    expect(rescue).toHaveBeenCalledTimes(1)
  })

  it('uses an indoor lower storey even when the outdoor height query is stale', () => {
    physics.bindCampus({ getGroundHeightAt: () => -1 })
    physics.registerStaticBox('interior/hall/basement', [0, -9.5, 0], [6, .5, 6], 'tile')
    const rescue = vi.fn()
    bus.on('physics:void-rescue', rescue)
    physics.removeStaticBody('plaza-floor')
    expect(advance(150)).toMatchObject({ grounded: true, position: [0, -8.97, 0], surface: 'tile' })
    expect(rescue).not.toHaveBeenCalled()
  })

  it('rescues on the catch itself if the long probe falsely reports a floor, with no damage or extra steps', () => {
    const { safety } = physics as unknown as { safety: Walkability }
    vi.spyOn(safety, 'hasFloorBelow').mockReturnValue(true)
    physics.registerStaticBox('platform', [100, -.5, 0], [2, .5, 2])
    physics.teleportPlayer([100, .03, 0])
    physics.removeStaticBody('platform')
    const rescue = vi.fn()
    bus.on('physics:void-rescue', rescue)
    let maxImpact = 0
    for (let i = 0; i < 360; i++) maxImpact = Math.max(maxImpact, tick().landedImpact ?? 0)
    expect(rescue).toHaveBeenCalledExactlyOnceWith({
      reason: 'void', from: [100, expect.closeTo(-24, 0), 0], to: [0, .03, 0],
    })
    expect(maxImpact).toBe(0)
    expect(tick()).toMatchObject({ grounded: true, velocity: [0, 0, 0], stepDistance: 0 })
  })
})
