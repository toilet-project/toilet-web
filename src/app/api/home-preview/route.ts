import { decodePopular, decodeRanking } from '../../../lib/homeRankings.ts'
import { getPublicPreview } from '../../../server/mapPreview.ts'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
const unavailable = (status: number) => Response.json({ error: 'Unavailable' }, { status, headers })

// This connector cannot read the caller's account or forward their credentials.
export async function GET(request: Request) {
  const preview = getPublicPreview(request, process.env.SITE_INDEXABLE, process.env.HOME_PREVIEW_CONNECTION)
  if (!preview) return unavailable(404)
  if (request.method !== 'GET') return unavailable(405)
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if ((origin !== null && origin !== url.origin) || (site !== null && site !== 'same-origin')) return unavailable(403)
  const ranking = url.search === '?ranking=1'
  if (!ranking && !/^\?sigunguCode=\d{5}$/.test(url.search)) return unavailable(400)
  const path = ranking ? '/api/v1/growth/ranking' : '/api/v1/toilets/popular' + url.search
  try {
    const response = await fetch(preview.origin + path, {
      method: 'GET', credentials: 'omit', redirect: 'manual', cache: 'no-store',
      headers: { 'X-Home-Preview-Key': preview.token }, signal: AbortSignal.timeout(5_000),
    })
    if (response.status !== 200) {
      await response.body?.cancel()
      return unavailable(503)
    }
    const data: unknown = await response.json()
    const ttl = preview.expiresAt - Date.now()
    if (ttl <= 0) return unavailable(404)
    return Response.json(ranking ? decodeRanking(data, false) : decodePopular(data), {
      headers: { ...headers, 'X-Home-Preview-TTL': String(ttl) },
    })
  } catch { return unavailable(503) }
}
