import type { fetchToiletsInBounds, ToiletMapItemResponse, ToiletMapSearchResponse } from '../api/toilets'
import { cellsForBounds, type MapBounds } from './mapCells.ts'
import { MAP_LIST_PAGE_SIZE, type InitialPageHint } from './mapListOrder.ts'
import { createMapRequestPool } from './compactMapRequests.ts'
import { takeHomeViewport } from './homeStartup.ts'
import { createCompactSummaries, indexCompactGroups, MAX_COMPACT_SUMMARY_ROWS, type CompactPoint as Point } from './compactMapSummaries.ts'
import { groupToiletsByCoordinate, type MapPoint } from './toiletGrouping.ts'

export { MAP_LIST_PAGE_SIZE }
export const MAX_LIST_ZOOM_LEVEL = 6
export const HOME_NEARBY_SPAN = 0.02
const FINEST_CLUSTER_LEVEL = 10

type Query = Parameters<typeof fetchToiletsInBounds>[0] & { firstPage?: InitialPageHint | 'nearby' }
type Payload = { points: Point[]; toilets: ToiletMapItemResponse[] }
export type MapViewport = ToiletMapSearchResponse & {
  /** Absolute expiry of the public points, including reused or clipped snapshots. */
  publicExpiresAt?: number
  compactGroups?: MapPoint[]
  loadGroups?: (groups: MapPoint[], signal: AbortSignal) => Promise<ToiletMapItemResponse[]>
}

function pointTtlMs(value: string | null) {
  if (value === null) return TTL_MS
  return /^\d+$/.test(value) ? Math.min(Number(value), TTL_MS) : 0
}

function postViewport(body: string, signal: AbortSignal, nearby: boolean) {
  return fetch('/api/map-viewport', {
    method: 'POST', credentials: 'omit', cache: 'no-store',
    priority: nearby ? 'high' : 'auto',
    signal, headers: { 'Content-Type': 'application/json' }, body,
  })
}

// Reserve half the existing five-second budget for one more read if the
// first connection stalls before headers. Never race two active requests.
async function nearbyResponse(body: string, signal: AbortSignal) {
  const early = takeHomeViewport(body, signal)
  const elapsed = early ? Math.max(0, Date.now() - early.started) : 0
  const first = early?.controller ?? new AbortController()
  let stalled = false
  const timer = setTimeout(() => {
    if (first.signal.aborted) return
    stalled = true
    first.abort()
  }, Math.max(0, 2_500 - elapsed))
  try {
    const response = early ? await early.response
      : await postViewport(body, AbortSignal.any([signal, first.signal]), true)
    signal.throwIfAborted()
    if (response) return { response, elapsed }
    if (!stalled) first.signal.throwIfAborted()
  } catch (error) {
    if (!stalled) throw error
  } finally { clearTimeout(timer) }
  signal.throwIfAborted()
  if (typeof document !== 'undefined' && document.hidden) throw new DOMException('Hidden', 'AbortError')
  return { response: await postViewport(body, signal, true), elapsed: 0 }
}

async function requestViewport(query: Query, signal: AbortSignal, groups?: Point[]) {
  const body = JSON.stringify({ ...query, groups })
  const nearby = query.firstPage === 'nearby' && !groups
  // Exclude the wider rural fallback and allow for floating-point subtraction.
  const diameter = 2 * HOME_NEARBY_SPAN + 1e-8
  const initial = nearby && query.northLat - query.southLat <= diameter && query.eastLng - query.westLng <= diameter
  const { response, elapsed } = initial ? await nearbyResponse(body, signal)
    : { response: await postViewport(body, AbortSignal.any([signal, AbortSignal.timeout(12_000)]), nearby), elapsed: 0 }
  if (!response.ok) throw new Error(`Map viewport request failed (${response.status})`)
  const value = await response.json() as Payload
  if (!Array.isArray(value?.points) || !Array.isArray(value.toilets)) throw new Error('Invalid map viewport')
  const ttl = pointTtlMs(response.headers.get('X-Map-Point-Ttl-Ms'))
  return { points: value.points, toilets: value.toilets, ttl: Math.max(0, ttl - elapsed) }
}

// Only a complete, public response can cover another view. A partially overlapping
// pan still needs a new point query, but may reuse verified group summaries.
const TTL_MS = 15_000
const MAX_SNAPSHOTS = 4
const MAX_POINTS = 50_000
type Snapshot = { bounds: MapBounds; mask: number; payload: Payload; expires: number }

function inside([, latitude, longitude]: Point, bounds: MapBounds) {
  return latitude >= bounds.south && latitude <= bounds.north && longitude >= bounds.west && longitude <= bounds.east
}

function contains(outer: MapBounds, inner: MapBounds) {
  return outer.south <= inner.south && outer.north >= inner.north && outer.west <= inner.west && outer.east >= inner.east
}

function intersects(left: MapBounds, right: MapBounds) {
  return left.west <= right.east && left.east >= right.west && left.south <= right.north && left.north >= right.south
}

// Both sets are validated in ascending ID order. An ID on only one side
// must be outside the other view. A shared ID must not have moved, even
// between the two non-overlapping edges of the views.
function consistentOverlap(previous: Snapshot, next: Snapshot) {
  const left = previous.payload.points, right = next.payload.points
  let i = 0, j = 0
  while (i < left.length || j < right.length) {
    if (j === right.length || (i < left.length && left[i][0] < right[j][0])) {
      if (inside(left[i++], next.bounds)) return false
    } else if (i === left.length || right[j][0] < left[i][0]) {
      if (inside(right[j++], previous.bounds)) return false
    } else {
      if (left[i][1] !== right[j][1] || left[i][2] !== right[j][2]) return false
      i++
      j++
    }
  }
  return true
}

function checkPayload({ points, toilets }: Payload, bounds: MapBounds, firstPage = false) {
  let last = 0
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 3 || !Number.isSafeInteger(point[0]) || point[0] <= last
      || !Number.isFinite(point[1]) || !Number.isFinite(point[2]) || !inside(point, bounds)) throw new Error('Invalid map point')
    last = point[0]
  }
  if (!toilets.length) return
  if (!firstPage && toilets.length !== points.length) throw new Error('Incomplete map summaries')
  // Optional first-page rows are an ordered subset of the full point list.
  let index = 0
  for (const item of toilets) {
    while (index < points.length && points[index][0] < item.id) index++
    const point = points[index++]
    if (!point || item.id !== point[0] || typeof item.name !== 'string' || item.latitude !== point[1]
      || item.longitude !== point[2]) throw new Error('Invalid map summary')
  }
}

function createPublicScope(now: () => number) {
  const lifetime = new AbortController()
  const snapshots: Snapshot[] = []
  const request = createMapRequestPool<Snapshot>()
  const summaries = createCompactSummaries(now, TTL_MS, true)

  async function read(query: Query, bounds: MapBounds, signal: AbortSignal): Promise<Snapshot> {
    const mask = query.filterFlags ?? 0
    const time = now()
    const match = snapshots.find(entry => entry.expires > time && entry.mask === mask && contains(entry.bounds, bounds))
    if (match) return {
      bounds, mask, expires: match.expires,
      payload: {
        points: match.payload.points.filter(point => inside(point, bounds)),
        toilets: query.includeList ? match.payload.toilets.filter(item => inside([item.id, item.latitude, item.longitude], bounds)) : [],
      },
    }
    const key = JSON.stringify([bounds, mask, Boolean(query.includeList), query.firstPage])
    const [result] = await request([key], signal, async (_, transport) => {
      const payload = await requestViewport(query, transport)
      checkPayload(payload, bounds, query.firstPage !== undefined)
      // Network and decoding time count against the original point lifetime.
      return { bounds, payload, mask, expires: time + payload.ttl }
    })
    signal.throwIfAborted()
    if (snapshots.includes(result) || result.expires <= now()
      || snapshots.some(entry => entry.mask === mask && entry.expires > result.expires && intersects(entry.bounds, bounds)))
      return result
    const cacheable = result.payload.points.length <= MAX_POINTS && result.payload.toilets.length <= MAX_COMPACT_SUMMARY_ROWS
    for (let i = snapshots.length - 1; i >= 0; i--) {
      const other = snapshots[i]
      if (other.expires <= now()) { snapshots.splice(i, 1); continue }
      if (other.mask !== mask || !intersects(other.bounds, bounds)) continue
      // Keep compact points for a pan back, never stitch views or renew expiry.
      // Discard inline rows so the shared group cache supplies newer summaries.
      // Full named lists retain their existing refresh behavior.
      if (cacheable && other.payload.toilets.length < other.payload.points.length && consistentOverlap(other, result)) {
        snapshots[i] = { ...other, payload: { points: other.payload.points, toilets: [] } }
      } else snapshots.splice(i, 1)
    }
    if (cacheable) {
      snapshots.unshift(result)
      while (snapshots.length > MAX_SNAPSHOTS || snapshots.reduce((sum, item) => sum + item.payload.points.length, 0) > MAX_POINTS)
        snapshots.pop()
      if (result.payload.toilets.length) summaries.seed(result.payload.points, result.payload.toilets, mask, result.expires)
    }
    return result
  }
  return { lifetime, summaries, read }
}

export function createCompactViewportClient({ now = Date.now }: { now?: () => number } = {}) {
  let scope = createPublicScope(now)
  async function fetch({ firstPage, ...input }: Query, signal: AbortSignal, fallback: typeof fetchToiletsInBounds): Promise<MapViewport> {
    const { southLat: south, northLat: north, westLng: west, eastLng: east, zoom } = input
    const bounds = { south, north, west, east }
    const { lifetime, summaries, read } = scope
    const active = AbortSignal.any([signal, lifetime.signal])
    active.throwIfAborted()
    if (!Number.isInteger(zoom) || zoom < 1 || zoom >= FINEST_CLUSTER_LEVEL) return fallback(input, active)
    // Above the list cutoff the public map needs counts only. Clip the finest
    // server bins to the real bounds, then merge in screen space at the actual zoom.
    if (zoom > MAX_LIST_ZOOM_LEVEL && !input.includeList && (input.filterFlags ?? 0) === 0 && input.likedIds === undefined) {
      const overview = await fallback({ ...input, zoom: FINEST_CLUSTER_LEVEL }, active)
      active.throwIfAborted()
      return { ...overview, meta: { ...overview.meta, map_level: zoom } }
    }
    if (!cellsForBounds(bounds)) return fallback(input, active)
    if (input.likedIds?.length === 0)
      return { meta: { map_level: zoom, display_type: 'MARKER', total_count: 0, result_count: 0 }, toilets: [], clusters: [] }
    const query = { ...input, likedIds: input.likedIds?.slice() }
    const personal = query.likedIds !== undefined
    try {
      const hint = query.includeList || firstPage === 'nearby' ? firstPage : undefined
      const snapshot = personal ? undefined : await read({ ...query, firstPage: hint }, bounds, active)
      const payload = snapshot ? snapshot.payload : await requestViewport(query, active)
      active.throwIfAborted()
      if (personal) {
        checkPayload(payload, bounds)
        const liked = new Set(query.likedIds)
        if (payload.points.some(([id]) => !liked.has(id))) throw new Error('Invalid filtered map response')
      }
      const { points, toilets } = payload
      const meta = { map_level: zoom, display_type: 'MARKER' as const, total_count: points.length, result_count: points.length }
      const publicExpiresAt = snapshot?.expires
      if (toilets.length === points.length) return { meta, publicExpiresAt, toilets: structuredClone(toilets), clusters: [] }
      const markers = points.map(([id, latitude, longitude]) => ({ id, latitude, longitude, name: '' }))
      const groups = indexCompactGroups(points, query.filterFlags ?? 0)
      // A private result can coalesce an in-flight prefetch and click on that
      // very result, but its coordinates and summaries never enter public caches.
      const pool = personal ? createCompactSummaries(now, TTL_MS, false) : summaries
      const load = pool.reader(groups, async (selected, transport) => {
        const page = await requestViewport(query, transport, selected)
        if (page.points.length) throw new Error('Invalid map page')
        return page.toilets
      }, lifetime.signal)
      return { meta, publicExpiresAt, toilets: markers, clusters: [], compactGroups: groupToiletsByCoordinate(markers),
        loadGroups: (selected, signal) => {
          if (!selected.length || selected.length > MAP_LIST_PAGE_SIZE) return Promise.reject(new Error('Invalid page size'))
          return load(selected, signal)
        } }
    } catch (error) {
      if (active.aborted) throw error
      // During a rolling deployment or source outage preserve the exact filters.
      return fallback(input, active)
    }
  }

  function fetchMarkers(input: Parameters<typeof fetchToiletsInBounds>[0], signal: AbortSignal, fallback: typeof fetchToiletsInBounds) {
    if (input.likedIds !== undefined) return fetch(input, signal, fallback)
    // Desktop and mobile share public points. Legacy responses have no
    // loadGroups reader, so keep the caller's list intent on that path.
    return fetch({ ...input, includeList: false }, signal,
      (query, active) => fallback({ ...query, includeList: input.includeList }, active))
  }

  return { fetch, fetchMarkers, clear() { scope.lifetime.abort(); scope = createPublicScope(now) } }
}

export function fetchMapViewport(query: Query, signal: AbortSignal, fallback: typeof fetchToiletsInBounds) {
  return createCompactViewportClient().fetch(query, signal, fallback)
}
