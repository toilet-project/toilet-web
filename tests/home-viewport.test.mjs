import assert from 'node:assert/strict'
import test from 'node:test'
import { findNearestToilets } from '../src/lib/homeNearest.ts'
import { mapViewportResponse } from '../src/server/mapViewportHandler.ts'

const preview = 'https://preview.geupddong.com'
const origin = 'https://origin.example'
const env = { CACHE_RUNTIME: 'workers', MAP_FILTERS_ENABLED: 'true', SITE_INDEXABLE: 'false',
  MAP_PREVIEW_RECTANGLE_ENABLED: 'true', TOILET_API_ORIGIN: origin }
const map = { southLat: 37.53, northLat: 37.57, westLng: 127.03, eastLng: 127.07, zoom: 6, includeList: false }
const home = { ...map, firstPage: 'nearby' }
const marker = (id, latitude = 37.55, longitude = 127.05) => ({
  id, latitude, longitude, name: '공원 ' + id, filterSchema: 3, filterFlags: 1,
  memberId: 999, address: 'private', translations: { en: { name: 'Park ' + id, roadAddress: 'private' } },
})
const markers = (toilets, total = toilets.length) => Response.json({ toilets,
  meta: { display_type: 'MARKER', map_level: 8, total_count: total, result_count: toilets.length } })

// Exercise the Worker handler and the real split, validation and cache paths.
// Only the origin, R2 and the Cloudflare Cache API are in memory.
function fixture(t, respond) {
  const store = new Map(), edge = new Map(), jobs = [], calls = [], opened = []
  let sequence = 0
  const bucket = {
    async get(key) { return store.get(key) ?? null },
    async put(key, data, { onlyIf }) {
      const current = store.get(key)
      if (onlyIf.etagDoesNotMatch === '*' ? current : current?.etag !== onlyIf.etagMatches) return null
      const etag = String(++sequence)
      store.set(key, { etag, json: async () => JSON.parse(data) })
      return { etag }
    },
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'caches', previous)
    else delete globalThis.caches
  })
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: {
    async open(name) {
      opened.push(name)
      return {
        async match(key) { return edge.get(key)?.clone() },
        async put(key, value) { edge.set(key, value.clone()) },
      }
    },
  } })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/map-viewport') {
      const { points, toilets, headers } = await send(JSON.parse(options.body))
      return Response.json({ points, toilets }, { headers })
    }
    const target = new URL(url)
    calls.push({ target, options })
    return respond(target, options)
  })
  async function send(body, settings = {}, site = preview, status = 200) {
    const request = new Request(site + '/api/map-viewport', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site,
        Cookie: 'session=private', Authorization: 'Bearer private' }, body: JSON.stringify(body),
    })
    const response = await mapViewportResponse(request, { ...env, ...settings }, () => ({
      bucket, waitUntil: job => jobs.push(job),
    }))
    assert.equal(response.status, status)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    const data = await response.json()
    assert.doesNotMatch(JSON.stringify(data), /memberId|private/)
    await Promise.all(jobs.splice(0))
    return { ...data, headers: response.headers }
  }
  return { send, calls, opened, edge, store }
}

test('preview caches named home rectangles separately from anonymous coordinates, clips each hit and strips private data', async t => {
  // ID 1 lies on four shared borders, ID 3 is outside the first viewport.
  const rows = [marker(1), marker(2, 37.54, 127.06), marker(3, 37.58, 127.04)]
  const { send, calls, edge, store, opened } = fixture(t, () => markers(rows))
  const initial = await send(home)
  const plain = await send(map)
  for (const [response, mode] of [[initial, 'nearby'], [plain, 'rectangle']]) {
    assert.equal(response.headers.get('X-Map-Batch'), mode)
    assert.equal(response.headers.get('X-Map-Point-Cache'), 'fill')
    assert.equal(response.headers.get('X-Map-Origin-Reads'), '1')
    assert.deepEqual(response.points, [[1, 37.55, 127.05], [2, 37.54, 127.06]])
  }
  assert.deepEqual(initial.toilets.map(item => item.translations.en.name), ['Park 1', 'Park 2'])
  assert.deepEqual(plain.toilets, [])
  assert.equal(store.size, 0)
  assert.equal(edge.size, 2)
  const suffix = '/v1/initial/2540-750-2541-751'
  const named = edge.get(preview + '/__internal/home-markers' + suffix)
  const tuples = edge.get(preview + '/__internal/map-points' + suffix)
  const { points } = await named.clone().json()
  assert.deepEqual(points.map(row => row.id).sort(), [1, 2, 3])
  assert.doesNotMatch(JSON.stringify(points), /memberId|private/)
  assert.deepEqual((await tuples.clone().json()).points.sort(([a], [b]) => a - b),
    rows.map(({ id, latitude, longitude, filterFlags }) => [id, latitude, longitude, filterFlags]))

  const shifted = { southLat: 37.545672, northLat: 37.585672 }
  const warmPlain = await send({ ...map, ...shifted })
  const warmHome = await send({ ...home, ...shifted })
  for (const result of [warmHome, warmPlain]) {
    assert.equal(result.headers.get('X-Map-Point-Cache'), 'hit')
    assert.equal(result.headers.get('X-Map-Origin-Reads'), '0')
    assert.ok(Number(result.headers.get('X-Map-Point-Ttl-Ms')) > 0)
    assert.deepEqual(result.points.map(([id]) => id), [1, 3])
  }
  assert.deepEqual(warmHome.toilets.map(row => row.name), ['공원 1', '공원 3'])
  assert.deepEqual(warmPlain.toilets, [])
  assert.equal(calls.length, 2)
  assert.deepEqual(opened, Array(4).fill('public-map-points-v1'))
  for (const { target, options } of calls) {
    assert.equal(target.origin + target.pathname, origin + '/api/v1/toilets')
    assert.deepEqual(Object.fromEntries(target.searchParams), {
      southLat: '37.5', northLat: '37.6', westLng: '127', eastLng: '127.1', zoom: '8', includeList: 'false',
    })
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.cache, 'no-store')
    assert.deepEqual([...new Headers(options.headers)], [])
    assert.equal(options.body, undefined)
  }
})

test('only home includes 32 name groups for the rounded centre, preserving shared members and other points', async t => {
  // Reverse ID order relative to distance. ID 14 ranks 23rd at the rounded centre.
  const rows = Array.from({ length: 36 }, (_, i) => marker(i + 1, 37.55 + (36 - i) / 5000))
  rows.push(marker(37, rows[13].latitude))
  const { send, calls } = fixture(t, () => markers(rows))
  for (const state of ['fill', 'hit']) {
    const result = await send(home)
    assert.equal(result.headers.get('X-Map-Point-Cache'), state)
    assert.deepEqual(result.points.map(([id]) => id), rows.map(row => row.id))
    assert.equal(new Set(result.toilets.map(row => row.latitude)).size, 32)
    assert.deepEqual(result.toilets.map(row => row.id), rows.slice(4).map(row => row.id))
  }
  // The device is near group 23, well away from the rounded centre. No
  // follow-up names request should be necessary to show its actual top three.
  const position = { latitude: rows[13].latitude + 0.00001, longitude: 127.05 }
  const results = await findNearestToilets(position, 'ko', new AbortController().signal)
  assert.deepEqual(results.map(item => item.id), [14, 13, 15])
  assert.equal(globalThis.fetch.mock.callCount(), 2) // one origin fill and one browser POST
  assert.equal(calls.length, 1)
})

test('an incomplete rectangle falls back to full public cells without caching or returning the partial data', async t => {
  const { send, calls, edge } = fixture(t, url => url.pathname === '/api/v1/toilets'
    ? markers([marker(99)], 2) : markers([marker(1)]))
  const result = await send(home)
  assert.equal(result.headers.get('X-Map-Batch'), 'fallback')
  assert.equal(result.headers.has('X-Map-Point-Ttl-Ms'), false)
  assert.deepEqual(result.points, [[1, 37.55, 127.05]])
  assert.deepEqual(result.toilets.map(row => row.id), [1])
  assert.equal(edge.size, 0)
  assert.equal(calls.length, 5)
  assert.ok(calls.slice(1).every(({ target }) => target.pathname === '/api/v1/toilets/map-cell'))
})

test('nearby rejects private selections, filters, list mode, groups and custom location fields before any reads', async t => {
  const { send, calls, opened } = fixture(t, assert.fail)
  for (const extra of [{ likedIds: [1] }, { filterFlags: 1 }, { includeList: true }, { groups: [[1, 37.55, 127.05]] },
    { zoom: 7 }, { latitude: 37.550011 }, { firstPage: 'custom' }]) {
    await send({ ...home, ...extra }, {}, preview, 400)
  }
  assert.equal(calls.length, 0)
  assert.equal(opened.length, 0)
})

test('private likes and explicit group lookups never use the named edge cache or forward a selection', async t => {
  const { send, opened, calls, edge } = fixture(t, () => markers([marker(1), marker(2)]))
  await send(home)
  const selected = await send({ ...map, likedIds: [2] })
  assert.deepEqual(selected.points, [[2, 37.55, 127.05]])
  const group = await send({ ...map, groups: [[1, 37.55, 127.05]] })
  assert.deepEqual(group.toilets.map(row => row.id), [1, 2])
  assert.equal(opened.length, 1)
  assert.equal(edge.size, 1)
  assert.equal(calls.length, 5)
  for (const { target, options } of calls.slice(1)) {
    assert.equal(target.pathname, '/api/v1/toilets/map-cell')
    assert.deepEqual([...target.searchParams.keys()].sort(), ['eastLng', 'northLat', 'southLat', 'westLng'])
    assert.deepEqual([...new Headers(options.headers)], [])
    assert.equal(options.body, undefined)
  }
})

test('an enabled compact point API takes priority over a warm preview home rectangle', async t => {
  const { send, calls } = fixture(t, url => url.pathname === '/api/v1/toilets'
    ? markers([marker(1)]) : Response.json([[2, 37.55, 127.05, 1]], {
      headers: { 'X-Map-Filter-Schema': '3', 'X-Map-Point-Count': '1' },
    }))
  await send(home)
  const compact = await send(home, { MAP_CELL_POINTS_ENABLED: 'true' })
  assert.deepEqual(calls.map(({ target }) => target.pathname), ['/api/v1/toilets', '/api/v1/toilets/map-cell-points'])
  assert.equal(compact.headers.get('X-Map-Batch'), 'points')
  assert.deepEqual(compact.points, [[2, 37.55, 127.05]])
  assert.deepEqual(compact.toilets, [])
})

test('a rural expansion wider than four cells stays on the original cell reader', async t => {
  const { send, opened, calls } = fixture(t, () => markers([]))
  const result = await send({ ...home, southLat: 37.48, northLat: 37.62, westLng: 126.98, eastLng: 127.12 })
  assert.equal(result.headers.get('X-Map-Batch'), 'none')
  assert.equal(opened.length, 0)
  assert.equal(calls.length, 16)
  assert.ok(calls.every(({ target }) => target.pathname === '/api/v1/toilets/map-cell'))
})

test('production, other hosts and disabled preview never use the preview rectangle or its cache', async t => {
  const { send, opened, calls } = fixture(t, () => markers([marker(1)]))
  for (const [override, host] of [[{ SITE_INDEXABLE: 'true' }, 'https://geupddong.com'],
    [{ SITE_INDEXABLE: 'true' }, preview], [{}, 'https://geupddong.com'],
    [{ MAP_PREVIEW_RECTANGLE_ENABLED: 'false' }, preview], [{ MAP_PREVIEW_RECTANGLE_ENABLED: undefined }, preview]]) {
    const result = await send(home, override, host)
    assert.deepEqual(result.points, [[1, 37.55, 127.05]])
    assert.equal(result.headers.has('X-Map-Point-Ttl-Ms'), false)
    assert.equal(result.headers.get('X-Map-Batch'), override.SITE_INDEXABLE ? null : 'none')
  }
  assert.equal(opened.length, 0)
  assert.equal(calls.length, 4)
  assert.ok(calls.every(({ target }) => target.pathname === '/api/v1/toilets/map-cell'))
})
