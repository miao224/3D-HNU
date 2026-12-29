import { LinearFilter, Material, RepeatWrapping, Texture, TextureLoader } from 'three'
import type { MeshStandardMaterial } from 'three'
import type { QualityTier } from '../types/world'
import fieldURL from './paving-field.png'
import grainURL from './stone-grain.png'

// The GLBs use a single asphalt material for streets AND pale footpaths.
// The forecourts and existing stair units are spread across three more
// materials. Keep all original faces, joins, markings and collision profiles.
const kinds: Record<string,string> = {
  HNU_asphalt: 'ROAD', HNU_paving: 'WALK', HNU_grass: 'GRASS',
  HNU_masonry: 'STONE', HNU_pigment: 'PAINT', HNU_trim: 'TRIM',
}

const common = `
uniform sampler2D pavingField, stoneGrain;
#ifdef PAVE_BOX
  varying vec3 vStoneLocal;
  flat varying vec3 vStoneSize;
#endif

float slabHash(vec2 id) {
  vec3 p = fract(id.xyx * vec3(.1031,.103,.0973));
  p += dot(p,p.yzx + 33.33);
  return fract((p.x+p.y)*p.z) - .5;
}

// A recessed, slightly worn joint. Filter in metres and fade the whole
// bevel as it shrinks below a pixel rather than sharpening it at a distance.
float joint(float d, float footprint, float width) {
  float w = max(width,footprint);
  float groove = (1.-smoothstep(0.,w,d))*width/w;
  float lip = (1.-smoothstep(.0,w,abs(d-width*1.42)))*width/w;
  return 1. - .61*groove + .165*lip;
}

vec3 slabs(vec2 p, vec2 size, float offset, vec2 pixel, float wear) {
  vec2 cell = p / size;
  cell.x += offset * mod(floor(cell.y),2.);
  vec2 rim = (.5 - abs(fract(cell)-.5)) * size;
  float tone = slabHash(floor(cell));
  float w = .012 + .006*wear;
  float seams = joint(rim.x,pixel.x,w) * joint(rim.y,pixel.y,w);
  return (vec3(1.) + tone * vec3(.25,.19,.125)) * seams;
}

bool swatch(vec3 c, vec3 bytes) {
  return all(lessThan(abs(255.*c - bytes),vec3(.34)));
}
`

// Retain all the exported white and yellow paint. The GLB uses several
// unrelated materials in S_Stadium, so match its actual linear swatches.
const sportsFinish = `
#ifdef USE_COLOR
{
  vec3 paint = vColor.rgb;
  bool track = swatch(paint,vec3(116.,19.,10.));
  bool apron = swatch(paint,vec3(139.,38.,24.)) || swatch(paint,vec3(107.,35.,24.));
  bool court = swatch(paint,vec3(37.,94.,87.)) || swatch(paint,vec3(113.,43.,29.));
  bool pitch = swatch(paint,vec3(46.,117.,29.)) || swatch(paint,vec3(32.,90.,21.));
  vec2 p = (cameraPosition - vViewPosition * mat3(viewMatrix)).xz;
  float px = max(length(fwidth(p)),.0001);
  float d = length(vViewPosition);
  if ((track || apron || court || pitch) && d < 90.) {
    float lod = clamp(log2(max(1.,px*290.)),0.,8.);
    vec2 uv = mat2(.8,.6,-.6,.8)*p;
    vec3 chip = textureLod(stoneGrain,uv/1.78,lod).rgb - .5;
    float wear = textureLod(stoneGrain,p/13.9,max(0.,lod-3.)).r - .5;
    float fade = 1. - smoothstep(30.,90.,d);
    float speckle = .60*chip.g + .32*chip.b + .32*wear;
    vec3 finish = diffuseColor.rgb;
    if (pitch) {
      vec2 blade = textureLod(stoneGrain,p/vec2(1.35,3.9),lod).rg - .5;
      finish *= vec3(.67,.81,.64) * (1. + .65*blade.x + .8*blade.y + .42*wear);
    } else if (court) {
      finish *= vec3(.70,.77,.78) * (1. + .67*speckle + .21*chip.r);
    } else {
      finish *= (track ? vec3(.82,.71,.65) : vec3(.78,.69,.66)) *
        (1. + 1.32*speckle + .28*chip.r);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb,finish,fade);
    roughnessFactor = mix(roughnessFactor,clamp(.83+chip.g*.22,.66,.98),fade);
  }
}
#endif
`

const boxVertex = `
  #include <project_vertex>
  #ifdef PAVE_BOX
    vStoneSize = vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
    vStoneLocal = transformed * vStoneSize;
  #endif
`

// All functions operate on linear albedo before Three's existing lights.
// World position reconstructed from the camera avoids another varying.
const finish = `
#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
{
  vec3 wp = cameraPosition - vViewPosition * mat3(viewMatrix);
  vec2 p = wp.xz;
  float dist = length(vViewPosition);
  vec2 footprint = max(fwidth(p),vec2(.0001));
  float up = (normal * mat3(viewMatrix)).y;
  vec3 paint = vColor.rgb;
  bool lawn = false, path = false, road = false, unit = false, square = false;
  bool approach = false, eligible = false;
  #ifdef PAVE_GRASS
    lawn = true;
  #elif defined(PAVE_WALK)
    path = swatch(paint,vec3(122.,128.,129.));
  #elif defined(PAVE_ROAD)
    road = swatch(paint,vec3(45.,48.,57.));
    path = swatch(paint,vec3(122.,128.,129.));
  #elif defined(PAVE_PAINT)
    lawn = swatch(paint,vec3(56.,122.,31.));
    path = swatch(paint,vec3(103.,102.,97.));
    // Forecourt slabs are already cut at 810 mm centres. Use the
    // measured joints, including their original colour variation.
    square = abs(p.x)<26. && abs(p.y)<19. && abs(wp.y)<.035
      && abs(paint.r-paint.g)<.04 && abs(paint.g-paint.b)<.07 && paint.g>.32;
  #elif defined(PAVE_STONE)
    approach = swatch(paint,vec3(122.,128.,129.)) || swatch(paint,vec3(138.,153.,164.));
    eligible = swatch(paint,vec3(64.,60.,53.));
  #endif
  #ifdef PAVE_BOX
    lawn = swatch(paint,vec3(56.,122.,31.));
    vec2 remaining = vStoneSize.xz*.5 - abs(vStoneLocal.xz);
    if (up < .78) {
      float run = vStoneSize.x > vStoneSize.z ? vStoneLocal.x : vStoneLocal.z;
      p = vec2(run,wp.y);
    }
    unit = !lawn && vStoneSize.y < .86 && min(vStoneSize.x,vStoneSize.z) > .13
      && max(vStoneSize.x,vStoneSize.z) > .46 && abs(paint.r-paint.g)<.13
      && abs(paint.g-paint.b)<.13 && paint.g>.135 && min(remaining.x,remaining.y)>-.002;
    // The eleven concrete terraces have discrete ~1.31 m caps. Follow
    // the original rotated caps and the smaller stair units between them.
    bool terrace = wp.x > 99. && wp.x < 113. && wp.z > -136. && wp.z < -81. &&
      (all(lessThan(abs(vStoneSize - vec3(.881,.072,1.315)),vec3(.012))) ||
       all(lessThan(abs(vStoneSize - vec3(.436,.234,.627)),vec3(.012))));
    if (terrace) {
      float fade = 1.-smoothstep(22.,64.,dist);
      float px = max(footprint.x,footprint.y);
      float mip = clamp(log2(max(1.,px*195.)),0.,8.);
      vec2 fleck = textureLod(stoneGrain,wp.xz/2.64,mip).rg-.5;
      float edge = vStoneSize.x*.5-vStoneLocal.x;
      float recess = smoothstep(.0,.11,vStoneSize.x-edge);
      float bevel = joint(remaining.y,px,.014);
      vec3 stone = mix(vec3(.56,.52,.47),vec3(.73,.72,.69),recess);
      if (up > .78) {
        float grip = min(abs(edge-.046),min(abs(edge-.077),abs(edge-.108)));
        stone *= bevel * joint(grip,px,.009);
        stone += vec3(.21,.172,.112)*(1.-smoothstep(.012,.028,edge));
      } else {
        stone *= .58 + .39*smoothstep(-.032,.018,vStoneLocal.y);
      }
      diffuseColor.rgb *= mix(vec3(1.),stone*(1. + .31*fleck.r + .45*fleck.g),fade);
      unit = false;
    }
    approach = false;
    eligible = false;
  #endif

  #ifdef PAVE_ROAD
    // The path spans the timber at +5 mm. Keep its geometry but follow
    // the three measured runs in survey/bridgePlanks.json.
    if (path && up > .98 && abs(wp.y+14.825) < .0025 &&
        p.x > 728. && p.x < 742. && p.y > -79. && p.y < -24.) {
      vec2 origin = vec2(740.1398,-78.7574);
      vec2 axis = vec2(-.00216, .999998);
      if (p.y > -60.47 + .443*(p.x-740.10)) {
        origin = vec2(740.0402,-60.4169);
        axis = vec2(-.73939,.67328);
      }
      if (p.y > -51.10 + .329*(p.x-729.92)) {
        origin = vec2(729.8351,-51.034);
        axis = vec2(.19582,.98064);
      }
      float run = dot(p-origin,axis);
      float across = dot(p-origin,vec2(axis.y,-axis.x));
      float row = run/.15973 + .5;
      float tone = slabHash(vec2(floor(row),origin.x));
      float px = dot(footprint,abs(axis));
      float detail = 1. - smoothstep(.036,.125,px);
      vec2 fibre = vec2(across*.26,run*1.8 + .017*sin(5.*across+run));
      float level = clamp(log2(max(1.,px*620.)),0.,8.);
      vec2 grain = textureLod(stoneGrain,fibre,level).rg - .5;
      float gap = joint((.5-abs(fract(row)-.5))*.15973,px,.009);
      float edge = smoothstep(.79,1.19,abs(across));
      vec3 timber = mix(vec3(.354,.154,.081),vec3(.196,.071,.036),edge);
      diffuseColor.rgb = timber * mix(1.,gap * (1.+.40*tone+.56*grain.r+.21*grain.g),detail);
      roughnessFactor = .72 + .15*grain.g;
      path = false;
    }
  #endif

  if (dist < 58. && (unit || (up>.78 && (road || path || square || approach || eligible || lawn)))) {
    vec3 survey = textureLod(pavingField, (wp.xz+480.)/vec2(1536.,960.), 0.).rgb;
    float height = wp.y - (survey.r*63.75 - 24.);
    float weight = (1.-smoothstep(24.,58.,dist)) * (1.-smoothstep(1.28,1.85,abs(height)));
    if (weight > .001) {
      vec3 base = diffuseColor.rgb;
      float boundary = 1. - smoothstep(.04,.48,abs(survey.b-.50));
      float contact = survey.g * mix(.62,.085,smoothstep(.07,.46,height));
      if (lawn) {
        // Retain Greenery's turf, trunk occlusion and the original sun.
        base *= 1. - min(.50, .38*boundary + contact);
      } else {
        float mip = clamp(log2(max(1.,max(footprint.x,footprint.y)*142.)),0.,7.);
        vec2 q = mat2(.8,.6,-.6,.8)*p;
        vec3 rock = textureLod(stoneGrain,q/3.6,mip).rgb - .5;
        float stain = textureLod(stoneGrain,p/17.,max(0.,mip-2.25)).r - .5;
        float h = rock.g*.36 + rock.b*.26;
        vec3 warm = vec3(1.) + vec3(.38,.31,.24)*stain + vec3(.19,.18,.17)*rock.r;
        float originalRoughness = roughnessFactor;
        if (road) {
          // Keep the existing cracks, but soften their repetition and let
          // the aggregate and weathering vary on independent scales.
          base = mix(base,paint,.24) * vec3(.77,.79,.78);
          float seam = smoothstep(.27,.86,boundary);
          float fines = textureLod(stoneGrain,p/1.06,min(8.,mip+1.74)).g-.5;
          base *= warm * (.858 + h*1.23 + fines*.46 - .31*boundary);
          base += seam*max(0.,rock.b+.09)*vec3(.042,.034,.021);
          base *= 1.-.23*seam;
          roughnessFactor = clamp(.83 + .22*rock.g,.64,.98);
        } else if (path || approach) {
          vec2 uv = p;
          vec2 size = vec2(.86,.57);
          float stagger = .5;
          vec3 tone = vec3(.89,.865,.815);
          #ifdef PAVE_ROAD
            // Smaller, cool-toned stone on the lakeside promenade.
            size = vec2(.57,.32);
            tone = vec3(.755,.80,.82);
          #else
            if (p.x < -90.) {
              // Traditional forecourts. Follow the rotated academy steps.
              uv = mat2(.982,.188,-.188,.982)*p;
              size = vec2(.67,.38);
              tone = vec3(.79,.775,.69);
            } else if (p.y>190. || approach) {
              size = vec2(.91,.91);
              tone = vec3(.88,.88,.86);
              stagger = 0.;
            }
          #endif
          vec3 paving = slabs(uv,size,stagger,footprint,rock.b);
          float rim = path ? smoothstep(.22,.65,boundary) : 0.;
          vec3 edge = vec3(.75,.735,.69) * (1.-boundary*.34);
          base = mix(base,paint,.56) * tone * warm * (1.+h);
          base *= mix(paving,edge,rim);
          roughnessFactor = clamp(.76+.32*rock.g,.56,.94);
        } else {
          base *= warm * (1.+h);
          if (square) {
            vec2 gap = (.5-abs(fract(p/.81)-.5))*.81;
            base *= .96*joint(gap.x,footprint.x,.023)*joint(gap.y,footprint.y,.023);
            roughnessFactor = clamp(.62+.3*rock.g,.47,.85);
          }
          #ifdef PAVE_BOX
            // Real instance axes. Short stone kerbs and stair nosings have
            // different proportions, including on rotated or sloped sites.
            float px = max(.001,dist*.00145);
            float top = vStoneSize.y*.5 - vStoneLocal.y;
            if (up>.78) {
              base *= joint(remaining.x,px,.019)*joint(remaining.y,px,.019);
              if (max(vStoneSize.x,vStoneSize.z)>3. && min(vStoneSize.x,vStoneSize.z)<.62) {
                float run = vStoneSize.x > vStoneSize.z ? vStoneLocal.x : vStoneLocal.z;
                base *= joint(abs(fract(run/1.22+.5)-.5)*1.22,px,.012);
              }
            } else {
              base *= .72 + .38*(1.-smoothstep(0.,.044,top));
              base *= 1.-.32*(1.-smoothstep(.0,.13,max(.0,height)));
            }
          #endif
        }
        roughnessFactor = mix(originalRoughness,roughnessFactor,weight);
        // The horizontal microfacet slopes follow the aggregate in world
        // space. Keep paint, sports markings and riser sides unperturbed.
        if (up>.92 && !lawn) {
          float gain = road ? .223 : square ? .081 : .136;
          vec3 bump = vec3(rock.g,0.,rock.b)*gain*weight;
          normal = normalize(normal+mat3(viewMatrix)*bump);
        }
        base *= 1.-contact;
      }
      diffuseColor.rgb = mix(diffuseColor.rgb,base,weight);
    }
  }
}
#endif
`

export class Paving {
  private enabled = true
  private field?: Texture
  private grain?: Texture
  private readonly materials = new Set<MeshStandardMaterial>()

  get stone() {
    this.textures()
    return this.grain!
  }

  private textures() {
    if (this.field) return
    const load = (url: string) => typeof document === 'undefined' ? new Texture() : new TextureLoader().load(url)
    this.field = load(fieldURL)
    this.field.flipY = this.field.generateMipmaps = false
    this.field.minFilter = LinearFilter
    this.grain = load(grainURL)
    this.grain.wrapS = this.grain.wrapT = RepeatWrapping
  }

  apply(m: MeshStandardMaterial, role: string) {
    const kind = role === 'sports' && m.name === 'HNU_pigment' ? 'SPORT' : kinds[m.name]
    if (!kind || this.materials.has(m)) return
    const special = kind === 'TRIM' || kind === 'PAINT'
    if (kind !== 'SPORT' && role !== (special ? 'ground' : 'base')) return
    this.materials.add(m)
    const before = m.onBeforeCompile
    const key = m.customProgramCacheKey === Material.prototype.customProgramCacheKey
      ? () => before.toString() : m.customProgramCacheKey.bind(m)
    m.customProgramCacheKey = () => key() + (this.enabled ? '/paving/' + kind : '')
    m.onBeforeCompile = (s,renderer) => {
      before.call(m,s,renderer)
      if (!this.enabled) return
      this.textures()
      s.uniforms.pavingField = { value: this.field }
      s.uniforms.stoneGrain = { value: this.grain }
      const box = s.instancing && (kind === 'TRIM' || kind === 'STONE')
      const tag = '#define PAVE_' + kind + '\n' + (box ? '#define PAVE_BOX\n' : '')
      s.vertexShader = tag + `
        #ifdef PAVE_BOX
          varying vec3 vStoneLocal;
          flat varying vec3 vStoneSize;
        #endif
      ` + s.vertexShader.replace('#include <project_vertex>',boxVertex)
      s.fragmentShader = tag + common + s.fragmentShader.replace('#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n' + (kind === 'SPORT' ? sportsFinish : finish))
    }
  }

  setQuality(tier: QualityTier) {
    if (this.enabled === (tier !== 'low')) return
    this.enabled = tier !== 'low'
    for (const material of this.materials) material.needsUpdate = true
  }

  dispose() {
    this.materials.clear()
    this.field?.dispose()
    this.grain?.dispose()
    this.field = this.grain = undefined
  }
}
