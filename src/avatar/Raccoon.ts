import { ConeGeometry, Group, SphereGeometry, TorusGeometry, type BufferGeometry } from 'three'
import { Model } from '../core/Model'
import type { Vec3 } from '../types/world'

const fur = 0x7c746e, furLight = 0x9c9288, cream = 0xede6dc, charcoal = 0x34343a
const white = 0xffffff, eye = 0x8de7ff, vest = 0x31566b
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
  mesh(new SphereGeometry(.19, 12, 8), cream, torso, [0,.405,0], [1,1.3,1])
  mesh(new TorusGeometry(.201,.055,8,20).rotateX(Math.PI/2), 0xb91c3c, torso, [0,.414,0])
  mesh(new SphereGeometry(.047,12,8), 0xffcc69, torso, [0,.386,-.245])
  mesh(new SphereGeometry(.29, 16, 12), furLight, head, [0, 0, 0], [1.05, 1, .95])
  mesh(new SphereGeometry(.111, 16, 10), cream, head, [0,-.095,-.255], [1.12,.74,.62])
  mesh(new SphereGeometry(.042, 12, 8), charcoal, head, [0,-.073,-.323], [1.24,.8,.65])
  for (const s of [-1, 1]) {
    mesh(new ConeGeometry(.105, .25, 8), white, hairSwing, [s * .2, .2, .01], [1, 1, .35])
    mesh(new ConeGeometry(.07, .18, 8), charcoal, hairSwing, [s * .2, .2, -.01], [1, 1, .4])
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
    const name = joint === hairSwing ? 'ears' : joint === head ? 'face' : joint === torso ? 'body' : joint.name+'-fur'
    joint.add(model.build(name))
  }
  root.userData.parts = parts
  root.userData.raccoon = true
  root.userData.tail = tail
  return root
}

export function animateRaccoon(root: Group, dt: number, speed = 0, emote = 'none', grounded = true) {
  const state = root.userData
  const parts = state.parts as Record<string, Group> | undefined
  if (!parts) return
  dt = Number.isFinite(dt) ? Math.max(0,Math.min(.05,dt)) : 0
  const blend = (key: string, target: number, rate: number) => {
    const prev = state[key] ?? 0
    return state[key] = prev + (target-prev)*(1-Math.exp(-rate*dt))
  }
  const run = blend('gait', Number.isFinite(speed) ? Math.min(1,Math.abs(speed)/8) : 0, 10)
  const air = blend('airborne', grounded ? 0 : 1, 11)
  const wave = blend('wave', emote === 'wave' || emote === 'zakou' ? 1 : 0, 3.4)
  const pack = blend('packBlend', state.pack?.root.visible ? 1 : 0, 8)
  // Integrate angular velocity. Scaling the entire clock by changing speed
  // caused phase discontinuities that grew with the length of the session.
  const t = state.animationTime = (state.animationTime ?? 0) + dt
  const stride = state.stride = (state.stride ?? 0) + dt*(6+run*5)
  const wag = state.wag = (state.wag ?? 0) + dt*(2.7+run+wave*2)
  const walk = run*(1-air)
  parts.hips.position.set(0,.72 + .022*walk*Math.sin(stride)**2,0)
  parts.hips.rotation.set(0,0,0)
  parts.torso.rotation.x = -.09*run - .12*air*pack
  parts.torso.scale.y = 1+.009*Math.sin(t*2.2)
  parts.head.rotation.set(0,0,Math.sin(t*2.4)*.035)
  parts.hairSwing.rotation.z = Math.sin(t*3.1)*.055
  for (const side of [-1, 1]) {
    const key = side < 0 ? 'left' : 'right'
    const arm = parts[key+'Arm'], leg = parts[key+'Leg']
    const lift = side > 0 ? wave : 0
    const swing = side*Math.sin(stride)*walk
    arm.rotation.set(-swing*.34*(1-lift),0,side*(.07+.24*air)+lift*(1.98+.22*Math.sin(t*6)))
    leg.rotation.x = swing*.44 + air*.35
    parts[key+'Knee'].rotation.x = -.48*air
  }
  const tail = state.tail as Group
  tail.position.y = -.14-.14*pack
  tail.rotation.set(-.11,-.36-.78*pack,Math.sin(wag)*(.15+.11*wave))
}

export function raccoonFitsEquipment(root: Group): boolean {
  return !!root.userData.raccoon && !!root.getObjectByName('fluffy-striped-tail') && !!root.getObjectByName('rightArm')
}
