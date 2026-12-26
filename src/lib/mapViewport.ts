import type { fetchToiletsInBounds, ToiletMapItemResponse, ToiletMapSearchResponse } from '../api/toilets'
import { cellsForBounds, type MapBounds } from './mapCells.ts'
import type { InitialPageHint } from './mapListOrder.ts'
import { createMapRequestPool } from './compactMapRequests.ts'
import { createCompactSummaries, indexCompactGroups, MAX_COMPACT_SUMMARY_ROWS, type CompactPoint as Point } from './compactMapSummaries.ts'
import { groupToiletsByCoordinate, type MapPoint } from './toiletGrouping.ts'

export const MAP_LIST_PAGE_SIZE = 20

type Query = Parameters<typeof fetchToiletsInBounds>[0] & { firstPage?: InitialPageHint }
type Payload = { points: Point[]; toilets: ToiletMapItemResponse[] }
export type MapViewport = ToiletMapSearchResponse & {
  compactGroups?: MapPoint[]
  loadGroups?: (groups: MapPoint[], signal: AbortSignal) => Promise<ToiletMapItemResponse[]>
}

async function requestViewport(query: Query, signal: AbortSignal, groups?: Point[]): Promise<Payload> {
  const response = await fetch('/api/map-viewport', {
    method: 'POST', credentials: 'omit', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...query, groups }),
  })
  if (!response.ok) throw new Error(`Map viewport request failed (${response.status})`)
  const value = await response.json() as Payload
  if (!Array.isArray(value?.points) || !Array.isArray(value.toilets)) throw new Error('Invalid map viewport')
  return value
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

  async function read(query: Query, bounds: MapBounds, signal: AbortSignal): Promise<Payload> {
    const mask = query.filterFlags ?? 0
    const time = now()
    const match = snapshots.find(entry => entry.expires > time && entry.mask === mask && contains(entry.bounds, bounds))
    if (match) return {
      points: match.payload.points.filter(point => inside(point, bounds)),
      toilets: query.includeList ? match.payload.toilets.filter(item => inside([item.id, item.latitude, item.longitude], bounds)) : [],
    }
    const key = JSON.stringify([bounds, mask, Boolean(query.includeList), query.firstPage])
    const [result] = await request([key], signal, async (_, transport) => {
      const payload = await requestViewport(query, transport)
      checkPayload(payload, bounds, query.firstPage !== undefined)
      return { bounds, payload, mask, expires: time + TTL_MS }
    })
    signal.throwIfAborted()
    if (snapshots.includes(result) || result.expires <= now()
      || snapshots.some(entry => entry.mask === mask && entry.expires > result.expires && intersects(entry.bounds, bounds)))
      return result.payload
    for (let i = snapshots.length - 1; i >= 0; i--) {
      // An overlapping fresh response supersedes the older view; avoid resurrecting
      // a moved member when panning back. Never concatenate clipped viewports.
      const other = snapshots[i]
      if (other.expires <= now() || (other.mask === mask && intersects(other.bounds, bounds))) snapshots.splice(i, 1)
    }
    if (result.payload.points.length <= MAX_POINTS && result.payload.toilets.length <= MAX_COMPACT_SUMMARY_ROWS) {
      snapshots.unshift(result)
      while (snapshots.length > MAX_SNAPSHOTS || snapshots.reduce((sum, item) => sum + item.payload.points.length, 0) > MAX_POINTS)
        snapshots.pop()
      if (result.payload.toilets.length) summaries.seed(result.payload.points, result.payload.toilets, mask, result.expires)
    }
    return result.payload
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
    if (!Number.isInteger(zoom) || zoom < 1 || zoom >= 10 || !cellsForBounds(bounds)) return fallback(input, active)
    if (input.likedIds?.length === 0)
      return { meta: { map_level: zoom, display_type: 'MARKER', total_count: 0, result_count: 0 }, toilets: [], clusters: [] }
    const query = { ...input, likedIds: input.likedIds?.slice() }
    const personal = query.likedIds !== undefined
    try {
      const payload = personal ? await requestViewport(query, active)
        : await read({ ...query, firstPage: query.includeList ? firstPage : undefined }, bounds, active)
      active.throwIfAborted()
      if (personal) {
        checkPayload(payload, bounds)
        const liked = new Set(query.likedIds)
        if (payload.points.some(([id]) => !liked.has(id))) throw new Error('Invalid filtered map response')
      }
      const { points, toilets } = payload
      const meta = { map_level: zoom, display_type: 'MARKER' as const, total_count: points.length, result_count: points.length }
      if (toilets.length === points.length) return { meta, toilets: structuredClone(toilets), clusters: [] }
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
      return { meta, toilets: markers, clusters: [], compactGroups: groupToiletsByCoordinate(markers),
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

  return { fetch, clear() { scope.lifetime.abort(); scope = createPublicScope(now) } }
}

export function fetchMapViewport(query: Query, signal: AbortSignal, fallback: typeof fetchToiletsInBounds) {
  return createCompactViewportClient().fetch(query, signal, fallback)
}
