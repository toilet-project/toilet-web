import type { ListReviewSummary, ReviewSummary } from './reviewApi'

type Row = ListReviewSummary | null
type Listener = (value: Row, pending?: boolean) => void
type Batch = (ids: number[]) => Promise<Map<number, ListReviewSummary> | null>
type Single = { onlyRows: boolean; promise: Promise<ReviewSummary> }
export const REVIEW_SUMMARY_BATCH_SIZE = 20

function isFullSummary(value: Row | undefined): value is ReviewSummary {
  return Boolean(value && 'paperSampleCount' in value)
}

/** Only anonymous aggregates are shared. An omitted row is distinct from a zero rating. */
export function createListReviewCache(load: (id: number) => Promise<ReviewSummary>, now = Date.now, batch?: Batch) {
  const cache = new Map<number, { value: Row | ReviewSummary; expires: number }>()
  const listeners = new Map<number, Set<Listener>>()
  const pending = new Map<number, Single>()
  const queue: (() => void)[] = []
  const waiting = new Set<number>()
  const fetching = new Set<number>()
  let running = 0, scheduled = false

  function read(id: number) {
    const entry = cache.get(id)
    if (entry && entry.expires > now()) return entry.value
    cache.delete(id)
    return undefined
  }

  function remember(id: number, value: Row | ReviewSummary) {
    cache.delete(id)
    cache.set(id, { value, expires: now() + 60_000 })
    while (cache.size > 128) cache.delete(cache.keys().next().value!)
    listeners.get(id)?.forEach(listener => listener(value))
  }

  function pump() {
    while (running < 3 && queue.length) queue.shift()!()
  }

  // Detail views need the full summary. They also take ownership of a pending
  // fallback read if its original list row has since left the viewport.
  function get(id: number, onlyRows = false): Promise<ReviewSummary> {
    const cached = read(id)
    if (isFullSummary(cached)) return Promise.resolve(cached)
    const existing = pending.get(id)
    if (existing) {
      if (!onlyRows) existing.onlyRows = false
      return existing.promise
    }
    waiting.delete(id)
    fetching.delete(id)
    const promise = new Promise<ReviewSummary>((resolve, reject) => {
      const run = () => {
        const job = pending.get(id)
        if (!job || job.promise !== promise || job.onlyRows && !listeners.has(id)) {
          if (job?.promise === promise) pending.delete(id)
          reject(new DOMException('Review summary no longer needed', 'AbortError'))
          return
        }
        running++
        void Promise.resolve().then(() => load(id)).then(value => {
          if (pending.get(id) !== job) throw new DOMException('Review summary invalidated', 'AbortError')
          remember(id, value)
          return value
        }).then(resolve, reject).finally(() => {
          running--
          if (pending.get(id) === job) pending.delete(id)
          pump()
        })
      }
      if (onlyRows) queue.push(run)
      else queue.unshift(run)
    })
    pending.set(id, { onlyRows, promise })
    pump()
    return promise
  }

  function loadRow(id: number) {
    if (listeners.has(id)) void get(id, true).catch(() => undefined)
  }

  async function flush() {
    try {
      const ids = [...waiting].slice(0, REVIEW_SUMMARY_BATCH_SIZE)
      for (const id of ids) waiting.delete(id)
      if (!batch || ids.length < 2) {
        ids.forEach(loadRow)
        return
      }
      for (const id of ids) fetching.add(id)
      const rows = await batch(ids)
      if (rows === null) {
        // A server without this route needs only one capability probe per tab.
        batch = undefined
        fetching.forEach(loadRow)
      } else {
        for (const id of fetching) remember(id, rows.get(id) ?? null)
      }
    } catch {
      // Do not multiply timeouts, rate limits or malformed responses into N retries.
    } finally {
      fetching.clear()
      scheduled = false
      if (waiting.size) schedule()
    }
  }

  function schedule() {
    if (scheduled) return
    scheduled = true
    // Neighboring visible rows have independent dwell timers. Collect them in one frame.
    setTimeout(() => void flush(), 16)
  }

  function watch(id: number, listener: Listener) {
    const subscribers = listeners.get(id) ?? new Set<Listener>()
    listeners.set(id, subscribers)
    subscribers.add(listener)
    const value = read(id)
    // A pending lookup is not a deletion. A still-mounted row can retain its
    // rating until the refreshed aggregate (including an explicit null) arrives.
    listener(value ?? null, value === undefined)
    if (value === undefined && !pending.has(id) && !fetching.has(id)) {
      waiting.add(id)
      schedule()
    }
    return () => {
      subscribers.delete(listener)
      if (!subscribers.size) {
        listeners.delete(id)
        waiting.delete(id)
      }
    }
  }

  function invalidate(id: number) {
    cache.delete(id)
    pending.delete(id)
    waiting.delete(id)
    fetching.delete(id)
    listeners.get(id)?.forEach(listener => listener(null))
    loadRow(id)
  }

  return { get: (id: number) => get(id), watch, invalidate }
}
