import { Box3, Color, Group, Mesh, PerspectiveCamera, Scene, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { BIKE_CENTERLINE, createCampusBikeRack } from '../gameplay/BikeRaceCourse'
import { PITCH } from '../gameplay/GearDisplay'
import { RaccoonMascot } from '../gameplay/RaccoonMascot'
import { pose } from '../gameplay/testFixture'
import { createAvatarSystem, raccoonFitsEquipment } from './index'

it('batches the rig, seats and resets the limbs and frees the face and accessories', async () => {
  const avatars = createAvatarSystem(new EventBus())
  const scene = new Scene()
  await avatars.init(scene,new PerspectiveCamera())
  await avatars.setLocalPreset('raccoon')
  const root = scene.getObjectByName('zakou-raccoon')!
  const rig = root.userData.parts
  expect(raccoonFitsEquipment(rig.root)).toBe(true)
  const meshes: Mesh[] = []
  root.traverse(node => { if (node instanceof Mesh) meshes.push(node) })
  expect(meshes.length).toBeLessThanOrEqual(10)
  const fur = (root.getObjectByName('body') as Mesh).geometry.getAttribute('color')
  const colors = new Set<number>()
  const tint = new Color()
  for (let i=0;i<fur.count;i++) colors.add(tint.fromBufferAttribute(fur,i).getHex())
  expect(colors.has(0xc88643)).toBe(false)
  expect(colors.has(0xede6dc)).toBe(true)
  expect(colors.has(0x31566b)).toBe(true)
  const freed = meshes.map(m => vi.spyOn(m.geometry,'dispose'))
  const stand = pose([146,-3.5,-50])
  avatars.updateLocal(stand,.1)
  const box = (name: string) => {
    root.updateMatrixWorld(true)
    return new Box3().setFromObject(root.getObjectByName(name)!,true)
  }
  expect(box('leftKnee').min.y).toBeCloseTo(-3.5,2)
  avatars.updateLocal({...stand,jetpackEquipped:true,hasMiejianguoHood:true,hasBackwardsGun:true},.1)
  expect(root.getObjectByName('face')!.visible).toBe(false)
  expect(box('hechenguang-gun').min.x).toBeGreaterThan(box('jetpack').max.x)
  // The neck connects inside the mask. The crimson collar must stay below its chin.
  const collarTop = rig.hips.getWorldPosition(new Vector3()).y + .414 + .055
  expect(box('miejianguo-hood').min.y).toBeGreaterThan(collarTop)
  expect(rig.torso.getObjectByName('backSocket').position.z).toBeGreaterThan(.4)
  const rack = createCampusBikeRack()
  avatars.setBike?.('local',rack.slots[0].bike)
  for (let i=0;i<12;i++) avatars.updateLocal({...stand,ridingBike:true,speed:5},1/60)
  expect(rig.hips.position.y).toBeCloseTo(1.26)
  expect(rig.leftLeg.rotation.x).not.toBe(rig.rightLeg.rotation.x)
  expect(root.getObjectByName('face')!.visible).toBe(true)
  for (let i=0;i<60;i++) avatars.updateLocal(stand,1/60)
  expect(rig.torso.rotation.x).toBeCloseTo(0,4)
  expect(rig.leftLeg.position.y).toBe(-.25)
  expect(rig.rightArm.scale.y).toBe(1)
  avatars.dispose()
  expect(freed.every(spy => spy.mock.calls.length === 1)).toBe(true)
  expect(scene.children).toHaveLength(0)
  rack.dispose()
})

it('keeps a grounded mascot clear of facilities and plays all three responses with hood priority', () => {
  const m = new RaccoonMascot(-3.531)
  const rack = createCampusBikeRack()
  expect(m.position.length()).toBeGreaterThan(60)
  for (const place of [PITCH,...BIKE_CENTERLINE,...rack.slots.map(s => s.position)])
    if (m.position.distanceTo(new Vector3(...place)) <= 6) throw Error('Occupied facility')
  expect(m.canInteract(m.position.clone().addScalar(1))).toBe(true)
  expect(m.canInteract(m.position.clone().add(new Vector3(4.1,0,0)))).toBe(false)
  const sound = {playZakouShout:vi.fn()}
  expect(m.interact('hnu-sakura',false,sound)).toBe('「杂口！！！」')
  expect(m.interact('raccoon',false,sound)).toBe('「好兄弟！一起杂口！！！」')
  expect(m.interact('raccoon',true,sound)).toBe('「灭建国来了？！杂口！！！」')
  expect(sound.playZakouShout).toHaveBeenCalledTimes(3)
  const body = m.root.getObjectByName('zakou-raccoon')!
  for (let i=0;i<10;i++) m.update(1/60,m.position)
  expect(body.position.y).toBeGreaterThan(.21)
  for (let i=0;i<16;i++) m.update(1/60,m.position)
  expect(body.position.y).toBeCloseTo(.032)
  m.dispose()
  expect(m.root.children).toHaveLength(0)
  rack.dispose()
})

it('integrates long-session gait and blends flight, waves, riding, gear and NPC turns without snapping', async () => {
  const avatars = createAvatarSystem(new EventBus()), scene = new Scene()
  const mascot = new RaccoonMascot()
  await avatars.init(scene,new PerspectiveCamera())
  await avatars.setLocalPreset('raccoon')
  const root = scene.getObjectByName('zakou-raccoon')!
  root.userData.animationTime = 5000
  const npc = mascot.root.getObjectByName('zakou-raccoon')!
  const joints = [root,npc].flatMap(r=>[...Object.values(r.userData.parts) as Group[],r.userData.tail as Group])
  joints.push(mascot.root)
  const prev = joints.map(j=>({q:j.quaternion.clone(),p:j.position.clone()}))
  const visitor = mascot.position.clone()
  let angle = 0, movement = 0
  for (let i=0;i<1200;i++) {
    const ridingBike = i>=600 && i<940
    const speed = ridingBike ? 29 : i<120 ? 0 : i<240 ? 4 : 9.6+Math.sin(i*.4)*1.3
    const flying = i>410 && i<540
    avatars.updateLocal({...pose(),speed,ridingBike,grounded:i<330 || i>540,
      jetpackEquipped:flying,jetpackThrusting:flying,emote:i>375 && i<530 ? 'zakou' : 'none',
      hasBackwardsGun:i>675 && i<990,hasMiejianguoHood:i>730 && i<890},1/60)
    visitor.x = mascot.position.x+3*Math.sin(i*.025)
    visitor.z = mascot.position.z+3*Math.cos(i*.025)
    if (i%300 === 60) mascot.interact('raccoon',false)
    mascot.update(1/60,visitor)
    joints.forEach((j,k)=>{
      const {q,p} = prev[k]
      if (i) {
        angle = Math.max(angle,j.quaternion.angleTo(q))
        movement = Math.max(movement,j.position.distanceTo(p))
      }
      q.copy(j.quaternion)
      p.copy(j.position)
    })
  }
  expect(angle).toBeLessThan(.14)
  expect(movement).toBeLessThan(.065)
  avatars.dispose()
  mascot.dispose()
})
