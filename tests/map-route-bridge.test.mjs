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
    if (url.endsWith('/MapGuide.module.css')) return { format: 'module', shortCircuit: true,
      source: 'export default { guide: "guide", panel: "panel" }' }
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
const { MapDocument } = await import('../src/app/(map)/map/MapDocument.tsx')
const { mapMetadata } = await import('../src/i18n/mapPageSeo.ts')
const { homeMetadata, homeStructuredData } = await import('../src/i18n/pageSeo.ts')
const { mapFilterCopy } = await import('../src/i18n/mapFilterCopy.ts')
const { ToiletRouteBridge } = await import('../src/components/ToiletRouteBridge.tsx')
const { MapRouteContext } = await import('../src/components/mapRouteContext.ts')
const { LocaleContext } = await import('../src/i18n/context.ts')
const { SUPPORTED_LOCALES } = await import('../src/i18n/locale.ts')
const { localizedPublicPath } = await import('../src/i18n/routes.ts')
const { message } = await import('../src/i18n/messages.ts')
const { detailPresentation } = await import('../src/lib/detailPresentation.ts')
const { detailOpeningText } = await import('../src/lib/facilityVisit.ts')
const { renderDetailFragment } = await import('../src/server/detailFragmentTemplate.ts')
hooks.deregister()

function render(locale, mounted, Component = MapRouteBridge) {
  return renderToStaticMarkup(React.createElement(LocaleContext.Provider, { value: locale },
    React.createElement(MapRouteContext.Provider, {
      value: { mounted, register: () => assert.fail('SSR cannot start map registration or requests') },
    }, React.createElement(Component, { locale }))))
}

test('only enabled production maps are indexable and all locales use their own canonical URL', t => {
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
      const allowed = site === 'true' && (locale === 'ko' || process.env.NEXT_PUBLIC_ENGLISH_UI_ENABLED === 'true')
      assert.deepEqual(meta.robots, { index: allowed, follow: allowed })
      assert.notEqual(meta.title.absolute, homeMetadata(locale).title.absolute)
      assert.notEqual(meta.description, homeMetadata(locale).description)
      assert.match(meta.description, /24/)
      assert.equal(meta.alternates.canonical, localizedPublicPath('/map', locale))
      assert.equal(meta.openGraph.url, meta.alternates.canonical)
      assert.equal(meta.openGraph.title, meta.title.absolute)
      assert.equal(meta.openGraph.description, meta.description)
      assert.equal(meta.twitter.description, meta.description)
    }
  }
})

for (const locale of SUPPORTED_LOCALES) test(`map guide, structured data and metadata agree on the ${locale} route`, () => {
  const metadata = mapMetadata(locale)
  const canonical = 'https://geupddong.com' + localizedPublicPath('/map', locale)
  const website = homeStructuredData(locale)['@graph'].find(node => node['@type'] === 'WebSite')
  const html = render(locale, false, MapDocument)
  const guide = html.match(/<details[^>]*>([\s\S]*?)<\/details>/)?.[1]
  assert.ok(guide)
  for (const path of ['/', '/regions']) assert.ok(guide.includes(`href="${localizedPublicPath(path, locale)}"`))
  for (const label of [message(locale, 'map.currentLocation'), mapFilterCopy[locale].hours, mapFilterCopy[locale].diaper]) {
    assert.ok(guide.includes(`<strong>${label}</strong>`))
  }
  if (locale !== 'ko') assert.doesNotMatch(guide, /[가-힣]/)
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph']
  const page = graph.find(node => node['@type'] === 'WebPage')
  const app = graph.find(node => node['@type'] === 'WebApplication')
  const breadcrumb = graph.find(node => node['@type'] === 'BreadcrumbList')
  assert.equal(page.url, canonical)
  assert.equal(page.name, metadata.title.absolute)
  if (locale === 'ko') {
    assert.ok([...metadata.description].length <= 80)
    assert.match(metadata.description, /주소나 장소명.*24시간 개방.*기저귀 교환대/)
    assert.match(metadata.description, /위치를 공유하지 않아도/)
  }
  assert.equal(page.inLanguage, locale)
  assert.equal(app.inLanguage, locale)
  assert.equal(page.isPartOf['@id'], website['@id'])
  assert.equal(page.description, metadata.description)
  assert.equal(app.description, metadata.description)
  assert.equal(page.mainEntity['@id'], app['@id'])
  assert.equal(app.url, canonical)
  assert.equal(page.breadcrumb['@id'], breadcrumb['@id'])
  assert.deepEqual(breadcrumb.itemListElement.map(item => [item.position, item.item, item.name]), [
    [1, website.url, website.name], [2, canonical, message(locale, 'map.title')],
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

test('Seoul location credit links the source before and after coordinate recovery without attributing unrelated facilities', () => {
  const source = 'https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do'
  const detail = { id: 905, name: '배나무터공원', dataSource: 'PUBLIC_DATA', region: { sigunguCode: '11215' },
    openTime: '', openTimeDetail: '', latitude: null, longitude: null }
  const card = (locale, overrides = {}) => render(locale, false, () => React.createElement(ToiletRouteBridge, {
    locale, detail: { ...detail, ...overrides }, fragment: { fingerprint: 'test', html: '<div class="card-details"></div>' },
  }))
  for (const locale of SUPPORTED_LOCALES) {
    for (const html of [render(locale, false), card(locale), card(locale, { latitude: 37.5683411, longitude: 127.0802694 })]) {
      assert.ok(html.includes(`href="${source}"`))
      assert.match(html, /서울특별시 공공데이터/)
      assert.match(html, /서울시 공중화장실 위치정보/)
    }
  }
  assert.match(render('ko', false), /일부 위치 자료/)
  assert.match(card('ko'), /위치 대조 자료/)
  assert.match(card('ko', { id: 906 }), /광진구 일부 위치 자료/)
  assert.doesNotMatch(card('ko', { id: 906 }), /위치 대조 자료/)
  assert.doesNotMatch(card('ko', { id: 906, region: { sigunguCode: '11110' } }), /서울특별시 공공데이터/)
  assert.doesNotMatch(card('ko', { id: 906, dataSource: 'USER' }), /서울특별시 공공데이터/)
})

test('Korean facility opening and useful fixtures appear in the initial card before the collapsed body', () => {
  const detail = { id: 1, name: '가상 시설', openTime: '정시', openTimeDetail: '9:00~18:00',
    hasDiaperTable: 'Y', femaleDisabledToiletCount: 1, maleToiletCount: 2 }
  const fragment = { fingerprint: 'test', html: '<div class="card-details">정시 · 9:00~18:00</div>' }
  const html = renderToStaticMarkup(React.createElement(LocaleContext.Provider, { value: 'ko' },
    React.createElement(MapRouteContext.Provider, { value: { mounted: false, register: () => {} } },
      React.createElement(ToiletRouteBridge, { locale: 'ko', detail, fragment }))))
  const [summary, body] = html.split('data-detail-fragment=')
  assert.match(summary, /09:00–18:00.*요일 미표기/)
  assert.match(summary, /기저귀 교환대 설치 · 장애인용 대변기/)
  assert.doesNotMatch(summary, /매일|24시간 운영|영업 중/)
  assert.match(body, /정시 · 9:00~18:00/)
})

test('localized summary and cached detail agree on listed times and the original source notice before the map loads', () => {
  const example = { id: 1, name: '모의 시설', openTime: '정시', openTimeDetail: '9:00~18:00',
    normalizedOpeningHours: { status: 'REVIEW_REQUIRED', openingPolicy: 'UNKNOWN', holidayPolicy: 'UNKNOWN',
      open24h: null, schedules: [], manualOverride: false, sourceChanged: false } }
  function renderDetail(locale, extra = {}) {
    const detail = { ...example, translations: { [locale]: { name: 'Sample Park', roadAddress: '1 Test Road' } }, ...extra }
    const fragment = { fingerprint: 'test', html: renderDetailFragment(detailPresentation(detail, locale)) }
    return renderToStaticMarkup(React.createElement(LocaleContext.Provider, { value: locale },
      React.createElement(MapRouteContext.Provider, { value: { mounted: false, register: () => {} } },
        React.createElement(ToiletRouteBridge, { locale, detail, fragment }))))
  }
  for (const [locale, expected] of Object.entries({
    en: 'Listed hours · 09:00–18:00 · Days not specified',
    ja: '掲載の利用時間 · 09:00–18:00 · 曜日の記載なし',
    'zh-CN': '公布的开放时间 · 09:00–18:00 · 未注明开放日',
    'zh-TW': '公布的開放時間 · 09:00–18:00 · 未註明開放日',
    'zh-HK': '公布的開放時間 · 09:00–18:00 · 未註明開放日',
  })) {
    const [summary, body] = renderDetail(locale).split('data-detail-fragment=')
    for (const part of [summary, body]) {
      assert.ok(part.includes(expected))
      assert.doesNotMatch(part, /정시|Daily|under review|source-language-badge/)
    }
    assert.match(renderDetail(locale, { agencyName: '관리 기관' }), /source-language-badge/)
    if (locale !== 'en') {
      const [label, , missing] = expected.split(' · ')
      const days = locale === 'zh-CN' ? ['工作日', '周末'] : ['平日', '週末']
      for (const [openTimeDetail, value] of [
        ['09:00~24:00', '09:00–24:00 · ' + missing],
        ['(평일)09:00~17:30+(주말)10:00~16:00', days[0] + ' 09:00–17:30 · ' + days[1] + ' 10:00–16:00'],
      ]) {
        const [top, details] = renderDetail(locale, { openTimeDetail }).split('data-detail-fragment=')
        for (const part of [top, details]) {
          assert.ok(part.includes(label + ' · ' + value))
          assert.doesNotMatch(part, /정시|평일|주말|source-language-badge/)
        }
      }
      for (const [openTime, openTimeDetail] of [
        ['미개방', '미개방'], ['상시', null], ['정시', '영업시간 내'], ['정시', '12시간'],
        ['상시', '9:00~18:30'], ['불규칙', '08:30-24:00'],
        ['불규칙', '운영시간'], ['불규칙', '영업 시'], ['불규칙', '근무시간 내'],
        ['불규칙', '행사시'], ['불규칙', '행사기간 중'], ['불규칙', '행사시 개방'], ['불규칙', '행사 시 개방'],
        ['불규칙', '행사시에만 개방'], ['불규칙', '하절기'], ['불규칙', '하절기만 개방'],
        ['불규칙', '필요시'], ['불규칙', '필요시 개방'],
        ['미개방', '-'], ['불규칙', '-'], ['불규칙', '평일 9:15~17:30'],
        ['불규칙', '(평일)9:00~17:30+(주말)10:15~16:00'],
        ['정시', '09~18'], [null, '9-18시'],
      ]) {
        const fields = { openTime, openTimeDetail }
        const opening = detailOpeningText({ ...example, ...fields }, locale)
        assert.ok(opening.startsWith(label + ' · '))
        assert.doesNotMatch(opening, /[가-힣]/)
        const html = renderDetail(locale, fields)
        assert.ok(html.includes(`<p class="open-time">${opening}</p>`))
        assert.ok(html.includes(`<dd><span>${opening}</span></dd>`))
        assert.doesNotMatch(html, /source-language-badge/)
        assert.match(renderDetail(locale, { ...fields, agencyName: '관리 기관' }), /source-language-badge/)
      }
      for (const [openTime, openTimeDetail] of [
        ['미개방', '9:00~18:00'], ['상시', '00:00~24:00'], ['불규칙', '9:00~18:30 (공휴일 제외)'],
        ['미개방', '근무시간 내'], ['불규칙', '운영시간 중 주말 제외'],
        ['불규칙', '행사시 미개방'], ['불규칙', '하절기만 개방 (휴일 제외)'], ['미개방', '필요시 개방'],
        ['미개방', '- 주말 미개방'], ['미개방', '평일 09:00~17:00'],
        ['불규칙', '평일 09:00~17:00, 주말 미개방'], ['불규칙', '평일 09:00~17:00 (공휴일 제외)'],
        ['정시', '평일 9시~18시 (공휴일 제외)'], ['정시', '09~18시 (공휴일 제외)'],
      ]) {
        const exception = renderDetail(locale, { openTime, openTimeDetail })
        assert.match(exception, /source-language-badge/)
        assert.equal(exception.split(openTime + ' · ' + openTimeDetail).length - 1, 2)
      }
    }
  }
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
