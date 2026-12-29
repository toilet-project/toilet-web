import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { kakaoSdkUrl } from '../src/lib/kakaoSdkUrl.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/link') return next('next/link.js', context)
    if (specifier === 'next/dynamic') return next('next/dynamic.js', context)
    if (specifier === 'next/navigation') return next('next/navigation.js', context)
    try { return next(specifier, context) } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.')) {
        for (const extension of ['.ts', '.tsx']) try { return next(specifier + extension, context) } catch {}
      }
      throw error
    }
  },
  load(url, context, next) {
    if (url.endsWith('.tsx')) return {
      format: 'module',
      source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText,
      shortCircuit: true,
    }
    return next(url, context)
  },
})
const { MapRouteBridge } = await import('../src/components/MapRouteBridge.tsx')
const { mapMetadata, mapStructuredData } = await import('../src/i18n/mapPageSeo.ts')
const { ToiletRouteBridge } = await import('../src/components/ToiletRouteBridge.tsx')
const { MapRouteContext } = await import('../src/components/mapRouteContext.ts')
const { LocaleContext } = await import('../src/i18n/context.ts')
const { SUPPORTED_LOCALES } = await import('../src/i18n/locale.ts')
const { localizedPublicPath } = await import('../src/i18n/routes.ts')
const { message } = await import('../src/i18n/messages.ts')
hooks.deregister()

function render(locale, mounted) {
  return renderToStaticMarkup(React.createElement(LocaleContext.Provider, { value: locale },
    React.createElement(MapRouteContext.Provider, {
      value: { mounted, register: () => assert.fail('SSR cannot start map registration or requests') },
    }, React.createElement(MapRouteBridge, { locale }))))
}

test('only the production Korean map is indexable and all locales use their own canonical URL', t => {
  const previous = process.env.SITE_INDEXABLE
  t.after(() => {
    if (previous === undefined) delete process.env.SITE_INDEXABLE
    else process.env.SITE_INDEXABLE = previous
  })
  for (const site of ['true', 'false', undefined]) {
    if (site === undefined) delete process.env.SITE_INDEXABLE
    else process.env.SITE_INDEXABLE = site
    for (const locale of SUPPORTED_LOCALES) {
      const meta = mapMetadata(locale)
      const allowed = site === 'true' && locale === 'ko'
      assert.deepEqual(meta.robots, { index: allowed, follow: allowed })
      assert.ok(meta.title.absolute.startsWith(message(locale, 'map.title')))
      assert.equal(meta.alternates.canonical, localizedPublicPath('/map', locale))
      assert.equal(meta.openGraph.url, meta.alternates.canonical)
      assert.equal(meta.openGraph.title, meta.title.absolute)
      assert.equal(meta.openGraph.description, meta.description)
      assert.equal(meta.twitter.description, meta.description)
    }
  }
})

test('Korean map structured data describes the same page, application and breadcrumb as the metadata', () => {
  const metadata = mapMetadata('ko')
  const canonical = 'https://geupddong.com/map'
  const graph = mapStructuredData()['@graph']
  const page = graph.find(node => node['@type'] === 'WebPage')
  const app = graph.find(node => node['@type'] === 'WebApplication')
  const breadcrumb = graph.find(node => node['@type'] === 'BreadcrumbList')
  assert.equal(page.url, canonical)
  assert.equal(page.name, metadata.title.absolute)
  assert.ok([...metadata.description].length <= 80)
  assert.match(metadata.description, /주소나 장소명.*24시간 개방.*기저귀 교환대/)
  assert.match(metadata.description, /위치를 공유하지 않아도/)
  assert.equal(page.description, metadata.description)
  assert.equal(app.description, metadata.description)
  assert.equal(page.mainEntity['@id'], app['@id'])
  assert.equal(app.url, canonical)
  assert.equal(page.breadcrumb['@id'], breadcrumb['@id'])
  assert.deepEqual(breadcrumb.itemListElement.map(item => [item.position, item.item]), [
    [1, 'https://geupddong.com/'], [2, canonical],
  ])
})

test('map startup links the brand to the home page and both navigation menus to the localized map', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const html = render(locale, false)
    assert.match(html, /class="app-shell has-mobile-navigation map-startup"/)
    assert.ok(html.includes(message(locale, 'map.loading')))
    assert.ok(html.includes(`<h1 class="sr-only">${message(locale, 'map.title')}</h1>`))
    const brand = html.match(/<a [^>]*class="brand"[^>]*>/)?.[0]
    assert.ok(brand?.includes(`href="${localizedPublicPath('/', locale)}"`))
    assert.equal(html.split(`href="${localizedPublicPath('/map', locale)}" aria-current="page"`).length - 1, 2)
    assert.ok(html.includes(`href="${localizedPublicPath('/regions', locale)}"`))
    assert.match(html, /type="search" disabled=""/)
    assert.doesNotMatch(html, /route-preview-card|public-reviews|<script/)
    assert.ok(html.includes(`rel="preconnect" href="https://${locale === 'ko' ? 'dapi.kakao.com' : 'oapi.map.naver.com'}"`))
    assert.equal(html.includes('href="https://t1.daumcdn.net"'), locale === 'ko')
    assert.equal(html.includes('href="https://dapi.kakao.com"'), locale === 'ko')
  }
})

test('only the Korean map index preloads the classic SDK without executing it', t => {
  const previous = process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY
    else process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY = previous
  })
  process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY = 'test-browser-key'
  for (const locale of SUPPORTED_LOCALES) {
    const links = render(locale, false).match(/<link [^>]*dapi\.kakao\.com\/v2\/maps\/sdk\.js[^>]*>/g) ?? []
    assert.equal(links.length, locale === 'ko' ? 1 : 0)
    if (locale === 'ko') {
      assert.ok(links[0].replaceAll('&amp;', '&').includes(`href="${kakaoSdkUrl('test-browser-key')}"`))
      assert.match(links[0], /rel="preload"/)
      assert.match(links[0], /as="script"/)
      assert.match(links[0], /fetchpriority="high"/i)
      assert.doesNotMatch(links[0], /crossorigin/i)
    }
  }
  delete process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY
  assert.equal(render('ko', false).includes('/v2/maps/sdk.js'), false)
})

test('mounting the interactive map removes the startup shell for every language', () => {
  for (const locale of SUPPORTED_LOCALES) assert.equal(render(locale, true), '')
})

test('a failed map bundle leaves one readable facility and an explicit localized retry', () => {
  const detail = { id: 10, name: '검증용 화장실', roadAddress: '검증로 1', openTime: '09:00~18:00',
    normalizedOpeningHours: { status: 'CONFIRMED', sourceChanged: false, openingPolicy: 'SCHEDULED',
      schedules: [{ dayOfWeek: 1, slotIndex: 0, startTime: '09:00', endTime: '18:00', crossesMidnight: false, closed: false }] },
    latitude: 37, longitude: 127, translations: { en: { name: 'Test restroom', roadAddress: '1 Test Road' } } }
  const fragment = { fingerprint: 'test', html: '<div class="card-details">1 Test Road</div>' }
  for (const locale of SUPPORTED_LOCALES) {
    const html = renderToStaticMarkup(React.createElement(LocaleContext.Provider, { value: locale },
      React.createElement(MapRouteContext.Provider, {
        value: { mounted: false, mapFailed: true, register: () => assert.fail('unexpected registration') },
      }, React.createElement(ToiletRouteBridge, { locale, detail, fragment }))))
    assert.match(html, /route-card-stage map-unavailable/)
    assert.match(html, /<h1>[^<]+<\/h1>/)
    assert.match(html, /09:00.*18:00/)
    assert.match(html, /1 Test Road/)
    assert.ok(html.includes(message(locale, 'map.retry')))
    assert.ok(html.includes(`href="${localizedPublicPath('/map', locale)}"`))
    assert.doesNotMatch(html, /distance-from-current|mobile-card-handle|map-startup|role="alert"/)
  }
})
