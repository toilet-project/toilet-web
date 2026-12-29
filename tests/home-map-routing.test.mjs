import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { LANGUAGE_LOGIN_RETURN_KEY, consumeLanguageLoginReturn, saveLanguageLoginReturn } from '../src/i18n/loginReturn.ts'
import { policyReturnLocale } from '../src/i18n/policyReturn.ts'
import { isMapPath, localizedPublicPath, restoredMapPath } from '../src/i18n/routes.ts'
import { parseMapResume, RESUME_TTL } from '../src/lib/appUpdate.ts'
import { sanitizeAnalyticsPagePath } from '../src/lib/analytics.ts'
import { legacyMapTarget } from '../src/lib/legacyMapLink.ts'
import { HOME_LOGIN_COOKIE, loginReturnCookie } from '../src/lib/oauthReturn.ts'
import { mapNavigationPath } from '../src/lib/navigationCache.ts'

const origin = 'https://preview.geupddong.com'
const languages = { ko: '', en: '/en', ja: '/ja', 'zh-CN': '/zh-cn', 'zh-TW': '/zh-tw', 'zh-HK': '/zh-hk' }
const legacy = (path, options) => legacyMapTarget(new Request(origin + path, options))

test('each home remains distinct from its map, and only map or facility routes own a camera', () => {
  for (const [locale, prefix] of Object.entries(languages)) {
    const home = prefix || '/', map = prefix + '/map', detail = prefix + '/toilet/123'
    assert.equal(localizedPublicPath('/', locale), home)
    assert.equal(localizedPublicPath('/map?q=station', locale), map + '?q=station')
    assert.equal(isMapPath(home), false)
    assert.equal(isMapPath(map), true)
    assert.equal(isMapPath(detail), true)
    assert.equal(isMapPath(prefix + '/regions/seoul-11/jongno-11110/toilet/123-restroom'), true)
    assert.equal(mapNavigationPath(home, origin), null)
    assert.equal(mapNavigationPath(map + '?q=secret#location', origin), map)
    assert.equal(sanitizeAnalyticsPagePath(home), '/')
    assert.equal(sanitizeAnalyticsPagePath(map + '?q=secret#location'), '/map')
    assert.equal(policyReturnLocale('ja', origin + home, origin), locale)
    assert.equal(policyReturnLocale('ja', origin + map, origin), locale)
    for (const invalid of [map + '/extra', prefix + '/maps', prefix + '/map/../', map + '?q=private'])
      assert.equal(restoredMapPath(invalid), null)
  }
})

test('only recognized old map actions move to a localized map and no arbitrary return location can propagate', () => {
  for (const prefix of Object.values(languages)) {
    for (const action of ['login=success', 'login=failed', 'login=success&consent=required&returnTo=admin',
      'recovery=required', 'consent=required', 'returnTo=admin', 'tab=notifications', 'tab=account&view=reviews',
      'tab=account&view=reports&report=4', 'tab=account&view=achievements', 'tab=account&view=settings',
      'tab=account&view=experience', 'tab=account&view=likes']) {
      const target = legacy((prefix || '/') + '?' + action)
      assert.equal(target.href, origin + prefix + '/map?' + action)
      assert.equal(legacy(target.pathname + target.search), null)
    }
    const target = legacy((prefix || '/') + '?q=서울역&code=secret&returnTo=https://evil.test&lat=37&token=raw&utm_source=search')
    assert.equal(target.pathname, prefix + '/map')
    assert.deepEqual(Object.fromEntries(target.searchParams), { q: '서울역', utm_source: 'search' })
  }
  assert.equal(legacy('/?tab=account&view=reports&report=-1').search, '?tab=account&view=reports')
  assert.equal(legacy('/?tab=notifications&view=reports&report=2').search, '?tab=notifications')
  assert.equal(legacy('/?login=success&returnTo=admin&returnTo=https://evil.test').search, '?login=success')
  for (const url of ['/', '/ja?q=', '/?utm_source=naver&gclid=abc', '/?login=bogus', '/?q=a', '/?q=a%0Ab',
    '/?q=' + 'x'.repeat(101), '/?q=one&q=two', '/?returnTo=//evil.test', '/?consent=yes', '/?view=reports&report=3',
    '/toilet/123?q=station', '/ko?q=station', '/en/regions?tab=account', '/api?q=station', '/?q=station&_rsc=opaque'])
    assert.equal(legacy(url), null, url)
})

test('redirects exclude prefetch, action and RSC protocols, including adapters that hide Next headers', () => {
  const path = '/?login=success'
  for (const headers of [{ RSC: '1' }, { 'Next-Action': 'id' }, { 'Next-Router-Prefetch': '1' },
    { 'Sec-Fetch-Dest': 'empty' }, { 'Next-Router-State-Tree': 'tree' }, { 'Next-Router-Segment-Prefetch': '/map' },
    { Purpose: 'prefetch' }, { 'Sec-Purpose': 'prefetch;prerender' }, { Accept: 'text/x-component' }])
    assert.equal(legacy(path, { headers }), null)
  assert.equal(legacy(path, { method: 'POST' }), null)
  assert.equal(legacy(path, { method: 'HEAD' }).pathname, '/map')
})

test('old saved homes migrate only on matching localized map resume, with the original expiry', () => {
  const point = { latitude: 36.3, longitude: 127.3 }
  const savedAt = Date.now()
  for (const prefix of Object.values(languages)) {
    const home = prefix || '/', map = prefix + '/map'
    const saved = JSON.stringify({ path: home, center: point, reference: point, currentLocation: null,
      source: 'point', level: 4, expanded: true, savedAt })
    assert.equal(parseMapResume(saved, map, savedAt).path, map)
    assert.equal(parseMapResume(saved, home, savedAt), null)
    assert.equal(parseMapResume(saved, map, savedAt + RESUME_TTL + 1), null)
    assert.equal(parseMapResume(saved, prefix ? '/map' : '/en/map', savedAt), null)
  }
})

test('OAuth language return migrates old paths, remains single-use and rejects non-map storage records', () => {
  const data = new Map()
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key) }
  for (const prefix of Object.values(languages).filter(Boolean)) {
    for (const path of [prefix, prefix + '/map', prefix + '/account']) {
      saveLanguageLoginReturn(storage, path)
      assert.equal(consumeLanguageLoginReturn(storage, 'success'), prefix + '/map')
      assert.equal(consumeLanguageLoginReturn(storage, 'success'), null)
    }
    data.set(LANGUAGE_LOGIN_RETURN_KEY, JSON.stringify({ path: prefix, savedAt: Date.now() }))
    assert.equal(consumeLanguageLoginReturn(storage, 'recovery'), prefix + '/map')
  }
  for (const path of ['/en/account', '/en/map?token=x', '/map', '//evil.test/ja', 'https://evil.test/en/map']) {
    data.set(LANGUAGE_LOGIN_RETURN_KEY, JSON.stringify({ path, savedAt: Date.now() }))
    assert.equal(consumeLanguageLoginReturn(storage, 'success'), null)
  }
})

test('Next matches old root actions only, and the proxy still canonicalizes existing region links', async t => {
  // Next's server test helpers need the same AsyncLocalStorage binding as its runtime.
  const previous = globalThis.AsyncLocalStorage
  globalThis.AsyncLocalStorage = AsyncLocalStorage
  const hooks = registerHooks({ resolve(name, context, next) {
    if (name === 'next/server') return next('next/server.js', context)
    if (name.startsWith('.') && !name.endsWith('.ts') && context.parentURL?.endsWith('/src/proxy.ts')) return next(name + '.ts', context)
    return next(name, context)
  } })
  t.after(() => {
    hooks.deregister()
    if (previous === undefined) delete globalThis.AsyncLocalStorage
    else globalThis.AsyncLocalStorage = previous
  })
  const { default: testing } = await import('next/experimental/testing/server.js')
  const { default: { NextRequest } } = await import('next/server.js')
  const { config, proxy } = await import('../src/proxy.ts')
  const matches = url => testing.unstable_doesMiddlewareMatch({ config, url })
  const run = (path, init) => proxy(new NextRequest(origin + path, init))
  for (const [locale, prefix] of Object.entries(languages)) {
    const cookie = loginReturnCookie(locale, true)
    assert.match(cookie, /; Path=\/; Max-Age=900; SameSite=Lax; Secure$/)
    const headers = { Cookie: cookie.split(';')[0] }
    for (const status of ['success', 'failed']) {
      const response = await run('/?login=' + status, { headers })
      assert.equal(response.status, 307)
      assert.equal(response.headers.get('location'), origin + (prefix || '/'))
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.match(response.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/)
    }
    const consent = await run('/?login=success&consent=required', { headers })
    assert.equal(consent.headers.get('location'), origin + prefix + '/map?login=success&consent=required&afterConsent=home')
    for (const query of ['login=success&consent=required&returnTo=admin', 'recovery=required', 'tab=account', 'q=park'])
      assert.equal((await run('/?' + query, { headers })).headers.get('location'), origin + '/map?' + query)
  }
  assert.match(loginReturnCookie(undefined, true), /Max-Age=0;/)
  for (const marker of ['//evil.example', 'https://example.org', '/account', 'en%3Ftarget%3Dadmin', 'unknown']) {
    const response = await run('/?login=success', { headers: { Cookie: HOME_LOGIN_COOKIE + '=' + marker } })
    assert.equal(response.headers.get('location'), origin + '/map?login=success')
  }
  for (const prefix of Object.values(languages)) {
    const home = prefix || '/'
    assert.equal(matches(home), false)
    assert.equal(matches(home + '?utm_campaign=search'), false)
    for (const action of ['q=park', 'tab=account', 'login=success', 'recovery=required', 'consent=required', 'returnTo=admin'])
      assert.equal(matches(home + '?' + action), true)
    assert.equal(matches(prefix + '/map?tab=account'), false)
    assert.equal(matches(prefix + '/regions/11'), true)
    const result = await run(home + '?login=failed&token=secret')
    assert.equal(result.status, 307)
    assert.equal(result.headers.get('location'), origin + prefix + '/map?login=failed')
    assert.equal(result.headers.get('cache-control'), 'private, no-store')
  }
  for (const path of ['/', '/en?utm_source=naver', '/?q=park&_rsc=rt', '/?tab=unsupported', '/regions/99'])
    assert.equal((await run(path)).headers.get('x-middleware-next'), '1')
  const seoul = await run('/en/regions/11?utm_source=search')
  assert.equal(seoul.status, 308)
  assert.equal(seoul.headers.get('location'), origin + '/en/regions/seoul-11?utm_source=search')
  assert.equal((await run('/en/regions/seoul-11')).headers.get('x-middleware-next'), '1')
  const api = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).pathname, '/api/v1/toilets/123')
    return Response.json({ id: 123, name: 'Public WC', latitude: null, longitude: null })
  })
  const oldFacility = await run('/en/regions/11/11110/toilet/123-old-name?utm_source=search')
  assert.equal(oldFacility.status, 308)
  assert.equal(oldFacility.headers.get('location'), origin + '/en/toilet/123?utm_source=search')
  assert.equal(api.mock.callCount(), 1)
})
