import { ConeGeometry, Group, Mesh, MeshToonMaterial, SphereGeometry, TorusGeometry } from 'three'
import type { Vec3 } from '../types/world'

const fur = 0x7c746e, furLight = 0x9c9288, cream = 0xede6dc, charcoal = 0x34343a
const white = 0xffffff, eye = 0x8de7ff, vest = 0x31566b, pouch = 0xc88643
const mesh = (geometry: any, color: number, parent: Group, name: string, position: Vec3, scale?: Vec3) => {
  const item = new Mesh(geometry, new MeshToonMaterial({ color }))
  item.name = name
  item.position.set(...position)
  if (scale) item.scale.set(...scale)
  item.castShadow = item.receiveShadow = true
  parent.add(item)
  return item
}

/** A fully procedural, low-poly campus raccoon. Resources are owned by the root. */
export function buildRaccoon(): Group {
  const root = new Group()
  root.name = 'zakou-raccoon'
  root.userData.presetId = 'raccoon'
  const hips = new Group(); hips.name = 'hips'; hips.position.y = .72; root.add(hips)
  const torso = new Group(); torso.name = 'torso'; hips.add(torso)
  const head = new Group(); head.name = 'head'; head.position.y = .78; torso.add(head)
  const hairSwing = new Group(); hairSwing.name = 'hairSwing'; head.add(hairSwing)
  const parts: Record<string, Group> = { root, hips, torso, head, hairSwing }
  mesh(new SphereGeometry(.34, 16, 12), fur, torso, 'body', [0, .04, 0], [1, 1.12, .86])
  mesh(new SphereGeometry(.25, 16, 10), cream, torso, 'belly-patch', [0, -.02, -.275], [1, 1.12, .22])
  mesh(new TorusGeometry(.25, .028, 6, 12), vest, torso, 'tactical-harness', [0, .1, -.22])
  mesh(new SphereGeometry(.1, 12, 8), pouch, torso, 'utility-pouch', [.2, -.12, -.3], [1.2, .7, .55])
  mesh(new SphereGeometry(.29, 16, 12), furLight, head, 'raccoon-head', [0, 0, 0], [1.05, 1, .95])
  mesh(new SphereGeometry(.16, 12, 8), charcoal, head, 'bandit-mask', [0, .01, -.245], [1.45, .62, .14])
  for (const s of [-1, 1]) {
    mesh(new ConeGeometry(.105, .25, 8), white, head, `${s < 0 ? 'left' : 'right'}-ear-rim`, [s * .2, .2, .01], [1, 1, .35])
    mesh(new ConeGeometry(.07, .18, 8), charcoal, head, `${s < 0 ? 'left' : 'right'}-ear`, [s * .2, .2, -.01], [1, 1, .4])
    mesh(new SphereGeometry(.055, 10, 8), eye, head, `${s < 0 ? 'left' : 'right'}-anime-eye`, [s * .105, .01, -.31], [1, 1.15, .3])
    mesh(new SphereGeometry(.026, 8, 6), charcoal, head, `${s < 0 ? 'left' : 'right'}-pupil`, [s * .105, .01, -.323], [1, 1, .25])
    mesh(new SphereGeometry(.09, 12, 8), white, head, `${s < 0 ? 'left' : 'right'}-cheek`, [s * .16, -.105, -.24], [1, .72, .28])
    const arm = new Group(); arm.name = `${s < 0 ? 'left' : 'right'}Arm`; arm.position.set(s * .25, .38, 0); torso.add(arm); parts[arm.name] = arm
    mesh(new SphereGeometry(.09, 10, 8), fur, arm, `${arm.name}-paw`, [0, -.3, -.02], [1, 1.4, 1])
    const leg = new Group(); leg.name = `${s < 0 ? 'left' : 'right'}Leg`; leg.position.set(s * .1, -.25, 0); hips.add(leg); parts[leg.name] = leg
    const knee = new Group(); knee.name = `${s < 0 ? 'left' : 'right'}Knee`; knee.position.y = -.28; leg.add(knee); parts[knee.name] = knee
    mesh(new SphereGeometry(.105, 10, 8), charcoal, knee, `${knee.name}-foot`, [0, -.12, -.07], [1.1, .65, 1.3])
  }
  const eyes = new Group(); eyes.name = 'eyes'; head.add(eyes)
  const tail = new Group(); tail.name = 'fluffy-striped-tail'; tail.position.set(0, .18, .34); root.add(tail)
  for (let i = 0; i < 6; i++) {
    const segment = mesh(new SphereGeometry(.18 - i * .012, 12, 8), i % 2 ? furLight : charcoal, tail, `tail-ring-${i + 1}`, [Math.sin(i * .24) * .14, i * .12, Math.cos(i * .24) * .16], [1, 1.1, .8])
    segment.rotation.x = -.22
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
  parts.hips.position.y = .72 + Math.abs(bounce) * .025
  parts.head.rotation.z = Math.sin(t * 2.4) * .035
  parts.hairSwing.rotation.z = Math.sin(t * 3.1) * .08
  for (const side of [-1, 1]) {
    const arm = parts[side < 0 ? 'leftArm' : 'rightArm']
    const leg = parts[side < 0 ? 'leftLeg' : 'rightLeg']
    arm.rotation.z = (emote === 'wave' || emote === 'zakou') && side > 0 ? 2.2 + Math.sin(t * 9) * .3 : side * .12 * bounce
    leg.rotation.x = side * Math.sin(t * 8) * Math.min(1, speed / 8) * .25
  }
  const tail = root.userData.tail as Group | undefined
  if (tail) { tail.rotation.z = Math.sin(t * (5 + speed * .4)) * (.12 + Math.min(1, speed / 8) * .18); tail.rotation.x = -.12 - Math.min(1, speed / 8) * .22 }
}

export function raccoonFitsEquipment(root: Group): boolean {
  return !!root.userData.raccoon && !!root.getObjectByName('fluffy-striped-tail') && !!root.getObjectByName('rightArm')
}
