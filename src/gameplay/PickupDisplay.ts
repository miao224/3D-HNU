import {
  AdditiveBlending, CanvasTexture, Color, Group, InstancedMesh, MeshBasicMaterial,
  Object3D, OctahedronGeometry, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry,
} from 'three'
import type { Scene, Vector3 } from 'three'
import type { PowerUpKind, PowerUpSlotSnapshot } from '../types/powerups'

const white = new Color(0xffffff)
const capacity = 48
const colors: Record<PowerUpKind, number> = {
  'web-shooter': 0x86bfff,
  'speed-boost': 0x23e3da, 'jump-boost': 0xffb926, medkit: 0xff5469, shield: 0x428dff,
  'teleport-charge': 0xb97bff, 'decoy-smoke': 0xdb66ed, 'utility-charge': 0xff9148, 'pulse-chime': 0x8dd842,
}

export const PICKUP_LABELS: Record<PowerUpKind, string> = {
  'speed-boost': '⚡ 疾风汽水', 'jump-boost': '👟 弹簧跑鞋', medkit: '🩹 校园急救包', shield: '🛡️ 护盾汽水',
  'teleport-charge': '🌀 传送充能器', 'decoy-smoke': '💨 彩烟掩护弹',
  'utility-charge': '✨ 战术充能', 'pulse-chime': '🔔 风铃轻响', 'web-shooter': '🕸 MJ 蛛丝发射器',
}

function badge(kind: PowerUpKind): SpriteMaterial {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined
  const pen = canvas?.getContext?.('2d')
  let map: CanvasTexture | null = null
  if (canvas && pen) {
    const dpr = Math.min(2, Math.max(1, Math.ceil(globalThis.devicePixelRatio || 1)))
    canvas.width = 384 * dpr
    canvas.height = 84 * dpr
    pen.scale?.(dpr, dpr)
    pen.fillStyle = '#172338f2'
    pen.strokeStyle = '#' + colors[kind].toString(16).padStart(6, '0')
    pen.lineWidth = 5
    pen.beginPath()
    if (pen.roundRect) pen.roundRect(4, 4, 376, 76, 38)
    else pen.rect(4, 4, 376, 76)
    pen.fill()
    pen.stroke?.()
    pen.font = '800 45px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'
    pen.textBaseline = 'middle'
    pen.textAlign = 'center'
    pen.fillStyle = '#fff6dc'
    pen.fillText(PICKUP_LABELS[kind], 192, 45, 338)
    map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
  }
  const material = new SpriteMaterial({ map, depthWrite: false, toneMapped: false, fog: false })
  // SpriteMaterial opacity is shared, even for consecutive draws of the same
  // kind. Compute the fade per billboard from its own camera-space centre.
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float badgeAlpha;\n' + shader.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\n badgeAlpha = clamp((45.0 - length(modelViewMatrix[3].xyz)) * 0.1, 0.0, 1.0);')
    shader.fragmentShader = 'varying float badgeAlpha;\n' + shader.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\n diffuseColor.a *= badgeAlpha;')
  }
  return material
}

function batch(geometry: OctahedronGeometry | SphereGeometry | TorusGeometry, opacity: number, count = capacity, additive = true) {
  const material = new MeshBasicMaterial({
    toneMapped: false, opacity, transparent: opacity < 1, depthWrite: opacity === 1,
    ...(additive && opacity < 1 && { blending: AdditiveBlending }),
  })
  const mesh = new InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false
  mesh.count = 0
  return mesh
}

/** Three gem batches, two short-lived effects and a fixed pool of billboards. */
export class PickupDisplay {
  private readonly root = new Group()
  private readonly gem = batch(new OctahedronGeometry(.33), 1)
  private readonly halo = batch(new SphereGeometry(.48, 14, 9), .29)
  private readonly band = batch(new TorusGeometry(.44, .028, 6, 36), .86)
  private readonly smoke = batch(new SphereGeometry(1, 10, 7), .5, capacity * 6, false)
  private readonly pulse = batch(new TorusGeometry(1, .018, 5, 42), .78)
  private readonly batches = [this.gem, this.halo, this.band, this.smoke, this.pulse]
  private readonly labels: Sprite[] = []
  private readonly materials = new Map<PowerUpKind, SpriteMaterial>()
  private readonly tmp = new Object3D()
  private readonly color = new Color()

  constructor(scene: Scene) {
    this.root.name = 'gameplay-powerups'
    this.smoke.name = 'pickup-smoke'
    this.pulse.name = 'pickup-pulse'
    this.root.add(...this.batches)
    scene.add(this.root)
  }

  private material(kind: PowerUpKind) {
    let material = this.materials.get(kind)
    if (!material) {
      material = badge(kind)
      this.materials.set(kind, material)
    }
    // Pass the first real material explicitly. Sprite's default constructor
    // would allocate a separate material for every unused slot.
    if (!this.labels.length) {
      for (let i = 0; i < capacity; i++) {
        const label = new Sprite(material)
        label.name = 'pickup-nameplate'
        label.visible = false
        this.labels.push(label)
        this.root.add(label)
      }
    }
    return material
  }

  draw(slots: readonly (PowerUpSlotSnapshot & { collectedAt: number })[], t: number, eye?: Vector3) {
    const { tmp, color, gem, halo, band, smoke, pulse } = this
    let i = 0, clouds = 0, waves = 0
    for (let slot = 0; slot < this.labels.length; slot++) this.labels[slot].visible = false
    for (let slot = 0; slot < slots.length && slot < capacity; slot++) {
      const { active, kind, collectedAt, position: [x, y, z] } = slots[slot]
      const material = active && this.material(kind)
      if (eye && (x - eye.x) ** 2 + (z - eye.z) ** 2 > 100 ** 2) continue
      // Derive the same brief cloud or chime ripple on every client. Never
      // attach a trail to a hidden player or reveal their current position.
      if (!active) {
        const age = t - collectedAt
        if (age < 0 || age >= 4.5) continue
        const fade = Math.min(1, age * 4, (4.5 - age) * 1.5)
        if (kind === 'decoy-smoke') {
          for (let j = 0; j < 6; j++) {
            const a = j * Math.PI / 3 + age * .27
            tmp.position.set(x + Math.cos(a) * 1.21, y + .19 + age * .07 + Math.sin(a * 2) * .22, z + Math.sin(a) * 1.21)
            tmp.rotation.set(0, a, 0)
            tmp.scale.set(1.57, 1.35, 1.48).multiplyScalar(fade)
            tmp.updateMatrix()
            smoke.setMatrixAt(clouds, tmp.matrix)
            smoke.setColorAt(clouds++, color.setHex(j % 2 ? 0xc38add : 0xd7bcff))
          }
        } else if (kind === 'pulse-chime') {
          const progress = (age % 1.5) / 1.5
          tmp.position.set(x, y - .58 + progress * .8, z)
          tmp.rotation.set(Math.PI / 2, 0, 0)
          tmp.scale.setScalar(.4 + progress * 4.2)
          tmp.updateMatrix()
          pulse.setMatrixAt(waves, tmp.matrix)
          pulse.setColorAt(waves++, color.setHex(0xbeff70).multiplyScalar((1 - progress) * fade))
        }
        continue
      }
      const phase = t * 2.2 + x
      color.setHex(colors[kind])
      tmp.position.set(x, y + Math.sin(phase) * .09, z)
      if (material) {
        const label = this.labels[slot]
        label.material = material
        label.userData.text = PICKUP_LABELS[kind]
        label.position.set(x, tmp.position.y + 1.15, z)
        const distance = eye ? eye.distanceTo(label.position) : 0
        label.visible = distance < 45
        const width = Math.min(5, Math.max(1.9, distance * .14))
        label.scale.set(width, width * 84 / 384, 1)
      }
      tmp.rotation.set(0, t * 1.7, 0)
      tmp.scale.set(1, 1.3, 1)
      tmp.updateMatrix()
      gem.setMatrixAt(i, tmp.matrix)
      gem.setColorAt(i, color)
      tmp.scale.setScalar(1 + .08 * Math.sin(phase))
      tmp.updateMatrix()
      halo.setMatrixAt(i, tmp.matrix)
      halo.setColorAt(i, color)
      tmp.rotation.set(Math.PI / 2, .28 * Math.cos(phase), .18)
      tmp.updateMatrix()
      band.setMatrixAt(i, tmp.matrix)
      band.setColorAt(i, color.lerp(white, .62))
      i++
    }
    smoke.count = clouds
    pulse.count = waves
    gem.count = halo.count = band.count = i
    for (const mesh of this.batches) {
      mesh.visible = mesh.count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }

  dispose() {
    this.root.removeFromParent()
    this.root.clear()
    this.labels.length = 0
    for (const material of this.materials.values()) {
      material.map?.dispose()
      material.dispose()
    }
    this.materials.clear()
    for (const mesh of this.batches) {
      mesh.dispose()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}
