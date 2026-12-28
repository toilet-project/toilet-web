import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { getDisplayAddress } from '../src/lib/address.ts'
import { placeSearchProvider } from '../src/lib/placeSearchProvider.ts'

// Exercise the same lazy SDK boundary as the app without sending queries to an external service.
function load(name, modules) {
  const source = readFileSync(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8')
  const { outputText } = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('require', 'exports', outputText)(id => modules[id], exports)
  return exports
}
const kakao = load('kakaoMap', { './address': { getDisplayAddress } })
const { searchPlaces } = load('placeSearch', {
  './kakaoMap': kakao, './placeSearchProvider': { placeSearchProvider },
  '../api/placeSearch': { searchCloudflarePlaces: async () => [] },
})

function mockSearch(t, addressSearch) {
  const calls = []
  const services = {
    Status: { OK: 'OK', ZERO_RESULT: 'ZERO_RESULT' },
    Geocoder: class { addressSearch(query, cb) { calls.push(['address', query]); addressSearch(query, cb) } },
    Places: class { keywordSearch(query, cb) { calls.push(['place', query]); cb([], 'ZERO_RESULT') } },
  }
  const previous = globalThis.window
  globalThis.window = { kakao: { maps: { Map: class {}, services } } }
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous })
  return calls
}

test('manual Korean search accepts joined and spaced road numbers and retains address coordinates', async t => {
  const query = '서울 중구 세종대로 110'
  const calls = mockSearch(t, (_, cb) => cb([
    { address_name: query, x: '', y: '37.566' },
    { road_address: { address_name: query }, address: { address_name: '서울 중구 태평로1가 31' }, x: '126.978', y: '37.566' },
  ], 'OK'))
  for (const keyword of [query, '서울 중구 세종대로110']) {
    const results = await searchPlaces(keyword, 'ko', undefined, true)
    assert.equal(results.length, 1)
    const [item] = results
    assert.equal(item.name, query)
    assert.equal(item.address, '서울 중구 태평로1가 31')
    assert.equal(item.latitude, 37.566)
    assert.equal(item.longitude, 126.978)
  }
  assert.deepEqual(calls, [['address', query], ['address', query]])
})

test('default search, POIs and the other language providers never issue a geocoder query', async t => {
  const calls = mockSearch(t, () => assert.fail())
  await searchPlaces('세종대로110', 'ko')
  await searchPlaces('서울역', 'ko', undefined, true)
  await searchPlaces('세종대로110', 'en', undefined, true)
  assert.deepEqual(calls, [['place', '세종대로110'], ['place', '서울역']])
})

test('empty address results fall back to a keyword once unless the search has been superseded', async t => {
  const controller = new AbortController()
  const calls = mockSearch(t, (query, cb) => {
    if (query === '세종대로 110') controller.abort()
    cb([], 'ZERO_RESULT')
  })
  await searchPlaces('테스트길11-2', 'ko', controller.signal, true)
  await assert.rejects(searchPlaces('세종대로110', 'ko', controller.signal, true), { name: 'AbortError' })
  assert.deepEqual(calls, [['address', '테스트길 11-2'], ['place', '테스트길11-2'], ['address', '세종대로 110']])
})
