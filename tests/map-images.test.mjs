import test from 'node:test'
import assert from 'node:assert/strict'
import { createToiletMarkerPin, trackKakaoMapImages } from '../src/lib/mapImages.ts'

class ImageStub {
  src = 'https://mts.kakaocdn.net/tile.png'
  style = { width: '256px', height: '256px' }
  attributes = { alt: '' }
  getAttribute(key) { return this.attributes[key] ?? null }
  setAttribute(key, value) { this.attributes[key] = value }
  hasAttribute(key) { return key in this.attributes }
  matches(selector) { return Object.keys(this.attributes).some(key => selector.includes('[' + key + ']')) }
  closest() { return null }
}

test('the decorative pin is a single hidden element, leaving its button accessible', t => {
  t.after(() => { delete globalThis.document })
  globalThis.document = { createElement(tag) { return { tag, setAttribute(key, value) { this[key] = value } } } }
  const pin = createToiletMarkerPin()
  assert.equal(pin.tag, 'span')
  assert.equal(pin.className, 'toilet-marker-pin has-logo')
  assert.equal(pin['aria-hidden'], 'true')
})

test('map images use CSS pixels on initialization and on subsequent tile loads until disposal', t => {
  t.after(() => { delete globalThis.HTMLImageElement })
  globalThis.HTMLImageElement = ImageStub
  const tile = new ImageStub()
  const logo = new ImageStub()
  logo.src = 'https://t1.kakaocdn.net/logo.png'
  logo.style = { width: '32px', height: '10px' }
  logo.attributes = { alt: 'Map provider' }
  const controller = new AbortController()
  let load
  const container = {
    querySelectorAll: () => [tile, logo],
    addEventListener(type, listener, options) {
      assert.equal(type, 'load')
      assert.equal(options.capture, true)
      assert.equal(options.signal, controller.signal)
      load = target => { if (!options.signal.aborted) listener({ target }) }
    },
  }
  trackKakaoMapImages(container, controller.signal)
  assert.deepEqual(tile.attributes, { alt: '', 'aria-hidden': 'true', width: '256', height: '256' })
  assert.deepEqual(logo.attributes, { alt: 'Map provider', width: '32', height: '10' })
  const next = new ImageStub()
  load(next)
  assert.deepEqual(next.attributes, tile.attributes)
  controller.abort()
  const detached = new ImageStub()
  load(detached)
  assert.deepEqual(detached.attributes, { alt: '' })
})

test('other hosts, interactive images, labels, existing dimensions and fluid sizes are respected', () => {
  const foreign = new ImageStub()
  foreign.src = 'https://mts.kakaocdn.net.example.org/tile.png'
  const linked = new ImageStub()
  linked.closest = () => ({})
  linked.style = { width: '100%', height: 'auto' }
  const labelled = new ImageStub()
  labelled.attributes = { alt: '', 'aria-label': 'Custom', width: '128' }
  const named = new ImageStub()
  named.attributes = { alt: 'Map key' }
  trackKakaoMapImages({ querySelectorAll: () => [foreign, linked, labelled, named], addEventListener() {} }, new AbortController().signal)
  assert.deepEqual(foreign.attributes, { alt: '' })
  assert.deepEqual(linked.attributes, { alt: '' })
  assert.deepEqual(labelled.attributes, { alt: '', 'aria-label': 'Custom', width: '128', height: '256' })
  assert.deepEqual(named.attributes, { alt: 'Map key', width: '256', height: '256' })
})
