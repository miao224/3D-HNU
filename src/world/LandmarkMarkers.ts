import {
  AdditiveBlending, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial,
  OctahedronGeometry, ShaderMaterial, Vector3,
} from 'three'
import type { LandmarkInfo, Vec3 } from '../types/world'

interface Beacon {
  root: Group
  beam: Mesh<CylinderGeometry, ShaderMaterial>
  gem: Mesh<OctahedronGeometry, MeshBasicMaterial>
  phase: number
}

/** Distant lanterns use transparent geometry only, with no per-landmark scene lights. */
export class LandmarkMarkers {
  readonly group = new Group()
  private readonly lanterns: Beacon[] = []
  private readonly player = new Vector3()
  private readonly beamGeometry = new CylinderGeometry(.23, .52, 1, 10, 1, true)
  private readonly gemGeometry = new OctahedronGeometry(.56)
  private elapsed = 0

  constructor() {
    this.group.name = 'Landmark lanterns'
  }

  setLandmarks(landmarks: LandmarkInfo[]): void {
    this.clear()
    for (const [i, landmark] of landmarks.entries()) {
      const root = new Group()
      root.name = landmark.id
      root.position.fromArray(landmark.position)
      const tint = new Color(landmark.id === 'dongfanghong_square' ? 0xffcc7c : 0x79eeff)
      const beam = new Mesh(this.beamGeometry, new ShaderMaterial({
        transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
        uniforms: { tint: { value: tint }, alpha: { value: 0 } },
        vertexShader: /* glsl */`
          varying float t;
          void main() {
            t = uv.y;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          }
        `,
        fragmentShader: /* glsl */`
          uniform vec3 tint;
          uniform float alpha;
          varying float t;
          void main() {
            gl_FragColor = vec4(tint, alpha * smoothstep(0., .72, t) * (1. - smoothstep(.85, 1., t)));
            #include <colorspace_fragment>
          }
        `,
      }))
      beam.scale.y = 10
      beam.position.y = 5.3
      const gem = new Mesh(this.gemGeometry, new MeshBasicMaterial({
        color: tint, transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
      }))
      gem.scale.y = 1.65
      root.add(beam, gem)
      this.group.add(root)
      this.lanterns.push({ root, beam, gem, phase: i * 1.65 })
    }
    this.update(0)
  }

  follow(position: Vec3): void {
    this.player.fromArray(position)
  }

  update(dt: number): void {
    this.elapsed += dt
    for (const { root, beam, gem, phase } of this.lanterns) {
      const d = root.position.distanceTo(this.player)
      root.visible = d > 12 && d < 210
      if (!root.visible) continue
      const fade = Math.min(1, (d - 12) / 20, (210 - d) / 60)
      const pulse = Math.sin(this.elapsed * 1.6 + phase)
      beam.material.uniforms.alpha.value = fade * (.21 + .025 * pulse)
      gem.material.opacity = fade * .87
      gem.rotation.y = this.elapsed * .7 + phase
      gem.position.y = 10.5 + .24 * pulse
    }
  }

  dispose(): void {
    this.clear()
    this.group.removeFromParent()
    this.beamGeometry.dispose()
    this.gemGeometry.dispose()
  }

  private clear(): void {
    for (const { beam, gem } of this.lanterns) {
      beam.material.dispose()
      gem.material.dispose()
    }
    this.lanterns.length = 0
    this.group.clear()
  }
}
