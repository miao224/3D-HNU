import { Box3, Color, DoubleSide, Frustum, InstancedMesh, Matrix4, Mesh, Scene, ShaderMaterial, WebGLRenderTarget } from 'three'
import type { Camera, Object3D, Texture, WebGLRenderer } from 'three'
import type { QualityTier } from '../types/world'

// A small linear target seen through the same projection as the water.
// Reflect geometry instead of the camera. Clip the original underside before
// it can obscure the bridge. Albedo and coverage are relit by the water pass.
const vertexShader = `
  varying vec3 tint;
  varying float level;
  void main() {
    vec4 p = vec4(position,1.);
    tint = color.rgb;
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
    #endif
    #ifdef USE_INSTANCING_COLOR
      tint *= instanceColor;
    #endif
    p = modelMatrix * p;
    level = p.y + 15.65;
    p.y -= level*2.;
    gl_Position = projectionMatrix * viewMatrix * p;
  }
`
const fragmentShader = `
  varying vec3 tint;
  varying float level;
  void main() {
    if (level < 0.) discard;
    gl_FragColor = vec4(tint*.64,1.);
  }
`

export const reflectedBank = `
  if (bankWeight > 0. && abs(vLake.y+15.65)<.05) {
    vec2 coord = mirrorClip.xy / mirrorClip.w * .5 + .5;
    vec2 edge = min(coord,1.-coord);
    float mask = smoothstep(.0,.04,min(edge.x,edge.y)) * bankWeight;
    vec2 distortion = vec2(.025*slope.x,.086*slope.y) + vec2(b,a+c)*vec2(.0018,.0036);
    vec4 bankColor = texture2D(bankMirror,coord+distortion*(.46+.54*rippleMask));
    vec3 waterLight = hemisphereLights[0].skyColor;
    vec3 litBank = bankColor.rgb * (.19*waterLight+.065*source);
    float coat = (.42+.41*fresnel)*mask;
    outgoingLight = outgoingLight*(1.-coat*bankColor.a)+coat*litBank;
    outgoingLight += vec3(.013,.033,.034)*mask*bankColor.a;
  }
`

function visibleInScene(mesh: Mesh, scene: Scene) {
  let obj: Object3D | null = mesh
  while (obj && obj !== scene) {
    if (!obj.visible) return false
    obj = obj.parent
  }
  return obj === scene
}

export class LakeMirror {
  readonly image = { value: null as Texture|null }
  readonly weight = { value: 0 }
  tier: QualityTier = 'medium'
  private readonly proxy = new Scene()
  private readonly paint = new ShaderMaterial({ vertexShader, fragmentShader, vertexColors:true, side:DoubleSide })
  private readonly clear = new Color()
  private readonly links = new Map<Mesh, { copy: Mesh, matrices: number, colors: number }>()
  private readonly clip = new Matrix4()
  private readonly previousClip = new Matrix4()
  private readonly reflection = new Matrix4().makeScale(1, -1, 1).setPosition(0, -31.30, 0)
  private readonly frustum = new Frustum()
  private readonly waterBounds = new Box3()
  private water?: Mesh
  private valid = false
  private target?: WebGLRenderTarget
  private releaseHook?: () => void
  private ready = false

  // The texture contains only albedo and a mask. Lighting, sky, waves and
  // Fresnel stay live in the main water shader, also on a cache hit.
  invalidateScene = () => {
    this.ready = false
    this.valid = false
  }

  mount(scene: Scene, renderer?: WebGLRenderer) {
    const canvas = renderer?.domElement
    canvas?.addEventListener('webglcontextrestored', this.invalidateScene)
    const previous = scene.onBeforeRender
    const hook: Scene['onBeforeRender'] = (...args) => {
      previous.apply(scene, args)
      if (this.tier !== 'low') this.render(args[0],scene,args[2])
    }
    scene.onBeforeRender = hook
    this.releaseHook = () => {
      canvas?.removeEventListener('webglcontextrestored', this.invalidateScene)
      if (scene.onBeforeRender === hook) scene.onBeforeRender = previous
    }
  }

  private collect(scene: Scene) {
    const lake = scene.getObjectByName('Campus/peach_lake_east')
    const water = lake?.getObjectByName('S_Water')
    this.water = water instanceof Mesh ? water : undefined
    if (!lake || !this.water) return
    if (!this.water.geometry.boundingBox) this.water.geometry.computeBoundingBox()
    scene.traverse(mesh => {
      if (!(mesh instanceof Mesh)) return
      const tree = mesh.name.startsWith('F_Trees_')
      if (this.links.has(mesh)) return
      if (!tree && mesh.name !== 'Fence posts and rails · peach_lake_east' &&
          !(/^(S_Terrain|B_Timber|B_Masonry|B_Pigment|B_Tile|B_Profiles_shore|D_Peach_Joinery)$/.test(mesh.name) && lake.getObjectById(mesh.id))) return
      // Instance matrices are shared, including zeroed destruction slots.
      let copy: Mesh
      if (mesh instanceof InstancedMesh) {
        const inst = new InstancedMesh(mesh.geometry,this.paint,0)
        inst.instanceMatrix = mesh.instanceMatrix
        inst.instanceColor = mesh.instanceColor
        inst.count = mesh.count
        copy = inst
      } else copy = new Mesh(mesh.geometry,this.paint)
      copy.frustumCulled = false
      copy.matrixAutoUpdate = false
      this.proxy.add(copy)
      this.links.set(mesh, { copy, matrices: -1, colors: -1 })
    })
    this.ready = true
  }

  private render(r: WebGLRenderer, scene: Scene, camera: Camera) {
    this.weight.value = 0
    const {x,y,z} = camera.position
    const margin = Math.min(x-600,1010-x,z+485,96-z,60-y,(y+15.65)*32)
    if (margin<=0) return
    if (!this.ready) this.collect(scene)
    if (!this.water || !this.links.size || !visibleInScene(this.water, scene) ||
        !camera.layers.test(this.water.layers)) return
    const clip = this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
    this.waterBounds.copy(this.water.geometry.boundingBox!).applyMatrix4(this.water.matrixWorld)
    // Only fragments at the surveyed lake level sample the reflection.
    this.waterBounds.min.y = Math.max(this.waterBounds.min.y, -15.7)
    this.waterBounds.max.y = Math.min(this.waterBounds.max.y, -15.6)
    if (this.waterBounds.isEmpty() || !this.frustum.intersectsBox(this.waterBounds)) return

    const w = this.tier === 'high' ? 640 : 384
    const h = Math.min(768, Math.max(128, Math.round(w * r.domElement.height / r.domElement.width)))
    const target = this.target ??= new WebGLRenderTarget(w, h)
    let dirty = !this.valid || !this.previousClip.equals(clip) || w !== target.width || h !== target.height
    // The mirror shader reflects *positions*. Test the original tree cells
    // against the reflected frustum, never against the main camera.
    clip.multiply(this.reflection)
    this.frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
    for (const [src, link] of this.links) {
      const dst = link.copy
      const visible = visibleInScene(src, scene) && this.frustum.intersectsObject(src)
      if (dst.visible !== visible) dirty = true
      dst.visible = visible
      if (!visible) continue
      if (!dst.matrix.equals(src.matrixWorld)) {
        dst.matrix.copy(src.matrixWorld)
        dst.matrixWorldNeedsUpdate = true
        dirty = true
      }
      if (src instanceof InstancedMesh && dst instanceof InstancedMesh) {
        const colors = src.instanceColor?.version ?? -1
        if (link.matrices !== src.instanceMatrix.version || link.colors !== colors || dst.count !== src.count) {
          link.matrices = src.instanceMatrix.version
          link.colors = colors
          dst.count = src.count
          dirty = true
        }
      }
    }
    if (!dirty) {
      this.weight.value = Math.min(1, margin / 16)
      return
    }
    this.valid = false
    target.setSize(w,h)
    const active = r.getRenderTarget(), alpha = r.getClearAlpha()
    r.getClearColor(this.clear)
    try {
      r.setRenderTarget(target)
      r.setClearColor(0,0)
      r.render(this.proxy,camera)
      this.previousClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      this.valid = true
      this.image.value = target.texture
      this.weight.value = Math.min(1,margin/16)
    } finally {
      r.setClearColor(this.clear,alpha)
      r.setRenderTarget(active)
    }
  }

  setQuality(tier: QualityTier) {
    if (tier !== this.tier) this.valid = false
    this.tier = tier
    if (tier === 'low') this.release()
  }

  private release() {
    this.valid = false
    this.image.value = null
    this.weight.value = 0
    this.target?.dispose()
    this.target = undefined
  }

  dispose() {
    this.releaseHook?.()
    this.release()
    // The originals own their GPU buffers and release them with the campus.
    this.paint.dispose()
    this.proxy.clear()
    for (const { copy } of this.links.values()) if (copy instanceof InstancedMesh) copy.dispose()
    this.links.clear()
    this.water = undefined
    this.ready = false
  }
}
