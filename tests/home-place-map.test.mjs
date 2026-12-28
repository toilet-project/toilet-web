import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

test('the place picker closes only on explicit cancel or confirmation, not backdrop or native dismiss', () => {
  const picker = readFileSync(new URL('../src/components/HomePlacePicker.tsx', import.meta.url), 'utf8')
  const dialog = picker.slice(picker.indexOf('return <dialog'), picker.indexOf('<div>', picker.indexOf('return <dialog')))
  assert.match(dialog, /closedby="none"/)
  assert.match(dialog, /onCancel=\{event => event\.preventDefault\(\)\}/)
  assert.doesNotMatch(dialog, /on(?:Click|Pointer|Touch|Mouse|Close)/)
  assert.match(picker, /onClick=\{close\}>\{t\('common.cancel'\)\}/)
  assert.equal(picker.match(/onClick=\{close\}/g)?.length, 1)
  assert.match(picker, /location\.select\(draft\)\s+close\(\)/)
})

// Use the existing map adapter contract without fetching a provider SDK or location.
const source = readFileSync(new URL('../src/components/homePlaceMap.ts', import.meta.url), 'utf8')
const { outputText } = transpileModule(source, {
  compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
})

async function setup(initial = null) {
  const controller = new AbortController()
  const log = { pins: [], picks: [], cleanup: [] }
  const container = { replaceChildren() { log.cleanup.push('container') } }
  const map = {
    getLevel: () => log.level, setLevel(n) { log.level = n },
    setCenter(value) { log.center = value },
  }
  const provider = {
    async createMap(node, center, level, locale, signal, provider) {
      assert.equal(node, container)
      assert.equal(signal, controller.signal)
      assert.equal(provider, 'kakao')
      Object.assign(log, { center, level })
      return map
    },
    createMapCoordinate: (_, latitude, longitude) => ({ latitude, longitude }),
    createMapOverlay: (_, { position }) => ({
      setMap(target) { if (target) log.pins.push(position); else log.pins.pop() },
    }),
    addMapEventListener(_, name, callback) {
      assert.equal(name, 'click')
      log.tap = callback
      return () => log.cleanup.push('listener')
    },
    destroyMap() { log.cleanup.push('map') },
  }
  const document = { createElement: () => ({ setAttribute() {} }) }
  class ResizeObserver {
    observe() {}
    disconnect() { log.cleanup.push('resize') }
  }
  const exports = {}
  new Function('require', 'exports', 'document', 'ResizeObserver', outputText)(() => provider, exports, document, ResizeObserver)
  const picker = await exports.openPlaceMap(container, initial, 'en', 'pin', p => log.picks.push(p), controller.signal)
  return { controller, picker, log }
}

const point = { latitude: 37.566, longitude: 126.978 }
test('no GPS fix starts with a national view, no selected place and no automatic pin', async () => {
  const { controller, picker, log } = await setup()
  assert.ok(log.level >= 12)
  assert.deepEqual(log.pins, [])
  assert.deepEqual(log.picks, [])
  picker.place(point, false)
  assert.ok(log.level <= 6)
  assert.deepEqual(log.pins, [point])
  controller.abort()
})

test('manual picker moves one pin, keeps fine zoom on tap and detaches listeners on close', async () => {
  const { controller, picker, log } = await setup(point)
  assert.deepEqual(log.pins, [point])
  assert.deepEqual(log.picks, [])
  const other = { latitude: 36.351, longitude: 127.385 }
  picker.zoom(3)
  picker.place(other, true)
  assert.equal(log.level, 4)
  assert.deepEqual(log.center, other)
  assert.deepEqual(log.pins, [other])
  picker.zoom(-1)
  const tap = { latLng: { getLat: () => point.latitude, getLng: () => point.longitude } }
  log.tap(tap)
  assert.deepEqual(log.picks, [point])
  picker.place(log.picks[0], false)
  assert.equal(log.level, 3)
  assert.deepEqual(log.pins, [point])
  controller.abort()
  log.tap(tap)
  assert.deepEqual(log.picks, [point])
  assert.deepEqual(log.pins, [])
  assert.deepEqual(log.cleanup.sort(), ['container', 'listener', 'map', 'resize'])
})
