// Static script in the home document only. Do not interpolate request data.
// Hand the initial fix and the matching *public*, rounded viewport to React once.
// The native prompt remains exclusively behind the user's location button.
export const homeBootstrap = `(() => {
  if (document.currentScript?.hasAttribute('data-home-early')) {
    window.__homeStartedEarly = true
    document.currentScript.remove()
  } else if (window.__homeStartedEarly) {
    delete window.__homeStartedEarly
    return
  }
  if (document.hidden || document.prerendering) return
  if (location.origin === 'https://preview.geupddong.com') {
    let cached
    try { cached = JSON.parse(sessionStorage.getItem('home:anonymous-top:v1')) } catch {}
    if (!(cached?.until > Date.now())) {
      const started = Date.now()
      const controller = new AbortController()
      const response = fetch('/api/home-preview?ranking=1', {
        credentials: 'omit', cache: 'no-store', signal: controller.signal,
      }).catch(() => null)
      window.__homeRanking = { started, response, controller }
      setTimeout(() => { controller.abort(); delete window.__homeRanking }, 10000)
    }
  }
  if (!navigator.permissions || !navigator.geolocation) return
  const controller = new AbortController()
  const entry = { started: Date.now(), controller }
  const clear = () => {
    if (window.__homePosition === entry) delete window.__homePosition
    if (window.__homeViewport?.controller === controller) delete window.__homeViewport
    controller.abort()
  }
  window.__homePosition = entry
  window.addEventListener('pagehide', clear, { once: true })
  setTimeout(() => {
    clear()
    window.removeEventListener('pagehide', clear)
  }, 15000)
  entry.fix = new Promise(resolve => {
    const timer = setTimeout(() => finish(null), 8000)
    let done = false
    function finish(position) {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(position)
    }
    controller.signal.addEventListener('abort', () => finish(null), { once: true })
    navigator.permissions.query({ name: 'geolocation' }).then(permission => {
      if (done || permission.state !== 'granted' || document.hidden) return finish(null)
      permission.addEventListener('change', clear, { once: true, signal: controller.signal })
      // Turbopack loads classic scripts with no crossorigin attribute. Match
      // those requests while the browser locates the user, without running JS.
      const chunks = document.querySelector?.('meta[name="home-region-chunks"]')?.content
      if (chunks) for (const href of chunks.split(' ')) {
        if (!/^\\/_next\\/static\\/chunks\\/[\\w-]+\\.js\\?dpl=[\\w-]+$/.test(href)) continue
        const hint = document.createElement('link')
        hint.rel = 'preload'
        hint.as = 'script'
        hint.href = href
        document.head.appendChild(hint)
      }
      entry.started = Date.now()
      navigator.geolocation.getCurrentPosition(position => {
        if (done || permission.state !== 'granted') return finish(null)
        finish(position)
        const { latitude, longitude, accuracy } = position.coords
        if (document.hidden || controller.signal.aborted || !Number.isFinite(position.timestamp) ||
            position.timestamp > Date.now() + 1 || Date.now() - position.timestamp > 15000 ||
            (position.timestamp < entry.started && !(accuracy >= 0 && accuracy <= 100)) ||
            !(latitude >= 32 && latitude <= 40 && longitude >= 124 && longitude <= 132)) return
        const lat = Math.round(latitude * 100) / 100
        const lng = Math.round(longitude * 100) / 100
        const body = JSON.stringify({
          southLat: Math.max(32, lat - 0.02), northLat: Math.min(40, lat + 0.02),
          westLng: Math.max(124, lng - 0.02), eastLng: Math.min(132, lng + 0.02),
          zoom: 6, includeList: false, firstPage: 'nearby'
        })
        const response = fetch('/api/map-viewport', {
          method: 'POST', credentials: 'omit', cache: 'no-store', priority: 'high', signal: controller.signal,
          headers: { 'Content-Type': 'application/json' }, body
        }).catch(() => null)
        window.__homeViewport = { body, controller, response, started: Date.now() }
      }, () => finish(null), { enableHighAccuracy: true, maximumAge: 15000, timeout: 8000 })
    }).catch(() => finish(null))
  }).catch(() => null)
})()`
