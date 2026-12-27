import {
  AdditiveBlending, Color, Group, InstancedMesh, MeshBasicMaterial,
  Object3D, OctahedronGeometry, SphereGeometry, TorusGeometry,
} from 'three'
import type { Scene, Vector3 } from 'three'
import type { PowerUpKind, PowerUpSlotSnapshot } from '../types/powerups'

const white = new Color(0xffffff)
const colors: Record<PowerUpKind, number> = {
  'speed-boost': 0x23e3da, 'jump-boost': 0xffb926, medkit: 0xff5469, shield: 0x428dff,
  'teleport-charge': 0xb97bff, 'decoy-smoke': 0xdb66ed, 'utility-charge': 0xff9148, 'pulse-chime': 0x8dd842,
}

function batch(geometry: OctahedronGeometry | SphereGeometry | TorusGeometry, opacity: number, capacity = 48, additive = true) {
  const material = new MeshBasicMaterial({
    toneMapped: false, opacity, transparent: opacity < 1, depthWrite: opacity === 1,
    ...(additive && opacity < 1 && { blending: AdditiveBlending }),
  })
  const mesh = new InstancedMesh(geometry, material, capacity)
  mesh.frustumCulled = false
  mesh.count = 0
  return mesh
}

/** Three draws for all gems, plus up to two short-lived effects at pickup sites. */
export class PickupDisplay {
  private readonly root = new Group()
  private readonly gem = batch(new OctahedronGeometry(.33), 1)
  private readonly halo = batch(new SphereGeometry(.48, 14, 9), .29)
  private readonly band = batch(new TorusGeometry(.44, .028, 6, 36), .86)
  private readonly smoke = batch(new SphereGeometry(1, 10, 7), .5, 48 * 6, false)
  private readonly pulse = batch(new TorusGeometry(1, .018, 5, 42), .78)
  private readonly tmp = new Object3D()
  private readonly color = new Color()

  constructor(scene: Scene) {
    this.root.name = 'gameplay-powerups'
    this.smoke.name = 'pickup-smoke'
    this.pulse.name = 'pickup-pulse'
    this.root.add(this.gem, this.halo, this.band, this.smoke, this.pulse)
    scene.add(this.root)
  }

  draw(slots: readonly (PowerUpSlotSnapshot & { collectedAt: number })[], t: number, eye?: Vector3) {
    const { tmp, color, gem, halo, band, smoke, pulse } = this
    let i = 0, clouds = 0, waves = 0
    for (const { active, kind, collectedAt, position: [x, y, z] } of slots) {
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
    for (const mesh of [gem, halo, band, smoke, pulse]) {
      mesh.visible = mesh.count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }

  dispose() {
    this.root.removeFromParent()
    for (const mesh of [this.gem, this.halo, this.band, this.smoke, this.pulse]) {
      mesh.dispose()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}
