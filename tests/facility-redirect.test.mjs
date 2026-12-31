import assert from 'node:assert/strict'
import test from 'node:test'
import { facilityRedirectResponse } from '../facility-redirect.mjs'

const preview = 'https://preview.geupddong.com'
const routes = [
  ['', '서울-11/강남구-11680', '테스트', '새-테스트'],
  ['/en', 'seoul-11/gangnam-gu-11680', 'test', 'test-b-02'],
  ['/ja', 'ソウル-11/江南区-11680', 'テスト', '新-テスト'],
  ['/zh-cn', '首尔-11/江南区-11680', '测试', '新测试'],
  ['/zh-tw', '首爾-11/江南區-11680', '測試', '新版測試'],
  ['/zh-hk', '首爾-11/江南區-11680', '測試', '測試乙'],
].map(([prefix, region, oldSlug, newSlug]) => ({
  canonical: `${prefix}/regions/${region}/toilet/123-${oldSlug}`,
  shared: `${prefix}/toilet/123`,
  target: `${prefix}/regions/${region}/toilet/456-${newSlug}`,
}))
const sources = routes.map(route => route.canonical)
const env = {
  SITE_INDEXABLE: 'false',
  PREVIEW_FACILITY_REDIRECTS: JSON.stringify({ targetId: 456, sources }),
}
const detail = {
  id: 456, name: '새 테스트', latitude: 37, longitude: 127,
  translations: {
    en: { name: 'TEST B / 02' }, ja: { name: '新 テスト' },
    'zh-CN': { name: '新测试' }, 'zh-TW': { name: '新版測試' }, 'zh-HK': { name: '測試乙' },
  },
}
const publicDetail = async () => Response.json(detail)

function checkHeaders(response) {
  for (const key of ['cache-control', 'cdn-cache-control', 'cloudflare-cdn-cache-control']) {
    assert.match(response.headers.get(key), /\bno-store\b/)
  }
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
}

test('each old canonical and shared path redirects once to the localized public detail', async () => {
  for (const { canonical, shared, target } of routes) {
    for (const path of [canonical, shared]) {
      for (const method of ['GET', 'HEAD']) {
        const request = new Request(preview + path, {
          method, headers: { cookie: 'fixture=private', authorization: 'Bearer fixture' },
        })
        const calls = []
        const response = await facilityRedirectResponse(request, env, async (url, init) => {
          calls.push({ url, init })
          return publicDetail()
        })
        assert.equal(calls.length, 1)
        assert.equal(calls[0].url, 'https://api.geupddong.com/api/v1/toilets/456')
        assert.equal(calls[0].init.redirect, 'manual')
        assert.equal(calls[0].init.cache, 'no-store')
        const headers = new Headers(calls[0].init?.headers)
        assert.equal(headers.has('cookie'), false)
        assert.equal(headers.has('authorization'), false)
        assert.equal(response.status, 308)
        assert.equal(response.headers.get('location'), encodeURI(preview + target))
        checkHeaders(response)
      }
    }
  }
})

test('only shared links retain a recognized attribution pair', async () => {
  const { shared, canonical, target } = routes[1]
  const extra = 'q=fixture&returnTo=%2Fmap&lat=37&utm_campaign=other'
  for (const source of ['copy_link', 'share_link']) {
    const pair = `utm_source=${source}&utm_medium=referral`
    const response = await facilityRedirectResponse(new Request(`${preview}${shared}?${extra}&${pair}`), env, publicDetail)
    assert.equal(response.headers.get('location'), preview + target + '?' + pair)
  }
  for (const path of [
    canonical + '?utm_source=copy_link&utm_medium=referral',
    shared + '?utm_source=copy_link', shared + '?utm_medium=referral',
    shared + '?utm_source=copy_link&utm_source=share_link&utm_medium=referral',
    shared + '?utm_source=other&utm_medium=referral', shared + '?utm_source=share_link&utm_medium=other',
  ]) {
    const response = await facilityRedirectResponse(new Request(preview + path), env, publicDetail)
    assert.equal(response.headers.get('location'), preview + target)
  }
})

test('Flight requests retain the Next navigation key without copying arbitrary parameters', async () => {
  const { canonical, shared, target } = routes[1]
  const pair = 'utm_source=copy_link&utm_medium=referral'
  for (const [path, rsc, suffix] of [
    [canonical + '?_rsc=AbcdEf01234567_-&ref=other', true, '?_rsc=AbcdEf01234567_-'],
    [canonical + '?_rsc', true, '?_rsc'],
    [shared + '?' + pair + '&_rsc=abc12', true, '?' + pair + '&_rsc=abc12'],
    [shared + '?_rsc=x%26ref%3Dother', true, '?_rsc'],
    [shared + '?_rsc=a&_rsc=b', true, '?_rsc'],
    [canonical + '?_rsc=AbcdEf01234567_-', false, ''],
  ]) {
    const req = new Request(preview + path, { headers: rsc ? { RSC: '1' } : {} })
    const redirect = await facilityRedirectResponse(req, env, publicDetail)
    assert.equal(redirect.headers.get('location'), preview + target + suffix)
  }
})

async function checkBypass(url, bindings = env, method = 'GET') {
  let calls = 0
  const result = await facilityRedirectResponse(new Request(url, { method }), bindings, async () => {
    calls++
    return publicDetail()
  })
  assert.equal(calls, 0)
  assert.equal(result, null)
}

test('production, unrelated hosts, methods and unlisted paths never fetch public data', async () => {
  const { canonical, shared } = routes[0]
  for (const origin of ['https://geupddong.com', preview + '.example.org', 'http://preview.geupddong.com']) {
    await checkBypass(origin + shared)
  }
  for (const method of ['POST', 'PUT', 'OPTIONS']) await checkBypass(preview + shared, env, method)
  for (const { target } of routes) await checkBypass(preview + target)
  for (const path of [
    '/', '/map', '/api/v1/toilets/123', '/toilet/456', '/toilet/1234', '/toilet/0123',
    '/fr' + shared, '/fr' + canonical, '/en' + canonical, canonical + '-other',
    shared + '/', '/toilet/%31%32%33', '/toilet/123%2F', canonical + '%ZZ',
    canonical.replace('11680', '11681'), canonical.replace('123-', '124-'),
  ]) await checkBypass(preview + path)
})

test('inactive, malformed, incomplete or inconsistent mappings are ignored as a whole', async () => {
  const url = preview + routes[0].shared
  for (const bindings of [
    {}, { SITE_INDEXABLE: 'false' }, { ...env, SITE_INDEXABLE: 'true' },
    { PREVIEW_FACILITY_REDIRECTS: env.PREVIEW_FACILITY_REDIRECTS },
    { ...env, PREVIEW_FACILITY_REDIRECTS: '{' },
  ]) await checkBypass(url, bindings)
  for (const config of [
    null, {}, { targetId: 123, sources }, { targetId: 0, sources },
    { targetId: 456, sources: sources.slice(1) },
    { targetId: 456, sources: sources.with(1, sources[0]) },
    { targetId: 456, sources: sources.with(1, sources[1].replace('123-', '124-')) },
    { targetId: 456, sources: sources.with(1, sources[1].replace('11680', '11681')) },
    { targetId: 456, sources: sources.with(1, sources[1].replace('/en/', '/fr/')) },
  ]) await checkBypass(url, { ...env, PREVIEW_FACILITY_REDIRECTS: JSON.stringify(config) })
})

test('hidden destinations, upstream errors and invalid public data never produce redirects', async () => {
  const request = new Request(preview + routes[0].canonical)
  const hidden = await facilityRedirectResponse(request, env, async () => Response.json({ ...detail, visibilityStatus: 'PRIVATE' }))
  assert.equal(hidden.status, 404)
  assert.equal(hidden.headers.has('location'), false)
  for (const status of [401, 403, 404, 410, 302, 429, 500, 503]) {
    const response = await facilityRedirectResponse(request, env, async () => new Response(null, { status }))
    assert.equal(response.status, [401, 403, 404, 410].includes(status) ? 404 : 503)
    assert.equal(response.headers.has('location'), false)
    checkHeaders(response)
  }
  for (const fetcher of [
    async () => new Response('{'),
    async () => Response.json({ ...detail, id: 457 }),
    async () => Response.json({ ...detail, name: ' ' }),
    async () => Response.json({ ...detail, latitude: null }),
    async () => { throw new DOMException('fixture', 'TimeoutError') },
  ]) {
    const response = await facilityRedirectResponse(request, env, fetcher)
    assert.equal(response.status, 503)
    assert.equal(response.headers.has('location'), false)
    checkHeaders(response)
  }
})
