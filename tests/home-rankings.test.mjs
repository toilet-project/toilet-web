import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { decodePopular, decodeRanking, districtLabel, popularMetrics, rankRanges } from '../src/lib/homeRankings.ts'
import { GET } from '../src/app/api/home-preview/route.ts'

const leader = { rank: 1, level: 5, nickname: '토**', isMe: false }
const top = Array.from({ length: 10 }, (_, index) => ({
  ...leader, rank: index < 2 ? 1 : 3, level: index < 2 ? 5 : 3,
}))
const mine = { ...top[9], isMe: true }
const facility = { id: 5, name: '공원 화장실', count: 8, rating: 4.5, translations: { en: 'Park', 'zh-HK': '公園' } }
const popular = { views: [], reviews: [facility], likes: [] }

test('popular headings show only the last administrative unit, preserving single and multi-word names', () => {
  for (const name of ['노원구', '세종시', '제주시', '시흥시', '울릉군', '処仁区', 'Nowon-gu']) assert.equal(districtLabel(name), name)
  assert.equal(districtLabel('수원시 장안구'), '장안구')
  assert.equal(districtLabel('창원시 마산합포구'), '마산합포구')
  assert.equal(districtLabel('Masan Happo-gu, Changwon-si'), 'Masan Happo-gu')
  assert.equal(districtLabel('水原市長安区'), '長安区')
  assert.equal(districtLabel('水原市長安區'), '長安區')
})
const privateFields = { userId: 123, totalXp: 240, email: 'name@example.org', displayName: '비공개' }

test('the anonymous preview normalizes old ties and strips all nickname hints and private fields', () => {
  const items = top.map(row => ({ ...row, ...privateFields }))
  const expected = top.map((row, i) => ({ ...row, rank: i + 1, nickname: '사용자' }))
  const preview = decodeRanking({ ...privateFields, items }, false)
  assert.deepEqual(preview, { items: expected, me: null })
  assert.deepEqual(decodeRanking(preview, false), preview)
  assert.throws(() => decodeRanking({ items: [leader, { ...leader, rank: 3 }] }, false))
  assert.throws(() => decodeRanking({ items: [leader, { ...leader, rank: 2 }, leader] }, false))
  assert.deepEqual(decodeRanking({ items: [] }, false), { items: [], me: null })
})

test('anonymous rows cannot claim identity and a signed-in response cannot claim multiple owners', () => {
  for (const data of [{ items: [{ ...leader, isMe: true }] }, { items: top, me: mine },
    { items: [...top, mine] }, { items: null }, null]) assert.throws(() => decodeRanking(data, false))
  const first = { ...leader, nickname: '토몽', isMe: true }
  const other = { ...first, rank: 2, isMe: false }
  const items = [first, other]
  assert.deepEqual(decodeRanking({ items }, true, '1-10'), { items, me: null })
  assert.throws(() => decodeRanking({ items }, false, '1-10'))
  assert.throws(() => decodeRanking({ items: [first, { ...other, isMe: true }] }, true, '1-10'))
  assert.throws(() => decodeRanking({ items, me: { ...first, rank: 11 } }, true, '1-10'))
})

test('the temporary ranking accepts only masked labels and safe rank and level values', () => {
  for (const nickname of ['사용자', 'A**', 'あ**', 'カ**', '林**'])
    assert.equal(decodeRanking({ items: [{ ...leader, nickname }] }, false).items[0].nickname, '사용자')
  for (const nickname of ['김민수', 'name@example.org', '토몽**', '7**', '토**\n', '토**\u202e', null])
    assert.throws(() => decodeRanking({ items: [{ ...leader, nickname }] }, false))
  for (const fields of [{ rank: 0 }, { rank: 1.2 }, { level: '5' }, { level: -1 }, { rank: 2 ** 53 },
    { isMe: 0 }, { isMe: undefined }])
    assert.throws(() => decodeRanking({ items: [{ ...leader, ...fields }] }, true))
})

test('public nicknames are only accepted from a range-scoped official response', () => {
  assert.deepEqual(rankRanges, ['1-10', '11-50', '51-100'])
  for (const range of rankRanges) {
    const [first, last] = range.split('-').map(Number)
    const items = Array.from({ length: last - first + 1 }, (_, i) => ({
      ...leader, rank: first + i, nickname: '초록 휴지_42',
    }))
    const me = { ...mine, rank: 114, nickname: '토몽' }
    assert.deepEqual(decodeRanking({ items, me }, true, range), { items, me })
    assert.throws(() => decodeRanking({ items }, false))
    assert.throws(() => decodeRanking({ items, me }, false, range))
    assert.throws(() => decodeRanking({ items: [...items].reverse() }, false, range))
    assert.throws(() => decodeRanking({ items: [{ ...items[0], rank: last + 1 }] }, false, range))
    assert.throws(() => decodeRanking({ items: [items[0], items[0]] }, false, range))
    assert.throws(() => decodeRanking({ items: [items[0], items[2]] }, false, range))
    assert.throws(() => decodeRanking({ items: [...items, { ...me, rank: last + 1, isMe: false }] }, false, range))
    assert.throws(() => decodeRanking({ items, me: { ...me, rank: last } }, true, range))
    assert.deepEqual(decodeRanking({ items: [], me }, true, range), { items: [], me })
  }
  for (const nickname of ['a@example.org', '토몽01012345678', '123456', '가', '닉'.repeat(31), '토**', '가상\u202E회원']) {
    assert.throws(() => decodeRanking({ items: [{ ...leader, nickname }] }, false, '1-10'))
  }
})

test('each popular list accepts up to ten public facilities and only supported translations', () => {
  assert.deepEqual(popularMetrics, ['views', 'reviews', 'likes'])
  const translations = { ...facility.translations, phone: 'private', ja: { name: 'private' }, 'zh-CN': 'a'.repeat(501) }
  assert.deepEqual(decodePopular({ ...popular, reviews: [{ ...facility, ...privateFields, translations }], ...privateFields }), popular)
  for (const key of popularMetrics) {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, count: 10 - i, name: '역' }))
    const rows = decodePopular({ ...popular, [key]: items })[key]
    assert.equal(rows.length, 10)
    assert.deepEqual(rows[0].translations, {})
    assert.equal(rows[0].rating, undefined)
    for (const invalid of [undefined, {}, [...items, facility]])
      assert.throws(() => decodePopular({ ...popular, [key]: invalid }))
  }
  for (const fields of [{ id: 0 }, { id: 2 ** 53 }, { name: '  ' }, { name: 'x'.repeat(501) },
    { count: -1 }, { count: 0.5 }, { rating: 5.1 }, { rating: NaN }, { translations: [] }])
    assert.throws(() => decodePopular({ ...popular, reviews: [{ ...facility, ...fields }] }))
})

const preview = 'https://preview.geupddong.com'
const api = 'https://api.example.test'
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && !id.endsWith('.ts')) return next(id + '.ts', context)
    return next(id, context)
  },
})
process.env.NEXT_PUBLIC_API_BASE_URL = api
const { loadPopular, loadRanking } = await import('../src/api/homeRankings.ts')
hooks.deregister()

test('preview uses the official rankings for all ranges, without storing rows or sharing personal requests', async t => {
  globalThis.location = { origin: preview }
  const writes = []
  globalThis.sessionStorage = globalThis.localStorage = { setItem: key => writes.push(key) }
  t.after(() => { delete globalThis.location; delete globalThis.sessionStorage; delete globalThis.localStorage })
  const signal = new AbortController().signal
  for (const range of rankRanges) for (const signedIn of [false, true]) {
    const first = Number(range.split('-')[0])
    const items = [{ ...leader, nickname: '토몽', rank: first }]
    const me = signedIn ? { ...mine, rank: 107, nickname: '초록 휴지' } : null
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ items, me }))
    assert.deepEqual((await loadRanking(signedIn, range, signal)).value, { items, me })
    assert.equal(fetch.mock.callCount(), 1)
    const [target, init] = fetch.mock.calls[0].arguments
    assert.equal(target, api + '/api/v1/growth/ranking' + (range === '1-10' ? '' : '?range=' + range))
    assert.equal(init.credentials, signedIn ? 'include' : 'omit')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.signal, signal)
    fetch.mock.restore()
  }
  assert.deepEqual(writes, [])
})

test('preview popular districts still read the short-lived public relay', async t => {
  globalThis.location = { origin: preview }
  t.after(() => { delete globalThis.location })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(popular, { headers: { 'X-Home-Preview-TTL': '5000' } }))
  const now = Date.now()
  const { value, expiresAt } = await loadPopular('11350', new AbortController().signal)
  assert.deepEqual(value, popular)
  assert.ok(expiresAt >= now + 5000 && expiresAt <= Date.now() + 5000)
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/home-preview?sigunguCode=11350')
})

const connection = { origin: 'https://test-home-only.trycloudflare.com', token: 'a'.repeat(64) }
const url = (query, host = preview) => host + '/api/home-preview?' + query
const request = (query = 'ranking=1', options) => new Request(url(query), options)

function configure(t) {
  const live = { ...connection, expiresAt: new Date(Date.now() + 60_000).toISOString() }
  const values = { SITE_INDEXABLE: 'false', HOME_PREVIEW_CONNECTION: JSON.stringify(live),
    MAP_PREVIEW_CONNECTION: JSON.stringify({ ...live, token: 'b'.repeat(64) }) }
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key]
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before })
    process.env[key] = value
  }
  return live
}

test('home preview requires its own short-lived connection and the exact non-indexed preview origin', async t => {
  const live = configure(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }))
  for (const host of ['https://geupddong.com', preview + '.example.org', 'http://preview.geupddong.com'])
    assert.equal((await GET(new Request(url('ranking=1', host)))).status, 404)
  process.env.SITE_INDEXABLE = 'true'
  assert.equal((await GET(request())).status, 404)
  process.env.SITE_INDEXABLE = 'false'
  for (const value of ['', '{', JSON.stringify({ ...live, token: 'bad' }),
    JSON.stringify({ ...live, origin: connection.origin + '.example.org' }),
    JSON.stringify({ ...live, expiresAt: new Date(Date.now() - 1).toISOString() }),
    JSON.stringify({ ...live, expiresAt: new Date(Date.now() + 7_300_000).toISOString() })]) {
    process.env.HOME_PREVIEW_CONNECTION = value
    assert.equal((await GET(request())).status, 404)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('preview permits only a single exact public ranking or five-digit district query', async t => {
  configure(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(popular))
  for (const headers of [{ Origin: 'null' }, { Origin: 'https://geupddong.com' },
    { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }])
    assert.equal((await GET(request('ranking=1', { headers }))).status, 403)
  assert.equal((await GET(request('ranking=1', { method: 'POST' }))).status, 405)
  for (const query of ['', 'ranking=0', 'ranking=1&ranking=1', 'ranking=1&userId=1', 'ranking=1&sigunguCode=11110',
    'sigunguCode=', 'sigunguCode=1111', 'sigunguCode=111100', 'sigunguCode=11a10', 'sigunguCode=11110%0A',
    'sigunguCode=11110&sigunguCode=11111', 'sigunguCode=11110&latitude=37', 'sigunguCode=11110&token=private'])
    assert.equal((await GET(request(query))).status, 400)
  assert.equal(fetch.mock.callCount(), 0)
})

test('both connectors omit user credentials and return only anonymous, non-cacheable data', async t => {
  configure(t)
  for (const [query, path, data, expected] of [
    ['ranking=1', '/api/v1/growth/ranking', { items: [{ ...leader, ...privateFields }] }, { items: [{ ...leader, nickname: '사용자' }], me: null }],
    ['sigunguCode=11110', '/api/v1/toilets/popular?sigunguCode=11110', { ...popular, ...privateFields }, popular],
  ]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(data, {
      headers: { 'Set-Cookie': 'session=private', 'X-Home-Preview-Key': connection.token },
    }))
    const response = await GET(request(query, { headers: {
      Cookie: 'session=member', Authorization: 'Bearer private', Origin: preview, 'Sec-Fetch-Site': 'same-origin',
      'X-Home-Preview-Key': 'untrusted', 'X-Forwarded-For': 'private',
    } }))
    assert.equal(fetch.mock.callCount(), 1)
    const [target, options] = fetch.mock.calls[0].arguments
    assert.equal(target, connection.origin + path)
    assert.equal(options.method, 'GET')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.body, undefined)
    assert.deepEqual(options.headers, { 'X-Home-Preview-Key': connection.token })
    assert.ok(options.signal instanceof AbortSignal)
    assert.equal(response.status, 200)
    const ttl = Number(response.headers.get('X-Home-Preview-TTL'))
    assert.match(response.headers.get('Server-Timing'), /^home-relay;dur=\d+$/)
    assert.equal(response.headers.get('X-Frame-Options'), 'DENY')
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.ok(ttl > 0 && ttl <= 60_000)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow')
    assert.equal(response.headers.has('Set-Cookie'), false)
    assert.equal(response.headers.has('X-Home-Preview-Key'), false)
    assert.deepEqual(await response.json(), expected)
    fetch.mock.restore()
  }
})

test('malformed, personalized and failed upstream responses are opaque and never retried', async t => {
  configure(t)
  const failures = [
    ['ranking=1', () => Response.json({ items: [mine] })],
    ['ranking=1', () => Response.json({ items: top, me: mine })],
    ['ranking=1', () => Response.json({ items: [{ ...leader, nickname: 'private' }] })],
    ['ranking=1', () => new Response(connection.token)],
    ['ranking=1', () => Response.redirect('https://example.org/private')],
    ['ranking=1', () => new Response('private', { status: 404 })],
    ['ranking=1', () => { throw new DOMException('private', 'TimeoutError') }],
    ['sigunguCode=11110', () => Response.json({ ...popular, reviews: [{ ...facility, rating: -1 }] })],
  ]
  for (const [query, respond] of failures) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => respond())
    const response = await GET(request(query))
    assert.equal(fetch.mock.callCount(), 1)
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(response.headers.has('Location'), false)
    assert.deepEqual(await response.json(), { error: 'Unavailable' })
    fetch.mock.restore()
  }
})
