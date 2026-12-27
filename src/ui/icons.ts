export const sportIcon = { football: '⚽', basketball: '🏀' }

// Small, local outline icons keep the controls legible without an icon font.
const strokes = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  door: 'M3 21h18M5 21V4l10-2v19M15 5h4v16m-8-9h.01',
  close: 'M6 6l12 12M6 18L18 6',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  next: 'm9 5 7 7-7 7',
  check: 'M4 12l5 5 11-11',
  edit: 'M4 15 16 3l5 5L9 20l-6 1zM13 6l5 5',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0Z',
  people: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20a7 6 0 0 1 14 0ZM17 5a3 3 0 0 1 0 6m1 3q4 1 4 6',
  upload: 'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5',
  play: 'M6 3l14 9L6 21z',
  ticket: 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM9 6v2m0 3v2m0 3v2',
  location: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  map: 'M2 5l7-2 6 3 7-2v15l-7 2-6-3-7 2zM9 3v15m6-12v15',
  copy: 'M8 8h12v13H8zM4 16V3h12',
  exit: 'M12 3H4v18h8m3-14 5 5-5 5m-6-5h11',
  settings: 'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  chat: 'M3 5q0-2 2-2h14q2 0 2 2v11q0 2-2 2H9l-6 4zM7 9h10M7 13h6',
  send: 'M2 10 22 2l-8 20-3-9zm9 3L22 2',
  face: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 10v1m8-1v1m-8 4q4 4 8 0',
  jump: 'M4 21h16M12 16V3m-7 7 7-7 7 7',
  primary: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 1v6m0 10v6M1 12h6m10 0h6M12 12h.01',
  secondary: 'M3 11l8-8h10v10l-8 8H3zM8 13h8m-4-4v8',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  lock: 'M4 10h16v11H4zm3 0V7a5 5 0 0 1 10 0v3m-5 4v3',
  whistle: 'M12 6h10v5h-5a7 7 0 1 1-7-5h2m1 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  box: 'M12 2 2 7v10l10 5 10-5V7zM2 7l10 5 10-5m-10 5v10M7 5l10 5',
  restore: 'M3 10a9 9 0 1 1 2 8m-2-8V4m0 6h6',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1v2M1 12h2m9 9v2m9-11h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  crown: 'M3 6l5 5 4-8 4 8 5-5-2 11H5zM6 21h12',
  sparkle: 'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM19 2v6m-3-3h6',
  c4: 'M4 8h16v12H4zm4 0v12m8-12v12M8 4c5-4 8-1 8 4M8 12h8',
  rpg: 'M6 13l10-10h5v5L11 18Zm-1 3-3 5 5-3m2-8-5 1-2 3 5-1m7 2-1 5-3 2 1-5M14 6l4 4',
  grenade: 'M18 14a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM8 7V3h7v4m0-4 6 8M4 14h14m-7-7v14',
}

export type Icon = keyof typeof strokes

export function icon(name: Icon): HTMLElement {
  const svg = document.createElement('span')
  svg.className = 'icon icon-' + name
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" '
    + 'stroke-linecap="round" stroke-linejoin="round"><path d="' + strokes[name] + '"/></svg>'
  return svg
}
