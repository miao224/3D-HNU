import type { ISoundEngine } from '../types/gameplay'

export type BgmZone = Parameters<NonNullable<ISoundEngine['setBgmZone']>>[0]
export type BgmMode = 'free-roam' | 'demolition' | 'hide-and-seek'
type Voice = { osc: OscillatorNode; envelope: GainNode }

// An original eight-bar electric piano progression in F. Keep the bass out
// of the melody's register and move the upper voices by small intervals.
// Fmaj9, Dm9, Bbmaj9, C6sus4, Am7, Dm9, Gm9, C6/9.
const harmony = [
  [41, 57, 60, 64, 67], [38, 53, 57, 60, 64], [34, 53, 57, 60, 62], [36, 53, 55, 57, 60],
  [45, 55, 60, 64, 69], [38, 53, 57, 60, 64], [43, 53, 57, 58, 62], [36, 52, 55, 57, 62],
]
// Resting eighths leave space for the campus soundscape. All bell pitches
// belong to the F major pentatonic scale.
const chimes = [
  [0, 0, 72, 0, 74, 0, 69, 0], [0, 0, 0, 65, 67, 0, 0, 0],
  [0, 69, 0, 72, 0, 74, 0, 0], [0, 0, 72, 0, 67, 0, 0, 0],
  [0, 0, 0, 69, 72, 0, 79, 0], [77, 0, 0, 74, 0, 0, 69, 0],
  [0, 0, 67, 0, 65, 0, 0, 69], [0, 67, 0, 0, 72, 0, 0, 0],
]
const modeLead: Record<BgmMode, number[]> = {
  'free-roam': [72, 74, 69, 76, 74, 72, 69, 67],
  demolition: [76, 79, 84, 81, 79, 83, 86, 84],
  'hide-and-seek': [84, 81, 79, 86, 83, 79, 88, 86],
}
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const clamp = (v: number) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0

function fade(param: AudioParam, value: number, now: number, duration: number): void {
  // Do not jump to the end of a previous ramp when the listener walks back
  // through a doorway halfway through the transition.
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now)
  else {
    param.cancelScheduledValues?.(now)
    param.setValueAtTime(param.value, now)
  }
  if (duration) param.linearRampToValueAtTime(value, now + duration)
  else param.setValueAtTime(value, now)
}

/** Music has its own output bus, sharing only the Web Audio clock with SFX.
 * Schedule a short look-ahead from the game loop, never a second game timer. */
export class BgmSynthesizer {
  private context?: AudioContext
  private output?: GainNode
  private filter?: BiquadFilterNode
  private volume = .35
  private zone: BgmZone = 'campus'
  private muted = false
  private mode: BgmMode = 'free-roam'
  private intense = false
  private ownsContext = false
  private readonly voices = new Set<Voice>()
  private tick = 0
  private next = 0
  private disposed = false

  constructor(context?: AudioContext) {
    if (context) this.attach(context)
  }

  attach(ctx: AudioContext, destination: AudioNode = ctx.destination): void {
    if (this.disposed || this.context === ctx) return
    this.release()
    this.context = ctx
    try {
      const output = this.output = ctx.createGain()
      output.gain.value = 0
      output.connect(destination)
      const filter = this.filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 2900
      filter.Q.value = .46
      filter.connect(output)
      this.sync()
    } catch { this.release() }
  }

  async unlock(): Promise<void> {
    if (this.disposed || typeof window === 'undefined') return
    try {
      if (!this.context || this.context.state === 'closed') {
        const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Audio) return
        const ctx = new Audio()
        this.attach(ctx)
        if (this.context !== ctx) { await ctx.close(); return }
        this.ownsContext = true
      }
      if (this.context.state !== 'running') await this.context.resume()
    } catch { /* Audio is optional on restricted browsers. */ }
  }

  setMuted(muted: boolean): void {
    if (muted === this.muted) return
    this.muted = muted
    this.sync()
  }

  setBgmVolume(v: number): void {
    if (clamp(v) === this.volume) return
    this.volume = clamp(v)
    if (this.zone !== 'quiet-dongfanghong') this.sync()
  }

  setBgmZone(zone: BgmZone): void {
    if (this.zone === zone) return
    const wasGhost = this.zone === 'ghost'
    this.zone = zone
    if (wasGhost !== (zone === 'ghost')) {
      this.tick -= this.tick % 8
      this.next = 0
    }
    this.sync()
  }

  setMode(mode: BgmMode, intense = false): void {
    if (mode === this.mode && intense === this.intense) return
    this.mode = mode
    this.intense = !!intense
    this.tick = 0
    this.next = 0
    this.sync()
  }

  private sync(): void {
    if (!this.output || !this.filter || !this.context) return
    const now = this.context.currentTime
    const quiet = this.zone === 'quiet-dongfanghong'
    const cutoff = this.zone === 'interior' ? 1280 : this.zone === 'ghost' ? 1020 : 2900
    const level = this.muted || quiet ? 0 : this.volume
    // A teleport can enter the square mid-note. Silence scheduled tails too.
    fade(this.output.gain, level, now, this.muted || quiet ? 0 : .62)
    fade(this.filter.frequency, cutoff, now, .62)
  }

  private note(at: number, pitch: number, level: number, length: number, attack: number,
    wave: 'sine' | 'triangle' = 'sine', detune = 1): void {
    const ctx = this.context!
    const osc = ctx.createOscillator()
    const envelope = ctx.createGain()
    const voice = { osc, envelope }
    osc.type = wave
    osc.frequency.setValueAtTime(hz(pitch) * detune, at)
    envelope.gain.setValueAtTime(0, at)
    envelope.gain.linearRampToValueAtTime(level, at + attack)
    envelope.gain.exponentialRampToValueAtTime(.00008, at + length)
    osc.connect(envelope)
    envelope.connect(this.filter!)
    this.voices.add(voice)
    osc.onended = () => {
      this.voices.delete(voice)
      osc.disconnect()
      envelope.disconnect()
    }
    osc.start(at)
    osc.stop(at + length + .01)
  }

  private phrase(time: number, step: number): void {
    const bar = Math.floor(this.tick / 8) % harmony.length
    const eighth = this.tick % 8
    const chord = harmony[bar]
    if (this.zone === 'ghost') {
      if (eighth === 0) {
        // Overlap slowly beating partials between bars for a floating pad.
        for (const pitch of chord.slice(1)) {
          this.note(time, pitch, .043, step * 14, step * 2.4)
          this.note(time, pitch + 12, .017, step * 12, step * 2.9, 'sine', 1.003)
        }
      }
      return
    }
    const action = this.zone === 'action' || this.mode === 'demolition'
    if (eighth === 0 || eighth === 5) {
      const accent = eighth === 0
      if (accent) this.note(time, chord[0], .096, step * 8, .045)
      for (let i = 1; i < chord.length; i++) {
        const at = time + .013 * (accent ? i : chord.length - i)
        const amplitude = (accent ? .069 : .033) * (1 - i * .065)
        this.note(at, chord[i], amplitude, step * (accent ? 8 : 4), .026, 'triangle')
        this.note(at, chord[i] + 12, amplitude * .21, .67, .016, 'sine', .999)
      }
    }
    const bell = chimes[bar][eighth]
    if (bell) {
      this.note(time, bell + 12, .041, 1.48, .016)
      this.note(time, bell + 24, .009, .71, .01, 'sine', 1.004)
      if (this.zone !== 'interior') this.note(time + step * .74, bell + 12, .0085, 1.05, .03)
    }
    if (this.mode !== 'free-roam' && (eighth % (this.intense ? 1 : 2) === 0)) {
      const lead = modeLead[this.mode][(bar + eighth) % modeLead[this.mode].length]
      this.note(time + (this.mode === 'hide-and-seek' ? step * .12 : 0), lead,
        this.mode === 'demolition' ? .055 : .042, step * 1.25, .012, 'triangle')
    }
    if (action && !(eighth % 2)) {
      this.note(time, chord[0] + (eighth === 6 ? 12 : 0), .092, .33, .012)
      this.note(time + step * .57, chord[2], .026, .19, .012, 'triangle')
    }
  }

  update(_dt = 0): void {
    const ctx = this.context
    if (!ctx || ctx.state !== 'running' || !this.filter || this.muted || !this.volume || this.zone === 'quiet-dongfanghong') return
    const now = ctx.currentTime
    if (this.next < now) {
      // Never replay a hidden tab's missed beats in one frame.
      this.next = now + .015
      this.tick -= this.tick % 8
    }
    const bpm = this.mode === 'demolition' || this.zone === 'action' ? 112
      : this.mode === 'hide-and-seek' ? (this.intense ? 122 : 104)
        : this.zone === 'ghost' ? 64 : 82
    const step = 30 / bpm
    try {
      while (this.next < now + .14) {
        this.phrase(this.next, step)
        this.tick = (this.tick + 1) % (harmony.length * 8)
        this.next += step
      }
    } catch { this.release() }
  }

  private release(): void {
    for (const { osc, envelope } of this.voices) {
      osc.onended = null
      try { osc.stop() } catch { /* Already ended. */ }
      osc.disconnect()
      envelope.disconnect()
    }
    this.voices.clear()
    this.filter?.disconnect()
    this.output?.disconnect()
    if (this.ownsContext && this.context) void this.context.close().catch(() => {})
    this.ownsContext = false
    this.context = this.output = this.filter = undefined
    this.tick = this.next = 0
  }

  dispose(): void {
    this.disposed = true
    this.release()
  }
}
