import { describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { createPhysicsWorld } from '../physics'
import { decodePose, encodePose } from '../network/PoseCodec'
import { isNetworkMessage, validAction } from '../network/Protocol'
import { DEFAULT_HIDE_SEEK_ARENAS } from './ArenaBoundary'
import { BikeRaceMode } from './BikeRaceMode'
import { fixture, player, pose, snapshot } from './testFixture'

describe('Wave 8 integration', () => {
  it('replaces pads with chests in every arena, opening once per host-approved visit', async () => {
    const f = await fixture([])
    f.game.setMode('hide-and-seek')
    for (const arena of DEFAULT_HIDE_SEEK_ARENAS) {
      f.act({type:'set-arena',arenaId:arena.id})
      const s = f.game.getState()
      expect(s.chests?.arenaId).toBe(arena.id)
      expect(s.chests?.slots).toHaveLength(16)
      expect(s.chests?.slots.filter(c=>c.rarity === 'mj-thunder')).toHaveLength(5)
      expect(s.powerUps?.slots).toHaveLength(0)
    }
    f.game.setMode('demolition')
    const state = f.game.getState()
    expect(state.chests?.slots).toHaveLength(31)
    const mj = state.chests!.slots.filter(c=>c.rarity === 'mj-thunder')
    expect(mj).toHaveLength(10)
    f.advance(.01,{...pose(mj[0].position),lifeState:'ghost'})
    expect(f.game.getState().gear?.players.local).toBeUndefined()
    f.advance(.01,pose(mj[0].position))
    f.act({type:'open-chest'})
    expect(f.game.getState().gear?.players.local.ammo).toBe(2)
    const result = snapshot(f.game.getState(),1)
    expect(isNetworkMessage({type:'snapshot',snapshot:result})).toBe(true)
    result.chests!.slots[0].respawnInSec = Infinity
    expect(isNetworkMessage({type:'snapshot',snapshot:result})).toBe(false)
    f.advance(20)
    expect(f.game.getState().chests!.slots.every(s=>s.active)).toBe(true)
    f.game.dispose()
  })

  it('resolves a backwards hit and a fish from accepted poses, shares immunity, and resets on a new round', async () => {
    const peer = player('guest',[150,0,5])
    const f = await fixture([], [peer])
    const random = vi.spyOn(Math,'random').mockReturnValue(3/2**32)
    f.game.setMode('demolition')
    random.mockRestore()
    expect(f.game.getState().chests?.seed).toBe(3)
    for (const i of [3,4,9]) f.advance(.01,pose(f.game.getState().chests!.slots[i].position))
    expect(f.game.getState()).toMatchObject({localHp:150,localMaxHp:150})
    const here = pose([150,0,0])
    f.advance(.01,here)
    f.act({type:'backward-gun'})
    expect(f.game.getState().memes?.effects.at(-1)).toMatchObject({type:'shot',target:'guest'})
    peer.pose.position = [150,0,-5]
    f.act({type:'throw-fish'})
    const wire = snapshot(f.game.getState(),2)
    expect(isNetworkMessage({type:'snapshot',snapshot:wire})).toBe(true)
    wire.memes!.fish[0].velocity[0] = NaN
    expect(isNetworkMessage({type:'snapshot',snapshot:wire})).toBe(false)
    f.advance(.3,here)
    const s = f.game.getState()
    expect(s.memes?.players.guest.stun).toBe(2.2)
    expect(s.gear?.players.guest.immune).toBe(8.2)
    const client = await fixture([], [player('local')],false)
    Object.assign(client.session,{ localId:'guest',hostId:'local' })
    client.bus.emit('network:session',client.session)
    client.game.applySnapshot(snapshot(s,3,'local'))
    expect(client.game.canTeleportNow()).toBe(false)
    expect(client.game.modifyMovement({forward:1,right:1,sprint:true,jump:true,yaw:0,pitch:0,
      jetpack:{thrust:true,ceiling:28,airSpeed:1}})).toMatchObject({forward:0,right:0,rooted:true,jetpack:{thrust:false}})
    client.game.dispose()
    f.act({type:'brawl-start'})
    expect(f.game.getState().memes?.players).toEqual({})
    expect(f.game.getState().localMaxHp).toBe(100)
    f.game.dispose()
  })

  it('encodes rider and equipment flags without trusting hit, inventory or position requests', () => {
    const peer = player('p')
    Object.assign(peer.pose,{ ridingBike:true,bikeColor:'meituan-yellow',bikeBoosting:true,bikeSteer:.25,
      hasMiejianguoHood:true,hasBackwardsGun:true,vomitStunned:true })
    const bytes = encodePose(peer)
    expect(decodePose(bytes,'p')?.pose).toMatchObject(peer.pose)
    expect(decodePose(bytes.slice(0,-1),'p')).toBeNull()
    expect(validAction({type:'throw-fish',hit:'other'})).toBe(false)
    expect(validAction({type:'open-chest',loot:'jetpack'})).toBe(false)
    expect(validAction({type:'bike-input',round:1,sequence:1,input:{forward:Infinity}})).toBe(false)
  })

  it('keeps the last accepted race progress and remaining boost through promotion', () => {
    const host = new BikeRaceMode({localId:'a',aiCount:0})
    const guest = new BikeRaceMode({localId:'b',role:'client',aiCount:0})
    const players = ['a','b'].map(id=>({id,name:id,bikeColor:'hello-blue' as const}))
    host.start(players)
    host.update(3)
    host.submitInput('b',1,1,{forward:1,sprint:true})
    host.update(.4)
    const state = host.snapshot()
    expect(guest.applySnapshot(state)).toBe(true)
    guest.promote()
    guest.reconcile(players.slice(1))
    guest.update(.25,{forward:1})
    const next = guest.snapshot()
    expect(next.racers).toHaveLength(1)
    expect(next.racers[0].boosting).toBe(true)
    expect(next.racers[0].distance).toBeGreaterThan(state.racers[0].distance!)
    expect(next.elapsedSec).toBeCloseTo(.65)
    expect(guest.applySnapshot(state)).toBe(false)
    guest.dispose()
    host.dispose()
  })

  it('sweeps a second rider into a wall without moving the local controller or occluding queries', async () => {
    const bus = new EventBus()
    const physics = createPhysicsWorld(bus)
    await physics.init()
    physics.registerStaticBox('ground',[0,-.5,0],[30,.5,30])
    physics.registerStaticBox('wall',[0,2,-5],[5,2,.06])
    physics.teleportPlayer([7,.03,0])
    const moved = vi.fn()
    bus.on('physics:teleported',moved)
    const rider = physics.createRiderMotor()
    rider.teleportPlayer([0,.03,0])
    const input = {forward:1,right:0,yaw:0,sprint:true,jump:false}
    for (let i=0;i<65;i++) {
      rider.stepPlayer(input,1/60)
      physics.step(1/60)
    }
    expect(rider.stepPlayer(input,0).position[2]).toBeGreaterThan(-5)
    expect(rider.stepPlayer(input,0).position[2]).toBeLessThan(-4)
    expect(physics.raycast([0,1,0],[0,0,-1],8)?.entityId).toBe('wall')
    expect(physics.stepPlayer(input,0).position[0]).toBe(7)
    expect(moved).not.toHaveBeenCalled()
    rider.dispose()
    rider.dispose()
    physics.dispose()
  })
})
