import type { ToiletCacheEvent } from './sharedToiletCache.ts'
import { readSharedToiletBeforeInvalidation } from './sharedToiletCache.ts'
import { readFreshRegionMarkers } from '../lib/regionMarkerStore.ts'
import { createIndexNowDelivery } from './indexNowDelivery.ts'
import { indexNowExtendedEnabled } from './indexNow.ts'
import { createIndexNowChanges } from './indexNowChanges.ts'
import { canNotifyIndexNowDistricts } from './indexNowRegion.ts'
import type { IndexNowOutboxBucket } from './indexNowOutbox.ts'

export function durableIndexNowEnabled() {
  return process.env.SITE_INDEXABLE === 'true' && process.env.INDEXNOW_ENABLED === 'true'
    && process.env.INDEXNOW_OUTBOX_ENABLED === 'true'
}

/** Must be awaited before ANY cache mutation; failure leaves the sender event unacknowledged. */
export async function prepareDurableIndexNow(events: readonly ToiletCacheEvent[], codes: readonly string[] | null) {
  const { getCloudflareContext } = await import('@opennextjs/cloudflare')
  const { env } = await getCloudflareContext({ async: true })
  const bucket = (env as Record<string, unknown>).PUBLIC_TOILET_DATA_CACHE_R2 as IndexNowOutboxBucket | undefined
  if (!bucket) throw new Error('IndexNow durable binding unavailable')
  const delivery = createIndexNowDelivery(bucket)
  const smallScope = canNotifyIndexNowDistricts(codes)
  const keys = await delivery.prepare(events, smallScope ? codes! : [], {
    detail: event => process.env.SHARED_TOILET_CACHE_ENABLED === 'true'
      ? readSharedToiletBeforeInvalidation(bucket, event) : Promise.resolve(null),
    district: code => process.env.REGION_MARKER_CACHE_ENABLED === 'true'
      ? readFreshRegionMarkers(bucket, code) : Promise.resolve(null),
  })
  return async () => {
    if (indexNowExtendedEnabled() && !smallScope && (codes === null || codes.length))
      await createIndexNowChanges(bucket).mark(codes)
    await delivery.release(keys)
  }
}
