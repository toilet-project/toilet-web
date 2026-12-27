import assert from 'node:assert/strict'
import test from 'node:test'
import { createCompactViewportClient } from '../src/lib/mapViewport.ts'

const query = { southLat: 37.51, northLat: 37.59, westLng: 127.01, eastLng: 127.09, zoom: 6, includeList: true }
const pan = { westLng: 127.02, eastLng: 127.10 }
const points = [[1, 37.51, 127.02], [2, 37.52, 127.03], [3, 37.52, 127.03], [4, 37.59, 127.09]]
const marker = ([id, latitude, longitude]) => ({ id, latitude, longitude, name: String(id),
  translations: { en: { name: `public-${id}` } } })
const ids = items => items.map(item => item.id)
const signal = new AbortController().signal
const unexpected = () => assert.fail('Unexpected fallback')
const page = (groups, data = points) => ({ points: [], toilets: data.filter(([, lat, lng]) =>
  groups.some(([, y, x]) => y === lat && x === lng)).map(marker) })

function fixture(t, handler = input => input.groups ? page(input.groups) : { points, toilets: [] }) {
  let now = 0
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/map-viewport')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    const body = JSON.parse(options.body)
    calls.push({ body, signal: options.signal })
    const value = await handler(body, calls.length)
    return value instanceof Response ? value : Response.json(value)
  })
  const client = createCompactViewportClient({ now: () => now })
  return { calls, client, at: value => { now = value },
    fetch: (extra = {}, abort = signal, fallback = unexpected) => client.fetch({ ...query, ...extra }, abort, fallback) }
}

test('public desktop and mobile share one points-only request, then fetch only requested groups', async t => {
  const { calls, client } = fixture(t)
  const desktop = { ...query, filterFlags: 1 }
  const mobile = { ...desktop, includeList: false }
  const [pc, phone] = await Promise.all([desktop, mobile].map(input => client.fetchMarkers(input, signal, unexpected)))
  assert.deepEqual(calls.map(call => call.body), [mobile])
  assert.ok(pc.toilets.every(item => item.name === ''))
  assert.deepEqual(pc.toilets, phone.toilets)
  const [list, clicked] = await Promise.all([pc, phone].map(view => view.loadGroups(view.compactGroups.slice(1, 2), signal)))
  assert.equal(calls.length, 2)
  assert.deepEqual(ids(list), [2, 3])
  assert.deepEqual(clicked, list)
  assert.equal(calls[1].body.groups.length, 1)
  assert.equal(calls[1].body.filterFlags, 1)
})

test('personal markers and legacy fallback retain the original list and filter intent', async t => {
  const { calls, client } = fixture(t, body => body.likedIds
    ? { points: [points[0]], toilets: [marker(points[0])] } : new Response(null, { status: 503 }))
  const personal = { ...query, likedIds: [1] }
  const result = await client.fetchMarkers(personal, signal, unexpected)
  assert.deepEqual(calls[0].body, personal)
  assert.equal(result.toilets[0].name, '1')
  for (const includeList of [true, false]) {
    const input = { ...query, includeList, filterFlags: 2 }
    const fallback = await client.fetchMarkers(input, signal, async original => original)
    assert.deepEqual(fallback, input)
  }
})

test('server point lifetime starts at request time and is shared by clipped and concurrent views', async t => {
  const { calls, fetch, at } = fixture(t, (_, number) => {
    if (number === 1) at(1_400)
    return Response.json({ points, toilets: [] }, { headers: { 'X-Map-Point-Ttl-Ms': '500' } })
  })
  at(1_000)
  const pending = fetch()
  at(1_200)
  const [first, shared] = await Promise.all([pending, fetch()])
  assert.equal(first.publicExpiresAt, 1_500)
  assert.equal(shared.publicExpiresAt, 1_500)
  at(1_499)
  assert.equal((await fetch({ southLat: 37.52 })).publicExpiresAt, 1_500)
  assert.equal(calls.length, 1)
  at(1_500)
  assert.equal((await fetch()).publicExpiresAt, 2_000)
  assert.equal(calls.length, 2)
})

test('zero or malformed point lifetimes disable reuse and excessive lifetimes are capped', async t => {
  const values = ['0', '-1', '1.5', 'bad', '99999']
  const { calls, fetch, at } = fixture(t, (_, number) => Response.json({ points, toilets: [] },
    { headers: { 'X-Map-Point-Ttl-Ms': values[number - 1] } }))
  at(100)
  for (const ttl of [0, 0, 0, 0, 15_000, 15_000]) {
    assert.equal((await fetch()).publicExpiresAt, 100 + ttl)
  }
  assert.equal(calls.length, values.length)
})

test('identical and contained views reuse public points and summaries until exactly 15s, without extending expiry', async t => {
  const { calls, fetch, at } = fixture(t)
  const first = await fetch()
  const rows = await first.loadGroups(first.compactGroups, signal)
  rows[1].translations.en.name = 'changed'
  first.toilets[1].latitude = 39
  at(14_999)
  const second = await fetch({ southLat: 37.52, northLat: 37.52, zoom: 4 })
  assert.equal(second.publicExpiresAt, 15_000)
  assert.equal(second.meta.map_level, 4)
  assert.equal(second.meta.total_count, 2)
  assert.deepEqual(ids(second.toilets), [2, 3])
  const subset = await second.loadGroups(second.compactGroups, signal)
  assert.equal(subset[0].translations.en.name, 'public-2')
  const mobile = await fetch({ includeList: false })
  assert.equal(mobile.toilets.length, 4)
  assert.equal(calls.length, 2)
  at(15_000)
  const fresh = await fetch()
  assert.equal(fresh.publicExpiresAt, 30_000)
  await fresh.loadGroups(fresh.compactGroups, signal)
  assert.equal(calls.length, 4)
})

test('a partial pan refreshes points, reuses unchanged groups and refetches moved or changed members only', async t => {
  const changed = [[1, 37.515, 127.02], [2, 37.52, 127.03], [4, 37.59, 127.09], [5, 37.52, 127.03]]
  const { calls, fetch } = fixture(t, input => {
    const data = input.westLng === pan.westLng ? changed : points
    return input.groups ? page(input.groups, data) : { points: data, toilets: [] }
  })
  const initial = await fetch()
  await initial.loadGroups(initial.compactGroups, signal)
  const next = await fetch(pan)
  const result = await next.loadGroups([...next.compactGroups].reverse(), signal)
  assert.deepEqual(ids(result), [4, 2, 5, 1])
  assert.deepEqual(calls[3].body.groups, [changed[1], changed[0]])
  await assert.rejects(next.loadGroups([initial.compactGroups[0]], signal), /Invalid map group/)
  await assert.rejects(next.loadGroups([next.compactGroups[1], next.compactGroups[1]], signal), /Invalid map group/)
  assert.equal(calls.length, 4)
})

for (const hintName of ['seoul-station', 'viewport-center'])
test(`a ${hintName} first page seeds complete groups without sending hints with group or fallback requests`, async t => {
  const { calls, fetch } = fixture(t, input => input.groups ? page(input.groups)
    : { points, toilets: points.slice(1, 3).map(marker) })
  const hint = { firstPage: hintName }
  const result = await fetch(hint)
  const shared = await result.loadGroups([result.compactGroups[1]], signal)
  assert.equal(calls.length, 1)
  assert.deepEqual(ids(shared), [2, 3])
  assert.equal(calls[0].body.firstPage, hintName)
  await result.loadGroups(result.compactGroups, signal)
  assert.equal(calls[1].body.firstPage, undefined)
  assert.deepEqual(calls[1].body.groups, [points[0], points[3]])
  const fallback = await fetch({ ...hint, zoom: 12 }, signal, input => input)
  assert.equal(fallback.firstPage, undefined)
})

test('filters are isolated, and personal selections cannot read, populate or share public cache entries', async t => {
  const { calls, fetch } = fixture(t)
  for (const extra of [{}, { filterFlags: 1 }, { likedIds: [1, 2, 3, 4] }, { likedIds: [1, 2, 3, 4] }]) {
    const view = await fetch(extra)
    await view.loadGroups(view.compactGroups, signal)
  }
  const same = await fetch()
  await same.loadGroups(same.compactGroups, signal)
  assert.equal(calls.length, 8)
  const personal = await fetch({ likedIds: [1, 2, 3, 4] })
  assert.equal(personal.publicExpiresAt, undefined)
  await personal.loadGroups(personal.compactGroups, signal)
  await personal.loadGroups(personal.compactGroups, signal)
  assert.equal(calls.length, 11)
})

test('same public view coalesces and overlapping page consumers cancel independently', async t => {
  const pending = Promise.withResolvers()
  const { calls, fetch } = fixture(t, async (input, number) => {
    if (!input.groups) return { points, toilets: [] }
    if (number === 2) await pending.promise
    return page(input.groups)
  })
  const stop = new AbortController()
  const first = fetch({}, stop.signal)
  const second = fetch()
  stop.abort()
  await assert.rejects(first, { name: 'AbortError' })
  const view = await second
  assert.equal(calls.length, 1)
  assert.equal(calls[0].signal.aborted, false)
  const prefetch = new AbortController()
  const preload = view.loadGroups(view.compactGroups.slice(0, 2), prefetch.signal)
  const click = view.loadGroups(view.compactGroups.slice(1), signal)
  prefetch.abort()
  await assert.rejects(preload, { name: 'AbortError' })
  assert.equal(calls[1].signal.aborted, false)
  assert.deepEqual(calls[2].body.groups, [points[3]])
  pending.resolve()
  assert.deepEqual(ids(await click), [2, 3, 4])
  assert.equal(calls.length, 3)
})

test('clear aborts consumers and abandoned reads never refill the next session', async t => {
  const pending = Promise.withResolvers()
  const { calls, client, fetch } = fixture(t, async (input, number) => {
    if (number === 2) await pending.promise
    return input.groups ? page(input.groups) : { points, toilets: [] }
  })
  const old = await fetch()
  const loading = old.loadGroups(old.compactGroups, signal)
  client.clear()
  await assert.rejects(loading, { name: 'AbortError' })
  assert.equal(calls[1].signal.aborted, true)
  await assert.rejects(old.loadGroups(old.compactGroups, signal), { name: 'AbortError' })
  pending.resolve()
  const next = await fetch()
  await next.loadGroups(next.compactGroups, signal)
  assert.equal(calls.length, 4)
})

test('an immediately repeated request never joins an abandoned transport, even when the old response arrives late', async t => {
  const pending = Promise.withResolvers()
  const { calls, fetch } = fixture(t, async (_, number) => {
    if (number === 1) { await pending.promise; return { points: [], toilets: [] } }
    return { points, toilets: [] }
  })
  const stop = new AbortController()
  const first = fetch({}, stop.signal)
  stop.abort()
  const second = fetch()
  assert.equal(calls[0].signal.aborted, true)
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal((await second).meta.total_count, 4)
  pending.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal((await fetch()).meta.total_count, 4)
  assert.equal(calls.length, 2)
})

test('a failed summary page is retried independently and never falls back to unfiltered data', async t => {
  const { calls, fetch } = fixture(t, (input, number) => {
    if (number === 2) return new Response(null, { status: 503 })
    return input.groups ? page(input.groups) : { points, toilets: [] }
  })
  const view = await fetch()
  await assert.rejects(view.loadGroups(view.compactGroups, signal), /503/)
  assert.deepEqual(ids(await view.loadGroups(view.compactGroups, signal)), [1, 2, 3, 4])
  assert.equal(calls.length, 3)
})

test('partial, moved and vanished groups are never reused, and invalid coordinates never seed a snapshot', async t => {
  const { calls, fetch } = fixture(t, (input, number) => {
    if (number === 1) return { points: [points[0], points[0]], toilets: [] }
    if (number === 2) return { points: [[1, 37.6, 127.03]], toilets: [] }
    if (!input.groups) return { points, toilets: [] }
    if (number === 4) return { points: [], toilets: [points[1], [3, 37.51, 127.03], [9, 37.52, 127.03]].map(marker) }
    return page(input.groups)
  })
  const fail = () => 'fallback'
  assert.equal(await fetch({}, signal, fail), 'fallback')
  assert.equal(await fetch({}, signal, fail), 'fallback')
  const view = await fetch()
  assert.deepEqual(ids(await view.loadGroups(view.compactGroups, signal)), [2])
  assert.deepEqual(ids(await view.loadGroups(view.compactGroups, signal)), [1, 2, 3, 4])
  assert.equal(calls.length, 5)
})

test('an earlier summary that expires during a missing page fetch is refreshed before returning', async t => {
  const { calls, at, fetch } = fixture(t, (input, number) => {
    if (number === 3) at(15_000)
    return input.groups ? page(input.groups) : { points, toilets: [] }
  })
  const view = await fetch()
  await view.loadGroups(view.compactGroups.slice(0, 1), signal)
  at(14_999)
  await view.loadGroups(view.compactGroups, signal)
  assert.equal(calls.length, 4)
  assert.deepEqual(calls[3].body.groups, [points[0]])
})

test('snapshot and group retention remain bounded as the map moves through unrelated areas', async t => {
  const many = Array.from({ length: 280 }, (_, i) => [i + 1, 37.51 + i / 10000, 127.02])
  const { calls, fetch } = fixture(t, input => input.groups ? page(input.groups, many)
    : { points: input.westLng === query.westLng ? many : [], toilets: [] })
  const initial = await fetch()
  for (let i = 0; i < many.length; i += 20) await initial.loadGroups(initial.compactGroups.slice(i, i + 20), signal)
  await initial.loadGroups(initial.compactGroups.slice(0, 1), signal)
  assert.equal(calls.length, 16)
  for (let i = 1; i <= 4; i++) await fetch({ westLng: 127 + i, eastLng: 127.08 + i })
  await fetch()
  assert.equal(calls.length, 21)
})

test('panning back reuses unchanged public points but prefers the newer complete summary group', async t => {
  const outside = [5, 37.54, 127.015]
  const added = [6, 37.55, 127.095]
  const { fetch, calls, at } = fixture(t, input => {
    const moved = input.westLng === pan.westLng
    const visible = [...points, moved ? added : outside]
    if (input.groups) return page(input.groups, visible)
    const toilets = points.slice(1, 3).map(point => ({ ...marker(point), name: moved ? 'new' : 'old' }))
    return { points: visible, toilets }
  })
  const hint = { firstPage: 'viewport-center' }
  await fetch(hint)
  at(7_000)
  const next = await fetch({ ...pan, ...hint })
  assert.deepEqual(ids(next.toilets), [1, 2, 3, 4, 6])
  at(14_000)
  const back = await fetch()
  assert.deepEqual(ids(back.toilets), [1, 2, 3, 4, 5])
  assert.equal(back.publicExpiresAt, 15_000)
  const rows = await back.loadGroups([back.compactGroups[1]], signal)
  assert.deepEqual(rows.map(item => item.name), ['new', 'new'])
  assert.equal(calls.length, 2)
  at(15_000)
  await fetch(hint)
  assert.equal(calls.length, 3)
})

test('an overlap with moved, missing or additional members invalidates the previous view', async t => {
  const old = [...points, [5, 37.54, 127.015]]
  const changes = [
    points.slice(1), // Member on the shared inclusive edge is missing.
    [...points, [6, 37.52, 127.03]], // Coincident group expanded.
    [points[0], [2, 37.53, 127.03], points[2], points[3]], // Member moved within the overlap.
    [...points, [5, 37.54, 127.095]], // Same ID moved between outer edges.
  ]
  let changed
  const { fetch, calls, client } = fixture(t, input => ({
    points: input.westLng === pan.westLng ? changed : old, toilets: [],
  }))
  for (changed of changes) {
    client.clear()
    const start = calls.length
    await fetch({ includeList: false })
    await fetch({ ...pan, includeList: false })
    await fetch({ includeList: false })
    assert.equal(calls.length - start, 3)
  }
})

test('a complete named list is refreshed when returning from a partially overlapping view', async t => {
  const { fetch, calls } = fixture(t, (_, number) => ({
    points, toilets: points.map(point => ({ ...marker(point), name: String(number) })),
  }))
  await fetch()
  await fetch(pan)
  assert.equal((await fetch()).toilets[0].name, '3')
  assert.equal(calls.length, 3)
})
