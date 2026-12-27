import assert from 'node:assert/strict'
import test from 'node:test'
import { findNearestToilets } from '../src/lib/homeNearest.ts'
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

test('requests names only for the three closest distinct coordinates and preserves distance order', async t => {
  const shared = [[1, 36.365, 127.345], [2, 36.365, 127.345]]
  const others = Array.from({ length: 11 }, (_, index) => [index + 3, 36.36 + index * 0.0003, 127.34])
  const points = [...shared, ...others]
  const calls = viewport(t, ({ groups }) => {
    if (!groups) return { points, toilets: [] }
    const names = groups.flatMap(point => point[0] === 1 ? shared.map(member => ({
      ...row(member), displayGroupId: 200, displayGroupName: '공원', displayGroupTranslations: { en: 'Park' },
    })) : [row(point)])
    return { points: [], toilets: names.reverse() }
  })
  const result = await findNearestToilets(here, 'en', signal)
  assert.deepEqual(result.map(item => item.id), [1, 13, 12])
  assert.deepEqual(result[0], { id: 1, name: 'Park', distance: calculateDistanceInMeters(here, row(shared[0])) })
  assert.equal(result[1].name, 'Park restroom')
  assert.ok(result.every((item, index) => index === 0 || item.distance >= result[index - 1].distance))
  assert.equal(calls.length, 2)
  assert.equal((calls[0].northLat + calls[0].southLat) / 2, 36.36)
  assert.equal((calls[0].westLng + calls[0].eastLng) / 2, 127.34)
  assert.deepEqual(calls[1].groups, [shared[0], ...others.slice(-2).reverse()])
})

test('three distinct locations within the already loaded fringe do not trigger another viewport', async t => {
  const points = Array.from({ length: 3 }, (_, i) => [i + 1, 36.375 + i * 0.00005, 127.345])
  const calls = viewport(t, ({ groups }) => groups
    ? { points: [], toilets: groups.map(row) } : { points, toilets: [] })
  const results = await findNearestToilets(here, 'ko', signal)
  assert.equal(results.length, 3)
  assert.ok(results.every(entry => entry.distance > 1000))
  assert.equal(calls.length, 2)
})

const closePoints = count => Array.from({ length: count }, (_, i) => [i + 1, 36.365 + i * 0.0001, 127.345])

test('a removed facility is skipped without requesting names beyond the nearest three', async t => {
  const points = closePoints(4)
  const calls = viewport(t, ({ groups }) => groups
    ? { points: [], toilets: groups.filter(([id]) => id !== 2).map(row) } : { points, toilets: [] })
  const nearby = await findNearestToilets(here, 'ko', signal)
  assert.deepEqual(nearby.map(item => item.id), [1, 3])
  assert.deepEqual(calls[1].groups, points.slice(0, 3))
  assert.equal(calls.length, 2)
})

test('a temporary failure when loading names can be retried', async t => {
  const points = closePoints(3)
  const calls = viewport(t, ({ groups }, count) => {
    if (count === 2) throw new Error('Names unavailable')
    return groups ? { points: [], toilets: groups.map(row) } : { points, toilets: [] }
  })
  await assert.rejects(findNearestToilets(here, 'ko', signal), /Names unavailable/)
  const retry = await findNearestToilets(here, 'ko', signal)
  assert.equal(retry.length, 3)
  assert.deepEqual(calls.at(-1).groups, points)
})

test('cancelling while loading names aborts the transport and discards the result', async t => {
  const points = closePoints(3)
  const location = new AbortController()
  let transport
  const calls = viewport(t, ({ groups }, count, active) => {
    if (count === 2) { transport = active; location.abort() }
    return groups ? { points: [], toilets: groups.map(row) } : { points, toilets: [] }
  })
  await assert.rejects(findNearestToilets(here, 'ko', location.signal), { name: 'AbortError' })
  assert.ok(transport.aborted)
  assert.equal(calls.length, 2)
})

test('a sparse first area expands before hydration and keeps correct ordering across its boundary', async t => {
  const corner = [1, 36.342, 127.322]
  const better = [4, 36.381, 127.344]
  const near = [5, 36.365, 127.345]
  const calls = viewport(t, ({ groups }, count) => groups
    ? { points: [], toilets: groups.map(row) }
    : { points: count === 1 ? [corner, near] : [corner, better, near], toilets: [] })
  const result = await findNearestToilets(here, 'ko', signal)
  assert.deepEqual(result.map(item => item.id), [5, 4, 1])
  assert.equal(result[0].name, '공원 화장실')
  assert.equal(calls.length, 3)
  assert.ok(calls[1].northLat > calls[0].northLat)
  assert.deepEqual(calls[2].groups, [near, better, corner])
})

test('outer lookup failure preserves nearby results with stable ID ties and localized group labels', async t => {
  const positions = [[1, 36.36, 127.249], [2, 36.36, 127.249], [3, 36.36, 127.251]]
  const calls = viewport(t, ({ groups }, count) => {
    if (count === 2) throw new Error('Outer area temporarily unavailable')
    if (!groups) return { points: positions, toilets: [] }
    const names = positions.map(row)
    Object.assign(names[0], { displayGroupId: 1, displayGroupName: '공원' })
    return { points: [], toilets: names }
  })
  const results = await findNearestToilets({ latitude: 36.36, longitude: 127.25 }, 'ko', signal)
  assert.equal(results[0].distance, results[1].distance)
  assert.deepEqual(results.map(item => item.id), [1, 3])
  assert.equal(results[0].name, '공원 외 1개 장소')
  assert.equal(calls.length, 3)
  assert.equal(calls[2].northLat, calls[0].northLat)
})

test('a cancelled optional expansion cannot hydrate stale nearby results', async t => {
  const controller = new AbortController()
  const calls = viewport(t, (_, count) => {
    if (count === 2) controller.abort()
    return { points: [[1, 36.365, 127.345]], toilets: [] }
  })
  await assert.rejects(findNearestToilets(here, 'ko', controller.signal), { name: 'AbortError' })
  assert.equal(calls.length, 2)
})

test('an empty rural search expands once, stays within the viewport budget and ignores points beyond 5 km', async t => {
  const calls = viewport(t, (_, count) => ({ points: count === 1 ? [] : [[9, 36.42, 127.34]], toilets: [] }))
  assert.deepEqual(await findNearestToilets(here, 'ko', signal), [])
  assert.equal(calls.length, 2)
  assert.ok(parseMapViewportInput(calls[1]).cells.length <= 16)
})

test('a removed candidate does not leave behind an empty or unrelated card', async t => {
  viewport(t, ({ groups }) => ({ points: groups ? [] : [[1, 36.36, 127.34]], toilets: [] }))
  assert.deepEqual(await findNearestToilets(here, 'ko', signal), [])
})

test('invalid positions and pre-aborted requests never start a lookup', async t => {
  const calls = viewport(t, assert.fail)
  for (const coords of [{ latitude: NaN, longitude: 127 }, { latitude: 40.5, longitude: 127 }, { latitude: 36, longitude: 140 }]) {
    assert.deepEqual(await findNearestToilets(coords, 'ko', signal), [])
  }
  await assert.rejects(findNearestToilets(here, 'ko', AbortSignal.abort()), { name: 'AbortError' })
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
  await assert.rejects(findNearestToilets(here, 'ko', controller.signal), { name: 'AbortError' })
  assert.ok(transport.aborted)
  assert.equal(calls.length, 1)
})
