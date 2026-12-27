import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { JsxEmit, ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { clearPlaceSelection, placeSelectionHref, selectedPlace } from '../src/lib/placeSelection.ts'

const require = createRequire(import.meta.url)
const first = { name: '충남대학교', latitude: 36.366, longitude: 127.344 }
const results = [{ ...first, id: 'one' }, { ...first, name: '충남대학교 정문', id: 'two' }]

test('a selection is restricted to its next localized map visit without exposing the search or coordinates', () => {
  const hash = placeSelectionHref('/map', first).slice('/map'.length)
  assert.match(hash, /^#place=[a-f0-9-]+$/)
  assert.equal(selectedPlace('/en/map', hash), null)
  assert.equal(selectedPlace('/map', ''), null)
  assert.deepEqual(selectedPlace('/map', hash), first)
  assert.deepEqual(selectedPlace('/map', hash), first) // Strict Mode render
  const next = placeSelectionHref('/en/map', results[1]).slice('/en/map'.length)
  assert.equal(selectedPlace('/map', hash), null)
  clearPlaceSelection(hash)
  assert.equal(selectedPlace('/en/map', next).name, results[1].name)
  clearPlaceSelection(next)
  assert.equal(selectedPlace('/en/map', next), null)
})

const source = readFileSync(new URL('../src/components/PlaceSearchField.tsx', import.meta.url), 'utf8')
const { outputText } = transpileModule(source, {
  compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX, target: ScriptTarget.ES2022 },
})

function mount(field) {
  const picks = [], refs = []
  let cursor, effect
  const mocks = {
    react: {
      useRef(initial) { const i = cursor++; return refs[i] ??= { current: i === 0 && field ? field : initial } },
      useLayoutEffect(fn) { if (field?.parentElement?.takeEarlyEnter) fn() },
      useEffectEvent: fn => fn,
      useEffect(fn) { effect = fn },
    },
    '../i18n/context': { useLocale: () => 'ko', useMessages: () => key => key },
    '../i18n/mapLabels': { mapSystemNotice: message => message },
    '../lib/analytics': { trackEvent() {} },
  }
  const exports = {}
  new Function('require', 'exports', 'document', outputText)(id => mocks[id] ?? require(id), exports, { activeElement: field, getElementById() {} })
  const state = {
    placeSearchKeyword: first.name, isPlaceSearchResultsOpen: true, placeSearchResults: [],
    activePlaceSearchIndex: -1, setActivePlaceSearchIndex(index) { state.activePlaceSearchIndex = index },
    selectPlaceSearch() {}, setIsPlaceSearchFocused() {}, handlePlaceSearchChange() {},
  }
  function render(update = {}, ready = true) {
    cursor = 0
    Object.assign(state, update)
    const view = exports.PlaceSearchField({ id: 'region-site-search', search: state, onPick: place => picks.push(place), ready })
    effect()
    const [script, , input, menu] = view.props.children
    return {
      script: script.props.dangerouslySetInnerHTML.__html,
      key(key, nativeEvent = {}) { input.props.onKeyDown({ key, nativeEvent, currentTarget: { value: state.placeSearchKeyword }, preventDefault() {} }) },
      click(index) { menu.props.children[2][index].props.onClick() },
      edit() { input.props.onChange({ target: { value: '대전역' } }) },
      blur: input.props.onBlur,
    }
  }
  return { picks, render }
}

test('a focused input preserves typing and only the latest Enter during hydration', () => {
  for (const lastEvent of ['Enter', 'input', 'blur', 'Escape', 'composition']) {
    const container = new EventTarget()
    container.getAttribute = key => key === 'role' ? 'search' : null
    const script = mount().render().script
    new Function('document', script)({ currentScript: { parentElement: container } })
    const field = { parentElement: container, value: first.name, blur() {} }
    function press(key, isComposing = false) {
      container.dispatchEvent(Object.assign(new Event('keydown'), { key, isComposing }))
    }
    if (lastEvent === 'composition') press('Enter', true)
    else {
      press('Enter')
      if (lastEvent === 'Escape') press('Escape')
      if (lastEvent === 'input' || lastEvent === 'blur') container.dispatchEvent(new Event(lastEvent))
    }
    const { render, picks } = mount(field)
    const restored = []
    render({ placeSearchKeyword: '', isPlaceSearchResultsOpen: false,
      handlePlaceSearchChange: value => restored.push(value) })
    assert.deepEqual(restored, [first.name])
    assert.equal(container.takeEarlyEnter, undefined)
    render({ placeSearchKeyword: field.value, placeSearchResults: results, isPlaceSearchResultsOpen: true })
    assert.deepEqual(picks, lastEvent === 'Enter' ? [results[0]] : [])
  }
})

test('Enter selects the first actual result, supports arrow selection and ignores IME confirmation', () => {
  const { picks, render } = mount()
  const field = render({ placeSearchResults: results, activePlaceSearchIndex: 0 })
  field.key('Enter', { isComposing: true })
  field.key('Enter', { keyCode: 229 })
  assert.deepEqual(picks, [])
  field.key('Enter')
  field.key('ArrowDown')
  render().key('Enter')
  render().click(1)
  assert.deepEqual(picks, [results[0], results[1], results[1]])
})

test('Enter waits for current results and map readiness, then picks once', () => {
  const { picks, render } = mount()
  render().key('Enter')
  render({ isPlaceSearching: true })
  render({ placeSearchResults: results, isPlaceSearching: false }, false)
  assert.deepEqual(picks, [])
  render()
  render()
  assert.deepEqual(picks, [results[0]])
})

test('no navigation on invalid inputs, empty results, failure, edits or blur', () => {
  for (const step of ['short', 'empty', 'error', 'edit', 'blur']) {
    const { picks, render } = mount()
    const input = render({ isPlaceSearchResultsOpen: step !== 'short' })
    input.key('Enter')
    if (step === 'edit') input.edit()
    if (step === 'blur') input.blur()
    if (step === 'empty' || step === 'error') render({ placeSearchMessage: step }).key('Enter')
    render({ placeSearchResults: results, isPlaceSearchResultsOpen: true, placeSearchMessage: null })
    assert.deepEqual(picks, [], step)
  }
})
