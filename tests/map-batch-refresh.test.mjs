import assert from 'node:assert/strict'
import test from 'node:test'
import { invalidateMapCells } from '../src/server/mapCellCache.ts'
import { mapSourceCellBucket, readMapSourceRecords } from '../src/server/mapSourceCells.ts'

class Bucket {
  objects = new Map()
  reads = 0
  writes = 0
  async get(key) {
    this.reads++
    const current = this.objects.get(key)
    return current ? { etag: current.etag, json: async () => JSON.parse(current.value) } : null
  }
  async put(key, value, { onlyIf }) {
    const current = this.objects.get(key)
    if (onlyIf.etagDoesNotMatch === '*' ? current : current?.etag !== onlyIf.etagMatches) return null
    const etag = String(++this.writes)
    this.objects.set(key, { etag, value })
    return { etag }
  }
  records() {
    return [...this.objects.values()].map(entry => JSON.parse(entry.value)).filter(row => row.cell)
  }
}

const cells = Array.from({ length: 6 }, (_, i) => ({ x: 2540 + i % 3, y: 750 + Math.floor(i / 3) }))
const rows = (cell, name = 'current') => [{ id: cells.indexOf(cell) + 1, name,
  latitude: (cell.y + 0.5) / 20, longitude: (cell.x + 0.5) / 20, filterSchema: 3, filterFlags: 0 }]
const batch = async range => range.map(cell => rows(cell))
const unexpected = () => assert.fail('unexpected origin read')
const read = (bucket, range = cells, fetchBatch = batch, one = unexpected) =>
  readMapSourceRecords(bucket, range, one, { fetchBatch })
const bodies = result => result.results.map(cell => cell.toilets)
const expected = cells.map(cell => rows(cell))

test('a six-cell miss takes every lease before one origin call, then hits with one visibility read', async () => {
  const bucket = new Bucket()
  const cold = await read(bucket, cells, async (range, pointsOnly) => {
    assert.equal(pointsOnly, false)
    assert.deepEqual(range, cells)
    assert.deepEqual(bucket.records().map(row => row.state), cells.map(() => 'loading'))
    return batch(range)
  })
  assert.deepEqual(bodies(cold), expected)
  assert.equal(cold.originReads, 1)
  assert.equal(cold.source, 'miss')
  assert.equal(bucket.reads, cells.length + 2)
  assert.equal(bucket.writes, cells.length * 2)
  bucket.reads = 0
  const warm = await read(bucket, cells, unexpected)
  assert.deepEqual(bodies(warm), expected)
  assert.equal(warm.source, 'hit')
  assert.equal(warm.originReads, 0)
  assert.equal(bucket.reads, cells.length + 1)
  assert.equal(bucket.writes, cells.length * 2)
})

test('a partial rectangle refreshes only its missing row and preserves warm cell order', async () => {
  const bucket = new Bucket()
  await read(bucket, cells.slice(0, 3))
  const result = await read(bucket, cells, async range => {
    assert.deepEqual(range, cells.slice(3))
    return batch(range)
  })
  assert.equal(result.originReads, 1)
  assert.deepEqual(bodies(result), expected)
  assert.deepEqual(result.results.map(row => row.source), ['hit', 'hit', 'hit', 'miss', 'miss', 'miss'])
  assert.equal(bucket.writes, cells.length * 2)
})

test('non-rectangular holes fall back to independent misses without fetching or rewriting warm cells', async () => {
  const bucket = new Bucket()
  await read(bucket, [cells[1], cells[4]])
  const requested = []
  const result = await read(bucket, cells, unexpected, async cell => {
    requested.push(cell)
    return rows(cell)
  })
  assert.deepEqual(new Set(requested), new Set([cells[0], cells[2], cells[3], cells[5]]))
  assert.equal(result.originReads, 4)
  assert.deepEqual(bodies(result), expected)
  assert.equal(bucket.writes, cells.length * 2)
})

test('duplicate readers share the in-flight leases and publish one complete rectangle', { timeout: 2500 }, async () => {
  const bucket = new Bucket(), started = Promise.withResolvers(), release = Promise.withResolvers()
  const first = read(bucket, cells, async range => {
    started.resolve()
    await release.promise
    return batch(range)
  })
  await started.promise
  const second = read(bucket, cells, unexpected)
  await new Promise(resolve => setImmediate(resolve))
  release.resolve()
  const [owner, waiter] = await Promise.all([first, second])
  assert.deepEqual(bodies(owner), expected)
  assert.deepEqual(bodies(waiter), expected)
  assert.equal(owner.originReads, 1)
  assert.equal(waiter.originReads, 0)
  assert.equal(bucket.writes, cells.length * 2)
})

for (const scope of ['scoped', 'global']) {
  test(`a ${scope} edit during a batch wins over the original snapshot and survives a warm reread`, async () => {
    const bucket = new Bucket()
    const global = scope === 'global'
    const result = await read(bucket, cells, async range => {
      const snapshot = range.map(cell => rows(cell, global || cell === cells[0] ? 'removed' : 'current'))
      const event = { toiletId: 1, revision: 2, action: 'UPSERT', catalogChanged: false, regionScopeComplete: !global,
        regionBounds: global ? null : { south: 37.525, north: 37.525, west: 127.025, east: 127.025 } }
      assert.equal(await invalidateMapCells(mapSourceCellBucket(bucket), [event]), scope)
      return snapshot
    }, async cell => rows(cell))
    assert.deepEqual(bodies(result), expected)
    assert.equal(result.originReads, 1 + (global ? cells.length : 1))
    assert.deepEqual(bodies(await read(bucket, cells, unexpected)), expected)
    assert.ok(bucket.records().every(row => row.state === 'data' && row.globalRevision === Number(global)))
  })
}

test('origin errors and incomplete batches release every lease and allow immediate recovery', async () => {
  for (const fail of [async () => { throw new Error('origin unavailable') }, async () => [[]]]) {
    const bucket = new Bucket()
    await assert.rejects(read(bucket, cells, fail), /origin unavailable|Incomplete cell batch/)
    assert.deepEqual(bucket.records().map(row => row.state), cells.map(() => 'invalidated'))
    const recovered = await read(bucket)
    assert.equal(recovered.originReads, 1)
    assert.deepEqual(bodies(recovered), expected)
  }
})

test('point-only batches never overwrite or populate the shared named source', async () => {
  const bucket = new Bucket()
  await read(bucket, cells.slice(0, 3))
  const { reads, writes } = bucket
  const result = await readMapSourceRecords(bucket, cells, unexpected, { pointsOnly: true,
    fetchBatch: async (range, pointsOnly) => {
      assert.equal(pointsOnly, true)
      return range.map(cell => rows(cell, ''))
    } })
  assert.equal(result.source, 'points')
  assert.equal(result.originReads, 1)
  assert.equal(bucket.reads, reads)
  assert.equal(bucket.writes, writes)
  assert.deepEqual(bodies(await read(bucket, cells.slice(0, 3), unexpected)), expected.slice(0, 3))
})
