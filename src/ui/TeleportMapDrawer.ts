import { peerVisibility } from '../core/PlayerVisibility'
import { DEFAULT_HIDE_SEEK_ARENAS } from '../gameplay/ArenaBoundary'
import { canLandInArena, DEFAULT_ARENA_ID } from '../gameplay/HideAndSeekMode'
import { localFacing } from '../network/LocalFacing'
import type { RemotePlayerState } from '../types/network'
import type { IWorldSystem, LandmarkCategory, LandmarkInfo, MapBounds, Vec3 } from '../types/world'
import { button, el, label, life, modal, pressed, segment, type Context, type TeleportPolicy } from './dom'
import { icon } from './icons'
import { createMapViewport, type MapView, type Point } from './MapViewport'

type Category = LandmarkCategory | 'all'
const categories: [Category, string][] = [
  ['all', '全部'], ['heritage', '地标历史'], ['academic', '教学院系'],
  ['sports-lake', '运动与湖区'], ['campus-life', '生活与入口'],
]

// The V3 manifest has no category metadata. Never infer entry permission.
const legacy: Record<string, LandmarkCategory> = {
  dongfanghong_square: 'heritage', school_arch: 'heritage', yuelu_gate: 'heritage',
  grand_auditorium: 'heritage', name_stone: 'heritage', zibei_pavilion: 'heritage', red_hall: 'heritage',
  south_campus_lawn: 'campus-life', main_library: 'academic', fulin_hall: 'academic',
  south_stadium: 'sports-lake', peach_lake: 'sports-lake',
}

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
      (x - bounds.minX) / spanX * 100,
      (z - bounds.minZ) / spanZ * 100,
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
  node.style.left = x + '%'
  node.style.top = y + '%'
}

function canEnter(place: LandmarkInfo) {
  return place.enterable === true && !place.protected
}

interface Destination {
  place: LandmarkInfo
  point: Point
  pin: HTMLButtonElement
  item: HTMLElement
  row: HTMLButtonElement
  distance: HTMLElement
  loading: HTMLElement
  go: HTMLElement
  cluster?: HTMLButtonElement
}

function badges(place: LandmarkInfo) {
  const result = []
  if (place.id === 'mechanical') result.push(el('span','map-badge activity','🎓 课堂'))
  if (place.id === 'bike_start') result.push(el('span','map-badge activity','🚲 起点'))
  if (canEnter(place)) result.push(el('span', 'map-badge enterable', '可进室内'))
  if (place.protected) result.push(el('span', 'map-badge protected', '文保保护'))
  return result
}

/** Merge the closest overlapping markers in screen space. Only the temporary
 * pill uses a centroid. A landmark's own projected coordinates never change. */
function groupPins(entries: Destination[], width: number, height: number) {
  const groups = entries.map(entry => ({ point: entry.point, members: [entry] }))
  while (groups.length > 1) {
    let nearest = 1, first = -1, second = -1
    for (let a = 0; a < groups.length; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        const x = (groups[a].point[0] - groups[b].point[0]) * width / 100
        const y = (groups[a].point[1] - groups[b].point[1]) * height / 100
        const distance = Math.max(Math.abs(x) / 38, Math.abs(y) / 30)
        if (distance < nearest) {
          nearest = distance
          first = a
          second = b
        }
      }
    }
    if (first < 0) break
    const a = groups[first], b = groups.splice(second, 1)[0]
    const weight = b.members.length / (a.members.length + b.members.length)
    a.point = [a.point[0] + (b.point[0] - a.point[0]) * weight, a.point[1] + (b.point[1] - a.point[1]) * weight]
    a.members.push(...b.members)
  }
  return groups
}

export function createTeleportMapDrawer(
  context: Context, setPlace: (name: string) => void, colliderReady?: IWorldSystem['getChunkColliderReady'],
) {
  const { bus, state, on, open, signal } = context
  const facing = localFacing(bus)
  const element = modal(context, '地标传送', 'map-drawer')
  const filters = el('div', 'map-filters')
  let category: Category = 'all'
  let indoors = false
  const tabs = segment('地标分类', categories, next => {
    category = next
    applyFilters()
  }, 'map-categories')
  const searchBox = el('div', 'map-search-box')
  const search = el('input', 'map-search')
  search.type = 'search'
  search.placeholder = '搜索地标或简介'
  search.maxLength = 64
  label(search, search.placeholder)
  search.oninput = () => applyFilters()
  search.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    if (filtered.length === 1) filtered[0].row.click()
    else filtered[0]?.item.firstElementChild?.scrollIntoView?.({ block: 'nearest' })
  }
  searchBox.append(icon('search'), search)
  const indoor = button('可进室内', 'map-indoor-filter', () => {
    indoors = !indoors
    applyFilters()
  }, 'door')
  filters.append(tabs.element, searchBox, indoor)

  const body = el('div', 'map-body')
  const stage = el('div', 'map-stage')
  const camera = createMapViewport(signal, onView)
  const { viewport, chart } = camera
  const arenaLayer = el('div', 'map-arena-layer')
  const arenaRing = el('div', 'map-arena-ring')
  const arenaTag = el('span', 'map-arena-tag')
  arenaLayer.append(arenaRing)
  const area = el('div', 'map-pins')
  const clusters = el('div', 'map-clusters')
  const others = el('div', 'map-others')
  const player = el('span', 'map-player')
  player.append(el('span', 'map-player-fov'), el('span', 'map-player-arrow'))
  label(player, '我的位置')
  chart.append(arenaLayer, area, clusters, others, player)
  const compass = el('span', 'compass', 'N ↑')
  label(compass, '上北下南')
  const scale = el('div', 'map-scale')
  const scaleLabel = el('span', 'map-scale-label')
  scale.append(el('span', 'map-scale-bar'), scaleLabel)
  const tooltip = el('div', 'map-tooltip')
  tooltip.setAttribute('role', 'tooltip')
  tooltip.hidden = true
  viewport.append(compass, scale, arenaTag, tooltip)
  const bar = el('div', 'map-toolbar')
  const key = el('div', 'map-key')
  key.append(el('span', 'key-player', '我'), el('span', 'key-peer', '同学'))
  bar.append(key, camera.tools)
  stage.append(viewport, bar)

  const catalog = el('div', 'map-catalog')
  const heading = el('div', 'map-summary')
  const count = el('strong', 'map-count')
  count.setAttribute('aria-live', 'polite')
  const policyText = el('span', 'map-policy')
  const hint = el('span', 'map-hint', '点编号定位，点名称传送')
  heading.append(count, hint, policyText)
  const list = el('div', 'destinations')
  const empty = el('div', 'map-empty')
  empty.append(el('p', '', '没有符合条件的地标'), button('清空筛选', 'quiet', () => {
    category = 'all'
    indoors = false
    search.value = ''
    applyFilters()
    search.focus()
  }))
  catalog.append(heading, list, empty)
  body.append(stage, catalog)
  element.append(filters, body)

  let places: LandmarkInfo[] = []
  let entries: Destination[] = []
  let filtered: Destination[] = []
  let project = projection([])
  let spans = { spanX: 1430, spanZ: 910 }
  let position: Vec3 = [0, 0, 0]
  let closest: Destination | undefined
  let active: Destination | undefined
  let players: RemotePlayerState[] = []
  let restriction = ''
  let arenaKey = ''
  const dots = new Map<string, HTMLElement>()
  const chunks = new Map<string, Set<string>>()
  const pills = new Map<HTMLButtonElement, Point>()

  function activeArena() {
    if (state.gameplay.mode !== 'hide-and-seek') return
    const id = state.gameplay.hideSeek.arenaId ?? DEFAULT_ARENA_ID
    const arena = state.hideSeekArenas?.find(a => a.id === id) ?? DEFAULT_HIDE_SEEK_ARENAS.find(a => a.id === id)
    return arena?.id === 'full-campus' ? undefined : arena
  }

  function withinArena(place: LandmarkInfo) {
    return life(state) === 'ghost' || canLandInArena(place.position, activeArena())
  }

  function drawArena() {
    const arena = activeArena()
    arenaTag.hidden = arenaLayer.hidden = !arena
    if (!arena) return
    place(arenaRing, project(arena.center))
    arenaRing.style.width = arena.radius * 200 / spans.spanX + '%'
    arenaRing.style.height = arena.radius * 200 / spans.spanZ + '%'
    arenaRing.dataset.arena = arena.id
    arenaTag.textContent = arena.name + ' · 半径 ' + arena.radius + 'm'
  }

  function drawPlayers() {
    if (state.panel !== 'map') return
    const visible = new Set<string>()
    const viewer = life(state)
    for (const remote of players) {
      if (remote.peerId === state.session.localId) continue
      const flags = peerVisibility(state.gameplay, state.session.localId, viewer, position, remote, state.hasLineOfSight)
      if (!flags.mapDot) continue
      visible.add(remote.peerId)
      let dot = dots.get(remote.peerId)
      if (!dot) {
        dot = el('span', 'map-peer')
        others.append(dot)
        dots.set(remote.peerId, dot)
      }
      label(dot, remote.nickname)
      dot.classList.toggle('map-ghost', flags.lifeState === 'ghost')
      place(dot, project(remote.pose.position))
    }
    for (const [id, dot] of dots) {
      if (visible.has(id)) continue
      dot.remove()
      dots.delete(id)
    }
  }

  function drawTooltip() {
    tooltip.hidden = true
    if (!active || active.item.hidden) return
    const { left, top, zoom } = camera.view
    const x = left + zoom * active.point[0], y = top + zoom * active.point[1]
    if (x < 0 || x > 100 || y < 0 || y > 100) return
    tooltip.hidden = false
    tooltip.style.setProperty('--anchor', x + '%')
    tooltip.style.top = y + '%'
    // Where both sides have space, open away from the heading arrow.
    const playerY = top + zoom * project(position)[1]
    const room = Math.min(50, 10000 / (viewport.clientHeight || 400))
    tooltip.classList.toggle('below', y < room || (y <= 100 - room && playerY <= y))
    const meta = el('span', 'destination-meta')
    meta.append(...badges(active.place), el('span', '', active.distance.textContent ?? ''))
    if (!active.loading.hidden) meta.append(el('span', 'map-loading', '加载中'))
    if (active.row.disabled) meta.append(el('span', 'blocked', withinArena(active.place) ? restriction : '区域外'))
    tooltip.replaceChildren(el('strong', '', active.place.name), meta)
  }

  function highlight(next?: Destination) {
    for (const entry of [active, next]) {
      if (!entry) continue
      entry.pin.classList.toggle('is-hovered', entry === next)
      entry.item.classList.toggle('is-hovered', entry === next)
      entry.cluster?.classList.toggle('is-hovered', entry === next)
    }
    active = next
    drawTooltip()
  }

  function fitPills() {
    if (!pills.size) return
    const [x, y] = project(position)
    const width = viewport.clientWidth * camera.view.zoom / 100
    const height = viewport.clientHeight * camera.view.zoom / 100
    for (const [pill, point] of pills) {
      // Give the count more padding on the side occupied by the player.
      // The pill and arrow both keep their exact anchor.
      const dx = (x - point[0]) * width
      const near = Math.abs(dx) < 21 && Math.abs(y - point[1]) * height < 19
      pill.classList.toggle('player-left', near && dx <= 0)
      pill.classList.toggle('player-right', near && dx > 0)
    }
  }

  function drawGroups() {
    pills.clear()
    clusters.replaceChildren()
    const { zoom } = camera.view
    const width = (viewport.clientWidth || 640) * zoom
    const height = (viewport.clientHeight || 640 * spans.spanZ / spans.spanX) * zoom
    for (const entry of entries) {
      entry.cluster = undefined
      entry.pin.hidden = entry.item.hidden
      entry.pin.classList.remove('tight')
    }
    if (zoom >= 1.8) {
      // Even at 4× some pairs are only 13 m apart. Reduce the glyph, never
      // the coordinate precision. Every pin also has a full-size list button.
      for (const a of filtered) {
        const tight = filtered.some(b => a !== b && Math.hypot(
          (a.point[0] - b.point[0]) * width / 100, (a.point[1] - b.point[1]) * height / 100,
        ) < 21)
        a.pin.classList.toggle('tight', tight)
      }
      return
    }
    for (const { members, point } of groupPins(filtered, width, height)) {
      if (members.length < 2) continue
      const pill = button('+' + members.length, 'map-cluster', () => {
        highlight()
        camera.focus(point, 3)
        viewport.focus({ preventScroll: true })
      })
      label(pill, '展开 ' + members.length + ' 处地标 · ' + members.map(m => m.place.name).join('、'))
      place(pill, point)
      pill.classList.toggle('is-hovered', !!active && members.includes(active))
      pill.classList.toggle('outside', members.every(m => !withinArena(m.place)))
      clusters.append(pill)
      pills.set(pill, point)
      for (const entry of members) {
        entry.pin.hidden = true
        entry.cluster = pill
      }
    }
    fitPills()
  }

  function onView(view: MapView, regroup: boolean) {
    const span = spans.spanX / view.zoom
    const meters = pickScaleMeters(span)
    scale.style.width = meters * 100 / span + '%'
    scaleLabel.textContent = meters + 'm'
    if (regroup) drawGroups()
    drawTooltip()
  }

  function updateAvailability() {
    const arena = activeArena()
    const key = (arena?.id ?? '') + '/' + life(state)
    for (const entry of entries) {
      const { pin, row, go, item, place } = entry
      const outside = !withinArena(place)
      const disabled = outside || !!restriction
      item.classList.toggle('outside', outside)
      row.disabled = pin.disabled = disabled
      const action = outside ? '区域外' : restriction ? '锁定' : '传送'
      if (go.textContent !== action) go.textContent = action
      const reason = outside ? '超出活动区域' : restriction
      const text = [place.name, place.subtitle, canEnter(place) ? '可进室内' : '', place.protected ? '文保保护' : '',
        entry.distance.textContent, entry.loading.hidden ? '' : '加载中', reason].filter(Boolean).join(' · ')
      if (pin.title !== text) {
        pin.title = row.title = text
        row.setAttribute('aria-label', text)
        pin.setAttribute('aria-description', text)
      }
    }
    if (arenaKey !== key) {
      arenaKey = key
      drawGroups()
      drawArena()
    }
    drawTooltip()
  }
  function setTeleportPolicy(policy: TeleportPolicy) {
    const next = !policy.allowed ? policy.reason || '当前仅可预览'
      : policy.cooldownRemainingSec > 0 ? '传送冷却中 · ' + Math.ceil(policy.cooldownRemainingSec) + 's' : ''
    if (next === restriction) return
    restriction = next
    policyText.textContent = restriction
    policyText.hidden = !restriction
    hint.hidden = !!restriction
    updateAvailability()
  }

  function isLoading({ position: [x, , z], chunkId }: LandmarkInfo) {
    if (colliderReady) return !colliderReady(x, z)
    // On legacy boot every chunk is already present. With incremental
    // delivery, track the public campus mesh IDs, including the west alias.
    return chunks.has(chunkId) && !chunks.get(chunkId)?.size
  }

  function updateMetrics() {
    let changed = false
    for (const entry of entries) {
      const [x, , z] = entry.place.position
      const text = '距离 ' + Math.round(Math.hypot(x - position[0], z - position[2])) + 'm'
      if (text !== entry.distance.textContent) {
        entry.distance.textContent = text
        changed = true
      }
      const loading = isLoading(entry.place)
      if (entry.loading.hidden === loading) {
        entry.loading.hidden = !loading
        entry.pin.classList.toggle('streaming', loading)
        changed = true
      }
    }
    if (changed) updateAvailability()
  }

  function trackChunk(id: string, added: boolean) {
    const [, part] = /^campus\/([^/]+)\//.exec(id) ?? []
    if (!part) return
    const chunk = part === 'west' ? 'yuelu_academy' : part
    const ids = chunks.get(chunk) ?? new Set<string>()
    if (added) ids.add(id)
    else ids.delete(id)
    chunks.set(chunk, ids)
    if (state.panel === 'map') updateMetrics()
  }

  function updateArrowTransform() {
    const yaw = facing.lockedYaw ?? facing.yaw
    player.style.transform = 'translate(-50%, -50%) rotate(' + -yaw + 'rad) scale(var(--marker-scale))'
  }

  function updatePosition(next: Vec3) {
    const moved = position[0] !== next[0] || position[2] !== next[2]
    position = next
    let nearest: Destination | undefined
    let distanceSq = Infinity
    for (const entry of entries) {
      const [x, , z] = entry.place.position
      const d = (x - next[0]) ** 2 + (z - next[2]) ** 2
      if (d < distanceSq) {
        distanceSq = d
        nearest = entry
      }
    }
    if (nearest && nearest !== closest) {
      closest?.row.removeAttribute('aria-current')
      closest?.pin.classList.remove('here')
      closest = nearest
      closest.row.setAttribute('aria-current', 'location')
      setPlace(closest.place.name)
    }
    if (state.panel === 'map') {
      place(player, project(position))
      if (moved) fitPills()
      closest?.pin.classList.toggle('here', distanceSq < 100)
      updateArrowTransform()
      updateMetrics()
    }
  }

  function applyFilters() {
    tabs.select(category)
    pressed(indoor, indoors)
    highlight()
    const query = search.value.trim().toLowerCase()
    filtered = entries.filter(({ place, item, row }) => {
      const matches = (category === 'all' || category === (place.category ?? legacy[place.id]))
        && (!indoors || canEnter(place))
        && (place.name + ' ' + place.subtitle).toLowerCase().includes(query)
      item.hidden = row.hidden = !matches
      return matches
    })
    list.scrollTop = 0
    count.textContent = filtered.length + ' 处地标'
    empty.hidden = filtered.length > 0
    list.hidden = !empty.hidden
    camera.reset()
    drawGroups()
    if (filtered.length === 1) {
      camera.focus(filtered[0].point, 2.5)
      highlight(filtered[0])
    }
  }

  function destination(placeInfo: LandmarkInfo, i: number): Destination {
    const point = project(placeInfo.position)
    const index = String(i + 1).padStart(2, '0')
    const travel = () => {
      if (state.panel !== 'map' || restriction || !withinArena(placeInfo) || entry.item.hidden) return
      open(null)
      bus.emit('world:teleport', placeInfo.id)
    }
    const pin = button(index, 'map-pin', travel)
    const row = button(placeInfo.name, 'destination', travel)
    const item = el('div', 'destination-item')
    const locate = button(index, 'destination-locate', () => {
      camera.focus(point, 4)
      highlight(entry)
    })
    label(locate, '定位' + placeInfo.name)
    const distance = el('span', 'destination-dist')
    const loading = el('span', 'map-loading', '加载中')
    loading.hidden = true
    const go = el('span', 'destination-go', '传送')
    const entry: Destination = { place: placeInfo, point, pin, item, row, distance, loading, go }
    pin.dataset.landmark = row.dataset.landmark = placeInfo.id
    pin.dataset.category = item.dataset.category = placeInfo.category ?? legacy[placeInfo.id] ?? ''
    label(pin, '传送至' + placeInfo.name)
    place(pin, point)
    area.append(pin)
    const meta = el('span', 'destination-meta')
    meta.append(...badges(placeInfo), distance, loading)
    if (placeInfo.subtitle) row.append(el('small', 'destination-sub', placeInfo.subtitle))
    row.append(meta, go)
    item.append(locate, row)
    list.append(item)
    const show = () => highlight(entry)
    const hide = () => { if (active === entry) highlight() }
    if (!window.matchMedia?.('(hover: none)').matches) {
      pin.onmouseenter = item.onmouseenter = show
      pin.onmouseleave = item.onmouseleave = hide
    }
    row.onfocus = locate.onfocus = show
    pin.onfocus = () => {
      const { left, top, zoom } = camera.view
      const x = left + zoom * point[0], y = top + zoom * point[1]
      if (x < 2 || x > 98 || y < 3 || y > 97) camera.focus(point, zoom)
      show()
    }
    pin.onblur = row.onblur = locate.onblur = hide
    return entry
  }

  function rebuild() {
    list.replaceChildren()
    area.replaceChildren()
    closest = active = undefined
    places = state.landmarks.length ? state.landmarks : fallback
    const minimap = state.minimap
    project = projection(places, minimap?.bounds)
    spans = mapSpans(places, minimap?.bounds)
    const withImage = !!minimap?.url && hasValidBounds(minimap.bounds)
    chart.classList.toggle('has-minimap', withImage)
    chart.style.backgroundImage = withImage ? 'url("' + resolveMinimapUrl(minimap.url) + '")' : ''
    viewport.style.aspectRatio = chart.style.aspectRatio = spans.spanX + ' / ' + spans.spanZ
    viewport.style.setProperty('--map-ratio', String(spans.spanX / spans.spanZ))
    if (!colliderReady && chunks.size) {
      for (const place of places) {
        if (place.chunkId && !chunks.has(place.chunkId)) chunks.set(place.chunkId, new Set())
      }
    }
    entries = places.map(destination)
    policyText.hidden = !restriction
    applyFilters()
    updateMetrics()
    updateAvailability()
    drawArena()
    updatePosition(position)
    drawPlayers()
  }

  function refresh() {
    updatePosition(position)
    updateAvailability()
    drawPlayers()
  }
  function pause() {
    camera.pause()
    highlight()
  }
  on('world:collider-added', ({ id }) => trackChunk(id, true))
  on('world:collider-removed', id => trackChunk(id, false))
  on('physics:player', p => updatePosition(p.position))
  on('physics:teleported', updatePosition)
  on('controls:look', ({ yawDelta }) => {
    if (!Number.isFinite(yawDelta)) return
    if (state.ready && !state.panel && !state.chatOpen) facing.yaw += yawDelta
    if (state.panel === 'map') updateArrowTransform()
  })
  on('world:teleport', id => {
    const dest = places.find(item => item.id === id)
    if (!dest || restriction || !withinArena(dest) || isLoading(dest)) return
    const dx = dest.position[0] - dest.lookAt[0]
    const dz = dest.position[2] - dest.lookAt[2]
    if (Math.hypot(dx, dz) > 1e-4) facing.yaw = Math.atan2(dx, dz)
    if (state.panel === 'map') updateArrowTransform()
    // Only physics:player / physics:teleported can move the arrow.
  })
  on('network:players', next => {
    players = next
    drawPlayers()
  })
  rebuild()
  return { element, rebuild, refresh, setTeleportPolicy, pause }
}
