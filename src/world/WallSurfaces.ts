import { Material, type MeshStandardMaterial, type Texture } from 'three'
import type { QualityTier } from '../types/world'

// Work in metres, independently of UV0 (missing or shared by the exporter).
// Grain R is low frequency weathering, G is the aggregate, B is the chips.
const detail = `
#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
{
  vec3 pointM = cameraPosition-vViewPosition*mat3(viewMatrix);
  vec3 nM = normal*mat3(viewMatrix);
  float meters = length(vViewPosition);
  vec2 grad = vec2(length(dFdx(pointM)),length(dFdy(pointM)));
  float footprintM = max(.0008,max(grad.x,grad.y));
  bool eligible = abs(nM.y)<.52;
  #ifdef SURF_BOX
    eligible = eligible && vLarge>.5;
  #endif
  #ifdef SURF_TILE
    eligible = abs(nM.y)>.19;
  #endif
  if (eligible && meters<78.) {
    vec3 baseColor = diffuseColor.rgb;
    float blend = 1.-smoothstep(32.,78.,meters);
    vec3 tM = normalize(vec3(nM.z,.0001,-nM.x));
    vec3 bM = cross(nM,tM);
    // Use the dominant plane for coordinates. Interpolated bevel normals
    // should never drive the wavelength or cause the pattern to swim.
    vec2 wall = vec2(abs(nM.x)>abs(nM.z) ? pointM.z : pointM.x,pointM.y);
    #ifdef SURF_TILE
      wall = pointM.xz;
    #endif
    float levelM = clamp(log2(footprintM*195.),0.,8.);
    vec3 chipM = textureLod(surfaceGrain,wall/2.64,levelM).rgb-.5;
    float aged = textureLod(surfaceGrain,wall*vec2(.19,.059),max(0.,levelM-1.8)).r-.5;
    vec2 slopeM = chipM.gb*.14;
    float roughM = .76+.32*chipM.g+.14*aged;
    vec3 albedoM = baseColor*(vec3(.947,.929,.90)+.27*aged+.28*chipM.g+.13*chipM.b);
    vec3 paintM = vColor.rgb;
    #if defined(SURF_BRICK) || defined(SURF_PLASTER) || defined(SURF_BOX)
      bool red = paintM.r>paintM.g*1.62 && paintM.g>paintM.b*1.13 && paintM.r>.218;
      #ifdef SURF_BRICK
        // Existing mapped brick keeps its own mortar and coursing.
        red = false;
        albedoM *= vec3(.91,.868,.83)+chipM.r*.29;
        roughM += .07;
      #endif
      if (red && footprintM<.112) {
        vec2 size = vec2(.256,.082);
        vec2 cell = wall/size;
        cell.x += .5*mod(floor(cell.y),2.);
        float variation = fract(52.982*fract(dot(floor(cell),vec2(.06711,.00583))))-.5;
        vec2 dJoint = (.5-abs(fract(cell)-.5))*size;
        float minJoint = min(dJoint.x,dJoint.y);
        float mortar = (1.-smoothstep(.0,.008+footprintM,minJoint))*.008/(.008+footprintM);
        float contrast = 1.-smoothstep(.016,.085,footprintM);
        vec3 fired = albedoM*(vec3(.864,.763,.718)+variation*vec3(.32,.23,.16));
        albedoM = mix(albedoM,mix(fired,vec3(.44,.372,.291),mortar),contrast);
        slopeM += contrast*mortar*sign(fract(cell)-.5)*.36;
      }
    #endif
    #if defined(SURF_STONE) || defined(SURF_PLASTER) || defined(SURF_BOX)
      // Honed, lightly chamfered courses only on neutral stone and large
      // cast-concrete panels. Leave the academy's lime walls unjointed.
      bool stoneM = abs(paintM.r-paintM.b)<.114 && paintM.g>.19 && paintM.g<.66;
      #ifdef SURF_PLASTER
        stoneM = false;
      #endif
      if (stoneM) {
        vec2 cell = wall/vec2(1.28,.53);
        cell.x+=.5*mod(floor(cell.y),2.);
        vec2 joints = (.5-abs(fract(cell)-.5))*vec2(1.28,.53);
        float width = .011+footprintM;
        vec2 lip = (1.-smoothstep(vec2(0.),vec2(width),joints))*.011/width;
        float tintM=fract(36.148*fract(dot(floor(cell),vec2(.1145,.0373))))-.5;
        albedoM *= (1.-.49*max(lip.x,lip.y))*(1.+tintM*.157*(1.-smoothstep(.045,.16,footprintM)));
        slopeM += .29*lip*sign(fract(cell)-.5);
        roughM -= .087;
      }
    #endif
    #ifdef SURF_TIMBER
      float fibre = textureLod(surfaceGrain,wall*vec2(2.9,.143),max(0.,levelM+.9)).g-.5;
      albedoM *= vec3(1.14,1.,.84)*(.9+fibre*1.29+aged*.43);
      slopeM.x += .19*fibre;
      roughM = .49+.42*chipM.g;
    #endif
    #ifdef SURF_TILE
      roughM = .44+.27*chipM.g;
      albedoM *= vec3(.82,.92,1.)*(.88+.48*chipM.r);
    #endif
    diffuseColor.rgb=mix(baseColor,albedoM,blend);
    roughnessFactor=mix(roughnessFactor,clamp(roughM,.27,.96),blend);
    normal=normalize(normal+mat3(viewMatrix)*(tM*slopeM.x+bM*slopeM.y)*blend);
  }
}
#endif
`

export class WallSurfaces {
  private active = true
  private readonly materials = new Set<MeshStandardMaterial>()
  constructor(private grain:()=>Texture) {}

  apply(m:MeshStandardMaterial, key:string) {
    const kind = m.name==='HNU_brick' ? 'BRICK' : m.name==='HNU_masonry' ? 'STONE'
      : m.name==='HNU_tile' ? 'TILE' : m.name==='HNU_pigment' && key==='ground' ? 'PLASTER'
      : key==='box' ? 'BOX' : key==='wood' ? 'TIMBER' : null
    if (!kind || this.materials.has(m)) return
    this.materials.add(m)
    const before=m.onBeforeCompile
    const program=m.customProgramCacheKey===Material.prototype.customProgramCacheKey ?
      ()=>before.toString() : m.customProgramCacheKey.bind(m)
    m.customProgramCacheKey=()=>program()+(this.active ? '/surface/'+kind : '')
    m.onBeforeCompile=(s,renderer)=>{
      before.call(m,s,renderer)
      if (!this.active) return
      s.uniforms.surfaceGrain={value:this.grain()}
      let tag='#define SURF_'+kind+'\nuniform sampler2D surfaceGrain;\n'
      if (kind==='BOX') {
        tag+='flat varying float vLarge;\n'
        s.vertexShader='flat varying float vLarge;\n'+s.vertexShader.replace('#include <project_vertex>',`
          #include <project_vertex>
          vLarge=float(length(instanceMatrix[1].xyz)>.53 &&
            max(length(instanceMatrix[0].xyz),length(instanceMatrix[2].xyz))>.68);
        `)
      }
      s.fragmentShader=tag+s.fragmentShader.replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+detail)
    }
  }

  setQuality(tier:QualityTier) {
    if (this.active===(tier!=='low')) return
    this.active=tier!=='low'
    for (const m of this.materials) m.needsUpdate=true
  }
  dispose() { this.materials.clear() }
}
