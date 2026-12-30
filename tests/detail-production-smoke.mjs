// Isolated Node production smoke. No production DB writes, real OAuth, or Cloudflare deployment.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse } from 'parse5'
import {signatureFor, REVALIDATION_PATH} from '../src/server/cacheRevalidation.ts'
import { regionToiletPath } from '../src/lib/regionToiletPath.ts'
import { facilitySeoSignals } from '../src/i18n/facilitySeo.ts'
import { localizedRegionPath } from '../src/lib/regions.ts'
import { localizedPublicPath } from '../src/i18n/routes.ts'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { message } from '../src/i18n/messages.ts'

async function checkPublicSearchPages(origin) {
  const pages = [
    ['/', '내 주변 화장실 찾기'],
    ['/map', message('ko', 'map.title')],
    ['/map?nearby=1', message('ko', 'map.title')],
    ['/regions', '전국 지역별 공중화장실 지도'],
    [regionToiletPath(fixture), fixture.name],
  ]
  const text = node => node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(text).join('')
  const blocked = /\b(?:noindex|none)\b/i
  for (const agent of ['Googlebot', 'Yeti', 'Bingbot']) {
    for (const [path, heading] of pages) {
      const label = `${agent} ${heading === fixture.name ? 'detail' : path}`
      const response = await fetch(new URL(path, origin), {
        redirect: 'manual', headers: { 'user-agent': agent, accept: 'text/html' }, signal: AbortSignal.timeout(30_000),
      })
      assert.equal(response.status, 200, label)
      assert.match(response.headers.get('content-type') ?? '', /^text\/html/i, label)
      assert.doesNotMatch(response.headers.get('x-robots-tag') ?? '', blocked, label)
      const canonicals = [], headings = []
      function inspect(node) {
        const attr = key => node.attrs?.find(item => item.name === key)?.value ?? ''
        if (node.tagName === 'meta' && /^(robots|googlebot|yeti|bingbot)$/i.test(attr('name'))) {
          assert.doesNotMatch(attr('content'), blocked, label)
        }
        if (node.tagName === 'link' && attr('rel') === 'canonical') canonicals.push(new URL(attr('href')).href)
        if (node.tagName === 'h1') headings.push(text(node).trim())
        for (const child of node.childNodes ?? []) inspect(child)
      }
      inspect(parse(await response.text()))
      assert.ok(headings.includes(heading), `${label} server-rendered h1`)
      assert.ok(canonicals.length === 1 && canonicals[0] === new URL(path.split('?')[0], 'https://geupddong.com').href,
        `${label} canonical`)
    }
  }
}

const counts = new Map()
const indexable = process.argv.includes('--indexable')
const foreignUiEnabled = (indexable && process.env.ENGLISH_UI_RELEASE === 'true')
  || (!indexable && process.env.ENGLISH_UI_PREVIEW === 'true')
const productionReview = indexable
  && process.env.REVIEW_API_ENABLED === 'true'
  && process.env.REVIEW_PRODUCTION_APPROVED === 'true'
  && process.env.NEXT_PUBLIC_API_BASE_URL === 'https://api.geupddong.com'
const secret = 'test-only-signing-secret-at-least-32-bytes'
let deleted = false
let mapName = '지역 지도 검증 화장실'
let mapTranslations
let mapLatitude = 36.85
let mapLongitude = 127.15
let mapFailure = null
const fixture = { id: 900001, name: '검증용 화장실', toiletType: '공중화장실', latitude: 36.85, longitude: 127.15,
  roadAddress: '충청남도 천안시 서북구 검증로 1', jibunAddress: '', openTime: '상시', openTimeDetail: '',
  region: { sidoName: '충청남도', sidoCode: '44', sigunguName: '천안시 서북구', sigunguCode: '44133', cityName: '천안시', districtName: '서북구' },
  maleToiletCount: 3, maleUrinalCount: 2, maleDisabledToiletCount: 0, maleDisabledUrinalCount: 0, maleChildToiletCount: 0, maleChildUrinalCount: 0,
  femaleToiletCount: 5, femaleDisabledToiletCount: 0, femaleChildToiletCount: 0,
  hasEmergencyBell: 'Y', emergencyBellLocation: '', hasCctv: 'N', hasDiaperTable: 'N', diaperTableLocation: '',
  translations: {
    en: { name: 'Verified restroom', roadAddress: '1 Test Road, Cheonan', jibunAddress: null },
    'zh-CN': { name: '验证用厕所', roadAddress: '韩国天安市测试路1号', jibunAddress: null },
  } }
const brokenDetails = new Map([
  [900011, ''],
  [900012, '<html>unavailable</html>'],
  [900013, '{}'],
  [900014, JSON.stringify({ ...fixture, id: 900014, name: '  ' })],
  [900015, JSON.stringify({ ...fixture, id: 900016 })],
])
let detailRecovered = false
const api = createServer((req,res) => {
  counts.set(req.url,(counts.get(req.url) || 0)+1)
  res.setHeader('Content-Type','application/json')
  if (req.url?.startsWith('/api/v1/toilets?')) {
    if (mapFailure === 'unavailable') { res.statusCode = 503; return res.end('{}') }
    if (mapFailure === 'malformed') return res.end('<html>Bad gateway</html>')
    if (mapFailure === 'truncated') return res.end(JSON.stringify({
      meta: { map_level: 8, display_type: 'MARKER', total_count: 1, result_count: 1 }, toilets: [],
    }))
    const marker = { id: fixture.id, name: mapName, latitude: mapLatitude, longitude: mapLongitude, translations: mapTranslations }
    return res.end(JSON.stringify({ meta: { map_level: 8, display_type: 'MARKER', total_count: 1, result_count: 1 }, toilets: [marker], clusters: [] }))
  }
  if (req.url === '/api/v1/toilets/sitemap/shards') return res.end('[0,1,90]')
  if (req.url === '/api/v1/toilets/sitemap/shards?locale=en') return res.end('[90]')
  if (req.url === '/api/v1/toilets/sitemap/shards?locale=zh-cn') return res.end('[90]')
  if (req.url?.startsWith('/api/v1/toilets/sitemap/shards?locale=')) return res.end('[]')
  if (req.url === '/api/v1/toilets/sitemap/ids?shard=0') return res.end('[1,10000]')
  if (req.url === '/api/v1/toilets/sitemap/ids?shard=1') return res.end('[10001,20000]')
  if (req.url === '/api/v1/toilets/sitemap/ids?shard=90') return res.end('[900001,900002]')
  if (req.url === '/api/v1/toilets/sitemap/ids?shard=2') return res.end('[]')
  if (req.url === '/api/v1/toilets/sitemap/ids?shard=3') return res.end('[30001,30001]')
  if (req.url?.startsWith('/api/v1/toilets/sitemap/entries?')) {
    const query = new URL(req.url, 'http://localhost').searchParams
    const shard = Number(query.get('shard')), locale = query.get('locale')
    if (shard === 3) return res.end('[{"id":30001,"name":"duplicate","latitude":36.85,"longitude":127.15},{"id":30001,"name":"duplicate","latitude":36.85,"longitude":127.15}]')
    if (shard === 4) { res.statusCode = 503; return res.end('{}') }
    const entry = (id,name,latitude=36.85,longitude=127.15) => ({id,name,latitude,longitude})
    if (locale === 'ko' && shard === 0) return res.end(JSON.stringify([entry(1,'원문 1'),entry(10000,'원문 10000')]))
    if (locale === 'ko' && shard === 1) return res.end(JSON.stringify([entry(10001,'원문 10001'),entry(20000,'원문 20000')]))
    if (locale === 'ko' && shard === 90) return res.end(JSON.stringify([entry(900001,'검증용 화장실'),entry(900002,'좌표 없는 화장실',null,null)]))
    if (locale === 'en' && shard === 90) return res.end(JSON.stringify([entry(900001,'Verified restroom')]))
    if (locale === 'zh-cn' && shard === 90) return res.end(JSON.stringify([entry(900001,'验证用厕所')]))
    return res.end('[]')
  }
  if (req.url === '/api/v1/toilets/900001' && !deleted) return res.end(JSON.stringify(fixture))
  if (req.url === '/api/v1/toilets/900002') return res.end(JSON.stringify({...fixture,id:900002,latitude:null,longitude:null,roadAddress:'',jibunAddress:'충청남도 천안시 서북구 검증동 1',region:null,translations:{}}))
  if (req.url === '/api/v1/toilets/900003') return res.end(JSON.stringify({...fixture,id:900003,name:'</script><script>alert("x")</script>'}))
  if (req.url === '/api/v1/toilets/900004') return res.end(JSON.stringify({...fixture,id:900004,name:'공학1호관'}))
  const detailId = Number(req.url?.match(/^\/api\/v1\/toilets\/(\d+)$/)?.[1])
  if (brokenDetails.has(detailId)) {
    return res.end(detailRecovered ? JSON.stringify({ ...fixture, id: detailId, name: '복구된 화장실' }) : brokenDetails.get(detailId))
  }
  res.statusCode = req.url === '/api/v1/toilets/900500' ? 503 : 404
  res.end('{}')
})
api.listen(0,'127.0.0.1')
await once(api,'listening')
const apiPort = api.address().port
const reservation = createServer().listen(0,'127.0.0.1')
await once(reservation,'listening')
const port = reservation.address().port
await new Promise(resolve=>reservation.close(resolve))
// Preview and indexable checks mutate their own fixtures. Never inherit the
// preceding check's filesystem data cache, even when its API port is reused.
const buildRoot = resolve('.next-smoke')
await mkdir(buildRoot, {recursive: true})
const buildDir = await mkdtemp('.next-smoke/run-')
const env = {...process.env, NEXT_DEPLOYMENT_ID:'isolated-release-smoke', CACHE_RUNTIME:'node', CACHE_REVALIDATION_SECRET:secret, NEXT_BUILD_DIR:buildDir, TOILET_API_ORIGIN:`http://127.0.0.1:${apiPort}`, SITE_INDEXABLE:String(indexable), NEXT_TELEMETRY_DISABLED:'1', NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY:'smoke-public-key'}
let server
let output = ''
const run = args => {
  const child = spawn(process.execPath,['node_modules/next/dist/bin/next',...args],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
  child.stdout.on('data',data=>{ output+=data; if(args[0]==='build') process.stdout.write(data) })
  child.stderr.on('data',data=>{output+=data})
  return child
}
try {
  const build = run(['build'])
  const [code] = await once(build,'exit')
  assert.equal(code,0,output)
  assert.equal(counts.size,0,'build must not crawl/prebuild toilet data')
  server = run(['start','-p',String(port),'-H','127.0.0.1'])
  const origin = `http://127.0.0.1:${port}`
  for(let attempt=0;attempt<100;attempt++) {
    try { if((await fetch(origin)).ok) break } catch { /* wait for local startup */ }
    if(attempt===99) throw new Error(output)
    await delay(100)
  }
  const first = await fetch(`${origin}/toilet/900001`)
  const home = await fetch(origin)
  assert.equal(home.status, 200)
  const homeHtml = await home.text()
  assert.ok(homeHtml.includes('<title>급똥 | 내 주변 화장실 찾기 · 전국 공중화장실 지도</title>'))
  for (const [key, phrase] of [['name="description"', '거리순으로 최대 3곳'], ['property="og:description"', '갑자기 화장실이 급할 때']]) {
    const values = [...homeHtml.matchAll(new RegExp('<meta ' + key + ' content="([^"]*)"', 'g'))]
    assert.equal(values.length, 1, key)
    assert.ok(values[0][1].includes(phrase) && [...values[0][1]].length <= 80, key)
  }
  assert.match(homeHtml, /<h1[^>]*>내 주변 화장실 찾기<\/h1>/, 'home heading remains in server HTML')
  assert.doesNotMatch(homeHtml, /<form[^>]*action="\/map"|<input[^>]*name="q"/,
    'Enter before hydration or with no candidate must never submit a map navigation')
  assert.match(homeHtml, /<header class="site-topbar">/)
  assert.match(homeHtml, /class="mobile-navigation site-mobile-nav"/)
  const homeNav = homeHtml.match(/<nav class="mobile-navigation site-mobile-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? ''
  assert.match(homeNav, /^<a\b(?=[^>]*href="\/")(?=[^>]*aria-current="page")[^>]*>.*?<span>홈<\/span><\/a>/)
  assert.equal((homeNav.match(/<a\b/g) ?? []).length, 5)
  const searchFields = homeHtml.match(/<input[^>]*id="region-site-search"[^>]*>/g) ?? []
  assert.equal(searchFields.length, 1)
  assert.match(searchFields[0], /role="combobox"/)
  assert.match(searchFields[0], /aria-expanded="false"/)
  for (const heading of ['가까운 화장실', '인기 화장실', '경험치 랭킹']) assert.ok(homeHtml.includes(heading))
  assert.match(homeHtml, /href="\/map"/)
  assert.match(homeHtml, /id="home-nearest"/)
  assert.doesNotMatch(homeHtml, /home-map\.svg/, 'nearby list does not request the old illustration')
  assert.match(homeHtml, /id="home-popular"/)
  assert.match(homeHtml, /id="home-ranking"/)
  assert.match(homeHtml, /id="home-announcements"/)
  assert.match(homeHtml, /공지사항/)
  assert.match(homeHtml, /전체 보기/)
  for (const [kind, rows] of Object.entries({ nearest: 3, popular: 5, ranking: 7 })) {
    const card = homeHtml.match(new RegExp('<section[^>]*id="home-' + kind + '"[^>]*>[\\s\\S]*?</section>'))?.[0] ?? ''
    assert.match(card, /aria-busy="true"/)
    const skeleton = card.match(/<ol[^>]*data-skeleton[^>]*>[\s\S]*?<\/ol>/)?.[0] ?? ''
    assert.match(skeleton, /aria-hidden="true"/)
    assert.equal((skeleton.match(/<li\b/g) ?? []).length, rows, kind)
    assert.doesNotMatch(skeleton, /<(a|button|input)\b|tabindex=/i)
  }
  assert.match(homeHtml, /<script type="application\/ld\+json">/)
  assert.ok((homeHtml.match(/<a [^>]*href="\/regions\/[^"]+"/g) ?? []).length >= 16)
  assert.doesNotMatch(homeHtml, /map-startup|dapi\.kakao\.com|oapi\.map\.naver\.com/)
  const { parse } = await import('parse5')
  const entryLocales = foreignUiEnabled ? SUPPORTED_LOCALES : ['ko']
  const policyRoutes = ['/policies/terms', '/policies/privacy', '/policies/location']
  const guideRoutes = [...policyRoutes, '/policies/all', '/growth/ranks', '/growth/levels']
  const entryUrl = (route, locale) => new URL(localizedPublicPath(route, locale), 'https://geupddong.com').href
  function checkEntry(response, document, route, locale) {
    const label = localizedPublicPath(route, locale)
    assert.equal(response.status, 200, label)
    assert.equal(response.redirected, false, label)
    assert.equal(/\b(?:noindex|none)\b/i.test(response.headers.get('x-robots-tag') ?? ''), !indexable, label)
    const canonicals = [], alternates = [], robots = []
    function inspect(node) {
      const attr = name => node.attrs?.find(item => item.name === name)?.value
      if (node.tagName === 'meta' && attr('name') === 'robots') robots.push(attr('content'))
      if (node.tagName === 'link' && attr('rel') === 'canonical') canonicals.push(new URL(attr('href')).href)
      if (node.tagName === 'link' && attr('rel') === 'alternate' && attr('hreflang')) {
        alternates.push([attr('hreflang'), new URL(attr('href')).href])
      }
      for (const child of node.childNodes ?? []) inspect(child)
    }
    inspect(parse(document))
    assert.deepEqual(robots, [indexable ? 'index, follow' : 'noindex, nofollow'], label)
    assert.deepEqual(canonicals, [entryUrl(route, locale)], label)
    if (indexable && foreignUiEnabled) {
      assert.deepEqual(alternates.sort(), SUPPORTED_LOCALES.map(lang => [lang, entryUrl(route, lang)]).sort(), label)
    }
    if (!foreignUiEnabled) assert.ok(alternates.every(([lang]) => lang === 'ko'), label)
  }
  for (const locale of entryLocales) {
    const localizedHome = locale === 'ko' ? home : await fetch(origin + localizedPublicPath('/', locale))
    checkEntry(localizedHome, locale === 'ko' ? homeHtml : await localizedHome.text(), '/', locale)
    await Promise.all(guideRoutes.map(async route => {
      const response = await fetch(origin + localizedPublicPath(route, locale), { redirect: 'manual', signal: AbortSignal.timeout(30_000) })
      checkEntry(response, await response.text(), route, locale)
    }))
    const path = localizedPublicPath('/map', locale)
    const map = await fetch(origin + path)
    const mapHtml = await map.text()
    checkEntry(map, mapHtml, '/map', locale)
    assert.equal(mapHtml.includes('https://dapi.kakao.com/v2/maps/sdk.js?'), locale === 'ko', path)
    assert.match(mapHtml, /class="app-shell has-mobile-navigation map-startup"/, 'first HTML contains the map frame before JavaScript')
    assert.match(mapHtml, /class="map-startup-status" role="status"/, 'SDK loading has a visible, accessible status')
    const firstTab = mapHtml.match(/<nav class="mobile-navigation map-startup-navigation"[^>]*>(<a\b[^>]*>[\s\S]*?<\/a>)/)?.[1] ?? ''
    assert.ok(firstTab.includes(`href="${localizedPublicPath('/', locale)}"`), path)
    assert.ok(firstTab.includes(`<span>${message(locale, 'nav.home')}</span>`), path)
    assert.doesNotMatch(firstTab, /aria-current/)
    assert.doesNotMatch(mapHtml, /home-initial-content/)
    const script = mapHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
    assert.ok(script, `${path} includes structured data in the initial HTML`)
    const graph = JSON.parse(script[1])['@graph']
    const webPage = graph.find(node => node['@type'] === 'WebPage')
    const application = graph.find(node => node['@type'] === 'WebApplication')
    const breadcrumbs = graph.find(node => node['@type'] === 'BreadcrumbList')
    assert.ok(webPage && application && breadcrumbs, path)
    for (const node of [webPage, application]) {
      assert.equal(node.url, entryUrl('/map', locale), path)
      assert.equal(node.inLanguage, locale, path)
    }
    assert.ok(mapHtml.includes(`<title>${webPage.name}</title>`), path)
    assert.ok(webPage.name.endsWith(locale === 'ko' ? ' | 급똥' : ' | Geupddong'), path)
    assert.deepEqual(breadcrumbs.itemListElement.map(item => item.item), [entryUrl('/', locale), entryUrl('/map', locale)], path)
    if (locale === 'ko') assert.match(mapHtml, /지도 이용 안내/)
    const search = await fetch(origin + path + '?q=Seoul+Station')
    checkEntry(search, await search.text(), '/map', locale)
  }
  const reviewPreview = await fetch(`${origin}/review-preview`)
  assert.equal(reviewPreview.status, indexable ? 404 : 200, 'review design preview must not be published on production')
  const reviewPreviewHtml = await reviewPreview.text()
  if (!indexable) assert.match(reviewPreviewHtml, /디자인 체험용/)
  else assert.doesNotMatch(reviewPreviewHtml, /프리뷰 시나리오 설정/)
  const html = await first.text()
  assert.equal(html.includes('https://dapi.kakao.com/v2/maps/sdk.js?'), false, 'detail pages never preload the map SDK')
  const version = await fetch(`${origin}/version.json`)
  assert.equal((await version.json()).version, 'isolated-release-smoke')
  assert.match(version.headers.get('cache-control'), /no-store/)
  assert.match(html, /data-dpl-id="isolated-release-smoke"/)
  assert.equal(html.includes('review-card-title-row'), !indexable || productionReview,
    'review layout in first HTML must match the preview or approved production build gate')
  assert.match(html, /\.css\?dpl=isolated-release-smoke/)
  assert.equal(first.status,200)
  assert.match(html,/<h1[^>]*>검증용 화장실<\/h1>/)
  assert.match(html, /<a (?=[^>]*class="close-button")[^>]*href="\/map"/, 'the initial detail card returns to the map without JS')
  assert.match(html,/충청남도 천안시 서북구 검증로 1/)
  assert.match(html,/충청남도 천안시 서북구/)
  assert.match(html,/화장실 수/)
  if (!foreignUiEnabled) assert.doesNotMatch(html.split('</head>')[0],/hreflang="en"/i)
  const assertMetadata = (document, name) => {
    const title = `${name} 위치·편의시설 | 충청남도 천안시 서북구 검증로 1 | 급똥`
    const description = `${name} · 충청남도 천안시 서북구 검증로 1 · 비상벨 설치 · 남성 대변기 3대 · 여성 대변기 5대`
    assert.ok(document.includes(`<title>${title}</title>`))
    for (const [attribute,key,value] of [
      ['name','description',description], ['property','og:title',title],
      ['property','og:description',description], ['name','twitter:title',title],
      ['name','twitter:description',description],
    ]) assert.ok(document.includes(`<meta ${attribute}="${key}" content="${value}"`), key)
  }
  assertMetadata(html, '검증용 화장실')
  const building = await (await fetch(`${origin}/toilet/900004`)).text()
  assertMetadata(building, '공학1호관 화장실')
  assert.match(building, /<h1[^>]*>공학1호관<\/h1>/)
  assert.ok(html.includes(`href="${encodeURI('https://geupddong.com/regions/충청남도-44/천안시-서북구-44133/toilet/900001-검증용-화장실')}"`))
  if(indexable) assert.equal(first.headers.get('x-robots-tag'),null)
  else assert.match(first.headers.get('x-robots-tag'),/noindex/)
  const ld=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])
  assert.equal(ld['@type'],'Place')
  assert.equal(ld.address.addressLocality,'천안시 서북구')
  assert.equal(ld.geo.latitude,36.85)
  const robots=await (await fetch(`${origin}/robots.txt`)).text()
  if(indexable) {
    assert.match(robots,/Allow: \/\n/)
    assert.match(robots,/Sitemap: https:\/\/geupddong.com\/sitemap.xml/)
    assert.doesNotMatch(robots,/Disallow: \/toilet/)
    assert.match(html,/<meta name="robots" content="index, follow"/)
    await checkPublicSearchPages(origin)
  } else {
    assert.match(robots,/Disallow: \//)
    assert.doesNotMatch(robots,/Sitemap:/)
  }
  const index=await fetch(`${origin}/sitemap.xml`)
  assert.equal(index.status,200)
  assert.match(index.headers.get('content-type'),/application\/xml/)
  assert.match(await index.text(),/https:\/\/geupddong.com\/sitemap-toilets-90.xml/)
  const indexXml = await (await fetch(`${origin}/sitemap.xml`)).text()
  assert.match(indexXml, /<loc>https:\/\/geupddong\.com\/pages-sitemap\.xml<\/loc>/)
  const pagesXml = await (await fetch(`${origin}/pages-sitemap.xml`)).text()
  const fixedUrls = [...pagesXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
    .filter(url => !/\/regions(?:\/|$)/.test(url))
  const expectedFixedUrls = indexable
    ? entryLocales.flatMap(locale => ['/', '/map', ...guideRoutes].map(route => entryUrl(route, locale)))
    : ['/', ...policyRoutes].map(route => entryUrl(route, 'ko'))
  assert.deepEqual(fixedUrls.sort(), expectedFixedUrls.sort(), 'each public fixed page appears exactly once')
  if (foreignUiEnabled) assert.match(indexXml,/https:\/\/geupddong.com\/sitemap-toilets-90-en.xml/)
  else assert.doesNotMatch(indexXml,/sitemap-toilets-90-en.xml/)
  for(const [shard,ids] of [[0,[1,10000]],[1,[10001,20000]],[90,[900001,900002]]]) {
    const response=await fetch(`${origin}/sitemap-toilets-${shard}.xml`)
    assert.equal(response.status,200)
    const xml=await response.text()
    for(const id of ids) {
      const url = id === 900002 ? `https://geupddong.com/toilet/${id}` : `https://geupddong.com/regions/`
      assert.ok(xml.includes(`<loc>${url}`), `sitemap includes the canonical location for ${id}`)
      if (id !== 900002) assert.match(decodeURI(xml), new RegExp(`/toilet/${id}-[\\p{L}\\p{N}-]+</loc>`, 'u'))
    }
    assert.doesNotMatch(xml,/lastmod/)
  }
  await (await fetch(`${origin}/sitemaps/0.xml`)).text()
  assert.equal(counts.get('/api/v1/toilets/sitemap/entries?shard=0&locale=ko'),1,'catalog data cache reused')
  const englishSitemapResponse=await fetch(`${origin}/sitemap-toilets-90-en.xml`)
  const englishPath=localizedPublicPath(regionToiletPath(fixture,'en'),'en')
  const chineseSitemapResponse=await fetch(`${origin}/sitemap-toilets-90-zh-cn.xml`)
  const chinesePath=localizedPublicPath(regionToiletPath(fixture,'zh-CN'),'zh-CN')
  if (foreignUiEnabled) {
    assert.equal(englishSitemapResponse.status,200)
    const englishSitemap=await englishSitemapResponse.text()
    assert.ok(englishSitemap.includes(`<loc>${encodeURI(`https://geupddong.com${englishPath}`)}</loc>`))
    assert.doesNotMatch(englishSitemap,/900002/,'untranslated detail stays out of the foreign sitemap')
    assert.equal(chineseSitemapResponse.status,200)
    assert.ok((await chineseSitemapResponse.text()).includes(`<loc>${encodeURI(`https://geupddong.com${chinesePath}`)}</loc>`))
  } else {
    assert.equal(englishSitemapResponse.status,404)
    assert.equal(chineseSitemapResponse.status,404)
    assert.equal((await fetch(`${origin}/en/toilet/900001`)).status,404)
  }
  assert.equal((await fetch(`${origin}/sitemap-toilets-90-zh-tw.xml`)).status,404)
  assert.equal((await fetch(`${origin}/sitemap-toilets-90-zh-hk.xml`)).status,404)
  for(const file of ['2.xml','01.xml','bad.xml','-1.xml','900719925475.xml','0-xx.xml'])
    assert.equal((await fetch(`${origin}/sitemaps/${file}`)).status,404)
  for(const file of ['3.xml','4.xml']) {
    const failed=await fetch(`${origin}/sitemaps/${file}`)
    assert.equal(failed.status,503,'bad/upstream unavailable must not publish an empty successful sitemap')
    assert.equal(failed.headers.get('cache-control'),'no-store')
  }
  if(indexable && foreignUiEnabled) {
    const localized=await fetch(`${origin}${encodeURI(englishPath)}`)
    const localizedHtml=await localized.text()
    assert.equal(localized.status,200,output)
    assert.match(localizedHtml,/<meta name="robots" content="index, follow"/)
    assert.match(localizedHtml.split('</head>')[0],/hreflang="en"/i)
    assert.doesNotMatch(localizedHtml.split('</head>')[0],/hreflang="ja"/i)
    const alias=await (await fetch(`${origin}/en/toilet/900001`)).text()
    assert.match(alias,/<meta name="robots" content="noindex, follow"/)
    const untranslated=await (await fetch(`${origin}/en/toilet/900002`)).text()
    assert.match(untranslated,/<meta name="robots" content="noindex, follow"/)
    assert.match(untranslated,/<link rel="canonical" href="https:\/\/geupddong.com\/toilet\/900002"/)
  }
  for(let i=0;i<3;i++) {
    const cached = await fetch(`${origin}/toilet/900001`)
    await cached.text()
    assert.equal(cached.status,200)
    assert.notEqual(cached.headers.get('x-nextjs-cache'),'HIT', 'Deployment-bound full detail HTML must not be cached')
  }
  assert.equal(counts.get('/api/v1/toilets/900001'),1,'metadata and recomposed documents must reuse the explicitly cached public data')
  const invalidate = async(valid=true) => {
    const body=JSON.stringify({toiletIds:[900001]})
    const timestamp=String(Math.floor(Date.now()/1000))
    return fetch(`${origin}${REVALIDATION_PATH}`,{method:'POST',headers:{'content-type':'application/json','x-cache-timestamp':timestamp,'x-cache-signature':valid?signatureFor(secret,timestamp,body):'0'.repeat(64)},body})
  }
  const invalidateRegion = async() => {
    const body=JSON.stringify({contractVersion:2,events:[{toiletId:900001,revision:1,action:'UPSERT',catalogChanged:false}]})
    const timestamp=String(Math.floor(Date.now()/1000))
    return fetch(`${origin}${REVALIDATION_PATH}`,{method:'POST',headers:{'content-type':'application/json','x-cache-timestamp':timestamp,'x-cache-signature':signatureFor(secret,timestamp,body)},body})
  }
  const invalidateScopedRegion = async(regionBounds, regionScopeComplete=true) => {
    const body=JSON.stringify({contractVersion:3,events:[{toiletId:900001,revision:2,action:'UPSERT',catalogChanged:false,
      regionScopeComplete,regionBounds}]})
    const timestamp=String(Math.floor(Date.now()/1000))
    return fetch(`${origin}${REVALIDATION_PATH}`,{method:'POST',headers:{'content-type':'application/json','x-cache-timestamp':timestamp,'x-cache-signature':signatureFor(secret,timestamp,body)},body})
  }
  fixture.name='변경된 화장실'
  fixture.openTime='09:00~18:00'
  fixture.region={sidoName:'세종특별자치시',sidoCode:'36',sigunguName:null}
  assert.equal((await invalidate(false)).status,401)
  assert.match(await (await fetch(`${origin}/toilet/900001`)).text(),/<h1[^>]*>검증용 화장실<\/h1>/)
  assert.equal(counts.get('/api/v1/toilets/900001'),1,'forged request must not evict cache')
  assert.equal((await invalidate()).status,200)
  const changed=await (await fetch(`${origin}/toilet/900001`)).text()
  assert.match(changed,/<h1[^>]*>변경된 화장실<\/h1>/)
  assert.match(changed,/세종특별자치시/)
  assert.match(changed,/09:00~18:00/)
  assert.equal(JSON.parse(changed.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]).address.addressRegion,'세종특별자치시')
  assert.equal(counts.get('/api/v1/toilets/900001'),2)
  fixture.region=null
  assert.equal((await invalidate()).status,200)
  assert.doesNotMatch(await (await fetch(`${origin}/toilet/900001`)).text(),/세종특별자치시/)
  deleted=true
  assert.equal((await invalidate()).status,200)
  assert.equal((await fetch(`${origin}/toilet/900001`)).status,404)
  deleted=false
  assert.equal((await invalidate()).status,200)
  assert.equal((await fetch(`${origin}/toilet/900001`)).status,200,'invalidate must also evict a cached 404')
  const noCoords = await fetch(`${origin}/toilet/900002`)
  assert.equal(noCoords.status,200)
  const noCoordsHtml=await noCoords.text()
  assert.match(noCoordsHtml,/충청남도 천안시 서북구 검증동 1/)
  assert.equal('geo' in JSON.parse(noCoordsHtml.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]),false)
  const districtPath=regionToiletPath(fixture).split('/toilet/')[0]
  const districtUrl=`${origin}${encodeURI(districtPath)}`
  const districtFirst=await fetch(districtUrl)
  assert.equal(districtFirst.status,200)
  assert.match(await districtFirst.text(),/지역 지도 검증 화장실/)
  mapName='갱신된 지역 지도 화장실'
  assert.match(await (await fetch(districtUrl)).text(),/지역 지도 검증 화장실/,'district data remains cached until invalidation')
  assert.equal((await invalidateRegion()).status,200)
  const districtChanged=await fetch(districtUrl)
  assert.equal(districtChanged.status,200)
  assert.match(await districtChanged.text(),/갱신된 지역 지도 화장실/)
  // A cold district for each failure keeps a previous valid data cache from
  // hiding it. The recovered marker must actually fall inside that district.
  mapName = '복구 검증 화장실'
  mapTranslations = { en: { name: 'Recovered facility', roadAddress: 'Test road' }, ja: { name: '復旧テスト' } }
  for (const [failure, code, lat, lng] of [
    ['unavailable', '11110', 37.57, 126.98],
    ['truncated', '11440', 37.55, 126.92],
    ['malformed', '11560', 37.52, 126.93],
  ]) {
    mapLatitude = lat
    mapLongitude = lng
    const paths = SUPPORTED_LOCALES.map(locale => localizedPublicPath(localizedRegionPath(locale, '11', code), locale))
    const markerUrl = `${origin}/api/public/region-markers/${code}?locale=ko`
    mapFailure = failure
    for (const path of paths) {
      const shell = await fetch(origin + path)
      assert.equal(shell.status, 200, `${failure}: ${path} keeps the map shell`)
      assert.match(shell.headers.get('cache-control'), /no-store/, path)
      assert.doesNotMatch(await shell.text(), /class="region-facility-directory"/, path)
    }
    const failed = await fetch(markerUrl)
    assert.equal(failed.status, 503, failure)
    assert.match(failed.headers.get('cache-control'), /no-store/)
    await failed.text()

    // Retry the identical documents before any marker refresh or invalidation.
    mapFailure = null
    const row = { id: fixture.id, name: mapName, latitude: lat, longitude: lng, translations: mapTranslations }
    for (const [index, path] of paths.entries()) {
      const recovered = await fetch(origin + path)
      assert.equal(recovered.status, 200, path)
      const locale = SUPPORTED_LOCALES[index]
      const { canonical, eligible } = facilitySeoSignals(row, locale, true)
      const links = []
      function inspect(node, inDirectory = false) {
        const attr = key => node.attrs?.find(item => item.name === key)?.value
        const inside = inDirectory || (node.tagName === 'details' && attr('class') === 'region-facility-directory')
        if (inside && node.tagName === 'a') links.push([attr('href'), attr('hreflang')])
        for (const child of node.childNodes ?? []) inspect(child, inside)
      }
      inspect(parse(await recovered.text()))
      assert.deepEqual(links, [[canonical, eligible ? undefined : 'ko']], `${failure}: ${path} must restore the canonical link`)
    }
    const recovered = await fetch(markerUrl)
    assert.equal(recovered.status, 200)
    assert.deepEqual((await recovered.json()).toilets.map(row => [row.id, row.detailLocale]), [[fixture.id, 'ko']])
    for (const locale of ['en', 'ja']) {
      const markers = await fetch(markerUrl.replace('locale=ko', 'locale=' + locale))
      assert.equal(markers.status, 200)
      const [item] = (await markers.json()).toilets
      assert.equal(item.name, mapTranslations[locale].name)
      assert.equal(item.detailLocale, locale === 'en' ? 'en' : 'ko')
    }
  }
  mapTranslations = undefined
  const oldSeoulUrl=`${origin}${encodeURI('/regions/서울특별시-11/종로구-11110')}`
  const newSeoulUrl=`${origin}${encodeURI('/regions/서울특별시-11/중구-11140')}`
  const oldSeoulEnUrl=`${origin}${localizedPublicPath(localizedRegionPath('en','11','11110'),'en')}`
  const newSeoulEnUrl=`${origin}${localizedPublicPath(localizedRegionPath('en','11','11140'),'en')}`
  mapLatitude=37.57; mapLongitude=126.98; mapName='종로구 이전 지도 화장실'
  assert.equal((await invalidateScopedRegion({west:126.98,south:37.57,east:126.98,north:37.57})).status,200)
  assert.match(await (await fetch(oldSeoulUrl)).text(),/종로구 이전 지도 화장실/)
  assert.doesNotMatch(await (await fetch(newSeoulUrl)).text(),/종로구 이전 지도 화장실/)
  assert.match(await (await fetch(oldSeoulEnUrl)).text(),/종로구 이전 지도 화장실/)
  assert.doesNotMatch(await (await fetch(newSeoulEnUrl)).text(),/종로구 이전 지도 화장실/)
  mapLatitude=37.5622338; mapLongitude=127.0245747; mapName='중구 이동 지도 화장실'
  assert.equal((await invalidateScopedRegion({west:126.98,south:37.5622338,east:127.0245747,north:37.57})).status,200)
  assert.doesNotMatch(await (await fetch(oldSeoulUrl)).text(),/종로구 이전 지도 화장실/)
  assert.match(await (await fetch(newSeoulUrl)).text(),/중구 이동 지도 화장실/)
  assert.doesNotMatch(await (await fetch(oldSeoulEnUrl)).text(),/종로구 이전 지도 화장실/)
  assert.match(await (await fetch(newSeoulEnUrl)).text(),/중구 이동 지도 화장실/)
  const mapRequestsBeforeUnchangedDistrict=[...counts].filter(([path])=>path.startsWith('/api/v1/toilets?')).reduce((sum,[,count])=>sum+count,0)
  assert.equal((await fetch(districtUrl)).status,200)
  const mapRequestsAfterUnchangedDistrict=[...counts].filter(([path])=>path.startsWith('/api/v1/toilets?')).reduce((sum,[,count])=>sum+count,0)
  assert.equal(mapRequestsAfterUnchangedDistrict,mapRequestsBeforeUnchangedDistrict,'unaffected district remains cached after scoped move')
  assert.equal((await invalidateScopedRegion(null,false)).status,200)
  assert.equal((await fetch(districtUrl)).status,200)
  const mapRequestsAfterLegacyFallback=[...counts].filter(([path])=>path.startsWith('/api/v1/toilets?')).reduce((sum,[,count])=>sum+count,0)
  assert.ok(mapRequestsAfterLegacyFallback>mapRequestsAfterUnchangedDistrict,'incomplete v3 scope conservatively refreshes all districts')
  const maliciousHtml=await (await fetch(`${origin}/toilet/900003`)).text()
  const maliciousLd=maliciousHtml.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]
  assert.equal(JSON.parse(maliciousLd).name,'</script><script>alert("x")</script>')
  assert.doesNotMatch(maliciousLd,/</)
  for(const id of ['bad','0','01','900404']) {
    const missing = await fetch(`${origin}/toilet/${id}`)
    assert.equal(missing.status,404,`real HTTP 404: ${id}`)
    assert.match(await missing.text(),/화장실 정보를 찾을 수 없습니다/)
  }
  assert.equal(counts.has('/api/v1/toilets/bad'),false)
  const unavailable = await fetch(`${origin}/toilet/900500`)
  assert.equal(unavailable.status,500,'upstream outage is not a missing toilet')
  await unavailable.text()
  for (const id of brokenDetails.keys()) {
    const failed = await fetch(`${origin}/toilet/${id}`)
    assert.equal(failed.status, 500, 'a malformed upstream 200 must fail closed')
    assert.match(await failed.text(), /<meta name="robots" content="noindex/)
  }
  detailRecovered = true
  for (const id of brokenDetails.keys()) {
    const key = `/api/v1/toilets/${id}`
    const before = counts.get(key)
    const canonical = regionToiletPath({ ...fixture, id, name: '복구된 화장실' })
    for (const path of [`/toilet/${id}`, canonical]) {
      const recovered = await fetch(origin + path, { redirect: 'manual' })
      assert.equal(recovered.status, 200, 'the first request after origin recovery must succeed without invalidation')
      assert.match(await recovered.text(), /<h1[^>]*>복구된 화장실<\/h1>/)
    }
    assert.equal(counts.get(key), before + 1, 'only validated public data should be reused')
  }
  console.log(JSON.stringify({result:'PASS',ssr:true,canonical:true,indexable,sitemapShards:3,sitemapDataCacheHit:true,sitemapFailure503:true,jsonLdEscaping:true,cacheHits:3,initialUpstreamRequests:1,signedInvalidation:true,forgedRequestRejected:true,regionRemoved:true,deletionAndRestoration:true,real404Cases:4,missingCoordinates:true,upstreamFailureStatus:500},null,2))
} finally {
  if(server && server.exitCode===null) { server.kill(); await once(server,'exit') }
  api.closeAllConnections()
  await new Promise(resolve=>api.close(resolve))
  assert.ok(resolve(buildDir).startsWith(buildRoot + sep), 'cleanup stays in the smoke test workspace')
  await rm(buildDir, {recursive: true, force: true})
}
