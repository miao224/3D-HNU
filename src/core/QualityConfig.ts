import type { QualityTier } from '../types/world'

export interface QualityConfig {
  maxPixelRatio: number
  maxPixels: number
  shadows: boolean
  shadowMapSize: number
  viewDistance: number
}

export const QUALITY_CONFIG = {
  low:    { maxPixelRatio: 1.0,  maxPixels: 1280 * 720, shadows: false, shadowMapSize: 512,  viewDistance: 520 },
  medium: { maxPixelRatio: 1.3,  maxPixels: 1920 * 1080, shadows: true,  shadowMapSize: 1024, viewDistance: 1200 },
  high:   { maxPixelRatio: 1.75, maxPixels: 2560 * 1440, shadows: true,  shadowMapSize: 2048, viewDistance: 1900 },
} as const satisfies Record<QualityTier, QualityConfig>

export interface DeviceHints {
  coarsePointer: boolean
  cores?: number
  memoryGB?: number
}

function readDeviceHints(): DeviceHints {
  const device = navigator as Navigator & { deviceMemory?: number }
  return {
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    cores: device.hardwareConcurrency,
    memoryGB: device.deviceMemory,
  }
}

/** Use conservative defaults when browsers suppress device details. Manual selection wins. */
export function detectQuality(hints: DeviceHints = readDeviceHints()): QualityTier {
  const { coarsePointer, cores = 4, memoryGB = 4 } = hints
  if (cores <= 2 || memoryGB <= 2) return 'low'
  if (coarsePointer) return cores <= 4 || memoryGB <= 4 ? 'low' : 'medium'
  return cores >= 8 && memoryGB >= 8 ? 'high' : 'medium'
}
