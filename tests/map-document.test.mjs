import assert from 'node:assert/strict'
import test from 'node:test'
import { homeDocument, mapDocument, protectNavigationResponse } from '../worker-cache-policy.mjs'
import { withHomeServerTiming } from '../home-server-timing.mjs'

const origin = 'https://preview.geupddong.com'
const request = (path, headers = {}, method = 'GET') => new Request(origin + path,
  { method, headers: { Accept: 'text/html', ...headers } })
const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Map-Document': 'v1',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()' }

test('direct home documents keep the deployment HTML, security headers and indexing policy for each locale', async () => {
  for (const site of [origin, 'https://geupddong.com']) {
    for (const path of ['/', '/en', '/ja', '/zh-cn', '/zh-tw', '/zh-hk']) {
      const input = new Request(site + path, { headers: { Accept: 'text/html', Cookie: 'user=test', 'Accept-Language': 'en' } })
      const calls = []
      const env = { SITE_INDEXABLE: String(site !== origin), ASSETS: { async fetch(asset) {
        calls.push([asset.url, [...asset.headers]])
        return new Response('home-' + path, { headers: { ...headers, 'X-Home-Document': 'v1', 'Set-Cookie': 'unsafe',
          'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'public', ETag: 'asset' } })
      } } }
      const response = protectNavigationResponse(input, await homeDocument(input, env))
      assert.deepEqual(calls, [[site + '/_home-shell/' + (path.slice(1) || 'index') + '.txt', []]])
      assert.equal(await response.text(), 'home-' + path)
      assert.equal(response.headers.get('X-Home-Document'), 'v1')
      assert.equal(response.headers.get('X-Robots-Tag'), site === origin ? 'noindex, nofollow' : null)
      assert.match(response.headers.get('Content-Type'), /^text\/html/)
      assert.match(response.headers.get('Vary'), /RSC/)
      for (const name of ['Cache-Control', 'CDN-Cache-Control', 'Cloudflare-CDN-Cache-Control']) {
        assert.match(response.headers.get(name), /no-store/)
      }
      for (const name of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options',
        'Referrer-Policy', 'Permissions-Policy']) assert.equal(response.headers.get(name), headers[name])
      for (const name of ['Set-Cookie', 'ETag', 'X-Map-Document']) assert.equal(response.headers.get(name), null)
    }
  }
})

test('home queries, non-canonical routes, HEAD and framework requests always pass to Next', async () => {
  let reads = 0
  const env = { SITE_INDEXABLE: 'false', ASSETS: { fetch() { reads++ } } }
  for (const path of ['/map', '/ko', '/en/', '/zh-CN', '/_home-shell/index.txt', '/?q=place', '/en?login=1',
    '/ja?tab=account', '/?consent=1', '/?returnTo=/map', '/?recovery=1', '/?map-server-timing=1', '/?_rsc=1', '/?anything']) {
    assert.equal(await homeDocument(request(path), env), null)
  }
  for (const name of ['RSC', 'Next-Action', 'Next-Router-Prefetch', 'Next-Router-Segment-Prefetch', 'Next-Router-State-Tree',
    'X-Deployment-Id', 'Authorization', 'Next-Url', 'Range', 'Purpose', 'Sec-Purpose', 'X-Prerender-Revalidate',
    'X-Nextjs-Data', 'X-Middleware-Prefetch']) assert.equal(await homeDocument(request('/', { [name]: '1' }), env), null)
  for (const item of [request('/', { Cookie: 'user=a; __prerender_bypass=1' }), request('/', { Accept: 'application/json' }),
    request('/', {}, 'POST'), request('/', {}, 'HEAD'), new Request('https://other.example/', { headers: { Accept: 'text/html' } })]) {
    assert.equal(await homeDocument(item, env), null)
  }
  assert.equal(await homeDocument(request('/'), { ...env, SITE_INDEXABLE: 'true' }), null)
  assert.equal(reads, 0)
  for (const asset of [new Response('map', { headers }), new Response('missing', { status: 404 }),
    new Response(null, { headers: { ...headers, 'X-Home-Document': 'v1' } }),
    new Response('incomplete', { headers: { ...headers, 'X-Home-Document': 'v1', 'Permissions-Policy': '' } })]) {
    assert.equal(await homeDocument(request('/'), { ...env, ASSETS: { fetch: async () => asset } }), null)
  }
})

test('mobile nearby, search and direct map navigations use a release-bound document without storage reads', async () => {
  for (const path of ['/map', '/map?nearby=1', '/map?q=place', '/map?map-timing=1&map-server-timing=1']) {
    const input = request(path, { Cookie: 'user=test' })
    const calls = []
    const env = { SITE_INDEXABLE: 'false', ASSETS: { async fetch(asset) {
      calls.push(asset.url)
      assert.deepEqual([...asset.headers], [])
      return new Response('map', { headers: { ...headers, ETag: 'asset', 'Cache-Control': 'public', 'Set-Cookie': 'unsafe' } })
    } } }
    const response = protectNavigationResponse(input, await withHomeServerTiming(input, env, {}, mapDocument))
    assert.deepEqual(calls, [origin + '/_map-shell.txt'])
    assert.equal(await response.text(), 'map')
    assert.match(response.headers.get('Content-Type'), /^text\/html/)
    assert.match(response.headers.get('Cache-Control'), /no-store/)
    assert.match(response.headers.get('Vary'), /RSC/)
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow')
    assert.equal(response.headers.get('Permissions-Policy'), headers['Permissions-Policy'])
    assert.equal(response.headers.get('ETag'), null)
    assert.equal(response.headers.get('Set-Cookie'), null)
    if (path.includes('map-server-timing')) {
      for (const key of ['r2-get', 'd1']) assert.ok(response.headers.get('Server-Timing').includes('map-' + key + ';dur=0.0;desc="0"'))
    }
  }
})

test('production serves only the canonical map document without inheriting the backing asset noindex header', async () => {
  const site = 'https://geupddong.com'
  const html = '<meta name="robots" content="index, follow"/><link rel="canonical" href="https://geupddong.com/map"/>'
  for (const path of ['/map', '/map?q=station', '/map?nearby=1']) {
    const input = new Request(site + path, { headers: { Accept: 'text/html' } })
    const env = { SITE_INDEXABLE: 'true', ASSETS: { async fetch(asset) {
      assert.equal(asset.url, site + '/_map-shell.txt')
      return new Response(html, { headers: { ...headers, 'X-Robots-Tag': 'noindex, nofollow' } })
    } } }
    const response = protectNavigationResponse(input, await mapDocument(input, env))
    assert.equal(await response.text(), html)
    assert.equal(response.headers.get('X-Robots-Tag'), null)
  }
})

test('RSC, authorization, prefetch, non-map routes and non-navigation requests still pass to Next', async () => {
  let reads = 0
  const env = { ASSETS: { fetch() { reads++ } } }
  for (const path of ['/', '/en/map', '/map/', '/map?_rsc=1', '/map?login=1', '/map?recovery=required', '/toilet/1', '/api/map-viewport']) {
    assert.equal(await mapDocument(request(path), env), null)
  }
  for (const name of ['RSC', 'Next-Action', 'Next-Router-Prefetch', 'Next-Router-State-Tree', 'X-Deployment-Id',
    'Authorization', 'Next-Url', 'Range', 'Purpose', 'X-Prerender-Revalidate']) {
    assert.equal(await mapDocument(request('/map', { [name]: '1' }), env), null)
  }
  assert.equal(await mapDocument(request('/map', { Accept: 'application/json' }), env), null)
  assert.equal(await mapDocument(request('/map', {}, 'POST'), env), null)
  assert.equal(reads, 0)
})

test('missing, failed or unexpected assets fall through to the original handler', async () => {
  for (const asset of [undefined, new Response(null, { status: 404 }), new Response('fallback'),
    new Response('wrong', { headers: { ...headers, 'Content-Type': 'text/html' } }),
    new Response('incomplete', { headers: { ...headers, 'X-Frame-Options': '' } })]) {
    assert.equal(await mapDocument(request('/map'), { ASSETS: { fetch: async () => asset } }), null)
  }
})
