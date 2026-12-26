import { PerspectiveCamera } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { SoundId } from '../types/gameplay'
import { createSoundEngine, SoundEngine } from './index'
import { playCue } from './cues'
import type { SoundCue } from './cues'

const sounds: SoundId[] = ['ui', 'footstep', 'jump', 'land', 'morph', 'tag', 'fuse', 'launch', 'explosion', 'round-start', 'round-end']
const cues: SoundCue[] = [
  'ui-click', 'c4-place', 'c4-beep', 'rpg-fire', 'grenade-throw', 'prop-morph', 'whistle',
  'tag-hit', 'tag-miss', 'round-win', 'restore',
]

const parameter = () => ({
  value: 0,
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
})

function audioWindow() {
  const nodes = { connect: vi.fn(), disconnect: vi.fn() }
  const sources: ReturnType<typeof source>[] = []
  function source() {
    return {
      ...nodes, frequency: parameter(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null,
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
    createBiquadFilter: () => ({ ...nodes, frequency: parameter(), Q: parameter() }),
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

afterEach(() => vi.unstubAllGlobals())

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
})
