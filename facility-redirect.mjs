import { SUPPORTED_LOCALES } from './src/i18n/locale.ts'
import { localizedPublicPath, parseLocalizedPublicPath } from './src/i18n/routes.ts'
import { toiletTranslation } from './src/i18n/toiletTranslations.ts'
import { codeFromRegionSegment, urlName } from './src/lib/urlName.ts'

const preview = 'https://preview.geupddong.com'
const noStore = 'private, no-store, max-age=0, must-revalidate'
const headers = {
  'Cache-Control': noStore,
  'CDN-Cache-Control': noStore,
  'Cloudflare-CDN-Cache-Control': noStore,
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}

// One reviewed pair in one district. Only the old canonical paths are supplied.
// Derive numeric share paths and never accept a destination URL from a request.
function parsePair(raw) {
  const { targetId, sources } = JSON.parse(raw)
  if (!Number.isSafeInteger(targetId) || targetId < 1
    || !Array.isArray(sources) || sources.length !== SUPPORTED_LOCALES.length) return null

  const routes = new Map()
  let oldId, districtCode
  for (const source of sources) {
    const parsed = typeof source === 'string' && parseLocalizedPublicPath(source)
    if (!parsed || parsed.suffix || routes.has(parsed.locale)
      || localizedPublicPath(parsed.path, parsed.locale) !== source) return null
    const parts = parsed.path.split('/')
    if (parts.length !== 6 || parts[1] !== 'regions' || parts[4] !== 'toilet') return null
    const province = codeFromRegionSegment(parts[2], 2)
    const district = codeFromRegionSegment(parts[3], 5)
    const id = Number(/^([1-9]\d*)-/.exec(parts[5])?.[1])
    if (!province || !district?.startsWith(province) || parts[2] === province || parts[3] === district
      || !Number.isSafeInteger(id) || id === targetId) return null
    oldId ??= id
    districtCode ??= district
    if (oldId !== id || districtCode !== district) return null
    routes.set(parsed.locale, { path: parsed.path, region: parts.slice(0, 4).join('/') })
  }
  return { oldId, targetId, routes }
}

function shareAttribution(params) {
  const source = params.getAll('utm_source')
  const medium = params.getAll('utm_medium')
  if (source.length !== 1 || !['copy_link', 'share_link'].includes(source[0])
    || medium.length !== 1 || medium[0] !== 'referral') return ''
  return '?utm_source=' + source[0] + '&utm_medium=referral'
}

// Next validates the Flight cache key against the forwarded headers. Dropping it
// forces a second redirect. Never reflect it on a normal document navigation.
function navigationQuery(request, params, shared) {
  const query = shared ? shareAttribution(params) : ''
  if (request.headers.get('RSC') !== '1') return query
  const keys = params.getAll('_rsc')
  const key = keys.length === 1 && /^(?:[A-Za-z0-9_-]{16}|[a-z0-9]{1,5})$/.test(keys[0]) ? keys[0] : ''
  return query + (query ? '&' : '?') + '_rsc' + (key ? '=' + key : '')
}

function unavailable() {
  return new Response(null, { status: 503, headers: { ...headers, 'Retry-After': '60' } })
}

export async function facilityRedirectResponse(request, env, fetcher = fetch) {
  if (env.SITE_INDEXABLE !== 'false' || !env.PREVIEW_FACILITY_REDIRECTS
    || !['GET', 'HEAD'].includes(request.method)) return null
  const url = new URL(request.url)
  if (url.origin !== preview || !url.pathname.includes('/toilet/') || url.pathname.endsWith('/')) return null
  const parsed = parseLocalizedPublicPath(url.pathname)
  if (!parsed) return null
  let pair
  try { pair = parsePair(env.PREVIEW_FACILITY_REDIRECTS) } catch { return null }
  if (!pair) return null
  const { oldId, targetId, routes } = pair
  const route = routes.get(parsed.locale)
  const shared = parsed.path === '/toilet/' + oldId
  if (!shared && parsed.path !== route.path) return null

  // An old 404 is never evidence of a merge. Check only the approved destination
  // against the anonymous origin, without member headers or stale detail caches.
  try {
    const response = await fetcher('https://api.geupddong.com/api/v1/toilets/' + targetId, {
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(5000),
    })
    if ([401, 403, 404, 410].includes(response.status)) return new Response(null, { status: 404, headers })
    if (response.status !== 200) return unavailable()
    const detail = await response.json()
    if (detail?.visibilityStatus != null && detail.visibilityStatus !== 'VISIBLE') {
      return new Response(null, { status: 404, headers })
    }
    if (detail.id !== targetId || typeof detail.name !== 'string' || !detail.name.trim()
      || !Number.isFinite(detail.latitude) || !Number.isFinite(detail.longitude)) return unavailable()
    const name = toiletTranslation(detail, parsed.locale)?.name?.trim() || detail.name
    const path = localizedPublicPath(route.region + '/toilet/' + targetId + '-' + urlName(name), parsed.locale)
    if (!path) return unavailable()
    const location = preview + encodeURI(path) + navigationQuery(request, url.searchParams, shared)
    return new Response(null, { status: 308, headers: { ...headers, Location: location } })
  } catch {
    return unavailable()
  }
}
