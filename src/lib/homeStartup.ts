type EarlyPosition = { started: number; fix: Promise<GeolocationPosition | null>; controller?: AbortController }
type EarlyViewport = { started: number; body: string; response: Promise<Response | null>; controller: AbortController }
type PopularStartup = { controller: AbortController } | (Omit<EarlyViewport, 'body'> & { url: string })

declare global {
  interface Window {
    __homePosition?: EarlyPosition
    __homeDistricts?: Promise<unknown>
    __homePopular?: PopularStartup
    __homeViewport?: EarlyViewport
    __homeRanking?: Omit<EarlyViewport, 'body'>
  }
}

export function takeHomeRanking(signal: AbortSignal) {
  if (typeof window === 'undefined') return
  const entry = window.__homeRanking
  delete window.__homeRanking
  if (!entry || signal.aborted || entry.controller.signal.aborted) return
  signal.addEventListener('abort', () => entry.controller.abort(), { once: true, signal: entry.controller.signal })
  return entry
}

export function discardHomeViewport() {
  if (typeof window === 'undefined') return
  window.__homeViewport?.controller.abort()
  delete window.__homeViewport
}

export function takeHomePopular(url: string, signal: AbortSignal) {
  if (typeof window === 'undefined') return
  const entry = window.__homePopular
  delete window.__homePopular
  if (!entry) return
  if (!('url' in entry) || entry.url !== url || signal.aborted || entry.controller.signal.aborted ||
      Date.now() < entry.started || Date.now() - entry.started > 10_000) {
    entry.controller.abort()
    return
  }
  signal.addEventListener('abort', () => entry.controller.abort(), { once: true, signal: entry.controller.signal })
  return entry
}

export function cancelHomeStartup() {
  if (typeof window === 'undefined') return
  window.__homePosition?.controller?.abort()
  delete window.__homePosition
  window.__homePopular?.controller.abort()
  delete window.__homePopular
  discardHomeViewport()
}

export function takeHomeViewport(body: string, signal: AbortSignal) {
  if (typeof window === 'undefined') return
  const entry = window.__homeViewport
  if (!entry) return
  delete window.__homeViewport
  const age = Date.now() - entry.started
  if (entry.body !== body || age < 0 || age > 5_000 || signal.aborted || entry.controller.signal.aborted) {
    entry.controller.abort()
    return
  }
  signal.addEventListener('abort', () => entry.controller.abort(), { once: true, signal: entry.controller.signal })
  return entry
}

export function takeHomePosition() {
  if (typeof window === 'undefined') return
  const entry = window.__homePosition
  delete window.__homePosition
  if (entry && Date.now() - entry.started <= 15_000) return entry
}
