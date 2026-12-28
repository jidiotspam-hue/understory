// One connection check at a time. Discard work from a previous vault session.
class Relay {
  constructor(decrypt, notify) {
    this.decrypt = decrypt
    this.notify = notify
    this.base = ''
    this.reason = 'Connecting…'
    this.life = new AbortController()
    this.delay = 0
    this.direct =
      location.pathname
        .split('/')
        .filter(Boolean)
        .some((s) => s.length >= 15 && !s.includes('.')) && !location.hostname.endsWith('.github.io')
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) this.check()
      },
      { signal: this.life.signal },
    )
    window.addEventListener('online', () => this.check(true), { signal: this.life.signal })
  }
  stop() {
    this.life.abort()
    clearTimeout(this.timer)
    this.base = this.blob = this.info = this.manual = ''
  }
  async request(url, timeout = 4500) {
    const signal = AbortSignal.any([this.life.signal, AbortSignal.timeout(timeout)])
    const res = await fetch(url, {
      signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    if (!res.ok) throw Error('Request failed')
    return res
  }
  async discover(fresh) {
    if (this.manual) return [this.manual]
    if (this.direct) return [new URL('./', location.href).href]
    const api = 'https://api.github.com/repos/jidiotspam-hue/understory/contents/relay.json'
    const sources =
      ['127.0.0.1', 'localhost'].includes(location.hostname) && this.info?.preview
        ? ['relay.json']
        : fresh
          ? [
              api,
              'https://raw.githubusercontent.com/jidiotspam-hue/understory/main/relay.json',
              'relay.json',
            ]
          : ['relay.json', api]
    for (const src of sources) {
      try {
        const data = await (await this.request(src)).json()
        const blob = src === api ? JSON.parse(atob(data.content)).relay : data.relay
        if (!blob) continue
        if (this.blob !== blob) {
          const { info } = await this.decrypt({ blob })
          if (this.life.signal.aborted) return []
          this.info = info
          this.blob = blob
        }
        return [validBase(this.info.lanUrl), validBase(this.info.url)].filter(Boolean)
      } catch {}
    }
    return []
  }
  check(fresh = false) {
    if (this.pending) return this.pending
    if (this.life.signal.aborted) return
    clearTimeout(this.timer)
    this.pending = this.resolve(fresh).finally(() => {
      this.pending = null
      if (!this.life.signal.aborted) {
        this.notify()
        this.timer = setTimeout(
          () => this.check(),
          this.base ? 60000 : Math.min(60000, 5000 * 2 ** this.delay++),
        )
      }
    })
    return this.pending
  }
  async resolve(fresh) {
    if (document.hidden && !fresh) return
    if (!this.base) {
      this.reason = 'Connecting…'
      this.notify()
    }
    for (let retry = 0; retry < 2; retry++) {
      const urls = await this.discover(fresh || retry)
      if (this.life.signal.aborted) return
      this.reason = urls.length
        ? 'Mac unreachable. Check the relay and network.'
        : 'No usable relay address. Check the Mac publisher.'
      for (const base of urls) {
        const start = performance.now()
        try {
          const resp = await this.request(
            base + 'ping',
            urls.length > 1 && base === urls[0] ? 1000 : 5000,
          )
          if ((await resp.text()).trim() !== 'ok' || this.life.signal.aborted) continue
          if (this.base !== base) this.rate = null
          this.base = base
          this.reason =
            this.info?.lanUrl === base || new URL(base).hostname === '127.0.0.1'
              ? 'Local network'
              : new URL(base).hostname.endsWith('.trycloudflare.com')
                ? 'Remote tunnel'
                : 'Connected'
          this.latency = Math.round(performance.now() - start)
          this.delay = 0
          return
        } catch {}
      }
      if (fresh || this.direct || this.manual) break
    }
    this.base = ''
    this.rate = null
  }
  async test(item) {
    if (this.testing || !this.base || !item) return
    const base = this.base
    this.testing = true
    this.notify()
    try {
      const start = performance.now()
      const res = await fetch(base + 'media/' + fileName(item), {
        headers: { Range: 'bytes=0-1048575' },
        cache: 'no-store',
        signal: AbortSignal.any([this.life.signal, AbortSignal.timeout(15000)]),
      })
      if (res.status !== 206) {
        await res.body?.cancel()
        throw Error()
      }
      const bytes = (await res.arrayBuffer()).byteLength
      if (this.base === base)
        this.rate = ((bytes * 8) / 1000 / (performance.now() - start)).toFixed(1) + ' Mbps sample'
    } catch {
      if (this.base === base) this.rate = 'Sample unavailable'
    } finally {
      this.testing = false
      if (!this.life.signal.aborted) this.notify()
    }
  }
}
function fileName(item) {
  const last = item.directUrl.split('/').pop()
  try {
    return encodeURIComponent(decodeURIComponent(last))
  } catch {
    return encodeURIComponent(last)
  }
}
