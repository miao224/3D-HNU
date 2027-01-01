import { Color, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import type { Object3D } from 'three'
import { Model } from '../core/Model'

// DigitalHNU linear-byte instance colours, expressed in sRGB. No threshold
// on "blue": the same batch contains roofs, signs, ponds and pilasters.
const inset = [0x45657d,0x456883,0x517188,0x567a91,0x658295,0x353d40,0x2a495f,0x476880,0x496677,0x656660]
const steel = [0x454945,0x2e4047,0x263b4b,0x404d53,0x3d454b,0x263847]
const curtain = [0x354d51,0x455c68,0x425668,0x637981,0x2a4049,0x2a3b42]
const palette = new Set([...inset, ...steel, ...curtain])
const solid = new Set(inset)
const ribbon = new Set(curtain)
const accepted = /^Campus\/(core_plaza|south_engineering|peach_lake_east|yuelu_academy)$/

// Units are fractions of the original glazing width/height, *metres* in
// depth. Centre remains open: existing panes, mullions and transoms survive.
function prototype(kind: string) {
  const m = new Model()
  const warm = kind === 'sandstone', band = kind === 'band'
  const frame = warm ? 0xccbca2 : band ? 0x71818b : 0x54636b
  const cill = warm ? 0xd1c7b3 : band ? 0x9fa7a7 : 0xc6c4b9
  const metal = warm ? 0x78716a : 0x35424a
  const depth = band ? .135 : warm ? .273 : .218
  const w = band ? .016 : .032
  for (const s of [-1,1]) {
    m.box(metal,[s*(.5-w*.19),0,.065],[w*.61,.996,.156])
    m.box(frame,[s*(.5+w*.45),0,depth*.46],[w,.99,depth])
    if (!band) m.box(warm ? 0xe2d4bd : 0x98a0a4,[s*(.5+w*.81),0,depth],[.014,1.01,.033])
  }
  const width = band ? 1.011 : 1.089
  m.box(metal,[0,.488,.066],[.987,.024,.165])
  m.box(frame,[0,.518,depth*.53],[width,.048,depth*1.22])
  m.box(cill,[0,.542,depth*1.105],[width,.019,.071])
  m.box(metal,[0,-.501,.085],[1.006,.027,.193])
  m.box(cill,[0,-.534,depth*.58],[width,.046,depth*1.34])
  if (!band) {
    // Sloping flashing, drip channel and a shadow line under the cap.
    m.box(warm ? 0x938774 : 0x66757c,[0,-.56,depth*1.07],[width-.025,.014,.086])
    m.box(0xdad6c9,[0,-.515,depth*1.24],[width,.02,.05])
    if (warm) m.box(0x9d8e77,[0,.471,.056],[.026,.098,.119])
  }
  if(kind.startsWith('business')) {
    // The room would obscure the original 49 mm mullion and 55 mm transom.
    m.box(metal,[0,0,.058],[.049,.985,.108])
    m.box(metal,[0,kind==='businessLower' ? .167 : .195,.047],[.996,.017,.087])
  }
  const part = m.build('Profile')
  part.material.dispose()
  return part.geometry
}

export function addWindowJoinery(root: Object3D) {
  if (!accepted.test(root.name)) return
  const source = root.getObjectByName('B_Profiles_quad')
  if (!(source instanceof InstancedMesh) || !source.instanceColor || source.geometry.attributes.position?.count !== 4) return
  const a = source.instanceMatrix.array, rgb = new Color(), tmp = new Vector3()
  const cells = new Map<string, { kind: string, ids: number[] }>()
  for (let i=0; i<source.count; i++) {
    const k = i*16
    if (Math.abs(a[k+5])>.002 || Math.abs(a[k+1])>.003) continue
    const h = Math.abs(a[k+9])
    if (h<1.52 || h>3.95) continue
    const w = tmp.fromArray(a,k).length()
    if (w<.86 || w>4.7) continue
    const tint = rgb.fromBufferAttribute(source.instanceColor,i).getHex()
    if (!palette.has(tint)) continue
    let kind = solid.has(tint) ? 'sandstone' : ribbon.has(tint) || w<1.48 ? 'band' : 'steel'
    // The two storeys of the Business interior close 229 mm in front of
    // the GLB panes. Seat only these cards on the outer face, including
    // the two above the portal. No cut in the collision or interior shell.
    if (root.name==='Campus/south_engineering' && Math.abs(w-1.01)<.006 && a[k+6]<-.9999) {
      const dx=a[k+12]-130, dz=a[k+14]-300.37, y=a[k+13]+2.28
      const d=dx*.0042+dz*.99999118, u=Math.abs(dx*.99999118-dz*.0042)
      const lower=Math.abs(y-1.932)<.006 && Math.abs(h-3.039)<.007 && u>3.2
      const upper=Math.abs(y-5.764)<.006 && Math.abs(h-3.318)<.007
      if ((lower || upper) && Math.abs(d+.229)<.005 && u<18.85) {
        a[k+12]+=(.019-d)*.0042
        a[k+14]+=(.019-d)*.99999118
        kind=lower ? 'businessLower' : 'businessUpper'
        source.instanceMatrix.needsUpdate=true
        source.boundingBox=source.boundingSphere=null
      }
    }
    const key = kind + '/' + Math.floor(a[k+12]/54) + '/' + Math.floor(a[k+14]/54)
    let cell = cells.get(key)
    if (!cell) cells.set(key, cell={kind,ids:[]})
    cell.ids.push(i)
  }
  const material = new MeshStandardMaterial({vertexColors:true, roughness:.69, metalness:.08})
  const shapes = new Map<string,ReturnType<typeof prototype>>()
  const matrix = new Matrix4()
  for (const [key,{kind,ids}] of cells) {
    if (!shapes.has(kind)) shapes.set(kind,prototype(kind))
    const mesh = new InstancedMesh(shapes.get(kind)!,material,ids.length)
    mesh.name = 'Joinery/' + key
    for (const [j,i] of ids.entries()) {
      const k=i*16, x=-a[k+4], z=-a[k+6]
      const w=tmp.fromArray(a,k).length(), h=Math.abs(a[k+9])
      // The exporter uses XZ cards. Local -Y points to the outer profiles.
      matrix.set(z*w,0,x,a[k+12], 0,h,0,a[k+13], -x*w,0,z,a[k+14], 0,0,0,1)
      mesh.setMatrixAt(j,matrix)
    }
    root.add(mesh)
  }
  if (!cells.size) material.dispose()
}

// Analytic, view-dependent reflections on the opaque cards. Unlike real
// transparent B_Glazing, these can show simulated space behind the pane.
const matches = [...palette].map(hex=>{
  const c = new Color(hex).toArray().map(v=>Math.round(255*v)+'.')
  return 'all(equal(bytes,vec3('+c.join(',')+')))'
}).join(' || ')
const vertex = `
  vec3 bytes = floor(instanceColor * 255. + .5);
  float wide = length(instanceMatrix[0].xyz), tall = abs(instanceMatrix[2].y);
  bool pane = abs(instanceMatrix[1].y)<.002 && wide>.46 && tall>.49 && wide<7. &&
    (${matches});
  vPane = vec4(position.xz*vec2(wide,-sign(instanceMatrix[2].y)*tall),wide,tall);
  vRoom = vec4(normalize(instanceMatrix[0].xz), pane ? 1. : 0.,
      fract(dot(floor(instanceMatrix[3].xyz*3.),vec3(.1261,.371,.4197))));
`
// Project a rear wall, drawn blinds and the two side jambs in pane space.
// Derivatives smooth the slats before the room fades into a sky reflection.
const room = `
  // The existing mix reaches the unmodified PBR result at 170 metres.
  if(vRoom.z>.5 && dot(vViewPosition,vViewPosition)<28900.) {
    vec3 eye = normalize(vViewPosition);
    vec3 view = eye * mat3(viewMatrix);
    vec3 ray = reflect(-eye,normal)*mat3(viewMatrix);
    float facing = max(.12,abs(dot(normal,eye)));
    float seed = vRoom.w, dist = length(vViewPosition);
    vec2 uv = vPane.xy, halfPane = vPane.zw*.5;
    vec2 edge = halfPane - abs(uv);
    float reveal = smoothstep(.0,.124,min(edge.x,edge.y));
    vec2 behind = uv + vec2(-dot(view.xz,vRoom.xy),view.y)*(.52/facing);
    float side = smoothstep(-.03,.05,halfPane.x-abs(behind.x));
    float ceiling = smoothstep(-.05,.08,behind.y+halfPane.y);
    float drawn = (1.-smoothstep(.42,.45,(uv.y/halfPane.y+1.)*.5 - seed*.67 + .31))*step(.33,seed);
    float slat = cos(uv.y*104.)*(1.-smoothstep(.009,.048,dist*.00155/facing));
    vec3 linen = vec3(.145,.158,.153)*(.87+.19*slat);
    vec3 inside = outgoingLight*(.29+.33*side)*(.6+.4*ceiling);
    vec3 daylight = hemisphereLights[0].skyColor;
    inside += linen*daylight*(drawn*.55 + (1.-side)*.13);
    inside += vec3(1.,.54,.21)*joineryNight*step(.745,seed)*(.13+.38*drawn+.16*side);
    float haze = smoothstep(-.21,.26,ray.y);
    float roll = sin(ray.x*14.+ray.z*6.)*.04 + sin(ray.z*32.+ray.x*27.)*.025;
    vec3 sky = mix(vec3(.16,.235,.31),vec3(.039,.105,.24),smoothstep(.04,.73,ray.y));
    vec3 ground = vec3(.016,.033,.038) + vec3(.023,.025,.021)*haze;
    vec3 outside = daylight * mix(ground,sky,smoothstep(-.09+roll,.14+roll,ray.y));
    float fresnel = pow(1.-min(1.,facing),3.);
    vec3 paneColor = inside + outside*(.34+.56*fresnel);
    paneColor *= (.62+.38*reveal)*(.76+.24*smoothstep(.0,.26,uv.y+halfPane.y));
    outgoingLight = mix(outgoingLight,paneColor,1.-smoothstep(75.,170.,dist));
  }
`

export function shadePanes(m: MeshStandardMaterial, night: {value:number}, enabled: ()=>boolean) {
  const before=m.onBeforeCompile, key=m.customProgramCacheKey.bind(m)
  m.customProgramCacheKey=()=>key()+(enabled()?'/joinery':'')
  m.onBeforeCompile=(shader,renderer)=>{
    before.call(m,shader,renderer)
    if (!enabled() || !shader.instancing || !shader.instancingColor) return
    shader.uniforms.joineryNight=night
    const varying='varying vec4 vPane; flat varying vec4 vRoom;\n'
    shader.vertexShader=varying+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\n'+vertex)
    shader.fragmentShader=varying+'uniform float joineryNight;\n'+shader.fragmentShader.replace(
      '#include <opaque_fragment>','#if NUM_HEMI_LIGHTS > 0\n'+room+'\n#endif\n#include <opaque_fragment>')
  }
}
