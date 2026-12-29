import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { browserSession } from '../src/lib/browserSession.ts'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context) }
    catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.')) return next(specifier + '.ts', context)
      throw error
    }
  },
})
const base = 'https://service.invalid'
process.env.NEXT_PUBLIC_API_BASE_URL = base
const { readPrivateToilets } = await import('../src/api/privateToilets.ts')
hooks.deregister()

const profile = { userId: 'owner', status: 'ACTIVE', consentRequired: false }
const fixture = {
  id: 987654321, name: '테스트', latitude: 37.5665, longitude: 126.978,
  roadAddress: '도로명', jibunAddress: '지번', openTime: '24시간',
  normalizedOpeningHours: { status: 'CONFIRMED', open24h: true },
  translations: { en: { name: 'Test', roadAddress: 'Road' } },
}
const read = (signal = new AbortController().signal) => readPrivateToilets('owner', 'ko', signal)
test.afterEach(() => browserSession.set(null))

test('private markers never request data for guests, changed owners or unavailable accounts', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('no private request allowed'))
  for (const user of [null, { ...profile, userId: 'other' }, { ...profile, status: 'SUSPENDED' },
    { ...profile, consentRequired: true }]) {
    browserSession.set(user)
    assert.deepEqual(await read(), [])
  }
  browserSession.set(profile)
  assert.deepEqual(await read(AbortSignal.abort()), [])
  assert.equal(network.mock.callCount(), 0)
})

test('the session selects facilities with no IDs in the URL, local persistence or public selection data', async t => {
  browserSession.set(profile)
  const signal = new AbortController().signal
  const network = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, base + '/api/v1/me/private-toilets')
    assert.deepEqual(options, { method: 'GET', credentials: 'include', cache: 'no-store', signal })
    return Response.json([fixture, { ...fixture, latitude: null }, { ...fixture, latitude: 0 }, { ...fixture, name: '' }])
  })
  for (const locale of SUPPORTED_LOCALES) {
    const results = await readPrivateToilets('owner', locale, signal)
    assert.equal(results.length, 1)
    const row = results[0]
    assert.deepEqual(Object.keys(row).sort(), ['address', 'hours', 'latitude', 'longitude', 'name'])
    assert.equal(row.name, locale === 'en' || locale === 'zh-TW' || locale === 'zh-HK' ? 'Test' : '테스트')
    assert.equal(row.address, row.name === 'Test' ? 'Road' : '도로명')
    assert.ok(row.hours)
  }
  assert.equal(network.mock.callCount(), SUPPORTED_LOCALES.length)
})

test('pending private responses are discarded even if fetch ignores cancellation or the owner changes while decoding', async t => {
  for (const change of ['abort', 'switch', 'logout', 'consent']) {
    browserSession.set(profile)
    const controller = new AbortController()
    const network = t.mock.method(globalThis, 'fetch', async () => ({
      ok: true,
      async json() {
        if (change === 'abort') controller.abort()
        if (change === 'switch') browserSession.set({ ...profile, userId: 'next' })
        if (change === 'logout') browserSession.set(null)
        if (change === 'consent') browserSession.set({ ...profile, consentRequired: true })
        return [fixture]
      },
    }))
    assert.deepEqual(await read(controller.signal), [])
    network.mock.restore()
  }
})

test('private API errors and empty results never fall back to public details', async t => {
  browserSession.set(profile)
  for (const response of [Response.json([]), Response.json({ items: [fixture] }), new Response(null, { status: 403 }),
    new Response(null, { status: 503 })]) {
    const network = t.mock.method(globalThis, 'fetch', async () => response)
    assert.deepEqual(await read(), [])
    assert.equal(network.mock.callCount(), 1)
    network.mock.restore()
  }
})
