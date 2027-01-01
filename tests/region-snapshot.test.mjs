import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSnapshot, needsRefresh } from '../scripts/build-region-snapshot.mjs'

const date = '2026-12-31T09:00:00Z'
const response = {
  meta: { display_type: 'MARKER', map_level: 8, total_count: 3, result_count: 3 },
  toilets: [1, 2, 3].map(id => ({ id, name: 'Example', latitude: 1, longitude: id === 3 ? 6 : 1 })),
}
const area = (sgg, x) => ({ properties: { sgg },
  geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + 2, 0], [x + 2, 2], [x, 2], [x, 0]]] } })
const districts = [area('10001', 0), area('10002', 2)]

test('keep distinct co-located records, unassigned rows and compact links consistent', () => {
  const result = buildSnapshot(response, districts, [area('10001', 2), area('10002', 0)], date)
  assert.deepEqual(result.counts, { generatedAt: date, sourceCount: 3, unassigned: 1, counts: { 10001: 2, 10002: 0 } })
  assert.deepEqual(result['toilet-district-codes'].filter(Boolean), ['10001', '10001'])
  assert.equal(Object.keys(result['toilet-boundary-overrides']).length, 2)
})

test('refuse incomplete, duplicate or ambiguous data before writing any release files', () => {
  for (const invalid of [
    { ...response, toilets: response.toilets.slice(1) },
    { ...response, toilets: Array(3).fill(response.toilets[0]) },
    { ...response, meta: { ...response.meta, result_count: 1 } },
    { ...response, clusters: [{}] },
    { meta: { ...response.meta, total_count: 0, result_count: 0 } },
  ]) assert.throws(() => buildSnapshot(invalid, districts, districts, date))
  assert.throws(() => buildSnapshot(response, districts, districts.slice(1), date))
  assert.throws(() => buildSnapshot(response, [area('10001', 0), area('10002', 0)], districts, date))
})

test('only reuse a valid recent build snapshot', () => {
  const now = Date.parse(date)
  assert.equal(needsRefresh(date, now + 86_399_999), false)
  assert.equal(needsRefresh(date, now + 86_400_000), true)
  assert.equal(needsRefresh(date, now - 1), true)
  assert.equal(needsRefresh(undefined, now), true)
})
