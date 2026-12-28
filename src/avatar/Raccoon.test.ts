import { Box3, Mesh, PerspectiveCamera, Scene, Vector3 } from 'three'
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
  expect(meshes.length).toBeLessThanOrEqual(9)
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
  avatars.updateLocal({...stand,ridingBike:true,speed:5},.12)
  expect(rig.hips.position.y).toBeCloseTo(1.26)
  expect(rig.leftLeg.rotation.x).not.toBe(rig.rightLeg.rotation.x)
  expect(root.getObjectByName('face')!.visible).toBe(true)
  avatars.updateLocal(stand,.1)
  expect(rig.torso.rotation.x).toBe(0)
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
  m.update(.17,m.position)
  expect(body.position.y).toBeGreaterThan(.21)
  m.update(.3,m.position)
  expect(body.position.y).toBeCloseTo(.032)
  m.dispose()
  expect(m.root.children).toHaveLength(0)
  rack.dispose()
})
