import assert from 'node:assert/strict'
import test from 'node:test'
import { GET } from '../src/app/api/map-preview/reviews/summaries/route.ts'

const preview = 'https://preview.geupddong.com'
const endpoint = '/api/map-preview/reviews/summaries'
const connection = { origin: 'https://sample-test-only.trycloudflare.com', token: 'a'.repeat(64) }
const row = { toiletId: 7, count: 3, rating: 4, averageRating: 4.1 }
const request = (query = 'ids=7,9', options) => new Request(preview + endpoint + '?' + query, options)

function configure(t, extra = {}) {
  const values = {
    SITE_INDEXABLE: 'false',
    MAP_PREVIEW_CONNECTION: JSON.stringify({ ...connection, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    ...extra,
  }
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key]
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before })
    process.env[key] = value
  }
}

test('only enabled, unexpired preview accepts same-origin GET with a single bounded IDs parameter', async t => {
  configure(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected request'))
  for (const headers of [{ Origin: 'https://geupddong.com' }, { Origin: 'null' },
    { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }])
    assert.equal((await GET(request('ids=7', { headers }))).status, 403)
  assert.equal((await GET(request('ids=7', { method: 'POST' }))).status, 405)
  for (const query of ['', 'ids=', 'ids=0', 'ids=-1', 'ids=1,', 'ids=01', 'ids=1e2', 'ids=1%0A',
    'ids=9007199254740992', 'ids=1&ids=2', 'ids=7&userId=1', 'ids=' + Array.from({length:21}, (_,i) => i+1)])
    assert.equal((await GET(request(query))).status, 400)
  assert.equal((await GET(new Request('https://geupddong.com' + endpoint + '?ids=7'))).status, 404)
  process.env.SITE_INDEXABLE = 'true'
  assert.equal((await GET(request())).status, 404)
  process.env.SITE_INDEXABLE = 'false'
  for (const config of ['', JSON.stringify({ ...connection, expiresAt: new Date(Date.now() - 1).toISOString() })]) {
    process.env.MAP_PREVIEW_CONNECTION = config
    assert.equal((await GET(request())).status, 404)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('the preview sends only public IDs and its server key, and emits only whitelisted aggregate fields', async t => {
  configure(t)
  let sent
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent = { url, options }
    return Response.json([{ ...row, email: 'private', secret: connection.token }], {
      headers: { 'Set-Cookie': 'id=private', 'X-Map-Preview-Key': connection.token },
    })
  })
  const result = await GET(request('ids=7%2C9', { headers: {
    Origin: preview, 'Sec-Fetch-Site': 'same-origin', Cookie: 'session=private',
    Authorization: 'Bearer private', 'X-Map-Preview-Key': 'untrusted', 'X-Forwarded-For': 'private',
  } }))
  assert.equal(result.status, 200)
  assert.equal(sent.url, connection.origin + '/api/v1/toilets/reviews/summaries?ids=7,9')
  assert.equal(sent.options.method, 'GET')
  assert.equal(sent.options.credentials, 'omit')
  assert.equal(sent.options.cache, 'no-store')
  assert.equal(sent.options.redirect, 'manual')
  assert.ok(sent.options.signal instanceof AbortSignal)
  assert.deepEqual(Object.keys(sent.options.headers), ['X-Map-Preview-Key'])
  assert.ok(sent.options.headers['X-Map-Preview-Key'] === connection.token)
  assert.equal(result.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(result.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(result.headers.has('Set-Cookie'), false)
  assert.equal(result.headers.has('X-Map-Preview-Key'), false)
  assert.deepEqual(await result.json(), [row])
  const twenty = Array.from({length:20}, (_, i) => i+1)
  assert.equal((await GET(request('ids=' + twenty))).status, 200)
})

test('timeouts, redirects, server errors and invalid data are safe and never trigger a retry storm', async t => {
  configure(t)
  const logs = []
  for (const method of ['warn','error','log']) t.mock.method(console, method, () => logs.push(method))
  const timeout = t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort(new DOMException('private', 'TimeoutError')))
  let status
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    if (status === 'timeout') signal.throwIfAborted()
    if (status === 'bad') return Response.json([{ ...row, toiletId: 99 }])
    return new Response(connection.token, { status, headers: { Location: 'https://example.org/private' } })
  })
  for (status of [404, 405, 302, 429, 503, 'bad', 'timeout']) {
    const result = await GET(request())
    assert.equal(result.status, [404,405].includes(status) ? 404 : 503)
    assert.equal(result.headers.has('Location'), false)
    assert.deepEqual(await result.json(), { error: 'Unavailable' })
  }
  assert.ok(timeout.mock.calls.every(call => call.arguments[0] > 0 && call.arguments[0] < 10_000))
  assert.deepEqual(logs, [])
})

test('the client restricts the local ratings path to live preview and retains the unsupported-route fallback', async t => {
  configure(t, { NEXT_PUBLIC_API_BASE_URL: 'https://api.geupddong.com' })
  const previous = globalThis.location
  t.after(() => { if (previous === undefined) delete globalThis.location; else globalThis.location = previous })
  const { readListReviewSummaries } = await import('../src/api/publicReviewSummaries.ts?live')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit')
    calls.push(url)
    return Response.json([], {status:404})
  })
  for (const origin of [preview, 'https://geupddong.com', preview + '.example.org']) {
    globalThis.location = { origin }
    assert.equal(await readListReviewSummaries([7,9]), null)
    assert.equal(calls.at(-1), (origin === preview ? endpoint : 'https://api.geupddong.com/api/v1/toilets/reviews/summaries') + '?ids=7,9')
  }
  globalThis.location = { origin: preview }
  process.env.NEXT_PUBLIC_API_BASE_URL = preview + '/__review-verification'
  const synthetic = await import('../src/api/publicReviewSummaries.ts?synthetic')
  assert.equal(await synthetic.readListReviewSummaries([7,9]), null)
  assert.ok(!calls.at(-1).startsWith(endpoint))
})
