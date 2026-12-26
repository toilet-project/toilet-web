import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchMapViewport } from '../src/lib/mapViewport.ts'
import { orderMapListByDistance } from '../src/lib/mapListOrder.ts'

const query = { southLat: 37.54, northLat: 37.59, westLng: 126.95, eastLng: 127.04, zoom: 6, includeList: true, filterFlags: 1 }
const points = Array.from({ length: 512 }, (_, i) => [i + 1, 37.541 + i / 20_000, 126.98])
const signal = new AbortController().signal
const marker = ([id, latitude, longitude]) => ({ id, latitude, longitude, name: String(id) })
const unexpected = () => assert.fail('Unexpected fallback')

test('512 visible points fetch no details, then only 20 summaries in local distance order per page', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/map-viewport')
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    const input = JSON.parse(options.body)
    requests.push(input)
    return Response.json(input.groups
      ? { points: [], toilets: input.groups.map(marker).reverse() }
      : { points, toilets: [] })
  })
  const result = await fetchMapViewport(query, signal, unexpected)
  assert.equal(result.meta.total_count, 512)
  assert.deepEqual(requests, [query])
  const entries = orderMapListByDistance(result.compactGroups, { latitude: 37.7, longitude: 127.01 })
  const first = entries.slice(0, 20).map(entry => entry.group)
  const second = entries.slice(20, 40).map(entry => entry.group)
  const rows = await result.loadGroups(first, signal)
  assert.deepEqual(rows.map(row => row.id), first.map(group => group.id))
  assert.equal(rows[0].id, 512)
  assert.deepEqual(requests[1], { ...query, groups: points.slice(-20).reverse() })
  await result.loadGroups(first.slice(3, 4), signal)
  assert.equal(requests.length, 2)
  await result.loadGroups(second, signal)
  assert.equal(requests.length, 3)
  assert.deepEqual(requests[2].groups, points.slice(-40, -20).reverse())
  await assert.rejects(result.loadGroups([...first, second[0]], signal))
  await assert.rejects(result.loadGroups([{ ...first[0], latitude: 37.99 }], signal))
})

test('a closed mobile list resolves only the selected shared coordinate and ignores stale members', async t => {
  const visible = [[4, 37.55, 127], [8, 37.55, 127], [10, 37.58, 127]]
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const input = JSON.parse(options.body)
    requests.push(input)
    return Response.json(input.groups ? { points: [], toilets: [...visible, [6, 37.55, 127]].map(marker) }
      : { points: visible, toilets: [] })
  })
  const params = { ...query, includeList: false, likedIds: [4, 8, 10] }
  const result = await fetchMapViewport(params, signal, unexpected)
  assert.equal(result.compactGroups.length, 2)
  assert.equal(requests.length, 1)
  const rows = await result.loadGroups([result.compactGroups[0]], signal)
  assert.deepEqual(requests[1], { ...params, groups: [visible[0]] })
  assert.deepEqual(rows.map(row => row.id), [4, 8])
})

test('small desktop lists avoid a second round trip, empty likes avoid both requests', async t => {
  const small = points.slice(0, 5)
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ points: small, toilets: small.map(marker) }))
  const result = await fetchMapViewport(query, signal, unexpected)
  assert.equal(result.loadGroups, undefined)
  assert.equal(result.toilets[4].name, '5')
  assert.equal((await fetchMapViewport({ ...query, likedIds: [] }, signal, unexpected)).meta.total_count, 0)
  assert.equal(mock.mock.callCount(), 1)
})

test('cancellation never restarts on the legacy path and unavailable or wide views preserve the exact filters', async t => {
  const abort = new AbortController()
  const params = { ...query, likedIds: [4, 5] }
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }))
  const calls = []
  const fallback = async input => { calls.push(input); return input }
  await fetchMapViewport(params, signal, fallback)
  await fetchMapViewport({ ...params, zoom: 11 }, signal, fallback)
  assert.equal(mock.mock.callCount(), 1)
  abort.abort()
  await assert.rejects(fetchMapViewport(params, abort.signal, fallback))
  assert.deepEqual(calls, [params, { ...params, zoom: 11 }])
})
