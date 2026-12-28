import { tumble } from './BikeEffects'
import { validRace } from '../network/Protocol'
import { Group, InstancedMesh, Mesh } from 'three'
import {
  aimItem, bikeStatus, giveRoadItem, jumpHeight, ramContact, ROAD_ITEMS, strike, tickDown, tickStatus,
  type Attack, type BikeEvent, type BikeStatus,
} from './BikeCombat'
import type { IPhysicsWorld } from '../types/physics'
import type { Vec3 } from '../types/world'
import {
  BIKE_ITEMS, BIKE_RAMPS, BIKE_BOOST_PADS, BIKE_CHECKPOINTS, BIKE_COURSE_LENGTH, BikeRaceCourse,
  bikeCoursePoint, GATE_HALF_WIDTH, type BikeGroundHeight, type CoursePoint,
} from './BikeRaceCourse'
import { BIKE_COLORWAYS, SharedBikeMesh, type BikeColor } from './SharedBikeMesh'

export type BikeRacePhase = 'idle' | 'countdown' | 'racing' | 'finished'
export interface BikeEntrant { id: string; name: string; bikeColor: BikeColor }
export interface BikeRacerSnapshot extends BikeEntrant {
  status: BikeStatus
  distance?: number
  boostSec?: number
  ai: boolean
  /** Number cleared. BIKE_CHECKPOINTS[checkpointIndex] is the next target. */
  checkpointIndex: number
  lap: number
  finishedMs: number | null
  rank: number
  position: Vec3
  yaw: number
  speed: number
  boosting: boolean
  cooldownSec: number
  steerAngle: number
}
export interface BikeRaceSnapshot {
  round: number
  tick: number
  phase: BikeRacePhase
  countdownSec: number
  elapsedSec: number
  respawns: number[]
  events: BikeEvent[]
  racers: BikeRacerSnapshot[]
}

/** forward = W/S, right = D/A (also accepts joystick axes), sprint = Shift,
 * bell = R. Inputs travel to the host, snapshots travel back to clients. */
export interface BikeInput {
  forward?: number
  right?: number
  sprint?: boolean
  bell?: boolean
}
export interface BikeMotion {
  speed: number
  yaw: number
  steerAngle: number
  boostSec: number
  cooldownSec: number
  bellHeld: boolean
  bellRang: boolean
}
export function initialBikeMotion(yaw = 0): BikeMotion {
  return { speed: 0, yaw, steerAngle: 0, boostSec: 0, cooldownSec: 0, bellHeld: false, bellRang: false }
}

export const PEDAL_SPEED = 15.5
export const NITRO_SPEED = 21.5
const PAD_BOOST_SEC = 2.8
export const BIKE_BEST_KEY = 'hnu.bike.south.v2.bestMs'
export const BIKE_AI_NAMES = ['岳麓车神', '天马风火轮', '桃子湖漂移王', '麓山南路卷王', '复临舍赶课侠']
const helmets = ['#ff644a', '#875fff', '#ffbf28', '#21ccb0', '#40abff']
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi))
const axis = (v = 0) => Number.isFinite(v) ? clamp(v, -1, 1) : 0
const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a-b), Math.cos(a-b))

/** pad is an entry edge, never a held flag. A fresh pad also refills manual nitro. */
export function stepBikeMotion(state: BikeMotion, input: BikeInput, dt: number, pad = false): BikeMotion {
  if (!Number.isFinite(dt) || dt <= 0) return state
  const pedal = axis(input.forward), steer = -axis(input.right)
  let boostSec = Math.max(0, state.boostSec-dt)
  let cooldownSec = Math.max(0, state.cooldownSec-dt)
  if (pad) {
    boostSec = PAD_BOOST_SEC
    cooldownSec = 0
  } else if (input.sprint && pedal > 0 && cooldownSec === 0 && boostSec === 0) {
    boostSec = 3
    cooldownSec = 7
  }
  if (pedal < 0) boostSec = 0
  const target = pedal < 0 ? 4.2*pedal : boostSec > 0 ? NITRO_SPEED : PEDAL_SPEED*pedal
  const rate = state.speed*pedal < 0 ? 21 : boostSec > 0 ? 14 : pedal ? 9 : 4.6
  const speed = state.speed + clamp(target-state.speed, -rate*dt, rate*dt)
  const steerAngle = state.steerAngle + (steer*.52-state.steerAngle)*(1-Math.exp(-15*dt))
  // Retain a ~5 m minimum turn radius on nitro for the lake and north hairpins.
  const turnRate = clamp(speed/3,-1,1) * Math.max(3.2-.033*Math.abs(speed),Math.abs(speed)/5)
  return {
    speed, yaw: state.yaw+turnRate*steerAngle/.52*dt, steerAngle, boostSec, cooldownSec,
    bellHeld: !!input.bell, bellRang: !!input.bell && !state.bellHeld,
  }
}

export type BikeMotor = Pick<IPhysicsWorld, 'stepPlayer' | 'teleportPlayer'>

/** One existing PlayerMotor per physical rider. Use instead of the normal
 * controls stepPlayer call, and keep the world's step(dt) on wall time.
 * PlayerMotor caps sprint at 9.6 * 1.3 and drops ticks past four per call.
 * Spend extra controller ticks at high speed so every centimetre still goes
 * through Rapier sweeps, ground snap, streaming checks and fence collision. */
export function sweepBikeMotion(physics: BikeMotor, state: BikeMotion, dt: number) {
  const max = 9.6*1.3
  const time = (Number.isFinite(dt) && dt > 0 ? dt : 0) * Math.max(1, Math.abs(state.speed)/max)
  const steps = Math.max(1, Math.ceil(time/(3/60)))
  const input = {
    forward: clamp(state.speed/max, -1, 1), right: 0, jump: false,
    yaw: state.yaw, sprint: true, speedMultiplier: 1.3, ghostMode: false, downed: false,
  }
  let result = physics.stepPlayer(input, time/steps)
  for (let i = 1; i < steps; i++) result = physics.stepPlayer(input, time/steps)
  return result
}

export interface BikeRaceOptions {
  localId: string
  /** Host by default. Clients only apply snapshots received from the host. */
  role?: 'host' | 'client'
  aiCount?: number
  /** Omit for a guided rider on the surveyed lane (e.g. a remote peer
   * without a dedicated controller). Never share a motor between racers. */
  motorFor?: (id: string) => BikeMotor | undefined
  ground?: BikeGroundHeight
  random?: () => number
  onBell?: (id: string) => void
  storage?: Pick<Storage, 'getItem' | 'setItem'>
}
interface Rider {
  data: BikeRacerSnapshot
  motion: BikeMotion
  bike: SharedBikeMesh
  motor?: BikeMotor
  distance: number
  lateral: number
  bot: number
  input: BikeInput
  sequence: number
  lastInputSec: number
  pads: Set<number>
}

function along(p: Vec3, target: CoursePoint) {
  return -(p[0]-target.position[0])*Math.sin(target.yaw) - (p[2]-target.position[2])*Math.cos(target.yaw)
}
function across(p: Vec3, target: CoursePoint) {
  return (p[0]-target.position[0])*Math.cos(target.yaw) - (p[2]-target.position[2])*Math.sin(target.yaw)
}

/** Signed, forward-only plane crossing. Interpolate the exact time of passage
 * so frame order cannot decide a photo finish. */
function crossing(a: Vec3, b: Vec3, gate: CoursePoint, width: number, verticalTolerance = 1.4) {
  const start = along(a, gate), end = along(b, gate)
  if (start >= 0 || end < 0) return
  const t = -start/(end-start)
  if (Math.abs(a[1]+(b[1]-a[1])*t-gate.position[1]) > verticalTolerance) return
  if (Math.abs(across(a, gate)*(1-t)+across(b, gate)*t) <= width) return t
}

function order(a: Rider, b: Rider) {
  const x = a.data, y = b.data
  return (x.finishedMs ?? Infinity)-(y.finishedMs ?? Infinity)
    || y.checkpointIndex-x.checkpointIndex || b.distance-a.distance || x.id.localeCompare(y.id)
}

function validEntrant(e: BikeEntrant) {
  return e && typeof e.id === 'string' && e.id.length > 0 && typeof e.name === 'string'
    && BIKE_COLORWAYS.includes(e.bikeColor)
}

function validSnapshot(s: BikeRaceSnapshot) {
  if (!validRace(s)) return false
  const ids = new Set<string>()
  return s.racers.every(r => {
    if (ids.has(r.id)) return false
    ids.add(r.id)
    return r.finishedMs === null ? r.checkpointIndex < BIKE_CHECKPOINTS.length :
      r.checkpointIndex === BIKE_CHECKPOINTS.length && r.finishedMs > 0 && r.finishedMs <= Math.round(s.elapsedSec*1000)
  })
}

function copyEvent(e: BikeEvent): BikeEvent {
  return {...e,from:[...e.from],to:[...e.to]}
}

function copyRacer(r: BikeRacerSnapshot): BikeRacerSnapshot {
  return { ...r, status:{...r.status}, position: [...r.position] }
}

export class BikeRaceMode {
  readonly root = new Group()
  readonly course: BikeRaceCourse
  private phase: BikeRacePhase = 'idle'
  private round = 0
  private tick = 0
  private elapsedSec = 0
  private countdownSec = 0
  private riders: Rider[] = []
  private roster: BikeEntrant[] = []
  private readonly batches = new Map<string, { mesh: InstancedMesh; parts: Mesh[] }>()
  private disposed = false
  private best: number | null = null
  private clientAge = 0
  private respawns = BIKE_ITEMS.map(() => 0)
  private events: BikeEvent[] = []
  private serial = 0

  constructor(private readonly options: BikeRaceOptions) {
    this.course = new BikeRaceCourse(options.ground)
    this.root.add(this.course.root)
    this.root.visible = false
    try {
      const best = Number((options.storage ?? globalThis.localStorage)?.getItem(BIKE_BEST_KEY))
      if (Number.isSafeInteger(best) && best > 0) this.best = best
    } catch { /* Private browsing may disable storage. */ }
  }

  get personalBestMs() { return this.best }
  get countdownLabel() {
    return this.phase === 'countdown' ? String(Math.ceil(this.countdownSec)) :
      this.phase === 'racing' && this.elapsedSec < .85 ? 'GO!' : ''
  }
  getBike(id: string) { return this.riders.find(r => r.data.id === id)?.bike }
  // Keep the displayed rider and bicycle together between host ticks.
  displayTumble(id: string) {
    const rider = this.riders.find(r=>r.data.id === id)
    if (!rider) return
    const {rotation} = rider.bike.root
    return {spin:angleDiff(rotation.y,rider.data.yaw),tilt:rotation.z}
  }
  get podium() { return this.snapshot().racers.filter(r => r.finishedMs !== null).slice(0,3) }

  private add(data: BikeRacerSnapshot, index: number, bot: number, motor?: BikeMotor) {
    const bike = new SharedBikeMesh(data.bikeColor, bot >= 0 ? helmets[bot%helmets.length] : undefined)
    this.root.add(bike.root)
    const r: Rider = {
      data, bike, motor, motion: initialBikeMotion(data.yaw), bot,
      distance: -2.6*Math.floor(index/3)-1, lateral: [0,-1.25,1.25][index%3],
      sequence: -1, lastInputSec: 0, input: {}, pads: new Set(),
    }
    this.riders.push(r)
    return r
  }

  /** Start/restart is exclusively a host action. The authenticated transport
   * supplies player identities and routes submitInput by sender ID. */
  start(players: BikeEntrant[] = [{ id: this.options.localId, name: '我', bikeColor: 'hello-blue' }]) {
    if (this.disposed || this.options.role === 'client' || !Array.isArray(players) || !players.length || players.length > 27
      || !players.every(e => validEntrant(e) && !e.id.startsWith('bike-ai:'))
      || new Set(players.map(e => e.id)).size !== players.length) return false
    this.clearRiders()
    this.roster = players.map(({ id, name, bikeColor }) => ({ id, name, bikeColor }))
    this.round++
    this.respawns.fill(0)
    this.events = []
    this.tick = 0
    this.elapsedSec = 0
    this.countdownSec = 3
    this.phase = 'countdown'
    this.root.visible = true
    const bots: BikeEntrant[] = BIKE_AI_NAMES.slice(0, clamp(this.options.aiCount ?? 5, 0, 5))
      .map((name, i) => ({ id: 'bike-ai:'+i, name, bikeColor: BIKE_COLORWAYS[(i+1)%3] }))
    this.roster.concat(bots).forEach((e, i) => {
      const bot = i < players.length ? -1 : i-players.length
      const motor = bot < 0 ? this.options.motorFor?.(e.id) : undefined
      const r = this.add({
        ...e, status:bikeStatus(), ai: bot >= 0, checkpointIndex: 0, lap: 1, finishedMs: null, rank: i+1,
        position: [0,0,0], yaw: 0, speed: 0, boosting: false, cooldownSec: 0, steerAngle: 0,
      }, i, bot, motor)
      const p = bikeCoursePoint(r.distance, r.lateral)
      r.data.position = p.position
      r.motion.yaw = r.data.yaw = p.yaw
      motor?.teleportPlayer([...p.position])
    })
    this.render(0)
    return true
  }

  /** Keep the latest accepted progress when the elected host changes. */
  promote() {
    if (this.options.role !== 'client') return
    this.options.role = 'host'
    for (const r of this.riders) {
      const d = r.data
      r.distance = d.distance ?? (BIKE_CHECKPOINTS[d.checkpointIndex-1]?.distance ?? 0)
      r.lateral = across(d.position,bikeCoursePoint(r.distance))
      r.motion = { ...initialBikeMotion(d.yaw), speed:d.speed, steerAngle:d.steerAngle,
        boostSec:d.boostSec ?? 0, cooldownSec:d.cooldownSec }
      BIKE_BOOST_PADS.forEach((pad,i) => { if (pad.distance <= r.distance) r.pads.add(i) })
      if (!d.ai) {
        r.motor = this.options.motorFor?.(d.id)
        r.motor?.teleportPlayer([...d.position])
      }
    }
    this.roster = this.riders.filter(r=>!r.data.ai).map(r=>r.data)
  }

  reconcile(players: BikeEntrant[]) {
    if (this.options.role === 'client' || !players.length || players.length > 27) return false
    if (this.phase === 'idle') return this.start(players)
    const removed = this.riders.filter(r => !r.data.ai && !players.some(p => p.id === r.data.id))
    const added = players.filter(p => !this.riders.some(r => r.data.id === p.id))
    if (!removed.length && !added.length) return false
    for (const r of removed) r.bike.dispose()
    this.riders = this.riders.filter(r => !removed.includes(r))
    for (const e of added) {
      const index = this.riders.length
      const p = bikeCoursePoint(-1-2.6*Math.floor(index/3),[0,-1.25,1.25][index%3])
      const r = this.add({ ...e, status:bikeStatus(), ai:false, checkpointIndex:0, lap:1, finishedMs:null, rank:index+1,
        position:p.position, yaw:p.yaw, speed:0, boosting:false, cooldownSec:0, steerAngle:0 },
        index,-1,this.options.motorFor?.(e.id))
      r.motor?.teleportPlayer([...p.position])
    }
    this.roster = players
    this.riders.forEach((r,i)=> { r.data.rank = i+1 })
    this.round++
    this.tick = 0
    this.render(0)
    return true
  }

  restart() { return !!this.roster.length && this.start(this.roster) }

  submitInput(id: string, round: number, sequence: number, input: BikeInput) {
    if (this.options.role === 'client' || round !== this.round || this.phase !== 'racing'
      || !Number.isSafeInteger(sequence) || !input) return false
    const r = this.riders.find(v => v.data.id === id)
    if (!r || r.data.ai || r.data.finishedMs !== null || sequence <= r.sequence) return false
    r.sequence = sequence
    r.lastInputSec = this.elapsedSec
    r.input = { forward: axis(input.forward), right: axis(input.right), sprint: input.sprint === true, bell: input.bell === true }
    return true
  }

  /** dt in seconds. Host advances simulation. Client only animates the latest
   * authoritative poses. Snapshot allocation is separate from the frame loop. */
  update(dt: number, localInput?: BikeInput) {
    if (this.disposed || this.phase === 'idle' || !Number.isFinite(dt) || dt <= 0) return
    if (this.options.role !== 'client' && this.phase !== 'finished') {
      this.tick++
      let remaining = dt
      if (this.phase === 'countdown') {
        remaining = Math.max(0, dt-this.countdownSec)
        this.countdownSec = Math.max(0, this.countdownSec-dt)
        if (this.countdownSec < 1e-8) { this.countdownSec = 0; this.phase = 'racing' }
      }
      while (remaining > 1e-9 && this.phase === 'racing') {
        const step = Math.min(remaining, 1/30)
        this.advance(step, localInput)
        remaining -= step
      }
    }
    if (this.options.role === 'client') this.clientAge += dt
    this.render(dt)
  }

  private advance(dt: number, localInput?: BikeInput) {
    this.events = this.events.filter(e => (e.age += dt) < .6)
    for (let i=0;i<this.respawns.length;i++) this.respawns[i] = tickDown(this.respawns[i],dt)
    const leader = this.riders.find(r => !r.data.ai)?.distance ?? 0
    for (const r of this.riders) {
      if (r.data.finishedMs !== null) continue
      const input = r.data.id === this.options.localId && localInput ? localInput :
        this.elapsedSec-r.lastInputSec < .5 ? r.input : {}
      const from = r.data.position
      const d = r.data, s = d.status
      const boosted = s.nitro > 0
      const recovered = tickStatus(s,dt)
      if (boosted && !s.nitro) d.speed = r.motion.speed = Math.min(r.motion.speed,r.motion.boostSec ? NITRO_SPEED : PEDAL_SPEED)
      if (recovered) d.speed = r.motion.speed = PEDAL_SPEED
      if (s.crash) {
        // A short, swept lateral kick keeps even a ram beside a wall safe.
        const kick = s.side*4*Math.max(0,1-((s.fishHit ? 1.5 : 1)-s.crash)*2)
        if (r.motor) d.position = sweepBikeMotion(r.motor,{...r.motion,yaw:d.yaw-Math.PI/2,speed:kick},dt).position
        else {
          r.lateral = clamp(r.lateral+kick*dt,-1.45,1.45)
          d.position = bikeCoursePoint(r.distance,r.lateral).position
        }
        continue
      }
      if (d.ai) this.advanceBot(r, leader, dt)
      else this.advanceHuman(r, input, dt)
      this.checkPassage(r, from, dt)
    }
    for (const [i,a] of this.riders.entries()) {
      if (a.data.finishedMs || a.data.status.crash || a.data.status.air) continue
      for (let j=i+1;j<this.riders.length;j++) {
        const b = this.riders[j].data
        if (b.finishedMs || b.status.crash || b.status.air) continue
        const contact = ramContact(a.data,b)
        if (contact) {
          const { actor,target,side } = contact
          this.hit(actor,target,'ram',side)
          if (a.data.status.crash) break
        }
      }
    }
    this.elapsedSec += dt
    this.riders.sort(order)
    this.riders.forEach((r,i) => { r.data.rank = i+1 })
    if (this.riders.every(r => r.data.finishedMs !== null) || this.elapsedSec >= 240) {
      this.phase = 'finished'
      for (const r of this.riders) { r.data.speed = 0; r.data.boosting = false }
    }
  }

  private event(actor: string, type: BikeEvent['type'], from: Vec3, to = from, target?: string, reward?: BikeEvent['reward']) {
    this.events.push({actor,type,target,reward,from:[...from],to:[...to],age:0,serial:++this.serial})
    if (this.events.length > 64) this.events.shift()
  }

  private hit(actor: BikeRacerSnapshot, target: BikeRacerSnapshot, type: Attack | 'ram', side: number) {
    const result = strike(target.status,type,side)
    if (result === 'ignored') return
    if (result === 'block' || type === 'ram')
      this.event(actor.id,result === 'block' ? 'block' : 'ram',actor.position,target.position,target.id)
    if (target.status.crash) {
      target.speed = 0
      target.boosting = false
      const m = this.riders.find(r=>r.data === target)!.motion
      m.speed = m.boostSec = m.steerAngle = 0
    }
  }

  useItem(id: string, kind: Attack) {
    if (this.options.role === 'client' || this.phase !== 'racing') return false
    const actor = this.riders.find(r=>r.data.id === id)?.data
    if (!actor || actor.ai || actor.finishedMs || actor.status.crash || !actor.status[kind]) return false
    const rivals = this.riders.map(r=>r.data).filter(d=>!d.finishedMs && !d.status.air && !d.status.crash)
    const shot = aimItem(actor,rivals,kind)
    if (!shot) return false
    actor.status[kind]--
    this.event(id,kind,shot.from,shot.to,shot.target?.id)
    if (shot.target) this.hit(actor,shot.target,kind,1)
    return true
  }

  private drive(r: Rider, input: BikeInput, dt: number) {
    const s = r.data.status
    const m = r.motion = stepBikeMotion(r.motion,input,dt)
    if (s.air) {
      m.speed = NITRO_SPEED
      m.steerAngle = 0
      m.yaw = bikeCoursePoint(r.distance).yaw
    } else if (s.slow) m.speed = Math.min(m.speed,PEDAL_SPEED*.36)
    else if (s.nitro) m.speed = Math.min(30,(m.boostSec ? NITRO_SPEED : PEDAL_SPEED)*1.35)
    return m
  }

  private advanceHuman(r: Rider, input: BikeInput, dt: number) {
    const m = this.drive(r,input,dt)
    if (m.bellRang) this.options.onBell?.(r.data.id)
    if (r.motor) {
      const result = sweepBikeMotion(r.motor, m, dt)
      r.data.position = result.position
      // Rank by progress along the road, never straight-line distance through buildings.
      const estimate = bikeCoursePoint(r.distance)
      r.distance += clamp(along(result.position, estimate), -30*dt, 30*dt)
      r.lateral = across(result.position, estimate)
      if (Math.abs(m.speed) > 2 && Math.hypot(result.velocity[0], result.velocity[2]) < .3) m.speed = 0
    } else {
      // Guided network simulation has no collision world. Constrain it to the
      // surveyed road, with steering for overtakes and directional pad entry.
      const road = bikeCoursePoint(r.distance)
      const heading = clamp(angleDiff(m.yaw, road.yaw), -.7, .7)
      r.distance += m.speed*dt*Math.cos(heading)
      r.lateral = clamp(r.lateral-m.speed*dt*Math.sin(heading), -1.45, 1.45)
      const p = bikeCoursePoint(r.distance, r.lateral)
      r.data.position = p.position
      m.yaw = p.yaw + heading*Math.exp(-5*dt)
    }
    Object.assign(r.data, { yaw: m.yaw, speed: m.speed, boosting: m.boostSec > 0 || r.data.status.nitro > 0 || r.data.status.air > 0,
      cooldownSec: m.cooldownSec, steerAngle: m.steerAngle })
  }

  private advanceBot(r: Rider, leader: number, dt: number) {
    const d = r.data
    // The same charge, pad and speed limits apply to humans and bots.
    const m = this.drive(r,{forward:1,sprint:true},dt)
    const gain = clamp((leader-r.distance)*.014, -.65, .55)
    const corner = Math.abs(angleDiff(bikeCoursePoint(r.distance+9).yaw, d.yaw))
    // Stagger cadence so a following rider can catch a coasting rival.
    // Gentle overtakes still steer clear, sprinting riders contest the line.
    const coast = 16*Math.max(0,Math.sin(r.distance*.031+r.bot*1.71)-.68)
    const desired = m.speed + Math.min(0, gain-r.bot*.08) - Math.min(4,corner*3) - coast
    d.speed = Math.max(0, d.speed + clamp(desired-d.speed, -10*dt, 10*dt))
    if (d.status.nitro || d.status.slow || d.status.air) d.speed = m.speed
    r.distance += d.speed*dt
    let lane = .92*Math.sin(r.distance*.025 + r.bot*2.41)
    const aheadRider = this.riders.find(other => other !== r && other.distance > r.distance
      && d.speed-other.data.speed < 3 && other.distance-r.distance < 5 && Math.abs(other.lateral-lane) < .84)
    if (aheadRider) lane = aheadRider.lateral > 0 ? -1.18 : 1.18
    r.lateral += (lane-r.lateral)*(1-Math.exp(-1.25*dt))
    const p = bikeCoursePoint(r.distance, r.lateral)
    const ahead = bikeCoursePoint(r.distance+2.7, r.lateral)
    const turn = angleDiff(Math.atan2(p.position[0]-ahead.position[0],p.position[2]-ahead.position[2]), d.yaw)
    d.yaw += turn*(1-Math.exp(-14*dt))
    d.steerAngle = clamp(turn*1.8, -.5, .5)
    d.position = p.position
    d.cooldownSec = m.cooldownSec
    d.boosting = m.boostSec > 0 || d.status.nitro > 0 || d.status.air > 0
  }

  private checkPassage(r: Rider, from: Vec3, dt: number) {
    const d = r.data, to = d.position
    // Streaming recovery/teleport must never award a skipped crossing.
    if (Math.hypot(to[0]-from[0], to[2]-from[2]) > 30*dt+.45) return
    if (!d.status.air) {
      for (const [i,pad] of BIKE_ITEMS.entries()) {
        if (this.respawns[i] || crossing(from,to,pad,1.15) === undefined) continue
        const item = ROAD_ITEMS[Math.floor((this.options.random ?? Math.random)()*ROAD_ITEMS.length)]
        giveRoadItem(d.status,item)
        if (item === 'nitro' && !d.status.slow) {
          d.speed = r.motion.speed = (r.motion.boostSec ? NITRO_SPEED : PEDAL_SPEED)*1.35
          d.boosting = true
        }
        this.respawns[i] = 12
        this.event(d.id,'pickup',pad.position,pad.position,undefined,item)
        break
      }
      for (const ramp of BIKE_RAMPS) {
        if (crossing(from,to,ramp,2.1) === undefined || Math.cos(d.yaw-ramp.yaw)<.8) continue
        d.status.air = 1
        if (r.motor) r.distance = ramp.distance
        this.event(d.id,'jump',ramp.position)
      }
    }
    for (const [i, pad] of BIKE_BOOST_PADS.entries()) {
      if (r.pads.has(i) || crossing(from, to, pad, 2.3) === undefined) continue
      r.pads.add(i)
      r.motion.boostSec = PAD_BOOST_SEC
      r.motion.cooldownSec = d.cooldownSec = 0
      d.boosting = true
    }
    // A ramp lifts the rendered bike by 3.5 m. The simulation position stays
    // on the road, but accepting the full jump envelope also keeps snapshots
    // from missing a gate when a motor reports the lifted position.
    const t = crossing(from, to, BIKE_CHECKPOINTS[d.checkpointIndex], GATE_HALF_WIDTH,
      d.status.air ? 4.25 : 1.4)
    if (t === undefined) return
    d.checkpointIndex++
    if (d.checkpointIndex < BIKE_CHECKPOINTS.length) {
      if (r.motor) r.distance = BIKE_CHECKPOINTS[d.checkpointIndex-1].distance + (1-t)*dt*d.speed
      return
    }
    d.finishedMs = Math.round((this.elapsedSec+t*dt)*1000)
    d.speed = 0
    d.boosting = false
    this.recordBest(d)
  }

  private recordBest(data: BikeRacerSnapshot) {
    if (data.id !== this.options.localId || !data.finishedMs || (this.best && data.finishedMs >= this.best)) return
    this.best = data.finishedMs
    try { (this.options.storage ?? globalThis.localStorage)?.setItem(BIKE_BEST_KEY, String(this.best)) }
    catch { /* The in-memory record remains available. */ }
  }

  snapshot(): BikeRaceSnapshot {
    return { phase: this.phase, round: this.round, tick: this.tick, elapsedSec: this.elapsedSec,
      respawns:[...this.respawns], events:this.events.map(copyEvent),
      countdownSec: this.countdownSec, racers: this.riders.map(r => this.options.role === 'client' ? copyRacer(r.data) :
        { ...copyRacer(r.data), distance:r.distance, boostSec:r.motion.boostSec }) }
  }

  /** Only call after the transport has authenticated the sender as host. */
  applySnapshot(s: BikeRaceSnapshot) {
    if (this.disposed || this.options.role !== 'client' || !validSnapshot(s)
      || s.round < this.round || (s.round === this.round && s.tick <= this.tick)) return false
    if (s.round !== this.round) this.clearRiders()
    else if (s.racers.length !== this.riders.length || !s.racers.every(d =>
      this.riders.some(r => r.data.id === d.id && r.data.ai === d.ai && r.data.bikeColor === d.bikeColor))) return false
    this.clientAge = 0
    this.round = s.round
    this.tick = s.tick
    this.phase = s.phase
    this.respawns = [...s.respawns]
    this.events = s.events.map(copyEvent)
    this.serial = Math.max(this.serial,...this.events.map(e=>e.serial))
    this.elapsedSec = s.elapsedSec
    this.countdownSec = s.countdownSec
    this.root.visible = true
    s.racers.forEach((data, i) => {
      const r = this.riders.find(v => v.data.id === data.id)
      if (r) r.data = copyRacer(data)
      else this.add(copyRacer(data), i, data.ai ? Number(data.id.split(':')[1]) : -1)
      this.recordBest(data)
    })
    this.riders.sort((a,b) => a.data.rank-b.data.rank)
    this.render(0)
    return true
  }

  // Animated wheels, forks, cranks and limbs share geometry across riders.
  // Keep the original transform tree as the animation source for each instance.
  private renderBots() {
    if (!this.batches.size) {
      const sets = new Map<string, Mesh[]>()
      for (const r of this.riders) if (r.data.ai) {
        r.bike.root.traverse(part => {
          if (!(part instanceof Mesh)) return
          const key = part.geometry.uuid
          if (!sets.has(key)) sets.set(key,[])
          sets.get(key)!.push(part)
        })
      }
      for (const [key,parts] of sets) {
        if (parts.length < 2) continue
        const mesh = new InstancedMesh(parts[0].geometry,parts[0].material,parts.length)
        for (const part of parts) part.visible = false
        this.batches.set(key,{ mesh,parts })
        this.root.add(mesh)
      }
    }
    for (const r of this.riders) if (r.data.ai) r.bike.root.updateMatrixWorld()
    for (const {mesh,parts} of this.batches.values()) {
      mesh.count = 0
      for (const part of parts) {
        if (part.parent?.visible) mesh.setMatrixAt(mesh.count++,part.matrixWorld)
      }
      mesh.visible = mesh.count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.visible) mesh.computeBoundingSphere()
    }
  }

  private render(dt: number) {
    const local = this.riders.find(r => r.data.id === this.options.localId)
    this.course.update(dt,local?.data.checkpointIndex ?? 0,local?.data.position,this.respawns)
    for (const { data, bike, motor } of this.riders) {
      const [x,y,z] = data.position
      // Interpolate on replicas only. No extrapolation through walls or gates.
      const ground = (motor || !data.ai ? y : this.options.ground?.(x,z,y+.6) ?? y) + jumpHeight(data.status.air)
      const p = bike.root.position
      const blend = this.options.role === 'client' && this.phase === 'racing' && this.clientAge < .14 &&
        Math.hypot(p.x-x,p.y-ground,p.z-z) < 5 ? 1-Math.exp(-dt*24) : 1
      p.set(p.x+(x-p.x)*blend,p.y+(ground-p.y)*blend,p.z+(z-p.z)*blend)
      const s = data.status
      const {spin,tilt} = tumble(s.crash,s.side,s.fishHit)
      const turn = angleDiff(data.yaw+spin,bike.root.rotation.y)
      bike.root.rotation.set(0,bike.root.rotation.y+turn*blend,
        bike.root.rotation.z+(tilt-bike.root.rotation.z)*blend,'YXZ')
      bike.updateMotion(dt, data.speed, data.steerAngle, data.boosting,s.nitro > 0)
    }
    this.renderBots()
  }

  /** Keep pooled course resources for re-entry. The caller owns motors and
   * restores the ordinary walking controls on exit. */
  stop() {
    this.clearRiders()
    this.root.visible = false
    this.phase = 'idle'
    this.countdownSec = this.elapsedSec = 0
  }

  private clearRiders() {
    for (const {mesh} of this.batches.values()) {
      mesh.removeFromParent()
      mesh.dispose()
    }
    this.batches.clear()
    for (const r of this.riders) r.bike.dispose()
    this.riders = []
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.stop()
    this.course.dispose()
    this.root.removeFromParent()
  }
}
