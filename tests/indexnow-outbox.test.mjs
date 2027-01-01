import assert from 'node:assert/strict'
import test from 'node:test'
import { createIndexNowOutbox } from '../src/server/indexNowOutbox.ts'
import { IndexNowSubmissionError } from '../src/server/indexNow.ts'
import { IndexNowRateLimitError } from '../src/server/indexNowRateLimit.ts'
import { dispatchIndexNow } from '../src/server/indexNowDispatcher.ts'
import { indexNowMemory } from './fixtures/indexnow-memory.mjs'

const path = '/en/regions/seoul-11/jongno-gu-11110'
function fixture() {
  const objects = new Map()
  let sequence = 0
  let time = 1_000_000
  const bucket = {
    async get(key) {
      const value = objects.get(key)
      return value ? { etag: value.etag, json: async () => JSON.parse(value.body) } : null
    },
    async put(key, body, { onlyIf } = {}) {
      const current = objects.get(key)
      if (onlyIf?.etagDoesNotMatch === '*' && current || onlyIf?.etagMatches && current?.etag !== onlyIf.etagMatches)
        return null
      const value = { etag: String(++sequence), body }; objects.set(key, value); return value
    },
    async list({ prefix, limit, cursor }) {
      const keys = [...objects.keys()].filter(key => key.startsWith(prefix)).sort()
      const start = cursor ? Number(cursor) : 0
      return { objects: keys.slice(start, start + limit).map(key => ({ key })),
        truncated: start + limit < keys.length, cursor: String(start + limit) }
    },
  }
  return { bucket, objects, now: () => time, advance: ms => { time += ms },
    records: () => [...objects.values()].map(value => JSON.parse(value.body)) }
}
const options = { enabled: true, check: async () => {} }
const accepted = async paths => ({ submitted: paths.length, status: 200 })

// Concurrent requests share one simulated round trip. No network or wall-clock timers.
async function delayedOutbox(ms) {
  const f = indexNowMemory(), queue = createIndexNowOutbox(f.bucket, f.now)
  for (let i = 0; i < 10; i++) await queue.enqueue('batch-' + i, [path])
  const peaks = { get: 0, leased: 0, pending: 0, received: 0 }
  let inflight = 0
  for (const operation of ['get', 'put']) {
    const original = f.bucket[operation]
    f.bucket[operation] = async (key, ...args) => {
      if (!key.startsWith('indexnow/outbox/')) return original(key, ...args)
      const state = operation === 'get' ? operation : JSON.parse(args[0]).state
      if (inflight === 0) f.advance(ms)
      peaks[state] = Math.max(peaks[state], ++inflight)
      await Promise.resolve()
      inflight--
      return original(key, ...args)
    }
  }
  return { ...f, peaks, run: send => dispatchIndexNow({ ...options, bucket: f.bucket, now: f.now, send,
    resolve: async () => { throw new Error('no intents') } }) }
}

test('ten slow claims fit the dispatch deadline without multiplying submissions or unbounded R2 work', async () => {
  const f = await delayedOutbox(800), start = f.now(), calls = []
  const result = await f.run(async paths => {
    calls.push({ elapsed: f.now() - start, paths })
    return accepted(paths)
  })
  // Ten serial GET + PUT pairs would take 16s before the 15s send cutoff.
  assert.deepEqual(calls, [{ elapsed: 4800, paths: [path] }])
  assert.deepEqual(f.peaks, { get: 4, leased: 4, pending: 0, received: 4 })
  assert.equal(f.now() - start, 7200)
  assert.equal(result.received, 10)
  assert.equal(result.outboxBudgetLimited, false)
})

test('a slow first wave sends the ready jobs first, then resumes the untouched tail', async () => {
  const f = await delayedOutbox(4_000), result = await f.run(accepted)
  assert.equal(result.outboxBudgetLimited, true)
  assert.equal(result.received, 4)
  assert.equal(result.outboxScanned, 4)
  assert.equal(f.records('indexnow/outbox/').filter(job => job.state === 'pending' && job.attempts === 0).length, 6)
  f.advance(600_000)
  assert.equal((await f.run(accepted)).received, 4)
  f.advance(600_000)
  assert.equal((await f.run(accepted)).received, 2)
  assert.ok(f.records('indexnow/outbox/').every(job => job.attempts === 1 && job.state === 'received'))
})

test('a timeout during a wave prevents sending and returns only owned leases without spending attempts', async () => {
  const f = await delayedOutbox(8_000)
  let calls = 0
  const result = await f.run(async paths => { calls++; return accepted(paths) })
  assert.equal(calls, 0)
  assert.equal(result.deferred, 4)
  assert.equal(f.peaks.pending, 4)
  assert.ok(f.records('indexnow/outbox/').every(job => job.state === 'pending' && job.attempts === 0))
})

test('a failed receipt waits for sibling writes before releasing the dispatcher lease', async () => {
  const f = await delayedOutbox(0), put = f.bucket.put
  let saving = 0, settled = 0
  f.bucket.put = async (key, body, opts) => {
    if (JSON.parse(body).state === 'received') {
      if (++saving === 1) throw new Error('write failed')
      await new Promise(resolve => setImmediate(resolve))
      settled++
    }
    if (key.startsWith('indexnow/control/') && JSON.parse(body).leaseUntil === 0) assert.equal(settled, 9)
    return put(key, body, opts)
  }
  await assert.rejects(f.run(accepted), /write failed/)
  assert.equal(settled, 9)
  assert.equal(f.records('indexnow/outbox/').filter(job => job.state === 'received').length, 9)
  assert.equal(f.records('indexnow/outbox/').filter(job => job.state === 'leased').length, 1)
})

test('enqueue filters private and numeric paths, deduplicates and never touches visitor cache keys', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  assert.deepEqual(await queue.enqueue('one', ['/admin', '/toilet/177']), { queued: false })
  await queue.enqueue('one', [path, path, '/api/private'])
  assert.deepEqual(await queue.enqueue('one', [path]), { queued: false })
  assert.ok([...f.objects.keys()].every(key => key.startsWith('indexnow/outbox/v1/')))
  assert.deepEqual(f.records()[0].paths, [path])
  await assert.rejects(queue.enqueue('one', ['/en/regions/seoul-11/jung-gu-11140']), /identity reused/)
})

test('received jobs survive restarts and duplicate event deliveries do not resubmit; new revisions remain separate', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('event:1', [path])
  assert.equal((await queue.drain(accepted, options)).received, 1)
  const restarted = createIndexNowOutbox(f.bucket, f.now)
  await restarted.enqueue('event:1', [path])
  assert.equal((await restarted.drain(() => { throw new Error('duplicate') }, options)).received, 0)
  await restarted.enqueue('event:2', [path])
  assert.equal((await restarted.drain(accepted, options)).received, 1)
})

test('429 persists Retry-After, survives restart and sends only after the due time', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  const due = f.now() + 1_200_000
  assert.equal((await queue.drain(async () => { throw new IndexNowSubmissionError('http', 429, due) }, options)).deferred, 1)
  const restarted = createIndexNowOutbox(f.bucket, f.now)
  assert.equal((await restarted.drain(() => { throw new Error('too soon') }, options)).received, 0)
  f.advance(1_200_000)
  assert.equal((await restarted.drain(accepted, options)).received, 1)
})

test('repeated HTTP 429 preserves the failure budget, including a job on its last attempt', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  const timeout = async () => { throw new IndexNowSubmissionError('timeout') }
  for (let i = 0; i < 7; i++) {
    assert.equal((await queue.drain(timeout, options)).deferred, 1)
    f.advance(f.records()[0].dueAt - f.now())
  }
  for (let i = 0; i < 9; i++) {
    const retryAt = f.now() + 1_800_000
    const restarted = createIndexNowOutbox(f.bucket, f.now)
    const result = await restarted.drain(async () => { throw new IndexNowSubmissionError('http', 429, retryAt) }, options)
    assert.deepEqual(result.batch, { outcome: 'http', status: 429, urlCount: 1, retryAt })
    assert.equal(result.deferred, 1)
    const [job] = f.records()
    assert.equal(job.attempts, 7)
    assert.equal(job.status, 429)
    assert.equal(job.state, 'pending')
    assert.equal(job.dueAt, retryAt)
    f.advance(retryAt - f.now())
  }
  assert.equal((await queue.drain(timeout, options)).blocked, 1)
  assert.equal(f.records()[0].attempts, 8)
})

test('preview disabled and common cooldown prevent scanning and outbound requests', async () => {
  const unexpected = async () => { throw new Error('unexpected access') }
  const queue = createIndexNowOutbox({ list: unexpected, get: unexpected, put: unexpected })
  assert.equal((await queue.drain(unexpected, { enabled: false, check: unexpected })).received, 0)
  await assert.rejects(queue.drain(unexpected, { enabled: true,
    check: async () => { throw new IndexNowRateLimitError(Date.now() + 600_000) } }), IndexNowRateLimitError)
})

test('concurrent consumers claim once and deduplicate URLs across distinct events', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path]); await queue.enqueue('two', [path])
  const sent = []
  const send = async paths => { sent.push(paths); return accepted(paths) }
  await Promise.all([queue.drain(send, options), createIndexNowOutbox(f.bucket, f.now).drain(send, options)])
  assert.deepEqual(sent, [[path]])
  assert.ok(f.records().every(job => job.state === 'received'))
})

test('crash after remote receipt leaves a recoverable lease, not an erased job', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  const put = f.bucket.put
  f.bucket.put = async (key, body, options) => {
    if (JSON.parse(body).state === 'received') throw new Error('storage unavailable')
    return put(key, body, options)
  }
  await assert.rejects(queue.drain(accepted, options), /storage unavailable/)
  f.bucket.put = put
  assert.equal(f.records()[0].state, 'leased')
  assert.equal((await queue.drain(accepted, options)).received, 0)
  f.advance(120_000)
  assert.equal((await queue.drain(accepted, options)).received, 1)
})

test('permanent rejection is retained for inspection; 202 records receipt, not indexation', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  assert.equal((await queue.drain(async () => { throw new IndexNowSubmissionError('http', 422) }, options)).blocked, 1)
  assert.equal(f.records()[0].state, 'blocked')
  await queue.enqueue('two', [path])
  assert.equal((await queue.drain(async paths => ({ submitted: paths.length, status: 202 }), options)).received, 1)
  assert.equal(f.records().find(job => job.state === 'received').status, 202)
})

test('cursor reaches later jobs without repeatedly scanning the first page', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path]); await queue.enqueue('two', [path]); await queue.enqueue('three', [path])
  let cursor, total = 0
  do {
    const result = await queue.drain(accepted, { ...options, limit: 1, cursor })
    cursor = result.cursor; total += result.received
  } while (cursor)
  assert.equal(total, 3)
})

test('a probe claims one eligible job and resumes the same page until all jobs are visited', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  for (let i = 0; i < 7; i++) await queue.enqueue('probe-' + i, [path])
  let cursor
  for (const [i, scanned] of [1, 2, 3, 1, 2, 3, 1].entries()) {
    const result = await queue.drain(accepted, { ...options, limit: 3, claimLimit: 1, cursor })
    assert.equal(result.scanned, scanned)
    assert.equal(result.received, 1)
    assert.equal(result.attempted, 1)
    assert.equal(f.records().filter(job => job.state === 'pending' && job.attempts === 0).length, 6 - i)
    cursor = result.cursor
  }
  assert.equal(cursor, undefined)
  assert.ok(f.records().every(job => job.state === 'received' && job.attempts === 1))
  for (const claimLimit of [0, 1.5, 11]) {
    await assert.rejects(queue.drain(accepted, { ...options, claimLimit }), /Invalid outbox claim limit/)
  }
})

test('transient failures back off and exhausted work remains blocked rather than deleted', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  for (let attempt = 1; attempt <= 8; attempt++) {
    const result = await queue.drain(async () => { throw new IndexNowSubmissionError('timeout') }, options)
    const job = f.records()[0]
    assert.equal(job.attempts, attempt)
    assert.equal(attempt === 8 ? result.blocked : result.deferred, 1)
    f.advance(job.dueAt - f.now())
  }
  assert.equal(f.records()[0].state, 'blocked')
  assert.equal((await queue.drain(() => { throw new Error('exhausted') }, options)).received, 0)
})

test('lease ownership changes cannot be overwritten by an older consumer receipt', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  const result = await queue.drain(async paths => {
    const [key, value] = [...f.objects][0]
    f.objects.set(key, { ...value, etag: 'new-owner' })
    return accepted(paths)
  }, options)
  assert.equal(result.received, 0)
  assert.equal(f.records()[0].state, 'leased')
})

test('a cooldown starting after claims defers the jobs without an outbound request', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  let checks = 0
  const result = await queue.drain(() => { throw new Error('must not send') }, {
    enabled: true, check: async () => {
      if (++checks === 2) throw new IndexNowRateLimitError(f.now() + 1_800_000)
    },
  })
  assert.equal(result.deferred, 1)
  assert.equal(f.records()[0].dueAt, f.now() + 1_800_000)
  assert.equal(f.records()[0].attempts, 0)
})

test('corrupted records and enqueue storage failures are surfaced, never acknowledged as saved', async () => {
  const f = fixture(), queue = createIndexNowOutbox(f.bucket, f.now)
  await queue.enqueue('one', [path])
  const [key, value] = [...f.objects][0]
  f.objects.set(key, { ...value, body: JSON.stringify({ ...JSON.parse(value.body), paths: ['/admin'] }) })
  await assert.rejects(queue.drain(() => { throw new Error('must not send') }, options), /Invalid IndexNow outbox/)
  f.bucket.put = async () => { throw new Error('storage unavailable') }
  await assert.rejects(queue.enqueue('two', [path]), /storage unavailable/)
})
