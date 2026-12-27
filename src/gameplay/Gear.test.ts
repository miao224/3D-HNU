import { describe, expect, it } from 'vitest'
import { isNetworkMessage } from '../network/Protocol'
import { encodePose, decodePose } from '../network/PoseCodec'
import { DEFAULT_HIDE_SEEK_ARENAS } from './ArenaBoundary'
import { PACK, padEnabled } from './Gear'
import { PITCH } from './GearDisplay'
import { fixture, player, pose, snapshot } from './testFixture'
import type { GameplayAction } from '../types/gameplay'
import type { Vec3 } from '../types/world'

const web = (p: Vec3): GameplayAction => ({
  type:'web-shot', origin:[p[0],p[1]+1.4,p[2]], direction:[0,0,-1],
})
const preset = {peerId:'local',nickname:'蛛',presetId:'thunder-spider'} as const

describe('host equipment ledger', () => {
  it('replicates the pad, spends fuel in air, recharges on land and resets by mode', async () => {
    const f = await fixture([])
    f.advance(0,pose(PITCH))
    expect(f.game.getState().gear).toMatchObject({pad:3,players:{local:{pack:-1}}})
    const flight = {...pose(PITCH), grounded:false}
    f.advance(1,flight)
    expect(f.game.gearMovement(true,6)?.jetpack).toMatchObject({thrust:true,ceiling:38})
    expect(f.game.gearMovement(true,.01)?.jetpack?.thrust).toBe(false)
    f.advance(2,pose(PITCH))
    f.game.gearMovement(false,2.5)
    f.advance(0,flight)
    expect(f.game.gearMovement(true,1)?.jetpack?.thrust).toBe(true)
    f.advance(0,{...flight,morphedPropId:'bike'})
    expect(f.game.gearMovement(true,.1)?.jetpack).toBeUndefined()
    f.game.setMode('demolition')
    expect(f.game.getState().gear?.players).toEqual({})
    f.advance(.01,pose(PITCH))
    expect(f.game.getState().gear).toMatchObject({pad:45,players:{local:{pack:40}}})
    f.advance(40,pose([75,0,45]))
    expect(f.game.getState().gear?.players.local).toBeUndefined()
    f.advance(5,{...pose(PITCH),lifeState:'ghost'})
    expect(f.game.getState().gear?.pad).toBe(0)
    expect(DEFAULT_HIDE_SEEK_ARENAS.map(a=>padEnabled('hide-and-seek',a))).toEqual([false,false,true])
    expect(PACK['hide-and-seek']).toMatchObject({refresh:60,ceiling:16,fuel:2.5,duration:25})
    f.game.dispose()
  })

  it('requires the mascot in roam and resists a second shooter for six seconds after release', async () => {
    const from: Vec3 = [120,0,45]
    const other = player('other',[120,0,36])
    const f = await fixture([],[other])
    f.advance(.01,pose(from))
    f.act(web(from))
    expect(f.game.getState().gear?.shot).toBeUndefined()
    f.bus.emit('avatar:profile',preset)
    f.act(web(from))
    const state = f.game.getState()
    expect(state.gear?.players.other).toMatchObject({root:2.5,immune:8.5})
    expect(state.gear?.players.local.cooldown).toBe(5)
    const guest = await fixture([],[],false)
    guest.session.localId='other'
    const data = snapshot(state,1)
    expect(isNetworkMessage({type:'snapshot',snapshot:data})).toBe(true)
    guest.game.applySnapshot(data)
    expect(guest.game.gearMovement(true,.1)?.rooted).toBe(true)
    expect(guest.game.canTeleportNow()).toBe(false)
    f.advance(2.5,pose(from))
    expect(f.game.getState().gear?.players.other).toMatchObject({root:0,immune:6})
    f.advance(2.5,pose(from))
    f.act(web(from))
    expect(f.game.getState().gear?.shot?.hit).toBeUndefined()
    expect(f.game.getState().gear?.players.other.immune).toBe(3.5)
    guest.game.dispose()
    f.game.dispose()
  })

  for (const mode of ['demolition','hide-and-seek'] as const) it(mode+' grants two charges to any outfit and enforces a 20 s respawn',async()=>{
    const target = player('guest')
    const f = await fixture([],[target])
    f.game.setMode(mode)
    if (mode==='hide-and-seek') {
      f.act({type:'start-round'})
      f.advance(91)
    }
    const launchers = f.game.getPowerUpSnapshot()!.slots.filter(s=>s.kind==='web-shooter')
    expect(launchers.length).toBeGreaterThanOrEqual(2)
    const [x,y,z] = launchers[0].position
    const from: Vec3 = [x,y-.89,z]
    f.bus.emit('avatar:profile',preset)
    f.advance(.01,pose([90,0,30]))
    f.act(web([90,0,30]))
    expect(f.game.getState().gear?.shot).toBeUndefined()
    f.bus.emit('avatar:profile',{...preset,presetId:'tech-hoodie'})
    target.pose = pose([x,from[1],z-6])
    f.advance(.01,pose(from))
    expect(f.game.getState().gear?.players.local.ammo).toBe(2)
    expect(f.game.getPowerUpSnapshot()!.slots.find(s=>s.id===launchers[0].id)?.respawnInSec).toBeCloseTo(20)
    f.act(web(from))
    expect(f.game.getState().gear?.players.guest).toMatchObject({root:1.8,immune:7.8})
    f.advance(.7,pose(from))
    f.act(web(from))
    expect(f.game.getState().gear?.players.local.ammo).toBe(0)
    f.advance(1,pose(from))
    f.act(web(from))
    expect(f.game.getState().gear?.shot).toBeUndefined()
    f.game.dispose()
  })

  it('rejects sanctuary, downed, ghost and invalid packet targets', async()=>{
    const target = player('guest',[40,0,4])
    const f = await fixture([],[target])
    f.bus.emit('avatar:profile',preset)
    for (const lifeState of ['ghost','downed'] as const) {
      target.pose.lifeState = lifeState
      f.advance(6,pose([40,0,10]))
      f.act(web([40,0,10]))
      expect(f.game.getState().gear?.shot?.hit).toBeUndefined()
    }
    target.pose=pose([0,0,10])
    f.advance(6,pose([0,0,20]))
    f.act(web([0,0,20]))
    expect(f.game.getState().gear?.shot).toBeUndefined()
    f.advance(6,pose([0,0,14]))
    f.act(web([0,0,14]))
    expect(f.game.getState().gear?.shot).toBeUndefined()
    const data = snapshot(f.game.getState(),1)
    data.gear!.pad=Infinity
    expect(isNetworkMessage({type:'snapshot',snapshot:data})).toBe(false)
    f.game.dispose()
  })
})

it('carries one extra byte only for equipped peers and accepts the new reliable profile',()=>{
  const remote = {...player('local'),...preset}
  expect(isNetworkMessage({type:'profile',profile:preset})).toBe(true)
  const plain=encodePose(remote)
  remote.pose.jetpackEquipped=remote.pose.jetpackThrusting=true
  const packed=encodePose(remote)
  expect(packed.length).toBe(plain.length+1)
  expect(decodePose(packed,'local')?.pose).toMatchObject({jetpackThrusting:true,jetpackEquipped:true})
  expect(decodePose(packed.subarray(0,packed.length-1),'local')).toBeNull()
})
