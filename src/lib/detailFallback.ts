const INITIAL_WAIT_MS = 80
const MAX_WAIT_MS = 180

// One per mounted map. Only a matching route that arrived before the fallback
// started can supply a new cache entry. History restores do not renew it.
export function createDetailFallback(now = () => performance.now()) {
  let waitMs = INITIAL_WAIT_MS
  let currentRoute: number | null = null
  let pending: { id: number; started: number; requested: boolean; cancel: () => void } | null = null

  return {
    routeChanged(id: number | null) {
      currentRoute = id
      if (!pending || pending.id !== id) return false
      const suppliedByRoute = !pending.requested
      const elapsed = now() - pending.started
      // Allow a little scheduling jitter on the next selection. Slow routes
      // keep JSON immediate until a quick transition is observed.
      waitMs = elapsed > MAX_WAIT_MS ? 0 : Math.min(MAX_WAIT_MS, Math.ceil(elapsed) + 32)
      pending.cancel()
      return suppliedByRoute
    },
    schedule(id: number, retry: boolean, request: () => void) {
      pending?.cancel()
      // History restoration after expiry and explicit retries always refresh.
      if (retry || currentRoute === id) {
        request()
        return () => {}
      }
      const entry = { id, started: now(), requested: false, cancel }
      let timer: ReturnType<typeof setTimeout> | undefined
      function cancel() {
        clearTimeout(timer)
        if (pending === entry) pending = null
      }
      pending = entry
      const start = () => {
        entry.requested = true
        waitMs = 0 // A stalled route must not delay subsequent cards.
        request()
      }
      if (waitMs) timer = setTimeout(start, waitMs)
      else start()
      return cancel
    },
  }
}
