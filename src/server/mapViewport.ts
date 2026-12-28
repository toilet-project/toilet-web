import type { ToiletMapItemResponse } from '../api/toilets'
import { cellBounds, cellsForBounds, type MapBounds, type MapCell } from '../lib/mapCells.ts'
import { filterMapMarkers, parseMapFilterInput, type MapFilterInput } from '../lib/mapFilters.ts'
import { MAP_LIST_PAGE_SIZE, orderMapListByDistance, SEOUL_STATION, type InitialPageHint } from '../lib/mapListOrder.ts'
import { readMapSourceRecords, type MapSourceReadOptions } from './mapSourceCells.ts'
import { sanitizeMapCellOriginResponse, type fetchMapCellOrigin } from './mapCellCache.ts'
import type { R2BucketLike } from './sharedToiletCache'

type ViewportPoint = [id: number, latitude: number, longitude: number]
type ViewportInput = MapFilterInput & { cells: MapCell[]; groups?: Map<string, number>; firstPage?: InitialPageHint | 'nearby' }
type ViewportResponse = { points: ViewportPoint[]; toilets: ToiletMapItemResponse[] }
// A rounded home centre can be hundreds of metres from the device. The
// actual closest three included centre ranks 22 and 23 in dense districts.
// Bound the extra names and leave normal map pages at their original size.
const HOME_NAME_GROUPS = 32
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
    if (raw.firstPage === 'nearby') {
      if (input.includeList || input.likedIds || input.filterFlags || input.zoom !== 6 || raw.groups !== undefined) return null
      return { ...input, cells, firstPage: raw.firstPage }
    }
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
  if (!input.includeList && input.firstPage !== 'nearby') return []
  if (fitsListPage(markers)) return markers
  if (!input.firstPage) return []
  // Keep the same stable ID tie-breaker and all co-located facilities. The
  // client receives summaries in marker order even when distance order differs.
  const nearest = new Set<string>()
  const limit = input.firstPage === 'nearby' ? HOME_NAME_GROUPS : MAP_LIST_PAGE_SIZE
  const { south, north, west, east } = input.bounds
  const reference = input.firstPage === 'seoul-station' ? SEOUL_STATION
    : { latitude: (south + north) / 2, longitude: (west + east) / 2 }
  for (const { group } of orderMapListByDistance(markers, reference)) {
    nearest.add(coordinateKey(group.latitude, group.longitude))
    if (nearest.size === limit) break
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

export async function readMapViewport(bucket: R2BucketLike, input: ViewportInput,
  readOrigin?: typeof fetchMapCellOrigin, options?: MapSourceReadOptions): Promise<{
  response: ViewportResponse; source: string; originReads: number
}> {
  if (input.likedIds?.length === 0) return { response: { points: [], toilets: [] }, source: 'empty', originReads: 0 }
  const { results, source, originReads } = await readMapSourceRecords(bucket, input.cells, readOrigin, options)
  const candidates: ToiletMapItemResponse[] = []
  const sourceCells = source !== 'points' && (input.includeList || input.groups || input.firstPage === 'nearby')
    ? new Map<ToiletMapItemResponse, MapCell>() : null
  for (const [index, result] of results.entries()) {
    const cell = input.cells[index]
    const bounds = cellBounds(cell)
    for (const marker of result.toilets) {
      const { id, latitude, longitude } = marker
      if (!contains(input.bounds, latitude, longitude)) continue
      // A marker in the viewport may still be outside its own source cell.
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || !contains(bounds, latitude, longitude)) throw new Error('Invalid map cell marker')
      if (input.groups && !input.groups.has(coordinateKey(latitude, longitude))) continue
      candidates.push(marker)
      sourceCells?.set(marker, cell)
    }
  }
  const markers = filterMapMarkers(candidates, input).toilets
  const points = input.groups && source !== 'points' ? []
    : markers.map(({ id, latitude, longitude }): ViewportPoint => [id, latitude, longitude])
  if (!sourceCells) return { response: { points, toilets: [] }, source, originReads }

  // Select on coordinates and IDs first. Only materialize public names and
  // translations for rows leaving the Worker, never return raw cache records.
  const selected = input.groups ? selectGroups(markers, input.groups) : initialSummaries(markers, input)
  const toilets = selected.map(marker => sanitizeMapCellOriginResponse(
    { meta: { display_type: 'MARKER' }, toilets: [marker] }, sourceCells.get(marker)!,
  )[0])
  return { response: { points, toilets }, source, originReads }
}
