import assert from 'node:assert/strict'
import test from 'node:test'
import { POST } from '../src/app/api/map-viewport/route.ts'
import { withMapSourceMemo } from '../src/server/mapSourceMemo.ts'
import { mapSourceCellBucket, MAP_SOURCE_PREVIEW_FRESH_MS } from '../src/server/mapSourceCells.ts'
import { mapCellObjectKey } from '../src/server/mapCellCache.ts'

const key = (x = 2540) => `map-source-cells/v1/cells/750/${x}.json`
const marker = id => ({ id, name: 'Public', latitude: 37.52, longitude: 127.02, filterSchema: 3, filterFlags: 3,
  translations: { en: { name: 'Station' } } })
const record = (x = 2540) => ({ schema: 1, state: 'data', cell: `750:${x}`, revision: 1, globalRevision: 0,
  storedAt: Date.now(), data: [marker(1), marker(2)] })

function fixture() {
  const files = new Map(), requests = [], parses = []
  let sequence = 0
  function set(id, value, size) {
    const text = JSON.stringify(value)
    const etag = 'etag-' + ++sequence
    files.set(id, { etag, text, size: size ?? Buffer.byteLength(text) })
    return { etag }
  }
  const bucket = {
    async get(id, options) {
      const file = files.get(id)
      const condition = options?.onlyIf?.etagDoesNotMatch
      requests.push({ id, condition })
      if (!file) return null
      const { etag, size, text } = file
      if (condition === etag) return { etag, size }
      return { etag, size, body: {}, async json() { parses.push(id); return JSON.parse(text) },
        async arrayBuffer() { return new TextEncoder().encode(text).buffer } }
    },
    async put(id, body, options) {
      if (options?.onlyIf?.etagMatches !== files.get(id)?.etag) return null
      return set(id, JSON.parse(body))
    },
  }
  const read = async (id = key(), now) => (await withMapSourceMemo(bucket, now).get(id))?.json()
  return { bucket, files, set, requests, parses, read }
}

test('six public cells still issue six conditional reads and share only frozen JSON across requests', async () => {
  const { set, read, requests, parses } = fixture()
  const keys = Array.from({ length: 6 }, (_, i) => key(2540 + i))
  const etags = keys.map((id, i) => set(id, record(2540 + i)).etag)
  const first = await Promise.all(keys.map(id => read(id)))
  assert.throws(() => { first[0].data[0].translations.en.name = 'mutated' }, TypeError)
  assert.throws(() => first[0].data.pop(), TypeError)
  assert.deepEqual(await Promise.all(keys.map(id => read(id))), first)
  assert.deepEqual(parses, keys)
  assert.equal(requests.length, 12)
  assert.deepEqual(requests.slice(6).map(r => r.condition), etags)
})

test('changed, deleted and rewritten cells follow the actual R2 response and the original write conditions', async () => {
  const { bucket, set, read, files, requests } = fixture()
  set(key(), record())
  await read()
  const { etag } = set(key(), { ...record(), data: [marker(3)] })
  assert.equal((await read()).data[0].id, 3)
  const memo = withMapSourceMemo(bucket)
  assert.equal(await memo.put(key(), '{}', { onlyIf: { etagMatches: 'stale' } }), null)
  assert.ok(await memo.put(key(), JSON.stringify(record()), { onlyIf: { etagMatches: etag } }))
  assert.equal((await read()).data[0].id, 1)
  assert.equal(requests.at(-1).condition, undefined)
  files.delete(key())
  assert.equal(await read(), undefined)
  assert.equal(await read(), undefined)
  assert.equal(requests.at(-1).condition, undefined)
})

test('metadata alone is sufficient only with the requested etag and no body, and errors do not serve stale data', async () => {
  const { bucket, set, read } = fixture()
  const { etag } = set(key(), record())
  await read()
  bucket.get = async () => ({ etag: 'other' })
  await assert.rejects(read(), /metadata/)
  bucket.get = async () => ({ etag, body: {} })
  await assert.rejects(read(), /metadata/)
  bucket.get = async () => { throw new Error('offline') }
  await assert.rejects(read(), /offline/)
  bucket.get = async () => ({ etag, json: async () => ({ data: ['fresh'] }) })
  assert.deepEqual(await read(), { data: ['fresh'] })
  assert.deepEqual(await read(), { data: ['fresh'] })
})

test('global keys, other namespaces, leases, invalidations and foreign bindings do not share entries', async () => {
  const { set, read, requests } = fixture()
  for (const id of ['map-source-cells/v1/global.json', 'map-cells/v1/cells/750/2540.json',
    'map-source-cells/v2/cells/750/2540.json', key() + '?likedIds=1', 'private/' + key()]) {
    set(id, record())
    await read(id)
    await read(id)
  }
  for (const state of ['loading', 'invalidated']) {
    set(key(), { ...record(), state })
    await read()
    await read()
  }
  assert.ok(requests.every(r => r.condition === undefined))
  set(key(), record())
  await read()
  const other = fixture()
  other.set(key(), { ...record(), data: [] })
  assert.deepEqual((await other.read()).data, [])
  assert.equal(other.requests[0].condition, undefined)
})

test('entries expire after 15 seconds without sliding, and are bounded by both count and serialized size', async () => {
  const { set, read, requests } = fixture()
  let now = 0
  const fetch = (x = 2540) => read(key(x), () => now)
  for (let x = 2540; x < 2549; x++) {
    set(key(x), record(x))
    await fetch(x)
  }
  await fetch()
  assert.equal(requests.at(-1).condition, undefined)
  now = 14_999
  await fetch()
  assert.ok(requests.at(-1).condition)
  now++
  await fetch()
  assert.equal(requests.at(-1).condition, undefined)
  for (const x of [2550, 2551]) {
    set(key(x), record(x), 1024 * 1024 + 1)
    await fetch(x)
  }
  await fetch(2550)
  assert.equal(requests.at(-1).condition, undefined)
  set(key(2552), record(2552), 2 * 1024 * 1024 + 1)
  await fetch(2552)
  await fetch(2552)
  assert.equal(requests.at(-1).condition, undefined)
})

test('an unchanged decoded body still goes through preview expiration on every read', async t => {
  const previous = process.env.SITE_INDEXABLE
  t.after(() => { if (previous === undefined) delete process.env.SITE_INDEXABLE; else process.env.SITE_INDEXABLE = previous })
  process.env.SITE_INDEXABLE = 'false'
  const { bucket, set, parses } = fixture()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  set(key(), { ...record(), storedAt: now - MAP_SOURCE_PREVIEW_FRESH_MS + 1 })
  const source = mapSourceCellBucket(withMapSourceMemo(bucket))
  const read = async () => (await source.get(mapCellObjectKey({ x: 2540, y: 750 }))).json()
  assert.equal((await read()).state, 'data')
  now++
  assert.equal((await read()).state, 'invalidated')
  assert.equal(parses.length, 1)
})

test('the viewport shares public source JSON through preview timing but never reuses likes or skips global validation', async t => {
  const { bucket, requests, set, parses } = fixture()
  const symbol = Symbol.for('__cloudflare-context__')
  const previous = globalThis[symbol]
  const env = { MAP_FILTERS_ENABLED: 'true', CACHE_RUNTIME: 'workers', SITE_INDEXABLE: 'false' }
  const original = { ...process.env }
  t.after(() => {
    if (previous === undefined) delete globalThis[symbol]; else globalThis[symbol] = previous
    for (const key of Object.keys(env)) {
      if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key]
    }
  })
  Object.assign(process.env, env)
  globalThis[symbol] = { env: { PUBLIC_TOILET_DATA_CACHE_R2: bucket } }
  set(key(), record())
  const globalKey = 'map-source-cells/v1/global.json'
  set(globalKey, { schema: 1, revision: 0 })
  const request = async id => POST(new Request('https://preview.geupddong.com/api/map-viewport', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ southLat: 37.51, northLat: 37.54, westLng: 127.01, eastLng: 127.04,
      zoom: 4, includeList: true, likedIds: [id] }),
  }))
  for (const id of [1, 2]) {
    const res = await request(id)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('X-Map-Storage-Reads'), '2')
    assert.equal(res.headers.get('X-Map-Reused-Cells'), id === 1 ? '0' : '1')
    assert.equal(res.headers.get('X-Map-Origin-Reads'), '0')
    assert.deepEqual((await res.json()).toilets.map(item => item.id), [id])
  }
  assert.deepEqual(parses, [key(), globalKey, globalKey])
  assert.equal(requests.length, 4)
  set(globalKey, { schema: 1, revision: -1 })
  t.mock.method(console, 'error', () => {})
  assert.equal((await request(1)).status, 503)
})

test('new endpoints require independent switches and a list never uses the coordinates-only API', async t => {
  const symbol = Symbol.for('__cloudflare-context__')
  const previous = globalThis[symbol]
  const original = { ...process.env }
  const env = { MAP_FILTERS_ENABLED: 'true', CACHE_RUNTIME: 'workers', SITE_INDEXABLE: 'false',
    MAP_CELL_POINTS_ENABLED: 'false', MAP_CELL_BATCH_NAMES_ENABLED: 'false' }
  t.after(() => {
    if (previous === undefined) delete globalThis[symbol]; else globalThis[symbol] = previous
    for (const name of Object.keys(env)) {
      if (original[name] === undefined) delete process.env[name]; else process.env[name] = original[name]
    }
  })
  Object.assign(process.env, env)
  const paths = []
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, searchParams } = new URL(url)
    paths.push(pathname.split('/').at(-1) + (searchParams.has('batch') ? '?batch=true' : ''))
    if (pathname.endsWith('/map-cell-points')) return Response.json([], { headers: {
      'X-Map-Filter-Schema': '3', 'X-Map-Point-Count': '0',
    } })
    return Response.json({ meta: { display_type: 'MARKER', map_level: 8, total_count: 0, result_count: 0 } })
  })
  const request = async includeList => {
    paths.length = 0
    globalThis[symbol] = { env: { PUBLIC_TOILET_DATA_CACHE_R2: fixture().bucket } }
    const response = await POST(new Request('https://preview.geupddong.com/api/map-viewport', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ southLat: 37.51, northLat: 37.54, westLng: 127.01, eastLng: 127.09, zoom: 4, includeList }),
    }))
    assert.equal(response.status, 200)
    return paths
  }
  assert.deepEqual(await request(true), ['map-cell', 'map-cell'])
  process.env.MAP_CELL_POINTS_ENABLED = 'true'
  assert.deepEqual(await request(false), ['map-cell-points'])
  assert.deepEqual(await request(true), ['map-cell', 'map-cell'])
  process.env.MAP_CELL_BATCH_NAMES_ENABLED = 'true'
  assert.deepEqual(await request(true), ['map-cell?batch=true'])
})

test('only anonymous preview requests use the short-lived batch service and recover when it goes offline', async t => {
  const symbol = Symbol.for('__cloudflare-context__')
  const previous = globalThis[symbol]
  const connection = { origin: 'https://public-map-test.trycloudflare.com', token: 'a'.repeat(64),
    expiresAt: new Date(Date.now() + 60000).toISOString() }
  const env = { MAP_FILTERS_ENABLED: 'true', CACHE_RUNTIME: 'workers', SITE_INDEXABLE: 'false',
    MAP_CELL_POINTS_ENABLED: 'false', MAP_CELL_BATCH_NAMES_ENABLED: 'false',
    MAP_PREVIEW_CONNECTION: JSON.stringify(connection) }
  const original = { ...process.env }
  t.after(() => {
    if (previous === undefined) delete globalThis[symbol]; else globalThis[symbol] = previous
    for (const name of Object.keys(env)) {
      if (original[name] === undefined) delete process.env[name]; else process.env[name] = original[name]
    }
  })
  Object.assign(process.env, env)
  let requests = 0, offline = false
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url)
    if (target.origin === connection.origin) {
      requests++
      assert.equal(options.redirect, 'manual')
      assert.equal(options.credentials, 'omit')
      assert.deepEqual(options.headers, { 'X-Map-Preview-Key': connection.token })
      assert.equal(target.searchParams.has('likedIds'), false)
      assert.equal(target.searchParams.get('southLat'), '37.5')
      if (offline) return new Response(null, { status: 503 })
      if (target.pathname.endsWith('/map-cell-points')) return Response.json([], { headers: {
        'X-Map-Filter-Schema': '3', 'X-Map-Point-Count': '0',
      } })
      assert.equal(target.searchParams.get('batch'), 'true')
    } else {
      assert.equal(options.headers, undefined)
      assert.equal(target.pathname, '/api/v1/toilets/map-cell')
    }
    return Response.json({ meta: { display_type: 'MARKER', map_level: 8, total_count: 0, result_count: 0 } })
  })
  async function read(includeList, extra = {}) {
    globalThis[symbol] = { env: { PUBLIC_TOILET_DATA_CACHE_R2: fixture().bucket } }
    const res = await POST(new Request('https://preview.geupddong.com/api/map-viewport', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'ignored', Authorization: 'ignored' },
      body: JSON.stringify({ southLat: 37.51, northLat: 37.54, westLng: 127.01, eastLng: 127.09, zoom: 4, includeList, ...extra }),
    }))
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { points: [], toilets: [] })
    return res.headers.get('X-Map-Batch')
  }
  assert.equal(await read(false), 'points')
  assert.equal(await read(true), 'names')
  assert.equal(await read(false, { likedIds: [1] }), 'none')
  offline = true
  assert.equal(await read(false), 'fallback')
  assert.equal(await read(true), 'fallback')
  for (const config of [{ origin: 'https://foreign.example' }, { origin: connection.origin + '/path' },
    { expiresAt: new Date(Date.now() + 7800000).toISOString() }, { token: 'malformed' }]) {
    process.env.MAP_PREVIEW_CONNECTION = JSON.stringify({ ...connection, ...config })
    assert.equal(await read(true), 'none')
  }
  assert.equal(requests, 4)
})
