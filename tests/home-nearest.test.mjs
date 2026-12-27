import assert from 'node:assert/strict'
import test from 'node:test'
import { findNearestToilet } from '../src/lib/homeNearest.ts'
import { calculateDistanceInMeters } from '../src/lib/mapListOrder.ts'
import { parseMapViewportInput } from '../src/server/mapViewport.ts'

const here = { latitude: 36.3648123, longitude: 127.3445678 }
const signal = new AbortController().signal
const row = ([id, latitude, longitude]) => ({
  id, latitude, longitude, name: '공원 화장실', translations: { en: { name: 'Park restroom' } },
})

function viewport(t, respond) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/map-viewport')
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    const body = JSON.parse(options.body)
    assert.ok(parseMapViewportInput(body))
    assert.equal(body.includeList, false)
    assert.ok(!options.body.includes(String(here.latitude)) && !options.body.includes(String(here.longitude)))
    calls.push(body)
    return Response.json(await respond(body, calls.length, options.signal))
  })
  return calls
}

test('distance uses the true fix locally while the server sees only rounded bounds and one public target', async t => {
  const points = [[1, 36.36, 127.34], [2, 36.365, 127.345], [3, 36.365, 127.345]]
  const calls = viewport(t, ({ groups }) => groups
    ? { points: [], toilets: [row(points[2]), row(points[1])] } : { points, toilets: [] })
  const result = await findNearestToilet(here, 'en', signal)
  const selected = row(points[1])
  assert.deepEqual(result, { id: 2, name: 'Park restroom', latitude: 36.365, longitude: 127.345,
    distance: calculateDistanceInMeters(here, selected) })
  assert.equal(calls.length, 2)
  assert.equal((calls[0].northLat + calls[0].southLat) / 2, 36.36)
  assert.equal((calls[0].westLng + calls[0].eastLng) / 2, 127.34)
  assert.deepEqual(calls[1].groups, [points[1]])
})

test('a corner point cannot hide a closer facility just across the first boundary', async t => {
  const corner = [1, 36.342, 127.322]
  const better = [4, 36.381, 127.344]
  const calls = viewport(t, ({ groups }, count) => groups
    ? { points: [], toilets: groups.map(row) }
    : { points: count === 1 ? [corner] : [corner, better], toilets: [] })
  const result = await findNearestToilet(here, 'ko', signal)
  assert.equal(result.id, 4)
  assert.equal(result.name, '공원 화장실')
  assert.equal(calls.length, 3)
  assert.ok(calls[1].northLat > calls[0].northLat)
  assert.deepEqual(calls[2].groups, [better])
})

test('an empty rural search expands once, stays within the viewport budget and ignores points beyond 5 km', async t => {
  const calls = viewport(t, (_, count) => ({ points: count === 1 ? [] : [[9, 36.42, 127.34]], toilets: [] }))
  assert.equal(await findNearestToilet(here, 'ko', signal), null)
  assert.equal(calls.length, 2)
  assert.ok(parseMapViewportInput(calls[1]).cells.length <= 16)
})

test('a removed candidate does not leave behind an empty or unrelated card', async t => {
  viewport(t, ({ groups }) => ({ points: groups ? [] : [[1, 36.36, 127.34]], toilets: [] }))
  assert.equal(await findNearestToilet(here, 'ko', signal), null)
})

test('invalid positions and pre-aborted requests never start a lookup', async t => {
  const calls = viewport(t, assert.fail)
  for (const coords of [{ latitude: NaN, longitude: 127 }, { latitude: 40.5, longitude: 127 }, { latitude: 36, longitude: 140 }])
    assert.equal(await findNearestToilet(coords, 'ko', signal), null)
  await assert.rejects(findNearestToilet(here, 'ko', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls.length, 0)
})

test('cancelling during lookup aborts the transport with no follow-up', async t => {
  const controller = new AbortController()
  let transport
  const calls = viewport(t, (_, __, active) => {
    transport = active
    controller.abort()
    return { points: [[1, 36.36, 127.34]], toilets: [] }
  })
  await assert.rejects(findNearestToilet(here, 'ko', controller.signal), { name: 'AbortError' })
  assert.ok(transport.aborted)
  assert.equal(calls.length, 1)
})
