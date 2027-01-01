import type { Paint } from './InteriorMeshes'
import type { Building } from './InteriorPlan'

type Profile = 'ribs' | 'alloy' | 'ashlar' | 'coffer' | 'flutes' | 'screen' | 'track'
interface Finish {
  profile: Profile
  width: number
  sill: number
  frame: number
  inlay: number
  metal: number
  foot: number
  bays: number
}

function finish(profile: Profile, width: number, sill: number, frame: number, inlay: number,
  metal: number, foot: number, bays: number): Finish {
  return { profile, width, sill, frame, inlay, metal, foot, bays }
}

// Dimensions in the portal's local frame. Opt in by ID: adjacent GLB profiles,
// glazing, columns and their offsets differ even within one interior type.
const finishes = new Map<string, Finish>([
  ['north_teaching',    finish('ashlar', .367, .67, 0x794f42, 0xdfc6ac, 0xffe6bf, 0x675d59, 5)],
  ['central_teaching',  finish('coffer', .285, .43, 0x482d2a, 0x965041, 0xd6a769, 0x5b5050, 2)],
  ['fulin_hall',        finish('coffer', .333, .52, 0x573d35, 0xaf694b, 0xf1cd89, 0x77655b, 3)],
  ['faculty_office',    finish('flutes', .35,  .56, 0x897568, 0xe1d8c8, 0xfff3d7, 0x817b78, 4)],
  ['electrical_hall',   finish('alloy',  .335, .48, 0x283f4f, 0x416477, 0xc1d0d8, 0x626469, 3)],
  ['south_gym',         finish('track',  .467, .38, 0x1e374a, 0x2b7087, 0xf3a154, 0x63707a, 3)],
  ['mechanical',        finish('alloy',  .322, .57, 0x1c2b37, 0x536578, 0xb2bdc6, 0x545961, 2)],
  ['organic_chem',      finish('flutes', .302, .42, 0x475866, 0xa7b4b3, 0xd5e1dc, 0x596772, 3)],
  ['main_library',      finish('ribs',   .43,  .54, 0x603f30, 0xb67a49, 0xd8ae6d, 0x766351, 4)],

  ['law_school',        finish('coffer', .404, .67, 0x49352a, 0x79513c, 0xd4a266, 0x544942, 2)],
  ['fifth_canteen',     finish('screen', .426, .58, 0x613828, 0xbc7040, 0xefbd78, 0x716358, 3)],
  ['peach_lake_design', finish('screen', .392, .34, 0x644637, 0xd68a60, 0xf0dfbc, 0x7c7776, 5)],
  ['dorm_14',           finish('ribs',   .32,  .41, 0x53463f, 0x916950, 0xcfa982, 0x807668, 3)],

  ['business',          finish('coffer', .424, .61, 0x533631, 0x854c3e, 0xe4bf80, 0x594746, 3)],
  ['yifu_hall',         finish('flutes', .36,  .49, 0x667078, 0xe0e0d6, 0xf6f2db, 0x6c7175, 5)],
  ['civil_eng',         finish('ashlar', .362, .62, 0x62625d, 0xb6b2a9, 0xe7e1cd, 0x525459, 4)],
  ['green_building',    finish('screen', .414, .44, 0x234743, 0x57846d, 0xd1c397, 0x616965, 4)],
  ['engineering_lab',   finish('alloy',  .38,  .41, 0x243e4c, 0x648792, 0xc3cfd0, 0x767e80, 2)],
])

function reveal(p: Paint, spec: Finish, s: number, x: number, width: number, h: number) {
  const { profile, frame, sill, inlay, metal, bays } = spec
  const mid = (sill + h) / 2, span = h - sill
  p.panel(x, mid, .399, width - .058, span - .14, 0x272f32)
  if (profile === 'ashlar' || profile === 'coffer') {
    const pitch = (span - .143) / bays
    for (let i = 0; i < bays; i++) {
      const y = sill + .0715 + (i + .5) * pitch
      p.box(x, y, .425, width - .042, pitch - .016, .054, inlay, 'matte', 0, ['back'])
      if (profile === 'coffer') {
        // Stepped border with a contrasting recessed field on each leaf.
        p.panel(x, y, .456, width - .07, pitch - .088, metal)
        p.panel(x, y, .46, width - .09, pitch - .112, frame)
        p.box(x, y, .471, width - .117, pitch - .16, .028, inlay, 'matte', 0, ['back'])
      } else {
        p.panel(x, y + pitch / 2 - .024, .456, width - .06, .024, metal)
      }
    }
    p.box(x - s * (width / 2 - .015), mid, .42, .022, span - .12, .078, metal)
  } else if (profile === 'track') {
    p.box(x, mid, .421, width - .055, span - .128, .04, inlay)
    for (let i = 0; i < bays; i++) {
      const u = x + s * (i - 1) * .093
      p.box(u, mid, .458, .041, span - .17, .036, i === 1 ? metal : 0xf4f0db)
    }
  } else {
    const pitch = (width - .085) / bays
    for (let i = 0; i < bays; i++) {
      const u = x + s * (i - (bays - 1) * .5) * pitch
      const depth = profile === 'screen' ? .093 : profile === 'flutes' ? .058 : .037
      p.box(u, mid, .4025 + depth / 2, pitch - .018, span - .17, depth,
        profile === 'alloy' && i === 1 ? metal : inlay, 'matte', 0, ['back'])
    }
    if (profile === 'screen') {
      for (let i = 1; i <= 4; i++) {
        p.box(x, sill + span * i / 5, .503, width - .036, .04, .035, i === 1 ? metal : frame)
      }
    } else if (profile === 'flutes') {
      for (const y of [sill + .1, h - .135]) p.box(x, y, .449, width + .015, .091, .102, inlay)
    } else if (profile === 'alloy') {
      p.panel(x - s * .076, 1.63, .445, .042, .82, 0xc3f3fa)
    } else {
      for (const y of [sill + .27, h - .35]) p.panel(x, y, .444, width - .044, .035, metal)
    }
  }
}

// Only static matte geometry. The portal, plaque, glass, passable sill and
// physics remain owned by the original vestibule and collision systems.
export function entryTrim(b: Building, p: Paint, mat: number) {
  const spec = finishes.get(b.id)
  if (!spec || !b.portal) return
  const { doorWidth: w, portal: { height: h } } = b
  const { frame, metal, foot, sill, profile } = spec
  for (const s of [-1, 1]) {
    // The central teaching block has a grille hard against the right jamb.
    const width = b.id === 'central_teaching' && s === 1 ? .151 : spec.width
    const x = s * (w / 2 + .015 + width / 2)
    p.box(x, h / 2, .207, width, h - .018, .376, frame, 'matte', 0, ['back'])
    reveal(p, spec, s, x, width, h)
    p.box(x, sill / 2, .237, width + .022, sill - .018, .438, foot, 'matte', 0, ['back', 'bottom'])
    p.panel(x, .069, .461, width + .016, .114, 0x343537)
    p.box(x, sill + .004, .431, width + .012, .033, .073, metal)
    p.box(x, h - .064, .424, width + .012, .066, .067, metal)
    p.box(s * (w / 2 + .916), h + .34, .462, .057, .63, .045, metal)
  }
  p.box(0, h + .049, .486, w + 1.94, .046, .066, frame)
  p.panel(0, h + .052, .522, w + 1.85, .012, metal)
  if (profile === 'ashlar' || profile === 'flutes' || profile === 'coffer') {
    p.box(0, h + .652, .474, w + 1.93, .04, .093, frame)
    p.panel(0, h + .646, .525, w + 1.89, .015, metal)
  }
  // Cantilevers sit on top of the original plaque, outside the clear
  // opening. Keep the short returns at the two already sheltered portals.
  const narrow = b.id === 'mechanical' || b.id === 'dorm_14'
  const traditional = profile==='coffer' || profile==='ashlar' || profile==='flutes'
  const extension = narrow ? .21 : profile==='screen' ? .99 : traditional ? .58 : .81
  const span = w + (narrow ? 1.72 : 2.14)
  const z0=.412, front=z0+extension, y=h+.824
  p.box(0,y,z0+extension*.5,span,.112,extension,frame,'matte',.061,['back'])
  p.box(0,y-.04,front,span+.069,.116,.084,spec.inlay)
  p.box(0,y-.102,front+.009,span+.095,.022,.091,metal)
  p.box(0,y+.037,front-.017,span+.089,.037,.142,frame)
  if (!narrow) {
    const pitch=(span-.18)/(traditional ? 13 : 9)
    for(let i=0; i<(traditional ? 13 : 9);i++){
      const x=(i+.5)*pitch-span/2+.09
      if (traditional) {
        p.box(x,y-.093,z0+.5*extension,pitch*.48,.075,extension-.058,spec.inlay,'matte',.039)
        p.box(x,y-.128,front-.097,pitch*.35,.044,.123,frame)
      } else {
        p.box(x,y-.09,z0+.5*extension,.053,.099,extension-.052,metal,'matte',.053)
        p.box(x,y+.065,z0+.5*extension,.027,.037,extension-.06,spec.inlay,'matte',.058)
      }
    }
    for (const s of [-1,1]) {
      const x=s*(span/2-.085)
      p.box(x,h+.434,.447,.128,.526,.112,frame)
      p.box(x,h+.5,z0+extension*.46,.094,.095,extension*.93,frame,'matte',-.354)
      p.box(x,h+.299,.519,.156,.086,.126,metal)
      p.box(x,h+.63,front-.111,.153,.153,.14,spec.inlay)
      p.box(x,h+.562,front-.103,.138,.03,.132,metal)
    }
  }
  // Polished rail on the existing jamb, with a pair of warm guide lights.
  for(const side of [-1,1]) {
    const x=side*(w/2+.083)
    p.box(x,1.48,.509,.044,1.14,.084,frame)
    p.box(x,1.48,.556,.031,1.064,.022,metal)
    for (const yy of [.932,2.044]) p.box(x,yy,.552,.069,.056,.047,metal)
    p.box(side*(w*.5+.11),h-.148,.525,.137,.18,.095,frame)
    p.box(side*(w*.5+.11),h-.159,.58,.089,.117,.035,0xffe8af,'glow')
  }
  // Surface markings on the existing mat, without a raised threshold.
  for (let i = 0; i < 13; i++) {
    p.patch(0, .020, -.29 - i * (mat - .47) / 12, w - .55, .026, frame)
  }
  p.patch(0, .021, -.127, w - .2, .048, metal)
}
