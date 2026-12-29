import { localizedPublicPath, parseLocalizedPublicPath } from '../i18n/routes.ts'
import { mapSearchQuery } from './mapSearchQuery.ts'

const accountViews = new Set(['home', 'likes', 'reports', 'reviews', 'settings', 'achievements', 'experience'])

/** Old home links may carry a map action. Never copy an arbitrary OAuth return URL or unrecognized query. */
export function legacyMapTarget(request: Request): URL | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const url = new URL(request.url)
  if (!url.search) return null
  const route = parseLocalizedPublicPath(url.pathname)
  if (route?.path !== '/') return null
  const params = url.searchParams
  const headers = request.headers
  const destination = headers.get('Sec-Fetch-Dest')
  if ((destination && destination !== 'document') || params.has('_rsc')
    || ['RSC', 'Next-Action', 'Next-Router-Prefetch', 'Next-Router-Segment-Prefetch', 'Next-Router-State-Tree',
      'X-Prerender-Revalidate', 'Upgrade'].some(name => headers.has(name))
    || /text\/x-component/i.test(headers.get('Accept') ?? '')
    || /prefetch/i.test(`${headers.get('Purpose') ?? ''} ${headers.get('Sec-Purpose') ?? ''}`)) return null

  const target = new URL(localizedPublicPath('/map', route.locale)!, url.origin)
  const output = target.searchParams
  function single(name: string) {
    const values = params.getAll(name)
    return values.length === 1 ? values[0] : ''
  }
  const search = mapSearchQuery(params)
  if (search) output.set('q', search)
  const tab = single('tab')
  if (tab === 'account' || tab === 'notifications') output.set('tab', tab)
  const view = single('view')
  if (tab === 'account' && accountViews.has(view)) {
    output.set('view', view)
    const report = single('report')
    if (view === 'reports' && /^\d+$/.test(report) && Number.isSafeInteger(Number(report)) && Number(report) > 0)
      output.set('report', String(Number(report)))
  }
  const login = single('login')
  if (login === 'success' || login === 'failed') output.set('login', login)
  if (single('recovery') === 'required') output.set('recovery', 'required')
  if (single('consent') === 'required') output.set('consent', 'required')
  if (single('returnTo') === 'admin') output.set('returnTo', 'admin')
  if (!output.size) return null
  // A campaign by itself belongs on the home page. Retain its safe attribution on a map link.
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const value = single(key)
    if (/^[\p{L}\p{N}._+-]{1,100}$/u.test(value)) output.set(key, value)
  }
  return target
}
