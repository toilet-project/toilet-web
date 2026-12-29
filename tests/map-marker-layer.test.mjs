import assert from 'node:assert/strict'
import test from 'node:test'
import { createMapMarkerLayer } from '../src/lib/mapMarkerLayer.ts'

const pin = id => ({ id, count: 1, latitude: 37, longitude: 127 + id / 10000 })

test('a small pan preserves overlapping buttons and only detaches departed pins', () => {
  const removed = []
  const layer = createMapMarkerLayer(entry => removed.push(entry))
  const create = binding => ({ binding })
  const points = Array.from({ length: 500 }, (_, i) => pin(i + 1))
  const initial = layer.update(points, 'ko', undefined, create)
  const moved = points.slice(1).map(p => ({ ...p, toiletType: 'new' }))
  assert.equal(layer.update([...moved, pin(501)], 'ko', undefined, create).length, 1)
  assert.deepEqual(removed, [initial[0]])
  assert.equal(initial[1].binding.point.toiletType, 'new')
  layer.clear()
  layer.clear()
  assert.equal(new Set(removed).size, 501)
  assert.equal(removed.length, 501)
})

test('group clicks use the latest members and loader, and changed labels, positions or cluster types replace overlays', () => {
  const removed = []
  const layer = createMapMarkerLayer(entry => removed.push(entry))
  const create = binding => ({ click: () => binding.loadGroups(binding.point) })
  const group = { latitude: 37, longitude: 127, count: 2, toilets: [pin(1), pin(2)] }
  const [first] = layer.update([group], 'ko', () => 'old', create)
  const next = { ...group, toilets: [pin(1), pin(3)] }
  assert.deepEqual(layer.update([next], 'ko', p => p.toilets[1].id, create), [])
  assert.equal(first.click(), 3)
  for (const [marker, style] of [[{ ...next, displayGroupName: 'new' }, 'ko'],
    [{ ...next, displayGroupName: 'new' }, 'ja'], [{ ...next, toilets: undefined }, 'ja'],
    [{ ...next, toilets: undefined, latitude: 37.1 }, 'ja']]) {
    assert.equal(layer.update([marker], style, undefined, create).length, 1)
  }
  assert.equal(removed.length, 4)
})
