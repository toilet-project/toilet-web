import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { JsxEmit, ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { message } from '../src/i18n/messages.ts'
import { nextMapListWindow } from '../src/lib/mapListWindow.ts'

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
  let cursor, locale = 'ko', rendering, rerender
  const root = { className: `${parent}-area-list-content` }
  const react = {
    useState(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial
      return [hooks[index], next => {
        hooks[index] = typeof next === 'function' ? next(hooks[index]) : next
        if (rendering) rerender = true
      }]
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
    locale = props.locale ?? 'ko'
    // React discards the render that adjusts state to a changed viewport.
    let tree
    for (let attempt = 0; attempt < 2; attempt++) {
      cursor = 0
      pending.length = 0
      rendering = true
      rerender = false
      tree = exports.MapAreaRows({ activeGroup: null, ...props })
      rendering = false
      if (!rerender) break
    }
    assert.equal(rerender, false)
    const [items, footer] = tree.props.children
    if (footer?.props?.ref) footer.props.ref.current = {
      closest(selector) { assert.ok(selector.includes('.' + root.className)); return root },
    }
    pending.splice(0).forEach(run => run())
    return { rows: items.filter(Boolean).map(item => item.props), keys: items.filter(Boolean).map(item => item.key), footer }
  }
  return { render, observers, unmount() { hooks.forEach(hook => hook?.cleanup?.()) } }
}

test('the same public view keeps its scroll container, but distance, zoom, filters and private results reset it', () => {
  const query = { southLat: 37, northLat: 38, westLng: 127, eastLng: 128, zoom: 4, filterFlags: 1 }
  const first = nextMapListWindow(undefined, query, 1)
  assert.equal(nextMapListWindow(first, query, 2), first)
  const nearby = nextMapListWindow(first, { ...query, southLat: 37.3, northLat: 38.3 }, 3)
  assert.equal(nearby, first)
  for (const change of [{ southLat: 37.6, northLat: 38.6 }, { westLng: 129, eastLng: 130 },
    { zoom: 5 }, { filterFlags: 0 }, { likedIds: [] }, { likedIds: [1] }]) {
    assert.equal(nextMapListWindow(nearby, { ...query, ...change }, 4).key, 4)
  }
  const personal = nextMapListWindow(first, { ...query, likedIds: [1] }, 5)
  assert.equal(nextMapListWindow(personal, query, 6).key, 6)
  assert.equal(nextMapListWindow(personal, { ...query, likedIds: [1] }, 7).key, 7)
  assert.ok(!('likedIds' in personal))
})

test('the first 20 groups wait for a marker paint, cancel obsolete views and paginate without another delay', async t => {
  const frames = new Map()
  let id = 0
  globalThis.requestAnimationFrame = run => { frames.set(++id, run); return id }
  globalThis.cancelAnimationFrame = key => frames.delete(key)
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame })
  const tick = () => {
    const callbacks = [...frames.values()]
    frames.clear()
    callbacks.forEach(run => run())
  }
  for (const parent of ['desktop', 'mobile']) {
    const { render, unmount } = mount({ parent })
    const calls = []
    const props = { entries, loadGroups: async groups => { calls.push(groups.length); return groups.map(summary) } }
    render(props)
    await setImmediate()
    tick()
    assert.deepEqual(calls, [])
    render({ ...props, paused: true })
    assert.equal(frames.size, 0)
    render(props)
    tick()
    assert.deepEqual(calls, [])
    tick()
    await setImmediate()
    assert.deepEqual(calls, [20])
    render(props).footer.props.onClick()
    render(props)
    await setImmediate()
    assert.deepEqual(calls, [20, 20])
    unmount()
  }
})

test('desktop and mobile retain the loaded pages and rating keys without enabling stale selections', async () => {
  for (const parent of ['desktop', 'mobile']) {
    const { render, unmount } = mount({ parent })
    let selected
    const props = { entries, loadGroups: async groups => groups.map(summary), onSelect: group => { selected = group } }
    assert.equal(render(props).footer.props.role, 'status')
    await setImmediate()
    render(props).footer.props.onClick()
    render(props)
    await setImmediate()
    const before = render(props)
    assert.equal(before.rows.length, 40)
    const paused = render({ ...props, paused: true })
    assert.deepEqual(paused.keys, before.keys)
    assert.equal(paused.footer.props.children, '더 보기')
    assert.equal(paused.footer.props.disabled, true)
    paused.rows[1].onSelect()
    assert.equal(selected, undefined)
    const calls = []
    const refresh = { ...props, loadGroups: (groups, signal) => new Promise(resolve => calls.push({ groups, signal, resolve })) }
    const pending = render(refresh)
    assert.deepEqual(pending.keys, before.keys)
    assert.equal(pending.footer.props.children, '더 보기')
    assert.ok(pending.rows.every(row => row.disabled))
    pending.rows[1].onSelect()
    assert.equal(selected, undefined)
    await setImmediate()
    calls[0].resolve(calls[0].groups.map(group => ({ ...summary(group), name: '갱신' })))
    await setImmediate()
    const partial = render(refresh)
    assert.deepEqual(partial.keys, before.keys)
    assert.ok(partial.rows[20].disabled)
    partial.rows[0].onSelect()
    assert.equal(selected.name, '갱신')
    await setImmediate()
    assert.equal(calls.length, 1, 'do not eagerly refresh retained pages outside the viewport')
    partial.rows[20].onApproach()
    partial.rows[21].onApproach()
    render(refresh)
    await setImmediate()
    assert.deepEqual(calls.map(call => call.groups.length), [20, 20])
    calls[1].resolve(calls[1].groups.map(summary))
    await setImmediate()
    const after = render(refresh)
    assert.deepEqual(after.keys, before.keys)
    assert.ok(after.rows.every(row => !row.disabled))
    assert.equal(after.footer.props.disabled, false)
    unmount()
  }
})

test('a new viewport supersedes an identical pending batch, and failed, moved or removed rows cannot become active', async () => {
  const { render, unmount } = mount()
  const points = entries.slice(0, 3)
  const original = { entries: points.map(entry => ({ ...entry, group: summary(entry.group) })) }
  const first = render(original)
  const calls = []
  const reload = () => ({ entries: points, loadGroups: (groups, signal) =>
    new Promise((resolve, reject) => calls.push({ groups, signal, resolve, reject })) })
  const pending = render(reload())
  assert.deepEqual(pending.keys, first.keys)
  assert.ok(!pending.footer)
  await setImmediate()
  const latest = reload()
  render(latest)
  await setImmediate()
  assert.equal(calls[0].signal.aborted, true)
  calls[0].resolve(calls[0].groups.map(group => ({ ...summary(group), name: '이전' })))
  calls[1].reject(new Error('offline'))
  await setImmediate()
  const failed = render(latest)
  assert.equal(failed.footer.props.role, 'alert')
  assert.match(failed.footer.props.className, /is-sticky/)
  assert.ok(failed.rows.every(row => row.disabled))
  assert.equal(failed.rows[0].name, '시설 1')
  failed.footer.props.children[1].props.onClick()
  render(latest)
  await setImmediate()
  calls[2].resolve(calls[2].groups.slice(0, 2).map(summary))
  await setImmediate()
  assert.equal(render(latest).rows.length, 2)
  const changed = reload()
  changed.entries = [points[0], { ...points[1], group: { ...points[1].group, id: 42 } }, points[2]]
  const retained = render(changed)
  assert.deepEqual(retained.keys, [first.keys[0]])
  assert.ok(!retained.footer)
  unmount()
})

test('a paused list with coordinates only does not claim it is loading or empty after a failed map read', async () => {
  for (const parent of ['desktop', 'mobile']) {
    const { render, unmount } = mount({ parent })
    let calls = 0
    const props = { entries, loadGroups: async groups => { calls++; return groups.map(summary) } }
    const paused = render({ ...props, paused: true })
    assert.equal(paused.rows.length, 0)
    assert.ok(!paused.footer)
    await setImmediate()
    assert.equal(calls, 0)
    assert.equal(render(props).footer.props.role, 'status')
    await setImmediate()
    assert.equal(render(props).rows.length, 20)
    assert.equal(calls, 1)
    unmount()
  }
})

test('both mobile controls prevent opening an unavailable list without trapping an already open sheet', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /const mobileListButtonDisabled = !isMobileAreaListVisible && \(!result \|\| isLoading \|\| areaFailed\)/)
  assert.equal(app.match(/disabled=\{mobileListButtonDisabled\}/g)?.length, 2)
})

test('mobile and desktop load only the next 20 sorted coordinates, once per intersection', async () => {
  for (const parent of ['mobile', 'desktop']) {
    const { render, observers, unmount } = mount({ parent })
    const pages = []
    const props = { entries, loadGroups: async groups => { pages.push(groups); return groups.map(summary).reverse() } }
    assert.equal(render(props).rows.length, 0)
    await setImmediate()
    const first = render(props)
    assert.deepEqual(first.rows.map(item => item.id), entries.slice(0, 20).map(item => item.group.id))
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
  assert.doesNotMatch(failure.footer.props.className, /is-sticky/)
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
