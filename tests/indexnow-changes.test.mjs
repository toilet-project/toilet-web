import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { generateStaticDigests } from '../scripts/indexnow-content.mjs'
import { indexNowMemory } from './fixtures/indexnow-memory.mjs'
import { createIndexNowChanges } from '../src/server/indexNowChanges.ts'
import { indexNowContent } from '../src/server/indexNowContent.ts'
import { indexNowUrls, isIndexNowStaticPath } from '../src/server/indexNow.ts'
import { directoryHashes, indexNowDigest } from '../src/server/indexNowDelivery.ts'
import { regionDirectoryEntries } from '../src/lib/regionDirectory.ts'
import { createIndexNowOutbox } from '../src/server/indexNowOutbox.ts'
import { dispatchIndexNow } from '../src/server/indexNowDispatcher.ts'
import { allDistricts } from '../src/lib/regions.ts'

const allow = () => true
const noop = async () => {}
const never = async () => { throw new Error('unexpected call') }
const all = allDistricts().map(area => area.code)
const pending = 'indexnow/changes/v1/pending.json'
const a = 'a'.repeat(64), b = 'b'.repeat(64)
const first = { id: 123, name: '모의 시설', latitude: 37, longitude: 127, translations: { en: { name: 'Sample', roadAddress: 'Test road' } } }
const current = { ...first, name: '새 모의 시설' }
const pages = { '/': a, '/policies/terms': b }
function setup(t) {
  const env = { ...process.env }
  t.after(() => { process.env = env })
  Object.assign(process.env, { SITE_INDEXABLE: 'true', INDEXNOW_ENABLED: 'true', INDEXNOW_OUTBOX_ENABLED: 'true',
    INDEXNOW_EXTENDED_CHANGES_ENABLED: 'true' })
  const f = indexNowMemory()
  return { ...f, changes: createIndexNowChanges(f.bucket, f.now), jobs: () => f.records('indexnow/outbox/'),
    remaining: () => JSON.parse(f.objects.get(pending).body).items }
}

test('generated fingerprints cover the public home, three Korean policies and only canonical atlas routes', async () => {
  const expected = await generateStaticDigests()
  const actual = await readFile(new URL('../src/server/indexNowContent.ts', import.meta.url), 'utf8')
  assert.equal(actual.replaceAll('\r\n', '\n'), expected, 'Run node scripts/indexnow-content.mjs to refresh body digests')
  const paths = Object.keys(indexNowContent)
  assert.ok(paths.length > 100)
  assert.ok(paths.every(isIndexNowStaticPath))
  assert.equal(indexNowUrls(paths, true).length, paths.length)
  assert.ok(['/', '/policies/terms', '/policies/privacy', '/policies/location', '/regions', '/en/regions/seoul-11']
    .every(path => paths.includes(path)))
  assert.deepEqual(indexNowUrls(['/map', '/login', '/account', '/policies/all', '/en', '/en/policies/terms',
    '/regions/', '/en/regions/mismatch-11', '/api', '/?debug=1', '/admin','//invalid/'], true), [])
})

test('extended mode is independent, requires production gates and leaves previously queued work paused', async t => {
  const { changes, bucket, now, jobs } = setup(t)
  const queue = createIndexNowOutbox(bucket, now)
  await queue.enqueue('home', ['/'])
  await changes.district(all[0], null, async () => [first])
  await changes.district(all[0], null, async () => [current])
  for (const flag of ['SITE_INDEXABLE', 'INDEXNOW_ENABLED', 'INDEXNOW_OUTBOX_ENABLED', 'INDEXNOW_EXTENDED_CHANGES_ENABLED']) {
    process.env[flag] = 'false'
    assert.deepEqual(indexNowUrls(['/']), [])
    assert.equal(await changes.observe(never, allow, pages), undefined)
    assert.equal((await queue.drain(never, { enabled: true, check: noop })).attempted, 0)
    assert.equal(jobs()[0].attempts, 0)
    process.env[flag] = 'true'
  }
  assert.equal((await queue.drain(async paths => ({ status: 200, submitted: paths.length }),
    { enabled: true, check: noop })).received, 2)
})

test('first measurement sends nothing, unchanged builds do nothing and real changes can safely recur', async t => {
  const { changes, jobs } = setup(t)
  const observe = snapshot => changes.observe(async () => [], allow, snapshot)
  await observe(pages)
  await observe(pages)
  assert.equal(jobs().length, 0)
  for (const next of [b, a, b]) await observe({ ...pages, '/': next })
  assert.equal(jobs().length, 3)
  assert.ok(jobs().every(job => JSON.stringify(job.paths) === '["/"]'))
  await observe({ '/': b, '/policies/terms': a })
  assert.deepEqual(jobs().at(-1).paths, ['/policies/terms'])
})

test('static changes are partitioned and crash-safe before advancing the comparison baseline', async t => {
  const { changes, bucket, jobs } = setup(t)
  await changes.observe(async () => [], allow)
  const next = Object.fromEntries(Object.keys(indexNowContent).map(path => [path, a]))
  const put = bucket.put
  bucket.put = (key, ...args) => key.endsWith('static.json') ? Promise.reject(new Error('temporarily offline')) : put(key, ...args)
  await assert.rejects(changes.observe(async () => [], allow, next), /offline/)
  bucket.put = put
  await changes.observe(async () => [], allow, next)
  assert.equal(jobs().length, 2)
  assert.ok(jobs().every(job => job.paths.length <= 100))
  assert.equal(jobs().flatMap(job => job.paths).length, Object.keys(indexNowContent).length)
})

test('unchanged directory links retain their previous hash and eligibility changes affect only that language', async () => {
  const before = await directoryHashes([first], '11110')
  const [{ id, name, href }] = regionDirectoryEntries([first], 'en')
  assert.equal(before.en, await indexNowDigest(JSON.stringify([{ id, name, href }])))
  const after = await directoryHashes([{ ...first, translations: { en: { name: 'Sample' } } }], '11110')
  assert.deepEqual(Object.keys(before).filter(locale => before[locale] !== after[locale]), ['en'])
})

test('district cache miss uses only previously verified hashes, skipping duplicate and failed observations', async t => {
  const { changes, jobs, objects } = setup(t)
  await changes.district('11110', null, async () => [first])
  assert.equal(jobs().length, 0)
  assert.ok(![...objects.values()].some(entry => entry.body.includes(first.name)))
  await assert.rejects(changes.district('11110', null, never))
  assert.equal(jobs().length, 0)
  await changes.district('11110', null, async () => [current])
  const before = await directoryHashes([first], '11110')
  await changes.district('11110', before, async () => [current])
  assert.equal(jobs().length, 1)
  assert.equal(jobs()[0].paths.length, 5)
  assert.ok(!jobs()[0].paths.some(path => path.startsWith('/en/')))
  await changes.district('11140', before, async () => [])
  assert.equal(jobs().length, 2)
})

test('a delayed district intent after a sweep uses its before-image exactly once per changed language', async t => {
  const { changes, jobs, bucket, now } = setup(t)
  const code = all[0]
  const before = await directoryHashes([first], code)
  const load = async () => [current]
  const firstSweep = await changes.observe(load, allow, pages)
  assert.deepEqual(firstSweep, { checked: 2, changed: 0, failed: 0, pending: all.length - 2 })
  assert.equal(jobs().length, 0)
  const restarted = createIndexNowChanges(bucket, now)
  assert.equal(await restarted.district(code, null, load), 0)
  assert.equal(await restarted.district(code, before, load), 5)
  assert.equal(await restarted.district(code, before, load), 0)
  assert.equal(jobs().length, 1)
  assert.ok(jobs()[0].paths.every(path => !path.startsWith('/en/')))
})

test('a later sweep and a delayed before-image cover different languages without double notification', async t => {
  const { changes, jobs } = setup(t)
  const code = all[0]
  const before = await directoryHashes([first], code)
  const latest = { ...current, translations: { en: { name: 'Sample' } } }
  await changes.district(code, null, async () => [current])
  const result = await changes.observe(async () => [latest], allow, pages)
  assert.equal(result.changed, 1)
  assert.equal(await changes.district(code, before, async () => [latest]), 5)
  assert.equal(jobs().length, 2)
  assert.equal(new Set(jobs().flatMap(job => job.paths)).size, 6)
})

test('retrying a delayed before-image after a failed baseline commit reuses the same job', async t => {
  const { changes, jobs, bucket } = setup(t)
  const code = all[0]
  const before = await directoryHashes([first], code)
  const load = async () => [current]
  await changes.observe(load, allow, pages)
  const put = bucket.put
  bucket.put = (key, ...args) => key.endsWith(code + '.json') ? Promise.resolve(null) : put(key, ...args)
  await assert.rejects(changes.district(code, before, load), /contention/)
  bucket.put = put
  await changes.district(code, before, load)
  assert.equal(jobs().length, 1)
})

test('a sweep counts both static and district URLs and reports partial progress within budget', async t => {
  const { changes, jobs } = setup(t)
  const next = { ...pages, '/': b }
  await changes.district(all[0], null, async () => [first])
  let checks = 0
  assert.deepEqual(await changes.observe(never, () => ++checks === 1, pages),
    { checked: 0, failed: 0, changed: 0, pending: null })
  assert.deepEqual(await changes.observe(async () => [current], allow, next),
    { checked: 2, failed: 0, changed: 6, pending: all.length - 2 })
  assert.equal(jobs().flatMap(job => job.paths).length, 6)
})

test('broad sweeps are bounded, preserve concurrent marks and leave failures at the tail', async t => {
  const { changes, remaining, jobs, objects } = setup(t)
  await changes.mark(null)
  assert.equal(remaining().length, all.length)
  assert.equal(await changes.observe(never, () => false, pages), undefined)
  assert.equal(objects.size, 1)
  const calls = []
  const result = await changes.observe(async code => {
    calls.push(code)
    if (code === all[0]) throw new Error('temporary failure')
    return []
  }, allow, pages)
  assert.deepEqual(result, { checked: 2, changed: 0, failed: 1, pending: all.length - 1 })
  assert.equal(calls.length, 2)
  assert.deepEqual(remaining(), [...all.slice(2), all[0]])
  const conflict = await changes.observe(async code => {
    if (code === all[2]) await changes.mark([all[2], all[1]])
    return []
  }, allow, pages)
  assert.deepEqual(conflict, { checked: 2, changed: 0, failed: 0, pending: null })
  assert.deepEqual(remaining(), [...all.slice(2), all[0], all[1]])
  assert.equal(jobs().length, 0)
  await assert.rejects(changes.mark(['00000']))
})

test('a day-long 429 allows a complete first sweep and persists subsequent changes with no early submission', async t => {
  const { bucket, now, advance, jobs, remaining, records } = setup(t)
  const read = async code => { seen.add(code); return [] }
  const seen = new Set()
  const start = now(), retryAt = start + 86_400_000
  const control = () => records('indexnow/control/')[0]
  const sender = { enabled: true, bucket, now, check: never, send: never, resolve: never }
  await bucket.put('indexnow/control/v1/dispatch.json', JSON.stringify({
    schema: 1, leaseUntil: 0, nextRunAt: retryAt, lastRun: { submissionStatus: 429 },
  }))
  const run = snapshot => dispatchIndexNow({ ...sender, observe: proceed =>
    createIndexNowChanges(bucket, now).observe(read, proceed, snapshot) })
  for (let i = 0; i < Math.ceil(all.length / 2); i++) {
    assert.equal((await run(indexNowContent)).state, 'observed')
    assert.equal(control().nextRunAt, retryAt)
    assert.equal(control().lastRun.submissionStatus, 429)
    advance(600_000)
  }
  assert.equal(seen.size, all.length)
  assert.deepEqual(remaining(), [])
  assert.equal(jobs().length, 0)
  const updated = { ...indexNowContent, '/': b }
  await run(updated)
  assert.equal(control().lastObservation.changed, 1)
  advance(600_000)
  await run(updated)
  assert.equal(control().lastObservation.changed, 0)
  assert.equal(jobs().length, 1)
  assert.equal(jobs()[0].state, 'pending')
  advance(retryAt - now())
  const result = await dispatchIndexNow({ ...sender, check: noop, send: async paths => {
    assert.deepEqual(paths, ['/'])
    return { submitted: 1, status: 202 }
  } })
  assert.equal(result.received, 1)
})

test('the dispatch lease, remaining time and unexpected failures gate extended comparisons', async t => {
  const { bucket, now, advance } = setup(t)
  let calls = 0
  const options = { bucket, now, enabled: true, send: never, resolve: never, check: noop, observe: async () => { calls++ } }
  await dispatchIndexNow(options)
  await dispatchIndexNow(options)
  assert.equal(calls, 1)
  advance(600_000)
  await dispatchIndexNow({ ...options, check: async () => { advance(12_000) } })
  assert.equal(calls, 1)
  advance(600_000)
  await dispatchIndexNow({ ...options, check: never })
  assert.equal(calls, 2)
  advance(600_000)
  await assert.rejects(dispatchIndexNow({ ...options, check: never }))
  assert.equal(calls, 2)
})
