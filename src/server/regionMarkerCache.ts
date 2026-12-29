import type { R2BucketLike } from './sharedToiletCache'
import type { ToiletMapItemResponse, ToiletMapSearchResponse } from '../api/toilets'
import { regionContains, type RegionGeometry } from '../lib/regionGeometry.ts'
import { invalidateRegionMarkers, RegionMarkerOriginError, validRegionMarkerList } from '../lib/regionMarkerStore.ts'
export * from '../lib/regionMarkerStore.ts'

/** API counts refer to the whole bounding box, before clipping to the district. */
export function districtMarkerRows(value: unknown, region: { geometry: RegionGeometry }): ToiletMapItemResponse[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RegionMarkerOriginError('Invalid region response')
  const { meta, toilets, clusters } = value as Partial<ToiletMapSearchResponse>
  // The API omits the array for a real zero. Both counts must still be present.
  const rows = toilets ?? []
  if (meta?.display_type !== 'MARKER' || meta.map_level !== 8 || !validRegionMarkerList(rows)
    || meta.total_count !== rows.length || meta.result_count !== rows.length
    || (clusters != null && (!Array.isArray(clusters) || clusters.length)))
    throw new RegionMarkerOriginError('Incomplete region marker response')
  return rows.filter(row => regionContains(region, row.longitude, row.latitude))
}

export async function getRegionMarkerBucket(): Promise<R2BucketLike | null> {
  if (process.env.CACHE_RUNTIME !== 'workers') return null
  const { getCloudflareContext } = await import('@opennextjs/cloudflare')
  const { env } = await getCloudflareContext({ async: true })
  const bucket = (env as Record<string, unknown>).PUBLIC_TOILET_DATA_CACHE_R2
  if (!bucket) throw new Error('Region marker R2 binding unavailable')
  return bucket as R2BucketLike
}

export async function persistRegionMarkerInvalidation(codes: string[] | null, captureBefore = false) {
  const previous = new Map<string, ToiletMapItemResponse[]>()
  if (process.env.REGION_MARKER_CACHE_ENABLED !== 'true') return previous
  const bucket = await getRegionMarkerBucket()
  if (bucket) await invalidateRegionMarkers(bucket, codes, Date.now,
    captureBefore ? (code, markers) => previous.set(code, markers) : undefined)
  return previous
}
