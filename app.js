'use strict'
const sheet = $('#sheet'),
  panel = $('#panel'),
  screenDialog = $('#screen'),
  results = $('#results'),
  search = $('#search-input')
const esc = escapeText
let standby,
  vault,
  relay,
  items = [],
  view = [],
  groups = [],
  cursor = 0,
  selected,
  playing,
  deadline,
  tick,
  toastTimer
let mode = 'home',
  query = '',
  sort = 'default',
  group = 'flat',
  filters = {},
  list = pref('layout') === 'list'
let favorites = new Set(),
  progress = new Map(),
  resume = false,
  thumbs = false
const labels = {
  actor: 'Performer',
  creator: 'Creator',
  franchise: 'Collection',
  type: 'Type',
  resolution: 'Resolution',
  length: 'Duration',
  tags: 'Tags',
  characters: 'Characters',
  poses: 'Poses',
  outfit: 'Outfit',
  setting: 'Setting',
}
const sorts = {
  default: 'Curated order',
  'top-picks': 'Top picks',
  creator: 'Creator A–Z',
  'title-asc': 'Title A–Z',
  franchise: 'Collection A–Z',
  duration: 'Longest first',
}
const grouping = {
  flat: 'Flat grid',
  type: 'By type',
  franchise: 'By collection',
  creator: 'By creator',
}
let options = {}
function toast(text) {
  const target = $('#toast')
  clearTimeout(toastTimer)
  if (sheet.open) sheet.append(target)
  else document.body.append(target)
  target.textContent = text
  target.hidden = false
  toastTimer = setTimeout(() => (target.hidden = true), 2100)
}
// Browsers do not allow cross-file workers on file: URLs. Only the static
// double-click edition loads the same decoder on the document thread.
function diskSession() {
  let secret
  function load(src) {
    return new Promise((ok, fail) => {
      const script = document.createElement('script')
      script.src = src
      script.onload = ok
      script.onerror = fail
      document.head.append(script)
    })
  }
  return {
    end() {
      secret = null
    },
    async send({ pass, blob }) {
      if (typeof decryptVault === 'undefined') await load('vault.js')
      if (blob) return { info: await decryptVault(blob, secret) }
      if (!window.ENCRYPTED_VAULT) await load('data.js')
      secret = pass
      return { items: await decryptVault(window.ENCRYPTED_VAULT, pass) }
    },
  }
}
function workerSession() {
  if (onDisk) return diskSession()
  const w = new Worker('vault.js'),
    pending = new Map()
  let seq = 0
  function end() {
    w.terminate()
    for (const job of pending.values()) job.reject()
    pending.clear()
  }
  let alive = true
  w.onerror = () => {
    alive = false
    end()
  }
  w.onmessage = ({ data }) => {
    const job = pending.get(data.id)
    if (job) data.error ? job.reject() : job.resolve(data)
    pending.delete(data.id)
  }
  return {
    end,
    send: (data) =>
      new Promise((resolve, reject) => {
        if (!alive) return reject()
        const id = ++seq
        pending.set(id, { resolve, reject })
        w.postMessage({ ...data, id })
      }),
  }
}
const fold = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
function duration(s) {
  if (/^\d+(:\d+){1,2}$/.test(s)) return s.split(':').reduce((n, v) => n * 60 + Number(v), 0)
  if (/^\d+[hm]/.test(s))
    return (
      Number(s.match(/(\d+)h/)?.[1] || 0) * 3600 +
      Number(s.match(/(\d+)m/)?.[1] || 0) * 60 +
      Number(s.match(/(\d+)s/)?.[1] || 0)
    )
  return 0
}
const STUDIO_NAMES_SET = new Set()
function getVideoActors(item) {
  if (!item) return []
  if (Array.isArray(item.models) && item.models.length) {
    return item.models
  }
  const actors = []
  const m = item.title && item.title.match(/\(feat\.?\s*([^)]+)\)/i)
  if (m) {
    m[1].split(/\s*(?:&|and|,)\s*/i).forEach((p) => {
      const clean = p.trim()
      if (clean && !STUDIO_NAMES_SET.has(clean.toLowerCase())) actors.push(clean)
    })
  }
  if (Array.isArray(item.characters)) {
    item.characters.forEach((c) => {
      const clean = c.trim()
      if (clean && !STUDIO_NAMES_SET.has(clean.toLowerCase()) && !clean.includes('(4K Master)')) {
        actors.push(clean)
      }
    })
  }
  if (
    item.creator &&
    !STUDIO_NAMES_SET.has(item.creator.toLowerCase()) &&
    !item.creator.includes('(4K Master)') &&
    !item.creator.includes('Studio')
  ) {
    actors.push(item.creator.trim())
  }

  const unique = []
  actors.forEach((a) => {
    let norm = a.replace(/\s*\(YoRHa.*\)/, '')
    if (!unique.some((u) => u.toLowerCase() === norm.toLowerCase())) {
      unique.push(norm)
    }
  })

  return unique
}
function indexLibrary(data) {
  const facets = Object.fromEntries(Object.keys(labels).map((k) => [k, new Map()]))
  items = data.map((v, i) => {
    const seconds = duration(v.duration)
    const res = v.resolution || ''
    const resolution =
      /4k/i.test(res) && /1080/.test(res)
        ? ''
        : /4k/i.test(res)
          ? '4K'
          : /^(\d{3,4}p)/i.exec(res)?.[1] || ''
    const actor = getVideoActors(v)
    const fields = {
      actor,
      creator: v.creator,
      franchise: v.franchiseName || v.franchise,
      type: v.typeName || v.type,
      resolution,
      length: !seconds
        ? 'Unknown'
        : seconds < 600
          ? 'Under 10 min'
          : seconds < 1800
            ? '10–30 min'
            : seconds < 3600
              ? '30–60 min'
              : '1 hour or more',
      tags: [v.userTag, ...(v.badges || [])],
      characters: v.characters,
      poses: v.poses,
      outfit: v.outfit,
      setting: v.setting,
    }
    for (const k in fields) {
      const values = [...new Set([fields[k]].flat().filter(Boolean).map(String))]
      fields[k] = values
      for (const s of values) facets[k].set(s, (facets[k].get(s) || 0) + 1)
    }
    const index = fold(
      [
        v.title,
        v.fullTitle,
        v.description,
        v.stats,
        v.duration,
        res,
        v.type,
        v.franchise,
        ...Object.values(fields).flat(),
      ].join(' '),
    )
    const seed = Array.from(v.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 17)
    return {
      ...v,
      i,
      fields,
      index,
      seconds,
      seed,
      resolution,
      local: v.directUrl?.startsWith('file:'),
      top: /top|4k/i.test(fields.tags.join(' ')),
    }
  })
  options = Object.fromEntries(
    Object.entries(facets).map(([k, m]) => [
      k,
      Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b))),
    ]),
  )
}
function activity() {
  if (!vault || !items.length) return
  if (Date.now() > deadline && !playingNow()) return lock()
  deadline = Date.now() + 900000
}
function playingNow() {
  return playing?.active && !document.hidden
}
function timer() {
  if (playingNow()) deadline = Date.now() + 900000
  if (Date.now() >= deadline) return lock()
  if ($('#remaining')) $('#remaining').textContent = clock(Math.ceil((deadline - Date.now()) / 1000))
}
for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchmove', 'pointermove'])
  addEventListener(ev, activity, { passive: true })
document.addEventListener('visibilitychange', () => {
  if (items.length) timer()
  if (document.hidden && items.length && pref('autodisguise') === 'true' && !playing) disguise()
})
window.addEventListener('pagehide', () => {
  if (vault) lock()
})
async function unlock(pass) {
  if (vault || !pass) return
  $('#error').textContent = ''
  $('#unlock').disabled = true
  $('#unlock').textContent = 'Opening…'
  let session
  try {
    vault = session = standby || workerSession()
    standby = null
    const data = await session.send({ pass })
    if (vault !== session) return
    for (const v of data.items)
      if (!v.models?.length && /studio|network/i.test(v.creator))
        STUDIO_NAMES_SET.add(v.creator.toLowerCase())
    indexLibrary(data.items)
    try {
      favorites = new Set(JSON.parse(pref('favorites', '[]')))
    } catch {}
    $('#vault-pass-input').value = ''
    $('#entry').hidden = true
    $('#library').hidden = false
    deadline = Date.now() + 900000
    tick = setInterval(timer, 1000)
    navigate('home')
    relay = new Relay(session.send, updateRelay)
    relay.check()
  } catch {
    if (session === vault || !session) {
      lock()
      $('#error').textContent = 'Couldn’t open the vault. Check your passphrase.'
      $('#vault-pass-input').focus()
    }
  } finally {
    $('#unlock').disabled = false
    $('#unlock').innerHTML = 'Unlock ' + icon('arrow')
  }
}
function lock() {
  clearInterval(tick)
  closePlayer()
  closeSheet()
  relay?.stop()
  relay = null
  standby?.end()
  standby = null
  vault?.end()
  vault = null
  scenery.disconnect()
  images.disconnect()
  items = []
  view = []
  groups = []
  options = {}
  filters = {}
  favorites.clear()
  progress.clear()
  STUDIO_NAMES_SET.clear()
  painting.clear()
  selected = null
  resume = thumbs = false
  query = search.value = ''
  sort = 'default'
  group = 'flat'
  for (const el of [results, $('#chips'), $('#total'), $('#heading'), $('#toast')]) el.replaceChildren()
  $('#toast').hidden = true
  $('#library').hidden = true
  $('#entry').hidden = false
  $('#vault-pass-input').value = ''
  window.scrollTo(0, 0)
}
function navigate(next, reset = true) {
  closeSheet()
  mode = next
  if (reset) {
    filters = {}
    query = search.value = ''
  }
  document
    .querySelectorAll('[data-nav]')
    .forEach((el) => el.setAttribute('aria-current', el.dataset.nav === mode ? 'page' : 'false'))
  $('.search-box').hidden = mode !== 'search'
  if (mode === 'search') search.focus({ preventScroll: true })
  render()
  window.scrollTo(0, 0)
}
function rank(a, b) {
  const title = () => a.title.localeCompare(b.title)
  if (sort === 'duration') return b.seconds - a.seconds
  if (sort === 'title-asc') return title()
  if (sort === 'top-picks')
    return Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || Number(b.top) - Number(a.top)
  const key = sort === 'creator' ? 'creator' : 'franchiseName'
  return (
    (a[key] || '').localeCompare(b[key] || '') ||
    (a.seriesOrder || 9999) - (b.seriesOrder || 9999) ||
    title()
  )
}
function filtered() {
  const words = fold(query).split(' ').filter(Boolean),
    active = Object.entries(filters)
  let rows = items.filter(
    (v) =>
      (mode !== 'favorites' || favorites.has(v.id)) &&
      words.every((w) => v.index.includes(w)) &&
      active.every(([k, val]) => v.fields[k].includes(val)),
  )
  if (sort !== 'default') rows.sort(rank)
  return rows
}
const images = new IntersectionObserver(
  (entries) => {
    for (const { target: img, isIntersecting } of entries)
      if (isIntersecting && img.isConnected && relay?.base && thumbs) {
        images.unobserve(img)
        const v = items[+img.closest('.card').dataset.id]
        if (v?.local) img.src = relay.base + 'thumb/' + fileName(v)
      }
  },
  { rootMargin: '50px' },
)
function observeCards(container) {
  for (const c of container.querySelectorAll('canvas')) scenery.observe(c)
  for (const img of container.querySelectorAll('img')) images.observe(img)
}
results.addEventListener(
  'error',
  (e) => {
    if (e.target.tagName === 'IMG') e.target.remove()
  },
  true,
)
function card(v) {
  const pct = progress.get(v.i)?.percent || 0
  const detail = [v.resolution, v.creator || v.franchiseName].filter(Boolean).map(esc).join(' · ')
  return `<article class="card" data-id="${v.i}">
    <button class="cover" data-do="play" aria-label="Play ${esc(v.title)}">
    <canvas aria-hidden="true" data-seed="${v.seed}"></canvas>
    ${v.local && thumbs ? '<img alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" width="464" height="261">' : ''}
    ${icon('play')}${v.seconds ? '<span class="duration">' + clock(v.seconds) + '</span>' : ''}
    <span class="progress" style="width:${pct}%"></span></button>
    <button class="fav" data-do="favorite" aria-label="Favorite" aria-pressed="${favorites.has(v.id)}">${icon('heart')}</button>
    <div class="card-copy"><div class="card-text"><button data-do="play" class="caption"><strong>${esc(v.title)}</strong><small>${detail}</small></button>
    <button class="details" data-do="details" aria-label="Details">${icon('more')}</button></div>
    <div class="card-tags">${(v.badges || []).map((tag, index) =>
      `<button type="button" data-badge="${index}">${esc(tag)}</button>`
    ).join('')}</div></div></article>`
}
function render() {
  if (!items.length) return
  scenery.disconnect()
  images.disconnect()
  results.replaceChildren()
  $('#heading').textContent = {
    home: 'Library',
    browse: 'Browse',
    favorites: 'Favorites',
    search: 'Search',
  }[mode]
  $('[data-do=layout]').innerHTML = icon(list ? 'grid' : 'list')
  const modes = $('#browse-groups')
  modes.hidden = mode !== 'browse'
  modes.innerHTML = Object.entries({
    flat: 'All videos',
    franchise: 'Collections',
    creator: 'Creators',
    type: 'Types',
  })
    .map(
      ([id, name]) =>
        '<button data-group="' + id + '" aria-pressed="' + (group === id) + '">' + name + '</button>',
    )
    .join('')
  view = filtered()
  $('#total').textContent = view.length
  $('#chips').innerHTML =
    Object.entries(filters)
      .map(([k, val]) => `<button data-remove="${k}">${esc(val)} ${icon('close')}</button>`)
      .join('') + (Object.keys(filters).length ? '<button data-do="clear">Clear all</button>' : '')
  groups = []
  const add = (title, rows, link) => {
    if (rows.length) groups.push({ title, rows, link, start: 0 })
  }
  if (mode === 'home') {
    const recent = [...progress.keys()].reverse().map((i) => items[i])
    if (resume) add('Continue watching', recent.slice(0, 4))
    const saved = view.filter((v) => favorites.has(v.id))
    if (saved.length) add('Favorites', saved.slice(0, innerWidth <= 650 ? 2 : 4), 'favorites')
    add('All videos', view, 'browse')
  } else if (group !== 'flat') {
    const by = new Map()
    for (const v of view) {
      const key = v.fields[group][0] || 'Other'
      if (!by.has(key)) by.set(key, [])
      by.get(key).push(v)
    }
    for (const [title, rows] of by) add(title, rows)
    view = groups.flatMap((g) => g.rows)
  } else add('', view)
  if (!view.length)
    results.innerHTML =
      '<div class="empty"><h2>' +
      (mode === 'favorites' && !favorites.size ? 'No favorites yet' : 'No matches') +
      '</h2>' +
      (mode === 'favorites' && !favorites.size
        ? 'Tap the heart on a video to save it here.'
        : 'Try fewer filters or a shorter search.') +
      '<br><button class="primary" data-do="reset">Browse all</button></div>'
  cursor = 0
  appendMore()
}
function appendMore() {
  let count = innerWidth > 1200 ? 24 : 16
  const fragment = document.createDocumentFragment()
  while (count > 0 && cursor < groups.length) {
    const g = groups[cursor]
    if (!g.el) {
      if (g.title) {
        const h = document.createElement('div')
        h.className = 'section-head'
        h.hidden = g.link === 'browse' && groups.length === 1
        h.innerHTML =
          '<h2>' +
          esc(g.title) +
          (mode === 'home' ? '' : '<small>' + g.rows.length + '</small>') +
          '</h2>' +
          (g.link ? '<button data-nav="' + g.link + '">See all ' + icon('arrow') + '</button>' : '')
        fragment.append(h)
      }
      g.el = document.createElement('div')
      g.el.className = 'grid' + (list ? ' rows' : '')
      fragment.append(g.el)
    }
    const batch = g.rows.slice(g.start, g.start + count)
    const t = document.createElement('template')
    t.innerHTML = batch.map(card).join('')
    observeCards(t.content)
    g.el.append(t.content)
    g.start += batch.length
    count -= batch.length
    if (g.start === g.rows.length) cursor++
  }
  results.append(fragment)
}
new IntersectionObserver(
  (entries) => {
    if (entries[0].isIntersecting) appendMore()
  },
  { rootMargin: '500px' },
).observe($('#more'))
function toggleFavorite(v) {
  const on = !favorites.has(v.id)
  if (on) favorites.add(v.id)
  else favorites.delete(v.id)
  if (!save('favorites', JSON.stringify([...favorites]))) toast('Saved for this visit only')
  for (const btn of results.querySelectorAll('[data-id="' + v.i + '"] .fav'))
    btn.setAttribute('aria-pressed', on)
  if (mode === 'favorites' || sort === 'top-picks') {
    const top = scrollY,
      count = results.querySelectorAll('.card').length
    render()
    while (cursor < groups.length && results.querySelectorAll('.card').length < count) appendMore()
    window.scrollTo(0, top)
  } else if (mode === 'home') {
    const selected = view.filter((x) => favorites.has(x.id)).slice(0, innerWidth <= 650 ? 2 : 4)
    let block = results.querySelector('[data-nav=favorites]')?.parentElement
    if (block) {
      const old = block.nextElementSibling
      for (const c of old.querySelectorAll('canvas')) scenery.unobserve(c)
      for (const img of old.querySelectorAll('img')) images.unobserve(img)
      old.remove()
      block.remove()
    }
    if (!selected.length && !progress.size)
      results.querySelector('[data-nav=browse]').parentElement.hidden = true
    if (selected.length) {
      let all = results.querySelector('[data-nav=browse]').parentElement
      all.hidden = false
      all.insertAdjacentHTML(
        'beforebegin',
        '<div class="section-head"><h2>Favorites</h2><button data-nav="favorites">See all ' +
          icon('arrow') +
          '</button></div><div class="grid' +
          (list ? ' rows' : '') +
          '">' +
          selected.map(card).join('') +
          '</div>',
      )
      observeCards(all.previousElementSibling)
    }
  }
}
function openSheet(title, html) {
  $('.sheet-head h2').textContent = title
  panel.innerHTML = html
  if (!sheet.open) sheet.showModal()
  sheet.scrollTop = 0
}
function closeSheet() {
  if (sheet.open) sheet.close()
  $('#toast').hidden = true
  $('.sheet-head h2').textContent = ''
  panel.replaceChildren()
  selected = null
}
function select(name, label, values, value) {
  return `<label class="row">${label}<select name="${name}">${Object.entries(values)
    .map(
      ([k, text]) => `<option value="${esc(k)}" ${value === k ? 'selected' : ''}>${esc(text)}</option>`,
    )
    .join('')}</select></label>`
}
function filterPanel() {
  const rows = Object.entries(labels)
    .map(([k, label]) =>
      select(
        k,
        label,
        {
          '': 'Any',
          ...Object.fromEntries(Object.entries(options[k]).map(([s, n]) => [s, s + ' (' + n + ')'])),
        },
        filters[k],
      ),
    )
    .join('')
  openSheet(
    'Filters & display',
    '<div id="filters">' +
      select('sort', 'Sort', sorts, sort) +
      select('group', 'Group', grouping, group) +
      rows +
      '<div class="actions sticky"><button data-do="clear">Reset</button><button class="primary" data-do="close" id="apply">Show ' +
      view.length +
      '</button></div></div>',
  )
}
function details(v) {
  selected = v
  const metadata = Object.entries(labels)
    .filter(([k]) => k !== 'length' && v.fields[k].length)
    .map(
      ([k, label]) =>
        '<div class="meta-row"><span>' +
        label +
        '</span><div class="actions">' +
        v.fields[k]
          .map((s, i) => `<button data-tag="${k}" data-num="${i}">${esc(s)}</button>`)
          .join('') +
        '</div></div>',
    )
    .join('')
  openSheet(
    'Details',
    `<h2>${esc(v.title)}</h2><p>${esc([v.duration, v.resolution, v.stats].filter(Boolean).join(' · '))}</p>
  <div class="actions"><button class="primary" data-do="play">${icon('play')}Play</button><button data-do="favorite">${favorites.has(v.id) ? 'Remove favorite' : 'Favorite'}</button></div>
  <p>${esc(v.description)}</p>${metadata}<details><summary>Links & access</summary>${keyActions()}
  <div class="actions"><button data-do="copyLink">Copy cloaked link</button><button data-do="copyPlayer">Copy player link</button>
  ${/^https?:/.test(v.cloakUrl) ? '<a href="' + esc(v.cloakUrl) + '" rel="noopener noreferrer" target="_blank">Open cloak</a>' : ''}</div></details>`,
  )
}
function keyActions() {
  return '<div class="actions"><button data-do="reveal">Reveal keys</button><button data-do="outer">Copy outer</button><button data-do="inner">Copy inner</button></div><p id="keys" hidden></p>'
}
function toggle(name, label, on) {
  return (
    '<label class="row">' +
    label +
    '<input type="checkbox" name="' +
    name +
    '" ' +
    (on ? 'checked' : '') +
    '></label>'
  )
}
function settings() {
  openSheet(
    'Settings',
    `<h3>Privacy</h3><div class="row">Auto-lock in <span id="remaining"></span></div>
  ${toggle('auto', 'Disguise when hidden', pref('autodisguise') === 'true')}
  ${toggle('resume', 'Resume until locked', resume)}
  ${toggle('thumbs', 'Private Mac thumbnails', thumbs)}
  ${toggle('light', 'Light appearance', document.documentElement.dataset.theme === 'light')}
  <div class="actions"><button data-do="disguise">Disguise</button><button data-do="lock">Lock vault</button></div>
  <h3>Mac relay</h3><p id="connection"></p><div class="actions"><button data-do="retry">Reconnect</button><button data-do="test">Test 1 MiB</button></div>
  <details><summary>Private connection</summary><p>Use a trusted HTTPS relay address including its private path. Only kept until lock.</p><input type="password" id="base" placeholder="HTTPS relay URL" autocomplete="off"><div class="actions"><button data-do="manual">Connect</button><button data-do="discover">Automatic</button></div></details>
  <details><summary>Archive administration</summary>${keyActions()}<div class="actions"><button data-do="batch">Copy ${view.length} cloaked links</button></div></details>`,
  )
  timer()
  updateRelay()
}
function updateRelay() {
  if (!relay) return
  if ($('#connection')) {
    $('#connection').textContent = [
      relay.reason,
      relay.base ? relay.latency + ' ms ping' : '',
      relay.testing ? 'Testing…' : relay.rate,
    ]
      .filter(Boolean)
      .join(' · ')
    $('[data-do=test]').disabled = !relay.base || relay.testing
  }
  if (thumbs && relay.base)
    for (const img of results.querySelectorAll('img:not([src])')) {
      images.unobserve(img)
      images.observe(img)
    }
  if (playing && relay.base !== playing.base && relay.base) {
    playing.base = relay.base
    send({ type: 'relay', base: relay.base })
  }
}
function send(data) {
  playing?.frame.contentWindow?.postMessage(data, targetOrigin)
}
function play(v) {
  closeSheet()
  if (playing) closePlayer()
  const frame = document.createElement('iframe')
  const top = window.scrollY
  frame.title = 'Video player'
  frame.allow = 'autoplay; fullscreen; picture-in-picture'
  frame.src = 'player.html?v=studio-1'
  playing = { frame, v, top, base: relay?.base, active: false }
  screenDialog.append(frame)
  screenDialog.showModal()
  frame.focus()
}
function closePlayer() {
  if (!playing) return
  const { top, v } = playing
  playing.frame.remove()
  playing = null
  screenDialog.close()
  if (resume && mode === 'home') {
    const already = results.querySelectorAll('.card').length
    render()
    while (cursor < groups.length && results.querySelectorAll('.card').length < already) appendMore()
  } else
    for (const el of results.querySelectorAll('[data-id="' + v.i + '"] .progress'))
      el.style.width = (progress.get(v.i)?.percent || 0) + '%'
  window.scrollTo(0, top)
}
window.addEventListener('message', ({ origin, source, data }) => {
  if (!playing || origin !== location.origin || source !== playing.frame.contentWindow) return
  const { v } = playing
  if (data.type === 'ready' && v) {
    send({
      type: 'open',
      payload: v.playerUrl.split('#v=')[1],
      title: v.title,
      base: relay.base,
      position: progress.get(v.i)?.time || 0,
      queue: view.length > 1,
    })
    if (v.local && !relay.base) relay.check(true)
  } else if (data.type === 'playing') playing.active = data.active
  else if (data.type === 'refresh') relay.check(true)
  else if (data.type === 'close') closePlayer()
  else if (data.type === 'lock') lock()
  else if (data.type === 'activity') activity()
  else if (data.type === 'next' && view.length && [-1, 1].includes(data.step))
    play(view[(view.indexOf(v) + data.step + view.length) % view.length])
  else if (data.type === 'progress' && resume) {
    progress.delete(v.i)
    if (data.time > 3 && data.duration - data.time > 5)
      progress.set(v.i, { time: data.time, percent: (100 * data.time) / data.duration })
  }
})
function disguise() {
  closeSheet()
  mask(true)
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button')
  if (e.target === sheet) return closeSheet()
  if (!b || b.disabled) return
  const d = b.dataset
  if (d.nav) return navigate(d.nav)
  if (d.group) {
    group = d.group
    render()
    window.scrollTo(0, 0)
    return
  }
  if (d.remove) {
    delete filters[d.remove]
    render()
    return
  }
  if (d.badge !== undefined) {
    const row = items[Number(b.closest('.card').dataset.id)]
    filters.tags = row.badges[Number(d.badge)]
    navigate('browse', false)
    return
  }
  if (d.tag) {
    filters[d.tag] = selected.fields[d.tag][d.num]
    navigate('browse', false)
    return
  }
  const v = selected || items[+b.closest('.card')?.dataset.id] || items[0]
  switch (d.do) {
    case 'close':
      closeSheet()
      break
    case 'lock':
      lock()
      break
    case 'disguise':
      disguise()
      break
    case 'restore':
      mask(false)
      break
    case 'settings':
      settings()
      break
    case 'layout':
      list = !list
      save('layout', list ? 'list' : 'grid')
      render()
      break
    case 'filters':
      filterPanel()
      break
    case 'reset':
      navigate('browse')
      break
    case 'clear':
      filters = {}
      sort = 'default'
      group = 'flat'
      render()
      if (sheet.open) filterPanel()
      break
    case 'favorite':
      toggleFavorite(v)
      if (selected) details(v)
      break
    case 'details':
      details(v)
      break
    case 'play':
      play(v)
      break
    case 'reveal': {
      const keys = $('#keys')
      keys.hidden = !keys.hidden
      keys.textContent = keys.hidden ? '' : 'Outer · ' + v.layer1Key + '   Inner · ' + v.layer2Key
      b.textContent = keys.hidden ? 'Reveal keys' : 'Conceal keys'
      break
    }
    case 'outer':
    case 'inner':
    case 'copyLink':
    case 'copyPlayer':
    case 'batch': {
      const value =
        d.do === 'batch'
          ? view.map((x) => '# ' + x.title + ' (' + x.franchiseName + ')\n' + x.cloakUrl).join('\n\n')
          : { outer: v.layer1Key, inner: v.layer2Key, copyLink: v.cloakUrl, copyPlayer: v.playerUrl }[
              d.do
            ]
      try {
        await navigator.clipboard.writeText(value)
        toast('Copied')
      } catch {
        toast('Clipboard unavailable')
      }
      break
    }
    case 'test':
      relay.test(items.find((x) => x.local))
      break
    case 'retry':
      relay.check(true)
      break
    case 'manual':
    case 'discover': {
      const base = validBase($('#base').value)
      if (!base && d.do === 'manual') return toast('Enter a trusted HTTPS address')
      relay.stop()
      relay = new Relay(vault.send, updateRelay)
      if (d.do === 'manual') relay.manual = base
      $('#base').value = ''
      relay.check(true)
      break
    }
  }
})
panel.addEventListener('change', ({ target: t }) => {
  const k = t.name
  if (t.closest('#filters')) {
    if (k === 'sort') sort = t.value
    else if (k === 'group') group = t.value
    else if (t.value) filters[k] = t.value
    else delete filters[k]
    if (mode === 'home') {
      mode = 'browse'
      document
        .querySelectorAll('[data-nav]')
        .forEach((el) => el.setAttribute('aria-current', el.dataset.nav === mode ? 'page' : 'false'))
    }
    render()
    $('#apply').textContent = 'Show ' + view.length
    window.scrollTo(0, 0)
  } else if (k === 'light') {
    theme(t.checked)
    save('theme', t.checked ? 'light' : 'dark')
  } else if (k === 'auto') save('autodisguise', t.checked)
  else if (k === 'resume') {
    resume = t.checked
    if (!resume) progress.clear()
    render()
  } else if (k === 'thumbs') {
    thumbs = t.checked
    render()
  }
})
sheet.oncancel = (e) => {
  e.preventDefault()
  closeSheet()
}
screenDialog.oncancel = (e) => {
  e.preventDefault()
  send({ type: 'disguise' })
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !sheet.open && !playing) {
    e.preventDefault()
    mask($('#notes').hidden)
  }
  if (
    e.key === '/' &&
    items.length &&
    !sheet.open &&
    !playing &&
    $('#notes').hidden &&
    e.target !== search
  ) {
    e.preventDefault()
    navigate('search')
  }
})
search.oninput = () => {
  query = search.value
  render()
  window.scrollTo(0, 0)
}
// Begin the encrypted download while the user types. No decrypted data
// exists until submit, and the same worker is reused for relay updates.
$('#vault-pass-input').addEventListener('focus', () => {
  if (!onDisk && !vault && !standby && window.Worker) {
    standby = workerSession()
    standby.send({ warm: true }).catch(() => {})
  }
})
$('#vault-unlock-form').onsubmit = (e) => {
  e.preventDefault()
  unlock($('#vault-pass-input').value.trim())
}
try {
  sessionStorage.removeItem('understory_session_pass')
  localStorage.removeItem('understory_cached_lan')
} catch {}
if (location.hash.includes('pass=')) {
  const pass = new URLSearchParams(location.hash.slice(1)).get('pass')
  history.replaceState(null, '', location.pathname)
  unlock(pass)
}
