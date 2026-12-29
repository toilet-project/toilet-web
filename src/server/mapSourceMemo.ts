import type { R2BucketLike, R2ObjectBodyLike } from './sharedToiletCache'

const cellKey = /^map-source-cells\/v1\/cells\/(\d+)\/(\d+)\.json$/
const MAX_CELLS = 8
const MAX_BYTES = 2 * 1024 * 1024
const MAX_AGE_MS = 15_000

type Entry = { etag: string; size: number; expires: number; value: unknown }
type Entries = Map<string, Entry>
const decoded = new WeakMap<R2BucketLike, Entries>()

// R2 conditional GET can return metadata alone. Keep that wider contract local
// to this adapter so regular readers never see a missing body as a cache hit.
type ConditionalBucket = {
  get(key: string, options?: { onlyIf: { etagDoesNotMatch: string } }): Promise<
    (R2ObjectBodyLike & { size?: number }) | { etag: string; body?: never } | null>
}

function freezeJson(value: unknown) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) freezeJson(item)
  } else {
    for (const key of Object.keys(value)) freezeJson((value as Record<string, unknown>)[key])
  }
  Object.freeze(value)
}

function remember(entries: Entries, key: string, entry: Entry) {
  entries.delete(key)
  let bytes = entry.size
  for (const current of entries.values()) bytes += current.size
  for (const [oldest, current] of entries) {
    if (entries.size < MAX_CELLS && bytes <= MAX_BYTES) break
    entries.delete(oldest)
    bytes -= current.size
  }
  entries.set(key, entry)
}

// Cache only decoded public JSON, never an R2 object, stream, request or
// filtered response. The normal source reader still validates every record,
// applies preview expiration, and checks the global visibility generation.
export function withMapSourceMemo(bucket: R2BucketLike, now = Date.now, onReuse?: () => void): R2BucketLike {
  const entries = decoded.get(bucket) ?? new Map<string, Entry>()
  decoded.set(bucket, entries)
  const storage: ConditionalBucket = bucket
  return {
    async get(key) {
      const match = cellKey.exec(key)
      if (!match) return bucket.get(key)
      const time = now()
      for (const [id, entry] of entries) if (entry.expires <= time) entries.delete(id)
      const previous = entries.get(key)
      const found = previous
        ? await storage.get(key, { onlyIf: { etagDoesNotMatch: previous.etag } })
        : await storage.get(key)
      if (!found) {
        entries.delete(key)
        return null
      }
      if (!('json' in found)) {
        if (!previous || found.etag !== previous.etag || found.body != null)
          throw new Error('Unexpected map source metadata')
        onReuse?.()
        return {
          etag: previous.etag,
          json: async <T>() => previous.value as T,
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(previous.value)).buffer,
        }
      }
      // Some adapters ignore onlyIf and always return a full body. Consume
      // that response even with an unchanged etag. Never keep its I/O handle.
      entries.delete(key)
      const { size, etag } = found
      if (!etag || !size || !Number.isSafeInteger(size) || size < 0 || size > MAX_BYTES) return found
      return {
        etag,
        arrayBuffer: () => found.arrayBuffer(),
        async json<T>() {
          const value = await found.json<{ schema?: number; state?: string; cell?: string; data?: unknown[] }>()
          if (value?.schema === 1 && value.state === 'data' && Array.isArray(value.data)
            && value.cell === `${match[1]}:${match[2]}`) {
            freezeJson(value)
            remember(entries, key, { etag, size, expires: now() + MAX_AGE_MS, value })
          }
          return value as T
        },
      }
    },
    put(key, value, options) {
      entries.delete(key)
      return bucket.put(key, value, options)
    },
  }
}
