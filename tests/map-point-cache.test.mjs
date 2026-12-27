import assert from 'node:assert/strict'
import test from 'node:test'
import { POST } from '../src/app/api/map-viewport/route.ts'
import { invalidatePointCache, readPublicPoints } from '../src/server/mapPointCache.ts'
import { invalidateMapFilterCaches } from '../src/server/mapFilterCache.ts'
import { parseMapViewportInput, readMapViewport } from '../src/server/mapViewport.ts'

const cells = [{ x: 2540, y: 750 }, { x: 2541, y: 750 }]
const marker = (id, longitude, filterFlags = 0) =>
  ({ id, latitude: 37.525, longitude, filterFlags, filterSchema: 3, name: '' })
const boundary = marker(2, 127.05, 1)
const original = [[marker(1, 127.025), boundary], [boundary, marker(3, 127.075, 3)]]
const updated = [[], [marker(3, 127.075, 3)]]
const unexpected = async () => assert.fail('unexpected origin request')
const urlOf = key => typeof key === 'string' ? key : key.url

function fixture() {
  const versions = new Map(), edge = new Map(), jobs = [], reports = []
  const clock = { time: 1_000_000 }
  const bucket = {
    async get(key) {
      const value = versions.get(key)
      return value === undefined ? null : { json: async () => JSON.parse(value) }
    },
    async put(key, value) {
      versions.set(key, value)
      return { etag: 'saved' }
    },
  }
  const cache = {
    async match(key) { return edge.get(urlOf(key))?.clone() },
    async put(key, value) { edge.set(urlOf(key), value) },
  }
  const options = { cache, scope: 'preview', now: () => clock.time,
    waitUntil: work => jobs.push(work), report: (state, ttl) => reports.push({ state, ttl }) }
  const read = (load = unexpected, range = cells) => readPublicPoints(bucket, range, load, options)
  const drain = () => Promise.all(jobs.splice(0))
  return { bucket, versions, edge, cache, jobs, reports, clock, options, read, drain }
}

test('a cold read returns before waitUntil finishes saving and charges origin time against expiry',
  { timeout: 2000 }, async () => {
    const f = fixture(), release = Promise.withResolvers()
    const put = f.cache.put
    f.cache.put = async (...args) => { await release.promise; return put(...args) }
    const result = await f.read(async () => { f.clock.time += 2250; return original })
    assert.deepEqual(result, { groups: original, originReads: 1 })
    assert.equal(f.edge.size, 0)
    assert.equal(f.jobs.length, 1)
    release.resolve()
    await f.drain()
    const response = [...f.edge.values()][0]
    assert.match(response.headers.get('Cache-Control'), /max-age=12\b/)
    assert.deepEqual(await f.read(), { groups: original, originReads: 0 })
    assert.deepEqual(f.reports.at(-1), { state: 'hit', ttl: 12750 })
  })

test('sharing a public rectangle ignores filters and precise bounds, strips fields and deduplicates boundary IDs', async () => {
  const f = fixture()
  const input = { southLat: 37.51123, northLat: 37.536, westLng: 127.02321, eastLng: 127.0789,
    zoom: 8, includeList: false, filterFlags: 1 }
  let reads = 0
  const view = query => readMapViewport(f.bucket, parseMapViewportInput(query), unexpected, {
    pointsOnly: true, pointCache: f.options, fetchBatch: async (range, pointsOnly) => {
      assert.deepEqual(range, cells)
      assert.equal(pointsOnly, true)
      reads++
      return original.map(group => group.map(row => ({ ...row, name: 'discard', memberId: 9,
        likedIds: [5678], translations: { en: { name: 'discard' } } })))
    },
  })
  const filtered = await view(input)
  await f.drain()
  const unfiltered = await view({ ...input, westLng: 127.005, eastLng: 127.066, filterFlags: 0 })
  assert.equal(reads, 1)
  assert.deepEqual(filtered.response, { points: [[2, 37.525, 127.05], [3, 37.525, 127.075]], toilets: [] })
  assert.deepEqual(unfiltered.response, { points: [[1, 37.525, 127.025], [2, 37.525, 127.05]], toilets: [] })
  assert.equal(f.edge.size, 1)
  const [key, payload] = [...f.edge][0]
  assert.equal(new URL(key).search, '')
  assert.doesNotMatch(key, /37\.51123|127\.02321|5678|discard/)
  const record = await payload.clone().json()
  assert.deepEqual(record.points, [[1, 37.525, 127.025, 0], [2, 37.525, 127.05, 1], [3, 37.525, 127.075, 3]])
  assert.doesNotMatch(JSON.stringify(record), /memberId|likedIds|5678|discard|translations|37\.51123|127\.02321/)
  assert.equal(f.versions.size, 0)
})

test('cell order cannot alias another rectangle or change results, and preview cannot seed production', async () => {
  const f = fixture()
  await f.read(async () => original)
  await f.drain()
  const reversed = await f.read(unexpected, [...cells].reverse())
  assert.deepEqual(reversed.groups, [...original].reverse())
  assert.equal(reversed.originReads, 0)
  const taller = [cells[0], { ...cells[0], y: 751 }, { ...cells[1], y: 751 }, cells[1]]
  const expanded = [original[0], [], [{ ...marker(4, 127.075), latitude: 37.575 }], original[1]]
  assert.deepEqual(await f.read(async () => expanded, taller), { groups: expanded, originReads: 1 })
  await f.drain()
  f.options.scope = 'production'
  assert.equal((await f.read(async () => updated)).originReads, 1)
  await f.drain()
  assert.equal(f.edge.size, 3)
  assert.deepEqual((await f.read()).groups, updated)
})

test('refresh returns the unexpired value immediately, suppresses repeat work and never serves it past 15s',
  { timeout: 2000 }, async () => {
    const f = fixture(), release = Promise.withResolvers()
    await f.read(async () => original)
    await f.drain()
    f.clock.time += 10_000
    const refresh = await f.read(async () => { await release.promise; return updated })
    assert.deepEqual(refresh.groups, original)
    assert.deepEqual(f.reports.at(-1), { state: 'refresh', ttl: 5000 })
    f.clock.time += 4999
    assert.deepEqual(await f.read(), { groups: original, originReads: 0 })
    assert.deepEqual(f.reports.at(-1), { state: 'hit', ttl: 1 })
    assert.equal(f.jobs.length, 1)
    f.clock.time++
    await assert.rejects(f.read(async () => { throw new Error('expired miss') }), /expired miss/)
    release.resolve()
    await f.drain()
    assert.deepEqual(await f.read(), { groups: updated, originReads: 0 })
  })

test('an edit rotates the namespace even if an old background refresh finishes after two invalidations', async () => {
  const f = fixture(), release = Promise.withResolvers()
  await f.read(async () => original)
  await f.drain()
  f.clock.time += 10_000
  await f.read(async () => { await release.promise; return original })
  const slow = f.drain()
  await invalidatePointCache(f.bucket)
  const first = [...f.versions.values()][0]
  await invalidatePointCache(f.bucket)
  assert.equal(f.versions.size, 1)
  assert.notEqual([...f.versions.values()][0], first)
  assert.equal((await f.read(async () => updated)).originReads, 1)
  await f.drain()
  release.resolve()
  await slow
  assert.deepEqual(await f.read(), { groups: updated, originReads: 0 })
})

test('failed invalidations reject and unreadable versions or malformed cache entries use live points only', async () => {
  const f = fixture()
  await f.read(async () => original)
  await f.drain()
  await assert.rejects(invalidatePointCache({ put: async () => null }))
  const key = [...f.edge.keys()][0]
  const valid = [1, 37.525, 127.025, 0]
  for (const points of [[[1, 37.525, 127.025, 128]], [[0, 37.525, 127.025, 1]], [[1, 37.525, 126, 1]],
    [valid, valid], [[...valid, 'private']], [[1, null, 127.025, 1]]]) {
    f.edge.set(key, Response.json({ at: f.clock.time, points }))
    assert.deepEqual(await f.read(async () => updated), { groups: updated, originReads: 1 })
  }
  f.bucket.get = async () => ({ json: async () => ({ version: 'invalid' }) })
  assert.deepEqual(await f.read(async () => updated), { groups: updated, originReads: 1 })
  f.bucket.get = async () => { throw new Error('storage unavailable') }
  assert.deepEqual(await f.read(async () => updated), { groups: updated, originReads: 1 })
  assert.equal(f.reports.at(-1).state, 'bypass')
  await f.drain()
})

test('failed background writes and refreshes release the key and do not leak origin errors', async t => {
  const errors = t.mock.method(console, 'error', () => {})
  const f = fixture(), put = f.cache.put
  f.cache.put = async () => { throw new Error('private storage detail') }
  assert.deepEqual((await f.read(async () => original)).groups, original)
  await f.drain()
  f.cache.put = put
  await f.read(async () => original)
  await f.drain()
  f.clock.time += 10_001
  assert.deepEqual((await f.read(async () => { throw new Error('private origin detail') })).groups, original)
  await f.drain()
  await f.read(async () => updated)
  await f.drain()
  assert.deepEqual((await f.read()).groups, updated)
  for (const call of errors.mock.calls) assert.doesNotMatch(JSON.stringify(call.arguments), /private/)
})

test('an origin response that already exhausted its lifetime is never persisted', async () => {
  const f = fixture()
  await f.read(async () => { f.clock.time += 15_000; return original })
  await f.drain()
  assert.equal(f.edge.size, 0)
})

test('scoped edits and global invalidation both retire warm point rectangles before acknowledging', async t => {
  const keys = ['SITE_INDEXABLE', 'MAP_FILTER_PREVIEW_SOURCE_ENABLED', 'MAP_CELL_POINTS_ENABLED']
  const values = keys.map(key => process.env[key])
  t.after(() => keys.forEach((key, index) => {
    if (values[index] === undefined) delete process.env[key]
    else process.env[key] = values[index]
  }))
  process.env.SITE_INDEXABLE = 'false'
  process.env.MAP_FILTER_PREVIEW_SOURCE_ENABLED = 'true'
  process.env.MAP_CELL_POINTS_ENABLED = 'true'
  const f = fixture()
  await f.read(async () => original)
  await f.drain()
  await invalidateMapFilterCaches(f.bucket, [{ toiletId: 1, revision: 2, action: 'UPSERT', catalogChanged: false,
    regionScopeComplete: true, regionBounds: { west: 127.025, east: 127.025, south: 37.525, north: 37.525 } }])
  assert.deepEqual(await f.read(async () => updated), { groups: updated, originReads: 1 })
  await f.drain()
  await invalidateMapFilterCaches(f.bucket, null)
  assert.deepEqual(await f.read(async () => [[], []]), { groups: [[], []], originReads: 1 })
  await f.drain()
  assert.deepEqual(await f.read(), { groups: [[], []], originReads: 0 })
})

test('an unresponsive cache lookup cannot block a live result or cause a second origin request', { timeout: 2000 }, async () => {
  const f = fixture(), slow = Promise.withResolvers()
  f.cache.match = async () => slow.promise
  let requests = 0
  const result = await f.read(async () => { requests++; return updated })
  assert.deepEqual(result, { groups: updated, originReads: 1 })
  slow.resolve(undefined)
  await f.drain()
  assert.equal(requests, 1)
})

test('POST uses the public point cache only for eligible anonymous data and retires it after an edit', async t => {
  const f = fixture(), context = Symbol.for('__cloudflare-context__')
  const env = { MAP_FILTERS_ENABLED: 'true', CACHE_RUNTIME: 'workers', SITE_INDEXABLE: 'false',
    MAP_CELL_POINTS_ENABLED: 'true', MAP_FILTER_PREVIEW_SOURCE_ENABLED: 'true',
    MAP_PREVIEW_CONNECTION: '', MAP_CELL_BATCH_NAMES_ENABLED: 'false' }
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  for (const key of [context, 'caches']) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    })
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  Object.assign(process.env, env)
  globalThis[context] = { env: { PUBLIC_TOILET_DATA_CACHE_R2: f.bucket }, ctx: { waitUntil: f.options.waitUntil } }
  const opened = [], requests = []
  Object.defineProperty(globalThis, 'caches', { configurable: true,
    value: { async open(name) { opened.push(name); return f.cache } } })
  let visible = [1, 2]
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url)
    requests.push(pathname.split('/').at(-1))
    assert.deepEqual(Object.fromEntries(searchParams),
      { southLat: '37.5', northLat: '37.55', westLng: '127', eastLng: '127.05' })
    const headers = new Headers(options.headers)
    assert.equal(headers.has('Cookie') || headers.has('Authorization'), false)
    const points = visible.map(id => [id, 37.525, 127.02 + id / 1000, id])
    if (pathname === '/api/v1/toilets/map-cell-points') {
      return Response.json(points, { headers: { 'X-Map-Filter-Schema': '3', 'X-Map-Point-Count': String(points.length) } })
    }
    assert.equal(pathname, '/api/v1/toilets/map-cell')
    return Response.json({ meta: { display_type: 'MARKER' }, toilets: points.map(([id, , lng, flags]) =>
      ({ ...marker(id, lng, flags), name: 'public', memberId: 999 })) })
  })
  const send = async (extra, state, count) => {
    const response = await POST(new Request('https://preview.geupddong.com/api/map-viewport', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'private-session', Authorization: 'private' },
      body: JSON.stringify({ southLat: 37.51, northLat: 37.54, westLng: 127.01, eastLng: 127.04,
        zoom: 8, includeList: false, ...extra }),
    }))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(response.headers.get('X-Map-Point-Cache'), state)
    assert.equal(response.headers.get('X-Map-Origin-Reads'), String(count))
    assert.equal(response.headers.has('X-Map-Point-Ttl-Ms'), state !== 'off')
    return response.json()
  }
  assert.deepEqual((await send({}, 'fill', 1)).points.map(row => row[0]), [1, 2])
  assert.equal(f.jobs.length, 1)
  await f.drain()
  assert.deepEqual((await send({ filterFlags: 2 }, 'hit', 0)).points.map(row => row[0]), [2])
  visible = [2]
  await invalidateMapFilterCaches(f.bucket, null)
  const current = await send({}, 'fill', 1)
  assert.deepEqual(current.points.map(row => row[0]), [2])
  await f.drain()
  assert.deepEqual(await send({}, 'hit', 0), current)
  assert.deepEqual(opened, Array(4).fill('public-map-points-v1'))
  assert.deepEqual(requests, ['map-cell-points', 'map-cell-points'])
  assert.deepEqual(await send({ likedIds: [] }, 'off', 0), { points: [], toilets: [] })
  assert.deepEqual((await send({ likedIds: [1] }, 'off', 1)).points, [])
  const group = await send({ groups: current.points }, 'off', 0)
  assert.deepEqual(group.points, [])
  assert.deepEqual(group.toilets.map(row => row.name), ['public'])
  assert.equal(group.toilets[0].memberId, undefined)
  assert.deepEqual((await send({ includeList: true }, 'off', 0)).toilets, group.toilets)
  assert.equal(opened.length, 4)
  assert.equal(f.jobs.length, 0)
  assert.deepEqual(requests, ['map-cell-points', 'map-cell-points', 'map-cell'])
})
