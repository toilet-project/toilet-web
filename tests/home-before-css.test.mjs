import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { homeBootstrap } from '../src/lib/homeBootstrap.ts'
import { startHomeBeforeCss } from '../scripts/worker-map-document.mjs'

test('a direct public home starts before CSS only once and retains its hydration markup', async () => {
  const css = '<link rel="stylesheet" href="home.css">'
  const start = '<script data-home-start="">' + homeBootstrap + '</script>'
  const original = '<head>' + css + '</head><body>' + start + '</body>'
  const html = startHomeBeforeCss(original)
  const early = '<script data-home-early="">' + homeBootstrap + '</script>'
  assert.ok(html.includes(early + css))
  assert.equal(html.replace(early, ''), original)
  assert.equal(startHomeBeforeCss(original.replace(css, '')), original.replace(css, ''))
  assert.equal(startHomeBeforeCss(original + start), original + start)
  assert.equal(startHomeBeforeCss(original.replace(start, '<script>other()</script>')),
    original.replace(start, '<script>other()</script>'))
  let requests = 0, permissions = 0, removed = 0
  const window = new EventTarget()
  const document = { currentScript: { hasAttribute: () => true, remove() { removed++ } } }
  const sandbox = { window, document, AbortController, Date, setTimeout: () => 1, clearTimeout,
    location: { origin: 'https://preview.geupddong.com' },
    fetch: async () => { requests++ },
    navigator: { geolocation: {}, permissions: { query: async () => { permissions++; return { state: 'denied' } } } },
  }
  runInNewContext(homeBootstrap, sandbox)
  assert.equal(removed, 1)
  assert.equal(requests, 0)
  document.currentScript = { hasAttribute: () => false }
  runInNewContext(homeBootstrap, sandbox)
  assert.equal(await window.__homePosition.fix, null)
  assert.equal(requests, 0)
  assert.equal(permissions, 1)
  assert.equal(window.__homeStartedEarly, undefined)
})
