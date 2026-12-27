import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { observeHomeLocation, useHomeLocation } from '../src/components/useHomeLocation.ts'

const flush = () => new Promise(resolve => setImmediate(resolve))
const fix = { coords: { latitude: 36.3, longitude: 127.3, accuracy: 25 }, timestamp: 123 }

function setup(t, state, overrides = {}) {
  const calls = [], changes = []
  const permission = Object.assign(new EventTarget(), { state })
  const browser = {
    permissions: { query: async () => permission },
    geolocation: { getCurrentPosition(ok, fail, options) { calls.push({ ok, fail, options }) } },
    ...overrides,
  }
  const session = observeHomeLocation(browser, value => changes.push(value))
  t.after(session.dispose)
  function change(state) {
    permission.state = state
    permission.dispatchEvent(new Event('change'))
  }
  return { ...session, permission, change, calls, changes }
}

test('home renders a neutral state before hydration, without using browser APIs', () => {
  function Home() {
    const { status, coordinates, request } = useHomeLocation()
    assert.equal(coordinates, null)
    assert.equal(typeof request, 'function')
    return status
  }
  assert.equal(renderToString(createElement(Home)), 'prompt')
})

test('prompt or unavailable permission checks wait for an explicit click and coalesce a second click', async t => {
  for (const options of [{}, { permissions: undefined }, { permissions: { query: async () => { throw Error() } } }]) {
    const { request, calls, changes } = setup(t, 'prompt', options)
    await flush()
    assert.equal(calls.length, 0)
    request()
    request()
    assert.equal(calls.length, 1)
    assert.equal(changes.at(-1).status, 'locating')
    calls[0].ok(fix)
    await flush()
    assert.deepEqual(changes.at(-1), { status: 'ready', coordinates: { latitude: 36.3, longitude: 127.3 } })
  }
})

test('a grant starts one fresh fix, revocation clears the fix and ignores any pending callback', async t => {
  const { calls, changes, change, request } = setup(t, 'granted')
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.enableHighAccuracy, false)
  assert.equal(calls[0].options.maximumAge, 0)
  calls[0].ok(fix)
  await flush()
  change('denied')
  assert.deepEqual(changes.at(-1), { status: 'denied', coordinates: null })
  request()
  assert.equal(calls.length, 1)
  change('granted')
  assert.equal(calls.length, 2)
  change('prompt')
  calls[1].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), { status: 'prompt', coordinates: null })
})

test('a click before the permission query returns survives prompt and grant events without a second fix', async t => {
  const { request, calls, changes, change } = setup(t, 'prompt')
  request()
  await flush()
  change('granted')
  calls[0].ok(fix)
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(changes.at(-1).status, 'ready')
})

test('denied and unsupported do not auto-prompt, and errors can be retried', async t => {
  const unsupported = setup(t, 'granted', { geolocation: undefined })
  unsupported.request()
  const { request, calls, changes, change } = setup(t, 'denied')
  await flush()
  assert.deepEqual(unsupported.changes.at(-1), { status: 'unsupported', coordinates: null })
  assert.equal(calls.length, 0)
  assert.equal(changes.at(-1).status, 'denied')
  change('prompt')
  for (const [code, status] of [[1, 'denied'], [2, 'unavailable'], [3, 'unavailable']]) {
    request()
    calls.at(-1).fail({ code })
    await flush()
    assert.deepEqual(changes.at(-1), { status, coordinates: null })
  }
  request()
  calls.at(-1).ok({ coords: { latitude: NaN, longitude: 0 } })
  await flush()
  assert.deepEqual(changes.at(-1), { status: 'unavailable', coordinates: null })
})

test('unmount cancels both pending permission setup and location callbacks', async t => {
  const early = setup(t, 'granted')
  early.dispose()
  const active = setup(t, 'granted')
  await flush()
  assert.equal(early.calls.length, 0)
  assert.equal(getEventListeners(early.permission, 'change').length, 0)
  active.dispose()
  assert.equal(getEventListeners(active.permission, 'change').length, 0)
  active.calls[0].ok(fix)
  await flush()
  assert.deepEqual(active.changes.map(change => change.status), ['locating'])
})
