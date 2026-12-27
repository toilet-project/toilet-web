import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { requestBrowserLocation, settleInitialLocation } from '../src/lib/browserLocation.ts'
import { initialMapSearch } from '../src/lib/mapStart.ts'

const point = { coords: { latitude: 36.3, longitude: 127.3 } }
test('fresh GPS request bypasses a stale cached position and resolves normally', async () => {
  let options
  const geo = { getCurrentPosition(ok, _error, opts) { options = opts; ok(point) } }
  assert.equal(await requestBrowserLocation(geo, new AbortController().signal), point)
  assert.equal(options.maximumAge, 0)
  assert.equal(options.enableHighAccuracy, true)
})
test('silent browser callback times out, tries a fresh coarse fix once, and terminates', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  const pending = requestBrowserLocation({ getCurrentPosition(ok, fail, options) { calls.push({ ok, fail, options }) } }, new AbortController().signal)
  const rejected = assert.rejects(pending, error => error.code === 3)
  t.mock.timers.tick(8000); assert.equal(calls.length, 2)
  assert.equal(calls[1].options.enableHighAccuracy, false)
  calls[0].ok(point) // Late high-accuracy response cannot settle the replacement request.
  t.mock.timers.tick(5000); await rejected
  t.mock.timers.tick(60000); assert.equal(calls.length, 2)
})
test('fallback resolves; permission denial does not retry', async () => {
  let calls = 0
  const fallback = { getCurrentPosition(ok, fail) { if (++calls === 1) fail({ code: 2 }); else ok(point) } }
  assert.equal(await requestBrowserLocation(fallback, new AbortController().signal), point)
  assert.equal(calls, 2); calls = 0
  await assert.rejects(requestBrowserLocation({ getCurrentPosition(_ok, fail) { calls++; fail({ code: 1 }) } }, new AbortController().signal), error => error.code === 1)
  assert.equal(calls, 1)
})
test('cancelled tab/map request ignores late callbacks and clears its retry deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0, finish
  const controller = new AbortController()
  const result = requestBrowserLocation({ getCurrentPosition(ok) { calls++; finish = ok } }, controller.signal)
  const rejected = assert.rejects(result, { name: 'AbortError' })
  controller.abort(); finish(point); t.mock.timers.tick(20000); await rejected
  assert.equal(calls, 1)
})
test('direct map searches retain the camera and remove GPS recovery, including after tab focus', () => {
  const saved = {
    path: '/map', center: { latitude: 37.55, longitude: 126.97 }, level: 4, source: 'current-location',
    reference: point.coords, currentLocation: point.coords, expanded: false, savedAt: Date.now(),
  }
  assert.equal(initialMapSearch('/map', '?tab=account', saved).resume, saved)
  assert.equal(initialMapSearch('/map', '', null).requested, false)
  assert.deepEqual(initialMapSearch('/map', '?q=%20서울역%20', null), { requested: true, nearby: false, keyword: '서울역', resume: null })
  assert.deepEqual(initialMapSearch('/map', '?q=Seoul+Station', saved), {
    requested: true, nearby: false, keyword: 'Seoul Station',
    resume: { ...saved, source: 'point', reference: saved.center, currentLocation: null },
  })
  for (const query of ['?q=', '?q=a', '?q=a%0Ab', '?q=first&q=second', '?q=' + 'a'.repeat(101)]) {
    const result = initialMapSearch('/map', query, saved)
    assert.equal(result.requested, true)
    assert.equal(result.keyword, '')
    assert.equal(result.resume.source, 'point')
  }
})
test('only the nearby action on a localized map asks for a fresh fix over a saved viewport', () => {
  for (const prefix of ['', '/en', '/ja', '/zh-cn', '/zh-tw', '/zh-hk']) {
    const path = prefix + '/map'
    const saved = {
      path, center: { latitude: 37.55, longitude: 126.97 }, level: 4, source: 'current-location',
      reference: point.coords, currentLocation: point.coords, expanded: false, savedAt: Date.now(),
    }
    assert.equal(initialMapSearch(path, '', saved).resume, saved)
    assert.deepEqual(initialMapSearch(path, '?nearby=1', saved), {
      requested: false, keyword: '', nearby: true,
      resume: { ...saved, source: 'point', reference: saved.center, currentLocation: null },
    })
    assert.equal(initialMapSearch(prefix + '/toilet/123', '?nearby=1', null).nearby, false)
    assert.equal(initialMapSearch(prefix || '/', '?nearby=1', null).nearby, false)
    for (const query of ['', '?nearby=0', '?nearby=1&nearby=1', '?nearby=1&q=Seoul', '?nearby=1&login=success', '?nearby=1&tab=account'])
      assert.equal(initialMapSearch(path, query, saved).nearby, false)
  }
})
test('fast GPS avoids a default read while a pending permission has a bounded wait', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  const fix = Promise.resolve().then(() => events.push('fix'))
  await settleInitialLocation(fix)
  events.push('read')
  assert.deepEqual(events, ['fix', 'read'])
  let complete
  const late = new Promise(resolve => { complete = resolve })
  const firstRead = settleInitialLocation(late).then(() => events.push('fallback'))
  t.mock.timers.tick(79)
  await Promise.resolve()
  assert.equal(events.length, 2)
  t.mock.timers.tick(1)
  await firstRead
  assert.equal(events.at(-1), 'fallback')
  complete()
  await late
  assert.equal(events.length, 3)
})

test('map resume refreshes GPS without moving the saved camera and cannot await permissions indefinitely', async () => {
  const source = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(source, /usePlaceSearch\(locale, initialSearch\.keyword, initialPlace\?\.name\)/)
  assert.match(source, /!initialSearch\.requested [^\n]*\{\s*centering = moveToCurrentLocation\(true, false, true\)/)
  assert.match(source, /initialSearch\.nearby[\s\S]*url\.searchParams\.delete\('nearby'\)[\s\S]*window\.history\.replaceState[\s\S]*centering = moveToCurrentLocation\(false, false, true\)/)
  assert.doesNotMatch(source, /await navigator\.permissions\.query/)
  assert.match(source, /updateCurrentLocation\(coordinates, !preserveViewport, instant\)/)
  assert.match(source, /snapshot\?\.source \?\? resume\?\.source[\s\S]*moveToCurrentLocation\(true, true\)/)
  assert.match(source, /addEventListener\('pageshow', resumeLocation\)/)
  assert.match(source, /addEventListener\('visibilitychange', visibility\)/)
  assert.match(source, /if \(centering\) await settleInitialLocation\(centering\)\s*if \(disposed \|\| mapRef.current !== map\) return\s*await loadMapArea\(\)/)
  assert.match(source, /if \(instant\) map\.setCenter\(position\)\s*else map\.panTo\(position\)/)
})
