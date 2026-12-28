import {
  BackSide, CatmullRomCurve3, CylinderGeometry, DataTexture, Group, MathUtils,
  Mesh, MeshBasicMaterial, MeshToonMaterial, NearestFilter, RGBAFormat, SphereGeometry,
  TorusGeometry, TubeGeometry, Vector3,
} from 'three'
import { spider, waddle } from './ThunderSpider'
import { INK_WIDTH, PleatedSkirt } from './PleatedSkirt'
import { bindRightHandSocket } from './RightHandSocket'
import { animateRaccoon, buildRaccoon } from './Raccoon'
import { Model, TAU } from '../gameplay/geometry'
import type { AvatarPresetId, EmoteId } from '../types/avatar'
import type { Vec3 } from '../types/world'

const ramp = new DataTexture(new Uint8Array([
  60, 60, 60, 255, 124, 124, 124, 255, 205, 205, 205, 255, 255, 255, 255, 255,
]), 4, 1, RGBAFormat)
ramp.minFilter = ramp.magFilter = NearestFilter
ramp.userData = { shared: true }
ramp.needsUpdate = true

const ink = 0x311e3d, ivory = 0xfff8ee, skin = 0xffc8a9, navy = 0x283158
const rose = 0xd72d55, petal = 0xff90ad, jade = 0x17777c, gold = 0xffc65b, denim = 0x396aa8
const colours = {
  'thunder-spider': [0x38195a, 0x7140be, 0xff932b],
  'hnu-sakura': [0x66314b, 0x944960, 0xd47585],
  'yuelu-hanfu': [0x20203e, 0x30395a, 0x577295],
  'tech-hoodie': [0x203458, 0x3b5385, 0x608ec2],
  'lushan-photo': [0x8d452b, 0xb75e37, 0xf8ae73],
  raccoon: [0x34343a, 0x9c9288, 0x8de7ff],
} as const
const sides = [-1, 1] as const
const skirts = new WeakMap<Group, PleatedSkirt>()

/** Merge each articulated part into a single vertex-coloured cel mesh. */
class Part extends Model {
  oval(color: number, at: Vec3, size: Vec3, tilt = 0) {
    this.add(new SphereGeometry(1, 16, 12).scale(...size), color, at, [0, 0, tilt])
  }

  band(color: number, y: number, top: number, bottom: number, height: number, depth = 1, z = 0) {
    this.add(new CylinderGeometry(top, bottom, height, 24).scale(1, 1, depth), color, [0, y, z])
  }

  /** A tapered spline for hair, seams and embroidered trim. */
  strand(color: number, path: Vec3[], radius: number, end = .1) {
    const curve = new CatmullRomCurve3(path.map(p => new Vector3(...p)))
    const rings = 10
    const tube = new TubeGeometry(curve, rings, radius, 8)
    const pos = tube.attributes.position
    const v = new Vector3(), centre = new Vector3()
    for (let i = 0; i <= rings; i++) {
      const t = i / rings
      curve.getPointAt(t, centre)
      const taper = MathUtils.lerp(1, end, t * t)
      for (let j = 0; j <= 8; j++) {
        const k = i * 9 + j
        v.fromBufferAttribute(pos, k).sub(centre).multiplyScalar(taper).add(centre)
        pos.setXYZ(k, v.x, v.y, v.z)
      }
    }
    tube.computeVertexNormals()
    this.add(tube, color, [0, 0, 0])
  }

  flower(x: number, y: number, z: number, r: number, color: number) {
    for (let i = 0; i < 5; i++) {
      const a = i * TAU / 5
      this.oval(color, [x + Math.sin(a) * r, y + Math.cos(a) * r, z], [r * .68, r, r * .44], -a)
    }
    this.oval(gold, [x, y, z], [r * .64, r * .64, r * .6])
  }

  attach(root: Group, name: string, outline = true) {
    const batch = this.build(name)
    batch.material.dispose()
    const mesh = new Mesh(batch.geometry, new MeshToonMaterial({ vertexColors: true, gradientMap: ramp }))
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
    if (!outline) return
    const shell = batch.geometry.clone()
    const { position, normal } = shell.attributes
    for (let i = 0; i < position.count; i++) {
      position.setXYZ(i, position.getX(i) + INK_WIDTH * normal.getX(i),
        position.getY(i) + INK_WIDTH * normal.getY(i), position.getZ(i) + INK_WIDTH * normal.getZ(i))
    }
    const line = new Mesh(shell, new MeshBasicMaterial({ color: ink, side: BackSide }))
    line.name = 'ink'
    line.raycast = () => {}
    root.add(line)
  }
}

function joint(parent: Group, name: string, x = 0, y = 0, z = 0) {
  const node = new Group()
  node.name = name
  node.position.set(x, y, z)
  parent.add(node)
  return node
}

function buildHead(head: Group, hairSwing: Group, preset: AvatarPresetId) {
  const [hair, light, gleam] = colours[preset]
  const face = new Part(), locks = new Part(), eyes = new Part()
  face.oval(skin, [0, 0, 0], [.256, .246, .24])
  face.add(new SphereGeometry(1, 32, 14, 0, TAU, 0, 1.32).scale(.281, .277, .268), hair, [0, .012, .01])
  face.add(new SphereGeometry(1, 32, 16, 0, Math.PI).scale(.281, .275, .268), hair, [0, .012, .01])
  for (const side of sides) {
    face.oval(skin, [side * .24, -.05, 0], [.04, .057, .026])
    const x = .105 * side
    const iris = preset === 'yuelu-hanfu' ? jade : preset === 'tech-hoodie' ? denim : hair
    eyes.oval(ivory, [x, -.022, -.219], [.058, .066, .012])
    eyes.oval(ink, [x, -.02, -.23], [.044, .065, .013])
    eyes.oval(iris, [x, -.027, -.24], [.035, .047, .009])
    eyes.oval(0xffedef, [x - .013, .003, -.249], [.015, .017, .004])
    eyes.oval(gleam, [x + .013, -.052, -.25], [.011, .008, .003])
    eyes.strand(ink, [[x - side * .046, .019, -.236], [x, .041, -.239], [x + side * .052, .031, -.225], [x + side * .073, .045, -.209]], .01)
    face.oval(0xff999a, [side * .141, -.093, -.182], [.036, .013, .014])
    face.strand(hair, [[side * .18, .17, -.104], [side * .239, .06, -.086], [side * .243, -.138, -.097], [side * .217, -.23, -.069]], .05)
    if (preset === 'tech-hoodie' || preset === 'lushan-photo') {
      face.add(new TorusGeometry(.08, .008, 6, 20).scale(1.08, .88, 1), ink, [x, -.019, -.256])
      face.rod(ink, [x * 1.8, -.006, -.256], [side * .254, -.001, -.03], .007)
    }
  }
  if (preset === 'tech-hoodie' || preset === 'lushan-photo') face.rod(ink, [-.02, -.012, -.26], [.02, -.012, -.26], .007)
  face.strand(0x914159, [[-.037, -.122, -.209], [0, -.137, -.205], [.037, -.122, -.209]], .006, 1)
  eyes.attach(joint(head, 'eyes', 0, 0, 0), 'irises', false)

  // Taper the fringe towards the face and layer coloured locks over the back.
  for (let i = -3; i <= 3; i++) {
    const x = i * .066
    const z = -.247 + x * x * 2.05
    face.strand(i % 3 ? hair : light, [[x * .52, .217, z * .5], [x * .91, .155, z * .87],
      [x + .011, .092, z], [x - .028, .056 + .029 * Math.sin(i * 4), z - .008]], .052)
    face.strand(i % 2 ? hair : light, [[x * .5, .216, -z * .54], [x, .084, -z * .95],
      [x * 1.06, -.083, -z * .97], [x * .98, -.229 + Math.abs(i) * .018, -z * .57]], .057)
    face.strand(gleam, [[x, .119, -z + .036], [x + .003, .101, -z + .044], [x, .077, -z + .048]], .007)
  }
  if (preset === 'hnu-sakura') {
    for (const side of sides) {
      locks.oval(hair, [side * .28, .03, .086], [.088, .102, .1])
      for (let i = -1; i <= 1; i++) {
        const x = .347 + .044 * i
        locks.strand(i === 1 ? light : hair, [[side * .272, .05, .1], [side * x, -.064, .165],
          [side * (x + .008), -.257, .213], [side * (x + .089), -.392 + .032 * i, .21]], .064)
      }
      locks.strand(gleam, [[side * .349, -.052, .226], [side * .35, -.161, .258], [side * .376, -.279, .261]], .01)
      locks.oval(rose, [side * .278, .059, .177], [.1, .032, .044], side * .56)
      locks.flower(side * .277, .06, .21, .035, petal)
      locks.flower(side * .273, .064, -.038, .035, petal)
    }
    face.strand(light, [[0, .25, 0], [.073, .325, 0], [.12, .309, -.016]], .015)
  } else if (preset === 'yuelu-hanfu') {
    for (let i = -3; i <= 3; i++) {
      const x = i * .057
      locks.strand(i % 3 ? hair : light, [[x, .054, .17], [x * 1.21, -.145, .209],
        [x * 1.12, -.425, .24], [x * 1.4, -.783 + Math.abs(x) * .4, .297]], .065)
    }
    face.oval(hair, [0, .205, .156], [.145, .146, .107])
    face.rod(gold, [-.28, .156, .235], [.27, .219, .228], .012)
    face.flower(.14, .19, .259, .042, ivory)
    face.flower(.21, .152, .222, .029, petal)
    for (const side of sides) {
      locks.strand(jade, [[side * .11, .127, .286], [side * .172, -.069, .279], [side * .26, -.52, .314]], .018, .75)
      locks.oval(gold, [side * .26, -.52, .315], [.023, .038, .023])
    }
  } else if (preset === 'tech-hoodie') {
    for (let i = -2; i <= 2; i++) {
      face.strand(i % 2 ? light : hair, [[i * .073, .15, .009], [i * .087, .25, .037],
        [i * .09 + .061, .3 - Math.abs(i) * .026, .111]], .062)
    }
    face.add(new TorusGeometry(.295, .018, 8, 28, Math.PI), denim, [0, .005, .025])
    for (const s of sides) face.oval(navy, [s * .294, -.026, .025], [.04, .092, .09])
  } else {
    face.oval(0xc65337, [-.025, .196, .013], [.314, .135, .302], .12)
    face.band(0x86374a, .147, .27, .266, .036)
    face.oval(0xc65337, [-.06, .334, .023], [.023, .027, .023])
    face.flower(.241, .143, .157, .025, gold)
    for (const s of sides) locks.strand(hair, [[s * .22, .07, .105], [s * .252, -.168, .096], [s * .218, -.3, .043]], .053, .65)
  }
  face.attach(head, 'face')
  if (preset !== 'tech-hoodie') locks.attach(hairSwing, 'locks')
}

function buildUniform(torso: Group, hips: Group, preset: AvatarPresetId) {
  const top = new Part(), lower = new Part()
  const sailor = preset === 'hnu-sakura', hanfu = preset === 'yuelu-hanfu'
  const tech = preset === 'tech-hoodie', photo = preset === 'lushan-photo'
  const colour = tech ? denim : photo ? 0xf1b16f : ivory
  top.band(skin, .51, .089, .08, .155)
  top.band(colour, .266, .206, .153, .366, .727)
  top.oval(colour, [0, .431, 0], [.219, .09, .143])
  if (tech) lower.band(colour, .081, .154, .174, .125, .72)
  else lower.oval(ink, [0, .023, 0], [.167, .074, .108])
  if (sailor) {
    top.box(navy, [0, .408, .114], [.364, .173, .066])
    top.box(ivory, [0, .349, .149], [.355, .011, .006])
    top.box(ivory, [0, .365, .149], [.355, .005, .006])
    for (const s of sides) {
      top.rod(navy, [s * .154, .476, -.105], [0, .322, -.14], .034)
      top.oval(rose, [s * .055, .348, -.166], [.066, .046, .02], s * .22)
      top.rod(rose, [0, .35, -.162], [s * .052, .235, -.136], .023)
    }
    top.oval(gold, [0, .342, -.193], [.024, .024, .011])
  } else if (hanfu) {
    for (const s of sides) {
      top.rod(jade, [s * .12, .476, -.116], [-s * .092, .178, -.122], .027)
      lower.oval(jade, [s * .08, .14, .178], [.115, .053, .036], s * .45)
    }
    lower.flower(0, .135, .229, .035, gold)
  } else {
    if (tech) {
      lower.band(navy, -.01, .177, .196, .175, .75)
      top.band(navy, .057, .179, .186, .06, .77)
    }
    top.oval(tech ? 0x6095de : 0xd7613a, [0, .459, .044], [.246, .089, .184])
    for (const s of sides) {
      top.strand(tech ? ivory : ink, [[s * .087, .472, -.135], [s * .077, .342, -.152], [s * .059, .24, -.168]], .009, .85)
      top.rod(tech ? navy : 0x793d2c, [s * .156, .466, .053], [s * .13, .21, .152], .025)
    }
    if (tech) {
      top.box(navy, [0, .238, .172], [.305, .315, .121])
      top.oval(navy, [0, .389, .176], [.153, .055, .063])
      top.box(denim, [0, .185, .25], [.266, .135, .058])
      top.box(gold, [0, .337, .239], [.057, .045, .009])
      top.box(ivory, [0, .215, .282], [.232, .009, .006])
    } else {
      top.box(ink, [0, .205, -.172], [.226, .139, .083])
      top.oval(navy, [0, .2, -.237], [.058, .058, .037])
      top.rod(0x713f37, [-.154, .467, .111], [.155, .096, .112], .023)
      lower.box(0x934834, [.155, .041, .138], [.193, .179, .079])
      lower.box(gold, [.155, .049, .183], [.045, .03, .008])
    }
  }
  top.attach(torso, 'uniform')
  lower.attach(hips, 'waist')
}

export class AnimeCharacterBuilder {
  build(preset: AvatarPresetId): Group {
    if (preset === 'thunder-spider') return spider()
    if (preset === 'raccoon') return buildRaccoon()
    const root = new Group()
    root.name = 'root'
    root.userData.presetId = preset
    const hips = joint(root, 'hips', 0, .72)
    const torso = joint(hips, 'torso')
    const head = joint(torso, 'head', 0, .792)
    const hairSwing = joint(head, 'hairSwing')
    const parts: Record<string, Group> = { root, hips, torso, head, hairSwing }
    buildHead(head, hairSwing, preset)
    buildUniform(torso, hips, preset)
    if (preset !== 'tech-hoodie') skirts.set(root, new PleatedSkirt(hips, preset, ramp, ink))
    for (const s of sides) {
      const side = s < 0 ? 'left' : 'right'
      const arm = parts[side + 'Arm'] = joint(torso, side + 'Arm', s * .208, .41)
      const leg = parts[side + 'Leg'] = joint(hips, side + 'Leg', s * .091)
      const knee = parts[side + 'Knee'] = joint(leg, side + 'Knee', 0, -.326)
      const sleeve = new Part(), thigh = new Part(), foot = new Part()
      const tech = preset === 'tech-hoodie', hanfu = preset === 'yuelu-hanfu'
      const clad = tech ? denim : hanfu ? 0xc6efe4 : preset === 'lushan-photo' ? 0xf3ba79 : ivory
      sleeve.oval(clad, [0, -.101, 0], [.08, .18, .079])
      sleeve.band(clad, -.284, .069, hanfu ? .146 : .059, .256)
      sleeve.band(hanfu ? jade : navy, -.389, hanfu ? .147 : .063, hanfu ? .15 : .062, .042)
      sleeve.band(hanfu ? gold : ivory, -.39, hanfu ? .15 : .065, hanfu ? .15 : .065, .008)
      sleeve.oval(skin, [0, -.457, -.006], [.046, .077, .053])
      sleeve.oval(skin, [0, -.449, -.049], [.029, .043, .024], s * .23)
      sleeve.attach(arm, side + '-sleeve')
      if (tech) thigh.band(navy, -.169, .082, .063, .329)
      else {
        // Fitted shorts articulate with the upper leg, including the cuffs.
        thigh.band(ink, -.062, .086, .078, .128)
        thigh.band(navy, -.12, .079, .079, .012)
        thigh.band(skin, -.228, .075, .063, .211)
      }
      thigh.oval(tech ? navy : skin, [0, -.328, 0], [.064, .065, .066])
      thigh.attach(leg, side + '-thigh')
      foot.band(tech ? navy : skin, -.153, .063, .046, .3)
      foot.band(tech ? navy : ivory, -.188, .068, .05, .223)
      foot.band(tech ? denim : navy, -.088, .069, .068, .018)
      const ankle = tech ? knee : parts[side + 'Ankle'] = joint(knee, side + 'Ankle', 0, -.30)
      const shoe = tech ? foot : new Part()
      if (!tech) foot.attach(knee, side + '-calf')
      const y = tech ? 0 : -ankle.position.y
      shoe.oval(tech ? ivory : 0x592f3d, [0, y - .316, -.043], [.081, .065, .138])
      shoe.oval(tech ? denim : ink, [0, y - .365, -.046], [.083, .029, .143])
      shoe.band(tech ? ivory : 0x592f3d, y - .284, .067, .078, .064, 1.05)
      shoe.attach(ankle, side + '-shoe')
    }
    root.userData.parts = parts
    setCharacterAnimation(root, 0, true, 'none', 0)
    // The palm and thumb are baked into the articulated sleeve mesh.
    bindRightHandSocket(root, parts.rightArm).position.set(0, -.457, -.02)
    return root
  }
}

/** A discontinuity (morph, spectator switch or a network warp) must not
 * bring a stored recovery kick or a stretched hem into the next pose. */
export function resetSkirtPose(root: Group) {
  const skirt = skirts.get(root)
  if (!skirt) return
  skirt.reset()
  root.userData.animSpeed = root.userData.stride = 0
}

function blend(previous: number, active: boolean, retention: number) {
  const target = active ? 1 : 0
  return Math.abs(previous - target) * retention < .0005 ? target : target + (previous - target) * retention
}

/** The advancing knee folds on recovery. The stance ankle rolls over
 * the toe while the shoe of the leading foot levels out for contact. */
function dressStride(skirt: PleatedSkirt, parts: Record<string, Group>, run: number, phase: number,
  grounded: boolean, sit: boolean, downed: boolean, dt: number) {
  const retention = dt > 0 ? Math.exp(-dt * 18) : 0
  const seat = skirt.sit = blend(skirt.sit, sit && !downed, retention)
  const prone = skirt.prone = blend(skirt.prone, downed, retention)
  const air = skirt.air = blend(skirt.air, !grounded, retention)
  const stand = 1 - seat - prone
  const walk = stand * (1 - air) * run
  let height = 0
  for (const sign of sides) {
    const left = sign < 0
    const leg = left ? parts.leftLeg : parts.rightLeg
    const knee = left ? parts.leftKnee : parts.rightKnee
    const ankle = left ? parts.leftAnkle : parts.rightAnkle
    const swing = sign * Math.sin(phase), recover = Math.max(0, sign * Math.cos(phase))
    const hip = .095 + .485 * swing
    const shin = hip - .13 - .08 * Math.abs(swing) - .7 * recover
    const foot = .16 * Math.max(0, swing) + .43 * Math.min(0, swing) - .68 * recover
    const p = hip * walk + stand * air * (left ? -.24 : .46) + 1.6 * seat - .28 * prone
    const q = shin * walk + stand * air * (left ? -.88 : .12) + 1.22 * seat - .8 * prone
    const shoe = foot * walk + stand * air * (left ? -.67 : -.18) + .95 * seat - .9 * prone
    leg.rotation.x = p
    knee.rotation.x = q - p
    ankle.rotation.x = shoe - q
    // Use the lower supporting point of the sole ellipse to place the
    // pelvis. A straight stance no longer bobs both feet off the paving.
    const pitch = hip * run, calf = shin * run, roll = foot * run
    const c = Math.cos(roll), s = Math.sin(roll)
    const sole = .065 * c - .046 * s + Math.hypot(.029 * c, .143 * s)
    height = Math.max(height, .326 * Math.cos(pitch) + .3 * Math.cos(calf) + sole + INK_WIDTH)
  }
  parts.hips.position.y = (height * (1 - air) + .72 * air) * stand + .222 * seat + .316 * prone
  parts.hips.rotation.x = -.9 * prone
  skirt.update(parts, dt)
}

/** Articulate in joint space. The outer group is reserved for feet and network yaw. */
export function setCharacterAnimation(root: Group, speed: number, grounded: boolean, emote: EmoteId, dt: number) {
  if (root.userData.raccoon) return animateRaccoon(root,dt,speed,emote,grounded)
  const previousSpeed = Number(root.userData.animSpeed ?? 0)
  const animSpeed = MathUtils.damp(previousSpeed, Math.max(0, speed), 12, Math.max(0, dt))
  root.userData.animSpeed = animSpeed
  speed = animSpeed < .12 ? 0 : animSpeed
  const p = root.userData.parts as Record<string, Group> | undefined
  if (!p) return
  const t = (root.userData.animationTime = (root.userData.animationTime ?? 0) + dt)
  const run = Math.min(1, speed / 8)
  const phase = (root.userData.stride = (root.userData.stride ?? 0) + dt * (7 + run * 6))
  const stride = grounded ? Math.sin(phase) * run * .74 : .28
  const downed = root.userData.lifeState === 'downed'
  const sit = emote === 'sit', dance = emote === 'dance', cheer = emote === 'cheer'
  if (root.userData.presetId === 'thunder-spider') {
    waddle(p,t,run,phase,grounded,cheer || dance || emote === 'wave',downed,sit)
    if (grounded && !downed && !sit) p.hips.position.y -= .021
    return
  }
  const beat = Math.sin(t * 6)
  const skirt = skirts.get(root)
  if (skirt) dressStride(skirt, p, run, phase, grounded, sit, downed, dt)
  else {
    p.hips.position.y = downed ? .31 : sit ? .152 : .72 + (grounded ? .042 * Math.abs(stride) : 0)
    p.hips.rotation.x = downed ? -.78 : 0
    for (const sign of sides) {
      const side = sign < 0 ? 'left' : 'right'
      const swing = sign * stride
      p[side + 'Leg'].rotation.x = downed ? 1.1 : sit ? 1.49 : swing
      p[side + 'Knee'].rotation.x = downed ? -.65 : sit ? 0 : -Math.max(0, -swing) * .83
    }
  }
  // The controller's 30 mm skin is clearance for sweeps, not shoe height.
  if (grounded && !downed && !sit) p.hips.position.y -= .019
  p.hips.rotation.z = dance ? beat * .085 : 0
  p.torso.position.y = Math.sin(t * 2.25) * .008
  p.torso.rotation.x = downed ? -.45 : sit ? .09 : -.13 * run
  p.torso.rotation.y = dance ? beat * .33 : .085 * stride
  p.hairSwing.rotation.set(.045 * Math.sin(t * 2.8) + .1 * run, 0, .043 * Math.sin(t * 2 + phase * run))
  p.head.rotation.set(grounded ? .028 * Math.sin(t * 2) : -.1, .035 * Math.sin(t * 1.7), dance ? -.19 * beat : 0)
  const eyes = p.head.getObjectByName('eyes')!
  eyes.scale.y = 1 - Math.max(0, Math.sin(t * 1.66) - .996) * 230
  for (const sign of sides) {
    const side = sign < 0 ? 'left' : 'right'
    const arm = p[side + 'Arm']
    const swing = sign * stride
    arm.rotation.x = downed ? (skirt ? 2.02 : -.95) : sit ? .64 : -swing * .84
    arm.rotation.z = sign * (downed ? .55 : grounded ? .146 : .72)
    if (emote === 'wave' && sign > 0) arm.rotation.z = 2.39 + Math.sin(t * 8) * .35
    if (cheer) arm.rotation.z = sign * (2.29 + Math.sin(t * 6) * .16)
    if (dance) arm.rotation.z = sign * (1.28 + beat * .82)
  }
}
