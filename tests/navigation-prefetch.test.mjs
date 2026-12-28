import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileModule, ModuleKind, JsxEmit } from 'typescript'
import { localizedPublicPath } from '../src/i18n/routes.ts'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { kakaoSdkUrl } from '../src/lib/kakaoSdkUrl.ts'

const require = createRequire(import.meta.url)
const sources = {
  PrimaryNavigation: await readFile(new URL('../src/components/PrimaryNavigation.tsx', import.meta.url), 'utf8'),
  MobileNavigation: await readFile(new URL('../src/components/MobileNavigation.tsx', import.meta.url), 'utf8'),
}

// Exercise the actual navigation components and their event handlers. Only
// React's state scheduler and the Next Link boundary are replaced; no prefetch
// decision logic is duplicated here. Browser network behavior is checked in preview.
function mount(name, locale = 'ko', destination = '/regions') {
  const state = []
  let cursor = 0
  const Link = () => null
  const load = id => {
    if (id === 'next/link') return Link
    if (id === 'react') return { useState: initial => {
      const index = cursor++
      if (!(index in state)) state[index] = initial
      return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next }]
    } }
    if (id === '../i18n/context') return { useLocale: () => locale, useMessages: () => key => key }
    if (id === '../i18n/routes') return { localizedPublicPath }
    if (id === './HeaderIcon') return { HeaderIcon: () => null }
    if (id === './MobileHomeLink') return { MobileHomeLink: () => null }
    if (id === './regions/regionText') return { regionText: () => ({ regions: 'Regions' }) }
    return require(id)
  }
  const { outputText } = transpileModule(sources[name], {
    compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX },
  })
  const component = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(load, component, component.exports)
  const defaults = name === 'PrimaryNavigation'
    ? { active: 'map' } : { tab: 'map', onChange: () => {}, unread: 0 }
  return props => {
    cursor = 0
    const tree = component.exports[name]({ ...defaults, ...props })
    function find(node) {
      if (!node || typeof node !== 'object') return null
      if (node.type === Link && node.props.href === localizedPublicPath(destination, locale)) return node
      const children = Array.isArray(node.props?.children) ? node.props.children : [node.props?.children]
      return children.map(find).find(Boolean)
    }
    const link = find(tree)
    assert.ok(link, `${destination} remains a real Next Link`)
    return link.props
  }
}

test('navigation avoids automatic region prefetch by default', () => {
  for (const name of Object.keys(sources)) assert.equal(mount(name)({}).prefetch, false)
})

test('the map link keeps the current language without prefetching map resources', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const render = mount('PrimaryNavigation', locale, '/map')
    const link = render({ active: 'regions' })
    assert.equal(link.href, localizedPublicPath('/map', locale))
    assert.equal(link.prefetch, false)
    assert.equal(link['aria-current'], undefined)
    assert.equal(render({ active: 'map' })['aria-current'], 'page')
  }
})

test('home map actions wait for actual client navigation and preserve locale and nearby intent', async () => {
  const source = await readFile(new URL('../src/components/HomeMapLink.tsx', import.meta.url), 'utf8')
  const { outputText } = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX },
  })
  for (const locale of SUPPORTED_LOCALES) {
    const starts = []
    const start = () => starts.push(locale)
    const render = mount('PrimaryNavigation', locale, '/map')
    const desktop = render({ active: undefined, onMapNavigate: start })
    const load = id => {
      if (id === 'next/link') return () => null
      if (id === '../i18n/context') return { useLocale: () => locale }
      if (id === '../lib/mapStartup') return { startMapNavigation: next => starts.push(next) }
      return require(id)
    }
    const module = {}
    new Function('require', 'exports', outputText)(load, module)
    const links = ['', '?nearby=1'].map(query => {
      const href = localizedPublicPath('/map', locale) + query
      const { props } = module.HomeMapLink({ href, className: 'action', children: 'Map' })
      assert.equal(props.href, href)
      return props
    })
    assert.deepEqual(starts, [])
    for (const link of [desktop, ...links]) {
      assert.equal(link.prefetch, false)
      for (const event of ['onClick', 'onTouchStart', 'onFocus', 'onMouseEnter']) assert.equal(link[event], undefined)
      link.onNavigate()
    }
    assert.deepEqual(starts, [locale, locale, locale])
  }
})

test('map navigation starts only the app import and localized SDK resource hints, without mounting', async () => {
  const source = await readFile(new URL('../src/lib/mapStartup.ts', import.meta.url), 'utf8')
  const { outputText } = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } })
  for (const locale of SUPPORTED_LOCALES) {
    const calls = []
    const load = id => {
      if (id === 'react-dom') return { preconnect: origin => calls.push(origin), preload: url => calls.push(url) }
      if (id === './kakaoSdkUrl') return { kakaoSdkUrl }
      if (id === '../App') {
        calls.push('app')
        return { default: () => assert.fail('app cannot mount while routing') }
      }
      assert.fail('unexpected eager import ' + id)
    }
    const module = {}
    new Function('require', 'exports', 'process', outputText)(load, module, { env: { NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY: 'test' } })
    assert.deepEqual(calls, [])
    assert.equal(module.startMapNavigation(locale), undefined)
    await Promise.resolve()
    assert.deepEqual(calls, locale === 'ko'
      ? ['https://dapi.kakao.com', 'https://t1.daumcdn.net', kakaoSdkUrl('test'), 'app']
      : ['https://oapi.map.naver.com', 'app'])
  }
})

test('shared header separates the brand from localized map search, notification and account links', async () => {
  const source = await readFile(new URL('../src/components/SiteHeader.tsx', import.meta.url), 'utf8')
  const { outputText } = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX },
  })
  for (const locale of SUPPORTED_LOCALES) {
    const links = []
    const starts = []
    const pushes = []
    let field
    const load = id => {
      if (id === 'next/link') return props => { links.push(props); return null }
      if (id === 'next/navigation') return { useRouter: () => ({ push: path => pushes.push(path) }) }
      if (id === './PlaceSearchField') return { PlaceSearchField: props => { field = props; return null } }
      if (id === '../lib/placeSelection') return { placeSelectionHref: (path, place) => path + '#' + place.id }
      if (id === '../lib/useSessionProfile') return { useSessionProfile: () => null, useHeaderNotifications: () => ({ unread: 0 }) }
      if (id === '../i18n/context') return { useLocale: () => locale, useMessages: () => key => key }
      if (id === '../i18n/routes') return { localizedPublicPath }
      if (id === '../lib/mapStartup') return { startMapNavigation: next => starts.push(next) }
      if (id === './regions/regionText') return { regionText: () => ({ search: 'Search' }) }
      if (id.startsWith('.')) return new Proxy({}, { get: () => () => null })
      return require(id)
    }
    const header = {}
    new Function('require', 'exports', outputText)(load, header)
    const html = renderToStaticMarkup(createElement(header.SiteHeader, { path: '/regions' }))
    const map = localizedPublicPath('/map', locale)
    assert.equal(links.find(link => link.className?.includes('site-header-brand')).href, localizedPublicPath('/', locale))
    assert.doesNotMatch(html, /<form/)
    assert.equal(field.id, 'region-site-search')
    assert.equal(field.placeholder, 'Search')
    field.onPick({ id: 'selected' })
    assert.deepEqual(pushes, [map + '#selected'])
    for (const href of [map, `${map}?tab=notifications`, `${map}?tab=account`, localizedPublicPath('/regions', locale)]) {
      assert.equal(links.find(link => link.href === href)?.prefetch, false, href)
    }
    assert.equal(links.find(link => link.href === map).onNavigate, undefined)
    links.length = 0
    renderToStaticMarkup(createElement(header.SiteHeader, { path: '/' }))
    assert.deepEqual(starts, [])
    field.onPick({ id: 'home' })
    assert.equal(pushes.at(-1), map + '#home')
    assert.deepEqual(starts, [locale])
    starts.length = 0
    links.find(link => link.href === map).onNavigate()
    assert.deepEqual(starts, [locale])
  }
})

test('navigation can opt into automatic region prefetch', () => {
  for (const name of Object.keys(sources)) {
    const render = mount(name)
    assert.equal(render({ regionsPrefetch: false }).prefetch, false)
    assert.equal(render({ regionsPrefetch: true }).prefetch, true)
  }
})

test('mouse, keyboard focus and touch restore region prefetch before map readiness in every language', () => {
  for (const name of Object.keys(sources)) for (const locale of SUPPORTED_LOCALES) {
    for (const event of ['onMouseEnter', 'onFocus', 'onTouchStart']) {
      const render = mount(name, locale)
      const before = render({ regionsPrefetch: false })
      assert.equal(before.prefetch, false)
      before[event]()
      const interested = render({ regionsPrefetch: false })
      assert.equal(interested.prefetch, true)
      assert.equal(interested.href, before.href)
    }
  }
})

test('the region page does not prefetch its own active navigation destination', () => {
  const render = mount('PrimaryNavigation')
  const link = render({ active: 'regions', regionsPrefetch: true })
  assert.equal(link.prefetch, false)
  link.onFocus()
  assert.equal(render({ active: 'regions', regionsPrefetch: true }).prefetch, false)
})
