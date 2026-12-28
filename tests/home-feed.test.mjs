import test from 'node:test'
import assert from 'node:assert/strict'
import { createHomeFeed } from '../src/lib/homeFeed.ts'

const flush = () => new Promise(resolve => queueMicrotask(resolve))

test('restoration does not extend the public deadline or start another foreground read', async t => {
  const { feed, requests, tick } = setup(t)
  const stop = feed.subscribe(() => {})
  feed.restore({ value: 'expired', expiresAt: Date.now() })
  feed.restore({ value: 'invalid', expiresAt: Infinity })
  assert.deepEqual(feed.getSnapshot(), {})
  feed.restore({ value: 'cached', expiresAt: Date.now() + 15_000 })
  await flush()
  assert.equal(feed.getSnapshot().data, 'cached')
  assert.equal(requests.length, 0)
  tick(5000)
  assert.equal(requests.length, 1)
  assert.equal(feed.getSnapshot().data, 'cached')
  tick(10_000)
  assert.equal(feed.getSnapshot().data, undefined)
  assert.ok(requests[0].signal.aborted)
  stop()
})

test('authenticated feeds never adopt an anonymous snapshot', async t => {
  const { feed } = setup(t, true)
  feed.restore({ value: 'anonymous', expiresAt: Date.now() + 1000 })
  assert.deepEqual(feed.getSnapshot(), {})
})

function setup(t, personal = false) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  globalThis.document = Object.assign(new EventTarget(), { hidden: false })
  globalThis.window = new EventTarget()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true, writable: true })
  t.after(() => {
    delete navigator.onLine
    delete globalThis.window
    delete globalThis.document
  })
  const requests = []
  const feed = createHomeFeed(signal => new Promise((resolve, reject) => {
    requests.push({ signal, respond: (value, ttl = Infinity) => resolve({ value, expiresAt: Date.now() + ttl }), reject })
  }), personal)
  return { feed, requests, tick: ms => t.mock.timers.tick(ms) }
}

test('concurrent readers share one load, revisits reuse public rows, periodic refresh leaves them mounted', async t => {
  const { feed, requests, tick } = setup(t)
  const stop = feed.subscribe(() => {})
  const stopOther = feed.subscribe(() => {})
  await flush()
  assert.equal(requests.length, 1)
  requests[0].respond('first')
  await flush()
  stop()
  stopOther()
  tick(59_999)
  assert.equal(feed.getSnapshot().data, 'first')
  const close = feed.subscribe(() => {})
  await flush()
  assert.equal(requests.length, 1)
  tick(1)
  assert.equal(requests.length, 2)
  assert.equal(feed.getSnapshot().data, 'first')
  requests[1].respond('second')
  await flush()
  assert.equal(feed.getSnapshot().data, 'second')
  close()
  tick(60_000)
  assert.deepEqual(feed.getSnapshot(), {})
  assert.equal(requests.length, 2)
})

test('offline and hidden readers pause and resume without duplicate reads', async t => {
  const { feed, requests, tick } = setup(t)
  const stop = feed.subscribe(() => {})
  await flush()
  requests[0].respond('first')
  await flush()
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  tick(60_000)
  navigator.onLine = false
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(requests.length, 1)
  navigator.onLine = true
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('pageshow'))
  assert.equal(requests.length, 2)
  assert.equal(feed.getSnapshot().data, undefined)
  stop()
  assert.ok(requests[1].signal.aborted)
})

test('pausing a private read discards its value, revocation blocks late responses', async t => {
  const { feed, requests } = setup(t, true)
  const stop = feed.subscribe(() => {})
  await flush()
  feed.invalidate()
  requests[0].respond('withdrawn')
  await flush()
  assert.ok(requests[0].signal.aborted)
  assert.deepEqual(feed.getSnapshot(), {})
  requests[1].respond('private')
  await flush()
  assert.equal(feed.getSnapshot().data, 'private')
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(feed.getSnapshot(), {})
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(requests.length, 3)
  stop()
  assert.ok(requests[2].signal.aborted)
})

test('the preview deadline cuts off old data even during refresh and failures clear rows', async t => {
  const { feed, requests, tick } = setup(t)
  const stop = feed.subscribe(() => {})
  await flush()
  requests[0].respond('preview', 3000)
  await flush()
  tick(3000)
  assert.equal(feed.getSnapshot().data, undefined)
  requests[1].reject(new Error())
  await flush()
  assert.equal(feed.getSnapshot().error, true)
  feed.invalidate()
  await flush()
  requests[2].respond('valid')
  await flush()
  tick(60_000)
  tick(10_000)
  assert.equal(feed.getSnapshot().error, true)
  assert.ok(requests[3].signal.aborted)
  stop()
})
