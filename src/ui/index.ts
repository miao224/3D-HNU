import type { IEventBus } from '../types/events'
import type { IUI } from '../types/ui'

export function createUI(bus: IEventBus): IUI {
  const status = document.createElement('p')
  status.className = 'boot-status'
  status.setAttribute('role', 'status')
  const offReady = bus.once('app:ready', () => { status.textContent = '3D-HNU · 引擎已就绪' })
  const offError = bus.on('app:error', ({ message }) => { status.textContent = message })
  return {
    mount(root) {
      status.textContent = '3D-HNU · 正在加载校园'
      root.append(status)
    },
    dispose() {
      offReady()
      offError()
      status.remove()
    },
  }
}
