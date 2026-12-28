import { CanvasTexture, Group, Mesh, MeshStandardMaterial, SphereGeometry, SRGBColorSpace, TorusGeometry } from 'three'
import { thunderGoggles } from './ThunderGoggles'
import { Model } from '../core/Model'
import { bindRightHandSocket } from './RightHandSocket'
import type { Vec3 } from '../types/world'

// Crimson racing hood, lightning goggles and a campus jumping-spider club patch.
const navy = 0x142d73, blue = 0x1d4ed8, red = 0xd92626, white = 0xf8fafc, ink = 0x111827
let map: CanvasTexture | undefined
let references = 0

function print() {
  if (map || typeof document === 'undefined') return map
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const p = canvas.getContext?.('2d')
  if (!p?.ellipse) return
  p.fillStyle = '#1d4ed8'
  p.fillRect(0, 0, 1024, 512)
  for (const [u, scale] of [[768, 1], [256,.46]]) {
    p.save()
    p.translate(u, 236)
    p.scale(scale,scale)
    p.strokeStyle = '#132864'
    p.lineWidth = 3
    for (let j=0;j<12;j++) {
      p.rotate(Math.PI/6)
      p.beginPath()
      p.moveTo(0,0)
      p.lineTo(225,0)
      for (let r=54;r<221;r+=45) {
        p.moveTo(r,0)
        p.quadraticCurveTo(.78*r,.21*r,.866*r,.5*r)
      }
      p.stroke()
    }
    for (const [radius,color] of [[150,'#d92626'],[123,'#f8fafc']] as const) {
      p.fillStyle = color
      p.beginPath()
      p.ellipse(0,0,radius,radius*.9,0,0,Math.PI*2)
      p.fill()
    }
    p.fillStyle = p.strokeStyle = '#111827'
    p.lineCap = p.lineJoin = 'round'
    p.lineWidth = 11
    for (const s of [-1,1]) for (let j=0;j<4;j++) {
      p.beginPath()
      p.moveTo(s*22, j*11-14)
      p.lineTo(s*(60+j*2), j*32-49)
      p.lineTo(s*(85-j*3), j*42-55)
      p.stroke()
    }
    p.beginPath()
    p.ellipse(0,0,46,58,-.15,0,Math.PI*2)
    p.fill()
    for (const s of [-1,1]) {
      p.fillStyle = '#f8fafc'
      p.beginPath()
      p.ellipse(17*s,-13,13,s>0?8:19,0,0,Math.PI*2)
      p.fill()
      p.fillStyle = '#1d4ed8'
      p.fillRect(14*s,-19,6,6)
    }
    p.restore()
  }
  map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.userData.shared = true
  return map
}

export function releaseSpider(root: Group) {
  if (!root.userData.spiderPrint) return
  delete root.userData.spiderPrint
  if (!--references) { map?.dispose(); map = undefined }
}

class Shape extends Model {
  oval(color: number, at: Vec3, size: Vec3, angle = 0) {
    this.add(new SphereGeometry(1,20,14).scale(...size),color,at,[0,0,angle])
  }
}

export function spider() {
  const root = new Group()
  root.name = 'root'
  const p: Record<string, Group> = { root }
  function joint(parent: Group, name: string, x: number, y: number, z=0) {
    const node = p[name] = new Group()
    node.name = name
    node.position.set(x,y,z)
    parent.add(node)
    return node
  }
  const hips = joint(root,'hips',0,.52), torso = joint(hips,'torso',0,0)
  const head = joint(torso,'head',0,.96,-.035)
  root.userData = { presetId:'thunder-spider', parts:p }
  const body = new Shape()
  body.oval(navy,[0,.08,0],[.425,.24,.32])
  body.oval(red,[0,.535,0],[.404,.24,.3])
  body.add(new TorusGeometry(.414,.055,10,48).scale(1,.99,1.16),ink,[0,.074,-.074],[Math.PI/2,0,0])
  body.box(white,[0,.071,-.508],[.184,.123,.072])
  body.box(navy,[0,.073,-.546],[.111,.06,.009])
  body.box(white,[.023,.073,-.556],[.09,.018,.012])
  torso.add(body.build('uniform'))
  const belly = joint(torso,'belly',0,.327,-.096)
  const texture = print()
  if (texture) { references++; root.userData.spiderPrint = true }
  belly.add(new Mesh(new SphereGeometry(1,48,32).scale(.47,.44,.454),
    new MeshStandardMaterial({ color:texture ? 0xffffff : blue, map:texture ?? null, roughness:.36 })))
  const mask = new Shape()
  mask.oval(red,[0,0,0],[.324,.31,.306])
  mask.oval(white,[0,0,0],[.138,.317,.314])
  mask.oval(blue,[0,0,0],[.089,.32,.318])
  thunderGoggles(mask,1,.012,-.228,-1)
  for (const s of [-1,1]) {
    const side = s<0?'left':'right'
    const arm = joint(torso,side+'Arm',s*.463,.535)
    const sleeve = new Shape()
    sleeve.oval(red,[0,-.106,0],[.112,.198,.122])
    sleeve.oval(blue,[0,-.192,0],[.119,.042,.12])
    sleeve.oval(white,[0,-.225,0],[.103,.045,.107])
    sleeve.oval(red,[0,-.31,-.021],[.107,.117,.115])
    sleeve.oval(red,[-s*.073,-.28,-.092],[.048,.068,.06])
    arm.add(sleeve.build(side+'-sleeve'))
    const leg = joint(hips,side+'Leg',s*.187,0)
    const thigh = new Shape()
    thigh.oval(blue,[0,-.137,0],[.157,.214,.158])
    leg.add(thigh.build(side+'-thigh'))
    const knee = joint(leg,side+'Knee',0,-.24)
    const shoe = new Shape()
    shoe.oval(navy,[0,-.063,0],[.119,.143,.131])
    shoe.oval(red,[0,-.145,-.07],[.153,.115,.215])
    shoe.oval(white,[0,-.233,-.07],[.156,.047,.223])
    for (const z of [-.14,-.09]) shoe.box(white,[0,-.047,z],[.162,.022,.026])
    knee.add(shoe.build(side+'-shoe'))
  }
  head.add(mask.build('flight-goggles'))
  const cape = joint(torso,'cape',0,.6,.33)
  const cloth = new Shape()
  cloth.box(red,[0,-.112,.043],[.258,.225,.035],[-.32,0,0])
  cloth.box(white,[0,-.211,.076],[.262,.025,.039],[-.32,0,0])
  cape.add(cloth.build('pocket-cape'))
  bindRightHandSocket(root,p.rightArm).position.set(.052,-.31,-.118)
  return root
}

export function waddle(p: Record<string, Group>, t: number, run: number, phase: number, grounded: boolean, wave: boolean, down: boolean, sit: boolean) {
  const sway = Math.sin(phase)*run, bounce = Math.abs(sway)
  p.hips.position.y = down || sit ? .32 : .52
  p.torso.position.y = .015*Math.sin(3*t)+.048*bounce
  p.torso.rotation.z = down ? 0 : .12*sway
  p.torso.rotation.x = down ? -.94 : -.065*run
  p.belly.scale.y = 1 + .035*Math.sin(3*t)-.068*bounce
  p.head.rotation.z = -.075*sway+.04*Math.sin(t*2)
  p.cape.rotation.x = -.18-.19*Math.sin(t*9)-run*.4
  for (const s of [-1,1]) {
    const side = s<0?'left':'right'
    p[side+'Arm'].rotation.z = s*(wave ? 2+Math.sin(t*9)*.34 : grounded ? .28 : 1.4+.65*Math.sin(t*14+s))
    p[side+'Arm'].rotation.x = grounded ? -.68*s*sway : Math.sin(t*14+s)
    const leg = p[side+'Leg']
    leg.rotation.x = sit || down ? 1.35 : grounded ? .65*s*sway : .48*s
    leg.position.y = -.24*(1-Math.cos(leg.rotation.x))+.07*Math.max(0,s*Math.cos(phase))*run
    p[side+'Knee'].rotation.x = -leg.rotation.x
  }
}
