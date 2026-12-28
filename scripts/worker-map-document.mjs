import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homeDocuments, mapDocumentPath } from '../worker-cache-policy.mjs'

async function importAssets(directory, html, version, matches) {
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
      if (sources.some(matches)) groups.push(files)
    }
  }
  if (groups.length !== 1) return []
  const assets = []
  for (const file of new Set(groups[0])) {
    const href = `/_next/${file}?dpl=${version}`
    if (head.includes(`"${href}"`)) continue
    await readChunk(file)
    assets.push({ href, as: file.endsWith('.css') ? 'style' : 'script' })
  }
  return assets
}

// The map is imported on demand so the home and facility pages can render
// independently. For direct /map visits, let the browser fetch that same
// group while React starts. No JS is executed and no CSS is applied here.
async function preloadMapApp(directory, html, version) {
  const assets = await importAssets(directory, html, version,
    source => source.includes('"app-mounted"') && source.includes('"map-create"'))
  const hints = []
  for (const { href, as } of assets) {
    hints.push(`<link rel="preload" as="${as}" href="${href}" fetchpriority="low" data-map-app/>`)
  }
  return html.replace('</head>', hints.join('') + '</head>')
}

async function mapShell(root, version) {
  assert.match(version, /^[A-Za-z0-9_-]{1,160}$/)
  const directory = join(root, '.open-next')
  const cached = JSON.parse(await readFile(join(directory, 'cache', version, 'map.cache'), 'utf8'))
  // Only the build's static map index can take this path. No request data,
  // dynamic HTML, response headers or RSC payloads are copied from runtime.
  assert.equal(cached.type, 'app')
  assert.equal(cached.meta?.headers?.['x-nextjs-prerender'], '1')
  assert.ok(cached.html.startsWith('<!DOCTYPE html>') && cached.html.includes('data-dpl-id="' + version + '"')
    && cached.html.includes('class="map-startup-status"') && cached.html.includes('name="robots" content="noindex, nofollow"'),
    'Map document must match the release and remain a public, non-indexable shell')
  const headers = await readFile(join(directory, 'assets', '_headers'), 'utf8')
  const rule = headers.replaceAll('\r\n', '\n').split(/\n(?=\S)/).find(value => value.startsWith(mapDocumentPath + '\n'))
  assert.ok(rule?.includes('X-Map-Document: v1') && rule.includes('X-Robots-Tag: noindex, nofollow')
    && rule.includes('Cache-Control: no-store'), 'Missing map document headers')
  const html = await preloadMapApp(directory, cached.html, version)
  return { path: join(directory, 'assets', mapDocumentPath), html }
}

export async function writeMapDocument(root, version) {
  const { path, html } = await mapShell(root, version)
  await writeFile(path, html)
}

export async function verifyMapDocument(root, version) {
  const { path, html } = await mapShell(root, version)
  assert.ok(await readFile(path, 'utf8') === html, 'Map document differs from the current build')
}

// An inert list lets the home bootstrap fetch the public region chunks only
// after a grant. Keep the original lazy import as the sole execution path.
async function homeRegionAssets(directory, html, version) {
  const assets = await importAssets(directory, html, version,
    source => source.includes('"districtAt"') && source.includes('"regionName"') && source.includes('"getProvince"'))
  const files = assets.filter(asset => asset.as === 'script').map(asset => asset.href)
  if (!files.length) return html
  const meta = '<meta name="home-region-chunks" content="' + files.join(' ') + '"/>'
  return html.replace('<link rel="stylesheet"', meta + '<link rel="stylesheet"')
}

// A body script waits for earlier stylesheets. Start just the public home
// bootstrap before CSS on direct visits. Preserve the original body for
// hydration and leave all other Next documents untouched.
export function startHomeBeforeCss(html) {
  const css = html.indexOf('<link rel="stylesheet"')
  const headEnd = html.indexOf('</head>')
  const marker = '<script data-home-start="">'
  const start = html.indexOf(marker)
  if (css < 0 || css >= headEnd || start <= headEnd || start !== html.lastIndexOf(marker)) return html
  const end = html.indexOf('</script>', start)
  if (end < 0) return html
  const script = html.slice(start + marker.length, end)
  if (!script.includes('window.__homeStartedEarly = true')) return html
  return html.slice(0, css) + '<script data-home-early="">' + script + '</script>' + html.slice(css)
}

// Only the Korean production homepage is indexable. All locales keep their own canonical URL.
async function homeShells(root, { appVersion, indexable }) {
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
  return Promise.all(homeDocuments.map(async ({ locale, route, cache, asset }) => {
    const { type, html: original, meta } = JSON.parse(await readFile(join(directory, 'cache', appVersion, cache), 'utf8'))
    const html = await homeRegionAssets(directory, original, appVersion)
    const robots = indexable && route === '/' ? 'index, follow' : 'noindex, nofollow'
    const canonical = 'https://geupddong.com' + (route === '/' ? '' : route)
    assert.ok(type === 'app' && meta?.headers?.['x-nextjs-prerender'] === '1' && (meta.status ?? 200) === 200
      && !Object.keys(meta.headers).some(name => name.toLowerCase() === 'set-cookie')
      && html.startsWith('<!DOCTYPE html><html data-dpl-id="' + appVersion + '" lang="' + locale + '">')
      && html.includes('<link rel="canonical" href="' + canonical + '"')
      && html.includes('<meta name="robots" content="' + robots + '"')
      && ['home-nearest', 'home-popular', 'home-ranking'].every(id => html.includes('id="' + id + '"')),
      'Invalid static home document for ' + route)
    return { path: join(directory, 'assets', asset), html: startHomeBeforeCss(html) }
  }))
}

export async function writeHomeDocuments(root, manifest) {
  const documents = await homeShells(root, manifest)
  await mkdir(join(root, '.open-next/assets/_home-shell'), { recursive: true })
  await Promise.all(documents.map(({ path, html }) => writeFile(path, html)))
}

export async function verifyHomeDocuments(root, manifest) {
  for (const { path, html } of await homeShells(root, manifest)) {
    assert.ok(await readFile(path, 'utf8') === html, 'Home document differs from the current build')
  }
}
