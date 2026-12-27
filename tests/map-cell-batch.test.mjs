import assert from 'node:assert/strict'
import test from 'node:test'
import { canBatchMapCells, fetchMapCellBatch } from '../src/server/mapCellBatch.ts'

const cell = { x: 2540, y: 750 }
const rect = (width, height) => Array.from({ length: width * height }, (_, i) =>
  ({ x: cell.x + i % width, y: cell.y + Math.floor(i / width) }))
const point = [101, 37.525, 127.025, 0]
const marker = { id: 101, name: '문화원', latitude: 37.525, longitude: 127.025, filterFlags: 0, filterSchema: 3 }
const pointResponse = (points, headers = {}) => Response.json(points, { headers: {
  'X-Map-Filter-Schema': '3', 'X-Map-Point-Count': String(points.length), ...headers,
} })
const named = (toilets, meta = {}) => ({ meta: { display_type: 'MARKER', map_level: 8,
  total_count: toilets?.length ?? 0, result_count: toilets?.length ?? 0, ...meta }, toilets })

test('only complete distinct bounded rectangles qualify, with a smaller cap for named rows', async t => {
  const origin = t.mock.method(globalThis, 'fetch', async () => assert.fail('invalid cells must not reach the API'))
  for (const mode of [false, true]) {
    for (const cells of [[cell], rect(3, 2), rect(2, 3), rect(4, 1), [{ x: 2480, y: 640 }], [{ x: 2639, y: 799 }]])
      assert.equal(canBatchMapCells(cells, mode), true)
    for (const cells of [null, [], [null], [cell, cell], [...rect(2, 2).slice(1), cell, cell],
      rect(2, 2).slice(1), rect(5, 1), rect(1, 5), [{ x: 2540.5, y: 750 }], [{ x: '2540', y: 750 }],
      [{ x: 2479, y: 640 }], [{ x: 2640, y: 799 }], [{ x: 2480, y: 639 }], [{ x: 2480, y: 800 }]]) {
      assert.equal(canBatchMapCells(cells, mode), false)
      await assert.rejects(fetchMapCellBatch(cells, mode), /Invalid map cell rectangle/)
    }
  }
  assert.equal(canBatchMapCells(rect(4, 4), true), true)
  assert.equal(canBatchMapCells(rect(4, 2), false), false)
  assert.equal(origin.mock.callCount(), 0)
})

test('one no-store points request keeps input order and includes shared edges and corners in every covering cell', async t => {
  const cells = rect(2, 2).reverse()
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    assert.equal(parsed.pathname, '/api/v1/toilets/map-cell-points')
    assert.deepEqual(Object.fromEntries(parsed.searchParams), {
      southLat: '37.5', northLat: '37.6', westLng: '127', eastLng: '127.1',
    })
    assert.equal(options.cache, 'no-store')
    assert.ok(options.signal instanceof AbortSignal)
    assert.equal(options.headers, undefined)
    return pointResponse([point, [102, 37.55, 127.05, 127], [103, 37.6, 127.1, 5], [104, 37.5, 127.05, 1]])
  })
  const results = await fetchMapCellBatch(cells, true)
  assert.equal(request.mock.callCount(), 1)
  assert.deepEqual(results.map(rows => rows.map(row => row.id)), [[102, 103], [102], [102, 104], [101, 102, 104]])
  assert.deepEqual(results[3][0], { ...marker, name: '' })
})

test('named batches request the live marker API and strip private fields, including translations', async t => {
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    assert.equal(parsed.pathname, '/api/v1/toilets')
    assert.deepEqual(Object.fromEntries(parsed.searchParams), {
      southLat: '37.5', northLat: '37.6', westLng: '127', eastLng: '127.15', zoom: '8', includeList: 'false',
    })
    assert.equal(options.cache, 'no-store')
    return Response.json(named([{ ...marker, longitude: 127.05, memberId: 1, displayGroupId: 7,
      translations: { en: { name: ' Center ', roadAddress: 'private' } } }]))
  })
  const results = await fetchMapCellBatch(rect(3, 2), false)
  assert.equal(request.mock.callCount(), 1)
  assert.deepEqual(results.map(rows => rows.map(row => row.id)), [[101], [101], [], [], [], []])
  assert.equal(results[0][0].displayGroupId, 7)
  assert.equal(results[0][0].memberId, undefined)
  assert.deepEqual(results[0][0].translations.en, { name: 'Center', roadAddress: null, jibunAddress: null })
})

test('the opt-in names batch excludes legacy list options and accepts translation names alone', async t => {
  const previous = process.env.MAP_CELL_BATCH_NAMES_ENABLED
  t.after(() => {
    if (previous === undefined) delete process.env.MAP_CELL_BATCH_NAMES_ENABLED
    else process.env.MAP_CELL_BATCH_NAMES_ENABLED = previous
  })
  process.env.MAP_CELL_BATCH_NAMES_ENABLED = 'true'
  const request = t.mock.method(globalThis, 'fetch', async url => {
    const parsed = new URL(url)
    assert.equal(parsed.pathname, '/api/v1/toilets/map-cell')
    assert.deepEqual(Object.fromEntries(parsed.searchParams), {
      southLat: '37.5', northLat: '37.6', westLng: '127', eastLng: '127.15', batch: 'true',
    })
    return Response.json(named([{ ...marker, translations: { en: { name: 'Center' } } }]))
  })
  const groups = await fetchMapCellBatch(rect(3, 2), false)
  assert.deepEqual(groups[0][0].translations.en, { name: 'Center', roadAddress: null, jibunAddress: null })
  assert.equal(request.mock.callCount(), 1)
})

test('both response types accept only confirmed empty results', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => pointResponse([]))
  assert.deepEqual(await fetchMapCellBatch([cell], true), [[]])
  request.mock.mockImplementation(async () => Response.json(named(undefined)))
  assert.deepEqual(await fetchMapCellBatch(rect(1, 2), false), [[], []])
})

test('point batches reject partial data, invalid schema, counts and malformed or duplicate tuples without retrying', async t => {
  const responses = [new Response(null, { status: 404 }), new Response('[]', { status: 206 }),
    new Response('not JSON'), Response.json([]), pointResponse([], { 'X-Map-Point-Count': '1' }),
    pointResponse([point], { 'X-Map-Filter-Schema': '2' }), pointResponse([point, [...point]]),
    ...[null, [1, 37.51, 127.01], [...point, 'extra'], [0, 37.51, 127.01, 1],
      [1, '37.51', 127.01, 1], [1, 37.51, 127.051, 1], [1, 37.51, 127.01, 128],
      [1, 37.51, 127.01, -1], [1, 37.51, 127.01, null]].map(row => pointResponse([point, row]))]
  const request = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected fetch'))
  for (const response of responses) {
    request.mock.mockImplementation(async () => response)
    await assert.rejects(fetchMapCellBatch([cell], true))
  }
  assert.equal(request.mock.callCount(), responses.length)
})

test('named batches reject inconsistent metadata, duplicate IDs and any invalid marker before returning cells', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected fetch'))
  const bodies = [null, {}, named([marker], { display_type: 'CLUSTER' }), named([marker], { map_level: 9 }),
    named([], { total_count: 1 }), named(undefined, { result_count: 2 }), named([marker], { total_count: undefined }),
    { ...named([]), clusters: [{}] }, named([marker, { ...marker, longitude: 127.09 }]),
    ...[{ latitude: 37.49 }, { longitude: null }, { name: undefined }, { id: 0 }, { filterFlags: 128 },
      { filterSchema: 2 }, { filterFlags: undefined }].map(change => named([{ ...marker, ...change }]))]
  for (const body of bodies) {
    request.mock.mockImplementation(async () => Response.json(body))
    await assert.rejects(fetchMapCellBatch(rect(2, 1), false))
  }
  assert.equal(request.mock.callCount(), bodies.length)
})
