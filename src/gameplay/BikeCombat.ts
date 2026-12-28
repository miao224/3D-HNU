import { inSanctuary, crossesSanctuary } from '../core/Monuments'
import type { Vec3 } from '../types/world'

export const ROAD_ITEMS = ['nitro','shield','gun','fish','web'] as const
export type RoadItem = typeof ROAD_ITEMS[number]
export type Attack = 'gun' | 'fish' | 'web'
export interface BikeEvent {
  serial: number
  actor: string
  target?: string
  type: Attack | 'ram' | 'block' | 'jump' | 'pickup'
  reward?: RoadItem
  age: number
  from: Vec3
  to: Vec3
}
export interface RoamHit {
  actor: string
  target: string
  left: number
  side: number
}
export interface Contact {
  id: string
  position: Vec3
  speed: number
  yaw: number
  ridingBike?: boolean
}

export function bikeStatus() {
  return { crash:0, fishHit:false, side:1, immune:0, slow:0, air:0, nitro:0,
    shield:false, gun:0, fish:0, web:0 }
}
export type BikeStatus = ReturnType<typeof bikeStatus>
export const tickDown = (t: number, dt: number) => t-dt < 1e-8 ? 0 : t-dt
export const jumpHeight = (air: number) => 14*air*(1-air)

export function tickStatus(s: BikeStatus, dt: number) {
  for (const key of ['slow','air','nitro','immune'] as const) s[key] = tickDown(s[key],dt)
  if (!s.crash) return false
  const left = s.crash
  s.crash = tickDown(left,dt)
  if (s.crash) return false
  s.fishHit = false
  s.immune = tickDown(1.5,Math.max(0,dt-left))
  return true
}

export function giveRoadItem(s: BikeStatus, item: RoadItem) {
  if (item === 'nitro') s.nitro = 2.5
  else if (item === 'shield') s.shield = true
  else s[item] = item === 'gun' ? 2 : 1
}

export function strike(s: BikeStatus, type: 'ram' | Attack, side: number) {
  if (s.crash || s.air || s.immune) return 'ignored'
  if (s.shield) {
    s.shield = false
    s.immune = .55
    return 'block'
  }
  if (type === 'web') s.slow = 1.5
  else {
    s.fishHit = type === 'fish'
    s.crash = s.fishHit ? 1.5 : 1
    s.side = side
    s.nitro = s.slow = 0
  }
  return 'hit'
}

/** Closing velocity along the normal rejects parallel riders and separating contacts.
 * In a head-on collision the stronger approach wins, with a stable tie break. */
export function ramContact<T extends Contact>(a: T, b: T) {
  const dx = b.position[0]-a.position[0], dz = b.position[2]-a.position[2]
  const distance = Math.hypot(dx,dz)
  if (distance > 1.35 || distance < 1e-6 || Math.abs(b.position[1]-a.position[1]) > 1.1) return
  const toward = (r: T) => -r.speed*(Math.sin(r.yaw)*dx+Math.cos(r.yaw)*dz)/distance
  const va = toward(a), vb = -toward(b)
  if (va+vb < 3 || inSanctuary(a.position,1) || inSanctuary(b.position,1)) return
  const first = b.ridingBike === false || (a.ridingBike !== false && (va > vb || (va === vb && a.id < b.id)))
  const actor = first ? a : b, target = first ? b : a
  if (actor.ridingBike === false || (first ? va : vb) < 2) return
  const side = (dx*Math.cos(target.yaw)-dz*Math.sin(target.yaw))*(first ? 1 : -1) < 0 ? -1 : 1
  return { actor, target, side }
}

export function aimItem<T extends Contact>(r: T, rivals: T[], kind: Attack) {
  const sign = kind === 'gun' ? 1 : -1
  const x = Math.sin(r.yaw)*sign, z = Math.cos(r.yaw)*sign
  let range = kind === 'gun' ? 26 : 19, target: T | undefined
  const from: Vec3 = [r.position[0],r.position[1]+1.2,r.position[2]]
  for (const other of rivals) {
    const dx = other.position[0]-from[0], dz = other.position[2]-from[2]
    const d = x*dx+z*dz
    if (other.id === r.id || d <= 0 || d > range || Math.abs(other.position[1]-r.position[1]) > 2 ||
        Math.abs(dx*z-dz*x) > (kind === 'gun' ? 1.1 : 1.85)) continue
    range = d
    target = other
  }
  const to: Vec3 = [from[0]+x*range,from[1],from[2]+z*range]
  if (crossesSanctuary(from,to) || inSanctuary(to) || inSanctuary(from)) return
  return { from,to,target }
}
