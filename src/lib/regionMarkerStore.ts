import type { ToiletMapItemResponse } from '../api/toilets'
import type { R2BucketLike, R2PutOnlyIf } from '../server/sharedToiletCache'

const SCHEMA = 1
const PREFIX = `region-markers/v${SCHEMA}` // Shared by every WEB deployment and locale.
const DAY_MS = 24 * 60 * 60 * 1000
const STALE_EXTRA_MS = 7 * DAY_MS
const LEASE_MS = 25_000
const RETRY_MS = 60_000

type State = 'data' | 'loading' | 'invalidated'
type DistrictRecord = { schema: number; districtCode: string; revision: number; globalRevision: number;
  state: State; storedAt: number; leaseUntil?: number; validatedCount?: number; directoryVersion?: number; data?: ToiletMapItemResponse[] }
// Keep the shared key and invalidation history. Older rows lost the address check.
const DIRECTORY_VERSION = 2
type GlobalRecord = { schema: number; revision: number }
type Loaded<T> = { record: T | null; etag: string } | null

export type RegionMarkerRead = { toilets: ToiletMapItemResponse[]; source: 'hit' | 'miss' | 'stale' | 'fallback' }
export class RegionMarkerOriginError extends Error {}
export function regionMarkerFreshAge(code: string) { return (30 + Number(code) % 7) * DAY_MS }
export function regionMarkerObjectKey(code: string) { return `${PREFIX}/districts/${code}.json` }
export function regionMarkerGlobalKey() { return `${PREFIX}/global.json` }
function validCode(code: string) { return /^\d{5}$/.test(code) }
function condition(current: Loaded<unknown>): R2PutOnlyIf {
  return current ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' }
}
function validGlobal(value: unknown): GlobalRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as GlobalRecord
  return record.schema === SCHEMA && Number.isSafeInteger(record.revision) && record.revision >= 0 ? record : null
}
export function validRegionMarkerList(value: unknown): value is ToiletMapItemResponse[] {
  if (!Array.isArray(value)) return false
  const seen = new Set<number>()
  for (const item of value) {
    if (!item || !Number.isSafeInteger(item.id) || item.id < 1 || seen.has(item.id)
      || typeof item.name !== 'string' || !item.name.trim()
      || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) return false
    seen.add(item.id)
  }
  return true
}
function validDistrict(value: unknown, code: string): DistrictRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as DistrictRecord
  if (record.schema !== SCHEMA || record.districtCode !== code
    || !Number.isSafeInteger(record.revision) || record.revision < 0
    || !Number.isSafeInteger(record.globalRevision) || record.globalRevision < 0
    || !Number.isSafeInteger(record.storedAt) || record.storedAt < 0
    || !['data', 'loading', 'invalidated'].includes(record.state)) return null
  if (record.data !== undefined && !validRegionMarkerList(record.data)) return null
  if (record.state === 'data' && !record.data) return null
  if (record.state === 'loading' && (!Number.isSafeInteger(record.leaseUntil) || record.leaseUntil! < 0)) return null
  // Older writers accepted truncated HTTP 200 responses. Keep the revision,
  // ETag and any in-flight lease, but don't serve or snapshot an unchecked list.
  if (record.data && (record.validatedCount !== record.data.length || record.directoryVersion !== DIRECTORY_VERSION)) {
    return { ...record, state: record.state === 'loading' ? 'loading' : 'invalidated', data: undefined }
  }
  return record
}
async function load<T>(bucket: R2BucketLike, key: string, validate: (value: unknown) => T | null): Promise<Loaded<T>> {
  const object = await bucket.get(key)
  if (!object) return null
  return { etag: object.etag, record: validate(await object.json<unknown>()) }
}
function loadGlobal(bucket: R2BucketLike) { return load(bucket, regionMarkerGlobalKey(), validGlobal) }
function loadDistrict(bucket: R2BucketLike, code: string) {
  return load(bucket, regionMarkerObjectKey(code), value => validDistrict(value, code))
}
async function put(bucket: R2BucketLike, key: string, value: unknown, current: Loaded<unknown>) {
  return bucket.put(key, JSON.stringify(value), { onlyIf: condition(current),
    httpMetadata: { contentType: 'application/json' } })
}

/** One cold request owns the origin read; all others wait for its conditional R2 write. */
export async function readThroughRegionMarkers(options: { bucket: R2BucketLike; districtCode: string;
  fetchOrigin: () => Promise<ToiletMapItemResponse[]>; now?: () => number;
  pause?: (milliseconds: number) => Promise<void> }): Promise<RegionMarkerRead> {
  const { bucket, districtCode, fetchOrigin } = options
  if (!validCode(districtCode)) throw new Error('Invalid district code')
  const now = options.now ?? Date.now
  const pause = options.pause ?? (milliseconds => new Promise<void>(resolve => setTimeout(resolve, milliseconds)))
  for (let attempt = 0; attempt < 300; attempt++) {
    const [global, current] = await Promise.all([
      loadGlobal(bucket), loadDistrict(bucket, districtCode),
    ])
    const globalRevision = global?.record?.revision ?? 0
    const record = current?.record
    const sameGeneration = record?.globalRevision === globalRevision
    const freshAge = regionMarkerFreshAge(districtCode)
    const staleAllowed = sameGeneration && record?.data && record.storedAt + freshAge + STALE_EXTRA_MS > now()
    if (record?.state === 'data' && sameGeneration && record.storedAt + freshAge > now()) {
      if (((await loadGlobal(bucket))?.record?.revision ?? 0) === globalRevision)
        return { toilets: record.data!, source: 'hit' }
      continue
    }
    if (record?.state === 'loading' && sameGeneration && record.leaseUntil! > now()) {
      if (staleAllowed && ((await loadGlobal(bucket))?.record?.revision ?? 0) === globalRevision)
        return { toilets: record.data!, source: 'stale' }
      await pause(100)
      continue
    }
    const lease: DistrictRecord = { schema: SCHEMA, districtCode, revision: (record?.revision ?? 0) + 1,
      globalRevision, state: 'loading', storedAt: record?.storedAt ?? now(), leaseUntil: now() + LEASE_MS,
      ...(staleAllowed ? { data: record.data, validatedCount: record.validatedCount, directoryVersion: DIRECTORY_VERSION } : {}) }
    const acquired = await put(bucket, regionMarkerObjectKey(districtCode), lease, current)
    if (!acquired) continue
    try {
      const data = await fetchOrigin()
      if (!validRegionMarkerList(data)) throw new RegionMarkerOriginError('Invalid district markers')
      const fresh: DistrictRecord = { schema: SCHEMA, districtCode, revision: lease.revision,
        globalRevision, state: 'data', storedAt: now(), validatedCount: data.length, directoryVersion: DIRECTORY_VERSION, data }
      const written = await put(bucket, regionMarkerObjectKey(districtCode), fresh,
        { record: lease, etag: acquired.etag })
      if (written && ((await loadGlobal(bucket))?.record?.revision ?? 0) === globalRevision)
        return { toilets: data, source: 'miss' }
      // A concurrent invalidation won. Never return an older origin snapshot.
    } catch (error) {
      if (lease.data && lease.storedAt + freshAge + STALE_EXTRA_MS > now()) {
        const backoff: DistrictRecord = { ...lease, leaseUntil: now() + RETRY_MS }
        const saved = await put(bucket, regionMarkerObjectKey(districtCode), backoff,
          { record: lease, etag: acquired.etag })
        if (saved && ((await loadGlobal(bucket))?.record?.revision ?? 0) === globalRevision)
          return { toilets: lease.data, source: 'stale' }
      } else {
        const invalidated: DistrictRecord = { schema: SCHEMA, districtCode,
          revision: lease.revision, globalRevision, state: 'invalidated', storedAt: now() }
        if (await put(bucket, regionMarkerObjectKey(districtCode), invalidated,
          { record: lease, etag: acquired.etag })) throw error
      }
    }
  }
  throw new Error('Region marker cache contention')
}

export async function readRegionMarkersOrFallback(options: Parameters<typeof readThroughRegionMarkers>[0],
  fetchFallback: () => Promise<ToiletMapItemResponse[]>): Promise<RegionMarkerRead> {
  try { return await readThroughRegionMarkers(options) }
  catch (error) {
    if (error instanceof RegionMarkerOriginError) throw error
    return { toilets: await fetchFallback(), source: 'fallback' }
  }
}

async function invalidateDistrict(bucket: R2BucketLike, code: string, now: () => number,
  globalRevision: number | null, capture?: (code: string, previous: ToiletMapItemResponse[]) => void) {
  if (!validCode(code)) throw new Error('Invalid district code')
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await loadDistrict(bucket, code)
    const record = current?.record
    const former = globalRevision !== null && record?.state === 'data'
      && record.globalRevision === globalRevision && record.storedAt + regionMarkerFreshAge(code) > now()
      ? record.data! : null
    const next: DistrictRecord = { schema: SCHEMA, districtCode: code, revision: (record?.revision ?? 0) + 1,
      globalRevision: record?.globalRevision ?? 0, state: 'invalidated', storedAt: now() }
    if (await put(bucket, regionMarkerObjectKey(code), next, current)) {
      if (former) capture?.(code, former)
      return
    }
  }
  throw new Error('Region marker invalidation contention')
}

async function advanceGlobal(bucket: R2BucketLike) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await loadGlobal(bucket)
    const next: GlobalRecord = { schema: SCHEMA, revision: (current?.record?.revision ?? 0) + 1 }
    if (await put(bucket, regionMarkerGlobalKey(), next, current)) return
  }
  throw new Error('Region marker global invalidation contention')
}

export async function invalidateRegionMarkers(bucket: R2BucketLike, codes: string[] | null, now = Date.now,
  capture?: (code: string, previous: ToiletMapItemResponse[]) => void) {
  if (codes === null) { await advanceGlobal(bucket); return 'global' as const }
  const pending = [...new Set(codes)]
  let globalRevision: number | null = null
  if (capture) {
    try { globalRevision = (await loadGlobal(bucket))?.record?.revision ?? 0 }
    catch { /* An IndexNow snapshot must not make cache invalidation fail. */ }
  }
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
    while (cursor < pending.length) await invalidateDistrict(bucket, pending[cursor++], now, globalRevision, capture)
  }))
  return 'scoped' as const
}

/** Fast read-only path for public map requests; misses use the existing loader. */
export async function readFreshRegionMarkers(bucket: R2BucketLike, code: string) {
  if (!validCode(code)) return null
  const [global, current] = await Promise.all([loadGlobal(bucket), loadDistrict(bucket, code)])
  const revision = global?.record?.revision ?? 0, record = current?.record
  if (!record || record.state !== 'data' || record.globalRevision !== revision
    || record.storedAt + regionMarkerFreshAge(code) <= Date.now()) return null
  if (((await loadGlobal(bucket))?.record?.revision ?? 0) !== revision) return null
  return record.data!
}
