import { BufferGeometry, CanvasTexture, Material, Mesh, PerspectiveCamera, Scene, Sprite, type Texture } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GearSnapshot } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import { SoundEngine } from '../audio/SoundEngine'
import type { IPhysicsWorld } from '../types/physics'
import { DEFAULT_HIDE_SEEK_ARENAS, isInsideArena } from './ArenaBoundary'
import { canMarkSurfaceAt, defaultRules } from './BlastRules'
import { LootChests, TIERS, type ChestLoot } from './LootChests'
import { MemeItems } from './MemeItems'
import { PowerUps } from './PowerUps'
import { PITCH } from './GearDisplay'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('host chest layout and economy', () => {
  for (const arena of [undefined, ...DEFAULT_HIDE_SEEK_ARENAS]) {
    it('deals all four tiers at separated, protected-safe sites in ' + (arena?.id ?? 'demolition'), () => {
      const c = new LootChests(new Scene(),arena ? 'hide-and-seek' : 'demolition',{arena})
      const initial = c.spawn(9)
      expect(c.spawn(9)).toEqual(initial)
      expect(c.spawn(8)).not.toEqual(initial)
      for (const seed of [1,2,17,34,57,4294967295]) {
        const sites = c.spawn(seed)
        expect(sites).toHaveLength(arena ? 16 : 31)
        expect(new Set(sites.map(s => s.id)).size).toBe(sites.length)
        expect(new Set(sites.map(s => s.rarity))).toEqual(new Set(Object.keys(TIERS)))
        expect(sites.filter(s => s.rarity === 'mj-thunder')).toHaveLength(arena ? 5 : 10)
        if (!arena) {
          expect(sites.some(s => s.position[0] < 0)).toBe(true)
          expect(sites.some(s => s.position[0] > 200)).toBe(true)
          expect(sites.some(s => s.position[0] > 0 && s.position[0] < 200)).toBe(true)
        }
        for (const [i,{ position:p }] of sites.entries()) {
          expect(canMarkSurfaceAt(p) && !defaultRules.zone(p,.85) && isInsideArena(p,arena,6)).toBe(true)
          expect(Math.hypot(p[0]-PITCH[0],p[2]-PITCH[2])).toBeGreaterThan(3)
          expect(sites.slice(i+1).every(({position:q}) => Math.hypot(p[0]-q[0],p[2]-q[2])>=9)).toBe(true)
        }
      }
      c.dispose()
    })
  }

  it('resolves every reward through its owning ledger and preserves the independent jetpack pad', () => {
    const scene = new Scene(), powerUps = new PowerUps(scene,'demolition',undefined,'chests')
    const memes = new MemeItems('demolition')
    let gearState: GearSnapshot = {pad:12,players:{}}
    const gear = {giveWeb:vi.fn(),snapshot:() => structuredClone(gearState),apply:(s: GearSnapshot) => {gearState = s}}
    const c = new LootChests(scene,'demolition',{rewards:{powerUps,memes,gear}})
    const slots = c.spawn(83)
    const seen = new Set<ChestLoot>()
    for (let i=0; i<10; i++) {
      for (const s of slots) {
        const { loot } = c.openById('me',s.id)!
        expect(c.openById('other',s.id)).toBeUndefined()
        if (s.rarity === 'epic') expect(['miejianguo-hood','hechenguang-gun','westlake-fish','jetpack']).toContain(loot)
        if (s.rarity === 'mj-thunder') expect(loot).toBe('web-shooter')
        else expect(loot).not.toBe('web-shooter')
        if (loot === 'blast-boost') expect(c.blastMultiplier('me')).toBe(1.25)
        seen.add(loot)
      }
      expect(c.activeCount).toBe(0)
      c.update(28)
      expect(c.activeCount).toBe(31)
      expect(c.blastMultiplier('me')).toBe(1)
    }
    expect(seen.size).toBe(9)
    expect(gear.giveWeb).toHaveBeenCalledTimes(100)
    expect(gearState).toMatchObject({pad:12,players:{me:{pack:40}}})
    expect(memes.inventory('me').shots).toBeGreaterThan(0)
    expect(powerUps.getSnapshot().receipts?.me.count).toBeGreaterThan(0)
    c.dispose(); memes.dispose(); powerUps.dispose()
  })

  it('validates host proximity, walls, walk-over and explicit requests', () => {
    let p: Vec3 | undefined
    const raycast = vi.fn<IPhysicsWorld['raycast']>(() => null)
    const onOpen = vi.fn()
    const c = new LootChests(new Scene(),'demolition',{positionOf:() => p,physics:{raycast},onOpen})
    const [a,b] = c.spawn(33)
    expect(c.openById('player',a.id)).toBeUndefined()
    p = [0,0,0]
    expect(c.tryOpen('player',a.position)).toBeUndefined()
    const [x,y,z] = a.position
    p = [x+1.71,y,z]
    expect(c.openById('player',a.id)).toBeUndefined()
    p = [x+1.6,y,z]
    raycast.mockReturnValueOnce({distance:.2,point:p,normal:[1,0,0]})
    expect(c.openById('player',a.id)).toBeUndefined()
    c.update(.01,[{id:'player',alive:false,position:p}])
    expect(onOpen).not.toHaveBeenCalled()
    c.update(.01,[{id:'player',alive:true,position:p}])
    expect(onOpen).toHaveBeenCalledTimes(1)
    p = b.position
    expect(c.openById('player',b.id)?.chestId).toBe(b.id)
    c.dispose()
  })

  it('replays the opening exactly once and waits for the host to respawn, ignoring forged coordinates', () => {
    const scene = new Scene(), playChestOpen = vi.fn(), onOpen = vi.fn()
    const host = new LootChests(new Scene(),'demolition')
    const replica = new LootChests(scene,'demolition',{isHost:() => false, sound:{playChestOpen},onOpen})
    const mj = host.spawn(95).find(s => s.rarity === 'mj-thunder')!
    expect(host.tryOpen('p',mj.position)?.loot).toBe('web-shooter')
    host.update(.18)
    const state = JSON.parse(JSON.stringify(host.getSnapshot()))
    replica.applySnapshot(state)
    expect(replica.getSnapshot()).toEqual(host.getSnapshot())
    state.slots[0].position = [0,0,0]
    replica.applySnapshot(state)
    expect(replica.getSnapshot()).toEqual(host.getSnapshot())
    expect(playChestOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
    const model = scene.getObjectByName(mj.id)!
    expect(model.getObjectByName('hinge')!.rotation.x).toBeLessThan(-1)
    expect(model.getObjectByName('burst')!.visible).toBe(true)
    expect(model.children.find(c => c instanceof Sprite)?.userData.text).toContain('2发')
    replica.update(25)
    expect(replica.activeCount).toBe(30)
    host.update(19.81)
    expect(host.activeCount).toBe(30)
    host.update(.02)
    replica.applySnapshot(host.getSnapshot())
    expect(replica.activeCount).toBe(31)
    expect(replica.openById('p',mj.id)).toBeUndefined()
    expect(replica.tryOpen('p',mj.position)).toBeUndefined()
    expect(model.getObjectByName('hinge')!.rotation.x).toBe(0)
    replica.dispose(); host.dispose()
  })

  it('shares body buffers, web print and badges across spawns and releases all owned resources once', () => {
    const pen = new Proxy({}, {get:() => vi.fn()})
    const createElement = vi.fn(() => ({getContext:() => pen}))
    vi.stubGlobal('document',{createElement})
    const scene = new Scene(), c = new LootChests(scene,'demolition')
    c.spawn(1)
    const slots = c.spawn(2)
    expect(createElement).toHaveBeenCalledTimes(5)
    const meshes = slots.map(s => scene.getObjectByName(s.id)!.getObjectByName('coffer') as Mesh)
    expect(new Set(meshes.map(m => m.geometry)).size).toBe(4)
    const resources = new Set<BufferGeometry | Material | Texture>()
    function collect() {
      scene.traverse(o => {
        if (o instanceof Mesh) resources.add(o.geometry)
        if (!(o instanceof Mesh || o instanceof Sprite)) return
        resources.add(o.material)
        if (o.material.map instanceof CanvasTexture) resources.add(o.material.map)
      })
    }
    collect()
    for (const s of slots) c.openById('p',s.id)
    collect()
    const disposed = [...resources].map(resource => vi.spyOn(resource,'dispose'))
    c.dispose(); c.dispose()
    for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1)
    expect(scene.children).toHaveLength(0)
    expect(c.spawn()).toEqual([])
  })
})

it('routes all five loot sounds through SFX gain and silences both ends of the 55 m square', async () => {
  const parameter = () => ({value:0,setValueAtTime:vi.fn(),linearRampToValueAtTime:vi.fn(),
    exponentialRampToValueAtTime:vi.fn(),cancelScheduledValues:vi.fn()})
  const node = () => ({connect:vi.fn(),disconnect:vi.fn()})
  const source = vi.fn(() => ({...node(),start:vi.fn(),stop:vi.fn(),frequency:parameter()}))
  const context = {
    state:'running',currentTime:0,sampleRate:8000,close:async () => {},listener:{},
    createOscillator:source,createBufferSource:source,createGain:vi.fn(() => ({...node(),gain:parameter()})),
    createBiquadFilter:() => ({...node(),frequency:parameter(),Q:parameter()}),
    createBuffer:() => ({getChannelData:() => new Float32Array(8000)}),
  }
  vi.stubGlobal('window',Object.assign(new EventTarget(),{AudioContext:function() { return context }}))
  const s = new SoundEngine(), camera = new PerspectiveCamera()
  await s.unlock()
  const play = () => {
    s.playChestOpen('mj-thunder'); s.playHoodEquip(); s.playBackwardGun()
    s.playVinegarFishThrow(); s.playVinegarFishSplat()
  }
  camera.position.x = 55
  s.updateListener(camera)
  play()
  camera.position.x = 56
  s.updateListener(camera)
  s.playVinegarFishSplat([3,10,4])
  s.setSfxVolume(0)
  play()
  expect(source).not.toHaveBeenCalled()
  s.setVolume(.5)
  s.setSfxVolume(.6)
  expect(context.createGain.mock.results[0].value.gain.value).toBeCloseTo(.3)
  s.playChestOpen('common')
  expect(source).toHaveBeenCalledTimes(4)
  play()
  expect(source).toHaveBeenCalledTimes(25)
  s.dispose()
})
