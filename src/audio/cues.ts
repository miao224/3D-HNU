import type { ISoundEngine, SoundId } from '../types/gameplay'
import type { Vec3 } from '../types/world'

// Keep the cross-feature audio protocol small. These variants live entirely on
// this client, with canonical equivalents for other ISoundEngine implementations.
const fallback = {
  'ui-click': 'ui',
  'c4-place': 'fuse',
  'c4-beep': 'fuse',
  'rpg-fire': 'launch',
  'grenade-throw': 'launch',
  'prop-morph': 'morph',
  whistle: 'morph',
  'tag-hit': 'tag',
  'tag-miss': 'ui',
  'round-win': 'round-end',
  restore: 'round-end',
} as const satisfies Record<string, SoundId>

export type SoundCue = keyof typeof fallback

export function playCue(
  sound: ISoundEngine & { playCue?(cue: SoundCue, at?: Vec3): void },
  cue: SoundCue,
  at?: Vec3,
): void {
  if (sound.playCue) sound.playCue(cue, at)
  else sound.play(fallback[cue], at)
}
