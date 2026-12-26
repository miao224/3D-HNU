import type { IEventBus } from '../types/events'
import type { ISoundEngine } from '../types/gameplay'
import { SoundEngine } from './SoundEngine'

export { SoundEngine }
export { BgmSynthesizer } from './BgmSynthesizer'
export { Footsteps, footstepFor } from './Footsteps'

export function createSoundEngine(bus: IEventBus): ISoundEngine {
  return new SoundEngine(bus)
}
