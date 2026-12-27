import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { JsxEmit, ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { message } from '../src/i18n/messages.ts'

const file = new URL('../src/components/MapAreaRows.tsx', import.meta.url)
const require = createRequire(file)
const { outputText } = transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX, target: ScriptTarget.ES2022 },
})
const entries = Array.from({ length: 43 }, (_, index) => ({
  group: { id: index + 1, name: '', count: 1, latitude: 37 + index / 10000, longitude: 127 },
  distanceInMeters: index === 0 ? null : index * 110,
}))
const summary = group => ({ ...group, name: `시설 ${group.id}`, translations: { en: { name: `Facility ${group.id}` } } })

// Drive the real component, running changed effects only after the scroll button's ref is attached.
function mount({ parent = 'desktop', observe = true } = {}) {
  const hooks = [], observers = [], pending = []
  let cursor, locale = 'ko'
  const root = { className: `${parent}-area-list-content` }
  const react = {
    useState(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial
      return [hooks[index], next => { hooks[index] = typeof next === 'function' ? next(hooks[index]) : next }]
    },
    useRef: value => hooks[cursor++] ??= { current: value },
    useEffectEvent: fn => fn,
    useMemo: fn => fn(),
    useEffect(effect, deps) {
      const index = cursor++, previous = hooks[index]
      if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return
      pending.push(() => { previous?.cleanup?.(); hooks[index] = { deps, cleanup: effect() } })
    },
  }
  class Observer {
    constructor(callback, options) {
      assert.equal(options.root, root)
      assert.match(options.rootMargin, / [1-9]\d*px 0px$/)
      this.notify = (isIntersecting = true) => callback([{ isIntersecting }])
    }
    observe() { observers.push(this) }
    disconnect() { this.disconnected = true }
  }
  const mocks = {
    react, './ToiletListItem': { ToiletListItem: () => null }, './map-area-rows.css': {},
    '../i18n/context': { useLocale: () => locale, useMessages: () => key => message(locale, key) },
  }
  const exports = {}
  new Function('require', 'exports', 'IntersectionObserver', outputText)(
    id => mocks[id] ?? require(id.startsWith('.') ? id + '.ts' : id), exports, observe ? Observer : undefined)
  function render(props) {
    cursor = 0
    locale = props.locale ?? 'ko'
    const tree = exports.MapAreaRows({ activeGroup: null, ...props })
    const [items, footer] = tree.props.children
    if (footer?.props?.ref) footer.props.ref.current = {
      closest(selector) { assert.ok(selector.includes('.' + root.className)); return root },
    }
    pending.splice(0).forEach(run => run())
    return { rows: items.filter(Boolean).map(item => item.props), footer }
  }
  return { render, observers, unmount() { hooks.forEach(hook => hook?.cleanup?.()) } }
}

test('mobile and desktop load only the next 20 sorted coordinates, once per intersection', async () => {
  for (const parent of ['mobile', 'desktop']) {
    const { render, observers, unmount } = mount({ parent })
    const pages = []
    const props = { entries, loadGroups: async groups => { pages.push(groups); return groups.map(summary).reverse() } }
    assert.equal(render(props).rows.length, 0)
    await setImmediate()
    const first = render(props)
    assert.deepEqual(first.rows.map(item => item.id), entries.slice(0, 20).map(item => item.group.id))
    assert.ok(first.rows.every(item => item.reviewPolicy === 'batch-only'))
    assert.equal(first.rows[0].distance, '—')
    assert.equal(first.rows[10].distance, '1.1km')
    observers[0].notify(false)
    assert.equal(render(props).rows.length, 20)
    observers[0].notify()
    observers[0].notify()
    first.footer.props.onClick()
    assert.equal(render(props).rows.length, 20)
    await setImmediate()
    assert.equal(render(props).rows.length, 40)
    assert.equal(observers[0].disconnected, true)
    observers[1].notify()
    render(props)
    await setImmediate()
    const last = render(props)
    assert.equal(last.rows.length, 43)
    assert.ok(!last.footer)
    assert.deepEqual(pages.map(page => page.length), [20, 20, 3])
    assert.deepEqual(pages.flat(), entries.map(item => item.group))
    unmount()
  }
})

test('a full local list supports manual paging without IntersectionObserver or network requests', () => {
  const { render } = mount({ observe: false })
  const props = { entries: Array.from({ length: 512 }, (_, index) => ({
    group: summary({ ...entries[0].group, id: index + 1, latitude: 37 + index / 10000 }), distanceInMeters: null,
  })), activeId: 2 }
  const first = render(props)
  assert.equal(first.rows[1].name, '시설 2')
  assert.equal(first.rows[1].active, true)
  assert.equal(first.footer.props.children, '더 보기')
  let page = first
  for (let count = 20; count < 512; count += 20) {
    assert.equal(page.rows.length, count)
    page.footer.props.onClick()
    page = render(props)
  }
  assert.equal(page.rows.length, 512)
  assert.ok(!page.footer)
})

test('reordering cancels stale requests and preserves the loaded window and matching coordinates', async () => {
  const { render, unmount } = mount()
  const calls = []
  const loadGroups = (groups, signal) => new Promise(resolve => calls.push({ groups, signal, resolve }))
  const props = { entries, loadGroups }
  render(props)
  await setImmediate()
  const reversed = { entries: [...entries].reverse(), loadGroups }
  render(reversed)
  await setImmediate()
  assert.equal(calls[0].signal.aborted, true)
  calls[0].resolve(calls[0].groups.map(summary))
  calls[1].resolve(calls[1].groups.map(summary))
  await setImmediate()
  render(reversed).footer.props.onClick()
  render(reversed)
  await setImmediate()
  assert.deepEqual(calls[2].groups, reversed.entries.slice(20, 40).map(item => item.group))
  calls[2].resolve(calls[2].groups.map(summary))
  await setImmediate()
  assert.equal(render(reversed).rows.length, 40)
  render(props)
  await setImmediate()
  assert.deepEqual(calls[3].groups.map(group => group.id), [1, 2, 3])
  unmount()
  assert.equal(calls[3].signal.aborted, true)
})

test('a failed page retries manually, localizes each coordinate group and skips vanished rows', async () => {
  const { render, observers } = mount()
  let attempts = 0, selected
  const props = { entries: entries.slice(0, 2), activeGroup: entries[0].group, onSelect: group => { selected = group },
    loadGroups: async groups => {
      if (++attempts === 1) throw Error('temporary')
      return [summary(groups[0]), summary({ ...groups[0], id: 3 })]
    } }
  render(props)
  await setImmediate()
  const failure = render(props)
  assert.equal(failure.footer.props.role, 'alert')
  assert.equal(observers.length, 0)
  failure.footer.props.children[1].props.onClick()
  render(props)
  await setImmediate()
  assert.equal(render(props).rows[0].name, '시설 1')
  const { rows, footer } = render({ ...props, locale: 'en' })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'Facility 1')
  assert.equal(rows[0].active, true)
  assert.equal(rows[0].count, 2)
  rows[0].onSelect()
  assert.equal(selected.toilets[1].name, 'Facility 3')
  assert.ok(!footer)
  assert.equal(attempts, 2)
})
