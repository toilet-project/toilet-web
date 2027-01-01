import test from 'node:test'
import assert from 'node:assert/strict'
import { addressKey, markerKey, reviewedMarkers } from '../src/server/boundaryLinkReview.ts'
import { getDistrict } from '../src/lib/regions.ts'
import { regionDirectoryEntries } from '../src/lib/regionDirectory.ts'
import reviews from '../data/regions/boundary-links.json' with { type: 'json' }

const point = { id: 9000001, name: 'Test', latitude: 33.011, longitude: 124.01,
  translations: { en: { name: 'Test EN', roadAddress: 'A' }, ja: { name: 'テスト' } } }
const detail = { ...point, roadAddress: 'Road 1', jibunAddress: '', region: { sidoName: 'Test', sigunguName: 'A' } }
const checks = { [markerKey(point)]: addressKey(detail) }
const result = (...toilets) => ({ meta: { display_type: 'MARKER', map_level: 8, total_count: toilets.length,
  result_count: toilets.length }, toilets })

test('review file only contains district keys and unique marker/address checks', () => {
  const keys = new Set()
  for (const [code, group] of Object.entries(reviews)) {
    assert.ok(getDistrict(code.slice(0, 2), code))
    for (const [k, v] of Object.entries(group)) {
      assert.ok(/^[a-f0-9]{64}$/.test(k) && /^[a-f0-9]{64}$/.test(v) && !keys.has(k))
      keys.add(k)
    }
  }
  assert.equal(Object.keys(reviews).length, 44)
  assert.equal(keys.size, 134)
})

test('only public reviewed links survive and use the existing translated or Korean numeric canonical', async () => {
  let reads = 0
  const rows = await reviewedMarkers(result(point, { ...point, id: point.id + 1 }), checks, () => false,
    async id => { reads++; assert.equal(id, String(point.id)); return detail })
  assert.equal(reads, 1)
  assert.deepEqual(rows, [point])
  assert.equal(regionDirectoryEntries(rows, 'en')[0].href, '/en/toilet/9000001')
  assert.equal(regionDirectoryEntries(rows, 'ja')[0].href, '/toilet/9000001')
  assert.equal(regionDirectoryEntries(rows, 'ko')[0].href, '/toilet/9000001')
})

test('no lookup for removed, moved, unreviewed, reassigned or incomplete source records', async () => {
  let reads = 0
  const read = async () => { reads++; return detail }
  for (const response of [result(), result({ ...point, id: 2 }), result({ ...point, latitude: 33.0110001 })])
    assert.deepEqual(await reviewedMarkers(response, checks, () => false, read), [])
  assert.deepEqual(await reviewedMarkers(result(point), checks, () => true, read), [])
  const invalid = result(point)
  invalid.meta.total_count++
  await assert.rejects(reviewedMarkers(invalid, checks, () => false, read))
  assert.equal(reads, 0)
})

test('withdrawn or stale details cannot restore a link, even on a lookup failure', async () => {
  for (const value of [null, { ...detail, region: null }, { ...detail, id: 2 }, { ...detail, latitude: 33.012 },
    { ...detail, roadAddress: 'Road 2' }, { ...detail, jibunAddress: '123' }])
    assert.deepEqual(await reviewedMarkers(result(point), checks, () => false, async () => value), [])
  assert.deepEqual(await reviewedMarkers(result(point), checks, () => false, async () => { throw Error() }), [])
})
