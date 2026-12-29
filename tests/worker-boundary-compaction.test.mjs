import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { compactRegions } from '../scripts/compact-worker-regions.mjs'

test('only identical known region literals share bytes and callers keep distinct data', () => {
  const region = { type: 'FeatureCollection', features: [{ name: '구', coordinates: [[127.1, 37.2]] }] }
  const raw = JSON.stringify(region).replace('구', '\\uAD6C')
  const call = "JSON.parse('" + raw + "')"
  const source = 'const read = () => ' + call + '; const other = () => ' + call + ';'
  const output = compactRegions(source, [region])
  assert.equal(output.split(raw).length, 2)
  const [first, second] = runInNewContext(output + '[read(),other()]')
  first.features[0].name = 'changed'
  assert.deepEqual(JSON.parse(JSON.stringify(second)), region)
  assert.equal(compactRegions(output, [region]), output)
  assert.equal(compactRegions(source, [{ ...region, features: [] }]), source)
  assert.equal(compactRegions(call, [region]), call)
  assert.throws(() => compactRegions('let __gdBoundaryJson0;' + source, [region]), /collision/)
})
