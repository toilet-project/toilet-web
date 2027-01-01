import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import React from 'react'
import { renderToReadableStream } from 'react-dom/server'
import { JsxEmit, ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { localizedPublicPath } from '../src/i18n/routes.ts'
import { localizeToiletMapItem } from '../src/i18n/toiletTranslations.ts'
import { regionText } from '../src/components/regions/regionText.ts'
import { markerDetailLink, markerDirectoryEntries, regionDirectoryEntries } from '../src/lib/regionDirectory.ts'
import { districtTranslationFields } from '../src/server/regionMarkerCache.ts'
import { publicRegionItems } from '../src/lib/regionDisplayItems.ts'
import { facilitySeoSignals } from '../src/i18n/facilitySeo.ts'
import { getDistrict, localizedRegionPath } from '../src/lib/regions.ts'

const district = getDistrict('11', '11110')
const marker = { id: 177, name: '사직주유소', canonicalName: '사직주유소', latitude: 37.57, longitude: 126.98 }

test('directory links match individual localized routes, display fallbacks and name ties in every language', () => {
  const rows = [
    { ...marker, id: 9, name: '공원 / A & B', translations: { en: { name: ' Park A & B ', roadAddress: 'Test address' }, 'zh-CN': { name: '公园' } } },
    { ...marker, id: 5, name: '공원 / A & B', translations: { en: { name: 'Park A & B', jibunAddress: 'Test address' }, zh_TW: { name: '公園', roadAddress: 'Test address' } } },
    { ...marker, id: 2, name: '역 <출구>', translations: { en: { name: 'Station', roadAddress: '   ' }, 'zh-HK': { name: '  ' } } },
    { ...marker, id: 3, name: '🚻', latitude: 0, longitude: 0 },
  ]
  const cached = JSON.parse(JSON.stringify(rows.map(row => ({ ...row, ...districtTranslationFields(row.translations) }))))
  assert.ok(!JSON.stringify(cached).includes('Test address'))
  for (const locale of SUPPORTED_LOCALES) {
    const expected = rows.map(row => {
      const signals = facilitySeoSignals(row, locale, true)
      return { id: row.id, name: localizeToiletMapItem(row, locale).name,
        href: signals.canonical, detailLocale: signals.eligible ? locale : 'ko' }
    }).sort((a, b) => a.name.localeCompare(b.name, locale) || a.id - b.id)
    for (const source of [rows, cached]) {
      const markers = publicRegionItems(source, locale)
      assert.ok(markers.every(item => !('translations' in item) && !('directoryLocales' in item)))
      assert.deepEqual(regionDirectoryEntries(source, locale), expected)
      assert.deepEqual(markerDirectoryEntries(markers, locale), expected)
      for (const item of markers) assert.deepEqual(markerDetailLink(item), expected.find(entry => entry.id === item.id))
    }
  }
})

function loadComponent(name, mocks = {}, component = name) {
  const file = new URL(`../src/components/regions/${name}.tsx`, import.meta.url)
  const require = createRequire(file)
  const { outputText } = transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX, target: ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('require', 'exports', outputText)(id => mocks[id] ?? require(id.startsWith('.') && !id.endsWith('.json') ? id + '.ts' : id), exports)
  return exports[component]
}

const DistrictDirectory = loadComponent('DistrictDirectory')
const DistrictCount = loadComponent('DistrictDirectory', {}, 'DistrictCount')
const BoundaryDirectory = loadComponent('DistrictDirectory', {}, 'BoundaryDirectory')
async function html(element) {
  const stream = await renderToReadableStream(element)
  await stream.allReady
  return new Response(stream).text()
}

test('boundary links stream separately without changing the district count', async () => {
  for (const locale of SUPPORTED_LOCALES) {
    const directory = Promise.resolve(regionDirectoryEntries([marker], locale))
    const outside = regionDirectoryEntries([{ ...marker, id: 9000001, latitude: 0, longitude: 0 }], locale)
    const output = await html(React.createElement(React.Fragment, null,
      React.createElement(DistrictCount, { directory, locale }),
      React.createElement(BoundaryDirectory, { code: district.code, directory: Promise.resolve(outside), locale })))
    assert.match(output, /region-hero-count">[^<]*1[^<]*</)
    assert.ok(output.includes('class="region-boundary-directory"'))
    assert.ok(output.includes('href="' + outside[0].href + '"'))
    assert.ok(!output.includes('class="region-facility-directory"'))
    assert.equal(await html(React.createElement(BoundaryDirectory, {
      code: district.code, directory: Promise.resolve([]), locale })), '')
  }
})

test('streamed district links remain in the first HTML and expand only on map failure in every language', async () => {
  for (const locale of SUPPORTED_LOCALES) {
    const entries = regionDirectoryEntries([marker], locale)
    for (const mapFailed of [false, true]) {
      const result = await html(React.createElement(DistrictDirectory, {
        locale, districtCode: district.code, directory: Promise.resolve(entries), markers: null, mapFailed,
      }))
      assert.ok(result.includes(`href="${entries[0].href}"`))
      assert.equal(/<details[^>]+ open=""/.test(result), mapFailed)
      assert.doesNotMatch(result, /role="alert"/)
    }
  }
})

test('a delayed native directory is reachable without running the stream insertion script', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const entries = regionDirectoryEntries([marker], 'ko')
  const stream = await renderToReadableStream(React.createElement('html', null, React.createElement('body', null,
    React.createElement('main', null, React.createElement(React.Suspense, { fallback: null },
      React.createElement(DistrictDirectory, {
        locale: 'ko', districtCode: district.code, directory: promise, markers: null, mapFailed: false,
      }))))))
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader()
  const first = await reader.read()
  resolve(entries)
  assert.match(first.value, /<main>/)
  assert.ok(!first.value.includes(entries[0].href))
  let tail = ''
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) tail += chunk.value
  assert.match(tail, /<div hidden[^>]*><details class="region-facility-directory">[\s\S]*?<\/details><\/div>/)
  assert.ok(tail.includes(`href="${entries[0].href}"`))
  const css = readFileSync(new URL('../src/components/regions/regions.css', import.meta.url), 'utf8')
  assert.match(css, /@media \(scripting: none\)\s*\{\s*body > div\[hidden\]:has\(> details\.region-facility-directory:only-child\)\s*\{\s*display: block;/)
})

test('marker fallback keeps the translated label separate from the permanent link', async () => {
  for (const directory of [undefined, Promise.resolve(null)]) {
    const result = await html(React.createElement(DistrictDirectory, {
      locale: 'zh-TW', directory, markers: [{ ...marker, name: '社稷加油站', detailLocale: 'ko' }], mapFailed: true,
    }))
    assert.match(result, /<details[^>]+ open=""/)
    assert.ok(result.includes(`href="${facilitySeoSignals(marker, 'ko').canonical}"`))
    assert.match(result, /hreflang="ko"[^>]*>社稷加油站<small[^>]*>韓文<\/small>/i)
  }
})

// Run the real district component's effects and retry handler without a browser
// or network. The native directory and Suspense boundary still render via React.
function mount({ directory, failMarkers = false, failBoundary = false, onMarkerCount = () => {} } = {}) {
  const requests = { boundary: 0, markers: 0 }
  const state = []
  let cursor
  const DistrictMapData = loadComponent('DistrictMapData', {
    react: { ...React, useCallback: fn => fn, useEffect: fn => fn(), useState(initial) {
      const index = cursor++
      if (!(index in state)) state[index] = initial
      return [state[index], value => { state[index] = value }]
    } },
    '../../i18n/context': { useMessages: () => key => key },
    '../../lib/mapProvider': { prepareNaverMap: () => {} },
    '../../lib/regionNavigationClient': {
      async loadDistrictBoundary() {
        if (++requests.boundary === 1 && failBoundary) throw new Error('no geometry')
        return district.geometry
      },
      async loadDistrictMarkers() {
        if (++requests.markers === 1 && failMarkers) throw new Error('no markers')
        return publicRegionItems([marker], 'en')
      },
    },
    './DistrictDirectory': { DistrictDirectory },
    './DistrictNaverMap': { DistrictNaverMap: () => null },
  })
  function render() {
    cursor = 0
    return DistrictMapData({ locale: 'en', district, directory, onMarkerCount })
  }
  return { requests, render }
}

test('header and links share the initial directory, then the exact map rows including zero', async () => {
  for (const locale of SUPPORTED_LOCALES) {
    const entries = regionDirectoryEntries([marker], locale)
    for (const [source, markers, expected] of [[entries, null, 1], [entries, [], 0], [[], [marker], 1], [null, null, null]]) {
      const directory = Promise.resolve(source)
      const result = await html(React.createElement(React.Fragment, null,
        React.createElement(DistrictCount, { locale, directory, liveCount: markers?.length }),
        React.createElement(DistrictDirectory, { locale, directory, markers: markers && publicRegionItems(markers, locale), mapFailed: false })))
      if (expected === null) assert.equal(result, '')
      else {
        assert.ok(result.includes(regionText(locale).totalCount.replace('{count}', String(expected))))
        assert.equal(result.match(/<li>/g)?.length ?? 0, expected)
      }
    }
  }
})

test('a failed request keeps the server count and a successful retry reports the current count once', async () => {
  const counts = []
  const { render } = mount({ failMarkers: true, onMarkerCount: (...args) => counts.push(args) })
  render()
  await setImmediate()
  assert.deepEqual(counts, [])
  render().props.children[0].props.children[1].props.children[0].props.onClick()
  render()
  await setImmediate()
  assert.deepEqual(counts, [[district.code, 1]])
})

test('boundary, marker and SDK errors show one map alert, keep facility links and retry only failed resources', async () => {
  for (const failure of ['boundary', 'markers', 'sdk']) {
    const entries = regionDirectoryEntries([marker], 'en')
    const { render, requests } = mount({ directory: Promise.resolve(entries),
      failBoundary: failure === 'boundary', failMarkers: failure === 'markers' })
    const first = await html(render())
    assert.ok(first.includes(entries[0].href))
    assert.doesNotMatch(first, /<details[^>]+ open=/)
    await setImmediate()
    if (failure === 'sdk') render().props.children[0].props.onFailure()
    const failed = render()
    const result = await html(failed)
    assert.ok(result.includes(regionText('en').mapError))
    assert.ok(!result.includes(regionText('en').error))
    assert.equal(result.match(/role="alert"/g)?.length, 1)
    assert.match(result, /<details[^>]+ open=""/)
    assert.ok(result.includes(entries[0].href))
    assert.doesNotMatch(result, /data-server-directory/)
    failed.props.children[0].props.children[1].props.children[0].props.onClick()
    render()
    await setImmediate()
    const recovered = await html(render())
    assert.doesNotMatch(recovered, /role="alert"|<details[^>]+ open=/)
    assert.ok(recovered.includes(entries[0].href))
    assert.deepEqual(requests, { boundary: failure === 'boundary' ? 2 : 1, markers: failure === 'markers' ? 2 : 1 })
  }
})

test('instant district navigation offers a localized server directory when markers fail', async () => {
  const { render } = mount({ failMarkers: true })
  render()
  await setImmediate()
  const result = await html(render())
  const href = localizedPublicPath(localizedRegionPath('en', district.provinceCode, district.code), 'en')
  assert.ok(result.includes(`data-server-directory="" href="${href}"`))
  assert.doesNotMatch(result, /<details|\/toilet\//)
})

test('an unavailable SDK reports a local failure and only a different SDK language needs a reload', async t => {
  let reloads = 0, failures = 0, language = 'en'
  const cleanups = [], effects = []
  globalThis.document = { querySelector: () => ({ dataset: { geupddongMapLanguage: language } }) }
  globalThis.window = { location: { reload: () => reloads++ } }
  t.after(() => {
    cleanups.forEach(dispose => dispose?.())
    delete globalThis.document
    delete globalThis.window
  })
  t.mock.method(console, 'warn', () => {})
  const DistrictNaverMap = loadComponent('DistrictNaverMap', {
    react: { useRef: value => ({ current: value }), useState: value => [value, () => {}],
      useEffect: effect => effects.push(effect) },
    '../../lib/mapProvider': { createMap: async () => { throw new Error('SDK unavailable') } },
    './DistrictToiletSelection': { DistrictToiletSelection: () => null },
  })
  const props = { district, locale: 'en', toilets: [marker], loading: false, onFailure: () => failures++ }
  function mountMap() {
    const map = DistrictNaverMap(props)
    map.props.children[0].props.ref.current = {}
    for (const effect of effects.splice(0)) cleanups.push(effect())
  }
  mountMap()
  await setImmediate()
  assert.deepEqual({ reloads, failures }, { reloads: 0, failures: 1 })
  language = 'ja'
  mountMap()
  await setImmediate()
  assert.deepEqual({ reloads, failures }, { reloads: 1, failures: 1 })
})
