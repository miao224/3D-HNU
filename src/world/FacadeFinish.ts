import { Float32BufferAttribute, LinearFilter, TextureLoader, Vector3, Vector4 } from 'three'
import type { InstancedMesh, MeshStandardMaterial, Texture } from 'three'
import type { QualityTier, Vec3 } from '../types/world'
import layout from './facade-sites.json'
import contactUrl from './facade-contact.png'

// The exporter shares each rim between the end cap and the curved side.
// Split the two normals only on the known, untextured unit cylinder prototypes.
// Boxes, low-sided prisms, tapers and authored normals stay as exported.
export function roundColumn(mesh: InstancedMesh) {
  const match = /^B_Profiles_tube(12|14|16|18|20)$/.exec(mesh.name)
  if (!match) return false
  const geometry = mesh.geometry
  const { index, attributes } = geometry
  const p = attributes.position
  const count = 2 * Number(match[1])
  if (!index || index.count !== (2 * count - 4) * 3 || !p || p.count !== count ||
    Object.keys(attributes).length !== 1) return false

  const points: number[] = [], sides: number[] = [], caps: number[] = []
  for (let i = 0; i < count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    if (Math.abs(x * x + z * z - 1) > .001 || Math.abs(y) !== .5) return false
    points.push(x, y, z)
    sides.push(x, 0, z)
    caps.push(0, Math.sign(y), 0)
  }
  const ids = Array.from(index.array)
  for (let i = 0; i < ids.length; i += 3) {
    const y = p.getY(ids[i])
    if (p.getY(ids[i + 1]) !== y || p.getY(ids[i + 2]) !== y) continue
    for (let k = i; k < i + 3; k++) ids[k] += count
  }
  const rounded = geometry.clone()
  rounded.setAttribute('position', new Float32BufferAttribute(points.concat(points), 3))
  rounded.setAttribute('normal', new Float32BufferAttribute(sides.concat(caps), 3))
  rounded.setIndex(ids)
  mesh.geometry = rounded
  return true
}

// One filtered projection at the nearest frontage. Reconstruct position
// from view space so the academy also works without interior clip planes.
const contact = `
{
  vec3 local = cameraPosition - vViewPosition * mat3(viewMatrix) - facadeOrigin.xyz;
  float z = dot(local.xz, facadeAxes.xy);
  float x = dot(local.xz, facadeAxes.yx * vec2(1., -1.));
  float y = local.y;
  float h = y + 4. - z * .16;
  float ppm = facadeAxes.z;
  vec2 sizeM = facadeTile.zw / ppm;
  vec2 p = vec2(x + sizeM.x * .5, h);
  float range = facadeOrigin.w * (1. - smoothstep(34., 80., length(vViewPosition)));
  if (range > .001 && z > -20. && z < 12. &&
      all(greaterThan(p,vec2(0.))) && all(lessThan(p,sizeM))) {
    vec2 uv = (facadeTile.xy + ppm * p) / vec2(${layout.width}., ${layout.height}.);
    vec3 data = textureLod(facadeContact, uv, 0.).rgb;
    float matched = 1. - smoothstep(.15,.58,abs(data.g*32.-20.-z));
    vec2 border = min(p,sizeM-p);
    float edge = smoothstep(.08,1.8,min(border.x,border.y));
    vec3 wn = normal * mat3(viewMatrix);
    float facing = abs(dot(wn.xz,facadeAxes.xy));
    float foot = .24 * (1.-smoothstep(-.4,1.3,y));
    float cavity = min(.79, data.r*2.36 + data.b*.43 + foot) * matched * (.26+.74*facing);
    // The academy roof and hanging lamps hide the wall in the single-depth
    // elevation. Model the visible sky at the recessed entrance in its own
    // frame instead. Dimensions from boxes 209653 and 209881..6 in the GLB.
    if (facadeAxes.w < -.5) {
      vec2 delta = local.xz + vec2(.4203,.1133);
      vec2 front = vec2(.9823,.18734);
      float u = abs(dot(delta, vec2(front.y,-front.x)));
      float v = dot(delta,front);
      float above = y - .46;
      float inside = 1.-smoothstep(10.7,12.3,u);
      inside *= smoothstep(-1.6,-.2,v) * (1.-smoothstep(3.4,5.2,v));
      inside *= smoothstep(-1.2,-.2,above) * (1.-smoothstep(4.2,5.1,above));
      float recess = 1.-smoothstep(4.82,5.23,u);
      float wallZ = mix(2.87,.24,recess);
      float wallDistance = abs(v-wallZ);
      float height = max(.0,4.14-above);
      float overhang = max(.0,3.33-v);
      // Angular extent of the horizontal eave, then local contact near
      // the two returns, plinth and projecting frame. Never stamp the
      // silhouette of a forward object onto the recessed wall behind it.
      float shelter = 1.-height * inversesqrt(.05+height*height+overhang*overhang);
      float corner = (1.-smoothstep(0.,1.24,abs(4.83-u))) * (1.-smoothstep(.3,2.71,v));
      float footShade = 1.-smoothstep(.0,.92,abs(above));
      float trim = 1.-smoothstep(.0,.3,abs(u-1.54));
      trim *= 1.-smoothstep(2.94,3.27,above);
      float contactShade = (.17*footShade + .115*trim) * (1.-smoothstep(.05,.92,wallDistance));
      float localAO = .47*shelter + .19*corner + contactShade;
      cavity = mix(cavity, min(.66,localAO), inside);
    }
    // Contact at the foot of the exterior and either side of the clear opening.
    float ground = smoothstep(.5,.96,wn.y);
    float surround = 1.-smoothstep(0.,1.35,abs(z));
    float jamb = smoothstep(1.58,2.25,abs(x)) * (1.-smoothstep(2.42,3.8,abs(x)));
    float base = (1.-smoothstep(.24,1.16,abs(y))) * ground * surround *
      (.35*jamb + .28*(1.-smoothstep(1.4,2.85,abs(x))));
    float ao = min(.82, cavity + base) * range * edge;
    reflectedLight.indirectDiffuse *= vec3(1.) - ao * vec3(1.,.94,.82);
    reflectedLight.indirectSpecular *= 1. - ao;
    reflectedLight.directDiffuse *= 1. - ao * .29;

    // Light leaving the existing door. Simulate a broad warm source instead
    // of adding 18 real-time point lights. Stop at the rear wall plane.
    float span = max(0.,z);
    float fall = 1.-smoothstep(0.,9.,span);
    float cone = 1.-smoothstep(1.34,2.3+span*.5,abs(x));
    float reach = smoothstep(-.65,.1,z) * (1.-smoothstep(2.3,4.45,y));
    float spill = cone * fall * fall * reach * (.22+.78*ground+.46*jamb);
    float intensity = facadeAxes.w > .5 ? spill : .38*spill + .26*reach *
      (1.-smoothstep(0.,1.9,abs(abs(x)-2.9))) * fall;
    reflectedLight.indirectDiffuse += (diffuseColor.rgb+.065) * vec3(1.,.53,.19) *
      (1.46 * doorLight * intensity * range);
  }
}
`

// Sky and ground come from the existing time-of-day hemisphere. A smooth
// horizon gives grazing windows a reflection without another scene pass.
const glazing = `
  #if NUM_HEMI_LIGHTS > 0
    vec3 eye = normalize(vViewPosition);
    vec3 reflected = reflect(-eye, normal) * mat3(viewMatrix);
    float rim = pow(1. - clamp(dot(eye, normal), 0., 1.), 4.);
    float horizon = smoothstep(-.13, .065, reflected.y);
    vec3 sky = hemisphereLights[0].skyColor *
      mix(vec3(.34, .42, .47), vec3(.045, .145, .31), smoothstep(.025, .72, reflected.y));
    vec3 ground = hemisphereLights[0].groundColor * vec3(.038, .066, .085);
    // Transparent panes keep real interiors. A broad, broken horizon
    // reduces the uniform milky veil on Red Hall and the library.
    float cloud = smoothstep(.15,.81,sin(reflected.x*11.2+reflected.z*6.1)
      *.47+sin(reflected.y*19.4+reflected.x*7.3)*.33+.37);
    float high = smoothstep(.02,.25,reflected.y);
    sky *= vec3(.74,.87,1.) * (.64+.41*cloud*high);
    outgoingLight = outgoingLight * .67 + mix(ground,sky,horizon)*(.32+rim*.59);
  #endif
`

export class FacadeFinish {
  private atlas?: Texture
  private tier: QualityTier = 'medium'
  private readonly switches: Array<(tier: QualityTier) => void> = []

  private readonly origin = { value: new Vector4(0,0,0,0) }
  private readonly axes = { value: new Vector4(0,1,8,0) }
  private readonly tile = { value: new Vector4(0,0,384,224) }
  private readonly light = { value: 0 }

  // One uniform update for all surfaces. Fade fully on the bisector before
  // changing tiles. No atlas sample outside the local influence radius.
  follow([x, , z]: Vec3) {
    let nearest = layout.sites[0], best = Infinity, second = Infinity
    for (const site of layout.sites) {
      const dx = x - site.position[0], dz = z - site.position[2]
      const d = dx*dx + dz*dz
      if (d < best) { second = best; best = d; nearest = site }
      else if (d < second) second = d
    }
    const dist = Math.sqrt(best)
    const weight = Math.max(0, Math.min(1, (Math.sqrt(second)-dist)/6, (78-dist)/32))
    const { position, axis, tile, ppm, id } = nearest
    this.origin.value.set(position[0], position[1], position[2], weight)
    this.axes.value.set(axis[0], axis[1], ppm, id === 'yuelu_gate' ? -1 : id === 'grand_auditorium' ? 0 : 1)
    this.tile.value.fromArray(tile)
  }

  setEvening(value: number) { this.light.value = value }

  private get enabled() { return this.tier !== 'low' }

  apply(m: MeshStandardMaterial, role: string) {
    const glass = m.name === 'HNU_glass' && role === 'glass'
    const brick = m.name === 'HNU_brick', stone = m.name === 'HNU_masonry'
    const metal = m.name === 'HNU_metal'
    const column = role === 'column'
    const wall = m.name === 'HNU_pigment' || (m.name === 'HNU_trim' && !column)
    const occluded = wall || glass || brick || stone || m.name === 'HNU_asphalt' || m.name === 'HNU_paving'
    if (!column && !occluded && !glass && !metal && !stone && !brick) return
    const base = m.onBeforeCompile, key = m.customProgramCacheKey()
    const flat = m.flatShading, rough = m.roughness, alpha = m.opacity, bump = m.bumpMap, scale = m.bumpScale
    const relief = (stone || brick) && m.map && !m.normalMap && !bump
    const target = glass ? .23 : metal ? .41 : brick ? .82 : stone ? .76 : rough
    const change = (tier: QualityTier) => {
      const enabled = tier !== 'low'
      if (column) m.flatShading = enabled ? false : flat
      m.roughness = enabled ? target : rough
      if (glass) m.opacity = enabled ? .64 : alpha
      if (relief) {
        // Masonry covers most of the library forecourt. Reserve its three
        // extra height samples per fragment for the high tier.
        const detail = enabled && (brick || tier === 'high')
        m.bumpMap = detail ? m.map : bump
        m.bumpScale = detail ? (brick ? -.019 : .011) : scale
      }
      m.needsUpdate = true
    }
    this.switches.push(change)
    change(this.tier)
    if (!glass && !occluded) return
    m.customProgramCacheKey = () => this.enabled ? key + '/facade/' + !!occluded + '/' + glass : key
    m.onBeforeCompile = (shader, renderer) => {
      base.call(m, shader, renderer)
      if (!this.enabled) return
      if (occluded) {
        if (!this.atlas) {
          this.atlas = new TextureLoader().load(contactUrl)
          this.atlas.flipY = false
          this.atlas.generateMipmaps = false
          this.atlas.minFilter = LinearFilter
        }
        shader.uniforms.facadeContact = { value: this.atlas }
        shader.uniforms.facadeOrigin = this.origin
        shader.uniforms.facadeAxes = this.axes
        shader.uniforms.facadeTile = this.tile
        shader.uniforms.doorLight = this.light
        shader.fragmentShader = `uniform sampler2D facadeContact;
          uniform vec4 facadeOrigin, facadeAxes, facadeTile;
          uniform float doorLight;
        ` + shader.fragmentShader.replace('#include <aomap_fragment>', '#include <aomap_fragment>' + contact)
      }
      if (glass) shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>', glazing + '#include <opaque_fragment>')
    }
  }

  setQuality(tier: QualityTier) {
    if (this.tier === tier) return
    this.tier = tier
    for (const change of this.switches) change(tier)
  }

  dispose() {
    this.atlas?.dispose()
    this.atlas = undefined
    this.switches.length = 0
  }
}
