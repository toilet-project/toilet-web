import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { homeBootstrap } from '../src/lib/homeBootstrap.ts'
import { takeHomePosition, takeHomeRanking, takeHomePopular, cancelHomeStartup } from '../src/lib/homeStartup.ts'
import { findNearestToilets } from '../src/lib/homeNearest.ts'
import { restoreAnonymousRanking, saveAnonymousRanking, restoreDistrict, saveDistrict,
  clearDistrict, clearAnonymousRanking } from '../src/lib/homePublicCache.ts'

const coords = { latitude: 37.6543, longitude: 127.0568, accuracy: 30 }
const flush = () => new Promise(resolve => setImmediate(resolve))
function setup(t, stall = false) {
  const storage = new Map()
  globalThis.sessionStorage = {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  }
  globalThis.window = new EventTarget()
  t.after(() => {
    clearDistrict()
    clearAnonymousRanking()
    delete globalThis.window
    delete globalThis.sessionStorage
  })
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 200_000 })
  const permission = Object.assign(new EventTarget(), { state: 'granted' })
  const calls = [], fixes = []
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    if (stall && url === '/api/map-viewport') {
      stall = false
      return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)))
    }
    const points = [1, 2, 3].map(id => [id, 37.654 + id / 1000, 127.057])
    return Response.json({ points, toilets: points.map(([id, latitude, longitude]) =>
      ({ id, latitude, longitude, name: 'Place ' + id })) })
  })
  const run = (hidden = false, href, homeDistrictCode, origin = 'https://preview.geupddong.com') => runInNewContext(homeBootstrap, {
    navigator: { permissions: { query: async () => permission }, geolocation: {
      getCurrentPosition: (ok, fail, options) => fixes.push({ ok, fail, options }),
    } },
    document: {
      hidden,
      querySelector: selector => selector === 'meta[name="home-districts"]' && href ? { content: href } : null,
    }, location: { origin }, homeDistrictCode,
    window, fetch, AbortController, Date, setTimeout, clearTimeout, sessionStorage,
  })
  return { run, storage, permission, fixes, calls, tick: ms => t.mock.timers.tick(ms) }
}

test('only a visible grant loads the district asset before the first fix', async t => {
  const { run, fixes, calls } = setup(t)
  const file = '/home-districts/0123456789abcdef.json'
  run(true, file)
  assert.equal(window.__homeDistricts, undefined)
  run(false, file)
  await flush()
  assert.ok(await window.__homeDistricts)
  assert.equal(fixes.length, 1)
  assert.deepEqual(calls.map(row => row.url), ['/api/home-preview?ranking=1', file])
  assert.equal(calls[1].options.credentials, 'omit')
})

test('ignores a foreign district asset without delaying the location fix', async t => {
  const { run, fixes, calls } = setup(t)
  run(false, 'https://invalid.example/home-districts/0123456789abcdef.json')
  await flush()
  assert.equal(window.__homeDistricts, undefined)
  assert.equal(fixes.length, 1)
  assert.deepEqual(calls.map(row => row.url), ['/api/home-preview?ranking=1'])
})

const districtFile = '/home-districts/0123456789abcdef.json'
const districtUrl = '/api/home-preview?sigunguCode=11350'
const districtCalls = calls => calls.filter(row => row.url.includes('sigunguCode'))

for (const preview of [true, false]) test('the public popular list starts once and matches the exact target, preview=' + preview, async t => {
  const { run, fixes, calls } = setup(t)
  run(false, districtFile, (_, lng, lat) => lng === coords.longitude && lat === coords.latitude ? '11350' : null,
    preview ? undefined : 'https://geupddong.com')
  await flush()
  assert.equal(districtCalls(calls).length, 0)
  fixes[0].ok({ coords, timestamp: Date.now() })
  await flush()
  const url = preview ? districtUrl : 'https://api.geupddong.com/api/v1/toilets/popular?sigunguCode=11350'
  assert.deepEqual(districtCalls(calls).map(call => call.url), [url])
  const { options } = districtCalls(calls)[0]
  assert.equal(options.credentials, 'omit')
  assert.equal(options.cache, 'no-store')
  const reader = new AbortController()
  assert.ok(await takeHomePopular(url, reader.signal).response)
  assert.equal(takeHomePopular(url, reader.signal), undefined)
  reader.abort()
  assert.equal(options.signal.aborted, true)
})

for (const reason of ['cached', 'claimed', 'revoke', 'invalid', 'change', 'hidden', 'expired', 'cancel']) {
  test('popular startup avoids duplicates and stale results on ' + reason, async t => {
    const { run, fixes, calls, permission, tick } = setup(t)
    const signal = new AbortController().signal
    if (reason === 'cached') saveDistrict('11350', { views: [], likes: [], reviews: [] }, Infinity)
    run(false, districtFile, () => reason === 'invalid' ? '11350&extra=1' : '11350')
    await flush()
    if (reason === 'claimed') assert.equal(takeHomePopular(districtUrl, signal), undefined)
    fixes[0].ok({ coords, timestamp: Date.now() })
    if (reason === 'revoke') {
      permission.state = 'denied'
      permission.dispatchEvent(new Event('change'))
    }
    if (reason === 'hidden') window.dispatchEvent(new Event('pagehide'))
    await flush()
    const started = ['change', 'expired', 'cancel'].includes(reason)
    assert.equal(districtCalls(calls).length, Number(started))
    if (reason === 'expired') tick(10_001)
    if (reason === 'cancel') cancelHomeStartup()
    assert.equal(takeHomePopular(reason === 'change' ? districtUrl.replace('11350', '30170') : districtUrl, signal), undefined)
    if (started) assert.ok(districtCalls(calls)[0].options.signal.aborted)
  })
}

test('a granted location starts a rounded viewport while scripts load and is consumed exactly once', async t => {
  const { run, fixes, calls, storage } = setup(t)
  run()
  await flush()
  assert.equal(fixes.length, 1)
  assert.equal(fixes[0].options.maximumAge, 15000)
  fixes[0].ok({ coords, timestamp: Date.now() })
  assert.equal((await takeHomePosition().fix).coords, coords)
  assert.equal(takeHomePosition(), undefined)
  const signal = new AbortController().signal
  assert.ok(await takeHomeRanking(signal).response)
  assert.equal(takeHomeRanking(signal), undefined)
  const result = await findNearestToilets(coords, 'ko', signal)
  assert.deepEqual(result.map(row => row.id), [1, 2, 3])
  assert.deepEqual(calls.map(row => row.url), ['/api/home-preview?ranking=1', '/api/map-viewport'])
  assert.equal(calls[1].options.priority, 'high')
  for (const { options } of calls) assert.equal(options.credentials, 'omit')
  assert.doesNotMatch(calls[1].options.body, /37\.6543|127\.0568|accuracy/)
  assert.equal(storage.size, 0)
})

for (const early of [true, false]) test('one stalled nearby read is replaced once, early=' + early, async t => {
  const { run, fixes, calls, tick } = setup(t, true)
  if (early) {
    run()
    await flush()
    fixes[0].ok({ coords, timestamp: Date.now() })
    tick(300)
  }
  const result = findNearestToilets(coords, 'ko', new AbortController().signal)
  await flush()
  const original = calls.at(-1)
  tick(early ? 2199 : 2499)
  assert.equal(original.options.signal.aborted, false)
  tick(1)
  assert.deepEqual((await result).map(row => row.id), [1, 2, 3])
  assert.equal(original.options.signal.aborted, true)
  assert.equal(calls.at(-1).options.body, original.options.body)
  assert.equal(calls.filter(row => row.url === '/api/map-viewport').length, 2)
})

test('revoking access while waiting never retries the cancelled viewport', async t => {
  const { run, fixes, calls, permission, tick } = setup(t, true)
  run()
  await flush()
  fixes[0].ok({ coords, timestamp: Date.now() })
  const result = findNearestToilets(coords, 'ko', new AbortController().signal)
  await flush()
  permission.state = 'denied'
  permission.dispatchEvent(new Event('change'))
  await assert.rejects(result)
  tick(5000)
  assert.equal(calls.filter(row => row.url === '/api/map-viewport').length, 1)
})

for (const state of ['denied', 'prompt']) test(state + ' never asks for location or opens a viewport', async t => {
  const { run, fixes, calls, permission } = setup(t)
  permission.state = state
  run(false, '/home-districts/0123456789abcdef.json')
  await flush()
  assert.equal(fixes.length, 0)
  assert.equal(window.__homeDistricts, undefined)
  assert.equal(await takeHomePosition().fix, null)
  assert.deepEqual(calls.map(row => row.url), ['/api/home-preview?ranking=1'])
})

test('hidden documents, timeout and cancellation never send a late fix', async t => {
  const { run, fixes, calls, tick } = setup(t)
  run(true)
  assert.equal(calls.length, 0)
  run()
  await flush()
  tick(8000)
  assert.equal(await takeHomePosition().fix, null)
  fixes[0].ok({ coords, timestamp: Date.now() })
  tick(8000)
  run()
  await flush()
  cancelHomeStartup()
  fixes[1].ok({ coords, timestamp: Date.now() })
  assert.equal(window.__homeViewport, undefined)
  assert.equal(calls.filter(row => row.url.includes('viewport')).length, 0)
})

test('withdrawal cancels a preloaded viewport, and an imprecise cached fix never triggers one', async t => {
  const { run, fixes, calls, permission } = setup(t)
  run()
  await flush()
  fixes[0].ok({ coords: { ...coords, accuracy: 120 }, timestamp: Date.now() - 1000 })
  assert.equal(window.__homeViewport, undefined)
  run()
  await flush()
  fixes[1].ok({ coords, timestamp: Date.now() })
  permission.state = 'denied'
  permission.dispatchEvent(new Event('change'))
  assert.equal(window.__homeViewport, undefined)
  assert.equal(window.__homePosition, undefined)
  assert.equal(calls.at(-1).options.signal.aborted, true)
})

test('public tab cache strips extra fields, scopes a single district and respects the preview deadline', t => {
  const { storage, tick, run, calls } = setup(t)
  const data = { views: [{ id: 1, name: '공원', count: 5, private: 4 }], likes: [], reviews: [] }
  saveDistrict('11350', data, Infinity)
  assert.equal(restoreDistrict('11350').value.views.length, 1)
  assert.equal(restoreDistrict('30170'), undefined)
  saveDistrict('30170', data, Infinity)
  const ranking = { items: [{ rank: 1, level: 3, nickname: '토**', isMe: false, private: 4 }] }
  saveAnonymousRanking(ranking, Date.now() + 9000)
  assert.equal(restoreAnonymousRanking().value.items[0].nickname, '사용자')
  assert.doesNotMatch([...storage.values()].join(''), /private|토\*\*|11350/)
  run()
  assert.equal(calls.length, 0)
  tick(9000)
  assert.equal(storage.size, 1)
  assert.equal(restoreAnonymousRanking(), undefined)
  tick(51_000)
  assert.equal(storage.size, 0)
  assert.equal(restoreDistrict('30170'), undefined)
  clearDistrict()
  clearAnonymousRanking()
  assert.equal(storage.size, 0)
})

test('a newer public feed survives the old timer without renewing expiry on restore', t => {
  const { storage, tick } = setup(t)
  const empty = { views: [], likes: [], reviews: [] }
  saveDistrict('11350', empty, Infinity)
  tick(20_000)
  saveDistrict('30170', empty, Infinity)
  tick(40_000)
  assert.deepEqual(restoreDistrict('30170').value, empty)
  tick(19_999)
  assert.equal(storage.size, 1)
  tick(1)
  assert.equal(storage.size, 0)
})
