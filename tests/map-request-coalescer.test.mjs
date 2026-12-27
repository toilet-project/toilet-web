import assert from 'node:assert/strict'
import test from 'node:test'
import { createMapRequestCoalescer } from '../src/lib/mapRequestCoalescer.ts'

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }

test('initial idle and resize share pending work, while a completed request is never cached', async () => {
  const requests = createMapRequestCoalescer(), pending = deferred(), scope = {}, map = {}
  let calls = 0
  const operation = async () => { calls++; await pending.promise }
  const first = requests.run([map, scope, 37, 38, 127, 128, 6, true], operation)
  await Promise.resolve()
  const idle = requests.run([map, scope, 37, 38, 127, 128, 6, true], operation)
  assert.equal(first, idle)
  assert.equal(calls, 1)
  pending.resolve(); await first
  await requests.run([map, scope, 37, 38, 127, 128, 6, true], operation)
  assert.equal(calls, 2)
})

test('changed bounds, zoom, list mode, SDK or private filter scope abort superseded work', async () => {
  const map = {}, scope = {}, original = [map, scope, 37, 38, 127, 128, 6, true]
  for (const [index, replacement] of [[0, {}], [1, {}], [2, 37.00000001], [3, 39], [4, 126], [5, 129], [6, 7], [7, false]]) {
    const requests = createMapRequestCoalescer(), old = deferred(), latest = deferred()
    let firstSignal, latestSignal
    const first = requests.run(original, async signal => { firstSignal = signal; await old.promise })
    await Promise.resolve()
    const changed = [...original]; changed[index] = replacement
    const second = requests.run(changed, async signal => { latestSignal = signal; await latest.promise })
    await Promise.resolve()
    assert.equal(firstSignal.aborted, true)
    assert.equal(latestSignal.aborted, false)
    old.resolve(); await first // A late completion cannot clear the replacement.
    assert.equal(requests.run(changed, async () => assert.fail('duplicate work')), second)
    latest.resolve(); await second
  }
})

test('logout/unmount cancels private pending work even when the next account has the same IDs', async () => {
  const requests = createMapRequestCoalescer(), pending = deferred()
  const sameIds = [1, 2], key = [{ likedIds: sameIds }]
  let signal, calls = 0
  const old = requests.run(key, async value => { signal = value; calls++; await pending.promise })
  await Promise.resolve(); requests.cancel()
  assert.equal(signal.aborted, true)
  const fresh = requests.run(key, async () => { calls++ })
  assert.notEqual(old, fresh)
  await fresh; pending.resolve(); await old
  assert.equal(calls, 2)
})

test('only a successful public render ignores immediate automatic echoes; reset, change, expiry and retry run', async () => {
  let now = 0, calls = 0
  const requests = createMapRequestCoalescer(() => now)
  const success = async () => { calls++; return {} }
  const key = [{}, {}, 37, 38, 127, 128, 6, true]
  await requests.run(key, success)
  now = 900
  await requests.run([...key], success, true)
  assert.equal(calls, 1)
  now = 1000
  await requests.run(key, success, true)
  await requests.run(key, success)
  await requests.run([...key, false], success, true)
  requests.cancel()
  await requests.run([...key, false], success, true)
  assert.equal(calls, 5)
  await requests.run(key, async () => {})
  await requests.run(key, success, true)
  assert.equal(calls, 6)
})

test('a superseded request scheduled in the same turn never starts', async () => {
  const requests = createMapRequestCoalescer()
  const old = requests.run([1], async () => assert.fail('cancelled before start'))
  const latest = requests.run([2], async () => {})
  await Promise.all([old, latest])
})

test('SDK idle preserves a displayed list until its original point expiry, even after a slow or clipped read', async () => {
  let now = 0, renders = 0
  const requests = createMapRequestCoalescer(() => now)
  const key = [{}, {}, 37, 38, 127, 128, 6, true]
  const render = async () => { renders++; return { publicExpiresAt: 15_000 } }
  await requests.run(key, render)
  now = 14_998
  await requests.run([...key], render, true)
  assert.equal(renders, 1)
  await requests.run(key, render) // Explicit actions still render.
  assert.equal(renders, 2)
  now = 14_999
  await requests.run(key, render, true)
  assert.equal(renders, 2)
  now = 15_000
  await requests.run(key, render, true)
  await requests.run(key, render, true) // Already expired when returned.
  assert.equal(renders, 4)
  now = 30_000
  await requests.run(key, async () => ({ publicExpiresAt: 45_000 }))
  requests.cancel()
  await requests.run(key, render, true)
  assert.equal(renders, 5)
})
