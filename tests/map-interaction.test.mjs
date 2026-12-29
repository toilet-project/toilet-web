import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createCardHandleGesture, createMarkerTapGesture, createReferenceRequestGate, focusSearchPlace, relayoutPreservingCenter } from '../src/lib/mapInteraction.ts'

test('place selection reads only the final camera and relies on idle for deferred SDK updates', () => {
  const point = (lat, lng) => ({ getLat: () => lat, getLng: () => lng })
  const target = point(37.55, 126.97)
  for (const mode of ['instant', 'same zoom', 'deferred zoom', 'deferred center']) {
    let center = point(35.1, 129.04), level = mode === 'same zoom' ? 4 : 6
    const calls = []
    const map = {
      getLevel: () => level, getCenter: () => center,
      setLevel(next) { calls.push('zoom'); if (mode !== 'deferred zoom') level = next },
      setCenter(next) { calls.push('center'); if (mode !== 'deferred center') center = next },
    }
    focusSearchPlace(map, target, () => {
      assert.equal(center, target)
      assert.equal(level, 4)
      calls.push('read')
    })
    assert.deepEqual(calls, [...(mode === 'same zoom' ? [] : ['zoom']), 'center',
      ...(mode.startsWith('deferred') ? [] : ['read'])], mode)
  }
})

test('resize restores the exact geographic center without pan, zoom or reference changes', () => {
  const center = { lat: 36.3668, lng: 127.3179 }
  let current = center
  const calls = []
  relayoutPreservingCenter({
    relayout() { calls.push('resize'); current = { lat: 0, lng: 0 } },
    setCenter(value) { calls.push('restore'); current = value },
  }, center)
  assert.equal(current, center)
  assert.deepEqual(calls, ['resize', 'restore'])
})

const point = (x, y, identifier = 1) => ({ clientX: x, clientY: y, identifier })
test('new reference and newer GPS requests invalidate a late GPS completion', () => {
  const gate = createReferenceRequestGate()
  const initial = gate.begin()
  gate.invalidate() // search/manual reference selected before GPS answers
  assert.equal(gate.isCurrent(initial), false)
  const old = gate.begin()
  const latest = gate.begin()
  assert.equal(gate.isCurrent(old), false)
  assert.equal(gate.isCurrent(latest), true)
  gate.invalidate() // map unmount
  assert.equal(gate.isCurrent(latest), false)
})
test('handle swipe expands once and ignores the synthetic click that follows', () => {
  const gesture = createCardHandleGesture()
  gesture.start([point(20, 100)])
  assert.equal(gesture.end([point(22, 40)], 1000), true)
  assert.equal(gesture.acceptsClick(1001), false)
  assert.equal(gesture.acceptsClick(1500), true)
  assert.equal(gesture.end([point(22, 0)]), false)
})
test('tap, diagonal, downward, cancelled and multi-touch gestures do not expand', () => {
  for (const end of [point(20, 90), point(80, 40), point(20, 160), point(20, 40, 2)]) {
    const gesture = createCardHandleGesture()
    gesture.start([point(20, 100)])
    assert.equal(gesture.end([end]), false)
  }
  for (const interrupt of ['cancel', 'pinch', 'two-finger-start']) {
    const gesture = createCardHandleGesture()
    gesture.start([point(20, 100)])
    if (interrupt === 'cancel') gesture.cancel()
    if (interrupt === 'pinch') gesture.move([point(20, 80), point(40, 80, 2)])
    if (interrupt === 'two-finger-start') gesture.start([point(20, 80), point(40, 80, 2)])
    assert.equal(gesture.end([point(20, 0)]), false)
  }
})
test('card reuse resets scroll; touch expansion belongs only to the handle', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /cardScrollRef.current.scrollTop = 0[\s\S]*?\[activeDetailId, cardHandleGesture\]/)
  assert.match(app, /ref=\{cardScrollRef\} className="card-scroll-content"/)
  assert.match(app, /className="mobile-card-handle"\s+onTouchStart/)
  assert.doesNotMatch(app, /cardTouchStartYRef/)
  assert.match(app, /onTouchCancel=\{\(\) => cardHandleGesture.cancel\(\)\}/)
})
test('all marker paths let original down/move gestures reach the SDK and only suppress final clicks', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/components/mobile-navigation.css', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /addEventListener\('(touchstart|pointerdown|mousedown)', suppressMapClickFromMarker/)
  assert.equal((app.match(/clickable: false/g) || []).length, 4)
  assert.match(app, /preventMapEvent\(mapRef.current\)/)
  assert.match(css, /\.toilet-marker, \.coordinate-group-marker, \.cluster-marker, \.mobile-card-handle \{ touch-action: manipulation; \}/)
  assert.match(app, /const request = referenceRequestGate.begin\(\)/)
  assert.match(app, /await requestBrowserLocation\(navigator.geolocation, controller.signal\)\s+if \(!isCurrent\(\)\) return/)
  assert.match(app, /catch \(reason\) \{\s+if \(!isCurrent\(\) \|\| controller.signal.aborted\) return/)
})
test('administrator groups use the ordinary toilet pin and keep the existing group click action', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const groupedMarker = app.slice(app.indexOf("const isNamedCoordinateGroup"), app.indexOf("const content = document.createElement('button')", app.indexOf("const isNamedCoordinateGroup") + 1))
  assert.match(groupedMarker, /toilet-marker coordinate-display-group-marker/)
  assert.match(groupedMarker, /name\.className = 'toilet-marker-name'/)
  assert.match(groupedMarker, /name\.textContent = point\.displayGroupName/)
  assert.match(groupedMarker, /if \(isCoordinateGroup\) \{\s*openCoordinateGroup\(point\)/)
  assert.match(groupedMarker, /yAnchor: isNamedCoordinateGroup \? 1 : 0\.5/)
})
test('opening mobile lists and coordinate groups stays local only on the settled map index', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const guard = app.slice(app.indexOf('const mapIndexPath ='), app.indexOf('useLayoutEffect(() => { pendingNavigationPath.current'))
  assert.match(guard, /mobileTab === 'map' && !route\.detail && activeDetailId === null/)
  assert.match(guard, /route\.path === localizedPublicPath\('\/map', locale\)/)
  assert.match(guard, /mapIndexPath\.current === window\.location\.pathname && !window\.location\.search && !window\.location\.hash/)
  assert.match(guard, /pendingNavigationPath\.current === undefined && !selectedToiletRef\.current/)
  const group = app.slice(app.indexOf('const openCoordinateGroup ='), app.indexOf('const toggleCoordinateToiletDetail ='))
  assert.match(group, /const returnToMap = !canStayOnMap\(\)\s+resetDetailCard\(\)\s+preserveGroupOnMapRef\.current = returnToMap\s+if \(returnToMap\) onNavigate\(null\)/)
  const list = app.slice(app.indexOf('const toggleMobileAreaList ='), app.indexOf('const selectAreaGroup ='))
  assert.match(list, /if \(canStayOnMap\(\)\) clearMapSelection\(\)\s+else closeDetailCard\(\)/)
})
const pointer = (x, y, pointerId = 1) => ({ clientX: x, clientY: y, pointerId })
test('marker taps and keyboard activation work; a drag returning to its start never selects', () => {
  const gesture = createMarkerTapGesture()
  gesture.start(pointer(10, 20), 100)
  gesture.end(pointer(12, 22), 200)
  assert.equal(gesture.acceptsClick(1), true)
  assert.equal(gesture.acceptsClick(1), false)
  gesture.start(pointer(10, 20), 300)
  gesture.move(pointer(30, 20)); gesture.move(pointer(10, 20))
  gesture.end(pointer(10, 20), 400)
  assert.equal(gesture.acceptsClick(1), false)
  assert.equal(gesture.acceptsClick(0), true)
})
test('marker long-press, wrong pointer, pinch/cancel and released drag never select', () => {
  for (const mode of ['long', 'wrong', 'cancel', 'drag']) {
    const gesture = createMarkerTapGesture()
    gesture.start(pointer(0, 0), 100)
    if (mode === 'cancel') gesture.cancel()
    gesture.end(pointer(mode === 'drag' ? 20 : 0, 0, mode === 'wrong' ? 2 : 1), mode === 'long' ? 900 : 200)
    assert.equal(gesture.acceptsClick(1), false, mode)
  }
})
test('native pointer fields can be inherited non-enumerable properties', () => {
  const gesture = createMarkerTapGesture(), native = Object.create(pointer(10, 20))
  gesture.start(native, 100); gesture.end(pointer(10, 20), 150)
  assert.equal(gesture.acceptsClick(1), true)
})
