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
    await changes.observe(never, allow, never, pages)
    assert.equal((await queue.drain(never, { enabled: true, check: noop })).attempted, 0)
    assert.equal(jobs()[0].attempts, 0)
    process.env[flag] = 'true'
  }
  assert.equal((await queue.drain(async paths => ({ status: 200, submitted: paths.length }),
    { enabled: true, check: noop })).received, 2)
})

test('first measurement sends nothing, unchanged builds do nothing and real changes can safely recur', async t => {
  const { changes, jobs } = setup(t)
  const observe = snapshot => changes.observe(async () => [], allow, noop, snapshot)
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
  await changes.observe(async () => [], allow, noop)
  const next = Object.fromEntries(Object.keys(indexNowContent).map(path => [path, a]))
  const put = bucket.put
  bucket.put = (key, ...args) => key.endsWith('static.json') ? Promise.reject(new Error('temporarily offline')) : put(key, ...args)
  await assert.rejects(changes.observe(async () => [], allow, noop, next), /offline/)
  bucket.put = put
  await changes.observe(async () => [], allow, noop, next)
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

test('broad sweeps are bounded, preserve concurrent marks and leave failures at the tail', async t => {
  const { changes, remaining, jobs, objects } = setup(t)
  await changes.mark(null)
  assert.equal(remaining().length, all.length)
  await changes.observe(never, () => false, never, pages)
  assert.equal(objects.size, 1)
  const calls = []
  await changes.observe(async code => {
    calls.push(code)
    if (code === all[0]) throw new Error('temporary failure')
    return []
  }, allow, noop, pages)
  assert.equal(calls.length, 2)
  assert.deepEqual(remaining(), [...all.slice(2), all[0]])
  await changes.observe(async code => {
    if (code === all[2]) await changes.mark([all[2], all[1]])
    return []
  }, allow, noop, pages)
  assert.deepEqual(remaining(), [...all.slice(2), all[0], all[1]])
  assert.equal(jobs().length, 0)
  await assert.rejects(changes.mark(['00000']))
})

test('the dispatch lease, remaining time and cooldown gate extended comparisons', async t => {
  const { bucket, now, advance } = setup(t)
  let calls = 0
  const options = { bucket, now, enabled: true, send: never, resolve: never, check: noop, observe: async () => { calls++ } }
  await dispatchIndexNow(options)
  await dispatchIndexNow(options)
  assert.equal(calls, 1)
  advance(600_000)
  await dispatchIndexNow({ ...options, check: async () => { advance(12_000) } })
  advance(600_000)
  await assert.rejects(dispatchIndexNow({ ...options, check: never }))
  assert.equal(calls, 1)
})
