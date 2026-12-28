import { sanctuaryId } from '../core/Monuments'
import { Vector3, type PerspectiveCamera } from 'three'
import { BgmSynthesizer, type BgmZone } from './BgmSynthesizer'
import type { IEventBus, Unsubscribe } from '../types/events'
import type { GameModeId, ISoundEngine, SoundId } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import type { ChestRarity } from '../gameplay/LootChests'
import type { SoundCue, SportsSound } from './cues'

type Wave = OscillatorType | 'noise'
type Layer = [
  wave: Wave, fromHz: number, toHz: number, seconds: number,
  level: number, delay?: number, attack?: number,
]

// Oscillator sweeps and filtered air share the same envelope.
// Frequencies for noise drive its filter.
const effects = {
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
  'shotgun-blast': [
    ['noise', 5200, 360, .23, .8], ['sine', 180, 34, .42, .52], ['noise', 2500, 180, .31, .42, .025],
  ],
  'shotgun-pump': [['noise', 1700, 390, .16, .32, .32], ['triangle', 420, 940, .15, .12, .375]],
  'pellet-impact': [['noise', 3400, 850, .12, .2], ['triangle', 2100, 1600, .08, .1]],
  'pellet-impact-hider': [['sine', 720, 1440, .13, .16], ['triangle', 1800, 2600, .24, .1, .04]],
  'kite-score-tick': [['sine', 920, 1420, .09, .1], ['triangle', 2100, 2800, .12, .06, .025]],
  'teleport-whoosh': [['noise', 480, 2600, .34, .25], ['sine', 180, 740, .3, .13]],
  'cooldown-denied': [['sawtooth', 180, 120, .12, .07], ['triangle', 540, 350, .14, .08, .025]],
  'settlement-victory': [['triangle', 392, 784, .25, .14], ['sine', 988, 988, .58, .11, .16], ['sine', 1318, 1318, .82, .08, .28]],
  'mode-start': [['sine', 520, 1040, .2, .12], ['triangle', 780, 1560, .3, .08, .09]],
  'pickup-chime': [['sine', 760, 1220, .13, .1], ['triangle', 1520, 2120, .2, .07, .045]],
  // A short leather snap over a falling body tone. The softer hollow rebound
  // shares one noise buffer with the shoe scuff and the crowd washes.
  'ball-kick': [
    ['noise', 3800, 520, .095, .47, 0, .002], ['sine', 203, 52, .23, .39],
    ['triangle', 327, 101, .13, .092, .009], ['noise', 950, 1720, .18, .18, .023],
  ],
  'ball-bounce': [
    ['sine', 214, 86, .155, .29, 0, .002], ['noise', 1760, 410, .085, .31],
    ['triangle', 476, 245, .094, .063, .012],
  ],
  'goal-celebration': [
    ['sine', 1640, 1980, .16, .103], ['sine', 1860, 2210, .43, .12, .18, .028],
    ['triangle', 1870, 2219, .39, .042, .19, .043], ['noise', 3850, 2580, .45, .112, .09],
    ['noise', 350, 1250, .93, .48, .04, .23], ['noise', 1230, 630, .97, .39, .27, .16],
    ['noise', 2320, 710, .93, .25, .48, .12],
  ],
  'basket-swish': [
    ['noise', 5700, 1600, .21, .49, 0, .019], ['noise', 4100, 740, .27, .38, .052, .033],
    ['noise', 2080, 3900, .084, .16, .105], ['triangle', 1180, 730, .065, .046, .073],
    ['noise', 430, 1440, .87, .47, .13, .18], ['noise', 1870, 600, .91, .32, .34, .13],
  ],
} satisfies Partial<Record<SoundCue, Layer[]>>

const sounds: Record<SoundId, Layer[]> = {
  'web-shot': [['noise', 510, 4600, .16, .33], ['triangle', 560, 1580, .09, .06]],
  'web-hit': [['noise', 2900, 440, .21, .31], ['sine', 390, 116, .14, .1]],
  ui: effects['ui-click'],
  footstep: [['noise', 1090, 290, .107, .28], ['triangle', 131, 61, .103, .105]],
  jump: [['noise', 640, 2270, .18, .15], ['sine', 245, 527, .235, .12]],
  land: [['noise', 1440, 196, .195, .45], ['sine', 137, 46, .164, .19]],
  morph: effects['prop-morph'],
  tag: effects['tag-hit'],
  fuse: effects['c4-beep'],
  launch: effects['rpg-fire'],
  'footstep-stone': [['noise', 1640, 410, .105, .32], ['triangle', 144, 62, .09, .11]],
  'footstep-grass': [['noise', 920, 280, .12, .27], ['noise', 4200, 1200, .17, .13, .036], ['triangle', 112, 58, .11, .08]],
  'footstep-indoor': [['noise', 2060, 760, .09, .24], ['sine', 198, 94, .08, .093], ['noise', 1840, 510, .13, .081, .061]],
  'weapon-switch': [['sine', 420, 760, .09, .1], ['triangle', 900, 1220, .075, .07, .03]],
  'c4-tick': [['sine', 1340, 1220, .055, .08], ['triangle', 2680, 2450, .04, .018, .018]],
  'debris-shatter': [
    ['noise', 3400, 420, .24, .4], ['noise', 1500, 260, .32, .28, .04],
    ['triangle', 830, 420, .075, .092, .115], ['noise', 4900, 1200, .085, .18, .18],
    ['noise', 3800, 900, .093, .16, .32], ['triangle', 650, 310, .083, .06, .37],
  ],
  'tree-fall': [
    ['noise', 1900, 310, .138, .53], ['triangle', 325, 121, .15, .17, .018],
    ['noise', 2400, 280, .092, .35, .114], ['noise', 5000, 600, .78, .42, .09, .24],
    ['sine', 88, 31, .5, .42, .76], ['noise', 940, 118, .55, .44, .77],
  ],
  hitmarker: [['sine', 1850, 1650, .055, .17], ['triangle', 3100, 2820, .06, .12, .025]],
  'player-hurt': [['noise', 720, 190, .19, .3], ['sine', 124, 52, .22, .18]],
  'downed-alarm': [['sine', 660, 480, .27, .15], ['sine', 660, 480, .27, .15, .34]],
  'sos-call': [['triangle', 660, 1320, .2, .12], ['sine', 1320, 990, .32, .1, .17]],
  'revive-tick': [['sine', 620, 780, .08, .07]],
  'revive-done': [['triangle', 660, 1320, .24, .14], ['sine', 1320, 1760, .38, .1, .09]],
  'chat-bubble': [['sine', 820, 1340, .12, .12], ['triangle', 1750, 2130, .11, .08, .04]],
  'ghost-whoosh': [['noise', 680, 1800, .5, .2], ['sine', 245, 390, .48, .1]],
  'victory-fanfare': [
    ['triangle', 349, 349, .42, .15, 0, .022], ['triangle', 440, 440, .39, .14, .13, .021],
    ['triangle', 523, 523, .46, .16, .26, .022], ['triangle', 698, 698, .98, .17, .43, .034],
    ['sine', 349, 349, 1.1, .115, .43, .045], ['sine', 880, 880, .95, .093, .53],
    ['sine', 1046, 1046, 1.2, .072, .66], ['sine', 1397, 1397, 1.34, .07, .85],
  ],
  'door-open': [['noise', 980, 220, .25, .14], ['sine', 220, 400, .22, .08]],
  'chain-blast': [
    ['sine', 55, 24, .82, .52], ['noise', 4200, 240, .64, .68, .04], ['noise', 1900, 320, .3, .3, .2],
    ['sine', 114, 38, .58, .28, .153], ['noise', 740, 180, .8, .65, .162],
  ],
  explosion: [
    ['noise', 5300, 310, .255, .73], ['sine', 176, 32, .49, .47],
    ['noise', 640, 88, .98, .94, .036, .028], ['sine', 55, 24, .85, .43, .021],
    ['noise', 2280, 440, .31, .22, .19], ['noise', 4400, 980, .079, .21, .294],
    ['noise', 3900, 810, .121, .18, .387],
  ],
  'round-start': [['sine', 504, 1008, .18, .15], ['triangle', 1250, 1250, .42, .095, .112]],
  'round-end': effects['round-win'],
}

const recipes: Record<SoundId | SoundCue, Layer[]> = { ...sounds, ...effects }
const MAX_LAYERS = 48
const sparkle: Layer[] = [
  ['triangle', 660, 665, .15, .14], ['sine', 830, 836, .17, .13, .05],
  ['sine', 990, 996, .19, .12, .1], ['triangle', 1650, 1665, .32, .08, .15],
]
const lootSounds: Record<string, Layer[]> = {
  chest: sparkle,
  thunder: [...sparkle, ['noise', 610, 80, .44, .41], ['sine', 110, 46, .52, .33], ['triangle', 165, 69, .48, .16]],
  hood: [['noise', 3900, 440, .11, .46], ['sine', 215, 68, .25, .36], ['triangle', 1460, 1450, .32, .14, .08]],
  backward: [['noise', 4600, 290, .18, .72], ['sine', 174, 42, .25, .36], ['sine', 2260, 470, .27, .14, .065]],
  toss: [['noise', 420, 2400, .2, .31], ['triangle', 220, 870, .18, .18], ['sine', 580, 180, .13, .12, .09]],
  splat: [
    ['noise', 2100, 180, .24, .55], ['sawtooth', 210, 74, .29, .085, .055],
    ['sine', 233, 640, .1, .18, .16], ['sine', 140, 420, .14, .2, .26], ['triangle', 310, 96, .24, .17, .36],
  ],
}

export class SoundEngine implements ISoundEngine, SportsSound {
  private context?: AudioContext
  private master?: GainNode
  private compressor?: DynamicsCompressorNode
  private jet?: { gain: GainNode; filter: BiquadFilterNode; source: AudioBufferSourceNode }
  private noise?: AudioBuffer
  private zakou?: Promise<AudioBuffer | undefined>
  private readonly shouts = new Set<AudioScheduledSourceNode>()
  private atStatue = false
  private readonly active = new Set<AudioScheduledSourceNode>()
  private readonly position = new Vector3()
  private readonly forward = new Vector3()
  private readonly up = new Vector3()
  private volume = 1
  private bgmVolume = .35
  private sfxVolume = 1
  private readonly listeners: Unsubscribe[] = []
  private readonly bgm = new BgmSynthesizer()
  private unlocking?: Promise<void>
  private muted = false
  private disposed = false

  constructor(bus?: IEventBus) {
    if (bus) this.listeners.push(
      bus.on('audio:bgm-zone', zone => this.setBgmZone(zone)),
      bus.on('audio:bgm-volume', value => this.setBgmVolume(value)),
      bus.on('audio:sfx-volume', value => this.setSfxVolume(value)),
      bus.on('ui:settings', patch => {
        if (patch.bgmVolume !== undefined) this.setBgmVolume(patch.bgmVolume)
        if (patch.sfxVolume !== undefined) this.setSfxVolume(patch.sfxVolume)
      }),
    )
    // Core also calls unlock. It is safe to repeat, including after a mobile
    // interruption. Never construct an AudioContext from a pre-gesture play().
    if (typeof window === 'undefined') return
    window.addEventListener('pointerdown', this.onGesture, { passive: true })
    window.addEventListener('keydown', this.onGesture)
  }

  private readonly onGesture = () => {
    if (this.context?.state !== 'running') void this.unlock()
  }

  unlock(): Promise<void> {
    return this.unlocking ??= this.openAudio().finally(() => { this.unlocking = undefined })
  }

  private async openAudio(): Promise<void> {
    if (this.disposed || typeof window === 'undefined') return
    try {
      if (!this.context || this.context.state === 'closed') {
        const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Audio) return
        const ctx = new Audio()
        try {
          const master = ctx.createGain()
          master.gain.value = this.muted ? 0 : this.volume * this.sfxVolume
          // Keep simultaneous crate detonations from clipping on mobile.
          const limiter = ctx.createDynamicsCompressor?.()
          if (limiter) {
            limiter.threshold.value = -8
            limiter.knee.value = 7
            limiter.ratio.value = 8
            limiter.attack.value = .003
            limiter.release.value = .17
            master.connect(limiter)
            limiter.connect(ctx.destination)
          } else master.connect(ctx.destination)
          this.compressor = limiter
          this.context = ctx
          this.master = master
          this.noise = undefined
          // BGM shares this destination context once it is unlocked through
          // the same user gesture. The synthesizer remains headless-safe.
          this.bgm.attach(ctx)
          this.syncGain()
          // Share the in-flight decode as well as its result without delaying unlock.
          if (typeof fetch === 'function' && typeof ctx.decodeAudioData === 'function')
            this.zakou = this.loadZakou(ctx)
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

  setSfxVolume(volume: number): void {
    this.sfxVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0
    this.syncGain()
  }

  setBgmVolume(volume: number): void {
    this.bgmVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0
    this.bgm.setBgmVolume(this.bgmVolume * this.volume)
  }

  setBgmZone(zone: BgmZone): void {
    this.bgm.setBgmZone(zone)
  }

  setMode(mode: GameModeId, intense = false): void { this.bgm.setMode(mode === 'bike-race' ? 'free-roam' : mode, intense) }

  playShotgunBlast(at?: Vec3): void { this.playCue('shotgun-blast', at) }
  playShotgunPump(at?: Vec3): void { this.playCue('shotgun-pump', at) }
  playPelletImpact(hitHider = false, at?: Vec3): void {
    this.playCue(hitHider ? 'pellet-impact-hider' : 'pellet-impact', at)
  }
  playKiteScoreTick(combo = 1, at?: Vec3): void {
    this.playCue('kite-score-tick', at)
    if (combo >= 5) this.playCue('tag-hit', at)
  }
  playTeleportWhoosh(at?: Vec3): void { this.playCue('teleport-whoosh', at) }
  playCooldownDenied(at?: Vec3): void { this.playCue('cooldown-denied', at) }
  playSettlementFanfare(win: boolean, at?: Vec3): void {
    this.playCue(win ? 'settlement-victory' : 'tag-miss', at)
  }
  playModeStart(mode: GameModeId, at?: Vec3): void {
    this.setMode(mode)
    this.playCue('mode-start', at)
  }
  playPickupChime(_kind: string, at?: Vec3): void { this.playCue('pickup-chime', at) }
  playBallKick(at?: Vec3): void { this.playCue('ball-kick', at) }
  playBallBounce(intensity: number, at?: Vec3): void {
    if (Number.isFinite(intensity) && intensity > 0) this.play('ball-bounce', at, Math.min(1, intensity))
  }
  playGoalCelebration(at?: Vec3): void { this.playCue('goal-celebration', at) }
  playBasketSwish(at?: Vec3): void { this.playCue('basket-swish', at) }

  private inQuietZone(at?: Vec3) {
    return Math.hypot(this.position.x, this.position.z) <= 55 || (!!at && Math.hypot(at[0], at[2]) <= 55)
  }

  private lootSound(layers: Layer[], at?: Vec3) {
    if (this.inQuietZone(at)) return
    this.playLayers(layers, at)
  }

  playBikeBell(at?: Vec3) {
    this.lootSound([
      ['sine', 1556, 1540, .42, .16], ['sine', 3910, 3890, .21, .06],
      ['sine', 1860, 1852, .55, .14, .14], ['sine', 4580, 4570, .23, .048, .14],
    ], at)
  }

  playBikeJump(at?: Vec3) {
    this.lootSound([['noise', 520, 4200, .32, .14], ['triangle', 210, 740, .21, .06]], at)
  }

  playBikeCrash(at?: Vec3) {
    this.lootSound([['noise', 3200, 760, .065, .18], ['triangle', 235, 83, .11, .23]], at)
  }

  playChestOpen(rarity: ChestRarity, at?: Vec3) {
    this.lootSound(rarity === 'mj-thunder' ? lootSounds.thunder : lootSounds.chest, at)
  }
  playHoodEquip(at?: Vec3) { this.lootSound(lootSounds.hood, at) }
  playBackwardGun(at?: Vec3) { this.lootSound(lootSounds.backward, at) }
  playVinegarFishThrow(at?: Vec3) { this.lootSound(lootSounds.toss, at) }
  playVinegarFishSplat(at?: Vec3) { this.lootSound(lootSounds.splat, at) }
  private async loadZakou(ctx: AudioContext): Promise<AudioBuffer | undefined> {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}assets/audio/zakou-shout.mp3`)
      if (!response.ok || this.disposed) return
      return await ctx.decodeAudioData(await response.arrayBuffer())
    } catch {
      // Offline or unsupported MP3 decoder. Keep the procedural chirp available.
      return undefined
    }
  }

  async playZakouShout(at?: Vec3): Promise<void> {
    const ctx = this.context
    const master = this.master
    const blocked = () => this.atStatue || (at && sanctuaryId(at) === 'dongfanghong_mao_statue')
    if (!ctx || !master || this.muted || !this.volume || !this.sfxVolume || blocked()) return
    const recording = this.zakou
    if (this.unlocking) await this.unlocking
    let buffer: AudioBuffer | undefined
    if (recording) {
      // A slow request must not produce a second, late shout after the chirp.
      let timer: number | undefined
      buffer = await Promise.race([recording, new Promise<undefined>(resolve => {
        timer = setTimeout(resolve, 600)
      })])
      clearTimeout(timer)
    }
    // Loading can finish after movement, a mute or a context change.
    if (ctx !== this.context || ctx.state !== 'running' || this.muted || !this.volume || !this.sfxVolume
      || blocked() || this.active.size >= MAX_LAYERS) return
    if (buffer) {
      try {
        const source = ctx.createBufferSource()
        source.buffer = buffer
        const out = at && typeof ctx.createPanner === 'function' ? this.panner(ctx, master, at) : master
        source.connect(out)
        source.onended = () => {
          this.active.delete(source)
          this.shouts.delete(source)
          source.disconnect()
          if (out !== master) out.disconnect()
        }
        source.start()
        this.active.add(source)
        this.shouts.add(source)
        return
      } catch { /* Partial Web Audio support. Try the chirp below. */ }
    }
    this.playLayers([
      ['triangle', 520, 880, .12, .16], ['triangle', 760, 460, .16, .14, .11],
      ['noise', 1800, 700, .09, .08, .06],
    ], at, 1, false, true)
  }

  update(dt = 0): void { this.bgm.update(dt) }

  private syncGain(): void {
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume * this.sfxVolume
    this.bgm.setBgmVolume(this.bgmVolume * this.volume)
    this.bgm.setMuted(this.muted)
  }

  jetSound(on: boolean) {
    const ctx = this.context
    if (!ctx || !this.master || on === !!this.jet) return
    if (this.jet) {
      const { source, filter, gain } = this.jet
      gain.gain.setTargetAtTime(0, ctx.currentTime, .045)
      source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect() }
      source.stop(ctx.currentTime + .25)
      this.jet = undefined
    } else if (on && ctx.state === 'running' && !this.muted) {
      this.play('launch', undefined, .24)
      if (!this.noise) return
      const source = ctx.createBufferSource(), gain = ctx.createGain(), filter = ctx.createBiquadFilter()
      source.buffer = this.noise
      source.loop = true
      filter.type = 'lowpass'
      filter.frequency.value = 680
      gain.gain.value = 0
      gain.gain.setTargetAtTime(.32, ctx.currentTime, .06)
      source.connect(filter).connect(gain).connect(this.master)
      source.start()
      this.jet = { source, filter, gain }
    }
  }

  playCue(cue: SoundCue, at?: Vec3): void {
    this.play(cue, at)
  }

  play(id: SoundId | SoundCue, at?: Vec3, intensity = 1): void {
    this.playLayers(recipes[id], at, intensity, id.startsWith('footstep'))
  }

  private playLayers(layers: Layer[], at?: Vec3, intensity = 1, step = false, shout = false): void {
    const ctx = this.context
    const master = this.master
    if (!ctx || !master || ctx.state !== 'running' || this.muted || !this.volume || !this.sfxVolume) return
    // Keep enough headroom for short footsteps and UI feedback during a chain.
    if (!layers || this.active.size + layers.length > MAX_LAYERS - (layers.length > 4 ? 5 : 0)) return
    try {
      const out = at && typeof ctx.createPanner === 'function' ? this.panner(ctx, master, at) : master
      const now = ctx.currentTime
      const pitch = step ? .93 + Math.random() * .14 : 1
      const gainVariation = step ? .91 + Math.random() * .18 : intensity
      let remaining = layers.length
      for (const [wave, from, to, duration, level, delay = 0, attack = .005] of layers) {
        const start = now + delay
        const end = start + duration
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0, start)
        gain.gain.linearRampToValueAtTime(level * gainVariation, start + attack)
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
        frequency.setValueAtTime(from * pitch, start)
        frequency.exponentialRampToValueAtTime(to * pitch, end)
        source.connect(filter ?? gain)
        source.onended = () => {
          this.active.delete(source)
          if (shout) this.shouts.delete(source)
          source.disconnect()
          filter?.disconnect()
          gain.disconnect()
          if (--remaining === 0 && out !== master) out.disconnect()
        }
        if (step && wave === 'noise') (source as AudioBufferSourceNode).start(start, Math.random() * .6)
        else source.start(start)
        if (shout) this.shouts.add(source)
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

  updateListener(camera: PerspectiveCamera, player?: Vec3): void {
    const listener = this.context?.listener
    if (!listener || this.disposed) return
    camera.updateWorldMatrix(true, false)
    const p = this.position.setFromMatrixPosition(camera.matrixWorld)
    // The third-person camera can cross the sanctuary boundary independently.
    this.atStatue = sanctuaryId(player ?? [p.x, p.y, p.z]) === 'dongfanghong_mao_statue'
    if (this.shouts.size && this.atStatue) {
      for (const source of this.shouts) source.stop()
      this.shouts.clear()
    }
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
    for (const off of this.listeners) off()
    this.listeners.length = 0
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.onGesture)
      window.removeEventListener('keydown', this.onGesture)
    }
    for (const source of this.active) {
      try { source.stop() } catch { /* already ended */ }
      source.disconnect()
    }
    this.jetSound(false)
    this.active.clear()
    this.shouts.clear()
    this.zakou = undefined
    this.bgm.dispose()
    this.master?.disconnect()
    this.compressor?.disconnect()
    try { void this.context?.close().catch(() => {}) } catch { /* already closed */ }
    this.context = undefined
    this.master = undefined
    this.compressor = undefined
    this.noise = undefined
  }
}
