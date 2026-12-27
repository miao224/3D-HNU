import type { IEventBus } from '../types/events'
import { InputManager } from './InputManager'

export function createControls(bus: IEventBus): InputManager {
  return new InputManager(bus)
}
export { InputManager } from './InputManager'
