import {
  BackSide, BoxGeometry, BufferGeometry, CapsuleGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry,
  CylinderGeometry, DataTexture, Group, Mesh, MeshBasicMaterial, MeshToonMaterial, RGBAFormat,
  SphereGeometry, SRGBColorSpace, TorusGeometry, Vector2,
} from 'three'
import type { AvatarPresetId } from '../types/avatar'

const palette = {
  crimson: 0xa4163a, white: 0xfffaf2, navy: 0x19284a, cyan: 0x4ba9b3, ivory: 0xf4ead5,
  charcoal: 0x28313b, cream: 0xf4dfbc, pink: 0xf5a7b8, skin: 0xffc9a8, black: 0x17131a,
  gold: 0xf2c35f, brown: 0x6d3b2c,
} as const

function gradientMap() {
  const texture = new DataTexture(new Uint8Array([
    54, 52, 70, 255, 54, 52, 70, 255,
    142, 128, 139, 255, 142, 128, 139, 255,
    244, 237, 224, 255, 244, 237, 224, 255,
  ]), 3, 1, RGBAFormat)
  texture.needsUpdate = true
  return texture
}
const toonMap = gradientMap()

function toon(color: number) {
  return new MeshToonMaterial({ color, gradientMap: toonMap })
}
function mesh(geometry: BufferGeometry, material: MeshToonMaterial | MeshBasicMaterial, name: string) {
  const value = new Mesh(geometry, material)
  value.name = name
  value.castShadow = true
  value.receiveShadow = true
  return value
}
function primitive(group: Group, geometry: BufferGeometry, color: number, name: string, position: [number, number, number], scale?: [number, number, number]) {
  const value = mesh(geometry, toon(color), name)
  value.position.set(...position)
  if (scale) value.scale.set(...scale)
  group.add(value)
  return value
}
function eye(face: Group, x: number) {
  const value = mesh(new SphereGeometry(0.045, 12, 8), new MeshBasicMaterial({ color: 0x251b2d }), 'eye')
  value.position.set(x, 1.72, -0.285)
  value.scale.set(0.72, 1.3, 0.3)
  face.add(value)
}
function outline(object: Mesh, thickness = 1.035) {
  const material = new MeshBasicMaterial({ color: 0x311d35, side: BackSide, transparent: true, opacity: 0.72 })
  const shell = new Mesh(object.geometry, material)
  shell.scale.setScalar(thickness)
  shell.renderOrder = -1
  object.add(shell)
}

export class AnimeCharacterBuilder {
  build(preset: AvatarPresetId): Group {
    const root = new Group()
    root.name = 'root'
    root.userData.presetId = preset
    const hips = new Group()
    hips.name = 'hips'
    const torso = new Group()
    torso.name = 'torso'
    const head = new Group()
    head.name = 'head'
    const leftArm = new Group()
    leftArm.name = 'leftArm'
    const rightArm = new Group()
    rightArm.name = 'rightArm'
    const leftLeg = new Group()
    leftLeg.name = 'leftLeg'
    const rightLeg = new Group()
    rightLeg.name = 'rightLeg'
    const hairSwing = new Group()
    hairSwing.name = 'hairSwing'
    root.add(hips)
    hips.add(torso, leftLeg, rightLeg)
    torso.add(head, leftArm, rightArm, hairSwing)
    head.position.y = 1.35
    root.userData.parts = { root, hips, torso, head, leftArm, rightArm, leftLeg, rightLeg, hairSwing }
    this.buildBase(root, torso, head, leftArm, rightArm, leftLeg, rightLeg, hairSwing, preset)
    return root
  }

  private buildBase(root: Group, torso: Group, head: Group, leftArm: Group, rightArm: Group,
    leftLeg: Group, rightLeg: Group, hair: Group, preset: AvatarPresetId) {
    primitive(head, new SphereGeometry(0.28, 20, 16), palette.skin, 'face', [0, 0.12, 0])
    const face = head.getObjectByName('face') as Mesh
    outline(face)
    eye(head, -0.105); eye(head, 0.105)
    primitive(head, new SphereGeometry(0.034, 10, 8), palette.pink, 'blush-l', [-0.18, 0.08, -0.265], [1.5, 0.55, 0.25])
    primitive(head, new SphereGeometry(0.034, 10, 8), palette.pink, 'blush-r', [0.18, 0.08, -0.265], [1.5, 0.55, 0.25])
    primitive(torso, new CapsuleGeometry(0.25, 0.43, 8, 12), palette.white, 'body', [0, 0.85, 0])
    primitive(leftArm, new CapsuleGeometry(0.07, 0.36, 6, 10), palette.white, 'left-upper-arm', [-0.33, 0.9, 0])
    primitive(rightArm, new CapsuleGeometry(0.07, 0.36, 6, 10), palette.white, 'right-upper-arm', [0.33, 0.9, 0])
    primitive(leftLeg, new CapsuleGeometry(0.09, 0.49, 6, 10), palette.navy, 'left-leg', [-0.13, 0.34, 0])
    primitive(rightLeg, new CapsuleGeometry(0.09, 0.49, 6, 10), palette.navy, 'right-leg', [0.13, 0.34, 0])
    primitive(root, new CylinderGeometry(0.29, 0.34, 0.14, 12), palette.brown, 'left-loafer', [-0.13, 0.02, -0.045])
    primitive(root, new CylinderGeometry(0.29, 0.34, 0.14, 12), palette.brown, 'right-loafer', [0.13, 0.02, -0.045])

    if (preset === 'hnu-sakura') {
      primitive(torso, new BoxGeometry(0.48, 0.35, 0.12), palette.navy, 'sailor-collar', [0, 1.12, -0.14])
      primitive(torso, new BoxGeometry(0.14, 0.15, 0.08), palette.crimson, 'sailor-ribbon', [0, 0.98, -0.2])
      primitive(root, new CylinderGeometry(0.3, 0.4, 0.28, 12), palette.crimson, 'pleated-skirt', [0, 0.58, 0], [1.15, 1, 0.94])
      primitive(root, new CylinderGeometry(0.042, 0.042, 0.24, 8), palette.crimson, 'hair-tie-l', [-0.27, 1.63, 0])
      primitive(root, new CylinderGeometry(0.042, 0.042, 0.24, 8), palette.crimson, 'hair-tie-r', [0.27, 1.63, 0])
      primitive(hair, new SphereGeometry(0.19, 12, 10), palette.black, 'twin-tail-l', [-0.31, 1.5, 0.01], [0.72, 1.3, 0.72])
      primitive(hair, new SphereGeometry(0.19, 12, 10), palette.black, 'twin-tail-r', [0.31, 1.5, 0.01], [0.72, 1.3, 0.72])
    } else if (preset === 'yuelu-hanfu') {
      primitive(torso, new BoxGeometry(0.56, 0.42, 0.16), palette.cyan, 'robe', [0, 0.91, 0], [1, 1, 0.8])
      primitive(root, new ConeGeometry(0.48, 0.7, 8), palette.ivory, 'flowing-robe', [0, 0.5, 0], [1, 1, 0.78])
      primitive(root, new TorusGeometry(0.31, 0.025, 6, 16), palette.crimson, 'crimson-sash', [0, 0.83, -0.01], [1, 0.5, 0.7])
      primitive(hair, new CylinderGeometry(0.12, 0.16, 0.75, 10), palette.black, 'long-hair', [0, 1.2, 0.18], [1, 1, 0.7])
      primitive(head, new CylinderGeometry(0.025, 0.025, 0.24, 8), palette.gold, 'hairpin', [0, 1.62, -0.03])
    } else if (preset === 'tech-hoodie') {
      primitive(torso, new BoxGeometry(0.55, 0.56, 0.32), palette.charcoal, 'hoodie', [0, 0.87, 0])
      primitive(torso, new TorusGeometry(0.15, 0.025, 6, 16), palette.crimson, 'hoodie-logo', [0, 0.9, -0.18], [1, 0.65, 0.4])
      primitive(root, new BoxGeometry(0.28, 0.46, 0.16), palette.crimson, 'backpack', [0, 0.88, 0.23])
      primitive(hair, new ConeGeometry(0.25, 0.42, 7), palette.black, 'spiky-hair', [0, 1.57, 0])
      primitive(root, new TorusGeometry(0.17, 0.022, 6, 16), palette.gold, 'neck-headphones', [0, 1.28, 0], [1, 1, 0.8])
      primitive(root, new BoxGeometry(0.32, 0.12, 0.5), palette.crimson, 'sport-sneakers-l', [-0.13, 0.02, -0.05])
      primitive(root, new BoxGeometry(0.32, 0.12, 0.5), palette.crimson, 'sport-sneakers-r', [0.13, 0.02, -0.05])
    } else {
      primitive(torso, new BoxGeometry(0.56, 0.5, 0.28), palette.cream, 'cardigan', [0, 0.87, 0])
      primitive(torso, new TorusGeometry(0.13, 0.028, 6, 16), palette.crimson, 'scarf', [0, 1.16, -0.02], [1, 0.8, 0.75])
      primitive(head, new TorusGeometry(0.16, 0.018, 6, 16), palette.black, 'glasses-l', [-0.105, 1.47, -0.265], [1, 0.7, 0.45])
      primitive(head, new TorusGeometry(0.16, 0.018, 6, 16), palette.black, 'glasses-r', [0.105, 1.47, -0.265], [1, 0.7, 0.45])
      primitive(root, new CylinderGeometry(0.05, 0.05, 0.14, 10), palette.brown, 'retro-camera', [0, 0.88, -0.3])
      primitive(root, new TorusGeometry(0.16, 0.018, 6, 16), palette.brown, 'camera-strap', [0, 0.92, -0.22], [1, 1, 0.8])
      primitive(hair, new SphereGeometry(0.23, 14, 10), palette.black, 'soft-hair', [0, 1.58, 0])
    }

    root.userData.materials = []
    root.traverse(object => {
      const material = (object as Mesh).material
      if (material) root.userData.materials.push(material)
    })
  }
}

export function setCharacterAnimation(root: Group, speed: number, grounded: boolean, emote: string, dt: number) {
  const parts = root.userData.parts as Record<string, Group> | undefined
  if (!parts) return
  const time = (root.userData.animationTime = (root.userData.animationTime ?? 0) + dt)
  const locomotion = Math.min(1, speed / 9.6)
  const stride = grounded ? Math.sin(time * (4 + locomotion * 8)) * locomotion * 0.55 : 0
  parts.leftLeg.rotation.x = stride
  parts.rightLeg.rotation.x = -stride
  parts.leftArm.rotation.x = -stride * 0.65
  parts.rightArm.rotation.x = stride * 0.65
  parts.torso.position.y = Math.sin(time * 2.2) * (speed < 0.1 ? 0.012 : 0.004)
  parts.hairSwing.rotation.z = Math.sin(time * (1.8 + speed * 0.2)) * 0.05
  parts.head.rotation.x = grounded ? 0 : -0.16

  if (emote === 'wave') parts.rightArm.rotation.z = Math.sin(time * 8) * 0.42 - 0.75
  else if (emote === 'cheer') {
    parts.leftArm.rotation.z = -1.15 + Math.sin(time * 6) * 0.16
    parts.rightArm.rotation.z = 1.15 - Math.sin(time * 6) * 0.16
  } else if (emote === 'dance') {
    parts.root.rotation.z = Math.sin(time * 6) * 0.08
    parts.leftArm.rotation.z = Math.sin(time * 6) * 0.45
    parts.rightArm.rotation.z = -Math.sin(time * 6) * 0.45
  } else if (emote === 'sit') {
    parts.leftLeg.rotation.x = -0.8
    parts.rightLeg.rotation.x = -0.8
    parts.torso.rotation.x = -0.12
  } else {
    parts.leftArm.rotation.z *= 0.8
    parts.rightArm.rotation.z *= 0.8
    parts.torso.rotation.x *= 0.8
    parts.root.rotation.z *= 0.8
  }
}
