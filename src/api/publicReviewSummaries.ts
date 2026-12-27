import { createApiUrl } from '../config/api.ts'
import { createListReviewCache, REVIEW_SUMMARY_BATCH_SIZE } from '../lib/listReviewCache.ts'
import { createReviewApi, decodeListSummaries } from '../lib/reviewApi.ts'

function read(url: string) {
  return fetch(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10_000) })
}

const publicApi = createReviewApi({ url: createApiUrl, read })
const verification = process.env.NEXT_PUBLIC_API_BASE_URL === 'https://preview.geupddong.com/__review-verification'

export async function readListReviewSummaries(ids: number[]) {
  if (!ids.length || ids.length > REVIEW_SUMMARY_BATCH_SIZE || ids.some(id => !Number.isSafeInteger(id) || id < 1))
    throw new Error('Invalid public review summary request')
  const endpoint = !verification && typeof location !== 'undefined' && location.origin === 'https://preview.geupddong.com'
    ? '/api/map-preview/reviews/summaries' : createApiUrl('/api/v1/toilets/reviews/summaries')
  const response = await read(`${endpoint}?ids=${ids.join(',')}`)
  if (response.status === 404 || response.status === 405) return null
  if (!response.ok) throw new Error('Public review summaries unavailable')
  return decodeListSummaries(await response.json(), ids)
}

// The synthetic review proxy only exposes the original single-facility route.
export const publicReviewSummaries = createListReviewCache(publicApi.summary, Date.now,
  verification ? undefined : readListReviewSummaries)
