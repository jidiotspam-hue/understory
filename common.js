// Understory /aidiotic
const $ = (selector) => document.querySelector(selector)
const escapeText = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c],
  )
const paths = {
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  back: 'M20 12H4m7-7-7 7 7 7',
  home: 'M3 10 12 3l9 7v10H15v-7H9v7H3Z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list: 'M3 5h3m4 0h11M3 12h3m4 0h11M3 19h3m4 0h11',
  filter: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  search: 'M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0M15 15l6 6',
  heart: 'M12 21C10 19 2 14 2 8a5.4 5.4 0 0 1 10-2 5.4 5.4 0 0 1 10 2c0 6-8 11-10 13Z',
  eye: 'M3 3l18 18M9 5Q16 3 22 12l-3 4M5 8l-3 4q6 9 14 6M10 10a3 3 0 0 0 4 4',
  settings:
    'M10 2h4l.6 2.6 2 .9 2.5-1.1 2.1 3.7-2.1 1.8v4.2l2.1 1.8-2.1 3.7-2.5-1.1-2 .9L14 22h-4l-.6-2.6-2-.9-2.5 1.1-2.1-3.7 2.1-1.8V9.9L2.8 8.1l2.1-3.7 2.5 1.1 2-.9ZM15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 1 0 7 0',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  close: 'M5 5l14 14M19 5 5 19',
  play: 'M6 4v16l14-8Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  next: 'M5 5v14l11-7ZM19 5v14',
  prev: 'M19 5v14L8 12ZM5 5v14',
  volume: 'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8m3-11q6 7 0 14',
  muted: 'M3 9h4l5-5v16l-5-5H3ZM16 9l6 6m0-6-6 6',
  full: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  pip: 'M21 9V4H3v16h6m3-8h10v8H12z',
  theater: 'M2 5h20v14H2Z',
  check: 'M4 12l5 5L20 6',
  folder: 'M2 5h8l2 3h10v12H2Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
}
function icon(name) {
  return (
    '<svg aria-hidden="true" class="icon ' +
    name +
    '" viewBox="0 0 24 24"><path d="' +
    paths[name] +
    '"/></svg>'
  )
}
const emblem =
  '<svg aria-hidden="true" viewBox="0 0 44 48" fill="currentColor"><path d="M22 46C21 31 25 19 37 5c-12 4-20 15-17 25C14 19 9 18 3 17c1 10 7 15 16 17l1 12Zm1-7c6-2 14-3 18-18-10 2-16 8-18 18ZM15 18C17 10 12 5 8 2c-2 7 1 13 7 16Z"/></svg>'
function pref(key, fallback = '') {
  try {
    return localStorage.getItem('understory_' + key) ?? fallback
  } catch {
    return fallback
  }
}
function save(key, value) {
  try {
    localStorage.setItem('understory_' + key, value)
    return true
  } catch {
    return false
  }
}
function theme(light) {
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
}
try {
  theme(pref('theme', localStorage.getItem('understory-theme')) === 'light')
} catch {
  theme(false)
}
document.querySelectorAll('[data-icon]').forEach((i) => (i.outerHTML = icon(i.dataset.icon)))
document.querySelectorAll('.emblem').forEach((i) => (i.innerHTML = emblem))
document.body.insertAdjacentHTML(
  'beforeend',
  '<section id="notes" hidden><article><small>Reading list</small><h1>Field notes</h1><hr><h2>Forest ecology</h2><p>Canopy structure and the distribution of light</p><p>Seasonal changes in the forest floor</p><p>Field observations and species identification</p><button data-do="restore">Back to notes</button></article></section>',
)
function mask(on) {
  for (const el of document.body.children) if (el.id !== 'notes') el.inert = on
  $('#notes').hidden = !on
  document.title = on ? 'Field notes' : 'Understory'
  if (on) $('#notes button').focus()
}
function clock(seconds) {
  let n = Math.floor(Number.isFinite(seconds) ? Math.max(0, seconds) : 0)
  return [Math.floor(n / 3600) || null, Math.floor(n / 60) % 60, n % 60]
    .filter((x) => x !== null)
    .map((x, i) => (i ? String(x).padStart(2, '0') : x))
    .join(':')
}
const onDisk = location.protocol === 'file:'
const targetOrigin = onDisk ? '*' : location.origin
function validBase(input) {
  try {
    const u = new URL(input)
    if (u.username || u.password || u.search || u.hash) return ''
    if (
      u.protocol !== 'https:' &&
      !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    )
      return ''
    return u.href.replace(/\/*$/, '/')
  } catch {
    return ''
  }
}
