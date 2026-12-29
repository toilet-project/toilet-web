import assert from 'node:assert/strict'
import test from 'node:test'
import { createDetailFallback } from '../src/lib/detailFallback.ts'

function fixture(t) {
  t.mock.timers.enable({apis:['setTimeout', 'Date'], now:0})
  const fallback = createDetailFallback(Date.now)
  const requests = []
  const select = (id, retry = false) => fallback.schedule(id, retry, () => requests.push(id))
  return { select, route:fallback.routeChanged, requests, tick:ms => t.mock.timers.tick(ms) }
}

test('an early matching route supplies the selected card without the duplicate API request', t => {
  const {select, route, requests, tick} = fixture(t)
  select(1)
  tick(65)
  assert.equal(route(1), true)
  assert.equal(route(1), false, 'a second registration must not renew the cache entry')
  tick(10_000)
  assert.deepEqual(requests, [])
})

test('a slow route starts JSON after 80ms, then the next fallback starts immediately', t => {
  const {select, route, requests, tick} = fixture(t)
  select(1)
  tick(79)
  assert.deepEqual(requests, [])
  tick(1)
  assert.deepEqual(requests, [1])
  tick(1_700)
  assert.equal(route(1), false, 'once JSON starts, late route data cannot replace it')
  select(2)
  assert.deepEqual(requests, [1, 2])
  tick(140)
  route(2)
  select(3)
  tick(150)
  route(3)
  tick(10_000)
  assert.deepEqual(requests, [1, 2], 'the fast transition restores suppression for later choices')
})

test('a previously quick route cannot delay the next JSON request beyond 180ms', t => {
  const {select, route, requests, tick} = fixture(t)
  select(1)
  tick(165)
  assert.equal(route(1), false)
  select(2)
  tick(179)
  assert.deepEqual(requests, [1])
  tick(1)
  assert.deepEqual(requests, [1, 2])
  select(3)
  assert.deepEqual(requests, [1, 2, 3], 'a stalled navigation cannot delay the next card')
})

test('rapid replacement and close cancel pending timers, late unrelated routes cannot suppress a request', t => {
  const {select, route, requests, tick} = fixture(t)
  const closeA = select(1)
  tick(40)
  closeA()
  tick(500)
  assert.deepEqual(requests, [])
  const previous = select(2)
  tick(10)
  select(3)
  previous()
  route(2)
  tick(80)
  assert.deepEqual(requests, [3])
})

test('explicit retries and expired history entries refresh without a navigation wait', t => {
  const {select, route, requests, tick} = fixture(t)
  route(1)
  select(1)
  assert.deepEqual(requests, [1])
  select(2, true)
  assert.deepEqual(requests, [1, 2])
  tick(10_000)
  assert.deepEqual(requests, [1, 2])
})
