import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test, {after} from 'node:test'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {parseFragment} from 'parse5'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'

const stubs = new Map([
  ['server-only', 'export {}'],
  ['next/server', 'export async function connection() {}'],
  ['next/cache', `export const writes = []
    export const unstable_cache = (read, keys, options) => async () => {
      const value = await read()
      writes.push({keys, options, value})
      return value
    }`],
  ['@opennextjs/cloudflare', 'export const env = {}; export function getCloudflareContext() { return {env} }'],
])
const hooks=registerHooks({
  resolve(specifier,context,next){
    if(stubs.has(specifier))return {url:'data:text/javascript,'+encodeURIComponent(stubs.get(specifier)),shortCircuit:true}
    if(specifier==='next/link')return next('next/link.js',context)
    try{return next(specifier,context)}catch(error){
      if(error.code==='ERR_MODULE_NOT_FOUND'&&specifier.startsWith('.')){
        for(const extension of ['.ts','.tsx'])try{return next(specifier+extension,context)}catch{}
      }
      throw error
    }
  },
  load(url,context,next){
    if(url.endsWith('.tsx'))return {format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),
      {compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText,shortCircuit:true}
    return next(url,context)
  },
})
const {detailPresentation}=await import('../src/lib/detailPresentation.ts')
const {localizeToiletDetail, fallbackToiletDisplayLanguages}=await import('../src/i18n/toiletTranslations.ts')
const {createDetailFragment}=await import('../src/server/detailFragment.ts')
const {DETAIL_FRAGMENT_TEMPLATE}=await import('../src/server/detailFragmentVersion.ts')
const {getToiletPage}=await import('../src/server/toiletPage.ts')
const {env}=await import('@opennextjs/cloudflare')
const {writes: nextWrites}=await import('next/cache')
const {renderDetailFragment}=await import('../src/server/detailFragmentTemplate.ts')
const {ToiletDetailBody}=await import('../src/components/ToiletDetailBody.tsx')
const {LocaleContext}=await import('../src/i18n/context.ts')
const {SUPPORTED_LOCALES}=await import('../src/i18n/locale.ts')
after(() => hooks.deregister())

function detail(overrides={}){
  return {id:7,name:'시험 화장실',toiletType:'개방화장실',roadAddress:'서울특별시 종로구 사직로 161',jibunAddress:'세종로',latitude:37.5796,longitude:126.977,
    maleToiletCount:2,maleUrinalCount:1,maleDisabledToiletCount:0,maleDisabledUrinalCount:0,maleChildToiletCount:0,maleChildUrinalCount:0,
    femaleToiletCount:3,femaleDisabledToiletCount:1,femaleChildToiletCount:0,agencyName:'기관',phoneNumber:'0212345678',openTime:'24시간',openTimeDetail:'',
    installationDate:'202609',hasEmergencyBell:'Y',emergencyBellLocation:'입구',hasCctv:'N',hasDiaperTable:'Y',diaperTableLocation:'여자화장실',
    dataBaseDate:'2026-09-27',dataSource:'PUBLIC_DATA',translations:{en:{name:'Test restroom',roadAddress:'161 Sajik-ro, Jongno-gu, Seoul'}},...overrides}
}
const textOf=node=>node.nodeName==='#text'?node.value:(node.childNodes??[]).map(textOf).join('')
const elements=(node,tag)=>[...(node.tagName===tag?[node]:[]),...(node.childNodes??[]).flatMap(child=>elements(child,tag))]
const attr=(node,name)=>node.attrs.find(a=>a.name===name)?.value

test('HTML and fingerprint preserve the previous public presentation in all languages', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const model = detailPresentation(detail(), locale)
    const expected = createHash('sha256').update(JSON.stringify({template: DETAIL_FRAGMENT_TEMPLATE, model})).digest('hex')
    const fragment = createDetailFragment(model)
    assert.deepEqual(fragment, {html: renderDetailFragment(model), fingerprint: expected})
    assert.deepEqual(createDetailFragment(detailPresentation(detail({
      email: 'private', profileName: 'USER', distance: 11, reviewCount: 99,
    }), locale)), fragment)
    assert.doesNotMatch(fragment.html, /private|USER|NEXT_DEPLOYMENT_ID|_next\/static/)
  }
})

function pageFixture(t, origin) {
  nextWrites.length = 0
  const settings = {SHARED_TOILET_CACHE_ENABLED: 'true', NEXT_PUBLIC_REVIEW_API_ENABLED: 'false', CACHE_RUNTIME: 'workers'}
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name]
    process.env[name] = value
    t.after(() => {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    })
  }
  t.after(() => { delete env.PUBLIC_TOILET_DATA_CACHE_R2 })
  const reads = [], writes = []
  let record
  env.PUBLIC_TOILET_DATA_CACHE_R2 = {
    async get(key) {
      reads.push(key)
      return record ? {etag: 'test', json: async () => structuredClone(record)} : null
    },
    async put(key, value) {
      writes.push(key)
      record = JSON.parse(value)
      return {etag: 'test'}
    },
  }
  const fetch = t.mock.method(globalThis, 'fetch', origin)
  return {reads, writes, fetch, get record() { return record }}
}

test('detail requests read only the public source and immediately reflect changes and tombstones', async t => {
  const fixture = pageFixture(t, async () => Response.json(detail()))
  const key = 'public-toilets/v1/toilets/7.json'
  assert.equal(await getToiletPage('0', 'ko'), null)
  const initial = await getToiletPage('7', 'ko')
  assert.match(initial.fragment.html, /사직로 161/)
  const english = await getToiletPage('7', 'en')
  assert.match(english.fragment.html, /161 Sajik-ro/)
  fixture.record.data.roadAddress = '변경된 주소'
  const changed = await getToiletPage('7', 'ko')
  assert.match(changed.fragment.html, /변경된 주소/)
  assert.notEqual(initial.fragment.fingerprint, changed.fragment.fingerprint)
  fixture.record.state = 'deleted'
  delete fixture.record.data
  assert.equal(await getToiletPage('7', 'ko'), null)
  assert.equal(await getToiletPage('7', 'en'), null)
  assert.deepEqual(fixture.reads, Array(5).fill(key))
  assert.deepEqual(fixture.writes, [key])
  assert.equal(fixture.fetch.mock.callCount(), 1)
})

test('origin failure is not retried as a shared-cache failure, even if R2 is unavailable', async t => {
  const fixture = pageFixture(t, async () => new Response(null, {status: 503}))
  await assert.rejects(getToiletPage('7', 'ko'), /503/)
  assert.equal(fixture.fetch.mock.callCount(), 1)
  env.PUBLIC_TOILET_DATA_CACHE_R2.get = async () => { throw Error('R2 unavailable') }
  await assert.rejects(getToiletPage('8', 'ko'), /503/)
  assert.equal(fixture.fetch.mock.callCount(), 2)
  assert.deepEqual(fixture.writes, [])
})

test('a missing R2 binding falls back to the tagged public source once', async t => {
  const fixture = pageFixture(t, async () => Response.json(detail({privateNote:'not public'})))
  t.mock.method(console, 'error', () => {})
  delete env.PUBLIC_TOILET_DATA_CACHE_R2
  const result = await getToiletPage('7', 'ko')
  assert.match(result.fragment.html, /사직로 161/)
  assert.equal(fixture.fetch.mock.callCount(), 1)
  assert.equal(fixture.fetch.mock.calls[0].arguments[1].cache, 'no-store')
  assert.equal(nextWrites.length, 1)
  assert.deepEqual(nextWrites[0].options, {revalidate: 2_592_000, tags: ['toilet:7']})
  assert.equal(nextWrites[0].value.privateNote, undefined)
  assert.equal(result.detail.privateNote, undefined)
})

test('a malformed origin cannot enter R2 or the tagged fallback, and the next read recovers', async t => {
  let value = detail({name:'   '})
  const fixture = pageFixture(t, async () => Response.json(value))
  await assert.rejects(getToiletPage('7', 'ko'), /Invalid toilet detail/)
  assert.equal(fixture.fetch.mock.callCount(), 1)
  assert.deepEqual(fixture.writes, [])
  const bucket = env.PUBLIC_TOILET_DATA_CACHE_R2
  const get = bucket.get
  bucket.get = async () => { throw Error('R2 unavailable') }
  await assert.rejects(getToiletPage('7', 'ko'), /Invalid toilet detail/)
  assert.equal(fixture.fetch.mock.callCount(), 2)
  assert.deepEqual(nextWrites, [])
  value = detail({name:'이전 자료'})
  assert.equal((await getToiletPage('7', 'ko')).detail.name, '이전 자료')
  assert.equal(nextWrites.length, 1)
  bucket.get = get
  value = detail({name:'최신 자료'})
  assert.equal((await getToiletPage('7', 'ko')).detail.name, '최신 자료')
  assert.equal(fixture.record.data.name, '최신 자료')
  assert.equal(nextWrites.length, 1, 'R2 refill does not go through the Next fallback')
  for (const call of fixture.fetch.mock.calls) {
    assert.equal(call.arguments[1].cache, 'no-store')
    assert.equal(call.arguments[1].next, undefined)
  }
})

test('the long-lived Next fallback never stores a 404', async t => {
  let missing = true
  const fixture = pageFixture(t, async () => missing ? new Response(null, {status:404}) : Response.json(detail()))
  process.env.SHARED_TOILET_CACHE_ENABLED = 'false'
  assert.equal(await getToiletPage('7', 'ko'), null)
  assert.deepEqual(nextWrites, [])
  missing = false
  assert.equal((await getToiletPage('7', 'ko')).detail.id, 7)
  assert.equal(nextWrites.length, 1)
  assert.deepEqual(fixture.writes, [])
})

test('fresh HTML matches the interactive public component in all six languages',()=>{
  for(const locale of SUPPORTED_LOCALES){
    const value=detail()
    const {html}=createDetailFragment(detailPresentation(value,locale))
    const live=renderToStaticMarkup(React.createElement(LocaleContext.Provider,{value:locale},React.createElement(ToiletDetailBody,{toilet:value})))
    const a=parseFragment(html),b=parseFragment(live)
    assert.equal(textOf(a),textOf(b),locale)
    assert.deepEqual(elements(a,'a').map(n=>decodeURI(attr(n,'href'))),elements(b,'a').map(n=>decodeURI(attr(n,'href'))),locale)
    for(const tag of ['h2','h3','dt','dd','button','details'])assert.equal(elements(a,tag).length,elements(b,tag).length,locale+':'+tag)
  }
})

test('server and already localized client agree on a lot-only translation',()=>{
  const source=detail({translations:{
    'zh-HK':{name:'測試',roadAddress:null,jibunAddress:'  地段十二  '},
    'zh-CN':{name:'测试',roadAddress:'简体路',jibunAddress:null},
    en:{name:'Test',roadAddress:'Fallback Rd',jibunAddress:null},
  }})
  const model=detailPresentation(source,'zh-HK')
  const client=localizeToiletDetail(source,'zh-HK')
  assert.equal(model.address.value,'地段十二')
  assert.equal(client.roadAddress,'简体路')
  assert.deepEqual(fallbackToiletDisplayLanguages(client,'zh-HK'),[])
  const {html}=createDetailFragment(model)
  const live=renderToStaticMarkup(React.createElement(LocaleContext.Provider,{value:'zh-HK'},React.createElement(ToiletDetailBody,{toilet:client})))
  assert.equal(textOf(parseFragment(html)),textOf(parseFragment(live)))
  assert.match(live,/地段十二/)
  assert.doesNotMatch(live,/简体路|Fallback Rd/)
})

test('untrusted facility text cannot introduce tags, scripts or executable attributes',()=>{
  const attack='"><img src=x onerror=alert(1)><script>alert(1)</script>'
  const {html}=createDetailFragment(detailPresentation(detail({roadAddress:attack,agencyName:attack,phoneNumber:attack,emergencyBellLocation:attack}),'ko'))
  const tree=parseFragment(html)
  assert.equal(elements(tree,'script').length,0);assert.equal(elements(tree,'img').length,0)
  assert.ok(textOf(tree).includes(attack));assert.doesNotMatch(html,/<script|<img/)
  const attributes=node=>[...(node.attrs??[]),...(node.childNodes??[]).flatMap(attributes)]
  assert.ok(attributes(tree).every(attribute=>!attribute.name.startsWith('on')))
})
