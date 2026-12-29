import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { indexNowReleaseFeature } from '../scripts/worker-release-policy.mjs'
import { verifyVersionAsset } from '../scripts/worker-version-asset.mjs'
import { verifyHomeDocuments, verifyMapDocument, writeHomeDocuments, writeMapDocument } from '../scripts/worker-map-document.mjs'
import { GET } from '../src/app/version.json/route.ts'

const execute = promisify(execFile), digest = value => createHash('sha256').update(value).digest('hex')
const verifier = fileURLToPath(new URL('../scripts/verify-worker-release.mjs', import.meta.url))
const writer = fileURLToPath(new URL('../scripts/write-worker-release-manifest.mjs', import.meta.url))
const assetHeaders = await readFile(new URL('../public/_headers', import.meta.url), 'utf8')
const mapHtml = ({ appVersion, indexable }) => `<!DOCTYPE html><html data-dpl-id="${appVersion}" lang="ko"><head>` +
  `<meta name="robots" content="${indexable ? 'index, follow' : 'noindex, nofollow'}"/>` +
  '<link rel="canonical" href="https://geupddong.com/map"/></head><body><div class="map-startup-status"></div></body></html>'
const mapCache = manifest => JSON.stringify({ type: 'app', meta: { headers: { 'x-nextjs-prerender': '1' } }, html: mapHtml(manifest) })

async function homeFixtures(cache, version, indexable) {
  const expected = {}
  for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'zh-HK']) {
    const name = locale === 'ko' ? 'index' : locale.toLowerCase()
    const robots = indexable ? 'index, follow' : 'noindex, nofollow'
    const canonical = 'https://geupddong.com' + (locale === 'ko' ? '' : '/' + name)
    const html = '<!DOCTYPE html><html data-dpl-id="' + version + '" lang="' + locale + '"><head>' +
      '<meta name="robots" content="' + robots + '"/><link rel="canonical" href="' + canonical + '"/></head>' +
      '<body><script>throw Error("never execute")</script><div id="home-nearest"></div>' +
      '<div id="home-popular"></div><div id="home-ranking"></div></body></html>'
    expected[name + '.txt'] = html
    await writeFile(join(cache, name + '.cache'), JSON.stringify({
      type: 'app', meta: { headers: { 'x-nextjs-prerender': '1' } }, html,
    }))
  }
  return expected
}

test('all six homes follow the release policy while disabled routes and indexable text assets fail verification', async t => {
  const root = await mkdtemp(join(tmpdir(), 'home-indexing-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const appVersion = 'test-home'
  const assets = join(root, '.open-next/assets')
  const cache = join(root, '.open-next/cache', appVersion)
  await mkdir(assets, { recursive: true })
  await mkdir(cache, { recursive: true })
  const headers = join(assets, '_headers')
  await writeFile(headers, assetHeaders)
  for (const indexable of [true, false]) {
    const manifest = { appVersion, indexable }
    const homes = await homeFixtures(cache, appVersion, indexable)
    await writeHomeDocuments(root, manifest)
    await verifyHomeDocuments(root, manifest)
    const opposite = indexable ? 'noindex, nofollow' : 'index, follow'
    for (const [file, html] of Object.entries(homes)) {
      const path = join(cache, file.replace('.txt', '.cache'))
      const entry = JSON.parse(await readFile(path, 'utf8'))
      const wrong = html.replace(/name="robots" content="[^"]+"/, 'name="robots" content="' + opposite + '"')
      await writeFile(path, JSON.stringify({ ...entry, html: wrong }))
      await assert.rejects(writeHomeDocuments(root, manifest), /Invalid static home document/, file)
      await writeFile(path, JSON.stringify(entry))
    }
    const path = join(cache, 'en.cache')
    const entry = JSON.parse(await readFile(path, 'utf8'))
    for (const bad of [
      { ...entry, meta: { ...entry.meta, status: 404 } },
      { ...entry, html: entry.html.replace('</head>', '<meta name="robots" content="' + opposite + '"/></head>') },
      { ...entry, html: entry.html.replace('</head>', '<link rel="canonical" href="https://geupddong.com"/></head>') },
    ]) {
      await writeFile(path, JSON.stringify(bad))
      await assert.rejects(verifyHomeDocuments(root, manifest), /Invalid static home document for \/en/)
    }
    await writeFile(path, JSON.stringify(entry))
  }
  await writeFile(headers, assetHeaders.replaceAll('X-Robots-Tag: noindex, nofollow', 'X-Robots-Tag: index, follow'))
  await assert.rejects(verifyHomeDocuments(root, { appVersion, indexable: false }), /Invalid home document headers/)
})

test('only direct map HTML hints at the current, unambiguous App import without executing or duplicating assets', async t => {
  const root = await mkdtemp(join(tmpdir(), 'map-preload-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const version = 'app-preview', assets = join(root, '.open-next/assets')
  const cache = join(root, '.open-next/cache', version), chunks = join(assets, '_next/static/chunks')
  await mkdir(cache, { recursive: true })
  await mkdir(chunks, { recursive: true })
  await writeFile(join(assets, '_headers'), assetHeaders)
  const manifest = { appVersion: version, indexable: false }
  const input = JSON.parse(mapCache(manifest))
  const tags = '<script src="/_next/static/chunks/shell.js?dpl=app-preview"></script>' +
    '<script src="/_next/static/chunks/old.js?dpl=previous"></script>' +
    '<link rel="stylesheet" href="/_next/static/chunks/base.css?dpl=app-preview"/>'
  input.html = input.html.replace('<meta', tags + '<meta')
  await writeFile(join(cache, 'map.cache'), JSON.stringify(input))
  const group = files => `Promise.all(${JSON.stringify(files.map(file => 'static/chunks/' + file))}.map(e=>load(e)))`
  const app = group(['app.js', 'app.js', 'map.css', 'base.css'])
  const shell = join(chunks, 'shell.js')
  await writeFile(shell, [app, group(['district.js']), group(['../bad.js']), group(['a" onload="bad.js'])].join(';'))
  await writeFile(join(chunks, 'app.js'), 'throw Error("must not execute");mark("app-mounted");begin("map-create")')
  await writeFile(join(chunks, 'map.css'), '.map{}')
  await writeFile(join(chunks, 'district.js'), 'mark("map-create")')
  const output = join(assets, '_map-shell.txt')
  await writeMapDocument(root, manifest)
  const expected = input.html.replace('</head>',
    '<link rel="preload" as="script" href="/_next/static/chunks/app.js?dpl=app-preview" fetchpriority="low" data-map-app/>' +
    '<link rel="preload" as="style" href="/_next/static/chunks/map.css?dpl=app-preview" fetchpriority="low" data-map-app/></head>')
  assert.equal(await readFile(output, 'utf8'), expected)
  assert.equal(await readFile(join(cache, 'map.cache'), 'utf8'), JSON.stringify(input))
  await verifyMapDocument(root, manifest)
  await writeFile(output, expected.replace('map.css?dpl=app-preview', 'map.css?dpl=other'))
  await assert.rejects(verifyMapDocument(root, manifest), /Map document differs/)
  for (const source of ['unknownLoader()', app + ';' + group(['app.js', 'district.js'])]) {
    await writeFile(shell, source)
    await writeMapDocument(root, manifest)
    assert.equal(await readFile(output, 'utf8'), input.html)
  }
})

test('the Korean map must match release indexing and canonical while the backing asset stays excluded', async t => {
  const root = await mkdtemp(join(tmpdir(), 'map-indexing-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const appVersion = 'test-map'
  const assets = join(root, '.open-next/assets')
  const cache = join(root, '.open-next/cache', appVersion, 'map.cache')
  await mkdir(assets, { recursive: true })
  await mkdir(dirname(cache), { recursive: true })
  const headers = join(assets, '_headers')
  await writeFile(headers, assetHeaders)
  for (const indexable of [true, false]) {
    const manifest = { appVersion, indexable }
    const input = JSON.parse(mapCache(manifest))
    for (const html of [
      mapHtml({ appVersion, indexable: !indexable }),
      input.html.replace('/map"', '/map?q=station"'),
      input.html.replace('</head>', '<meta name="robots" content="noindex"/></head>'),
    ]) {
      await writeFile(cache, JSON.stringify({ ...input, html }))
      await assert.rejects(writeMapDocument(root, manifest), /Invalid static map document/)
    }
    await writeFile(cache, mapCache(manifest))
    await writeMapDocument(root, manifest)
    await verifyMapDocument(root, manifest)
  }
  await writeFile(headers, assetHeaders.replaceAll('X-Robots-Tag: noindex, nofollow', 'X-Robots-Tag: index, follow'))
  await assert.rejects(verifyMapDocument(root, { appVersion, indexable: false }), /Missing map document headers/)
})

test('extracted artifact verification rejects a missing or altered IndexNow helper and mismatched release plan', async t => {
  const root = await mkdtemp(join(tmpdir(), 'indexnow-release-test-'))
  t.after(async () => {
    if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unsafe test cleanup path')
    await rm(root, { recursive: true, force: true })
  })
  const config = JSON.parse(await readFile(new URL('../wrangler.production.jsonc', import.meta.url), 'utf8'))
  const raw = JSON.stringify(config), helper = 'export const runtime = "isolated fixture"\n', commit = 'a'.repeat(40)
  const manifest = { target: 'production-candidate', sourceCommit: commit, buildId: 'test-build',
    appVersion: `${commit}-1-1-production-candidate`, indexable: true, configFile: 'wrangler.production.jsonc',
    configSha256: digest(raw), deploymentApproved: false,
    features: { memberGrowth: true, indexNow: indexNowReleaseFeature(config, 'production-candidate') },
    runtime: { indexNowDispatchSha256: digest(helper) } }
  const files = { 'wrangler.production.jsonc': raw, 'worker-release-manifest.json': JSON.stringify(manifest),
    '.open-next/assets/_headers': assetHeaders,
    '.open-next/assets/_map-shell.txt': mapHtml(manifest),
    [`.open-next/cache/${manifest.appVersion}/map.cache`]: mapCache(manifest),
    '.open-next/assets/version.json': JSON.stringify({version:manifest.appVersion,detailCache:'shared-content-v1'}),
    '.next/BUILD_ID': 'test-build', 'indexnow-dispatch.mjs': helper }
  const mapRuntime = await readFile(new URL('../scripts/worker-map-files.txt', import.meta.url), 'utf8')
  for (const path of [...mapRuntime.trim().split(/\r?\n/), 'custom-worker.mjs', '.open-next/worker.js', 'worker-cache-policy.mjs', 'home-server-timing.mjs', 'region-markers-worker.ts',
    'src/lib/regionMarkerStore.ts', 'src/lib/regionDisplayItems.ts', 'src/i18n/toiletTranslations.ts', 'data/regions/boundary-assets.json'])
    files[path] = 'fixture'
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  const homes = await homeFixtures(join(root, '.open-next/cache', manifest.appVersion), manifest.appVersion, true)
  const homeAssets = join(root, '.open-next/assets/_home-shell')
  await mkdir(homeAssets)
  for (const [file, html] of Object.entries(homes)) await writeFile(join(homeAssets, file), html)
  const run = () => execute(process.execPath, [verifier, root, 'production-candidate', commit, '--expect-member-growth=true'])
  const good = JSON.parse((await run()).stdout)
  assert.equal(good.verified, true); assert.equal(good.indexNow.durable, manifest.features.indexNow.durable); assert.equal(good.deploymentApproved, false)
  const asset = join(root, '.open-next/assets/version.json')
  await writeFile(asset, JSON.stringify({version:'stale',detailCache:'shared-content-v1'}))
  await assert.rejects(run(), /Static version asset differs/)
  await writeFile(asset, files['.open-next/assets/version.json'])
  const document = join(root, '.open-next/assets/_map-shell.txt')
  await writeFile(document, mapHtml({ ...manifest, appVersion: 'previous' }))
  await assert.rejects(run(), /Map document differs/)
  await writeFile(document, mapHtml(manifest))
  await writeFile(join(homeAssets, 'ja.txt'), homes['en.txt'])
  await assert.rejects(run(), /Home document differs/)
  await writeFile(join(homeAssets, 'ja.txt'), homes['ja.txt'])
  await writeFile(join(root, 'indexnow-dispatch.mjs'), helper + '// changed')
  await assert.rejects(run(), /IndexNow runtime changed/)
  await rm(join(root, 'indexnow-dispatch.mjs'))
  await assert.rejects(run(), /ENOENT/)
  await writeFile(join(root, 'indexnow-dispatch.mjs'), helper)
  await writeFile(join(root, 'worker-release-manifest.json'), JSON.stringify({ ...manifest,
    features: { ...manifest.features, indexNow: { ...manifest.features.indexNow, durable: !manifest.features.indexNow.durable } } }))
  await assert.rejects(run(), /IndexNow artifact\/config mismatch/)
})

for (const target of ['preview', 'production-candidate']) {
  test(target + ' release publishes a matching version asset with the Next route cache policy', async t => {
    const root = await mkdtemp(join(tmpdir(), 'version-release-test-'))
    t.after(async () => {
      if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unsafe test cleanup path')
      await rm(root, {recursive:true, force:true})
    })
    const preview = target === 'preview'
    const configName = preview ? 'wrangler.jsonc' : 'wrangler.production.jsonc'
    const config = JSON.parse(await readFile(new URL('../' + configName, import.meta.url), 'utf8'))
    const commit = 'a'.repeat(40), version = commit + '-123-1-' + target
    const assets = join(root, '.open-next/assets')
    await mkdir(assets, {recursive:true})
    const cache = join(root, '.open-next/cache', version)
    await mkdir(cache, {recursive:true})
    await writeFile(join(cache, 'map.cache'), mapCache({ appVersion: version, indexable: !preview }))
    const homes = await homeFixtures(cache, version, !preview)
    await mkdir(join(root, '.next'))
    await writeFile(join(root, configName), JSON.stringify(config))
    await writeFile(join(root, '.next/BUILD_ID'), 'build-id')
    await writeFile(join(root, '.next/routes-manifest.json'), JSON.stringify({
      headers: preview ? [{headers:[{key:'X-Robots-Tag',value:'noindex, nofollow'}]}] : [],
    }))
    await writeFile(join(root, '.next/required-server-files.json'), JSON.stringify({
      config:{env:{NEXT_PUBLIC_APP_VERSION:version,NEXT_PUBLIC_GROWTH_ENABLED:'true'}},
    }))
    await writeFile(join(root, 'indexnow-dispatch.mjs'), 'export default {}')
    await writeFile(join(assets, '_headers'), assetHeaders)
    const build = appVersion => execute(process.execPath, [writer, target], {cwd:root, env:{
      ...process.env, GITHUB_SHA:commit, SITE_INDEXABLE:String(!preview),
      NEXT_DEPLOYMENT_ID:appVersion, NEXT_PUBLIC_GROWTH_ENABLED:'true',
    }})
    await assert.rejects(build('wrong-build'), /differs from the compiled app/)
    await build(version)
    await build(version)
    const manifest = JSON.parse(await readFile(join(root, 'worker-release-manifest.json'), 'utf8'))
    assert.equal(manifest.appVersion, version)
    assert.equal(await readFile(join(assets, '_map-shell.txt'), 'utf8'), mapHtml(manifest))
    for (const [file, html] of Object.entries(homes)) {
      assert.equal(await readFile(join(assets, '_home-shell', file), 'utf8'), html)
    }
    const original = await readFile(join(cache, 'index.cache'), 'utf8')
    for (const bad of [
      original.replace(version, 'other'),
      original.replace('https://geupddong.com', 'https://example.com'),
      original.replace(preview ? 'noindex, nofollow' : 'index, follow', preview ? 'index, follow' : 'noindex, nofollow'),
      original.replace('x-nextjs-prerender', 'unexpected'),
      original.replace('"x-nextjs-prerender":"1"', '"x-nextjs-prerender":"1","Set-Cookie":"unexpected"'),
      original.replace('home-nearest', 'unexpected'),
    ]) {
      await writeFile(join(cache, 'index.cache'), bad)
      await assert.rejects(build(version), /Invalid static home document/)
    }
    await writeFile(join(cache, 'index.cache'), original)
    await verifyVersionAsset(root, config, manifest)
    const asset = JSON.parse(await readFile(join(assets, 'version.json'), 'utf8'))
    const fallback = GET()
    assert.deepEqual(asset, {...await fallback.json(), version})
    const headers = (await readFile(join(assets, '_headers'), 'utf8')).replaceAll('\r\n','\n')
    const rules = headers.split(/\n(?=\S)/).filter(rule => rule.startsWith('/version.json\n'))
    assert.equal(rules.length, 1)
    const rule = rules[0]
    for (const key of ['Cache-Control','CDN-Cache-Control','Cloudflare-CDN-Cache-Control']) {
      assert.ok(rule.split('\n').includes('  ' + key + ': ' + fallback.headers.get(key)))
    }
    assert.equal(rule.includes('X-Robots-Tag: noindex, nofollow'), preview)
    assert.ok(headers.includes('/_next/static/*\n  Cache-Control: public,max-age=31536000,immutable'))
    await writeFile(join(assets, '_headers'), headers.replace('no-store, max-age=0','public'))
    await assert.rejects(verifyVersionAsset(root, config, manifest), /Invalid static version headers/)
    await writeFile(join(assets, '_headers'), headers)
    await rm(join(assets, 'version.json'))
    await assert.rejects(verifyVersionAsset(root, config, manifest), /ENOENT/)
  })
}
