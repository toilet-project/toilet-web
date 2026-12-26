import type { fetchToiletsInBounds, ToiletMapItemResponse, ToiletMapSearchResponse } from '../api/toilets'
import { cellsForBounds } from './mapCells.ts'
import { groupToiletsByCoordinate, type MapPoint } from './toiletGrouping.ts'

export const MAP_LIST_PAGE_SIZE = 20

type Query = Parameters<typeof fetchToiletsInBounds>[0]
type Point = [id: number, latitude: number, longitude: number]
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

// The client ranks public coordinates locally. The user's GPS/reference point
// never enters the list request. Only selected public coordinates go back.
function groupReader(query: Query, points: Point[]) {
  const coordinates = new Map(points.map(point => [point[0], point]))
  const summaries = new Map<number, ToiletMapItemResponse[]>()
  return async (groups: MapPoint[], signal: AbortSignal) => {
    if (!groups.length || groups.length > MAP_LIST_PAGE_SIZE) throw new Error('Invalid page size')
    const requested = groups.map(group => {
      const point = coordinates.get(group.id ?? group.toilets?.[0]?.id ?? 0)
      if (!point || point[1] !== group.latitude || point[2] !== group.longitude) throw new Error('Invalid map group')
      return point
    })
    const missing = requested.filter(([id]) => !summaries.has(id))
    if (missing.length) {
      const { toilets } = await requestViewport(query, signal, missing)
      signal.throwIfAborted()
      const page = new Map(missing.map(([, lat, lng]) => [`${lat}:${lng}`, [] as ToiletMapItemResponse[]]))
      for (const item of toilets) {
        const point = coordinates.get(item.id)
        if (point && point[1] === item.latitude && point[2] === item.longitude)
          page.get(`${item.latitude}:${item.longitude}`)?.push(item)
      }
      for (const [id, lat, lng] of missing) {
        const members = page.get(`${lat}:${lng}`)!
        if (members[0]?.id === id) summaries.set(id, members)
      }
    }
    return requested.flatMap(([id]) => summaries.get(id) ?? [])
  }
}

export async function fetchMapViewport(query: Query, signal: AbortSignal, fallback: typeof fetchToiletsInBounds): Promise<MapViewport> {
  const { southLat: south, northLat: north, westLng: west, eastLng: east, zoom } = query
  if (zoom >= 10 || !cellsForBounds({ south, north, west, east })) return fallback(query, signal)
  if (query.likedIds?.length === 0)
    return { meta: { map_level: zoom, display_type: 'MARKER', total_count: 0, result_count: 0 }, toilets: [], clusters: [] }
  try {
    const { points, toilets } = await requestViewport(query, signal)
    signal.throwIfAborted()
    const markers = points.map(([id, latitude, longitude]) => {
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || latitude < south || latitude > north || longitude < west || longitude > east) throw new Error('Invalid point')
      return { id, latitude, longitude, name: '' }
    })
    const meta = { map_level: zoom, display_type: 'MARKER' as const, total_count: points.length, result_count: points.length }
    // A small desktop list fits in the first response. A closed mobile list
    // needs no summaries, even when a single marker is visible.
    if (toilets.length === points.length && toilets.every((item, index) => item.id === points[index][0]
      && item.latitude === points[index][1] && item.longitude === points[index][2]))
      return { meta, toilets, clusters: [] }
    return { meta, toilets: markers, clusters: [], compactGroups: groupToiletsByCoordinate(markers),
      loadGroups: groupReader(query, points) }
  } catch (error) {
    if (signal.aborted) throw error
    // During a rolling deployment or source outage keep the existing bounded,
    // filter-aware reader. Never turn a private selection into a public query.
    return fallback(query, signal)
  }
}
