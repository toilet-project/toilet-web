// Only deployment-bound public documents. The browser owns location and
// account state. Never forward these or incoming headers to the asset binding.
export const mapDocumentPath = '/_map-shell.txt'
export const homeDocuments = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'zh-HK'].map(locale => {
  const name = locale === 'ko' ? 'index' : locale.toLowerCase()
  return { locale, route: locale === 'ko' ? '/' : '/' + name, cache: name + '.cache', asset: '/_home-shell/' + name + '.txt' }
})

function isHtmlNavigation(request) {
  return request.headers.get('accept')?.includes('text/html') && ![
    'RSC', 'Next-Action', 'Next-Router-Prefetch', 'Next-Router-Segment-Prefetch',
    'Next-Router-State-Tree', 'Next-Url', 'X-Prerender-Revalidate', 'X-Deployment-Id',
    'Authorization', 'Upgrade', 'Range', 'Purpose', 'Sec-Purpose',
  ].some(name => request.headers.has(name))
}

export function homeDocument(request, env) {
  if (request.method !== 'GET' || !env.ASSETS) return null
  const url = new URL(request.url)
  // Leave every query (including login, search and diagnostics) to Next.
  if (url.search) return null
  const home = homeDocuments.find(item => item.route === url.pathname)
  if (!home || !isHtmlNavigation(request)) return null
  const preview = env.SITE_INDEXABLE === 'false' && url.origin === 'https://preview.geupddong.com'
  const production = env.SITE_INDEXABLE === 'true' && url.origin === 'https://geupddong.com'
  if (!preview && !production) return null
  if (request.headers.has('X-Nextjs-Data') || request.headers.has('X-Middleware-Prefetch')
    || /(?:^|;\s*)(?:__prerender_bypass|__next_preview_data)=/.test(request.headers.get('cookie') || '')) return null
  return assetDocument(env, url.origin, home.asset, 'X-Home-Document')
}

export async function mapDocument(request, env) {
  if (request.method !== 'GET' || !env.ASSETS) return null
  const url = new URL(request.url)
  if (url.pathname !== '/map' || !isHtmlNavigation(request)) return null
  for (const key of url.searchParams.keys()) {
    if (!['nearby', 'q', 'map-server-timing', 'map-timing'].includes(key)) return null
  }
  return assetDocument(env, url.origin, mapDocumentPath, 'X-Map-Document')
}

async function assetDocument(env, origin, path, marker) {
  try {
    const asset = await env.ASSETS.fetch(new Request(new URL(path, origin)))
    if (asset.status !== 200 || !asset.body || !asset.headers.get('content-type')?.startsWith('text/plain')
      || asset.headers.get(marker) !== 'v1') {
      await asset.body?.cancel()
      return null
    }
    // Keep build-time security headers. Drop asset validators, encoding and
    // cache lifetime. protectNavigationResponse applies the normal no-store policy.
    const headers = new Headers({
      'Content-Type': 'text/html; charset=utf-8',
      'Vary': 'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Next-Url',
      [marker]: 'v1',
    })
    for (const name of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options',
      'Referrer-Policy', 'Permissions-Policy']) {
      const value = asset.headers.get(name)
      if (!value) { await asset.body?.cancel(); return null }
      headers.set(name, value)
    }
    if (env.SITE_INDEXABLE === 'false') headers.set('X-Robots-Tag', 'noindex, nofollow')
    return new Response(asset.body, { headers })
  } catch { return null }
}

// Applied AFTER OpenNext. Its R2/ISR data cache stays enabled; browser/outer CDN
// caches must not retain deployment-bound documents or navigation payloads.
export function protectNavigationResponse(request, response, deploymentId) {
  const type = response.headers.get('content-type') || ''
  if (!['GET', 'HEAD'].includes(request.method)
    || !(type.startsWith('text/html') || type.startsWith('text/x-component') || request.headers.get('RSC') === '1')) return response
  const headers = new Headers(response.headers)
  // OpenNext's deployment-scoped static cache omits this header. Next 16.3
  // Flight no longer carries the fallback build id, so its absence forces an
  // MPA reload. Restore only a missing id from the compiled Worker; preserve
  // existing ids so genuine version mismatches still take the safe fallback.
  if (response.ok && type.startsWith('text/x-component')
    && !headers.has('x-nextjs-deployment-id')
    && typeof deploymentId === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(deploymentId)) {
    headers.set('x-nextjs-deployment-id', deploymentId)
  }
  for (const name of ['Cache-Control', 'CDN-Cache-Control', 'Cloudflare-CDN-Cache-Control']) {
    headers.set(name, 'private, no-store, max-age=0, must-revalidate')
  }
  headers.set('X-Geupddong-Navigation-Cache', 'no-store-v1')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
