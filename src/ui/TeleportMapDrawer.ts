import { localFacing } from '../network/LocalFacing'
import { roundLife } from '../network/PlayerState'
import type { RemotePlayerState } from '../types/network'
import type { LandmarkInfo, Vec3 } from '../types/world'
import { button, el, label, life, modal, type Context } from './dom'
import { icon } from './icons'

// Keep the five starting destinations discoverable while a world streams in.
const fallback: LandmarkInfo[] = [
  ['dongfanghong_square', '东方红广场', 0, 0],
  ['school_arch', '校碑牌坊', 30, 15],
  ['yuelu_gate', '岳麓书院外坪', -40, -32],
  ['south_campus_lawn', '南校草坪', -10, 46],
  ['grand_auditorium', '大礼堂', -36, 8],
].map(([id, name, x, z]) => ({
  id: String(id), name: String(name), subtitle: '', position: [Number(x), 0, Number(z)],
  lookAt: [0, 0, -1], chunkId: '',
}))

type Point = [number, number]
const clamp = (value: number) => Math.max(5, Math.min(95, value))

/** The same world-to-map transform is used for landmarks, heading and players. */
export function projection(places: LandmarkInfo[]) {
  const xs = places.map(p => p.position[0])
  const zs = places.map(p => p.position[2])
  const width = Math.max(...xs) - Math.min(...xs)
  const height = Math.max(...zs) - Math.min(...zs)
  const cx = places.length ? Math.min(...xs) + width / 2 : 0
  const cz = places.length ? Math.min(...zs) + height / 2 : 0
  const scale = places.length ? 74 / Math.max(10, width, height) : 1
  return ([x, , z]: Vec3): Point => [clamp(50 + (x - cx) * scale), clamp(50 + (z - cz) * scale)]
}

// Nearby spawn points should still have individual, usable tap targets.
function separate([x, y]: Point, occupied: Point[]): Point {
  for (let r = 0; r <= 90; r += 14) {
    for (let step = 0; step < 12; step++) {
      const angle = step * Math.PI / 6
      const px = x + r * Math.cos(angle)
      const py = y + r * Math.sin(angle)
      if (px < 7 || py < 7 || px > 93 || py > 93) continue
      if (occupied.every(([a, b]) => Math.hypot(px - a, py - b) >= 13)) return [px, py]
    }
  }
  return [x, y]
}

function place(node: HTMLElement, [x, y]: Point): void {
  node.style.left = x.toFixed(2) + '%'
  node.style.top = y.toFixed(2) + '%'
}

export function createTeleportMapDrawer(context: Context, setPlace: (name: string) => void) {
  const { bus, state, on, open } = context
  const facing = localFacing(bus)
  const element = modal(context, '地标传送', 'map-drawer')
  const body = el('div', 'map-body')
  const chart = el('div', 'map-chart')
  chart.setAttribute('aria-label', '湖南大学校园地图')
  const area = el('div', 'map-pins')
  const compass = el('span', 'compass', '北')
  const player = el('span', 'map-player')
  label(player, '我的位置')
  const others = el('div', 'map-others')
  const list = el('div', 'destinations')
  chart.append(compass, area, others, player)
  body.append(chart, list)
  element.append(body, el('p', 'hint map-key', '红色箭头是你，蓝点是同学。点击编号或地标即可传送。'))

  let places: LandmarkInfo[] = []
  let project = projection([])
  let position: Vec3 = [0, 0, 0]
  let closest: LandmarkInfo | undefined
  let players: RemotePlayerState[] = []
  const dots = new Map<string, HTMLElement>()
  const rows = new Map<string, HTMLButtonElement>()
  const pins = new Map<HTMLButtonElement, Point>()

  function drawPlayers() {
    if (state.panel !== 'map') return
    const visible = new Set<string>()
    const viewerGhost = life(state) === 'ghost'
    for (const remote of players) {
      if (state.gameplay.mode === 'hide-and-seek' && remote.pose.morphedPropId) continue
      const ghost = remote.pose.lifeState === 'ghost' || roundLife(state.gameplay, remote.peerId) === 'ghost'
      if (ghost && !viewerGhost) continue
      visible.add(remote.peerId)
      let dot = dots.get(remote.peerId)
      if (!dot) {
        dot = el('span', 'map-peer')
        others.append(dot)
        dots.set(remote.peerId, dot)
      }
      label(dot, remote.nickname)
      dot.classList.toggle('map-ghost', ghost)
      place(dot, project(remote.pose.position))
    }
    for (const [id, dot] of dots) {
      if (visible.has(id)) continue
      dot.remove()
      dots.delete(id)
    }
  }

  function updatePosition(next: Vec3) {
    position = next
    let nearest = places[0]
    let distance = Infinity
    for (const landmark of places) {
      const d = (landmark.position[0] - next[0]) ** 2 + (landmark.position[2] - next[2]) ** 2
      if (d < distance) {
        distance = d
        nearest = landmark
      }
    }
    if (nearest && nearest !== closest) {
      if (closest) rows.get(closest.id)?.removeAttribute('aria-current')
      closest = nearest
      rows.get(closest.id)?.setAttribute('aria-current', 'location')
      setPlace(closest.name)
    }
    if (state.panel === 'map') {
      const point = project(position)
      place(player, point)
      player.style.transform = 'translate(-50%, -50%) rotate(' + -(facing.lockedYaw ?? facing.yaw) + 'rad)'
      for (const [pin, [x, y]] of pins) {
        pin.classList.toggle('here', Math.hypot(x - point[0], y - point[1]) < 6)
      }
    }
  }

  function rebuild() {
    list.replaceChildren()
    area.replaceChildren()
    rows.clear()
    pins.clear()
    closest = undefined
    places = state.landmarks.length ? state.landmarks : fallback
    project = projection(places)
    const occupied: Point[] = []
    places.forEach((destination, i) => {
      const travel = () => {
        open(null)
        bus.emit('world:teleport', destination.id)
      }
      const index = String(i + 1).padStart(2, '0')
      const pin = button(index, 'map-pin', travel)
      label(pin, '传送至' + destination.name)
      const point = separate(project(destination.position), occupied)
      occupied.push(point)
      place(pin, point)
      pins.set(pin, point)
      area.append(pin)
      const row = button(destination.name, 'destination', travel)
      row.prepend(el('b', '', index))
      if (destination.subtitle) row.append(el('small', '', destination.subtitle))
      row.append(icon('next'))
      list.append(row)
      rows.set(destination.id, row)
    })
    updatePosition(position)
  }

  function refresh() {
    updatePosition(position)
    drawPlayers()
  }
  on('physics:player', player => updatePosition(player.position))
  on('physics:teleported', updatePosition)
  on('network:players', next => {
    players = next
    drawPlayers()
  })
  rebuild()
  return { element, rebuild, refresh }
}
