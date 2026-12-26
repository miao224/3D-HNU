import type { AppEventMap, EventArgs, EventHandler, IEventBus, Unsubscribe } from '../types/events'

/** A bus belongs to one app instance. Dispatch snapshots the current subscription order. */
export class EventBus<Events = AppEventMap> implements IEventBus<Events> {
  private listeners: { [K in keyof Events]?: Set<EventHandler<Events[K]>> } = {}

  on<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): Unsubscribe {
    const handlers = (this.listeners[type] ??= new Set<EventHandler<Events[K]>>())
    handlers.add(handler)
    return () => handlers.delete(handler)
  }

  once<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): Unsubscribe {
    // A nested emission may fire this handler while an outer snapshot still contains it.
    let fired = false
    const unsubscribe = this.on(type, (...args) => {
      if (fired) return
      fired = true
      unsubscribe()
      handler(...args)
    })
    return unsubscribe
  }

  off<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): void {
    this.listeners[type]?.delete(handler)
  }

  emit<K extends keyof Events>(type: K, ...args: EventArgs<Events[K]>): void {
    const handlers = this.listeners[type]
    if (handlers) {
      for (const handler of [...handlers]) handler(...args)
    }
  }

  clear(): void {
    this.listeners = {}
  }
}
