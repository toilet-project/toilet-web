import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import * as auth from '../src/server/cacheRevalidation.ts'
import * as filters from '../src/server/mapFilterCache.ts'
import * as cells from '../src/server/mapCellCache.ts'
import { mapSourceCellBucket, readMapSourceCells } from '../src/server/mapSourceCells.ts'
import { indexNowMemory } from './fixtures/indexnow-memory.mjs'

// Exercise the signed route with real map persistence. Keep unrelated cache and
// notification services isolated, including the durable release boundary.
const code = ts.transpileModule(readFileSync(new URL('../src/app/%255Finternal/cache/revalidate/route.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
const secret = 'local-map-refresh-tests-only-32-byte-key'
const event = { toiletId: 1, revision: 2, action: 'PRIVATE', catalogChanged: false, regionScopeComplete: true,
  regionBounds: { south: 37.525, north: 37.525, west: 127.025, east: 127.025 } }
const cell = { x: 2540, y: 750 }
const key = ({ x, y }) => `map-source-cells/v1/cells/${y}/${x}.json`
const empty = () => Response.json({ meta: { display_type: 'MARKER', total_count: 0, result_count: 0 } })

async function setup(t, cached = [cell]) {
  const { bucket, objects } = indexNowMemory()
  const context = Symbol.for('__cloudflare-context__')
  const previous = globalThis[context], env = { ...process.env }
  t.after(() => {
    if (previous === undefined) delete globalThis[context]
    else globalThis[context] = previous
    process.env = env
  })
  Object.assign(process.env, { CACHE_RUNTIME: 'workers', MAP_FILTERS_ENABLED: 'true', MAP_CELL_CACHE_ENABLED: 'true',
    MAP_FILTER_PREVIEW_SOURCE_ENABLED: 'true', SITE_INDEXABLE: 'false', MAP_CLUSTER_CACHE_ENABLED: 'false',
    CACHE_REVALIDATION_SECRET: secret, TOILET_API_ORIGIN: 'https://example.invalid' })
  const jobs = [], order = []
  const ctx = { waitUntil(promise) { order.push('scheduled'); jobs.push(promise) } }
  globalThis[context] = { env: { PUBLIC_TOILET_DATA_CACHE_R2: bucket }, ctx }
  await cells.readThroughMapCells({ bucket: mapSourceCellBucket(bucket), cells: cached, fetchOrigin: async c => [
    { id: 1, name: 'formerly public', latitude: (c.y + .5) / 20, longitude: (c.x + .5) / 20, filterSchema: 3, filterFlags: 127 },
  ] })
  const fetch = t.mock.method(globalThis, 'fetch', empty)
  const worker = { persistWorkerInvalidation: async () => {} }
  const indexNow = { durableIndexNowEnabled: () => true, prepareDurableIndexNow: async () => () => order.push('release') }
  const replacements = {
    cacheRevalidation: auth, mapCellCache: cells, mapFilterCache: filters, workerInvalidation: worker,
    indexNowPipeline: indexNow, indexNowRegion: { canNotifyIndexNowDistricts: () => false },
    sharedToiletCache: { persistSharedToiletInvalidation: async () => {} },
    regionMarkerCache: { persistRegionMarkerInvalidation: async () => {} },
    regions: { districtCodesOverlappingBounds: () => [] }, routes: { localizedToiletPaths: () => [] },
    cache: { revalidateTag() {}, revalidatePath() {} },
  }
  const route = {}
  new Function('exports', 'require', code)(route, id => replacements[id.split('/').at(-1)] ?? {})
  const send = (events = [event], signature) => {
    const body = JSON.stringify({ contractVersion: 3, events })
    const timestamp = String(Math.floor(Date.now() / 1000))
    return route.POST(new Request('https://preview.geupddong.com' + auth.REVALIDATION_PATH, { method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'X-Cache-Timestamp': timestamp,
        'X-Cache-Signature': signature ?? auth.signatureFor(secret, timestamp, body) } }))
  }
  const record = c => JSON.parse(objects.get(key(c)).body)
  return { bucket, send, record, order, jobs, fetch, worker, indexNow, ctx }
}

test('signed edits acknowledge before the live public refill completes and drop a private marker', { timeout: 5000 }, async t => {
  const { bucket, send, jobs, fetch, order } = await setup(t)
  const delayed = Promise.withResolvers()
  fetch.mock.mockImplementation(() => delayed.promise)
  const response = await send()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, acceptedEvents: [{ toiletId: 1, revision: 2 }] })
  assert.deepEqual(order, ['release', 'scheduled'])
  delayed.resolve(empty())
  await Promise.all(jobs)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(new URL(fetch.mock.calls[0].arguments[0]).pathname, '/api/v1/toilets/map-cell')
  const next = await readMapSourceCells(bucket, [cell])
  assert.equal(next.originReads, 0)
  assert.deepEqual(next.response.cells[0].toilets, [])
})

test('small edits refill only previously cached source cells, at most two per delivery', async t => {
  const four = [0, 1, 2, 3].map(i => ({ ...cell, x: cell.x + i }))
  const { send, jobs, fetch, record } = await setup(t, four.slice(0, 3))
  assert.equal((await send([{ ...event, regionBounds: { ...event.regionBounds, east: 127.175 } }])).status, 200)
  await Promise.all(jobs)
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(four.filter(c => record(c).state === 'data').length, 2)
  assert.equal(record(four[3]).state, 'invalidated')
  assert.ok(four.every(c => !record(c).data?.length))
})

test('no prewarm on global, broad, batch or previously uncached updates', async t => {
  const { send, jobs, fetch, record } = await setup(t)
  const batch = [1, 2, 3].map(toiletId => ({ ...event, toiletId }))
  assert.equal((await send(batch)).status, 200)
  assert.equal(record(cell).state, 'invalidated')
  assert.equal((await send()).status, 200)
  assert.equal((await send([{ ...event, regionScopeComplete: false }])).status, 200)
  assert.equal((await send([{ ...event, regionBounds: { ...event.regionBounds, east: 128.1 } }])).status, 200)
  assert.equal(jobs.length, 0)
  assert.equal(fetch.mock.callCount(), 0)
})

test('a cached production filter cell cannot trigger reads for an unused complete source', async t => {
  const { bucket, send, jobs, fetch } = await setup(t, [])
  process.env.SITE_INDEXABLE = 'true'
  process.env.MAP_FILTER_PREVIEW_SOURCE_ENABLED = 'false'
  await filters.readThroughFilterCell({ bucket, cell, fetchOrigin: async () => [
    { id: 1, name: 'filter only', latitude: 37.525, longitude: 127.025, filterSchema: 3, filterFlags: 127 },
  ] })
  assert.equal((await send()).status, 200)
  assert.equal(jobs.length, 0)
  assert.equal(fetch.mock.callCount(), 0)
})

for (const failure of ['signature', 'persistence', 'release']) {
  test('no background origin access on ' + failure + ' failure', async t => {
    const { send, jobs, fetch, worker, indexNow } = await setup(t)
    const fail = async () => { throw new Error('offline') }
    if (failure === 'persistence') worker.persistWorkerInvalidation = fail
    if (failure === 'release') indexNow.prepareDurableIndexNow = async () => fail
    const response = await send([event], failure === 'signature' ? '0'.repeat(64) : undefined)
    assert.equal(response.status, failure === 'signature' ? 401 : 503)
    assert.equal(jobs.length, 0)
    assert.equal(fetch.mock.callCount(), 0)
  })
}

test('refresh failure preserves the ACK and invalidation, then demand retries without old data', async t => {
  const { bucket, send, jobs, record, fetch } = await setup(t)
  const log = t.mock.method(console, 'error', () => {})
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }))
  assert.equal((await send()).status, 200)
  await Promise.all(jobs)
  assert.equal(log.mock.callCount(), 1)
  assert.equal(record(cell).state, 'invalidated')
  assert.equal(record(cell).data, undefined)
  assert.equal((await readMapSourceCells(bucket, [cell])).originReads, 1)
  assert.equal(fetch.mock.callCount(), 2)
})

test('a later invalidation wins while a public refresh is in flight', async t => {
  const { bucket, send, jobs, fetch, record } = await setup(t)
  const started = Promise.withResolvers(), delayed = Promise.withResolvers()
  fetch.mock.mockImplementationOnce(() => { started.resolve(); return delayed.promise })
  assert.equal((await send([{ ...event, action: 'UPSERT' }])).status, 200)
  await started.promise
  await cells.invalidateMapCells(mapSourceCellBucket(bucket), [{ ...event, revision: 3 }])
  delayed.resolve(Response.json({ meta: { display_type: 'MARKER', total_count: 1, result_count: 1 },
    toilets: [{ id: 1, name: 'old data', latitude: 37.525, longitude: 127.025, filterSchema: 3, filterFlags: 127 }] }))
  await Promise.all(jobs)
  assert.deepEqual(record(cell).data, [])
  assert.equal((await readMapSourceCells(bucket, [cell])).originReads, 0)
})
