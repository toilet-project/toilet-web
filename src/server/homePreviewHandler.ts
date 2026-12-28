import { decodePopular, decodeRanking } from '../lib/homeRankings.ts'
import { getPublicPreview } from './mapPreview.ts'

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()',
}
const unavailable = (status: number) => Response.json({ error: 'Unavailable' }, { status, headers })

// This connector cannot read the caller's account or forward their credentials.
export async function homePreviewResponse(request: Request, env: NodeJS.ProcessEnv) {
  const preview = getPublicPreview(request, env.SITE_INDEXABLE, env.HOME_PREVIEW_CONNECTION)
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
    const started = performance.now()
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
      headers: {
        ...headers,
        'X-Home-Preview-TTL': String(ttl),
        'Server-Timing': 'home-relay;dur=' + Math.round(performance.now() - started),
      },
    })
  } catch { return unavailable(503) }
}
