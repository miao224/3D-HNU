import {
  DepthTexture, FloatType, NoBlending, SRGBColorSpace, ShaderMaterial, Vector2, WebGLRenderTarget,
} from 'three'
import type { PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { QualityTier } from '../types/world'
import { QUALITY_CONFIG } from './QualityConfig'

// Preserve the output dimensions. Spend spare internal pixels on subpixel
// geometry, bounded by the same per-tier budget on phones and large displays.
export function sampleSize(width: number, height: number, tier: QualityTier, boost: boolean) {
  const scale = boost ? Math.max(1, Math.min(
    { low: 1, medium: 1.2, high: 1.5 }[tier], Math.sqrt(QUALITY_CONFIG[tier].maxPixels / (width * height)),
  )) : 1
  return [Math.max(width, Math.floor(width * scale)), Math.max(height, Math.floor(height * scale))]
}

// Three r188 only applies the per-material tone map and output transform
// to the default framebuffer and presentation targets. Use that path with
// explicit RGBA8 storage, never a second sRGB transfer on readback. No XR
// session, tracking or XR framebuffer is requested.
class DisplayTarget extends WebGLRenderTarget {
  readonly isXRRenderTarget = true
}

export class CoveragePass {
  private target?: DisplayTarget
  private readonly pixel = new Vector2()
  private readonly filter = new ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false, blending: NoBlending,
    uniforms: { sceneColor: { value: null }, pixel: { value: this.pixel } },
    vertexShader: `
      varying vec2 coord;
      void main() {
        coord = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D sceneColor;
      uniform vec2 pixel;
      void main() {
        // Rotated samples integrate thin horizontal, vertical and slanted
        // edges. Keep the unfiltered centre in low-contrast texture detail.
        vec2 a = pixel * vec2(.37, .16);
        vec2 b = pixel * vec2(-.16, .37);
        vec3 p = texture2D(sceneColor, coord).rgb;
        vec3 l = texture2D(sceneColor, coord-a).rgb;
        vec3 r = texture2D(sceneColor, coord+a).rgb;
        vec3 t = texture2D(sceneColor, coord-b).rgb;
        vec3 d = texture2D(sceneColor, coord+b).rgb;
        vec3 span = max(max(l,r),max(t,d)) - min(min(l,r),min(t,d));
        float edge = smoothstep(.025, .14, max(span.r,max(span.g,span.b)));
        gl_FragColor = vec4(mix(p, .25*(l+r+t+d), .32 + .63 * edge), 1.);
      }`,
  })
  private readonly quad = new FullScreenQuad(this.filter)
  private readonly samples: number
  private readonly floatDepth: boolean
  private readonly nativeAA: boolean
  private failed = false

  constructor(private readonly renderer: WebGLRenderer) {
    const gl = renderer.getContext() as WebGL2RenderingContext
    this.nativeAA = !!gl.getContextAttributes()?.antialias
    const supports = (format: number) => Array.from<number>(
      gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) ?? [],
    )
    const color = supports(gl.RGBA8)
    const depth = renderer.capabilities.reversedDepthBuffer ? supports(gl.DEPTH_COMPONENT32F) : []
    const standard = supports(gl.DEPTH_COMPONENT24)
    this.samples = [4, 2].find(n => color.includes(n) && (depth.includes(n) || standard.includes(n))) ?? 0
    this.floatDepth = depth.includes(this.samples)
  }

  get boosted() {
    return !!this.target && this.target.width > this.renderer.domElement.width
  }

  resize(tier: QualityTier, boost: boolean) {
    const r = this.renderer
    // A cold low-tier canvas has no hardware AA. Use only a single
    // native-size colour/depth pair there. If low is selected on a canvas
    // already created with AA, keep its native resolve and free the target.
    const low = tier === 'low'
    const samples = low ? 0 : this.samples
    if ((low ? this.nativeAA : !samples) || this.failed) {
      this.release()
      return
    }
    const { width, height } = r.domElement
    if (!width || !height) return
    const [w, h] = sampleSize(width, height, tier, boost)
    this.pixel.set(1 / width, 1 / height)
    if (this.target?.width === w && this.target.height === h && this.target.samples === samples) return
    this.release()
    const gl = r.getContext()
    if (Math.max(w,h) > Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), r.capabilities.maxTextureSize)) return
    const target = new DisplayTarget(w, h, {
      colorSpace: SRGBColorSpace, internalFormat: 'RGBA8', samples,
      depthTexture: (low ? r.capabilities.reversedDepthBuffer : this.floatDepth) ? new DepthTexture(w, h, FloatType) : null,
      resolveDepthBuffer: false, storeMultisampledDepthBuffer: false, storeMultisampledColorBuffer: false,
    })
    this.target = target
    this.filter.uniforms.sceneColor.value = target.texture
    // Validate the actual combination, not just the advertised sample counts.
    try {
      r.setRenderTarget(target)
      this.failed = gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
    } catch {
      this.failed = true
    } finally {
      r.setRenderTarget(null)
      if (this.failed) {
        this.release()
        console.warn('[CoveragePass] Unsupported framebuffer. Using native rendering.')
      }
    }
  }

  render(scene: Scene, camera: PerspectiveCamera) {
    const r = this.renderer
    if (!this.target) return r.render(scene, camera)
    try {
      r.setRenderTarget(this.target)
      r.render(scene, camera)
    } finally {
      r.setRenderTarget(null)
    }
    const auto = r.info.autoReset
    try {
      r.info.autoReset = false
      this.quad.render(r)
    } finally {
      r.info.autoReset = auto
    }
  }

  private release() {
    this.target?.dispose()
    this.target = undefined
    this.filter.uniforms.sceneColor.value = null
  }

  dispose() {
    this.release()
    this.filter.dispose()
    this.quad.dispose()
  }
}
