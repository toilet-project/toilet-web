import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homeDocuments, mapDocumentPath } from '../worker-cache-policy.mjs'
import { homeDistrictAsset, homeDistrictScript } from './home-district-asset.mjs'

// The map is imported on demand so the home and facility pages can render
// independently. For direct /map visits, let the browser fetch that same
// group while React starts. No JS is executed and no CSS is applied here.
async function preloadMapApp(directory, html, version) {
  const [head] = html.split('</head>', 1)
  const entries = head.matchAll(/<script src="\/_next\/(static\/chunks\/[\w-]+\.js)\?dpl=([\w-]+)"/g)

  const chunks = new Map()
  function readChunk(file) {
    if (!chunks.has(file)) chunks.set(file, readFile(join(directory, 'assets', '_next', file), 'utf8'))
    return chunks.get(file)
  }
  // Turbopack's native import() lists are not in Next's react-loadable
  // manifest. Read only literal local asset paths, never evaluate a bundle.
  // A different bundler format or ambiguous match leaves normal loading intact.
  const groups = []
  for (const [, entry, token] of entries) {
    if (token !== version) continue
    const script = await readChunk(entry)
    for (const [, paths] of script.matchAll(/Promise\.all\(\[([^\]\n]+)\]\.map\(/g)) {
      const literals = paths.split(',')
      if (!literals.every(value => /^"static\/chunks\/[\w-]+\.(?:js|css)"$/.test(value))) continue
      const files = literals.map(value => value.slice(1, -1))
      const sources = await Promise.all(files.filter(file => file.endsWith('.js')).map(readChunk))
      if (sources.some(source => source.includes('"app-mounted"') && source.includes('"map-create"'))) groups.push(files)
    }
  }
  if (groups.length !== 1) return html
  const hints = []
  for (const file of new Set(groups[0])) {
    const href = `/_next/${file}?dpl=${version}`
    if (head.includes(`"${href}"`)) continue
    await readChunk(file)
    const as = file.endsWith('.css') ? 'style' : 'script'
    hints.push(`<link rel="preload" as="${as}" href="${href}" fetchpriority="low" data-map-app/>`)
  }
  return html.replace('</head>', hints.join('') + '</head>')
}

async function mapShell(root, { appVersion: version, indexable }) {
  assert.match(version, /^[A-Za-z0-9_-]{1,160}$/)
  assert.equal(typeof indexable, 'boolean')
  const directory = join(root, '.open-next')
  const cached = JSON.parse(await readFile(join(directory, 'cache', version, 'map.cache'), 'utf8'))
  // Only the build's static map index can take this path. No request data,
  // dynamic HTML, response headers or RSC payloads are copied from runtime.
  assert.equal(cached.type, 'app')
  assert.equal(cached.meta?.headers?.['x-nextjs-prerender'], '1')
  const robots = indexable ? 'index, follow' : 'noindex, nofollow'
  assert.ok((cached.meta.status ?? 200) === 200
    && !Object.keys(cached.meta.headers).some(name => name.toLowerCase() === 'set-cookie')
    && cached.html.startsWith('<!DOCTYPE html><html data-dpl-id="' + version + '" lang="ko">')
    && cached.html.includes('class="map-startup-status"')
    && cached.html.includes('<link rel="canonical" href="https://geupddong.com/map"')
    && cached.html.match(/<link rel="canonical"/g)?.length === 1
    && cached.html.includes('<meta name="robots" content="' + robots + '"')
    && cached.html.match(/<meta name="robots"/g)?.length === 1,
    'Invalid static map document for /map')
  // The backing text asset stays excluded even when the public /map URL is indexable.
  const headers = await readFile(join(directory, 'assets', '_headers'), 'utf8')
  const rule = headers.replaceAll('\r\n', '\n').split(/\n(?=\S)/).find(value => value.startsWith(mapDocumentPath + '\n'))
  assert.ok(rule?.includes('X-Map-Document: v1') && rule.includes('X-Robots-Tag: noindex, nofollow')
    && rule.includes('Cache-Control: no-store'), 'Missing map document headers')
  const html = await preloadMapApp(directory, cached.html, version)
  return { path: join(directory, 'assets', mapDocumentPath), html }
}

export async function writeMapDocument(root, manifest) {
  const { path, html } = await mapShell(root, manifest)
  await writeFile(path, html)
}

export async function verifyMapDocument(root, manifest) {
  const { path, html } = await mapShell(root, manifest)
  assert.ok(await readFile(path, 'utf8') === html, 'Map document differs from the current build')
}

// A body script waits for earlier stylesheets. Start just the public home
// bootstrap before CSS on direct visits. Preserve the original body for
// hydration and leave all other Next documents untouched.
export function startHomeBeforeCss(html, lookup) {
  const css = html.indexOf('<link rel="stylesheet"')
  const headEnd = html.indexOf('</head>')
  const marker = '<script data-home-start="">'
  const start = html.indexOf(marker)
  if (css < 0 || css >= headEnd || start <= headEnd || start !== html.lastIndexOf(marker)) return html
  const end = html.indexOf('</script>', start)
  if (end < 0) return html
  const script = html.slice(start + marker.length, end)
  if (!script.includes('window.__homeStartedEarly = true')) return html
  const early = lookup ? script.replace('/* HOME_DISTRICT_LOOKUP */', () => lookup) : script
  return html.slice(0, css) + '<script data-home-early="">' + early + '</script>' + html.slice(css)
}

// All six production homes are indexable. Preview and the backing text assets stay excluded.
async function homeAssets(root, { appVersion, indexable }) {
  assert.match(appVersion, /^[A-Za-z0-9_-]{1,160}$/)
  assert.equal(typeof indexable, 'boolean')
  const directory = join(root, '.open-next')
  const headers = await readFile(join(directory, 'assets', '_headers'), 'utf8')
  const rules = headers.replaceAll('\r\n', '\n').split(/\n(?=\S)/).filter(rule => rule.startsWith('/_home-shell/'))
  assert.deepEqual(rules.map(rule => rule.trim()), [[
    '/_home-shell/*',
    '  Cache-Control: no-store, max-age=0',
    '  CDN-Cache-Control: no-store',
    '  Cloudflare-CDN-Cache-Control: no-store',
    '  X-Robots-Tag: noindex, nofollow',
    '  X-Home-Document: v1',
  ].join('\n')], 'Invalid home document headers')
  const districts = homeDistrictAsset()
  const lookup = homeDistrictScript()
  const hint = '<meta name="home-districts" content="' + districts.href + '"/>'
  const robots = indexable ? 'index, follow' : 'noindex, nofollow'
  const documents = await Promise.all(homeDocuments.map(async ({ locale, route, cache, asset }) => {
    const { type, html: original, meta } = JSON.parse(await readFile(join(directory, 'cache', appVersion, cache), 'utf8'))
    const html = original.replace('<link rel="stylesheet"', hint + '<link rel="stylesheet"')
    const canonical = 'https://geupddong.com' + (route === '/' ? '' : route)
    assert.ok(type === 'app' && meta?.headers?.['x-nextjs-prerender'] === '1' && (meta.status ?? 200) === 200
      && !Object.keys(meta.headers).some(name => name.toLowerCase() === 'set-cookie')
      && html.startsWith('<!DOCTYPE html><html data-dpl-id="' + appVersion + '" lang="' + locale + '">')
      && html.includes('<link rel="canonical" href="' + canonical + '"')
      && html.match(/<link rel="canonical"/g)?.length === 1
      && html.includes('<meta name="robots" content="' + robots + '"')
      && html.match(/<meta name="robots"/g)?.length === 1
      && ['home-nearest', 'home-popular', 'home-ranking'].every(id => html.includes('id="' + id + '"')),
      'Invalid static home document for ' + route)
    return { path: join(directory, 'assets', asset), body: startHomeBeforeCss(html, lookup) }
  }))
  if (documents.some(document => document.body.includes(hint))) {
    documents.push({ path: join(directory, 'assets', districts.href), body: districts.body })
  }
  return documents
}

export async function writeHomeDocuments(root, manifest) {
  const documents = await homeAssets(root, manifest)
  await mkdir(join(root, '.open-next/assets/_home-shell'), { recursive: true })
  await mkdir(join(root, '.open-next/assets/home-districts'), { recursive: true })
  await Promise.all(documents.map(({ path, body }) => writeFile(path, body)))
}

export async function verifyHomeDocuments(root, manifest) {
  for (const { path, body } of await homeAssets(root, manifest)) {
    assert.ok(await readFile(path, 'utf8') === body, 'Home document differs from the current build')
  }
}
