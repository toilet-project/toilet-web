import type { ToiletMapItemResponse } from '../api/toilets'
import { cellBounds, cellsForBounds, type MapBounds, type MapCell } from '../lib/mapCells.ts'
import { filterMapMarkers, parseMapFilterInput, type MapFilterInput } from '../lib/mapFilters.ts'
import { MAP_LIST_PAGE_SIZE } from '../lib/mapViewport.ts'
import { orderMapListByDistance, SEOUL_STATION, type InitialPageHint } from '../lib/mapListOrder.ts'
import { readMapSourceCells } from './mapSourceCells.ts'
import type { fetchMapCellOrigin } from './mapCellCache.ts'
import type { R2BucketLike } from './sharedToiletCache'

type ViewportPoint = [id: number, latitude: number, longitude: number]
type ViewportInput = MapFilterInput & { cells: MapCell[]; groups?: Map<string, number>; firstPage?: InitialPageHint }
type ViewportResponse = { points: ViewportPoint[]; toilets: ToiletMapItemResponse[] }
const inputFields = new Set(['southLat', 'northLat', 'westLng', 'eastLng', 'zoom', 'includeList', 'filterFlags', 'likedIds', 'groups', 'firstPage'])

function coordinateKey(latitude: number, longitude: number) { return `${latitude}:${longitude}` }

function contains(bounds: MapBounds, latitude: number, longitude: number) {
  return latitude >= bounds.south && latitude <= bounds.north && longitude >= bounds.west && longitude <= bounds.east
}

export function parseMapViewportInput(value: unknown): ViewportInput | null {
  const input = parseMapFilterInput(value)
  if (!input || input.zoom > 9) return null
  const raw = value as Record<string, unknown>
  if (Object.keys(raw).some(key => !inputFields.has(key))) return null
  const cells = cellsForBounds(input.bounds)
  if (!cells) return null
  // No caller-provided reference coordinates. GPS and searched places stay local.
  if (raw.firstPage !== undefined) {
    if (raw.firstPage !== 'seoul-station' && raw.firstPage !== 'viewport-center') return null
    if (!input.includeList || input.likedIds || raw.groups !== undefined) return null
    return { ...input, cells, firstPage: raw.firstPage }
  }
  if (raw.groups === undefined) return { ...input, cells }
  if (!Array.isArray(raw.groups) || !raw.groups.length || raw.groups.length > MAP_LIST_PAGE_SIZE) return null

  const groups = new Map<string, number>()
  const ids = new Set<number>()
  const selected = new Set<MapCell>()
  for (const tuple of raw.groups) {
    if (!Array.isArray(tuple) || tuple.length !== 3) return null
    const [id, latitude, longitude] = tuple
    if (!Number.isSafeInteger(id) || id < 1 || ids.has(id) || !Number.isFinite(latitude)
      || !Number.isFinite(longitude) || !contains(input.bounds, latitude, longitude)) return null
    const key = coordinateKey(latitude, longitude)
    if (groups.has(key)) return null
    // Cell boundaries are inclusive. Preserve the same overlap and deduplication order as the map.
    const covering = cells.filter(cell => contains(cellBounds(cell), latitude, longitude))
    if (!covering.length) return null
    for (const cell of covering) selected.add(cell)
    ids.add(id)
    groups.set(key, id)
  }
  return { ...input, cells: cells.filter(cell => selected.has(cell)), groups }
}

function fitsListPage(markers: ToiletMapItemResponse[]) {
  if (markers.length <= MAP_LIST_PAGE_SIZE) return true
  const groups = new Set<string>()
  for (const marker of markers) {
    groups.add(coordinateKey(marker.latitude, marker.longitude))
    if (groups.size > MAP_LIST_PAGE_SIZE) return false
  }
  return true
}

function initialSummaries(markers: ToiletMapItemResponse[], input: ViewportInput) {
  if (!input.includeList) return []
  if (fitsListPage(markers)) return markers
  if (!input.firstPage) return []
  // Keep the same stable ID tie-breaker and all co-located facilities. The
  // client receives summaries in marker order even when distance order differs.
  const nearest = new Set<string>()
  const { south, north, west, east } = input.bounds
  const reference = input.firstPage === 'seoul-station' ? SEOUL_STATION
    : { latitude: (south + north) / 2, longitude: (west + east) / 2 }
  for (const { group } of orderMapListByDistance(markers, reference)) {
    nearest.add(coordinateKey(group.latitude, group.longitude))
    if (nearest.size === MAP_LIST_PAGE_SIZE) break
  }
  return markers.filter(marker => nearest.has(coordinateKey(marker.latitude, marker.longitude)))
}

function selectGroups(markers: ToiletMapItemResponse[], groups: Map<string, number>) {
  // filterMapMarkers returns ascending IDs. A moved, removed or filtered representative
  // invalidates only its own group, even if another marker remains at the old coordinate.
  const matched = new Map<string, boolean>()
  return markers.filter(marker => {
    const key = coordinateKey(marker.latitude, marker.longitude)
    const representative = groups.get(key)
    if (representative === undefined) return false
    if (!matched.has(key)) matched.set(key, representative === marker.id)
    return matched.get(key)
  })
}

export async function readMapViewport(bucket: R2BucketLike, input: ViewportInput, readOrigin?: typeof fetchMapCellOrigin): Promise<{
  response: ViewportResponse; source: string; originReads: number
}> {
  if (input.likedIds?.length === 0) return { response: { points: [], toilets: [] }, source: 'empty', originReads: 0 }
  const { response, source, originReads } = await readMapSourceCells(bucket, input.cells, marker =>
    input.groups ? input.groups.has(coordinateKey(marker.latitude, marker.longitude))
      : contains(input.bounds, marker.latitude, marker.longitude), !input.includeList && !input.groups, readOrigin)
  const markers = filterMapMarkers(response.cells.flatMap(cell => cell.toilets), input).toilets
  if (input.groups)
    return { response: { points: [], toilets: selectGroups(markers, input.groups) }, source, originReads }
  const points = markers.map(({ id, latitude, longitude }): ViewportPoint => [id, latitude, longitude])
  const toilets = initialSummaries(markers, input)
  return { response: { points, toilets }, source, originReads }
}
