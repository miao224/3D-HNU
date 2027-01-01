import {
  DataTexture, LinearFilter, Material, RedFormat, SRGBColorSpace, Texture, TextureLoader,
} from 'three'
import type { MeshStandardMaterial, Vector3 } from 'three'
import atlasURL from './greenery.webp'

// Project only onto terrain and the exported turf swatch. Large rectangular
// lawns are instances of B_Profiles_box; irregular banks are in B_Pigment.
// The original grass UVs do not extend across these two kinds of surface.
const width = 1536, height = 960
const ground = `
  if (vLawn.z > .999 && length(vViewPosition) < 110.) {
    vec2 p = vLawn.xy;
    float d = length(vViewPosition);
    float mip = clamp(log2(max(1., d * .235)), 0., 5.);
    // Broad changes in the cut of the grass break up the tile grid.
    vec2 drift = sin(p.yx * vec2(.54,.82) + p * .21);
    vec2 uv = fract((p + .34 * drift) / 5.5);
    vec3 strokes = textureLod(greenAtlas, vec2(.504) + uv * .492, mip).rgb;
    float shade = textureLod(greenContact, (p + 480.) / vec2(1536.,960.), 0.).r;
    vec3 tint = vec3(.26,.38,.27) + strokes * vec3(.78,.86,.78);
    tint *= vec3(1.,.98,1.) + dot(drift,vec2(.065,.036)) * vec3(1.,.54,-.35);
    // Only the two cut turf panels facing Red Hall, in their local frame.
    if (p.x > -4. && p.x < 33. && p.y > 32. && p.y < 57.) {
      vec2 q = mat2(-.999788,-.02057,.02057,-.999788)*(p-vec2(14.25,58.82));
      q -= vec2(q.x < 0. ? -12. : 11.04,13.766);
      vec2 rim = vec2(6.025,11.295)-abs(q);
      float edge = min(rim.x,rim.y);
      if (edge > 0.) {
        float cut = sin(dot(q,vec2(1.66,.72))+.045*drift.x);
        float stripe = smoothstep(-.24,.24,cut) - .5;
        float border = smoothstep(.38,.52,edge);
        tint *= mix(vec3(.66,.78,.67),vec3(.88,.94,.81) + stripe*.17,border);
        tint *= .78 + .22*smoothstep(.0,.23,edge);
      }
    }
    float nearMix = 1. - smoothstep(32.,100.,d);
    diffuseColor.rgb *= mix(vec3(1.), tint * (1. - shade * .64), nearMix);
  }
`

export class Greenery {
  private image?: Texture
  private contact?: DataTexture
  private readonly switches: MeshStandardMaterial[] = []
  private enabled = true

  get atlas() {
    if (!this.image) {
      const map = typeof document === 'undefined' ? new Texture() : new TextureLoader().load(atlasURL)
      map.flipY = false
      map.colorSpace = SRGBColorSpace
      this.image = map
    }
    return this.image
  }

  private get field() {
    if (!this.contact) {
      const t = new DataTexture(new Uint8Array(width * height), width, height, RedFormat)
      t.minFilter = t.magFilter = LinearFilter
      t.needsUpdate = true
      this.contact = t
    }
    return this.contact
  }

  // Independent of the sun. Rebuild only after loading or changes to the
  // destruction slots, so overlapping crowns and restores remain correct.
  refresh(trees: Iterable<{ visible: boolean, radius: number, center: Vector3 }>) {
    if (!this.enabled) return
    const map = this.field
    const pixels = map.image.data as Uint8Array
    pixels.fill(0)
    for (const { center, radius, visible } of trees) {
      if (!visible) continue
      const x = center.x + 479.5, z = center.z + 479.5
      const r = Math.min(8, radius * 1.22)
      for (let j = Math.max(0, Math.ceil(z - r)); j <= Math.min(height - 1, z + r); j++) {
        for (let i = Math.max(0, Math.ceil(x - r)); i <= Math.min(width - 1, x + r); i++) {
          const d2 = (i-x)**2 + (j-z)**2
          const falloff = Math.max(0, 1 - d2 / (r*r))
          const k = j * width + i
          pixels[k] = Math.max(pixels[k], Math.min(255, 140 * falloff**2 + 155 / (1 + d2 * 3)))
        }
      }
    }
    map.needsUpdate = true
  }

  apply(m: MeshStandardMaterial, role: string) {
    const terrain = m.name === 'HNU_grass'
    if (role !== 'base' || (!terrain && m.name !== 'HNU_pigment' && m.name !== 'HNU_trim')) return
    const before = m.onBeforeCompile
    // Preserve both the default (callback source) and dynamic facade keys.
    const key = m.customProgramCacheKey === Material.prototype.customProgramCacheKey
      ? () => before.toString() : m.customProgramCacheKey.bind(m)
    this.switches.push(m)
    m.customProgramCacheKey = () => key() + (this.enabled ? '/grass/' + terrain : '')
    m.onBeforeCompile = (s, renderer) => {
      before.call(m, s, renderer)
      if (!this.enabled) return
      s.uniforms.greenAtlas = { value: this.atlas }
      s.uniforms.greenContact = { value: this.field }
      s.vertexShader = 'varying vec3 vLawn;\n' + s.vertexShader.replace('#include <project_vertex>', `
        #include <project_vertex>
        vec4 lawnPoint = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          lawnPoint = instanceMatrix * lawnPoint;
        #endif
        vLawn = vec3((modelMatrix * lawnPoint).xz, ${terrain ? '1.' : '0.'});
        #if defined(USE_COLOR) || defined(USE_INSTANCING_COLOR)
          ${terrain ? '' : 'vLawn.z = float(all(lessThan(abs(vColor.rgb * 255. - vec3(56.,122.,31.)),vec3(.25))));'}
        #endif
      `)
      s.fragmentShader = 'uniform sampler2D greenAtlas, greenContact; varying vec3 vLawn;\n' +
        s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>' + ground)
    }
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return
    this.enabled = enabled
    for (const material of this.switches) material.needsUpdate = true
  }

  dispose() {
    this.image?.dispose()
    this.contact?.dispose()
    this.image = this.contact = undefined
    this.switches.length = 0
  }
}
