import {
  Color, CylinderGeometry, Group, InstancedMesh, Mesh, Object3D, RingGeometry, Vector3,
} from 'three'
import type { GameplayContext, PlayerCombatState } from '../types/gameplay'
import type { IEventBus } from '../types/events'
import type { Vec3 } from '../types/world'
import type { BlastRules } from './BlastRules'
import { Effects, ink } from './Effects'
import { disposeTree, seededRandom, TAU } from './geometry'
import { disposeWorldLabel, worldLabel } from './WorldLabel'

function beacon() {
  const group = new Group()
  group.name = 'sos-beacon'
  const column = new Mesh(new CylinderGeometry(.06, .44, 6, 14, 1, true), ink(0xff124e, .23))
  column.position.y = 3
  const wave = new Mesh(new RingGeometry(.92, 1, 40), ink(0xff3151))
  wave.rotation.x = -Math.PI / 2
  wave.position.y = .08
  group.add(column, wave)
  return { group, wave, column, label: undefined as ReturnType<typeof worldLabel> | undefined, seconds: -1, age: 0 }
}

export class PvpEffects extends Effects {
  private readonly signals = new Map<string, ReturnType<typeof beacon>>()
  private readonly labelView = new Vector3()
  private salvos: { at: Vec3; delay: number; index: number }[] = []

  constructor(private readonly ctx: GameplayContext, private readonly rules: BlastRules, private readonly bus: IEventBus) {
    super(ctx.scene, 'brawl-effects')
  }

  heal(at: Vec3): void {
    this.ctx.sound.play('revive-done', at)
    this.ring([at[0], at[1] + .1, at[2]], 2.2, 0x56ffbf, .87)
    this.burst(at, 'stars', 1.28)
  }

  sos(p: PlayerCombatState, at: Vec3, dt: number, bot = false): void {
    const id = p.peerId
    let signal = this.signals.get(id)
    if (!signal) {
      signal = beacon()
      this.signals.set(id, signal)
      this.root.add(signal.group)
      this.ctx.sound.play('sos-call', at)
    }
    signal.age += dt
    const t = (signal.age * 1.6) % 1
    signal.wave.scale.setScalar(.45 + t * 1.3)
    signal.wave.material.opacity = 1 - t
    signal.column.material.opacity = .12 + .15 * (1 - t)
    signal.group.position.set(...at)
    const left = Math.ceil(p.downedTimeLeft)
    if (left !== signal.seconds) {
      const initial = signal.seconds === -1
      signal.seconds = left
      const text = '救救我！还有 ' + left + ' 秒！'
      if (!bot && this.ctx.avatar.showSpeechBubble) {
        const bubbleId = 'sos-' + id + '-' + left
        if (initial) {
          this.bus.emit('chat:bubble', {
            id: bubbleId, senderId: id, senderName: p.nickname, text, timestamp: Date.now(), channel: 'sos', bubble: true,
          })
        } else {
          // Refresh the countdown without playing the notification every second.
          this.ctx.avatar.showSpeechBubble(id === this.ctx.network.getSession().localId ? 'local' : id, {
            id: bubbleId, text, channel: 'sos', expiresAt: Math.min(p.sosActiveUntil!, Date.now() + 1100),
          })
        }
      } else {
        if (signal.label) disposeWorldLabel(signal.label)
        signal.label = worldLabel(text, 'sos')
        signal.group.add(signal.label)
      }
    }
    if (signal.label) {
      // A 3.1 m banner can fill a phone screen when the rescuer stands beside
      // the bot. Limit it to 42% of the view and keep its text inside the edge.
      const { camera } = this.ctx
      const label = signal.label
      label.position.set(0, 1.72 + Math.sin(t * TAU) * .08, 0)
      label.quaternion.copy(camera.quaternion)
      camera.updateWorldMatrix(true, false)
      const view = label.getWorldPosition(this.labelView).applyMatrix4(camera.matrixWorldInverse)
      const half = -view.z / camera.projectionMatrix.elements[0]
      if (half <= 0) return
      const width = Math.min(3.1, .84 * half)
      label.scale.setScalar(width)
      if (Math.abs(view.x) <= half) {
        const edge = .95 * half - width / 2
        label.translateX(Math.max(-edge, Math.min(edge, view.x)) - view.x)
      }
    }
  }

  stopSos(id: string): void {
    const signal = this.signals.get(id)
    if (!signal) return
    disposeTree(signal.group)
    this.signals.delete(id)
  }

  victory(at: Vec3): void {
    this.ctx.sound.play('victory-fanfare')
    // Shift salvos off protected roofs, even if the winner was spectating
    // from inside a protected area. Never place an unsafe fallback burst.
    for (let i = 0; i < 9; i++) {
      for (let j = 0; j < 14; j++) {
        const a = (i + j * .81) * 2.4
        const distance = 6 + (i % 3) * 4 + j * 4
        const point: Vec3 = [at[0] + Math.sin(a) * distance, at[1] + 9 + i % 4 * 2, at[2] + Math.cos(a) * distance]
        if (this.rules.zone(point, 6.2)) continue
        if (i === 0) this.firework(point, i)
        else this.salvos.push({ at: point, delay: i * .29, index: i })
        break
      }
    }
  }

  private firework(at: Vec3, index: number): void {
    if (this.rules.zone(at, 6.2)) return
    const material = ink(0xffffff)
    const sparks = new InstancedMesh(this.sharedOctahedron, material, 96)
    sparks.frustumCulled = false
    sparks.name = 'golden-fireworks'
    sparks.position.set(...at)
    const random = seededRandom('victory-' + index)
    const flake = new Object3D()
    const color = new Color()
    const rays = Array.from({ length: sparks.count }, (_, i) => {
      sparks.setColorAt(i, color.set(i % 4 === 0 ? 0xff9a31 : i % 2 ? 0xffed99 : 0xffcc36))
      const a = 2.39996 * i, y = 2 * random() - 1
      const r = Math.sqrt(1 - y * y)
      return { x: Math.sin(a) * r, y, z: Math.cos(a) * r, speed: 2.6 + random() * 3.1 }
    })
    this.animate(sparks, 1.92, t => {
      rays.forEach(({ x, y, z, speed }, i) => {
        const radius = speed * (1 - (1 - t) ** 3)
        flake.position.set(x * radius, y * radius - 3.2 * t * t, z * radius)
        flake.scale.setScalar((.087 + .056 * Math.cos(i + t * 49)) * (1 - t * t))
        flake.rotation.set(t * 6, i, t * 7)
        flake.updateMatrix()
        sparks.setMatrixAt(i, flake.matrix)
      })
      sparks.instanceMatrix.needsUpdate = true
      material.opacity = 1 - t * t
    })
  }

  override update(dt: number): void {
    super.update(dt)
    this.salvos = this.salvos.filter(s => {
      s.delay -= dt
      if (s.delay > 0) return true
      this.firework(s.at, s.index)
      return false
    })
  }

  override clear(): void {
    super.clear()
    for (const id of this.signals.keys()) this.stopSos(id)
    this.salvos.length = 0
  }
}
