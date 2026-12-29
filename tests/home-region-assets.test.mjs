import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { homeDocuments } from '../worker-cache-policy.mjs'
import { writeHomeDocuments, verifyHomeDocuments } from '../scripts/worker-map-document.mjs'
import { homeDistrictAsset, homeDistrictScript } from '../scripts/home-district-asset.mjs'
import { decodeDistricts, districtGeometry, districtLookup, loadHomeDistricts } from '../src/lib/homeDistricts.ts'
import { allDistricts, districtAt, getProvince, polygonParts, regionBounds, regionName } from '../src/lib/regions.ts'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'

const { href, body } = homeDistrictAsset()
const lookupScript = homeDistrictScript()
const marker = '/* HOME_DISTRICT_LOOKUP */'
const bootstrap = '(() => { window.__homeStartedEarly = true\n' + marker + '\n return homeDistrictCode })()'

test('all home languages share one inert versioned district file and release checks cover it', async t => {
  const root = await mkdtemp(join(tmpdir(), 'home-region-assets-'))
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.ok(root.startsWith(join(tmpdir(), 'home-region-assets-')))
    return rm(root, { recursive: true, force: true })
  })
  const manifest = { appVersion: 'current', indexable: false }
  const assets = join(root, '.open-next/assets'), cache = join(root, '.open-next/cache/current')
  await mkdir(assets, { recursive: true })
  await mkdir(cache, { recursive: true })
  await writeFile(join(assets, '_headers'), await readFile(new URL('../public/_headers', import.meta.url)))
  for (const { locale, route, cache: file } of homeDocuments) {
    const html = '<!DOCTYPE html><html data-dpl-id="current" lang="' + locale + '"><head>' +
      '<meta name="robots" content="noindex, nofollow"/><link rel="canonical" href="https://geupddong.com' + (route === '/' ? '' : route) + '"/>' +
      '<link rel="stylesheet" href="/site.css"/></head>' +
      '<body><script data-home-start="">' + bootstrap + '</script>' +
      '<div id="home-nearest"></div><div id="home-popular"></div><div id="home-ranking"></div></body></html>'
    await writeFile(join(cache, file), JSON.stringify({ type: 'app', meta: { headers: { 'x-nextjs-prerender': '1' } }, html }))
  }
  await writeHomeDocuments(root, manifest)
  await verifyHomeDocuments(root, manifest)
  assert.match(href, /^\/home-districts\/[0-9a-f]{16}\.json$/)
  assert.ok(href.includes(createHash('sha256').update(body).digest('hex').slice(0, 16)))
  for (const { asset } of homeDocuments) {
    const html = await readFile(join(assets, asset), 'utf8')
    assert.ok(html.includes('<meta name="home-districts" content="' + href + '"/>'))
    assert.ok(html.indexOf('home-districts') < html.indexOf('data-home-early'))
    assert.ok(html.indexOf('data-home-early') < html.indexOf('stylesheet'))
    assert.ok(html.includes('<script data-home-start="">' + bootstrap + '</script>'))
    const early = html.match(/<script data-home-early="">([\s\S]+?)<\/script>/)[1]
    assert.equal(early, bootstrap.replace(marker, () => lookupScript))
    const code = runInNewContext(early, { window: {} }, { contextCodeGeneration: { strings: false, wasm: false } })
    assert.equal(code(JSON.parse(body), 127.0568, 37.6543), '11350')
    assert.doesNotMatch(html, /rel="preload"/)
  }
  const path = join(assets, homeDocuments[0].asset)
  const html = await readFile(path, 'utf8')
  await writeFile(path, html.replace(lookupScript, ''))
  await assert.rejects(verifyHomeDocuments(root, manifest), /differs/)
  await writeFile(path, html)
  assert.equal(await readFile(join(assets, href), 'utf8'), body)
  await writeFile(join(assets, href), '{}')
  await assert.rejects(verifyHomeDocuments(root, manifest), /differs/)
})

test('early code uses the shared atlas test without browser APIs or runtime compilation', () => {
  assert.doesNotMatch(lookupScript, /<\/script|<!--|\b(?:import|export|fetch|eval|Function|window|document)\b/)
  const code = runInNewContext('(' + lookupScript + ')', {}, { contextCodeGeneration: { strings: false, wasm: false } })
  const data = JSON.parse(body)
  for (const district of allDistricts()) {
    const { west, south, east, north } = regionBounds(district)
    for (const [x, y] of [[(west + east) / 2, (south + north) / 2], polygonParts(district.geometry)[0][0][0]]) {
      assert.equal(code(data, x, y), districtAt(x, y)?.code)
    }
  }
  assert.equal(code(data, 0, 0), undefined)
  assert.equal(code(data, NaN, 37), undefined)
  for (const bad of [null, { ...data, version: 2 }, { ...data, count: 0 }, { ...data, count: 1, districts: [{}] }])
    assert.throws(() => code(bad, 127.0568, 37.6543), /Invalid home districts/)
})

test('every atlas polygon, hole, coordinate, label and lookup order survives delta encoding', () => {
  assert.ok(gzipSync(body).length < 110 * 1024)
  const rows = decodeDistricts(JSON.parse(body))
  const source = allDistricts()
  assert.deepEqual(rows.map(row => row.code), source.map(row => row.code))
  const lookup = districtLookup(rows)
  for (const [i, district] of source.entries()) {
    const row = rows[i]
    assert.deepEqual(polygonParts(districtGeometry(row)), polygonParts(district.geometry))
    const { west, south, east, north } = regionBounds(district)
    assert.deepEqual(row.bounds, [west, south, east, north])
    const parent = getProvince(district.provinceCode)
    assert.deepEqual(row.names, SUPPORTED_LOCALES.map(locale => regionName(district, locale)))
    assert.deepEqual(row.parents, SUPPORTED_LOCALES.map(locale => regionName(parent, locale)))
    for (const [x, y] of [[west, south], [(west + east) / 2, (south + north) / 2], polygonParts(district.geometry)[0][0][0]]) {
      assert.equal(lookup(x, y, 'ko')?.code, districtAt(x, y)?.code)
    }
  }
  assert.equal(lookup(0, 0, 'ko'), null)
  assert.equal(lookup(NaN, 37, 'ko'), null)
})

test('home lookup shares the startup request and falls back to the regular atlas if the asset is unavailable', async t => {
  const value = JSON.parse(body)
  const signal = new AbortController().signal
  globalThis.document = { querySelector: selector => selector === 'meta[name="home-districts"]' ? { content: href } : null }
  globalThis.window = { __homeDistricts: Promise.resolve(value) }
  t.after(() => { delete globalThis.document; delete globalThis.window })
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  const lookup = await loadHomeDistricts(signal)
  assert.equal(request.mock.callCount(), 0)
  delete window.__homeDistricts
  const late = await loadHomeDistricts(signal)
  assert.equal(request.mock.callCount(), 1)
  const [url, options] = request.mock.calls[0].arguments
  assert.equal(url, href)
  assert.equal(options.credentials, 'omit')
  for (const bad of [null, { version: 1, count: 1, districts: [] }, { ...value, version: 2 }]) {
    window.__homeDistricts = Promise.resolve(bad)
    const fallback = await loadHomeDistricts(signal)
    for (const locale of SUPPORTED_LOCALES) {
      const result = fallback(127.0568, 37.6543, locale)
      assert.equal(result.code, '11350')
      assert.deepEqual(lookup(127.0568, 37.6543, locale), result)
      assert.deepEqual(late(127.0568, 37.6543, locale), result)
    }
  }
  assert.equal(request.mock.callCount(), 1)
  await assert.rejects(loadHomeDistricts(AbortSignal.abort()), { name: 'AbortError' })
})
