import { localFacing } from '../network/LocalFacing'
import { peerVisibility } from '../core/PlayerVisibility'
import type { RemotePlayerState } from '../types/network'
import type { HideSeekArenaId, HideSeekArenaSpec, LandmarkInfo, MapBounds, Vec3 } from '../types/world'
import { button, el, label, life, modal, type Context } from './dom'
import { icon } from './icons'

// Keep the five starting destinations discoverable while a world streams in.
const fallback: LandmarkInfo[] = [
  ['dongfanghong_square', '东方红广场', 20.5, -0.5],
  ['school_arch', '书院牌坊', 975, 53],
  ['yuelu_gate', '岳麓书院', -187, -85],
  ['south_campus_lawn', '南校区草坪', 37, 37],
  ['grand_auditorium', '大礼堂', -185, -70],
].map(([id, name, x, z]) => ({
  id: String(id), name: String(name), subtitle: '', position: [Number(x), 0, Number(z)],
  lookAt: [0, 0, -1], chunkId: '',
}))

const DEFAULT_ARENAS: Record<HideSeekArenaId, HideSeekArenaSpec> = {
  'core-academic': {
    id: 'core-academic',
    name: '核心教学圈',
    subtitle: '东方红广场 · 图书馆 · 复临舍 · 田径场',
    center: [95, 0, 55],
    radius: 135,
    spawnPosition: [20.5, 0.024, -0.5],
    landmarkIds: ['dongfanghong_square', 'south_campus_lawn', 'main_library', 'zibei_pavilion', 'fulin_hall', 'red_hall'],
  },
  'yuelu-hall': {
    id: 'yuelu-hall',
    name: '书院礼堂',
    subtitle: '岳麓书院外坪 · 大礼堂 · 登高路',
    center: [-145, 3, -55],
    radius: 130,
    spawnPosition: [-185, 3.492, -70],
    landmarkIds: ['yuelu_gate', 'grand_auditorium', 'dongfanghong_square'],
  },
  'full-campus': {
    id: 'full-campus',
    name: '桃子湖全图',
    subtitle: '岳麓书院至桃子湖与书院牌坊',
    center: [280, -4, -30],
    radius: 720,
    spawnPosition: [20.5, 0.024, -0.5],
    landmarkIds: [],
  },
}

type Point = [number, number]

const clampRatio = (value: number) => Math.max(0.01, Math.min(0.99, value))
const clampPercent = (value: number) => Math.max(1, Math.min(99, value))

function hasValidBounds(bounds?: MapBounds | null): bounds is MapBounds {
  return !!bounds
    && Number.isFinite(bounds.minX) && Number.isFinite(bounds.maxX) && bounds.maxX > bounds.minX
    && Number.isFinite(bounds.minZ) && Number.isFinite(bounds.maxZ) && bounds.maxZ > bounds.minZ
}

/** Resolve manifest-relative minimap URLs safely under Vite's configured BASE_URL. */
export function resolveMinimapUrl(url: string): string {
  if (/^(?:https?:|data:|blob:|\/)/i.test(url)) return url
  const base = import.meta.env.BASE_URL || './'
  return (base.endsWith('/') ? base : base + '/') + url.replace(/^\.?\//, '')
}

/**
 * Exact 1:1 linear world-to-map projection shared by landmarks, arena zones,
 * local player arrow and remote players. Never displaces pin anchor coordinates.
 */
export function projection(places: LandmarkInfo[], bounds?: MapBounds | null) {
  if (hasValidBounds(bounds)) {
    const spanX = bounds.maxX - bounds.minX
    const spanZ = bounds.maxZ - bounds.minZ
    return ([x, , z]: Vec3): Point => [
      clampRatio((x - bounds.minX) / spanX) * 100,
      clampRatio((z - bounds.minZ) / spanZ) * 100,
    ]
  }
  const xs = places.map(p => p.position[0])
  const zs = places.map(p => p.position[2])
  const width = places.length ? Math.max(...xs) - Math.min(...xs) : 0
  const height = places.length ? Math.max(...zs) - Math.min(...zs) : 0
  const cx = places.length ? Math.min(...xs) + width / 2 : 0
  const cz = places.length ? Math.min(...zs) + height / 2 : 0
  const scale = places.length ? 74 / Math.max(10, width, height) : 1
  return ([x, , z]: Vec3): Point => [clampPercent(50 + (x - cx) * scale), clampPercent(50 + (z - cz) * scale)]
}

function mapSpans(places: LandmarkInfo[], bounds?: MapBounds | null): { spanX: number; spanZ: number } {
  if (hasValidBounds(bounds)) {
    return { spanX: bounds.maxX - bounds.minX, spanZ: bounds.maxZ - bounds.minZ }
  }
  const xs = places.map(p => p.position[0])
  const zs = places.map(p => p.position[2])
  const width = places.length ? Math.max(...xs) - Math.min(...xs) : 0
  const height = places.length ? Math.max(...zs) - Math.min(...zs) : 0
  const worldSpan = Math.max(10, width, height) * (100 / 74)
  return { spanX: worldSpan, spanZ: worldSpan }
}

function pickScaleMeters(spanX: number): number {
  const candidates = [20, 50, 100, 200, 500]
  const target = spanX * 0.16
  let best = candidates[0]
  let bestDiff = Math.abs(best - target)
  for (const meters of candidates) {
    const diff = Math.abs(meters - target)
    if (diff < bestDiff) {
      best = meters
      bestDiff = diff
    }
  }
  return best
}

function place(node: HTMLElement, [x, y]: Point): void {
  node.style.left = x.toFixed(3) + '%'
  node.style.top = y.toFixed(3) + '%'
}

function formatDistance(meters: number): string {
  const rounded = Math.max(0, Math.round(meters))
  return '距离 ' + rounded + 'm'
}

export function createTeleportMapDrawer(context: Context, setPlace: (name: string) => void) {
  const { bus, state, on, open } = context
  const facing = localFacing(bus)
  const element = modal(context, '地标传送', 'map-drawer')
  const body = el('div', 'map-body')
  const stage = el('div', 'map-stage')
  const chart = el('div', 'map-chart')
  chart.setAttribute('aria-label', '湖南大学校园地图')
  const arenaLayer = el('div', 'map-arena-layer')
  arenaLayer.hidden = true
  const arenaRing = el('div', 'map-arena-ring')
  const arenaTag = el('span', 'map-arena-tag')
  arenaLayer.append(arenaRing, arenaTag)
  const area = el('div', 'map-pins')
  const compass = el('span', 'compass', 'N ↑')
  compass.setAttribute('aria-label', '上北下南')
  const scale = el('div', 'map-scale')
  const scaleBar = el('span', 'map-scale-bar')
  const scaleLabel = el('span', 'map-scale-label', '200m')
  scale.append(scaleBar, scaleLabel)
  const player = el('span', 'map-player')
  const playerFov = el('span', 'map-player-fov')
  const playerArrow = el('span', 'map-player-arrow')
  player.append(playerFov, playerArrow)
  label(player, '我的位置')
  const others = el('div', 'map-others')
  const list = el('div', 'destinations')
  chart.append(arenaLayer, area, others, player, compass, scale)
  stage.append(chart)
  body.append(stage, list)
  element.append(body, el('p', 'hint map-key', '红箭为当前坐标与实时朝向，蓝点为同学。点击地图编号或右侧地标即可一键传送。'))

  let places: LandmarkInfo[] = []
  let project = projection([])
  let spans = { spanX: 1430, spanZ: 910 }
  let position: Vec3 = [0, 0, 0]
  let closest: LandmarkInfo | undefined
  let players: RemotePlayerState[] = []
  const dots = new Map<string, HTMLElement>()
  const rows = new Map<string, HTMLButtonElement>()
  const distanceLabels = new Map<string, HTMLElement>()
  const pins = new Map<string, { button: HTMLButtonElement; point: Point }>()

  function applyBackgroundAndScale() {
    const minimap = state.minimap
    if (minimap?.url && hasValidBounds(minimap.bounds)) {
      const spanX = minimap.bounds.maxX - minimap.bounds.minX
      const spanZ = minimap.bounds.maxZ - minimap.bounds.minZ
      chart.classList.add('has-minimap')
      chart.style.backgroundImage = 'url("' + resolveMinimapUrl(minimap.url) + '")'
      chart.style.aspectRatio = spanX + ' / ' + spanZ
    } else {
      chart.classList.remove('has-minimap')
      chart.style.backgroundImage = ''
      chart.style.aspectRatio = ''
    }
    spans = mapSpans(places, minimap?.bounds)
    const meters = pickScaleMeters(spans.spanX)
    const pct = Math.max(8, Math.min(34, (meters / spans.spanX) * 100))
    scale.style.setProperty('--scale-width', pct.toFixed(2) + '%')
    scale.style.width = pct.toFixed(2) + '%'
    scaleLabel.textContent = meters + 'm'
  }

  function resolveArena(id: HideSeekArenaId): HideSeekArenaSpec {
    return state.hideSeekArenas?.find(a => a.id === id) ?? DEFAULT_ARENAS[id] ?? DEFAULT_ARENAS['core-academic']
  }

  function drawArena() {
    if (state.gameplay.mode !== 'hide-and-seek') {
      arenaLayer.hidden = true
      return
    }
    const arenaId: HideSeekArenaId = state.gameplay.hideSeek.arenaId ?? 'core-academic'
    const arena = resolveArena(arenaId)
    arenaLayer.hidden = false
    const center = project(arena.center)
    place(arenaRing, center)
    const widthPct = (arena.radius * 2 / spans.spanX) * 100
    const heightPct = (arena.radius * 2 / spans.spanZ) * 100
    arenaRing.style.width = widthPct.toFixed(3) + '%'
    arenaRing.style.height = heightPct.toFixed(3) + '%'
    arenaRing.dataset.arena = arena.id
    arenaTag.textContent = '躲猫猫区域 · ' + arena.name + ' (R=' + arena.radius + 'm)'
  }

  function drawPlayers() {
    if (state.panel !== 'map') return
    const visible = new Set<string>()
    const viewer = life(state)
    for (const remote of players) {
      const visibility = peerVisibility(state.gameplay, state.session.localId, viewer, position, remote, state.hasLineOfSight)
      if (!visibility.mapDot) continue
      const ghost = visibility.lifeState === 'ghost'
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

  function updateArrowTransform() {
    const yaw = facing.lockedYaw ?? facing.yaw
    player.style.transform = 'translate(-50%, -50%) rotate(' + -yaw + 'rad)'
  }

  function updateDistances(next: Vec3) {
    for (const landmark of places) {
      const badge = distanceLabels.get(landmark.id)
      if (!badge) continue
      const dist = Math.hypot(landmark.position[0] - next[0], landmark.position[2] - next[2])
      badge.textContent = formatDistance(dist)
    }
  }

  function updatePosition(next: Vec3) {
    position = next
    let nearest = places[0]
    let distanceSq = Infinity
    for (const landmark of places) {
      const d = (landmark.position[0] - next[0]) ** 2 + (landmark.position[2] - next[2]) ** 2
      if (d < distanceSq) {
        distanceSq = d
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
      updateArrowTransform()
      updateDistances(next)
      for (const { button: pin, point: [x, y] } of pins.values()) {
        pin.classList.toggle('here', Math.hypot(x - point[0], y - point[1]) < 2.6)
      }
    }
  }

  function rebuild() {
    list.replaceChildren()
    area.replaceChildren()
    rows.clear()
    distanceLabels.clear()
    pins.clear()
    closest = undefined
    places = state.landmarks.length ? state.landmarks : fallback
    project = projection(places, state.minimap?.bounds)
    applyBackgroundAndScale()

    places.forEach((destination, i) => {
      const travel = () => {
        open(null)
        bus.emit('world:teleport', destination.id)
      }
      const index = String(i + 1).padStart(2, '0')
      const pin = button(index, 'map-pin', travel)
      pin.dataset.landmark = destination.id
      pin.dataset.name = destination.name
      label(pin, '传送至' + destination.name)
      // Exact 1:1 linear coordinate — never displace pin anchor dots!
      const point = project(destination.position)
      place(pin, point)
      pins.set(destination.id, { button: pin, point })
      area.append(pin)

      const row = button(destination.name, 'destination', travel)
      row.dataset.landmark = destination.id
      row.prepend(el('b', '', index))
      if (destination.subtitle) row.append(el('small', 'destination-sub', destination.subtitle))
      const dist = el('span', 'destination-dist', formatDistance(
        Math.hypot(destination.position[0] - position[0], destination.position[2] - position[2]),
      ))
      const go = el('span', 'destination-go', '传送')
      row.append(dist, go, icon('next'))
      const highlight = (active: boolean) => {
        pin.classList.toggle('is-hovered', active)
        row.classList.toggle('is-hovered', active)
      }
      pin.onmouseenter = row.onmouseenter = () => highlight(true)
      pin.onmouseleave = row.onmouseleave = () => highlight(false)
      pin.onfocus = row.onfocus = () => highlight(true)
      pin.onblur = row.onblur = () => highlight(false)
      list.append(row)
      rows.set(destination.id, row)
      distanceLabels.set(destination.id, dist)
    })
    drawArena()
    updatePosition(position)
  }

  function refresh() {
    applyBackgroundAndScale()
    drawArena()
    updatePosition(position)
    drawPlayers()
  }

  on('physics:player', p => updatePosition(p.position))
  on('physics:teleported', updatePosition)
  on('controls:look', ({ yawDelta }) => {
    if (!Number.isFinite(yawDelta)) return
    if (state.ready && !state.panel && !state.chatOpen) {
      facing.yaw += yawDelta
    }
    if (state.panel === 'map') updateArrowTransform()
  })
  on('world:teleport', id => {
    const dest = places.find(item => item.id === id)
    if (!dest) return
    const dx = dest.position[0] - dest.lookAt[0]
    const dz = dest.position[2] - dest.lookAt[2]
    if (Math.hypot(dx, dz) > 1e-4) facing.yaw = Math.atan2(dx, dz)
    updatePosition(dest.position)
  })
  on('network:players', next => {
    players = next
    drawPlayers()
  })
  rebuild()
  return { element, rebuild, refresh }
}
