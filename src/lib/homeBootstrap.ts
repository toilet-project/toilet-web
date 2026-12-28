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
  /* HOME_DISTRICT_LOOKUP */
  const preview = location.origin === 'https://preview.geupddong.com'
  if (preview) {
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
  const popular = new AbortController()
  window.__homePopular = { controller: popular }
  function cancelPopular() {
    if (window.__homePopular?.controller === popular) delete window.__homePopular
    popular.abort()
  }
  const clear = () => {
    if (window.__homePosition === entry) delete window.__homePosition
    if (window.__homeViewport?.controller === controller) delete window.__homeViewport
    cancelPopular()
    controller.abort()
  }
  // React can take over while the atlas is downloading. The first reader
  // claims the request, and only a matching district and endpoint may use it.
  async function startPopular(longitude, latitude, permission) {
    if (typeof homeDistrictCode !== 'function' || !window.__homeDistricts) return
    const data = await window.__homeDistricts
    if (!data || document.hidden || permission.state !== 'granted' || popular.signal.aborted ||
        window.__homePopular?.controller !== popular) return
    const code = homeDistrictCode(data, longitude, latitude)
    if (!/^[0-9]{5}$/.test(code)) return
    let cached
    try { cached = JSON.parse(sessionStorage.getItem('home:public-district:v1')) } catch {}
    if (cached?.scope === code && cached.until > Date.now()) return
    const query = '?sigunguCode=' + code
    const url = preview ? '/api/home-preview' + query : 'https://api.geupddong.com/api/v1/toilets/popular' + query
    if (!preview && location.origin !== 'https://geupddong.com') return
    const started = Date.now()
    const response = fetch(url, { credentials: 'omit', cache: 'no-store', signal: popular.signal }).catch(() => null)
    window.__homePopular = { url, started, response, controller: popular }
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
      // Public boundaries only. Never send the device coordinates to locate its district.
      const href = document.querySelector?.('meta[name="home-districts"]')?.content
      if (href && /^\\/home-districts\\/[0-9a-f]{16}\\.json$/.test(href)) {
        const district = new AbortController()
        const limit = setTimeout(() => district.abort(), 3000)
        window.__homeDistricts = fetch(href, { credentials: 'omit', signal: district.signal })
          .then(r => r.ok ? r.json() : null).catch(() => null).finally(() => clearTimeout(limit))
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
        startPopular(longitude, latitude, permission).catch(cancelPopular)
      }, () => finish(null), { enableHighAccuracy: true, maximumAge: 15000, timeout: 8000 })
    }).catch(() => finish(null))
  }).catch(() => null)
})()`
