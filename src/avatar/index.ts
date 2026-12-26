import type { CameraMode, IAvatarSystem } from '../types/avatar'
import type { IEventBus } from '../types/events'

export function createAvatarSystem(_bus: IEventBus): IAvatarSystem {
  let cameraMode: CameraMode = 'third-person'
  return {
    async init() {},
    async setLocalPreset() {},
    async loadCustomVrm() {},
    setCameraMode(mode) { cameraMode = mode },
    getCameraMode: () => cameraMode,
    setLocalMorphProp() {},
    updateLocal() {},
    syncRemotePlayers() {},
    removeRemotePlayer() {},
    getRemoteHitTargets: () => [],
    dispose() {},
  }
}
