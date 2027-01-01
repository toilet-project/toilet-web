import type { R2BucketLike } from './sharedToiletCache.ts'

const COOLDOWN_KEY = 'indexnow/v1/cooldown.json'
const COOLDOWN_MINUTES = [30, 60, 120, 240, 480, 720, 1440]
const LEGACY_MAX_LEVEL = 4
type Snapshot = { etag: string; retryAt: number; level: number }

export class IndexNowRateLimitError extends Error {
  readonly retryAt: number
  constructor(retryAt: number) {
    super('IndexNow submission deferred by shared rate limit')
    this.name = 'IndexNowRateLimitError'
    this.retryAt = retryAt
  }
}

export function indexNowRetryAt(header: string | null, now: number, previousLevel = 0) {
  const requested = header && /^\d+$/.test(header.trim())
    ? now + Number(header) * 1000 : header ? Date.parse(header) : NaN
  const minutes = COOLDOWN_MINUTES[Math.min(previousLevel, COOLDOWN_MINUTES.length - 1)]
  return Math.max(now + minutes * 60_000,
    Number.isSafeInteger(requested) && requested <= 8_640_000_000_000_000 ? requested : 0)
}

export type IndexNowRateLimit = {
  check(): Promise<void>
  beforeSend(): Promise<Snapshot | null>
  defer(retryAt: number, previous: Snapshot | null): Promise<number>
  accepted(previous: Snapshot | null): Promise<void>
}

/** One small shared object; it contains no URLs and is not a pending-work queue. */
export function createIndexNowRateLimit(bucket: R2BucketLike, now: () => number = Date.now): IndexNowRateLimit {
  async function load(): Promise<Snapshot | null> {
    const object = await bucket.get(COOLDOWN_KEY)
    if (!object) return null
    const value = await object.json<{ schema?: unknown; retryAt?: unknown; level?: unknown; extendedLevel?: unknown }>()
    // Older v1 records carry a deadline but no history of consecutive 429s.
    const legacyLevel = value?.level === undefined ? 0 : value.level
    const level = value?.extendedLevel === undefined ? legacyLevel : value.extendedLevel
    if (!value || value.schema !== 1 || !Number.isSafeInteger(value.retryAt)
      || typeof value.retryAt !== 'number' || value.retryAt < 0 || value.retryAt > 8_640_000_000_000_000
      || typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > COOLDOWN_MINUTES.length
      || legacyLevel !== Math.min(level, LEGACY_MAX_LEVEL)
      || value.extendedLevel !== undefined && level <= LEGACY_MAX_LEVEL)
      throw new Error('Invalid IndexNow cooldown state')
    return { etag: object.etag, retryAt: value.retryAt, level }
  }
  async function beforeSend() {
    const current = await load()
    if (current && current.retryAt > now()) throw new IndexNowRateLimitError(current.retryAt)
    return current
  }
  function save(current: Snapshot | null, retryAt: number, level: number) {
    // A rolled-back Worker must still be able to read and honor the full deadline.
    return bucket.put(COOLDOWN_KEY, JSON.stringify({ schema: 1, retryAt, level: Math.min(level, LEGACY_MAX_LEVEL),
      ...(level > LEGACY_MAX_LEVEL ? { extendedLevel: level } : {}) }), {
      onlyIf: current ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    })
  }
  return {
    async check() { await beforeSend() },
    beforeSend,
    async accepted(previous) {
      // Only reset the expired pause seen by this request. A newer 429 must win.
      if (previous?.level) await save(previous, 0, 0)
    },
    async defer(retryAt, previous) {
      // Concurrent detail/district requests that started together count as one step.
      const level = Math.min((previous?.level ?? 0) + 1, COOLDOWN_MINUTES.length)
      let current = previous
      for (let attempt = 0; attempt < 5; attempt++) {
        if (current && current.retryAt >= retryAt) return current.retryAt
        if (await save(current, retryAt, Math.max(level, current?.level ?? 0))) return retryAt
        current = await load()
      }
      throw new Error('IndexNow cooldown contention')
    },
  }
}
