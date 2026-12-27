import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchMapCellOrigin, invalidateMapCells, mapCellGlobalKey, mapCellObjectKey, readThroughMapCell,
  readThroughMapCells, sanitizeMapCellOriginResponse } from '../src/server/mapCellCache.ts'

class FakeR2 {
  objects = new Map(); sequence = 0; readKeys = []
  async get(key) {
    this.readKeys.push(key)
    const found = this.objects.get(key)
    return found ? { etag: found.etag, json: async () => JSON.parse(found.value) } : null
  }
  async put(key, value, options = {}) {
    const current = this.objects.get(key), only = options.onlyIf
    if (only?.etagDoesNotMatch === '*' && current) return null
    if (only?.etagMatches && current?.etag !== only.etagMatches) return null
    const etag = `etag-${++this.sequence}`
    this.objects.set(key, { etag, value })
    return { etag }
  }
  value(key) { return JSON.parse(this.objects.get(key).value) }
}
const cell = { x: 2540, y: 750 }
const marker = (name, id = 1) => ({ id, name, latitude: 37.525, longitude: 127.025 })
const event = bounds => ({ toiletId: 1, revision: 1, action: 'UPSERT', catalogChanged: false,
  regionScopeComplete: true, regionBounds: bounds })
const viewportCells = [cell, { ...cell, x: cell.x + 1 }, { ...cell, y: cell.y + 1 }, { x: cell.x + 1, y: cell.y + 1 }]

test('a public miss starts its refill while another body is pending and a racing global edit wins', { timeout: 1500 }, async () => {
  const bucket = new FakeR2(), cells = viewportCells.slice(0, 2)
  await readThroughMapCell({ bucket, cell, fetchOrigin: async () => [marker('old')] })
  const get = bucket.get.bind(bucket), started = Promise.withResolvers(), release = Promise.withResolvers()
  let delayed = false
  bucket.get = async key => {
    const object = await get(key)
    if (delayed || key !== mapCellObjectKey(cell)) return object
    delayed = true
    await release.promise
    return object
  }
  let edited = false
  const viewport = readThroughMapCells({ bucket, cells, validateAfterRead: true, fetchOrigin: async () => {
    started.resolve()
    return [marker(edited ? 'new' : 'old')]
  } })
  await started.promise
  await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
  edited = true
  release.resolve()
  const result = await viewport
  assert.ok(result.every(entry => entry.toilets[0].name === 'new'))
  assert.ok(cells.every(item => bucket.value(mapCellObjectKey(item)).globalRevision === 1))
})

test('six public tasks overlap final writes without taking leases ahead of four origin slots', { timeout: 1500 }, async () => {
  const bucket = new FakeR2(), cells = Array.from({ length: 8 }, (_, index) => ({ ...cell, x: cell.x + index }))
  const put = bucket.put.bind(bucket), origins = [], leases = []
  const writes = Promise.withResolvers(), first = Promise.withResolvers(), next = Promise.withResolvers()
  const reads = cells.map(() => Promise.withResolvers())
  let time = 100
  bucket.put = async (key, value, options) => {
    const record = JSON.parse(value)
    if (record.state === 'loading') leases.push(record.leaseUntil)
    if (record.state === 'data') await writes.promise
    return put(key, value, options)
  }
  const viewport = readThroughMapCells({ bucket, cells, validateAfterRead: true, now: () => time,
    fetchOrigin: async item => {
      const index = origins.push(item) - 1
      if (origins.length === 4) first.resolve()
      if (origins.length === 6) next.resolve()
      await reads[index].promise
      return [marker(String(item.x))]
    } })
  await first.promise
  assert.equal(leases.length, 4)
  assert.equal(bucket.readKeys.length, 7)
  time += 5000
  reads[0].resolve()
  reads[1].resolve()
  await next.promise
  assert.equal(leases.length, 6)
  assert.equal(leases[4] - leases[0], 5000)
  assert.equal(bucket.readKeys.length, 7, 'two final writes and four origin calls occupy all six tasks')
  writes.resolve()
  reads.forEach(read => read.resolve())
  const result = await viewport
  assert.deepEqual(result.map(row => row.toilets[0].name), cells.map(item => String(item.x)))
  assert.equal(bucket.readKeys.length, cells.length + 2)
  assert.equal(bucket.sequence, cells.length * 2)
  bucket.readKeys = []
  await readThroughMapCells({ bucket, cells, validateAfterRead: true, now: () => time,
    fetchOrigin: async () => assert.fail('warm viewport should not refill') })
  assert.deepEqual(bucket.readKeys, [...cells.map(mapCellObjectKey), mapCellGlobalKey()])
})

test('a warm four-cell viewport shares two generation reads without sharing results between requests', async () => {
  const bucket = new FakeR2()
  const fetchOrigin = async cell => [marker(`cell-${cell.x}-${cell.y}`)]
  await readThroughMapCells({ bucket, cells: viewportCells, fetchOrigin })
  bucket.readKeys = []
  const first = await readThroughMapCells({ bucket, cells: viewportCells,
    fetchOrigin: async () => { throw new Error('warm viewport must not read origin') } })
  assert.deepEqual(first.map(result => result.source), ['hit', 'hit', 'hit', 'hit'])
  assert.deepEqual(first.map(result => result.toilets[0].name), viewportCells.map(cell => `cell-${cell.x}-${cell.y}`))
  assert.equal(bucket.readKeys.length, 6)
  assert.equal(bucket.readKeys.filter(key => key === mapCellGlobalKey()).length, 2)
  bucket.readKeys = []
  await readThroughMapCells({ bucket, cells: viewportCells, fetchOrigin })
  assert.equal(bucket.readKeys.length, 6, 'each viewport checks the current persisted generation again')
})

test('a warm single cell starts its body alongside the initial generation and still rechecks generation', { timeout: 1_000 }, async () => {
  const bucket = new FakeR2()
  await readThroughMapCells({ bucket, cells: [cell], fetchOrigin: async () => [marker('warm')] })
  bucket.readKeys = []
  const get = bucket.get.bind(bucket)
  let releaseGeneration
  const bodyStarted = new Promise(resolve => { releaseGeneration = resolve })
  let firstGeneration = true
  bucket.get = async key => {
    if (key === mapCellGlobalKey() && firstGeneration) {
      firstGeneration = false
      await bodyStarted
    }
    if (key === mapCellObjectKey(cell)) releaseGeneration()
    return get(key)
  }
  const [result] = await readThroughMapCells({ bucket, cells: [cell],
    fetchOrigin: async () => { throw new Error('warm single cell must not read origin') } })
  assert.deepEqual(result, { toilets: [marker('warm')], source: 'hit' })
  assert.equal(bucket.readKeys.length, 3, 'parallelizing the first reads does not remove visibility checks')
  assert.equal(bucket.readKeys.filter(key => key === mapCellGlobalKey()).length, 2)
})

test('a cold single cell has one initial and one final generation check', async () => {
  const bucket = new FakeR2()
  const [result] = await readThroughMapCells({ bucket, cells: [cell], fetchOrigin: async () => [marker('new')] })
  assert.deepEqual(result, { toilets: [marker('new')], source: 'miss' })
  assert.equal(bucket.readKeys.length, 3)
  assert.equal(bucket.readKeys.filter(key => key === mapCellGlobalKey()).length, 2)
})

test('cold and mixed viewports share one final generation read after all conditional writes', async () => {
  for (const warm of [0, 2]) {
    const bucket = new FakeR2()
    const cells = viewportCells
    const fetchOrigin = async () => [marker('fresh')]
    await readThroughMapCells({ bucket, cells: cells.slice(0, warm), fetchOrigin })
    bucket.readKeys = []
    const get = bucket.get.bind(bucket)
    const writesAtCheck = []
    bucket.get = async key => {
      if (key === mapCellGlobalKey()) writesAtCheck.push(bucket.sequence)
      return get(key)
    }
    const results = await readThroughMapCells({ bucket, cells, fetchOrigin })
    assert.equal(results.filter(result => result.source === 'miss').length, cells.length - warm)
    assert.deepEqual(writesAtCheck, [warm * 2, cells.length * 2])
    assert.equal(bucket.readKeys.length, cells.length + 2)
  }
})

test('a delayed initial generation cannot overwrite a cell refreshed by a newer request', async () => {
  const bucket = new FakeR2()
  const get = bucket.get.bind(bucket)
  let first = true
  bucket.get = async key => {
    if (key === mapCellObjectKey(cell) && first) {
      first = false
      await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
      await readThroughMapCell({ bucket, cell, fetchOrigin: async () => [marker('current')] })
    }
    return get(key)
  }
  const result = await readThroughMapCell({ bucket, cell, fetchOrigin: async () => assert.fail('unnecessary origin read') })
  assert.deepEqual(result.toilets, [marker('current')])
  assert.equal(bucket.value(mapCellObjectKey(cell)).globalRevision, 1)
})

test('missing or damaged generation metadata fails closed with one confirmation read', async () => {
  for (const damaged of [false, true]) {
    const bucket = new FakeR2()
    await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
    await readThroughMapCell({ bucket, cell, fetchOrigin: async () => [marker('previous')] })
    if (damaged) await bucket.put(mapCellGlobalKey(), JSON.stringify({ revision: 'broken' }))
    else bucket.objects.delete(mapCellGlobalKey())
    bucket.readKeys = []
    await assert.rejects(readThroughMapCell({ bucket, cell,
      fetchOrigin: async () => assert.fail('do not overwrite a later generation') }), /inconsistent map cell generation/i)
    assert.deepEqual(bucket.readKeys, [mapCellGlobalKey(), mapCellObjectKey(cell), mapCellGlobalKey()])
    assert.equal(bucket.value(mapCellObjectKey(cell)).globalRevision, 1)
  }
})

test('global invalidation after the last cold write retries the entire mixed viewport', async () => {
  const bucket = new FakeR2()
  const cells = viewportCells.slice(0, 2)
  await readThroughMapCell({ bucket, cell, fetchOrigin: async () => [marker('previous')] })
  const put = bucket.put.bind(bucket)
  let edited = false
  bucket.put = async (key, value, options) => {
    const result = await put(key, value, options)
    if (!edited && key === mapCellObjectKey(cells[1]) && JSON.parse(value).state === 'data') {
      edited = true
      await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
    }
    return result
  }
  const results = await readThroughMapCells({ bucket, cells,
    fetchOrigin: async () => [marker(edited ? 'current' : 'previous')] })
  assert.ok(results.every(result => result.toilets[0].name === 'current'))
})

for (const cells of [[cell], viewportCells]) {
test(`a global invalidation during a warm ${cells.length}-cell viewport reloads every cell before returning`, async () => {
  const bucket = new FakeR2()
  await readThroughMapCells({ bucket, cells, fetchOrigin: async () => [marker('old')] })
  const get = bucket.get.bind(bucket); let invalidated = false; let originReads = 0
  bucket.get = async key => {
    const object = await get(key)
    if (key !== mapCellObjectKey(cell) || invalidated) return object
    return { ...object, json: async () => {
      const value = await object.json()
      invalidated = true
      await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
      return value
    } }
  }
  const results = await readThroughMapCells({ bucket, cells,
    fetchOrigin: async () => { originReads++; return [marker('new')] } })
  assert.ok(results.every(result => result.toilets[0].name === 'new'))
  assert.equal(originReads, cells.length)
  assert.ok(cells.every(cell => bucket.value(mapCellObjectKey(cell)).globalRevision === 1))
})

test(`parallel ${cells.length}-cell reads reject old cells even when the initial generation finishes after their bodies`, async () => {
  const bucket = new FakeR2()
  await readThroughMapCells({ bucket, cells, fetchOrigin: async () => [marker('old')] })
  const get = bucket.get.bind(bucket)
  let releaseGeneration
  const afterBody = new Promise(resolve => { releaseGeneration = resolve })
  let waitForBody = true; let bodyRead = false
  bucket.get = async key => {
    if (key === mapCellGlobalKey() && waitForBody) {
      waitForBody = false
      await afterBody
    }
    const object = await get(key)
    if (key !== mapCellObjectKey(cell) || bodyRead) return object
    return { ...object, json: async () => {
      const value = await object.json()
      bodyRead = true
      await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
      releaseGeneration()
      return value
    } }
  }
  const results = await readThroughMapCells({ bucket, cells, fetchOrigin: async () => [marker('new')] })
  assert.ok(results.every(result => result.toilets[0].name === 'new'))
})
}

test('a scoped deletion refills only its cell and does not resurrect a removed marker', async () => {
  const bucket = new FakeR2(); let originReads = 0
  await readThroughMapCells({ bucket, cells: viewportCells, fetchOrigin: async () => [marker('visible')] })
  await invalidateMapCells(bucket, [event({ west: 127.025, east: 127.025, south: 37.525, north: 37.525 })])
  const results = await readThroughMapCells({ bucket, cells: viewportCells,
    fetchOrigin: async () => { originReads++; return [] } })
  assert.equal(originReads, 1)
  assert.deepEqual(results[0], { toilets: [], source: 'miss' })
  assert.ok(results.slice(1).every(result => result.source === 'hit'))
})

for (const cells of [[cell], viewportCells]) {
test(`a scoped invalidation during a ${cells.length}-cell cold fetch defeats the old lease writer`, async () => {
  const bucket = new FakeR2(); let targetedReads = 0
  const results = await readThroughMapCells({ bucket, cells, fetchOrigin: async current => {
    if (current.x !== cell.x || current.y !== cell.y) return [marker('unchanged')]
    if (++targetedReads === 1) {
      await invalidateMapCells(bucket, [event({ west: 127.025, east: 127.025, south: 37.525, north: 37.525 })])
      return [marker('removed')]
    }
    return []
  } })
  assert.equal(targetedReads, 2)
  assert.deepEqual(results[0].toilets, [])
})

test(`a global invalidation during a ${cells.length}-cell cold fetch cannot mix old and new generations`, async () => {
  const bucket = new FakeR2(); let invalidated = false
  const results = await readThroughMapCells({ bucket, cells, fetchOrigin: async () => {
    if (!invalidated) {
      invalidated = true
      await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
      return [marker('old')]
    }
    return [marker('new')]
  } })
  assert.ok(results.every(result => result.toilets[0].name === 'new'))
  assert.ok(cells.every(cell => bucket.value(mapCellObjectKey(cell)).globalRevision === 1))
})

test(`simultaneous ${cells.length}-cell cold viewports keep one origin lease per cell`, async () => {
  const bucket = new FakeR2(); const reads = new Map()
  const fetchOrigin = async cell => {
    const key = mapCellObjectKey(cell)
    reads.set(key, (reads.get(key) ?? 0) + 1)
    await new Promise(resolve => setTimeout(resolve, 20))
    return [marker('fresh')]
  }
  const results = await Promise.all(Array.from({ length: 8 }, () => readThroughMapCells({ bucket, cells, fetchOrigin })))
  assert.equal(reads.size, cells.length)
  assert.ok([...reads.values()].every(reads => reads === 1))
  assert.ok(results.flat().every(result => result.toilets[0].name === 'fresh'))
})
}

test('legacy map reads remain available when an older API rejects /map-cell', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async url => {
    calls.push(String(url))
    if (calls.length === 1) return { status: 400, ok: false }
    return { status: 200, ok: true, json: async () => ({ meta: { display_type: 'MARKER' },
      toilets: [marker('fallback', 17)] }) }
  }
  try {
    const result = await fetchMapCellOrigin(cell)
    assert.equal(result[0].name, 'fallback')
    assert.match(calls[0], /\/api\/v1\/toilets\/map-cell\?/)
    assert.match(calls[1], /\/api\/v1\/toilets\?/)
    assert.match(calls[1], /includeList=false/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('simultaneous cold readers cause one origin read and reuse a stable R2 key', async () => {
  const bucket = new FakeR2(); let originReads = 0
  const fetchOrigin = async () => { originReads++; await new Promise(resolve => setTimeout(resolve, 25)); return [marker('fresh')] }
  const results = await Promise.all(Array.from({ length: 18 }, () =>
    readThroughMapCell({ bucket, cell, fetchOrigin })))
  assert.equal(originReads, 1)
  assert.ok(results.every(result => result.toilets[0].name === 'fresh'))
  assert.equal(bucket.value(mapCellObjectKey(cell)).state, 'data')
  assert.equal(bucket.objects.size, 1)
})

test('a scoped edit invalidates the old map cell before a fresh read', async () => {
  const bucket = new FakeR2(); let value = 'before'; let originReads = 0
  const fetchOrigin = async () => { originReads++; return [marker(value)] }
  await readThroughMapCell({ bucket, cell, fetchOrigin })
  value = 'after'
  assert.equal(await invalidateMapCells(bucket, [event({ west: 127.025, east: 127.025,
    south: 37.525, north: 37.525 })]), 'scoped')
  assert.equal(bucket.value(mapCellObjectKey(cell)).state, 'invalidated')
  const updated = await readThroughMapCell({ bucket, cell, fetchOrigin })
  assert.equal(updated.toilets[0].name, 'after')
  assert.equal(originReads, 2)
  assert.equal(bucket.objects.size, 1)
})

test('unknown scope advances the global generation without per-deploy copies', async () => {
  const bucket = new FakeR2(); let value = 'old'
  const fetchOrigin = async () => [marker(value)]
  await readThroughMapCell({ bucket, cell, fetchOrigin })
  value = 'new'
  assert.equal(await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }]), 'global')
  assert.equal(bucket.value(mapCellGlobalKey()).revision, 1)
  const current = await readThroughMapCell({ bucket, cell, fetchOrigin })
  assert.equal(current.toilets[0].name, 'new')
  assert.equal(bucket.objects.size, 2)
})

test('invalidation during refresh prevents a stale writer from restoring old data', async () => {
  const bucket = new FakeR2(); let reads = 0
  const result = await readThroughMapCell({ bucket, cell, fetchOrigin: async () => {
    reads++
    if (reads === 1) {
      await invalidateMapCells(bucket, [event({ west: 127.025, east: 127.025,
        south: 37.525, north: 37.525 })])
      return [marker('old')]
    }
    return [marker('new')]
  } })
  assert.equal(result.toilets[0].name, 'new')
  assert.equal(reads, 2)
})

test('global invalidation during a cold read retries with the new generation', async () => {
  const bucket = new FakeR2(); let reads = 0
  const result = await readThroughMapCell({ bucket, cell, fetchOrigin: async () => {
    reads++
    if (reads === 1) {
      await invalidateMapCells(bucket, [{ ...event(null), regionScopeComplete: false }])
      return [marker('old')]
    }
    return [marker('new')]
  } })
  assert.equal(result.toilets[0].name, 'new')
  assert.equal(reads, 2)
  assert.equal(bucket.value(mapCellObjectKey(cell)).globalRevision, 1)
})

test('failed refresh cannot serve stale data after a scoped invalidation', async () => {
  const bucket = new FakeR2(); let time = 1_000; let reads = 0
  await readThroughMapCell({ bucket, cell, now: () => time, fetchOrigin: async () => [marker('old')] })
  time += 31 * 24 * 60 * 60 * 1000
  const result = await readThroughMapCell({ bucket, cell, now: () => time, fetchOrigin: async () => {
    reads++
    if (reads === 1) {
      await invalidateMapCells(bucket, [event({ west: 127.025, east: 127.025,
        south: 37.525, north: 37.525 })], () => time)
      throw new Error('old refresh failed')
    }
    return [marker('new')]
  } })
  assert.equal(result.toilets[0].name, 'new')
  assert.equal(reads, 2)
})

test('the cached marker excludes addresses and unknown origin fields', () => {
  const input = { meta: { display_type: 'MARKER' }, toilets: [{ ...marker('한국어'),
    email: 'hidden@example.test', translations: { en: { name: 'Restroom', roadAddress: 'long address', secret: 'token' } },
    displayGroupTranslations: { en: 'Group', bad: 4 } }] }
  const [value] = sanitizeMapCellOriginResponse(input, cell)
  assert.equal(value.email, undefined)
  assert.deepEqual(value.translations, { en: { name: 'Restroom', roadAddress: null, jibunAddress: null } })
  assert.deepEqual(value.displayGroupTranslations, { en: 'Group' })
})

test('an API response with explicit zero counts and no toilet list is an empty cell', () => {
  const empty = { meta: { display_type: 'MARKER', total_count: 0, result_count: 0 } }
  assert.deepEqual(sanitizeMapCellOriginResponse(empty, cell), [])
  assert.throws(() => sanitizeMapCellOriginResponse({ ...empty,
    meta: { ...empty.meta, total_count: 1 } }, cell), /Invalid map cell origin response/)
})
