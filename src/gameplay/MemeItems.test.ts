import { Group, Scene, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../types/world'
import { Gear } from './Gear'
import { MemeItems, type MemeActor } from './MemeItems'
import { fixture, pose } from './testFixture'

const origin: Vec3 = [150,1.5,0], aim: Vec3 = [0,0,-1]
const actor = (id: string, z: number, x = 150): MemeActor => ({id,position:[x,0,z],alive:true})

describe('hood', () => {
  it('adds 50 actual and maximum HP once, even on an injured actor, then pops on depletion, death or reset', () => {
    const scene = new Scene(), head = new Group(), torso = new Group()
    const m = new MemeItems('demolition',{scene})
    m.bindAvatar('p',head,torso)
    expect(m.grant('p','miejianguo-hood')).toBe(true)
    expect(m.health('p',63)).toEqual({hp:113,maxHp:150})
    expect(m.blockShotgun('p')).toBe(false)
    expect(m.absorbDamage('p',38)).toBe(0)
    expect(m.grant('p','miejianguo-hood')).toBe(false)
    expect(m.health('p',63)).toEqual({hp:75,maxHp:150})
    expect(m.absorbDamage('p',22)).toBe(10)
    expect(m.health('p',63)).toEqual({hp:63,maxHp:100})
    expect(head.children).toHaveLength(0)
    expect(scene.getObjectByName('hood-shards')).toBeDefined()
    m.update(.6)
    expect(scene.children).toHaveLength(0)
    m.grant('p','miejianguo-hood')
    m.update(.01,[{...actor('p',0),lifeState:'downed'}])
    expect(m.inventory('p').hoodHp).toBe(0)
    expect(scene.getObjectByName('hood-shards')).toBeDefined()
    m.grant('p','miejianguo-hood')
    m.reset()
    expect(m.inventory('p').hoodHp).toBe(0)
    expect(head.children).toHaveLength(0)
    expect(scene.getObjectByName('hood-shards')).toBeDefined()
    m.update(.5)
    expect(scene.children).toHaveLength(0)
    m.dispose()
  })

  it('blocks one aggregated shotgun blast without granting HP in hide-and-seek', () => {
    const toast = vi.fn(), m = new MemeItems('hide-and-seek',{toast})
    m.grant('bot','miejianguo-hood')
    expect(m.health('bot',100)).toEqual({hp:100,maxHp:100})
    expect(m.blockShotgun('bot',origin)).toBe(true)
    expect(m.blockShotgun('bot',origin)).toBe(false)
    expect(toast).toHaveBeenCalledExactlyOnceWith('bot','🪖 灭建国的头套替你挡下一枪！')
    m.dispose()
  })
})

describe('backward gun', () => {
  it('reverses arbitrary 3D aim, kicks forward, hits nearest behind, and enforces charges and cooldown', () => {
    const damage = vi.fn(), impulse = vi.fn(), toast = vi.fn()
    const m = new MemeItems('demolition',{damage,impulse,toast})
    const targets = [actor('front',-2),actor('far',13),actor('near',6),actor('self',0)]
    m.grant('self','hechenguang-gun')
    expect(m.fireBackwardGun('self',origin,[0,0,0],targets)).toBeUndefined()
    const first = m.fireBackwardGun('self',origin,aim,targets)!
    expect(first.hit).toMatchObject({id:'near',damage:38,slowSec:0})
    expect(first.hit!.impulse[2]).toBeGreaterThan(0)
    expect(first.recoil[2]).toBeLessThan(0)
    expect(impulse).toHaveBeenCalledTimes(2)
    expect(damage).toHaveBeenCalledExactlyOnceWith('self','near',38)
    expect(toast).toHaveBeenCalledWith('self','💥 贺晨光的枪：子弹往背后飞啦！')
    m.update(.699)
    expect(m.fireBackwardGun('self',origin,aim,targets)).toBeUndefined()
    m.update(.001)
    for (const forward of [[3,4,0],[-2,1,-2],[0,0,-1]] as Vec3[]) {
      const shot = m.fireBackwardGun('self',origin,forward,[actor('too-far',29)])!
      expect(new Vector3(...shot.direction).dot(new Vector3(...forward).normalize())).toBeCloseTo(-1,12)
      expect(new Vector3(...shot.to).distanceTo(new Vector3(...origin))).toBeCloseTo(28)
      expect(shot.hit).toBeUndefined()
      m.update(.7)
    }
    expect(m.fireBackwardGun('self',origin,aim,targets)).toBeUndefined()
    m.dispose()
  })

  it('ignores team, downed and ghost bodies, and slows a pursuing seeker for 1.5s', () => {
    const shooter: MemeActor = {...actor('me',0),role:'hider'}
    const m = new MemeItems('hide-and-seek')
    m.grant('me','hechenguang-gun')
    const result = m.fireBackwardGun('me',origin,aim,[
      shooter,{...actor('friend',2),role:'hider'},{...actor('down',3),lifeState:'downed'},
      {...actor('ghost',4),lifeState:'ghost'},{...actor('seeker',7),role:'seeker'},
    ])!
    expect(result.hit).toMatchObject({id:'seeker',slowSec:1.5,damage:0})
    expect(result.hit!.impulse[2]).toBeGreaterThan(10)
    const input = {forward:1,right:0,jump:false,sprint:true,yaw:0,speedMultiplier:1.25}
    expect(m.movement('seeker',input).speedMultiplier).toBeLessThan(1)
    m.update(1.5)
    expect(m.movement('seeker',input)).toEqual(input)
    m.dispose()
  })

  it('stops the trace at world geometry', () => {
    const m = new MemeItems('demolition',{physics:{raycast:() => ({distance:3,point:[150,1.5,3],normal:[0,0,-1]})}})
    m.grant('p','hechenguang-gun')
    const shot = m.fireBackwardGun('p',origin,aim,[actor('bot',6)])!
    expect(shot.hit).toBeUndefined()
    expect(shot.to).toEqual([150,1.5,3])
    m.dispose()
  })
})

describe('vinegar fish and shared control immunity', () => {
  it('anchors bubbles to a solo target and releases them on despawn and reset', () => {
    const scene = new Scene(), items = new MemeItems('demolition',{scene})
    const bot = new Group()
    bot.userData.peerId = 'student'
    bot.position.set(150,0,-6)
    items.grant('me','westlake-fish')
    items.throwFish('me',origin,aim)
    items.update(.3,[actor('student',-6)])
    items.syncBotEffects([bot])
    expect(scene.getObjectByName('vinegar-vomit')?.parent?.position.y).toBe(1.49)
    items.syncBotEffects([])
    expect(scene.getObjectByName('vinegar-vomit')).toBeUndefined()
    items.syncBotEffects([bot])
    items.reset()
    expect(scene.children).toHaveLength(0)
    items.dispose()
  })

  it('uses ballistic flight, splash, 2.2s hard control, 6s post-release immunity and two throws', () => {
    const scene = new Scene(), toast = vi.fn(), m = new MemeItems('demolition',{scene,toast})
    const targets: MemeActor[] = [actor('a',-6),actor('near',-6,151.8),actor('far',-6,152.1),
      {...actor('down',-6),lifeState:'downed'},{...actor('ghost',-6),lifeState:'ghost'},actor('me',0)]
    const head = new Group(), torso = new Group()
    m.bindAvatar('a',head,torso)
    m.grant('me','westlake-fish')
    expect(m.throwFish('me',origin,aim)).toBe(true)
    m.update(.1,targets)
    const f = m.getSnapshot().fish[0]
    expect(f.position[2]).toBeCloseTo(-2)
    expect(f.position[1]).toBeCloseTo(1.42)
    expect(scene.getObjectByName('westlake-fish')).toBeDefined()
    m.update(.2,targets)
    expect(m.getSnapshot().fish).toHaveLength(0)
    expect(m.inventory('a')).toMatchObject({stun:2.2,immune:8.2})
    expect(m.inventory('near').stun).toBe(2.2)
    for (const id of ['down','ghost','far','me']) expect(m.inventory(id).stun).toBe(0)
    expect(toast).toHaveBeenCalledWith('a','🤮 被西湖醋鱼砸脸了！呕吐硬控 2.2 秒')
    const input = {forward:1,right:1,jump:true,sprint:true,yaw:0,jetpack:{thrust:true,ceiling:28,airSpeed:1}}
    expect(m.movement('a',input)).toMatchObject({rooted:true,jump:false,forward:0,right:0,jetpack:{thrust:false}})
    expect(m.canTeleport('a')).toBe(false)
    expect(torso.rotation.x).toBeLessThan(-.3)
    expect(head.getObjectByName('dizzy-stars')).toBeDefined()
    m.update(2.2)
    expect(torso.rotation.x).toBe(0)
    expect(m.canTeleport('a')).toBe(true)
    expect(m.inventory('a').immune).toBeCloseTo(6)
    expect(m.throwFish('me',origin,aim)).toBe(true)
    expect(m.throwFish('me',origin,aim)).toBe(false)
    m.update(.3,targets)
    expect(m.inventory('a').stun).toBe(0)
    m.update(5.7)
    expect(m.inventory('a').immune).toBe(0)
    m.dispose()
    expect(scene.children).toHaveLength(0)
  })

  it('shares the real Gear web clock in both directions', async () => {
    const f = await fixture([],[],true,[])
    const gear = new Gear(f.context,f.bus,'demolition')
    const m = new MemeItems('demolition',{gear,physics:f.physics})
    const actors = [actor('local',0),actor('bot',-6)]
    const player = pose(actors[0].position)
    const web = () => gear.shoot('local',{origin,direction:aim},actors,player)
    gear.giveWeb('local')
    m.grant('local','westlake-fish')
    m.throwFish('local',origin,aim)
    m.update(.3,actors)
    expect(gear.snapshot().players.bot.immune).toBe(8.2)
    expect(web()).toBe(true)
    expect(gear.snapshot().shot?.hit).toBeUndefined()
    gear.update(8.2,player,actors)
    m.update(8.2,actors)
    expect(web()).toBe(true)
    expect(gear.snapshot().shot?.hit).toBe('bot')
    gear.update(1.8,player,actors)
    m.throwFish('local',origin,aim)
    m.update(.3,actors)
    expect(m.inventory('bot').stun).toBe(0)
    m.dispose(); gear.dispose(); f.game.dispose()
  })

  it('fails closed at the statue, heritage buildings and swept crossings', () => {
    const m = new MemeItems('demolition')
    m.grant('p','hechenguang-gun')
    m.grant('p','westlake-fish')
    for (const p of [[0,60,0],[14,2,64],[-112,1,-60],[83,1,-15]] as Vec3[]) {
      expect(m.throwFish('p',p,aim)).toBe(false)
      expect(m.fireBackwardGun('p',p,aim,[])).toBeUndefined()
    }
    expect(m.fireBackwardGun('p',[17,1,0],[1,0,0],[])).toBeUndefined()
    expect(m.inventory('p')).toMatchObject({shots:4,throws:2})
    m.throwFish('p',[100,1.5,-15],[-1,0,0])
    m.update(1.8,[actor('protected',-15,83)])
    expect(m.inventory('protected').stun).toBe(0)
    expect(m.getSnapshot().fish).toHaveLength(0)
    m.dispose()
  })

  it('splashes off the floor without stunning a bot behind a solid wall', () => {
    const m = new MemeItems('demolition',{physics:{raycast:([x,y,z],[dx,dy,dz],distance) => {
      const t = x > 151 && dx < 0 ? (151-x)/dx : dy < 0 ? -y/dy : Infinity
      if (t < 0 || t > distance) return null
      return {point:[x+t*dx,y+t*dy,z+t*dz],normal:[0,1,0],distance:t}
    }}})
    m.grant('p','westlake-fish')
    m.throwFish('p',origin,aim)
    m.update(.8,[actor('clear',-8.6,149),actor('blocked',-8.6,151.5)])
    expect(m.inventory('clear').stun).toBe(2.2)
    expect(m.inventory('blocked').stun).toBe(0)
    m.dispose()
  })

  it('round-trips in-flight projectiles, timers and visuals without replaying damage or toasts', () => {
    const host = new MemeItems('demolition')
    const scene = new Scene(), damage = vi.fn(), toast = vi.fn()
    const peer = new MemeItems('demolition',{isHost:() => false,scene,damage,toast})
    host.grant('p','hechenguang-gun')
    host.grant('p','westlake-fish')
    host.fireBackwardGun('p',origin,aim,[actor('bot',6)])
    host.throwFish('p',origin,aim)
    host.update(.1)
    const snap = JSON.parse(JSON.stringify(host.getSnapshot()))
    peer.applySnapshot(snap)
    peer.applySnapshot(snap)
    expect(peer.getSnapshot()).toEqual(host.getSnapshot())
    expect(toast).toHaveBeenCalledTimes(1)
    expect(damage).not.toHaveBeenCalled()
    expect(peer.throwFish('p',origin,aim)).toBe(false)
    expect(peer.grant('p','miejianguo-hood')).toBe(false)
    host.update(.25,[actor('bot',-6)])
    peer.applySnapshot(host.getSnapshot())
    expect(peer.inventory('bot').stun).toBe(2.2)
    peer.reset()
    expect(peer.getSnapshot()).toMatchObject({players:{},fish:[],effects:[]})
    expect(scene.children).toHaveLength(0)
    host.dispose(); peer.dispose()
  })
})
