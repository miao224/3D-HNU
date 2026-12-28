import {
  BoxGeometry, Color, CanvasTexture, CatmullRomCurve3, DoubleSide, Group, InstancedMesh,
  Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, SRGBColorSpace, TorusGeometry, Vector3,
} from 'three'
import type { Vec3 } from '../types/world'
import { BIKE_COLORWAYS, SharedBikeMesh } from './SharedBikeMesh'

/** Surveyed on chunk_core_plaza, chunk_south_engineering and chunk_peach_lake_east
 * collider S_Roads / S_Walks. The library approach stays south of 自卑亭 and
 * outside the complete 55 m plaza exclusion. The two lakeside lanes are split. */
const survey: Vec3[] = [
  [170,-3.09,12], [141,-2.89,11], [126,-2.85,10.44], [112,-2.48,10],
  [104,-2.32,10], [95,-1.79,10], [87,-1.43,10], [79,-0.8,10],
  [72,-0.34,11], [67,-0.12,14], [63,-0.06,20], [62,-0.02,30],
  [62,-0.01,64], [63,-0.01,88], [64,-0.08,105], [64,-0.29,123],
  [63,-0.48,132], [64,-0.83,149], [68,-1.08,174], [70,-1.24,197],
  [72,-1.354,212], [78,-1.647,248], [85,-1.948,282], [89,-2.123,302],
  [93,-2.246,312], [98,-2.355,316], [104,-2.461,316], [112,-2.594,314.5],
  [123,-2.777,312.5], [140,-3.072,311], [160,-3.421,310], [190,-3.952,310],
  [198,-4.089,309], [202,-4.154,308], [204,-4.179,306], [204,-4.148,300], [204,-4.007,273],
  [205,-3.921,253], [205,-3.813,232], [205,-3.74,218], [206,-3.71,209],
  [210,-3.765,206], [225,-4.026,205], [254,-4.53,203], [270,-4.81,202],
  [277,-4.93,201], [280,-4.96,198], [280,-4.92,190], [281,-4.69,142],
  [282,-4.68,136], [285,-4.71,133], [290,-4.8,133], [355,-5.95,133],
  [420,-7.09,131], [462,-7.83,130], [479,-8.13,130], [486,-8.25,129], [488.7,-8.296,128.6],
  [490,-8.3,125], [490,-8.26,118], [489,-7.85,52], [488,-7.75,43],
  [488,-7.65,37], [491,-7.57,33], [496,-7.53,32], [500,-7.59,33],
  [536,-8.06,37.3], [562,-8.45,38.3], [580,-8.84,39], [609,-9.38,41],
  [648,-10.16,43], [667,-10.57,44], [690,-10.877,46], [720,-11.35,48],
  [734,-11.738,49.04], [750,-11.937,50], [780,-12.172,51], [810,-12.118,53], [840,-12.02,55],
  [860,-12.01,56], [870,-11.97,56], [876,-12.074,54], [878,-12.292,50],
  [876,-12.513,46], [870,-12.667,44], [856,-12.81,43], [815,-12.999,41],
  [770,-13.224,38], [758,-13.292,37.3], [735,-13.062,35.9], [728,-12.771,35.5],
  [720,-12.417,35], [690,-11.729,33], [678,-11.23,32.4], [670,-11.15,32],
  [660,-10.66,32], [645,-10.24,31], [590,-8.73,28], [553,-7.82,26],
  [526,-7.4,24], [488,-7.22,21.5], [450,-6.96,19], [375,-5.69,15],
  [338,-5.03,13.56], [313,-4.53,12.76], [302,-4.218,12], [294,-4.014,11],
  [288,-3.857,8], [285,-3.747,1], [285,-3.682,-24], [286,-3.573,-80],
  [287,-3.401,-135], [288,-3.248,-180], [288,-2.652,-215], [289,-2.311,-235],
  [291,-2.154,-255], [294,-2.102,-267], [294,-2.043,-274], [291,-1.956,-278],
  [286,-1.868,-278], [282,-1.833,-274], [280,-1.875,-265], [278,-1.988,-248],
  [277,-2.239,-230], [276,-3.04,-200], [276,-3.418,-160], [275,-3.49,-120],
  [275,-3.522,-80], [274,-3.56,-40], [274,-3.581,-12], [273,-3.606,1],
  [270,-3.63,7], [265,-3.627,11], [255,-3.537,12], [235,-3.409,12],
  [220,-3.39,12],
]
const curve = new CatmullRomCurve3(survey.map(p => new Vector3(...p)), true)
curve.arcLengthDivisions = 8192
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
  [80, '图书馆广场冲刺'], [190, '复临舍'], [320, '麓山南路'], [470, '南苑大弯'],
  [580, '教学区 S 弯'], [725, '机械院发夹弯'], [830, '工程长廊'], [980, '第五食堂'],
  [1110, '十四舍'], [1230, '桃子湖滨水直道'], [1380, '湖畔折返'], [1530, '牌楼路'],
  [1705, '桃子湖西岸'], [1860, '法学院'], [2010, '体育馆弯道'], [2140, '北上长直道'],
  [2280, '化工院'], [2440, '电气院'], [2600, '南校体育馆'], [BIKE_COURSE_LENGTH, '🚲 共享单车大赛'],
].map(([distance, name]) => ({ ...bikeCoursePoint(Number(distance)), name: String(name) }))
export const BIKE_BOOST_PADS = [25,142,314,454,554,703,810,982,1140,1290,1500,1770,2110,2475,2660]
  .map(d => bikeCoursePoint(d))
export const BIKE_RAMPS = [350, 1190, 2510].map(d => bikeCoursePoint(d))
export const BIKE_ITEMS = [165,380,570,788,1170,1590,1940,2550]
  .flatMap(d => [-1,1].map(side => bikeCoursePoint(d,side*1.12)))
const banners = new Map([
  [320, '🔥 谁敢超我共享单车！'], [725, '⚡ 湖大秋名山发夹弯'], [1110, '🚀 雷霆飞跃区·抓紧车把！'],
  [1380, '🚲 桃子湖排水渠过弯'], [2600, '🏁 终极冲刺·全校最雷霆'],
])
export type BikeGroundHeight = (x: number, z: number, ceiling?: number) => number | null

function itemPaint() {
  const paint = new MeshBasicMaterial({color:0xffcb43,toneMapped:false})
  if (typeof document === 'undefined') return paint
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) return paint
  ctx.fillStyle = '#ffed96'
  ctx.fillRect(0,0,128,128)
  const gradient = ctx.createLinearGradient(0,0,110,128)
  gradient.addColorStop(0,'#fff86a')
  gradient.addColorStop(1,'#ff641d')
  ctx.fillStyle = gradient
  ctx.fillRect(6,6,116,116)
  ctx.fillStyle = '#40265b'
  ctx.font = '1000 96px system-ui'
  ctx.textAlign = 'center'
  ctx.fillText('?',64,99)
  paint.color.setHex(0xffffff)
  paint.map = new CanvasTexture(canvas)
  paint.map.colorSpace = SRGBColorSpace
  return paint
}

function gateLabel(text: string) {
  // Signs are shown from both approaches. Keep the fallback bright as well so
  // headless rendering and a canvas failure never leave a dark backing plate.
  const material = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide, toneMapped: false })
  if (typeof document === 'undefined') return material
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  if (ctx) {
    // The previous navy backing was rendered as a black slab at every gate.
    // Use the campus crimson palette and a gold keyline instead.
    ctx.fillStyle = '#c6264e'
    ctx.fillRect(0, 0, 768, 96)
    if (typeof ctx.strokeRect === 'function') {
      ctx.strokeStyle = '#ffd35a'
      ctx.lineWidth = 8
      ctx.strokeRect(4, 4, 760, 88)
    }
    ctx.fillStyle = '#eafffa'
    ctx.font = '900 60px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 384, 50, 626)
    ctx.fillStyle = '#ffe27a'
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
  private pickups?: InstancedMesh
  private circles?: InstancedMesh
  private readonly itemMarker = new Object3D()
  private time = 0
  private disposed = false

  constructor(ground?: BikeGroundHeight, startOnly = false) {
    this.root.name = 'south-campus-bike-race'
    const box = new BoxGeometry()
    const sign = new PlaneGeometry(6.7, .84)
    // Keep every large gate surface bright and unlit so backfaces cannot turn
    // into the dark blobs that were visible beside each checkpoint.
    const gateCrimson = new MeshBasicMaterial({ color: 0xc6264e, side: DoubleSide, toneMapped: false })
    const neon = new MeshBasicMaterial({ color: 0x5cfff2, side: DoubleSide, toneMapped: false })
    const green = new MeshBasicMaterial({ color: 0x4dff80, side: DoubleSide })
    const padGold = new MeshBasicMaterial({ color: 0xffb52e, side: DoubleSide, toneMapped: false })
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
        block(gate, gateCrimson, [.33, 4.9, .4], [s*3.52, 2.1, 0])
        block(gate, neon, [.095, 4.3, .43], [s*3.35, 1.85, 0])
        block(gate, neon, [1.12, .15, .42], [s*3.055, 3.42, 0]).rotation.z = -s*.76
      }
      block(gate, gateCrimson, [7.36, .94, .4], [0, 4.08, 0])
      block(gate, neon, [7.36, .085, .41], [0, 3.61, 0])
      const label = new Mesh(sign, gateLabel(banners.get(p.distance) ?? (i === BIKE_CHECKPOINTS.length-1
        ? '起终点  ' + p.name : String(i+1).padStart(2,'0') + '   ' + p.name)))
      // Keep the readable planes clear of the 0.4 m-deep crossbar. The old
      // 0.21 m offset left only 1 cm of separation and caused z-fighting that
      // blanked banners at several gate orientations.
      label.position.set(0, 4.08, .29)
      const reverse = label.clone()
      reverse.rotation.y = Math.PI
      reverse.position.z = -.29
      gate.add(label,reverse)
    })
    // One draw for all posts of a colour, plus the individual numbered signs.
    for (const material of [gateCrimson,neon]) {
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
    const arrows = this.highlight.children.filter(child=>child instanceof Mesh && child.geometry === box)
    const pointers = new InstancedMesh(box,this.light,arrows.length)
    arrows.forEach((arrow,i)=>{
      arrow.updateMatrix()
      pointers.setMatrixAt(i,arrow.matrix)
      arrow.removeFromParent()
    })
    this.highlight.add(pointers)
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
    const mats = new InstancedMesh(box,padGold,BIKE_BOOST_PADS.length)
    const pad = new Object3D()
    pad.scale.set(4.6,.05,5.5)
    BIKE_BOOST_PADS.forEach((p, i) => {
      place(pad, p, .067)
      const ahead = bikeCoursePoint(p.distance+2), behind = bikeCoursePoint(p.distance-2)
      pad.rotateX(Math.atan2(height(ahead.position)-height(behind.position),4))
      pad.updateMatrix()
      mats.setMatrixAt(i,pad.matrix)
      for (let j = 0; j < 3; j++) chevron(stripes, i*6+j*2, p.distance+(j-1)*1.64, 2.28)
    })
    stripes.name = '⚡ 氮气加速带'
    this.root.add(guide,stripes,mats)
    // Low wedge and luminous arrows. The swept motor always stays on the
    // street, the jump envelope only lifts the bike and attached avatar.
    const ramps = new InstancedMesh(box,new MeshBasicMaterial({ color: 0xffb52e, side: DoubleSide, toneMapped: false }),BIKE_RAMPS.length*9)
    ramps.name = '⚡ 雷霆飞跃坡'
    let index = 0
    for (const ramp of BIKE_RAMPS) {
      const piece = (offset: number, lift: number, width: number, depth: number, color: number, twist = 0) => {
        place(marker,bikeCoursePoint(ramp.distance+depthOffset,offset),lift)
        marker.rotateX(.105)
        marker.rotateY(twist)
        marker.scale.set(width,.085,depth)
        marker.updateMatrix()
        ramps.setMatrixAt(index,marker.matrix)
        ramps.setColorAt(index++,new Color(color))
      }
      let depthOffset = 2
      piece(0,.27,4.5,4,0x223aca)
      for (const side of [-1,1]) piece(2.15*side,.35,.18,4,0xff3844)
      for (let k=0;k<3;k++) {
        depthOffset = .8+k*1.15
        for (const side of [-1,1]) piece(side*.89,.15+depthOffset*.105,2.13,.32,k===1 ? 0xff6031 : 0xffdf45,-side*.5)
      }
    }
    if (ramps.instanceColor) ramps.instanceColor.needsUpdate = true
    const boxes = this.pickups = new InstancedMesh(box,itemPaint(),BIKE_ITEMS.length)
    boxes.name = '⚡ 校园道具箱'
    const circles = this.circles = new InstancedMesh(new TorusGeometry(.84,.055,6,24),neon,BIKE_ITEMS.length)
    this.root.add(ramps,boxes,circles)
    this.update(0, 0)
  }

  /** next is the number of checkpoints already passed, including finish. */
  update(dt: number, next: number, viewer?: Vec3, respawns: number[] = []) {
    if (viewer) for (const gate of this.gates) {
      gate.visible = Math.hypot(viewer[0]-gate.position.x,viewer[2]-gate.position.z) < 135
    }
    this.time += dt
    if (this.pickups && this.circles) {
      const m = this.itemMarker
      let n = 0
      for (const [i,p] of BIKE_ITEMS.entries()) {
        if (respawns[i]) continue
        m.position.set(...p.position)
        m.position.y += .12
        m.rotation.set(-Math.PI/2,0,0)
        m.scale.setScalar(1)
        m.updateMatrix()
        this.circles.setMatrixAt(n,m.matrix)
        m.position.y += .78+.1*Math.sin(this.time*3+i)
        m.rotation.set(.16,this.time*1.4+i,.14)
        m.scale.setScalar(.64)
        m.updateMatrix()
        this.pickups.setMatrixAt(n++,m.matrix)
      }
      for (const batch of [this.circles,this.pickups]) {
        batch.count = n
        batch.instanceMatrix.needsUpdate = true
        batch.frustumCulled = false
      }
    }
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
