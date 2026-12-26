import type { IControls } from '../types/controls'
import type { IEventBus } from '../types/events'

export function createControls(_bus: IEventBus): IControls {
  let yaw = 0
  let pitch = 0
  return {
    init() {},
    setEnabled() {},
    setCameraMode() {},
    setLook(y, p) { yaw = y; pitch = p },
    sample: () => ({ forward: 0, right: 0, jump: false, sprint: false, yaw, pitch }),
    updateCamera() {},
    dispose() {},
  }
}
