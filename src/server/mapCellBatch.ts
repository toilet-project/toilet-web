import type { ToiletMapItemResponse } from '../api/toilets'
import { cellBounds, cellKey, validMapBounds, type MapBounds, type MapCell } from '../lib/mapCells.ts'
import { completeFilterMarker, MAP_FILTER_SCHEMA } from '../lib/mapFilters.ts'
import { DEFAULT_MAP_API_ORIGIN, sanitizeMapCellOriginResponse } from './mapCellCache.ts'
import type { MapPreview } from './mapPreview.ts'

function batchBounds(cells: MapCell[], pointsOnly: boolean): MapBounds | null {
  if (!Array.isArray(cells) || !cells.length || cells.length > (pointsOnly ? 16 : 6)) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const keys = new Set<string>()
  for (const cell of cells) {
    if (!cell || !Number.isSafeInteger(cell.x) || !Number.isSafeInteger(cell.y)) return null
    keys.add(cellKey(cell))
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
  }
  const width = maxX - minX + 1, height = maxY - minY + 1
  if (width > 4 || height > 4 || keys.size !== cells.length || width * height !== cells.length) return null
  const { south, west } = cellBounds({ x: minX, y: minY })
  const { north, east } = cellBounds({ x: maxX, y: maxY })
  const bounds = { south, north, west, east }
  return validMapBounds(bounds) ? bounds : null
}

export function canBatchMapCells(cells: MapCell[], pointsOnly: boolean): boolean {
  return batchBounds(cells, pointsOnly) !== null
}

function namedMarkers(value: unknown): ToiletMapItemResponse[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid map marker batch')
  const response = value as Record<string, unknown>
  const meta = response.meta as Record<string, unknown> | undefined
  // The API omits an empty list. Both explicit counts must still declare zero.
  const rows = response.toilets ?? []
  if (meta?.display_type !== 'MARKER' || meta.map_level !== 8 || !Array.isArray(rows)
    || meta.total_count !== rows.length || meta.result_count !== rows.length
    || (response.clusters != null && (!Array.isArray(response.clusters) || response.clusters.length)))
    throw new Error('Incomplete map marker batch')
  return rows
}

// The origin and edge cache both store the same four-value tuples. Validate
// them while assigning cells, without rebuilding every marker per cell.
export function splitPoints(cells: MapCell[], points: unknown, headers?: Headers) {
  if (!Array.isArray(points) || points.length > 200_000
    || (headers && (headers.get('X-Map-Filter-Schema') !== String(MAP_FILTER_SCHEMA)
      || headers.get('X-Map-Point-Count') !== String(points.length)))) throw new Error('Invalid map point batch')
  return splitMarkers(cells, points, true)
}

// Named home entries use a separate namespace from coordinate tuples. Validate
// the same public fields on both sides of the cache, including shared borders.
export function splitHomeMarkers(cells: MapCell[], rows: unknown) {
  if (!Array.isArray(rows) || rows.length > 20_000) throw new Error('Invalid nearby marker count')
  return splitMarkers(cells, rows, false)
}

// Until compact batch support reaches the API, the preview can read a small
// public rectangle using the existing marker contract. No user query is forwarded.
export async function fetchPreviewRectangle(cells: MapCell[], origin: string) {
  const bounds = batchBounds(cells, false)
  if (!bounds || cells.length > 4) throw new Error('Invalid preview rectangle')
  const query = new URLSearchParams({ southLat: String(bounds.south), northLat: String(bounds.north),
    westLng: String(bounds.west), eastLng: String(bounds.east), zoom: '8', includeList: 'false' })
  const response = await fetch(origin.replace(/\/$/, '') + '/api/v1/toilets?' + query, {
    cache: 'no-store', credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(2_500),
  })
  if (response.status !== 200) throw new Error('Preview rectangle unavailable')
  return splitHomeMarkers(cells, namedMarkers(await response.json()))
}

function splitMarkers(cells: MapCell[], rows: unknown[], pointsOnly: boolean) {
  const parts = cells.map(cell => ({ bounds: cellBounds(cell), toilets: [] as ToiletMapItemResponse[] }))
  const ids = new Set<number>()
  for (const row of rows) {
    let marker: ToiletMapItemResponse
    if (pointsOnly) {
      if (!Array.isArray(row) || row.length !== 4) throw new Error('Invalid map point tuple')
      marker = { id: row[0], latitude: row[1], longitude: row[2], filterFlags: row[3], filterSchema: MAP_FILTER_SCHEMA, name: '' }
    } else marker = row as ToiletMapItemResponse
    if (!marker || !completeFilterMarker(marker) || !Number.isSafeInteger(marker.id) || marker.id < 1 || ids.has(marker.id)
      || !Number.isFinite(marker.latitude) || !Number.isFinite(marker.longitude))
      throw new Error('Invalid map batch marker')
    ids.add(marker.id)
    let matched = false
    // A boundary belongs to each adjacent cell, just as in independent SQL BETWEEN queries.
    for (const { bounds, toilets } of parts) {
      if (marker.latitude < bounds.south || marker.latitude > bounds.north
        || marker.longitude < bounds.west || marker.longitude > bounds.east) continue
      toilets.push(marker)
      matched = true
    }
    if (!matched) throw new Error('Map marker outside batch')
  }
  if (pointsOnly) return parts.map(part => part.toilets)
  return parts.map(({ toilets }, index) => sanitizeMapCellOriginResponse(
    { meta: { display_type: 'MARKER' }, toilets }, cells[index]))
}

export async function fetchMapCellBatch(cells: MapCell[], pointsOnly: boolean, preview?: MapPreview,
  apiOrigin = process.env.TOILET_API_ORIGIN ?? DEFAULT_MAP_API_ORIGIN): Promise<ToiletMapItemResponse[][]> {
  const bounds = batchBounds(cells, pointsOnly)
  if (!bounds) throw new Error('Invalid map cell rectangle')
  if (preview && preview.expiresAt <= Date.now()) throw new Error('Map preview expired')
  const origin = preview?.origin ?? apiOrigin
  const query = new URLSearchParams({ southLat: String(bounds.south), northLat: String(bounds.north),
    westLng: String(bounds.west), eastLng: String(bounds.east) })
  if (!pointsOnly) query.set('batch', 'true')
  const path = pointsOnly ? '/api/v1/toilets/map-cell-points' : '/api/v1/toilets/map-cell'
  const response = await fetch(`${origin.replace(/\/$/, '')}${path}?${query}`, {
    cache: 'no-store', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(preview ? 4_000 : 8_000),
    headers: preview ? { 'X-Map-Preview-Key': preview.token } : undefined,
  })
  if (response.status !== 200) throw new Error(`Map batch origin HTTP ${response.status}`)
  const value: unknown = await response.json()
  return pointsOnly ? splitPoints(cells, value, response.headers) : splitMarkers(cells, namedMarkers(value), false)
}
