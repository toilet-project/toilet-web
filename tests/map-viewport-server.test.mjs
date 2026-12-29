import assert from 'node:assert/strict'
import test from 'node:test'
import { POST } from '../src/app/api/map-viewport/route.ts'
import { mapViewportResponse } from '../src/server/mapViewportHandler.ts'
import { cellBounds, cellKey } from '../src/lib/mapCells.ts'
import { MAP_LIST_PAGE_SIZE } from '../src/lib/mapViewport.ts'
import { initialPageHint, SEOUL_STATION } from '../src/lib/mapListOrder.ts'
import { mapCellObjectKey } from '../src/server/mapCellCache.ts'
import { mapSourceCellBucket } from '../src/server/mapSourceCells.ts'
import { parseMapViewportInput, readMapViewport } from '../src/server/mapViewport.ts'

const query = { southLat: 37.51, northLat: 37.59, westLng: 127.01, eastLng: 127.09, zoom: 6, includeList: true }
const marker = (id, latitude = 37.52, longitude = 127.02, filterFlags = 7) => ({
  id, latitude, longitude, filterSchema: 3, filterFlags, name: `public-${id}`, toiletType: 'public',
  displayGroupId: 4, displayGroupName: 'group', translations: { en: { name: `English-${id}`, roadAddress: 'private' } },
  phoneNumber: 'private', openingHours: 'private',
})
const point = ({ id, latitude, longitude }) => [id, latitude, longitude]
const ids = markers => markers.map(marker => marker.id)
const read = (bucket, changes) => readMapViewport(bucket, parseMapViewportInput({ ...query, ...changes }))

async function publicBucket(markers) {
  const objects = new Map()
  const bucket = {
    reads: [],
    async get(key) {
      this.reads.push(key)
      const body = objects.get(key)
      return body ? { etag: 'fixture', json: async () => JSON.parse(body) } : null
    },
    async put(key, value) { objects.set(key, value); return { etag: 'fixture' } },
  }
  const source = mapSourceCellBucket(bucket)
  for (const cell of parseMapViewportInput(query).cells) {
    const { south, north, west, east } = cellBounds(cell)
    const data = markers.filter(({ latitude, longitude }) =>
      latitude >= south && latitude <= north && longitude >= west && longitude <= east)
    await source.put(mapCellObjectKey(cell), JSON.stringify({ schema: 1, revision: 1, globalRevision: 0,
      cell: cellKey(cell), state: 'data', storedAt: Date.now(), data }))
  }
  bucket.put = async () => { throw new Error('Unexpected write of viewport data') }
  return bucket
}

test('direct viewport uses only Worker bindings and keeps Next security and privacy headers', async t => {
  const { default: config } = await import('../next.config.ts')
  const { headers } = (await config.headers()).find(rule => rule.source === '/:path*')
  const bindings = { SITE_INDEXABLE: 'true', MAP_FILTERS_ENABLED: 'true', CACHE_RUNTIME: 'workers',
    MAP_CELL_POINTS_ENABLED: 'true', TOILET_API_ORIGIN: 'https://origin.example' }
  const calls = []
  const bucket = await publicBucket([marker(1), marker(2)])
  const send = async (env, body = { ...query, includeList: false }, extra = {}) => {
    const response = await mapViewportResponse(new Request('https://preview.geupddong.com/api/map-viewport', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body),
    }), env, () => ({ bucket }))
    for (const { key, value } of headers) assert.equal(response.headers.get(key), value)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow')
    return response
  }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([new URL(url).origin, new URL(url).pathname, new Headers(options.headers).has('X-Map-Preview-Key')])
    return Response.json([[1, 37.52, 127.02, 7]], { headers: { 'X-Map-Filter-Schema': '3', 'X-Map-Point-Count': '1' } })
  })
  assert.equal((await send({})).status, 404)
  assert.equal((await send(bindings, query, { Origin: 'https://other.example' })).status, 403)
  assert.equal((await send(bindings, { ...query, groups: [] })).status, 400)
  assert.equal(bucket.reads.length, 0)
  const live = await send(bindings)
  assert.equal(live.status, 200)
  assert.equal(live.headers.has('Server-Timing'), false)
  assert.deepEqual(await live.json(), { points: [point(marker(1))], toilets: [] })
  const preview = await send({ ...bindings, SITE_INDEXABLE: 'false' }, { ...query, includeList: false, likedIds: [2] })
  assert.equal(preview.status, 200)
  assert.equal(preview.headers.has('Server-Timing'), true)
  assert.deepEqual(await preview.json(), { points: [point(marker(2))], toilets: [] })
  assert.deepEqual(calls, [['https://origin.example', '/api/v1/toilets/map-cell-points', false]])
})

test('bounded viewports and group tuples reject malformed, duplicate and out-of-view input', () => {
  const valid = point(marker(1))
  assert.equal(MAP_LIST_PAGE_SIZE, 20)
  for (let zoom = 1; zoom <= 9; zoom++) assert.ok(parseMapViewportInput({ ...query, zoom }))
  const large = { ...query, northLat: 37.69, eastLng: 127.19 }
  assert.equal(parseMapViewportInput(large).cells.length, 16)
  assert.equal(parseMapViewportInput({ ...large, eastLng: 127.21, groups: [valid] }), null)
  for (const change of [{ zoom: 0 }, { zoom: 10 }, { zoom: 2.5 }, { likedIds: ['1'] }, { filterFlags: 128 },
    { accountId: 1 }, { northLat: 37 }, { southLat: 31 }, { includeList: 'true' }])
    assert.equal(parseMapViewportInput({ ...query, ...change }), null)
  for (const groups of [null, [], [1], [null], [[1, 37.52]], [[1, 37.52, 127.02, 2]], [[0, 37.52, 127.02]],
    [[1.5, 37.52, 127.02]], [[1, '37.52', 127.02]], [[1, NaN, 127.02]], [[1, 37.52, 127.091]],
    [valid, point(marker(2))], [valid, point(marker(1, 37.56))],
    Array.from({ length: 21 }, (_, i) => point(marker(i + 1, 37.52 + i / 1000)))])
    assert.equal(parseMapViewportInput({ ...query, groups }), null)
})

test('the station hint includes every member of the nearest 20 groups and rejects custom references', async () => {
  const firstPage = 'seoul-station'
  for (const change of [{ firstPage: [37, 127] }, { firstPage: 'gps' }, { includeList: false },
    { likedIds: [] }, { groups: [point(marker(1))] }])
    assert.equal(parseMapViewportInput({ ...query, firstPage, ...change }), null)
  const places = Array.from({ length: 25 }, (_, i) => marker(i + 1, 37.52 + i / 1000))
  const bucket = await publicBucket([...places, marker(26, places[24].latitude), marker(27)])
  const basic = await read(bucket, {})
  const inline = await read(bucket, { firstPage })
  assert.deepEqual(inline.response.points, basic.response.points)
  assert.deepEqual(basic.response.toilets, [])
  assert.deepEqual(ids(inline.response.toilets), [...ids(places.slice(5)), 26])
  assert.equal(inline.originReads, 0)
})

test('a centered first list uses only existing bounds, preserves all points and excludes personal reads', async () => {
  const firstPage = initialPageHint({ latitude: 37.55, longitude: 127.05 }, query)
  assert.equal(firstPage, 'viewport-center')
  assert.equal(initialPageHint(SEOUL_STATION, query), 'seoul-station')
  assert.equal(initialPageHint({ latitude: 37.58, longitude: 127.05 }, query), undefined)
  for (const change of [{ includeList: false }, { likedIds: [1] }, { groups: [point(marker(1))] }])
    assert.equal(parseMapViewportInput({ ...query, firstPage, ...change }), null)
  const near = Array.from({ length: 20 }, (_, i) => marker(i + 2, 37.55 + i / 10000, 127.05))
  const bucket = await publicBucket([marker(1), ...near, marker(22, 37.55, 127.05)])
  const { response } = await read(bucket, { firstPage })
  assert.equal(response.points.length, 22)
  assert.deepEqual(ids(response.toilets), [...ids(near), 22])
})

test('warm viewport sanitizes only selected summaries and never returns raw cached fields', async () => {
  const places = Array.from({ length: 25 }, (_, i) => marker(i + 1, 37.52 + i / 1000))
  const bucket = await publicBucket(places)
  const get = bucket.get.bind(bucket)
  const translated = new Set()
  bucket.get = async key => {
    const file = await get(key)
    if (!file) return null
    const record = await file.json()
    for (const item of record.data) {
      const names = item.translations
      Object.defineProperty(item, 'translations', { get() { translated.add(item.id); return names } })
      item.displayGroupTranslations = { en: ' Station ', invalid: 'private', fr: { name: 'private' } }
      item.toJSON = () => assert.fail('raw cache object escaped the whitelist')
    }
    return { etag: file.etag, json: async () => record }
  }
  const basic = await read(bucket)
  assert.deepEqual(basic.response.toilets, [])
  assert.equal(translated.size, 0)
  const { response } = await read(bucket, { firstPage: 'seoul-station' })
  assert.deepEqual(response.points, places.map(point))
  assert.deepEqual(ids(response.toilets), ids(places.slice(5)))
  assert.deepEqual([...translated], ids(places.slice(5)))
  assert.deepEqual(response.toilets[0].translations.en, { name: 'English-6', roadAddress: null, jibunAddress: null })
  assert.deepEqual(response.toilets[0].displayGroupTranslations, { en: 'Station' })
  assert.doesNotMatch(JSON.stringify(response), /private|phoneNumber|openingHours/)
})

test('a point inside the viewport but outside its own cached cell is rejected even without a list', async () => {
  const bucket = await publicBucket([marker(1)])
  const get = bucket.get.bind(bucket)
  bucket.get = async key => {
    const file = await get(key)
    if (!file) return null
    const record = await file.json()
    for (const item of record.data) item.latitude = 37.58
    return { etag: file.etag, json: async () => record }
  }
  await assert.rejects(read(bucket, { includeList: false }), /Invalid map cell marker/)
})

test('coordinate-only source omits summaries even when a small first page was requested', async () => {
  const input = parseMapViewportInput({ ...query, firstPage: 'viewport-center', filterFlags: 3 })
  const bucket = {
    get: async () => null,
    put: async () => assert.fail('point-only responses cannot replace full source records'),
  }
  const options = {
    pointsOnly: true,
    fetchBatch: async (cells, pointsOnly) => {
      assert.equal(pointsOnly, true)
      assert.deepEqual(cells, input.cells)
      return cells.map((_, index) => index ? [] : [marker(2), marker(1), marker(3, 37.52, 127.02, 1)]
        .map(item => ({ ...item, name: '' })))
    },
  }
  const { source, response } = await readMapViewport(bucket, input, async () => assert.fail('unexpected cell read'), options)
  assert.equal(source, 'points')
  assert.deepEqual(response, { points: [point(marker(1)), point(marker(2))], toilets: [] })
})

test('points contain every matching facility once, including coincident markers and inclusive boundaries', async () => {
  const bucket = await publicBucket([marker(6, 37.50001), marker(5, 37.59, 127.09), marker(4, 37.55, 127.05),
    marker(3, 37.51, 127.01), marker(2), marker(1), marker(7, 37.52, 127.02, 1), marker(8, 37.52, 127.091)])
  const { response, source, originReads } = await read(bucket, { includeList: false, filterFlags: 3 })
  assert.equal(source, 'hit')
  assert.equal(originReads, 0)
  assert.deepEqual(response, { points: [[1, 37.52, 127.02], [2, 37.52, 127.02], [3, 37.51, 127.01],
    [4, 37.55, 127.05], [5, 37.59, 127.09]], toilets: [] })
  const liked = await read(bucket, { likedIds: [5, 2, 2, 7], filterFlags: 3 })
  assert.deepEqual(liked.response.points, [point(marker(2)), point(marker(5, 37.59, 127.09))])
  assert.deepEqual(ids(liked.response.toilets), [2, 5])
  assert.equal(liked.response.toilets[0].translations.en.name, 'English-2')
  assert.doesNotMatch(JSON.stringify(liked.response), /private|phoneNumber|openingHours/)
  assert.deepEqual(ids((await read(bucket, { likedIds: [1] })).response.toilets), [1])
  assert.ok(bucket.reads.every(key => key.startsWith('map-source-cells/v1/')))
  bucket.reads.length = 0
  assert.deepEqual((await read(bucket, { likedIds: [] })).response, { points: [], toilets: [] })
  assert.equal(bucket.reads.length, 0)
})

test('20 groups include every member while a 21st defers all summaries and preserves the point total', async () => {
  const places = Array.from({ length: 21 }, (_, i) => marker(i + 1, 37.52 + i / 1000, 127.02, i < 20 ? 3 : 1))
  const bucket = await publicBucket([marker(22), ...places].reverse())
  const small = (await read(bucket, { filterFlags: 3 })).response
  assert.equal(small.points.length, 21)
  assert.deepEqual(ids(small.toilets), [...ids(places.slice(0, 20)), 22])
  const all = (await read(bucket)).response
  assert.equal(all.points.length, 22)
  assert.deepEqual(all.toilets, [])
  const first = (await read(bucket, { groups: places.slice(0, 20).map(point).reverse() })).response
  assert.deepEqual(first.points, [])
  assert.deepEqual(ids(first.toilets), ids(small.toilets))
  assert.deepEqual(ids((await read(bucket, { groups: [point(places[20])] })).response.toilets), [21])
})

test('group reads use covering cells only and match the current lowest filtered ID at the exact coordinate', async () => {
  const bucket = await publicBucket([marker(2), marker(1), marker(3, 37.52, 127.02, 1), marker(4, 37.521),
    marker(5, 37.55, 127.05), marker(6, 37.55, 127.05)])
  const single = (await read(bucket, { includeList: false, groups: [point(marker(1))], filterFlags: 3 })).response
  assert.deepEqual(single.points, [])
  assert.deepEqual(ids(single.toilets), [1, 2])
  assert.equal(bucket.reads.filter(key => key.includes('/cells/')).length, 1)
  assert.deepEqual((await read(bucket, { groups: [point(marker(2))] })).response.toilets, [])
  assert.deepEqual(ids((await read(bucket, { groups: [point(marker(2))], likedIds: [2, 3] })).response.toilets), [2, 3])
  assert.deepEqual((await read(bucket, { groups: [point(marker(1, 37.521))] })).response.toilets, [])
  bucket.reads.length = 0
  const partial = await read(bucket, { groups: [point(marker(999)), point(marker(5, 37.55, 127.05))] })
  assert.deepEqual(ids(partial.response.toilets), [5, 6])
  assert.equal(bucket.reads.filter(key => key.includes('/cells/')).length, 4)
})

test('POST enforces private responses, activation, origin, body limits and safe errors', async t => {
  const symbol = Symbol.for('__cloudflare-context__')
  const previous = globalThis[symbol]
  const { MAP_FILTERS_ENABLED, CACHE_RUNTIME, SITE_INDEXABLE } = process.env
  t.after(() => {
    if (previous === undefined) delete globalThis[symbol]; else globalThis[symbol] = previous
    for (const [key, value] of Object.entries({ MAP_FILTERS_ENABLED, CACHE_RUNTIME, SITE_INDEXABLE })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
  })
  const send = async (status, body = JSON.stringify(query), headers = {}) => {
    const response = await POST(new Request('https://preview.geupddong.com/api/map-viewport', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body,
    }))
    assert.equal(response.status, status)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow')
    if (status === 200 && process.env.SITE_INDEXABLE === 'false') {
      assert.match(response.headers.get('Server-Timing'), /^viewport;dur=\d+, read-max;dur=\d+, write-max;dur=\d+, origin-max;dur=\d+$/)
      assert.equal(response.headers.get('X-Map-Storage-Reads'), '5')
      assert.equal(response.headers.get('X-Map-Storage-Writes'), '0')
    } else {
      assert.equal(response.headers.has('Server-Timing'), false)
      assert.equal(response.headers.has('X-Map-Storage-Reads'), false)
      assert.equal(response.headers.has('X-Map-Storage-Writes'), false)
    }
    return response.json()
  }
  process.env.MAP_FILTERS_ENABLED = 'false'
  await send(404)
  process.env.MAP_FILTERS_ENABLED = 'true'
  process.env.CACHE_RUNTIME = 'none'
  for (const header of [{ Origin: 'https://example.org' }, { 'Sec-Fetch-Site': 'cross-site' }])
    await send(403, undefined, header)
  for (const header of [{ 'Content-Type': 'application/jsonp' }, { 'Content-Length': '-1' }, { 'Content-Length': '100001' }])
    await send(400, undefined, header)
  await send(400, '   ')
  await send(400, JSON.stringify({ ...query, groups: [] }))
  await send(400, JSON.stringify(query) + ' '.repeat(100_000), { 'Content-Length': '1' })
  await send(503)
  process.env.CACHE_RUNTIME = 'workers'
  const bucket = await publicBucket([marker(1), marker(2)])
  globalThis[symbol] = { env: { PUBLIC_TOILET_DATA_CACHE_R2: bucket } }
  const body = JSON.stringify({ ...query, includeList: false, likedIds: [2, 987654] })
  process.env.SITE_INDEXABLE = 'true'
  await send(200, body)
  process.env.SITE_INDEXABLE = 'false'
  assert.deepEqual(await send(200, body, { Origin: 'https://preview.geupddong.com', Cookie: 'session=ignored' }),
    { points: [point(marker(2))], toilets: [] })
  const logs = []
  t.mock.method(console, 'error', (...args) => logs.push(args))
  bucket.get = async () => { throw new Error(body) }
  const error = await send(503, body)
  assert.doesNotMatch(JSON.stringify({ logs, error }), /987654|37\.51|127\.01|likedIds/)
})
