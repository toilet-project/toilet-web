import test from 'node:test'
import assert from 'node:assert/strict'
import { createListReviewCache } from '../src/lib/listReviewCache.ts'
import { readListReviewSummaries } from '../src/api/publicReviewSummaries.ts'
import { decodeListSummaries } from '../src/lib/reviewApi.ts'
const tick = () => new Promise(resolve => setImmediate(resolve))
const value = { count: 2, rating: 4, averageRating: 4, paperPercent: null, paperSampleCount: 0, latestWaitMinutes: null, latestWaitAt: null }

test('visible row requests are deduplicated and limited to three at a time', async () => {
  const started = [], finish = new Map()
  const cache = createListReviewCache(id => { started.push(id); return new Promise(resolve => finish.set(id, resolve)) })
  const requests = [1, 2, 3, 4].map(id => cache.get(id))
  assert.equal(cache.get(1), requests[0])
  await tick()
  assert.deepEqual(started, [1, 2, 3])
  finish.get(1)(value)
  await tick()
  assert.deepEqual(started, [1, 2, 3, 4])
  for (const id of [2, 3, 4]) finish.get(id)(value)
  await Promise.all(requests)
  assert.deepEqual(await cache.get(1), value)
  assert.equal(started.length, 4)
})

test('expired results refresh and failed reads are not cached as zero reviews', async () => {
  let now = 0, calls = 0
  const cache = createListReviewCache(async () => { calls++; if (calls === 1) throw new Error('offline'); return value }, () => now)
  await assert.rejects(cache.get(1), /offline/)
  await tick()
  assert.deepEqual(await cache.get(1), value)
  await tick()
  now = 59999
  await cache.get(1)
  assert.equal(calls, 2)
  now = 60001
  await cache.get(1)
  assert.equal(calls, 3)
})

const row = { count: 2, rating: 4, averageRating: 4 }
function enableFrames(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  return async () => { t.mock.timers.tick(16); await tick() }
}

test('a single visible map row uses the batch endpoint and detail still loads the full summary', async t => {
  const flush = enableFrames(t)
  const batches = [], details = [], updates = []
  const cache = createListReviewCache(async id => { details.push(id); return value }, Date.now, async ids => {
    batches.push(ids)
    return new Map(ids.map(id => [id, row]))
  })
  cache.watch(1, item => updates.push(item), 'batch-only')
  cache.watch(2, () => {}, 'batch-only')()
  await flush()
  assert.deepEqual(batches, [[1]])
  assert.deepEqual(details, [])
  assert.deepEqual(updates, [null, row])
  cache.invalidate(1)
  await flush()
  assert.deepEqual(batches, [[1], [1]])
  assert.deepEqual(details, [])
  assert.equal(await cache.get(1), value)
  assert.deepEqual(details, [1])
  assert.equal(updates.at(-1), value)
})

test('an unsupported batch leaves map rows subscribed to cached and clicked results without singles', async t => {
  const flush = enableFrames(t)
  const singles = [], batches = [], updates = []
  const cache = createListReviewCache(async id => { singles.push(id); return value }, Date.now, async ids => {
    batches.push(ids)
    return null
  })
  cache.watch(1, item => updates.push(item), 'batch-only')
  cache.watch(2, () => {}, 'batch-only')
  cache.watch(3, () => {}) // Non-map lists retain their fallback.
  await flush()
  cache.watch(4, () => {}, 'batch-only')
  cache.invalidate(1)
  await flush()
  assert.deepEqual(batches, [[1, 2, 3]])
  assert.deepEqual(singles, [3])
  assert.deepEqual(updates, [null, null])
  assert.equal(await cache.get(1), value)
  assert.equal(updates.at(-1), value)
  cache.watch(1, item => updates.push(item), 'batch-only')
  await flush()
  assert.equal(updates.at(-1), value)
  assert.deepEqual(singles, [3, 1])
})

test('leaving only a map subscriber cancels a queued fallback while an explicit click keeps it alive', async t => {
  const flush = enableFrames(t)
  const started = [], first = Promise.withResolvers()
  const cache = createListReviewCache(id => { started.push(id); return first.promise })
  for (const id of [1, 2, 3]) cache.watch(id, () => {})
  const stopFourth = cache.watch(4, () => {})
  const stopFifth = cache.watch(5, () => {})
  for (const id of [4, 5, 6]) cache.watch(id, () => {}, 'batch-only')
  await flush()
  stopFourth()
  stopFifth()
  const click = cache.get(5)
  first.resolve(value)
  await click
  assert.deepEqual(started, [1, 2, 3, 5])
})

test('visible rows share one anonymous batch, cap it at 20 and do not re-request omitted IDs', async t => {
  const flush = enableFrames(t)
  const calls = [], updates = []
  const cache = createListReviewCache(() => assert.fail('unexpected single'), Date.now, async ids => {
    calls.push(ids)
    return new Map(ids.filter(id => id !== 2).map(id => [id, row]))
  })
  const stop = Array.from({ length: 24 }, (_, index) => cache.watch(index + 1, () => {}))
  cache.watch(1, result => updates.push(result))
  stop[0]()
  stop[2]()
  await flush()
  assert.deepEqual(calls[0], [1, 2, ...Array.from({ length: 18 }, (_, i) => i + 4)])
  assert.deepEqual(updates, [null, row])
  stop[21]()
  await flush()
  assert.deepEqual(calls[1], [23, 24])
  const missing = []
  cache.watch(2, result => missing.push(result))
  await flush()
  assert.deepEqual(missing, [null])
  assert.equal(calls.length, 2)
})

test('a partial row needs one detailed read, whose result updates all subscribers and wins over an older batch', async t => {
  const flush = enableFrames(t)
  const details = [], updates = [], batch = Promise.withResolvers()
  const cache = createListReviewCache(async id => { details.push(id); return value }, Date.now, () => batch.promise)
  cache.watch(1, result => updates.push(result))
  cache.watch(2, () => {})
  await flush()
  assert.equal(await cache.get(1), value)
  batch.resolve(new Map([[1, row], [2, row]]))
  await tick()
  assert.deepEqual(updates, [null, value])
  cache.watch(1, result => updates.push(result))
  assert.equal(updates.at(-1), value)
  assert.equal(await cache.get(2), value)
  assert.deepEqual(details, [1, 2])
})

test('absent batch endpoint is probed once and offscreen singles leave the queue before starting', async t => {
  const flush = enableFrames(t)
  const started = [], first = Promise.withResolvers()
  let batches = 0
  const cache = createListReviewCache(id => { started.push(id); return first.promise }, Date.now,
    async () => { batches++; return null })
  const stop = [1, 2, 3, 4, 5].map(id => cache.watch(id, () => {}))
  await flush()
  assert.deepEqual(started, [1, 2, 3])
  stop[3]()
  const detail = cache.get(5)
  stop[4]()
  first.resolve(value)
  assert.equal(await detail, value)
  cache.watch(6, () => {})
  cache.watch(7, () => {})
  await flush()
  assert.deepEqual(started, [1, 2, 3, 5, 6, 7])
  assert.equal(batches, 1)
})

test('invalidation never restores a superseded single and a visible row shares the refresh with detail', async t => {
  const flush = enableFrames(t)
  const reads = [], updates = []
  const cache = createListReviewCache(() => {
    const request = Promise.withResolvers()
    reads.push(request)
    return request.promise
  })
  cache.watch(1, result => updates.push(result))
  await flush()
  cache.invalidate(1)
  const refreshed = cache.get(1)
  await tick()
  assert.equal(reads.length, 2)
  reads[1].resolve(value)
  assert.equal(await refreshed, value)
  reads[0].resolve({ ...value, rating: 1 })
  await tick()
  assert.equal(await cache.get(1), value)
  assert.deepEqual(updates.filter(Boolean), [value])
})

test('a temporary batch failure does not fan out into singles or persist as an empty result', async t => {
  const flush = enableFrames(t)
  let attempts = 0, singles = 0
  const updates = []
  const cache = createListReviewCache(async () => { singles++; return value }, Date.now, async () => {
    if (++attempts === 1) throw Error('rate limited')
    return new Map([[1, row]])
  })
  for (let i = 0; i < 2; i++) {
    const stops = [1, 2].map(id => cache.watch(id, result => { if (result) updates.push(result) }))
    await flush()
    stops.forEach(stop => stop())
  }
  assert.equal(attempts, 2)
  assert.equal(singles, 0)
  assert.deepEqual(updates, [row])
})

test('only an unsupported endpoint triggers the single-read fallback; failures are not cached as empty', async t => {
  const requests = [], statuses = [404, 405, 429, 503, 200]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push(url)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.cache, 'no-store')
    assert.ok(init.signal instanceof AbortSignal)
    const status = statuses.shift()
    return Response.json([{ ...row, toiletId: 5, unrelated: 'discard' }], { status })
  })
  for (const ids of [[], [0], [-1], [NaN], Array.from({ length: 21 }, (_, i) => i + 1)]) {
    await assert.rejects(readListReviewSummaries(ids))
  }
  for (const status of [404, 405]) assert.equal(await readListReviewSummaries([5, 6]), null, String(status))
  for (const status of [429, 503]) await assert.rejects(readListReviewSummaries([5, 6]), /unavailable/, String(status))
  assert.deepEqual(await readListReviewSummaries([5, 6]), new Map([[5, row]]))
  assert.equal(requests.length, 5)
  assert.ok(requests.every(url => url.endsWith('/api/v1/toilets/reviews/summaries?ids=5,6')))
})

test('unexpected, duplicated or invalid review rows cannot populate the cache', () => {
  for (const rows of [null, {}, [{ ...row, toiletId: 3 }], [{ ...row, toiletId: 1 }, { ...row, toiletId: 1 }],
    [{ ...row, toiletId: 1, count: -1 }], [{ ...row, toiletId: 1, rating: 6 }], [{ ...row, toiletId: 1, averageRating: NaN }]]) {
    assert.throws(() => decodeListSummaries(rows, [1, 2]), error => error.code === 'INVALID_RESPONSE')
  }
  assert.deepEqual(decodeListSummaries([{ toiletId: 1, count: 0, averageRating: null, rating: null }], [1]),
    new Map([[1, { count: 0, averageRating: null, rating: null }]]))
})
