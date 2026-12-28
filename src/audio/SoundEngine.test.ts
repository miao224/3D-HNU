import { PerspectiveCamera } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { SoundId } from '../types/gameplay'
import { BgmSynthesizer, createSoundEngine, SoundEngine } from './index'
import { playCue } from './cues'
import type { SoundCue } from './cues'

const sounds: SoundId[] = [
  'ui', 'footstep', 'jump', 'land', 'morph', 'tag', 'fuse', 'launch', 'explosion', 'round-start', 'round-end',
  'footstep-stone', 'footstep-grass', 'footstep-indoor', 'weapon-switch', 'c4-tick', 'debris-shatter',
  'tree-fall', 'hitmarker', 'player-hurt', 'downed-alarm', 'sos-call', 'revive-tick', 'revive-done',
  'chat-bubble', 'ghost-whoosh', 'victory-fanfare', 'door-open', 'chain-blast',
]
const cues: SoundCue[] = [
  'ui-click', 'c4-place', 'c4-beep', 'rpg-fire', 'grenade-throw', 'prop-morph', 'whistle',
  'tag-hit', 'tag-miss', 'round-win', 'restore',
  'ball-kick', 'ball-bounce', 'goal-celebration', 'basket-swish',
]

const parameter = () => ({
  value: 0,
  cancelScheduledValues: vi.fn(),
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
})

function audioWindow() {
  const nodes = { connect: vi.fn(), disconnect: vi.fn() }
  const sources: ReturnType<typeof source>[] = []
  function source() {
    return {
      connect: vi.fn(), disconnect: vi.fn(), buffer: null as AudioBuffer | null,
      frequency: parameter(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null,
    }
  }
  const output = () => {
    const node = source()
    sources.push(node)
    return node
  }
  const context = {
    currentTime: 12, state: 'suspended', sampleRate: 8000,
    createGain: vi.fn(() => ({ ...nodes, gain: parameter() })),
    createOscillator: vi.fn(output),
    createBufferSource: vi.fn(output),
    createBiquadFilter: vi.fn(() => ({ ...nodes, frequency: parameter(), Q: parameter() })),
    createBuffer: vi.fn(() => ({ getChannelData: () => new Float32Array(8000) })),
    createPanner: vi.fn(() => ({ ...nodes, positionX: parameter(), positionY: parameter(), positionZ: parameter() })),
    close: vi.fn(async () => { context.state = 'closed' }),
    resume: vi.fn(async () => { context.state = 'running' }),
    listener: {
      positionX: parameter(), positionY: parameter(), positionZ: parameter(),
      forwardX: parameter(), forwardY: parameter(), forwardZ: parameter(),
      upX: parameter(), upY: parameter(), upZ: parameter(),
    },
  }
  const browser = Object.assign(new EventTarget(), { AudioContext: vi.fn(function Audio() { return context }) })
  vi.stubGlobal('window', browser)
  return { browser, context, sources }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('鏉傚彛 recording', () => {
  it.each(['/', '/3D-HNU/'])('loads once under %s and shares the SFX gain and respects the statue sanctuary', async base => {
    const { context, sources } = audioWindow()
    const bytes = new ArrayBuffer(12)
    const clip = { duration: 1.41 }
    const decodeAudioData = vi.fn().mockResolvedValue(clip)
    Object.assign(context, { decodeAudioData })
    const request = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => bytes })
    vi.stubGlobal('fetch', request)
    vi.stubEnv('BASE_URL', base)
    const sound = new SoundEngine()
    expect(request).not.toHaveBeenCalled()
    await sound.unlock()
    expect(request).toHaveBeenCalledExactlyOnceWith(base + 'assets/audio/zakou-shout.mp3')
    const camera = new PerspectiveCamera()
    camera.position.set(146, 1, -50)
    sound.updateListener(camera)
    sound.setVolume(.5)
    sound.setSfxVolume(.25)
    const master = context.createGain.mock.results[0].value
    expect(master.gain.value).toBe(.125)
    await sound.playZakouShout()
    await sound.unlock()
    await sound.playZakouShout([146, 0, -50])
    expect(request).toHaveBeenCalledOnce()
    expect(decodeAudioData).toHaveBeenCalledExactlyOnceWith(bytes)
    expect(sources).toHaveLength(2)
    for (const source of sources) {
      expect(source.buffer).toBe(clip)
      expect(source.start).toHaveBeenCalledOnce()
    }
    expect(sources[0].connect).toHaveBeenCalledExactlyOnceWith(master)
    const pan = context.createPanner.mock.results[0].value
    expect(sources[1].connect).toHaveBeenCalledExactlyOnceWith(pan)
    expect(pan.connect).toHaveBeenCalledWith(master)
    sources[0].onended?.()
    expect(sources[0].disconnect).toHaveBeenCalledOnce()
    sound.setMuted(true)
    await sound.playZakouShout()
    sound.setMuted(false)
    await sound.playZakouShout([16, 0, 0])
    camera.position.set(0, 1, 16)
    sound.updateListener(camera)
    expect(sources[1].stop).toHaveBeenCalledOnce()
    await sound.playZakouShout([146, 0, -50])
    expect(sources).toHaveLength(2)
    sound.dispose()
    expect(sources[0].stop).not.toHaveBeenCalled()
  })

  it.each(['free-roam', 'demolition', 'hide-and-seek', 'bike-race'] as const)(
    'plays the first delayed recording at SFX volume over silent square music in %s', async mode => {
      const { context, sources } = audioWindow()
      const clip = { duration: 1.41 }
      let resolve!: (clip: object) => void
      const promise = new Promise<object>(done => { resolve = done })
      Object.assign(context, { decodeAudioData: () => promise })
      vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }))
      const sound = new SoundEngine()
      void sound.unlock()
      sound.setMode(mode)
      sound.setBgmZone('quiet-dongfanghong')
      const camera = new PerspectiveCamera()
      sound.updateListener(camera, [25, 0, 0])
      sound.setVolume(.8)
      sound.setSfxVolume(.5)
      const first = sound.playZakouShout()
      expect(sources).toHaveLength(0)
      resolve(clip)
      await first
      const [master, music] = context.createGain.mock.results.map(result => result.value)
      expect(music.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 12)
      expect(master.gain.value).toBe(.4)
      expect(sources[0].buffer).toBe(clip)
      expect(sources[0].connect).toHaveBeenCalledWith(master)
      expect(sources[0].start).toHaveBeenCalledOnce()
      sound.updateListener(camera, [50, 0, 0])
      expect(sources[0].stop).not.toHaveBeenCalled()
      sound.setSfxVolume(0)
      await sound.playZakouShout()
      sound.setSfxVolume(1)
      sound.setVolume(0)
      await sound.playZakouShout()
      expect(sources).toHaveLength(1)
      sound.dispose()
    })

  it('chirps once at 600ms even in the square and ignores a late decode', async () => {
    vi.useFakeTimers()
    const { context, sources } = audioWindow()
    let resolve!: (clip: object) => void
    const promise = new Promise<object>(done => { resolve = done })
    Object.assign(context, { decodeAudioData: () => promise })
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }))
    const sound = new SoundEngine()
    await sound.unlock()
    sound.updateListener(new PerspectiveCamera(), [25, 0, 0])
    const first = sound.playZakouShout()
    await vi.advanceTimersByTimeAsync(599)
    expect(sources).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    await first
    resolve({ duration: 1.41 })
    await vi.advanceTimersByTimeAsync(100)
    expect(context.createOscillator).toHaveBeenCalledTimes(2)
    expect(sources).toHaveLength(3)
    sound.dispose()
  })

  it.each(['offline', 'missing', 'decode'])('uses the chirp on %s failure without a rejected playback promise', async failure => {
    const { context, sources } = audioWindow()
    const decodeAudioData = vi.fn().mockRejectedValue(new Error('unsupported codec'))
    Object.assign(context, { decodeAudioData })
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (failure === 'offline') throw new Error('offline')
      return { ok: failure !== 'missing', arrayBuffer: async () => new ArrayBuffer(0) }
    }))
    const sound = new SoundEngine()
    await sound.unlock()
    const camera = new PerspectiveCamera()
    camera.position.set(146, 1, -50)
    sound.updateListener(camera)
    await expect(sound.playZakouShout()).resolves.toBeUndefined()
    expect(decodeAudioData).toHaveBeenCalledTimes(failure === 'decode' ? 1 : 0)
    expect(context.createOscillator).toHaveBeenCalledTimes(2)
    expect(sources).toHaveLength(3)
    sound.dispose()
  })
})

describe('Procedural sound engine', () => {
  it('is safe before audio exists, while muted and after disposal in Node', async () => {
    const sound = createSoundEngine(new EventBus())
    await sound.unlock()
    sound.setVolume(Number.NaN)
    sound.setMuted(true)
    for (const id of sounds) sound.play(id, [0, 0, 0])
    sound.setMuted(false)
    sound.setVolume(.54)
    for (const id of cues) playCue(sound, id)
    sound.updateListener(new PerspectiveCamera())
    sound.dispose()
    sound.dispose()
    await sound.unlock()
    sound.play('launch')
  })

  it.each(['pointerdown', 'keydown'])('waits for %s, resumes once, and applies linear volume without double attenuation', async event => {
    const { browser, context, sources } = audioWindow()
    const sound = new SoundEngine()
    sound.setVolume(2)
    sound.play('jump')
    expect(browser.AudioContext).not.toHaveBeenCalled()
    browser.dispatchEvent(new Event(event))
    await sound.unlock()
    expect(browser.AudioContext).toHaveBeenCalledOnce()
    expect(context.resume).toHaveBeenCalledOnce()
    const master = context.createGain.mock.results[0].value.gain
    expect(master.value).toBe(1)
    sound.setMuted(true)
    sound.setVolume(.4)
    sound.play('footstep')
    expect(master.value).toBe(0)
    expect(sources).toHaveLength(0)
    sound.setMuted(false)
    expect(master.value).toBe(.4)
    sound.play('ui')
    expect(sources.length).toBeGreaterThan(0)
    const before = sources.length
    sound.setVolume(-.1)
    expect(master.value).toBe(0)
    sound.play('land')
    expect(sources).toHaveLength(before)
    sound.dispose()
    expect(sources.every(src => src.stop.mock.calls.length === 2)).toBe(true)
    browser.dispatchEvent(new Event(event))
    expect(context.close).toHaveBeenCalledOnce()
    expect(browser.AudioContext).toHaveBeenCalledOnce()
  })

  it('synthesizes every sound and variant with finite envelopes, shared noise and world-space panning', async () => {
    const { context, sources } = audioWindow()
    const sound = createSoundEngine(new EventBus())
    await sound.unlock()
    for (const id of [...sounds, ...cues]) {
      const start = sources.length
      if (cues.includes(id as SoundCue)) playCue(sound, id as SoundCue, [5, 6, 7])
      else sound.play(id as SoundId, [5, 6, 7])
      expect(sources.length).toBeGreaterThan(start)
      for (const node of sources.slice(start)) {
        expect(node.stop.mock.calls[0][0]).toBeGreaterThan(node.start.mock.calls[0][0])
        node.onended?.()
      }
    }
    expect(context.createBuffer).toHaveBeenCalledOnce()
    expect(context.createBufferSource).toHaveBeenCalled()
    expect(context.createPanner.mock.results[0].value.positionZ.value).toBe(7)
    const camera = new PerspectiveCamera()
    camera.position.set(7, 9, 1)
    camera.lookAt(8, 9, 1)
    sound.updateListener(camera)
    expect(context.listener.positionY.value).toBe(9)
    expect(context.listener.forwardX.value).toBeCloseTo(1)
    expect(context.listener.upY.value).toBeCloseTo(1)
    sound.dispose()
    expect(sources.every(src => src.stop.mock.calls.length === 1)).toBe(true)
  })

  it('bounds simultaneous voices and recovers after a blocked gesture', async () => {
    const { context, sources } = audioWindow()
    const sound = new SoundEngine()
    context.resume.mockRejectedValueOnce(new Error('gesture required'))
    await expect(sound.unlock()).resolves.toBeUndefined()
    sound.play('explosion')
    expect(sources).toHaveLength(0)
    await sound.unlock()
    for (let i = 0; i < 64; i++) sound.play('explosion')
    expect(sources.length).toBeGreaterThan(0)
    expect(sources.length).toBeLessThanOrEqual(48)
    sound.dispose()
  })

  it('does not recurse through core audio:play and removes gesture listeners on disposal', async () => {
    const { context, browser } = audioWindow()
    const bus = new EventBus()
    const engine = createSoundEngine(bus)
    const bridge = vi.fn(({ id }: { id: SoundId }) => engine.play(id))
    bus.on('audio:play', bridge)
    await engine.unlock()
    bus.emit('audio:play', { id: 'ui' })
    expect(bridge).toHaveBeenCalledOnce()
    expect(context.createOscillator).toHaveBeenCalled()
    engine.dispose()
    const other = createSoundEngine(bus)
    other.dispose()
    browser.dispatchEvent(new Event('keydown'))
    expect(browser.AudioContext).toHaveBeenCalledOnce()
  })

  it('fades only music to exact silence in the square, then resumes with independent bus volumes', async () => {
    const { context, sources, browser } = audioWindow()
    const bus = new EventBus()
    const engine = new SoundEngine(bus)
    await engine.unlock()
    const [sfx, music] = context.createGain.mock.results.map(result => result.value.gain)
    expect(music.linearRampToValueAtTime).toHaveBeenLastCalledWith(.35, 12.62)
    engine.update(.016)
    expect(sources.length).toBeGreaterThan(4)
    expect(sources.every(source => ['triangle', 'sine'].includes((source as unknown as OscillatorNode).type))).toBe(true)
    const before = sources.length
    bus.emit('audio:sfx-volume', .61)
    bus.emit('audio:bgm-volume', .27)
    expect(music.linearRampToValueAtTime).toHaveBeenLastCalledWith(.27, 12.62)
    bus.emit('audio:bgm-zone', 'quiet-dongfanghong')
    expect(music.setValueAtTime).toHaveBeenLastCalledWith(0, 12)
    expect(sfx.value).toBe(.61)
    context.currentTime = 15
    engine.update(3)
    expect(sources).toHaveLength(before)
    engine.play('footstep-grass')
    expect(sources.length).toBeGreaterThan(before)
    const steps = sources.length
    engine.setSfxVolume(0)
    engine.play('explosion')
    expect(sources).toHaveLength(steps)
    engine.setBgmZone('campus')
    expect(music.linearRampToValueAtTime).toHaveBeenLastCalledWith(.27, 15.62)
    engine.update(.01)
    expect(sources.length).toBeGreaterThan(steps)
    engine.setBgmZone('interior')
    expect(context.createBiquadFilter.mock.results[0].value.frequency.linearRampToValueAtTime)
      .toHaveBeenLastCalledWith(1280, 15.62)
    for (const zone of ['interior', 'action', 'ghost'] as const) {
      engine.setBgmZone(zone)
      const old = sources.length
      for (let i = 0; i < 60; i++) {
        context.currentTime += .1
        engine.update(.1)
      }
      expect(sources.length).toBeGreaterThan(old)
    }
    engine.setMuted(true)
    expect(music.setValueAtTime).toHaveBeenLastCalledWith(0, context.currentTime)
    engine.dispose()
    engine.dispose()
    expect(browser.AudioContext).toHaveBeenCalledOnce()
    expect(context.close).toHaveBeenCalledOnce()
    expect(sources.every(source => source.stop.mock.calls.length === 2)).toBe(true)
  })

  it('varies footstep pitch and gain, and gives a blast a 55 to 24 Hz sub drop', async () => {
    const { context, sources } = audioWindow()
    const sound = new SoundEngine()
    await sound.unlock()
    sound.play('explosion')
    expect(sources.some(s => s.frequency.setValueAtTime.mock.calls[0]?.[0] === 55 &&
      s.frequency.exponentialRampToValueAtTime.mock.calls[0]?.[0] === 24)).toBe(true)
    const noise = vi.spyOn(Math, 'random')
    const steps = []
    for (const value of [.01, .99]) {
      noise.mockReturnValue(value)
      sound.play('footstep-stone')
      steps.push([
        sources.at(-1)?.frequency.setValueAtTime.mock.calls[0][0],
        context.createGain.mock.results.at(-1)?.value.gain.linearRampToValueAtTime.mock.calls[0][0],
      ])
    }
    expect(steps[0][0]).toBeLessThan(steps[1][0])
    expect(steps[0][1]).toBeLessThan(steps[1][1])
    sound.dispose()
  })

  it('allows a standalone synth with or without a Web Audio implementation', async () => {
    vi.stubGlobal('window', new EventTarget())
    const synth = new BgmSynthesizer()
    await synth.unlock()
    synth.setBgmVolume(.21)
    synth.setBgmZone('quiet-dongfanghong')
    synth.update(1)
    const { context, sources } = audioWindow()
    await synth.unlock()
    synth.update(.02)
    expect(sources).toHaveLength(0)
    synth.setBgmZone('campus')
    synth.update(.02)
    expect(sources.length).toBeGreaterThan(0)
    synth.dispose()
    expect(context.close).toHaveBeenCalledOnce()
  })

  it('keeps Dongfanghong Square strictly silent (gain 0) even when BGM volume is raised inside the square', async () => {
    const { context, sources } = audioWindow()
    const bus = new EventBus()
    const engine = new SoundEngine(bus)
    await engine.unlock()
    const musicGain = context.createGain.mock.results[1].value.gain
    engine.setBgmZone('quiet-dongfanghong')
    expect(musicGain.setValueAtTime).toHaveBeenLastCalledWith(0, 12)
    const countAtSilence = sources.length
    engine.setBgmVolume(1)
    engine.setVolume(1)
    context.currentTime = 14
    engine.update(2)
    expect(sources).toHaveLength(countAtSilence)
    expect(musicGain.linearRampToValueAtTime.mock.calls.every((call: unknown[]) => Number(call[1]) <= 12.62)).toBe(true)
    engine.dispose()
  })

  it('routes bike and raccoon cues through the shared SFX gain outside the 55m quiet zone', async () => {
    const {context,sources} = audioWindow()
    const sound = new SoundEngine()
    await sound.unlock()
    const camera = new PerspectiveCamera()
    camera.position.set(55,1,0)
    sound.updateListener(camera)
    const before = sources.length
    sound.playBikeCrash()
    sound.playBikeJump()
    expect(sources.length).toBe(before)
    camera.position.set(295,1,144)
    sound.updateListener(camera)
    sound.setVolume(.5)
    sound.setSfxVolume(.25)
    expect(context.createGain.mock.results[0].value.gain.value).toBe(.125)
    for (const play of [() => sound.playBikeCrash(), () => sound.playBikeJump(), () => sound.playZakouShout()]) {
      const count = sources.length
      play()
      expect(sources.length).toBeGreaterThan(count)
    }
    sound.setMuted(true)
    expect(context.createGain.mock.results[0].value.gain.value).toBe(0)
    sound.dispose()
  })

  it('supports mode-specific BGM and rich shotgun, pickup, teleport and settlement cues', async () => {
    const { context, sources } = audioWindow()
    const sound = new SoundEngine()
    await sound.unlock()
    sound.setMode('free-roam')
    sound.setMode('demolition')
    sound.setMode('hide-and-seek', true)
    sound.playShotgunBlast([1, 2, 3])
    sound.playShotgunPump([1, 2, 3])
    sound.playPelletImpact(false, [1, 2, 3])
    sound.playPelletImpact(true, [1, 2, 3])
    sound.playKiteScoreTick(6)
    sound.playTeleportWhoosh()
    sound.playCooldownDenied()
    sound.playSettlementFanfare(true)
    sound.playModeStart('hide-and-seek')
    sound.playPickupChime('speed-boost')
    const sportsStart = sources.length
    sound.playBallKick([1, 2, 3])
    sound.playBallBounce(.25, [1, 2, 3])
    sound.playBallBounce(0, [1, 2, 3])
    sound.playGoalCelebration([1, 2, 3])
    sound.playBasketSwish([1, 2, 3])
    expect(sources.length).toBeGreaterThan(sportsStart)
    expect(sources.length).toBeGreaterThan(0)
    sound.setBgmZone('quiet-dongfanghong')
    expect(context.createGain.mock.results[1].value.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 12)
    sound.dispose()
  })
})
