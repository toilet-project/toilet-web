import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { homeDocuments } from '../worker-cache-policy.mjs'
import { writeHomeDocuments, verifyHomeDocuments } from '../scripts/worker-map-document.mjs'

test('home documents list only the matching local district import and keep it inert', async t => {
  const root = await mkdtemp(join(tmpdir(), 'home-region-assets-'))
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.ok(root.startsWith(join(tmpdir(), 'home-region-assets-')))
    return rm(root, { recursive: true, force: true })
  })
  const manifest = { appVersion: 'current', indexable: false }
  const assets = join(root, '.open-next/assets'), cache = join(root, '.open-next/cache/current')
  const chunks = join(assets, '_next/static/chunks')
  await mkdir(chunks, { recursive: true })
  await mkdir(cache, { recursive: true })
  await writeFile(join(assets, '_headers'), await readFile(new URL('../public/_headers', import.meta.url)))
  for (const { locale, route, cache: file } of homeDocuments) {
    const html = '<!DOCTYPE html><html data-dpl-id="current" lang="' + locale + '"><head>' +
      '<meta name="robots" content="noindex, nofollow"/><link rel="canonical" href="https://geupddong.com' + (route === '/' ? '' : route) + '"/>' +
      '<link rel="stylesheet" href="/site.css"/><script src="/_next/static/chunks/home.js?dpl=current"></script>' +
      '<script src="/_next/static/chunks/old.js?dpl=previous"></script></head>' +
      '<body><div id="home-nearest"></div><div id="home-popular"></div><div id="home-ranking"></div></body></html>'
    await writeFile(join(cache, file), JSON.stringify({ type: 'app', meta: { headers: { 'x-nextjs-prerender': '1' } }, html }))
  }
  const group = 'Promise.all(["static/chunks/areas.js","static/chunks/labels.js","static/chunks/areas.js"].map(load))'
  const script = join(chunks, 'home.js')
  await writeFile(script, group + ';Promise.all(["static/chunks/../unsafe.js"].map(load))')
  await writeFile(join(chunks, 'areas.js'), 'throw Error("never execute"); exports(["districtAt","regionName","getProvince"])')
  await writeFile(join(chunks, 'labels.js'), 'exports(["regionName"])')
  await writeHomeDocuments(root, manifest)
  await verifyHomeDocuments(root, manifest)
  for (const { asset } of homeDocuments) {
    const html = await readFile(join(assets, asset), 'utf8')
    assert.ok(html.includes('<meta name="home-region-chunks" content="/_next/static/chunks/areas.js?dpl=current /_next/static/chunks/labels.js?dpl=current"/>'))
    assert.ok(html.indexOf('home-region-chunks') < html.indexOf('stylesheet'))
    assert.doesNotMatch(html, /rel="preload"|unsafe\.js/)
  }
  await writeFile(script, group + ';' + group)
  await writeHomeDocuments(root, manifest)
  assert.doesNotMatch(await readFile(join(assets, homeDocuments[0].asset), 'utf8'), /home-region-chunks/)
})
