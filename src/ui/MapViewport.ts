import { button, el, group, label } from './dom'

/** Coordinates and offsets are percentages of the unscaled chart. */
export type Point = [number, number]
export interface MapView { zoom: number; left: number; top: number }
const overview: MapView = { zoom: 1, left: 0, top: 0 }
const center: Point = [50, 50]
const clampZoom = (zoom: number) => Math.min(4, Math.max(1, zoom))

/** Keep the original map point under the cursor or moving finger midpoint.
 * The lower bound on each translation keeps the opposite edge in view. */
export function moveView(view: MapView, zoom: number, from = center, to = from): MapView {
  zoom = clampZoom(zoom)
  const offset = (before: number, after: number, old: number) =>
    Math.max(100 * (1 - zoom), Math.min(0, after - (before - old) * zoom / view.zoom))
  return { zoom, left: offset(from[0], to[0], view.left), top: offset(from[1], to[1], view.top) }
}

export function createMapViewport(signal: AbortSignal, changed: (view: MapView, regroup: boolean) => void) {
  const viewport = el('div', 'map-viewport')
  viewport.tabIndex = 0
  viewport.setAttribute('role', 'group')
  viewport.setAttribute('aria-label', '湖南大学校园地图，方向键平移，加减键缩放，Home 全局复位')
  const chart = el('div', 'map-chart')
  viewport.append(chart)
  const tools = group('地图缩放', 'map-zoom')
  const minus = button('−', 'map-zoom-out', () => zoomBy(-.5))
  const plus = button('+', 'map-zoom-in', () => zoomBy(.5))
  label(minus, '缩小地图')
  label(plus, '放大地图')
  const value = el('span', 'map-zoom-value')
  const fit = button('全局复位', 'map-fit', () => apply(overview, true), 'restore')
  tools.append(minus, value, plus, fit)
  let view = overview

  function apply(next: MapView, smooth = false) {
    const regroup = view.zoom !== next.zoom
    view = next
    const { zoom, left, top } = view
    viewport.dataset.zoom = String(zoom)
    viewport.classList.toggle('can-pan', zoom > 1)
    chart.classList.toggle('is-animating', smooth)
    chart.style.transform = 'translate(' + left + '%, ' + top + '%) scale(' + zoom + ')'
    // Only glyph sizes are counter-scaled. All centres and the arena stay
    // in the background image's original, continuous coordinate system.
    chart.style.setProperty('--marker-scale', String(1 / zoom))
    value.textContent = Number(zoom.toFixed(2)) + '×'
    minus.disabled = zoom <= 1
    plus.disabled = zoom >= 4
    changed(view, regroup)
  }
  function zoomBy(delta: number) {
    apply(moveView(view, view.zoom + delta), true)
  }
  function focus(point: Point, zoom: number) {
    apply(moveView(overview, zoom, point, center), true)
  }
  function relative([x, y]: Point): Point {
    const rect = viewport.getBoundingClientRect()
    return [(x - rect.left) * 100 / rect.width, (y - rect.top) * 100 / rect.height]
  }
  viewport.addEventListener('wheel', event => {
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1
    const zoom = view.zoom * Math.exp(-event.deltaY * unit * .0025)
    apply(moveView(view, zoom, relative([event.clientX, event.clientY])), true)
  }, { signal, passive: false })

  const pointers = new Map<number, Point>()
  let dragged = false
  function pause() {
    for (const id of pointers.keys()) if (viewport.hasPointerCapture?.(id)) viewport.releasePointerCapture(id)
    pointers.clear()
    viewport.classList.remove('dragging')
    dragged = false
  }
  viewport.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return
    if (!pointers.size) dragged = false
    pointers.set(event.pointerId, [event.clientX, event.clientY])
    if (pointers.size === 2) {
      dragged = true
      for (const id of pointers.keys()) viewport.setPointerCapture?.(id)
    } else {
      // Capturing a tap on the pin itself preserves its native click.
      const target = event.target as Element
      target.setPointerCapture?.(event.pointerId)
    }
  }, { signal })
  viewport.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId)
    if (!previous) return
    const next: Point = [event.clientX, event.clientY]
    if (!dragged && Math.hypot(next[0] - previous[0], next[1] - previous[1]) < 4) return
    dragged = true
    viewport.classList.add('dragging')
    pointers.set(event.pointerId, next)
    const other = [...pointers.values()].find(point => point !== next)
    if (!other) {
      apply(moveView(view, view.zoom, relative(previous), relative(next)))
      return
    }
    const distance = (p: Point) => Math.max(1, Math.hypot(p[0] - other[0], p[1] - other[1]))
    const midpoint = (p: Point) => relative([(p[0] + other[0]) / 2, (p[1] + other[1]) / 2])
    apply(moveView(view, view.zoom * distance(next) / distance(previous), midpoint(previous), midpoint(next)))
  }, { signal })
  const release = (event: PointerEvent) => {
    if (event.type === 'lostpointercapture' && event.target !== viewport) return
    pointers.delete(event.pointerId)
    if (!pointers.size) viewport.classList.remove('dragging')
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    viewport.addEventListener(type, release, { signal })
  }
  viewport.addEventListener('click', event => {
    if (dragged && event.detail !== 0) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, { signal, capture: true })
  viewport.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    switch (event.key) {
      case '+': case '=': zoomBy(.5); break
      case '-': zoomBy(-.5); break
      case 'Home': apply(overview, true); break
      case 'ArrowLeft': apply(moveView(view, view.zoom, center, [62, 50]), true); break
      case 'ArrowRight': apply(moveView(view, view.zoom, center, [38, 50]), true); break
      case 'ArrowUp': apply(moveView(view, view.zoom, center, [50, 62]), true); break
      case 'ArrowDown': apply(moveView(view, view.zoom, center, [50, 38]), true); break
      default: return
    }
    event.preventDefault()
  }, { signal })
  window.addEventListener('blur', pause, { signal })
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => {
      if (viewport.clientWidth) changed(view, true)
    })
    observer.observe(viewport)
    signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  }
  signal.addEventListener('abort', pause, { once: true })
  return {
    viewport, chart, tools, pause, focus,
    get view() { return view },
    reset: () => apply(overview),
  }
}
