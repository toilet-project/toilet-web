import assert from 'node:assert/strict'
import test from 'node:test'
import { dispatchIndexNow } from '../src/server/indexNowDispatcher.ts'
import { createIndexNowDelivery } from '../src/server/indexNowDelivery.ts'
import { createIndexNowOutbox } from '../src/server/indexNowOutbox.ts'
import { IndexNowSubmissionError, submitIndexNow } from '../src/server/indexNow.ts'
import { createIndexNowRateLimit, IndexNowRateLimitError } from '../src/server/indexNowRateLimit.ts'
import { createIndexNowDispatchRequest, verifyIndexNowDispatchRequest, runScheduledIndexNow } from '../indexnow-dispatch.mjs'
import { indexNowMemory } from './fixtures/indexnow-memory.mjs'

const path = '/en/regions/seoul-11/jongno-gu-11110'
const secret = 'test-only-indexnow-signing-key-32-bytes-long'
const never = async () => { throw new Error('unexpected access') }
const check = async () => {}
const accepted = async paths => ({ submitted: paths.length, status: 200 })
const event = { toiletId: 177, revision: 2, action: 'UPSERT', catalogChanged: true }
const before = { detail: async () => null, district: async () => null }
async function ready(f) {
  const delivery = createIndexNowDelivery(f.bucket, f.now)
  await delivery.release(await delivery.prepare([event], [], before))
}

test('scheduled/authenticated dispatch resolves a saved intent and records remote receipt without cache key writes', async () => {
  const f = indexNowMemory(); await ready(f)
  const result = await dispatchIndexNow({ enabled: true, bucket: f.bucket, now: f.now, check,
    resolve: async () => [path], send: accepted })
  assert.equal(result.completed, 1); assert.equal(result.received, 1)
  assert.equal(result.outboxOutcome, 'received'); assert.equal(result.submissionStatus, 200)
  assert.equal(result.batchUrlCount, 1)
  assert.ok([...f.objects.keys()].every(key => key.startsWith('indexnow/')))
})

test('global CAS lease and ten-minute minimum prevent simultaneous or repeated drain requests', async () => {
  const f = indexNowMemory(); await ready(f)
  let sent = 0
  const options = { enabled: true, bucket: f.bucket, now: f.now, check,
    resolve: async () => [path], send: async paths => { sent++; return accepted(paths) } }
  const results = await Promise.all([dispatchIndexNow(options), dispatchIndexNow(options)])
  assert.equal(sent, 1)
  assert.ok(results.some(result => ['busy', 'waiting'].includes(result.state)))
  assert.equal((await dispatchIndexNow(options)).state, 'waiting')
})

test('global cursors survive new instances and eventually reach later pages of intents', async () => {
  const f = indexNowMemory(), delivery = createIndexNowDelivery(f.bucket, f.now)
  const events = Array.from({ length: 5 }, (_, i) => ({ ...event, toiletId: 177 + i }))
  await delivery.release(await delivery.prepare(events, [], before))
  let completed = 0
  for (let i = 0; i < 3; i++) {
    const result = await dispatchIndexNow({ enabled: true, bucket: f.bucket, now: f.now, check,
      resolve: async () => [path], send: accepted })
    completed += result.completed; f.advance(600_000)
  }
  assert.equal(completed, 5)
})

test('shared cooldown prevents all origin/submission work and keeps pending jobs intact', async () => {
  const f = indexNowMemory(); await ready(f)
  await assert.rejects(dispatchIndexNow({ enabled: true, bucket: f.bucket, now: f.now,
    check: async () => { throw new IndexNowRateLimitError(f.now() + 1_200_000) },
    resolve: never, send: never }), IndexNowRateLimitError)
  assert.equal(f.records('indexnow/intents/')[0].state, 'pending')
  const [control] = f.records('indexnow/control/')
  assert.equal(control.nextRunAt, f.now() + 1_200_000)
  assert.equal(control.lastRun.state, 'cooldown'); assert.equal(control.lastRun.outboxOutcome, 'none')
  assert.equal(control.lastRun.submissionStatus, null); assert.equal(control.lastRun.batchUrlCount, 0)
})

test('a shared pause discovered after claiming an intent survives until the next eligible tick', async () => {
  const f = indexNowMemory(); await ready(f)
  const retryAt = f.now() + 3_600_000
  const base = { enabled: true, bucket: f.bucket, now: f.now, resolve: never, send: never }
  let lookups = 0
  await assert.rejects(dispatchIndexNow({ ...base, check: async () => {
    if (f.records('indexnow/intents/')[0].state === 'leased') throw new IndexNowRateLimitError(retryAt)
  }, resolve: async () => { lookups++; return [] }, observe: never }), IndexNowRateLimitError)
  const [control] = f.records('indexnow/control/')
  assert.equal(control.nextRunAt, retryAt); assert.equal(control.leaseUntil, 0)
  assert.equal(control.lastRun.state, 'cooldown'); assert.equal(control.lastRun.deferred, 1)
  assert.equal(control.lastRun.submissionStatus, null); assert.equal(lookups, 0)
  assert.equal(f.records('indexnow/intents/')[0].attempts, 0)
  f.advance(600_000)
  assert.equal((await dispatchIndexNow({ ...base, check: never })).state, 'waiting')
  f.advance(retryAt - f.now())
  assert.equal((await dispatchIndexNow({ ...base, check, resolve: async () => [] })).completed, 1)
})

test('one intent backing off must not delay other eligible work', async () => {
  const f = indexNowMemory(); await ready(f)
  const base = { enabled: true, bucket: f.bucket, now: f.now, check, resolve: never, send: never }
  assert.equal((await dispatchIndexNow(base)).deferred, 1)
  f.advance(600_000)
  assert.equal((await dispatchIndexNow(base)).deferred, 1)
  assert.equal(f.records('indexnow/intents/')[0].dueAt, f.now() + 1_200_000)
  assert.equal(f.records('indexnow/control/')[0].nextRunAt, f.now() + 600_000)
  await createIndexNowOutbox(f.bucket, f.now).enqueue('unrelated', [path])
  f.advance(600_000)
  assert.equal((await dispatchIndexNow({ ...base, send: accepted })).received, 1)
})

test('429 and process restart keep queued URLs available for a later scheduled invocation', async () => {
  const f = indexNowMemory(); await ready(f)
  let calls = 0
  const base = { enabled: true, bucket: f.bucket, now: f.now, check, resolve: async () => [path] }
  const first = await dispatchIndexNow({ ...base, send: async () => {
    calls++; throw new IndexNowSubmissionError('http', 429, f.now() + 1_200_000)
  } })
  assert.equal(first.deferred, 1)
  f.advance(600_000)
  assert.equal((await dispatchIndexNow({ ...base, send: never })).state, 'waiting')
  f.advance(600_000)
  assert.equal((await dispatchIndexNow({ ...base, send: accepted })).received, 1)
  assert.equal(calls, 1)
})

test('a late 429 preserves one batch result across the next cron tick until the shared pause ends', async t => {
  const f = indexNowMemory(), start = f.now()
  t.mock.method(Date, 'now', f.now)
  const limiter = createIndexNowRateLimit(f.bucket, f.now)
  const queue = createIndexNowOutbox(f.bucket, f.now)
  for (let i = 0; i < 10; i++) await queue.enqueue('duplicate-' + i, [path])
  const list = f.bucket.list
  let scans = 0, requests = 0
  f.bucket.list = async options => { scans++; return list(options) }
  const send = paths => submitIndexNow(paths, async () => {
    requests++
    if (requests === 1) {
      f.advance(1_000)
      return new Response(null, { status: 429 })
    }
    return new Response(null, { status: 202 })
  }, never, limiter, 1)
  const options = { enabled: true, bucket: f.bucket, now: f.now, resolve: never, send, check: limiter.check }
  // Start the pause at the response, not at the start of preparation.
  await dispatchIndexNow({ ...options, send: paths => { f.advance(10_000); return send(paths) } })
  const [control] = f.records('indexnow/control/')
  assert.equal(control.nextRunAt, start + 1_811_000)
  assert.equal(control.lastRun.deferred, 10); assert.equal(control.lastRun.batchUrlCount, 1)
  assert.equal(control.lastRun.outboxOutcome, 'http'); assert.equal(control.lastRun.submissionStatus, 429)
  const scansBeforeWait = scans
  for (const tick of [600_000, 1_200_000, 1_800_000]) {
    f.advance(start + tick - f.now())
    assert.equal((await dispatchIndexNow(options)).state, 'waiting')
  }
  assert.deepEqual(f.records('indexnow/control/')[0], control)
  assert.equal(scans, scansBeforeWait); assert.equal(requests, 1)
  f.advance(11_000)
  const retry = await dispatchIndexNow(options)
  assert.equal(requests, 2); assert.equal(retry.received, 1); assert.equal(retry.batchUrlCount, 1)
  assert.equal(retry.outboxOutcome, 'received'); assert.equal(retry.submissionStatus, 202)
  for (const received of [2, 4, 3]) {
    f.advance(600_000)
    assert.equal((await dispatchIndexNow(options)).received, received)
  }
  assert.equal(requests, 5)
  assert.equal(f.records('indexnow/control/')[0].batchLimit, 10)
})

test('during a legacy pause only observations run, once per cron slot, preserving the delivery snapshot', async () => {
  const f = indexNowMemory(), nextRunAt = f.now() + 4 * 3_600_000
  const lastRun = { state: 'processed', submissionStatus: 429, deferred: 10 }
  const key = 'indexnow/control/v1/dispatch.json'
  await f.bucket.put(key, JSON.stringify({ schema: 1, leaseUntil: 0, nextRunAt, lastRun, intentCursor: '3', outboxCursor: '5' }))
  let calls = 0
  const stats = { checked: 2, changed: 0, failed: 0, pending: 254 }
  const options = { enabled: true, bucket: { ...f.bucket, list: never }, now: f.now, resolve: never, check: never,
    send: never, observe: async proceed => { assert.ok(proceed()); calls++; return stats } }
  const both = await Promise.all([dispatchIndexNow(options), dispatchIndexNow(options)])
  assert.equal(both.filter(r => r.state === 'observed').length, 1)
  assert.equal((await dispatchIndexNow(options)).state, 'waiting')
  assert.equal(calls, 1)
  f.advance(599_000)
  assert.equal((await dispatchIndexNow(options)).state, 'observed')
  assert.equal(calls, 2)
  const [control] = f.records(key)
  assert.deepEqual(control.lastRun, lastRun)
  assert.equal(control.nextRunAt, nextRunAt)
  assert.equal(control.intentCursor, '3'); assert.equal(control.outboxCursor, '5')
  assert.equal(control.batchLimit, 1)
  assert.deepEqual(control.lastObservation, { at: f.now(), elapsedMs: 0, state: 'observed', ...stats })
  f.advance(600_000)
  await assert.rejects(dispatchIndexNow({ ...options, observe: never }), /unexpected access/)
  const [after] = f.records(key)
  assert.equal(after.lastObservation.state, 'failed')
  assert.equal(after.leaseUntil, 0); assert.equal(after.nextRunAt, nextRunAt)
  assert.deepEqual(after.lastRun, lastRun)
  assert.equal((await dispatchIndexNow(options)).state, 'waiting')
})

test('repeated rejections do not starve comparisons and observations cannot submit', async () => {
  const f = indexNowMemory(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('waiting', [path])
  let observed = 0, calls = 0
  const options = { enabled: true, bucket: f.bucket, now: f.now, resolve: never, check,
    send: async () => { calls++; throw new IndexNowSubmissionError('http', 503) },
    observe: async () => { observed++ } }
  for (let i = 0; i < 4; i++) {
    await dispatchIndexNow(options)
    assert.equal(calls, Math.ceil((i + 1) / 2))
    assert.equal(observed, Math.floor((i + 1) / 2))
    f.advance(600_000)
  }
})

test('invalid adaptive dispatch settings fail closed', async () => {
  for (const fields of [{ nextObservationAt: -1 }, { batchLimit: 11 }, { batchLimit: 0 }, { observationOverdue: 1 }]) {
    const f = indexNowMemory()
    await f.bucket.put('indexnow/control/v1/dispatch.json', JSON.stringify({ schema: 1, leaseUntil: 0, nextRunAt: 0, ...fields }))
    await assert.rejects(dispatchIndexNow({ enabled: true, bucket: f.bucket, now: f.now, resolve: never,
      check: never, send: never, observe: never }), /Invalid IndexNow dispatch control/)
  }
})

test('different batches share backoff across restarts and resume the normal cadence upon receipt', async t => {
  const f = indexNowMemory()
  t.mock.method(Date, 'now', f.now)
  let requests = 0
  async function run(status) {
    const limiter = createIndexNowRateLimit(f.bucket, f.now)
    return dispatchIndexNow({ enabled: true, bucket: f.bucket, now: f.now, resolve: never, check: limiter.check,
      send: paths => submitIndexNow(paths, async () => {
        requests++
        return new Response(null, { status })
      }, never, limiter, 1) })
  }
  const queue = createIndexNowOutbox(f.bucket, f.now)
  for (let i = 0; i < 11; i++) await queue.enqueue('work-' + i, [path])
  assert.equal((await run(429)).deferred, 10)
  f.advance(30 * 60_000)
  const second = await run(429)
  assert.equal(second.submissionStatus, 429)
  assert.equal(second.deferred, 1)
  const next = f.now() + 60 * 60_000
  assert.equal(f.records('indexnow/control/')[0].nextRunAt, next)
  assert.equal(f.records('indexnow/v1/')[0].retryAt, next)
  await queue.enqueue('fresh', [path])
  f.advance(50 * 60_000)
  assert.equal((await run(200)).state, 'waiting')
  assert.equal(requests, 2)
  f.advance(10 * 60_000)
  assert.ok((await run(200)).received > 0)
  assert.equal(f.records('indexnow/control/')[0].nextRunAt, f.now() + 600_000)
  assert.equal(f.records('indexnow/v1/')[0].level, 0)
  f.advance(600_000)
  await queue.enqueue('after-reset', [path])
  assert.equal((await run(429)).submissionStatus, 429)
  assert.equal(f.records('indexnow/control/')[0].nextRunAt, f.now() + 30 * 60_000)
})

test('disabled preview dispatch cannot touch storage or emit requests', async () => {
  assert.equal((await dispatchIndexNow({ enabled: false, bucket: { get: never }, check: never,
    resolve: never, send: never })).state, 'disabled')
  assert.equal((await runScheduledIndexNow({ INDEXNOW_OUTBOX_ENABLED: 'true', SITE_INDEXABLE: 'false' }, never)).state, 'disabled')
})

test('cron signer uses path-bound expiring HMAC; missing, wrong, stale and cache-revalidation signatures are rejected', async () => {
  const now = 1_790_000_000_000
  assert.equal(await verifyIndexNowDispatchRequest(await createIndexNowDispatchRequest(secret, now), secret, now), true)
  assert.equal(await verifyIndexNowDispatchRequest(await createIndexNowDispatchRequest(secret, now), secret, now + 301_000), false)
  assert.equal(await verifyIndexNowDispatchRequest(await createIndexNowDispatchRequest(secret, now), secret + 'wrong', now), false)
  const copied = await createIndexNowDispatchRequest(secret, now)
  assert.equal(await verifyIndexNowDispatchRequest(new Request('https://geupddong.com/_internal/cache/revalidate',
    { method: 'POST', headers: copied.headers, body: '{}' }), secret, now), false)
  const tooLarge = await createIndexNowDispatchRequest(secret, now)
  assert.equal(await verifyIndexNowDispatchRequest(new Request(tooLarge.url,
    { method: 'POST', headers: tooLarge.headers, body: '{"extra":true}' }), secret, now), false)
  assert.equal(await verifyIndexNowDispatchRequest(new Request(copied.url, { method: 'POST', body: '{}' }), secret, now), false)
})

test('scheduled invocation calls the internal handler, not an external IndexNow endpoint', async () => {
  let requests = 0
  const env = { SITE_INDEXABLE: 'true', INDEXNOW_ENABLED: 'true', INDEXNOW_OUTBOX_ENABLED: 'true',
    CACHE_REVALIDATION_SECRET: secret }
  assert.equal((await runScheduledIndexNow(env, async request => {
    requests++
    assert.equal(await verifyIndexNowDispatchRequest(request, secret), true)
    return Response.json({ state: 'processed' })
  })).state, 'dispatched')
  assert.equal(requests, 1)
})

test('durable dispatcher single-attempt mode leaves retry policy to the persisted queue', async () => {
  let attempts = 0
  await assert.rejects(submitIndexNow([path], async () => {
    attempts++; return new Response('', { status: 503 })
  }, never, undefined, 1), error => error.status === 503)
  assert.equal(attempts, 1)
})
