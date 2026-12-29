import type { ToiletMapItemResponse } from '../api/toilets'
import { cellBounds, cellKey, MAX_VIEWPORT_CELLS, validMapBounds, type MapCell } from '../lib/mapCells.ts'
import { completeFilterMarker, MAP_FILTER_SCHEMA } from '../lib/mapFilters.ts'
import { canBatchMapCells, fetchMapCellBatch } from './mapCellBatch.ts'
import { readPublicPoints, type PointCacheOptions } from './mapPointCache.ts'
import { fetchMapCellOrigin, readThroughMapCells, sanitizeMapCellOriginResponse, type CellReadResult } from './mapCellCache.ts'
import type { R2BucketLike } from './sharedToiletCache'

export type MapSourceCellsResponse = { schema: 3; cells: Array<{ cell: MapCell; toilets: ToiletMapItemResponse[] }> }
export const MAP_SOURCE_PREVIEW_FRESH_MS = 60_000

// Complete live API facts cannot share the preview-enriched filter namespace:
// an older preview snapshot deliberately excludes new or moved public markers.
export function mapSourceCellBucket(bucket: R2BucketLike, isPreview = process.env.SITE_INDEXABLE === 'false'): R2BucketLike {
  const key = (original: string) => {
    if (!original.startsWith('map-cells/v1/')) throw new Error('Invalid source cell key')
    return original.replace('map-cells/v1/', 'map-source-cells/v1/')
  }
  return {
    async get(original) {
      const found = await bucket.get(key(original))
      if (!found) return null
      return { etag: found.etag, arrayBuffer: () => found.arrayBuffer(), async json<T>() {
        const value = await found.json<{ data?: Array<{ filterFlags?: number; filterSchema?: number }>;
          state?: string; storedAt?: number }>()
        if (value?.data?.some(item => !completeFilterMarker(item))) return null as T
        // Preview has its own bucket and may not receive production outbox events.
        // Expire only these complete source bodies, retaining the persisted etag
        // so the existing lease/CAS algorithm still arbitrates concurrent refreshes.
        if (isPreview && Number.isSafeInteger(value?.storedAt)
          && value.storedAt! + MAP_SOURCE_PREVIEW_FRESH_MS <= Date.now()) {
          if (value.state === 'data') return { ...value, state: 'invalidated', data: undefined } as T
          if (value.state === 'loading') return { ...value, data: undefined } as T
        }
        return value as T
      } }
    },
    put: (original, value, options) => bucket.put(key(original), value, options),
  }
}

export function parseMapSourceCellsInput(value: unknown): MapCell[] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  // This endpoint accepts public cell identities only; no account, likes or filter input.
  if (Object.keys(input).length !== 1 || !Array.isArray(input.cells)
    || input.cells.length < 1 || input.cells.length > MAX_VIEWPORT_CELLS) return null
  const keys = new Set<string>()
  const cells: MapCell[] = []
  for (const raw of input.cells) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const cell = raw as MapCell
    if (Object.keys(cell).length !== 2 || !Number.isSafeInteger(cell.x) || !Number.isSafeInteger(cell.y)
      || !validMapBounds(cellBounds(cell)) || keys.has(cellKey(cell))) return null
    keys.add(cellKey(cell))
    cells.push({ x: cell.x, y: cell.y })
  }
  return cells
}

export type MapSourceReadOptions = {
  isPreview?: boolean
  pointsOnly?: boolean
  homeNames?: boolean
  fetchBatch?: typeof fetchMapCellBatch
  pointCache?: PointCacheOptions
}

// Internal records are never a client payload. The viewport strips fields only
// for the selected rows and emits tuples for the remaining points.
export async function readMapSourceRecords(bucket: R2BucketLike, cells: MapCell[],
  readOrigin: typeof fetchMapCellOrigin = fetchMapCellOrigin, options: MapSourceReadOptions = {}) {
  const { fetchBatch, pointsOnly } = options
  if (pointsOnly && fetchBatch && canBatchMapCells(cells, true)) {
    // A live coordinate-only response must never replace a full cell or carry
    // private IDs. Group details continue to use the normal public cache.
    const load = () => fetchBatch(cells, true)
    const { groups, originReads } = options.pointCache
      ? await readPublicPoints(bucket, cells, load, options.pointCache)
      : { groups: await load(), originReads: 1 }
    if (groups.length !== cells.length) throw new Error('Incomplete map point batch')
    const results: CellReadResult[] = groups.map(toilets => ({ toilets, source: 'miss' }))
    return { results, originReads, source: options.homeNames ? 'home' : 'points' }
  }
  let originReads = 0
  const results = await readThroughMapCells({
    bucket: mapSourceCellBucket(bucket, options.isPreview), cells, validateAfterRead: true,
    canBatch: range => range.length > 1 && canBatchMapCells(range, false),
    fetchRectangle: fetchBatch && cells.length > 1 && cells.length <= 6 ? async range => {
      originReads++
      return fetchBatch(range, false)
    } : undefined,
    fetchOrigin: async cell => {
      originReads++
      const markers = await readOrigin(cell)
      if (markers.some(marker => !completeFilterMarker(marker))) throw new Error('Map source attributes not ready')
      return markers
    },
  })
  return { results, originReads, source: originReads ? 'miss' : 'hit' }
}

export async function readMapSourceCells(bucket: R2BucketLike, cells: MapCell[],
  select?: (item: ToiletMapItemResponse) => boolean, pointsOnly = false,
  readOrigin: typeof fetchMapCellOrigin = fetchMapCellOrigin): Promise<{
  response: MapSourceCellsResponse; originReads: number; source: string
}> {
  const { results, originReads, source } = await readMapSourceRecords(bucket, cells, readOrigin)
  return {
    response: { schema: MAP_FILTER_SCHEMA,
      // Clip only after reading the complete public cell. Never cache a viewport,
      // liked selection or list page. Skip copying translations outside the view.
      cells: cells.map((cell, index) => {
        const { toilets, source } = results[index]
        const visible = select ? toilets.filter(select) : toilets
        // Warm and stale bodies came from storage. Never trust cached extra fields.
        return { cell, toilets: source === 'miss' ? visible
          : sanitizeMapCellOriginResponse({ meta: { display_type: 'MARKER' }, toilets: visible }, cell, pointsOnly) }
      }) },
    originReads, source,
  }
}
