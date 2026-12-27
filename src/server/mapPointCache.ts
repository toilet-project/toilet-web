import type { ToiletMapItemResponse } from '../api/toilets'
import type { MapCell } from '../lib/mapCells'
import { MAP_FILTER_SCHEMA, sanitizeMapFilterPoints, type MapFilterPoint } from '../lib/mapFilters.ts'
import { splitMarkers } from './mapCellBatch.ts'
import type { R2BucketLike } from './sharedToiletCache'

// Every signed map edit changes the namespace for all edge locations. A slow
// writer can finish in its old namespace without reviving a private marker.
const VERSION_KEY = 'map-point-cache/v1/version.json'
const LIFETIME = 15_000
const REFRESH_AT = 10_000
const LOOKUP_BUDGET = 150
type Groups = ToiletMapItemResponse[][]
type Schedule = (work: Promise<void>) => void
export type PointCacheOptions = {
  cache: Pick<Cache, 'match' | 'put'>
  waitUntil: Schedule
  scope: 'preview' | 'production'
  now?: () => number
  report: (state: 'hit' | 'fill' | 'refresh' | 'bypass', ttl: number) => void
}

export async function invalidatePointCache(bucket: R2BucketLike) {
  const saved = await bucket.put(VERSION_KEY, JSON.stringify({ version: crypto.randomUUID() }),
    { httpMetadata: { contentType: 'application/json' } })
  if (!saved) throw new Error('Map point cache invalidation failed')
}

export async function pointCacheOptions(report: PointCacheOptions['report']): Promise<PointCacheOptions | undefined> {
  const cache = await globalThis.caches?.open?.('public-map-points-v1').catch(() => undefined)
  if (!cache) return
  const { getCloudflareContext } = await import('@opennextjs/cloudflare')
  const { ctx } = await getCloudflareContext({ async: true })
  if (ctx?.waitUntil) return { cache, waitUntil: job => ctx.waitUntil(job), report,
    scope: process.env.SITE_INDEXABLE === 'false' ? 'preview' : 'production' }
}

async function lookup(bucket: R2BucketLike, cells: MapCell[], { cache, scope }: PointCacheOptions) {
  const object = await bucket.get(VERSION_KEY)
  const version = object ? (await object.json<{ version: string }>()).version : 'initial'
  if (object && !/^[a-f0-9-]{36}$/.test(version)) throw new Error('Invalid map point generation')
  const host = scope === 'preview' ? 'preview.geupddong.com' : 'geupddong.com'
  // Only complete rectangles are eligible. Ignore cell order and never key
  // by the exact viewport, a user's filters, location or ID list.
  const xs = cells.map(cell => cell.x), ys = cells.map(cell => cell.y)
  const key = 'https://' + host + '/__internal/map-points/v1/' + version + '/' +
    [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].join('-')
  const response = await cache.match(key)
  if (!response) return { key }
  const { at, points } = await response.json() as { at: number; points: unknown }
  if (!Number.isSafeInteger(at)) throw new Error('Invalid map point age')
  const markers = sanitizeMapFilterPoints(points).map(([id, latitude, longitude, filterFlags]) =>
    ({ id, latitude, longitude, filterFlags, name: '', filterSchema: MAP_FILTER_SCHEMA }))
  return { key, at, groups: splitMarkers(cells, markers, true) }
}

async function save(cache: PointCacheOptions['cache'], key: string, at: number, groups: Groups, now: () => number) {
  const seconds = Math.floor((at + LIFETIME - now()) / 1000)
  if (seconds < 1) return
  const points = new Map<number, MapFilterPoint>()
  for (const group of groups) for (const row of group)
    points.set(row.id, [row.id, row.latitude, row.longitude, row.filterFlags!])
  await cache.put(key, Response.json({ at, points: Array.from(points.values()) },
    { headers: { 'Cache-Control': 'public, max-age=' + seconds } }))
}

// Only share a refresh flag. Worker requests must never await another request's I/O.
const refreshing = new Set<string>()
export async function readPublicPoints(bucket: R2BucketLike, cells: MapCell[], load: () => Promise<Groups>,
  options: PointCacheOptions) {
  const { cache, waitUntil, report, now = Date.now } = options
  const started = now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), LOOKUP_BUDGET) })
  const entry = await Promise.race([lookup(bucket, cells, options), timeout])
    .catch(() => null).finally(() => clearTimeout(timer))
  if (!entry) {
    report('bypass', LIFETIME)
    return { groups: await load(), originReads: 1 }
  }
  const { key, at, groups } = entry
  const age = at === undefined ? Infinity : now() - at
  const schedule = (task: () => Promise<void>) => {
    if (refreshing.has(key)) return false
    refreshing.add(key)
    const work = Promise.resolve().then(task).catch(() => {
      console.error('Background map point cache update failed')
    }).finally(() => refreshing.delete(key))
    try { waitUntil(work) } catch { return false }
    return true
  }
  if (groups && age >= 0 && age < LIFETIME) {
    const refresh = age >= REFRESH_AT && schedule(async () => save(cache, key, started, await load(), now))
    report(refresh ? 'refresh' : 'hit', LIFETIME - age)
    return { groups, originReads: refresh ? 1 : 0 }
  }
  const fresh = await load()
  const scheduled = schedule(() => save(cache, key, started, fresh, now))
  report(scheduled ? 'fill' : 'bypass', LIFETIME)
  return { groups: fresh, originReads: 1 }
}
