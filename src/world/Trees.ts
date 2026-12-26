import type { DestructibleTreeSpec, Vec3 } from '../types/world'
import type { CampusGround } from './CampusGround'
import { clearForDemolition } from './Sanctuaries'

const sites: Array<[number, number, number, number, string]> = [
  [33, 40, 8.4, 3.2, '#72b85a'], [48, 40, 9.2, 3.5, '#e2a8b5'], [64, 42, 10, 3.8, '#e4c45d'],
  [80, 38, 8.8, 3.2, '#6eae5c'], [96, 42, 9.5, 3.6, '#72b85a'], [112, 40, 10.1, 3.8, '#e2a8b5'],
  [128, 44, 8.7, 3.4, '#e4c45d'], [145, 51, 9.4, 3.5, '#72b85a'],
  [42, 61, 8.5, 3.1, '#72b85a'], [57, 67, 9.8, 3.8, '#e2a8b5'], [76, 60, 9.1, 3.4, '#e4c45d'],
  [94, 65, 10.5, 3.9, '#72b85a'], [116, 67, 8.5, 3.2, '#e2a8b5'], [136, 72, 9.7, 3.7, '#e4c45d'],
  [155, 79, 10, 3.7, '#72b85a'], [178, 72, 8.7, 3.2, '#e2a8b5'],
  [93, 130, 10.2, 3.8, '#72b85a'], [109, 133, 9.2, 3.4, '#e2a8b5'], [125, 138, 10.7, 4, '#e4c45d'],
  [144, 133, 8.9, 3.3, '#72b85a'], [160, 140, 9.6, 3.6, '#e2a8b5'], [177, 148, 10.4, 3.9, '#e4c45d'],
  [201, 45, 9.2, 3.4, '#72b85a'], [224, 53, 10.3, 3.8, '#e2a8b5'], [246, 67, 8.6, 3.2, '#e4c45d'],
  [266, 84, 9.8, 3.6, '#72b85a'], [285, 103, 10.4, 3.8, '#e2a8b5'], [304, 123, 8.8, 3.2, '#e4c45d'],
  [335, 40, 9.5, 3.5, '#72b85a'], [365, 46, 10.4, 3.8, '#e2a8b5'], [396, 53, 8.7, 3.2, '#e4c45d'],
  [420, 68, 9.8, 3.7, '#72b85a'], [448, 84, 10.3, 3.9, '#e2a8b5'],
]

export function generateCampusTrees(ground: CampusGround): DestructibleTreeSpec[] {
  return sites.map(([x, z, height, radius, colorHex], i) => {
    const sample = ground.sample(x, z)
    const position: Vec3 = [x, sample?.height ?? 0, z]
    return {
      id: 'campus-tree-' + String(i + 1).padStart(2, '0'),
      position,
      height,
      canopyRadius: radius,
      colorHex,
      trunkColorHex: i % 3 === 1 ? '#9d6646' : '#765239',
    }
  }).filter(tree => clearForDemolition(tree.position, tree.canopyRadius))
}
