import {
  AdditiveBlending, BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, Vector3,
} from 'three'
import type { Object3D } from 'three'

/** One camera-facing quad per cluster of real glass shades, in a single draw. */
export function lampGlow(root: Object3D) {
  const centers: Array<{ p: Vector3, count: number }> = []
  const point = new Vector3()
  root.traverse(node => {
    if (!(node instanceof Mesh) || !/^D_(?:Glow(?:_Plaza)?|Lantern)/.test(node.name)) return
    const vertices = node.geometry.getAttribute('position')
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(node.matrixWorld)
      const match = centers.find(item => item.p.distanceToSquared(point) < 2)
      if (match) match.p.lerp(point, 1 / ++match.count)
      else centers.push({ p: point.clone(), count: 1 })
    }
  })
  if (centers.length === 0) return

  const geometry = new BufferGeometry()
  const positions: number[] = []
  const corners: number[] = []
  for (const { p } of centers) {
    root.worldToLocal(p)
    for (let i = 0; i < 6; i++) positions.push(p.x, p.y, p.z)
    corners.push(-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1)
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(corners, 2))
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    uniforms: { strength: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec2 local;
      varying float fade;
      void main() {
        local = uv;
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        fade = smoothstep(1., 4., -eye.z) * (1. - smoothstep(50., 84., -eye.z));
        eye.xy += uv * 1.95;
        gl_Position = projectionMatrix * eye;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float strength;
      varying vec2 local;
      varying float fade;
      void main() {
        float r = dot(local, local);
        float halo = .31 * exp(-5.2 * r) + .35 * exp(-32. * r);
        gl_FragColor = vec4(1., .42, .094, strength * fade * halo);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(geometry, material)
  mesh.name = 'D_LampGlow'
  mesh.visible = false
  root.add(mesh)
  return mesh
}
