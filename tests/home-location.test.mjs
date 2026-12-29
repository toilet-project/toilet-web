import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { observeHomeLocation, useHomeLocation } from '../src/components/useHomeLocation.ts'

const flush = () => new Promise(resolve => setImmediate(resolve))
const fix = { coords: { latitude: 36.3, longitude: 127.3, accuracy: 25 }, get timestamp() { return Date.now() } }
const recent = () => ({ ...fix, timestamp: Date.now() - 3_000 })
const ready = { status: 'ready', coordinates: { latitude: 36.3, longitude: 127.3 }, refreshing: false, refreshFailed: false }
const empty = status => ({ status, coordinates: null, refreshing: false, refreshFailed: false })

function setup(t, state, overrides = {}, startup) {
  const calls = [], changes = []
  const permission = Object.assign(new EventTarget(), { state })
  const browser = {
    permissions: { query: async () => permission },
    geolocation: { getCurrentPosition(ok, fail, options) { calls.push({ ok, fail, options }) } },
    ...overrides,
  }
  if (startup) {
    for (const [key, value] of Object.entries({ navigator: browser, window: { __homePosition: startup } })) {
      const original = Object.getOwnPropertyDescriptor(globalThis, key)
      Object.defineProperty(globalThis, key, { configurable: true, value })
      t.after(() => {
        if (original) Object.defineProperty(globalThis, key, original)
        else delete globalThis[key]
      })
    }
  }
  const session = observeHomeLocation(browser, value => changes.push(value))
  t.after(session.dispose)
  function change(state) {
    permission.state = state
    permission.dispatchEvent(new Event('change'))
  }
  return { ...session, permission, change, calls, changes }
}

test('home starts with pending permission, without using browser APIs before hydration', () => {
  function Home() {
    const { status, coordinates, request, refreshing, refreshFailed, pending } = useHomeLocation()
    assert.equal(pending, true)
    assert.equal(coordinates, null)
    assert.equal(refreshing, false)
    assert.equal(refreshFailed, false)
    assert.equal(typeof request, 'function')
    return status
  }
  assert.equal(renderToString(createElement(Home)), 'checking')
})

test('prompt or unavailable permission checks wait for an explicit click and coalesce a second click', async t => {
  for (const options of [{}, { permissions: undefined }, { permissions: { query: async () => { throw Error() } } }]) {
    const { request, calls, changes } = setup(t, 'prompt', options)
    await flush()
    assert.deepEqual(changes.at(-1), empty('prompt'))
    assert.equal(calls.length, 0)
    request()
    request()
    assert.equal(calls.length, 1)
    assert.equal(changes.at(-1).status, 'locating')
    calls[0].ok(fix)
    await flush()
    assert.deepEqual(changes.at(-1), ready)
  }
})

test('a late permission query failure preserves a manually chosen place', async t => {
  const { select, changes, calls } = setup(t, 'prompt', { permissions: { query: async () => { throw Error() } } })
  select({ name: '공원', ...ready.coordinates })
  await flush()
  assert.equal(calls.length, 0)
  assert.equal(changes.at(-1).selected, '공원')
})

test('an existing grant uses one lookup on a browser cache miss and never reuses a fix after revocation', async t => {
  const { calls, changes, change } = setup(t, 'granted')
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.enableHighAccuracy, true)
  assert.equal(calls[0].options.maximumAge, 15_000)
  calls[0].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), ready)
  change('denied')
  assert.deepEqual(changes.at(-1), empty('denied'))
  assert.equal(calls.length, 1)
  change('granted')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.maximumAge, 0)
  change('prompt')
  calls[1].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), empty('prompt'))
})

test('a recent browser fix fills both cards during a fresh check, reusing the point if unchanged', async t => {
  const { request, calls, changes } = setup(t, 'granted')
  await flush()
  calls[0].ok(recent())
  await flush()
  assert.deepEqual(changes.at(-1), { ...ready, refreshing: true })
  const first = changes.at(-1).coordinates
  assert.equal(calls[1].options.maximumAge, 0)
  assert.equal(calls[1].options.enableHighAccuracy, true)
  await request()
  assert.equal(calls.length, 2)
  calls[1].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), ready)
  assert.equal(changes.at(-1).coordinates, first)
})

test('a fresh location replaces a recent position only once when the device moved', async t => {
  const { calls, changes } = setup(t, 'granted')
  await flush()
  calls[0].ok(recent())
  await flush()
  calls[1].ok({ ...fix, coords: { ...fix.coords, longitude: 127.32 } })
  await flush()
  assert.deepEqual(changes.map(change => change.coordinates?.longitude), [undefined, 127.3, 127.32])
  assert.equal(changes.at(-1).refreshing, false)
})

test('expired, coarse, future and invalid cached positions never reach either card', async t => {
  for (const candidate of [
    { ...fix, timestamp: Date.now() - 15_001 }, { ...fix, timestamp: Number.NaN },
    { ...fix, timestamp: Date.now() + 60_000 }, { ...recent(), coords: { ...fix.coords, accuracy: 101 } },
    { ...recent(), coords: { ...fix.coords, accuracy: -1 } }, { ...recent(), coords: { ...fix.coords, accuracy: NaN } },
    { ...recent(), coords: { ...fix.coords, latitude: NaN } }, { ...recent(), coords: { ...fix.coords, latitude: 45 } },
  ]) {
    const { calls, changes } = setup(t, 'granted')
    await flush()
    calls[0].ok(candidate)
    await flush()
    assert.deepEqual(changes, [empty('locating')])
    assert.equal(calls[1].options.maximumAge, 0)
    calls[1].ok(fix)
    await flush()
    assert.deepEqual(changes.at(-1), ready)
  }
})

test('a background check cannot override manual selection, revocation or unmount', async t => {
  for (const action of ['select', 'denied', 'prompt', 'dispose']) {
    const { calls, changes, select, change, dispose } = setup(t, 'granted')
    await flush()
    calls[0].ok(recent())
    await flush()
    if (action === 'select') select({ name: '역', latitude: 36.35, longitude: 127.38 })
    else if (action === 'dispose') dispose()
    else change(action)
    const before = changes.at(-1)
    calls[1].ok(fix)
    await flush()
    assert.equal(changes.at(-1), before)
    if (action === 'select') assert.equal(before.selected, '역')
    if (action === 'denied' || action === 'prompt') assert.deepEqual(before, empty(action))
  }
})

test('permission denial during recheck removes the provisional point and errors never publish it as fresh', async t => {
  for (const code of [1, 2]) {
    const { calls, changes } = setup(t, 'granted')
    await flush()
    calls[0].ok(recent())
    await flush()
    calls[1].fail({ code })
    if (code === 2) {
      assert.equal(calls[2].options.maximumAge, 0)
      calls[2].fail({ code })
    }
    await flush()
    assert.deepEqual(changes.at(-1), code === 1 ? empty('denied') : { ...ready, refreshFailed: true })
  }
})

test('a click before the permission query returns survives prompt and grant events without a second fix', async t => {
  const { request, calls, changes, change } = setup(t, 'prompt')
  request()
  await flush()
  change('granted')
  assert.equal(calls[0].options.maximumAge, 0)
  calls[0].ok(fix)
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(changes.at(-1).status, 'ready')
})

test('home consumes the in-flight startup lookup once without restarting it during hydration', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const { calls, changes } = setup(t, 'granted', {}, { started: Date.now(), fix: promise })
  await flush()
  assert.equal(window.__homePosition, undefined)
  assert.equal(calls.length, 0)
  resolve(fix)
  await flush()
  assert.deepEqual(changes.at(-1), ready)
  assert.equal(calls.length, 0)
})

test('an explicit click before permission settles cancels the startup lookup and viewport', async t => {
  const controller = new AbortController()
  const { calls, changes, request } = setup(t, 'granted', {}, { started: Date.now(), controller, fix: Promise.resolve(fix) })
  window.__homeViewport = { controller }
  const pending = request()
  assert.equal(controller.signal.aborted, true)
  assert.equal(window.__homePosition, undefined)
  assert.equal(window.__homeViewport, undefined)
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.maximumAge, 0)
  calls[0].ok(fix)
  await pending
  assert.deepEqual(changes.at(-1), ready)
})

test('a grant racing the startup permission check uses the actual geolocation request time', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const now = Date.now()
  const startup = { started: now - 4_000, fix: promise }
  const { calls, changes } = setup(t, 'granted', {}, startup)
  await flush()
  assert.equal(calls.length, 0)
  // The inline permission check completes after hydration has taken the slot.
  startup.started = now - 1_000
  resolve({ timestamp: now - 2_000, coords: { ...fix.coords, accuracy: 180 } })
  await flush()
  assert.deepEqual(changes, [empty('locating')])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.maximumAge, 0)
  calls[0].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), ready)
})

test('a position older than the startup request is provisional even if hydration is still fast', async t => {
  const { calls, changes } = setup(t, 'granted', {}, { started: Date.now(), fix: Promise.resolve(recent()) })
  await flush()
  assert.deepEqual(changes.at(-1), { ...ready, refreshing: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.maximumAge, 0)
  calls[0].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), ready)
})

test('an early failure retries only if the browser still grants access', async t => {
  let checks = 0
  const permissions = { query: async () => Object.assign(new EventTarget(), { state: ++checks === 1 ? 'granted' : 'denied' }) }
  const { calls, changes } = setup(t, 'granted', { permissions }, { started: Date.now(), fix: Promise.resolve(null) })
  await flush()
  assert.equal(checks, 2)
  assert.equal(calls.length, 0)
  assert.deepEqual(changes.at(-1), empty('denied'))
})

test('an early failure with permission still granted falls back to a fresh request', async t => {
  const { calls, changes } = setup(t, 'granted', {}, { started: Date.now(), fix: Promise.resolve(null) })
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.maximumAge, 0)
  calls[0].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), ready)
})

test('a late startup position cannot replace a manually chosen place', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const { calls, changes, select } = setup(t, 'granted', {}, { started: Date.now(), fix: promise })
  await flush()
  select({ name: '시청', latitude: 36.35, longitude: 127.38 })
  resolve(recent())
  await flush()
  assert.equal(calls.length, 0)
  assert.equal(changes.at(-1).selected, '시청')
})

test('revocation during startup takes priority over a pending lookup, even after a new grant', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const { calls, changes, change } = setup(t, 'granted', {}, { started: Date.now(), fix: promise })
  await flush()
  change('denied')
  assert.deepEqual(changes.at(-1), empty('denied'))
  change('granted')
  resolve(fix)
  await flush()
  assert.deepEqual(changes.at(-1), empty('locating'))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.maximumAge, 0)
  calls[0].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), ready)
})

test('a denied visit discards the startup position without reading it', async t => {
  const { calls, changes } = setup(t, 'denied', {}, { started: Date.now(), fix: Promise.resolve(fix) })
  await flush()
  assert.equal(window.__homePosition, undefined)
  assert.equal(calls.length, 0)
  assert.deepEqual(changes, [empty('denied')])
})

test('a manual place at the same coordinates keeps the shared reference and uses fresh refreshes', async t => {
  const { calls, changes, select, request } = setup(t, 'granted')
  await flush()
  calls[0].ok(fix)
  await flush()
  const first = changes.at(-1).coordinates
  select({ ...ready.coordinates, name: '공원' })
  assert.equal(changes.at(-1).coordinates, first)
  assert.equal(changes.at(-1).selected, '공원')
  const result = request()
  assert.equal(calls[1].options.maximumAge, 0)
  calls[1].ok(fix)
  await result
  assert.deepEqual(changes.at(-1), ready)
  assert.equal(changes.at(-1).coordinates, first)
})

test('denied and unsupported do not auto-prompt, and errors can be retried', async t => {
  const unsupported = setup(t, 'granted', { geolocation: undefined })
  unsupported.request()
  const { request, calls, changes, change } = setup(t, 'denied')
  await flush()
  assert.deepEqual(unsupported.changes.at(-1), empty('unsupported'))
  assert.equal(calls.length, 0)
  assert.equal(changes.at(-1).status, 'denied')
  change('prompt')
  for (const [code, status] of [[1, 'denied'], [2, 'unavailable'], [3, 'unavailable']]) {
    const result = request()
    calls.at(-1).fail({ code })
    if (code !== 1) {
      assert.equal(calls.at(-1).options.enableHighAccuracy, false)
      calls.at(-1).fail({ code })
    }
    assert.equal(await result, code === 1 ? 'denied' : undefined)
    assert.deepEqual(changes.at(-1), empty(status))
  }
  request()
  calls.at(-1).ok({ coords: { latitude: NaN, longitude: 0 } })
  await flush()
  assert.deepEqual(changes.at(-1), empty('unavailable'))
})

test('a blocked permission retries only on demand and returns the browser decision', async t => {
  const { request, calls, changes, change } = setup(t, 'denied')
  await flush()
  assert.equal(calls.length, 0)
  const denied = request()
  assert.deepEqual(changes.at(-1), empty('locating'))
  assert.equal(await request(), undefined)
  assert.equal(calls.length, 1)
  calls[0].fail({ code: 1 })
  assert.equal(await denied, 'denied')
  assert.deepEqual(changes.at(-1), empty('denied'))
  const retried = request()
  change('granted')
  assert.equal(calls.length, 2)
  calls[1].ok(fix)
  assert.equal(await retried, undefined)
  assert.deepEqual(changes.at(-1), ready)
})

test('a permission query settling after a click does not cancel the request or start another', async t => {
  for (const state of ['prompt', 'denied', 'granted']) {
    const { request, calls, changes } = setup(t, state)
    const result = request()
    await flush()
    assert.equal(calls.length, 1)
    assert.deepEqual(changes.at(-1), empty('locating'))
    if (state === 'denied') calls[0].fail({ code: 1 })
    else calls[0].ok(fix)
    assert.equal(await result, state === 'denied' ? 'denied' : undefined)
    assert.deepEqual(changes.at(-1), state === 'denied' ? empty('denied') : ready)
  }
})

test('a refresh keeps both cards mounted, shares unchanged coordinates and publishes a moved fix once', async t => {
  const { request, calls, changes } = setup(t, 'granted')
  await flush()
  calls[0].ok(fix)
  await flush()
  const original = changes.at(-1).coordinates
  const refresh = request()
  assert.deepEqual(changes.at(-1), { ...ready, refreshing: true })
  assert.equal(changes.at(-1).coordinates, original)
  assert.equal(await request(), undefined)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.maximumAge, 0)
  assert.equal(calls[1].options.enableHighAccuracy, true)
  calls[1].ok({ coords: { ...fix.coords, accuracy: 187 } })
  assert.equal(await refresh, undefined)
  assert.equal(changes.at(-1).coordinates, original)
  assert.deepEqual(changes.at(-1), ready)
  const moved = request()
  calls[2].ok({ coords: { ...fix.coords, latitude: 36.31 } })
  await moved
  assert.deepEqual(changes.at(-1), { ...ready, coordinates: { ...ready.coordinates, latitude: 36.31 } })
  assert.notEqual(changes.at(-1).coordinates, original)
})

test('a transient refresh failure keeps the previous fix until success or refusal', async t => {
  const { request, calls, changes } = setup(t, 'granted')
  await flush()
  calls[0].ok(fix)
  await flush()
  const original = changes.at(-1).coordinates
  for (const code of [2, 3, null]) {
    const refresh = request()
    assert.deepEqual(changes.at(-1), { ...ready, refreshing: true })
    if (code) {
      calls.at(-1).fail({ code })
      calls.at(-1).fail({ code })
    }
    else calls.at(-1).ok({ coords: { ...fix.coords, latitude: NaN } })
    assert.equal(await refresh, undefined)
    assert.deepEqual(changes.at(-1), { ...ready, refreshFailed: true })
    assert.equal(changes.at(-1).coordinates, original)
  }
  const recovered = request()
  calls.at(-1).ok(fix)
  await recovered
  assert.deepEqual(changes.at(-1), ready)
  const denied = request()
  calls.at(-1).fail({ code: 1 })
  assert.equal(await denied, 'denied')
  assert.deepEqual(changes.at(-1), empty('denied'))
})

test('revocation during refresh clears the fix immediately and ignores late callbacks after a new grant', async t => {
  for (const state of ['prompt', 'denied']) {
    const { request, calls, changes, change } = setup(t, 'granted')
    await flush()
    calls[0].ok(fix)
    await flush()
    const refresh = request()
    change(state)
    assert.deepEqual(changes.at(-1), empty(state))
    change('granted')
    assert.equal(calls.length, 3)
    calls[1].ok(fix)
    assert.equal(await refresh, undefined)
    assert.deepEqual(changes.at(-1), empty('locating'))
    calls[2].ok(fix)
    await flush()
    assert.deepEqual(changes.at(-1), ready)
  }
})

test('an explicit place takes priority over pending fixes until a deliberate successful refresh', async t => {
  const { calls, changes, select, request, change } = setup(t, 'granted')
  await flush()
  select({ name: '시청', latitude: 36.35, longitude: 127.38 })
  const manual = { status: 'ready', coordinates: { latitude: 36.35, longitude: 127.38 }, selected: '시청', refreshing: false, refreshFailed: false }
  calls[0].ok(fix)
  await flush()
  assert.deepEqual(changes.at(-1), manual)
  change('denied')
  assert.deepEqual(changes.at(-1), manual)
  const retry = request()
  calls.at(-1).fail({ code: 1 })
  assert.equal(await retry, 'denied')
  assert.deepEqual(changes.at(-1), { ...manual, refreshFailed: true })
  change('granted')
  assert.equal(calls.length, 2)
  const automatic = request()
  calls.at(-1).ok(fix)
  await automatic
  assert.deepEqual(changes.at(-1), ready)
})

test('manual lookup works without permission and rejects invalid positions', async t => {
  const { calls, changes, select } = setup(t, 'prompt')
  select({ name: '역', latitude: NaN, longitude: 127 })
  assert.equal(changes.length, 0)
  select({ name: '역', latitude: 36.3, longitude: 127.3 })
  await flush()
  assert.equal(changes.at(-1).selected, '역')
  assert.equal(calls.length, 0)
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
