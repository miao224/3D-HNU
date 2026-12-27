import { CanvasTexture, Group, Mesh, MeshStandardMaterial, SphereGeometry, Texture, Vector3 } from 'three'
import type { IEventBus } from '../types/events'
import type { GameplayContext } from '../types/gameplay'
import type { AvatarPoseState } from '../types/avatar'
import type { Vec3 } from '../types/world'
import { Effects } from './Effects'
import { cameraRay } from './Scanner'
import { playCue, type SportsSound } from '../audio/cues'
import { sportsCourts, type SportsCourt } from './SportsCourts'

export type BallSport = 'football' | 'basketball'
export interface SportsBallState {
  id: string
  sport: BallSport
  radius: number
  position: Vec3
  velocity: Vec3
  active: boolean
  holding?: boolean
  sensorArmed?: boolean
}
export interface SportsHudState { prompt?: string; sport?: BallSport; score?: number; holdingBall?: boolean }
type DynamicAdapter = {
  spawnDynamicBall?(id: string, config: { position: Vec3; radius: number; mass?: number; restitution?: number; linearDamping?: number; angularDamping?: number }): unknown
  applyBallImpulse?(id: string, impulse: Vec3): void
  getBallState?(id: string): { position?: Vec3; velocity?: Vec3 } | null
  setBallPose?(id: string, position: Vec3, velocity?: Vec3, kinematic?: boolean): void
  removeDynamicBall?(id: string): void
}

const FOOTBALL_LABEL = '进球啦！⚽'
const BASKETBALL_LABEL = '空心入网！🏀'
const GRAVITY = 22 // Rapier world acceleration in metres per second squared
const FOOTBALL_SITES: Vec3[] = [[160.68, -2.08, -91.1], [157.8, -2.08, -69.5], [163.2, -2.08, -112.7]]
const COURT_CENTRES: Vec3[] = [
  [239.21, -3.54, -62.53], [255.74, -3.54, -63.05], [223.8, -3.54, -29.32],
  [240.39, -3.54, -29.97], [256.72, -3.54, -30.44], [222.74, -3.54, -62.01],
]

function ballTexture(sport: BallSport): Texture {
  if (typeof document === 'undefined') return new Texture()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const pen = canvas.getContext?.('2d')
  if (!pen || typeof pen.fillRect !== 'function' || typeof pen.arc !== 'function') return new Texture()
  if (sport === 'football') {
    pen.fillStyle = '#f8f5ed'; pen.fillRect(0, 0, 256, 256)
    pen.fillStyle = '#202a3a'
    for (let i = 0; i < 12; i++) {
      const x = 128 + Math.cos(i * 2.4) * 66, y = 128 + Math.sin(i * 2.4) * 66
      pen.beginPath(); pen.moveTo(x, y - 17)
      for (let j = 1; j < 5; j++) pen.lineTo(x + Math.cos(j * Math.PI * .4 - Math.PI / 2) * 17, y + Math.sin(j * Math.PI * .4 - Math.PI / 2) * 17)
      pen.closePath(); pen.fill()
    }
    pen.strokeStyle = '#607085'; pen.lineWidth = 3
    for (let i = 0; i < 6; i++) { pen.beginPath(); pen.arc(128, 128, 38 + i * 27, i * .7, i * .7 + 1.2); pen.stroke() }
  } else {
    pen.fillStyle = '#e87427'; pen.fillRect(0, 0, 256, 256)
    pen.strokeStyle = '#211d26'; pen.lineWidth = 7
    for (const y of [48, 128, 208]) { pen.beginPath(); pen.arc(128, y, 88, -.75, .75); pen.stroke() }
    for (const x of [36, 128, 220]) { pen.beginPath(); pen.arc(x, 128, 82, Math.PI * .25, Math.PI * 1.25); pen.stroke() }
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = 'srgb'
  map.userData.shared = true
  return map
}

interface RuntimeBall extends SportsBallState {
  mesh: Mesh
  start: Vec3
  goalCooldown: number
  shot: boolean
  indoor?: boolean
}

export class SportsBalls {
  readonly root = new Group()
  readonly footballs: RuntimeBall[] = []
  readonly basketballs: RuntimeBall[] = []
  readonly footballGoals: { center: Vec3; normal: Vec3; width: number; height: number }[] = []
  readonly basketballRims: Vec3[] = []
  private readonly effects: Effects
  private readonly courts = new Map<RuntimeBall, SportsCourt>()
  private readonly point = new Vector3()
  private readonly footballGeometry = new SphereGeometry(.22, 24, 16)
  private readonly basketballGeometry = new SphereGeometry(.125, 20, 14)
  private readonly footballMaterial: MeshStandardMaterial
  private readonly basketballMaterial: MeshStandardMaterial
  private readonly adapter: DynamicAdapter
  private readonly balls = new Map<string, RuntimeBall>()
  private readonly score: Record<BallSport, number> = { football: 0, basketball: 0 }
  private elapsed = 0
  private disposed = false
  private holding?: RuntimeBall
  private hudState?: SportsHudState
  private pose?: AvatarPoseState
  private inputEnabled = true

  constructor(private readonly ctx: GameplayContext, private readonly bus: IEventBus) {
    this.root.name = 'sports-balls'
    this.effects = new Effects(ctx.scene, 'sports-ball-confetti', 32)
    this.adapter = ctx.physics as unknown as DynamicAdapter
    this.footballMaterial = new MeshStandardMaterial({ map: ballTexture('football'), roughness: .68 })
    this.basketballMaterial = new MeshStandardMaterial({ map: ballTexture('basketball'), roughness: .82 })
    const resolved = sportsCourts(ctx.world)
    this.root.add(...this.create('football', resolved, this.footballGeometry, this.footballMaterial))
    this.root.add(...this.create('basketball', resolved, this.basketballGeometry, this.basketballMaterial))
    this.fixtures()
    ctx.scene.add(this.root)
  }

  private create(sport: BallSport, courts: SportsCourt[], geometry: SphereGeometry, material: MeshStandardMaterial): Mesh[] {
    const sites: { at: Vec3; court?: SportsCourt }[] = []
    for (const court of courts) {
      if (court.sport === sport) for (const spot of court.spots) sites.push({ at: spot.toArray(), court })
    }
    if (!sites.length) {
      if (sport === 'football') FOOTBALL_SITES.forEach(at => sites.push({ at }))
      else COURT_CENTRES.forEach(([x, y, z], i) => sites.push({ at: [x, y, z + (i % 2 ? 1.6 : -1.6)] }))
    }
    return sites.map(({ at, court }, i) => {
      const radius = sport === 'football' ? .22 : .125
      const id = sport + '-' + i
      const mesh = new Mesh(geometry, material)
      mesh.name = 'sports-' + id; mesh.position.set(...at); mesh.castShadow = mesh.receiveShadow = true
      const indoor = !!court?.indoor
      const active = !indoor || this.ctx.world.isInteriorActive?.('south_gym') !== false
      const ball: RuntimeBall = { id, sport, radius, position: [...at], velocity: [0, 0, 0], active, mesh, start: [...at], goalCooldown: 0, shot: false, sensorArmed: true, indoor }
      if (court) this.courts.set(ball, court)
      this.balls.set(id, ball); (sport === 'football' ? this.footballs : this.basketballs).push(ball)
      const ground = indoor ? undefined : this.ctx.world.getGroundHeightAt?.(at[0], at[2], at[1] + 1)
      if (ground !== null && ground !== undefined) at = [at[0], ground + radius, at[2]]
      else if (indoor) at = [at[0], at[1] + radius, at[2]]
      ball.position = [...at]; ball.start = [...at]; mesh.position.set(...at)
      mesh.visible = active
      if (active) try { this.adapter.spawnDynamicBall?.(id, { position: [...at], radius, mass: sport === 'football' ? .43 : .62, restitution: sport === 'football' ? .54 : .73, linearDamping: 0, angularDamping: .14 }) } catch { /* fallback */ }
      return mesh
    })
  }

  private fixtures(): void {
    const boxes = this.ctx.world.getExtraSolidColliders?.() ?? []
    const posts = boxes.filter(box => box.tag === 'goal-upright')
    for (let i = 0; i + 1 < posts.length; i += 2) {
      const a = posts[i].position, b = posts[i + 1].position
      const center: Vec3 = [(a[0] + b[0]) / 2, a[1] - 1.22, (a[2] + b[2]) / 2]
      // The goal normal points from the pitch centre through the goal mouth.
      // This rejects a rear/net entry while accepting the front crossing.
      const n = new Vector3(...center).sub(new Vector3(160.78, center[1], -91.025)).setY(0).normalize()
      this.footballGoals.push({ center, normal: n.toArray(), width: 7.32, height: 2.44 })
    }
    const bases = boxes.filter(box => box.tag === 'facility-base')
    for (let i = 0; i < bases.length; i++) {
      const b = bases[i], yaw = b.rotationY ?? 0
      this.basketballRims.push([b.position[0] - Math.sin(yaw) * 2.414, b.position[1] - b.halfExtents[1] + 3.049, b.position[2] - Math.cos(yaw) * 2.414])
    }
    const gym = this.ctx.world.getInteriorZones?.().find(zone => zone.id === 'south_gym')
    if (gym) {
      const cx = (gym.bounds.min[0] + gym.bounds.max[0]) / 2
      const cz = (gym.bounds.min[2] + gym.bounds.max[2]) / 2
      const sy = Math.sin(gym.entranceYaw), cy = Math.cos(gym.entranceYaw)
      for (const z of [-12.425, 12.425]) this.basketballRims.push([
        cx + sy * z, gym.bounds.min[1] + 3.05, cz + cy * z,
      ])
    }
    if (!this.footballGoals.length) this.footballGoals.push(
      { center: [162.84, -3.531, -41.28], normal: [0, 0, 1], width: 7.32, height: 2.44 },
      { center: [158.72, -3.531, -140.77], normal: [0, 0, -1], width: 7.32, height: 2.44 },
    )
    if (!this.basketballRims.length) this.basketballRims.push(...COURT_CENTRES.map(([x, y, z]) => [x, y + 3.049, z - 2.414] as Vec3))
  }

  getStates(): SportsBallState[] { return [...this.balls.values()].map(({ mesh, start, goalCooldown, shot, ...state }) => ({ ...state, position: [...state.position], velocity: [...state.velocity] })) }
  getBallState(id: string): SportsBallState | undefined {
    const ball = this.balls.get(id)
    return ball && { id: ball.id, sport: ball.sport, radius: ball.radius, position: [...ball.position], velocity: [...ball.velocity], active: ball.active, holding: ball.holding, sensorArmed: ball.sensorArmed }
  }
  setBallState(id: string, patch: Partial<Pick<SportsBallState, 'position' | 'velocity' | 'active'>>): boolean {
    const ball = this.balls.get(id)
    if (!ball) return false
    if (patch.position) ball.position = [...patch.position]
    if (patch.velocity) ball.velocity = [...patch.velocity]
    if (patch.active !== undefined) ball.active = patch.active
    try {
      this.adapter.setBallPose?.(id, ball.position, [0, 0, 0], false)
      if (patch.velocity) {
        const mass = ball.sport === 'football' ? .43 : .62
        this.adapter.applyBallImpulse?.(id, ball.velocity.map(v => v * mass) as Vec3)
      }
    } catch { /* optional adapter */ }
    ball.mesh.position.set(...ball.position)
    ball.mesh.visible = ball.active
    return true
  }
  get scores(): Readonly<Record<BallSport, number>> { return this.score }
  get holdingBall(): boolean { return !!this.holding }
  get hud(): SportsHudState | undefined { return this.hudState }
  setInputEnabled(enabled: boolean): void { this.inputEnabled = enabled }
  leaveCourt(): void {
    if (this.holding) {
      this.holding.holding = false
      this.reset(this.holding)
      this.holding = undefined
    }
    this.setHud(undefined)
  }
  refreshFixtures(): void {
    this.footballGoals.length = 0
    this.basketballRims.length = 0
    this.fixtures()
  }

  private setHud(next?: SportsHudState): void {
    if (JSON.stringify(next) === JSON.stringify(this.hudState)) return
    this.hudState = next ? { ...next } : undefined
    this.bus.emit('sports:hud', this.hudState ?? null)
  }

  interact(pose = this.pose): void {
    if (this.disposed || !this.inputEnabled || !pose || pose.lifeState === 'ghost' || pose.lifeState === 'downed') return
    const aim = cameraRay(this.ctx, pose)
    if (this.holding) { this.shoot(this.holding, aim.direction); return }
    const ball = this.nearby(pose.position, 'basketball', 2.25) ?? this.nearby(pose.position, 'football', 2.2)
    if (!ball) return
    if (ball.sport === 'basketball') {
      this.holding = ball; ball.holding = true
      this.setHud({ sport: 'basketball', holdingBall: true, score: this.score.basketball, prompt: '按 F / 点击 投篮' })
    } else this.kick(ball, aim.direction)
  }

  kick(ball: SportsBallState | string, direction: Vec3): boolean {
    const item = this.balls.get(typeof ball === 'string' ? ball : ball.id)
    if (!item || item.sport !== 'football' || item.goalCooldown > this.elapsed) return false
    const length = Math.hypot(...direction); if (!Number.isFinite(length) || length < .01) return false
    const d = direction.map(v => v / length) as Vec3
    item.velocity = [d[0] * 8.4, Math.max(.8, d[1] * 8.4 + 1.3), d[2] * 8.4]; item.goalCooldown = this.elapsed + .25; item.shot = true
    try {
      this.adapter.setBallPose?.(item.id, item.position, [0, 0, 0], false)
      this.adapter.applyBallImpulse?.(item.id, [item.velocity[0] * (item.sport === 'football' ? .43 : .62), item.velocity[1] * (item.sport === 'football' ? .43 : .62), item.velocity[2] * (item.sport === 'football' ? .43 : .62)])
    } catch { /* fallback */ }
    this.sound('playBallKick', item.position)
    return true
  }

  shoot(ball: SportsBallState | string, direction: Vec3): boolean {
    const item = this.balls.get(typeof ball === 'string' ? ball : ball.id)
    if (!item || item.sport !== 'basketball' || item !== this.holding) return false
    this.holding = undefined; item.holding = false
    item.position[1] += .12
    const aim = new Vector3(...direction).normalize()
    // Choose the hoop the player faces on this ball's court. A forward
    // half-space alone also contains hoops on adjacent courts.
    let rim: Vec3 | undefined
    let alignment = Math.cos(.27)
    const origin = new Vector3(...item.position)
    const rims = this.courts.get(item)?.hoops.map(hoop => hoop.center.toArray()) ?? this.basketballRims
    for (const candidate of rims) {
      const dot = this.point.set(...candidate).sub(origin).normalize().dot(aim)
      if (dot > alignment) { alignment = dot; rim = candidate }
    }
    const target = rim ? new Vector3(...rim) : origin.clone().addScaledVector(aim, 8)
    const distance = Math.max(1, Math.hypot(target.x - item.position[0], target.z - item.position[2]))
    const apex = (rim?.[1] ?? item.position[1] + 2) + 1.5 + distance * .08
    const vy = Math.sqrt(2 * GRAVITY * Math.max(.2, apex - item.position[1]))
    const flight = vy / GRAVITY + Math.sqrt(2 * Math.max(.15, apex - target.y) / GRAVITY)
    const velocity = target.sub(origin).multiplyScalar(1 / flight)
    velocity.y = vy
    item.velocity = velocity.toArray(); item.shot = true; item.sensorArmed = true
    this.adapter.setBallPose?.(item.id, item.position, [0, 0, 0], false)
    this.adapter.applyBallImpulse?.(item.id, [velocity.x * .62, velocity.y * .62, velocity.z * .62])
    this.sound('playBallKick', item.position); this.setHud({ sport: 'basketball', prompt: '靠近篮球 · 按 F / 点击 拾球/运球', score: this.score.basketball })
    return true
  }

  private nearby(at: Vec3, sport: BallSport, range: number): RuntimeBall | undefined {
    let best: RuntimeBall | undefined, distance = range
    for (const ball of sport === 'football' ? this.footballs : this.basketballs) {
      if (!ball.active || ball.holding) continue
      const d = Math.hypot(ball.position[0] - at[0], ball.position[1] - at[1] - .9, ball.position[2] - at[2])
      if (d < distance) { best = ball; distance = d }
    }
    return best
  }

  private outsideCourt(ball: RuntimeBall): boolean {
    const court = this.courts.get(ball)
    const [x, , z] = ball.position
    if (!court) return ball.sport === 'football'
      ? Math.abs(x - 160.78) > 32 || Math.abs(z + 91.025) > 53
      : Math.abs(x - ball.start[0]) > 16 || Math.abs(z - ball.start[2]) > 16
    const { frame, halfWidth, halfLength } = court
    const point = this.point.set(...ball.position)
    return Math.abs(frame.lateral(point)) > halfWidth || Math.abs(frame.depth(point)) > halfLength + 3
  }

  private scoreFootball(ball: RuntimeBall, previous: Vec3): void {
    for (const goal of this.footballGoals) {
      const n = new Vector3(...goal.normal), delta = new Vector3(...ball.position).sub(new Vector3(...goal.center))
      const before = new Vector3(...previous).sub(new Vector3(...goal.center)).dot(n), after = delta.dot(n)
      const side = Math.abs(delta.dot(new Vector3(-goal.normal[2], 0, goal.normal[0])))
      if (before < -ball.radius && after >= -ball.radius &&
        new Vector3(...ball.velocity).dot(n) > .01 &&
        side <= goal.width / 2 && ball.position[1] <= goal.center[1] + goal.height &&
        ball.position[1] >= goal.center[1] - ball.radius) {
        this.celebrate(ball, FOOTBALL_LABEL); return
      }
    }
  }

  private scoreBasketball(ball: RuntimeBall, previous: Vec3): void {
    if (!ball.shot || !ball.sensorArmed || ball.velocity[1] >= -.05) return
    for (const rim of this.basketballRims) {
      // A descending shot can cross the entire sensor between physics ticks.
      if (previous[1] < rim[1] || ball.position[1] > rim[1]) continue
      const t = (previous[1] - rim[1]) / (previous[1] - ball.position[1] || 1)
      const x = previous[0] + t * (ball.position[0] - previous[0])
      const z = previous[2] + t * (ball.position[2] - previous[2])
      const distance = Math.hypot(x - rim[0], z - rim[2])
      if (distance <= .24) {
        ball.sensorArmed = false; this.celebrate(ball, BASKETBALL_LABEL); return
      }
      if (distance < .42) {
        ball.velocity[0] = (x - rim[0]) / distance * Math.max(1.8, Math.abs(ball.velocity[0]) * .72)
        ball.velocity[2] = (z - rim[2]) / distance * Math.max(1.8, Math.abs(ball.velocity[2]) * .72)
        ball.velocity[1] = Math.abs(ball.velocity[1]) * .58
        this.adapter.setBallPose?.(ball.id, ball.position, ball.velocity)
        this.sound('playBallBounce', ball.position)
        return
      }
    }
  }

  private celebrate(ball: RuntimeBall, label: string): void {
    this.score[ball.sport]++
    this.bus.emit('sports:score', { sport: ball.sport, label, score: this.score[ball.sport] })
    this.setHud({ sport: ball.sport, score: this.score[ball.sport], prompt: label })
    this.sound(ball.sport === 'football' ? 'playGoalCelebration' : 'playBasketSwish', ball.position)
    this.effects.burst(ball.position, 'confetti', 1.2)
    this.reset(ball)
  }

  private sound(name: keyof SportsSound, at: Vec3): void {
    const sound = this.ctx.sound as typeof this.ctx.sound & Partial<SportsSound>
    const fn = sound[name] as ((...args: unknown[]) => void) | undefined
    if (name === 'playBallBounce' && fn) fn.call(sound, .7, at)
    else if (fn) fn.call(sound, at)
    else playCue(this.ctx.sound, name === 'playBallKick' ? 'ball-kick' : name === 'playGoalCelebration' ? 'goal-celebration' : name === 'playBasketSwish' ? 'basket-swish' : 'ball-bounce', at)
  }

  private reset(ball: RuntimeBall): void {
    ball.position = [...ball.start]; ball.velocity = [0, 0, 0]; ball.shot = false; ball.sensorArmed = true; ball.holding = false; ball.mesh.position.set(...ball.position)
    try { this.adapter.setBallPose?.(ball.id, ball.position, [0, 0, 0], false) } catch { /* optional adapter */ }
  }

  update(dt: number, pose: AvatarPoseState): void {
    if (this.disposed || !Number.isFinite(dt) || dt < 0) return
    this.effects.update(dt)
    this.pose = pose; this.elapsed += Math.min(dt, .1)
    const gymActive = this.ctx.world.isInteriorActive?.('south_gym') !== false
    for (const ball of this.basketballs) {
      if (!ball.indoor || ball.active === gymActive) continue
      ball.active = gymActive
      ball.mesh.visible = gymActive
      if (gymActive) {
        try { this.adapter.spawnDynamicBall?.(ball.id, { position: ball.position, radius: ball.radius, mass: .62, restitution: .73, linearDamping: 0, angularDamping: .14 }) } catch { /* optional adapter */ }
      } else {
        if (this.holding === ball) this.holding = undefined
        this.reset(ball)
        this.adapter.removeDynamicBall?.(ball.id)
      }
    }
    if (pose.lifeState === 'ghost' || pose.lifeState === 'downed') { this.setHud(); return }
    const step = Math.min(dt, .05)
    if (!this.holding && pose.speed > .45) {
      const football = this.nearby(pose.position, 'football', 1.15)
      if (football && football.goalCooldown <= this.elapsed) {
        const d = new Vector3(-Math.sin(pose.yaw), 0, -Math.cos(pose.yaw))
        football.velocity[0] = d.x * Math.max(2.4, pose.speed * 1.3)
        football.velocity[2] = d.z * Math.max(2.4, pose.speed * 1.3)
        football.velocity[1] = Math.max(football.velocity[1], .45)
        this.adapter.setBallPose?.(football.id, football.position, football.velocity)
        football.goalCooldown = this.elapsed + .25
        this.sound('playBallKick', football.position)
      }
    }
    if (this.holding) {
      const d = new Vector3(-Math.sin(pose.yaw), 0, -Math.cos(pose.yaw))
      this.holding.position = [pose.position[0] + d.x * .72, pose.position[1] + .76 + Math.abs(Math.sin(this.elapsed * 7)) * .12, pose.position[2] + d.z * .72]
      this.holding.velocity = [0, 0, 0]; this.holding.mesh.position.set(...this.holding.position)
      this.adapter.setBallPose?.(this.holding.id, this.holding.position, this.holding.velocity, true)
    }
    for (const ball of this.balls.values()) {
      if (!ball.active) continue
      if (ball.holding) continue
      const previous = [...ball.position] as Vec3
      const external = this.adapter.getBallState?.(ball.id)
      if (external?.position && external.velocity) { ball.position = [...external.position]; ball.velocity = [...external.velocity] }
      else {
        ball.velocity[1] -= GRAVITY * step
        ball.position = [ball.position[0] + ball.velocity[0] * step, ball.position[1] + ball.velocity[1] * step, ball.position[2] + ball.velocity[2] * step]
        if (ball.position[1] < ball.start[1] && ball.velocity[1] < 0) { ball.position[1] = ball.start[1]; ball.velocity[1] *= ball.sport === 'football' ? -.54 : -.71; this.sound('playBallBounce', ball.position) }
      }
      ball.mesh.position.set(...ball.position)
      if (ball.sport === 'football') this.scoreFootball(ball, previous); else this.scoreBasketball(ball, previous)
      if (this.outsideCourt(ball)) this.reset(ball)
    }
    const ball = this.nearby(pose.position, 'basketball', 2.25) ?? this.nearby(pose.position, 'football', 2.2)
    if (!this.holding && ball) this.setHud({ sport: ball.sport, score: this.score[ball.sport], prompt: ball.sport === 'basketball' ? '按 F / 点击 拾球/运球' : '按 F / 点击 射门' })
    else if (!this.holding) this.setHud()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true; this.setHud(); this.effects.dispose(); this.root.removeFromParent(); this.root.clear()
    this.footballGeometry.dispose(); this.basketballGeometry.dispose(); this.footballMaterial.map?.dispose(); this.footballMaterial.dispose(); this.basketballMaterial.map?.dispose(); this.basketballMaterial.dispose()
    for (const ball of this.balls.values()) {
      try { this.adapter.removeDynamicBall?.(ball.id) } catch { /* optional adapter */ }
    }
    this.courts.clear(); this.balls.clear(); this.footballs.length = 0; this.basketballs.length = 0
  }
}
