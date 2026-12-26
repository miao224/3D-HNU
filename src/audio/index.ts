import type { IEventBus } from '../types/events'
import type { ISoundEngine } from '../types/gameplay'

export function createSoundEngine(_bus: IEventBus): ISoundEngine {
  return {
    async unlock() {},
    setMuted() {},
    setVolume() {},
    play() {},
    updateListener() {},
    dispose() {},
  }
}
