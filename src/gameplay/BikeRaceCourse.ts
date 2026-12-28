import {
  BoxGeometry, CanvasTexture, CatmullRomCurve3, DoubleSide, Group, InstancedMesh,
  Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, SRGBColorSpace, TorusGeometry, Vector3,
} from 'three'
import type { Vec3 } from '../types/world'
import { BIKE_COLORWAYS, SharedBikeMesh } from './SharedBikeMesh'

/** Surveyed on chunk_core_plaza, chunk_south_engineering and chunk_peach_lake_east
 * collider S_Roads / S_Walks. The library approach stays south of 自卑亭 and
 * outside the complete 55 m plaza exclusion. The two lakeside lanes are split. */
const survey: Vec3[] = [
  [170,-3.09,12], [141,-2.89,11], [126,-2.85,10.44], [112,-2.48,10], [104,-2.32,10], [95,-1.79,10],
  [87,-1.43,10], [79,-.80,10], [72,-.34,11], [67,-.12,14], [63,-.06,20],
  [62,-.02,30], [62,-.01,64], [63,-.01,88], [64,-.08,105], [64,-.29,123],
  [63,-.48,132], [64,-.83,149], [68,-1.08,174], [70,-1.24,197], [72,-1.32,205],
  [75,-1.39,209], [81,-1.51,211], [131,-2.38,209], [202,-3.63,207], [254,-4.53,203],
  [270,-4.81,202], [277,-4.93,201], [280,-4.96,198], [280,-4.92,190],
  [281,-4.69,142], [282,-4.68,136], [285,-4.71,133], [290,-4.8,133],
  [355,-5.95,133], [420,-7.09,131], [462,-7.83,130], [479,-8.13,130],
  [486,-8.25,129], [490,-8.3,125], [490,-8.26,118], [489,-7.85,52],
  [488,-7.75,43], [488,-7.65,37], [491,-7.57,33], [496,-7.53,32], [500,-7.59,33], [536,-8.06,37.3],
  [562,-8.45,38.3], [580,-8.84,39], [609,-9.38,41], [648,-10.16,43],
  [667,-10.57,44], [677,-10.62,45], [683,-10.84,43], [687,-11.25,39],
  [685,-11.45,34], [681,-11.39,32], [675,-11.21,32], [670,-11.15,32], [660,-10.66,32],
  [645,-10.24,31], [590,-8.73,28], [553,-7.82,26], [526,-7.4,24],
  [488,-7.22,21.5], [450,-6.96,19], [375,-5.69,15], [338,-5.03,13.56], [313,-4.53,12.76], [280,-3.79,12], [220,-3.39,12],
]
const curve = new CatmullRomCurve3(survey.map(p => new Vector3(...p)), true)
curve.arcLengthDivisions = 4096
export const BIKE_COURSE_LENGTH = curve.getLength()
const divisions = Math.ceil(BIKE_COURSE_LENGTH)
export const BIKE_CENTERLINE = curve.getSpacedPoints(divisions).map(p => p.toArray() as Vec3)

export interface CoursePoint {
  distance: number
  position: Vec3
  yaw: number
}

/** Distance in metres from the line. Negative distances are starting grid rows. */
export function bikeCoursePoint(distance: number, lateral = 0): CoursePoint {
  const u = ((distance % BIKE_COURSE_LENGTH + BIKE_COURSE_LENGTH) % BIKE_COURSE_LENGTH)
    * divisions / BIKE_COURSE_LENGTH
  const i = Math.floor(u), f = u-i
  const a = BIKE_CENTERLINE[i], b = BIKE_CENTERLINE[i+1]
  const yaw = Math.atan2(a[0]-b[0], a[2]-b[2])
  return { distance, yaw, position: [
    a[0]+(b[0]-a[0])*f + Math.cos(yaw)*lateral,
    a[1]+(b[1]-a[1])*f,
    a[2]+(b[2]-a[2])*f - Math.sin(yaw)*lateral,
  ] }
}

export const GATE_HALF_WIDTH = 3.35
export const BIKE_CHECKPOINTS = [
  [80, '图书馆南路'], [210, '复临舍'], [345, '南苑路'], [475, '教学中楼'],
  [547, '机械院主干道'], [720, '工程长廊'], [826, '第五食堂'], [968, '十四舍'],
  [1096, '桃子湖畔'], [1255, '牌楼路'], [1440, '法学院'], [BIKE_COURSE_LENGTH, '🚲 共享单车大赛'],
].map(([distance, name]) => ({ ...bikeCoursePoint(Number(distance)), name: String(name) }))
export const BIKE_BOOST_PADS = [25, 142, 370, 603, 898, 1128, 1310, 1496].map(d => bikeCoursePoint(d))
export type BikeGroundHeight = (x: number, z: number, ceiling?: number) => number | null

function gateLabel(text: string) {
  const material = new MeshBasicMaterial({ color: 0xffffff })
  if (typeof document === 'undefined') return material
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#10233c'
    ctx.fillRect(0, 0, 768, 96)
    ctx.fillStyle = '#eafffa'
    ctx.font = '900 60px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 384, 50, 626)
    ctx.fillStyle = '#55ffcd'
    for (const x of [0, 720]) for (let i = 0; i < 8; i++) {
      ctx.fillRect(x+((i+Math.floor(i/2))%2)*24, Math.floor(i/2)*24, 24, 24)
    }
    material.map = new CanvasTexture(canvas)
    material.map.colorSpace = SRGBColorSpace
  }
  return material
}

/** Fixed-size scene resources. update only moves the active highlight. */
export class BikeRaceCourse {
  readonly root = new Group()
  private readonly gates: Group[] = []
  private readonly highlight = new Group()
  private readonly light = new MeshBasicMaterial({ color: 0xffed77, transparent: true, depthWrite: false })
  private time = 0
  private disposed = false

  constructor(ground?: BikeGroundHeight, startOnly = false) {
    this.root.name = 'south-campus-bike-race'
    const box = new BoxGeometry()
    const sign = new PlaneGeometry(6.7, .84)
    const midnight = new MeshBasicMaterial({ color: 0x10233c })
    const neon = new MeshBasicMaterial({ color: 0x5cfff2 })
    const green = new MeshBasicMaterial({ color: 0x4dff80, side: DoubleSide })
    const height = ([x,y,z]: Vec3) => ground?.(x,z,y+.55) ?? y
    const place = (obj: Object3D, p: CoursePoint, lift = 0) => {
      obj.position.set(p.position[0], height(p.position)+lift, p.position[2])
      obj.rotation.y = p.yaw
    }
    const block = (parent: Group, material: MeshBasicMaterial, size: Vec3, pos: Vec3) => {
      const m = new Mesh(box, material)
      m.position.set(...pos)
      m.scale.set(...size)
      parent.add(m)
      return m
    }
    BIKE_CHECKPOINTS.forEach((p, i) => {
      if (startOnly && i !== BIKE_CHECKPOINTS.length-1) return
      const gate = new Group()
      gate.name = p.name
      place(gate, p)
      this.gates.push(gate)
      this.root.add(gate)
      for (const s of [-1, 1]) {
        block(gate, midnight, [.33, 4.9, .4], [s*3.52, 2.1, 0])
        block(gate, neon, [.095, 4.3, .43], [s*3.35, 1.85, 0])
        block(gate, neon, [1.12, .15, .42], [s*3.055, 3.42, 0]).rotation.z = -s*.76
      }
      block(gate, midnight, [7.36, .94, .4], [0, 4.08, 0])
      block(gate, neon, [7.36, .085, .41], [0, 3.61, 0])
      const label = new Mesh(sign, gateLabel(i === BIKE_CHECKPOINTS.length-1
        ? '起终点  ' + p.name : String(i+1).padStart(2,'0') + '   ' + p.name))
      label.position.set(0, 4.08, .21)
      const reverse = label.clone()
      reverse.rotation.y = Math.PI
      reverse.position.z = -.21
      gate.add(label,reverse)
    })
    // One draw for all posts of a colour, plus the individual numbered signs.
    for (const material of [midnight,neon]) {
      const blocks = this.gates.flatMap(gate => gate.children.filter(o => o instanceof Mesh && o.material === material))
      const batch = new InstancedMesh(box,material,blocks.length)
      this.root.updateMatrixWorld()
      blocks.forEach((block,i) => {
        batch.setMatrixAt(i,block.matrixWorld)
        block.removeFromParent()
      })
      this.root.add(batch)
    }
    if (startOnly) { green.dispose(); this.light.dispose(); return }
    const ring = new TorusGeometry(.62, .04, 6, 32)
    for (const s of [-1, 1]) {
      const halo = new Mesh(ring, this.light)
      halo.position.set(s*2.45, 2.25, 0)
      this.highlight.add(halo)
      for (const k of [-1, 1]) {
        block(this.highlight, this.light, [.51, .12, .12], [s*2.45, 2.25+k*.16, 0]).rotation.z = s*k*.78
      }
    }
    this.root.add(this.highlight)

    const guide = new InstancedMesh(box, neon, Math.floor(BIKE_COURSE_LENGTH/12)*2)
    const stripes = new InstancedMesh(box, green, BIKE_BOOST_PADS.length*6)
    const marker = new Object3D()
    const chevron = (target: InstancedMesh, index: number, distance: number, width: number) => {
      for (const side of [-1, 1]) {
        const p = bikeCoursePoint(distance, side*width*.43)
        place(marker, p, .145)
        marker.rotateY(-side*.58)
        marker.scale.set(width,.052,width*.18)
        marker.updateMatrix()
        target.setMatrixAt(index++, marker.matrix)
      }
    }
    for (let i = 0; i < guide.count/2; i++) chevron(guide, i*2, 12*(i+1), .66)
    BIKE_BOOST_PADS.forEach((p, i) => {
      const pad = block(this.root, midnight, [4.6,.05,5.5], [0,0,0])
      place(pad, p, .067)
      const ahead = bikeCoursePoint(p.distance+2), behind = bikeCoursePoint(p.distance-2)
      pad.rotateX(Math.atan2(height(ahead.position)-height(behind.position),4))
      for (let j = 0; j < 3; j++) chevron(stripes, i*6+j*2, p.distance+(j-1)*1.64, 2.28)
    })
    stripes.name = '⚡ 氮气加速带'
    this.root.add(guide, stripes)
    this.update(0, 0)
  }

  /** next is the number of checkpoints already passed, including finish. */
  update(dt: number, next: number, viewer?: Vec3) {
    if (viewer) for (const gate of this.gates) {
      gate.visible = Math.hypot(viewer[0]-gate.position.x,viewer[2]-gate.position.z) < 135
    }
    this.time += dt
    const gate = this.gates[next]
    this.highlight.visible = !!gate
    if (!gate) return
    this.highlight.position.copy(gate.position)
    this.highlight.rotation.copy(gate.rotation)
    const pulse = Math.sin(this.time*5)
    this.highlight.position.y += pulse*.11
    this.highlight.scale.setScalar(1+pulse*.046)
    this.light.opacity = .8+pulse*.2
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.root.removeFromParent()
    const resources = new Set<{ dispose(): void }>()
    this.root.traverse(obj => {
      if (!(obj instanceof Mesh)) return
      if (obj instanceof InstancedMesh) resources.add(obj)
      resources.add(obj.geometry)
      resources.add(obj.material)
      if (obj.material.map) resources.add(obj.material.map)
    })
    for (const r of resources) r.dispose()
    this.root.clear()
  }
}

/** Two pairs on the stadium shoulder and library east walk. take() transfers
 * scene parenting to the caller. returnBike() docks it. The rack owns disposal. */
export function createCampusBikeRack(ground?: BikeGroundHeight) {
  const root = new Group()
  const slots = ([[166,-2.83,19], [167.4,-2.84,19], [98,-2.75,-42], [98,-2.76,-43.4]] as Vec3[])
    .map((position, i) => {
      const [x,y,z] = position
      position[1] = ground?.(x,z,y+.5) ?? y
      const bike = new SharedBikeMesh(BIKE_COLORWAYS[i%3])
      return { bike, position, yaw: i < 2 ? .15 : -1.42 }
    })
  let disposed = false
  function returnBike(bike: SharedBikeMesh) {
    const slot = slots.find(s => s.bike === bike)
    if (!slot || disposed) return
    root.add(bike.root)
    bike.root.position.set(...slot.position)
    bike.root.rotation.set(0, slot.yaw, 0)
    bike.updateMotion(1, 0, 0, false)
  }
  for (const s of slots) returnBike(s.bike)
  return {
    root, slots, returnBike,
    take(feet: Vec3, reach = 2.5) {
      let nearest: SharedBikeMesh | undefined
      for (const { bike } of slots) {
        if (disposed || bike.root.parent !== root) continue
        const d = bike.root.position.distanceTo(new Vector3(...feet))
        if (d <= reach) { nearest = bike; reach = d }
      }
      nearest?.root.removeFromParent()
      return nearest
    },
    dispose() {
      disposed = true
      root.removeFromParent()
      for (const { bike } of slots) bike.dispose()
    },
  }
}
