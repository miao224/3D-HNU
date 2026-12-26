import { Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import type { IEventBus } from '../types/events'
import type { ISoundEngine, SoundId } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import type { SoundCue } from './cues'

type Wave = OscillatorType | 'noise'
type Layer = [
  wave: Wave, fromHz: number, toHz: number, seconds: number,
  level: number, delay?: number, attack?: number,
]

// Oscillator sweeps and filtered air share the same envelope. No samples or
// per-frame synthesis on the main thread. Frequencies for noise drive its filter.
const effects: Record<SoundCue, Layer[]> = {
  'ui-click': [['sine', 780, 1140, .068, .13], ['triangle', 1760, 1480, .048, .042, .024]],
  'c4-place': [['noise', 2600, 520, .08, .48], ['triangle', 380, 122, .086, .17], ['sine', 910, 1320, .07, .085, .05]],
  'c4-beep': [['sine', 1340, 1340, .074, .095], ['triangle', 2680, 2560, .048, .02]],
  'rpg-fire': [['noise', 570, 4500, .34, .56], ['sine', 172, 43, .23, .22], ['sine', 520, 2290, .37, .082, .055, .05]],
  'grenade-throw': [['triangle', 540, 180, .19, .11], ['noise', 1800, 360, .28, .4, .015, .075]],
  'prop-morph': [['noise', 900, 4400, .27, .28], ['sine', 310, 1240, .24, .14], ['sine', 1830, 2620, .21, .074, .095]],
  whistle: [['sine', 1140, 1850, .27, .18, 0, .05], ['sine', 1850, 1200, .33, .14, .21, .035], ['noise', 2560, 1740, .41, .035]],
  'tag-hit': [['sine', 690, 1380, .13, .14], ['sine', 1530, 1530, .39, .11, .064], ['sine', 3055, 3030, .32, .045, .065]],
  'tag-miss': [['sawtooth', 149, 84, .17, .06], ['sine', 205, 116, .19, .135]],
  'round-win': [['triangle', 410, 820, .32, .14], ['sine', 1230, 1230, .59, .14, .095], ['sine', 1640, 1640, .78, .092, .15]],
  restore: [['noise', 440, 3900, .53, .28, 0, .2], ['sine', 490, 980, .42, .14], ['sine', 1960, 1962, .91, .085, .14], ['sine', 1470, 1470, .86, .11, .17]],
}

const sounds: Partial<Record<SoundId, Layer[]>> = {
  ui: effects['ui-click'],
  footstep: [['noise', 1090, 290, .107, .28], ['triangle', 131, 61, .103, .105]],
  jump: [['noise', 640, 2270, .18, .15], ['sine', 245, 527, .235, .12]],
  land: [['noise', 1440, 196, .195, .45], ['sine', 137, 46, .164, .19]],
  morph: effects['prop-morph'],
  tag: effects['tag-hit'],
  fuse: effects['c4-beep'],
  launch: effects['rpg-fire'],
  explosion: [
    ['noise', 5300, 310, .255, .73], ['sine', 176, 32, .49, .47],
    ['noise', 640, 88, .98, .94, .036, .028], ['triangle', 87, 25, .85, .28, .041],
    ['noise', 2280, 440, .31, .22, .19],
  ],
  'round-start': [['sine', 504, 1008, .18, .15], ['triangle', 1250, 1250, .42, .095, .112]],
  'round-end': effects['round-win'],
}

const recipes = { ...sounds, ...effects }
const MAX_LAYERS = 48

export class SoundEngine implements ISoundEngine {
  private context?: AudioContext
  private master?: GainNode
  private noise?: AudioBuffer
  private readonly active = new Set<AudioScheduledSourceNode>()
  private readonly position = new Vector3()
  private readonly forward = new Vector3()
  private readonly up = new Vector3()
  private volume = .7
  private muted = false
  private disposed = false

  constructor(_bus?: IEventBus) {
    // Core also calls unlock. It is safe to repeat, including after a mobile
    // interruption. Never construct an AudioContext from a pre-gesture play().
    if (typeof window === 'undefined') return
    window.addEventListener('pointerdown', this.onGesture, { passive: true })
    window.addEventListener('keydown', this.onGesture)
  }

  private readonly onGesture = () => {
    if (this.context?.state !== 'running') void this.unlock()
  }

  async unlock(): Promise<void> {
    if (this.disposed || typeof window === 'undefined') return
    try {
      if (!this.context || this.context.state === 'closed') {
        const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Audio) return
        const ctx = new Audio()
        try {
          const master = ctx.createGain()
          master.gain.value = this.muted ? 0 : this.volume
          master.connect(ctx.destination)
          this.context = ctx
          this.master = master
          this.noise = undefined
        } catch {
          await ctx.close()
          return
        }
      }
      if (this.context.state !== 'running') await this.context.resume()
    } catch {
      // Autoplay policies and privacy modes can deny Web Audio. A subsequent
      // gesture retries without interrupting the rest of the game.
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    this.syncGain()
  }

  setVolume(volume: number): void {
    this.volume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0
    this.syncGain()
  }

  private syncGain(): void {
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume
  }

  playCue(cue: SoundCue, at?: Vec3): void {
    this.play(cue, at)
  }

  play(id: SoundId | SoundCue, at?: Vec3): void {
    const ctx = this.context
    const master = this.master
    if (!ctx || !master || ctx.state !== 'running' || this.muted || this.volume === 0) return
    const layers = recipes[id]
    if (!layers || this.active.size + layers.length > MAX_LAYERS) return
    try {
      const out = at && typeof ctx.createPanner === 'function' ? this.panner(ctx, master, at) : master
      const now = ctx.currentTime
      let remaining = layers.length
      for (const [wave, from, to, duration, level, delay = 0, attack = .005] of layers) {
        const start = now + delay
        const end = start + duration
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0, start)
        gain.gain.linearRampToValueAtTime(level, start + attack)
        gain.gain.exponentialRampToValueAtTime(.0001, end)
        gain.connect(out)

        let source: AudioScheduledSourceNode
        let filter: BiquadFilterNode | undefined
        let frequency: AudioParam
        if (wave === 'noise') {
          const noise = ctx.createBufferSource()
          if (!this.noise) {
            this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
            const data = this.noise.getChannelData(0)
            for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
          }
          noise.buffer = this.noise
          source = noise
          filter = ctx.createBiquadFilter()
          filter.type = 'bandpass'
          filter.Q.value = .65
          frequency = filter.frequency
          filter.connect(gain)
        } else {
          const oscillator = ctx.createOscillator()
          oscillator.type = wave
          source = oscillator
          frequency = oscillator.frequency
        }
        frequency.setValueAtTime(from, start)
        frequency.exponentialRampToValueAtTime(to, end)
        source.connect(filter ?? gain)
        source.onended = () => {
          this.active.delete(source)
          source.disconnect()
          filter?.disconnect()
          gain.disconnect()
          if (--remaining === 0 && out !== master) out.disconnect()
        }
        source.start(start)
        source.stop(end + .005)
        this.active.add(source)
      }
    } catch {
      // Some embedded browsers expose a partial AudioContext implementation.
    }
  }

  private panner(ctx: AudioContext, master: GainNode, [x, y, z]: Vec3): PannerNode {
    const pan = ctx.createPanner()
    pan.panningModel = 'equalpower'
    pan.refDistance = 5
    pan.rolloffFactor = .84
    if (pan.positionX) {
      pan.positionX.value = x
      pan.positionY.value = y
      pan.positionZ.value = z
    } else pan.setPosition(x, y, z)
    pan.connect(master)
    return pan
  }

  updateListener(camera: PerspectiveCamera): void {
    const listener = this.context?.listener
    if (!listener || this.disposed) return
    camera.updateWorldMatrix(true, false)
    const p = this.position.setFromMatrixPosition(camera.matrixWorld)
    const f = this.forward.setFromMatrixColumn(camera.matrixWorld, 2).normalize().negate()
    const u = this.up.setFromMatrixColumn(camera.matrixWorld, 1).normalize()
    if (listener.positionX) {
      listener.positionX.value = p.x
      listener.positionY.value = p.y
      listener.positionZ.value = p.z
      listener.forwardX.value = f.x
      listener.forwardY.value = f.y
      listener.forwardZ.value = f.z
      listener.upX.value = u.x
      listener.upY.value = u.y
      listener.upZ.value = u.z
    } else {
      listener.setPosition?.(p.x, p.y, p.z)
      listener.setOrientation?.(f.x, f.y, f.z, u.x, u.y, u.z)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.onGesture)
      window.removeEventListener('keydown', this.onGesture)
    }
    for (const source of this.active) {
      try { source.stop() } catch { /* already ended */ }
      source.disconnect()
    }
    this.active.clear()
    this.master?.disconnect()
    try { void this.context?.close().catch(() => {}) } catch { /* already closed */ }
    this.context = undefined
    this.master = undefined
    this.noise = undefined
  }
}
