import {
  BackSide, Color, DirectionalLight, Fog, HemisphereLight, Mesh, ShaderMaterial,
  SphereGeometry, Vector3,
} from 'three'
import type { Scene, WebGLRenderer } from 'three'
import { QUALITY_CONFIG } from '../core/QualityConfig'
import type { QualityTier, TimeOfDay, Vec3 } from '../types/world'
import { skyFragment, skyVertex } from './sky'

interface Preset {
  zenith: number
  horizon: number
  cloudLight: number
  cloudShade: number
  discColor: number
  sun: number
  skyFill: number
  ground: number
  direction: Vec3
  sunIntensity: number
  hemiIntensity: number
  exposure: number
  stars: number
  visibility: number
}

// Keep ordinary casters on layer zero and opt the sun into depth-only batches.
export const SUN_SHADOW_LAYER = 1

/** Synced fog horizon per tier so distant buildings dissolve softly into mist before culling. */
export const FOG_FAR_BY_TIER: Record<QualityTier, number> = {
  low: 340,
  medium: 560,
  high: 880,
}

export const ATMOSPHERE_PRESETS: Record<TimeOfDay, Preset> = {
  morning: {
    zenith: 0x419ef3, horizon: 0xffe4cc, cloudLight: 0xfff6e3, cloudShade: 0xedc0b0,
    discColor: 0xffdfac, sun: 0xffddad, skyFill: 0xfff5ed, ground: 0x9eafbe,
    direction: [1, .58, -.28], sunIntensity: 2.45, hemiIntensity: 1.94,
    exposure: 1.02, stars: 0, visibility: .85,
  },
  noon: {
    zenith: 0x0567d8, horizon: 0xa9eaff, cloudLight: 0xfffdfb, cloudShade: 0x9ac6f8,
    discColor: 0xfff5d7, sun: 0xfff1d9, skyFill: 0xe2f5ff, ground: 0xbbbfdc,
    direction: [.53, 1, -.45], sunIntensity: 2.79, hemiIntensity: 2.17,
    exposure: 1.08, stars: 0, visibility: .98,
  },
  sunset: {
    zenith: 0x6466c7, horizon: 0xffb18a, cloudLight: 0xffdac3, cloudShade: 0xae79a0,
    discColor: 0xff9646, sun: 0xffb161, skyFill: 0xffdddf, ground: 0x9586ae,
    direction: [-1, .24, .18], sunIntensity: 3.14, hemiIntensity: 1.48,
    exposure: .99, stars: .06, visibility: .78,
  },
  night: {
    zenith: 0x08133a, horizon: 0x334a7a, cloudLight: 0x6479a3, cloudShade: 0x2a3762,
    discColor: 0x8dadf1, sun: 0x9fbaff, skyFill: 0x9ab3f3, ground: 0x837590,
    direction: [-.69, .59, -.86], sunIntensity: .73, hemiIntensity: .91,
    exposure: .78, stars: 1, visibility: .67,
  },
}

const colorKeys = ['zenith', 'horizon', 'cloudLight', 'cloudShade', 'discColor', 'sun', 'skyFill', 'ground'] as const
const scalarKeys = ['sunIntensity', 'hemiIntensity', 'exposure', 'stars', 'visibility'] as const

function state(preset: Preset) {
  const colors = {
    zenith: new Color(), horizon: new Color(), cloudLight: new Color(), cloudShade: new Color(),
    discColor: new Color(), sun: new Color(), skyFill: new Color(), ground: new Color(),
  }
  for (const key of colorKeys) colors[key].setHex(preset[key])
  return { ...preset, ...colors, direction: new Vector3(...preset.direction).normalize() }
}

/** Interpolate in linear light, including when a new room snapshot interrupts a transition. */
export class AnimeAtmosphere {
  private readonly current = state(ATMOSPHERE_PRESETS.noon)
  private readonly sun = new DirectionalLight()
  private readonly focus = new Vector3()
  private readonly right = new Vector3()
  private readonly up = new Vector3()
  private readonly fill = new HemisphereLight()
  private readonly fog = new Fog(0xffffff, 150, 560)
  private readonly sky = new Mesh(new SphereGeometry(1, 36, 18), new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    toneMapped: false,
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    uniforms: {
      zenith: { value: this.current.zenith }, horizon: { value: this.current.horizon },
      cloudLight: { value: this.current.cloudLight }, cloudShade: { value: this.current.cloudShade },
      discColor: { value: this.current.discColor }, sunDirection: { value: this.current.direction },
      stars: { value: 0 }, time: { value: 0 }, detail: { value: 1 },
    },
  }))
  private start = state(ATMOSPHERE_PRESETS.noon)
  private end = state(ATMOSPHERE_PRESETS.noon)
  private target: TimeOfDay = 'noon'
  private transition = 1
  private quality: QualityTier = 'medium'
  private scene?: Scene
  private renderer?: WebGLRenderer
  private previousFog: Scene['fog'] = null
  private previousExposure = 1

  init(scene: Scene, renderer: WebGLRenderer): void {
    this.scene = scene
    this.renderer = renderer
    this.previousExposure = renderer.toneMappingExposure
    this.previousFog = scene.fog
    scene.fog = this.fog
    this.sky.name = 'Campus sky'
    this.sky.frustumCulled = false
    this.sky.renderOrder = 1000
    this.sun.name = 'Campus sun'
    this.sun.shadow.camera.layers.enable(SUN_SHADOW_LAYER)
    this.sun.shadow.bias = -.00016
    this.sun.shadow.normalBias = .038
    this.sun.shadow.radius = 1.65
    scene.add(this.sky, this.sun, this.sun.target, this.fill)
    this.setQuality(this.quality)
    this.apply()
  }

  setQuality(tier: QualityTier): void {
    this.quality = tier
    const { shadows, shadowMapSize } = QUALITY_CONFIG[tier]
    const shadow = this.sun.shadow
    if (shadow.map && (!shadows || shadow.mapSize.width !== shadowMapSize)) {
      shadow.map.dispose()
      shadow.map = null
    }
    this.sun.castShadow = shadows
    shadow.mapSize.set(shadowMapSize, shadowMapSize)
    const extent = tier === 'high' ? 48 : 32
    Object.assign(shadow.camera, {
      left: -extent, right: extent, bottom: -extent, top: extent, near: .5, far: 240,
    })
    shadow.camera.updateProjectionMatrix()
    this.sky.material.uniforms.detail.value = { low: 0, medium: 1, high: 2 }[tier]
    this.apply()
  }

  setTimeOfDay(tod: TimeOfDay): void {
    if (tod === this.target) return
    this.target = tod
    this.transition = 0
    for (const key of colorKeys) this.start[key].copy(this.current[key])
    for (const key of scalarKeys) this.start[key] = this.current[key]
    this.start.direction.copy(this.current.direction)
    this.end = state(ATMOSPHERE_PRESETS[tod])
  }

  /** The player may be a kilometre from the square. Keep the shadow frustum local. */
  follow(position: Vec3): void {
    this.focus.fromArray(position)
    this.alignShadow()
  }

  private alignShadow(): void {
    const { shadow, target } = this.sun
    const direction = this.current.direction
    // Match the orthographic camera's lookAt basis. Leave depth continuous,
    // moving both ends by the same projected displacement to preserve aim.
    this.right.crossVectors(shadow.camera.up, direction).normalize()
    this.up.crossVectors(direction, this.right)
    const texelSize = (shadow.camera.right - shadow.camera.left) / shadow.mapSize.width
    const x = this.focus.dot(this.right), y = this.focus.dot(this.up)
    target.position.copy(this.focus)
      .addScaledVector(this.right, Math.round(x / texelSize) * texelSize - x)
      .addScaledVector(this.up, Math.round(y / texelSize) * texelSize - y)
    this.sun.position.copy(target.position).addScaledVector(direction, 120)
  }

  update(dt: number): void {
    this.sky.material.uniforms.time.value += dt
    if (this.transition === 1) return
    this.transition = Math.min(1, this.transition + dt / 1.6)
    const t = this.transition ** 2 * (3 - 2 * this.transition)
    for (const key of colorKeys) this.current[key].lerpColors(this.start[key], this.end[key], t)
    for (const key of scalarKeys) this.current[key] = this.start[key] + (this.end[key] - this.start[key]) * t
    this.current.direction.lerpVectors(this.start.direction, this.end.direction, t).normalize()
    this.apply()
  }

  get evening(): number {
    return Math.min(1, this.current.stars * 2.4)
  }

  get fogFar(): number {
    return this.fog.far
  }

  dispose(): void {
    this.sky.removeFromParent()
    this.sun.removeFromParent()
    this.sun.target.removeFromParent()
    this.fill.removeFromParent()
    this.sky.geometry.dispose()
    this.sky.material.dispose()
    this.sun.dispose()
    this.fill.dispose()
    if (this.scene?.fog === this.fog) this.scene.fog = this.previousFog
    if (this.renderer) this.renderer.toneMappingExposure = this.previousExposure
    this.scene = undefined
    this.renderer = undefined
  }

  private apply(): void {
    const preset = this.current
    this.sky.material.uniforms.stars.value = preset.stars
    this.sun.color.copy(preset.sun)
    this.sun.intensity = preset.sunIntensity
    this.alignShadow()
    this.fill.color.copy(preset.skyFill)
    this.fill.groundColor.copy(preset.ground)
    // Cooler sky-side fill preserves the warm sunlit edges. Retain enough
    // blue ambient light at night to read unlit steps and canopy silhouettes.
    if (this.quality !== 'low') {
      const night = Math.min(1, preset.stars * 1.5)
      const sky = this.fill.color, bounce = this.fill.groundColor
      sky.r *= .76 + night * .57
      sky.g *= .86 + night * .46
      sky.b *= 1.01 + night * .21
      bounce.r *= .82 + night * .55
      bounce.g *= .71 + night * .61
      bounce.b *= .74 + night * .47
      // More directional separation on overhangs, while retaining the
      // original dusk and night adaptation as the sun drops.
      const day = (1-night)*Math.max(0, Math.min(1,(preset.direction.y-.17)*1.7))
      sky.multiplyScalar(1-.095*day)
      bounce.multiplyScalar(1-.21*day)
      this.sun.color.multiplyScalar(1+.083*day)
      this.sun.color.r *= 1.11
      this.sun.color.g *= 1.045
    }
    this.fill.intensity = preset.hemiIntensity
    this.fog.color.copy(preset.horizon)
    this.fog.far = FOG_FAR_BY_TIER[this.quality] * preset.visibility
    this.fog.near = this.fog.far * .28
    if (this.renderer) this.renderer.toneMappingExposure = preset.exposure
  }
}
