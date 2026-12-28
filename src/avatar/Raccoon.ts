import { ConeGeometry, Group, SphereGeometry, TorusGeometry, type BufferGeometry } from 'three'
import { Model } from '../core/Model'
import type { Vec3 } from '../types/world'

const fur = 0x7c746e, furLight = 0x9c9288, cream = 0xede6dc, charcoal = 0x34343a
const white = 0xffffff, eye = 0x8de7ff, vest = 0x31566b, pouch = 0xc88643
/** A fully procedural, low-poly campus raccoon. Resources are owned by the root. */
export function buildRaccoon(): Group {
  // One batch per animated joint, including facial details and the six tail rings.
  const batches = new Map<Group,Model>()
  function mesh(geometry: BufferGeometry, color: number, parent: Group, position: Vec3, scale?: Vec3) {
    const model = batches.get(parent) ?? new Model()
    batches.set(parent,model)
    if (scale) geometry.scale(...scale)
    model.add(geometry,color,position)
  }
  const root = new Group()
  root.name = 'zakou-raccoon'
  root.userData.presetId = 'raccoon'
  const hips = new Group(); hips.name = 'hips'; hips.position.y = .72; root.add(hips)
  const torso = new Group(); torso.name = 'torso'; hips.add(torso)
  const head = new Group(); head.name = 'head'; head.position.y = .78; torso.add(head)
  const hairSwing = new Group(); hairSwing.name = 'hairSwing'; head.add(hairSwing)
  const parts: Record<string, Group> = { root, hips, torso, head, hairSwing }
  mesh(new SphereGeometry(.34, 16, 12), fur, torso, [0, .04, 0], [1, 1.12, .86])
  mesh(new SphereGeometry(.25, 16, 10), cream, torso, [0, -.02, -.275], [1, 1.12, .22])
  mesh(new TorusGeometry(.25, .028, 6, 12), vest, torso, [0, .1, -.22])
  mesh(new SphereGeometry(.1, 12, 8), pouch, torso, [.2, -.12, -.3], [1.2, .7, .55])
  mesh(new SphereGeometry(.19, 12, 8), cream, torso, [0,.405,0], [1,1.3,1])
  mesh(new TorusGeometry(.201,.055,8,20).rotateX(Math.PI/2), 0xb91c3c, torso, [0,.414,0])
  mesh(new SphereGeometry(.047,12,8), 0xffcc69, torso, [0,.386,-.245])
  mesh(new SphereGeometry(.29, 16, 12), furLight, head, [0, 0, 0], [1.05, 1, .95])
  mesh(new SphereGeometry(.111, 16, 10), cream, head, [0,-.095,-.255], [1.12,.74,.62])
  mesh(new SphereGeometry(.042, 12, 8), charcoal, head, [0,-.073,-.323], [1.24,.8,.65])
  for (const s of [-1, 1]) {
    mesh(new ConeGeometry(.105, .25, 8), white, head, [s * .2, .2, .01], [1, 1, .35])
    mesh(new ConeGeometry(.07, .18, 8), charcoal, head, [s * .2, .2, -.01], [1, 1, .4])
    mesh(new SphereGeometry(.14,16,10).rotateZ(s*.22), charcoal, head, [s*.115,.015,-.234], [1,.75,.49])
    mesh(new SphereGeometry(.021,8,6),white,head,[s*.105-.012,.034,-.332])
    mesh(new SphereGeometry(.055, 10, 8), eye, head, [s * .105, .01, -.31], [1, 1.15, .3])
    mesh(new SphereGeometry(.026, 8, 6), charcoal, head, [s * .105, .01, -.323], [1, 1, .25])
    mesh(new SphereGeometry(.09, 12, 8), white, head, [s * .16, -.105, -.24], [1, .72, .28])
    const arm = new Group(); arm.name = `${s < 0 ? 'left' : 'right'}Arm`; arm.position.set(s * .302, .31, 0); torso.add(arm); parts[arm.name] = arm
    mesh(new SphereGeometry(.092, 10, 8), fur, arm, [0,-.14,0], [1,2.36,1])
    mesh(new SphereGeometry(.09, 10, 8), charcoal, arm, [0, -.3, -.02], [1, 1.4, 1])
    const leg = new Group(); leg.name = `${s < 0 ? 'left' : 'right'}Leg`; leg.position.set(s * .14, -.25, 0); hips.add(leg); parts[leg.name] = leg
    const knee = new Group(); knee.name = `${s < 0 ? 'left' : 'right'}Knee`; knee.position.y = -.28; leg.add(knee); parts[knee.name] = knee
    mesh(new SphereGeometry(.107, 12, 8), fur, leg, [0,-.125,0],[1,1.95,1])
    mesh(new SphereGeometry(.09, 10, 8), charcoal, knee,[0,-.055,0],[1,1.45,1])
    mesh(new SphereGeometry(.105, 10, 8), charcoal, knee, [0, -.12, -.07], [1.1, .65, 1.3])
  }
  const eyes = new Group(); eyes.name = 'eyes'; head.add(eyes)
  const tail = new Group(); tail.name = 'fluffy-striped-tail'; tail.position.set(0,-.14,.22); hips.add(tail)
  for (let i = 0; i < 6; i++) {
    const r = .145 + .028 * Math.sin(i*.67)
    mesh(new SphereGeometry(r,12,8), i % 2 ? furLight : charcoal, tail,
      [-.045*i, .022*i*i, .08+.136*i], [1,1.04,1.1])
  }
  for (const [joint,model] of batches) {
    const name = joint === head ? 'face' : joint === torso ? 'body' : joint.name+'-fur'
    joint.add(model.build(name))
  }
  root.userData.parts = parts
  root.userData.raccoon = true
  root.userData.tail = tail
  return root
}

export function animateRaccoon(root: Group, dt: number, speed = 0, emote = 'none') {
  const parts = root.userData.parts as Record<string, Group> | undefined
  if (!parts) return
  const t = (root.userData.animationTime = (root.userData.animationTime ?? 0) + dt)
  const bounce = Math.sin(t * (6 + speed))
  parts.hips.position.y = .72 + Math.abs(bounce) * .025 * Math.min(1,speed)
  parts.torso.rotation.x = 0
  parts.head.rotation.z = Math.sin(t * 2.4) * .035
  parts.hairSwing.rotation.z = Math.sin(t * 3.1) * .08
  for (const side of [-1, 1]) {
    const arm = parts[side < 0 ? 'leftArm' : 'rightArm']
    const leg = parts[side < 0 ? 'leftLeg' : 'rightLeg']
    arm.rotation.x = 0
    leg.position.y = -.25
    parts[side < 0 ? 'leftKnee' : 'rightKnee'].rotation.x = 0
    arm.rotation.z = (emote === 'wave' || emote === 'zakou') && side > 0 ? 2.2 + Math.sin(t * 9) * .3 : side * .12 * bounce
    leg.rotation.x = side * Math.sin(t * 8) * Math.min(1, speed / 8) * .25
  }
  const tail = root.userData.tail as Group | undefined
  if (tail) {
    const wag = emote === 'zakou'
    const pack = root.userData.pack?.root.visible
    tail.position.y = pack ? -.28 : -.14
    tail.rotation.y = pack ? -1.14 : -.36
    tail.rotation.z = Math.sin(t * (wag ? 15 : 5 + speed * .4)) * (wag ? .42 : .16)
    tail.rotation.x = -.11
  }
}

export function raccoonFitsEquipment(root: Group): boolean {
  return !!root.userData.raccoon && !!root.getObjectByName('fluffy-striped-tail') && !!root.getObjectByName('rightArm')
}
