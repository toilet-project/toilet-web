export type HomeRead<T> = (signal: AbortSignal) => Promise<{ value: T; expiresAt: number }>
type Snapshot<T> = { data?: T; error?: boolean }
const interval = 60_000
const timeout = 10_000
const empty = {}

// Anonymous feeds can be reused on a new mount in the same document.
// An authenticated feed belongs to a single component and is discarded on pause.
export function createHomeFeed<T>(read: HomeRead<T>, personal = false) {
  const listeners = new Set<() => void>()
  const observers = new Set<() => void>()
  let snapshot: Snapshot<T> = empty
  let due = 0
  let expires = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined

  function publish(next: Snapshot<T>) {
    snapshot = next
    listeners.forEach(notify => notify())
    observers.forEach(notify => notify())
  }
  function cancel() {
    clearTimeout(timer)
    request?.abort()
    request = undefined
  }
  function invalidate() {
    cancel()
    due = expires = 0
    publish(empty)
    queueMicrotask(sync)
  }
  function pause() {
    cancel()
    if (personal || snapshot.error || Date.now() >= due) {
      due = expires = 0
      publish(empty)
    } else schedule()
  }
  function failed() {
    due = expires = Date.now() + interval
    publish({ error: true })
    schedule()
  }
  function schedule() {
    clearTimeout(timer)
    if (!expires) return
    // Discard a cached value even when the reader left the page.
    timer = setTimeout(sync, Math.max(0, due - Date.now()))
  }
  function accept(value: T, expiresAt: number, restored = false) {
    const received = Date.now()
    if (expiresAt <= received) return failed()
    // A restored public result keeps its original deadline. Start the next
    // request before it runs out so a slow refresh need not blank the card.
    due = restored ? Math.max(received, expiresAt - timeout) : Math.min(received + interval, expiresAt)
    expires = Math.min(due + timeout, expiresAt)
    publish({ data: value })
    schedule()
  }
  async function sync() {
    const now = Date.now()
    const active = listeners.size > 0 && !document.hidden && navigator.onLine
    if (!active) return pause()
    if (request) return
    if (now < due) return schedule()
    if (now >= expires) publish(empty)
    const controller = new AbortController()
    request = controller
    // A late response must not repopulate a feed after revocation or a tab switch.
    clearTimeout(timer)
    timer = setTimeout(() => {
      cancel()
      failed()
    }, snapshot.data ? Math.min(timeout, expires - now) : timeout)
    try {
      const result = await read(controller.signal)
      if (controller.signal.aborted) return
      accept(result.value, result.expiresAt)
    } catch {
      if (!controller.signal.aborted) failed()
    } finally {
      if (request === controller) request = undefined
    }
  }
  function subscribe(notify: () => void) {
    listeners.add(notify)
    if (listeners.size === 1) {
      document.addEventListener('visibilitychange', sync)
      window.addEventListener('offline', sync)
      window.addEventListener('online', sync)
      window.addEventListener('pageshow', sync)
      window.addEventListener('pagehide', pause)
      queueMicrotask(sync)
    }
    return () => {
      listeners.delete(notify)
      if (listeners.size) return
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('offline', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('pageshow', sync)
      window.removeEventListener('pagehide', pause)
      void sync()
    }
  }
  return {
    subscribe, invalidate,
    watch(notify: () => void) {
      observers.add(notify)
      return () => { observers.delete(notify) }
    },
    prime(value: T, expiresAt: number) {
      cancel()
      accept(value, expiresAt)
    },
    restore(cached: { value: T; expiresAt: number } | undefined) {
      if (!personal && !snapshot.data && !request && cached && cached.expiresAt > Date.now()
        && cached.expiresAt <= Date.now() + interval) {
        accept(cached.value, cached.expiresAt, true)
      }
    },
    getSnapshot: (): Snapshot<T> => Date.now() < expires ? snapshot : empty,
    getServerSnapshot: (): Snapshot<T> => empty,
  }
}
