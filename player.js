'use strict'
const MAGIC_PLAIN = 1
const b64 = {
  decode(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/')
    while (str.length % 4) str += '='
    const bin = atob(str)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return bytes
  },
}

async function decryptPayload(payloadB64) {
  const bytes = b64.decode(payloadB64)
  if (bytes[0] === MAGIC_PLAIN) {
    const rawKey = bytes.slice(1, 33)
    const iv = bytes.slice(33, 45)
    const cipherBytes = bytes.slice(45)
    const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt'])
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes)
    return JSON.parse(new TextDecoder().decode(plain))
  }
  const plainText = new TextDecoder().decode(bytes)
  return JSON.parse(plainText)
}

const video = $('video'),
  embed = $('iframe'),
  stage = $('#stage'),
  sheet = $('#sheet'),
  panel = $('#panel'),
  seek = $('#seek')
const esc = escapeText,
  inLibrary = parent !== window
let initialId,
  item,
  base = '',
  queue = false,
  playlist = [],
  episode = -1,
  mirrors = [],
  mirror = 0,
  kind = '',
  raw = '',
  fileUrl
let generation = 0,
  loading,
  hls,
  libraryJS,
  choices = [],
  quality = '',
  hlsRoot = '',
  stream = '',
  resumeAt = 0
let sleepMinutes = 0
let auto = pref('autodisguise') === 'true',
  sleep = 0,
  rate = 1,
  attempt = 0,
  retryTimer,
  stallTimer,
  fadeTimer,
  feedbackTimer
let scrubbing = false,
  wasPlaying = false,
  lastTap = 0,
  tapTimer,
  hidden = false,
  intent = false,
  lastTime = 0,
  refreshOnConnect = false
let lastInput = Date.now(),
  lastSent = 0
const tell = (type, data = {}) => {
  if (inLibrary) parent.postMessage({ type, ...data }, targetOrigin)
}
function all(action) {
  return document.querySelectorAll('[data-do="' + action + '"]')
}
function show(action, on) {
  for (const el of all(action)) el.hidden = !on
}
function notice(msg = '', retry = false) {
  $('#notice span').textContent = msg
  $('#notice').hidden = !msg
  show('retry', retry)
  if (msg) reveal()
}
function flash(msg) {
  clearTimeout(feedbackTimer)
  $('#feedback').textContent = msg
  $('#feedback').hidden = false
  feedbackTimer = setTimeout(() => ($('#feedback').hidden = true), 950)
}
function reveal() {
  stage.classList.remove('idle')
  clearTimeout(fadeTimer)
  if (!video.paused && !scrubbing && $('#notice').hidden)
    fadeTimer = setTimeout(() => stage.classList.add('idle'), 2700)
}
function updateTime() {
  const d = video.duration
  if (!Number.isFinite(d) || !d) return
  const t = scrubbing ? Number(seek.value) : video.currentTime
  if (!scrubbing) seek.value = t
  $('#elapsed').style.width = (100 * t) / d + '%'
  $('#time').textContent = clock(t) + ' / ' + clock(d)
}
function buffer() {
  const d = video.duration,
    b = video.buffered
  let html = '',
    ahead = 0
  if (Number.isFinite(d) && d > 0)
    for (let i = 0; i < b.length; i++) {
      html +=
        '<i style="left:' +
        (100 * b.start(i)) / d +
        '%;width:' +
        (100 * (b.end(i) - b.start(i))) / d +
        '%"></i>'
      if (video.currentTime >= b.start(i) && video.currentTime <= b.end(i))
        ahead = b.end(i) - video.currentTime
    }
  $('#buffer').innerHTML = html
  return ahead
}
function stats() {
  if (!$('#stats')) return
  const q = video.getVideoPlaybackQuality?.()
  $('#stats').textContent = [
    video.videoWidth ? video.videoWidth + ' × ' + video.videoHeight : 'Waiting for video',
    buffer().toFixed(1) + ' s buffered',
    q ? q.droppedVideoFrames + ' dropped of ' + q.totalVideoFrames + ' frames' : '',
    hls?.bandwidthEstimate ? (hls.bandwidthEstimate / 1e6).toFixed(1) + ' Mbps estimate' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
function updateLabel() {
  const pixels = video.videoHeight
  $('#source').textContent = [
    { relay: 'Mac relay', file: 'Local file', embed: 'Embedded player', native: 'Direct stream' }[kind],
    pixels ? pixels + 'p' : '',
    quality === 'auto' ? 'Adaptive' : quality === 'original' ? 'Original' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const current = choices.find((x) => x.id === quality)
  $('[data-do=quality]').textContent = current?.label || 'Quality'
  show('quality', choices.length > 1)
}
function cancel() {
  clearTimeout(retryTimer)
  retryTimer = null
  clearTimeout(stallTimer)
  loading?.abort()
  loading = new AbortController()
  hls?.destroy()
  hls = null
  video.pause()
  video.removeAttribute('src')
  video.load()
  embed.src = 'about:blank'
  $('#buffer').replaceChildren()
  $('#elapsed').style.width = '0'
  seek.value = 0
  $('#time').textContent = '0:00'
  tell('playing', { active: false })
  return ++generation
}
function isDirectVideoUrl(url) {
  return /\.(mp4|m4v|webm|m3u8|mov|ogv)(?:[?#]|$)/i.test(url) || url.startsWith('blob:')
}
function link(url) {
  try {
    const u = new URL(url)
    return ['https:', 'http:'].includes(u.protocol) ? u.href : ''
  } catch {
    return ''
  }
}
function configure(data, position = 0) {
  if (initialId === undefined) initialId = data.directUrl
  item = data
  playlist = data.playlist || []
  episode = playlist.findIndex((e) => e.e === item.embedUrl || e.u === item.directUrl)
  show('chapters', playlist.length > 0 || !!item.chapters?.length)
  show('next', playlist.length > 1 || queue)
  show('prev', playlist.length > 1 || queue)
  mirrors = (data.mirrors || data.m || []).map((m, i) =>
    Array.isArray(m)
      ? { name: m[0], embedUrl: m[1], directUrl: m[2] || m[1] }
      : {
          name: m.name || 'Source ' + (i + 1),
          embedUrl: m.embedUrl || m.url || m.directUrl,
          directUrl: m.directUrl || m.url || m.embedUrl,
        },
  )
  mirror = mirrors.findIndex((m) => m.embedUrl === data.embedUrl)
  if (mirrors.length && mirror < 0) {
    mirrors.unshift({ name: 'Primary', ...data })
    mirror = 0
  }
  show('mirrors', mirrors.length > 1)
  $('#title').textContent = data.title || 'Studio Player'
  raw = data.embedUrl || data.directUrl || ''
  mountStream(position)
}
function advance(step) {
  if (playlist.length > 1) loadEpisode((episode + step + playlist.length) % playlist.length)
  else if (queue) tell('next', { step })
}
function loadEpisode(index) {
  const e = playlist[index]
  if (!e) return
  configure({
    title: [e.g, e.t].filter(Boolean).join(' — '),
    embedUrl: e.e,
    directUrl: e.u || e.e,
    mirrors: e.m,
    playlist,
    playlistTitle: item.playlistTitle,
  })
}
function useHls() {
  if (!libraryJS)
    libraryJS = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = 'hls.light.min.js'
      s.onload = () => resolve(window.Hls)
      s.onerror = () => {
        libraryJS = null
        reject()
      }
      document.head.append(s)
    })
  return libraryJS
}
// Some Chromium builds advertise HLS but fail when switching TS renditions.
const nativeHls =
  !!video.canPlayType('application/vnd.apple.mpegurl') &&
  (!window.MediaSource || !/(Chrome|Chromium|Edg)\//.test(navigator.userAgent))
async function mountStream(position = 0, recovering = false) {
  const id = cancel()
  if (!recovering) attempt = 0
  resumeAt = lastTime = position
  intent = true
  refreshOnConnect = false
  stream = ''
  choices = []
  quality = ''
  hlsRoot = ''
  $('#connect').hidden = true
  kind = raw.startsWith('file:')
    ? 'relay'
    : raw === fileUrl
      ? 'file'
      : isDirectVideoUrl(raw)
        ? 'native'
        : 'embed'
  document.body.classList.toggle('embedded', kind === 'embed')
  video.hidden = $('#tools').hidden = $('#gestures').hidden = kind === 'embed'
  embed.hidden = kind !== 'embed'
  show('pick', kind === 'relay' || !raw)
  updateLabel()
  notice('Opening…')
  if (!raw) {
    notice('Choose a file to begin')
    return
  }
  if (kind === 'relay') {
    if (!base) {
      if (onDisk && !base) {
        kind = 'native'
        activate({ url: raw, id: '' }, position, true)
        return
      }
      $('#connect').hidden = false
      notice('Waiting for Mac relay', true)
      tell('refresh')
      return
    }
    const name = fileName({ directUrl: raw })
    hlsRoot = base + 'hls/' + name + '/'
    const original = { id: 'original', label: 'Original', url: base + 'media/' + name }
    choices = [original]
    const local =
      /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(base).hostname) ||
      base === location.origin + '/' ||
      base.includes('.local:')
    const direct =
      (!pref('relay_quality') && local) || ['direct', 'original'].includes(pref('relay_quality'))
    if (direct) activate(original, position, true)
    const token = generation
    // Fetch the MSE client alongside the relay probe only on remote starts.
    if (!direct && !nativeHls) useHls().catch(() => {})
    try {
      const response = await fetch(hlsRoot + 'info', {
        signal: AbortSignal.any([loading.signal, AbortSignal.timeout(3200)]),
        cache: 'no-store',
      })
      if (!response.ok) throw Error()
      const info = await response.json()
      if (token !== generation) return
      const variants = info.has_ffmpeg
        ? (info.qualities || []).filter((q) => /^\d{3,4}p$/.test(q) && parseInt(q) <= info.height)
        : []
      if (variants.length && (nativeHls || (await useHls()).isSupported())) {
        if (token !== generation) return
        if (info.adaptive)
          choices.unshift({ id: 'auto', label: 'Automatic', url: hlsRoot + 'master.m3u8' })
        for (const q of variants) choices.push({ id: q, label: q, url: hlsRoot + q + '.m3u8' })
      }
    } catch {}
    if (token !== generation) return
    if (!direct) {
      const choice =
        choices.find((c) => c.id === pref('relay_quality')) ||
        choices.find((c) => c.id === 'auto') ||
        choices.find((c) => c.id === '720p') ||
        original
      activate(choice, position, true)
    }
    updateLabel()
  } else if (kind === 'embed') {
    if (!link(raw)) {
      notice('Source unavailable')
      return
    }
    embed.onload = () => {
      if (id === generation) notice()
    }
    embed.src = link(raw)
    tell('playing', { active: false })
  } else {
    if (kind !== 'file' && !link(raw)) {
      notice('Source unavailable')
      return
    }
    activate({ url: raw, id: '' }, position, true)
  }
}
async function activate(choice, position, play) {
  const id = cancel()
  quality = choice.id
  stream = choice.url
  resumeAt = lastTime = position
  intent = play
  notice('Loading…')
  updateLabel()
  if (/\.m3u8(?:$|[?#])/i.test(stream) && !nativeHls) {
    try {
      const Engine = await useHls()
      if (id !== generation) return
      if (!Engine.isSupported()) throw Error()
      hls = new Engine({
        startLevel: 0,
        startPosition: position || 0,
        maxBufferLength: 16,
        maxMaxBufferLength: 28,
        backBufferLength: 8,
        enableWorker: true,
        capLevelToPlayerSize: false,
      })
      hls.on(Engine.Events.ERROR, (_, e) => {
        if (id === generation && e.fatal) failure(e.type === Engine.ErrorTypes.NETWORK_ERROR ? 2 : 3)
      })
      hls.loadSource(stream)
      hls.attachMedia(video)
    } catch {
      if (id === generation) failure(4)
      return
    }
  } else video.src = stream
  video.playbackRate = rate
  if (play) start()
  watch()
}
function start() {
  intent = true
  const id = generation
  video.play().catch((e) => {
    if (id !== generation || e.name === 'AbortError') return
    if (e.name === 'NotAllowedError') {
      intent = false
      notice()
      reveal()
    }
  })
}
function watch() {
  clearTimeout(stallTimer)
  if (!intent || hidden || kind === 'embed') return
  const then = video.currentTime
  stallTimer = setTimeout(() => {
    if (intent && Math.abs(then - video.currentTime) < 0.1) failure(2)
  }, 12000)
}
function failure(code) {
  if (hidden || !stream || retryTimer || code === 1) return
  if (stream.startsWith('file:')) $('#connect').hidden = false
  clearTimeout(stallTimer)
  const pos = video.currentTime || lastTime || resumeAt
  if (code === 2 && attempt < 2 && kind !== 'file') {
    notice('Reconnecting…')
    if (kind === 'relay') {
      refreshOnConnect = true
      tell('refresh')
    }
    const id = generation
    retryTimer = setTimeout(
      () => {
        retryTimer = null
        if (id !== generation || hidden) return
        if (kind === 'relay' && quality === 'original' && choices.length > 1 && attempt === 2) {
          activate(choices.find((q) => q.id === 'auto') || choices.at(-1), pos, true)
        } else activate({ id: quality, url: stream }, pos, true)
      },
      850 * 2 ** attempt++,
    )
    return
  }
  if (
    kind === 'relay' &&
    quality !== 'original' &&
    code !== 2 &&
    choices.some((c) => c.id === 'original')
  ) {
    choices = choices.filter((c) => c.id !== quality)
    activate(
      choices.find((c) => c.id === 'original'),
      pos,
      true,
    )
    flash('Using original')
    return
  }
  const reasons = {
    2: 'Network interrupted',
    3: 'Video decoding failed',
    4: 'Unavailable or unsupported video',
  }
  notice(reasons[code] || 'Playback interrupted', true)
  if (kind === 'relay') tell('refresh')
}
function playButton() {
  const b = $('[data-do=play]')
  b.innerHTML = icon(video.paused ? 'play' : 'pause')
  b.setAttribute('aria-label', video.paused ? 'Play' : 'Pause')
  reveal()
}
video.onloadedmetadata = () => {
  if (!stream) return
  if (resumeAt && Number.isFinite(video.duration))
    video.currentTime = Math.min(resumeAt, video.duration)
  resumeAt = 0
  video.playbackRate = rate
  updateLabel()
  updateTime()
  buffer()
  if (!intent || video.paused) notice()
}
video.ondurationchange = () => {
  if (Number.isFinite(video.duration)) seek.max = video.duration
}
video.onresize = updateLabel
video.onplaying = () => {
  clearTimeout(stallTimer)
  clearTimeout(retryTimer)
  retryTimer = null
  refreshOnConnect = false
  if (hidden) {
    video.pause()
    return
  }
  notice()
  playButton()
  tell('playing', { active: true })
}
video.onpause = () => {
  if (!video.error && !scrubbing && !video.ended && video.readyState >= 2) intent = false
  playButton()
  tell('playing', { active: false })
}
video.onwaiting = () => {
  if (intent && !hidden) {
    notice('Buffering…')
    watch()
  }
}
video.onseeking = () => {
  if (intent) watch()
}
video.onseeked = () => {
  if (!video.error) notice()
  updateTime()
  buffer()
}
video.oncanplay = () => {
  if (!intent || video.paused) notice()
}
video.onprogress = buffer
video.onvolumechange = () => {
  const b = $('[data-do=mute]')
  b.innerHTML = icon(video.muted ? 'muted' : 'volume')
  b.setAttribute('aria-label', video.muted ? 'Unmute' : 'Mute')
}
video.onerror = () => {
  if (video.error) failure(video.error.code)
}
function report() {
  if (
    kind !== 'file' &&
    (!playlist.length || item?.directUrl === initialId) &&
    Number.isFinite(video.duration) &&
    video.currentTime > 0
  )
    tell('progress', { time: video.currentTime, duration: video.duration })
}
video.ontimeupdate = () => {
  updateTime()
  if (video.currentTime > 0 && !video.seeking) {
    if (video.currentTime - lastTime > 0 && video.readyState >= 3) attempt = 0
    lastTime = video.currentTime
    if (Date.now() - lastSent > 2000) {
      report()
      lastSent = Date.now()
    }
  }
}
video.onended = () => {
  report()
  reveal()
  intent = false
}
function toggle() {
  if (refreshOnConnect && kind === 'relay' && base) return mountStream(video.currentTime || lastTime)
  if (!stream) return
  if (video.paused) start()
  else {
    intent = false
    video.pause()
    notice()
  }
}
function jump(delta) {
  if (!Number.isFinite(video.duration)) return
  video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + delta))
  flash((delta > 0 ? '+' : '') + delta + ' s')
  reveal()
}
seek.onpointerdown = () => {
  scrubbing = true
  wasPlaying = !video.paused
  video.pause()
  reveal()
}
seek.oninput = () => {
  scrubbing = true
  updateTime()
}
function commitSeek() {
  if (!scrubbing) return
  scrubbing = false
  if (Number.isFinite(video.duration)) video.currentTime = +seek.value
  if (wasPlaying) start()
  wasPlaying = false
  reveal()
}
seek.onchange = seek.onpointerup = seek.onpointercancel = seek.onblur = commitSeek
$('#gestures').onclick = (e) => {
  const now = performance.now(),
    rect = stage.getBoundingClientRect(),
    x = (e.clientX - rect.left) / rect.width
  clearTimeout(tapTimer)
  if (lastTap && now - lastTap < 310) {
    lastTap = 0
    if (x < 0.4 || x > 0.6) jump(x < 0.4 ? -10 : 10)
    else toggle()
  } else {
    lastTap = now
    tapTimer = setTimeout(() => {
      if (video.paused || stage.classList.contains('idle')) reveal()
      else stage.classList.add('idle')
    }, 310)
  }
}
stage.onpointermove = (e) => {
  if (e.pointerType === 'mouse') reveal()
}
stage.onfocusin = reveal
function openMenu(title, html) {
  $('.sheet-head h2').textContent = title
  panel.innerHTML = html
  if (!sheet.open) sheet.showModal()
  sheet.scrollTop = 0
}
function closeMenu() {
  sheet.close()
  panel.replaceChildren()
  reveal()
}
function choicesHTML(array, current) {
  return array
    .map(
      ([id, name]) =>
        '<option value="' +
        esc(id) +
        '" ' +
        (String(id) === String(current) ? 'selected' : '') +
        '>' +
        esc(name) +
        '</option>',
    )
    .join('')
}
function setting(name, label, options, current) {
  return (
    '<label class="row">' +
    label +
    '<select name="' +
    name +
    '">' +
    choicesHTML(options, current) +
    '</select></label>'
  )
}
function menu() {
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
  const controls =
    kind === 'embed'
      ? ''
      : setting(
          'rate',
          'Speed',
          speeds.map((x) => [x, x + '×']),
          rate,
        ) +
        (choices.length > 1
          ? setting(
              'quality',
              'Quality',
              choices.map((q) => [q.id, q.label]),
              quality,
            )
          : '') +
        '<label class="row">Volume<input type="range" aria-label="Volume" name="volume" min="0" max="1" step=".05" value="' +
        video.volume +
        '"></label>'
  openMenu(
    'Playback',
    controls +
      setting(
        'aspect',
        'Frame',
        [
          ['', '16:9'],
          ['wide', '21:9'],
          ['fit', 'Fit'],
        ],
        stage.classList.contains('wide') ? 'wide' : stage.classList.contains('fit') ? 'fit' : '',
      ) +
      setting(
        'sleep',
        'Sleep timer',
        [0, 15, 30, 45, 60, 90].map((x) => [x, x ? x + ' min' : 'Off']),
        sleep ? sleepMinutes : 0,
      ) +
      '<label class="row">Disguise when hidden<input type="checkbox" name="auto" ' +
      (auto ? 'checked' : '') +
      '></label>' +
      '<label class="row">Cinema lighting<input type="checkbox" name="lights" ' +
      (document.body.classList.contains('lights') ? 'checked' : '') +
      '></label>' +
      '<div class="actions"><button data-do="theater">Theater</button><button data-do="full">Fullscreen</button><button data-do="pick">Open file</button>' +
      (link(item?.directUrl)
        ? '<a href="' +
          esc(link(item.directUrl)) +
          '" rel="noreferrer noopener" target="_blank">Open source</a>'
        : '') +
      (mirrors.length > 1 ? '<button data-do="mirrors">Sources</button>' : '') +
      (playlist.length || item?.chapters?.length
        ? '<button data-do="chapters">Chapters</button>'
        : '') +
      (kind === 'relay' ? '<button data-do="server">Change relay</button>' : '') +
      '</div>' +
      (kind !== 'embed'
        ? '<details><summary>Playback statistics</summary><p id="stats"></p></details>'
        : '') +
      '<details><summary>Keyboard shortcuts</summary><p>Space play · ← → seek · ↑ ↓ volume · M mute · T theater · F fullscreen · L lights · A frame · P picture in picture · [ ] previous / next · Z sleep · H auto-disguise · Esc disguise</p></details>',
  )
  stats()
}
function choice(action, i, label, active) {
  return (
    '<button class="choice" data-do="' +
    action +
    '" data-i="' +
    i +
    '" aria-pressed="' +
    active +
    '">' +
    esc(label) +
    '</button>'
  )
}
function chapters(filter = '') {
  const groups = [...new Set(playlist.map((e) => e.g).filter(Boolean))]
  const filterUI =
    groups.length > 1
      ? setting('group', 'Group', [['', 'All'], ...groups.map((x) => [x, x])], filter)
      : ''
  openMenu(
    'Chapters',
    filterUI +
      (item.chapters || [])
        .map((c, i) => choice('seekChapter', i, clock(c.time ?? c.start) + ' · ' + c.title, false))
        .join('') +
      playlist
        .map((e, i) =>
          filter && filter !== e.g
            ? ''
            : choice('episode', i, [i + 1, e.g, e.t, e.d].filter(Boolean).join(' · '), i === episode),
        )
        .join(''),
  )
}
function changeQuality(q) {
  if (!q || quality === q.id) return
  save('relay_quality', q.id)
  attempt = 0
  activate(q, video.currentTime || lastTime, intent || !!video.error)
}
function aspect(value) {
  stage.classList.toggle('fit', value === 'fit')
  stage.classList.toggle('wide', value === 'wide')
}
function setAuto(on) {
  auto = on
  save('autodisguise', auto)
}
function setSleep(minutes) {
  sleepMinutes = minutes
  sleep = minutes ? Date.now() + minutes * 60000 : 0
  flash(minutes ? 'Sleep in ' + minutes + ' min' : 'Timer off')
}
panel.onchange = ({ target: t }) => {
  switch (t.name) {
    case 'rate':
      video.playbackRate = rate = +t.value
      break
    case 'volume':
      video.volume = +t.value
      video.muted = false
      break
    case 'quality':
      changeQuality(choices.find((q) => q.id === t.value))
      break
    case 'group':
      chapters(t.value)
      break
    case 'auto':
      setAuto(t.checked)
      break
    case 'lights':
      document.body.classList.toggle('lights', t.checked)
      break
    case 'sleep':
      setSleep(+t.value)
      break
    case 'aspect':
      aspect(t.value)
      break
  }
}
function theater(on = !document.body.classList.contains('theater')) {
  document.body.classList.toggle('theater', on)
  reveal()
}
async function full() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (document.documentElement.requestFullscreen)
      await document.documentElement.requestFullscreen()
    else if (!video.hidden && video.webkitEnterFullscreen) video.webkitEnterFullscreen()
    else theater()
  } catch {
    theater()
  }
}
async function pip() {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture()
    else if (video.requestPictureInPicture) await video.requestPictureInPicture()
    else video.webkitSetPresentationMode('picture-in-picture')
  } catch {
    flash('Picture in picture unavailable')
  }
}
show('pip', !!document.pictureInPictureEnabled || !!video.webkitSetPresentationMode)
function disguise(on = true) {
  if (hidden === on) return
  hidden = on
  closeMenu()
  if (on) {
    clearTimeout(retryTimer)
    retryTimer = null
    clearTimeout(stallTimer)
    intent = false
    video.pause()
    hls?.stopLoad()
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {})
    if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen()
    if (video.webkitPresentationMode === 'picture-in-picture') video.webkitSetPresentationMode('inline')
    if (kind === 'embed') embed.src = 'about:blank'
  } else {
    if (kind === 'embed') embed.src = link(raw)
    if (hls) hls.startLoad(video.currentTime)
    if (video.error) notice('Playback interrupted', true)
    else notice()
  }
  mask(on)
}
function leave(lock = false) {
  report()
  cancel()
  if (inLibrary) tell(lock ? 'lock' : 'close')
  else location.replace('./')
}
document.addEventListener('click', (e) => {
  if (e.target === sheet) return closeMenu()
  const b = e.target.closest('button')
  if (!b) return
  const action = b.dataset.do,
    i = +b.dataset.i
  if (sheet.open) closeMenu()
  switch (action) {
    case 'back':
      leave()
      break
    case 'lock':
      leave(true)
      break
    case 'disguise':
      disguise()
      break
    case 'restore':
      disguise(false)
      break
    case 'play':
      toggle()
      break
    case 'prev':
      advance(-1)
      break
    case 'next':
      advance(1)
      break
    case 'mute':
      video.muted = !video.muted
      break
    case 'full':
      full()
      break
    case 'theater':
      theater()
      break
    case 'exit':
      if (document.fullscreenElement) document.exitFullscreen()
      else if (document.body.classList.contains('theater')) theater(false)
      else leave()
      break
    case 'pip':
      pip()
      break
    case 'menu':
      menu()
      break
    case 'quality':
      openMenu(
        'Quality',
        choices.map((q, j) => choice('variant', j, q.label, q.id === quality)).join(''),
      )
      break
    case 'variant':
      changeQuality(choices[i])
      break
    case 'mirrors':
      openMenu(
        'Sources',
        mirrors
          .map((m, j) => choice('mirror', j, m.name || 'Source ' + (j + 1), j === mirror))
          .join(''),
      )
      break
    case 'mirror':
      mirror = i
      raw = mirrors[i].embedUrl
      item.directUrl = mirrors[i].directUrl
      mountStream(video.currentTime || lastTime)
      break
    case 'chapters':
      chapters()
      break
    case 'episode':
      loadEpisode(i)
      break
    case 'seekChapter':
      video.currentTime = Number(item.chapters[i].time ?? item.chapters[i].start)
      break
    case 'retry':
      tell('refresh')
      mountStream(video.currentTime || lastTime)
      break
    case 'pick':
      $('#file').click()
      break
    case 'server':
      theater(false)
      if (document.fullscreenElement) document.exitFullscreen()
      $('#connect').hidden = false
      $('#server').focus()
      break
    case 'connect': {
      const next = validBase($('#server').value)
      if (!next) {
        notice('Use a trusted HTTPS address')
        break
      }
      $('#server').value = ''
      base = next
      mountStream(video.currentTime || lastTime)
      break
    }
  }
})
function openFile(f) {
  if (!f) return
  if (fileUrl) URL.revokeObjectURL(fileUrl)
  fileUrl = URL.createObjectURL(f)
  configure({ title: 'Local file', directUrl: fileUrl })
}
$('#file').onchange = (e) => {
  openFile(e.target.files[0])
  e.target.value = ''
}
stage.ondragover = (e) => e.preventDefault()
stage.ondrop = (e) => {
  e.preventDefault()
  openFile(e.dataTransfer.files[0])
}
for (const ev of ['pointerdown', 'keydown', 'touchmove'])
  addEventListener(
    ev,
    () => {
      lastInput = Date.now()
      tell('activity')
    },
    { passive: true },
  )
addEventListener('keydown', (e) => {
  if (sheet.open || e.metaKey || e.altKey || e.ctrlKey) return
  if (e.key === 'Escape') {
    e.preventDefault()
    disguise(!hidden)
    return
  }
  if (hidden || /INPUT|SELECT/.test(e.target.tagName)) return
  const map = {
    ' ': toggle,
    k: toggle,
    m: () => (video.muted = !video.muted),
    arrowleft: () => jump(-10),
    arrowright: () => jump(10),
    arrowup: () => (video.volume = Math.min(video.volume + 0.1, 1)),
    arrowdown: () => (video.volume = Math.max(video.volume - 0.1, 0)),
    f: full,
    t: () => theater(),
    p: pip,
    l: () => document.body.classList.toggle('lights'),
    h: () => {
      setAuto(!auto)
      flash(auto ? 'Auto-disguise on' : 'Auto-disguise off')
    },
    z: () => setSleep(sleep ? 0 : 30),
    a: () =>
      aspect(stage.classList.contains('wide') ? 'fit' : stage.classList.contains('fit') ? '' : 'wide'),
    '[': () => advance(-1),
    ']': () => advance(1),
  }
  const fn = map[e.key.toLowerCase()]
  if (fn) {
    e.preventDefault()
    fn()
  }
})
sheet.oncancel = (e) => {
  e.preventDefault()
  closeMenu()
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && auto) disguise()
})
window.addEventListener('blur', () => {
  if (auto && !document.hasFocus() && document.activeElement !== embed) disguise()
})
window.addEventListener('online', () => {
  if (!hidden && (video.error || retryTimer)) mountStream(lastTime)
})
window.addEventListener('pagehide', () => {
  cancel()
  if (fileUrl) URL.revokeObjectURL(fileUrl)
})
setInterval(() => {
  stats()
  if (sleep && Date.now() >= sleep) {
    sleep = 0
    disguise()
  }
  if (!inLibrary) {
    if (!video.paused && !document.hidden) lastInput = Date.now()
    if (Date.now() - lastInput > 900000) leave(true)
  }
}, 1000)
async function init(payload, position, catalogTitle) {
  try {
    const data = await decryptPayload(payload)
    if (catalogTitle) data.title = catalogTitle
    configure(data, position)
  } catch {
    notice('Invalid player link. Reopen from the library.')
    show('pick', true)
  }
}
window.addEventListener('message', ({ origin, source, data }) => {
  if (!inLibrary || source !== parent || origin !== location.origin) return
  if (data.type === 'open') {
    base = validBase(data.base)
    queue = data.queue
    init(data.payload, data.position, data.title)
  } else if (data.type === 'relay' && kind === 'relay' && validBase(data.base)) {
    base = validBase(data.base)
    if (hidden || (!intent && stream && !video.error)) {
      refreshOnConnect = true
      return
    }
    if (!stream || refreshOnConnect || video.error || !stream.startsWith(base))
      mountStream(video.currentTime || lastTime)
  } else if (data.type === 'disguise') disguise()
})
const fragment = location.hash,
  server = new URLSearchParams(location.search).get('server')
if (fragment || location.search) history.replaceState(null, '', location.pathname)
if (server) base = validBase(server)
else if (
  !location.hostname.endsWith('.github.io') &&
  location.pathname.split('/').some((s) => s.length >= 15 && !s.includes('.'))
)
  base = new URL('./', location.href).href
window.addEventListener('hashchange', () => {
  const next = location.hash
  if (!next.startsWith('#v=')) return
  history.replaceState(null, '', location.pathname)
  cancel()
  initialId = undefined
  init(next.slice(3), 0)
})
if (fragment.startsWith('#v=')) init(fragment.slice(3), 0)
else if (inLibrary) tell('ready')
else {
  notice('Open a local file or return to the library')
  show('pick', true)
  $('#tools').hidden = true
}
