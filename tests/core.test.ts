import { describe, expect, it, vi } from 'vitest'
import { EventBus } from '../src/core/EventBus'
import { detectQuality, QUALITY_CONFIG } from '../src/core/QualityConfig'

describe('EventBus', () => {
  it('delivers typed data and supports both ways of unsubscribing', () => {
    const bus = new EventBus()
    const seen: string[] = []
    const handler = (value: string) => { seen.push(value) }
    const unsubscribe = bus.on('world:time', handler)
    bus.emit('world:time', 'morning')
    unsubscribe()
    bus.emit('world:time', 'noon')
    bus.on('world:time', handler)
    bus.off('world:time', handler)
    bus.emit('world:time', 'night')
    expect(seen).toEqual(['morning'])
  })

  it('snapshots listeners before dispatch and clears the current subscriptions', () => {
    const bus = new EventBus()
    const calls: string[] = []
    const second = () => { calls.push('second') }
    const third = () => { calls.push('third') }
    bus.on('app:ready', () => {
      calls.push('first')
      bus.off('app:ready', second)
      bus.on('app:ready', third)
    })
    bus.on('app:ready', second)
    bus.emit('app:ready')
    bus.emit('app:ready')
    bus.clear()
    bus.emit('app:ready')
    expect(calls).toEqual(['first', 'second', 'first', 'third'])
  })

  it('fires a once handler only once when a prior handler re-enters dispatch', () => {
    const bus = new EventBus<{ tick: number }>()
    const once = vi.fn()
    bus.on('tick', n => { if (n === 0) bus.emit('tick', 1) })
    bus.once('tick', once)
    bus.emit('tick', 0)
    bus.emit('tick', 2)
    expect(once).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('isolates separate app instances', () => {
    const a = new EventBus()
    const b = new EventBus()
    const handler = vi.fn()
    a.on('app:ready', handler)
    b.emit('app:ready')
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('device quality', () => {
  it('limits touch devices and low-memory PCs while allowing high-end desktop rendering', () => {
    expect(detectQuality({ coarsePointer: true, cores: 4, memoryGB: 4 })).toBe('low')
    expect(detectQuality({ coarsePointer: true, cores: 8, memoryGB: 8 })).toBe('medium')
    expect(detectQuality({ coarsePointer: false, cores: 12, memoryGB: 2 })).toBe('low')
    expect(detectQuality({ coarsePointer: false, cores: 8, memoryGB: 8 })).toBe('high')
    expect(detectQuality({ coarsePointer: false })).toBe('medium')
    expect(QUALITY_CONFIG.low.shadows).toBe(false)
    expect(QUALITY_CONFIG.high.maxPixelRatio).toBeLessThanOrEqual(2)
  })
})
