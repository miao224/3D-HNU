import {
  AdditiveBlending, Color, CylinderGeometry, DoubleSide, Group, InstancedBufferAttribute,
  InstancedMesh, Matrix4, NormalBlending, OctahedronGeometry, ShaderMaterial, Vector3,
} from 'three'
import type { LandmarkInfo, Vec3 } from '../types/world'

function lantern(count: number, beam: boolean) {
  const geometry = beam ? new CylinderGeometry(.23, .52, 1, 10, 1, true) : new OctahedronGeometry(.56)
  geometry.setAttribute('intensity', new InstancedBufferAttribute(new Float32Array(count), 1))
  const material = new ShaderMaterial({
    transparent: true, blending: beam ? AdditiveBlending : NormalBlending, depthWrite: false,
    side: DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */`
      attribute float intensity;
      varying vec4 light;
      varying float t;
      void main() {
        t = uv.y;
        light = vec4(instanceColor, intensity);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec4 light;
      varying float t;
      void main() {
        gl_FragColor = light;
        ${beam ? 'gl_FragColor.a *= smoothstep(0., .72, t) * (1. - smoothstep(.85, 1., t));' : ''}
        #include <colorspace_fragment>
      }
    `,
  })
  const batch = new InstancedMesh(geometry, material, count)
  batch.name = beam ? 'Landmark columns' : 'Landmark crystals'
  batch.frustumCulled = false
  return batch
}

/** All visible landmarks share two draws, including each beacon's distance fade. */
export class LandmarkMarkers {
  readonly group = new Group()
  private readonly player = new Vector3()
  private readonly transform = new Matrix4()
  private readonly color = new Color()
  private landmarks: LandmarkInfo[] = []
  private batches: ReturnType<typeof lantern>[] = []
  private elapsed = 0

  constructor() { this.group.name = 'Landmark lanterns' }

  setLandmarks(landmarks: LandmarkInfo[]): void {
    this.clear()
    if (!landmarks.length) return
    this.landmarks = landmarks.slice()
    this.batches = [lantern(landmarks.length, true), lantern(landmarks.length, false)]
    this.group.add(...this.batches)
    this.update(0)
  }

  follow(position: Vec3): void { this.player.fromArray(position) }

  update(dt: number): void {
    this.elapsed += dt
    const [beams, gems] = this.batches
    if (!beams) return
    let count = 0
    for (let i = 0; i < this.landmarks.length; i++) {
      const { id, position: [x, y, z] } = this.landmarks[i]
      const d = Math.hypot(x - this.player.x, y - this.player.y, z - this.player.z)
      if (d <= 12 || d >= 210) continue
      const phase = i * 1.65
      const fade = Math.min(1, (d - 12) / 20, (210 - d) / 60)
      const pulse = Math.sin(this.elapsed * 1.6 + phase)
      this.color.set(id === 'dongfanghong_square' ? 0xffcc7c : 0x79eeff)
      beams.setColorAt(count, this.color)
      beams.setMatrixAt(count, this.transform.makeScale(1, 10, 1).setPosition(x, y + 5.3, z))
      beams.geometry.attributes.intensity.setX(count, fade * (.21 + .025 * pulse))
      gems.setColorAt(count, this.color)
      this.transform.makeRotationY(this.elapsed * .7 + phase).setPosition(x, y + 10.5 + .24 * pulse, z)
      this.transform.elements[5] = 1.65
      gems.setMatrixAt(count, this.transform)
      gems.geometry.attributes.intensity.setX(count, fade * .87)
      count++
    }
    for (const mesh of this.batches) {
      mesh.count = count
      mesh.visible = count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.geometry.attributes.intensity.needsUpdate = true
    }
  }

  dispose(): void {
    this.clear()
    this.group.removeFromParent()
  }

  private clear(): void {
    for (const mesh of this.batches) {
      mesh.dispose()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    this.batches = []
    this.landmarks = []
    this.group.clear()
  }
}
