import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { clusterScreenPoints } from '../src/lib/mapScreenClusters.ts'

const pin = (longitude, latitude, id) => ({ longitude, latitude, id, count: 1 })
const project = point => ({ x: point.longitude, y: point.latitude })
const group = (points, level = 6, mobile = false) => clusterScreenPoints(points, level, mobile, project)

test('close zoom preserves every pin without projection or reordering', () => {
  const points = [pin(9, 9, 1), pin(8, 8, 2)]
  for (const level of [1, 2, 3, 4]) {
    assert.equal(clusterScreenPoints(points, level, true, () => assert.fail('unexpected projection')), points)
  }
})

test('isolated pins and same-coordinate groups keep their identities and actions', () => {
  const real = pin(100, 100, 1)
  const toilets = [pin(300, 100, 2), pin(300, 100, 3)]
  const same = { longitude: 300, latitude: 100, count: 2, toilets, displayGroupName: '역' }
  const displayed = group([same, real])
  assert.equal(displayed[0], real)
  assert.equal(displayed[1], same)
})

test('nearby cells at a four-way boundary merge using facility counts and discard individual labels', () => {
  const points = [
    { longitude: 166, latitude: 166, count: 4 },
    pin(170, 166, 9),
    { longitude: 166, latitude: 170, count: 2, toilets: [], displayGroupName: '역' },
    pin(170, 170, 10),
  ]
  assert.deepEqual(group(points), [{ count: 8, longitude: 167, latitude: 167.5 }])
  assert.deepEqual(group(points.slice().reverse()), group(points))
})

test('nearby cells do not drag a chain into the next row and ordering is stable for negative offsets', () => {
  const first = pin(112, 166, 1)
  const second = { longitude: 185, latitude: 166, count: 8 }
  const third = pin(242, 170, 3)
  const left = pin(-200, -100, 4)
  const points = [third, second, left, first]
  const displayed = group(points)
  assert.deepEqual(displayed.map(point => point.count), [1, 9, 1])
  assert.equal(displayed[0], left)
  assert.equal(displayed[2], third)
  assert.deepEqual(displayed, group(points.slice().reverse()))
})

test('city zoom reduces marker density on both layouts without losing any facilities', () => {
  const points = Array.from({ length: 60 * 40 }, (_, id) => pin(id % 60 * 20, Math.floor(id / 60) * 20, id))
  for (const mobile of [false, true]) {
    const sizes = [5, 6, 7, 8, 9].map(level => {
      const displayed = group(points, level, mobile)
      assert.equal(displayed.reduce((sum, point) => sum + point.count, 0), points.length)
      return displayed.length
    })
    assert.ok(sizes[1] < sizes[0] * 0.75)
    assert.ok(sizes[2] < sizes[1])
    assert.ok(sizes[3] <= sizes[2] && sizes[4] <= sizes[3])
    assert.ok(sizes[4] > 1)
  }
  assert.ok(group(points, 7, true).length > group(points, 7, false).length)
})

test('an anonymous server cell with count one uses the zoom button instead of a detail pin', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const start = app.indexOf('if (point.count > 1 || point.id == null)')
  assert.ok(start >= 0)
  const branch = app.slice(start, app.indexOf('return { overlay }', start))
  assert.match(branch, /if \(isCoordinateGroup\) \{\s*openCoordinateGroup\(point\)/)
  assert.match(branch, /map\.setLevel\(Math\.max\(1, map\.getLevel\(\) - 2\)/)
  assert.match(branch, /map\.setCenter\(position\)/)
  assert.doesNotMatch(branch, /map\.panTo\(/)
})
