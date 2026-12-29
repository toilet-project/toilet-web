import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { createPlaceSearchRequest } from '../src/lib/placeSearchRequest.ts'

const source = readFileSync(new URL('../src/lib/usePlaceSearch.ts', import.meta.url), 'utf8')
const { outputText } = transpileModule(source, {
  compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
})

// Run each requested effect setup with a controllable browser timer and an SDK
// that cannot stop in-flight requests when the user edits the query.
function mount(query, selectedName) {
  const hooks = [], searches = [], timers = new Map()
  let cursor, effect, cleanup
  const mocks = {
    react: {
      useRef(initial) { const i = cursor++; return hooks[i] ??= { current: initial } },
      useState(initial) {
        const i = cursor++
        if (!(i in hooks)) hooks[i] = initial
        return [hooks[i], value => { hooks[i] = value }]
      },
      useCallback: fn => fn,
      useEffect: setup => { effect = setup },
    },
    './placeSearchRequest': { createPlaceSearchRequest },
    './analytics': { trackEvent() {}, resultCountBucket() {} },
    './placeSearch': { searchPlaces(keyword, locale, signal) {
      return new Promise(resolve => searches.push({ keyword, locale, signal, resolve }))
    } },
  }
  const exports = {}
  new Function('require', 'exports', 'window', outputText)(id => mocks[id], exports, {
    setTimeout(fn, delay) { timers.set(fn, delay); return fn },
    clearTimeout(fn) { timers.delete(fn) },
  })
  function render(locale = 'ko') {
    cursor = 0
    return exports.usePlaceSearch(locale, query, selectedName)
  }
  function setup(locale) {
    cleanup?.()
    const state = render(locale)
    cleanup = effect()
    return state
  }
  function run(delay) {
    assert.deepEqual([...timers.values()], [delay])
    const [fn] = timers.keys()
    timers.delete(fn)
    return fn()
  }
  return { setup, run, render, searches, timers }
}

test('a submitted query skips the typing delay once and discards a stale SDK response', async () => {
  const { setup, run, render, searches } = mount('서울역')
  setup()
  const field = setup() // Strict Mode cleanup and replay before the first timer
  const initial = run(0)
  assert.equal(searches[0].keyword, '서울역')
  field.handlePlaceSearchChange('강남역')
  assert.ok(searches[0].signal.aborted)
  setup().handlePlaceSearchChange('서울역')
  setup()
  const typed = run(300)
  searches[1].resolve([{ name: 'current' }])
  await typed
  searches[0].resolve([{ name: 'old' }])
  await initial
  assert.deepEqual(render().placeSearchResults, [{ name: 'current' }])
  assert.equal(render().activePlaceSearchIndex, 0)
})

test('a place already selected in the shared header is shown without a second provider request', () => {
  const { setup, timers } = mount('', '충남대학교')
  const field = setup()
  assert.equal(field.placeSearchKeyword, '충남대학교')
  assert.equal(field.isPlaceSearchResultsOpen, false)
  assert.equal(timers.size, 0)
})

test('a plain map waits for a typed query and an early edit cancels the submitted search', async () => {
  for (const query of ['', '서울역']) {
    const { setup, run, timers, searches } = mount(query)
    const field = setup()
    if (!query) assert.equal(timers.size, 0)
    field.handlePlaceSearchFocus()
    field.handlePlaceSearchChange('부산역')
    setup()
    const typed = run(300)
    assert.deepEqual(searches.map(search => search.keyword), ['부산역'])
    searches[0].resolve([])
    await typed
  }
})
