import assert from 'node:assert/strict'
import test from 'node:test'
import { indexNowFailureInfo, notifyIndexNowForEvents, submitIndexNow } from '../src/server/indexNow.ts'
import { notifyIndexNowForRegionChanges } from '../src/server/indexNowRegion.ts'
import { createIndexNowRateLimit, indexNowRetryAt } from '../src/server/indexNowRateLimit.ts'
import { indexNowMemory } from './fixtures/indexnow-memory.mjs'

const path = '/en/regions/seoul-11/jongno-gu-11110'
const key = 'indexnow/v1/cooldown.json'
const minute = 60_000

test('Retry-After supports seconds and dates and can exceed the local 24-hour cap', () => {
  const now = Date.parse('2026-10-09T00:00:00Z')
  for (const header of [null, '', 'invalid', '-1', '30', '9999999999999999999999999'])
    assert.equal(indexNowRetryAt(header, now), now + 30 * minute)
  assert.equal(indexNowRetryAt('172800', now, 7), now + 172_800_000)
  assert.equal(indexNowRetryAt('Sun, 11 Oct 2026 00:00:00 GMT', now, 7), now + 172_800_000)
  assert.equal(indexNowRetryAt('Fri, 09 Oct 2026 00:45:00 GMT', now), now + 45 * minute)
})

test('429 makes one request, persists the pause, and blocks detail and district reads across instances', async () => {
  const { bucket, objects } = indexNowMemory()
  let requests = 0
  let waits = 0
  let retryAt
  await assert.rejects(submitIndexNow([path], async () => {
    requests++
    return new Response('', { status: 429, headers: { 'Retry-After': '2700' } })
  }, async () => { waits++ }, createIndexNowRateLimit(bucket)), error => {
    const info = indexNowFailureInfo(error)
    assert.equal(info.reason, 'http')
    assert.equal(info.status, 429)
    assert.ok(info.retryAt >= Date.now() + 2_699_000)
    retryAt = info.retryAt
    return true
  })
  assert.equal(requests, 1)
  assert.equal(waits, 0)
  const unexpected = async () => { throw new Error('must not read origin or submit while paused') }
  for (const task of [
    () => submitIndexNow([path], unexpected, unexpected, createIndexNowRateLimit(bucket)),
    () => notifyIndexNowForEvents([{ toiletId: 177, revision: 2, action: 'UPSERT', catalogChanged: true }],
      unexpected, new Map(), createIndexNowRateLimit(bucket)),
    () => notifyIndexNowForRegionChanges(new Map([['11110', []]]), unexpected, unexpected,
      createIndexNowRateLimit(bucket)),
  ]) await assert.rejects(task(), error => {
    assert.deepEqual(indexNowFailureInfo(error), { reason: 'rate_limit', status: 429, retryAt })
    return true
  })
  assert.equal(objects.size, 1)
  assert.deepEqual(JSON.parse(objects.get(key).body), { schema: 1, retryAt, level: 1 })
})

test('overlapping rejections share a step and a late success cannot undo a newer pause', async () => {
  const f = indexNowMemory()
  const first = createIndexNowRateLimit(f.bucket, f.now), second = createIndexNowRateLimit(f.bucket, f.now)
  const start = f.now()
  const deadlines = await Promise.all([first.defer(start + 45 * minute, null), second.defer(start + 30 * minute, null)])
  assert.deepEqual(deadlines, [start + 45 * minute, start + 45 * minute])
  assert.equal(f.records(key)[0].level, 1)
  f.advance(45 * minute)
  const previous = await first.beforeSend()
  await second.defer(f.now() + 60 * minute, previous)
  await first.accepted(previous)
  assert.deepEqual(f.records(key)[0], { schema: 1, level: 2, retryAt: f.now() + 60 * minute })
  await first.defer(f.now() + 90 * minute, previous)
  assert.deepEqual(f.records(key)[0], { schema: 1, level: 2, retryAt: f.now() + 90 * minute })
  await assert.rejects(second.check(), error => error.retryAt === f.now() + 90 * minute)
})

test('legacy deadlines are honored and corrupt levels fail closed', async () => {
  const f = indexNowMemory()
  const limiter = createIndexNowRateLimit(f.bucket, f.now)
  await f.bucket.put(key, JSON.stringify({ schema: 1, retryAt: f.now() + minute }))
  await assert.rejects(limiter.check(), error => error.retryAt === f.now() + minute)
  f.advance(minute)
  assert.equal((await limiter.beforeSend()).level, 0)
  for (const level of [-1, 0.1, 5, '1', null]) {
    await f.bucket.put(key, JSON.stringify({ schema: 1, retryAt: 0, level }))
    await assert.rejects(limiter.check(), /Invalid IndexNow cooldown state/)
  }
  for (const [level, extendedLevel] of [[4, 4], [3, 5], [4, 5.2], [4, 8], [4, '5'], [4, null]]) {
    await f.bucket.put(key, JSON.stringify({ schema: 1, retryAt: 0, level, extendedLevel }))
    await assert.rejects(limiter.check(), /Invalid IndexNow cooldown state/)
  }
})

test('only HTTP 429 escalates across restarts and only 200/202 resets without steady-state writes', async t => {
  const f = indexNowMemory()
  t.mock.method(Date, 'now', f.now)
  const send = status => submitIndexNow([path], async () => new Response(null, { status }),
    undefined, createIndexNowRateLimit(f.bucket, f.now), 1)
  await send(200)
  assert.equal(f.objects.size, 0)
  for (const [i, minutes] of [30, 60, 120, 240, 480, 720, 1440, 1440].entries()) {
    const until = f.now() + minutes * minute
    await assert.rejects(send(429), error => error.retryAt === until)
    assert.deepEqual(f.records(key)[0], { schema: 1, retryAt: until, level: Math.min(i + 1, 4),
      ...(i >= 4 ? { extendedLevel: Math.min(i + 1, 7) } : {}) })
    await assert.rejects(send(200), error => error.retryAt === until)
    f.advance(minutes * minute)
    await assert.rejects(send(503), error => error.status === 503)
  }
  await send(202)
  const reset = f.objects.get(key)
  assert.deepEqual(f.records(key)[0], { schema: 1, retryAt: 0, level: 0 })
  await send(200)
  assert.equal(f.objects.get(key), reset)
  await assert.rejects(send(429), error => error.retryAt === f.now() + 30 * minute)
  f.advance(30 * minute)
  await send(200)
  assert.equal(f.records(key)[0].level, 0)
})

test('unreadable shared state prevents an outbound request and sanitized errors hide storage messages', async () => {
  const limiter = createIndexNowRateLimit({ get: async () => { throw new Error('private storage diagnostic') } })
  await assert.rejects(submitIndexNow([path], async () => { throw new Error('must not submit') },
    async () => {}, limiter), error => {
    assert.deepEqual(indexNowFailureInfo(error), { reason: 'unexpected', status: null, errorName: 'Error' })
    return true
  })
})

test('storage failure preserves both the escalated retry deadline and a subsequent receipt', async t => {
  const f = indexNowMemory()
  t.mock.method(Date, 'now', f.now)
  await f.bucket.put(key, JSON.stringify({ schema: 1, retryAt: f.now(), level: 1 }))
  f.bucket.put = async () => { throw new Error('storage unavailable') }
  t.mock.method(console, 'error', () => {})
  let requests = 0
  const send = status => submitIndexNow([path], async () => {
    requests++
    return new Response(null, { status })
  }, async () => { throw new Error('must not retry') }, createIndexNowRateLimit(f.bucket, f.now))
  await assert.rejects(send(429), error => error.status === 429 && error.retryAt === f.now() + 60 * minute)
  assert.deepEqual(await send(200), { submitted: 1, status: 200 })
  assert.equal(requests, 2)
})
