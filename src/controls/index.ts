import type { IControls } from '../types/controls'
import type { IEventBus } from '../types/events'
import { InputManager } from './InputManager'

export function createControls(bus: IEventBus): IControls {
  const manager = new InputManager(bus)
  return manager
}
export { InputManager } from './InputManager'
