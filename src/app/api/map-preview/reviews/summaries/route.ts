import { REVIEW_SUMMARY_BATCH_SIZE } from '../../../../../lib/listReviewCache.ts'
import { decodeListSummaries } from '../../../../../lib/reviewApi.ts'
import { getMapPreview } from '../../../../../server/mapPreview.ts'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
const unavailable = (status: number) => Response.json({ error: 'Unavailable' }, { status, headers })

export async function GET(request: Request) {
  const preview = getMapPreview(request)
  if (!preview) return unavailable(404)
  if (request.method !== 'GET') return unavailable(405)
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if ((origin !== null && origin !== url.origin) || (site !== null && site !== 'same-origin')) return unavailable(403)

  if (url.search.length > 1024) return unavailable(400)
  const raw = url.searchParams.get('ids')
  if (!raw || [...url.searchParams.keys()].length !== 1) return unavailable(400)
  const ids = raw.split(',').map(value => /^[1-9]\d{0,15}$/.test(value) ? Number(value) : NaN)
  if (ids.length > REVIEW_SUMMARY_BATCH_SIZE || !ids.every(Number.isSafeInteger)) return unavailable(400)

  try {
    const response = await fetch(`${preview.origin}/api/v1/toilets/reviews/summaries?ids=${ids.join(',')}`, {
      method: 'GET', credentials: 'omit', redirect: 'manual', cache: 'no-store',
      headers: { 'X-Map-Preview-Key': preview.token }, signal: AbortSignal.timeout(4_000),
    })
    if (response.status !== 200) {
      await response.body?.cancel()
      // Only unsupported endpoints should switch the tab to single reads.
      return unavailable(response.status === 404 || response.status === 405 ? 404 : 503)
    }
    const rows = decodeListSummaries(await response.json(), ids)
    return Response.json(Array.from(rows, ([toiletId, summary]) => ({ toiletId, ...summary })), { headers })
  } catch { return unavailable(503) }
}
