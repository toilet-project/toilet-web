import assert from 'node:assert/strict'
import test from 'node:test'
import { mapDocument, protectNavigationResponse } from '../worker-cache-policy.mjs'
import { withHomeServerTiming } from '../home-server-timing.mjs'

const origin = 'https://preview.geupddong.com'
const request = (path, headers = {}, method = 'GET') => new Request(origin + path,
  { method, headers: { Accept: 'text/html', ...headers } })
const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Map-Document': 'v1',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()' }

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
