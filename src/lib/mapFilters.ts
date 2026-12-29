import type { ToiletMapItemResponse, ToiletMapSearchResponse } from '../api/toilets'
import type { MapBounds } from './mapCells'
import { mapClusterGridFactor, mapClusterZoomSupported, validClusterBounds } from './mapClusters.ts'

// Public, affirmative attributes only. Unknown values never satisfy a condition.
export const MAP_FILTER_SCHEMA = 3
export const MAX_MAP_FILTER_LIKED_IDS = 10_000
export type MapFilterPoint = [id: number, latitude: number, longitude: number, flags: number]
export type MapFilterInput = { bounds: MapBounds; zoom: number; includeList: boolean;
  filterFlags: number; likedIds?: number[] }

export function validFilterFlags(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 127
}

export function completeFilterMarker(marker: { filterFlags?: unknown; filterSchema?: unknown }): boolean {
  return marker.filterSchema === MAP_FILTER_SCHEMA && validFilterFlags(marker.filterFlags)
}

export function matchesMapFilters(flags: unknown, mask: number): boolean {
  return validFilterFlags(mask) && (mask === 0 || (validFilterFlags(flags) && (flags & mask) === mask))
}

export function parseMapFilterInput(value: unknown): MapFilterInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  const bounds = { south: input.southLat, north: input.northLat,
    west: input.westLng, east: input.eastLng } as MapBounds
  if (!validClusterBounds(bounds) || !Number.isInteger(input.zoom) || Number(input.zoom) < 1 || Number(input.zoom) > 14
    || (input.includeList !== undefined && typeof input.includeList !== 'boolean')
    || !validFilterFlags(input.filterFlags ?? 0)) return null
  let likedIds: number[] | undefined
  if (input.likedIds !== undefined) {
    if (!Array.isArray(input.likedIds) || input.likedIds.length > MAX_MAP_FILTER_LIKED_IDS
      || input.likedIds.some(id => !Number.isSafeInteger(id) || Number(id) < 1)) return null
    likedIds = [...new Set(input.likedIds)]
  }
  return { bounds, zoom: Number(input.zoom), includeList: input.includeList === true,
    filterFlags: Number(input.filterFlags ?? 0), ...(likedIds === undefined ? {} : { likedIds }) }
}

export function sanitizeMapFilterPoints(value: unknown): MapFilterPoint[] {
  if (!Array.isArray(value) || value.length > 200_000) throw new Error('Invalid map filter source size')
  const ids = new Set<number>()
  return value.map(point => {
    if (!Array.isArray(point) || point.length !== 4 || !Number.isSafeInteger(point[0]) || point[0] < 1
      || ids.has(point[0]) || !Number.isFinite(point[1]) || !Number.isFinite(point[2])
      || point[1] < 32 || point[1] > 40 || point[2] < 124 || point[2] > 132
      || !validFilterFlags(point[3])) throw new Error('Invalid map filter source point')
    ids.add(point[0])
    return [point[0], point[1], point[2], point[3]]
  })
}

export function filterMapMarkers(markers: ToiletMapItemResponse[], input: MapFilterInput): ToiletMapSearchResponse {
  const liked = input.likedIds === undefined ? null : new Set(input.likedIds)
  const { south, north, west, east } = input.bounds
  const selected = new Map<number, ToiletMapItemResponse>()
  for (const marker of markers) {
    if (matchesMapFilters(marker.filterFlags, input.filterFlags) && (!liked || liked.has(marker.id))
      && marker.latitude >= south && marker.latitude <= north && marker.longitude >= west && marker.longitude <= east)
      selected.set(marker.id, marker)
  }
  const toilets = [...selected.values()].sort((a, b) => a.id - b.id)
  return { meta: { map_level: input.zoom, display_type: 'MARKER', total_count: toilets.length, result_count: toilets.length },
    toilets, clusters: [] }
}

export function filterMapClusters(points: MapFilterPoint[], input: MapFilterInput): ToiletMapSearchResponse {
  // Wide viewports at zoom 7–9 use the finest overview grid, retaining the requested level.
  const gridZoom = Math.max(10, input.zoom)
  if (!validClusterBounds(input.bounds) || !mapClusterZoomSupported(gridZoom)) throw new Error('Invalid cluster viewport')
  const factor = mapClusterGridFactor(gridZoom)
  // One row spans both inclusive longitude endpoints (-180 to +180).
  const rowStride = 360 * factor + 1
  const groups = new Map<number, { y: number; x: number; latitude: number; longitude: number; count: number }>()
  const liked = input.likedIds === undefined ? null : new Set(input.likedIds)
  const { south, north, west, east } = input.bounds
  let total = 0
  // Clip before aggregating so edge cells are exact without building intermediate 0.01° bins.
  for (const point of points) {
    const latitude = point[1], longitude = point[2]
    const visible = latitude >= south && latitude <= north && longitude >= west && longitude <= east
    if (!visible || !matchesMapFilters(point[3], input.filterFlags) || (liked && !liked.has(point[0]))) continue
    const y = Math.floor(latitude * factor + 1e-9)
    const x = Math.floor(longitude * factor + 1e-9)
    const key = y * rowStride + x
    const group = groups.get(key)
    if (group) {
      group.latitude += latitude
      group.longitude += longitude
      group.count++
    } else groups.set(key, { y, x, latitude, longitude, count: 1 })
    total++
  }
  const clusters = [...groups.values()].sort((a, b) => a.y - b.y || a.x - b.x)
    .map(group => ({ latitude: group.latitude / group.count,
      longitude: group.longitude / group.count, count: group.count }))
  return { meta: { map_level: input.zoom, display_type: 'CLUSTER', total_count: total, result_count: clusters.length },
    toilets: [], clusters }
}

// The preview snapshot is not an authority for names/current public visibility.
// Only enrich currently returned public markers with a matching stable position.
export function createPreviewFilterMarkerEnricher(points: MapFilterPoint[]): (markers: ToiletMapItemResponse[]) => ToiletMapItemResponse[] {
  const index = new Map(points.map(point => [point[0], point]))
  return markers => markers.flatMap(marker => {
    const point = index.get(marker.id)
    return point && Math.abs(marker.latitude - point[1]) < 0.00001 && Math.abs(marker.longitude - point[2]) < 0.00001
      ? [{ ...marker, filterFlags: point[3], filterSchema: MAP_FILTER_SCHEMA }] : []
  })
}

export function enrichPreviewFilterMarkers(markers: ToiletMapItemResponse[], points: MapFilterPoint[]): ToiletMapItemResponse[] {
  return createPreviewFilterMarkerEnricher(points)(markers)
}
