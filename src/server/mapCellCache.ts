import type { ToiletMapItemResponse } from '../api/toilets'
import { cellBounds, cellKey, cellsForInvalidation, type MapCell } from '../lib/mapCells.ts'
import type { ScopedToiletCacheEvent } from './cacheRevalidation'
import type { R2BucketLike, R2PutOnlyIf } from './sharedToiletCache'

const SCHEMA = 1
const PREFIX = `map-cells/v${SCHEMA}` // Stable across WEB deployments.
const FRESH_MS = 30 * 24 * 60 * 60 * 1000
const STALE_MS = 37 * 24 * 60 * 60 * 1000
const LEASE_MS = 10_000
const MAX_INVALIDATION_CELLS = 16
const MAX_ORIGIN_READS = 4
const MAX_SOURCE_TASKS = 6

type State = 'data' | 'loading' | 'invalidated'
type CellRecord = { schema: number; cell: string; revision: number; globalRevision: number;
  state: State; storedAt: number; leaseUntil?: number; data?: ToiletMapItemResponse[] }
type GlobalRecord = { schema: number; revision: number }
type Loaded<T> = { record: T | null; etag: string } | null

export type CellReadResult = { toilets: ToiletMapItemResponse[]; source: 'hit' | 'miss' | 'stale' }
export function mapCellObjectKey(cell: MapCell) { return `${PREFIX}/cells/${cell.y}/${cell.x}.json` }
export function mapCellGlobalKey() { return `${PREFIX}/global.json` }
function condition(current: Loaded<unknown>): R2PutOnlyIf {
  return current ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' }
}
function validGlobal(value: unknown): GlobalRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as GlobalRecord
  return record.schema === SCHEMA && Number.isSafeInteger(record.revision) && record.revision >= 0 ? record : null
}
function validCell(value: unknown, cell: MapCell): CellRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as CellRecord
  if (record.schema !== SCHEMA || record.cell !== cellKey(cell)
    || !Number.isSafeInteger(record.revision) || record.revision < 0
    || !Number.isSafeInteger(record.globalRevision) || record.globalRevision < 0
    || !Number.isSafeInteger(record.storedAt) || record.storedAt < 0
    || !['data', 'loading', 'invalidated'].includes(record.state)) return null
  if (record.data !== undefined && (!Array.isArray(record.data)
    || record.data.some(item => !item || !Number.isSafeInteger(item.id) || item.id < 1
      || typeof item.name !== 'string' || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)))) return null
  if (record.state === 'data' && !record.data) return null
  if (record.state === 'loading' && (!Number.isSafeInteger(record.leaseUntil) || record.leaseUntil! < 0)) return null
  return record
}
async function load<T>(bucket: R2BucketLike, key: string, validate: (value: unknown) => T | null): Promise<Loaded<T>> {
  const object = await bucket.get(key)
  if (!object) return null
  return { etag: object.etag, record: validate(await object.json<unknown>()) }
}
function loadGlobal(bucket: R2BucketLike) { return load(bucket, mapCellGlobalKey(), validGlobal) }
function loadCell(bucket: R2BucketLike, cell: MapCell) {
  return load(bucket, mapCellObjectKey(cell), value => validCell(value, cell))
}
async function put(bucket: R2BucketLike, key: string, value: unknown, current: Loaded<unknown>) {
  return bucket.put(key, JSON.stringify(value), { onlyIf: condition(current),
    httpMetadata: { contentType: 'application/json' } })
}
export function sanitizeMapCellOriginResponse(value: unknown, cell: MapCell, pointsOnly = false): ToiletMapItemResponse[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid map cell origin response')
  const response = value as Record<string, unknown>
  const meta = response.meta as Record<string, unknown> | undefined
  // The API omits empty arrays from JSON; an empty cell still has explicit zero counts.
  const emptyCell = response.toilets == null && meta?.total_count === 0 && meta?.result_count === 0
  if (meta?.display_type !== 'MARKER' || (!Array.isArray(response.toilets) && !emptyCell))
    throw new Error('Invalid map cell origin response')
  const bounds = cellBounds(cell)
  return (emptyCell ? [] : response.toilets as unknown[]).map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid map cell marker')
    const marker = raw as Record<string, unknown>
    if (!Number.isSafeInteger(marker.id) || Number(marker.id) < 1 || typeof marker.name !== 'string'
      || !Number.isFinite(marker.latitude) || !Number.isFinite(marker.longitude)
      || Number(marker.latitude) < bounds.south || Number(marker.latitude) > bounds.north
      || Number(marker.longitude) < bounds.west || Number(marker.longitude) > bounds.east) throw new Error('Invalid map cell marker')
    // Coordinates-only requests still validate the marker and apply filters.
    // Don't build names or translations until the list or a group is opened.
    // Keep the same object throughout. Large batches can contain thousands of
    // markers, most of which will never be selected for a list response.
    const point: ToiletMapItemResponse = { id: marker.id as number, latitude: marker.latitude as number,
      longitude: marker.longitude as number, name: pointsOnly ? '' : marker.name }
    if (Number.isInteger(marker.filterFlags) && Number(marker.filterFlags) >= 0 && Number(marker.filterFlags) <= 127)
      point.filterFlags = Number(marker.filterFlags)
    if (marker.filterSchema === 3) point.filterSchema = 3
    if (pointsOnly) return point
    // Cache only the public marker contract. Unknown API fields cannot enter R2.
    const names: NonNullable<ToiletMapItemResponse['translations']> = {}
    if (marker.translations && typeof marker.translations === 'object' && !Array.isArray(marker.translations)) {
      for (const [locale, text] of Object.entries(marker.translations)) {
        if (!/^[a-z]{2,3}(?:-[a-zA-Z]{2})?$/.test(locale)
          || !text || typeof text !== 'object' || Array.isArray(text)) continue
        const name = (text as Record<string, unknown>).name
        if (typeof name === 'string' && name.trim()) names[locale] = { name: name.trim(), roadAddress: null, jibunAddress: null }
      }
    }
    const groupNames: Record<string, string> = {}
    if (marker.displayGroupTranslations && typeof marker.displayGroupTranslations === 'object'
      && !Array.isArray(marker.displayGroupTranslations)) {
      for (const [locale, name] of Object.entries(marker.displayGroupTranslations)) {
        if (/^[a-z]{2,3}(?:-[a-zA-Z]{2})?$/.test(locale) && typeof name === 'string' && name.trim())
          groupNames[locale] = name.trim()
      }
    }
    point.toiletType = typeof marker.toiletType === 'string' ? marker.toiletType : undefined
    point.displayGroupId = Number.isSafeInteger(marker.displayGroupId) ? marker.displayGroupId as number : null
    point.displayGroupName = typeof marker.displayGroupName === 'string' ? marker.displayGroupName : null
    point.displayGroupTranslations = Object.keys(groupNames).length ? groupNames : undefined
    point.translations = Object.keys(names).length ? names : undefined
    return point
  })
}

export const DEFAULT_MAP_API_ORIGIN = 'https://api.geupddong.com'

export async function fetchMapCellOrigin(cell: MapCell,
  origin = process.env.TOILET_API_ORIGIN ?? DEFAULT_MAP_API_ORIGIN): Promise<ToiletMapItemResponse[]> {
  const bounds = cellBounds(cell)
  const query = new URLSearchParams({ southLat: String(bounds.south), northLat: String(bounds.north),
    westLng: String(bounds.west), eastLng: String(bounds.east) })
  const compactUrl = `${origin.replace(/\/$/, '')}/api/v1/toilets/map-cell?${query}`
  let response = await fetch(compactUrl, {
    cache: 'no-store', signal: AbortSignal.timeout(8_000),
  })
  // An older API may route /map-cell through /{toiletId} and return 400.
  // Keep the legacy read available until the compact endpoint is deployed.
  if (response.status === 400 || response.status === 404) {
    query.set('zoom', '8')
    query.set('includeList', 'false')
    response = await fetch(`${origin.replace(/\/$/, '')}/api/v1/toilets?${query}`, {
      cache: 'no-store', signal: AbortSignal.timeout(8_000),
    })
  }
  if (!response.ok) throw new Error(`Map cell origin HTTP ${response.status}`)
  return sanitizeMapCellOriginResponse(await response.json(), cell)
}

type CellReadOptions = { bucket: R2BucketLike; cell: MapCell;
  fetchOrigin?: () => Promise<ToiletMapItemResponse[]>; now?: () => number;
  pause?: (milliseconds: number) => Promise<void> }

export async function readThroughMapCell({ cell, ...options }: CellReadOptions): Promise<CellReadResult> {
  const [result] = await readThroughMapCells({ ...options, cells: [cell] })
  return result
}

function hasFreshBody(record: CellRecord | null | undefined, now: number) {
  return record?.state === 'data' && record.storedAt + FRESH_MS > now
}

function freshCell(record: CellRecord | null | undefined, revision: number, now: number): CellReadResult | null {
  return record?.globalRevision === revision && hasFreshBody(record, now)
    ? { toilets: record.data!, source: 'hit' } : null
}

// Keep two more public cell tasks in flight for storage I/O. A slot covers
// lease acquisition and origin read only, never the final conditional write.
function createOriginGate() {
  let available = MAX_ORIGIN_READS
  const queue: Array<() => void> = []
  function release() {
    const next = queue.shift()
    if (next) next()
    else available++
  }
  return async () => {
    if (available) available--
    else await new Promise<void>(resolve => queue.push(resolve))
    return release
  }
}

// A cell owns its conditional writes. Only readThroughMapCells may publish the
// results, after checking that the whole viewport still has the same generation.
async function readCell(options: CellReadOptions, generation: Promise<Loaded<GlobalRecord>>,
  acquireOrigin: ReturnType<typeof createOriginGate>, initial?: Loaded<CellRecord>): Promise<CellReadResult> {
  const { bucket, cell } = options
  const now = options.now ?? Date.now
  const fetchOrigin = options.fetchOrigin ?? (() => fetchMapCellOrigin(cell))
  const pause = options.pause ?? (milliseconds => new Promise<void>(resolve => setTimeout(resolve, milliseconds)))
  for (let attempt = 0; attempt < 90; attempt++) {
    const [global, current] = await Promise.all([attempt === 0 ? generation : loadGlobal(bucket),
      attempt === 0 && initial !== undefined ? initial : loadCell(bucket, cell)])
    let globalRevision = global?.record?.revision ?? 0
    const record = current?.record
    // The parallel global read may predate a new writer. Confirm once after
    // seeing the cell, then fail closed if its metadata has gone missing.
    if (record && record.globalRevision > globalRevision) {
      globalRevision = (await loadGlobal(bucket))?.record?.revision ?? 0
      if (record.globalRevision > globalRevision) throw new Error('Inconsistent map cell generation')
    }
    const hit = freshCell(record, globalRevision, now())
    if (hit) return hit
    const sameGeneration = record?.globalRevision === globalRevision
    if (record?.state === 'loading' && sameGeneration && record.leaseUntil! > now()) {
      // One isolate owns the cold miss. Waiters must not stampede the mini PC.
      if (record.data && record.storedAt + STALE_MS > now())
        return { toilets: record.data, source: 'stale' }
      await pause(100)
      continue
    }
    const release = await acquireOrigin()
    const lease: CellRecord = { schema: SCHEMA, cell: cellKey(cell), revision: (record?.revision ?? 0) + 1,
      globalRevision, state: 'loading', storedAt: record?.storedAt ?? now(), leaseUntil: now() + LEASE_MS,
      ...(sameGeneration && record?.state === 'data' && record.data ? { data: record.data } : {}) }
    let acquired: { etag: string } | null = null
    try {
      let data: ToiletMapItemResponse[]
      try {
        acquired = await put(bucket, mapCellObjectKey(cell), lease, current)
        if (!acquired) continue
        data = await fetchOrigin()
      } finally { release() }
      const fresh: CellRecord = { schema: SCHEMA, cell: cellKey(cell), revision: lease.revision,
        globalRevision, state: 'data', storedAt: now(), data }
      const written = await put(bucket, mapCellObjectKey(cell), fresh, { record: lease, etag: acquired.etag })
      if (written) return { toilets: data, source: 'miss' }
      // Invalidation won the race. Never return an old origin snapshot.
    } catch (error) {
      if (!acquired) throw error
      const expired: CellRecord = { schema: SCHEMA, cell: cellKey(cell), revision: lease.revision,
        globalRevision, state: 'invalidated', storedAt: now() }
      const restored = await put(bucket, mapCellObjectKey(cell), expired, { record: lease, etag: acquired.etag })
      if (!restored) continue
      if (lease.data && lease.storedAt + STALE_MS > now())
        return { toilets: lease.data, source: 'stale' }
      throw error
    }
  }
  throw new Error('Map cell cache contention')
}

async function readCellsConcurrently<T>(cells: MapCell[], read: (cell: MapCell, index: number) => Promise<T>,
  limit = MAX_ORIGIN_READS): Promise<T[]> {
  const results: T[] = new Array(cells.length)
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(limit, cells.length) }, async () => {
    while (cursor < cells.length) {
      const index = cursor++
      results[index] = await read(cells[index], index)
    }
  }))
  return results
}

type CellRangeOptions = Omit<CellReadOptions, 'cell' | 'fetchOrigin'> & {
  cells: MapCell[]; fetchOrigin?: (cell: MapCell) => Promise<ToiletMapItemResponse[]>
  validateAfterRead?: boolean
  canBatch?: (cells: MapCell[]) => boolean
  fetchRectangle?: (cells: MapCell[]) => Promise<ToiletMapItemResponse[][]>
}

// A public rectangular miss uses one origin query, only after each participating
// cell is owned. Contention or a racing edit returns control to the usual reader.
async function refillRectangle(options: CellRangeOptions, current: Loaded<CellRecord>[],
  generation: number, now: () => number): Promise<CellReadResult[] | null> {
  const { cells, bucket, fetchRectangle } = options
  if (!fetchRectangle) return null
  const hits = current.map(item => freshCell(item?.record, generation, now()))
  const missing = cells.flatMap((cell, i) => hits[i] ? [] : [{ cell, i, record: current[i]?.record }])
  if (missing.some(({ record }) => record && (record.globalRevision > generation
    || record.state === 'loading' || record.state === 'data' && record.globalRevision === generation))) return null
  const range = missing.map(({ cell }) => cell)
  if (!options.canBatch?.(range)) return null
  const leases = missing.map(({ cell, i, record }) => ({
    key: mapCellObjectKey(cell), i, owned: null as { etag: string } | null,
    value: { schema: SCHEMA, cell: cellKey(cell), globalRevision: generation,
      revision: (record?.revision ?? 0) + 1, state: 'loading' as const, storedAt: now(), leaseUntil: now() + LEASE_MS },
  }))
  try {
    const acquired = await Promise.allSettled(leases.map(async lease => {
      lease.owned = await put(bucket, lease.key, lease.value, current[lease.i])
    }))
    if (acquired.some(result => result.status === 'rejected')) throw new Error('Map lease acquisition failed')
    if (leases.some(lease => !lease.owned)) return null
    const groups = await fetchRectangle(range)
    if (!groups || groups.length !== range.length) throw new Error('Incomplete cell batch')
    const writes = await Promise.allSettled(leases.map(async (lease, index) => {
      const data = groups[index]
      const { cell, globalRevision, revision } = lease.value
      const fresh: CellRecord = { schema: SCHEMA, cell, globalRevision, revision, state: 'data', storedAt: now(), data }
      const saved = await put(bucket, lease.key, fresh, { etag: lease.owned!.etag, record: lease.value })
      lease.owned = null
      if (saved) hits[lease.i] = { toilets: data, source: 'miss' }
    }))
    if (writes.some(result => result.status === 'rejected')) throw new Error('Map batch storage failure')
    return hits.every(hit => hit !== null) ? hits : null
  } finally {
    await Promise.all(leases.map(async lease => {
      if (lease.owned) await put(bucket, lease.key, { ...lease.value, state: 'invalidated' },
        { etag: lease.owned.etag, record: lease.value })
    }))
  }
}

export async function readThroughMapCells(options: CellRangeOptions): Promise<CellReadResult[]> {
  const { bucket, cells, fetchOrigin } = options
  if (!cells.length) return []
  const acquireOrigin = createOriginGate()
  const now = options.now ?? Date.now
  for (let attempt = 0; attempt < 90; attempt++) {
    let generation: Promise<Loaded<GlobalRecord>> | undefined
    const revision = () => generation ??= loadGlobal(bucket).then(global => {
      if (options.validateAfterRead && global && !global.record) throw new Error('Invalid map cell generation')
      return global
    })
    const read = (cell: MapCell, current?: Loaded<CellRecord>) => readCell({
      ...options, cell, fetchOrigin: fetchOrigin ? () => fetchOrigin(cell) : undefined,
    }, revision(), acquireOrigin, current)
    // Start the shared generation read and refill on the first definite miss.
    // Fresh candidates wait until all bodies are ready so an all-hit viewport
    // still needs just one final visibility check.
    const initial = options.validateAfterRead ? await readCellsConcurrently(cells, async cell => {
      const current = await loadCell(bucket, cell)
      if (options.fetchRectangle || hasFreshBody(current?.record, now())) return { current }
      return { result: await read(cell, current) }
    }, MAX_SOURCE_TASKS) : undefined
    if (initial && !generation) {
      const globalRevision = (await revision())?.record?.revision ?? 0
      const at = now()
      const hits = initial.map(item => freshCell(item.current?.record, globalRevision, at))
      if (hits.every(hit => hit !== null)) return hits
      if (options.fetchRectangle && attempt === 0 && options.canBatch?.(cells.filter((_, i) => !hits[i]))) {
        const batch = await refillRectangle(options, initial.map(item => item.current ?? null), globalRevision, now)
        if (batch) {
          const final = await loadGlobal(bucket)
          if (final && !final.record) throw new Error('Invalid map cell generation')
          if ((final?.record?.revision ?? 0) === globalRevision) return batch
        }
        // The original etags predate our conditional writes or a competing lease.
        continue
      }
    }
    const results = await readCellsConcurrently(cells, async (cell, index) =>
      initial?.[index].result ?? read(cell, initial?.[index].current), initial ? MAX_SOURCE_TASKS : MAX_ORIGIN_READS)
    const globalRevision = (await revision())?.record?.revision ?? 0
    if (((await loadGlobal(bucket))?.record?.revision ?? 0) === globalRevision) return results
    // A global edit raced the viewport, including any warm cells. Retry all of
    // them rather than mixing data from different visibility generations.
  }
  throw new Error('Map viewport cache contention')
}

async function invalidateCell(bucket: R2BucketLike, cell: MapCell, now: () => number) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await loadCell(bucket, cell)
    const record = current?.record
    const next: CellRecord = { schema: SCHEMA, cell: cellKey(cell), revision: (record?.revision ?? 0) + 1,
      globalRevision: record?.globalRevision ?? 0, state: 'invalidated', storedAt: now() }
    if (await put(bucket, mapCellObjectKey(cell), next, current)) return record?.state === 'data'
  }
  throw new Error('Map cell invalidation contention')
}

async function advanceGlobal(bucket: R2BucketLike) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await loadGlobal(bucket)
    const next: GlobalRecord = { schema: SCHEMA, revision: (current?.record?.revision ?? 0) + 1 }
    if (await put(bucket, mapCellGlobalKey(), next, current)) return
  }
  throw new Error('Map cell global invalidation contention')
}

export async function invalidateMapCells(bucket: R2BucketLike, events: ScopedToiletCacheEvent[], now = Date.now,
  onCachedCell?: (cell: MapCell) => void) {
  const cells = new Map<string, MapCell>()
  for (const event of events) {
    if (!event.regionScopeComplete) { await advanceGlobal(bucket); return 'global' as const }
    const affected = cellsForInvalidation(event.regionBounds, MAX_INVALIDATION_CELLS)
    if (!affected) { await advanceGlobal(bucket); return 'global' as const }
    for (const cell of affected) cells.set(cellKey(cell), cell)
    if (cells.size > MAX_INVALIDATION_CELLS) { await advanceGlobal(bucket); return 'global' as const }
  }
  const pending = [...cells.values()]
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
    while (cursor < pending.length) {
      const cell = pending[cursor++]
      if (await invalidateCell(bucket, cell, now)) onCachedCell?.(cell)
    }
  }))
  return 'scoped' as const
}

export async function getMapCellBucket(): Promise<R2BucketLike | null> {
  if (process.env.CACHE_RUNTIME !== 'workers') return null
  const { getCloudflareContext } = await import('@opennextjs/cloudflare')
  const { env } = await getCloudflareContext({ async: true })
  const bucket = (env as Record<string, unknown>).PUBLIC_TOILET_DATA_CACHE_R2
  if (!bucket) throw new Error('Map cell R2 binding unavailable')
  return bucket as R2BucketLike
}

export async function persistMapCellInvalidation(events: ScopedToiletCacheEvent[] | null) {
  if (process.env.MAP_CELL_CACHE_ENABLED !== 'true') return
  const bucket = await getMapCellBucket()
  if (!bucket) return
  if (events === null) await advanceGlobal(bucket)
  else await invalidateMapCells(bucket, events)
}
