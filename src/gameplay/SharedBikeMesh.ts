import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry,
  CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion,
  SphereGeometry, TorusGeometry, Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Vec3 } from '../types/world'

export const BIKE_COLORS = {
  'hello-blue': '#1e90ff',
  'meituan-yellow': '#facc15',
  'qingju-teal': '#14b8a6',
} as const
export type BikeColor = keyof typeof BIKE_COLORS
export const BIKE_COLORWAYS = Object.keys(BIKE_COLORS) as BikeColor[]
export const WHEEL_RADIUS = .345

const ink = '#192535', steel = '#bac9d2', white = '#f7fbff'
const up = new Vector3(0, 1, 0)
const sides = [-1, 1]
// Reused synchronously by the two-bone pedal solver for every cyclist.
const hip = new Vector3(), knee = new Vector3(), delta = new Vector3()
const seat: Vec3 = [0, .966, .19]

/** Bake vertex colours into one draw per moving assembly. Temporary primitives
 * never enter the scene. All bikes (including parked ones) share the results. */
class Parts {
  private readonly pieces: BufferGeometry[] = []

  add(g: BufferGeometry, paint: string, x = 0, y = 0, z = 0) {
    const color = new Color(paint)
    const count = g.getAttribute('position').count
    const data = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) color.toArray(data, i * 3)
    g.setAttribute('color', new BufferAttribute(data, 3))
    this.pieces.push(g.translate(x, y, z))
  }

  bar(color: string, radius: number, a: Vec3, b: Vec3) {
    const delta = new Vector3(...b).sub(new Vector3(...a))
    const tube = new CylinderGeometry(radius, radius, delta.length(), 7)
    tube.applyQuaternion(new Quaternion().setFromUnitVectors(up, delta.normalize()))
    this.add(tube, color, (a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2)
  }

  oval(color: string, center: Vec3, radii: Vec3) {
    this.add(new SphereGeometry(1, 12, 8).scale(...radii), color, ...center)
  }

  merge() {
    const result = mergeGeometries(this.pieces)
    for (const g of this.pieces) g.dispose()
    return result
  }
}

function buildWheel(p: Parts) {
  for (const [r, t, c] of [[.316, .029, ink], [.288, .012, steel], [.309, .004, white]] as const) {
    p.add(new TorusGeometry(r, t, 6, 32).rotateY(Math.PI / 2), c)
  }
  p.bar(steel, .045, [-.064, 0, 0], [.064, 0, 0])
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6
    p.bar(steel, .004, [i % 2 ? .032 : -.032, 0, 0], [0, .29 * Math.sin(a), .29 * Math.cos(a)])
  }
  p.add(new BoxGeometry(.022, .073, .029), '#ffb432', 0, .226, 0)
}

function buildFrame(p: Parts, color: string) {
  const crank: Vec3 = [0, .32, .02]
  p.bar(color, .043, crank, [0, .75, .15])
  p.bar(steel, .024, [0, .74, .15], [0, .93, .19])
  p.bar(color, .057, crank, [0, .74, -.48])
  p.bar(color, .029, [0, .5, .08], [0, .58, -.26])
  p.bar(white, .059, [0, .59, -.30], [0, .64, -.36])
  p.bar(color, .05, [0, .695, -.5], [0, .92, -.44])
  for (const s of sides) {
    const axle: Vec3 = [.073*s, WHEEL_RADIUS, .56]
    p.bar(color, .018, axle, [s*.045, .32, .02])
    p.bar(color, .016, axle, [s*.03, .72, .15])
    p.bar(steel, .008, axle, [s*.035, .59, .83])
  }
  p.bar(ink, .046, [.083, .345, .56], [.083, .32, .02])
  p.add(new TorusGeometry(.38, .033, 7, 22, 2.64).rotateY(Math.PI/2).scale(1.5, 1, 1),
    color, 0, WHEEL_RADIUS, .56)
  p.oval('#ff454b', [0, .571, .88], [.049, .038, .03])
  p.oval(ink, [0, .918, .205], [.125, .048, .16])
  p.oval(ink, [0, .916, .095], [.052, .038, .104])
}

// Local origin is the steering axis at the height of the wheel hub.
function buildFork(p: Parts, color: string) {
  p.bar(steel, .024, [0, .48, .1], [0, .735, .14])
  p.bar(ink, .021, [-.265, .735, .14], [.265, .735, .14])
  p.oval(steel, [.16, .773, .14], [.034, .034, .034])
  p.bar(ink, .009, [.16, .78, .14], [.204, .78, .14])
  p.add(new BoxGeometry(.39, .018, .265), ink, 0, .418, -.09)
  p.bar(ink, .016, [0, .418, .025], [0, .44, .1])
  for (const s of sides) {
    p.bar(color, .023, [s*.065, 0, 0], [s*.042, .37, .07])
    p.bar(ink, .03, [s*.22, .735, .14], [s*.335, .75, .206])
    for (const h of [.43, .55, .645]) {
      p.bar(ink, .009, [s*.195, h, -.222], [s*.195, h, .042])
      p.bar(ink, .009, [-.195, h, -.09+s*.132], [.195, h, -.09+s*.132])
    }
    for (let i = -2; i <= 2; i++) {
      p.bar(ink, .006, [i*.075, .42, -.09+s*.132], [i*.075, .645, -.09+s*.132])
      p.bar(ink, .006, [s*.195, .42, -.09+i*.061], [s*.195, .645, -.09+i*.061])
    }
  }
  p.add(new BoxGeometry(.14, .073, .02), color, 0, .55, -.23)
  p.oval(white, [0, .55, -.244], [.05, .024, .01])
}

function buildCrank(p: Parts) {
  p.bar(steel, .095, [.065, 0, 0], [.102, 0, 0])
  for (const s of sides) {
    p.bar(ink, .016, [.105*s, 0, 0], [.105*s, .16*s, 0])
    p.add(new BoxGeometry(.113, .025, .065), ink, .154*s, .16*s, 0)
  }
}

function buildRider(p: Parts, helmet: string) {
  p.oval(ink, [0, .085, 0], [.166, .117, .139])
  p.add(new CylinderGeometry(.197, .144, .44, 10).rotateX(-.42), helmet, 0, .32, -.101)
  p.oval(helmet, [0, .51, -.19], [.215, .1, .188])
  p.oval('#d99167', [0, .673, -.265], [.136, .157, .135])
  p.oval(ink, [0, .707, -.298], [.148, .068, .15])
  p.oval(helmet, [0, .782, -.269], [.163, .114, .178])
  p.oval(white, [0, .797, -.269], [.038, .105, .18])
  for (const s of sides) {
    const elbow: Vec3 = [s*.263, .255, -.32]
    p.bar(helmet, .068, [s*.15, .49, -.19], elbow)
    p.bar('#d99167', .046, elbow, [s*.279, .124, -.557])
    p.oval(ink, [s*.279, .124, -.557], [.056, .056, .05])
  }
}

const geometry = new Map<string, BufferGeometry>()
let paint: MeshStandardMaterial | undefined
let glow: MeshBasicMaterial | undefined
let users = 0

function assembly(parent: Group, key: string, build: (p: Parts) => void) {
  let g = geometry.get(key)
  if (!g) {
    const parts = new Parts()
    build(parts)
    g = parts.merge()
    geometry.set(key, g)
  }
  paint ??= new MeshStandardMaterial({ vertexColors: true, roughness: .56, metalness: .19 })
  const mesh = new Mesh(g, paint)
  mesh.name = key
  parent.add(mesh)
  return mesh
}

export class SharedBikeMesh {
  /** Feet at ground level, forward -Z, positive yaw turns left. */
  readonly root = new Group()
  private readonly lean = new Group()
  private readonly mount = new Group()
  private readonly fork = new Group()
  private readonly rear = assembly(this.lean, 'wheel', buildWheel)
  private readonly front = assembly(this.fork, 'wheel', buildWheel)
  private readonly crank = assembly(this.lean, 'crank', buildCrank)
  private readonly trail = new Group()
  private readonly flames = new Group()
  private readonly legs: { thigh: Mesh; shin: Mesh; shoe: Mesh; side: number }[] = []
  private disposed = false

  constructor(readonly bikeColor: BikeColor = 'hello-blue', helmet?: string) {
    users++
    const color = BIKE_COLORS[bikeColor]
    this.root.name = 'shared-bike-' + bikeColor
    this.root.add(this.lean)
    this.lean.add(this.mount, this.fork, this.trail, this.flames)
    this.mount.position.set(...seat)
    this.fork.position.set(0, WHEEL_RADIUS, -.56)
    this.rear.position.set(0, WHEEL_RADIUS, .56)
    this.crank.position.set(0, .32, .02)
    assembly(this.lean, 'frame-' + color, p => buildFrame(p, color))
    assembly(this.fork, 'fork-' + color, p => buildFork(p, color))
    glow ??= new MeshBasicMaterial({ color: 0x60ffeb, blending: AdditiveBlending,
      transparent: true, opacity: .48, depthWrite: false })
    if (!geometry.has('jet')) geometry.set('jet', new ConeGeometry(.052, 1, 8).rotateX(Math.PI/2))
    this.trail.position.set(0, .32, .64)
    for (const side of sides) {
      const jet = new Mesh(geometry.get('jet'), glow)
      jet.position.set(side*.116, 0, .5)
      this.trail.add(jet)
      const flame = assembly(this.flames,'nitro-flame',p=>{
        p.add(new ConeGeometry(.094,1.4,8).rotateX(Math.PI/2),'#ff582a',0,0,.7)
        p.add(new ConeGeometry(.072,.87,8).rotateX(Math.PI/2),'#ffe777',0,.044,.43)
      })
      flame.position.set(side*.12,.27,.68)
      if (helmet) {
        const limb = () => assembly(this.lean, 'leg', p => p.add(new CylinderGeometry(.061, .05, 1, 8), ink))
        this.legs.push({ side, thigh: limb(), shin: limb(),
          shoe: assembly(this.lean, 'shoe', p => p.oval(white, [0, 0, -.04], [.059, .044, .12])) })
      }
    }
    if (helmet) assembly(this.mount, 'rider-' + helmet, p => buildRider(p, helmet))
    this.updateMotion(0, 0, 0, false)
  }

  /** Attach a seated avatar with its hip pivot at the mount origin. External
   * children stay caller-owned, even if the bike is disposed first. */
  getRiderMount() { return this.mount }
  getSeatOffset() { return this.mount.position.clone().applyQuaternion(this.lean.quaternion) }

  updateMotion(dt: number, speed: number, steerAngle: number, boosting: boolean, fiery = false) {
    const spin = speed * dt / WHEEL_RADIUS
    this.rear.rotation.x -= spin
    this.front.rotation.x = this.rear.rotation.x
    this.crank.rotation.x -= spin / 2.65
    this.fork.rotation.y = steerAngle
    const tilt = Math.max(-.28, Math.min(.28, steerAngle * Math.abs(speed) * .055))
    this.lean.rotation.z += (tilt-this.lean.rotation.z) * (1 - Math.exp(-10*dt))
    this.trail.visible = boosting && !fiery
    this.flames.visible = fiery
    this.flames.scale.z = 1+.11*Math.sin(this.rear.rotation.x*.2)
    this.trail.scale.z = .55 + Math.abs(speed)*.045 + .08*Math.sin(this.rear.rotation.x)
    for (const { thigh, shin, shoe, side } of this.legs) {
      const angle = this.crank.rotation.x
      const ankle = shoe.position.set(.154*side, .385+.16*side*Math.cos(angle), .02+.16*side*Math.sin(angle))
      hip.set(.123*side, 1.035, .19)
      delta.subVectors(ankle, hip)
      const bend = Math.sqrt(Math.max(0, .44**2-delta.lengthSq()/4))
      knee.set(0, -delta.z, delta.y).normalize().multiplyScalar(bend)
        .add(hip).addScaledVector(delta, .5)
      alignLeg(thigh, hip, knee)
      alignLeg(shin, knee, ankle)
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.root.removeFromParent()
    this.mount.clear()
    if (--users) return
    for (const g of geometry.values()) g.dispose()
    geometry.clear()
    paint?.dispose()
    glow?.dispose()
    paint = glow = undefined
  }
}

function alignLeg(limb: Mesh, a: Vector3, b: Vector3) {
  limb.position.lerpVectors(a, b, .5)
  limb.scale.y = a.distanceTo(b)
  limb.quaternion.setFromUnitVectors(up, delta.subVectors(b,a).normalize())
}
